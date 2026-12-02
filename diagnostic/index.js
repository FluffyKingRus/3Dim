'use strict';
const https=require('node:https');
function probe(host,path='/',body=null,request=https.request){
 return new Promise(resolve=>{
  const started=Date.now();let stage='DNS',done=false;
  const payload=body===null?null:JSON.stringify(body);
  const finish=result=>{if(done)return;done=true;resolve({host,stage,ms:Date.now()-started,...result})};
  const req=request({hostname:host,port:443,path,family:4,agent:false,servername:host,rejectUnauthorized:true,method:payload===null?'GET':'POST',signal:AbortSignal.timeout(10000),headers:payload===null?{}:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload)}},res=>{
   stage='HTTP';let raw='';res.setEncoding('utf8');
   res.on('data',chunk=>{if(raw.length<65536)raw+=chunk});
   res.on('error',()=>finish({connected:true,error:'RESPONSE_ERROR'}));
   res.on('end',()=>{let json;try{json=JSON.parse(raw)}catch{}finish({connected:true,http:res.statusCode,telegram_ok:json?.ok===true?true:json?.ok===false?false:null,bot:typeof json?.result?.username==='string'?json.result.username:null,error_code:Number.isInteger(json?.error_code)?json.error_code:null})});
  });
  req.on('socket',socket=>{socket.once('lookup',err=>{if(!err)stage='TCP'});socket.once('connect',()=>{stage='TLS'});socket.once('secureConnect',()=>{stage='RESPONSE'})});
  req.on('error',e=>finish({connected:false,error:e?.code==='ABORT_ERR'||e?.code==='ETIMEDOUT'||e?.name==='AbortError'?'TIMEOUT':['ENOTFOUND','EAI_AGAIN','ECONNREFUSED','ECONNRESET','ENETUNREACH','EHOSTUNREACH','ERR_TLS_CERT_ALTNAME_INVALID'].includes(e?.code)?e.code:'NETWORK_ERROR'}));
  req.end(payload===null?undefined:payload);
 });
}
async function diagnose(env,run=probe){
 const token=env.TG_TOKEN||env.TELEGRAM_BOT_TOKEN||env.BOT_TOKEN||env.TOKEN||'';
 const chatId=(env.TG_ID||env.TELEGRAM_ID||env.CHAT_ID||env.ADMIN_ID||env.ADMIN_IDS||'').split(/[\s,;]+/).find(id=>/^\d+$/.test(id))||'';
 const validToken=/^\d+:[A-Za-z0-9_-]{20,}$/.test(token);
 const [yandex,google,telegram]=await Promise.all([run('ya.ru'),run('www.google.com'),run('api.telegram.org',validToken?'/bot'+token+'/getMe':'/')]);
 let sendMessage=null;
 if(validToken&&chatId&&telegram.telegram_ok===true&&telegram.bot?.toLowerCase()==='mid3dim_bot'){
  sendMessage=await run('api.telegram.org','/bot'+token+'/sendMessage',{chat_id:chatId,text:'🚀 3Dim: отдельная тестовая функция успешно отправляет уведомления!'});
 }
 return {diagnostic:'3dim-isolated-v1',secrets:{token_present:!!token,token_format_valid:validToken,chat_id_present:!!chatId},yandex,google,telegram,sendMessage};
}
module.exports={probe,diagnose,handler:async()=>({statusCode:200,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify(await diagnose(process.env))})};
