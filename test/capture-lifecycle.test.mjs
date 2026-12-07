import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync,existsSync,realpathSync,statSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setup,incident} from './helpers.mjs';
import {publishCapture,captureRead,captureDirectory,captureLock,captureFrontier,captureTreeDigest} from '../runtime/captures.mjs';
import {planCaptureLifecycle,applyCaptureLifecycle,planCaptureRecovery} from '../runtime/capture-lifecycle.mjs';
import {planCaptureCompaction,applyCaptureCompaction} from '../runtime/capture-compaction.mjs';
import {nativeCapture} from '../runtime/capture-maintenance.mjs';
import {snapshotCaptureWorld} from '../runtime/capture-worlds.mjs';
import {canonical,digest,bytesDigest,DomainError} from '../runtime/json.mjs';

async function fixture(t,guarantee='exact',change=()=>{},closeParent=true){
 const f=setup(t),root=realpathSync(f.directory),created=f.write('incident.create',{id:randomUUID(),incident});assert.equal(created.ok,true);
 const target={systemId:f.systemId,contextId:f.contextId,incidentId:created.value.ref.id},dir=join(root,'incidents',target.incidentId,'captures');mkdirSync(dir,{recursive:true,mode:0o700});
 const bytes=Buffer.alloc(16384,59);for(const name of ['survivor','retire'])writeFileSync(join(dir,name+'.jar'),bytes);
 const domain=async(method,input)=>{const result=f.call(method,input);if(!result.ok)throw Object.assign(new DomainError(result.error.code,result.error.message,result.error.retry),{details:result.error.details});return method==='system.describe'?{...result.value,principalId:f.ownerId}:result.value;};
 const manifest={formatVersion:1,id:randomUUID(),target,generation:1,run:{id:'native-lifecycle-fixture',category:'test-inputs',state:'completed',current:false,order:1,pins:[],dependencies:[]},provenance:{dirtyInputDigests:[],tools:[],commands:[],environment:[],outcomes:[],limitations:[]},claims:[],payloads:['survivor','retire'].map(id=>({id,path:'captures/'+id+'.jar',bytes:bytes.length,digest:bytesDigest(bytes),kind:'archive',availability:{kind:'present'},pins:[],dependencies:[],requiredBy:[]})),continuation:{summary:'Owned finite lifecycle integration fixture',unresolved:[]},evidence:{sources:[],method:'Owned fixture',artifactDigests:[]}};
 change(manifest);
 const first=await publishCapture(root,{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest},domain),evidence={sources:[first.record],method:'Explicit owned fixture preservation and reader release; no production authority.',artifactDigests:[first.digest]};
 if(closeParent)assert.equal(f.write('incident.update',{incidentId:target.incidentId,incident:{...incident,status:'completed'},evidence}).ok,true);
 const policyFile=join(root,'policy.json'),custodyFile=join(root,'custody.json'),policy={formatVersion:1,id:randomUUID(),revision:1,enabled:true,effects:['retire','materialize'],scope:[target],kinds:['archive'],maximumFiles:4,maximumBytes:65536,authority:evidence,retention:[{target,manifestDigest:first.digest,payloads:[{id:'retire',guarantee,lossAcknowledged:guarantee==='meaning',limitations:['Exact local reference, or explicitly acknowledged loss of raw replay.'],evidence}],claims:[]}]},custody={formatVersion:1,id:randomUUID(),revision:1,policyDigest:'',scope:[target],ownerPid:process.pid,participants:['Only owned isolated fixture'],confirmed:true,unknownWriters:[],exclusions:[],evidence,consumers:{complete:true,readers:[]}};
 const save=()=>{writeFileSync(policyFile,canonical(policy),{mode:0o600});custody.policyDigest=bytesDigest(readFileSync(policyFile));writeFileSync(custodyFile,canonical(custody),{mode:0o600});};save();
 const request={formatVersion:2,id:randomUUID(),operation:'retire',target,manifestDigest:first.digest,policyFile,custodyFile,selections:[{targetId:'retire',...(guarantee==='exact'?{sourceId:'survivor'}:{})}]};
 return {...f,root,target,dir,bytes,manifest,first,evidence,domain,policy,custody,save,request};
}
const native={skip:process.platform!=='darwin'};

test('a compact foreground retains recoverable history without treating historical availability as a current byte observation',native,async t=>{
 const f=await fixture(t,'meaning'),plan=await planCaptureLifecycle(f.root,f.request,f.domain),retired=await applyCaptureLifecycle(f.root,plan,f.domain);
 const old=await captureRead(f.root,{target:f.target,maximumBytes:65536},f.domain);
 f.policy.formatVersion=2;f.policy.work=[];f.policy.effects.push('compact');f.policy.retention[0].manifestDigest=old.manifestDigest;f.save();
 const request={formatVersion:4,id:randomUUID(),target:f.target,manifestDigest:old.manifestDigest,policyFile:f.request.policyFile,custodyFile:f.request.custodyFile,payloadIds:['retire'],canonical:f.evidence,continuation:{summary:'Resume from the retained fixture outcome; old raw replay is retired.',unresolved:[]}};
 const compactPlan=await planCaptureCompaction(f.root,request,f.domain),compacted=await applyCaptureCompaction(f.root,compactPlan,f.domain),history=compactPlan.publication.manifest.history;
 assert.equal(compacted.foregroundDeclarationsRemoved,1);assert.equal(compacted.logicalPathsRemoved,0);assert.equal(compacted.logicalBytesRemoved,0);
 const current=await captureRead(f.root,{target:f.target,payloadIds:['retire'],includeHistory:true,maximumBytes:65536},f.domain);assert.deepEqual(current.payloads,[]);assert.deepEqual(current.omittedPayloadIds,['retire']);assert.deepEqual(current.history,history);
 writeFileSync(join(f.dir,'retire.jar'),'New unrelated bytes at the historical name');
 assert.equal((await applyCaptureCompaction(f.root,compactPlan,f.domain)).publication.replayed,true);assert.equal(readFileSync(join(f.dir,'retire.jar'),'utf8'),'New unrelated bytes at the historical name');
 await assert.rejects(applyCaptureCompaction(f.root,{...compactPlan,foregroundBefore:999},f.domain),{code:'IDENTITY_CONFLICT'});
 const historical=await captureRead(f.root,{target:f.target,payloadIds:['retire'],historical:{record:history.record,digest:history.digest},includeHistory:true,maximumBytes:65536},f.domain);assert.equal(historical.payloads[0].declared.kind,'intentionally-retired');assert.equal(historical.payloads[0].observation,'historical-declaration');assert.equal(historical.historical.currentManifestDigest,current.manifestDigest);assert.equal(historical.generation,retired.publication.generation);
 await assert.rejects(captureRead(f.root,{target:f.target,historical:{record:history.record,digest:bytesDigest('wrong')},maximumBytes:65536},f.domain),{code:'IDENTITY_CONFLICT'});
});

test('compaction refuses present bytes, missing findings, restored paths, and a newly unreleased reader',native,async t=>{
 const f=await fixture(t,'meaning');f.policy.formatVersion=2;f.policy.work=[];f.policy.effects.push('compact');f.save();
 const request={formatVersion:4,id:randomUUID(),target:f.target,manifestDigest:f.first.digest,policyFile:f.request.policyFile,custodyFile:f.request.custodyFile,payloadIds:['retire'],canonical:f.evidence,continuation:f.manifest.continuation};
 await assert.rejects(planCaptureCompaction(f.root,request,f.domain),{code:'FORBIDDEN'});assert.deepEqual(readFileSync(join(f.dir,'retire.jar')),f.bytes);
 const retired=await applyCaptureLifecycle(f.root,await planCaptureLifecycle(f.root,f.request,f.domain),f.domain);request.manifestDigest=retired.publication.digest;f.policy.retention[0].manifestDigest=request.manifestDigest;f.save();
 await assert.rejects(planCaptureCompaction(f.root,{...request,canonical:{...f.evidence,sources:[{...f.first.record,id:randomUUID()}]}},f.domain),{code:'NOT_FOUND'});
 writeFileSync(join(f.dir,'retire.jar'),'New owner bytes');await assert.rejects(planCaptureCompaction(f.root,request,f.domain),{code:'IDENTITY_CONFLICT'});assert.equal(readFileSync(join(f.dir,'retire.jar'),'utf8'),'New owner bytes');unlinkSync(join(f.dir,'retire.jar'));
 const plan=await planCaptureCompaction(f.root,request,f.domain);
 f.custody.consumers.readers=[{id:'new-reader',payloadIds:['retire'],released:false,representation:'disposition',evidence:f.evidence}];f.save();
 await assert.rejects(applyCaptureCompaction(f.root,plan,f.domain),{code:'FORBIDDEN'});assert.equal((await captureRead(f.root,{target:f.target},f.domain)).manifestDigest,request.manifestDigest);assert.deepEqual(readFileSync(join(f.dir,'survivor.jar')),f.bytes);
});

test('compaction reconciles the exact accepted metadata request after a lost record acknowledgment',native,async t=>{
 const f=await fixture(t,'meaning'),retired=await applyCaptureLifecycle(f.root,await planCaptureLifecycle(f.root,f.request,f.domain),f.domain);f.policy.formatVersion=2;f.policy.work=[];f.policy.effects.push('compact');f.policy.retention[0].manifestDigest=retired.publication.digest;f.save();
 const request={formatVersion:4,id:randomUUID(),target:f.target,manifestDigest:retired.publication.digest,policyFile:f.request.policyFile,custodyFile:f.request.custodyFile,payloadIds:['retire'],canonical:f.evidence,continuation:f.manifest.continuation},plan=await planCaptureCompaction(f.root,request,f.domain);let lost=false;
 await assert.rejects(applyCaptureCompaction(f.root,plan,async(method,input)=>{const result=await f.domain(method,input);if(!lost&&method==='graph.transact'&&input.changes.some(change=>change.kind==='record.put'&&change.record.id===request.id)){lost=true;throw new DomainError('OUTCOME_UNKNOWN','Fixture lost the accepted record reply','reconcile');}return result;}),{code:'OUTCOME_UNKNOWN'});
 assert.equal((await captureRead(f.root,{target:f.target},f.domain)).manifestDigest,request.manifestDigest);
 const completed=await applyCaptureCompaction(f.root,plan,f.domain);assert.equal(completed.state,'complete');assert.equal(completed.logicalBytesRemoved,0);
 const actual=await f.domain('graph.query',{contextId:f.contextId,selector:{ids:[request.id],assertionStatus:'asserted'},limit:1});assert.deepEqual(actual.items[0].record.value.value,plan.publication.manifest);assert.equal(existsSync(join(captureDirectory(f.root,f.target),'scope.lock')),false);
});

test('paged compaction preserves authored support and independent claims while reconciling a small retired report',native,async t=>{
 const f=await fixture(t,'meaning'),cohort=join(f.dir,'cohort');mkdirSync(cohort);const kept=Buffer.from('{"negative":"original independent failure"}');writeFileSync(join(cohort,'kept.json'),kept);const report=Buffer.from('{"observation":"historical staging outcome"}');writeFileSync(join(cohort,'report.json'),report);
 const member=(id,name,bytes,kind,claim)=>({id,path:'captures/cohort/'+name,bytes:bytes.length,digest:bytesDigest(bytes),kind,availability:{kind:'present'},pins:[],dependencies:[],requiredBy:[claim]}),members=[member('authored-control','kept.json',kept,'authored','original-A'),member('obsolete-staging','report.json',report,'observation','historical-B')],pageId=randomUUID(),page={formatVersion:1,target:f.target,treeId:'cohort',root:'captures/cohort',index:0,members};
 const tree={id:'cohort',path:'captures/cohort',bytes:kept.length+report.length,digest:'',kind:'tree',availability:{kind:'members'},pins:[],dependencies:[],requiredBy:[],membership:{files:2,pages:[{index:0,digest:digest(page),record:{systemId:f.systemId,contextId:f.contextId,id:pageId}}]}};tree.digest=captureTreeDigest(tree);
 const claims=[{id:'original-A',summary:'Independent authored negative remains original',outcome:'observed',sources:[],payloadIds:[],limitations:[]},{id:'historical-B',summary:'Independent historical staging outcome remains observed',outcome:'observed',sources:[],payloadIds:[],limitations:[]}],next={...f.manifest,id:randomUUID(),formatVersion:2,generation:2,previousDigest:f.first.digest,claims,payloads:[...f.manifest.payloads,tree]};
 const published=await publishCapture(f.root,{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest:next,membershipPages:[{id:pageId,page}]},f.domain),evidence={sources:[published.record],method:'Retain independent original A and historical B; obsolete staging replay is surrendered.',artifactDigests:[published.digest]};
 f.policy.formatVersion=2;f.policy.work=[];f.policy.kinds.push('observation');f.policy.retention=[{target:f.target,manifestDigest:published.digest,payloads:[{id:'cohort',guarantee:'meaning',lossAcknowledged:true,limitations:['Only the selected obsolete staging member loses raw replay.'],evidence}],claims:[{id:'historical-B',support:'historical',limitations:['Historical outcome survives independently; exact staging replay is retired.'],evidence}]}];f.save();
 const retired=await applyCaptureLifecycle(f.root,await planCaptureLifecycle(f.root,{...f.request,id:randomUUID(),manifestDigest:published.digest,selections:[{targetId:'obsolete-staging'}]},f.domain),f.domain);
 f.policy.formatVersion=2;f.policy.work=[];f.policy.effects.push('compact');f.policy.retention[0].manifestDigest=retired.publication.digest;f.save();
 const request={formatVersion:4,id:randomUUID(),target:f.target,manifestDigest:retired.publication.digest,policyFile:f.request.policyFile,custodyFile:f.request.custodyFile,payloadIds:['obsolete-staging'],canonical:evidence,continuation:next.continuation},plan=await planCaptureCompaction(f.root,request,f.domain);assert.equal(plan.publication.membershipPages.length,1);
 const result=await applyCaptureCompaction(f.root,plan,f.domain);assert.equal(result.foregroundDeclarationsRemoved,1);const current=await captureRead(f.root,{target:f.target,membership:{payloadId:'cohort',page:0},maximumBytes:65536},f.domain);
 assert.deepEqual(current.membership.members.map(item=>item.payload.id),['authored-control']);assert.deepEqual(current.manifest.claims[0],claims[0]);assert.equal(current.manifest.claims[1].summary,claims[1].summary);assert.equal(current.manifest.claims[1].outcome,'observed');assert.ok(current.manifest.claims[1].sources.some(ref=>ref.id===retired.publication.record.id));assert.deepEqual(readFileSync(join(cohort,'kept.json')),kept);
 const previous=await captureRead(f.root,{target:f.target,historical:{record:retired.publication.record,digest:retired.publication.digest},membership:{payloadId:'cohort',page:0},maximumBytes:65536},f.domain);assert.equal(previous.membership.members[1].payload.availability.kind,'intentionally-retired');assert.equal(previous.membership.members[1].observation,'historical-declaration');
});

test('later compaction stays small and preserves bounded explicit access to superseded disposition history',native,async t=>{
 const f=await fixture(t,'meaning',manifest=>manifest.payloads.push({...manifest.payloads[1],id:'second',path:'captures/second.jar'}));writeFileSync(join(f.dir,'second.jar'),f.bytes);f.policy.retention[0].payloads.push({...f.policy.retention[0].payloads[0],id:'second'});f.save();
 const retired=await applyCaptureLifecycle(f.root,await planCaptureLifecycle(f.root,{...f.request,selections:[{targetId:'retire'},{targetId:'second'}]},f.domain),f.domain);f.policy.formatVersion=2;f.policy.work=[];f.policy.effects.push('compact');f.policy.retention[0].manifestDigest=retired.publication.digest;f.save();
 const request={formatVersion:4,id:randomUUID(),target:f.target,manifestDigest:retired.publication.digest,policyFile:f.request.policyFile,custodyFile:f.request.custodyFile,payloadIds:['retire'],canonical:f.evidence,continuation:{summary:'Retain one useful input and explicit historical findings.',unresolved:[]}},first=await applyCaptureCompaction(f.root,await planCaptureCompaction(f.root,request,f.domain),f.domain);
 f.policy.retention[0].manifestDigest=first.publication.digest;f.policy.namespaces=[{target:f.target,manifestDigest:first.publication.digest,path:'captures',evidence:f.evidence}];f.save();
 const secondRequest={...request,id:randomUUID(),manifestDigest:first.publication.digest,payloadIds:['second']};
 await assert.rejects(planCaptureCompaction(f.root,secondRequest,f.domain),{code:'NOT_FOUND'});
 f.policy.retention[0].payloads=f.policy.retention[0].payloads.filter(payload=>payload.id!=='retire');f.policy.revision++;f.save();
 const second=await applyCaptureCompaction(f.root,await planCaptureCompaction(f.root,secondRequest,f.domain),f.domain);
 const current=await captureRead(f.root,{target:f.target,payloadIds:['retire','second'],includeHistory:true,maximumBytes:65536},f.domain);assert.equal(current.manifest.payloads.length,1);assert.deepEqual(current.omittedPayloadIds,['retire','second']);assert.equal(current.manifestDigest,second.publication.digest);
 const middle=await captureRead(f.root,{target:f.target,historical:{record:current.history.record,digest:current.history.digest},payloadIds:['retire'],includeHistory:true,maximumBytes:65536},f.domain);assert.deepEqual(middle.omittedPayloadIds,['retire']);assert.equal(middle.history.digest,retired.publication.digest);
 const original=await captureRead(f.root,{target:f.target,historical:{record:middle.history.record,digest:middle.history.digest},payloadIds:['retire','second'],maximumBytes:65536},f.domain);assert.deepEqual(original.payloads.map(payload=>payload.declared.kind),['intentionally-retired','intentionally-retired']);assert.ok(original.payloads.every(payload=>payload.observation==='historical-declaration'));assert.deepEqual(readFileSync(join(f.dir,'survivor.jar')),f.bytes);
});

test('an explicitly admitted coordination cohort uses its original namespace and preserves neighboring work',native,async t=>{
 const f=await fixture(t,'meaning'),cohort=join(f.root,'coordination','obsolete-fixture');mkdirSync(cohort,{recursive:true,mode:0o700});
 writeFileSync(join(cohort,'retire.jar'),f.bytes);writeFileSync(join(cohort,'current.txt'),'Current independent work');
 const next={...f.manifest,id:randomUUID(),formatVersion:3,generation:2,previousDigest:f.first.digest,namespace:{path:'coordination/obsolete-fixture',evidence:f.evidence},payloads:[{...f.manifest.payloads[1],path:'coordination/obsolete-fixture/retire.jar'}]};
 const publication=await publishCapture(f.root,{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest:next},f.domain);
 f.policy.formatVersion=2;f.policy.work=[];f.policy.retention[0].manifestDigest=publication.digest;f.save();
 const request={...f.request,id:randomUUID(),manifestDigest:publication.digest};assert.equal((await planCaptureLifecycle(f.root,request,f.domain)).items.length,0);
 f.policy.namespaces=[{target:f.target,manifestDigest:publication.digest,path:next.namespace.path,evidence:f.evidence}];f.save();
 const admittedEvidence=f.policy.namespaces[0].evidence;f.policy.namespaces[0].evidence={...f.evidence,sources:[{...f.first.record,id:randomUUID()}]};f.save();
 let inspections=0;assert.equal((await planCaptureLifecycle(f.root,request,f.domain,async()=>{inspections++;throw Error('Unadmitted payload read');})).items.length,0);assert.equal(inspections,0);
 f.policy.namespaces[0].evidence=admittedEvidence;f.policy.namespaces[0].path='coordination/another-cohort';f.save();await assert.rejects(planCaptureLifecycle(f.root,request,f.domain),{code:'REVISION_CONFLICT'});
 f.policy.namespaces[0].path=next.namespace.path;f.save();
 const plan=await planCaptureLifecycle(f.root,request,f.domain);assert.equal(plan.items.length,1,JSON.stringify(plan.deferred));assert.deepEqual(plan.roots,[cohort]);
 const done=await applyCaptureLifecycle(f.root,plan,f.domain);assert.equal(done.state,'complete');assert.equal(existsSync(join(cohort,'retire.jar')),false);assert.equal(readFileSync(join(cohort,'current.txt'),'utf8'),'Current independent work');assert.deepEqual(readFileSync(join(f.dir,'retire.jar')),f.bytes);
 const read=await captureRead(f.root,{target:f.target,maximumBytes:65536},f.domain);assert.equal(read.payloads[0].observation,'absent');assert.equal(read.manifest.namespace.path,next.namespace.path);
 const currentHistory=await captureRead(f.root,{target:f.target,includeHistory:true,maximumBytes:65536},f.domain);assert.equal(currentHistory.history.digest,publication.digest);
 const old=await captureRead(f.root,{target:f.target,historical:{record:currentHistory.history.record,digest:currentHistory.history.digest},maximumBytes:65536},f.domain);assert.equal(old.payloads[0].observation,'historical-declaration');assert.equal(old.manifest.payloads[0].availability.kind,'present');
});

test('namespaces refuse broad, protected, traversing, and cross-cohort declarations before native access',async t=>{
 const f=await fixture(t,'meaning');
 for(const path of ['coordination','coordination/runtime','coordination/../elsewhere','captures/retention']){
  const manifest={...f.manifest,id:randomUUID(),formatVersion:3,generation:2,previousDigest:f.first.digest,namespace:{path,evidence:f.evidence}};
  await assert.rejects(publishCapture(f.root,{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest},f.domain),{code:'INVALID_ARGUMENT'});
 }
 const manifest={...f.manifest,id:randomUUID(),formatVersion:3,generation:2,previousDigest:f.first.digest,namespace:{path:'coordination/exact-cohort',evidence:f.evidence}};
 await assert.rejects(publishCapture(f.root,{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest},f.domain),{code:'INVALID_ARGUMENT'});
 assert.deepEqual(readFileSync(join(f.dir,'retire.jar')),f.bytes);
});

test('native meaning consolidation releases only the named terminal child under an unfinished parent',native,async t=>{
 const f=await fixture(t,'meaning',()=>{},false);
 assert.equal((await planCaptureLifecycle(f.root,f.request,f.domain)).items.length,0);
 f.policy.formatVersion=2;f.policy.work=[{target:f.target,manifestDigest:f.first.digest,runId:f.manifest.run.id,role:'released',reason:'Terminal task fixture superseded by retained finding',releaseWhen:'Current and fallback readers have released raw replay',evidence:f.evidence}];f.save();
 const plan=await planCaptureLifecycle(f.root,f.request,f.domain);assert.equal(plan.items.length,1,JSON.stringify(plan.deferred));
 const result=await applyCaptureLifecycle(f.root,plan,f.domain);assert.equal(result.state,'complete');assert.equal(existsSync(join(f.dir,'retire.jar')),false);assert.deepEqual(readFileSync(join(f.dir,'survivor.jar')),f.bytes);
 assert.equal((await f.domain('incident.get',{contextId:f.contextId,incidentId:f.target.incidentId})).value.status,'open');
 const current=await captureRead(f.root,{target:f.target,maximumBytes:65536},f.domain);assert.equal(current.manifest.payloads[1].availability.kind,'intentionally-retired');
});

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
 const controller=JSON.parse(readFileSync(join(captureDirectory(f.root,f.target),'lifecycle-'+digest(plan).slice(7)+'.controller.json'),'utf8'));
 const submitted=controller.steps.record.request.changes[0].record.value;
 assert.equal(submitted.state,'effects-complete','Settlement must not mutate the retained pre-dispatch effect request');assert.equal(submitted.publication,undefined);
 const admitted=await f.domain('graph.query',{contextId:f.contextId,selector:{ids:[controller.effectRecordId],assertionStatus:'asserted'},limit:1});assert.deepEqual(submitted,admitted.items[0].record.value.value);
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

test('native admission protects a case alias of an independently retained authored file',native,async t=>{
 const f=await fixture(t,'meaning');if(!existsSync(join(f.dir,'RETIRE.jar'))){t.skip('Owned fixture volume is case sensitive');return;}
 const alias={...f.manifest.payloads[1],id:'authored-alias',path:'captures/RETIRE.jar',kind:'authored'},manifest={...f.manifest,id:randomUUID(),formatVersion:2,generation:2,previousDigest:f.first.digest,payloads:[...f.manifest.payloads,alias]},published=await publishCapture(f.root,{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest},f.domain);
 f.policy.retention[0].manifestDigest=published.digest;f.save();const plan=await planCaptureLifecycle(f.root,{...f.request,id:randomUUID(),manifestDigest:published.digest},f.domain);
 assert.equal(plan.items.length,0,'A different logical path cannot retire the same protected physical file');assert.ok(plan.deferred.length);assert.deepEqual(readFileSync(join(f.dir,'retire.jar')),f.bytes);
});

test('native admission protects a directory ancestor through a differently cased exclusion',native,async t=>{
 const f=await fixture(t,'meaning'),cohort=join(f.dir,'cohort');mkdirSync(cohort);writeFileSync(join(cohort,'retire.jar'),f.bytes);if(!existsSync(join(f.dir,'COHORT'))){t.skip('Owned fixture volume is case sensitive');return;}
 const manifest={...f.manifest,id:randomUUID(),formatVersion:2,generation:2,previousDigest:f.first.digest,payloads:f.manifest.payloads.map(payload=>payload.id==='retire'?{...payload,path:'captures/cohort/retire.jar'}:payload)},published=await publishCapture(f.root,{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest},f.domain);
 f.policy.retention[0].manifestDigest=published.digest;f.custody.exclusions=['captures/COHORT'];f.save();
 const plan=await planCaptureLifecycle(f.root,{...f.request,id:randomUUID(),manifestDigest:published.digest},f.domain);assert.equal(plan.items.length,0);assert.ok(plan.deferred.length);assert.deepEqual(readFileSync(join(cohort,'retire.jar')),f.bytes);
});

test('owned native execution freezes selected adapter bytes before onSpawn can replace their path',native,async t=>{
 const f=setup(t),adapter=join(f.directory,'owned-adapter.py');writeFileSync(adapter,"import sys,json\nsys.stdin.buffer.read()\nprint(json.dumps({'ok':True,'value':'frozen-original'}))\n");let child;
 const result=await nativeCapture('inspect',{paths:[],roots:[],protectedPaths:[],maximumBytes:1},{adapter,onSpawn:process=>{child=process;writeFileSync(adapter,"raise RuntimeError('replacement must never execute')\n");}});
 assert.equal(result,'frozen-original');assert.ok(child.pid>0);assert.equal(child.exitCode,0);assert.ok(readFileSync(adapter,'utf8').includes('replacement must never execute'));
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

async function worldFixture(t){
 const f=await fixture(t,'meaning',()=>{},false),world=join(f.dir,'fixtures/saves/disposable'),personal=join(f.dir,'fixtures/saves/personal');
 mkdirSync(world+'/region',{recursive:true});mkdirSync(personal,{recursive:true});writeFileSync(personal+'/level.dat','Current personal state');
 const contents={'level.dat':Buffer.from('Obsolete task-created world'), 'region/r.0.0.mca':Buffer.alloc(8192,23),'empty.poi':Buffer.alloc(0)};
 for(const [path,body] of Object.entries(contents))writeFileSync(world+'/'+path,body);
 const manifest={...structuredClone(f.manifest),formatVersion:3,id:randomUUID(),generation:2,previousDigest:f.first.digest,namespace:{path:'captures',evidence:f.evidence},taskWorlds:[{id:'old-task',root:'captures/fixtures/saves/disposable',creator:f.evidence,terminal:f.evidence,limitations:['Owned controlled fixture; original state and old world replay intentionally end.']} ]};
 for(const [index,[path,body]] of Object.entries(contents).entries())manifest.payloads.push({id:'world-'+index,path:'captures/fixtures/saves/disposable/'+path,bytes:body.length,digest:bytesDigest(body),kind:'world',availability:{kind:'present'},pins:[],dependencies:[],requiredBy:[]});
 manifest.payloads.push({id:'personal',path:'captures/fixtures/saves/personal/level.dat',bytes:22,digest:bytesDigest(Buffer.from('Current personal state')),kind:'world',availability:{kind:'present'},pins:[],dependencies:[],requiredBy:[]});
 const published=await publishCapture(f.root,{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest},f.domain);
 Object.assign(f.policy,{formatVersion:2,work:[{target:f.target,manifestDigest:published.digest,runId:manifest.run.id,role:'released',reason:'Terminal isolated task fixture',releaseWhen:'Task outcome retained',evidence:f.evidence}],namespaces:[{target:f.target,manifestDigest:published.digest,path:'captures',evidence:f.evidence}],capacity:{minimumFreeBytes:0,maximumScratchBytes:0},worlds:[{target:f.target,manifestDigest:published.digest,id:'old-task',role:'released',lossAcknowledged:true,evidence:f.evidence}]});
 f.policy.kinds.push('world');f.policy.retention[0].manifestDigest=published.digest;f.policy.retention[0].payloads=Object.keys(contents).map((_path,index)=>({id:'world-'+index,guarantee:'meaning',lossAcknowledged:true,limitations:['Obsolete task-world state is intentionally lost; personal/current state is separate.'],evidence:f.evidence}));f.save();
 const snapshot=await snapshotCaptureWorld(f.root,{formatVersion:5,target:f.target,manifestDigest:published.digest,worldId:'old-task',policyFile:f.request.policyFile,custodyFile:f.request.custodyFile},f.domain),snapshotFile=join(f.root,'world-metadata.json');writeFileSync(snapshotFile,canonical(snapshot),{mode:0o600});f.policy.worlds[0].snapshot={file:snapshotFile,digest:bytesDigest(readFileSync(snapshotFile))};f.save();
 return {...f,world,personal,contents,published,request:{...f.request,id:randomUUID(),manifestDigest:published.digest,selections:Object.keys(contents).map((_path,index)=>({targetId:'world-'+index}))}};
}

test('explicit terminal task-world custody retires its complete fixed files under an open parent while preserving personal state',native,async t=>{
 const f=await worldFixture(t),plan=await planCaptureLifecycle(f.root,f.request,f.domain);assert.equal(plan.items.length,3,JSON.stringify(plan.deferred));
 const result=await applyCaptureLifecycle(f.root,plan,f.domain);assert.equal(result.state,'complete');assert.equal(result.effects.length,3);
 for(const path of Object.keys(f.contents))assert.equal(existsSync(f.world+'/'+path),false);
 assert.equal(readFileSync(f.personal+'/level.dat','utf8'),'Current personal state');assert.ok(existsSync(f.world+'/region'),'Empty world directories are deliberately not purged');assert.equal(f.call('incident.get',{contextId:f.contextId,incidentId:f.target.incidentId}).value.value.status,'open');
 assert.ok((await captureRead(f.root,{target:f.target,maximumBytes:65536},f.domain)).manifest.payloads.filter(payload=>payload.kind==='world'&&payload.id!=='personal').every(payload=>payload.availability.kind==='intentionally-retired'));
});

test('task-world role, complete membership, snapshot identity and free reserve remain independent effect gates',native,async t=>{
 const f=await worldFixture(t);f.policy.worlds[0].role='unknown';f.save();let plan=await planCaptureLifecycle(f.root,f.request,f.domain);assert.equal(plan.items.length,0);
 f.policy.worlds[0].role='released';f.save();writeFileSync(f.world+'/new-current.txt','Unexpected later work');plan=await planCaptureLifecycle(f.root,f.request,f.domain);assert.equal(plan.items.length,0);unlinkSync(f.world+'/new-current.txt');
 f.policy.capacity.minimumFreeBytes=Number.MAX_SAFE_INTEGER;f.save();plan=await planCaptureLifecycle(f.root,f.request,f.domain);assert.equal(plan.items.length,3,JSON.stringify(plan.deferred));await assert.rejects(applyCaptureLifecycle(f.root,plan,f.domain),/free space|reserve/);
 for(const path of Object.keys(f.contents))assert.ok(existsSync(f.world+'/'+path));assert.equal(readFileSync(f.personal+'/level.dat','utf8'),'Current personal state');
});

test('a task-world interrupted after rename reconciles its exact original inventory and journal',native,async t=>{
 const f=await worldFixture(t),plan=await planCaptureLifecycle(f.root,f.request,f.domain),adapter=join(f.root,'world-interrupt.py'),source=readFileSync(new URL('../runtime/capture-native.py',import.meta.url),'utf8'),needle='            move_exclusive(target, quarantine)';assert.ok(source.includes(needle));writeFileSync(adapter,source.replace(needle,needle+'\n            os._exit(71)'));
 await assert.rejects(applyCaptureLifecycle(f.root,plan,f.domain,{backend:(operation,input,options)=>nativeCapture(operation,input,{...options,adapter})}),{code:'OUTCOME_UNKNOWN'});
 const pending=await captureRead(f.root,{target:f.target,includeLifecycle:true,maximumBytes:65536},f.domain);assert.equal(pending.lifecycle.state,'pending');assert.equal(existsSync(f.world+'/level.dat'),false);
 const settled=await applyCaptureLifecycle(f.root,plan,f.domain,{reconcile:true});assert.equal(settled.state,'complete');assert.equal(settled.effects.length,3);assert.equal(readFileSync(f.personal+'/level.dat','utf8'),'Current personal state');
});

test('physical target aliases cannot be admitted as two independent logical retirements',native,async t=>{
 const f=await fixture(t,'meaning');if(!existsSync(join(f.dir,'RETIRE.jar'))){t.skip('Case-sensitive filesystem');return;}
 const manifest={...structuredClone(f.manifest),id:randomUUID(),generation:2,previousDigest:f.first.digest};manifest.payloads.push({...structuredClone(manifest.payloads[1]),id:'alias',path:'captures/RETIRE.jar'});
 const published=await publishCapture(f.root,{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest},f.domain);f.policy.retention[0].manifestDigest=published.digest;f.policy.retention[0].payloads.push({...f.policy.retention[0].payloads[0],id:'alias'});f.save();
 await assert.rejects(planCaptureLifecycle(f.root,{...f.request,id:randomUUID(),manifestDigest:published.digest,selections:[{targetId:'retire'},{targetId:'alias'}]},f.domain),{code:'IDENTITY_CONFLICT'});assert.deepEqual(readFileSync(join(f.dir,'retire.jar')),f.bytes);
});

test('a differently named original-required archive remains protected from meaning retirement of its physical alias',native,async t=>{
 const f=await fixture(t,'meaning');if(!existsSync(join(f.dir,'RETIRE.jar'))){t.skip('Case-sensitive filesystem');return;}
 const manifest={...structuredClone(f.manifest),id:randomUUID(),generation:2,previousDigest:f.first.digest};manifest.payloads.push({...structuredClone(manifest.payloads[1]),id:'original',path:'captures/RETIRE.jar'});
 const published=await publishCapture(f.root,{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest},f.domain);f.policy.retention[0].manifestDigest=published.digest;f.save();
 await assert.rejects(planCaptureLifecycle(f.root,{...f.request,id:randomUUID(),manifestDigest:published.digest},f.domain),{code:'FORBIDDEN'});assert.deepEqual(readFileSync(join(f.dir,'retire.jar')),f.bytes);
});

test('exact restoration reserves staging independently of available free space before changing original bytes',native,async t=>{
 const f=await fixture(t);Object.assign(f.policy,{formatVersion:2,work:[],capacity:{minimumFreeBytes:0,maximumScratchBytes:0}});f.save();const plan=await planCaptureLifecycle(f.root,f.request,f.domain);assert.equal(plan.items.length,1);
 await assert.rejects(applyCaptureLifecycle(f.root,plan,f.domain),/staging.*scratch/);assert.deepEqual(readFileSync(join(f.dir,'retire.jar')),f.bytes);assert.deepEqual(readFileSync(join(f.dir,'survivor.jar')),f.bytes);
});

test('task-world release does not silently admit unqualified exact restoration staging',native,async t=>{
 const f=await worldFixture(t);for(const row of f.policy.retention[0].payloads)row.guarantee='exact';f.save();let inspections=0;
 const plan=await planCaptureLifecycle(f.root,{...f.request,selections:[{targetId:'world-0',sourceId:'survivor'}]},f.domain,async()=>{inspections++;throw Error('Exact world source must not be inspected');});
 assert.equal(plan.items.length,0);assert.equal(inspections,0);assert.match(plan.deferred[0].reason,/meaning retirement only/);assert.ok(existsSync(f.world+'/level.dat'));
});

test('a policy-bound native watchdog preserves the owning admission callback and refuses unbounded values',native,async t=>{
 const f=await fixture(t,'meaning');Object.assign(f.policy,{formatVersion:2,work:[],nativeTimeoutMillis:120000});f.save();const observed=[];
 const backend=(operation,input,options)=>{assert.equal(options.timeoutMillis,120000);if(operation==='lifecycle-one')assert.equal(typeof options.authorize,'function');observed.push(operation);return nativeCapture(operation,input,options);};
 const plan=await planCaptureLifecycle(f.root,f.request,f.domain,backend);await applyCaptureLifecycle(f.root,plan,f.domain,{backend});assert.ok(observed.includes('inspect'));assert.ok(observed.includes('lifecycle-one'));
 f.policy.nativeTimeoutMillis=120001;f.save();await assert.rejects(planCaptureLifecycle(f.root,f.request,f.domain),{code:'INVALID_ARGUMENT'});
});
