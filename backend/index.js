"use strict";
(function(){
const crypto=require('node:crypto');
const seed=require('./seed.json');
const BASE='https://d5d41j9qs7563hjr83ge.wnq2w1o5.apigw.yandexcloud.net';
const ORIGIN='https://fluffykingrus.github.io';
const APP='https://fluffykingrus.github.io/3Dim/?live=1';
const PUBLIC=['services','products','works','header','stories'];
const STATUS=['Новая','На рассмотрении','Согласовано','Завершено','Отклонено'];
const ICONS=['figure','gear','model','idea','toy','dish','tree','mechanism'];
const fail=(status,message)=>{const e=new Error(message);e.status=status;throw e};
const str=(v,max,required=true)=>{if(typeof v!=='string'||v.length>max||required&&!v.trim())fail(400,'Проверьте текстовые поля');return v.trim()};
const price=v=>{if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>10000000||Math.abs(v*100-Math.round(v*100))>0.00001)fail(400,'Некорректная цена');return Math.round(v*100)/100};
const icon=v=>ICONS.includes(v)?v:'model';
const tone=v=>['warm','cool',''].includes(v)?v:'';
const uuid=()=>crypto.randomUUID();
const adminIds=()=>new Set((process.env.ADMIN_IDS||'').split(',').map(s=>s.trim()).filter(s=>/^\d+$/.test(s)));
function authenticate(raw,token=process.env.TG_TOKEN,now=Math.floor(Date.now()/1000)){
 if(!token||typeof raw!=='string'||!raw||raw.length>16000)fail(401,'Откройте приложение в Telegram');
 const p=new URLSearchParams(raw);if(new Set(p.keys()).size!==[...p.keys()].length)fail(401,'Некорректная авторизация');
 const hash=p.get('hash');if(!/^[a-f0-9]{64}$/i.test(hash||''))fail(401,'Некорректная авторизация');
 p.delete('hash');const data=[...p.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+'='+v).join('\n');
 const key=crypto.createHmac('sha256','WebAppData').update(token).digest();
 const expected=crypto.createHmac('sha256',key).update(data).digest();
 if(!crypto.timingSafeEqual(expected,Buffer.from(hash,'hex')))fail(401,'Некорректная авторизация');
 const date=Number(p.get('auth_date'));if(!Number.isSafeInteger(date)||date>now+30||now-date>86400)fail(401,'Сессия устарела, откройте приложение заново');
 let user;try{user=JSON.parse(p.get('user'))}catch{fail(401,'Некорректная авторизация')}
 if(!Number.isSafeInteger(user?.id)||user.id<=0)fail(401,'Некорректная авторизация');
 return {id:String(user.id),name:[user.first_name,user.last_name].filter(x=>typeof x==='string').join(' ').slice(0,100)||'Клиент',is_admin:adminIds().has(String(user.id))};
}
function assertAdmin(u){if(!u.is_admin)fail(403,'Доступ запрещён')}
function parseBody(event){const raw=event.isBase64Encoded?Buffer.from(event.body||'','base64').toString():event.body||'{}';if(raw.length>1500000)fail(413,'Файл слишком большой');try{const v=JSON.parse(raw);if(!v||Array.isArray(v)||typeof v!=='object')throw Error();return v}catch{fail(400,'Некорректный запрос')}}
let dbPromise;
async function database(){
 if(!dbPromise)dbPromise=(async()=>{
  const [{Driver},{query},{MetadataCredentialsProvider}]=await Promise.all([import('@ydbjs/core'),import('@ydbjs/query'),import('@ydbjs/auth/metadata')]);
  const endpoint=(process.env.YDB_ENDPOINT||'').split('?')[0].replace(/\/$/,'');
  const db=process.env.YDB_DATABASE;if(!endpoint||!db)throw Error('DB configuration absent');
  const driver=new Driver(endpoint+db,{credentialsProvider:new MetadataCredentialsProvider()});
  await driver.ready();const sql=query(driver,{poolOptions:{maxSize:4}});
  await sql`CREATE TABLE IF NOT EXISTS mid3dim_state (section Utf8 NOT NULL, revision Utf8, data Utf8, PRIMARY KEY(section))`;
  await sql`CREATE TABLE IF NOT EXISTS mid3dim_orders (id Utf8 NOT NULL, created Utf8, data Utf8, PRIMARY KEY(id))`;
  await sql`CREATE TABLE IF NOT EXISTS mid3dim_reviews (id Utf8 NOT NULL, created Utf8, data Utf8, PRIMARY KEY(id))`;
  await sql`CREATE TABLE IF NOT EXISTS mid3dim_contacts (id Utf8 NOT NULL, phone Utf8, PRIMARY KEY(id))`;
  return sql;
 })().catch(e=>{dbPromise=null;throw e});
 return dbPromise;
}
async function storage(ctx,method,key,body,type){
 const token=ctx?.token?.access_token;if(!token||!process.env.S3_BUCKET)throw Error('Storage credentials absent');
 const url='https://storage.yandexcloud.net/'+encodeURIComponent(process.env.S3_BUCKET)+'/'+key;
 const headers={Authorization:'Bearer '+token};if(type)headers['Content-Type']=type;
 const res=await fetch(url,{method,headers,body,signal:AbortSignal.timeout(10000)});
 if(!res.ok)throw Error('Object Storage HTTP '+res.status);return res;
}
async function image(value,ctx,required=false){
 if(!value){if(required)fail(400,'Добавьте фото');return ''}
 if(typeof value!=='string')fail(400,'Некорректное фото');
 if(value.startsWith(BASE+'/api/media/')&&/^[a-f0-9]{64}\.(jpg|png|webp)$/.test(value.slice((BASE+'/api/media/').length)))return value;
 const m=/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(value);
 if(!m||m[2].length>1300000)fail(400,'Фото должно быть JPEG, PNG или WebP до 950 КБ');
 const buf=Buffer.from(m[2],'base64');
 const valid=m[1]==='jpeg'?buf[0]===255&&buf[1]===216:m[1]==='png'?buf.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):buf.toString('ascii',0,4)==='RIFF'&&buf.toString('ascii',8,12)==='WEBP';
 if(!valid||buf.length>950000)fail(400,'Некорректный формат фото');
 const ext=m[1]==='jpeg'?'jpg':m[1],key=crypto.createHash('sha256').update(buf).digest('hex')+'.'+ext;
 await storage(ctx,'PUT','media/'+key,buf,'image/'+m[1]);return BASE+'/api/media/'+key;
}
async function normalize(section,v,ctx){
 if(section==='header')return {brand:str(v?.brand,28),slogan:str(v?.slogan,65)};
 if(!Array.isArray(v)||v.length>500)fail(400,'Некорректный список');
 if(section==='stories'){
  if(v.length>30)fail(400,'Не более 30 сторис');
  const result=[];
  for(const s of v){
   if(!s||typeof s.visible!=='boolean')fail(400,'Некорректная сторис');
   const informational=s.id==='story-about';
   if(!informational&&(!Number.isInteger(s.category)||!seed.services[s.category]))fail(400,'Некорректная сторис');
   if(informational&&s.category!==null)fail(400,'Информационная сторис не привязана к услуге');
   const item={id:s.id?str(s.id,80):uuid(),title:str(s.title,60),desc:str(s.desc,1000),category:informational?null:s.category,icon:icon(s.icon||(informational?'idea':seed.services[s.category].icon)),tone:tone(s.tone),photo:await image(s.photo,ctx),visible:s.visible};
   if(informational){item.info={};for(const key of ['about','timing','interaction','cdek','ozon','avito'])item.info[key]=str(s.info?.[key]??'',2000,false)}
   result.push(item);
  }
  if(new Set(result.map(s=>s.id)).size!==result.length)fail(400,'Повторяющийся идентификатор');
  return result;
 }
 if(section==='services'){if(v.length!==seed.services.length)fail(400,'Нельзя менять количество категорий');return v.map((s,i)=>{if(!Array.isArray(s.opts)||s.opts.length>40)fail(400,'Некорректные опции');return {id:'service-'+i,title:str(s.title,100),desc:str(s.desc,500),price:price(s.price),icon:seed.services[i].icon,tone:tone(s.tone),opts:s.opts.map(o=>{if(!Array.isArray(o)||o.length!==2)fail(400,'Некорректная опция');return [str(o[0],100),price(o[1])]})}})}
 if(section==='finance')return v.map(e=>{if(!['income','expense'].includes(e.kind)||!Number.isSafeInteger(e.cents)||e.cents<1||e.cents>100000000000||!/^\d{4}-\d{2}-\d{2}$/.test(e.date))fail(400,'Некорректная финансовая запись');return {id:str(e.id,80),kind:e.kind,cents:e.cents,date:e.date,comment:str(e.comment,1000)}});
 if(!['products','works'].includes(section))fail(400,'Неизвестный раздел');
 const result=[];for(const item of v){
  const p={id:item.id?str(item.id,80):uuid(),title:str(item.title,100),desc:str(item.desc,1000),icon:icon(item.icon),tone:tone(item.tone)};
  if(section==='products'){p.price=price(item.price);p.available=item.available===true;p.photo=await image(item.photo,ctx,true)}
  else {if(!Number.isInteger(item.category)||!seed.services[item.category]||!['photo','render','demo'].includes(item.kind))fail(400,'Некорректная категория');p.category=item.category;p.kind=item.kind;p.photo=await image(item.photo,ctx,item.kind!=='demo')}
  result.push(p);
 }
 if(new Set(result.map(x=>x.id)).size!==result.length)fail(400,'Повторяющийся идентификатор');
 return result;
}
async function readState(sql,section){const [rows]=await sql`SELECT revision,data FROM mid3dim_state WHERE section=${section}`;const r=rows[0];return r?{revision:r.revision,value:JSON.parse(r.data)}:null}
const sampleReviews=[{"id":"demo-1","name":"Анна","rating":5,"text":"Заказала фигурку по фотографии в подарок. Очень понравились детали и аккуратная покраска!","icon":"figure","demo":true},{"id":"demo-2","name":"Алексей","rating":5,"text":"Нужна была маленькая деталь, которую нигде не продавали. Получилось отлично, всё подошло.","icon":"gear","demo":true},{"id":"demo-3","name":"Мария","rating":5,"text":"Получились замечательные ёлочные игрушки с именами. Отличная идея для подарка!","icon":"tree","demo":true}];
async function initializeSampleReviews(sql){
 const marker='sample_reviews_v091';
 if(await readState(sql,marker))return;
 await sql.begin(async tx=>{
  if(await readState(tx,marker))return;
  for(const review of sampleReviews){
   const id=review.id,created='1970-01-01T00:00:00.000Z';
   const [rows]=await tx`SELECT id FROM mid3dim_reviews WHERE id=${id}`;
   if(!rows.length)await tx`INSERT INTO mid3dim_reviews (id,created,data) VALUES (${id},${created},${JSON.stringify({...review,demo:true,created})})`;
  }
  await tx`INSERT INTO mid3dim_state (section,revision,data) VALUES (${marker},${uuid()},${'true'})`;
 });
}
async function initialize(sql,ctx){
 for(const section of [...PUBLIC,'finance']){
  if(await readState(sql,section))continue;
  const value=await normalize(section,section==='finance'?[]:seed[section],ctx);
  await sql.begin(async tx=>{if(!await readState(tx,section))await tx`INSERT INTO mid3dim_state (section,revision,data) VALUES (${section},${uuid()},${JSON.stringify(value)})`});
 }
}
async function migrateSlogan(sql){
 const marker='header_slogan_v092';
 if(await readState(sql,marker))return;
 await sql.begin(async tx=>{
  if(await readState(tx,marker))return;
  const current=await readState(tx,'header');
  if(current?.value?.slogan==='Сделай то, чего не купить'){
   const next={...current.value,slogan:'Сделаем то, чего не купить'};
   await tx`UPDATE mid3dim_state SET revision=${uuid()},data=${JSON.stringify(next)} WHERE section=${'header'}`;
  }
  await tx`INSERT INTO mid3dim_state (section,revision,data) VALUES (${marker},${uuid()},${'true'})`;
 });
}
function upgradeStories(value){
 const defaults=seed.stories;
 const byId=new Map(value.map(s=>[s.id,s]));
 if(!byId.has('story-about'))byId.set('story-about',defaults.find(s=>s.id==='story-about'));
 const repair=byId.get('story-repair');
 if(repair?.title==='Сломалась техника?'){const next=defaults.find(s=>s.id==='story-repair');byId.set(repair.id,{...repair,title:next.title,desc:repair.desc==="Не спеши покупать новую. Изготовим подходящую пластиковую деталь по образцу или размерам. Возможность применения зависит от нагрузки и условий работы."?next.desc:repair.desc})}
 const ids=defaults.map(s=>s.id);
 return [...ids.filter(id=>byId.has(id)).map(id=>byId.get(id)),...value.filter(s=>!ids.includes(s.id))];
}
async function migrateStoriesV094(sql){
 const marker='stories_v094';
 if(await readState(sql,marker))return;
 await sql.begin(async tx=>{
  if(await readState(tx,marker))return;
  const current=await readState(tx,'stories');
  if(current){const next=upgradeStories(current.value);if(JSON.stringify(next)!==JSON.stringify(current.value))await tx`UPDATE mid3dim_state SET revision=${uuid()},data=${JSON.stringify(next)} WHERE section=${'stories'}`}
  await tx`INSERT INTO mid3dim_state (section,revision,data) VALUES (${marker},${uuid()},${'true'})`;
 });
}
let initPromise;
async function ensureInitialized(sql,ctx){if(!initPromise)initPromise=initialize(sql,ctx).then(()=>initializeSampleReviews(sql)).then(()=>migrateSlogan(sql)).then(()=>migrateStoriesV094(sql)).catch(e=>{initPromise=null;throw e});return initPromise}
async function saveState(sql,section,b,ctx){
 const value=await normalize(section,b.value,ctx),rev=uuid();
 return sql.begin(async tx=>{const current=await readState(tx,section);if(!current||current.revision!==b.revision)fail(409,'Данные изменились. Обновите приложение');await tx`UPDATE mid3dim_state SET revision=${rev},data=${JSON.stringify(value)} WHERE section=${section}`;return {revision:rev,value}});
}
async function catalog(sql){const result={},revisions={};for(const section of PUBLIC){const r=await readState(sql,section);if(!r)throw Error('Uninitialized');result[section]=r.value;revisions[section]=r.revision}return {...result,revisions}}
async function listReviews(sql){const [rows]=await sql`SELECT data FROM mid3dim_reviews ORDER BY created DESC LIMIT 200`;return rows.map(r=>JSON.parse(r.data))}
async function listOrders(sql){const [rows]=await sql`SELECT data FROM mid3dim_orders ORDER BY created DESC LIMIT 500`;return rows.map(r=>JSON.parse(r.data))}
async function telegram(method,body){if(!process.env.TG_TOKEN)throw Error('Telegram not configured');const res=await fetch('https://api.telegram.org/bot'+process.env.TG_TOKEN+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(6000)});if(!res.ok)throw Error('Telegram HTTP '+res.status);const data=await res.json();if(!data.ok)throw Error('Telegram rejected request');return data.result}
function orderData(b,c,u){const fixed=b.fixed===true;const list=fixed?c.products:c.services;const item=list.find(x=>x.id===b.itemId);if(!item||fixed&&!item.available)fail(409,'Изделие недоступно. Обновите каталог');
 const phone=str(b.phone,40);if(!/^\+?[\d\s()-]+$/.test(phone)||phone.replace(/\D/g,'').length<10||phone.replace(/\D/g,'').length>15)fail(400,'Укажите корректный телефон');
 const comment=str(b.comment??'',2000,!fixed),opts=b.options??[];if(!Array.isArray(opts)||opts.length>40||new Set(opts).size!==opts.length||opts.some(i=>!Number.isInteger(i)||i<0||!item.opts?.[i])||fixed&&opts.length)fail(400,'Некорректные опции');
 const total=(Math.round(item.price*100)+(fixed?0:opts.reduce((s,i)=>s+Math.round(item.opts[i][1]*100),0)))/100;
 return {id:str(b.requestId,80),title:item.title,options:fixed?[]:opts.map(i=>item.opts[i][0]),price:total,fixed,phone,comment,status:'Новая',date:new Date().toISOString(),userId:u.id};
}
function orderMessage(o){
 const amount=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(o.price)+' ₽';
 return ['🟠 Новая заявка 3Dim','№ '+o.id.slice(0,8).toUpperCase(),'','Изделие: '+o.title,
 'Стоимость: '+(o.fixed?'':'от ')+amount,'Телефон: '+o.phone,'Статус: Новая','',
 'Доп. услуги: '+(o.options.join(', ')||'Нет').slice(0,1000),
 'Комментарий: '+(o.comment||'Не указан')].join('\n').slice(0,4000);
}
async function notifyNewOrder(o,send=telegram,ids=adminIds()){
 const text=orderMessage(o);
 const reply_markup={inline_keyboard:[[{text:'Открыть заявки',web_app:{url:APP+'&section=admin&view=orders'}}]]};
 const deliveries=await Promise.allSettled([...ids].map(chat_id=>Promise.resolve().then(()=>send('sendMessage',{chat_id,text,reply_markup}))));
 const failed=deliveries.filter(d=>d.status==='rejected').length;
 if(failed)console.warn('3Dim order notifications: '+failed+' of '+deliveries.length+' failed; order saved');
 else console.info('3Dim order notifications: '+deliveries.length+' delivered');
 return {delivered:deliveries.length-failed,failed};
}
async function addOrder(sql,b,u){
 if(!/^[a-zA-Z0-9-]{16,80}$/.test(b.requestId||''))fail(400,'Некорректный номер заявки');
 const result=await sql.begin(async tx=>{const [rows]=await tx`SELECT data FROM mid3dim_orders WHERE id=${b.requestId}`;if(rows.length){const old=JSON.parse(rows[0].data);if(old.userId!==u.id)fail(409,'Повторный номер заявки');return {order:old,created:false}}
 const c=await catalog(tx);const order=orderData(b,c,u);await tx`INSERT INTO mid3dim_orders (id,created,data) VALUES (${order.id},${order.date},${JSON.stringify(order)})`;return {order,created:true}});
 if(result.created)await notifyNewOrder(result.order);
 return result.order;
}
function respond(status,value,headers={}){return {statusCode:status,headers:{'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'GET,POST,PUT,DELETE,OPTIONS','Access-Control-Allow-Headers':'Content-Type,X-Telegram-Init-Data','Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8',...headers},body:JSON.stringify(value)}}
async function webhook(event,ctx){const expected=process.env.WEBHOOK_SECRET||crypto.createHmac('sha256',process.env.TG_TOKEN||'').update('mid3dim-webhook').digest('hex');const headers=Object.fromEntries(Object.entries(event.headers||{}).map(([k,v])=>[k.toLowerCase(),v]));if(!process.env.TG_TOKEN||headers['x-telegram-bot-api-secret-token']!==expected)fail(403,'Доступ запрещён');const b=parseBody(event),m=b.message;if(m?.chat?.type==='private'&&m.contact&&m.from?.id===m.contact.user_id&&typeof m.contact.phone_number==='string'){const sql=await database(),id=String(m.from.id),phone=m.contact.phone_number;await sql`UPSERT INTO mid3dim_contacts (id,phone) VALUES (${id},${phone})`;return respond(200,{ok:true})}if(m?.chat?.type==='private'&&/^\/start(?:\s|$)/.test(m.text||''))await telegram('sendMessage',{chat_id:m.chat.id,text:'3Dim — мастерская 3D-печати. Откройте каталог, чтобы оформить заказ.',reply_markup:{inline_keyboard:[[{text:'Открыть 3Dim',web_app:{url:APP}}]]}});return respond(200,{ok:true})}
async function handler(event,ctx){
 try{
 const method=event.httpMethod||event.requestContext?.http?.method||'GET',path=(event.path||event.rawPath||'/').split('?')[0];
 const headers=Object.fromEntries(Object.entries(event.headers||{}).map(([k,v])=>[k.toLowerCase(),v]));
 if(method==='OPTIONS')return respond(204,null);
 if(path==='/api/webhook'&&method==='POST')return await webhook(event,ctx);
 if(path.startsWith('/api/media/')&&method==='GET'){
 const key=path.slice('/api/media/'.length);if(!/^[a-f0-9]{64}\.(jpg|png|webp)$/.test(key))fail(404,'Фото не найдено');
 const res=await storage(ctx,'GET','media/'+key);const mime=key.endsWith('.jpg')?'image/jpeg':key.endsWith('.png')?'image/png':'image/webp';
 return {statusCode:200,headers:{'Content-Type':mime,'Cache-Control':'public,max-age=31536000,immutable','X-Content-Type-Options':'nosniff','Access-Control-Allow-Origin':ORIGIN},isBase64Encoded:true,body:Buffer.from(await res.arrayBuffer()).toString('base64')};
 }
 const sql=await database();await ensureInitialized(sql,ctx);
 if(path==='/api/health'&&method==='GET'){const c=await catalog(sql);return respond(200,{ok:true,version:'0.9.4',ydb:true,catalog:c.services.length===8,storage: c.products.every(p=>p.photo.startsWith(BASE+'/api/media/')),telegramConfigured:!!process.env.TG_TOKEN,adminsConfigured:adminIds().size>0})}
 if(path==='/api/catalog'&&method==='GET'){const c=await catalog(sql);return respond(200,{...c,stories:c.stories.filter(s=>s.visible),storySchema:2,reviews:await listReviews(sql)})}
 const u=authenticate(headers['x-telegram-init-data']);
 if(path==='/api/session'&&method==='GET')return respond(200,u);
 if(path==='/api/contact'&&method==='GET'){const [rows]=await sql`SELECT phone FROM mid3dim_contacts WHERE id=${u.id}`;return respond(200,{phone:rows[0]?.phone||null})}
 if(path==='/api/orders'&&method==='POST')return respond(201,{order:await addOrder(sql,parseBody(event),u)});
 if(path==='/api/reviews'&&method==='POST'){
 const b=parseBody(event);if(b.story===true)assertAdmin(u);if(!b.story&&(!Number.isInteger(b.rating)||b.rating<1||b.rating>5))fail(400,'Укажите оценку');
 const review={id:uuid(),name:u.name,rating:b.story?5:b.rating,text:str(b.text,2000),story:b.story===true,photo:await image(b.photo,ctx),created:new Date().toISOString()};
 await sql`INSERT INTO mid3dim_reviews (id,created,data) VALUES (${review.id},${review.created},${JSON.stringify(review)})`;return respond(201,{review});
 }
 assertAdmin(u);
 if(path==='/api/admin'&&method==='GET'){const fin=await readState(sql,'finance');return respond(200,{orders:await listOrders(sql),finance:fin.value,financeRevision:fin.revision,stories:(await readState(sql,'stories')).value,storiesRevision:(await readState(sql,'stories')).revision,storySchema:2})}
 if(path.startsWith('/api/admin/state/')&&method==='PUT'){const section=path.split('/').pop();if(![...PUBLIC,'finance'].includes(section))fail(404,'Раздел не найден');return respond(200,await saveState(sql,section,parseBody(event),ctx))}
 if(path.startsWith('/api/admin/orders/')&&method==='PUT'){const id=path.split('/').pop(),b=parseBody(event);if(!STATUS.includes(b.status))fail(400,'Некорректный статус');const order=await sql.begin(async tx=>{const [rows]=await tx`SELECT data FROM mid3dim_orders WHERE id=${id}`;if(!rows.length)fail(404,'Заявка не найдена');const o=JSON.parse(rows[0].data);o.status=b.status;await tx`UPDATE mid3dim_orders SET data=${JSON.stringify(o)} WHERE id=${id}`;return o});return respond(200,{order})}
 if(path.startsWith('/api/admin/reviews/')&&method==='DELETE'){const id=path.split('/').pop();await sql`DELETE FROM mid3dim_reviews WHERE id=${id}`;return respond(200,{ok:true})}
 fail(404,'Метод не найден');
 }catch(e){if(!e.status)console.error('3Dim request failed',e.name,typeof e.code==='number'?e.code:'');return respond(e.status||503,{error:e.status?e.message:'Сервис временно недоступен'})}
}
module.exports={handler,authenticate,orderData,normalize,assertAdmin,orderMessage,notifyNewOrder,upgradeStories};
})();
