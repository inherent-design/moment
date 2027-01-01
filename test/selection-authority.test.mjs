import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,mkdirSync,renameSync} from 'node:fs';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {Kernel} from '../runtime/kernel.mjs';
import {selectionFixture,ok,pin,evidence} from './selection-fixture.mjs';
import {assessmentFixture} from './assessment-fixture.mjs';
import {incident} from './helpers.mjs';

test('only current, supported, unambiguous decisions can direct a selection',async t=>{
 const f=await selectionFixture(t);
 const d=await f.amend({body:{extra:'x'.repeat(18000)}});
 const {digest:expected}=ok(await f.read({select:{}})).selection;
 const request=original=>f.read({select:{expected,original},maximumBytes:32768});
 assert.equal(ok(await request(pin(f.prior))).records[0].record.digest,f.prior.digest);
 const original=pin(d.record);
 assert.equal((await f.read({select:{expected,original}})).error.code,'LIMIT_EXCEEDED');
 assert.equal(ok(await request(original)).records[0].record.digest,original.digest);
 assert.equal((await request({...original,id:randomUUID()})).error.code,'NOT_FOUND');
 assert.equal((await f.read({select:{original}})).error.code,'INVALID_ARGUMENT');
 assert.equal((await f.read({select:{expected},timeline:{question:'resume',throughRevision:1}})).error.code,'INVALID_ARGUMENT');
 await f.update({...d.current.value,purpose:'Pause to review'});
 assert.equal((await request(original)).error.code,'REVISION_CONFLICT');
 const state=async()=>ok(await f.read({select:{}})).returnPoint;
 assert.deepEqual(await state(),{state:'changed',source:original});
 await f.amend({other:[f.prior.ref]});
 assert.equal(await state(),undefined);
 await f.amend({change:{kind:'moment.return/2'}});
 assert.equal((await state()).state,'invalid');
 const disputed=await f.amend();
 await f.write('graph.transact',{changes:[{kind:'assertion.withdraw',assertionId:disputed.record.assertionId,reason:'No longer current'}]});
 assert.equal((await state()).state,'disputed');
 await f.amend({asserted:false});
 assert.equal((await state()).state,'disputed');
});

test('an attached reader must have current access to the original, independently of a valid pin',async t=>{
 const f=await selectionFixture(t),d=await assessmentFixture(f),request=await d.prepare();
 const first=ok(await f.read({select:{}})),current=first.returnPoint;
 const {reader,grant}=await f.delegate([f.ref(current.source.id),f.ref(request.candidate.id)]);
 const read=select=>reader.call('workspace.read',{target:f.target,select});
 const limited=ok(await read({})),expected=limited.selection.digest;
 const direct=ok(await f.read({select:{}}));
 assert.notEqual(direct.selection.digest,expected);
 assert.equal((await read({expected:direct.selection.digest})).error.code,'REVISION_CONFLICT');
 assert.equal((await read({expected,original:current.point.previous})).error.code,'NOT_FOUND');
 const denied=await reader.call('matrix.assess',{...request,select:{expected}});
 assert.equal(denied.error.code,'NOT_FOUND');
 assert.equal(JSON.stringify(denied).includes(d.observation.measured),false);
 await f.write('grant.revoke',{grant:grant.ref,reason:'Stop sharing'});
 assert.ok(['NOT_FOUND','FORBIDDEN','UNAUTHENTICATED'].includes((await read({expected})).error.code));
});

test('requesting an independent cell does not demand a grant for unrelated witnesses',async t=>{
 const f=await selectionFixture(t),d=await assessmentFixture(f),request=await d.prepare();
 const {returnPoint}=ok(await f.read({select:{}}));
 const ids=[returnPoint.source.id,request.candidate.id,d.stored.ref.id,d.measured.ref.id,d.active.ref.id,d.reviewed.ref.id];
 const {reader}=await f.delegate(ids.flatMap(id=>f.sources.get(id)));
 const packet=ok(await reader.call('workspace.read',{target:f.target,select:{}}));
 assert.equal(packet.returnPoint.state,'recorded');
 const select={expected:packet.selection.digest};
 const compare=opts=>reader.call('matrix.assess',{...request,select,...opts});
 const pair=ok(await compare({cell:'pair'}));
 assert.equal(pair.rows[0].observation.measured,d.observation.measured);
 assert.equal(pair.omitted.length,4);
 assert.deepEqual(pair.unexamined,['unseen']);
 for(const opts of [{},{cell:'display'},{cell:'control'}]){
  const denied=await compare(opts);
  assert.equal(denied.error.code,'NOT_FOUND');
  assert.equal(denied.value,undefined);
 }
});

for(const operation of ['matrix.assess','matrix.challenge'])test(operation+' cannot cross a decision correction or replacement checkout',async t=>{
 const f=await selectionFixture(t),d=await assessmentFixture(f);
 let request;
 if(operation==='matrix.challenge'){
  const candidate=await f.put(d.candidate),witness=await f.put({...d.observation,evidence:d.exercise.evidence});
  await f.amend({sources:[candidate,witness]});
  const packet=ok(await f.read({select:{}}));
  request={target:f.target,select:{expected:packet.selection.digest},receiver:'viewer',cell:'pair',candidate:pin(candidate),witness:pin(witness)};
 }else request=await d.prepare();
 const {contextId,incidentId}=f.target,owner=JSON.parse(readFileSync(join(f.root,'runtime/owner.json')));
 const kernelCall=Kernel.prototype.call;
 let correction,armed=false;
 t.mock.method(Kernel.prototype,'call',function(method,input,...rest){
  if(armed&&!correction&&method==='incident.get'&&input.incidentId===incidentId){
   correction=kernelCall.call(this,'incident.update',{contextId,incidentId,idempotencyKey:randomUUID(),
    expectedRevision:this.store.read(contextId).context.revision,incident:{...incident,purpose:'A newer decision'},evidence},owner.principalId);
  }
  return kernelCall.call(this,method,input,...rest);
 });
 const late=await f.reader.call(operation,request,()=>{armed=true;});
 ok(correction);
 assert.equal(late.error.code,'REVISION_CONFLICT');
 assert.equal(late.value,undefined);
 const {target,checkout}=await f.register();
 const lost=await f.reader.call('workspace.read',{target,select:{checkout}},()=>{
  renameSync(f.location,f.location+'-moved');mkdirSync(f.location);
 });
 assert.equal(lost.error.code,'IDENTITY_CONFLICT');
 assert.equal(lost.value,undefined);
});

test('a Git revision change and a different project’s only root cannot satisfy the prior checkout',async t=>{
 const f=await selectionFixture(t),{target,checkout,policy}=await f.register();
 // Registering a directory does not prevent the owner creating a repository there.
 const git=(...args)=>execFileSync('git',['-C',f.location,'-c','core.hooksPath=/dev/null','-c','user.name=Fixture','-c','user.email=test@example.invalid',...args],{stdio:'pipe'});
 git('init','--quiet','--initial-branch=main');
 const commit=()=>git('commit','--allow-empty','--no-gpg-sign','-m','fixture');
 commit();
 const first=ok(await f.read({target,select:{checkout}}));
 assert.equal(first.selection.checkout.head,git('rev-parse','HEAD').toString().trim());
 const expected=first.selection.digest;
 commit();
 assert.equal((await f.read({target,select:{checkout,expected}})).error.code,'REVISION_CONFLICT');
 const changed={...policy,revision:2,roots:policy.roots.map(root=>({...root,projectId:randomUUID()}))};
 await f.write('managed.configure',{policy:changed});
 renameSync(f.location,f.location+'-away');
 assert.equal((await f.read({target,select:{checkout}})).error.code,'FORBIDDEN');
});
