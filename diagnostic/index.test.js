'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {diagnose}=require('./index.js');
test('only sends to configured user after correct bot identity',async()=>{
 const token='12345:synthetic_not_a_real_bot_token',calls=[];
 const run=async(host,path,body)=>{calls.push({host,path,body});return {host,connected:true,http:200,telegram_ok:host==='api.telegram.org',bot:'mid3dim_bot'}};
 const result=await diagnose({TG_TOKEN:token,TG_ID:'123'},run);
 assert.equal(calls.length,4);assert.equal(calls[3].body.chat_id,'123');assert.equal(result.sendMessage.telegram_ok,true);
 assert.ok(!JSON.stringify(result).includes(token));
});
test('network error or wrong bot prevents message',async()=>{
 for(const telegram of [{connected:false,error:'TIMEOUT'},{connected:true,telegram_ok:true,bot:'different_bot'}]){
  let count=0;const result=await diagnose({TG_TOKEN:'12345:synthetic_not_a_real_bot_token',TG_ID:'123'},async host=>{count++;return host==='api.telegram.org'?telegram:{connected:true}});
  assert.equal(count,3);assert.equal(result.sendMessage,null);
 }
});
