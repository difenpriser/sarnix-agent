const {Worker}=require('node:worker_threads');const path=require('node:path');
let worker=null,rootPath=null,pending=null,ready=null,rejectStartup=null;
function stopTinyASR(reason=new Error('تشخیص صدای TinyASR متوقف شد.')){const old=worker;worker=null;ready=null;rootPath=null;if(rejectStartup){const reject=rejectStartup;rejectStartup=null;reject(reason);}if(old)void old.terminate();if(pending){const p=pending;pending=null;p.reject(reason);}}
function start(root){
 if(worker&&rootPath===root)return ready;
 stopTinyASR();rootPath=root;
 ready=new Promise((resolve,reject)=>{
  rejectStartup=reject;const w=new Worker(path.join(__dirname,'tinyasr-worker.cjs'),{workerData:{root}});worker=w;
  w.on('message',m=>{if(worker!==w)return;if(m.type==='ready'){rejectStartup=null;resolve(m);}else if(m.type==='error')stopTinyASR(new Error('بارگذاری TinyASR ناموفق بود: '+m.error));else if(pending&&m.id===pending.id){const p=pending;pending=null;m.error?p.reject(new Error(m.error)):p.resolve(m.text);}});
  w.on('error',e=>{if(worker===w)stopTinyASR(e);});w.on('exit',()=>{if(worker===w)stopTinyASR(new Error('موتور TinyASR بسته شد.'));});
 });return ready;
}
async function transcribeTinyASR(root,wav,signal){
 signal.throwIfAborted();if(pending)throw Error('TinyASR مشغول است.');
 const abort=()=>stopTinyASR(new Error('تشخیص صدا متوقف شد.'));signal.addEventListener('abort',abort,{once:true});
 const timer=setTimeout(()=>stopTinyASR(new Error('TinyASR بیش از ۳۰ ثانیه طول کشید. دوباره امتحان کن.')),30000);
 try{await start(root);signal.throwIfAborted();return await new Promise((resolve,reject)=>{const id=Date.now()+':'+Math.random();pending={id,resolve,reject};worker.postMessage({id,wav});});}
 finally{clearTimeout(timer);signal.removeEventListener('abort',abort);}
}
module.exports={transcribeTinyASR,stopTinyASR};
