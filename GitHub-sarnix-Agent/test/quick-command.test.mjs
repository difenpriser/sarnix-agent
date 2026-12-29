import test from 'node:test';
import assert from 'node:assert/strict';
import {quickCommand} from '../lib/quick-command.mjs';
import {Agent} from '../lib/agent.mjs';
test('quick grammar accepts only exact supported single app-open requests',()=>{
 for(const s of ['ماشین حساب را باز کن','برنامه ماشین حساب رو باز بکن','open calculator','open the vs code app'])assert.ok(quickCommand(s),s);
 for(const s of ['ماشین حساب را باز کن و ایمیل بفرست','ماشین حساب را باز نکن','open https://example.com','برنامه ناشناس را باز کن','سلام','در چت بنویس ماشین حساب را باز کن'])assert.equal(quickCommand(s),null,s);
});
test('quick command bypasses provider but preserves deny and per-action approval',async()=>{
 let ran=0;let mode='allow';
 const tool={name:'open_target',scope:'open',run:async a=>{ran++;return {opened:a.target};}};
 const agent=new Agent({getConfig:()=>({permissions:{open:mode}}),vault:{values:{apiKey:'test'},redact:x=>x},tools:[tool]});
 await agent.start('ماشین حساب را باز کن');assert.equal(ran,1);assert.ok(agent.events.some(e=>e.type==='timing'&&e.phase==='task'));assert.ok(!agent.events.some(e=>e.phase==='model'));
 mode='deny';await agent.start('ماشین حساب را باز کن');assert.equal(ran,1);
 mode='ask';const pending=agent.start('ماشین حساب را باز کن');await new Promise(r=>setImmediate(r));assert.equal(ran,1);const approval=agent.pending()[0];assert.equal(approval.tool,'open_target');agent.approve(approval.id,false);await pending;assert.equal(ran,1);
});
