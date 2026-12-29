export function azureRequest(config,key,text){
  if(!key)throw new Error('کلید Azure Speech را در تنظیمات صدا وارد کن.');
  if(!/^[a-z][a-z0-9]{1,39}$/.test(config.azureRegion||''))throw new Error('Region سرویس Azure Speech معتبر نیست.');
  const voice=config.azureVoice||'fa-IR-FaridNeural';
  if(!['fa-IR-FaridNeural','fa-IR-DilaraNeural'].includes(voice))throw new Error('صدای فارسی Azure معتبر نیست.');
  const speed=Number(config.ttsSpeed??1);if(!Number.isFinite(speed)||speed<0.5||speed>2)throw new Error('سرعت صدا معتبر نیست.');
  const escape=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
  const rate=Math.round((speed-1)*100);
  return {url:`https://${config.azureRegion}.tts.speech.microsoft.com/cognitiveservices/v1`,headers:{'Ocp-Apim-Subscription-Key':key,'Content-Type':'application/ssml+xml','X-Microsoft-OutputFormat':'audio-24khz-48kbitrate-mono-mp3','User-Agent':'Sarnix-Desktop'},body:`<speak version="1.0" xml:lang="fa-IR"><voice name="${voice}"><prosody rate="${rate>=0?'+':''}${rate}%">${escape(text)}</prosody></voice></speak>`};
}
export async function synthesize(config,key,text,signal,azureKey){
  if(typeof text!=='string'||!text.trim()||text.length>5000)throw new Error('متن صدا باید بین ۱ تا ۵۰۰۰ کاراکتر باشد.');
  let url,headers,body;
  if(config.ttsProvider==='azure')({url,headers,body}=azureRequest(config,azureKey,text));
  else{
  if(!key)throw new Error('ابتدا کلید API را ذخیره کن.');
  if(!config.ttsModel||!config.ttsVoice)throw new Error('نام مدل گفتار و شناسهٔ صدای مردانه را از ارائه‌دهنده وارد کن.');
  url=config.baseUrl.replace(/\/+$/,'')+'/audio/speech';headers={Authorization:'Bearer '+key,'Content-Type':'application/json'};
  body=JSON.stringify({model:config.ttsModel,voice:config.ttsVoice,input:text,response_format:'mp3',speed:config.ttsSpeed||1});}
  const response=await fetch(url,{
    method:'POST',headers,body,
    redirect:'error',signal:AbortSignal.any([signal||new AbortController().signal,AbortSignal.timeout(60000)])
  });
  if(!response.ok)throw new Error(config.ttsProvider==='azure'?'خطای Azure Speech ('+response.status+'). تطابق کلید با Region، اعتبار و دسترسی سرویس را بررسی کن.':'تولید صدا ناموفق بود ('+response.status+'). پشتیبانی سرویس از audio/speech، مدل، صدا و اعتبار را بررسی کن.');
  const type=(response.headers.get('content-type')||'').split(';')[0];
  if(!['audio/mpeg','audio/mp3','application/octet-stream'].includes(type))throw new Error('سرویس فایل MP3 سازگار برنگرداند.');
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>16000000)throw new Error('فایل صوتی بیش از حد بزرگ است.');chunks.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});}
  if(!size)throw new Error('فایل صدا خالی است.');return Buffer.concat(chunks);
}
