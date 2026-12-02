"use strict";
(function(){
const params=new URLSearchParams(location.search);
const base='https://d5d41j9qs7563hjr83ge.wnq2w1o5.apigw.yandexcloud.net/api';
const tg=window.Telegram?.WebApp;

function keepTelegramExpanded(){
 // Telegram Bot API 7.7+: only the native header can still minimize the app.
 try{if(typeof tg?.disableVerticalSwipes==='function'&&(!tg.isVersionAtLeast||tg.isVersionAtLeast('7.7')))tg.disableVerticalSwipes()}catch{}
}
keepTelegramExpanded();

let identity=null,revisions={},requestId=null,orderBusy=false,reviewBusy=false,myOrders=[],orderSchema=false,photoDraft=[],photoBusy=false,orderDraft=null;
const busySections=new Set();
const liveStatus=$('liveStatus');
const oldModal=modal,oldOpenService=openService,oldOpenProduct=openProduct,oldSwitchTab=switchTab,oldOpenReview=openReview,oldShowOrders=showOrders,oldShowFinance=showFinance;
const pause=ms=>new Promise(r=>setTimeout(r,ms));

const tapSelector='button:not(:disabled),a[href],[role="button"],label.option,label:has(>input[type=radio]),label:has(>input[type=checkbox]),input[type=checkbox],input[type=radio]';
function tapFeedback(target){
 const el=target?.closest?.(tapSelector);if(!el||el.disabled||el.getAttribute('aria-disabled')==='true')return;
 el.classList.add('tap-feedback');setTimeout(()=>el.classList.remove('tap-feedback'),170);
}
document.addEventListener('click',e=>tapFeedback(e.target),true);

async function api(path,method='GET',data,auth=true){
 const headers={};if(data!==undefined)headers['Content-Type']='application/json';
 if(auth){if(!tg?.initData)throw Error('Откройте приложение через @mid3dim_bot');headers['X-Telegram-Init-Data']=tg.initData}
 let response;try{response=await fetch(base+path,{method,headers,body:data===undefined?undefined:JSON.stringify(data),cache:'no-store',signal:AbortSignal.timeout(25000)})}catch(err){const e=new Error(err?.name==='TimeoutError'?'Сервер не ответил вовремя':'Не удалось подключиться к серверу');e.code=err?.name==='TimeoutError'?'TIMEOUT':'NETWORK';throw e}
 const result=await response.json().catch(()=>({}));
 if(!response.ok){const e=new Error(result.error||'Сервер вернул HTTP '+response.status);e.status=response.status;throw e}
 return result;
}
function showError(e){notify(e?.message||'Сервис временно недоступен')}
function adaptStories(list){if(list.some(s=>s.id==='story-about'))return list;const map=new Map(list.map(s=>[s.id,s]));const first=defaultStories[0];map.set(first.id,first);const repair=map.get('story-repair');if(repair?.title==='Сломалась техника?')map.set(repair.id,{...repair,title:'Сломалась деталь?'});return [...defaultStories.filter(s=>map.has(s.id)).map(s=>map.get(s.id)),...list.filter(s=>!defaultStories.some(d=>d.id===s.id))]}
function refreshPublic(c){if(Array.isArray(c.courses)){courses=c.courses;renderCourses()}services=c.services;products=c.products;works=c.works;header=c.header;reviews=c.reviews;if(Array.isArray(c.stories))stories=c.storySchema===2?c.stories:adaptStories(c.stories);Object.assign(revisions,c.revisions);applyHeader();renderCatalog();renderStock();renderWorks();renderReviews()}



let notificationBusy=false,noticeTestBusy=false;
function noticeResult(text,state='info'){
 const el=$('noticeResult');if(el){el.textContent=text;el.dataset.state=state}
}
function noticeButton(id,busy,label){
 const el=$(id);if(!el)return;el.disabled=busy;el.setAttribute('aria-busy',String(busy));el.textContent=label;
}
function noticeError(err){
 return (err?.status?'HTTP '+err.status+' · ':'')+(err?.message||'Не удалось проверить уведомления');
}
async function refreshNotifications(retry=false,manual=false){
 if(!identity?.is_admin){if(manual)noticeResult('Нет прав администратора','error');return}
 if(!fixSchema){const node=$('notificationStats');if(node)node.textContent='Сервер ещё не поддерживает уведомления';if(manual)noticeResult('Старая версия сервера. Проверьте деплой в GitHub Actions.','error');return}
 if(notificationBusy){if(manual)noticeResult('Проверка очереди уже выполняется');return}
 notificationBusy=true;if(manual){noticeResult('Повторяем отправку…');noticeButton('retryNoticeBtn',true,'Отправляем…')}
 try{
  let retryResult;if(retry)retryResult=await api('/admin/notifications','POST',{});
  const result=await api('/admin/notifications');const node=$('notificationStats');
  if(node)node.textContent='Получателей: '+result.configured+' · Не доставлено: '+result.pending+(result.version?' · Сервер '+result.version:'');
  if(manual)noticeResult('Попыток: '+(retryResult?.attempted??0)+' · доставлено: '+(retryResult?.delivered??0)+(result.pending?' · осталось: '+result.pending:''),result.pending?'error':'success');
 }catch(err){const node=$('notificationStats');if(node)node.textContent='Статус уведомлений недоступен: '+noticeError(err);if(manual)noticeResult(noticeError(err),'error')}
 finally{notificationBusy=false;if(manual)noticeButton('retryNoticeBtn',false,'Повторить отправку')}
}
window.retryNotices=()=>refreshNotifications(true,true);
window.testNotice=async()=>{
 if(!identity?.is_admin){noticeResult('Нет прав администратора','error');return}
 if(noticeTestBusy)return;
 noticeTestBusy=true;noticeButton('testNoticeBtn',true,'Проверяем…');noticeResult('Проверяем соединение сервера с Telegram…');
 try{
  const health=await api('/health','GET',undefined,false);
  if(health.version!=='1.0.10'||health.notificationSchema!==3){noticeResult('Сервер '+(health.version||'неизвестной версии')+' ещё не обновлён до 1.0.10. Проверьте GitHub Actions.','error');return}
  const r=await api('/admin/notifications','POST',{test:true});
  const details=[r.bot?'Бот: @'+r.bot:'',r.stage?'Этап: '+r.stage:'',r.code?'Код: '+r.code:'',r.transport?'Соединение: '+r.transport:'',r.networkPhase?'Сетевой этап: '+r.networkPhase:'',Number.isFinite(r.elapsed)?'Время: '+(r.elapsed/1000).toFixed(1)+' с':'',r.error||''].filter(Boolean).join('\n');
  noticeResult(r.ok?'Telegram подтвердил отправку. Проверьте чат @'+(r.bot||'mid3dim_bot')+'.\n'+details:details||'Telegram не подтвердил отправку',r.ok?'success':'error');
  if(r.ok)notify('Тестовое сообщение отправлено');else notify('Уведомление не доставлено — причина в футере');
 }catch(err){noticeResult(noticeError(err),'error');showError(err)}
 finally{noticeTestBusy=false;noticeButton('testNoticeBtn',false,'Тест уведомления')}
};

let statsBusy=false;
function renderStats(data){
 const panel=$('adminStatsFooter');if(!panel||!identity?.is_admin){if(panel)panel.hidden=true;return}
 panel.hidden=false;
 for(const node of panel.querySelectorAll('[data-stat]')){
  const key=node.dataset.stat,v=data?.[key];
  node.textContent=typeof v==='number'&&Number.isFinite(v)?v.toLocaleString('ru-RU',{maximumFractionDigits:1})+(key==='conversion'?'%':''):'—';
 }
 $('statsNote').textContent=data?'Только для администраторов · За всё время':'Статистика пока недоступна';
}
async function refreshStats(){
 if(!identity?.is_admin||statsBusy)return;
 statsBusy=true;const uid=identity.id;
 try{const data=await api('/admin/stats');if(identity?.is_admin&&identity.id===uid)renderStats(data)}
 catch{if(identity?.is_admin&&identity.id===uid)renderStats(null)}
 finally{statsBusy=false}
}

async function refreshAdmin(){if(!identity?.is_admin)return;const a=await api('/admin');orders=a.orders;finance=a.finance;revisions.finance=a.financeRevision;if(Array.isArray(a.stories)&&a.storiesRevision){stories=adaptStories(a.stories);revisions.stories=a.storiesRevision;storiesReady=a.storySchema===2;if(storiesReady)stories=a.stories;renderStories()}updateCount();updateAdminNet()}
function applyIdentity(){admin=identity?.is_admin===true;editMode=false;$('adminStatsFooter').hidden=!admin;if(!admin){for(const n of $('adminStatsFooter').querySelectorAll('[data-stat]'))n.textContent='—'}else refreshStats();$('adminBar').hidden=!admin;$('adminTab').hidden=!admin;$('storyBtn').hidden=!admin;$('addWorkBtn').hidden=!admin;renderReviews();renderWorks();updateCount()}
function replaceValue(target,source){if(Array.isArray(target)&&Array.isArray(source)){target.splice(0,target.length,...source)}else{for(const k of Object.keys(target))delete target[k];Object.assign(target,source)}}
save=async function(section,next){
 if(!admin||!identity?.is_admin){notify('Нет прав администратора');return false}
 if(busySections.has(section)){notify('Сохранение уже выполняется');return false}
 busySections.add(section);
 try{
  if(section==='orders'){
   const changes=next.filter(o=>orders.find(x=>x.id===o.id)?.status!==o.status);
   if(changes.length!==1)throw Error('Некорректное обновление заявки');
   await api('/admin/orders/'+encodeURIComponent(changes[0].id),'PUT',{status:changes[0].status});
  }else if(section==='reviews'){
   const removed=reviews.filter(o=>!next.some(x=>x.id===o.id));
   if(removed.length!==1)throw Error('Некорректное изменение публикаций');
   await api('/admin/reviews/'+encodeURIComponent(removed[0].id),'DELETE');
  }else{
   const result=await api('/admin/state/'+encodeURIComponent(section),'PUT',{value:next,revision:revisions[section]});
   revisions[section]=result.revision;replaceValue(next,result.value);
  }
  return true;
 }catch(e){showError(e);return false}finally{busySections.delete(section)}
};
modal=function(title,body,footer){
 body=body.replace('В браузере укажите номер вручную. Заявка сохранится в демо-режиме на этом устройстве.','Номер нужен мастеру для связи по заявке. Оплата после согласования.').replace('В демо заявка сохраняется на этом устройстве. Оплата не производится.','Номер нужен мастеру для связи по заявке. Оплата после согласования.').replace('Публикация в макете видна только в этом браузере.','Отзыв будет опубликован в общей ленте.');
 oldModal(title,body,footer);
};
toggleAdmin=function(){if(identity?.is_admin)switchTab(currentTab==='admin'?customerTab:'admin')};
switchTab=function(t){oldSwitchTab(t);if(t==='admin'&&admin)refreshAdmin().catch(showError);if(t==='catalog'&&admin)refreshStats();if(t==='courses')renderCourses();if(t==='admin'&&admin)refreshTrainingCount()};
openService=function(i){requestId=crypto.randomUUID();resetOrderDraft();oldOpenService(i)};
openProduct=function(i){requestId=crypto.randomUUID();resetOrderDraft();oldOpenProduct(i);if(activeProduct===i&&products[i]?.available)enhanceOrderForm(products[i].title,true)};

function normalizePhoneInput(v,complete=false){
 const raw=String(v||'').trim(),digits=raw.replace(/\D/g,'');
 if(!raw)return '';
 if(raw.startsWith('+'))return '+'+digits;
 if(digits.startsWith('9'))return '+7'+digits;
 if(digits.startsWith('7'))return '+'+digits;
 if(digits.startsWith('8'))return complete&&digits.length===11?'+7'+digits.slice(1):digits;
 return digits;
}
function validPhone(v){const d=v.replace(/\D/g,'');return /^\+?\d+$/.test(v)&&d.length>=10&&d.length<=15&&(!v.startsWith('+7')||d.length===11)}
function bindPhoneField(){const el=$('phoneInput');if(!el)return;el.addEventListener('input',()=>{const next=normalizePhoneInput(el.value);if(next!==el.value)el.value=next});el.addEventListener('blur',()=>{el.value=normalizePhoneInput(el.value,true)})}
let contactRequestBusy=false;
function fillContact(el,phone){if(!el?.isConnected||$('phoneInput')!==el)return false;const v=normalizePhoneInput(phone,true);if(!validPhone(v))return false;el.value=v;notify('Номер получен');return true}
sharePhone=async function(){
 if(!identity){notify('Откройте приложение через @mid3dim_bot');return}
 const el=$('phoneInput');if(!el||contactRequestBusy)return;
 if(!tg?.requestContact||!tg.isVersionAtLeast?.('6.9')){el.focus();notify('Введите телефон вручную');return}
 contactRequestBusy=true;
 let settled=false,received=false;
 const finish=async(ok,info)=>{
  if(settled)return;settled=true;
  tg.offEvent?.('contactRequested',onContact);
  try{
   if(!ok){notify('Можно ввести номер вручную');return}
   const contact=info?.responseUnsafe?.contact;
   // Client-returned contact is used only as editable form data, never as authentication.
   if(contact&&String(contact.user_id)===String(identity?.id)&&fillContact(el,contact.phone_number)){received=true;return}
   notify('Получаем номер из Telegram…');
   for(let i=0;i<12&&el.isConnected&&$('phoneInput')===el;i++){
    try{const result=await api('/contact');if(result.phone&&fillContact(el,result.phone)){received=true;return}}catch{}
    await pause(i<4?650:1200)
   }
   if(!received&&el.isConnected)notify('Не удалось получить номер. Введите его вручную');
  }finally{contactRequestBusy=false}
 };
 const onContact=info=>finish(info?.status==='sent',info);
 try{tg.onEvent?.('contactRequested',onContact);tg.requestContact((ok,info)=>finish(ok,info));setTimeout(()=>{if(!settled)finish(false)},25000)}
 catch{tg.offEvent?.('contactRequested',onContact);contactRequestBusy=false;el.focus();notify('Введите телефон вручную')}
};

const orderStatuses=['Заказ в обработке','Изменилась цена','Уточняем детали','Заказ в работе','Заказ готов','Заказ отправлен','Заказ выдан','Заказ отменён'];
const terminal=o=>['Заказ выдан','Заказ отменён'].includes(o.status);
const orderLabel=o=>o.productName||o.title;
const safeId=id=>/^[a-zA-Z0-9-]{1,80}$/.test(id)?id:'';
const qid=id=>"'"+safeId(id)+"'";
const shortId=o=>o.id.slice(0,8).toUpperCase();
const dateLabel=v=>v?new Date(v.length===10?v+'T12:00:00+07:00':v).toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric',timeZone:'Asia/Krasnoyarsk'}):'Не указан';
function resetOrderDraft(){orderDraft=null;photoDraft=[];photoBusy=false}
function deliveryFields(v={},prefix='ord'){
 const method=v.method||'pickup';
 return '<div class="order-form-method"><label><input type="radio" name="'+prefix+'method" value="pickup" '+(method==='pickup'?'checked':'')+' onchange="orderDeliveryToggle(\''+prefix+'\')"> Самовывоз</label><label><input type="radio" name="'+prefix+'method" value="delivery" '+(method==='delivery'?'checked':'')+' onchange="orderDeliveryToggle(\''+prefix+'\')"> Доставка</label></div><div class="order-delivery-fields" id="'+prefix+'delivery" '+(method==='pickup'?'hidden':'')+'>'+field('Служба доставки',prefix+'service',v.service||'','text','maxlength="100" placeholder="СДЭК, Ozon, Авито…"')+field('ФИО получателя',prefix+'recipient',v.recipient||'','text','maxlength="200"')+area('Адрес или ПВЗ',prefix+'address',v.address||'','maxlength="500"')+field('Почтовый индекс',prefix+'postcode',v.postcode||'','text','maxlength="30"')+'</div>'
}
function getDelivery(prefix){const method=document.querySelector('input[name="'+prefix+'method"]:checked')?.value||'pickup';return method==='pickup'?{method}:{method,service:$(prefix+'service').value.trim(),recipient:$(prefix+'recipient').value.trim(),address:$(prefix+'address').value.trim(),postcode:$(prefix+'postcode').value.trim()}}
window.orderDeliveryToggle=function(prefix){const el=$(prefix+'delivery');el.hidden=getDelivery(prefix).method==='pickup';for(const f of el.querySelectorAll('input,textarea'))f.required=!el.hidden};
function photoControls(){return '<label class="field">Фотографии · до 5 шт.<input type="file" id="orderPhotoInput" accept="image/*" multiple onchange="addOrderPhotos(this)"></label><div id="orderPhotoPreview" class="order-photo-grid"></div><p id="photoStatus" class="order-form-status"></p>'}
function renderPhotoDraft(){const p=$('orderPhotoPreview');if(p)p.innerHTML=photoDraft.map((s,i)=>'<div class="order-photo"><img src="'+esc(s)+'" alt="Фото '+(i+1)+'"><button type="button" aria-label="Удалить фото" onclick="removeOrderPhoto('+i+')">×</button></div>').join('');const status=$('photoStatus');if(status)status.textContent=photoBusy?'Обрабатываем фотографии…':photoDraft.length+'/5'}
window.removeOrderPhoto=i=>{photoDraft.splice(i,1);renderPhotoDraft()};
async function compressPhoto(f){if(!f.type.startsWith('image/')||f.size>20*1024*1024)throw Error('Выберите изображение до 20 МБ');const url=URL.createObjectURL(f);try{const img=new Image();await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(Error('Не удалось открыть фото'));img.src=url});const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');let max=1100;for(let attempt=0;attempt<8;attempt++){const scale=Math.min(1,max/Math.max(img.width,img.height));canvas.width=Math.max(1,Math.round(img.width*scale));canvas.height=Math.max(1,Math.round(img.height*scale));ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);const data=canvas.toDataURL('image/jpeg',.75);if(data.length<260000)return data;max=Math.round(max*.76)}throw Error('Не удалось уменьшить фото')}finally{URL.revokeObjectURL(url)}}
window.addOrderPhotos=async input=>{if(photoBusy)return;const files=[...input.files].slice(0,5-photoDraft.length);if(!files.length)return;photoBusy=true;const target=$('orderPhotoPreview');renderPhotoDraft();try{for(const f of files){const data=await compressPhoto(f);if($('orderPhotoPreview')!==target)return;photoDraft.push(data);renderPhotoDraft()}}catch(e){showError(e)}finally{photoBusy=false;input.value='';renderPhotoDraft()}};
function enhanceOrderForm(name,fixed){const form=$('orderForm');if(!form)return;const draft=orderDraft||{name,comment:'',phone:serviceDraft?.phone||'',delivery:{method:'pickup'}};form.innerHTML=field('Название изделия','productName',draft.name,'text','required maxlength="150"')+area('Описание изделия','comment',draft.comment,'required maxlength="2000" placeholder="Размер, материал, цвет, пожелания…"')+photoControls()+'<div class="order-detail-section"><h3>Способ получения</h3>'+deliveryFields(draft.delivery)+'</div><button type="button" class="secondary" onclick="sharePhone()">☎ Поделиться номером</button>'+field('Телефон для связи','phoneInput',draft.phone,'tel','required autocomplete="tel" placeholder="+7 (___) ___-__-__"')+'<p class="sub">Стоимость доставки согласовывается отдельно. Оплата после согласования. Данные доступны только вам и администраторам.</p>';window.orderDeliveryToggle('ord');bindPhoneField();renderPhotoDraft()}
const originalRenderServiceStep=renderServiceStep;
renderServiceStep=function(){originalRenderServiceStep();if(serviceStep===2&&activeService!==null)enhanceOrderForm(services[activeService].title,false)};
const originalPrev=prevServiceStep;
prevServiceStep=function(){orderDraft={name:$('productName').value,comment:$('comment').value,phone:$('phoneInput').value,delivery:getDelivery('ord')};originalPrev()};

let pendingOrders=[],sendingOrders=new Set(),cancellingOrders=new Set(),fixSchema=false;
const queueKey=()=>identity?'mid3dim-pending-v102:'+identity.id:null;
function savePending(){
 const key=queueKey();if(!key)return;
 try{if(pendingOrders.length)sessionStorage.setItem(key,JSON.stringify(pendingOrders.map(p=>({...p,state:'failed'}))));else sessionStorage.removeItem(key)}
 catch{notify('Черновик хранится до закрытия приложения. Не закрывайте его до отправки.')}
}
function restorePending(){
 try{const key=queueKey();const raw=key&&sessionStorage.getItem(key);pendingOrders=raw?JSON.parse(raw):[];if(!Array.isArray(pendingOrders))pendingOrders=[]}catch{pendingOrders=[]}
 renderMyOrders();
 for(const p of pendingOrders)sendPending(p.id)
}
function reconcilePending(){const ids=new Set(myOrders.map(o=>o.id));if(pendingOrders.some(p=>ids.has(p.id))){pendingOrders=pendingOrders.filter(p=>!ids.has(p.id));savePending()}}
async function sendPending(id){
 const item=pendingOrders.find(x=>x.id===id);if(!item||sendingOrders.has(id)||!identity||!fixSchema)return;
 const uid=identity.id;sendingOrders.add(id);item.state='sending';renderMyOrders();
 try{
  // Idempotent requestId makes retries safe even if the previous response was lost.
  let result;try{result=await api('/orders','POST',item.data)}catch(err){if(err?.status&&err.status<500)throw err;try{result={order:await freshOrder(id)}}catch{throw err}}
  if(identity?.id!==uid)return;
  const order=result.order;if(order?.id!==id)throw Error('Не получено подтверждение сервера');
  myOrders=[order,...myOrders.filter(o=>o.id!==order.id)];pendingOrders=pendingOrders.filter(x=>x.id!==id);savePending();renderMyOrders();notify('Заказ принят');
  api('/orders/'+id+'/notify','POST',{}).catch(()=>{});
  if(admin){refreshAdmin().catch(()=>{});refreshStats()}
 }catch(err){
  if(identity?.id!==uid)return;
  const p=pendingOrders.find(x=>x.id===id);if(p){p.state='failed';p.error=err?.message||'Не удалось отправить';savePending();renderMyOrders()}
  notify('Заказ не подтверждён. Можно повторить отправку.');
 }finally{sendingOrders.delete(id)}
}
window.retryPendingOrder=id=>sendPending(id);
window.discardPendingOrder=async id=>{
 if(sendingOrders.has(id)||!confirm('Удалить неотправленный черновик?'))return;
 // Check server before discarding an ambiguous request.
 try{const o=await freshOrder(id);myOrders=[o,...myOrders.filter(x=>x.id!==id)]}catch(err){if(err?.status!==404){notify('Не удалось проверить заказ. Повторите позже.');return}}
 pendingOrders=pendingOrders.filter(p=>p.id!==id);savePending();renderMyOrders();
};
function pendingMarkup(p){return '<article class="tracking-card pending-card"><div class="track-top"><span class="sub">ЗАКАЗ · '+esc(p.id.slice(0,8).toUpperCase())+'</span></div><h3>'+esc(p.data.productName)+'</h3><div class="track-status">'+(p.state==='sending'?'Отправляем заказ…':'Отправка не подтверждена')+'</div><p class="sub">'+(p.state==='sending'?'Загружаем фотографии и сохраняем заявку. Можно пользоваться приложением. Не закрывайте его до подтверждения.':esc(p.error||'Повторите отправку.'))+'</p>'+(p.state==='sending'?'<div class="pending-progress"><i></i></div>':'<div class="track-actions"><button class="primary" onclick="retryPendingOrder('+qid(p.id)+')">Повторить</button><button class="secondary" onclick="discardPendingOrder('+qid(p.id)+')">Удалить черновик</button></div>')+'</article>'}
submitOrder=async function(){
 if(!identity)return notify('Откройте приложение через @mid3dim_bot');
 if(!fixSchema)return notify('Обновление сервера ещё не завершено. Попробуйте позже.');
 if(photoBusy||activeService===null&&activeProduct===null)return;
 const fixed=activeProduct!==null,item=fixed?products[activeProduct]:services[activeService];if(!item)return;
 const phone=normalizePhoneInput($('phoneInput').value,true),comment=$('comment').value.trim(),productName=$('productName').value.trim(),delivery=getDelivery('ord');
 if(!productName||!comment)return notify('Укажите название и описание изделия');
 if(!validPhone(phone))return notify('Укажите действительный телефон');
 if(delivery.method==='delivery'&&Object.values(delivery).some(v=>!v))return notify('Заполните данные доставки');
 const id=requestId||crypto.randomUUID(),data={requestId:id,fixed,itemId:item.id,options:fixed?[]:[...selection],phone,comment,productName,delivery,photos:[...photoDraft]};
 if(pendingOrders.some(x=>x.id===id)||sendingOrders.has(id))return;
 if(pendingOrders.length>=3)return notify('Дождитесь отправки предыдущих заказов');
 pendingOrders.push({id,data,state:'sending'});savePending();requestId=null;closeModal();resetOrderDraft();switchTab('catalog');renderMyOrders();
 $('myOrdersPanel')?.scrollIntoView?.({block:'start',behavior:'smooth'});
 sendPending(id);
};

function priceView(o){if(o.pendingPrice&&o.status==='Изменилась цена'){const p=o.pendingPrice,delta=p.new-p.old;return '<div class="track-price"><del>'+money(p.old)+'</del><b>'+money(p.new)+'</b><span class="track-delta '+(delta>0?'plus':'minus')+'">'+(delta>0?'+':'−')+money(Math.abs(delta))+'</span></div>'+(p.reason?'<p class="sub">'+esc(p.reason)+'</p>':'')}return '<div class="track-price"><b>'+money(o.price)+'</b>'+(o.discount?'<span class="track-delta minus">Скидка '+money(o.discount.amount)+'</span>':'')+'</div>'}
function progressView(o){if(!o.productionStart||!o.plannedEnd)return '<p class="sub">Плановый срок уточняется</p>';const start=Date.parse(o.productionStart),end=Date.parse(o.plannedEnd+'T23:59:59+07:00'),now=Date.now(),p=end>start?Math.max(0,Math.min(100,Math.round((now-start)/(end-start)*100))):0;return '<div class="track-progress"><span style="width:'+p+'%"></span></div><div class="track-dates"><span>'+esc(dateLabel(o.productionStart))+'</span><span>'+esc(dateLabel(o.plannedEnd))+'</span></div><button class="secondary" onclick="showOrderDetail('+qid(o.id)+')">'+(now>end?'Срок изготовления уточняется':'Плановая готовность: '+esc(dateLabel(o.plannedEnd)))+'</button><span class="sub">Прогресс по времени, не степень готовности</span>'}
function actionButtons(o){if(cancellingOrders.has(o.id))return '<p class="sub" role="status">Отменяем заказ…</p><div class="pending-progress"><i></i></div>';const id=qid(o.id);switch(o.status){case 'Изменилась цена':return '<div class="track-actions"><button class="primary" onclick="customerOrderAction('+id+',\'acceptPrice\')">Согласовано</button><button class="secondary" onclick="customerOrderAction('+id+',\'rejectPrice\')">Отменить</button></div>';case 'Уточняем детали':return '<p class="sub">'+esc(o.question||'Мастер ожидает ответа')+'</p><button class="primary" onclick="showOrderChat('+id+')">Ответить</button>';case 'Заказ в работе':return progressView(o);case 'Заказ готов':return '<div class="track-actions"><a class="secondary" href="tel:+79082015560">Связаться</a><button class="primary" onclick="showOrderDelivery('+id+')">'+(o.delivery?.method==='pickup'?'Получение':'Доставка')+'</button></div>';case 'Заказ отправлен':return '<div><span class="sub">Служба доставки</span><b style="display:block">'+esc(o.shipping?.service||'Уточняется')+'</b><p>Трек-код: '+esc(o.shipping?.track||'Уточняется')+'</p>'+(o.shipping?.track?'<button class="secondary" onclick="copyTrack('+id+')">Скопировать трек-код</button>':'')+(o.shipping?.url&&/^https:\/\//i.test(o.shipping.url)?'<a target="_blank" rel="noopener noreferrer" href="'+esc(o.shipping.url)+'">Отследить заказ ↗</a>':'')+'</div>';case 'Заказ выдан':return '<button class="secondary" onclick="closeModal();openReview(false)">Оставить отзыв</button>';case 'Заказ отменён':return '<p class="sub">'+esc(o.cancelReason||'Заказ отменён')+'</p>';default:return '<button class="secondary" onclick="showOrderDetail('+id+')">Просмотр заявки</button>'}}
function renderMyOrders(){const panel=$('myOrdersPanel');if(!panel)return;const active=myOrders.filter(o=>!terminal(o)),archived=myOrders.filter(terminal),pages=active.length+pendingOrders.length;panel.hidden=!identity||(!pages&&!archived.length);if(panel.hidden)return;const prev=$('orderRail')?.scrollLeft||0;panel.innerHTML='<div class="my-order-head"><h3>Мои заказы</h3><span class="sub">'+pages+' активных</span></div>'+(pages?'<div class="order-rail" id="orderRail">'+pendingOrders.map(pendingMarkup).join('')+active.map(o=>'<article class="tracking-card"><div class="track-top"><span class="sub">ЗАКАЗ № '+esc(shortId(o))+'</span><button class="order-history-link" onclick="showOrderDetail('+qid(o.id)+')">Подробнее ›</button></div><h3>'+esc(orderLabel(o))+'</h3><div class="track-status '+(o.status==='Заказ готов'?'done':'')+'">'+(cancellingOrders.has(o.id)?'Отмена заказа…':esc(o.status))+'</div>'+priceView(o)+actionButtons(o)+'</article>').join('')+'</div>':'')+(pages>1?'<div class="track-dots" id="orderDots">'+Array.from({length:pages},(_,i)=>'<button aria-label="Заказ '+(i+1)+'" class="'+(i===0?'on':'')+'" onclick="scrollOrder('+i+')"></button>').join('')+'</div>':'')+(archived.length?'<button class="order-history-link" onclick="showOrderHistory()">История заказов · '+archived.length+'</button>':'');const rail=$('orderRail');if(rail){rail.scrollLeft=prev;const syncDots=()=>{const dots=$('orderDots');if(!dots)return;const i=Math.round(rail.scrollLeft/(rail.clientWidth+10));[...dots.children].forEach((el,j)=>el.classList.toggle('on',i===j))};syncDots();rail.addEventListener('scroll',syncDots,{passive:true})}}
window.scrollOrder=i=>{const rail=$('orderRail');rail?.scrollTo({left:i*(rail.clientWidth+10),behavior:'smooth'})};
async function refreshMine(){if(!identity||!orderSchema)return;const result=await api('/orders');myOrders=result.orders;reconcilePending();renderMyOrders()}
function lookupOrder(id){return myOrders.find(o=>o.id===id)||orders.find(o=>o.id===id)}
window.copyTrack=async id=>{const v=lookupOrder(id)?.shipping?.track;if(!v)return;try{await navigator.clipboard.writeText(v);notify('Трек-код скопирован')}catch{modal('Трек-код',field('Скопируйте код','trackCopy',v))}};

function photoMarkup(photos){return photos?.length?'<div class="order-photo-grid" data-gallery>'+photos.map(p=>'<div class="order-photo" data-private-photo="'+esc(p.key)+'">Фото…</div>').join('')+'</div>':''}
let galleryState=null,gallerySequence=0,galleryTouch=null,gallerySwipeAt=0;
function validPhotoData(data){return typeof data==='string'&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(data)}
async function fetchPrivatePhoto(id,key){const p=await api('/orders/'+id+'/photos/'+encodeURIComponent(key));if(!validPhotoData(p.data))throw Error('Фото недоступно');return p.data}
async function loadPrivatePhotos(id){
 const els=[...$('modalBody').querySelectorAll('[data-private-photo]')];
 await Promise.allSettled(els.map(async el=>{
  try{const data=await fetchPrivatePhoto(id,el.dataset.privatePhoto);if(!el.isConnected)return;
   el.innerHTML='<img alt="Фото заказа" src="'+esc(data)+'">';
   if(el.closest('[data-gallery]')){el.dataset.orderId=id;el.classList.add('previewable');el.setAttribute('role','button');el.tabIndex=0;el.setAttribute('aria-label','Открыть фотографию')}
  }catch{if(el.isConnected)el.textContent='Фото недоступно'}
 }));
}
function openGallery(tile){
 const grid=tile.closest('[data-gallery]');if(!grid)return;
 const items=[...grid.querySelectorAll('[data-private-photo]')],id=tile.dataset.orderId;
 if(!safeId(id))return;
 galleryState={id,items:items.map(el=>({key:el.dataset.privatePhoto,src:el.querySelector('img')?.getAttribute('src')||null})),index:items.indexOf(tile),returnFocus:tile};
 $('photoViewer').hidden=false;renderGallery();$('photoViewerClose').focus();
}
function closeGallery(){
 const focus=galleryState?.returnFocus;galleryState=null;gallerySequence++;$('photoViewer').hidden=true;$('photoViewerStage').innerHTML='';if(focus?.isConnected)focus.focus();
}
async function renderGallery(){
 const state=galleryState;if(!state)return;const seq=++gallerySequence;
 const item=state.items[state.index],count=state.items.length;
 $('photoViewerCount').textContent=(state.index+1)+' / '+count;$('photoViewerNav').hidden=count<2;$('photoViewerPrev').disabled=state.index===0;$('photoViewerNext').disabled=state.index===count-1;
 $('photoViewerDots').innerHTML=state.items.map((_,i)=>'<i class="'+(i===state.index?'on':'')+'"></i>').join('');
 const stage=$('photoViewerStage');stage.innerHTML='<p>Загружаем фотографию…</p>';
 try{const data=item.src||await fetchPrivatePhoto(state.id,item.key);if(seq!==gallerySequence||!galleryState)return;item.src=data;stage.innerHTML='<img alt="Фото '+(state.index+1)+' из '+count+'" src="'+esc(data)+'">'}
 catch{if(seq===gallerySequence&&galleryState)stage.innerHTML='<p>Не удалось загрузить фото. Нажмите, чтобы повторить.</p>'}
}
function moveGallery(delta){if(!galleryState)return;const index=galleryState.index+delta;if(index<0||index>=galleryState.items.length)return;galleryState.index=index;renderGallery()}
$('modalBody').addEventListener('click',e=>{const el=e.target.closest('.order-photo.previewable');if(el)openGallery(el)});
$('modalBody').addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.matches('.order-photo.previewable')){e.preventDefault();openGallery(e.target)}});
$('photoViewerClose').addEventListener('click',closeGallery);
$('photoViewerPrev').addEventListener('click',()=>moveGallery(-1));$('photoViewerNext').addEventListener('click',()=>moveGallery(1));
$('photoViewerStage').addEventListener('touchstart',e=>{galleryTouch=e.touches.length===1?{x:e.touches[0].clientX,y:e.touches[0].clientY}:null},{passive:true});
$('photoViewerStage').addEventListener('touchcancel',()=>{galleryTouch=null},{passive:true});
$('photoViewerStage').addEventListener('touchend',e=>{if(!galleryTouch)return;const dx=e.changedTouches[0].clientX-galleryTouch.x,dy=e.changedTouches[0].clientY-galleryTouch.y;galleryTouch=null;if(Math.abs(dx)>24&&Math.abs(dx)>Math.abs(dy)*1.2){gallerySwipeAt=Date.now();if(e.cancelable)e.preventDefault();moveGallery(dx<0?1:-1)}},{passive:false});
$('photoViewerStage').addEventListener('click',e=>{if(!galleryState||Date.now()-gallerySwipeAt<350)return;if(!$('photoViewerStage').querySelector('img')){renderGallery();return}const r=$('photoViewerStage').getBoundingClientRect(),x=e.clientX-r.left;if(x<r.width*.28)moveGallery(-1);else if(x>r.width*.72)moveGallery(1)});
document.addEventListener('keydown',e=>{if(!galleryState)return;if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();closeGallery()}else if(e.key==='ArrowLeft'){e.preventDefault();moveGallery(-1)}else if(e.key==='ArrowRight'){e.preventDefault();moveGallery(1)}},true);
function deliverySummary(o){const v=o.delivery||{method:'pickup'};return v.method==='pickup'?'Самовывоз':esc([v.service,v.recipient,v.address,v.postcode].filter(Boolean).join(' · '))}
function orderList(list,mode){return list.length?list.map(o=>'<button class="order-list-item" onclick="showOrderDetail('+qid(o.id)+','+(mode==='admin')+')"><span class="sub">№ '+esc(shortId(o))+' · '+esc(dateLabel(o.date))+'</span><b>'+esc(orderLabel(o))+'</b><span class="track-status">'+esc(o.status)+'</span><p class="sub">'+money(o.price)+'</p></button>').join(''):'<div class="empty">Заказов пока нет</div>'}
window.showOrderHistory=()=>modal('История заказов',orderList(myOrders.filter(terminal),'client'),'<button class="secondary" onclick="closeModal()">Закрыть</button>');
async function freshOrder(id){if(!safeId(id))throw Error('Заказ не найден');const {order}=await api('/orders/'+id);return order}
function detailBody(o){return '<div class="track-top"><span class="sub">№ '+esc(shortId(o))+'</span><span class="track-status">'+esc(o.status)+'</span></div><h3>'+esc(orderLabel(o))+'</h3>'+priceView(o)+'<div class="order-detail-section"><h3>Описание</h3><p>'+esc(o.comment||'')+'</p><p class="sub">'+esc(o.category||o.title)+' · '+esc((o.options||[]).join(', ')||'Без дополнительных услуг')+'</p>'+photoMarkup(o.photos)+'</div><div class="order-detail-section"><h3>Получение</h3><p>'+deliverySummary(o)+'</p><p>Телефон: '+esc(o.phone)+'</p>'+(o.deliveryConfirmedAt?'<span class="sub">Данные подтверждены '+esc(dateLabel(o.deliveryConfirmedAt))+'</span>':'')+'</div>'}
function historyMarkup(o){return '<div class="order-detail-section"><h3>История изменений</h3>'+[...(o.history||[])].reverse().map(e=>'<div class="order-history-event"><b>'+esc(e.event)+'</b><div>'+esc(e.detail||'')+'</div><span class="sub">'+esc(dateLabel(e.at))+' · '+esc(e.actorName||(e.actor==='admin'?'Администратор':'Клиент'))+'</span></div>').join('')+'</div>'}

function canCustomerEdit(o){return !o.productionStart&&['Заказ в обработке','Изменилась цена','Уточняем детали'].includes(o.status)}
function customerEditButtons(o){return canCustomerEdit(o)&&fixSchema&&!cancellingOrders.has(o.id)?'<div class="track-actions"><button class="secondary" onclick="editOwnOrder('+qid(o.id)+')">Изменить заказ</button><button class="secondary danger-link" onclick="cancelOwnOrder('+qid(o.id)+')">Отменить заказ</button></div>':''}
let editRetained=[];
function renderRetained(id){
 const panel=$('retainedPhotoGrid');if(!panel)return;
 panel.innerHTML=editRetained.map((p,i)=>'<div class="order-photo"><span data-private-photo="'+esc(p.key)+'">Фото…</span><button type="button" onclick="removeRetained('+i+','+qid(id)+')" aria-label="Убрать фото">×</button></div>').join('');
 loadPrivatePhotos(id);
}
window.removeRetained=(i,id)=>{editRetained.splice(i,1);renderRetained(id)};
window.editOwnOrder=async id=>{
 try{const o=await freshOrder(id);if(!canCustomerEdit(o))return notify('Изготовление уже началось. Свяжитесь с мастером');
 photoDraft=[];editRetained=[...(o.photos||[])];
 modal('Редактировать заказ',field('Название изделия','productName',o.productName||o.title,'text','maxlength="150"')+area('Описание','comment',o.comment||'','maxlength="2000"')+'<div id="retainedPhotoGrid" class="order-photo-grid"></div>'+photoControls()+deliveryFields(o.delivery,'own')+field('Телефон','phoneInput',o.phone,'tel','autocomplete="tel"')+'<p class="sub">После изменения мастер получит уведомление, а заказ вернётся в обработку.</p>','<button class="primary" onclick="saveOwnOrder('+qid(id)+',\''+esc(o.revision)+'\')">Сохранить изменения</button><button class="secondary" onclick="showOrderDetail('+qid(id)+')">Назад</button>');
 window.orderDeliveryToggle('own');bindPhoneField();renderRetained(id);renderPhotoDraft();
 }catch(err){showError(err)}
};
window.saveOwnOrder=(id,rev)=>{
 const productName=$('productName').value.trim(),comment=$('comment').value.trim(),phone=normalizePhoneInput($('phoneInput').value,true),delivery=getDelivery('own');
 if(!productName||!comment||!validPhone(phone))return notify('Заполните название, описание и телефон');
 if(delivery.method==='delivery'&&Object.values(delivery).some(v=>!v))return notify('Заполните данные доставки');
 if(editRetained.length+photoDraft.length>5)return notify('До пяти фотографий вместе с ранее загруженными');
 return applyOrderAction(id,'editOrder',{productName,comment,phone,delivery,photos:[...photoDraft],retainedPhotos:editRetained.map(p=>p.key)},false,rev);
};

async function cancelInBackground(id,action){
 if(cancellingOrders.has(id)||orderBusy)return;
 cancellingOrders.add(id);closeModal();switchTab('catalog');renderMyOrders();
 try{
  const o=await freshOrder(id);if(o.status==='Заказ отменён'){myOrders=myOrders.map(x=>x.id===id?o:x);orders=orders.map(x=>x.id===id?o:x);notify('Заказ отменён');return}
  let result;
  try{result=await api('/orders/'+id,'PUT',{action,revision:o.revision,asCustomer:true})}
  catch(err){try{const saved=await freshOrder(id);if(saved.status!=='Заказ отменён')throw err;result={order:saved}}catch{throw err}}
  if(result.order?.status!=='Заказ отменён')throw Error('Сервер не подтвердил отмену');
  myOrders=myOrders.map(x=>x.id===id?result.order:x);orders=orders.map(x=>x.id===id?result.order:x);
  updateCount();if(admin)refreshStats();notify('Заказ отменён');
 }catch(err){showError(err);refreshMine().catch(()=>{})}
 finally{cancellingOrders.delete(id);renderMyOrders()}
}
window.cancelOwnOrder=id=>{if(cancellingOrders.has(id)||orderBusy)return;if(!confirm('Отменить заказ? Он останется в истории как отменённый.'))return;return cancelInBackground(id,'cancelOrder')};


window.showOrderDetail=async(id,asAdmin=false)=>{try{const o=await freshOrder(id);const managed=asAdmin&&admin;const idArg=qid(id);const management=managed?'<div class="order-detail-section"><h3>Управление заказом</h3><div class="order-detail-buttons">'+[['status','Изменить статус'],['price','Изменить цену'],['discount','Скидка'],['deadline','Плановый срок'],['question','Уточнить детали'],['shipping','Отправление']].map(([k,label])=>'<button class="secondary" onclick="editOrderAction('+idArg+',\''+k+'\')">'+label+'</button>').join('')+'<button class="secondary" onclick="showOrderChat('+idArg+',true)">Обсуждение</button><button class="secondary" onclick="showOrderDelivery('+idArg+',true)">Получение</button></div></div>':'<div class="order-detail-section">'+(o.status==='Заказ в работе'?progressView(o):o.status==='Заказ в обработке'?'':actionButtons(o))+'<div class="order-customer-actions"><button class="secondary" onclick="showOrderChat('+idArg+')">Обсуждение заказа</button>'+customerEditButtons(o)+'</div></div>';modal(managed?'Управление заказом':'Мой заказ',detailBody(o)+management+historyMarkup(o),'<button class="secondary" onclick="'+(managed?'showOrders()':'closeModal()')+'">Назад</button>');loadPrivatePhotos(id)}catch(e){showError(e)}};
async function applyOrderAction(id,action,data={},asAdmin=false,revision=null,after='detail'){if(orderBusy||photoBusy||cancellingOrders.has(id))return;orderBusy=true;try{const o=revision?{revision}:await freshOrder(id);const result=await api('/orders/'+id,'PUT',{...data,action,revision:o.revision,asCustomer:!asAdmin});myOrders=myOrders.map(x=>x.id===id?result.order:x);orders=orders.map(x=>x.id===id?result.order:x);renderMyOrders();updateCount();if(admin)refreshStats();notify('Заказ обновлён');if(after==='chat')await window.showOrderChat(id,asAdmin);else await window.showOrderDetail(id,asAdmin);return true}catch(e){showError(e);return false}finally{orderBusy=false}}
window.customerOrderAction=async(id,action)=>{if(action==='rejectPrice'){if(!confirm('Отменить заказ?'))return;return cancelInBackground(id,'rejectPrice')}const cached=lookupOrder(id);if(!cached)return;await applyOrderAction(id,action,{},false,cached.revision)};
window.showOrderDelivery=async(id,asAdmin=false)=>{try{const o=await freshOrder(id);if(!asAdmin&&o.status!=='Заказ готов')return notify('Доступно после готовности заказа');modal('Данные получения','<form id="deliveryForm">'+deliveryFields(o.delivery,'edit')+'<p class="sub">Подтвердите данные или внесите изменения. Мастер получит уведомление.</p></form>','<button class="primary" onclick="saveOrderDelivery('+qid(id)+','+Boolean(asAdmin&&admin)+',\''+esc(o.revision)+'\')">Подтвердить данные</button>');window.orderDeliveryToggle('edit')}catch(e){showError(e)}};
window.saveOrderDelivery=(id,asAdmin,rev)=>{const delivery=getDelivery('edit');if(delivery.method==='delivery'&&Object.values(delivery).some(v=>!v))return notify('Заполните данные доставки');return applyOrderAction(id,'delivery',{delivery},asAdmin,rev)};

let messageSchema=false,messageQueue=[],messageSending=new Set(),chatView=null;
const chatQueueKey=()=>identity?'mid3dim-messages-v108:'+identity.id:null;
function saveChatQueue(){try{const key=chatQueueKey();if(!key)return;if(messageQueue.length)sessionStorage.setItem(key,JSON.stringify(messageQueue.map(m=>({...m,state:'failed'}))));else sessionStorage.removeItem(key)}catch{}}
function restoreChatQueue(){try{const raw=sessionStorage.getItem(chatQueueKey());messageQueue=raw?JSON.parse(raw):[];if(!Array.isArray(messageQueue))messageQueue=[]}catch{messageQueue=[]}for(const m of messageQueue)sendChatQueued(m.id)}
function paintPendingChat(){
 const host=$('pendingChatMessages');if(!host||!chatView)return;
 host.innerHTML=messageQueue.filter(m=>m.orderId===chatView.id&&m.asAdmin===chatView.asAdmin).map(m=>'<div class="order-chat-message mine message-pending"><p>'+esc(m.text)+'</p>'+(m.photos.length?'<p class="sub">Фото: '+m.photos.length+'</p>':'')+'<span class="message-state">'+(m.state==='sending'?'Отправляем…':'Не подтверждено · '+esc(m.error||'Повторите отправку'))+'</span>'+(m.state==='failed'?'<div class="track-actions"><button class="secondary" onclick="retryChatMessage('+qid(m.id)+')">Повторить</button><button class="secondary" onclick="discardChatMessage('+qid(m.id)+')">Убрать черновик</button></div>':'')+'</div>').join('');
}
async function sendChatQueued(messageId){
 const m=messageQueue.find(x=>x.id===messageId);if(!m||messageSending.has(messageId)||!identity||!messageSchema)return;
 messageSending.add(messageId);m.state='sending';paintPendingChat();
 try{
  let order=await freshOrder(m.orderId);
  if(!(order.messages||[]).some(x=>x.id===m.id)){
   try{const result=await api('/orders/'+m.orderId,'PUT',{action:'message',messageId:m.id,text:m.text,photos:m.photos,revision:order.revision,asCustomer:!m.asAdmin});order=result.order}
   catch(err){try{order=await freshOrder(m.orderId);if(!order.messages.some(x=>x.id===m.id))throw err}catch{throw err}}
  }
  if(!(order.messages||[]).some(x=>x.id===m.id))throw Error('Нет подтверждения записи');
  myOrders=myOrders.map(x=>x.id===order.id?order:x);orders=orders.map(x=>x.id===order.id?order:x);messageQueue=messageQueue.filter(x=>x.id!==messageId);saveChatQueue();renderMyOrders();updateCount();paintPendingChat();
  if(chatView?.id===m.orderId&&chatView.asAdmin===m.asAdmin&&!$('overlay').hidden&&$('pendingChatMessages'))renderSavedChat(order);
  notify('Сообщение сохранено');
  api('/orders/'+m.orderId+'/messages/'+m.id+'/notify','POST',{}).catch(()=>{});
 }catch(err){m.state='failed';m.error=err?.message||'Ошибка отправки';saveChatQueue();paintPendingChat();notify('Сообщение не подтверждено. Можно повторить.')}
 finally{messageSending.delete(messageId)}
}
window.retryChatMessage=id=>sendChatQueued(id);
window.discardChatMessage=async id=>{if(messageSending.has(id)||!confirm('Убрать неотправленный черновик?'))return;const m=messageQueue.find(x=>x.id===id);if(!m)return;try{const order=await freshOrder(m.orderId);if(order.messages.some(x=>x.id===id)&&chatView?.id===m.orderId)renderSavedChat(order)}catch(err){if(err.status!==404){showError(err);return}}messageQueue=messageQueue.filter(x=>x.id!==id);saveChatQueue();paintPendingChat()};
function chatMessagesMarkup(o,asAdmin){return (o.messages||[]).map(m=>'<div class="order-chat-message '+(m.actor===(asAdmin?'admin':'client')?'mine':'')+'"><span class="sub">'+esc(m.name||(m.actor==='admin'?'Мастер':'Клиент'))+' · '+esc(new Date(m.at).toLocaleString('ru-RU'))+'</span><p>'+esc(m.text)+'</p>'+photoMarkup(m.photos)+'</div>').join('')||'<p class="sub">Сообщений пока нет</p>'}
function renderSavedChat(o){if(!chatView||chatView.id!==o.id||!$('savedChatMessages'))return;$('savedChatMessages').innerHTML=chatMessagesMarkup(o,chatView.asAdmin);loadPrivatePhotos(o.id)}
window.showOrderChat=async(id,asAdmin=false)=>{
 try{const o=await freshOrder(id);photoDraft=[];chatView={id,asAdmin:Boolean(asAdmin)};
 modal('Обсуждение № '+shortId(o),'<div id="savedChatMessages">'+chatMessagesMarkup(o,asAdmin)+'</div><div id="pendingChatMessages"></div>',terminal(o)?'<button class="secondary" onclick="showOrderDetail('+qid(id)+','+asAdmin+')">Назад</button>':'<div>'+area('Сообщение','orderMessage','','maxlength="2000"')+photoControls()+'<button class="primary" onclick="sendOrderMessage('+qid(id)+','+asAdmin+',\''+esc(o.revision)+'\')">Отправить</button></div>');
 renderPhotoDraft();paintPendingChat();loadPrivatePhotos(id);
 // Resume the current user's unsent notifications when reopening their conversation.
 for(const m of (o.messages||[]).filter(m=>m.notice?.state==='pending'&&(admin||String(m.actorId)===String(identity?.id))).slice(-3)){api('/orders/'+id+'/messages/'+m.id+'/notify','POST',{}).catch(()=>{})}
 }catch(e){showError(e)}
};
window.sendOrderMessage=(id,asAdmin,rev)=>{
 if(!messageSchema)return notify('Обновление сервера ещё не завершено');
 if(photoBusy)return notify('Дождитесь обработки фотографий');
 const text=$('orderMessage').value.trim();if(!text&&!photoDraft.length)return notify('Введите сообщение или добавьте фото');
 if(messageQueue.length>=5)return notify('Дождитесь отправки предыдущих сообщений');
 const m={id:crypto.randomUUID(),orderId:id,asAdmin:Boolean(asAdmin),text,photos:[...photoDraft],state:'sending'};
 messageQueue.push(m);saveChatQueue();$('orderMessage').value='';photoDraft=[];renderPhotoDraft();paintPendingChat();sendChatQueued(m.id);
};

window.editOrderAction=async(id,action)=>{if(!admin)return;try{const o=await freshOrder(id);photoDraft=[];let form='';if(action==='status'){form='<label class="field">Статус<select id="orderStatusSelect" onchange="statusFields()">'+orderStatuses.map(s=>'<option '+(s===o.status?'selected':'')+'>'+esc(s)+'</option>').join('')+'</select></label><div id="statusExtra"></div>'}else if(action==='price')form=field('Новая стоимость, ₽','newPrice',o.pendingPrice?.new??o.price,'number','min="0" step=".01"')+area('Причина изменения','actionReason');else if(action==='discount')form='<label class="field">Вид скидки<select id="discountKind"><option value="percent" '+(o.discount?.kind!=='amount'?'selected':'')+'>Проценты</option><option value="amount" '+(o.discount?.kind==='amount'?'selected':'')+'>Рубли</option></select></label>'+field('Размер скидки','discountValue',o.discount?.value||0,'number','min="0" step=".01"')+'<p class="sub">Стоимость до скидки: '+money(o.basePrice??o.price)+'</p>';else if(action==='deadline')form=field('Плановая дата','plannedEnd',o.plannedEnd||'','date')+area('Причина переноса','actionReason');else if(action==='question')form=area('Вопрос клиенту','orderMessage','','maxlength="2000"')+photoControls();else if(action==='shipping')form=shippingFields(o);modal('Управление заказом',form,'<button class="primary" onclick="saveOrderAction('+qid(id)+',\''+action+'\',\''+esc(o.revision)+'\')">Сохранить</button><button class="secondary" onclick="showOrderDetail('+qid(id)+',true)">Назад</button>');if(action==='status'){window.statusDraft=o;window.statusFields()}if(action==='question')renderPhotoDraft()}catch(e){showError(e)}};
function shippingFields(o){return field('Служба доставки','shipService',o.shipping?.service||o.delivery?.service||'','text','maxlength="100"')+field('Трек-код','shipTrack',o.shipping?.track||'','text','maxlength="160"')+field('Ссылка отслеживания (необязательно)','shipUrl',o.shipping?.url||'','url','maxlength="500"')}
window.statusFields=()=>{const s=$('orderStatusSelect').value,o=window.statusDraft;let extra='';if(s==='Заказ в работе')extra=field('Плановая дата готовности','plannedEnd',o.plannedEnd||'','date');else if(s==='Заказ отправлен')extra=shippingFields(o);else if(s==='Заказ отменён')extra=area('Причина отмены','actionReason');else if(s==='Изменилась цена')extra=field('Новая стоимость, ₽','newPrice',o.price,'number','min="0" step=".01"')+area('Причина изменения','actionReason');else if(s==='Уточняем детали')extra=area('Вопрос клиенту','orderMessage','','maxlength="2000"')+photoControls();$('statusExtra').innerHTML=extra;if(s==='Уточняем детали')renderPhotoDraft()};
window.saveOrderAction=(id,action,rev)=>{let data={};if(action==='status'){const status=$('orderStatusSelect').value;if(status==='Изменилась цена')action='price';else if(status==='Уточняем детали')action='question';else {data.status=status;if(status==='Заказ в работе')data.plannedEnd=$('plannedEnd').value;if(status==='Заказ отменён')data.reason=$('actionReason').value;if(status==='Заказ отправлен')Object.assign(data,{service:$('shipService').value,track:$('shipTrack').value,url:$('shipUrl').value})}}if(action==='price'){data={price:Number($('newPrice').value),reason:$('actionReason').value};if(!$('newPrice').value)return notify('Укажите цену')}if(action==='discount')data={kind:$('discountKind').value,value:Number($('discountValue').value)};if(action==='deadline')data={plannedEnd:$('plannedEnd').value,reason:$('actionReason').value};if(action==='question')data={text:$('orderMessage').value,photos:photoDraft};if(action==='shipping')data={service:$('shipService').value,track:$('shipTrack').value,url:$('shipUrl').value};return applyOrderAction(id,action,data,true,rev)};

openReview=function(story){
 if(!identity){notify('Откройте приложение через @mid3dim_bot');return}
 oldOpenReview(story);const name=$('reviewName');if(name){name.value=identity.name;name.readOnly=true}
};
submitReview=async function(story){
 if(!identity||story&&!admin||reviewBusy)return;
 const text=$('reviewText').value.trim();if(!text){notify('Заполните отзыв');return}
 reviewBusy=true;const btn=$('publishReview');if(btn)btn.disabled=true;
 try{const {review}=await api('/reviews','POST',{text,rating,story,photo:photoData});reviews=[review,...reviews];closeModal();switchTab('reviews');notify('Публикация добавлена')}
 catch(e){showError(e)}finally{reviewBusy=false;if(btn)btn.disabled=false}
};
showOrders=async function(){if(!admin)return;if(!orderSchema)return notify('Обновление сервера ещё не завершено');try{await refreshAdmin();modal('Заявки клиентов',orderList(orders,'admin'),'<button class="secondary" onclick="closeModal()">Закрыть</button>')}catch(e){showError(e)}};
showFinance=function(kind=financeTab){if(!admin)return;oldShowFinance(kind)};


let courses=[],trainingSchema=false,trainingBusy=false,courseEditBusy=false,courseEditPhoto='',trainingDraft=null;

function fitCourseViewport(){
 const section=$('coursesSection'),rail=$('courseRail'),dock=document.querySelector('.dock');
 if(!section||section.hidden||!rail||!dock)return;
 const railTop=rail.getBoundingClientRect().top+(window.scrollY||0);
 const viewport=window.visualViewport;
 const viewportBottom=viewport?viewport.offsetTop+viewport.height:window.innerHeight;
 const dockTop=Math.min(dock.getBoundingClientRect().top,viewportBottom);
 // Reserve the button, gap, pagination and a small bottom clearance.
 const available=Math.floor(dockTop-railTop-91);
 const natural=Math.floor(rail.clientWidth*1200/896);
 const height=Math.max(150,Math.min(natural,available));
 if(Number.isFinite(height)&&natural>0)section.style.setProperty('--course-art-height',height+'px');
}
function scheduleCourseFit(){if(typeof window.requestAnimationFrame==='function')window.requestAnimationFrame(fitCourseViewport);else fitCourseViewport()}
window.addEventListener('resize',scheduleCourseFit,{passive:true});
window.visualViewport?.addEventListener('resize',scheduleCourseFit,{passive:true});
tg?.onEvent?.('viewportChanged',scheduleCourseFit);

function courseArt(x){return '<div class="course-art">'+(x.photo?'<img src="'+esc(x.photo)+'" loading="lazy" alt="'+esc(x.title)+'">':'<div class="course-fallback"><strong>3Dim / '+(x.id==='course-0'?'КУРС':'ОБУЧЕНИЕ')+'</strong><h3>'+esc(x.title)+'</h3><p class="sub">'+esc(x.desc||'')+'</p></div>')+'</div>'}
function renderCourses(){const rail=$('courseRail');if(!rail)return;const pos=rail.scrollLeft;rail.innerHTML=courses.length?courses.map((x,i)=>'<article class="course-card">'+courseArt(x)+'<button class="primary" onclick="openTraining('+i+')">Начать обучение</button></article>').join(''):'<p class="sub">Курсы скоро появятся</p>';rail.scrollLeft=pos||0;const dots=$('courseDots');dots.innerHTML=courses.length>1?courses.map((_,i)=>'<button aria-label="Курс '+(i+1)+'" onclick="scrollCourse('+i+')"></button>').join(''):'';dots.hidden=courses.length<2;syncCoursePage();scheduleCourseFit()}
function syncCoursePage(){const rail=$('courseRail');if(!rail)return;const i=Math.max(0,Math.min(courses.length-1,Math.round(rail.scrollLeft/(rail.clientWidth+10))));$('coursePage').textContent=courses.length?(i+1)+' / '+courses.length:'';[...$('courseDots').children].forEach((el,j)=>el.classList.toggle('on',i===j))}
$('courseRail').addEventListener('scroll',syncCoursePage,{passive:true});
window.scrollCourse=i=>{$('courseRail').scrollTo({left:i*($('courseRail').clientWidth+10),behavior:'smooth'})};
window.openTraining=i=>{
 if(!identity)return notify('Откройте приложение через Telegram');if(!trainingSchema)return notify('Обновление сервера ещё не завершено');const x=courses[i];if(!x)return;
 if(trainingDraft)return notify('Сначала завершите отправку предыдущей заявки');
 modal(x.title,'<div class="training-terms"><div><span>Стоимость обучения</span><b>'+money(x.price)+'</b></div><div><span>Продолжительность занятия</span><b>'+esc(x.duration)+'</b></div><div><span>Формат встреч</span><b>'+esc(x.format)+'</b></div></div>'+field('Ваше имя','trainingName',identity.name||'','text','maxlength="150"')+'<button class="secondary" onclick="sharePhone()">Поделиться номером</button>'+field('Телефон','phoneInput','','tel','autocomplete="tel"')+'<p class="sub">Мастер свяжется с вами для согласования времени и условий. Заявка не является оплатой.</p>','<button class="primary" onclick="submitTraining('+i+')">Оставить заявку</button>');bindPhoneField();
};
const trainingKey=()=>identity?'mid3dim-training-pending-v109:'+identity.id:null;
function storeTraining(){try{const key=trainingKey();if(!key)return;if(trainingDraft)sessionStorage.setItem(key,JSON.stringify(trainingDraft));else sessionStorage.removeItem(key)}catch{}}
function paintTraining(){const el=$('coursePending');el.hidden=!trainingDraft;if(!trainingDraft)return;el.innerHTML=trainingBusy?'Отправляем заявку на обучение…':'Заявка не подтверждена. '+esc(trainingDraft.error||'')+' <button class="secondary" onclick="retryTraining()">Повторить</button> <button class="secondary" onclick="discardTraining()">Убрать черновик</button>'}
function restoreTrainingDraft(){try{const raw=sessionStorage.getItem(trainingKey());trainingDraft=raw?JSON.parse(raw):null}catch{trainingDraft=null}if(trainingDraft)sendTraining()}
async function sendTraining(){if(!trainingDraft||trainingBusy||!identity)return;trainingBusy=true;paintTraining();const data=trainingDraft;try{const r=await api('/training','POST',data);if(r.request?.id!==data.requestId)throw Error('Нет подтверждения');trainingDraft=null;storeTraining();notify('Заявка на обучение принята');if(admin)refreshTrainingCount()}catch(e){trainingDraft.error=e.message;storeTraining();notify('Заявка не подтверждена')}finally{trainingBusy=false;paintTraining()}}
window.retryTraining=sendTraining;window.discardTraining=()=>{if(trainingBusy)return;if(confirm('Убрать черновик? Уже сохранённая заявка останется у мастера.')){trainingDraft=null;storeTraining();paintTraining()}};
window.submitTraining=i=>{const x=courses[i];if(!x||trainingDraft||trainingBusy)return;const name=$('trainingName').value.trim(),phone=normalizePhoneInput($('phoneInput').value,true);if(!name||!validPhone(phone))return notify('Укажите имя и телефон');trainingDraft={requestId:crypto.randomUUID(),courseId:x.id,title:x.title,price:x.price,duration:x.duration,format:x.format,name,phone};storeTraining();closeModal();sendTraining()};
async function refreshTrainingCount(){if(!admin||!trainingSchema)return;try{const r=await api('/admin/training');$('trainingCount').textContent=r.requests.filter(x=>x.status==='Новая').length}catch{$('trainingCount').textContent='—'}}
window.showTrainingRequests=async()=>{if(!admin||!trainingSchema)return notify('Раздел пока недоступен');try{const {requests}=await api('/admin/training');$('trainingCount').textContent=requests.filter(x=>x.status==='Новая').length;modal('Заявки на обучение',requests.length?requests.map(x=>'<article class="training-list-item"><span class="sub">'+esc(new Date(x.date).toLocaleString('ru-RU'))+'</span><h3>'+esc(x.title)+'</h3><p>'+esc(x.name)+' · <a href="tel:'+esc(x.phone)+'">'+esc(x.phone)+'</a></p><p>'+money(x.price)+' · '+esc(x.duration)+'</p><p>'+esc(x.format)+'</p><label class="field">Статус<select onchange="setTrainingStatus('+qid(x.id)+',this)">'+['Новая','Связались','Обучение согласовано','Завершена','Отменена'].map(s=>'<option '+(s===x.status?'selected':'')+'>'+s+'</option>').join('')+'</select></label></article>').join(''):'<div class="empty">Заявок пока нет</div>','<button class="secondary" onclick="closeModal()">Закрыть</button>')}catch(e){showError(e)}};
window.setTrainingStatus=async(id,select)=>{if(!admin)return;select.disabled=true;try{await api('/admin/training/'+id,'PUT',{status:select.value});notify('Статус сохранён');refreshTrainingCount()}catch(e){showError(e);showTrainingRequests()}finally{select.disabled=false}};
async function loadAdminCourses(){const r=await api('/catalog','GET',undefined,false);if(r.trainingSchema!==1)throw Error('Обновление сервера ещё не завершено');courses=r.courses;revisions.courses=r.revisions.courses;renderCourses()}
function courseAdminModal(){modal('Управление курсами','<button class="primary" onclick="editCourse(-1)">＋ Добавить курс</button><p class="sub">Редактируйте условия, загружайте карточки или импортируйте подготовленный файл с фотографиями.</p><label class="field">Импорт карточек из файла<input type="file" accept=".json,application/json" onchange="importCoursePhotos(this)"></label><p id="courseImportStatus" class="sub"></p>'+courses.map((x,i)=>'<div class="course-admin-row"><div class="course-admin-thumb">'+(x.photo?'<img src="'+esc(x.photo)+'" alt="">':'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m3 17 5-5 4 4 4-5 5 6"/></svg>')+'</div><div class="course-admin-meta"><h3>'+esc(x.title)+'</h3><p class="sub">'+money(x.price)+' · '+esc(x.duration)+'</p></div><div class="course-admin-actions"><button class="secondary" onclick="editCourse('+i+')">Изменить</button><button class="secondary course-delete" aria-label="Удалить курс" onclick="removeCourse('+i+')">×</button></div></div>').join(''),'<button class="secondary" onclick="closeModal()">Закрыть</button>')}
window.manageCourses=async()=>{if(!admin||!trainingSchema||courseEditBusy)return;try{await loadAdminCourses();courseAdminModal()}catch(e){showError(e)}};
window.editCourse=i=>{if(!admin||courseEditBusy)return;const x=i<0?{title:'',price:0,duration:'',format:'Индивидуально, видеосвязь',desc:'',photo:''}:courses[i];if(!x)return;courseEditPhoto=x.photo;modal(i<0?'Новый курс':'Редактировать курс',field('Название','courseTitle',x.title,'text','maxlength="150"')+field('Цена, ₽','coursePrice',x.price,'number','min="0" step="0.01"')+field('Продолжительность','courseDuration',x.duration,'text','maxlength="150"')+field('Формат встреч','courseFormat',x.format,'text','maxlength="200"')+area('Краткое описание (необязательно)','courseDesc',x.desc||'','maxlength="1000"')+'<label class="field">Изображение<input type="file" accept="image/*" onchange="chooseCoursePhoto(this)"></label><div id="coursePhotoPreview">'+(x.photo?'<img style="max-width:100%;max-height:230px" src="'+esc(x.photo)+'">':'')+'</div>','<div class="course-edit-footer"><button class="primary" id="saveCourseBtn" onclick="saveCourse('+i+')">Сохранить</button><button class="secondary" onclick="manageCourses()">Назад</button></div>')};
window.chooseCoursePhoto=async input=>{if(courseEditBusy||!input.files[0])return;const btn=$('saveCourseBtn');btn.disabled=true;try{const data=await compressPhoto(input.files[0]);if(!btn.isConnected)return;courseEditPhoto=data;$('coursePhotoPreview').innerHTML='<img style="max-width:100%;max-height:230px" src="'+esc(data)+'">'}catch(e){showError(e)}finally{btn.disabled=false;input.value=''}};
async function persistCourses(next){const r=await api('/admin/state/courses','PUT',{revision:revisions.courses,value:next});courses=r.value;revisions.courses=r.revision;renderCourses()}
window.saveCourse=async i=>{if(!admin||courseEditBusy)return;const title=$('courseTitle').value.trim(),duration=$('courseDuration').value.trim(),format=$('courseFormat').value.trim(),raw=$('coursePrice').value,price=Number(raw);if(!title||!duration||!format||raw===''||!Number.isFinite(price)||price<0||!courseEditPhoto)return notify('Заполните условия и добавьте изображение');const x={id:i<0?crypto.randomUUID():courses[i].id,title,price,duration,format,desc:$('courseDesc').value.trim(),photo:courseEditPhoto};courseEditBusy=true;try{await persistCourses(i<0?[...courses,x]:courses.map((a,j)=>j===i?x:a));courseAdminModal();notify('Курс сохранён')}catch(e){showError(e)}finally{courseEditBusy=false}};
window.removeCourse=async i=>{if(!admin||courseEditBusy||!courses[i]||!confirm('Удалить курс из витрины? Ранее поданные заявки сохранятся.'))return;courseEditBusy=true;try{await persistCourses(courses.filter((_,j)=>j!==i));courseAdminModal();notify('Курс удалён')}catch(e){showError(e)}finally{courseEditBusy=false}};
window.importCoursePhotos=async input=>{
 if(!admin||courseEditBusy||!input.files[0])return;const file=input.files[0];if(file.size>5000000)return notify('Файл слишком большой');courseEditBusy=true;input.disabled=true;
 try{const parsed=JSON.parse(await file.text());if(parsed.format!=='3dim-course-photos-v1'||!Array.isArray(parsed.items)||parsed.items.length>50||new Set(parsed.items.map(x=>x.id)).size!==parsed.items.length||parsed.items.some(x=>!safeId(x.id)||!validPhotoData(x.photo)))throw Error('Неверный формат импорта');
 const matching=parsed.items.filter(x=>courses.some(y=>y.id===x.id));if(!matching.length)throw Error('Нет совпадающих курсов');
 let done=0;for(const x of matching){if($('courseImportStatus'))$('courseImportStatus').textContent='Импортируем '+(done+1)+' / '+matching.length;await persistCourses(courses.map(y=>y.id===x.id?{...y,photo:x.photo}:y));done++}
 courseAdminModal();notify('Загружено карточек: '+done)
 }catch(e){showError(e)}finally{courseEditBusy=false;input.disabled=false;input.value=''}
};

const catalogCacheKey='mid3dim-public-catalog-v109';
function readCachedCatalog(){try{const raw=JSON.parse(localStorage.getItem(catalogCacheKey)||'null');const x=raw?.data;if(!x||Date.now()-raw.at>86400000||!['services','products','works','stories','reviews'].every(k=>Array.isArray(x[k]))||!x.header||typeof x.header.brand!=='string'||typeof x.header.slogan!=='string')return null;return x}catch{return null}}
function saveCachedCatalog(c){try{localStorage.setItem(catalogCacheKey,JSON.stringify({at:Date.now(),data:c}))}catch{}}
function revealStore(){document.documentElement.classList.add('live-ready');fitSlogan();liveStatus.hidden=true;tg?.ready();tg?.expand();keepTelegramExpanded()}
function catalogStatus(message,retry=false){const el=$('catalogSync');el.hidden=!message;el.textContent=message;if(retry){const btn=document.createElement('button');btn.textContent='Повторить';btn.addEventListener('click',()=>location.reload());el.appendChild(btn)}}
async function start(){
 admin=false;finance=[];orders=[];reviews=[];applyIdentity();
 tg?.ready();tg?.expand();keepTelegramExpanded();
 const cached=readCachedCatalog();let shown=false;
 if(cached){try{refreshPublic(cached);revealStore();shown=true;catalogStatus('Обновляем витрину…')}catch{}}
 else liveStatus.textContent='Загружаем витрину 3Dim…';
 const sessionPromise=tg?.initData?api('/session').then(value=>({value}),error=>({error})):Promise.resolve({value:null});
 try{
  const catalog=await api('/catalog','GET',undefined,false);refreshPublic(catalog);saveCachedCatalog(catalog);
  orderSchema=catalog.orderSchema===2;fixSchema=catalog.fixSchema===1;messageSchema=catalog.messageSchema===1;trainingSchema=catalog.trainingSchema===1;
  revealStore();shown=true;catalogStatus('');
  for(const note of document.querySelectorAll('#catalogSection .note,#stockSection .note'))note.textContent=note.closest('#catalogSection')?'Итоговая цена зависит от размера, материала и сложности изделия.':'Наличие подтверждается мастером перед покупкой.';
  const intro=document.querySelector('#adminSection .studio-intro p');if(intro)intro.textContent='Данные синхронизируются с сервером.';
  const kicker=document.querySelector('#adminSection .kicker');if(kicker)kicker.textContent='WORKSPACE / 3DIM';
 }catch(e){
  if(shown){catalogStatus('Нет связи с сервером. Показана сохранённая витрина.',true);return}
  liveStatus.innerHTML='<div>Не удалось загрузить каталог.</div><p>Попробуйте ещё раз.</p><button class="primary" onclick="location.reload()">Повторить</button>';return;
 }
 const session=await sessionPromise;
 if(session.error){identity=null;applyIdentity();notify('Не удалось подтвердить сессию Telegram. Откройте приложение заново.');return}
 identity=session.value;applyIdentity();
 if(!identity)return;
 const tasks=[];
 if(admin)tasks.push(refreshAdmin().catch(()=>notify('Не удалось обновить админские данные')));
 if(orderSchema)tasks.push(refreshMine().catch(()=>notify('Не удалось обновить заказы')));
 if(fixSchema&&admin)refreshNotifications(true);if(admin&&trainingSchema)refreshTrainingCount();
 if(identity&&params.get('order'))window.showOrderDetail(params.get('order'),admin&&params.get('section')==='admin');
 else if(admin&&params.get('section')==='admin'){switchTab('admin');if(params.get('view')==='orders')showOrders()}
 await Promise.allSettled(tasks);
 if(fixSchema)restorePending();if(messageSchema)restoreChatQueue();if(trainingSchema)restoreTrainingDraft();
 if(orderSchema)setInterval(()=>{if(!document.hidden)refreshMine().catch(()=>{})},30000);
 if(admin)setInterval(()=>{if(!document.hidden){refreshStats();refreshNotifications(true)}},60000);
}
start();
})();
