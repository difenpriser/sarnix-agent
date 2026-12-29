const {app,BrowserWindow,Tray,Menu,nativeImage,ipcMain,shell,dialog,globalShortcut,screen}=require('electron');
const path=require('node:path');const fs=require('node:fs');const fsp=require('node:fs/promises');const {pathToFileURL}=require('node:url');const {spawn}=require('node:child_process');
const sourceRoot=path.resolve(__dirname,'..');
const portableRoot=process.env.SARNIX_PORTABLE_ROOT||path.dirname(process.execPath);
const dataRoot=path.join(portableRoot,'data');fs.mkdirSync(dataRoot,{recursive:true});
app.setPath('userData',path.join(dataRoot,'desktop'));app.setPath('sessionData',path.join(dataRoot,'desktop','session'));app.setPath('crashDumps',path.join(dataRoot,'crashes'));
app.setAppUserModelId('ir.sarnix.desktop');app.setName('Sarnix');
let window=null,tray=null,backend=null,voice=null,tts=null,quitting=false,voiceBuffer='',voiceReady=false,voiceStopped=true;
const iconFile=path.join(__dirname,'icon.png');
const {transcribe,stopTinyASR}=require('./transcribe.cjs');let recognitionController=null,activeVoiceMode='wake';
async function recognizeRecording(child,wav){
  if(voice!==child||recognitionController)return;
  const controller=new AbortController();recognitionController=controller;const sttEngine=backend?.config.sttEngine||'whisper';emit({type:'transcribing',engine:sttEngine});
  try{child.stdin.write('PAUSE\n');const text=await transcribe(portableRoot,Buffer.from(wav,'base64'),controller.signal,sttEngine);if(voice===child&&!controller.signal.aborted)emit(text?{text}:{type:'no_speech'});}
  catch(e){if(!controller.signal.aborted){stopVoice(false);emit({type:'error',message:e.message});}}
  finally{if(recognitionController===controller)recognitionController=null;if(voice===child&&activeVoiceMode==='wake'&&!controller.signal.aborted){try{child.stdin.write('RESET\nRESUME\n');emit({type:'listening',mode:'wake'});}catch{}}}
}
function emit(data){if(window&&!window.isDestroyed())window.webContents.send('voice:event',data);}
function show(){if(!window)return;if(window.isMinimized())window.restore();window.show();window.focus();}
function stopVoice(notify=true){recognitionController?.abort();recognitionController=null;voiceStopped=true;voiceReady=false;if(voice){const child=voice;voice=null;try{child.stdin.write('STOP\n');}catch{}setTimeout(()=>{if(child.exitCode===null)child.kill();},1800).unref();}if(notify)emit({type:'stopped'});}
function pauseVoice(paused){if(voice)try{voice.stdin.write(paused?'PAUSE\n':'RESUME\n');}catch{}}
function cancelSpeech(){if(tts){const old=tts;tts=null;old.kill();}pauseVoice(false);emit({type:'speech_end'});}
function startVoice(mode='wake'){
  if(!['wake','command'].includes(mode))throw new Error('Invalid voice mode');
  if(voice&&activeVoiceMode!==mode)stopVoice(false);
  activeVoiceMode=mode;
  if(voice){try{voice.stdin.write('RESET\nRESUME\n');}catch{}return {ok:true,ready:voiceReady};}
  const exe=path.join(portableRoot,'voice','SarnixVoice.exe'),model=path.join(portableRoot,'voice','model-fa');
  if(!fs.existsSync(exe)||!fs.existsSync(model))throw new Error('فایل‌های موتور گفتار در کنار برنامه پیدا نشدند. پوشهٔ کامل برنامه را استخراج کن.');
  voiceStopped=false;voiceReady=false;voiceBuffer='';
  const child=spawn(exe,[model,'--capture'],{cwd:path.dirname(exe),windowsHide:true,stdio:['pipe','pipe','pipe']});voice=child;emit({type:'loading'});
  child.stdin.on('error',()=>{});child.stdout.setEncoding('utf8');
  let childBuffer='';
  child.stdout.on('data',chunk=>{if(voice!==child)return;childBuffer+=chunk;let i;while((i=childBuffer.indexOf('\n'))>=0){const line=childBuffer.slice(0,i).trim();childBuffer=childBuffer.slice(i+1);try{const data=JSON.parse(line);if(data.type==='ready')voiceReady=true;if(data.type==='audio')void recognizeRecording(child,data.wav);else if(data.type==='no_speech'&&activeVoiceMode==='wake'){child.stdin.write('RESET\nRESUME\n');emit({type:'listening',mode:'wake'});}else emit(data);}catch{}}if(childBuffer.length>2000000)childBuffer='';});
  child.stderr.on('data',()=>{});child.on('error',()=>{emit({type:'error',message:'اجرای موتور صوتی ناموفق بود.'});});
  child.on('close',code=>{if(voice===child){voice=null;voiceReady=false;emit(voiceStopped?{type:'stopped'}:{type:'error',message:'موتور گفتار بسته شد ('+code+'). میکروفن و دسترسی صدای ویندوز را بررسی کن.'});}});
  return {ok:true,ready:false};
}
function speak(text){
  if(typeof text!=='string'||!text.trim()||text.length>16000)throw new Error('متن صوتی معتبر نیست.');
  cancelSpeech();const exe=path.join(portableRoot,'speech','espeak-ng.exe');
  if(!fs.existsSync(exe))throw new Error('موتور پاسخ صوتی در بسته پیدا نشد.');
  pauseVoice(true);emit({type:'speech_start'});
  const child=spawn(exe,['--path='+path.dirname(exe),'-v','fa','-s','155','-b','1','--stdin'],{cwd:path.dirname(exe),windowsHide:true,stdio:['pipe','ignore','pipe']});tts=child;
  child.stdin.on('error',()=>{});child.stderr.on('data',()=>{});child.stdin.end(text.slice(0,5000),'utf8');
  child.on('error',()=>{if(tts===child){tts=null;pauseVoice(false);emit({type:'speech_end'});emit({type:'error',source:'tts',message:'پخش پاسخ صوتی ناموفق بود.'});}});
  child.on('close',code=>{if(tts===child){tts=null;setTimeout(()=>{if(!tts)pauseVoice(false);},350);emit({type:'speech_end'});if(code!==0)emit({type:'error',source:'tts',message:'پخش پاسخ صوتی ناموفق بود؛ فایل‌های موتور صدا را بررسی کن.'});}});
  return {ok:true};
}
function external(url){
  const u=new URL(url);if(u.protocol!=='https:'||u.username||u.password||!['accounts.google.com','console.cloud.google.com','cyno.ir','nodejs.org'].includes(u.hostname))throw new Error('این مقصد برای باز شدن از تنظیمات مجاز نیست.');
  return shell.openExternal(u.href);
}
function trusted(event){if(!window||event.sender!==window.webContents||!event.senderFrame?.url.startsWith(backend.origin+'/'))throw new Error('Untrusted renderer');}
function bindIpc(){
  ipcMain.handle('voice:flush',e=>{trusted(e);if(voice)voice.stdin.write('FLUSH\n');return {ok:true};});
  ipcMain.handle('voice:active',(e,active)=>{trusted(e);if(typeof active!=='boolean')throw new Error('Invalid state');pauseVoice(active);return {ok:true};});
  for(const [name,action] of Object.entries({'window:minimize':()=>window.minimize(),'window:maximize':()=>window.isMaximized()?window.unmaximize():window.maximize(),'window:hide':()=>window.hide(),'window:quit':()=>app.quit()}))ipcMain.on(name,e=>{trusted(e);action();});
  for(const [name,action] of Object.entries({'voice:start':startVoice,'voice:stop':()=>{stopVoice();return {ok:true};},'voice:speak':speak,'voice:cancel':()=>{cancelSpeech();return {ok:true};},'external:open':external,'workspace:choose':async()=>{const r=await dialog.showOpenDialog(window,{title:'انتخاب پوشهٔ پروژهٔ سارنیکس',properties:['openDirectory','createDirectory']});return r.canceled?null:r.filePaths[0];}}))ipcMain.handle(name,async(e,arg)=>{trusted(e);return action(arg);});
}
async function migrate(){
  const legacy=path.resolve(portableRoot,'..','Sarnix','data');
  if(legacy===dataRoot)return;
  for(const name of ['settings.json','credentials.dpapi','tasks.json']){try{await fsp.copyFile(path.join(legacy,name),path.join(dataRoot,name),fs.constants.COPYFILE_EXCL);}catch(e){if(!['ENOENT','EEXIST'].includes(e.code))throw e;}}
}
if(!app.requestSingleInstanceLock()){app.quit();}else{
  app.on('second-instance',show);
  app.whenReady().then(async()=>{
    await migrate();const {createApp}=await import(pathToFileURL(path.join(sourceRoot,'server.mjs')).href);
    backend=await createApp({port:0,dataDir:dataRoot,defaultWorkspace:path.join(portableRoot,'projects'),desktop:true});
    const area=screen.getPrimaryDisplay().workAreaSize;
    window=new BrowserWindow({title:'SARNIX // DESKTOP CORE',width:Math.min(1640,area.width),height:Math.min(980,area.height),minWidth:1120,minHeight:700,frame:false,backgroundColor:'#020e14',show:false,icon:iconFile,webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,devTools:process.env.SARNIX_DEVTOOLS==='1',spellcheck:false}});
    bindIpc();window.webContents.session.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
    window.webContents.setWindowOpenHandler(({url})=>{void external(url).catch(()=>{});return {action:'deny'};});
    window.webContents.on('will-navigate',(event,url)=>{if(!url.startsWith(backend.origin+'/')){event.preventDefault();void external(url).catch(()=>{});}});
    window.on('close',event=>{if(!quitting){event.preventDefault();window.hide();}});
    window.once('ready-to-show',()=>{window.show();if(process.argv.includes('--maximized'))window.maximize();});
    tray=new Tray(nativeImage.createFromPath(iconFile));tray.setToolTip('سارنیکس | دستیار دسکتاپ');
    tray.setContextMenu(Menu.buildFromTemplate([{label:'نمایش سارنیکس',click:show},{label:'توقف میکروفن و صدا',click:()=>{stopVoice();cancelSpeech();}},{label:'توقف کار جاری',click:()=>backend.agent.stop()},{type:'separator'},{label:'خروج کامل',click:()=>app.quit()}]));tray.on('double-click',show);
    globalShortcut.register('F8',()=>{backend.agent.stop();backend.desktopController?.close();stopVoice();cancelSpeech();show();});
    globalShortcut.register('F4',()=>{show();window.webContents.send('voice:shortcut');});
    await window.loadURL(backend.url);
  }).catch(error=>{dialog.showErrorBox('Sarnix — خطای راه‌اندازی',error.message);app.quit();});
  app.on('window-all-closed',()=>{});
  app.on('before-quit',()=>{quitting=true;stopTinyASR();stopVoice();cancelSpeech();globalShortcut.unregisterAll();tray?.destroy();backend?.telegram?.stop();backend?.agent.stop();backend?.desktopController?.close();backend?.server.closeAllConnections();backend?.server.close();});
}
