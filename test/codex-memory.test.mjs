import {renderMemoryInput,memoryPrompt,memoryOutputSchema} from '../runtime/session-memory.mjs';
import {test} from 'node:test';import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync,readdirSync,chmodSync,statSync,symlinkSync,unlinkSync} from 'node:fs';import {join} from 'node:path';import {tmpdir} from 'node:os';import {randomUUID} from 'node:crypto';
import {SessionMemory} from '../runtime/session-memory.mjs';import {CodexMemoryProvider,configuredMemoryProvider,readMemoryAccessSession} from '../runtime/codex-memory.mjs';import {MemoryWorker} from '../runtime/memory-worker.mjs';
import {bytesDigest,digest} from '../runtime/json.mjs';
import {openCodexTransport} from '../runtime/codex-transport.mjs';
import {spawnSync} from 'node:child_process';
import {linkSync,renameSync} from 'node:fs';
import {NativeLabor} from '../runtime/native-labor.mjs';

function fixture(t,scenario='normal') {
  const root=mkdtempSync(join(tmpdir(),'mcp-')),systemId=randomUUID(),memory=new SessionMemory(join(root,'memory.sqlite'),systemId);
  const binary=join(root,scenario==='lost-interruption'?'codex $HOME checker.mjs':'codex.mjs');writeFileSync(binary,'#!'+process.execPath+'\n'+readFileSync(new URL('./codex-memory-fixture.mjs',import.meta.url)),{mode:0o700});
  const credentialFile=join(root,'access.json'),claims=Buffer.from(JSON.stringify({exp:Math.floor(Date.now()/1000)+3600})).toString('base64url');
  writeFileSync(credentialFile,JSON.stringify({tokens:{access_token:'fixture.'+claims+'.signature',account_id:scenario,refresh_token:'UNSELECTED_REFRESH_SENTINEL'}}),{mode:0o600});
  const provider=new CodexMemoryProvider(root,{binary,credentialFile}),session={runtimeId:'native-protocol-fixture',sessionId:randomUUID()};
  const workers=[];t.after(async()=>{for(const worker of workers)await worker.close();await provider.close();try{memory.close();}catch{}rmSync(root,{recursive:true,force:true});});
  const observe=()=>memory.observe({session,deliveryId:randomUUID(),message:{text:'Maybe preserve this original wording.',authorship:'human'}});
  return {root,memory,systemId,binary,credentialFile,provider,session,observe,workers};
}
test('an account notification retires a reader even between identical anonymous observations',async t=>{
  const {root,binary}=fixture(t);
  const transport=await openCodexTransport({binary,workspace:root,env:{HOME:root,CODEX_HOME:root}});
  t.after(()=>transport.close());
  const account=()=>transport.call('account/read',{refreshToken:false});
  assert.equal((await account()).account,null);
  assert.equal(transport.lifetime.aborted,false);
  await transport.call('fixture/changeAccount',{});
  assert.equal((await account()).account,null);
  assert.equal(transport.lifetime.aborted,true);
  assert.equal(transport.failure(),undefined);
  // The transport owner may still manage its own explicit login.
  assert.equal((await transport.call('account/login/start',{type:'chatgptAuthTokens',
    accessToken:'fixture',chatgptAccountId:'normal'})).type,'chatgptAuthTokens');
  assert.equal((await account()).account.type,'chatgpt');
  assert.equal(transport.lifetime.aborted,true);
});

async function until(memory,session,predicate) {
  const deadline=performance.now()+5000;
  do {const packet=memory.read({session});if(predicate(packet))return packet;await new Promise(resolve=>setTimeout(resolve,10));}while(performance.now()<deadline);
  throw Error('Owned scripted child did not reach the expected memory state');
}
test('native adapter binds profile/model, tolerates early completion, records reported usage and cleans settled state',async t=>{
  const f=fixture(t),before=readFileSync(f.credentialFile),admitted=f.observe();
  const identity=await f.provider.ready();assert.equal(identity.model,'gpt-6-luna');const dispatch=f.memory.claim(identity),result=await f.provider.invoke(dispatch,new AbortController().signal);
  const observed=JSON.parse(readFileSync(join(f.provider.environment.CODEX_HOME,'observed-request.json'),'utf8')),sent=observed.turnStart.input[0].text;
  const originalMarker='\n\nOriginal source messages:\n',assessmentsMarker='\n\nPrevious cache assessments (reconsider against the original sources):\n';
  const projected=JSON.parse(sent.slice(sent.indexOf(originalMarker)+originalMarker.length,sent.indexOf(assessmentsMarker)));
  assert.deepEqual(projected.map(({id,authorship,origin,session,text})=>({id,authorship,origin,session,text})),dispatch.request.sources.map(({id,authorship,origin,session,text})=>({id,authorship,origin,session,text})));
  assert.ok(dispatch.request.sources.every(source=>source.digest),'Frozen requests retain the exact source identity omitted only from model presentation');
  const recorded=JSON.parse(readFileSync(join(f.root,'runtime/session-memory-native/jobs',dispatch.id+'.json'),'utf8'));
  assert.equal(recorded.nativePromptDigest,bytesDigest(sent));assert.equal(recorded.baseInstructionsDigest,bytesDigest(observed.threadStart.baseInstructions));assert.equal(recorded.developerInstructionsDigest,bytesDigest(observed.threadStart.developerInstructions));
  assert.equal(result.output.explanation,'Scripted fixture assessment.');assert.equal(recorded.profileVersion,6);assert.equal(result.output.entries[0].sourceId,admitted.sourceIds[0]);assert.equal(result.output.entries[0].generality,undefined);assert.equal(result.usage.cachedInputTokens,0);
  const receipt=f.memory.finish(dispatch.id,result.output,result.usage);await f.provider.settled(receipt);
  assert.equal(receipt.promptVersion,'6');assert.equal(receipt.explanation,result.output.explanation);assert.equal(f.memory.read({session:f.session}).lastAssessment.explanation,result.output.explanation);
  assert.equal(f.memory.read({session:f.session}).cacheRevision,1);assert.deepEqual(readFileSync(f.credentialFile),before);
  assert.deepEqual(readdirSync(join(f.root,'runtime/session-memory-native')).filter(name=>name.startsWith('instance-')),[]);
  const journal=JSON.parse(readFileSync(join(f.root,'runtime/session-memory-native/jobs',dispatch.id+'.json'),'utf8'));assert.equal(journal.state,'committed');assert.equal(journal.output,undefined);assert.equal(JSON.stringify(journal).includes('UNSELECTED_REFRESH_SENTINEL'),false);
  const unchanged=fixture(t,'unchanged-output');unchanged.observe();const next=unchanged.memory.claim(await unchanged.provider.ready()),decision=await unchanged.provider.invoke(next,new AbortController().signal);
  assert.equal(decision.output.kind,'unchanged');const unchangedReceipt=unchanged.memory.finish(next.id,decision.output,decision.usage);await unchanged.provider.settled(unchangedReceipt);
  assert.equal(unchangedReceipt.status,'succeeded');assert.equal(unchangedReceipt.cacheRevision,0);assert.equal(unchanged.memory.read({session:unchanged.session}).lastAssessment.explanation,decision.output.explanation);
});
test('compatible native behavior is accepted independently of older or future release labels',async t=>{
  for(const version of ['0.167.2','0.170.0','0.999.0-dev']) {
    const f=fixture(t);writeFileSync(f.binary,readFileSync(f.binary,'utf8').replace('codex-cli 0.169.0','codex-cli '+version),{mode:0o700});
    f.observe();const identity=await f.provider.ready(),dispatch=f.memory.claim(identity),result=await f.provider.invoke(dispatch,new AbortController().signal);
    const journal=JSON.parse(readFileSync(join(f.root,'runtime/session-memory-native/jobs',dispatch.id+'.json'),'utf8'));
    assert.equal(journal.nativeVersion,'codex-cli '+version);assert.equal(result.output.kind,'replace');
    await f.provider.settled(f.memory.finish(dispatch.id,result.output,result.usage));
  }
});
test('native selection distinguishes original cache units from referenced exchanges and bounds distinct candidates',async t=>{
  const f=fixture(t);
  const old=f.memory.observe({session:f.session,deliveryId:randomUUID(),message:{text:'Use a stepped, banded pass for the deferred simplification intent.',authorship:'human'},exchange:[{text:'A previous release was completed.',authorship:'assistant'}]});
  const initial=f.memory.claim({id:'fixture',model:'scripted'});f.memory.finish(initial.id,{kind:'replace',entries:[{sourceId:old.sourceIds[0],weight:0.9,note:'Constraint applies to the deferred simplification intent.'}],explanation:'Retain the scoped original.'});
  const incoming=f.memory.observe({session:f.session,deliveryId:randomUUID(),message:{text:'Summarize that intent; keep its work deferred.',authorship:'human'},exchange:[{text:'No GUI activity is planned here.',authorship:'assistant'}]});
  const dispatch=f.memory.claim(await f.provider.ready()),result=await f.provider.invoke(dispatch,new AbortController().signal);
  const observed=JSON.parse(readFileSync(join(f.provider.environment.CODEX_HOME,'observed-request.json'),'utf8'));
  assert.equal(observed.turnStart.outputSchema.properties.entries.maxItems,2);
  const sent=observed.turnStart.input[0].text,start='\n\nSession and capacity:\n',end='\n\nOriginal source messages:\n';
  const metadata=JSON.parse(sent.slice(sent.indexOf(start)+start.length,sent.indexOf(end)));
  assert.deepEqual(metadata.selectableSourceIds,[old.sourceIds[0],incoming.sourceIds[0]]);
  assert.deepEqual(new Set(metadata.contextOnlySourceIds),new Set([...old.contextIds,...incoming.contextIds]));assert.equal(metadata.maximumEntries,2);
  assert.equal(dispatch.request.sources.length,4);assert.equal(result.output.entries[0].sourceId,incoming.sourceIds[0]);
  await f.provider.settled(f.memory.finish(dispatch.id,result.output,result.usage));
});
test('missing or incompatible API fields preserve pending inputs with safe boundary diagnostics',async t=>{
  for(const scenario of ['missing-login','malformed-login','missing-thread-id','wrong-permissions']) {
    const f=fixture(t,scenario);f.observe();const worker=new MemoryWorker(f.memory,{provider:f.provider});f.workers.push(worker);worker.wake();
    const deadline=performance.now()+5000;
    while(worker.status().state!=='unavailable' && performance.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(worker.status().state,'unavailable');assert.match(worker.status().reason,/Codex 0\.169\.0: (account\/login\/start|thread\/start)/);
    assert.equal(worker.status().reason.includes('PRIVATE_UPSTREAM_SENTINEL'),false);
    const packet=f.memory.read({session:f.session});assert.equal(packet.processedThrough,0);assert.equal(packet.pending[0].status,'pending');assert.equal(f.memory.active(),undefined);
  }
});
test('an incompatible turn acknowledgment retains unknown work and its diagnostic without replay',async t=>{
  const f=fixture(t,'malformed-turn');f.observe();const worker=new MemoryWorker(f.memory,{provider:f.provider});f.workers.push(worker);worker.wake();
  const packet=await until(f.memory,f.session,value=>value.pending[0]?.status==='unknown');
  await worker.running;await new Promise(setImmediate);await worker.running;
  assert.equal(packet.processedThrough,0);assert.match(f.memory.active().detail,/turn\/start/);assert.equal(worker.status().state,'unknown');assert.match(worker.status().reason,/turn\/start/);
  assert.equal(readdirSync(join(f.root,'runtime/session-memory-native/jobs')).length,1);
});
test('observed native failure and malformed output become explicit failed gaps, preserving the prior cache',async t=>{
  for(const scenario of ['failed-turn','invalid-output','duplicate-output','invalid-unicode-output']) {
    const f=fixture(t,scenario);f.observe();const worker=new MemoryWorker(f.memory,{provider:f.provider});f.workers.push(worker);worker.wake();
    const packet=await until(f.memory,f.session,value=>value.processedThrough===1);assert.equal(packet.entries.length,0);assert.equal(packet.gapCount,1);assert.equal(packet.gaps[0].error.code,scenario==='failed-turn'?'NATIVE_TURN_FAILED':'OUTPUT_INVALID');
  }
});
test('domain-rejected native output stays private and attributable for diagnosis while the valid cache is preserved',async t=>{
  const f=fixture(t,'rejected-output');f.observe();const worker=new MemoryWorker(f.memory,{provider:f.provider});f.workers.push(worker);worker.wake();
  const packet=await until(f.memory,f.session,value=>value.processedThrough===1);assert.equal(packet.entries.length,0);assert.equal(packet.gaps[0].error.code,'INVALID_ARGUMENT');
  const jobs=join(f.root,'runtime/session-memory-native/jobs');let job;
  const deadline=performance.now()+5000;do{const names=readdirSync(jobs);job=names.length?JSON.parse(readFileSync(join(jobs,names[0]),'utf8')):undefined;if(job?.receiptStatus==='failed')break;await new Promise(resolve=>setTimeout(resolve,10));}while(performance.now()<deadline);
  assert.equal(job.receiptStatus,'failed');assert.equal(job.validationError.code,'INVALID_ARGUMENT');
  assert.equal(job.output,undefined);assert.equal(job.rawOutput,undefined);
  const trace=f.memory.readAssessments({session:f.session,assessmentId:job.assessmentId,maximumBytes:262144}).assessment;
  assert.equal(trace.outcome.output.entries.length,6);assert.equal(JSON.parse(trace.rawOutput).entries.length,6);assert.equal(trace.outcome.receipt.status,'failed');
});
test('pre-turn refusal remains pending without retry, while lost turn acknowledgment retains unknown dispatch',async t=>{
  for(const scenario of ['refuse-thread','lose-turn']) {
    const f=fixture(t,scenario);f.observe();const worker=new MemoryWorker(f.memory,{provider:f.provider});f.workers.push(worker);worker.wake();
    const deadline=performance.now()+5000;while(!['unavailable','unknown'].includes(worker.status().state) && performance.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10));
    const packet=f.memory.read({session:f.session});assert.equal(packet.processedThrough,0);assert.equal(packet.pending[0].status,scenario==='refuse-thread'?'pending':'unknown');
    if(scenario==='lose-turn') assert.equal(f.memory.active().status,'unknown');else assert.equal(f.memory.active(),undefined);
  }
});
test('a durably observed native result recovers without another model turn and altered journals are refused',async t=>{
  const f=fixture(t);f.observe();const dispatch=f.memory.claim(await f.provider.ready());
  await f.provider.invoke(dispatch,new AbortController().signal);f.memory.unknown(dispatch.id,'Fixture interruption after native result publication.');await f.provider.close();
  const provider=new CodexMemoryProvider(f.root,{binary:f.binary,credentialFile:f.credentialFile});t.after(()=>provider.close());
  const priorPath=join(f.root,'runtime/session-memory-native/jobs',dispatch.id+'.json'),prior=JSON.parse(readFileSync(priorPath,'utf8'));prior.nativeVersion='codex-cli 0.150.0';writeFileSync(priorPath,JSON.stringify(prior),{mode:0o600});
  const recovery=provider.recover(dispatch);assert.equal(recovery.kind,'observed');const receipt=f.memory.reconcile(dispatch.id,recovery);assert.equal(receipt.status,'succeeded');await provider.settled(receipt);
  assert.equal(readdirSync(join(f.root,'runtime/session-memory-native')).filter(name=>name.startsWith('instance-')).length,0);
  const path=join(f.root,'runtime/session-memory-native/jobs',dispatch.id+'.json'),journal=JSON.parse(readFileSync(path,'utf8'));
  journal.profileVersion=3;writeFileSync(path,JSON.stringify(journal),{mode:0o600});assert.throws(()=>provider.recover(dispatch),{code:'UNSUPPORTED_VERSION'});
  journal.profileVersion=6;journal.inputDigest='sha256:'+'0'.repeat(64);writeFileSync(path,JSON.stringify(journal),{mode:0o600});
  assert.throws(()=>provider.recover(dispatch),{code:'IDENTITY_CONFLICT'});
});

test('observed interruption and completed output with a lost acknowledgment reconcile without another inference',async t=>{
  for(const scenario of ['interrupted-turn','lose-ack-completed']){
    const f=fixture(t,scenario);f.observe();const worker=new MemoryWorker(f.memory,{provider:f.provider});f.workers.push(worker);worker.wake();
    await until(f.memory,f.session,packet=>packet.processedThrough===1||packet.pending[0]?.status==='unknown');
    await worker.running;await new Promise(setImmediate);await worker.running;
    const packet=f.memory.read({session:f.session});assert.equal(packet.processedThrough,1);assert.equal(f.memory.active(),undefined);
    assert.equal(packet.gapCount,scenario==='interrupted-turn'?1:0);if(scenario==='interrupted-turn')assert.equal(packet.gaps[0].status,'cancelled');else assert.equal(packet.sources[0].text,'Maybe preserve this original wording.');
  }
});
test('a lost interruption receipt recovers only from the exact stopped owned rollout, without another inference',async t=>{
  const f=fixture(t);f.observe();const dispatch=f.memory.claim(await f.provider.ready());
  await f.provider.invoke(dispatch,new AbortController().signal);await f.provider.close();
  const path=f.provider.jobPath(dispatch.id),job=JSON.parse(readFileSync(path,'utf8'));
  job.state='completion-unknown';for(const key of ['terminalTurn','rawOutput','output','outputDigest','nativeOutputDigest'])delete job[key];
  const saveJob=()=>writeFileSync(path,JSON.stringify(job),{mode:0o600});saveJob();
  f.memory.unknown(dispatch.id,'Lost terminal notification.');
  const directory=join(job.instance,'state/sessions/2026/12/11');mkdirSync(directory,{recursive:true,mode:0o700});
  const rollout=join(directory,'rollout-fixture-'+job.threadId+'.jsonl');
  const frames=[{type:'session_meta',payload:{id:job.threadId,cli_version:'0.169.0'}},{type:'event_msg',payload:{type:'task_started',turn_id:job.turnId}},{type:'event_msg',payload:{type:'turn_aborted',turn_id:job.turnId,reason:'interrupted'}}];
  const writeFrames=(value=frames)=>writeFileSync(rollout,value.map(x=>JSON.stringify(x)).join('\n')+'\n',{mode:0o600});writeFrames();
  const provider=new CodexMemoryProvider(f.root,{binary:f.binary,credentialFile:f.credentialFile});t.after(()=>provider.close());
  const originalPID=job.pid;
  for(const bad of ['other-session','conflicting-session','other-version','other-turn','other-root-turn','no-start','completed','duplicate-terminal','truncated','oversize','symlink','public','live-process','wrong-marker','entry-bound']) {
    writeFrames();job.pid=originalPID;saveJob();
    const marker=join(job.instance,'state/profile.json'),markerBytes=readFileSync(marker);
    if(bad==='other-session')writeFrames([{...frames[0],payload:{id:'other-thread',cli_version:'0.169.0'}},...frames.slice(1)]);
    if(bad==='conflicting-session')writeFrames([{...frames[0],payload:{...frames[0].payload,session_id:'other-thread'}},...frames.slice(1)]);
    if(bad==='other-version')writeFrames([{...frames[0],payload:{...frames[0].payload,cli_version:'0.170.0'}},...frames.slice(1)]);
    if(bad==='other-turn')writeFrames([frames[0],frames[1],{type:'event_msg',payload:{type:'turn_aborted',turn_id:'other-turn',reason:'interrupted'}}]);
    if(bad==='other-root-turn')writeFrames([frames[0],frames[1],{...frames[2],payload:{...frames[2].payload,root_turn_id:'other-turn'}}]);
    if(bad==='no-start')writeFrames([frames[0],frames[2]]);
    if(bad==='completed')writeFrames([...frames,{type:'event_msg',payload:{type:'task_complete',turn_id:job.turnId}}]);
    if(bad==='duplicate-terminal')writeFrames([...frames,frames[2]]);
    if(bad==='truncated')writeFileSync(rollout,JSON.stringify(frames[0]));
    if(bad==='oversize')writeFileSync(rollout,' '.repeat(1048577));
    if(bad==='public')chmodSync(rollout,0o644);
    if(bad==='live-process'){job.pid=process.pid;saveJob();}
    if(bad==='wrong-marker')writeFileSync(marker,JSON.stringify({kind:'moment-owned-memory-worker',dispatchId:randomUUID(),inputDigest:job.inputDigest}));
    if(bad==='symlink'){const other=rollout+'.other';writeFileSync(other,readFileSync(rollout),{mode:0o600});unlinkSync(rollout);symlinkSync(other,rollout);}
    if(bad==='entry-bound')for(let i=0;i<256;i++)writeFileSync(join(directory,'bound-'+i),'',{mode:0o600});
    assert.equal(provider.recover(dispatch),undefined,bad);
    if(bad==='entry-bound')for(let i=0;i<256;i++)unlinkSync(join(directory,'bound-'+i));
    if(bad==='symlink')unlinkSync(rollout);
    if(existsSync(rollout))chmodSync(rollout,0o600);
    writeFileSync(marker,markerBytes);
  }
  job.pid=originalPID;saveJob();writeFrames();
  const recovery=provider.recover(dispatch);assert.equal(recovery.kind,'cancelled');assert.match(recovery.evidence,/interrupted/);
  assert.equal(provider.native,undefined,'Recovery starts no Codex process');
  const receipt=f.memory.reconcile(dispatch.id,recovery);assert.equal(receipt.status,'cancelled');await provider.cancelled(dispatch);
  assert.equal(f.memory.active(),undefined);assert.equal(f.memory.read({session:f.session}).gaps[0].status,'cancelled');
  const retained=JSON.parse(readFileSync(path,'utf8'));assert.equal(retained.terminalTurn.status,'interrupted');assert.equal(retained.terminalRecovery.turnId,job.turnId);assert.equal(existsSync(job.instance),false);
});
test('a native checker creates private rollout evidence under a shared default mask',async t=>{
  const f=fixture(t,'lost-interruption');f.observe();
  const original=process.umask(0o022);
  try{
    const dispatch=f.memory.claim(await f.provider.ready());
    assert.equal(process.umask(),0o022,'The caller keeps its mask');
    await assert.rejects(f.provider.invoke(dispatch,new AbortController().signal));
    f.memory.unknown(dispatch.id,'Lost terminal notification.');
    await f.provider.close();
    const job=JSON.parse(readFileSync(f.provider.jobPath(dispatch.id),'utf8'));
    assert.equal(job.state,'completion-unknown');
    const directory=join(job.instance,'state/sessions/2026/12/11');
    const rollout=join(directory,'rollout-fixture-'+job.threadId+'.jsonl');
    assert.equal(statSync(rollout).mode&0o777,0o600);
    assert.equal(statSync(directory).mode&0o777,0o700);
    assert.equal(process.umask(),0o022,'The caller still keeps its mask');
    const provider=new CodexMemoryProvider(f.root,{binary:f.binary,credentialFile:f.credentialFile});t.after(()=>provider.close());
    const recovery=provider.recover(dispatch);
    assert.equal(recovery?.kind,'cancelled');
    assert.equal(provider.native,undefined);
    assert.equal(f.memory.reconcile(dispatch.id,recovery).status,'cancelled');await provider.cancelled(dispatch);
    assert.equal(f.memory.read({session:f.session}).gaps[0].status,'cancelled');
  }finally{process.umask(original);}
});
test('lost interrupted notifications settle as cancelled and unblock another session without replay',async t=>{
  const f=fixture(t,'lost-interruption');f.observe();const other={...f.session,sessionId:randomUUID()};
  f.memory.observe({session:other,deliveryId:randomUUID(),message:{text:'Other session remains independent.',authorship:'human'}});
  const worker=new MemoryWorker(f.memory,{provider:f.provider});f.workers.push(worker);worker.wake();
  await until(f.memory,other,packet=>packet.processedThrough===1);await worker.running;
  assert.equal(f.memory.active(),undefined);assert.equal(f.memory.read({session:f.session}).processedThrough,1);
  for(const session of [f.session,other])assert.equal(f.memory.read({session}).gaps[0].status,'cancelled');
  const jobs=readdirSync(join(f.root,'runtime/session-memory-native/jobs')).map(n=>JSON.parse(readFileSync(join(f.root,'runtime/session-memory-native/jobs',n),'utf8')));
  assert.equal(jobs.length,2,'One distinct invocation for each pending input, no old dispatch replay');
  assert.ok(jobs.every(j=>j.receiptStatus==='cancelled' && j.terminalRecovery && !j.compatibilityFailure));
});
test('a missing terminal without qualified interruption evidence stays unknown with a memory-specific diagnostic',async t=>{
  const f=fixture(t,'lost-terminal');f.observe();const worker=new MemoryWorker(f.memory,{provider:f.provider});f.workers.push(worker);worker.wake();
  await until(f.memory,f.session,packet=>packet.pending[0]?.status==='unknown');await worker.running;await new Promise(setImmediate);await worker.running;
  assert.equal(worker.status().state,'unknown');assert.match(worker.status().reason,/queued memory updates are paused/);assert.match(worker.status().reason,/normal conversation can continue/);
  assert.doesNotMatch(worker.status().reason,/Codex .*requires/);
  const active=f.memory.active(),job=JSON.parse(readFileSync(f.provider.jobPath(active.id),'utf8'));
  assert.equal(job.compatibilityFailure,undefined);assert.match(job.memoryFailure,/terminal receipt/);assert.equal(f.provider.recover(f.memory.recoveryDispatch(active)),undefined);
});
test('journal bounds refuse a new checker before native startup and preserve retained evidence',async t=>{
  const f=fixture(t);f.observe();const dispatch=f.memory.claim(await f.provider.ready()),result=await f.provider.invoke(dispatch,new AbortController().signal);
  await f.provider.settled(f.memory.finish(dispatch.id,result.output,result.usage));
  const provider=new CodexMemoryProvider(f.root,{binary:f.binary,credentialFile:f.credentialFile,maximumJournals:1});t.after(()=>provider.close());
  await assert.rejects(provider.ready(),{code:'LIMIT_EXCEEDED'});assert.equal(readdirSync(join(f.root,'runtime/session-memory-native')).filter(name=>name.startsWith('instance-')).length,0);
  assert.equal(readdirSync(join(f.root,'runtime/session-memory-native/jobs')).length,1);
});
test('private provider configuration is explicit, absent/disabled needs no credentials, and unqualified sources are refused',async t=>{
  const f=fixture(t);assert.equal(configuredMemoryProvider(f.root),undefined);
  mkdirSync(join(f.root,'runtime'),{mode:0o700});const config=join(f.root,'runtime/session-memory.json');writeFileSync(config,JSON.stringify({formatVersion:1,enabled:false}),{mode:0o600});assert.equal(configuredMemoryProvider(f.root),undefined);
  writeFileSync(config,JSON.stringify({formatVersion:1,enabled:true,provider:{kind:'untrusted-generated-code'}}),{mode:0o600});assert.ok(configuredMemoryProvider(f.root).unavailableReason);
  writeFileSync(config,JSON.stringify({formatVersion:1,enabled:true,provider:{kind:'codex',credentialFile:f.credentialFile,model:'gpt-6-luna',binary:f.binary}}),{mode:0o600});assert.ok(configuredMemoryProvider(f.root) instanceof CodexMemoryProvider);
  chmodSync(f.credentialFile,0o644);assert.throws(()=>readMemoryAccessSession(f.credentialFile),{code:'UNAUTHENTICATED'});assert.equal(existsSync(join(f.root,'runtime/session-memory-native')),false);
});

test('production labor wrapper commits exact native instructions, schema and raw output before journal cleanup',async t=>{
  const f=fixture(t),credentialsBefore=readFileSync(f.credentialFile),admission=f.observe(),labor=new NativeLabor(f.root);t.after(()=>labor.close());
  const invoke=f.provider.invoke.bind(f.provider);let actual,raw;
  f.provider.invoke=async(...args)=>{
    const result=await invoke(...args);actual=JSON.parse(readFileSync(join(f.provider.environment.CODEX_HOME,'observed-request.json'),'utf8'));raw=result.rawOutput;return result;
  };
  const worker=new MemoryWorker(f.memory,{provider:labor.provider('memory',f.provider)});f.workers.push(worker);worker.wake();
  const packet=await until(f.memory,f.session,value=>value.processedThrough===1);await worker.running;
  const trace=f.memory.readAssessments({session:f.session,assessmentId:packet.lastAssessment.dispatchId,maximumBytes:262144}).assessment;
  assert.equal(trace.nativeProfile.baseInstructions,actual.threadStart.baseInstructions);assert.equal(trace.nativeProfile.developerInstructions,actual.threadStart.developerInstructions);
  assert.deepEqual(trace.nativeSchema,actual.turnStart.outputSchema);assert.equal(trace.renderedInput,actual.turnStart.input[0].text);
  assert.equal(trace.preparation.inputDigest,bytesDigest(actual.turnStart.input[0].text));assert.equal(trace.preparation.schemaDigest,digest(actual.turnStart.outputSchema));
  assert.equal(trace.nativeProfile.parameters.permissions,actual.threadStart.permissions);assert.equal(trace.nativeProfile.parameters.model,actual.threadStart.model);
  assert.equal(trace.rawOutput,raw);assert.equal(trace.outcome.receipt.nativeOutputDigest,bytesDigest(raw));assert.equal(trace.outcome.receipt.evidenceRetained,true);
  assert.equal(trace.request.incomingSourceIds[0],admission.sourceIds[0]);assert.equal(trace.outcome.receipt.usage.modelTokens,30);
  const job=JSON.parse(readFileSync(join(f.root,'runtime/session-memory-native/jobs',trace.assessmentId+'.json'),'utf8'));
  assert.equal(job.state,'committed');assert.equal(job.rawOutput,undefined);assert.equal(job.output,undefined);assert.equal(job.assessmentId,trace.assessmentId);
  assert.equal(labor.holder,undefined);assert.deepEqual(readFileSync(f.credentialFile),credentialsBefore);
  assert.equal(readdirSync(join(f.root,'runtime/session-memory-native')).filter(x=>x.startsWith('instance-')).length,0);
});

test('profile storage refusal releases the prepared native process and labor slot without invoking a turn',async t=>{
  const f=fixture(t),labor=new NativeLabor(f.root);t.after(()=>labor.close());let invocations=0;
  const prepare=f.provider.prepare.bind(f.provider),invoke=f.provider.invoke.bind(f.provider);
  f.provider.prepare=dispatch=>{const prepared=prepare(dispatch);prepared.profile.developerInstructions='x'.repeat(1048576);return prepared;};
  f.provider.invoke=(...args)=>{invocations++;return invoke(...args);};
  f.observe();const worker=new MemoryWorker(f.memory,{provider:labor.provider('memory',f.provider)});f.workers.push(worker);worker.wake();
  const packet=await until(f.memory,f.session,()=>worker.status().state==='unavailable');await worker.running;
  assert.equal(invocations,0);assert.equal(f.memory.active(),undefined);assert.equal(packet.pending[0].status,'pending');assert.equal(packet.processedThrough,0);
  assert.equal(labor.holder,undefined);assert.equal(labor.preparing,undefined);assert.equal(f.provider.native,undefined);
  assert.equal(readdirSync(join(f.root,'runtime/session-memory-native')).filter(x=>x.startsWith('instance-')).length,0);
  assert.equal(readdirSync(join(f.root,'runtime/session-memory-native/jobs')).length,0);
});

test('encoded native evidence fits its reserved journal and invalid control output remains explicitly recoverable',async t=>{
  const f=fixture(t,'encoded-control-output');let observedBytes;
  const invoke=f.provider.invoke.bind(f.provider);f.provider.invoke=async(...args)=>{const result=await invoke(...args);observedBytes=statSync(f.provider.jobPath(args[0].id)).size;return result;};
  f.observe();const worker=new MemoryWorker(f.memory,{provider:f.provider});f.workers.push(worker);worker.wake();
  const packet=await until(f.memory,f.session,value=>value.processedThrough===1||worker.status().state==='unknown');await worker.running;
  assert.equal(packet.processedThrough,1);assert.equal(packet.gaps[0].error.code,'OUTPUT_INVALID');assert.equal(observedBytes>393216,true);assert.equal(observedBytes<=524288,true);
  const list=f.memory.readAssessments({session:f.session}),id=list.assessments[0].assessmentId,detail=f.memory.readAssessments({session:f.session,assessmentId:id,maximumBytes:262144});
  assert.equal(detail.assessment.nativeOutput.availability,'retained');assert.equal(detail.omittedParts.includes('rawOutput'),true);
  const selected=f.memory.readAssessments({session:f.session,assessmentId:id,part:'rawOutput',bodyRange:{offset:0,byteLength:1000}});
  assert.equal(selected.part.body,'\0'.repeat(1000));assert.equal(selected.part.wholeDigest,bytesDigest('\0'.repeat(65536)));assert.equal(selected.part.selectedDigest,bytesDigest('\0'.repeat(1000)));
});


test('profile5 retained completion settles after renderer upgrade without redispatching or rewriting its historical input',async t=>{
  const f=fixture(t);f.provider.assessment={...f.provider.assessment,id:'codex-memory/app-server-v2/5',version:5,render:d=>renderMemoryInput(d.request,memoryPrompt,'moment-memory-input/1')};f.observe();
  const dispatch=f.memory.claim(await f.provider.ready()),legacy=renderMemoryInput(dispatch.request,memoryPrompt,'moment-memory-input/1');
  f.memory.transaction(()=>f.memory.continuity.prepare(dispatch,{kind:'moment-memory',version:1,renderer:'moment-memory-input/1',prompt:memoryPrompt,outputSchema:memoryOutputSchema},legacy));
  const preparation=f.provider.prepare(dispatch);f.memory.prepareProfile(dispatch.id,preparation);dispatch.nativePreparation=preparation;
  await f.provider.invoke(dispatch,new AbortController().signal);await f.provider.close();
  const upgraded=new CodexMemoryProvider(f.root,{credentialFile:f.credentialFile,binary:f.binary});t.after(()=>upgraded.close());
  assert.equal(f.memory.active().nativePreparation,undefined,'Native preparation must be recovered from retained assessment evidence, not this process-local dispatch');
  assert.throws(()=>upgraded.recover(f.memory.active()),{code:'UNSUPPORTED_VERSION'});
  upgraded.ready=()=>{throw Error('Recovery must not prepare another native inference');};
  const worker=new MemoryWorker(f.memory,{provider:upgraded,recover:true});f.workers.push(worker);worker.wake();await until(f.memory,f.session,p=>p.processedThrough===1);await worker.running;assert.equal(upgraded.native,undefined);
  const detail=f.memory.readAssessments({session:f.session,assessmentId:dispatch.id,maximumBytes:262144});assert.equal(detail.assessment.renderedInput,legacy);assert.equal(detail.assessment.nativeProfile.version,5);assert.equal(detail.assessment.outcome.receipt.provider.id,'codex-memory/app-server-v2/5');
  assert.equal(JSON.parse(readFileSync(join(f.root,'runtime/session-memory-native/jobs',dispatch.id+'.json'),'utf8')).state,'committed');
});

test('one journal slot sustains repeated distinct receipts while keeping the exact committed records',async t=>{
  const f=fixture(t),labor=new NativeLabor(f.root);t.after(()=>labor.close());
  const provider=new CodexMemoryProvider(f.root,{binary:f.binary,credentialFile:f.credentialFile,maximumJournals:1});
  let calls=0;const invoke=provider.invoke.bind(provider);provider.invoke=(...args)=>{calls++;return invoke(...args);};
  const worker=new MemoryWorker(f.memory,{provider:labor.provider('memory',provider)});f.workers.push(worker);
  const previous=[];
  for(let n=1;n<=4;n++){
    f.observe();worker.wake();
    const packet=await until(f.memory,f.session,p=>p.processedThrough===n||worker.status().state==='unavailable');
    await worker.running;
    assert.equal(packet.processedThrough,n,worker.status().reason);
    assert.equal(calls,n);assert.equal(labor.holder,undefined);assert.equal(f.memory.active(),undefined);
    assert.equal(packet.gaps.length,0);assert.equal(packet.pending.length,0);
    for(const {id,bytes} of previous){
      assert.equal(existsSync(provider.jobPath(id)),false);
      assert.deepEqual(f.memory.journalHistory(id),bytes);
      const detail=f.memory.readAssessments({session:f.session,assessmentId:id,maximumBytes:262144});
      assert.equal(detail.assessment.outcome.receipt.status,'succeeded');
    }
    const id=packet.lastAssessment.dispatchId;
    previous.push({id,bytes:readFileSync(provider.jobPath(id))});
    assert.deepEqual(readdirSync(join(provider.directory,'jobs')),[id+'.json']);
  }
});

async function completed(t) {
  const f=fixture(t);f.observe();
  const worker=new MemoryWorker(f.memory,{provider:f.provider});f.workers.push(worker);worker.wake();
  const packet=await until(f.memory,f.session,p=>p.processedThrough===1);await worker.running;
  const id=packet.lastAssessment.dispatchId,path=f.provider.jobPath(id),bytes=readFileSync(path);
  const one=(overrides={})=>{
    const target=new CodexMemoryProvider(f.root,{binary:f.binary,credentialFile:f.credentialFile,maximumJournals:1,...overrides});
    t.after(()=>target.close());return target;
  };
  return {...f,id,path,bytes,job:JSON.parse(bytes),one};
}

test('journal preservation requires a committed receipt, complete assessment and unchanged exclusive file',async t=>{
  const f=await completed(t),ready=f.one(),copy=f.memory.preserveJournal.bind(f.memory);
  const blocked=async()=>{
    await assert.rejects(ready.ready(copy),{code:'LIMIT_EXCEEDED'});
    assert.equal(ready.native,undefined);assert.equal(ready.lastJournalCheck.blockedBy,'files');
    assert.equal(f.memory.journalHistory(f.id),undefined);
  };
  for(const change of [
    {state:'completion-unknown'},{state:'result-observed'},{terminalTurn:{...f.job.terminalTurn,status:'failed'}},
    {receiptStatus:'failed'},{assessmentId:randomUUID()},{turnId:'different'},{component:'guidance'},{profileVersion:3},
    {nativeVersion:'different'},{session:{...f.session,sessionId:randomUUID()}},{sequence:2},{cacheRevision:999},
    {model:'different'},{nativeOutputDigest:digest(null)},{outputDigest:digest(null)},{nativePromptDigest:digest(null)},
    {nativeSchemaDigest:digest(null)},{inputDigest:digest(null)},{usage:{}},{rawOutput:'still here'},{futureField:true}
  ]){
    const text=JSON.stringify({...f.job,...change});writeFileSync(f.path,text);await blocked();assert.equal(readFileSync(f.path,'utf8'),text);
  }
  writeFileSync(f.path,f.bytes);
  const alias=join(f.root,'also-needed');linkSync(f.path,alias);await blocked();unlinkSync(alias);
  mkdirSync(f.job.instance,{mode:0o700});await blocked();rmSync(f.job.instance,{recursive:true});
  const other={runtimeId:f.session.runtimeId,sessionId:randomUUID()};
  f.memory.observe({session:other,deliveryId:randomUUID(),message:{text:'Independent duty',authorship:'human'}});
  const active=f.memory.claim({id:'another',model:'test'});f.memory.unknown(active.id,'No authoritative result.');
  await blocked();assert.deepEqual(readFileSync(f.path),f.bytes);assert.equal(f.memory.active().id,active.id);
});

test('a different inode after durable handoff stays put, even for identical bytes',async t=>{
  const f=await completed(t),provider=f.one(),replacement=f.path+'.swap';
  await assert.rejects(provider.ready((id,bytes,unchanged)=>f.memory.preserveJournal(id,bytes,()=>{
    writeFileSync(replacement,bytes,{mode:0o600,flag:'wx'});renameSync(replacement,f.path);
    return unchanged();
  })),{code:'LIMIT_EXCEEDED'});
  assert.deepEqual(f.memory.journalHistory(f.id),f.bytes);assert.deepEqual(readFileSync(f.path),f.bytes);
  const altered=Buffer.concat([f.bytes,Buffer.from('\n')]);writeFileSync(f.path,altered);
  await assert.rejects(provider.ready(f.memory.preserveJournal.bind(f.memory)),{code:'LIMIT_EXCEEDED'});
  assert.deepEqual(f.memory.journalHistory(f.id),f.bytes);assert.deepEqual(readFileSync(f.path),altered);
});

test('storage faults and worker death on either side of the journal commit leave recoverable evidence',async t=>{
  const f=await completed(t),file=join(f.root,'memory.sqlite'),before=f.memory.retainedSettlement(f.id);
  f.memory.db.exec("CREATE TEMP TRIGGER injected BEFORE INSERT ON metadata BEGIN SELECT RAISE(ABORT,'storage failure'); END");
  await assert.rejects(f.one().ready(f.memory.preserveJournal.bind(f.memory)),/storage failure/);
  assert.deepEqual(readFileSync(f.path),f.bytes);assert.equal(f.memory.journalHistory(f.id),undefined);
  for(const worker of f.workers)await worker.close();
  f.memory.close();
  for(const mode of ['uncommitted','committed','released']){
    // Terminate the fixture process at the real SQLite commit or file boundary.
    const source=`
      import {SessionMemory} from '${new URL('../runtime/session-memory.mjs',import.meta.url).href}';
      import {reserveJournal} from '${new URL('../runtime/memory-journals.mjs',import.meta.url).href}';
      const [file,system,directory,mode]=process.argv.slice(1),m=new SessionMemory(file,system);
      if(mode==='uncommitted'){
        const transaction=m.transaction.bind(m);
        m.transaction=fn=>transaction(()=>{if(fn())process.exit(74);throw Error('handoff not attempted');});
      }
      reserveJournal(directory,{maximumJournals:1,maximumJournalBytes:16777216},524288,
        (id,bytes,unchanged)=>m.preserveJournal(id,bytes,()=>{if(mode==='committed')process.exit(75);return unchanged();}),
        result=>{if(mode==='released'&&result.transferred===1)process.exit(76);});
    `;
    const child=spawnSync(process.execPath,['--input-type=module','-e',source,file,f.systemId,f.provider.directory,mode],{timeout:10000,encoding:'utf8'});
    assert.equal(child.status,{uncommitted:74,committed:75,released:76}[mode],child.stderr);
    const reopened=new SessionMemory(file,f.systemId);
    try{
      assert.deepEqual(reopened.retainedSettlement(f.id),before);
      assert.deepEqual(reopened.journalHistory(f.id),mode==='uncommitted'?undefined:f.bytes);
      assert.equal(reopened.active(),undefined);assert.equal(reopened.read({session:f.session}).processedThrough,1);
      if(mode==='released')assert.equal(existsSync(f.path),false);else assert.deepEqual(readFileSync(f.path),f.bytes);
    }finally{reopened.close();}
  }
});

test('byte reservation distinguishes a hard ceiling from a recoverable pressure check',async t=>{
  const f=await completed(t),retain=f.memory.preserveJournal.bind(f.memory);
  for(const [maximumJournals,blockedBy] of [[1,'both'],[2,'bytes']]){
    const provider=f.one({maximumJournals,maximumJournalBytes:524287});
    await assert.rejects(provider.ready(retain),{code:'LIMIT_EXCEEDED'});
    assert.equal(provider.lastJournalCheck.blockedBy,blockedBy);assert.equal(provider.lastJournalCheck.transferred,0);
    assert.deepEqual(readFileSync(f.path),f.bytes);
  }
  const provider=f.one({maximumJournals:2,maximumJournalBytes:524288});
  await provider.ready(retain);await provider.idle();
  assert.equal(provider.lastJournalCheck.blockedBy,'none');assert.equal(provider.lastJournalCheck.transferred,1);
  assert.deepEqual(f.memory.journalHistory(f.id),f.bytes);
});

test('a runtime directory open to other users blocks preparation before journal creation',async t=>{
  const f=fixture(t),runtime=join(f.root,'runtime');
  mkdirSync(runtime,{mode:0o700});
  chmodSync(runtime,0o755);
  await assert.rejects(f.provider.ready(),{code:'IDENTITY_CONFLICT'});
  assert.equal(statSync(runtime).mode&0o777,0o755);
  assert.deepEqual(readdirSync(runtime),[]);
});

test('a redirected native directory cannot create a jobs directory in another owner',async t=>{
  const f=fixture(t),foreign=join(f.root,'foreign');
  mkdirSync(foreign,{mode:0o700});mkdirSync(join(f.root,'runtime'),{mode:0o700});
  symlinkSync(foreign,f.provider.directory);
  await assert.rejects(f.provider.ready(),{code:'IDENTITY_CONFLICT'});
  assert.deepEqual(readdirSync(foreign),[]);
});

test('an unreadable assessment basis blocks journal handoff, even with a successful receipt',async t=>{
  const f=await completed(t),m=f.memory,trace=m.continuity.manifest(f.id),basis=m.continuity.value(trace.basis);
  const association=[trace.key,basis.sourceIds[0]];
  const preserve=()=>m.preserveJournal(f.id,f.bytes,()=>true);
  assert.equal(m.db.prepare('DELETE FROM associations WHERE session_key=? AND source_id=?').run(...association).changes,1);
  assert.throws(preserve,{code:'IDENTITY_CONFLICT'});
  assert.equal(m.journalHistory(f.id),undefined);
  m.db.prepare('INSERT INTO associations VALUES (?,?)').run(...association);
  const receipt=m.receipt(f.id);
  const replace=m.db.prepare('UPDATE receipts SET value=? WHERE id=?');
  replace.run(JSON.stringify({...receipt,resultDigest:digest('changed')}),f.id);
  assert.equal(preserve(),false);assert.equal(m.journalHistory(f.id),undefined);
  replace.run(JSON.stringify(receipt),f.id);
  assert.equal(preserve(),true);assert.deepEqual(m.journalHistory(f.id),f.bytes);
  replace.run(JSON.stringify({...receipt,resultDigest:digest('changed')}),f.id);
  assert.throws(()=>m.journalHistory(f.id),{code:'IDENTITY_CONFLICT'});
  assert.equal(preserve(),false);assert.deepEqual(readFileSync(f.path),f.bytes);
  replace.run(JSON.stringify(receipt),f.id);
  assert.deepEqual(m.journalHistory(f.id),f.bytes);
});
