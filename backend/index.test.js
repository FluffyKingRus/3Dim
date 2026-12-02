'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {authenticate,assertAdmin,orderData,normalize}=require('./index.js');
const seed=require('./seed.json');
const fakeToken='123456789:synthetic-test-token-not-a-real-secret';
const now=1700000000;
process.env.ADMIN_IDS='42, 77';
function signed(id,date=now){
 const p=new URLSearchParams({auth_date:String(date),query_id:'synthetic',user:JSON.stringify({id,first_name:'Test'})});
 const text=[...p.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+'='+v).join('\n');
 const key=crypto.createHmac('sha256','WebAppData').update(fakeToken).digest();
 p.set('hash',crypto.createHmac('sha256',key).update(text).digest('hex'));
 return p.toString();
}
test('valid admin and ordinary client',()=>{assert.equal(authenticate(signed(42),fakeToken,now).is_admin,true);assert.equal(authenticate(signed(77),fakeToken,now).is_admin,true);assert.equal(authenticate(signed(43),fakeToken,now).is_admin,false)});
test('reject forged, expired, absent and duplicate auth data',()=>{
 const p=new URLSearchParams(signed(43));p.set('user',JSON.stringify({id:42}));
 for(const raw of [p.toString(),signed(42,now-86401),'',signed(42)+'&auth_date='+now])assert.throws(()=>authenticate(raw,fakeToken,now),e=>e.status===401);
});
test('client cannot access administrator operations',()=>assert.throws(()=>assertAdmin({id:'43',is_admin:false}),e=>e.status===403));
const cat={services:seed.services.map((s,i)=>({...s,id:'service-'+i})),products:seed.products.map((s,i)=>({...s,id:'product-'+i}))};
const req={requestId:'synthetic-order-id',fixed:false,itemId:'service-0',options:[0],phone:'+79001234567',comment:'Test order',price:1};
test('server recalculates price, ignores supplied price',()=>{assert.equal(orderData(req,cat,{id:'43'}).price,3000)});
test('invalid options, unavailable stock, invalid phone rejected',()=>{
 assert.throws(()=>orderData({...req,options:[0,0]},cat,{id:'43'}),e=>e.status===400);
 assert.throws(()=>orderData({...req,phone:'123'},cat,{id:'43'}),e=>e.status===400);
 assert.throws(()=>orderData({...req,fixed:true,itemId:'product-0',options:[]},{...cat,products:cat.products.map(p=>({...p,available:false}))},{id:'43'}),e=>e.status===409);
});
test('catalog and finance validation',async()=>{
 const s=await normalize('services',seed.services,{});assert.equal(s.length,8);
 assert.equal(s[0].id,'service-0');
 await assert.rejects(()=>normalize('finance',[{id:'x',kind:'income',cents:-1,date:'2026-12-02',comment:'x'}],{}),e=>e.status===400);
});

test('new order message is sent independently to each configured administrator',async()=>{
 const {notifyNewOrder}=require('./index.js');
 const order=orderData(req,cat,{id:'43'});
 const sent=[];
 const result=await notifyNewOrder(order,async(method,body)=>{sent.push({method,body});},new Set(['42','77']));
 assert.deepEqual(result,{delivered:2,failed:0});
 assert.deepEqual(sent.map(s=>s.body.chat_id),['42','77']);
 assert.ok(sent.every(s=>s.method==='sendMessage'&&s.body.text.includes('Новая заявка 3Dim')&&/3\s000/.test(s.body.text)&&s.body.text.includes(order.phone)));
 assert.ok(sent[0].body.reply_markup.inline_keyboard[0][0].web_app.url.includes('view=orders'));
});
test('failed notification does not invalidate saved order or stop another administrator receiving it',async()=>{
 const {notifyNewOrder}=require('./index.js');
 const order=orderData(req,cat,{id:'43'});
 const result=await notifyNewOrder(order,async(method,body)=>{if(body.chat_id==='42')throw Error('blocked')},new Set(['42','77']));
 assert.deepEqual(result,{delivered:1,failed:1});
});

test('stories validate category, visibility, lengths, and unique identifiers',async()=>{
 const stories=await normalize('stories',seed.stories,{});
 assert.equal(stories.length,7);assert.ok(stories.every(s=>s.visible));
 assert.equal((await normalize('stories',[{...stories[0],visible:false}],{}))[0].visible,false);
 await assert.rejects(()=>normalize('stories',[{...stories[0],category:99}],{}),e=>e.status===400);
 await assert.rejects(()=>normalize('stories',[stories[0],stories[0]],{}),e=>e.status===400);
 await assert.rejects(()=>normalize('stories',[{...stories[0],title:'x'.repeat(61)}],{}),e=>e.status===400);
});

test('information story fields validate without service binding, migration preserves existing edits',async()=>{
 const {upgradeStories}=require('./index.js');const info=seed.stories[0];
 const result=await normalize('stories',seed.stories,{});
 assert.equal(result[0].category,null);assert.deepEqual(result[0].info,info.info);
 await assert.rejects(()=>normalize('stories',[{...info,category:3}],{}),e=>e.status===400);
 const old=seed.stories.slice(1).map(s=>s.id==='story-repair'?{...s,title:'Сломалась техника?',desc:'Свой текст',visible:false}:s);
 const upgraded=upgradeStories([...old,{id:'custom',title:'Custom'}]);
 assert.deepEqual(upgraded.slice(0,7).map(s=>s.id),seed.stories.map(s=>s.id));
 assert.equal(upgraded[1].title,'Сломалась деталь?');assert.equal(upgraded[1].desc,'Свой текст');assert.equal(upgraded[1].visible,false);assert.equal(upgraded[7].id,'custom');
 assert.deepEqual(upgradeStories(upgraded),upgraded);
});

test('order lifecycle: arbitrary statuses, price approval and discount preserve production start',()=>{
 const {transitionOrder}=require('./index.js');
 const admin={id:'42',is_admin:true,name:'Admin'},client={id:'43',is_admin:false};
 let o=orderData(req,cat,client);
 const apply=(action,body,actor=admin,now='2026-12-02T10:00:00Z')=>{o=transitionOrder(o,{action,revision:o.revision,...body},actor,now).order;return o};
 apply('status',{status:'Заказ в работе',plannedEnd:'2026-12-07'});
 const start=o.productionStart;
 apply('price',{price:4000,reason:'Материал'});assert.equal(o.status,'Изменилась цена');assert.equal(o.price,3000);
 apply('acceptPrice',{},client);assert.equal(o.status,'Заказ в работе');assert.equal(o.price,4000);assert.equal(o.productionStart,start);
 apply('discount',{kind:'percent',value:10});assert.equal(o.price,3600);
 apply('discount',{kind:'amount',value:500});assert.equal(o.price,3500);
 apply('deadline',{plannedEnd:'2026-12-10'});assert.equal(o.productionStart,start);assert.equal(o.plannedEnd,'2026-12-10');
 apply('question',{text:'Размер?'});apply('message',{text:'20 см'},client);assert.equal(o.status,'Заказ в работе');
 apply('status',{status:'Заказ отправлен',service:'СДЭК',track:'12345'});assert.equal(o.shipping.track,'12345');
 apply('status',{status:'Заказ готов'});
 apply('delivery',{delivery:{method:'delivery',service:'Авито',recipient:'Test',address:'Test',postcode:'123456'}},client);assert.equal(o.delivery.service,'Авито');
 apply('status',{status:'Заказ отменён',reason:'Отмена'});apply('status',{status:'Заказ в обработке'});assert.equal(o.status,'Заказ в обработке');
 assert.ok(o.history.length>=12);
});
test('order authorization and revision checks',()=>{
 const {transitionOrder,assertOwner}=require('./index.js');const client={id:'43',is_admin:false},stranger={id:'99',is_admin:false},admin={id:'42',is_admin:true};
 const o=orderData(req,cat,client);assert.throws(()=>assertOwner(o,stranger),e=>e.status===404);
 assert.throws(()=>transitionOrder(o,{revision:o.revision,action:'discount',kind:'percent',value:10},client),e=>e.status===403);
 assert.throws(()=>transitionOrder(o,{revision:'stale',action:'price',price:100},admin),e=>e.status===409);
 assert.throws(()=>transitionOrder(o,{revision:o.revision,action:'status',status:'Заказ отправлен',service:'СДЭК',track:''},admin),e=>e.status===400);
 assert.throws(()=>transitionOrder(o,{revision:o.revision,action:'discount',kind:'percent',value:101},admin),e=>e.status===400);
});
test('status change notifies customer and administrators without duplicates',async()=>{
 const {notifyOrderEvent}=require('./index.js');const o=orderData(req,cat,{id:'43'});o.status='Заказ готов';
 const sent=[];const result=await notifyOrderEvent(o,{id:'42',is_admin:true},'status','Заказ в работе',async(method,body)=>sent.push(body),new Set(['42','77','43']));
 assert.deepEqual(sent.map(x=>x.chat_id).sort(),['42','43','77']);assert.equal(result.delivered,3);
});

test('lifetime stats count unique visitors including admins and historical buyers',()=>{
 const {calculateStats}=require('./index.js');
 const rows=[{userId:'43',status:'Заказ выдан'},{userId:'43',status:'Заказ в работе'},{userId:'77',status:'Завершено'},{userId:'99',status:'Заказ отменён'}];
 assert.deepEqual(calculateStats(['42','42','43','55'],rows),{visitors:5,submitted:4,completed:2,active:1,returning:0,conversion:60});
 assert.deepEqual(calculateStats([],[]),{visitors:0,submitted:0,completed:0,active:0,returning:0,conversion:0});
});
test('statistics enforce admin authorization before any database read',async()=>{
 const {adminStats}=require('./index.js');
 let accessed=false;await assert.rejects(()=>adminStats(()=>{accessed=true;throw Error('must not query')},{id:'43',is_admin:false}),e=>e.status===403);
 assert.equal(accessed,false);
});
test('statistics read more than 500 orders and deduplicate visitors',async()=>{
 const {adminStats,recordVisitor}=require('./index.js');
 const visitors=new Set(['42','43']);
 const orders=Array.from({length:601},(_,i)=>({id:String(i).padStart(4,'0'),data:JSON.stringify({userId:'43',status:'Заказ выдан'})}));
 const sql=async(parts,...args)=>{
  const q=parts.join('?');
  if(q.includes('UPSERT')){visitors.add(args[0]);return [[]]}
  const rows=q.includes('mid3dim_visitors')?[...visitors].sort().map(id=>({id})):orders;
  return [rows.filter(r=>r.id>args[0]).slice(0,200)];
 };
 await recordVisitor(sql,{id:'42',is_admin:true});await recordVisitor(sql,{id:'42',is_admin:true});
 assert.deepEqual(await adminStats(sql,{id:'42',is_admin:true}),{visitors:2,submitted:601,completed:601,active:0,returning:1,conversion:50});
});

test('Russian phone normalization avoids duplicate prefix',()=>{
 const {normalizePhone}=require('./index.js');
 for(const n of ['9082015560','79082015560','89082015560','+7 (908) 201-55-60'])assert.equal(normalizePhone(n),'+79082015560');
 assert.equal(normalizePhone('+37369123456'),'+37369123456');
 assert.throws(()=>normalizePhone('+7908'),e=>e.status===400);
});
test('customer edit and cancellation preserve history and reject after production begins',()=>{
 const {transitionOrder}=require('./index.js');
 const u={id:'43',is_admin:false};
 const original=orderData(req,cat,u);
 const edit={revision:original.revision,action:'editOrder',productName:'Новая деталь',comment:'Размер 10 см',phone:'9082015560',delivery:{method:'pickup'},retainedPhotos:[],savedPhotos:[]};
 const changed=transitionOrder(original,edit,u).order;
 assert.equal(changed.productName,'Новая деталь');assert.equal(changed.phone,'+79082015560');assert.equal(changed.status,'Заказ в обработке');
 const cancelled=transitionOrder(changed,{revision:changed.revision,action:'cancelOrder'},u).order;assert.equal(cancelled.status,'Заказ отменён');assert.ok(cancelled.history.length>=3);
 assert.throws(()=>transitionOrder({...original,productionStart:'2026-12-01T00:00:00Z'},edit,u),e=>e.status===409);
 assert.throws(()=>transitionOrder(original,edit,{id:'44',is_admin:true}),e=>e.status===404);
});
test('fallback notification strips web app button on explicit rejection',async()=>{
 const {sendOrderNotice}=require('./index.js');const attempts=[];
 await sendOrderNotice(async(method,body)=>{attempts.push(body);if(body.reply_markup)throw Error('Telegram HTTP 400');return true},{chat_id:'42',text:'test',reply_markup:{}});
 assert.equal(attempts.length,2);assert.equal(attempts[1].reply_markup,undefined);
});

test('notification diagnostics distinguish runtime network from rejected recipient',async()=>{
 const {testAdminNotification}=require('./index.js');const admin={id:'42',is_admin:true};const calls=[];
 const ok=await testAdminNotification(admin,async(method,body)=>{calls.push(method);return method==='getMe'?{username:'mid3dim_bot'}:{message_id:1}});
 assert.equal(ok.ok,true);assert.deepEqual(calls,['getMe','sendMessage']);
 const network=await testAdminNotification(admin,async()=>{throw Object.assign(Error('network'),{telegramCode:'TIMEOUT'})});
 assert.equal(network.stage,'getMe');assert.equal(network.code,'TIMEOUT');
 const blocked=await testAdminNotification(admin,async(method)=>{if(method==='getMe')return {username:'mid3dim_bot'};throw Object.assign(Error('blocked'),{telegramCode:'403'})});
 assert.equal(blocked.stage,'sendMessage');assert.equal(blocked.code,'403');assert.equal(blocked.ok,false);
 await assert.rejects(()=>testAdminNotification({id:'43',is_admin:false},async()=>{throw Error('must not be called')}),e=>e.status===403);
});

test('Telegram native HTTPS transport forces IPv4, TLS verification and GET getMe',async()=>{
 const {telegramRequest}=require('./index.js');const {EventEmitter}=require('node:events');
 const calls=[];const request=(options,callback)=>{calls.push(options);const req=new EventEmitter();req.end=()=>{const res=new EventEmitter();res.statusCode=200;res.setEncoding=()=>{};callback(res);res.emit('data',JSON.stringify({ok:true,result:{username:'mid3dim_bot'}}));res.emit('end')};return req};
 const result=await telegramRequest('getMe',{},fakeToken,request);assert.equal(result.username,'mid3dim_bot');assert.equal(calls[0].family,4);assert.equal(calls[0].method,'GET');assert.equal(calls[0].rejectUnauthorized,true);assert.equal(calls[0].hostname,'api.telegram.org');
 await telegramRequest('sendMessage',{text:'test'},fakeToken,request);assert.equal(calls[1].method,'POST');
});
test('Telegram transport reports TCP connection timeout without exposing token',async()=>{
 const {telegramRequest}=require('./index.js');const {EventEmitter}=require('node:events');
 const request=()=>{const req=new EventEmitter();req.end=()=>{const socket=new EventEmitter();req.emit('socket',socket);socket.emit('lookup',null);req.emit('error',Object.assign(Error('private URL'),{code:'ETIMEDOUT'}))};return req};
 await assert.rejects(()=>telegramRequest('getMe',{},fakeToken,request),e=>e.telegramCode==='TIMEOUT'&&e.networkPhase==='TCP'&&!e.message.includes(fakeToken));
});

test('checkout commits independently of Telegram and notification table, retries use same id',async()=>{
 const {addOrder}=require('./index.js');const orders=new Map();let writes=0,uploads=0;
 const sql=async(parts,...args)=>{const q=parts.join('?');
  if(q.includes('mid3dim_order_notifications'))throw Error('queue unavailable');
  if(q.startsWith('SELECT data FROM mid3dim_orders'))return [[...(orders.has(args[0])?[{data:orders.get(args[0])}]:[])]];
  if(q.includes('FROM mid3dim_state'))return [[{revision:'r',data:JSON.stringify(cat.services)}]];
  if(q.startsWith('INSERT INTO mid3dim_orders')){writes++;orders.set(args[0],args[2]);return [[]]}
  throw Error('unexpected query');
 };
 const u={id:'43'};const upload=async()=>{uploads++;return [{key:'photo.jpg',owner:'43'}]};
 const first=await addOrder(sql,req,u,{},upload);
 assert.equal(first.status,'Заказ в обработке');assert.equal(first.noticeQueueReady,false);assert.equal(first.photos.length,1);
 const repeat=await addOrder(sql,req,u,{},upload);assert.equal(repeat.id,first.id);assert.equal(writes,1);assert.equal(uploads,1);
 await assert.rejects(()=>addOrder(sql,req,{id:'44'},{},upload),e=>e.status===409);
});
test('photo and database errors identify stage; no order is saved when photos fail',async()=>{
 const {addOrder}=require('./index.js');let inserted=false;
 const sql=async(parts,...args)=>{const q=parts.join('?');if(q.includes('FROM mid3dim_orders'))return [[]];if(q.includes('FROM mid3dim_state'))return [[{revision:'r',data:JSON.stringify(cat.services)}]];if(q.includes('INSERT INTO mid3dim_orders')){inserted=true;throw Error('DB failure')}throw Error('unexpected query')};
 await assert.rejects(()=>addOrder(sql,req,{id:'43'},{},async()=>{throw Error('storage failure')}),e=>e.status===503&&e.stage==='photos');
 assert.equal(inserted,false);
 await assert.rejects(()=>addOrder(sql,req,{id:'43'},{},async()=>[]),e=>e.status===503&&e.stage==='save');
});

test('repeat customers require at least two issued orders, not two submissions',()=>{
 const {calculateStats}=require('./index.js');
 const rows=[{userId:'43',status:'Заказ выдан'},{userId:'43',status:'Завершено'},{userId:'44',status:'Заказ выдан'},{userId:'44',status:'Заказ в работе'},{userId:'45',status:'Заказ отменён'},{userId:'45',status:'Заказ отменён'}];
 const s=calculateStats([],rows);
 assert.equal(s.returning,1);assert.equal(s.completed,3);assert.equal(s.submitted,6);
});
test('test cleanup selects only oldest cancelled order with matching admin owner and newer figurine',()=>{
 const {selectTestOrder}=require('./index.js');const admin=new Set(['42']);
 const row=(id,created,status,userId='42',productName='Фигурка')=>({id,created,data:JSON.stringify({id,date:created,userId,status,productName})});
 const first=row('first-test','2026-12-01T10:00:00Z','Заказ отменён');
 const real=row('second-real','2026-12-02T10:00:00Z','Заказ в работе');
 assert.equal(selectTestOrder([real,first],admin).id,first.id);
 assert.equal(selectTestOrder([first,real,row('third','2026-12-03T10:00:00Z','Заказ в обработке')],admin),null);
 assert.equal(selectTestOrder([first],admin),null);
 assert.equal(selectTestOrder([first,{...real,data:JSON.stringify({...JSON.parse(real.data),userId:'43'})}],admin),null);
 assert.equal(selectTestOrder([first,real],new Set(['44'])),null);
 assert.equal(selectTestOrder([row('first-test',first.created,'Заказ выдан'),real],admin),null);
 assert.equal(selectTestOrder([first,row('second-real',real.created,'Заказ отменён')],admin),null);
});

test('gateway web hosting serves only explicitly allowlisted assets',()=>{
 const {serveWeb}=require('./index.js');
 const read=(file,encoding)=>{assert.equal(encoding,'utf8');return file};
 const html=serveWeb('/',read),js=serveWeb('/backend/client-v107.js',read);
 assert.equal(html.statusCode,200);assert.equal(html.headers['Content-Type'],'text/html; charset=utf-8');assert.ok(html.body.endsWith('/web/index.html'));
 assert.equal(js.headers['Content-Type'],'application/javascript; charset=utf-8');assert.ok(js.body.endsWith('/web/client-v107.js'));
 for(const path of ['/backend/index.js','/backend/seed.json','/../index.js','/api/orders','/__proto__','/constructor'])assert.equal(serveWeb(path,()=>{throw Error('must not read')}),null);
});

test('message ID is persisted with a pending notification and without Telegram access',()=>{
 const {transitionOrder}=require('./index.js');
 const o=orderData(req,cat,{id:'43'}),u={id:'43',is_admin:false};
 const result=transitionOrder(o,{revision:o.revision,action:'message',messageId:'message-123456',text:'Hello',savedPhotos:[]},u);
 const m=result.order.messages[0];assert.equal(m.id,'message-123456');assert.equal(m.actorId,'43');assert.equal(m.notice.state,'pending');
});
test('catalog reads all public sections with a single query',async()=>{
 const {catalog}=require('./index.js');let queries=0;
 const sql=async()=>{queries++;return [['services','products','works','header','stories','courses'].map(section=>({section,revision:'r',data:JSON.stringify(section==='header'?{brand:'3Dim'}:[])}))]};
 const c=await catalog(sql);assert.equal(c.header.brand,'3Dim');assert.equal(c.revisions.stories,'r');assert.equal(queries,1);
});

test('background message is durable and idempotent before any Telegram send',async()=>{
 const {changeOrder}=require('./index.js');
 const u={id:'43',is_admin:false};
 let stored=orderData(req,cat,u),writes=0,notices=0;
 const sql=async(parts,...args)=>{
  const q=parts.join('?');
  if(q.startsWith('SELECT data FROM mid3dim_orders'))return [[{data:JSON.stringify(stored)}]];
  if(q.startsWith('UPDATE mid3dim_orders')){stored=JSON.parse(args[0]);writes++;return [[]]}
  throw Error('unexpected query '+q);
 };
 sql.begin=fn=>fn(sql);
 const input={action:'message',revision:stored.revision,messageId:'message-unique-01',text:'Hi',photos:[],asCustomer:true};
 const send=async()=>{notices++};
 await changeOrder(sql,stored.id,input,u,{},send);
 await changeOrder(sql,stored.id,input,u,{},send);
 assert.equal(stored.messages.length,1);assert.equal(writes,1);assert.equal(notices,0);
 assert.equal(stored.messages[0].notice.state,'pending');
});

test('training catalog validates fields and request uses current server terms',async()=>{
 const {normalize,trainingRequestData}=require('./index.js');
 const rows=await normalize('courses',seed.courses,{});assert.equal(rows.length,10);
 const course=rows[0],input={requestId:'training-test',courseId:course.id,title:course.title,price:course.price,duration:course.duration,format:course.format,name:'Test',phone:'9082015560'};
 const item=trainingRequestData(input,course,{id:'43'});assert.equal(item.price,course.price);assert.equal(item.phone,'+79082015560');assert.equal(item.status,'Новая');
 assert.throws(()=>trainingRequestData({...input,price:1},course,{id:'43'}),e=>e.status===409);
});
test('training inbox is restricted before database access',async()=>{
 const {listTrainingRequests}=require('./index.js');
 await assert.rejects(()=>listTrainingRequests(()=>{throw Error('must not query')},{id:'43',is_admin:false}),e=>e.status===403);
});
