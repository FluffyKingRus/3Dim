"use strict";
(function(){
const params=new URLSearchParams(location.search);
const base='https://d5d41j9qs7563hjr83ge.wnq2w1o5.apigw.yandexcloud.net/api';
const tg=window.Telegram?.WebApp;
let identity=null,revisions={},requestId=null,orderBusy=false,reviewBusy=false;
const busySections=new Set();
const liveStatus=$('liveStatus');
const oldModal=modal,oldOpenService=openService,oldOpenProduct=openProduct,oldSwitchTab=switchTab,oldOpenReview=openReview,oldShowOrders=showOrders,oldShowFinance=showFinance;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function api(path,method='GET',data,auth=true){
 const headers={};if(data!==undefined)headers['Content-Type']='application/json';
 if(auth){if(!tg?.initData)throw Error('Откройте приложение через @mid3dim_bot');headers['X-Telegram-Init-Data']=tg.initData}
 const response=await fetch(base+path,{method,headers,body:data===undefined?undefined:JSON.stringify(data),cache:'no-store',signal:AbortSignal.timeout(25000)});
 const result=await response.json().catch(()=>({}));
 if(!response.ok){const e=new Error(result.error||'Не удалось связаться с сервером');e.status=response.status;throw e}
 return result;
}
function showError(e){notify(e?.message||'Сервис временно недоступен')}
function adaptStories(list){if(list.some(s=>s.id==='story-about'))return list;const map=new Map(list.map(s=>[s.id,s]));const first=defaultStories[0];map.set(first.id,first);const repair=map.get('story-repair');if(repair?.title==='Сломалась техника?')map.set(repair.id,{...repair,title:'Сломалась деталь?'});return [...defaultStories.filter(s=>map.has(s.id)).map(s=>map.get(s.id)),...list.filter(s=>!defaultStories.some(d=>d.id===s.id))]}
function refreshPublic(c){services=c.services;products=c.products;works=c.works;header=c.header;reviews=c.reviews;if(Array.isArray(c.stories))stories=c.storySchema===2?c.stories:adaptStories(c.stories);Object.assign(revisions,c.revisions);applyHeader();renderCatalog();renderStock();renderWorks();renderReviews()}
async function refreshAdmin(){if(!identity?.is_admin)return;const a=await api('/admin');orders=a.orders.map(o=>({...o,date:new Date(o.date).toLocaleString('ru-RU')}));finance=a.finance;revisions.finance=a.financeRevision;if(Array.isArray(a.stories)&&a.storiesRevision){stories=adaptStories(a.stories);revisions.stories=a.storiesRevision;storiesReady=a.storySchema===2;if(storiesReady)stories=a.stories;renderStories()}updateCount();updateAdminNet()}
function applyIdentity(){admin=identity?.is_admin===true;editMode=false;$('adminBar').hidden=!admin;$('adminTab').hidden=!admin;$('storyBtn').hidden=!admin;$('addWorkBtn').hidden=!admin;renderReviews();renderWorks();updateCount()}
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
switchTab=function(t){oldSwitchTab(t);if(t==='admin'&&admin)refreshAdmin().catch(showError)};
openService=function(i){requestId=crypto.randomUUID();oldOpenService(i)};
openProduct=function(i){requestId=crypto.randomUUID();oldOpenProduct(i)};
sharePhone=function(){
 if(!identity){notify('Откройте приложение через @mid3dim_bot');return}
 if(!tg?.requestContact||!tg.isVersionAtLeast?.('6.9')){$('phoneInput')?.focus();notify('Введите телефон вручную');return}
 try{tg.requestContact(async ok=>{
  if(!ok){notify('Можно ввести номер вручную');return}
  for(let i=0;i<6;i++){try{const c=await api('/contact');if(c.phone&&$('phoneInput')){$('phoneInput').value=c.phone;notify('Номер получен');return}}catch{}await pause(800)}
  notify('Не удалось получить номер. Введите его вручную');
 })}catch{$('phoneInput')?.focus();notify('Введите номер вручную')}
};
submitOrder=async function(){
 if(!identity){notify('Откройте приложение через @mid3dim_bot');return}
 if(orderBusy||activeService===null&&activeProduct===null)return;
 const fixed=activeProduct!==null,item=fixed?products[activeProduct]:services[activeService];
 if(!item)return;
 const phone=$('phoneInput').value.trim(),comment=$('comment').value.trim();
 if(phone.replace(/\D/g,'').length<10){notify('Укажите действительный номер телефона');return}
 if(!fixed&&!comment){notify('Добавьте комментарий');return}
 const data={requestId:requestId||crypto.randomUUID(),fixed,itemId:item.id,options:fixed?[]:[...selection],phone,comment};
 requestId=data.requestId;
 orderBusy=true;const btn=document.querySelector('#modalFooter button[type=submit]');if(btn)btn.disabled=true;
 try{
  const {order}=await api('/orders','POST',data);
  closeModal();modal('Заявка принята','<div class="empty"><div style="font-size:44px;color:#ff8b4d">✓</div><h3>Спасибо за заказ!</h3><p>Заявка сохранена. Мастер свяжется с вами для согласования.</p><p><strong>'+esc(order.fixed?'':'от ')+money(order.price)+'</strong></p></div>','<button class="primary" onclick="closeModal()">Вернуться к услугам</button>');requestId=null;if(admin)refreshAdmin().catch(()=>{});
 }catch(e){showError(e)}finally{orderBusy=false;if(btn)btn.disabled=false}
};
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
showOrders=async function(){if(!admin)return;try{await refreshAdmin();oldShowOrders()}catch(e){showError(e)}};
showFinance=function(kind=financeTab){if(!admin)return;oldShowFinance(kind)};
async function start(){
 try{
  liveStatus.textContent='Загружаем витрину 3Dim…';
  admin=false;finance=[];orders=[];reviews=[];
  const c=await api('/catalog','GET',undefined,false);refreshPublic(c);
  if(tg?.initData){
   try{identity=await api('/session');applyIdentity();if(admin)await refreshAdmin()}
   catch(e){identity=null;applyIdentity();notify('Не удалось подтвердить сессию Telegram. Откройте приложение заново.')}
  }else applyIdentity();
  for(const note of document.querySelectorAll('#catalogSection .note,#stockSection .note'))note.textContent=note.closest('#catalogSection')?'Итоговая цена зависит от размера, материала и сложности изделия.':'Наличие подтверждается мастером перед покупкой.';
  const adminIntro=document.querySelector('#adminSection .studio-intro p');if(adminIntro)adminIntro.textContent='Данные синхронизируются с сервером.';
  const adminKicker=document.querySelector('#adminSection .kicker');if(adminKicker)adminKicker.textContent='WORKSPACE / 3DIM';
  document.documentElement.classList.add('live-ready');fitSlogan();liveStatus.hidden=true;tg?.ready();tg?.expand();if(admin&&params.get('section')==='admin'){switchTab('admin');if(params.get('view')==='orders')await showOrders()}
 }catch(e){liveStatus.innerHTML='<div>Не удалось загрузить каталог.</div><p>Попробуйте ещё раз.</p><button class="primary" onclick="location.reload()">Повторить</button>';tg?.ready()}
}
start();
})();
