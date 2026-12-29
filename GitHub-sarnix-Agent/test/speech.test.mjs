import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {synthesize,azureRequest} from '../lib/speech.mjs';
test('Azure builds Persian neural SSML and isolates the Speech credential',()=>{
  const req=azureRequest({azureRegion:'westeurope',azureVoice:'fa-IR-FaridNeural',ttsSpeed:0.95},'azure-test','سلام <voice> & "متن"');
  assert.equal(req.url,'https://westeurope.tts.speech.microsoft.com/cognitiveservices/v1');
  assert.equal(req.headers['Ocp-Apim-Subscription-Key'],'azure-test');assert.equal(req.headers.Authorization,undefined);
  assert.match(req.body,/fa-IR-FaridNeural/);assert.match(req.body,/&lt;voice&gt; &amp; &quot;متن&quot;/);assert.match(req.body,/rate="-5%"/);
  assert.throws(()=>azureRequest({azureRegion:'example.com/path'},'x','متن'));
  assert.throws(()=>azureRequest({azureRegion:'westeurope',azureVoice:'evil"'},'x','متن'));
  assert.throws(()=>azureRequest({azureRegion:'westeurope'},'','متن'));
});
test('Azure synthesis returns MP3 without using the Cyno key',async t=>{
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url,'https://westeurope.tts.speech.microsoft.com/cognitiveservices/v1');
    assert.equal(options.headers['Ocp-Apim-Subscription-Key'],'azure-only');assert.ok(!JSON.stringify(options).includes('cyno-secret'));
    assert.equal(options.redirect,'error');return new Response(Buffer.from('ID3-azure-test'),{headers:{'Content-Type':'audio/mpeg'}});
  });
  const bytes=await synthesize({ttsProvider:'azure',azureRegion:'westeurope',azureVoice:'fa-IR-FaridNeural'},'cyno-secret','سلام',undefined,'azure-only');
  assert.equal(bytes.toString(),'ID3-azure-test');
});
test('speech sends model, voice and UTF8 text, returns audio and hides provider error bodies',async()=>{
  const server=http.createServer(async(req,res)=>{
    const chunks=[];for await(const c of req)chunks.push(c);const input=JSON.parse(Buffer.concat(chunks));
    assert.equal(req.url,'/v1/audio/speech');assert.equal(req.headers.authorization,'Bearer test');
    if(input.input==='error'){res.writeHead(401);res.end('sensitive provider body');return;}
    assert.equal(input.voice,'male-test');assert.equal(input.model,'tts-test');assert.equal(input.input,'سلام');assert.equal(input.response_format,'mp3');
    res.writeHead(200,{'Content-Type':'audio/mpeg'});res.end(Buffer.from('ID3-test-fixture'));
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const config={baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',ttsModel:'tts-test',ttsVoice:'male-test'};
  try{assert.equal((await synthesize(config,'test','سلام')).toString(),'ID3-test-fixture');await assert.rejects(synthesize(config,'test','error'),e=>e.message.includes('401')&&!e.message.includes('sensitive'));await assert.rejects(synthesize({...config,ttsVoice:''},'test','سلام'));}
  finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
});
