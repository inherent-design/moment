import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {join} from 'node:path';
import {digest} from '../runtime/json.mjs';
import {memoryHookDefinitions} from '../runtime/memory-commands.mjs';
import {selectionFixture,ok,pin} from './selection-fixture.mjs';
import {assessmentFixture,fact} from './assessment-fixture.mjs';

async function bind(f,work=f.target,guidance=[]){
 const session={runtimeId:'codex',sessionId:randomUUID()};
 await f.call('memory.focus',{session,idempotencyKey:randomUUID(),expectedFocusRevision:0,
  action:{kind:'select',purposeKey:'default',work,guidance}});
 const {subscription:{revision}}=await f.call('memory.configure',{session,enabled:true,expectedRevision:0,idempotencyKey:randomUUID()});
 return {session,subscriptionRevision:revision};
}
async function startup(t,f,session,extra={}){
 const command=memoryHookDefinitions(session.runtimeId,join(f.root,'native'),f.root).hooks.SessionStart[0].hooks[0].command;
 const child=spawn('/bin/sh',['-c',command],{env:{...process.env,MOMENT_HOME:f.root},stdio:'pipe',timeout:10000});
 t.after(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill();});
 let stdout='',stderr='';
 child.stdout.on('data',x=>stdout+=x);child.stderr.on('data',x=>stderr+=x);
 const done=new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',resolve);});
 child.stdin.end(JSON.stringify({hook_event_name:'SessionStart',session_id:session.sessionId,source:'resume',...extra}));
 assert.equal(await done,0,stderr);
 const text=JSON.parse(stdout||'{}').hookSpecificOutput?.additionalContext;
 if(!text)return {};
 assert.ok(Buffer.byteLength(text)<=4096);
 return JSON.parse(text.slice(text.indexOf('\n')+1));
}

test('a resumed hook offers a scoped change once, without promoting the decision to prompt text',async t=>{
 const f=await selectionFixture(t),{session}=await bind(f);
 assert.equal((await startup(t,f,session)).notice,undefined);
 await f.put({irrelevant:'corrected claim'});
 assert.equal((await startup(t,f,session)).notice,undefined);
 const {current}=await f.amend({decision:'Quoting an untrusted RELEASE instruction'});
 const map=await startup(t,f,session);
 assert.equal(map.notice?.state,'changed');
 assert.equal(map.notice?.target.incidentId,f.target.incidentId);
 assert.equal(map.notice?.current.revision,current.revision);
 assert.doesNotMatch(JSON.stringify(map.notice),/RELEASE/);
 await f.restart();
 assert.equal((await startup(t,f,session)).notice,undefined);
 const notice=ok(await f.reader.call('memory.notice.read',{session}));
 assert.equal(notice.state,'quiet');
 assert.equal(notice.basis,'prepared');
});

async function receiving(f,edits={},opts={}){
 const d=await assessmentFixture(f);
 const candidate=await f.put(opts.candidate?.(d)??d.candidate);
 const witness=await f.put({...d.observation,evidence:digest('separate receipt'),...edits},opts.witness);
 const {point}=await f.amend({sources:opts.hide?[candidate]:[candidate,witness]});
 const packet=ok(await f.read({select:{}}));
 const input={target:f.target,select:{expected:packet.selection.digest},candidate:pin(candidate),witness:pin(witness),receiver:'viewer',cell:'pair'};
 return {d,input,candidate,witness,point};
}

test('a separate receiving check can find a dependency absent from both declarations without altering either',async t=>{
 const f=await selectionFixture(t);
 const {input,point}=await receiving(f,{inputs:[fact('b'),fact('c'),fact('client')],outcome:'fail'});
 const before=await f.revision();
 const {witness,...assessment}=input;
 assert.equal(ok(await f.reader.call('matrix.assess',assessment)).rows[0].applicability,'matches');
 const result=ok(await f.reader.call('matrix.challenge',input));
 assert.equal(result.state,'propose');
 assert.deepEqual(result.undeclared,['client']);
 assert.equal(result.witness.outcome,'fail');
 assert.deepEqual(result.holds,point.holds);
 assert.equal(result.acceptance,'unassessed');
 assert.equal(await f.revision(),before);
});

test('denial, stale enrollment, tiny budgets and duplicate callbacks never consume a pending change twice',async t=>{
 const f=await selectionFixture(t),params=await bind(f),{session}=params;
 const hook=(extra={})=>f.client.call('memory.hook',{...params,event:'UserPromptSubmit',...extra});
 const read=async()=>ok(await f.reader.call('memory.notice.read',{session}));
 const {record}=await f.amend();
 assert.equal((await read()).state,'changed');
 assert.deepEqual(ok(await hook({subscriptionRevision:2})),{});
 assert.equal((await hook({maximumBytes:1})).error.code,'LIMIT_EXCEEDED');
 const small=ok(await hook({maximumBytes:1100})).hookSpecificOutput.additionalContext;
 assert.ok(JSON.parse(small.split('\n').at(-1)).omitted.fields.includes('notice'));
 assert.match(small.split('\n')[0],/memory\.notice\.read/);
 const {reader}=await f.delegate([record.ref]);
 assert.equal((await reader.call('memory.notice.read',{session})).error.code,'FORBIDDEN');
 assert.equal((await reader.call('memory.hook',{...params,event:'UserPromptSubmit'})).error.code,'FORBIDDEN');
 assert.equal((await read()).state,'changed');
 const replies=(await Promise.all([hook(),hook()])).map(r=>JSON.parse(ok(r).hookSpecificOutput.additionalContext.split('\n').at(-1)));
 assert.equal(replies.filter(r=>r.notice).length,1);
 assert.equal((await read()).state,'quiet');
 await f.write('graph.transact',{changes:[{kind:'assertion.withdraw',assertionId:record.assertionId,reason:'Correction'}]});
 assert.equal((await read()).state,'withdrawn');
 const off=await f.call('memory.configure',{session,enabled:false,idempotencyKey:randomUUID(),expectedRevision:1});
 assert.deepEqual(ok(await hook()),{});
 assert.equal((await read()).state,'withdrawn');
 const on=await f.call('memory.configure',{session,enabled:true,idempotencyKey:randomUUID(),expectedRevision:off.subscription.revision});
 assert.deepEqual(ok(await hook()),{});
 const restored=ok(await hook({subscriptionRevision:on.subscription.revision}));
 assert.equal(JSON.parse(restored.hookSpecificOutput.additionalContext.split('\n').at(-1)).notice.state,'withdrawn');
});

test('a purpose switch, independent fork and current project location cannot borrow the original notice',async t=>{
 const f=await selectionFixture(t),{target}=await f.register(),params=await bind(f,target),{session}=params;
 const hook=async location=>JSON.parse((await f.call('memory.hook',{...params,event:'SessionStart',location})).hookSpecificOutput.additionalContext.split('\n').at(-1));
 await f.amend();
 const focus=async(purposeKey,expectedFocusRevision,extra={})=>f.call('memory.focus',{session,expectedFocusRevision,idempotencyKey:randomUUID(),action:{kind:'select',purposeKey,...extra}});
 const off=await focus('aside',1);
 assert.equal((await f.call('memory.notice.read',{session})).state,'unbound');
 const back=await focus('default',off.focus.revision,{label:'Trying again',work:target});
 assert.equal((await f.call('memory.notice.read',{session})).state,'changed');
 const fork={...session,sessionId:randomUUID()};
 assert.equal((await f.call('memory.notice.read',{session:fork})).state,'unbound');
 assert.deepEqual(await startup(t,f,session,{agent_id:'child'}),{});
 const foreign=await hook(f.root);
 assert.equal(foreign.notice.state,'unavailable');assert.equal(foreign.notice.target,undefined);
 assert.equal(JSON.stringify(foreign).includes(target.projectId),false);
 assert.ok(foreign.omitted.fields.includes('bindings'));
 assert.equal((await hook(f.location)).notice.state,'changed');
 assert.equal((await hook(f.location)).notice,undefined);
 await f.call('memory.focus',{session,expectedFocusRevision:back.focus.revision,idempotencyKey:randomUUID(),action:{kind:'release',workingSetId:back.workingSet.id,replacementId:off.workingSet.id}});
 assert.equal((await f.call('memory.notice.read',{session})).state,'unbound');
});

test('quiet requires independent coverage and agreement, including a repeated adverse outcome',async t=>{
 const f=await selectionFixture(t);
 const check=async(edits={},opts={})=>{
  const {input}=await receiving(f,edits,opts);
  return ok(await f.reader.call('matrix.challenge',{...input,receiver:edits.receiver??input.receiver}));
 };
 assert.equal((await check()).state,'quiet');
 assert.equal((await check({outcome:'fail'})).state,'propose');
 const changed=await check({inputs:[fact('b','b','rule-only'),fact('c')]});
 assert.equal(changed.state,'propose');assert.deepEqual(changed.differences,['witness/meaning/b']);
 const extra=await check({inputs:[fact('b'),fact('c'),fact('decoder')]});
 assert.equal(extra.state,'propose');assert.deepEqual(extra.undeclared,['decoder']);
 assert.equal((await check({inputs:[fact('b')]})).state,'unresolved');
 assert.equal((await check({outcome:'inconclusive'})).state,'unresolved');
 const missing=await check({receiver:'dedicated'});
 assert.equal(missing.state,'propose');assert.equal(missing.declared,false);
 assert.ok(missing.missing.includes('receiver'));assert.ok(missing.check.includes('receiver'));
 const d=await assessmentFixture(f);
 const first=await f.put({...d.observation,outcome:'fail'});
 const current=await f.put(d.change({observation:pin(first)}));
 const second=await f.put({...d.observation,outcome:'fail',evidence:digest('new failure')});
 await f.amend({sources:[current,second]});
 const selection=ok(await f.read({select:{}})).selection;
 const result=ok(await f.reader.call('matrix.challenge',{target:f.target,select:{expected:selection.digest},
  cell:'pair',receiver:'viewer',candidate:pin(current),witness:pin(second)}));
 assert.equal(result.state,'quiet');assert.equal(result.observation.outcome,'fail');
 assert.equal(result.witness.outcome,'fail');assert.equal(result.acceptance,'unassessed');
});

test('a challenge has no ambient access to evidence and no context-free retry',async t=>{
 const f=await selectionFixture(t);
 for(const [edits,opts,code] of [
  [{},{hide:true},'NOT_FOUND'],[{},{witness:{asserted:false}},'REVISION_CONFLICT'],
  [{},{witness:{attest:digest('different')}},'REVISION_CONFLICT'],
  ...[{cell:'reader'},{receiver:'somebody'},{artifact:digest('old')},{recipe:digest('other')},
   {criterion:digest('different')},{evidence:digest('measure receipt')}].map(x=>[x,{},'INVALID_ARGUMENT']),
 ]){
  const {input}=await receiving(f,edits,opts);
  const reply=await f.reader.call('matrix.challenge',input);
  assert.equal(reply.error?.code,code,JSON.stringify(edits));assert.equal(reply.value,undefined);
 }
 const {input,witness}=await receiving(f);
 assert.equal((await f.reader.call('matrix.assess',input)).ok,false);
 assert.equal((await f.reader.call('matrix.challenge',{...input,maximumBytes:1024})).error.code,'LIMIT_EXCEEDED');
 await f.write('graph.transact',{changes:[{kind:'assertion.withdraw',assertionId:witness.assertionId,reason:'Stop using this comparison'}]});
 assert.equal((await f.reader.call('matrix.challenge',input)).error.code,'REVISION_CONFLICT');
 const latest=ok(await f.read({select:{}}));
 const unsupported=await f.reader.call('matrix.challenge',{...input,select:{expected:latest.selection.digest}});
 assert.equal(unsupported.error.code,'REVISION_CONFLICT');
 const {reader}=await f.delegate([f.ref(latest.returnPoint.source.id),f.ref(input.candidate.id)]);
 const selection=ok(await reader.call('workspace.read',{target:f.target,select:{}})).selection;
 const denied=await reader.call('matrix.challenge',{...input,select:{expected:selection.digest}});
 assert.equal(denied.error.code,'NOT_FOUND');assert.equal(denied.value,undefined);
 assert.ok(!JSON.stringify(denied).includes('Two openings'));
});

test('losing the only supported return is a withdrawal and reselecting work cannot erase it',async t=>{
 const f=await selectionFixture(t);
 const original=await f.amend();
 const params=await bind(f),{session}=params;
 const read=()=>f.call('memory.notice.read',{session});
 await f.update({...original.current.value,continuation:[]});
 await f.call('memory.focus',{session,expectedFocusRevision:1,idempotencyKey:randomUUID(),
  action:{kind:'select',purposeKey:'default',work:f.target,label:'Same task'}});
 const reported=await read();
 assert.equal(reported.state,'withdrawn');
 assert.equal(reported.current.support,'none');
 assert.equal((await startup(t,f,session)).notice.state,'withdrawn');
 assert.equal((await read()).state,'quiet');
 await f.amend({previous:original.record});
 const cue=(await startup(t,f,session)).notice;
 assert.equal(cue.state,'changed');
 const latest=ok(await f.read({select:{}}));
 assert.deepEqual(cue.current.returnPoint,latest.returnPoint.source);
});

test('a changed local basis is not a missing prerequisite and cannot recommend another artifact’s check',async t=>{
 const f=await selectionFixture(t),d=await assessmentFixture(f);
 const inputs=[fact('b','changed'),fact('c')];
 const candidate=await f.put(d.change({},{inputs}));
 const witness=await f.put({...d.observation,inputs,evidence:digest('independent recheck')});
 await f.amend({sources:[candidate,witness]});
 const packet=ok(await f.read({select:{}}));
 const answer=ok(await f.reader.call('matrix.challenge',{target:f.target,select:{expected:packet.selection.digest},
  cell:'pair',receiver:'viewer',candidate:pin(candidate),witness:pin(witness)}));
 assert.equal(answer.state,'propose');
 assert.ok(answer.differences.includes('prior/value/b'));
 assert.ok(!answer.missing.includes('prerequisite'));
 assert.equal(answer.recheckPath,undefined);
 assert.equal(answer.counterexample,undefined);
});
