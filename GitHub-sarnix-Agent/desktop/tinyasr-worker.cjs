const fs=require('node:fs');const path=require('node:path');const zlib=require('node:zlib');const {parentPort,workerData}=require('node:worker_threads');
let x,model;
function memory(){return new Uint8Array(x.memory.buffer);}
function str(p){if(!p)return '';let end=p;const m=memory();while(end<m.length&&m[end])end++;return Buffer.from(m.slice(p,end)).toString('utf8');}
function put(b){const p=x.tinyasr_alloc(b.length);memory().set(b,p);return [p,b.length];}
function free(b){x.tinyasr_dealloc(...b);}
try{
 const dir=path.join(workerData.root,'tinyasr');
 x=new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(path.join(dir,'tinyasr.wasm'))),{env:{now:()=>performance.now()/1000}}).exports;
 const a=put(zlib.gunzipSync(fs.readFileSync(path.join(dir,'fa.tzf.gz')))),v=put(zlib.gunzipSync(fs.readFileSync(path.join(dir,'silero_vad.onnx.gz')))),err=x.tinyasr_alloc(512);memory()[err]=0;
 model=x.tinyasr_load(a[0],a[1],v[0],v[1],err,512);const error=str(err);free(a);free(v);x.tinyasr_dealloc(err,512);if(!model)throw Error(error||'TinyASR model load failed');
 parentPort.postMessage({type:'ready',wasmMemoryBytes:x.memory.buffer.byteLength});
 parentPort.on('message',message=>{
  let file=0;
  try{
   const wav=Buffer.from(message.wav);if(wav.length<44||wav.toString('ascii',0,4)!=='RIFF'||wav.readUInt16LE(20)!==1||wav.readUInt16LE(22)!==1||wav.readUInt32LE(24)!==16000||wav.readUInt16LE(34)!==16)throw Error('TinyASR requires mono 16kHz PCM16 WAV');
   let dataOffset=0,dataLength=0;
   for(let p=12;p+8<=wav.length;){const n=wav.readUInt32LE(p+4);if(wav.toString('ascii',p,p+4)==='data'){dataOffset=p+8;dataLength=n;break;}p+=8+n+(n%2);}
   if(!dataOffset||dataOffset+dataLength>wav.length||dataLength%2)throw Error('Invalid WAV data');
   const lang=put(Buffer.from('fa\0')),err=x.tinyasr_alloc(512);memory()[err]=0;
   file=x.tinyasr_file_new(model,lang[0],4,err,512);const error=str(err);free(lang);x.tinyasr_dealloc(err,512);if(!file)throw Error(error||'TinyASR recognition failed');
   const words=[];const drain=()=>{let p;while((p=x.tinyasr_file_next(file))){const batch=JSON.parse(str(p));words.push(...batch);}};
   for(let offset=0;offset<dataLength/2;offset+=80000){const n=Math.min(80000,dataLength/2-offset),p=x.tinyasr_alloc(n*4);try{const samples=new Float32Array(x.memory.buffer,p,n);for(let i=0;i<n;i++)samples[i]=wav.readInt16LE(dataOffset+(offset+i)*2)/32768;x.tinyasr_file_push(file,p,n);drain();}finally{x.tinyasr_dealloc(p,n*4);}}
   x.tinyasr_file_finish(file);drain();
   let text='';for(const word of words){if(typeof word.text!=='string')continue;text+=(text&&!word.join?' ':'')+word.text;}
   parentPort.postMessage({id:message.id,text:text.trim(),wasmMemoryBytes:x.memory.buffer.byteLength});
  }catch(e){parentPort.postMessage({id:message.id,error:e.message});}
  finally{if(file)x.tinyasr_file_free(file);}
 });
}catch(e){parentPort.postMessage({type:'error',error:e.message});}
