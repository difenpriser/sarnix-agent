import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {Agent} from '../lib/agent.mjs';
import {createDesktopTools,DesktopController} from '../lib/desktop.mjs';
import {DEFAULT_PERMISSIONS} from '../lib/policy.mjs';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn){for(let i=0;i<200;i++){const value=fn();if(value)return value;await sleep(10);}throw Error('Timed out');}
async function harness(t,responder,controller,permissions={}) {
  const requests=[];
  const server=http.createServer(async(req,res)=>{
    const chunks=[];for await(const c of req)chunks.push(c);
    const body=JSON.parse(Buffer.concat(chunks));requests.push(body);
    try {const message=await responder(body,requests.length);res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{message}]}));}
    catch(error){res.writeHead(500);res.end();throw error;}
  });await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r);}));
  const config={workspace:'test',maxSteps:24,model:'fake',baseUrl:`http://127.0.0.1:${server.address().port}/v1`,permissions:{...DEFAULT_PERMISSIONS,desktopRead:'allow',desktopControl:'allow',...permissions}};
  const agent=new Agent({getConfig:()=>config,vault:{values:{apiKey:'test-only'},redact:s=>s},tools:createDesktopTools(controller)});
  return {agent,requests,config};
}
const call=(name,args)=>({role:'assistant',content:null,tool_calls:[{id:Math.random().toString(),type:'function',function:{name,arguments:JSON.stringify(args)}}]});
const done=content=>({role:'assistant',content});

test('compiled Windows bridge exchanges UTF8 NDJSON errors and cancels without UI input',{skip:process.platform!=='win32'},async()=>{
  const controller=new DesktopController();
  try {
    await assert.rejects(controller.call('unknown_operation_سلام',{}),/عملیات ناشناخته/);
    await assert.rejects(controller.call('inspect',{windowId:'not-observed',screenshot:false}),/desktop_windows/);
    const abort=new AbortController();abort.abort();await assert.rejects(async()=>controller.call('windows',{},abort.signal));
    await assert.rejects(controller.call('unknown_operation_again',{}),/عملیات ناشناخته/);
  }finally{controller.close();}
});

test('desktop workflow inspects and verifies Persian draft, never sends for write-only request',async t=>{
  let current='search',value='',draft='',selected=false;const actions=[];
  const controller={call:async(op,a)=>{
    actions.push({op,a});
    if(op==='windows')return {windows:[{windowId:'w1',title:'Local chat fixture'}]};
    if(op==='inspect')return {windowId:'w1',snapshotId:'s'+actions.length,elements:[{elementId:1,role:'Edit',name:current,value:current==='message'?draft:value},{elementId:2,name:selected?'گفتگوی آزمایشی':'نتیجهٔ جست‌وجو'}]};
    if(op==='type'){if(current==='message')draft=a.text;else value=a.text;return {performed:'type'};}
    if(op==='click'){selected=true;current='message';return {performed:'click'};}
    throw Error('Unexpected '+op);
  }};
  const h=await harness(t,body=>{
    const results=body.messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content));
    if(!results.length)return call('desktop_windows',{});
    const last=results.at(-1);
    if(last.windows)return call('desktop_inspect',{windowId:'w1',screenshot:false});
    if(last.snapshotId){
      const e=last.elements[0];
      if(e.name==='search'&&!e.value)return call('desktop_type',{windowId:'w1',snapshotId:last.snapshotId,elementId:1,text:'گفتگوی آزمایشی',replace:true});
      if(e.name==='search')return call('desktop_click',{windowId:'w1',snapshotId:last.snapshotId,elementId:2});
      if(!e.value)return call('desktop_type',{windowId:'w1',snapshotId:last.snapshotId,elementId:1,text:'سلام',replace:false});
      assert.equal(e.value,'سلام');return done('سلام در کادر نوشته شد و ارسال نشد.');
    }
    return call('desktop_inspect',{windowId:'w1',screenshot:false});
  },controller);
  await h.agent.start('در چت گفتگوی آزمایشی سلام را بنویس؛ ارسال نکن.');
  assert.equal(draft,'سلام');assert.ok(selected);assert.equal(actions.filter(a=>a.op==='commit').length,0);
  assert.match(h.agent.events.filter(e=>e.type==='assistant').at(-1).text,/ارسال نشد/);
});

test('final UI action always queues exact approval even with control allowed; denial performs no input',async t=>{
  let invoked=0;
  const h=await harness(t,b=>b.messages.some(m=>m.role==='tool')?done('ارسال انجام نشد.'):call('desktop_commit',{windowId:'w1',snapshotId:'s1',action:'key',key:'Enter',summary:'ارسال سلام در گفتگوی آزمایشی'}),{call:async()=>{invoked++;return {performed:'key'};}});
  const task=h.agent.start('سلام را ارسال کن.');const approval=await until(()=>h.agent.pending()[0]);
  assert.equal(invoked,0);assert.equal(approval.args.summary,'ارسال سلام در گفتگوی آزمایشی');
  h.agent.approve(approval.id,false);await task;assert.equal(invoked,0);
});

test('exact approval permits one final action; stop cancels a waiting approval',async t=>{
  let invoked=0;
  const h=await harness(t,b=>b.messages.some(m=>m.role==='tool')?done('نتیجه نیاز به بررسی دارد.'):call('desktop_commit',{windowId:'w1',snapshotId:'s1',action:'key',key:'Enter',summary:'اقدام آزمایشی'}),{call:async()=>{invoked++;return {performed:'key',verified:false};}});
  let task=h.agent.start('اقدام آزمایشی');let approval=await until(()=>h.agent.pending()[0]);h.agent.approve(approval.id,true);await task;assert.equal(invoked,1);
  h.agent.clear();task=h.agent.start('دوباره');await until(()=>h.agent.pending()[0]);h.agent.stop();await task;
  assert.equal(invoked,1);assert.equal(h.agent.pending().length,0);assert.equal(h.agent.busy,false);
});

test('window screenshot reaches model once as image input and is excluded from logs/history',async t=>{
  const image='data:image/jpeg;base64,dGVzdC1pbWFnZQ==';
  const h=await harness(t,(body,n)=>{
    if(n===1)return call('desktop_inspect',{windowId:'w1',screenshot:true});
    if(n===2){assert.ok(body.messages.some(m=>Array.isArray(m.content)&&m.content.some(c=>c.type==='image_url'&&c.image_url.url===image)));return call('desktop_windows',{});}
    assert.ok(!JSON.stringify(body).includes(image));return done('پنجره خوانده شد.');
  },{call:async op=>op==='inspect'?{windowId:'w1',snapshotId:'s1',imageWidth:100,imageHeight:100,elements:[],image}:{windows:[]}});
  await h.agent.start('پنجره را ببین');assert.equal(h.requests.length,3);
  assert.ok(!JSON.stringify(h.agent.events).includes('base64'));assert.ok(!JSON.stringify(h.agent.messages).includes('base64'));
});

test('denied desktop scope is never exposed or executed and cannot be bypassed by tool calls',async t=>{
  let invoked=0;
  const h=await harness(t,(body,n)=>{
    assert.ok(!body.tools.some(x=>x.function.name==='desktop_type'));
    return n===1?call('desktop_type',{windowId:'w1',snapshotId:'s1',text:'سلام',replace:false}):done('اجازه ندارم.');
  },{call:async()=>{invoked++;}},{desktopControl:'deny'});
  await h.agent.start('تایپ کن');assert.equal(invoked,0);
});

test('stopping an active desktop request aborts the controller operation',async t=>{
  let began=false,aborted=false;
  const h=await harness(t,()=>call('desktop_windows',{}),{call:(op,a,signal)=>new Promise((resolve,reject)=>{
    began=true;signal.addEventListener('abort',()=>{aborted=true;reject(Error('stopped'));},{once:true});
  })});
  const task=h.agent.start('ببین');await until(()=>began);h.agent.stop();await task;assert.ok(aborted);assert.equal(h.agent.busy,false);
});

test('native close is separately approved and does not rely on accessibility snapshot',()=>{
 const t=createDesktopTools({call:async()=>{}}).find(t=>t.name==='desktop_close');
 assert.ok(t.alwaysConfirm);assert.equal(t.scope,'desktopControl');assert.deepEqual(t.schema.function.parameters.required,['windowId','summary']);
});
test('a failed Explorer subtask does not prevent independent requested app launch',async t=>{
 const actions=[];
 const h=await harness(t,(body,n)=>{
  if(n===1)return call('desktop_inspect',{windowId:'explorer',screenshot:false});
  if(n===2){assert.match(body.messages.filter(m=>m.role==='tool').at(-1).content,/unavailable/);return call('desktop_launch',{appId:'telegram-verified'});}
  return done('Explorer unavailable; Telegram launch requested.');
 },{call:async(op,a)=>{actions.push(op);if(op==='inspect')throw Error('accessibility unavailable');return {launched:'Telegram'};}});
 await h.agent.start('بررسی اکسپلورر و بازکردن تلگرام');assert.deepEqual(actions,['inspect','launch']);
});
