import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import vm from 'node:vm';
test('recognized speech stays editable and is never submitted automatically',async()=>{
  const source=await fs.readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const fn=source.slice(source.indexOf('function voiceResult('),source.indexOf("$('voice').addEventListener",source.indexOf('function voiceResult(')));
  const input={value:''};let sent=0,stopped=0;
  const context=vm.createContext({voiceEnabled:true,speaking:false,voiceMode:'command',resumeWake:false,state:{busy:false},wakeUntil:0,$:()=>input,clearCommandTimers:()=>{},stopListening:()=>{stopped++;},voiceUi:()=>{},toast:()=>{},normalize:s=>s,submit:()=>{sent++;}});
  vm.runInContext(fn+'\nvoiceResult("موزیک ویدئو تراویس اسکات");',context);
  assert.equal(input.value,'موزیک ویدئو تراویس اسکات');assert.equal(sent,0);assert.equal(stopped,1);
});
async function wakeHarness(){
  const source=await fs.readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const parser=source.slice(source.indexOf('function wakeCommand('),source.indexOf("$('voice').addEventListener",source.indexOf('function wakeCommand(')));
  const input={value:''},starts=[],statuses=[];let sent=0;
  const context=vm.createContext({voiceEnabled:true,speaking:false,voiceLoading:true,voiceMode:'wake',resumeWake:false,state:{busy:false,config:{wakeName:'سارنیکس',wakeAliases:'سار نیکس، sarnix'}},wakeUntil:0,$:()=>input,clearCommandTimers:()=>{},stopListening:()=>{},startListening:mode=>starts.push(mode),voiceUi:text=>statuses.push(text),toast:()=>{},normalize:s=>s.toLowerCase().trim(),submit:()=>sent++});
  vm.runInContext(parser,context);return {context,input,starts,statuses,sent:()=>sent};
}
test('wake name alone starts accurate command capture rather than leaving the legacy listener active',async()=>{
  const h=await wakeHarness();vm.runInContext('voiceResult("سارنیکس");',h.context);
  assert.deepEqual(h.starts,['command']);assert.equal(h.context.voiceLoading,false);assert.equal(h.input.value,'');assert.equal(h.sent(),0);
});
test('wake name and command in the same utterance populate the review field',async()=>{
  const h=await wakeHarness();vm.runInContext('voiceResult("سارنیکس وی اس کد را باز کن");',h.context);
  assert.equal(h.input.value,'وی اس کد را باز کن');assert.deepEqual(h.starts,[]);assert.equal(h.sent(),0);
});
test('unmatched wake speech reports what was heard without accepting it as a task',async()=>{
  const h=await wakeHarness();vm.runInContext('voiceResult("سلام امروز هوا خوب است");',h.context);
  assert.equal(h.input.value,'');assert.equal(h.context.voiceLoading,false);assert.match(h.statuses.at(-1),/شنیدم: سلام امروز هوا خوب است/);assert.equal(h.sent(),0);
});
