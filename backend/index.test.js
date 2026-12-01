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
