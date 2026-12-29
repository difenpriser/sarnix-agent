const {transcribeTinyASR,stopTinyASR}=require('./tinyasr.cjs');
const fs=require('node:fs/promises');const os=require('node:os');const path=require('node:path');const {spawn}=require('node:child_process');
async function transcribe(root,wav,signal,engineChoice='whisper'){
  if(!Buffer.isBuffer(wav)||wav.length<44||wav.length>700000||wav.toString('ascii',0,4)!=='RIFF')throw new Error('فایل ضبط صدا معتبر نیست.');
  if(engineChoice==='tinyasr')return transcribeTinyASR(root,wav,signal);
  const model=path.join(root,'whisper','ggml-large-v3-turbo-q5_0.bin');
  try{await fs.access(model);}catch{throw new Error('مدل Whisper Turbo نصب نیست یا دانلودش کامل نشده است.');}
  const gpuFolder=path.join(root,'whisper-cuda');let gpu=true;try{await fs.access(path.join(gpuFolder,'whisper-cli.exe'));}catch{gpu=false;}
  const engine=gpu?gpuFolder:path.join(root,'whisper');
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'sarnix-stt-'));const input=path.join(folder,'speech.wav'),output=path.join(folder,'result');
  try{
    await fs.writeFile(input,wav,{mode:0o600});signal.throwIfAborted();
    await new Promise((resolve,reject)=>{
      const args=['-m',model,'-f',input,'-l','fa','-otxt','-of',output,'-nt','-t','4'];if(!gpu)args.push('-ng');
      const p=spawn(path.join(engine,'whisper-cli.exe'),args,{cwd:engine,windowsHide:true,stdio:['ignore','ignore','pipe']});let log='',timedOut=false;
      p.stderr.on('data',d=>{log=(log+d).slice(-6000);});
      const abort=()=>p.kill();signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
      const timer=setTimeout(()=>{timedOut=true;p.kill();},gpu?45000:90000);
      const clear=()=>{clearTimeout(timer);signal.removeEventListener('abort',abort);};
      p.on('error',e=>{clear();reject(e);});p.on('close',code=>{clear();
        if(signal.aborted)return reject(new Error('تشخیص صدا متوقف شد.'));
        if(timedOut)return reject(new Error('تبدیل صدا بیش از حد طول کشید؛ دوباره با یک جملهٔ کوتاه امتحان کن.'));
        if(code!==0)return reject(new Error('موتور '+(gpu?'GPU':'CPU')+' ناموفق بود ('+code+').'));
        if(gpu&&!/using CUDA0 backend/.test(log))return reject(new Error('موتور صوتی نتوانست GPU را فعال کند.'));
        resolve();
      });
    });
    return (await fs.readFile(output+'.txt','utf8')).trim();
  }finally{await fs.rm(folder,{recursive:true,force:true});}
}
module.exports={transcribe,stopTinyASR};
