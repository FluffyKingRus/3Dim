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
