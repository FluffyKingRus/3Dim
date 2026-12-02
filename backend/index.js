"use strict";
(function(){
const crypto=require('node:crypto');
const seed=require('./seed.json');
const BASE='https://d5d41j9qs7563hjr83ge.wnq2w1o5.apigw.yandexcloud.net';
const ORIGIN='https://fluffykingrus.github.io';
const APP=BASE+'/?live=1';
const PUBLIC=['services','products','works','header','stories','courses'];
const STATUS=['Заказ в обработке','Изменилась цена','Уточняем детали','Заказ в работе','Заказ готов','Заказ отправлен','Заказ выдан','Заказ отменён'];
const ICONS=['figure','gear','model','idea','toy','dish','tree','mechanism'];
const fail=(status,message)=>{const e=new Error(message);e.status=status;throw e};
const str=(v,max,required=true)=>{if(typeof v!=='string'||v.length>max||required&&!v.trim())fail(400,'Проверьте текстовые поля');return v.trim()};
const price=v=>{if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>10000000||Math.abs(v*100-Math.round(v*100))>0.00001)fail(400,'Некорректная цена');return Math.round(v*100)/100};
const icon=v=>ICONS.includes(v)?v:'model';
const tone=v=>['warm','cool',''].includes(v)?v:'';
const uuid=()=>crypto.randomUUID();
const adminIds=()=>new Set((process.env.ADMIN_IDS||'').split(/[\s,;]+/).map(s=>s.trim()).filter(s=>/^\d+$/.test(s)));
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
  await sql`CREATE TABLE IF NOT EXISTS mid3dim_visitors (id Utf8 NOT NULL, PRIMARY KEY(id))`;
  await sql`CREATE TABLE IF NOT EXISTS mid3dim_order_notifications (id Utf8 NOT NULL, orderId Utf8, recipient Utf8, state Utf8, lease Utf8, attempts Utf8, PRIMARY KEY(id))`;
  await sql`CREATE TABLE IF NOT EXISTS mid3dim_training_requests (id Utf8 NOT NULL, created Utf8, data Utf8, PRIMARY KEY(id))`;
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
 if(section==='courses'){
  if(v.length>50)fail(400,'Не более 50 курсов');
  const result=[];for(const x of v){const id=x.id?str(x.id,80):uuid();if(!orderIdOk(id))fail(400,'Некорректный ID курса');result.push({id,title:str(x.title,150),price:price(x.price),duration:str(x.duration,150),format:str(x.format,200),desc:str(x.desc??'',1000,false),photo:await image(x.photo,ctx)});}
  if(new Set(result.map(x=>x.id)).size!==result.length)fail(400,'Повтор курса');return result;
 }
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
 const [sections]=await sql`SELECT section FROM mid3dim_state`;
 const existing=new Set(sections.map(r=>r.section));
 for(const section of [...PUBLIC,'finance']){
  if(existing.has(section))continue;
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

const CLEANUP_MARKER='order_test_cleanup_v106';
function selectTestOrder(rows,admins){
 if(rows.length!==2)return null;
 const pair=rows.map(r=>({row:r,order:normalizeOrder(JSON.parse(r.data))})).sort((a,b)=>String(a.row.created).localeCompare(String(b.row.created)));
 const [first,second]=pair;
 const a=first.order,b=second.order;
 if(!orderIdOk(first.row.id)||!orderIdOk(second.row.id)||a.id!==first.row.id||b.id!==second.row.id||a.id===b.id)return null;
 const createdA=Date.parse(first.row.created),createdB=Date.parse(second.row.created);
 if(!Number.isFinite(createdA)||!Number.isFinite(createdB)||createdA>=createdB)return null;
 if(String(a.userId)!==String(b.userId)||!admins.has(String(a.userId)))return null;
 if(a.status!=='Заказ отменён'||b.status==='Заказ отменён'||!STATUS.includes(b.status)||!(/фигурк/i.test(b.productName||b.title||'')))return null;
 return first.row;
}
async function cleanupTestOrder(sql){
 if(await readState(sql,CLEANUP_MARKER))return;
 await sql.begin(async tx=>{
  if(await readState(tx,CLEANUP_MARKER))return;
  const [rows]=await tx`SELECT id,created,data FROM mid3dim_orders ORDER BY created ASC LIMIT 3`;
  const target=selectTestOrder(rows,adminIds());
  const record=target?{status:'removed',backup:{id:target.id,created:target.created,data:target.data}}:{status:'skipped'};
  // Preserve a private backup, remove only the precisely selected test order and its queued notices.
  if(target){
   await tx`DELETE FROM mid3dim_order_notifications WHERE orderId=${target.id}`;
   await tx`DELETE FROM mid3dim_orders WHERE id=${target.id}`;
  }
  await tx`INSERT INTO mid3dim_state (section,revision,data) VALUES (${CLEANUP_MARKER},${uuid()},${JSON.stringify(record)})`;
 });
}
async function cleanupStatus(sql){const state=await readState(sql,CLEANUP_MARKER);return state?.value?.status||'pending'}

let initPromise;
async function ensureInitialized(sql,ctx){if(!initPromise)initPromise=initialize(sql,ctx).then(()=>initializeSampleReviews(sql)).then(()=>migrateSlogan(sql)).then(()=>migrateStoriesV094(sql)).then(()=>cleanupTestOrder(sql).catch(e=>{console.warn('3Dim test order cleanup failed',e?.name||'Error')})).catch(e=>{initPromise=null;throw e});return initPromise}
async function saveState(sql,section,b,ctx){
 const value=await normalize(section,b.value,ctx),rev=uuid();
 return sql.begin(async tx=>{const current=await readState(tx,section);if(!current||current.revision!==b.revision)fail(409,'Данные изменились. Обновите приложение');await tx`UPDATE mid3dim_state SET revision=${rev},data=${JSON.stringify(value)} WHERE section=${section}`;return {revision:rev,value}});
}
async function catalog(sql){
 const [rows]=await sql`SELECT section,revision,data FROM mid3dim_state WHERE section IN (${'services'},${'products'},${'works'},${'header'},${'stories'},${'courses'})`;
 const result={},revisions={};for(const r of rows){if(!PUBLIC.includes(r.section))continue;result[r.section]=JSON.parse(r.data);revisions[r.section]=r.revision}
 if(PUBLIC.some(section=>!Object.prototype.hasOwnProperty.call(result,section)))throw Error('Uninitialized');
 return {...result,revisions};
}
async function listReviews(sql){const [rows]=await sql`SELECT data FROM mid3dim_reviews ORDER BY created DESC LIMIT 200`;return rows.map(r=>JSON.parse(r.data))}

async function recordVisitor(sql,u){
 await sql`UPSERT INTO mid3dim_visitors (id) VALUES (${u.id})`;
}
function calculateStats(visitorIds,orderRows){
 const visitors=new Set(visitorIds.filter(id=>typeof id==='string'&&/^\d+$/.test(id))),customers=new Map(),completedCustomers=new Map();
 let submitted=0,completed=0,active=0;
 for(const raw of orderRows){
  const o=normalizeOrder(raw);submitted++;
  if(o.status==='Заказ выдан')completed++;
  else if(o.status!=='Заказ отменён')active++;
  const id=String(o.userId??'');
  if(/^\d+$/.test(id)){visitors.add(id);customers.set(id,(customers.get(id)||0)+1);if(o.status==='Заказ выдан')completedCustomers.set(id,(completedCustomers.get(id)||0)+1)}
 }
 const returning=[...completedCustomers.values()].filter(n=>n>=2).length;
 return {visitors:visitors.size,submitted,completed,active,returning,conversion:visitors.size?Math.round(customers.size/visitors.size*1000)/10:0};
}
async function adminStats(sql,u){
 assertAdmin(u);
 // Read all pages, not the existing admin order list limited to 500 entries.
 // Include proven historical visitors from orders without inventing earlier anonymous visits.
 const visitorIds=[],orderRows=[];
 let cursor='';
 for(;;){
  const [rows]=await sql`SELECT id FROM mid3dim_visitors WHERE id > ${cursor} ORDER BY id LIMIT 200`;
  for(const r of rows)visitorIds.push(r.id);
  if(rows.length<200)break;cursor=rows[rows.length-1].id;
 }
 cursor='';
 for(;;){
  const [rows]=await sql`SELECT id,data FROM mid3dim_orders WHERE id > ${cursor} ORDER BY id LIMIT 200`;
  for(const r of rows)orderRows.push(JSON.parse(r.data));
  if(rows.length<200)break;cursor=rows[rows.length-1].id;
 }
 return calculateStats(visitorIds,orderRows);
}

async function listOrders(sql){const [rows]=await sql`SELECT data FROM mid3dim_orders ORDER BY created DESC LIMIT 500`;return rows.map(r=>normalizeOrder(JSON.parse(r.data)))}
function telegramFailure(code,message,phase,elapsed){const err=new Error(message);err.telegramCode=String(code);if(phase)err.networkPhase=phase;if(Number.isFinite(elapsed))err.elapsed=elapsed;return err}
function telegramRequest(method,body,token,request=require('node:https').request){
 if(!token)throw telegramFailure('TOKEN_MISSING','Telegram not configured');
 if(!['getMe','sendMessage'].includes(method))throw telegramFailure('METHOD','Unsupported Telegram method');
 return new Promise((resolve,reject)=>{
  const started=Date.now();let phase='DNS';
  const payload=method==='getMe'?null:JSON.stringify(body||{});
  const options={hostname:'api.telegram.org',port:443,path:'/bot'+token+'/'+method,method:payload===null?'GET':'POST',family:4,agent:false,servername:'api.telegram.org',rejectUnauthorized:true,signal:AbortSignal.timeout(11000),headers:payload===null?{Accept:'application/json'}:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload),Accept:'application/json'}};
  const req=request(options,res=>{
   phase='HTTP';let raw='';res.setEncoding('utf8');
   res.on('data',chunk=>{raw+=chunk;if(raw.length>1024*1024)req.destroy()});
   res.on('error',()=>reject(telegramFailure('NETWORK','Telegram response interrupted',phase,Date.now()-started)));
   res.on('end',()=>{
    let data;try{data=JSON.parse(raw)}catch{reject(telegramFailure(res.statusCode||'BAD_RESPONSE','Telegram invalid response',phase,Date.now()-started));return}
    if(res.statusCode<200||res.statusCode>=300||!data.ok){const code=data.error_code||res.statusCode;reject(telegramFailure(code,'Telegram HTTP '+code,phase,Date.now()-started));return}
    resolve(data.result);
   });
  });
  req.on('socket',socket=>{socket.once('lookup',err=>{if(!err)phase='TCP'});socket.once('connect',()=>{phase='TLS'});socket.once('secureConnect',()=>{phase='RESPONSE'})});
  req.on('error',e=>{
   const code=e?.code==='ABORT_ERR'||e?.name==='AbortError'||e?.code==='ETIMEDOUT'?'TIMEOUT':['ENOTFOUND','EAI_AGAIN','ECONNREFUSED','ECONNRESET','ENETUNREACH','EHOSTUNREACH','CERT_HAS_EXPIRED','UNABLE_TO_VERIFY_LEAF_SIGNATURE','ERR_TLS_CERT_ALTNAME_INVALID'].includes(e?.code)?e.code:'NETWORK';
   reject(telegramFailure(code,'Telegram network '+code,phase,Date.now()-started));
  });
  req.end(payload===null?undefined:payload);
 });
}
async function telegram(method,body){return telegramRequest(method,body,process.env.TG_TOKEN)}

const CLOSED=new Set(['Заказ выдан','Заказ отменён']);
const ACTION_STATUS=new Set(['Изменилась цена','Уточняем детали']);
const OLD_STATUS={'Новая':'Заказ в обработке','На рассмотрении':'Заказ в обработке','Согласовано':'Заказ в обработке','Завершено':'Заказ выдан','Отклонено':'Заказ отменён'};
const orderIdOk=id=>typeof id==='string'&&/^[a-zA-Z0-9-]{1,80}$/.test(id);
const privateKeyOk=k=>typeof k==='string'&&/^[a-f0-9]{64}\.jpg$/.test(k);
function normalizePhone(value){
 const raw=str(value,40);if(!/^\+?[\d\s()-]+$/.test(raw))fail(400,'Укажите корректный телефон');
 let digits=raw.replace(/\D/g,'');
 if(!raw.startsWith('+')&&digits.length===10&&digits.startsWith('9'))digits='7'+digits;
 else if(!raw.startsWith('+')&&digits.length===11&&digits.startsWith('8'))digits='7'+digits.slice(1);
 if(digits.length<10||digits.length>15)fail(400,'Укажите корректный телефон');
 if(digits.startsWith('7')&&digits.length!==11)fail(400,'Укажите 11 цифр российского номера');
 return '+'+digits;
}
function canEditOrder(o){return !o.productionStart&&['Заказ в обработке','Изменилась цена','Уточняем детали'].includes(o.status)}

function deliveryData(v){
 if(!v||!['pickup','delivery'].includes(v.method))fail(400,'Укажите способ получения');
 if(v.method==='pickup')return {method:'pickup'};
 return {method:'delivery',service:str(v.service,100),recipient:str(v.recipient,200),address:str(v.address,500),postcode:str(v.postcode,30)};
}
function normalizeOrder(o){
 return {...o,status:OLD_STATUS[o.status]||o.status,category:o.category||o.title,productName:o.productName||o.title,basePrice:o.basePrice??o.price,discount:o.discount??null,photos:o.photos||[],delivery:o.delivery||{method:'pickup'},messages:o.messages||[],history:o.history||[],revision:o.revision||'legacy',statusAt:o.statusAt||o.date,productionStart:o.productionStart||null,plannedEnd:o.plannedEnd||null};
}
function assertOwner(o,u){if(!u.is_admin&&String(o.userId)!==String(u.id))fail(404,'Заказ не найден')}
async function readOrder(sql,id,u){if(!orderIdOk(id))fail(404,'Заказ не найден');const [rows]=await sql`SELECT data FROM mid3dim_orders WHERE id=${id}`;if(!rows.length)fail(404,'Заказ не найден');const o=normalizeOrder(JSON.parse(rows[0].data));assertOwner(o,u);return o}
async function listMyOrders(sql,u){const [rows]=await sql`SELECT data FROM mid3dim_orders ORDER BY created DESC`;return rows.map(r=>normalizeOrder(JSON.parse(r.data))).filter(o=>String(o.userId)===u.id)}
async function orderPhotos(values,ctx,id,u){
 if(values==null)return [];
 if(!Array.isArray(values)||values.length>5)fail(400,'До пяти фотографий');
 const files=new Map();
 for(const v of values){
  const m=typeof v==='string'&&/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(v);
  if(!m||m[1].length>320000)fail(400,'Фото должно быть JPEG до 240 КБ');
  const buf=Buffer.from(m[1],'base64');if(buf.length<4||buf.length>240000||buf[0]!==255||buf[1]!==216||buf[buf.length-2]!==255||buf[buf.length-1]!==217)fail(400,'Некорректное фото');
  const key=crypto.createHash('sha256').update(buf).digest('hex')+'.jpg';files.set(key,buf);
 }
 await Promise.all([...files].map(([key,buf])=>storage(ctx,'PUT','orders/'+id+'/'+u.id+'/'+key,buf,'image/jpeg')));
 return [...files.keys()].map(key=>({key,owner:u.id}));
}
function deadline(v,start){
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))fail(400,'Укажите плановую дату');
 const end=Date.parse(v+'T23:59:59+07:00');
 if(!Number.isFinite(end)||new Date(end+7*3600000).toISOString().slice(0,10)!==v||end<=Date.parse(start))fail(400,'Плановая дата должна быть позже начала работы');
 return v;
}
function history(o,u,event,detail,now){o.history.push({at:now,actor:u.is_admin?'admin':'client',actorId:u.id,actorName:u.name||'',event,detail});}
function setStatus(o,status,u,now){
 if(o.status===status)return;
 const old=o.status;o.status=status;o.statusAt=now;history(o,u,'Статус',old+' → '+status,now);
}
function resumeStatus(o,u,now){const target=o.resumeStatus&&!ACTION_STATUS.has(o.resumeStatus)?o.resumeStatus:'Заказ в обработке';o.resumeStatus=null;o.pendingPrice=null;o.question=null;setStatus(o,target,u,now)}
function transitionOrder(input,b,u,now=new Date().toISOString()){
 const o=normalizeOrder(input);o.history=[...o.history];o.messages=[...o.messages];
 if(b.revision!==o.revision)fail(409,'Заказ изменился. Обновите карточку');
 const action=b.action;
 if(['status','price','discount','deadline','question','shipping'].includes(action))assertAdmin(u);
 if(!u.is_admin&&String(o.userId)!==u.id)fail(404,'Заказ не найден');
 const oldStatus=o.status;
 const adminChange=()=>{if(!ACTION_STATUS.has(o.status))o.resumeStatus=o.status;};
 if(action==='status'){
  if(!STATUS.includes(b.status))fail(400,'Некорректный статус');
  if(b.status==='Изменилась цена'||b.status==='Уточняем детали')fail(400,'Используйте изменение цены или вопрос');
  if(b.status==='Заказ в работе'){const start=o.productionStart&&o.status==='Заказ в работе'?o.productionStart:now;const prev=o.plannedEnd;o.plannedEnd=deadline(b.plannedEnd,start);o.productionStart=start;if(prev!==o.plannedEnd)history(o,u,'Плановый срок',o.plannedEnd,now)}
  if(b.status==='Заказ отправлен'){o.shipping={service:str(b.service,100),track:str(b.track,160),url:trackingUrl(b.url)}}
  if(b.status==='Заказ отменён')o.cancelReason=str(b.reason,1000);
  o.pendingPrice=null;o.question=null;o.resumeStatus=null;setStatus(o,b.status,u,now);
 }else if(action==='price'){
  const amount=price(b.price);if(amount===o.price)fail(400,'Цена не изменилась');
  const reason=str(b.reason??'',1000,false);adminChange();
  o.pendingPrice={old:o.price,new:amount,reason};o.question=null;setStatus(o,'Изменилась цена',u,now);history(o,u,'Предложена цена',o.price+' → '+amount+' ₽ '+reason,now);
 }else if(action==='acceptPrice'||action==='rejectPrice'){
  if(String(o.userId)!==u.id||o.status!=='Изменилась цена'||!o.pendingPrice)fail(409,'Нет ожидающей согласования цены');
  if(action==='acceptPrice'){o.price=o.pendingPrice.new;o.basePrice=o.price;o.discount=null;history(o,u,'Цена согласована',o.price+' ₽',now);resumeStatus(o,u,now)}
  else{o.cancelReason='Клиент не согласовал новую цену';o.pendingPrice=null;o.question=null;o.resumeStatus=null;setStatus(o,'Заказ отменён',u,now)}
 }else if(action==='discount'){
  if(!['amount','percent'].includes(b.kind))fail(400,'Некорректный вид скидки');
  const value=price(b.value),base=price(o.basePrice);
  if((b.kind==='percent'&&value>100)||(b.kind==='amount'&&value>base))fail(400,'Скидка превышает стоимость');
  const amount=b.kind==='percent'?Math.round(base*value)/100:value;
  const previous=o.price;o.discount={kind:b.kind,value,amount};o.price=Math.round((base-amount)*100)/100;
  if(o.pendingPrice){o.pendingPrice=null;resumeStatus(o,u,now)}
  history(o,u,'Скидка',previous+' → '+o.price+' ₽ (−'+amount+' ₽)',now);
 }else if(action==='deadline'){
  if(!o.productionStart)fail(400,'Сначала переведите заказ в работу');
  const previous=o.plannedEnd;o.plannedEnd=deadline(b.plannedEnd,o.productionStart);history(o,u,'Срок изменён',(previous||'не указан')+' → '+o.plannedEnd+' '+str(b.reason??'',1000,false),now);
 }else if(action==='question'||action==='message'){
  if(CLOSED.has(o.status)&&action==='message')fail(409,'Заказ закрыт');
  const text=str(b.text??'',2000,false),photos=b.savedPhotos||[];
  if(!text&&!photos.length)fail(400,'Введите сообщение или добавьте фото');
  if(o.messages.length>=200)fail(409,'Лимит сообщений достигнут');
  const messageId=action==='message'&&b.messageId?b.messageId:uuid();
  if(!orderIdOk(messageId))fail(400,'Некорректный номер сообщения');
  o.messages.push({id:messageId,at:now,actor:u.is_admin?'admin':'client',actorId:u.id,name:u.name||'',text,photos,...(action==='message'&&b.messageId?{notice:{state:'pending',oldStatus,lease:''}}:{})});
  if(action==='question'){adminChange();o.pendingPrice=null;o.question=text;setStatus(o,'Уточняем детали',u,now)}
  if(action==='message'&&String(o.userId)===u.id&&o.status==='Уточняем детали'){resumeStatus(o,u,now)}
  history(o,u,action==='question'?'Запрошены детали':'Сообщение',text.slice(0,300),now);
 }else if(action==='delivery'){
  if(!u.is_admin&&(String(o.userId)!==u.id||o.status!=='Заказ готов'))fail(409,'Данные получения доступны после готовности');
  const next=deliveryData(b.delivery),changed=JSON.stringify(next)!==JSON.stringify(o.delivery);o.delivery=next;o.deliveryConfirmedAt=now;
  history(o,u,changed?'Данные получения изменены':'Данные получения подтверждены',next.method==='delivery'?next.service:'Самовывоз',now);
 }else if(action==='editOrder'||action==='cancelOrder'){
  if(String(o.userId)!==u.id)fail(404,'Заказ не найден');
  if(!canEditOrder(o))fail(409,'Изготовление уже началось. Свяжитесь с мастером для изменения или отмены');
  if(action==='cancelOrder'){
   o.cancelReason='Клиент отменил заказ';o.pendingPrice=null;o.question=null;o.resumeStatus=null;
   setStatus(o,'Заказ отменён',u,now);
  }else{
   o.productName=str(b.productName,150);o.comment=str(b.comment,2000);o.phone=normalizePhone(b.phone);o.delivery=deliveryData(b.delivery);o.deliveryConfirmedAt=null;
   if(b.retainedPhotos!==undefined){
    if(!Array.isArray(b.retainedPhotos)||b.retainedPhotos.length>5||new Set(b.retainedPhotos).size!==b.retainedPhotos.length||b.retainedPhotos.some(key=>!o.photos.some(p=>p.key===key)))fail(400,'Некорректный список фото');
    const items=[...o.photos.filter(p=>b.retainedPhotos.includes(p.key)),...(b.savedPhotos||[])];
    o.photos=[...new Map(items.map(p=>[p.key,p])).values()];if(o.photos.length>5)fail(400,'До пяти фотографий');
   }
   o.pendingPrice=null;o.question=null;o.resumeStatus=null;setStatus(o,'Заказ в обработке',u,now);history(o,u,'Заказ изменён','Клиент скорректировал заявку',now);
  }
 }else if(action==='shipping'){
  o.shipping={service:str(b.service,100),track:str(b.track,160),url:trackingUrl(b.url)};
  history(o,u,'Данные отправления',o.shipping.service+' · '+o.shipping.track,now);
 }else fail(400,'Неизвестное действие');
 o.revision=uuid();o.updatedAt=now;
 return {order:o,oldStatus,event:action};
}
function trackingUrl(v){if(!v)return '';const s=str(v,500);if(!/^https:\/\/[^\s]+$/i.test(s))fail(400,'Ссылка должна начинаться с https://');return s}

async function sendOrderNotice(send,body){
 try{return await send('sendMessage',body)}
 catch(e){
  // Retry without a WebApp button only on explicit Telegram rejection, not on uncertain timeout.
  if(!/Telegram HTTP 400|Telegram rejected request/.test(String(e?.message)))throw e;
  const {reply_markup,...plain}=body;return send('sendMessage',plain);
 }
}

async function notifyOrderEvent(o,u,event,oldStatus,send=telegram,ids=adminIds()){
 const changed=oldStatus!==o.status;
 const labels={created:'Заказ принят',status:'Статус заказа изменён',price:'Изменилась цена',acceptPrice:'Цена согласована',rejectPrice:'Заказ отменён',discount:'Предоставлена скидка',deadline:'Изменился срок',question:'Уточняем детали',message:'Новое сообщение',delivery:'Данные получения подтверждены или изменены',shipping:'Данные отправления обновлены',editOrder:'Клиент изменил заказ',cancelOrder:'Клиент отменил заказ'};
 const text=[labels[event]||'Заказ обновлён','№ '+o.id.slice(0,8).toUpperCase(),o.productName,'Статус: '+o.status,'Стоимость: '+(o.pendingPrice?o.pendingPrice.old+' → '+o.pendingPrice.new:o.price)+' ₽',o.plannedEnd?'Плановая готовность: '+o.plannedEnd:'',o.shipping&&o.status==='Заказ отправлен'?'Доставка: '+o.shipping.service+' · '+o.shipping.track:'',o.cancelReason&&o.status==='Заказ отменён'?'Причина: '+o.cancelReason:''].filter(Boolean).join('\n').slice(0,3900);
 const recipients=new Set(event==='created'?[o.userId]:changed?[o.userId,...ids]:u.is_admin?[o.userId]:[...ids]);
 // Client-originated changes are also sent to all administrators.
 const results=await Promise.allSettled([...recipients].map(chat_id=>Promise.resolve().then(()=>sendOrderNotice(send,{chat_id,text,reply_markup:{inline_keyboard:[[{text:'Открыть заказ',web_app:{url:APP+'&order='+encodeURIComponent(o.id)+(ids.has(chat_id)&&chat_id!==o.userId?'&section=admin':'')}}]]}}))));
 const failed=results.filter(r=>r.status==='rejected').length;if(failed)console.warn('3Dim order event notifications failed: '+failed);return {failed,delivered:results.length-failed};
}
async function changeOrder(sql,id,b,u,ctx,send=telegram){
 // Ownership checked before upload and again in the transaction.
 const current=await readOrder(sql,id,u);
 const actor=b.asCustomer===true&&String(current.userId)===u.id?{...u,is_admin:false}:u;
 const messageReplay=o=>b.action==='message'&&b.messageId&&o.messages.some(m=>m.id===b.messageId&&String(m.actorId)===String(actor.id)&&m.actor===(actor.is_admin?'admin':'client'));
 if(b.action==='message'&&b.messageId&&!orderIdOk(b.messageId))fail(400,'Некорректный номер сообщения');
 if(messageReplay(current))return current;
 if(b.revision!==current.revision)fail(409,'Заказ изменился. Обновите карточку');
 if(b.action==='question'){assertAdmin(u);if(b.asCustomer===true)fail(403,'Доступ запрещён')}if(['question','message'].includes(b.action)&&CLOSED.has(current.status)&&b.action==='message')fail(409,'Заказ закрыт');
 const input={...b,savedPhotos:[]};
 if(['editOrder','cancelOrder'].includes(b.action)){
  if(String(current.userId)!==u.id)fail(404,'Заказ не найден');
  if(!canEditOrder(current))fail(409,'Изготовление уже началось. Свяжитесь с мастером');
  if(b.action==='editOrder'){
   if(!Array.isArray(b.retainedPhotos)||!Array.isArray(b.photos)||b.retainedPhotos.length+b.photos.length>5)fail(400,'До пяти фотографий');
   // Validate all textual fields and ownership before writing to object storage.
   transitionOrder(current,input,{...u,is_admin:false});
   input.savedPhotos=await orderPhotos(b.photos,ctx,id,u);
  }
 }
 if(['question','message'].includes(b.action))input.savedPhotos=await orderPhotos(b.photos,ctx,id,u);
 const result=await sql.begin(async tx=>{const o=await readOrder(tx,id,actor);if(messageReplay(o))return {order:o,event:'message',oldStatus:o.status};const result=transitionOrder(o,input,actor);await tx`UPDATE mid3dim_orders SET data=${JSON.stringify(result.order)} WHERE id=${id}`;return result});
 if(result.event!=='message'||!input.messageId)await notifyOrderEvent(result.order,actor,result.event,result.oldStatus,send);
 return result.order;
}

async function dispatchMessageNotice(sql,id,messageId,u,send=telegram){
 if(!orderIdOk(messageId))fail(404,'Сообщение не найдено');
 const lease=new Date(Date.now()+45000).toISOString(),now=new Date().toISOString();
 const claimed=await sql.begin(async tx=>{
  const o=await readOrder(tx,id,u),m=o.messages.find(x=>x.id===messageId);
  if(!m||!m.notice||(!u.is_admin&&String(m.actorId)!==u.id))fail(404,'Сообщение не найдено');
  if(m.notice.state==='sent'||(m.notice.state==='sending'&&m.notice.lease>now))return null;
  m.notice={...m.notice,state:'sending',lease};
  await tx`UPDATE mid3dim_orders SET data=${JSON.stringify(o)} WHERE id=${id}`;
  return {order:o,message:m};
 });
 if(!claimed)return {ok:true};
 let result;
 try{const m=claimed.message;result=await notifyOrderEvent(claimed.order,{id:m.actorId,is_admin:m.actor==='admin'},'message',m.notice.oldStatus,send)}
 catch{result={failed:1}}
 await sql.begin(async tx=>{
  const o=await readOrder(tx,id,u),m=o.messages.find(x=>x.id===messageId);
  if(!m||m.notice?.lease!==lease)return;
  m.notice={...m.notice,state:result.failed?'pending':'sent',lease:''};
  await tx`UPDATE mid3dim_orders SET data=${JSON.stringify(o)} WHERE id=${id}`;
 });
 return {ok:!result.failed};
}

async function getPrivatePhoto(sql,id,key,u,ctx){
 if(!privateKeyOk(key))fail(404,'Фото не найдено');const o=await readOrder(sql,id,u);
 const photo=[...o.photos,...o.messages.flatMap(m=>m.photos||[])].find(p=>p.key===key);
 if(!photo||!/^\d+$/.test(photo.owner))fail(404,'Фото не найдено');
 const res=await storage(ctx,'GET','orders/'+id+'/'+photo.owner+'/'+key);
 const bytes=Buffer.from(await res.arrayBuffer());return respond(200,{data:'data:image/jpeg;base64,'+bytes.toString('base64')});
}

function orderData(b,c,u){const fixed=b.fixed===true;const list=fixed?c.products:c.services;const item=list.find(x=>x.id===b.itemId);if(!item||fixed&&!item.available)fail(409,'Изделие недоступно. Обновите каталог');
 const phone=normalizePhone(b.phone);
 const comment=str(b.comment??'',2000,!fixed),opts=b.options??[];if(!Array.isArray(opts)||opts.length>40||new Set(opts).size!==opts.length||opts.some(i=>!Number.isInteger(i)||i<0||!item.opts?.[i])||fixed&&opts.length)fail(400,'Некорректные опции');
 const total=(Math.round(item.price*100)+(fixed?0:opts.reduce((s,i)=>s+Math.round(item.opts[i][1]*100),0)))/100;
 const now=new Date().toISOString();return {id:str(b.requestId,80),title:item.title,category:item.title,productName:str(b.productName??item.title,150),options:fixed?[]:opts.map(i=>item.opts[i][0]),price:total,basePrice:total,fixed,phone,comment,status:'Заказ в обработке',date:now,statusAt:now,userId:u.id,customerName:u.name||'',delivery:b.delivery?deliveryData(b.delivery):{method:'pickup'},photos:[],messages:[],history:[{at:now,actor:'client',actorId:u.id,actorName:u.name||'',event:'Заказ создан',detail:'Заказ в обработке'}],revision:uuid(),productionStart:null,plannedEnd:null};
}
function orderMessage(o){
 const amount=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(o.price)+' ₽';
 return ['🟠 Новая заявка 3Dim','№ '+o.id.slice(0,8).toUpperCase(),'','Изделие: '+(o.productName||o.title),
 'Стоимость: '+(o.fixed?'':'от ')+amount,'Телефон: '+o.phone,'Статус: '+o.status,'',
 'Доп. услуги: '+(o.options.join(', ')||'Нет').slice(0,1000),
 'Комментарий: '+(o.comment||'Не указан')].join('\n').slice(0,4000);
}
async function notifyNewOrder(o,send=telegram,ids=adminIds()){
 const text=orderMessage(o);
 const reply_markup={inline_keyboard:[[{text:'Открыть заявки',web_app:{url:APP+'&section=admin&view=orders'}}]]};
 const deliveries=await Promise.allSettled([...ids].map(chat_id=>Promise.resolve().then(()=>sendOrderNotice(send,{chat_id,text,reply_markup}))));
 const failed=deliveries.filter(d=>d.status==='rejected').length;
 if(failed)console.warn('3Dim order notifications: '+failed+' of '+deliveries.length+' failed; order saved');
 else console.info('3Dim order notifications: '+deliveries.length+' delivered');
 return {delivered:deliveries.length-failed,failed};
}

async function enqueueNewOrder(tx,o){
 for(const recipient of adminIds()){
  const id=o.id+':'+recipient;
  await tx`INSERT INTO mid3dim_order_notifications (id,orderId,recipient,state,lease,attempts) VALUES (${id},${o.id},${recipient},${'pending'},${''},${'0'})`;
 }
}
async function deliverNewNotice(sql,row,send=telegram){
 const now=new Date().toISOString(),lease=new Date(Date.now()+45000).toISOString();
 const claim=await sql.begin(async tx=>{
  const [rows]=await tx`SELECT id,orderId,recipient,state,lease,attempts FROM mid3dim_order_notifications WHERE id=${row.id}`;
  const r=rows[0];if(!r||r.state==='sent'||r.state==='sending'&&r.lease>now)return null;
  if(!/^\d+$/.test(r.recipient))return null;
  await tx`UPDATE mid3dim_order_notifications SET state=${'sending'},lease=${lease},attempts=${String(Number(r.attempts||0)+1)} WHERE id=${r.id}`;
  return r;
 });
 if(!claim)return false;
 let delivered=false;
 try{
  const [rows]=await sql`SELECT data FROM mid3dim_orders WHERE id=${claim.orderId}`;
  if(!rows.length)throw Error('Order not found');
  const o=normalizeOrder(JSON.parse(rows[0].data));
  const isAdmin=adminIds().has(claim.recipient);
  if(!isAdmin&&String(o.userId)!==claim.recipient)throw Error('Recipient not authorized');
  const text=isAdmin?orderMessage(o):['3Dim · Заказ принят','№ '+o.id.slice(0,8).toUpperCase(),o.productName,'Статус: '+o.status].join('\n');
  await sendOrderNotice(send,{chat_id:claim.recipient,text,reply_markup:{inline_keyboard:[[{text:'Открыть заказ',web_app:{url:APP+(isAdmin?'&section=admin':'')+'&order='+encodeURIComponent(o.id)}}]]}});
  delivered=true;
 }catch(e){console.warn('3Dim new order notification failed',String(e?.message||'').replace(/[^a-zA-Z0-9 .-]/g,'').slice(0,80))}
 await sql`UPDATE mid3dim_order_notifications SET state=${delivered?'sent':'pending'},lease=${''} WHERE id=${claim.id} AND lease=${lease}`;
 return delivered;
}
async function flushNewOrder(sql,orderId){
 const [rows]=await sql`SELECT id,orderId,recipient,state,lease,attempts FROM mid3dim_order_notifications WHERE orderId=${orderId} AND state != ${'sent'}`;
 await Promise.allSettled(rows.map(row=>deliverNewNotice(sql,row)));
}
async function retryNewNotices(sql,u){
 assertAdmin(u);await reconcileOrderNotices(sql);const [rows]=await sql`SELECT id,orderId,recipient,state,lease,attempts FROM mid3dim_order_notifications WHERE state != ${'sent'} LIMIT 6`;
 const results=await Promise.allSettled(rows.map(r=>deliverNewNotice(sql,r)));
 return {attempted:rows.length,delivered:results.filter(r=>r.status==='fulfilled'&&r.value).length};
}
function notificationError(e){
 const code=e?.telegramCode||'UNKNOWN';
 const errors={TOKEN_MISSING:'Токен бота не настроен',401:'Токен отклонён Telegram',403:'Бот не может писать в ваш чат. Откройте @mid3dim_bot, снимите блокировку и нажмите /start.',400:'Telegram отклонил запрос. Возможно, личный чат с ботом ещё не начат.',429:'Telegram ограничил частоту сообщений',TIMEOUT:'Сервер Yandex Cloud не получил ответ от Telegram вовремя',ENOTFOUND:'Сервер не смог разрешить адрес api.telegram.org',EAI_AGAIN:'Ошибка DNS при соединении с Telegram',ECONNREFUSED:'Telegram-соединение отклонено',ECONNRESET:'Соединение с Telegram прервано',ENETUNREACH:'Нет маршрута до Telegram',EHOSTUNREACH:'Telegram недоступен из сети сервера',NETWORK:'Ошибка сети между Yandex Cloud и Telegram'};
 return {code,error:errors[code]||'Telegram не подтвердил запрос',networkPhase:e?.networkPhase,elapsed:e?.elapsed};
}
async function testAdminNotification(u,send=telegram){
 assertAdmin(u);
 let bot,stage='getMe';
 try{
  const identity=await send('getMe',{});bot=identity?.username||'';
  if(bot.toLowerCase()!=='mid3dim_bot')return {ok:false,stage,code:'WRONG_BOT',error:'Токен принадлежит другому боту'};
  stage='sendMessage';
  await send('sendMessage',{chat_id:u.id,text:'3Dim · Проверка уведомлений. Если вы получили это сообщение, бот может отправлять вам уведомления.'});
  return {ok:true,stage,bot,transport:'HTTPS / IPv4'};
 }catch(e){return {ok:false,stage,bot,transport:'HTTPS / IPv4',...notificationError(e)}}
}
async function notificationStats(sql,u){
 assertAdmin(u);const [rows]=await sql`SELECT state,recipient FROM mid3dim_order_notifications WHERE state != ${'sent'}`;
 const ids=adminIds();return {pending:rows.length,configured:ids.size,version:'1.0.10'};
}


function orderStageError(stage,e){
 if(e?.status)return e;
 console.error('3Dim checkout stage',stage,e?.name||'Error',typeof e?.code==='number'?e.code:'');
 const messages={read:'Не удалось проверить заявку в базе данных',catalog:'Не удалось получить актуальную стоимость',photos:'Не удалось загрузить фотографии в хранилище',save:'Не удалось сохранить заявку в базе данных'};
 const err=new Error(messages[stage]||'Не удалось оформить заявку');err.status=503;err.stage=stage;return err;
}
async function addOrder(sql,b,u,ctx,upload=orderPhotos){
 if(!/^[a-zA-Z0-9-]{16,80}$/.test(b.requestId||''))fail(400,'Некорректный номер заявки');
 const readExisting=async()=>{const [rows]=await sql`SELECT data FROM mid3dim_orders WHERE id=${b.requestId}`;if(!rows.length)return null;const o=normalizeOrder(JSON.parse(rows[0].data));if(String(o.userId)!==String(u.id))fail(409,'Повторный номер заявки');return o};
 let existing;try{existing=await readExisting()}catch(e){throw orderStageError('read',e)}if(existing)return existing;
 let order;
 try{const section=await readState(sql,b.fixed===true?'products':'services');if(!section)throw Error('Catalog unavailable');order=orderData(b,b.fixed===true?{products:section.value}:{services:section.value},u)}
 catch(e){throw orderStageError('catalog',e)}
 try{order.photos=await upload(b.photos,ctx,b.requestId,u)}catch(e){throw orderStageError('photos',e)}
 // The durable order itself carries the intent to enqueue notifications.
 // No Telegram or notification-table operation is part of the order write.
 order.noticeQueueReady=false;
 try{
  await sql`INSERT INTO mid3dim_orders (id,created,data) VALUES (${order.id},${order.date},${JSON.stringify(order)})`;
 }catch(e){
  // Idempotent retry after a competing insert or an ambiguous commit response.
  let saved;try{saved=await readExisting()}catch(readError){if(readError?.status===409)throw readError}
  if(saved)return saved;
  throw orderStageError('save',e);
 }
 return order;
}
async function ensureOrderNotices(sql,o){
 if(o.noticeQueueReady!==false)return;
 const recipients=new Set([...adminIds(),String(o.userId)]);
 for(const recipient of recipients){
  if(!/^\d+$/.test(recipient))continue;
  const id=o.id+':'+recipient;
  const [rows]=await sql`SELECT id FROM mid3dim_order_notifications WHERE id=${id}`;
  if(rows.length)continue;
  try{await sql`INSERT INTO mid3dim_order_notifications (id,orderId,recipient,state,lease,attempts) VALUES (${id},${o.id},${recipient},${'pending'},${''},${'0'})`}
  catch(e){const [existing]=await sql`SELECT id FROM mid3dim_order_notifications WHERE id=${id}`;if(!existing.length)throw e}
 }
 // Re-read in transaction to avoid overwriting any concurrent edits.
 await sql.begin(async tx=>{
  const current=await readOrder(tx,o.id,{is_admin:true});
  if(current.noticeQueueReady!==false)return;
  current.noticeQueueReady=true;
  await tx`UPDATE mid3dim_orders SET data=${JSON.stringify(current)} WHERE id=${o.id}`;
 });
}
async function processOrderNotices(sql,id,u){
 const o=await readOrder(sql,id,u);
 await ensureOrderNotices(sql,o);
 await flushNewOrder(sql,id);
 return {ok:true};
}
async function reconcileOrderNotices(sql){
 let cursor='',repaired=0;
 for(;;){
  const [rows]=await sql`SELECT id,data FROM mid3dim_orders WHERE id > ${cursor} ORDER BY id LIMIT 200`;
  for(const row of rows){
   const o=normalizeOrder(JSON.parse(row.data));
   if(o.noticeQueueReady===false){try{await ensureOrderNotices(sql,o);repaired++}catch(e){console.warn('3Dim notice queue reconciliation failed',e?.name||'Error')}if(repaired>=6)return}
  }
  if(rows.length<200)return;
  cursor=rows[rows.length-1].id;
 }
}
function respond(status,value,headers={}){return {statusCode:status,headers:{'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'GET,POST,PUT,DELETE,OPTIONS','Access-Control-Allow-Headers':'Content-Type,X-Telegram-Init-Data','Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8',...headers},body:JSON.stringify(value)}}
async function webhook(event,ctx){const expected=process.env.WEBHOOK_SECRET||crypto.createHmac('sha256',process.env.TG_TOKEN||'').update('mid3dim-webhook').digest('hex');const headers=Object.fromEntries(Object.entries(event.headers||{}).map(([k,v])=>[k.toLowerCase(),v]));if(!process.env.TG_TOKEN||headers['x-telegram-bot-api-secret-token']!==expected)fail(403,'Доступ запрещён');const b=parseBody(event),m=b.message;if(m?.chat?.type==='private'&&m.contact&&m.from?.id===m.contact.user_id&&typeof m.contact.phone_number==='string'){const sql=await database(),id=String(m.from.id),phone=m.contact.phone_number;await sql`UPSERT INTO mid3dim_contacts (id,phone) VALUES (${id},${phone})`;return respond(200,{ok:true})}if(m?.chat?.type==='private'&&/^\/start(?:\s|$)/.test(m.text||''))await telegram('sendMessage',{chat_id:m.chat.id,text:'3Dim — мастерская 3D-печати. Откройте каталог, чтобы оформить заказ.',reply_markup:{inline_keyboard:[[{text:'Открыть 3Dim',web_app:{url:APP}}]]}});return respond(200,{ok:true})}

const WEB_FILES=Object.freeze({
 '/':{file:'index.html',type:'text/html; charset=utf-8'},
 '/index.html':{file:'index.html',type:'text/html; charset=utf-8'},
 '/backend/client-v107.js':{file:'client-v107.js',type:'application/javascript; charset=utf-8'},
 '/backend/client-v108.js':{file:'client-v108.js',type:'application/javascript; charset=utf-8'},
 '/backend/client-v109.js':{file:'client-v109.js',type:'application/javascript; charset=utf-8'},
 '/backend/client-v110.js':{file:'client-v110.js',type:'application/javascript; charset=utf-8'}
});
function serveWeb(path,readFile=require('node:fs').readFileSync){
 if(!Object.prototype.hasOwnProperty.call(WEB_FILES,path))return null;
 const asset=WEB_FILES[path];
 const body=readFile(require('node:path').join(__dirname,'web',asset.file),'utf8');
 return {statusCode:200,headers:{'Content-Type':asset.type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'},body,isBase64Encoded:false};
}


function trainingRequestData(body,course,u){
 if(!course)fail(409,'Курс больше недоступен');
 if(!orderIdOk(body.requestId))fail(400,'Некорректный номер заявки');
 if(body.price!==course.price||body.duration!==course.duration||body.format!==course.format||body.title!==course.title)fail(409,'Условия обучения изменились. Откройте курс заново');
 return {id:body.requestId,courseId:course.id,title:course.title,price:course.price,duration:course.duration,format:course.format,name:str(body.name,150),phone:normalizePhone(body.phone),userId:u.id,date:new Date().toISOString(),status:'Новая'};
}
async function addTrainingRequest(sql,body,u){
 if(!orderIdOk(body.requestId))fail(400,'Некорректный номер заявки');
 return sql.begin(async tx=>{
  const [rows]=await tx`SELECT data FROM mid3dim_training_requests WHERE id=${body.requestId}`;
  if(rows.length){const prior=JSON.parse(rows[0].data);if(String(prior.userId)!==u.id)fail(409,'Повторный номер заявки');return prior}
  const section=await readState(tx,'courses'),course=section?.value.find(x=>x.id===body.courseId),item=trainingRequestData(body,course,u);
  await tx`INSERT INTO mid3dim_training_requests (id,created,data) VALUES (${item.id},${item.date},${JSON.stringify(item)})`;
  return item;
 });
}
async function listTrainingRequests(sql,u){
 assertAdmin(u);const [rows]=await sql`SELECT data FROM mid3dim_training_requests ORDER BY created DESC LIMIT 500`;
 return rows.map(r=>JSON.parse(r.data));
}
async function updateTrainingRequest(sql,id,body,u){
 assertAdmin(u);if(!orderIdOk(id))fail(404,'Заявка не найдена');
 if(!['Новая','Связались','Обучение согласовано','Завершена','Отменена'].includes(body.status))fail(400,'Некорректный статус');
 return sql.begin(async tx=>{
  const [rows]=await tx`SELECT data FROM mid3dim_training_requests WHERE id=${id}`;if(!rows.length)fail(404,'Заявка не найдена');
  const item=JSON.parse(rows[0].data);item.status=body.status;item.updatedAt=new Date().toISOString();
  await tx`UPDATE mid3dim_training_requests SET data=${JSON.stringify(item)} WHERE id=${id}`;return item;
 });
}

async function handler(event,ctx){
 try{
 const method=event.httpMethod||event.requestContext?.http?.method||'GET',path=(event.path||event.rawPath||'/').split('?')[0];
 const headers=Object.fromEntries(Object.entries(event.headers||{}).map(([k,v])=>[k.toLowerCase(),v]));
 if(method==='OPTIONS')return respond(204,null);
 if(method==='GET'){const web=serveWeb(path);if(web)return web}
 if(path==='/api/webhook'&&method==='POST')return await webhook(event,ctx);
 if(path.startsWith('/api/media/')&&method==='GET'){
 const key=path.slice('/api/media/'.length);if(!/^[a-f0-9]{64}\.(jpg|png|webp)$/.test(key))fail(404,'Фото не найдено');
 const res=await storage(ctx,'GET','media/'+key);const mime=key.endsWith('.jpg')?'image/jpeg':key.endsWith('.png')?'image/png':'image/webp';
 return {statusCode:200,headers:{'Content-Type':mime,'Cache-Control':'public,max-age=31536000,immutable','X-Content-Type-Options':'nosniff','Access-Control-Allow-Origin':ORIGIN},isBase64Encoded:true,body:Buffer.from(await res.arrayBuffer()).toString('base64')};
 }
 const sql=await database();await ensureInitialized(sql,ctx);
 if(path==='/api/health'&&method==='GET'){const c=await catalog(sql);return respond(200,{ok:true,version:'1.0.10',build:25,trainingSchema:1,messageSchema:1,webHosting:1,testCleanup:await cleanupStatus(sql),checkoutSchema:1,notificationSchema:3,fixSchema:1,statsSchema:2,orderSchema:2,ydb:true,catalog:c.services.length===8,storage: c.products.every(p=>p.photo.startsWith(BASE+'/api/media/')),telegramConfigured:!!process.env.TG_TOKEN,adminsConfigured:adminIds().size>0})}
 if(path==='/api/catalog'&&method==='GET'){const [c,reviews]=await Promise.all([catalog(sql),listReviews(sql)]);return respond(200,{...c,stories:c.stories.filter(s=>s.visible),storySchema:2,orderSchema:2,fixSchema:1,checkoutSchema:1,messageSchema:1,trainingSchema:1,reviews})}
 const u=authenticate(headers['x-telegram-init-data']);
 if(path==='/api/session'&&method==='GET'){await recordVisitor(sql,u);return respond(200,u)}
 if(path==='/api/contact'&&method==='GET'){const [rows]=await sql`SELECT phone FROM mid3dim_contacts WHERE id=${u.id}`;return respond(200,{phone:rows[0]?.phone||null})}
 if(path==='/api/training'&&method==='POST')return respond(201,{request:await addTrainingRequest(sql,parseBody(event),u)});
 if(path==='/api/orders'&&method==='POST')return respond(201,{order:await addOrder(sql,parseBody(event),u,ctx)});
 if(path==='/api/orders'&&method==='GET')return respond(200,{orders:await listMyOrders(sql,u)});
 const privateMatch=/^\/api\/orders\/([A-Za-z0-9-]+)\/photos\/([a-f0-9]+\.jpg)$/.exec(path);
 if(privateMatch&&method==='GET')return await getPrivatePhoto(sql,privateMatch[1],privateMatch[2],u,ctx);
 const messageNotifyMatch=/^\/api\/orders\/([A-Za-z0-9-]+)\/messages\/([A-Za-z0-9-]+)\/notify$/.exec(path);
 if(messageNotifyMatch&&method==='POST')return respond(200,await dispatchMessageNotice(sql,messageNotifyMatch[1],messageNotifyMatch[2],u));
 const notifyMatch=/^\/api\/orders\/([A-Za-z0-9-]+)\/notify$/.exec(path);
 if(notifyMatch&&method==='POST')return respond(200,await processOrderNotices(sql,notifyMatch[1],u));
 const orderMatch=/^\/api\/orders\/([A-Za-z0-9-]+)$/.exec(path);
 if(orderMatch&&method==='GET')return respond(200,{order:await readOrder(sql,orderMatch[1],u)});
 if(orderMatch&&method==='PUT')return respond(200,{order:await changeOrder(sql,orderMatch[1],parseBody(event),u,ctx)});
 if(path==='/api/reviews'&&method==='POST'){
 const b=parseBody(event);if(b.story===true)assertAdmin(u);if(!b.story&&(!Number.isInteger(b.rating)||b.rating<1||b.rating>5))fail(400,'Укажите оценку');
 const review={id:uuid(),name:u.name,rating:b.story?5:b.rating,text:str(b.text,2000),story:b.story===true,photo:await image(b.photo,ctx),created:new Date().toISOString()};
 await sql`INSERT INTO mid3dim_reviews (id,created,data) VALUES (${review.id},${review.created},${JSON.stringify(review)})`;return respond(201,{review});
 }
 assertAdmin(u);
 if(path==='/api/admin/training'&&method==='GET')return respond(200,{requests:await listTrainingRequests(sql,u)});
 if(path.startsWith('/api/admin/training/')&&method==='PUT')return respond(200,{request:await updateTrainingRequest(sql,path.split('/').pop(),parseBody(event),u)});
 if(path==='/api/admin/notifications'&&method==='GET')return respond(200,await notificationStats(sql,u));
 if(path==='/api/admin/notifications'&&method==='POST'){const input=parseBody(event);return respond(200,input.test===true?await testAdminNotification(u):await retryNewNotices(sql,u))}
 if(path==='/api/admin/stats'&&method==='GET')return respond(200,await adminStats(sql,u));
 if(path==='/api/admin'&&method==='GET'){const fin=await readState(sql,'finance');return respond(200,{orders:await listOrders(sql),finance:fin.value,financeRevision:fin.revision,stories:(await readState(sql,'stories')).value,storiesRevision:(await readState(sql,'stories')).revision,storySchema:2})}
 if(path.startsWith('/api/admin/state/')&&method==='PUT'){const section=path.split('/').pop();if(![...PUBLIC,'finance'].includes(section))fail(404,'Раздел не найден');return respond(200,await saveState(sql,section,parseBody(event),ctx))}
 if(path.startsWith('/api/admin/orders/')&&method==='PUT'){const id=path.split('/').pop(),input=parseBody(event);return respond(200,{order:await changeOrder(sql,id,input,u,ctx)})}
 if(path.startsWith('/api/admin/reviews/')&&method==='DELETE'){const id=path.split('/').pop();await sql`DELETE FROM mid3dim_reviews WHERE id=${id}`;return respond(200,{ok:true})}
 fail(404,'Метод не найден');
 }catch(e){if(!e.status)console.error('3Dim request failed',e.name,typeof e.code==='number'?e.code:'');return respond(e.status||503,{error:e.status?e.message:'Сервис временно недоступен',...(e.stage?{stage:e.stage}:{})})}
}
module.exports={handler,authenticate,orderData,normalize,assertAdmin,orderMessage,notifyNewOrder,upgradeStories,normalizeOrder,transitionOrder,assertOwner,deliveryData,notifyOrderEvent,calculateStats,adminStats,recordVisitor,normalizePhone,canEditOrder,sendOrderNotice,testAdminNotification,notificationError,telegramRequest,addOrder,ensureOrderNotices,orderStageError,selectTestOrder,cleanupTestOrder,serveWeb,dispatchMessageNotice,catalog,changeOrder,trainingRequestData,addTrainingRequest,listTrainingRequests,updateTrainingRequest};
})();
