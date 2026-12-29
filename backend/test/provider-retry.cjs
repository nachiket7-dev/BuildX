const {test}=require('node:test');
const assert=require('node:assert/strict');
const {isTransientProviderFailure,providerStatus,withProviderRetry,retryAfterMs,queueRetryDelayMs,ProviderCapacityError}=require('../dist/lib/llm/providerFailure');
const {completeWithPipelineFallback,candidateModels,getLLMProvider,markModelCooldown,resetAllCooldowns}=require('../dist/lib/llm/router');

test('retries a brief provider outage without changing the request',async()=>{
 let calls=0;
 const result=await withProviderRetry(async()=>{
  calls++;
  if(calls===1)throw Object.assign(new Error('Unavailable'),{status:503});
  return 'ok';
 });
 assert.equal(result,'ok');assert.equal(calls,2);
});

test('does not retry invalid or unauthorised requests',async()=>{
 for(const status of [400,401,402,403,404]){
  let calls=0;
  await assert.rejects(withProviderRetry(async()=>{calls++;throw Object.assign(new Error('Rejected'),{status});}));
  assert.equal(calls,1);
  assert.equal(isTransientProviderFailure({status}),false);
 }
});

test('yields a long rate limit to the durable queue',async()=>{
 let calls=0;
 const error=Object.assign(new Error('Rate limited'),{status:429,headers:new Headers({'retry-after':'30'})});
 await assert.rejects(withProviderRetry(async()=>{calls++;throw error;}),/Rate limited/);
 assert.equal(calls,1);
 assert.equal(retryAfterMs(error),30_000);
 assert.equal(queueRetryDelayMs(error,1),30_000);
 assert.equal(isTransientProviderFailure(new ProviderCapacityError()),true);
});

test('aborts a pending retry before another provider call',async()=>{
 const controller=new AbortController();let calls=0;
 const pending=withProviderRetry(async()=>{calls++;throw Object.assign(new Error('Unavailable'),{status:503});},controller.signal);
 setTimeout(()=>controller.abort(new Error('Stopped')),10);
 await assert.rejects(pending,/Stopped/);
 assert.equal(calls,1);
});

test('all-rate-limited stage preserves a capacity error for the durable worker',async()=>{
 let calls=0;
 const expected=candidateModels('CODE_GENERATION').length;
 try{
  await assert.rejects(completeWithPipelineFallback('CODE_GENERATION',[{role:'user',content:'synthetic'}],undefined,undefined,()=>({complete:async()=>{
   calls++;throw Object.assign(new Error('Rate limited'),{status:429,headers:new Headers({'retry-after':'45'})});
  }})),error=>error instanceof ProviderCapacityError && error.retryAfterMs>=44_000 && error.retryAfterMs<=45_000);
  assert.equal(calls,expected);
 }finally{await resetAllCooldowns();}
});

test('all-cooling stage remains schedulable rather than failing generically',async()=>{
 let calls=0;
 for(const modelKey of candidateModels('CODE_GENERATION'))await markModelCooldown(modelKey,20_000);
 try{
  await assert.rejects(completeWithPipelineFallback('CODE_GENERATION',[{role:'user',content:'synthetic'}],undefined,undefined,()=>({complete:async()=>{calls++;return 'unexpected';}})),
   error=>error instanceof ProviderCapacityError && error.retryAfterMs>0);
  assert.equal(calls,0);
 }finally{await resetAllCooldowns();}
});

test('reads when to try again from the message when there is no header',()=>{
 const after=message=>retryAfterMs(new Error(message));
 assert.equal(after('Please retry in 13h44m5.64s.'),49_445_640);
 assert.equal(after('Please try again in 7m12.5s'),432_500);
 assert.equal(after('Rate limit reached, try again in 930ms'),930);
 assert.equal(after('Retry after 20'),20_000);
 assert.equal(after('Something else'),null);
});

const fromGoogle=async(answer,run)=>{
 const oldFetch=globalThis.fetch,oldKey=process.env.GEMINI_API_KEY;
 process.env.GEMINI_API_KEY='test-only-not-a-credential';
 globalThis.fetch=async()=>answer();
 try{await run();}finally{
  globalThis.fetch=oldFetch;
  if(oldKey===undefined)delete process.env.GEMINI_API_KEY;else process.env.GEMINI_API_KEY=oldKey;
 }
};
const question=[{role:'user',content:'synthetic'}];

test('understands Google errors, which come as a list',async()=>{
 let body=JSON.stringify([{error:{code:429,message:'Requests per day limit exceeded on Free Tier.\nPlease retry in 13h44m5.64s.',status:'RESOURCE_EXHAUSTED'}}]);
 await fromGoogle(()=>new Response(body,{status:429,headers:{'content-type':'application/json'}}),async()=>{
  const ask=()=>getLLMProvider('gemini-helium').turn(question);
  await assert.rejects(ask(),error=>error.status===429&&/per day limit/.test(error.message)&&retryAfterMs(error)===49_445_640);
  body='<html>Service in between</html>';
  await assert.rejects(ask(),error=>error.status===429);
 });
});

test('a streamed answer that breaks off says why, and thoughts are no part of an answer',async()=>{
 const event=(delta,finish_reason)=>`data: ${JSON.stringify({choices:[{index:0,delta,finish_reason}]})}\n\n`;
 const thought=content=>event({role:'assistant',content,extra_content:{google:{thought:true}}});
 const highDemand='[{\n  "error": {\n    "code": 503,\n    "message": "This model is currently experiencing high demand.",\n    "status": "UNAVAILABLE"\n  }\n}\n]';
 let body='';
 // Pieces of a stream end anywhere, also inside a line or a character.
 const pieces=()=>{const bytes=Buffer.from(body);return Array.from({length:Math.ceil(bytes.length/7)},(_,n)=>bytes.subarray(n*7,n*7+7));};
 await fromGoogle(()=>new Response(new ReadableStream({start(stream){pieces().forEach(piece=>stream.enqueue(piece));stream.close();}}),{status:200,headers:{'content-type':'text/event-stream'}}),async()=>{
  const ask=async()=>{let text='';for await(const piece of getLLMProvider('gemma-4-31b-it').stream(question))text+=piece;return text;};
  body=thought('<thought>Maybe ```css a {} ``` for "Größe"?')+thought(' No.')+event({content:'</thought>It is'})+event({content:' größer.'})+event({},'stop')+'data: [DONE]\n\n';
  assert.equal(await ask(),'It is größer.');
  for(const rest of [highDemand,`data: ${highDemand.slice(1,-1).replace(/\n/g,'')}\n\n`]){
   body=thought('<thought>Well')+event({content:'</thought>It'})+rest;
   await assert.rejects(ask(),error=>providerStatus(error)===503&&isTransientProviderFailure(error)&&/high demand/.test(error.message));
  }
  body=event({content:'It'})+'<html>Service in between</html>';
  await assert.rejects(ask(),/without a completion marker/);
 });
});

test('thoughts are no part of a whole answer either',async()=>{
 let content='<thought>Maybe {"done":false}?\n\n</thought>{"done":true}';
 await fromGoogle(()=>Response.json({choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content}}]}),async()=>{
  const ask=()=>getLLMProvider('gemma-4-31b-it').turn(question);
  const answer=await ask();
  assert.deepEqual([answer.text,answer.message.content],['{"done":true}','{"done":true}']);
  content='<thought>Only thoughts, and then nothing more';
  await assert.rejects(ask(),/no final content/);
 });
});
