import test from 'node:test';
import assert from 'node:assert/strict';
import {TelegramBridge} from '../lib/telegram.mjs';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function fixture(){
  const calls=[],started=[],approved=[];let stopped=0;
  const vault={values:{telegramToken:'123456:fake-test-token-not-real-0000000000',apiKey:'fake'},async update(p){Object.assign(this.values,p);},redact(s){return s.replaceAll(this.values.telegramToken||'nevermatch','[REDACTED]');}};
  const agent={busy:false,start:async text=>{started.push(text);},stop:()=>stopped++,pending:()=>[],approve:(...a)=>approved.push(a)};
  const fetchImpl=async(url,options)=>{const method=url.split('/').at(-1),body=JSON.parse(options.body);calls.push({method,body});return {ok:true,json:async()=>({ok:true,result:method==='getMe'?{username:'TestBot'}:method==='getWebhookInfo'?{}:method==='getUpdates'?[]:{message_id:11}})};};
  const bridge=new TelegramBridge({vault,agent,fetchImpl});bridge.running=true;bridge.controller=new AbortController();
  const message=(text,id=7,type='private')=>({message:{text,from:{id},chat:{id,type},date:Math.floor(Date.now()/1000)}});
  const owner=()=>vault.values.telegramOwner={id:'7',chatId:'7'};
  return {bridge,vault,agent,calls,started,approved,message,owner,stopped:()=>stopped};
}
test('Telegram pairing requires local unexpired secret and a private non-forwarded message',async()=>{
  const f=fixture();await f.bridge.handle(f.message('open app'));assert.equal(f.started.length,0);
  const pair=f.bridge.pairing();await f.bridge.handle(f.message(pair.command,7,'group'));assert.ok(!f.vault.values.telegramOwner);
  await f.bridge.handle(f.message('/pair wrong'));assert.ok(!f.vault.values.telegramOwner);
  const forward=f.message(pair.command);forward.message.forward_origin={type:'user'};await f.bridge.handle(forward);assert.ok(!f.vault.values.telegramOwner);
  await f.bridge.handle(f.message(pair.command));assert.equal(f.vault.values.telegramOwner.id,'7');assert.ok(!JSON.stringify(f.bridge.state()).includes(pair.command));f.bridge.stop();
});
test('Telegram only owner may start commands; rejects old, group and busy commands',async()=>{
  const f=fixture();f.owner();await f.bridge.handle(f.message('hello',8));await f.bridge.handle(f.message('hello',7,'group'));assert.equal(f.started.length,0);
  const old=f.message('old');old.message.date-=600;await f.bridge.handle(old);assert.equal(f.started.length,0);
  f.agent.busy=true;await f.bridge.handle(f.message('busy'));assert.equal(f.started.length,0);f.agent.busy=false;
  await f.bridge.handle(f.message('سلام'));await sleep(5);assert.deepEqual(f.started,['سلام']);f.bridge.stop();
});
test('Telegram approvals bind owner, callback message and exact pending action',async()=>{
  const f=fixture();f.owner();f.bridge.active=true;const id='11111111-2222-4333-8444-555555555555';f.agent.pending=()=>[{id,tool:'desktop_commit',scope:'control',args:{summary:'local test'}}];
  await f.bridge.onEvent({type:'approval',id});assert.equal(f.bridge.sentApprovals.get(id),11);
  const callback=(user,msg)=>({callback_query:{id:'q',from:{id:user},message:{message_id:msg,chat:{type:'private',id:7}},data:'yes:'+id}});
  await f.bridge.handle(callback(8,11));await f.bridge.handle(callback(7,12));assert.equal(f.approved.length,0);
  await f.bridge.handle(callback(7,11));assert.deepEqual(f.approved,[[id,true]]);f.bridge.stop();
});
test('Telegram stop only stops remote task, queued final result survives active reset',async()=>{
  const f=fixture();f.owner();await f.bridge.handle(f.message('/stop'));assert.equal(f.stopped(),0);
  f.bridge.active=true;await f.bridge.handle(f.message('/stop'));assert.equal(f.stopped(),1);f.bridge.active=false;
  await f.bridge.onEvent({type:'assistant',final:true,text:'تمام شد'},true);assert.ok(f.calls.some(c=>c.body.text==='تمام شد'));f.bridge.stop();
});
test('Telegram state never returns token and network errors never disclose URL/token',async()=>{
  const f=fixture();assert.ok(!JSON.stringify(f.bridge.state()).includes(f.vault.values.telegramToken));
  f.bridge.fetchImpl=async()=>{throw Error('https://api.telegram.org/bot'+f.vault.values.telegramToken);};
  await assert.rejects(f.bridge.api('getMe'),e=>!e.message.includes(f.vault.values.telegramToken)&&!e.message.includes('https://'));f.bridge.stop();
});
test('Telegram startup drops offline backlog and refuses existing webhooks',async()=>{
  const f=fixture();f.bridge.stop();f.bridge.poll=async()=>{};await f.bridge.start();assert.ok(f.calls.some(c=>c.method==='getUpdates'&&c.body.offset===-1));f.bridge.stop();
  f.bridge.fetchImpl=async(url)=>({ok:true,json:async()=>({ok:true,result:url.endsWith('/getMe')?{username:'Test'}:{url:'https://existing.example'}})});
  await assert.rejects(f.bridge.start(),/webhook/);assert.equal(f.bridge.running,false);
});

test('Telegram window screenshot uses multipart photo to paired owner only; never text base64',async()=>{
 const f=fixture();f.owner();
 await assert.rejects(f.bridge.sendWindowScreenshot('data:image/jpeg;base64,dGVzdA=='),/فقط/);
 f.bridge.active=true;let upload;
 f.bridge.fetchImpl=async(url,options)=>{upload={url,body:options.body,headers:options.headers};return {ok:true,json:async()=>({ok:true,result:{message_id:12}})};};
 const result=await f.bridge.sendWindowScreenshot('data:image/jpeg;base64,dGVzdA==');
 assert.equal(result.sent,true);assert.ok(upload.url.endsWith('/sendPhoto'));assert.ok(upload.body instanceof FormData);
 assert.equal(upload.body.get('chat_id'),'7');assert.equal(upload.body.get('photo').type,'image/jpeg');assert.equal(upload.headers,undefined);
 await assert.rejects(f.bridge.sendWindowScreenshot('not-an-image'),/معتبر/);f.bridge.stop();
});
test('Telegram completion notice does not claim the requested action succeeded',async()=>{
 const f=fixture();f.owner();f.bridge.active=true;await f.bridge.onEvent({type:'done',status:'completed'});
 assert.ok(f.calls.some(c=>c.body.text.includes('موفقیت کار را از متن نتیجه بررسی کن')));f.bridge.stop();
});
