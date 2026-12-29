import crypto from 'node:crypto';

export class TelegramBridge {
  constructor({vault,agent,canStart=()=>true,fetchImpl=fetch}) {
    Object.assign(this,{vault,agent,canStart,fetchImpl});this.controller=null;this.running=false;this.pair=null;this.active=false;this.offset=0;this.notice='خاموش';this.botName='';this.sentApprovals=new Map();
  }
  state(){return {tokenSet:!!this.vault.values.telegramToken,enabled:!!this.vault.values.telegramEnabled,paired:!!this.vault.values.telegramOwner,ownerId:this.vault.values.telegramOwner?.id||null,botName:this.botName,status:this.notice,running:this.running};}
  async api(method,body={},signal){
    const token=this.vault.values.telegramToken;if(!token)throw Error('توکن ربات را وارد کن.');
    try {
      const response=await this.fetchImpl(`https://api.telegram.org/bot${token}/${method}`,{method:'POST',...(body instanceof FormData?{body}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),redirect:'error',signal:AbortSignal.any([signal||new AbortController().signal,AbortSignal.timeout(method==='getUpdates'?35000:15000)])});
      const data=await response.json();if(!response.ok||!data.ok)throw Error('api');return data.result;
    }catch(e){if(signal?.aborted)throw e;throw Error('ارتباط با تلگرام ناموفق بود؛ توکن، اینترنت و دسترسی به api.telegram.org را بررسی کن.');}
  }
  async send(text,extra={}){
    const owner=this.vault.values.telegramOwner;if(!owner||!this.running)return;
    const safe=this.vault.redact(String(text));
    for(let i=0;i<safe.length;i+=3500)await this.api('sendMessage',{chat_id:owner.chatId,text:safe.slice(i,i+3500),...(i+3500>=safe.length?extra:{})},this.controller.signal);
  }
  async sendWindowScreenshot(image,signal){
    if(!this.active||!this.running||!this.vault.values.telegramOwner)throw Error('ارسال تصویر فقط برای تسک تلگرامیِ حساب جفت‌شده مجاز است.');
    if(!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(image||''))throw Error('تصویر پنجره معتبر نیست.');
    const bytes=Buffer.from(image.split(',')[1],'base64');if(bytes.length>8000000)throw Error('تصویر بیش از حد بزرگ است.');
    const form=new FormData();form.set('chat_id',this.vault.values.telegramOwner.chatId);form.set('caption','تصویر پنجرهٔ انتخاب‌شدهٔ همین تسک');form.set('photo',new Blob([bytes],{type:'image/jpeg'}),'window.jpg');
    await this.api('sendPhoto',form,signal);return {sent:true,destination:'paired Telegram owner',kind:'selected window screenshot'};
  }
  async configure(token,enabled){
    if(typeof enabled!=='boolean')throw Error('وضعیت اتصال نامعتبر است.');
    if(token&& !/^\d{5,20}:[A-Za-z0-9_-]{20,100}$/.test(token))throw Error('قالب توکن تلگرام معتبر نیست.');
    this.stop();const changed=!!token&&token!==this.vault.values.telegramToken;
    await this.vault.update({...(token?{telegramToken:token}:{}),telegramEnabled:enabled,...(changed?{telegramOwner:null}: {})});
    this.pair=null;this.botName='';if(enabled){try{await this.start();}catch(e){this.notice=e.message;throw e;}}return this.state();
  }
  async start(){
    if(this.running)return;
    const bot=await this.api('getMe');this.botName=bot.username||'';
    // Drop queued commands on every reconnect. Never execute commands left while PC was offline.
    const webhook=await this.api('getWebhookInfo');if(webhook.url)throw Error('این ربات به webhook متصل است؛ برای سارنیکس از یک ربات مستقل بدون webhook استفاده کن.');
    const latest=await this.api('getUpdates',{offset:-1,limit:1,timeout:0,allowed_updates:['message','callback_query']});
    this.offset=latest.length?latest.at(-1).update_id+1:0;this.controller=new AbortController();this.running=true;this.notice=this.vault.values.telegramOwner?'متصل':'منتظر جفت‌کردن حساب';
    void this.poll(this.controller);return this.state();
  }
  stop(){this.controller?.abort();this.controller=null;this.running=false;this.pair=null;this.notice='خاموش';if(this.active)this.agent.stop();}
  async disconnect(){this.stop();await this.vault.update({telegramEnabled:false,telegramOwner:null,telegramToken:null});this.botName='';}
  pairing(){
    if(!this.running)throw Error('ابتدا اتصال تلگرام را روشن کن.');
    if(this.vault.values.telegramOwner)throw Error('یک حساب جفت شده است؛ برای تغییر، اتصال را حذف و دوباره راه‌اندازی کن.');
    const code=crypto.randomBytes(12).toString('hex');this.pair={code,expires:Date.now()+300000,attempts:0};return {command:'/pair '+code,expires:this.pair.expires};
  }
  owns(message){const o=this.vault.values.telegramOwner;return !!o&&message?.chat?.type==='private'&&!message.from?.is_bot&&String(message.from?.id)===o.id&&String(message.chat.id)===o.chatId;}
  async poll(controller){
    while(!controller.signal.aborted){
      try {
        const updates=await this.api('getUpdates',{offset:this.offset,timeout:25,limit:20,allowed_updates:['message','callback_query']},controller.signal);
        for(const update of updates){if(controller.signal.aborted)break;if(update.update_id<this.offset)continue;this.offset=update.update_id+1;try{await this.handle(update);}catch{this.notice='خطا در پردازش پیام؛ دوباره امتحان کن.';}}
        this.notice=this.vault.values.telegramOwner?'متصل':'منتظر جفت‌کردن حساب';
      }catch{if(controller.signal.aborted)break;this.notice='اتصال تلگرام قطع است؛ تلاش مجدد';await new Promise(r=>{const done=()=>{clearTimeout(timer);controller.signal.removeEventListener('abort',done);r();};const timer=setTimeout(done,4000);controller.signal.addEventListener('abort',done,{once:true});});}
    }
  }
  async handle(update){
    if(update.callback_query){
      const q=update.callback_query;const identity={from:q.from,chat:q.message?.chat};
      if(!this.owns(identity))return;
      const match=/^(yes|no):([a-f0-9-]{36})$/.exec(q.data||'');
      if(match&&this.active){const sent=this.sentApprovals.get(match[2]);if(sent&&sent===q.message?.message_id){try{this.agent.approve(match[2],match[1]==='yes');this.sentApprovals.delete(match[2]);}catch{}}}
      await this.api('answerCallbackQuery',{callback_query_id:q.id,text:'درخواست بررسی شد.'},this.controller.signal);return;
    }
    const m=update.message;if(!m||m.chat?.type!=='private'||m.from?.is_bot||m.forward_origin||m.forward_date)return;
    const text=typeof m.text==='string'?m.text.trim():'';
    if(!this.vault.values.telegramOwner){
      if(!text.startsWith('/pair ')||!this.pair||Date.now()>this.pair.expires||++this.pair.attempts>10)return;
      const supplied=Buffer.from(text.slice(6)),expected=Buffer.from(this.pair.code);
      if(supplied.length!==expected.length||!crypto.timingSafeEqual(supplied,expected))return;
      await this.vault.update({telegramOwner:{id:String(m.from.id),chatId:String(m.chat.id)}});this.pair=null;
      await this.send('حساب تو به سارنیکس متصل شد. فرمان متنی بفرست. /status وضعیت · /stop توقف · /help راهنما');return;
    }
    if(!this.owns(m))return;
    if(m.date&&Date.now()/1000-m.date>120){await this.send('این پیام قدیمی است و اجرا نشد؛ دوباره بفرست.');return;}
    if(text==='/stop'){if(this.active)this.agent.stop();await this.send(this.active?'توقف درخواست شد؛ تغییرات قبلی باقی می‌مانند.':'تسک تلگرامی در حال اجرا نیست.');return;}
    if(text==='/status'){await this.send(this.agent.busy?'سارنیکس مشغول است.':'سارنیکس آماده است.');return;}
    if(text==='/start'||text==='/help'){await this.send('فرمان متنی بفرست. نتیجه و درخواست‌های تأیید همین‌جا می‌آیند. /status وضعیت، /stop توقف کار تلگرامی. ویس در این نسخه هنوز پشتیبانی نمی‌شود. مجوزهای برنامه حفظ می‌شوند؛ برای کنترل رابط ویندوز باید باز و قفل نباشد.');return;}
    if(!text){await this.send('فعلاً فرمان را به صورت متن بفرست؛ دریافت ویس هنوز اضافه نشده است.');return;}
    if(text.startsWith('/')){await this.send('دستور ناشناخته است. /help');return;}
    if(text.length>16000){await this.send('فرمان بیش از حد طولانی است.');return;}
    if(this.agent.busy||!this.canStart()||this.active){await this.send('یک کار یا عملیات تنظیمات در حال اجراست؛ بعد از پایان دوباره بفرست. فرمان صف نشد.');return;}
    if(!this.vault.values.apiKey){await this.send('ابتدا کلید API مدل را در تنظیمات سارنیکس ذخیره کن.');return;}
    this.active=true;void this.execute(text);
  }
  async execute(text){
    try{
      await this.send('فرمان دریافت شد؛ شروع می‌کنم.');
      if(!this.running||!this.canStart()||this.agent.busy)return;
      await this.agent.start(text);
    }catch{try{await this.send('شروع یا گزارش کار ناموفق بود؛ وضعیت را در برنامه بررسی کن.');}catch{}}
    finally{this.active=false;this.sentApprovals.clear();}
  }
  async onEvent(event,wasActive=false){
    if((!this.active&&!wasActive)||!this.running)return;
    if(event.type==='approval'){
      const p=this.agent.pending().find(p=>p.id===event.id);if(!p)return;
      const details=JSON.stringify(p.args,null,2);if(details.length>2200){this.agent.approve(p.id,false);await this.send('جزئیات تأیید برای تلگرام بیش از حد طولانی بود؛ درخواست رد شد. از برنامهٔ محلی استفاده کن.');return;}
      const result=await this.api('sendMessage',{chat_id:this.vault.values.telegramOwner.chatId,text:this.vault.redact(`اجازهٔ اجرای این کار؟\n${p.scope}\nابزار: ${p.tool}\n${details}\nاین تأیید فقط برای همین فراخوانی است و سه دقیقه اعتبار دارد.`),reply_markup:{inline_keyboard:[[{text:'تأیید همین کار',callback_data:'yes:'+p.id},{text:'رد',callback_data:'no:'+p.id}]]}},this.controller.signal);
      this.sentApprovals.set(p.id,result.message_id);
    }
    if(event.type==='assistant'&&event.final)await this.send(event.text);
    if(event.type==='error')await this.send('خطا: '+event.text);
    if(event.type==='done')await this.send('وضعیت پایان کار: '+({completed:'پردازش پایان یافت؛ موفقیت کار را از متن نتیجه بررسی کن',stopped:'متوقف شد',failed:'ناموفق',limit:'سقف مراحل'}[event.status]||event.status));
  }
}
