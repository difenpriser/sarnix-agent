import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {fileURLToPath} from 'node:url';
import {checkedPath,DEFAULT_PERMISSIONS,validatePermissions} from '../lib/policy.mjs';
import {normalizeBase} from '../lib/provider.mjs';
import {Vault,protect,unprotect} from '../lib/vault.mjs';
import {mimeEmail} from '../lib/gmail.mjs';
import {createApp} from '../server.mjs';
import {executeShell} from '../lib/tools.mjs';

const scratch=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../../work');
async function temp(){await fs.mkdir(scratch,{recursive:true});return fs.mkdtemp(path.join(scratch,'sarnix-test-'));}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn){for(let i=0;i<200;i++){const v=await fn();if(v)return v;await sleep(25);}throw new Error('Timed out waiting for application state');}

test('permissions reject unknown or missing modes',()=>{
  assert.deepEqual(validatePermissions(DEFAULT_PERMISSIONS),DEFAULT_PERMISSIONS);
  assert.throws(()=>validatePermissions({...DEFAULT_PERMISSIONS,shell:'yes'}));
  assert.throws(()=>validatePermissions({}));
});
test('API URL rejects insecure remote hosts, credentials and query strings',()=>{
  assert.equal(normalizeBase('https://api.cyno.ir/v1/'),'https://api.cyno.ir/v1');
  assert.equal(normalizeBase('http://127.0.0.1:9999/v1'),'http://127.0.0.1:9999/v1');
  for(const u of ['http://example.com/v1','https://a:b@example.com/v1','https://example.com/?token=x'])assert.throws(()=>normalizeBase(u));
});
test('workspace blocks traversal, private state and directory junctions',async()=>{
  const dir=await temp(),root=path.join(dir,'project'),outside=path.join(dir,'other'),privateDir=path.join(dir,'private');
  await Promise.all([fs.mkdir(root),fs.mkdir(outside),fs.mkdir(privateDir)]);
  const config={workspace:root,allFiles:false};
  assert.equal(await checkedPath('new/sub/file.txt',config,privateDir),path.join(root,'new/sub/file.txt'));
  await assert.rejects(checkedPath('../other/file',config,privateDir));
  await fs.symlink(outside,path.join(root,'junction'),process.platform==='win32'?'junction':'dir');
  await assert.rejects(checkedPath('junction/new-file',config,privateDir));
  await assert.rejects(checkedPath(path.join(privateDir,'credentials.dpapi'),{...config,allFiles:true},privateDir));
});
test('MIME encodes Persian email and rejects header injection',()=>{
  const raw=mimeEmail({to:'user@example.com',subject:'سلام',body:'پاسخ آزمایشی',inReplyTo:'<message@example.com>'},'sender@gmail.com');
  const decoded=Buffer.from(raw,'base64url').toString('utf8');assert.match(decoded,/Subject: =\?UTF-8\?B\?/);assert.match(decoded,/In-Reply-To: <message@example.com>/);
  assert.throws(()=>mimeEmail({to:'a@b.com\r\nBcc: x@y.com',subject:'x',body:'x'},'me@gmail.com'));
  assert.throws(()=>mimeEmail({to:'a@b.com',subject:'x\nBcc: x@y.com',body:'x'},'me@gmail.com'));
});
test('Windows DPAPI round-trip and encrypted vault persistence',{skip:process.platform!=='win32'},async()=>{
  const secret='sarnix-test-only-سلام-123';const encrypted=await protect(secret);assert.ok(!encrypted.includes(secret));assert.equal(await unprotect(encrypted),secret);
  const dir=await temp(),vault=new Vault(dir);await vault.load();await vault.update({apiKey:secret});
  assert.ok(!(await fs.readFile(vault.file,'utf8')).includes(secret));
  await Promise.all([vault.update({googleClientId:'test-client'}),vault.update({googleClientSecret:'test-secret'})]);
  const loaded=new Vault(dir);await loaded.load();assert.equal(loaded.values.apiKey,secret);assert.equal(loaded.values.googleClientId,'test-client');assert.equal(loaded.values.googleClientSecret,'test-secret');assert.equal(loaded.redact(secret),'[REDACTED]');
});
test('PowerShell executes in requested directory and stops on abort',{skip:process.platform!=='win32'},async()=>{
  const dir=await temp();const result=await executeShell("Write-Output 'sarnix-ok'; (Get-Location).Path",dir,new AbortController().signal);
  assert.equal(result.exitCode,0);assert.match(result.stdout,/sarnix-ok/);assert.ok(result.stdout.toLowerCase().includes(dir.toLowerCase()));
  const ctrl=new AbortController();const pending=executeShell('Start-Sleep -Seconds 30',dir,ctrl.signal);setTimeout(()=>ctrl.abort(),250);await assert.rejects(pending,/متوقف/);
});
test('loopback API authenticates, queues exact approval, executes tool and blocks cross-origin calls',async()=>{
  const dir=await temp();let providerCalls=0;
  const mock=http.createServer(async(req,res)=>{
    const chunks=[];for await(const c of req)chunks.push(c);const body=JSON.parse(Buffer.concat(chunks));
    assert.equal(req.url,'/v1/chat/completions');assert.equal(req.headers.authorization,'Bearer fake-test-key');providerCalls++;
    const hadTool=body.messages.some(m=>m.role==='tool');
    const message=hadTool?{role:'assistant',content:'فایل ساخته شد.'}:{role:'assistant',content:null,tool_calls:[{id:'call_1',type:'function',function:{name:'file_write',arguments:JSON.stringify({path:'hello.txt',content:'سلام سارنیکس'})}}]};
    res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{message}]}));
  });
  await new Promise(r=>mock.listen(0,'127.0.0.1',r));
  const vault={values:{apiKey:'fake-test-key'},redact:v=>typeof v==='string'?v:JSON.stringify(v),update:async()=>{}};
  const app=await createApp({port:0,dataDir:path.join(dir,'private'),vault,config:{workspace:path.join(dir,'project'),baseUrl:'http://127.0.0.1:'+mock.address().port+'/v1',maxSteps:3}});
  try{
    const noSession=await fetch(app.origin+'/api/state');assert.equal(noSession.status,401);
    const token=new URL(app.url).hash.slice(7);
    const login=await fetch(app.origin+'/api/session',{method:'POST',headers:{Origin:app.origin,'Content-Type':'application/json'},body:JSON.stringify({token})});assert.equal(login.status,200);
    const cookie=login.headers.get('set-cookie').split(';')[0];
    const call=(route,data,origin=app.origin)=>fetch(app.origin+'/api/'+route,{method:data===undefined?'GET':'POST',headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)});
    assert.equal((await call('stop',{},'https://evil.example')).status,403);
    assert.equal((await call('task',{text:'یک فایل بساز'})).status,202);
    const pending=await until(async()=>{const s=await(await call('state')).json();return s.approvals[0];});
    assert.equal(pending.tool,'file_write');await assert.rejects(fs.access(path.join(dir,'project','hello.txt')));
    assert.equal((await call('settings',{})).status,400);
    assert.equal((await call('approve',{id:pending.id,allow:true})).status,200);
    await until(async()=>!(await(await call('state')).json()).busy);
    assert.equal(await fs.readFile(path.join(dir,'project','hello.txt'),'utf8'),'سلام سارنیکس');
    assert.equal(providerCalls,2);
    const final=await(await call('state')).json();assert.equal(final.history[0].status,'completed');assert.equal(final.history[0].summary,'فایل ساخته شد.');
    assert.equal(JSON.stringify(final).includes('fake-test-key'),false);
    assert.equal((await call('approve',{id:pending.id,allow:true})).status,400);
  }finally{await app.close();mock.closeAllConnections();await new Promise(r=>mock.close(r));}
});
test('denying approval causes no file write; stop cancels a waiting task',async()=>{
  const dir=await temp();
  const mock=http.createServer(async(req,res)=>{
    const chunks=[];for await(const c of req)chunks.push(c);const b=JSON.parse(Buffer.concat(chunks));const done=b.messages.some(m=>m.role==='tool');
    res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{message:done?{role:'assistant',content:'اجازه داده نشد.'}:{role:'assistant',content:null,tool_calls:[{id:'c1',type:'function',function:{name:'file_write',arguments:'{"path":"denied.txt","content":"no"}'}}]}}]}));
  });await new Promise(r=>mock.listen(0,'127.0.0.1',r));
  const app=await createApp({port:0,dataDir:path.join(dir,'private'),vault:{values:{apiKey:'x'},redact:x=>x},config:{workspace:path.join(dir,'project'),baseUrl:'http://127.0.0.1:'+mock.address().port+'/v1'}});
  try{
    const first=app.agent.start('write');const pending=await until(()=>app.agent.pending()[0]);app.agent.approve(pending.id,false);await first;
    await assert.rejects(fs.access(path.join(dir,'project','denied.txt')));
    app.agent.clear();const second=app.agent.start('write again');await until(()=>app.agent.pending()[0]);app.agent.stop();await second;
    assert.equal(app.agent.busy,false);assert.equal(app.agent.pending().length,0);await assert.rejects(fs.access(path.join(dir,'project','denied.txt')));
  }finally{await app.close();mock.closeAllConnections();await new Promise(r=>mock.close(r));}
});
