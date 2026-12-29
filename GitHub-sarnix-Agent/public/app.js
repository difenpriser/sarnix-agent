const $=id=>document.getElementById(id);
let state=null,loaded=false,lastEvent=0,toastTimer,polling=false,submitting=false;
const titles={assistant:'دستیار شخصی شما',permissions:'سطح دسترسی',settings:'اتصال‌ها و تنظیمات',history:'تاریخچهٔ تسک‌ها',guide:'راهنمای شروع'};
function toast(text){$('toast').textContent=text;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,7000);}
async function api(route,data){
  const response=await fetch('/api/'+route,{method:data===undefined?'GET':'POST',headers:data===undefined?{}:{'Content-Type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)});
  let result;try{result=await response.json();}catch{throw new Error('پاسخ برنامه معتبر نیست.');}
  if(!response.ok)throw new Error(result.error||'عملیات ناموفق بود.');return result;
}
function tab(name){
  for(const el of document.querySelectorAll('.page'))el.hidden=el.id!=='tab-'+name;
  for(const el of document.querySelectorAll('.nav'))el.classList.toggle('active',el.dataset.tab===name);
  $('page-title').textContent=titles[name];
}
document.querySelectorAll('[data-tab]').forEach(el=>el.addEventListener('click',()=>tab(el.dataset.tab)));
document.querySelector('.brand').addEventListener('click',e=>{e.preventDefault();tab('assistant');});
document.querySelectorAll('[data-prompt]').forEach(el=>el.addEventListener('click',()=>{$('task-input').value=el.dataset.prompt;$('task-input').focus();}));
function element(tag,text,classes){const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(classes)el.className=classes;return el;}
function populate(s){
  const c=s.config;$('stt-engine').value=c.sttEngine||'whisper';
  for(const [id,key] of Object.entries({'base-url':'baseUrl','model':'model','workspace':'workspace','max-steps':'maxSteps','wake-name':'wakeName','wake-aliases':'wakeAliases'}))$(id).value=c[key];
  $('all-files').checked=c.allFiles;$('voice-reply').checked=c.voiceReply;
  $('tts-mode').value=c.ttsMode||'local';$('tts-model').value=c.ttsModel||'';$('tts-voice').value=c.ttsVoice||'';$('tts-speed').value=c.ttsSpeed||1;$('tts-provider').value=c.ttsProvider||'azure';$('azure-region').value=c.azureRegion||'';$('azure-voice').value=c.azureVoice||'fa-IR-FaridNeural';updateVoiceFields();
  $('permission-list').replaceChildren();
  for(const [key,label] of Object.entries(s.scopes)){
    const row=element('div',undefined,'permission-row'),lab=element('label',label),select=element('select');select.id='permission-'+key;lab.htmlFor=select.id;
    for(const [value,text] of [['deny','ممنوع'],['ask','هر بار سؤال کن'],['allow','مجاز']]){const opt=element('option',text);opt.value=value;select.append(opt);}
    select.value=c.permissions[key];row.append(lab,select);$('permission-list').append(row);
  }
}
$('enable-desktop').addEventListener('click',async()=>{
  if(!state||state.busy)return;
  if(!state.desktopControlAvailable){toast('این قابلیت در نسخهٔ دسکتاپ اجرا می‌شود.');return;}
  for(const scope of ['desktopRead','desktopControl'])$('permission-'+scope).value='allow';
  if(Number($('max-steps').value)<24)$('max-steps').value='24';
  await save();
});
function renderApprovals(s){
  const existing=[...$('approvals').children].map(x=>x.dataset.id).join(',');const incoming=s.approvals.map(x=>x.id).join(',');
  if(existing===incoming)return;
  $('approvals').replaceChildren();
  for(const approval of s.approvals){
    const card=element('section',undefined,'approval');card.dataset.id=approval.id;
    card.append(element('h3',approval.tool==='desktop_commit'?'تأیید اقدام نهایی در برنامه':'اجازهٔ انجام این کار را می‌دهی؟'),element('p',approval.scope),element('p','ابزار: '+approval.tool+' · تأیید فقط برای همین فراخوانی است؛ اعتبار درخواست ۳ دقیقه.'),element('pre',JSON.stringify(approval.args,null,2)));
    if(approval.args.summary)card.append(element('p',approval.args.summary));
    const row=element('div',undefined,'button-row');
    for(const [allow,label,classes] of [[true,'اجازهٔ اجرای همین کار','primary'],[false,'رد درخواست','secondary']]){
      const button=element('button',label,classes);button.addEventListener('click',async()=>{button.disabled=true;try{await api('approve',{id:approval.id,allow});await refresh();}catch(e){toast(e.message);button.disabled=false;}});row.append(button);
    }
    card.append(row);$('approvals').append(card);
  }
}
let eventSignature='',historySignature='';
function renderEvents(s){
  const signature=s.events.map(e=>e.id).join(',');if(signature===eventSignature)return;eventSignature=signature;
  const nearBottom=$('messages').scrollHeight-$('messages').scrollTop-$('messages').clientHeight<90;
  const chat=s.events.filter(e=>['user','assistant','error'].includes(e.type));
  if(chat.length){
    $('messages').replaceChildren();
    for(const event of chat){
      const message=element('article',undefined,'message '+(event.type==='user'?'user':'assistant'));
      message.append(element('div',event.type==='user'?'شما':event.type==='error'?'وضعیت اجرا':'سارنیکس','message-label'),element('div',event.text,'message-text'));$('messages').append(message);
    }
    if(nearBottom)$('messages').scrollTop=$('messages').scrollHeight;
  }else if(!s.events.length){$('messages').replaceChildren(element('div','درخواست جدیدت را بنویس یا بگو «سارنیکس».','empty-message'));}
  $('events').replaceChildren();
  for(const event of s.events.filter(e=>['tool_start','tool_result','tool_error','status','stopping','timing'].includes(e.type)).slice(-50)){
    const item=element('details',undefined,'event-item');const names={tool_start:'شروع ابزار',tool_result:'نتیجهٔ ابزار',tool_error:'خطای ابزار',status:'وضعیت',stopping:'توقف',timing:'زمان اجرا'};
    item.append(element('summary',`${names[event.type]} · ${event.tool||event.text||(event.type==='timing'?event.phase+' · '+(event.milliseconds/1000).toFixed(1)+'s':'')}`));
    if(event.args||event.result)item.append(element('pre',JSON.stringify(event.args||event.result,null,2)));
    $('events').append(item);
  }
}
function renderHistory(s){
  const signature=s.history.map(x=>x.id).join(',');if(signature===historySignature&&$('task-history').childElementCount)return;historySignature=signature;
  $('task-history').replaceChildren();
  if(!s.history.length){$('task-history').append(element('div','هنوز تسکی انجام نشده. اولین کار را از بخش دستیار شروع کن.','card padded muted'));return;}
  const statuses={completed:'انجام شد',failed:'ناموفق',stopped:'متوقف شد',limit:'رسیدن به سقف مراحل'};
  for(const task of s.history){const card=element('article',undefined,'card task-record'),meta=element('div',undefined,'task-meta');meta.append(element('span',statuses[task.status]||task.status,'tag'),element('time',new Date(task.time).toLocaleString('fa-IR')));card.append(meta,element('h3',task.request),element('p',task.summary||'پاسخ نهایی ثبت نشده است.'));$('task-history').append(card);}
}
function render(s){
  const tg=s.telegram;if(tg){$('telegram-status').textContent=tg.status+(tg.botName?' · @'+tg.botName:'')+(tg.paired?' · حساب مجاز: '+tg.ownerId:' · حسابی جفت نشده');if(!loaded)$('telegram-enabled').checked=tg.enabled;$('telegram-pair').disabled=s.busy||!tg.tokenSet||!tg.enabled||tg.paired;$('telegram-pair').textContent=tg.running?'دریافت کد جفت‌کردن':'تلاش مجدد و دریافت کد';$('telegram-save').disabled=s.busy;$('telegram-disconnect').disabled=s.busy;}
  state=s;$('desktop-access-status').textContent=s.desktopControlAvailable?'موتور کنترل رابط در نسخهٔ دسکتاپ آماده است.':'این قابلیت به نسخهٔ دسکتاپ نیاز دارد.';$('enable-desktop').disabled=s.busy||!s.desktopControlAvailable;if(!loaded){populate(s);loaded=true;lastEvent=s.events.at(-1)?.id||0;}
  $('connection-badge').textContent=s.apiKeySet?'API تنظیم شده':'نیاز به کلید API';$('connection-badge').classList.toggle('missing',!s.apiKeySet);
  $('azure-key-status').textContent=s.azureSpeechKeySet?'کلید Azure ذخیره شده؛ برای حفظ آن، کادر را خالی بگذار.':'هنوز کلید Azure وارد نشده است.';
  $('key-status').textContent=s.apiKeySet?'کلید ذخیره شده؛ خالی گذاشتن کادر، کلید قبلی را حفظ می‌کند.':'هنوز کلیدی ذخیره نشده است.';
  $('api-key').placeholder=s.apiKeySet?'برای تغییر، کلید جدید وارد کن':'کلید Cyno را اینجا وارد کن';
  $('gmail-status').textContent=s.gmailEmail||'متصل نیست';$('google-config-status').textContent=s.googleConfigured?'مشخصات OAuth ذخیره شده؛ برای حفظ مقادیر کادرها را خالی بگذار.':'مشخصات برنامهٔ Google هنوز ذخیره نشده است.';
  $('connect-gmail').disabled=s.busy||!s.googleConfigured||!!s.gmailEmail;$('disconnect-gmail').disabled=s.busy||!s.gmailEmail;
  $('test-api').disabled=s.busy||s.testing||!s.apiKeySet;$('delete-key').disabled=s.busy||!s.apiKeySet;
  $('send').disabled=s.busy||s.testing||submitting;$('stop').disabled=!s.busy;
  document.querySelectorAll('.save-settings,[data-preset]').forEach(el=>el.disabled=s.busy||s.testing);
  document.body.classList.toggle('busy',s.busy);
  const status=s.events.filter(e=>e.type==='status').at(-1)?.text;
  $('activity').textContent=s.busy?(s.approvals.length?'منتظر تأیید شما':status||'در حال انجام کار'):'آمادهٔ شروع';
  renderApprovals(s);renderEvents(s);renderHistory(s);
  for(const event of s.events){if(event.id>lastEvent&&event.type==='assistant'&&event.final&&s.config.voiceReply)speak(event.text);lastEvent=Math.max(lastEvent,event.id);}
  if(!voiceEnabled)$('voice-status').textContent='بیدارباش: '+s.config.wakeName;
  renderDesktop(s);
}
async function refresh(){if(polling)return;polling=true;try{const s=await api('state');$('offline').hidden=true;render(s);}catch(e){$('offline').hidden=false;$('connection-badge').textContent='ارتباط قطع است';}finally{polling=false;}}
async function save(){
  if(!state)return;
  const permissions=Object.fromEntries(Object.keys(state.scopes).map(key=>[key,$('permission-'+key).value]));
  const data={sttEngine:$('stt-engine').value,baseUrl:$('base-url').value,model:$('model').value,apiKey:$('api-key').value,googleClientId:$('google-client-id').value,googleClientSecret:$('google-client-secret').value,workspace:$('workspace').value,maxSteps:Number($('max-steps').value),wakeName:$('wake-name').value,wakeAliases:$('wake-aliases').value,voiceReply:$('voice-reply').checked,ttsMode:$('tts-mode').value,ttsProvider:$('tts-provider').value,azureRegion:$('azure-region').value,azureVoice:$('azure-voice').value,azureSpeechKey:$('azure-speech-key').value,ttsModel:$('tts-model').value,ttsVoice:$('tts-voice').value,ttsSpeed:Number($('tts-speed').value),allFiles:$('all-files').checked,permissions};
  try{await api('settings',data);$('api-key').value='';$('azure-speech-key').value='';$('google-client-id').value='';$('google-client-secret').value='';await refresh();toast('تنظیمات و سطح دسترسی ذخیره شد. گفت‌وگوی جدیدی آغاز می‌شود.');}catch(e){toast(e.message);}
}
document.querySelectorAll('.save-settings').forEach(el=>el.addEventListener('click',save));
document.querySelectorAll('[data-preset]').forEach(el=>el.addEventListener('click',()=>{
  if(!state)return;for(const key of Object.keys(state.scopes))$('permission-'+key).value=el.dataset.preset==='chat'?'deny':el.dataset.preset==='auto'?'allow':'ask';
  if(el.dataset.preset==='auto')toast('اجرای مستقل ابزارها، از جمله PowerShell و Gmail را مجاز می‌کند؛ اقدام نهایی رابط همچنان تأیید می‌خواهد. برای اعمال، ذخیره کن.');else toast('انتخاب شد. برای اعمال، ذخیره کن.');
}));
async function submit(text){
  if(submitting)return;submitting=true;$('send').disabled=true;
  try{await api('task',{text});$('task-input').value='';await refresh();}catch(e){toast(e.message);}finally{submitting=false;$('send').disabled=!!state?.busy;}
}
$('task-form').addEventListener('submit',e=>{e.preventDefault();const text=$('task-input').value.trim();if(text)void submit(text);});
$('task-input').addEventListener('keydown',e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();$('task-form').requestSubmit();}});
$('stop').addEventListener('click',async()=>{void cancelAllSpeech();try{await api('stop',{});toast('درخواست توقف ثبت شد.');}catch(e){toast(e.message);}});
$('clear-chat').addEventListener('click',async()=>{try{await api('clear',{});await refresh();}catch(e){toast(e.message);}});
$('test-api').addEventListener('click',async()=>{try{$('test-api').disabled=true;toast('در حال ارسال درخواست تست…');const r=await api('test',{});toast(r.message);}catch(e){toast(e.message);}finally{await refresh();}});
$('delete-key').addEventListener('click',async()=>{try{await api('key/delete',{});await refresh();toast('کلید API از مخزن محلی حذف شد.');}catch(e){toast(e.message);}});
$('connect-gmail').addEventListener('click',async()=>{
  const win=window.sarnixDesktop?null:window.open('about:blank','sarnix-google');
  try{const r=await api('gmail/connect',{});if(window.sarnixDesktop)await window.sarnixDesktop.openUrl(r.url);else if(win){win.opener=null;win.location.href=r.url;}else toast('مرورگر پنجرهٔ ورود را مسدود کرده؛ اجازهٔ باز شدن پنجره را بده و دوباره کلیک کن.');}catch(e){win?.close();toast(e.message);}
});
$('disconnect-gmail').addEventListener('click',async()=>{try{await api('gmail/disconnect',{});await refresh();toast('اتصال Gmail و مجوز Google لغو شد.');}catch(e){toast(e.message);}});

// Native desktop voice: Windows microphone + offline Persian Vosk + local eSpeak NG.
const native=window.sarnixDesktop;
let voiceEnabled=false,voiceMode='wake',resumeWake=false,wakeUntil=0,voiceLoading=false,speaking=false;
let commandTimer=null,commandDeadline=null,partialText='',maximumLevel=0,voiceRequest=0;
function clearCommandTimers(){clearTimeout(commandTimer);clearTimeout(commandDeadline);commandTimer=null;commandDeadline=null;}
function armCommandTimeout(){
  clearCommandTimers();if(voiceMode!=='command')return;
  commandTimer=setTimeout(async()=>{if(!voiceEnabled||voiceMode!=='command')return;try{await native.voiceFlush();}catch(e){toast(e.message);}
    commandDeadline=setTimeout(()=>{if(!voiceEnabled||voiceMode!=='command')return;const hint=maximumLevel<0.015?'صدایی از میکروفن دریافت نشد. میکروفن پیش‌فرض و اجازهٔ دسترسی برنامه‌های دسکتاپ در ویندوز را بررسی کن.':'صدا دریافت شد ولی جملهٔ قابل تشخیص پیدا نشد. نزدیک‌تر و واضح‌تر صحبت کن.';toast(hint);void stopListening();},1800);
  },20000);
}
const normalize=s=>s.toLowerCase().replace(/[يى]/g,'ی').replace(/ك/g,'ک').replace(/[\u200c\u200f\u200e]/g,' ').replace(/\s+/g,' ').trim();
function voiceUi(text){
  $('voice').textContent=voiceEnabled&&voiceMode==='command'?(voiceLoading?'◉ آماده‌سازی…':'◉ پایان ضبط'):'◉ شنیدن فرمان';
  $('voice').classList.toggle('active',voiceEnabled&&voiceMode==='command');
  $('wake').textContent=voiceEnabled&&voiceMode==='wake'?'◇ بیدارباش روشن':'◇ بیدارباش خاموش';
  $('wake').classList.toggle('active',voiceEnabled&&voiceMode==='wake');
  document.body.classList.toggle('listening',voiceEnabled&&!speaking);
  $('voice-status').textContent=text||'شنیدن نام و فرمان به‌صورت محلی روی کامپیوتر';
  $('matrix-voice').textContent=voiceLoading?'TURBO / PROCESSING':voiceEnabled?(voiceMode==='wake'?'TURBO / WAKE':'TURBO / COMMAND'):'WHISPER TURBO';
}
async function startListening(mode){
  if(!native){toast('برای استفاده از صدای محلی، فایل Sarnix.exe را اجرا کن.');return;}
  if(voiceLoading)return;
  const request=++voiceRequest;
  await cancelAllSpeech();
  if(request!==voiceRequest)return;
  partialText='';maximumLevel=0;clearCommandTimers();
  if(mode==='command'){resumeWake=voiceEnabled&&voiceMode==='wake';voiceMode='command';}
  else{voiceMode='wake';resumeWake=false;}
  voiceEnabled=true;voiceLoading=true;voiceUi('در حال آماده‌سازی موتور فارسی…');
  try{const r=await native.voiceStart(mode);if(request!==voiceRequest)return;voiceLoading=!r.ready;if(r.ready){voiceUi(mode==='wake'?'در انتظار «'+(state?.config.wakeName||'سارنیکس')+'»':'حالا صحبت کن؛ پس از جمله کمی مکث کن یا «پایان ضبط» را بزن.');armCommandTimeout();}}
  catch(e){voiceEnabled=false;voiceLoading=false;voiceUi();toast(e.message);}
}
async function stopListening(){voiceRequest++;clearCommandTimers();voiceEnabled=false;voiceLoading=false;wakeUntil=0;resumeWake=false;await native?.voiceStop();voiceUi();}
function wakeCommand(transcript){
  const normalized=normalize(transcript),aliases=[state?.config.wakeName||'سارنیکس',...(state?.config.wakeAliases||'').split(/[,،]/)].map(normalize).filter(Boolean).sort((a,b)=>b.length-a.length);
  for(const alias of aliases){const escaped=alias.replace(/[.*+?^$\{\}()|[\]\\]/g,'\\$&');const match=normalized.match(new RegExp('(?:^|[\\s،,.!?؟])'+escaped+'(?=$|[\\s،,.!?؟])','u'));if(match)return {hit:true,command:normalized.slice(match.index+match[0].length).replace(/^[\s،,:.!?؟]+/,'')};}
  return {hit:false,command:''};
}
function voiceResult(transcript){
  if(!voiceEnabled||speaking||!transcript.trim())return;
  let command='';
  if(voiceMode==='command'){
    clearCommandTimers();
    command=transcript.trim();
    if(resumeWake){voiceMode='wake';resumeWake=false;voiceLoading=false;void startListening('wake');}else void stopListening();
  }else{
    const result=wakeCommand(transcript);
    if(result.hit){
      voiceLoading=false;command=result.command;
      if(!command){wakeUntil=Date.now()+20000;toast('سارنیکس فعال شد. پس از آماده‌شدن، فرمانت را بگو.');void startListening('command');return;}
      voiceUi('نام و فرمان دریافت شد.');
    }else{voiceLoading=false;voiceUi('شنیدم: '+transcript.slice(0,70)+' · برای فعال‌سازی نام «'+(state?.config.wakeName||'سارنیکس')+'» را بگو.');return;}
  }
  if(!command)return;
  wakeUntil=0;
  if(/^(توقف|متوقف شو|stop|لغو کن)[.!؟?]*$/i.test(normalize(command))){void cancelAllSpeech();void api('stop',{}).catch(e=>toast(e.message));return;}
  if(state?.busy){toast('یک کار در حال اجراست. برای توقف بگو «سارنیکس توقف».');return;}
  $('task-input').value=command;voiceUi('متن آماده است؛ بررسی کن و ▶ را بزن.');toast('متن شنیده‌شده در کادر قرار گرفت. پس از بررسی، ▶ را بزن.');
}
$('voice').addEventListener('click',async()=>{if(voiceEnabled&&voiceMode==='command'){if(voiceLoading){await stopListening();return;}try{await native.voiceFlush();voiceUi('در حال نهایی‌کردن جمله…');setTimeout(()=>{if(voiceEnabled&&!voiceLoading&&voiceMode==='command'){toast('متنی تشخیص داده نشد؛ دوباره امتحان کن.');void stopListening();}},1800);}catch(e){toast(e.message);}}else void startListening('command');});
$('wake').addEventListener('click',()=>{if(voiceEnabled)void stopListening();else void startListening('wake');});
native?.onVoice(data=>{
  if(data.type==='listening'&&voiceEnabled&&voiceMode==='wake'){voiceLoading=false;if(!String($('voice-status').textContent).startsWith('شنیدم:'))voiceUi('بیدارباش روشن است؛ بگو «'+(state?.config.wakeName||'سارنیکس')+'» و فرمانت را ادامه بده.');}
  if(data.type==='transcribing'){clearCommandTimers();voiceLoading=true;voiceUi('در حال تبدیل صدا به متن با '+(data.engine==='tinyasr'?'TinyASR فارسی':'Whisper Turbo')+'؛ کمی صبر کن…');}
  if(data.type==='no_speech'){toast('گفتاری تشخیص داده نشد. دوباره امتحان کن.');void stopListening();}
  if(data.text)voiceResult(data.text);
  if(data.type==='level'){window.sarnixAudioLevel=data.value;maximumLevel=Math.max(maximumLevel,data.value);}
  if(typeof data.partial==='string'&&data.partial&&voiceEnabled&&!speaking){partialText=data.partial;voiceUi('در حال تشخیص: '+partialText);}
  if(data.type==='ready'&&voiceEnabled){voiceLoading=false;voiceUi(voiceMode==='wake'?'در انتظار «'+(state?.config.wakeName||'سارنیکس')+'»':'حالا صحبت کن؛ پس از جمله کمی مکث کن یا «پایان ضبط» را بزن.');armCommandTimeout();}
  if(data.type==='stopped'){clearCommandTimers();voiceEnabled=false;voiceLoading=false;voiceUi();}
  if(data.type==='error'){if(data.source!=='tts'){voiceEnabled=false;voiceLoading=false;voiceUi();}toast(data.message||'خطای موتور صوتی؛ میکروفن را بررسی کن.');}
  if(data.type==='speech_start'){speaking=true;voiceUi('سارنیکس در حال صحبت است…');}
  if(data.type==='speech_end'){speaking=false;voiceUi();}
});
native?.onShortcut(()=>void startListening('command'));
let cloudAudio=null,cloudUrl=null,speechController=null,speechGeneration=0;
async function cancelAllSpeech(){
  speechGeneration++;speechController?.abort();speechController=null;
  if(cloudAudio){cloudAudio.pause();cloudAudio.src='';cloudAudio=null;}
  if(cloudUrl){URL.revokeObjectURL(cloudUrl);cloudUrl=null;}
  speaking=false;voiceUi();await native?.cancelSpeech();
}
async function playSpeech(text){
  await cancelAllSpeech();const generation=speechGeneration;
  if(state?.config.ttsMode!=='cloud'){if(native)await native.speak(text.slice(0,5000));return;}
  speechController=new AbortController();speaking=true;voiceUi('در حال تولید صدای طبیعی…');await native?.speechActive(true);
  try{
    const response=await fetch('/api/speech',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:text.slice(0,5000)}),signal:speechController.signal});
    if(!response.ok){const error=await response.json();throw new Error(error.error||'تولید صدا ناموفق بود.');}
    const blob=await response.blob();if(generation!==speechGeneration)return;
    cloudUrl=URL.createObjectURL(blob);cloudAudio=new Audio(cloudUrl);
    const finish=()=>{if(generation===speechGeneration)void cancelAllSpeech();};
    cloudAudio.onended=finish;cloudAudio.onerror=()=>{toast('پخش فایل صدای دریافتی ناموفق بود.');finish();};
    voiceUi('سارنیکس در حال صحبت است…');await cloudAudio.play();
  }catch(e){if(generation===speechGeneration){await cancelAllSpeech();if(e.name!=='AbortError')throw e;}}
}
function speak(text){void playSpeech(text).catch(e=>toast(e.message));}
function updateVoiceFields(){const azure=$('tts-provider').value==='azure';$('azure-voice-fields').hidden=!azure;$('compatible-voice-fields').hidden=azure;}
$('tts-provider').addEventListener('change',updateVoiceFields);
$('test-voice').addEventListener('click',()=>speak('سلام، من سارنیکس هستم. آماده‌ام تا در انجام کارها همراهت باشم.'));
$('stop-voice').addEventListener('click',()=>void cancelAllSpeech());
function renderDesktop(s){
  $('matrix-api').textContent=s.apiKeySet?'KEY LOADED':'NOT CONFIGURED';$('matrix-api').classList.toggle('orange',!s.apiKeySet);
  $('matrix-gmail').textContent=s.gmailEmail?'CONNECTED':'DISCONNECTED';$('matrix-gmail').classList.toggle('dim',!s.gmailEmail);
  $('task-count').textContent=String(s.history.filter(t=>t.status==='completed').length).padStart(2,'0');
  $('pending-count').textContent=String(s.approvals.length).padStart(2,'0');$('pending-summary').textContent=s.approvals.length?s.approvals.length+' درخواست منتظر تصمیم توست.':'درخواستی منتظر اجازه نیست.';
  $('permission-count').textContent='POLICY / '+Object.values(s.config.permissions).filter(v=>v!=='deny').length+' SCOPES';
  const mode=s.busy?(s.approvals.length?'AWAITING APPROVAL':'PROCESSING'):voiceEnabled?'LISTENING':'STANDBY';
  $('core-mode').textContent=mode;$('core-persian').textContent=s.busy?'سارنیکس · در حال انجام مأموریت':voiceEnabled?'سارنیکس · در حال شنیدن':'سارنیکس · در انتظار تو';
  $('core-status').textContent=s.busy?'MISSION ACTIVE // '+(s.approvals.length?'AWAITING AUTHORIZATION':'ANALYZING & EXECUTING'):voiceEnabled?'VOICE ONLINE // LOCAL RECOGNITION':'CORE STABLE // AWAITING INPUT';
  $('agent-value').textContent=s.busy?'WORKING':'STANDBY';
  if(s.system){const memory=Math.round(100*s.system.memoryUsed/s.system.memoryTotal),cpu=s.system.cpuLoad||0;$('cpu-value').textContent=cpu+'%';$('cpu-meter').style.width=cpu+'%';$('memory-value').textContent=memory+'%';$('memory-meter').style.width=memory+'%';$('cpu-cores').textContent=s.system.cores;const t=Math.floor(s.system.uptime);$('uptime').textContent=Math.floor(t/3600)+'H '+Math.floor((t%3600)/60)+'M';}
}
$('window-min').addEventListener('click',()=>native?.minimize());$('window-max').addEventListener('click',()=>native?.maximize());
$('window-close').addEventListener('click',()=>{native?.hide();});
$('choose-workspace').addEventListener('click',async()=>{try{const selected=await native?.chooseWorkspace();if(selected)$('workspace').value=selected;}catch(e){toast(e.message);}});
async function init(){
  $('clock').textContent=new Date().toLocaleDateString('fa-IR',{month:'long',day:'numeric'});
  const token=new URLSearchParams(location.hash.slice(1)).get('token');
  if(token){try{await api('session',{token});history.replaceState(null,'',location.pathname);}catch(e){toast(e.message);}}
  await refresh();setInterval(refresh,1100);
}
void init();

$('telegram-save').addEventListener('click',async()=>{try{await api('telegram/configure',{token:$('telegram-token').value,enabled:$('telegram-enabled').checked});$('telegram-token').value='';$('telegram-pair-command').textContent='';await refresh();toast('تنظیمات تلگرام ذخیره شد.');}catch(e){$('telegram-token').value='';toast(e.message);}});
$('telegram-pair').addEventListener('click',async()=>{try{const p=await api('telegram/pair',{});$('telegram-pair-command').textContent=p.command;toast('این فرمان را تا پنج دقیقه در چت خصوصی ربات بفرست.');setTimeout(()=>$('telegram-pair-command').textContent='',300000);}catch(e){toast(e.message);}});
$('telegram-disconnect').addEventListener('click',async()=>{try{await api('telegram/disconnect',{});$('telegram-enabled').checked=false;$('telegram-pair-command').textContent='';await refresh();}catch(e){toast(e.message);}});
