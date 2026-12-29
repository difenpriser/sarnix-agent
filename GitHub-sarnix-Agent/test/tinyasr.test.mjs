import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{transcribeTinyASR,stopTinyASR}=require('../desktop/tinyasr.cjs'),{transcribe}=require('../desktop/transcribe.cjs');
const root=new URL('../../../Sarnix-Desktop/',import.meta.url);
// Assets are portable installation dependencies, not embedded test fixtures.
const installation=new URL('../../Sarnix-Desktop/',import.meta.url);
const fixture=new URL('../../../work/gpu-benchmark/fixture.wav',import.meta.url);
const installedPath=(await import('node:url')).fileURLToPath(installation);
let available=true;try{await fs.access(new URL('tinyasr/fa.tzf.gz',installation));await fs.access(fixture);}catch{available=false;}
test('TinyASR installed WASM transcribes Persian fixture and routing works without GPU',{skip:!available},async()=>{
 try{
  const wav=await fs.readFile(fixture);const text=await transcribe(installedPath,wav,new AbortController().signal,'tinyasr');assert.ok(typeof text==='string'&&text.length>0);assert.match(text,/[\u0600-\u06ff]/);
  const again=await transcribeTinyASR(installedPath,wav,new AbortController().signal);assert.equal(again,text);
  await assert.rejects(transcribeTinyASR(installedPath,Buffer.alloc(44),new AbortController().signal),/WAV/);
 }finally{stopTinyASR();}
});
test('TinyASR rejects pre-aborted input and aborts startup worker',{skip:!available},async()=>{
 const wav=await fs.readFile(fixture);const first=new AbortController();first.abort();await assert.rejects(transcribeTinyASR(installedPath,wav,first.signal));
 const controller=new AbortController();const task=transcribeTinyASR(installedPath,wav,controller.signal);controller.abort();await assert.rejects(task,/متوقف/);stopTinyASR();
});
