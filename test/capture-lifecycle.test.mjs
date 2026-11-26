import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync,existsSync,realpathSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setup,incident} from './helpers.mjs';
import {publishCapture,captureRead,captureDirectory,captureLock,captureFrontier,captureTreeDigest} from '../runtime/captures.mjs';
import {planCaptureLifecycle,applyCaptureLifecycle,planCaptureRecovery} from '../runtime/capture-lifecycle.mjs';
import {nativeCapture} from '../runtime/capture-maintenance.mjs';
import {canonical,digest,bytesDigest,DomainError} from '../runtime/json.mjs';

async function fixture(t,guarantee='exact',change=()=>{}){
 const f=setup(t),root=realpathSync(f.directory),created=f.write('incident.create',{id:randomUUID(),incident});assert.equal(created.ok,true);
 const target={systemId:f.systemId,contextId:f.contextId,incidentId:created.value.ref.id},dir=join(root,'incidents',target.incidentId,'captures');mkdirSync(dir,{recursive:true,mode:0o700});
 const bytes=Buffer.alloc(16384,59);for(const name of ['survivor','retire'])writeFileSync(join(dir,name+'.jar'),bytes);
 const domain=async(method,input)=>{const result=f.call(method,input);if(!result.ok)throw Object.assign(new DomainError(result.error.code,result.error.message,result.error.retry),{details:result.error.details});return method==='system.describe'?{...result.value,principalId:f.ownerId}:result.value;};
 const manifest={formatVersion:1,id:randomUUID(),target,generation:1,run:{id:'native-lifecycle-fixture',category:'test-inputs',state:'completed',current:false,order:1,pins:[],dependencies:[]},provenance:{dirtyInputDigests:[],tools:[],commands:[],environment:[],outcomes:[],limitations:[]},claims:[],payloads:['survivor','retire'].map(id=>({id,path:'captures/'+id+'.jar',bytes:bytes.length,digest:bytesDigest(bytes),kind:'archive',availability:{kind:'present'},pins:[],dependencies:[],requiredBy:[]})),continuation:{summary:'Owned finite lifecycle integration fixture',unresolved:[]},evidence:{sources:[],method:'Owned fixture',artifactDigests:[]}};
 change(manifest);
 const first=await publishCapture(root,{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest},domain),evidence={sources:[first.record],method:'Explicit owned fixture preservation and reader release; no production authority.',artifactDigests:[first.digest]};
 assert.equal(f.write('incident.update',{incidentId:target.incidentId,incident:{...incident,status:'completed'},evidence}).ok,true);
 const policyFile=join(root,'policy.json'),custodyFile=join(root,'custody.json'),policy={formatVersion:1,id:randomUUID(),revision:1,enabled:true,effects:['retire','materialize'],scope:[target],kinds:['archive'],maximumFiles:4,maximumBytes:65536,authority:evidence,retention:[{target,manifestDigest:first.digest,payloads:[{id:'retire',guarantee,lossAcknowledged:guarantee==='meaning',limitations:['Exact local reference, or explicitly acknowledged loss of raw replay.'],evidence}],claims:[]}]},custody={formatVersion:1,id:randomUUID(),revision:1,policyDigest:'',scope:[target],ownerPid:process.pid,participants:['Only owned isolated fixture'],confirmed:true,unknownWriters:[],exclusions:[],evidence,consumers:{complete:true,readers:[]}};
 const save=()=>{writeFileSync(policyFile,canonical(policy),{mode:0o600});custody.policyDigest=bytesDigest(readFileSync(policyFile));writeFileSync(custodyFile,canonical(custody),{mode:0o600});};save();
 const request={formatVersion:2,id:randomUUID(),operation:'retire',target,manifestDigest:first.digest,policyFile,custodyFile,selections:[{targetId:'retire',...(guarantee==='exact'?{sourceId:'survivor'}:{})}]};
 return {...f,root,target,dir,bytes,manifest,first,evidence,domain,policy,custody,save,request};
}
const native={skip:process.platform!=='darwin'};

test('controller retires exact redundant bytes, publishes discoverable restoration, and materializes through actual readers',native,async t=>{
 const f=await fixture(t),plan=await planCaptureLifecycle(f.root,f.request,f.domain);assert.equal(plan.items.length,1,JSON.stringify(plan.deferred));assert.equal(existsSync(join(f.dir,'retire.jar')),true);
 const result=await applyCaptureLifecycle(f.root,plan,f.domain);assert.equal(result.state,'complete');assert.equal(result.logicalBytesRemoved,f.bytes.length);assert.equal(result.effects[0].proof.restored.sha256,bytesDigest(f.bytes).slice(7));assert.equal(existsSync(join(f.dir,'retire.jar')),false);assert.equal(existsSync(join(captureDirectory(f.root,f.target),'scope.lock')),false);
 let current=await captureRead(f.root,{target:f.target,maximumBytes:65536},f.domain);assert.equal(current.generation,2);assert.equal(current.manifest.formatVersion,2);assert.equal(current.payloads.find(item=>item.id==='retire').observation,'materialization-required');assert.equal(current.manifest.payloads[1].availability.kind,'referenced');assert.deepEqual(current.manifest.payloads[1].dependencies,[]);assert.ok((await captureFrontier(current.manifest,f.domain)).payloads.find(payload=>payload.id==='retire').dependencies.includes('survivor'));
 const proofRef=current.manifest.payloads[1].availability.verifiedEvidence[0],actual=await f.domain('graph.query',{contextId:f.contextId,selector:{ids:[proofRef.id],assertionStatus:'asserted'},limit:1});assert.equal(actual.items[0].record.value.value.planDigest,digest(plan));
 const restore=await planCaptureLifecycle(f.root,{...f.request,id:randomUUID(),operation:'materialize',manifestDigest:current.manifestDigest},f.domain);assert.equal(restore.items.length,1,JSON.stringify(restore.deferred));const restored=await applyCaptureLifecycle(f.root,restore,f.domain);assert.equal(restored.state,'complete');assert.equal(restored.logicalBytesRemoved,0);assert.deepEqual(readFileSync(join(f.dir,'retire.jar')),f.bytes);
 current=await captureRead(f.root,{target:f.target,maximumBytes:65536},f.domain);assert.equal(current.generation,3);assert.equal(current.payloads[1].observation,'present-unverified');assert.deepEqual(current.manifest.payloads[1].dependencies,f.manifest.payloads[1].dependencies,'Materialization must not retain an artificial raw recovery dependency');
 writeFileSync(join(f.dir,'retire.jar'),'Later owner replacement');assert.deepEqual(await applyCaptureLifecycle(f.root,plan,f.domain,{reconcile:true}),result);assert.equal(readFileSync(join(f.dir,'retire.jar'),'utf8'),'Later owner replacement');
});

test('controller meaning loss remains explicit in the additive disposition and preserves historical bytes',native,async t=>{
 const f=await fixture(t,'meaning'),plan=await planCaptureLifecycle(f.root,f.request,f.domain);assert.equal(plan.items.length,1,JSON.stringify(plan.deferred));const result=await applyCaptureLifecycle(f.root,plan,f.domain);assert.equal(result.state,'complete');assert.equal(result.effects[0].proof,null);
 const current=await captureRead(f.root,{target:f.target,maximumBytes:65536},f.domain);assert.equal(current.manifest.payloads[1].availability.kind,'intentionally-retired');assert.equal(current.payloads[1].observation,'absent');
 const old=await f.domain('graph.query',{contextId:f.contextId,selector:{ids:[f.manifest.id],assertionStatus:'asserted'},limit:1});assert.deepEqual(old.items[0].record.value.value,f.manifest);assert.deepEqual(readFileSync(join(f.dir,'survivor.jar')),f.bytes);
});

test('paged native retirement preserves a protected child and removes only its temporary recovery edge on materialization',native,async t=>{
 const f=await fixture(t),cohort=join(f.dir,'cohort');mkdirSync(join(cohort,'worlds'),{recursive:true});const world=Buffer.from('Owned protected world marker');writeFileSync(join(cohort,'source.jar'),f.bytes);writeFileSync(join(cohort,'target.jar'),f.bytes);writeFileSync(join(cohort,'worlds/level.dat'),world);const originalWorld=statSync(join(cohort,'worlds/level.dat'),{bigint:true});
 const member=(id,path,data,kind='archive')=>({id,path:'captures/cohort/'+path,bytes:data.length,digest:bytesDigest(data),kind,availability:{kind:'present'},pins:[],dependencies:[],requiredBy:[]}),members=[member('member-source','source.jar',f.bytes),member('member-target','target.jar',f.bytes),member('protected-world','worlds/level.dat',world,'world')],pageId=randomUUID(),page={formatVersion:1,target:f.target,treeId:'cohort',root:'captures/cohort',index:0,members},tree={id:'cohort',path:'captures/cohort',bytes:members.reduce((sum,item)=>sum+item.bytes,0),digest:'',kind:'tree',availability:{kind:'members'},pins:[],dependencies:[],requiredBy:[],membership:{files:3,pages:[{index:0,digest:digest(page),record:{systemId:f.systemId,contextId:f.contextId,id:pageId}}]}};tree.digest=captureTreeDigest(tree);
 const next={...f.manifest,id:randomUUID(),formatVersion:2,generation:2,previousDigest:f.first.digest,payloads:[...f.manifest.payloads,tree]},published=await publishCapture(f.root,{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest:next,membershipPages:[{id:pageId,page}]},f.domain),evidence={sources:[published.record],method:'Owned cohort fixture; world child remains original, exact duplicate input alone may retire.',artifactDigests:[published.digest]};
 f.policy.authority=evidence;f.policy.retention=[{target:f.target,manifestDigest:published.digest,payloads:[{id:'cohort',guarantee:'exact',lossAcknowledged:false,limitations:['Only explicit regular-file selections; protected world remains original.'],evidence}],claims:[]}];f.custody.evidence=evidence;f.custody.exclusions=['captures/cohort/worlds'];f.save();
 const request={...f.request,id:randomUUID(),manifestDigest:published.digest,selections:[{sourceId:'member-source',targetId:'member-target'}]},plan=await planCaptureLifecycle(f.root,request,f.domain);assert.equal(plan.items.length,1,JSON.stringify(plan.deferred));const retired=await applyCaptureLifecycle(f.root,plan,f.domain);assert.equal(retired.state,'complete');assert.equal(existsSync(join(cohort,'target.jar')),false);assert.deepEqual(readFileSync(join(cohort,'worlds/level.dat')),world);assert.equal(statSync(join(cohort,'worlds/level.dat'),{bigint:true}).ino,originalWorld.ino);
 let packet=await captureRead(f.root,{target:f.target,membership:{payloadId:'cohort',page:0},maximumBytes:65536},f.domain);assert.equal(packet.membership.members[1].observation,'materialization-required');assert.deepEqual(packet.membership.members[1].payload.dependencies,[]);assert.equal(packet.membership.members[2].observation,'present-unverified');
 const restore=await planCaptureLifecycle(f.root,{...request,id:randomUUID(),operation:'materialize',manifestDigest:retired.publication.digest,selections:[{targetId:'member-target'}]},f.domain);assert.equal(restore.items.length,1,JSON.stringify(restore.deferred));await applyCaptureLifecycle(f.root,restore,f.domain);packet=await captureRead(f.root,{target:f.target,membership:{payloadId:'cohort',page:0},maximumBytes:65536},f.domain);assert.equal(packet.membership.members[1].observation,'present-unverified');assert.deepEqual(packet.membership.members[1].payload.dependencies,[]);assert.deepEqual(readFileSync(join(cohort,'target.jar')),f.bytes);assert.equal(statSync(join(cohort,'worlds/level.dat'),{bigint:true}).ino,originalWorld.ino);
});

test('controller refuses undeclared effect permissions and raw-only consumers before native inspection',native,async t=>{
 const f=await fixture(t);delete f.policy.effects;f.save();let calls=0;const backend=async()=>{calls++;throw Error('Unexpected native inspection');};await assert.rejects(planCaptureLifecycle(f.root,f.request,f.domain,backend),{code:'FORBIDDEN'});assert.equal(calls,0);
 f.policy.effects=['retire'];f.custody.consumers.readers=[{id:'raw-reader',payloadIds:['retire'],representation:'raw',released:true,evidence:f.evidence}];f.save();await assert.rejects(planCaptureLifecycle(f.root,f.request,f.domain,backend),{code:'FORBIDDEN'});assert.equal(calls,0);
});

test('a deferred selected dependent keeps the actual admitted set from retiring its raw support',native,async t=>{
 const f=await fixture(t,'meaning',manifest=>{manifest.payloads[0].dependencies=['retire'];});
 f.policy.retention[0].payloads.push({...f.policy.retention[0].payloads[0],id:'survivor'});f.save();
 const plan=await planCaptureLifecycle(f.root,{...f.request,selections:[{targetId:'retire'},{targetId:'survivor'}]},f.domain);assert.equal(plan.items.length,0);assert.ok(plan.deferred.some(item=>item.id==='retire'&&item.reason==='CaptureRetentionDeferDependencies'));assert.deepEqual(readFileSync(join(f.dir,'retire.jar')),f.bytes);
});

test('exact recovery does not turn required original failure evidence into an eligible native qualification',native,async t=>{
 const f=await fixture(t,'exact',manifest=>{manifest.claims=[{id:'original-failure',summary:'Required original failure fixture',outcome:'observed',sources:[],payloadIds:['retire'],limitations:[]}];});let inspections=0;
 const plan=await planCaptureLifecycle(f.root,f.request,f.domain,async()=>{inspections++;throw Error('Original support should be rejected before native qualification');});assert.equal(plan.items.length,0);assert.equal(inspections,0);assert.match(plan.deferred[0].reason,/Original.*support/);assert.deepEqual(readFileSync(join(f.dir,'retire.jar')),f.bytes);
});

test('an unrelated raw consumer remains outside the selected effect frontier',native,async t=>{
 const f=await fixture(t);f.custody.consumers.readers=[{id:'unrelated-survivor-reader',payloadIds:['survivor'],representation:'raw',released:false,evidence:f.evidence}];f.save();
 const plan=await planCaptureLifecycle(f.root,f.request,f.domain);assert.equal(plan.items.length,1,JSON.stringify(plan.deferred));const result=await applyCaptureLifecycle(f.root,plan,f.domain);assert.equal(result.state,'complete');assert.deepEqual(readFileSync(join(f.dir,'survivor.jar')),f.bytes);
});

test('nested publication requires the exact current unforgeable scope lease and keeps competing writers out',async t=>{
 const f=await fixture(t),next={...f.manifest,id:randomUUID(),generation:2,previousDigest:f.first.digest},input={contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest:next},release=captureLock(f.root,f.target,{operationDigest:digest('owned parent')});
 await assert.rejects(publishCapture(f.root,input,f.domain,{lease:{}}),{code:'IDENTITY_CONFLICT'});await assert.rejects(publishCapture(f.root,input,f.domain),{code:'IDENTITY_CONFLICT'});
 const result=await publishCapture(f.root,input,f.domain,{lease:release.lease});assert.equal(result.generation,2);assert.equal(existsSync(join(captureDirectory(f.root,f.target),'scope.lock')),true);release();await assert.rejects(publishCapture(f.root,input,f.domain,{lease:release.lease}),{code:'IDENTITY_CONFLICT'});
});

test('lost evidence acknowledgment retains discoverable custody and reconciles facts without repeating raw effects',native,async t=>{
 const f=await fixture(t),plan=await planCaptureLifecycle(f.root,f.request,f.domain);let lost=true;
 const uncertain=async(method,input)=>{const result=await f.domain(method,input);if(method==='graph.transact'&&input.changes[0].record?.schema.name==='local.capture-effect'&&lost){lost=false;throw new DomainError('OUTCOME_UNKNOWN','Owned lost evidence acknowledgment','reconcile');}return result;};
 await assert.rejects(applyCaptureLifecycle(f.root,plan,uncertain),{code:'OUTCOME_UNKNOWN'});assert.equal(existsSync(join(f.dir,'retire.jar')),false);
 const ordinary=await captureRead(f.root,{target:f.target,maximumBytes:65536},f.domain);assert.equal(Object.hasOwn(ordinary,'lifecycle'),false);
 const pending=await captureRead(f.root,{target:f.target,includeLifecycle:true,maximumBytes:65536},f.domain);assert.equal(pending.lifecycle.state,'effects-complete');assert.equal(pending.lifecycle.completedItems,1);assert.equal(pending.payloads[1].observation,'absent');assert.equal(pending.manifest.payloads[1].availability.kind,'present');
 assert.equal(existsSync(join(captureDirectory(f.root,f.target),'scope.lock')),true);const revision=f.store.read(f.contextId).context.revision;let effects=0;
 const result=await applyCaptureLifecycle(f.root,plan,f.domain,{reconcile:true,backend:async()=>{effects++;throw Error('Raw effects must not repeat');}});assert.equal(result.state,'complete');assert.equal(effects,0);assert.ok(f.store.read(f.contextId).context.revision>revision);
 assert.equal((await captureRead(f.root,{target:f.target,includeLifecycle:true},f.domain)).lifecycle,undefined);
});

test('lost successor schema acknowledgment preserves the original publication request and current parent custody',native,async t=>{
 const f=await fixture(t),plan=await planCaptureLifecycle(f.root,f.request,f.domain);let lost=true;
 const uncertain=async(method,input)=>{const result=await f.domain(method,input);if(method==='schema.publish'&&input.schema.name==='local.capture-manifest'&&input.schema.version==='2'&&lost){lost=false;throw new DomainError('OUTCOME_UNKNOWN','Owned lost successor acknowledgment','reconcile');}return result;};
 await assert.rejects(applyCaptureLifecycle(f.root,plan,uncertain),{code:'OUTCOME_UNKNOWN'});
 const pending=await captureRead(f.root,{target:f.target,includeLifecycle:true,maximumBytes:65536},f.domain);assert.equal(pending.lifecycle.state,'effects-complete');assert.equal(pending.lifecycle.completedItems,1);
 const result=await applyCaptureLifecycle(f.root,plan,f.domain,{reconcile:true});assert.equal(result.state,'complete');assert.equal((await captureRead(f.root,{target:f.target,maximumBytes:65536},f.domain)).payloads[1].observation,'materialization-required');
});

test('fresh scoped recovery resumes an unchanged quarantine after revocation without rewriting its original plan',native,async t=>{
 const f=await fixture(t),plan=await planCaptureLifecycle(f.root,f.request,f.domain),original=canonical(plan);let revoked=false;
 const backend=(operation,input,options)=>nativeCapture(operation,input,{...options,authorize:async message=>{if(message.phase==='quarantined'&&!revoked){revoked=true;const context=await f.domain('context.get',{contextId:f.contextId});assert.equal(f.write('policy.activate',{policy:context.policy,evidence:f.evidence}).ok,true);}return options.authorize(message);}});
 await assert.rejects(applyCaptureLifecycle(f.root,plan,f.domain,{backend}),{code:'REVISION_CONFLICT'});const pending=await captureRead(f.root,{target:f.target,includeLifecycle:true,maximumBytes:65536},f.domain);assert.equal(pending.lifecycle.completedItems,0);const oldJournal=readFileSync(pending.lifecycle.journalPath),originalQuarantine=JSON.parse(oldJournal).items['0'].quarantine;assert.equal(existsSync(originalQuarantine),true);assert.equal(existsSync(join(f.dir,'retire.jar')),false);
 await assert.rejects(applyCaptureLifecycle(f.root,plan,f.domain,{reconcile:true}),{code:'REVISION_CONFLICT'});
 const request={formatVersion:3,id:randomUUID(),originalPlan:plan,policyFile:f.request.policyFile,custodyFile:f.request.custodyFile};await assert.rejects(planCaptureRecovery(f.root,request,f.domain),{code:'FORBIDDEN'});
 f.policy.effects.push('recover');f.policy.revision++;f.custody.revision++;f.save();const recovery=await planCaptureRecovery(f.root,request,f.domain),result=await applyCaptureLifecycle(f.root,plan,f.domain,{reconcile:true,recovery:recovery.recovery});assert.equal(result.state,'complete');assert.equal(result.recoveryAdmissions.length,1);assert.equal(canonical(plan),original);assert.equal(existsSync(originalQuarantine),false);
 const before=join(captureDirectory(f.root,f.target),'recovery-'+digest(recovery.recovery).slice(7)+'.journal-before.json');assert.deepEqual(readFileSync(before),oldJournal);
 const state=JSON.parse(readFileSync(pending.lifecycle.controllerPath,'utf8'));assert.equal(canonical(state.plan),original);assert.equal(bytesDigest(Buffer.from(state.authorityBasis[0].policyBytes,'base64')),plan.policyDigest);assert.equal(bytesDigest(Buffer.from(state.authorityBasis.at(-1).policyBytes,'base64')),recovery.recovery.policyDigest);
});

test('same-process reconciliation cannot borrow a still-running controller while unrelated context work proceeds',native,async t=>{
 const f=await fixture(t),plan=await planCaptureLifecycle(f.root,f.request,f.domain);let proceed,started;const entered=new Promise(resolve=>{started=resolve;}),gate=new Promise(resolve=>{proceed=resolve;});
 const first=applyCaptureLifecycle(f.root,plan,f.domain,{backend:async(operation,input,options)=>{started();await gate;return nativeCapture(operation,input,options);}});await entered;
 await assert.rejects(applyCaptureLifecycle(f.root,plan,f.domain,{reconcile:true}),{code:'IDENTITY_CONFLICT'});
 const other=randomUUID();assert.equal(f.write('incident.create',{id:other,incident}).ok,true);proceed();const result=await first;assert.equal(result.state,'complete');assert.equal((await f.domain('incident.get',{contextId:f.contextId,incidentId:other})).value.purpose,incident.purpose);
});

test('retained recovery data cannot expand the target context or publish an unselected retirement',native,async t=>{
 for(const mode of ['record','publication']){
  const f=await fixture(t),plan=await planCaptureLifecycle(f.root,f.request,f.domain);let lost=true;
  const uncertain=async(method,input)=>{const result=await f.domain(method,input),selected=mode==='record'?method==='graph.transact'&&input.changes[0].record?.schema.name==='local.capture-effect':method==='schema.publish'&&input.schema.name==='local.capture-manifest'&&input.schema.version==='2';if(selected&&lost){lost=false;throw new DomainError('OUTCOME_UNKNOWN','Owned retained-data regression fixture','reconcile');}return result;};
  await assert.rejects(applyCaptureLifecycle(f.root,plan,uncertain),{code:'OUTCOME_UNKNOWN'});const pending=await captureRead(f.root,{target:f.target,includeLifecycle:true,maximumBytes:65536},f.domain),original=readFileSync(pending.lifecycle.controllerPath),state=JSON.parse(original);
  if(mode==='record')state.steps.record.request.contextId=randomUUID();else state.publication.manifest.payloads[0].availability={kind:'intentionally-retired',reason:'Unselected corruption',dispositionEvidence:[state.originalDisposition]};
  writeFileSync(pending.lifecycle.controllerPath,canonical(state));let writes=0;
  const counted=async(method,input)=>{if(['graph.transact','schema.publish'].includes(method))writes++;return f.domain(method,input);};
  await assert.rejects(applyCaptureLifecycle(f.root,plan,counted,{reconcile:true}),{code:'IDENTITY_CONFLICT'});assert.equal(writes,0);assert.deepEqual(readFileSync(join(f.dir,'survivor.jar')),f.bytes);
  writeFileSync(pending.lifecycle.controllerPath,original);assert.equal((await applyCaptureLifecycle(f.root,plan,f.domain,{reconcile:true})).state,'complete');
 }
});
