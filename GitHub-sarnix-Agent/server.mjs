import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {Vault,writeJson} from './lib/vault.mjs';
import {DEFAULT_PERMISSIONS,SCOPES,validatePermissions} from './lib/policy.mjs';
import {normalizeBase,completion} from './lib/provider.mjs';
import {Gmail} from './lib/gmail.mjs';
import {createTools,openExternal} from './lib/tools.mjs';
import {Agent} from './lib/agent.mjs';
import os from 'node:os';
import {synthesize} from './lib/speech.mjs';
import {DesktopController} from './lib/desktop.mjs';
import {TelegramBridge} from './lib/telegram.mjs';

export const ROOT=path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_CONFIG={baseUrl:'https://api.cyno.ir/v1',model:'gpt-6.2-sol',workspace:path.join(ROOT,'projects'),allFiles:false,maxSteps:24,wakeName:'سارنیکس',wakeAliases:'سارنیکس، سار نیکس، sarnix',voiceReply:true,permissions:DEFAULT_PERMISSIONS};
async function readJson(file,fallback) {try{return JSON.parse(await fs.readFile(file,'utf8'));}catch(e){if(e.code==='ENOENT')return fallback;throw e;}}

export async function createApp({port=4317,dataDir=path.join(ROOT,'data'),vault:givenVault,config:givenConfig,exposeErrors=false,defaultWorkspace,desktop=false,desktopController:givenDesktopController}={}) {
  await fs.mkdir(dataDir,{recursive:true});
  const configFile=path.join(dataDir,'settings.json'),historyFile=path.join(dataDir,'tasks.json');
  const config={sttEngine:'whisper',ttsMode:'local',ttsProvider:'azure',azureRegion:'',azureVoice:'fa-IR-FaridNeural',ttsModel:'',ttsVoice:'',ttsSpeed:1,...DEFAULT_CONFIG,...(defaultWorkspace?{workspace:defaultWorkspace}:{}),...(givenConfig || await readJson(configFile,{}))};
  config.permissions=validatePermissions({...DEFAULT_PERMISSIONS,...config.permissions});
  config.baseUrl=normalizeBase(config.baseUrl);
  await fs.mkdir(config.workspace,{recursive:true});
  const vault=givenVault || new Vault(dataDir);if(!givenVault)await vault.load();
  let history=await readJson(historyFile,[]);if(!Array.isArray(history))history=[];
  let origin='',session=crypto.randomBytes(32).toString('hex'),bootstrap=crypto.randomBytes(32).toString('hex'),mutating=false,testing=false;
  const cpuSnapshot=()=>os.cpus().reduce((s,c)=>({idle:s.idle+c.times.idle,total:s.total+Object.values(c.times).reduce((a,b)=>a+b,0)}),{idle:0,total:0});
  let previousCpu=cpuSnapshot(),cpuLoad=0,cpuSampleAt=Date.now();
  const systemStats=()=>{if(Date.now()-cpuSampleAt>800){const next=cpuSnapshot(),total=next.total-previousCpu.total;cpuLoad=total>0?Math.round(100*(1-(next.idle-previousCpu.idle)/total)):0;previousCpu=next;cpuSampleAt=Date.now();}return {cpuLoad,memoryUsed:os.totalmem()-os.freemem(),memoryTotal:os.totalmem(),cores:os.availableParallelism(),uptime:os.uptime(),platform:process.platform,sessionUptime:process.uptime()};};
  const gmail=new Gmail(vault,'');
  const desktopController=givenDesktopController || (desktop?new DesktopController():null);
  const tools=createTools({config,privateDir:dataDir,gmail,desktopController});
  const agent=new Agent({getConfig:()=>config,vault,tools,onFinish:async item=>{history.unshift(item);history=history.slice(0,60);await writeJson(historyFile,history);}});
  const telegram=new TelegramBridge({vault,agent,canStart:()=>!testing&&!mutating});
  if(desktopController)tools.push({name:'telegram_send_window_screenshot',scope:'desktopRead',alwaysConfirm:true,
    schema:{type:'function',function:{name:'telegram_send_window_screenshot',description:'Capture one observed application window and send its screenshot to the paired Telegram owner. Only for explicit user screenshot requests during a Telegram task. Separate approval required. Not a full desktop capture. Do not send images for local tasks.',parameters:{type:'object',properties:{windowId:{type:'string',description:'Exact window ID from desktop_windows'},summary:{type:'string',description:'Persian description of selected application and image destination for approval'}},required:['windowId','summary'],additionalProperties:false}}},
    run:async(a,signal)=>{if(!telegram.active)throw Error('این ابزار فقط در تسک تلگرامی فعال است.');const observed=await desktopController.call('inspect',{windowId:a.windowId,screenshot:true},signal);return telegram.sendWindowScreenshot(observed.image,signal);}});
  let telegramEvents=Promise.resolve();
  agent.onEvent=event=>{if(telegram.active)telegramEvents=telegramEvents.then(()=>telegram.onEvent(event,true)).catch(()=>{});};
  const headers={
    'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
    'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'Permissions-Policy':'camera=(), microphone=(self)'
  };
  const json=(res,status,data,extra={})=>{res.writeHead(status,{...headers,'Content-Type':'application/json; charset=utf-8',...extra});res.end(JSON.stringify(data));};
  const text=(res,status,message)=>{res.writeHead(status,{...headers,'Content-Type':'text/plain; charset=utf-8'});res.end(message);};
  const body=async req=>{
    if(!req.headers['content-type']?.startsWith('application/json'))throw new Error('Content-Type must be application/json');
    const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>600000)throw new Error('درخواست بیش از حد بزرگ است.');chunks.push(chunk);}
    return JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}');
  };
  const idle=()=>{if(agent.busy||testing)throw new Error('ابتدا صبر کنید تا کار جاری تمام شود.');};
  const publicState=()=>({config:{...config,permissions:{...config.permissions}},scopes:SCOPES,apiKeySet:!!vault.values.apiKey,azureSpeechKeySet:!!vault.values.azureSpeechKey,googleConfigured:!!vault.values.googleClientId&&!!vault.values.googleClientSecret,gmailEmail:vault.values.gmail?.email||null,busy:agent.busy,testing,approvals:agent.pending(),events:agent.events,history,version:'0.3.1',desktop,desktopControlAvailable:!!desktopController,telegram:telegram.state(),system:systemStats()});
  const server=http.createServer(async(req,res)=>{
    try {
      // Block DNS rebinding, cross-origin API calls and accidental public exposure.
      if(req.headers.host!==new URL(origin).host)return text(res,403,'Invalid Host');
      const url=new URL(req.url,origin);
      if(req.method==='GET'&&url.pathname==='/oauth/callback') {
        try {await gmail.exchange(url.searchParams);return text(res,200,'اتصال Gmail انجام شد. این تب را ببندید و به سارنیکس برگردید.');}
        catch(e){return text(res,400,e.message);}
      }
      if(req.method==='POST'&&url.pathname==='/api/session') {
        if(req.headers.origin!==origin)return text(res,403,'Invalid Origin');
        const data=await body(req);
        if(typeof data.token!=='string'||data.token.length!==bootstrap.length||!crypto.timingSafeEqual(Buffer.from(data.token),Buffer.from(bootstrap)))return text(res,403,'لینک ورود معتبر نیست. از پنجرهٔ اجرای سارنیکس وارد شوید.');
        // Bootstrap remains valid for this process so opening a second local tab works.
        return json(res,200,{ok:true},{'Set-Cookie':`sarnix=${session}; HttpOnly; SameSite=Strict; Path=/`});
      }
      if(url.pathname.startsWith('/api/')) {
        if(req.headers.origin&&req.headers.origin!==origin)return text(res,403,'Invalid Origin');
        if(!['GET','HEAD'].includes(req.method)&&req.headers.origin!==origin)return text(res,403,'Missing Origin');
        const cookies=Object.fromEntries((req.headers.cookie||'').split(';').map(x=>x.trim().split('=')));
        if(cookies.sarnix!==session)return json(res,401,{error:'از لینک موجود در پنجرهٔ اجرای سارنیکس وارد شوید.'});
        if(req.method==='GET'&&url.pathname==='/api/state')return json(res,200,publicState());
        if(req.method==='POST'&&url.pathname==='/api/telegram/configure'){
          idle();if(mutating)throw Error('ذخیرهٔ دیگری در حال انجام است.');mutating=true;
          try {const d=await body(req);const token=typeof d.token==='string'?d.token.trim():'';await telegram.configure(token,d.enabled);return json(res,200,{ok:true,telegram:telegram.state()});}finally{mutating=false;}
        }
        if(req.method==='POST'&&url.pathname==='/api/telegram/pair'){idle();if(mutating)throw Error('اتصال در حال بررسی است.');mutating=true;try{if(!vault.values.telegramToken||!vault.values.telegramEnabled)throw Error('ابتدا توکن را ذخیره و اتصال تلگرام را روشن کن.');if(!telegram.running){try{await telegram.start();}catch(e){telegram.notice=e.message;throw e;}}return json(res,200,telegram.pairing());}finally{mutating=false;}}
        if(req.method==='POST'&&url.pathname==='/api/telegram/disconnect'){idle();await telegram.disconnect();return json(res,200,{ok:true});}
        if(req.method==='POST'&&url.pathname==='/api/speech'){
          if(config.ttsMode!=='cloud')throw new Error('ابتدا صدای طبیعی API را در تنظیمات انتخاب و ذخیره کن.');
          const input=await body(req),controller=new AbortController();
          const abort=()=>{if(!res.writableEnded)controller.abort();};res.on('close',abort);
          try{const audio=await synthesize(config,vault.values.apiKey,input.text,controller.signal,vault.values.azureSpeechKey);res.writeHead(200,{...headers,'Content-Type':'audio/mpeg'});res.end(audio);}finally{res.removeListener('close',abort);}return;
        }
        if(req.method==='POST'&&url.pathname==='/api/task') {
          if(testing||mutating)throw new Error('عملیات تنظیمات یا تست اتصال در حال اجراست.');
          const data=await body(req);if(agent.busy||mutating||testing)throw new Error('یک کار در حال اجراست.');
          if(!vault.values.apiKey)throw new Error('ابتدا کلید API را ذخیره کنید.');
          if(typeof data.text!=='string'||!data.text.trim()||data.text.length>16000)throw new Error('درخواست معتبر نیست.');
          void agent.start(data.text).catch(()=>{});return json(res,202,{ok:true});
        }
        if(req.method==='POST'&&url.pathname==='/api/stop'){agent.stop();return json(res,200,{ok:true});}
        if(req.method==='POST'&&url.pathname==='/api/approve'){
          const d=await body(req);agent.approve(d.id,d.allow===true);return json(res,200,{ok:true});
        }
        if(req.method==='POST'&&url.pathname==='/api/clear'){idle();agent.clear();return json(res,200,{ok:true});}
        if(req.method==='POST'&&url.pathname==='/api/test'){
          idle();testing=true;
          try{await completion(config,vault.values.apiKey,[{role:'user',content:'Reply with OK.'}],[],new AbortController().signal);return json(res,200,{ok:true,message:'اتصال متنی موفق بود. اجرای ابزارها به پشتیبانی مدل از function calling بستگی دارد.'});}
          finally{testing=false;}
        }
        if(req.method==='POST'&&url.pathname==='/api/settings'){
          idle();if(mutating)throw new Error('ذخیرهٔ دیگری در حال انجام است.');mutating=true;
          try {
            const data=await body(req),next={...config};idle();
            next.baseUrl=normalizeBase(String(data.baseUrl||''));
            if(typeof data.model!=='string'||!data.model.trim()||data.model.length>200)throw new Error('نام مدل را وارد کنید.');next.model=data.model.trim();
            if(typeof data.workspace!=='string'||!path.isAbsolute(data.workspace))throw new Error('مسیر کامل پوشهٔ پروژه را وارد کنید.');next.workspace=path.resolve(data.workspace);
            next.sttEngine=data.sttEngine===undefined?config.sttEngine:data.sttEngine;if(!['whisper','tinyasr'].includes(next.sttEngine))throw Error('موتور تشخیص صدا معتبر نیست.');
            next.permissions=validatePermissions(data.permissions);next.allFiles=data.allFiles===true;
            const steps=Number(data.maxSteps);if(!Number.isInteger(steps)||steps<1||steps>30)throw new Error('سقف مراحل باید بین ۱ و ۳۰ باشد.');next.maxSteps=steps;
            if(typeof data.wakeName!=='string'||!data.wakeName.trim()||data.wakeName.length>50)throw new Error('نام دستیار معتبر نیست.');next.wakeName=data.wakeName.trim();
            next.wakeAliases=String(data.wakeAliases||'').slice(0,500);next.voiceReply=data.voiceReply===true;
            next.ttsMode=data.ttsMode===undefined?config.ttsMode:data.ttsMode;
            if(!['local','cloud'].includes(next.ttsMode))throw new Error('نوع موتور صدا معتبر نیست.');
            for(const field of ['ttsModel','ttsVoice']){next[field]=data[field]===undefined?config[field]:String(data[field]).trim();if(next[field].length>200)throw new Error('شناسهٔ مدل یا صدا بیش از حد طولانی است.');}
            next.ttsSpeed=data.ttsSpeed===undefined?config.ttsSpeed:Number(data.ttsSpeed);if(!Number.isFinite(next.ttsSpeed)||next.ttsSpeed<0.5||next.ttsSpeed>2)throw new Error('سرعت صدا باید بین ۰٫۵ و ۲ باشد.');
            next.ttsProvider=data.ttsProvider===undefined?config.ttsProvider:data.ttsProvider;
            if(!['azure','compatible'].includes(next.ttsProvider))throw new Error('سرویس صدا معتبر نیست.');
            next.azureRegion=data.azureRegion===undefined?config.azureRegion:String(data.azureRegion).trim().toLowerCase();
            next.azureVoice=data.azureVoice===undefined?config.azureVoice:data.azureVoice;
            if(next.azureRegion&&!/^[a-z][a-z0-9]{1,39}$/.test(next.azureRegion))throw new Error('Region معتبر نیست.');
            if(!['fa-IR-FaridNeural','fa-IR-DilaraNeural'].includes(next.azureVoice))throw new Error('صدای فارسی Azure معتبر نیست.');
            if(next.ttsMode==='cloud'&&next.ttsProvider==='azure'&&!next.azureRegion)throw new Error('Region سرویس Azure را وارد کن.');
            if(next.ttsMode==='cloud'&&next.ttsProvider==='compatible'&&(!next.ttsModel||!next.ttsVoice))throw new Error('مدل و شناسهٔ صدای سرویس گفتار را وارد کن.');
            const secretPatch={};
            for(const name of ['apiKey','azureSpeechKey','googleClientId','googleClientSecret'])if(typeof data[name]==='string'&&data[name].trim())secretPatch[name]=data[name].trim();
            if(vault.values.gmail?.refreshToken&&(secretPatch.googleClientId||secretPatch.googleClientSecret))throw new Error('برای تغییر مشخصات OAuth ابتدا اتصال Gmail را قطع کنید.');
            await fs.mkdir(next.workspace,{recursive:true});
            if(Object.keys(secretPatch).length)await vault.update(secretPatch);
            await writeJson(configFile,next);Object.assign(config,next);agent.clear();return json(res,200,{ok:true});
          } finally{mutating=false;}
        }
        if(req.method==='POST'&&url.pathname==='/api/gmail/connect'){idle();return json(res,200,{url:gmail.start()});}
        if(req.method==='POST'&&url.pathname==='/api/gmail/disconnect'){idle();await gmail.disconnect();agent.clear();return json(res,200,{ok:true});}
        if(req.method==='POST'&&url.pathname==='/api/key/delete'){idle();await vault.update({apiKey:null});agent.clear();return json(res,200,{ok:true});}
        return json(res,404,{error:'مسیر پیدا نشد.'});
      }
      const staticFiles={'/':['index.html','text/html; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8'],'/styles.css':['styles.css','text/css; charset=utf-8'],'/hud.css':['hud.css','text/css; charset=utf-8'],'/hud.js':['hud.js','text/javascript; charset=utf-8']};
      if(req.method!=='GET'||!staticFiles[url.pathname])return text(res,404,'Not found');
      const [file,type]=staticFiles[url.pathname];res.writeHead(200,{...headers,'Content-Type':type});res.end(await fs.readFile(path.join(ROOT,'public',file)));
    }catch(e){json(res,400,{error:vault.redact(exposeErrors?e.stack:e.message)});}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  origin='http://127.0.0.1:'+server.address().port;gmail.redirectUri=origin+'/oauth/callback';
  server.on('close',()=>{telegram.stop();desktopController?.close();});
  if(vault.values.telegramEnabled&&vault.values.telegramToken)void telegram.start().catch(()=>{telegram.notice='اتصال ناموفق؛ تنظیمات تلگرام را بررسی کن.';});
  return {server,origin,url:origin+'/#token='+bootstrap,agent,vault,config,gmail,desktopController,telegram,close:async()=>{telegram.stop();agent.stop();desktopController?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}};
}
async function launchBrowser(url) {
  const candidates=[path.join(process.env.PROGRAMFILES||'C:/Program Files','Google/Chrome/Application/chrome.exe'),path.join(process.env['PROGRAMFILES(X86)']||'C:/Program Files (x86)','Google/Chrome/Application/chrome.exe'),path.join(process.env.LOCALAPPDATA||'','Google/Chrome/Application/chrome.exe')];
  for(const exe of candidates) {
    try{await fs.access(exe);const p=spawn(exe,['--new-window',url],{windowsHide:true,stdio:'ignore'});p.on('error',()=>{});p.unref();return;}catch{}
  }
  await openExternal(url);
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const app=await createApp();
    console.log('\nSARNIX 0.1.0 — Local assistant\n'+app.url+'\nKeep this window open. Ctrl+C stops Sarnix.\n');
    if(!process.argv.includes('--no-browser'))await launchBrowser(app.url);
    for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>{app.agent.stop();setTimeout(()=>process.exit(0),1500).unref();app.server.close();});
  }catch(e){console.error(e.code==='EADDRINUSE'?'Port 4317 is in use. Close the other Sarnix window first.':e.message);process.exitCode=1;}
}
