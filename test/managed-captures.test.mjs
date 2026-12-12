import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdirSync,realpathSync,writeFileSync,readFileSync,renameSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {setup,schema,atom,incident} from './helpers.mjs';
import {canonical,digest,bytesDigest,DomainError} from '../runtime/json.mjs';
import {managedDefaultResources,managedDefaultProducerResources} from '../runtime/managed-work.mjs';
import {ManagedProducer} from '../runtime/managed-producer.mjs';
import {HousekeepingLedger} from '../runtime/housekeeping-ledger.mjs';
import {acquireHousekeeping,releaseHousekeeping} from '../runtime/housekeeping-coordination.mjs';
import {inspectCaptureCohort,planCaptureCohort,withCohortIndex} from '../runtime/capture-cohorts.mjs';
import {applyCaptureCohort} from '../runtime/capture-cohort-controller.mjs';
import {captureRead,retainedCapture,captureSchema,validateCaptureManifest} from '../runtime/captures.mjs';
import {validateSurface,catalog} from '../runtime/bindings.mjs';
import {managedProducerProfiles,qualifyProducerOutput} from '../runtime/managed-profiles.mjs';
import {ManagedLifecycle} from '../runtime/managed-lifecycle.mjs';

const limits={residentMembers:64,residentBytes:1048576,chunkFiles:16,chunkBytes:1048576,targetChunkMillis:500,maximumMillis:60000,maximumActiveMillis:240000,maximumRssBytes:536870912,maximumStoreBytes:1073741824,recoveryReserveMillis:1000,maximumMetadataBytes:67108864,maximumLogicalBytes:1048576,maximumReadBytes:1048576,maximumWriteBytes:1048576,minimumFreeBytes:0,maximumScratchBytes:1048576,readBytesPerSecond:67108864,writeBytesPerSecond:16777216,cpuMillisPerSecond:500};

async function fixture(t,{deferSeal=false,preexisting=false,legacyHeads=false,automatic=false,files=1,generationFiles=2,outputNamespace='project-generated',dualRoots=false}={}){
 const f=setup(t),type=schema(f),record=atom(type),source=f.kernel.ref(f.contextId,record.id);
 if(legacyHeads){const commit=f.store.commit.bind(f.store);let applied=false;f.store.commit=(batch,...args)=>{if(!applied&&batch.controlChanges?.some(change=>change.namespace==='artifactRoots')){applied=true;batch={...batch,controlChanges:batch.controlChanges.filter(change=>change.namespace!=='artifactRootHeads'||!change.key.includes(':'))};}return commit(batch,...args);};}
 const write=f.write;f.write=(...args)=>{const result=write(...args);assert.equal(result.ok,true,JSON.stringify(result));return result;};
 assert.equal(f.write('graph.transact',{changes:[{kind:'record.put',record},{kind:'assertion.put',assertion:{id:randomUUID(),record:source,evidence:{sources:[],method:'Owned original',artifactDigests:[]}}}]}).ok,true);
 const evidence={sources:[source],artifactDigests:[],method:'Actual owned producer and explicit fixture-only generated-byte loss'};
 const profile=managedProducerProfiles().find(value=>value.name==='native-command'),hostPolicy={formatVersion:1,id:randomUUID(),revision:1,enabled:true,runtimes:[{runtimeId:'codex',contractDigest:digest('hook'),kinds:['work']}],defaults:{memory:true,guidance:true,preparation:true,production:true,retirement:true},roots:[{path:realpathSync(f.directory),read:true,produce:true,retire:true}],profiles:[profile],resources:managedDefaultResources,nativeProducer:managedDefaultProducerResources,privacy:{captureHistory:false,includeSecrets:false},evidence};
 const nativeRetirement={limits:{...limits,minimumFreeBytes:managedDefaultResources.minimumAvailableBytes},maximumGenerationFiles:generationFiles,maximumCalls:8,maximumCampaignMillis:180000};if(automatic)hostPolicy.nativeRetirement=nativeRetirement;
 assert.equal(f.write('managed.configure',{policy:hostPolicy}).ok,true);
 const id=randomUUID();assert.equal(f.write('incident.create',{id,incident}).ok,true);const target={systemId:f.systemId,contextId:f.contextId,incidentId:id};
 const root=realpathSync(f.directory),project=join(root,'project'),output=outputNamespace==='coordination'?join(root,'coordination','fixture-output'):outputNamespace==='incident-captures'?join(root,'incidents',target.incidentId,'captures','fixture-output'):join(project,'generated');mkdirSync(project,{recursive:true});mkdirSync(output,{recursive:true});
 if(preexisting)writeFileSync(join(output,'legacy.txt'),'Existing bytes are not automatically adopted');
 const checkoutId=randomUUID(),projectId=randomUUID(),session={runtimeId:'codex',sessionId:randomUUID()};
 assert.equal(f.write('checkout.observe',{checkoutId,projectId,location:project,evidence}).ok,true);
 assert.equal(f.write('session.attach',{observation:{kind:'explicit-registration',hostId:randomUUID(),contractDigest:digest('hook'),eventId:randomUUID(),session,sessionKind:'work',observedAt:'2026-12-11T00:00:00Z'}}).ok,true);
 const stream={formatVersion:1,id:randomUUID(),revision:1,work:target,checkoutId,checkoutGeneration:1,profile,sourceBasis:[],outputRoots:[{id:'out',path:output,namespace:outputNamespace}],retention:{meaningLossAcknowledged:true,minimumGraceMillis:0,reviewAfterMillis:0,maximumRecentRuns:1,maximumRecentBytes:1048576,allowLegacy:false,evidence},resources:managedDefaultResources,nativeProducer:managedDefaultProducerResources,consumers:[],enabled:true,evidence};
 if(automatic)stream.nativeRetirement=nativeRetirement;
 assert.equal(f.write('stream.configure',{stream}).ok,true);
 const participationId=randomUUID();assert.equal(f.write('participation.claim',{id:participationId,session,work:target,role:'produce',resources:[{kind:'stream',streamId:stream.id,revision:1}],evidence}).ok,true);
 const run=f.write('stream.begin',{id:randomUUID(),streamId:stream.id,session,participationId,sourceBasis:[],invocation:{argv:[realpathSync(process.execPath),'-e',"const f=require('node:fs'),p="+JSON.stringify(output)+";f.mkdirSync(p+'/old');for(let i=0;i<"+files+";i++)f.writeFileSync(p+'/old/'+(i?'b'+i+'.jar':'a.jar'),'obsolete');f.writeFileSync(p+'/keeper.txt','retained');"+(dualRoots?"f.mkdirSync(p+'/extra');f.writeFileSync(p+'/extra/next.jar','Later released output');":"")],environment:{},secretsExcluded:true},expectedOutputBytes:1024,evidence});assert.equal(run.ok,true,JSON.stringify(run));
 const producer=new ManagedProducer(root,{kernel:f.kernel,principalId:f.ownerId});t.after(()=>producer.close());const completed=await producer.execute({contextId:f.contextId,id:run.value.id});assert.equal(completed.operation.state,'succeeded');
 const sealBase={id:run.value.id,streamId:stream.id,operation:completed.operation,artifacts:[],outcome:'Actual terminal; separately observed members follow',evidence};
 if(!deferSeal)assert.equal(f.write('stream.seal',sealBase).ok,true);
 assert.equal(f.write('participation.release',{id:participationId,session,operations:[completed.operation],evidence}).ok,true);
 const bound=f.write('artifact.bind',{id:randomUUID(),runId:run.value.id,target,outputId:'out',evidence});assert.equal(bound.ok,true,JSON.stringify(bound));
 const binding=bound.value,namespace=binding.value.namespace,policy={formatVersion:1,id:randomUUID(),revision:1,enabled:true,target,namespace,namespaceBinding:{ref:binding.ref,digest:binding.digest},roots:[{id:'old',path:namespace+'/old',kind:'generated',guarantee:'meaning',role:'released',creator:evidence,terminal:evidence,release:evidence,lossAcknowledged:true,limitations:['Owned test bytes only; exact old replay withdrawn.']}],exclusions:[],authority:evidence,findings:evidence,continuation:{summary:'Keep independently verified test finding',unresolved:[]},effects:['retire','recover'],limits,keepers:[{path:namespace+'/keeper.txt',digest:bytesDigest(readFileSync(join(output,'keeper.txt'))),evidence}]};
 if(dualRoots)policy.roots.push({...policy.roots[0],id:'extra',path:namespace+'/extra'});
 const policyFile=join(root,'policy.json'),custodyFile=join(root,'custody.json'),custody={formatVersion:1,id:randomUUID(),revision:1,policyDigest:'',scope:[target],ownerPid:process.pid,participants:['Owned test operator'],confirmed:true,unknownWriters:[],exclusions:[],evidence,consumers:{complete:true,readers:[]}};
 const save=()=>{writeFileSync(policyFile,canonical(policy)+'\n',{mode:0o600});custody.policyDigest=bytesDigest(readFileSync(policyFile));writeFileSync(custodyFile,canonical(custody)+'\n',{mode:0o600});};save();
 const ledger=new HousekeepingLedger(join(root,'runtime/housekeeping/coordination.sqlite'),f.systemId);t.after(()=>ledger.close());
 const domain=async(method,input)=>{if(method==='housekeeping.status')return {coordinationRevision:ledger.revision(),omittedFields:[],...(input.handleIds?{handles:ledger.observeHandles(input.handleIds)}:{})};if(method==='housekeeping.acquire')return acquireHousekeeping(root,f.systemId,ledger,input,domain);if(method==='housekeeping.release')return releaseHousekeeping(ledger,input);const result=f.call(method,input);if(!result.ok)throw new DomainError(result.error.code,result.error.message,result.error.retry);return method==='system.describe'?{...result.value,principalId:f.ownerId}:result.value;};
 const inspect=()=>inspectCaptureCohort(root,{formatVersion:6,operation:'inspect',id:randomUUID(),target,policyFile,custodyFile},domain);
 const plan=async snapshot=>{policy.admittedSnapshotDigest=snapshot.snapshot.snapshotDigest;save();return planCaptureCohort(root,{formatVersion:6,id:randomUUID(),operation:'retire',target,snapshotFile:snapshot.snapshotFile,snapshotDigest:snapshot.snapshot.snapshotDigest,policyFile,custodyFile},domain);};
 const relocate=()=>{const moved=project+'-moved';renameSync(project,moved);assert.equal(f.write('checkout.observe',{checkoutId,projectId,location:moved,evidence}).ok,true);assert.equal(f.write('stream.configure',{stream:{...stream,revision:2,outputRoots:[{...stream.outputRoots[0],path:join(moved,'generated')}]}}).ok,true);const next=f.write('artifact.bind',{id:randomUUID(),runId:run.value.id,target,outputId:'out',previous:binding.ref,evidence});assert.equal(next.ok,true,JSON.stringify(next));return {path:join(moved,'generated'),binding:next.value};};
 const indexSelection=observed=>({target,binding:{ref:binding.ref,digest:binding.digest},snapshotId:observed.snapshot.id,snapshotDigest:observed.snapshot.snapshotDigest,memberCount:observed.snapshot.files,scope:'declared-membership'});
 return {...f,root,output,target,evidence,hostPolicy,session,stream,binding,policy,custody,save,inspect,plan,domain,relocate,producer,sealBase,indexSelection,seal:(observed,outputContract)=>f.write('stream.seal',{...sealBase,artifactIndex:indexSelection(observed),...(outputContract?{outputContract}:{})})};
}

test('indexed producer seal verifies the actual private immutable index and refuses a manufactured member count',async t=>{
 const f=await fixture(t,{deferSeal:true}),observed=await f.inspect(),selection=f.indexSelection(observed);
 const refused=f.call('stream.seal',{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),...f.sealBase,artifactIndex:{...selection,memberCount:2}});assert.equal(refused.ok,false);assert.equal(refused.error.code,'IDENTITY_CONFLICT');
 const current=f.store.read(f.contextId).controlState.streamRuns[f.sealBase.id].value;assert.equal(current.state,'terminal');assert.equal(current.artifactIndex,undefined);
 const outputContract={formatVersion:1,runId:f.sealBase.id,requestDigest:f.sealBase.operation.requestDigest,snapshotDigest:observed.snapshot.snapshotDigest,profile:f.stream.profile,roots:[{id:'old',role:'staging',requiredBy:[],limitations:['Explicit own test staging; no role inference from filenames.']}],tools:[{name:'Node',version:process.version,digest:digest(process.version)}],details:{kind:'native-command',escapedProcesses:'none'},evidence:f.evidence};
 const sealed=f.seal(observed,outputContract);assert.equal(sealed.ok,true);assert.equal(sealed.value.state,'sealed');assert.deepEqual({...sealed.value.artifactIndex,observedRoots:undefined},{...selection,observedRoots:undefined});assert.deepEqual(sealed.value.artifactIndex.observedRoots,[{id:'old',path:f.binding.value.namespace+'/old',files:1,logicalBytes:8}]);assert.deepEqual(sealed.value.outputContract,outputContract);assert.equal(sealed.value.outputQualification.semanticRoles,'producer-declaration');assert.deepEqual(sealed.value.outputQualification.holds,[]);assert.equal(readFileSync(join(f.output,'old/a.jar'),'utf8'),'obsolete');assert.equal(await retainedCapture(f.root,f.target,f.domain),undefined);
 const status=f.call('managed.status',{contextId:f.contextId,includeProfiles:true,maximumBytes:65536});assert.equal(status.ok,true);assert.equal(status.value.profiles.length,7);
});

async function preparedAutomatic(t,options={}){
 const f=await fixture(t,{...options,automatic:true,deferSeal:true}),observed=await f.inspect();
 const outputContract={formatVersion:1,runId:f.sealBase.id,requestDigest:f.sealBase.operation.requestDigest,snapshotDigest:observed.snapshot.snapshotDigest,profile:f.stream.profile,roots:observed.snapshot.roots.map(root=>({id:root.id,role:'staging',requiredBy:[],limitations:['Own generated fixture output; no exact environment promise.']})),tools:[{name:'Node',version:process.version,digest:digest(process.version)}],details:{kind:'native-command',escapedProcesses:'none'},evidence:f.evidence};
 const sealed=f.seal(observed,outputContract).value;f.write('participation.release',{id:sealed.participationId,session:f.session,operations:[sealed.operation],evidence:f.evidence});
 const run=f.kernel.ref(f.contextId,sealed.id),snapshot=f.store.read(f.contextId),basis=[...f.evidence.sources,run].map(ref=>({key:`ref:${ref.systemId}/${ref.contextId}/${ref.id}`,revision:f.kernel.lookup(snapshot,ref).digest}));
 const head={formatVersion:1,work:f.target,summary:'Keep useful finding, retire exact generated membership',state:'open',basis,findings:[],provisional:[],required:[],history:[],pendingOperations:[],nextAction:'Read current indexed availability',evidence:f.evidence,artifactFrontier:[{run,snapshotDigest:observed.snapshot.snapshotDigest,coverage:'declared-roots',roots:observed.snapshot.roots.map(root=>({id:root.id,disposition:root.id==='old'?'transient':'keep',releaseOf:[],reason:root.id==='old'?'Own terminal staging output no longer needed':'Still used until the later explicit release',evidence:f.evidence})),keepers:[{path:'keeper.txt',digest:f.policy.keepers[0].digest,evidence:f.evidence}],limitations:['Meaning only; no exact old bytes or environment replay retained.']}]};
 f.write('work.publish',{id:randomUUID(),historyId:randomUUID(),incidentId:f.target.incidentId,expectedIncidentDigest:f.store.read(f.contextId).controlState.incidents[f.target.incidentId].digest,head});
 const config={enabled:true,contextId:f.contextId,policyDigest:f.store.read(f.contextId).controlState.managedPolicies.current.digest},engine=new ManagedLifecycle(f.root,{kernel:f.kernel,principalId:f.ownerId,config:()=>config});t.after(()=>engine.close());await engine.reconcile();
 return {...f,engine,config,run};
}

test('automatic retirement streams frozen generations through the existing native method and keeps later arrivals',{skip:process.platform!=='darwin'},async t=>{
 const f=await preparedAutomatic(t,{files:131,generationFiles:65});
 const {ManagedRetirement}=await import('../runtime/managed-retirement.mjs'),worker=new ManagedRetirement(f.engine,f.domain);t.after(()=>worker.close());
 writeFileSync(join(f.output,'old/later.jar'),'A later arrival was never in the producer index');
 await worker.reconcile();const state=worker.state(f.contextId,f.run.id);assert.equal(state.state,'complete',JSON.stringify(state));assert.equal(state.confirmed,131);assert.equal(state.generation,3);assert.ok(state.calls>=state.generation&&state.calls<=f.stream.nativeRetirement.maximumCalls);assert.ok(state.charges.chargedActiveMillis>0);
 for(let i=0;i<131;i++)assert.equal(existsSync(join(f.output,'old',i?'b'+i+'.jar':'a.jar')),false);
 assert.equal(readFileSync(join(f.output,'old/later.jar'),'utf8'),'A later arrival was never in the producer index');assert.equal(readFileSync(join(f.output,'keeper.txt'),'utf8'),'retained');
 const before=f.store.read(f.contextId).context.revision;await worker.reconcile();assert.equal(f.store.read(f.contextId).context.revision,before);
 const restarted=new ManagedRetirement(f.engine,f.domain);t.after(()=>restarted.close());await restarted.reconcile();assert.equal(f.store.read(f.contextId).context.revision,before);
 const current=await captureRead(f.root,{target:f.target,cohort:{},maximumBytes:65536},f.domain);assert.equal(current.cohort.members[0].availability,'intentionally-retired');assert.equal(f.store.read(f.contextId).controlState.incidents[f.target.incidentId].value.status,'open');
 const status=f.call('managed.status',{contextId:f.contextId,sections:['maintenance'],streamIds:[f.stream.id],maximumBytes:65536});assert.equal(status.ok,true,JSON.stringify(status));assert.equal(status.value.maintenance.length,1);assert.equal(status.value.maintenance[0].confirmedCompletedGenerations,3);assert.equal(status.value.maintenance[0].confirmedMembers,131);assert.equal(status.value.maintenance[0].state,'complete');
 // A fresh actual producer resumes the next useful task from the retained
 // input, without restoring any intentionally retired old environment.
 const nextOutput=join(f.output,'next');mkdirSync(nextOutput);const stream={...f.stream,revision:2,outputRoots:[{...f.stream.outputRoots[0],path:nextOutput}]};f.write('stream.configure',{stream});
 const participationId=randomUUID();f.write('participation.claim',{id:participationId,session:f.session,work:f.target,role:'produce',resources:[{kind:'stream',streamId:f.stream.id,revision:2}],evidence:f.evidence});
 const next=f.write('stream.begin',{id:randomUUID(),streamId:f.stream.id,session:f.session,participationId,sourceBasis:[],invocation:{argv:[realpathSync(process.execPath),'-e',"const f=require('node:fs');f.writeFileSync("+JSON.stringify(join(nextOutput,'continued.txt'))+",f.readFileSync("+JSON.stringify(join(f.output,'keeper.txt'))+",'utf8')+' next task');"],environment:{},secretsExcluded:true},expectedOutputBytes:1024,evidence:f.evidence});
 const resumed=await f.producer.execute({contextId:f.contextId,id:next.value.id});assert.equal(resumed.operation.state,'succeeded');assert.equal(readFileSync(join(nextOutput,'continued.txt'),'utf8'),'retained next task');
});

test('non-Darwin managed output supports inspection but refuses native effects without publishing or removing files',{skip:process.platform==='darwin'},async t=>{
 const f=await fixture(t),observed=await f.inspect(),plan=await f.plan(observed);
 assert.equal(observed.snapshot.coverage,'complete');assert.equal(observed.snapshot.files,1);
 const before=f.store.read(f.contextId).context.revision;
 await assert.rejects(applyCaptureCohort(f.root,plan,f.domain),error=>error.code==='CAPABILITY_UNAVAILABLE'&&error.retry==='never');
 assert.equal(f.store.read(f.contextId).context.revision,before,'Unsupported effects publish no pending disposition');
 assert.equal(await retainedCapture(f.root,f.target,f.domain),undefined);
 assert.equal(readFileSync(join(f.output,'old/a.jar'),'utf8'),'obsolete');assert.equal(readFileSync(join(f.output,'keeper.txt'),'utf8'),'retained');
});

test('a short final native window uses remaining campaign time without resetting its deadline',{skip:process.platform!=='darwin'},async t=>{
 const f=await preparedAutomatic(t),{ManagedRetirement}=await import('../runtime/managed-retirement.mjs'),worker=new ManagedRetirement(f.engine,f.domain);t.after(()=>worker.close());
 const current=worker.current.bind(worker);let originalDeadline;
 worker.current=(...args)=>{const basis=current(...args),state=worker.state(f.contextId,f.run.id);if(state?.state==='planned'&&state.calls===0){originalDeadline=state.deadline;f.engine.now=()=>originalDeadline-55000;assert.ok(55000<basis.frame.limits.maximumMillis);assert.ok(55000>basis.frame.limits.recoveryReserveMillis);}return basis;};
 await worker.reconcile();const state=worker.state(f.contextId,f.run.id);assert.equal(state.state,'complete');assert.equal(state.confirmed,1);assert.equal(state.calls,1);assert.equal(state.deadline,originalDeadline);assert.equal(readFileSync(join(f.output,'keeper.txt'),'utf8'),'retained');
});

test('automatic retirement holds a changed frozen member and cannot adopt pre-existing output',async t=>{
 const f=await preparedAutomatic(t),{ManagedRetirement}=await import('../runtime/managed-retirement.mjs'),worker=new ManagedRetirement(f.engine,f.domain);t.after(()=>worker.close());
 writeFileSync(join(f.output,'old/a.jar'),'changed replacement bytes');await assert.rejects(worker.reconcile(),/frozen producer member changed/);assert.equal(worker.state(f.contextId,f.run.id).state,'held');assert.equal(readFileSync(join(f.output,'old/a.jar'),'utf8'),'changed replacement bytes');assert.equal(await retainedCapture(f.root,f.target,f.domain),undefined);
 const existing=await preparedAutomatic(t,{preexisting:true}),blocked=new ManagedRetirement(existing.engine,existing.domain);t.after(()=>blocked.close());await assert.rejects(blocked.reconcile(),/empty-output observation/);assert.equal(readFileSync(join(existing.output,'legacy.txt'),'utf8'),'Existing bytes are not automatically adopted');assert.equal(await retainedCapture(existing.root,existing.target,existing.domain),undefined);
});

test('automatic next-generation preparation failure cannot recount the completed prior generation',{skip:process.platform!=='darwin'},async t=>{
 const f=await preparedAutomatic(t,{files:3}),{ManagedRetirement}=await import('../runtime/managed-retirement.mjs'),worker=new ManagedRetirement(f.engine,f.domain);t.after(()=>worker.close());
 const original=worker.generation.bind(worker);let calls=0,remainingPath;worker.generation=(...args)=>{if(++calls===2){remainingPath=worker.originalSnapshot(args[0]).snapshot;remainingPath=withCohortIndex(remainingPath,db=>db.prepare('SELECT path FROM members WHERE position>=? ORDER BY position LIMIT 1').get(args[1].cursor).path);writeFileSync(remainingPath,'A changed remaining original');}return original(...args);};
 await assert.rejects(worker.reconcile(),/frozen producer member changed/);const state=worker.state(f.contextId,f.run.id);assert.equal(state.state,'held');assert.equal(state.confirmed,2);assert.equal(state.observedConfirmed,2,'The prior native completion must not be added a second time during the next preparation failure');assert.equal(readFileSync(remainingPath,'utf8'),'A changed remaining original');
});

test('separately recovered original native completion settles managed status without another dispatch',{skip:process.platform!=='darwin'},async t=>{
 const f=await preparedAutomatic(t),{ManagedRetirement}=await import('../runtime/managed-retirement.mjs');let lost=false;
 const domain=async(method,input)=>{const value=await f.domain(method,input);if(!lost&&method==='graph.transact'&&input.idempotencyKey.endsWith(':cohort-effect')){lost=true;throw new DomainError('OUTCOME_UNKNOWN','Owned lost acknowledgment after committed native effect evidence','reconcile');}return value;};
 const worker=new ManagedRetirement(f.engine,domain);t.after(()=>worker.close());await assert.rejects(worker.reconcile(),/Owned lost acknowledgment/);const held=worker.state(f.contextId,f.run.id);assert.equal(held.state,'held');assert.equal(held.observedConfirmed,1);assert.equal(held.confirmed,0);
 const plan=JSON.parse(readFileSync(join(held.controlDirectory,'plan.json'),'utf8'));const recovered=await applyCaptureCohort(f.root,plan,f.domain,{reconcile:true});assert.equal(recovered.state,'complete');
 await worker.reconcile();const settled=worker.state(f.contextId,f.run.id);assert.equal(settled.state,'complete');assert.equal(settled.externalRecovery,true);assert.equal(settled.confirmed,1);assert.equal(settled.observedConfirmed,1);assert.equal(settled.calls,held.calls);assert.equal(settled.operationId,plan.id);assert.equal(readFileSync(join(f.output,'keeper.txt'),'utf8'),'retained');
 const revision=f.store.read(f.contextId).context.revision;await worker.reconcile();assert.equal(f.store.read(f.contextId).context.revision,revision,'A settled original is not dispatched or accounted twice');
});

test('automatic reader admission hold rests unchanged and reopens only after actual release',async t=>{
 const f=await preparedAutomatic(t),{ManagedRetirement}=await import('../runtime/managed-retirement.mjs'),worker=new ManagedRetirement(f.engine,f.domain);t.after(()=>worker.close());
 const readerId=randomUUID();f.write('participation.claim',{id:readerId,session:f.session,work:f.target,role:'read',resources:[{kind:'checkout',checkoutId:f.stream.checkoutId,generation:1,components:['generated','old'],recursive:true}],evidence:f.evidence});
 await assert.rejects(worker.reconcile(),/known reader/);const blocked=worker.state(f.contextId,f.run.id);assert.equal(blocked.effect,'none');assert.equal(blocked.operationId,undefined);const revision=f.store.read(f.contextId).context.revision;await worker.reconcile();assert.equal(f.store.read(f.contextId).context.revision,revision,'An unchanged admission hold must not poll or replace itself');
 f.write('participation.release',{id:readerId,session:f.session,operations:[],evidence:f.evidence});
 if(process.platform==='darwin'){await worker.reconcile();assert.equal(worker.state(f.contextId,f.run.id).state,'complete');assert.equal(existsSync(join(f.output,'old/a.jar')),false);}
 else {await assert.rejects(worker.reconcile(),error=>error.code==='CAPABILITY_UNAVAILABLE');assert.equal(readFileSync(join(f.output,'old/a.jar'),'utf8'),'obsolete');assert.equal(await retainedCapture(f.root,f.target,f.domain),undefined);}
 assert.equal(readFileSync(join(f.output,'keeper.txt'),'utf8'),'retained');
});

test('a later accepted root release starts a distinct scope and carries prior native counters',{skip:process.platform!=='darwin'},async t=>{
 const f=await preparedAutomatic(t,{dualRoots:true}),{ManagedRetirement}=await import('../runtime/managed-retirement.mjs'),worker=new ManagedRetirement(f.engine,f.domain);t.after(()=>worker.close());await worker.reconcile();
 const first=worker.state(f.contextId,f.run.id);assert.equal(first.state,'complete');assert.equal(first.confirmed,1);assert.deepEqual(first.coveredRootIds,['old']);assert.equal(readFileSync(join(f.output,'extra/next.jar'),'utf8'),'Later released output');
 const snapshot=f.store.read(f.contextId),head=structuredClone(snapshot.controlState.workHeads[snapshot.controlState.currentWorkHeads[f.target.incidentId].id].value);head.artifactFrontier[0].roots.find(root=>root.id==='extra').disposition='transient';head.artifactFrontier[0].roots.find(root=>root.id==='extra').reason='The later useful review completed; this distinct original root is now released';
 f.write('work.publish',{id:randomUUID(),historyId:randomUUID(),incidentId:f.target.incidentId,expectedIncidentDigest:snapshot.controlState.incidents[f.target.incidentId].digest,head});await f.engine.reconcile();await worker.reconcile();
 const current=worker.state(f.contextId,f.run.id);assert.equal(current.state,'complete');assert.equal(current.confirmed,2);assert.equal(current.calls,first.calls+1);assert.ok(current.charges.chargedActiveMillis>first.charges.chargedActiveMillis);assert.notEqual(current.epochId,first.epochId);assert.deepEqual(current.coveredRootIds,['extra','old']);assert.equal(existsSync(join(f.output,'extra/next.jar')),false);assert.equal(readFileSync(join(f.output,'keeper.txt'),'utf8'),'retained');
 const revision=f.store.read(f.contextId).context.revision;await worker.reconcile();assert.equal(f.store.read(f.contextId).context.revision,revision);assert.deepEqual(f.call('control.get',{contextId:f.contextId,ref:current.previousEpoch.ref}).value.value,first);
});

test('current typed raw and identity uses hold retirement while meaning-only history does not pin the old environment',async t=>{
 const f=await preparedAutomatic(t),consumerId=randomUUID();f.write('incident.create',{id:consumerId,incident});
 const basis=[f.run,...f.evidence.sources].map(ref=>({key:`ref:${ref.systemId}/${ref.contextId}/${ref.id}`,revision:f.kernel.lookup(f.store.read(f.contextId),ref).digest})),use={run:f.run,rootIds:['old'],use:'support',requires:['bytes','inode','ctime'],reason:'Actual current raw comparison with a fixed physical identity requirement',evidence:f.evidence};
 const head={formatVersion:1,work:{...f.target,incidentId:consumerId},summary:'Consumer raw support',state:'open',basis,findings:[],provisional:[],required:[{ref:f.run,use:'support',qualification:'Explicit original raw requirement',availability:'present'}],history:[],pendingOperations:[],nextAction:'Finish the raw comparison',evidence:f.evidence,artifactUses:[use]};
 const publish=head=>{const selected=new Map(head.basis.map(row=>[row.key,row]));for(const {ref}of head.required)selected.set(`ref:${ref.systemId}/${ref.contextId}/${ref.id}`,{key:`ref:${ref.systemId}/${ref.contextId}/${ref.id}`,revision:f.kernel.lookup(f.store.read(f.contextId),ref).digest});return f.write('work.publish',{id:randomUUID(),historyId:randomUUID(),incidentId:consumerId,expectedIncidentDigest:f.store.read(f.contextId).controlState.incidents[consumerId].digest,head:{...head,basis:[...selected.values()]}});};
 const original=publish(head);await f.engine.reconcile();let review=f.store.read(f.contextId).controlState.managedEvents['lifecycle:'+f.run.id].value;assert.equal(review.roots[0].decision,'held');assert.match(review.roots[0].reason,/positive identity obligation/);
 let status=f.call('managed.status',{contextId:f.contextId,includeUseIndex:true,sections:[],maximumBytes:65536});assert.equal(status.ok,true,JSON.stringify(status));assert.equal(status.value.useIndex.complete,true);assert.deepEqual(status.value.useIndex.required[0].requires,['bytes','inode','ctime']);
 const meaning={...head,summary:'Retained finding; raw comparison deliberately withdrawn',required:[{...head.required[0],use:'historical',availability:'historical'}],artifactUses:[{...use,use:'mention',requires:[],reason:'Only the source-attributed finding is still required'}]};publish(meaning);await f.engine.reconcile();review=f.store.read(f.contextId).controlState.managedEvents['lifecycle:'+f.run.id].value;assert.equal(review.state,'prepared');
 // Explicit recovery of the old head restores its positive raw closure; its
 // mere presence in immutable history did not do so.
 publish({...meaning,required:[{ref:original.value.current,use:'recovery',qualification:'Keep the original raw-comparison recovery promise',availability:'present'}]});await f.engine.reconcile();review=f.store.read(f.contextId).controlState.managedEvents['lifecycle:'+f.run.id].value;assert.equal(review.roots[0].decision,'held');
 const {buildManagedUseIndex}=await import('../runtime/managed-use-index.mjs'),snapshot=f.store.read(f.contextId),access=f.kernel.authorize(snapshot,'managed.status',f.ownerId,{contextId:f.contextId}),small=buildManagedUseIndex(f.kernel,snapshot,access,{maximumBytes:1});assert.equal(small.complete,false);assert.ok(small.gaps.length);assert.equal(readFileSync(join(f.output,'old/a.jar'),'utf8'),'obsolete');
});

test('managed producer output uses current native inspection, retirement and logical availability without copying its environment',{skip:process.platform!=='darwin'},async t=>{
 const f=await fixture(t),inspected=await f.inspect();assert.equal(inspected.snapshot.files,1);assert.equal(inspected.snapshot.metrics.readBytes,16);const plan=await f.plan(inspected);assert.equal(plan.admission.managedNamespace.binding.digest,f.binding.digest);
 const done=await applyCaptureCohort(f.root,plan,f.domain);assert.equal(done.state,'complete');assert.equal(done.confirmed,1);assert.equal(existsSync(join(f.output,'old/a.jar')),false);assert.equal(readFileSync(join(f.output,'keeper.txt'),'utf8'),'retained');
 const current=await retainedCapture(f.root,f.target,f.domain);assert.equal(current.manifest.formatVersion,5);assert.equal(captureSchema(current.manifest).version,'5');validateCaptureManifest(current.manifest);
 assert.throws(()=>validateSurface('CaptureIndexedManifest',current.manifest));await assert.rejects(captureRead(f.root,{target:f.target},f.domain),/qualified current reader/);
 const first=await captureRead(f.root,{target:f.target,cohort:{},maximumBytes:65536},f.domain);assert.equal(first.cohort.members[0].availability,'intentionally-retired');assert.equal(first.cohort.members[0].currentPath,join(f.output,'old/a.jar'));
 const oldSnapshot=canonical(first.cohort.snapshot),moved=f.relocate(),packet=await captureRead(f.root,{target:f.target,cohort:{},maximumBytes:65536},f.domain);assert.equal(canonical(packet.cohort.snapshot),oldSnapshot);assert.equal(packet.cohort.members[0].member.path,join(f.output,'old/a.jar'));assert.equal(packet.cohort.members[0].currentPath,join(moved.path,'old/a.jar'));assert.equal(packet.cohort.members[0].availability,'intentionally-retired');
 writeFileSync(join(moved.path,'old/a.jar'),'replacement');const changed=await captureRead(f.root,{target:f.target,cohort:{},maximumBytes:65536},f.domain);assert.equal(changed.cohort.members[0].availability,'unexpectedly-present');
 f.policy.namespaceBinding={ref:moved.binding.ref,digest:moved.binding.digest};f.save();const nextSnapshot=await f.inspect(),nextPlan=await f.plan(nextSnapshot),next=await applyCaptureCohort(f.root,nextPlan,f.domain);assert.equal(next.state,'complete');
 const earlier=await captureRead(f.root,{target:f.target,cohort:{operationId:plan.id},maximumBytes:65536},f.domain);assert.equal(canonical(earlier.cohort.snapshot),oldSnapshot);assert.equal(earlier.cohort.members[0].currentDisposition.operationId,nextPlan.id);assert.equal(earlier.cohort.members[0].availability,'intentionally-retired');assert.equal(readFileSync(join(moved.path,'keeper.txt'),'utf8'),'retained');
});

test('canonical coordination and incident output scopes use native retirement without broad parent enrollment',{skip:process.platform!=='darwin'},async t=>{
 for(const outputNamespace of ['coordination','incident-captures']){
  const f=await fixture(t,{outputNamespace});assert.equal(f.binding.value.nativeScope.kind,outputNamespace);
  const observed=await f.inspect(),plan=await f.plan(observed),done=await applyCaptureCohort(f.root,plan,f.domain);assert.equal(done.state,'complete');assert.equal(done.confirmed,1);assert.equal(existsSync(join(f.output,'old/a.jar')),false);assert.equal(readFileSync(join(f.output,'keeper.txt'),'utf8'),'retained');
  const current=await captureRead(f.root,{target:f.target,cohort:{},maximumBytes:65536},f.domain);assert.equal(current.cohort.members[0].availability,'intentionally-retired');
 }
});

test('managed policy withdrawal and a late cooperative writer cannot be bypassed with an old snapshot',async t=>{
 const f=await fixture(t),snapshot=await f.inspect();assert.equal(snapshot.snapshot.coverage,'complete');const writer=f.write('participation.claim',{id:randomUUID(),session:f.session,work:f.target,role:'edit',resources:[{kind:'checkout',checkoutId:f.stream.checkoutId,generation:1,components:['generated'],recursive:true}],evidence:f.evidence});assert.equal(writer.ok,true);
 await assert.rejects(f.plan(snapshot),/cooperative writer/);assert.equal(readFileSync(join(f.output,'old/a.jar'),'utf8'),'obsolete');
 assert.equal(f.write('managed.configure',{policy:{...f.hostPolicy,revision:2,roots:[{...f.hostPolicy.roots[0],read:false,produce:false,retire:false}]}}).ok,true);
 await assert.rejects(f.inspect(),/withdrew/);assert.equal(existsSync(join(f.output,'old/a.jar')),true);
});

test('a same-object locator move preserves history but never retargets an already planned physical operation',async t=>{
 const f=await fixture(t),snapshot=await f.inspect(),plan=await f.plan(snapshot),moved=f.relocate();
 await assert.rejects(applyCaptureCohort(f.root,plan,f.domain),process.platform==='darwin'?/current artifact locator|Snapshot root|namespace changed/:error=>error.code==='CAPABILITY_UNAVAILABLE');
 assert.equal(readFileSync(join(moved.path,'old/a.jar'),'utf8'),'obsolete');assert.equal(await retainedCapture(f.root,f.target,f.domain),undefined);
});

test('new managed representation leaves the stored format4 schema unchanged',()=>{
 // Frozen baseline digest from the actual pre-managed binding closure.
 assert.equal(digest(catalog.surfaceSchemas.CaptureIndexedManifest),'sha256:bec1c645a75431766bf7d41218f29421a9044e25baf7e3fd8260d8b1ae91b050');
});

test('seven profile declaration contracts retain distinct runtime, review, provider and recovery conditions',()=>{
 const ref={systemId:randomUUID(),contextId:randomUUID(),id:randomUUID()},h=digest('owned-declaration-case'),cases=[
  [{kind:'native-command',escapedProcesses:'none'},{kind:'native-command',escapedProcesses:'unknown'}],
  [{kind:'gradle-java',tasks:[':test'],runtime:'build-only'},{kind:'gradle-java',tasks:[':test'],runtime:'client'}],
  [{kind:'native-review',fixtureId:'owned',observerDigest:h,review:'reviewed',witnesses:[ref]},{kind:'native-review',fixtureId:'owned',observerDigest:h,review:'pending',witnesses:[]}],
  [{kind:'node-web',product:'private-preview',browser:'closed'},{kind:'node-web',product:'issued',browser:'closed'}],
  [{kind:'edge-deployment',requestDigest:h,provider:'verified',receipt:ref},{kind:'edge-deployment',requestDigest:h,provider:'accepted'}],
  [{kind:'cargo-package',products:[ref],lockProtocol:'Explicit fixture-only protocol declaration',operation:'settled'},{kind:'cargo-package',products:[ref],lockProtocol:'',operation:'unknown'}],
  [{kind:'formal-model',ruleDigest:h,modelDigest:h,toolchainDigest:h,result:'counterexample',counterexamples:[ref]},{kind:'formal-model',ruleDigest:h,modelDigest:h,toolchainDigest:h,result:'counterexample',counterexamples:[]}]
 ];
 for(const [known,held] of cases){
  const profile=managedProducerProfiles().find(value=>value.name===known.kind),run={id:randomUUID(),requestDigest:h,profile},index={snapshotDigest:h,observedRoots:[{id:'generated'}]},stream={profile};
  const declaration={formatVersion:1,runId:run.id,requestDigest:h,snapshotDigest:h,profile,roots:[{id:'generated',role:'staging',requiredBy:[],limitations:['Only declared role; not an effect admission.']}],tools:[{name:'Declared tool',version:'1',digest:h}],details:known,evidence:{sources:[ref],method:'Pure declared-facts case, not actual tool execution',artifactDigests:[]}};
  const admitted=qualifyProducerOutput(declaration,{run,stream,index,terminal:true});assert.equal(admitted.roots[0].decision,'declaration-current');assert.equal(admitted.semanticRoles,'producer-declaration');
  assert.equal(qualifyProducerOutput({...declaration,details:held},{run,stream,index,terminal:true}).roots[0].decision,'profile-condition-held');
  assert.equal(qualifyProducerOutput({...declaration,roots:[{...declaration.roots[0],role:'source'}]},{run,stream,index,terminal:true}).roots[0].decision,'role-held');
  assert.equal(qualifyProducerOutput({...declaration,roots:[{...declaration.roots[0],requiredBy:[ref]}]},{run,stream,index,terminal:true}).roots[0].decision,'dependency-held');
  assert.throws(()=>qualifyProducerOutput({...declaration,profile:{...profile,semanticDigest:digest('different-contract')}},{run,stream,index,terminal:true}),/installed compatible/);
 }
});

test('changing a stream profile retains its old version and cannot reinterpret an already completed producer',async t=>{
 const f=await fixture(t),before=f.store.read(f.contextId).controlState.streams[f.stream.id],profile=managedProducerProfiles().find(value=>value.name==='formal-model');
 assert.equal(f.write('managed.configure',{policy:{...f.hostPolicy,revision:2,profiles:[f.stream.profile,profile]}}).ok,true);
 assert.equal(f.write('stream.configure',{stream:{...f.stream,revision:2,profile}}).ok,true);
 const snapshot=f.store.read(f.contextId),run=snapshot.controlState.streamRuns[f.sealBase.id].value,historical=snapshot.controlState.managedEvents[run.streamBasis.ref.id];assert.equal(historical.digest,run.streamBasis.digest);assert.deepEqual(historical.value.stream,before);assert.deepEqual(run.profile,f.stream.profile);
 const selected=f.call('artifact.resolve',{contextId:f.contextId,id:f.binding.ref.id,effect:'retire'});assert.equal(selected.ok,true);assert.equal(selected.value.admitted,false);assert.match(selected.value.reasons.join(' '),/original producer profile/);assert.equal(readFileSync(join(f.output,'old/a.jar'),'utf8'),'obsolete');
});

test('current evidence head drives bounded preparation and fences stale native effect admission',async t=>{
 const f=await fixture(t,{deferSeal:true}),observed=await f.inspect(),outputContract={formatVersion:1,runId:f.sealBase.id,requestDigest:f.sealBase.operation.requestDigest,snapshotDigest:observed.snapshot.snapshotDigest,profile:f.stream.profile,roots:[{id:'old',role:'staging',requiredBy:[],limitations:['Selected explicit own fixture staging']}],tools:[{name:'Node',version:process.version,digest:digest(process.version)}],details:{kind:'native-command',escapedProcesses:'none'},evidence:f.evidence},sealed=f.seal(observed,outputContract),run=f.kernel.ref(f.contextId,sealed.value.id);
 // The fixture's early release was uncertain while this run awaited sealing.
 // Settle that original participation explicitly after its actual sealed receipt.
 assert.equal(f.write('participation.release',{id:sealed.value.participationId,session:f.session,operations:[sealed.value.operation],evidence:f.evidence}).value.state,'released');
 const config={enabled:true,contextId:f.contextId,policyDigest:f.store.read(f.contextId).controlState.managedPolicies.current.digest},engine=new ManagedLifecycle(f.root,{kernel:f.kernel,principalId:f.ownerId,config:()=>config});t.after(()=>engine.close());
 await engine.reconcile();const originalHold=f.store.read(f.contextId).controlState.managedEvents['lifecycle:'+run.id];assert.equal(originalHold.value.state,'held');assert.match(originalHold.value.holds.join(' '),/Select the useful evidence/);assert.deepEqual(f.store.read(f.contextId).controlState.managedEvents['lifecycle-pending:'+f.stream.id].value.runIds,[]);
 const selection={run,snapshotDigest:observed.snapshot.snapshotDigest,coverage:'declared-roots',roots:[{id:'old',disposition:'transient',releaseOf:[],reason:'Own obsolete generated test output; selected keeper remains.',evidence:f.evidence}],keepers:[{path:'keeper.txt',digest:f.policy.keepers[0].digest,evidence:f.evidence}],limitations:['Exact old replay is not promised; current native admission and all reader/claim/security checks remain separate.']};
 const basis=[...f.evidence.sources,run].map(ref=>({key:`ref:${ref.systemId}/${ref.contextId}/${ref.id}`,revision:f.kernel.lookup(f.store.read(f.contextId),ref).digest}));
 const head={formatVersion:1,work:f.target,summary:'Attributable generated-output disposition',state:'open',basis,findings:[],provisional:[],required:[],history:[],pendingOperations:[],nextAction:'Prepare only the exact admitted native scope',evidence:f.evidence,artifactFrontier:[selection]};
 const input=()=>({contextId:f.contextId,id:randomUUID(),historyId:randomUUID(),incidentId:f.target.incidentId,expectedIncidentDigest:f.store.read(f.contextId).controlState.incidents[f.target.incidentId].digest,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),head});
 const bad={...input(),head:{...head,artifactFrontier:[{...selection,roots:[]}]}};const refused=f.call('work.publish',bad);assert.equal(refused.ok,false);assert.equal(refused.error.code,'IDENTITY_CONFLICT');assert.equal(f.store.read(f.contextId).controlState.currentWorkHeads?.[f.target.incidentId],undefined);
 const saved=f.call('work.publish',input());assert.equal(saved.ok,true,JSON.stringify(saved));const current=f.call('control.get',{contextId:f.contextId,ref:saved.value.current});assert.equal(current.ok,true);assert.deepEqual(current.value.value.artifactFrontier,[selection]);
 await engine.reconcile();let snapshot=f.store.read(f.contextId),prepared=snapshot.controlState.managedEvents['lifecycle:'+run.id];assert.equal(prepared.value.state,'prepared');assert.equal(prepared.value.roots[0].decision,'meaning-prepared');assert.equal(prepared.value.nativeEffectAdmitted,false);assert.deepEqual(f.call('control.get',{contextId:f.contextId,ref:originalHold.ref}).value,originalHold);
 const unchanged=snapshot.context.revision;await engine.reconcile();assert.equal(f.store.read(f.contextId).context.revision,unchanged);assert.deepEqual(engine.coverage(),{preparation:true,production:true,retirement:false,partialFeatures:['production']});assert.deepEqual(engine.observed(f.session),['preparation']);
 const permit={ref:prepared.ref,digest:prepared.digest},roots=f.policy.roots.map(({id,path})=>({id,path}));const admitted=f.call('artifact.resolve',{contextId:f.contextId,id:f.binding.ref.id,effect:'retire',review:permit,roots});assert.equal(admitted.ok,true,JSON.stringify(admitted));assert.equal(admitted.value.admitted,true,JSON.stringify(admitted));
 const outside=f.call('artifact.resolve',{contextId:f.contextId,id:f.binding.ref.id,effect:'retire',review:permit,roots:[{id:'old',path:f.binding.value.namespace+'/keeper.txt'}]});assert.equal(outside.ok,true);assert.equal(outside.value.admitted,false);assert.match(outside.value.reasons.join(' '),/exact prepared root/);
 f.policy.namespaceBinding.review=permit;f.save();const guardedPlan=await f.plan(await f.inspect());assert.deepEqual(guardedPlan.admission.managedNamespace.binding.review,permit);
 // The persisted current review is recovered without a duplicate preparation.
 const restored=new ManagedLifecycle(f.root,{kernel:f.kernel,principalId:f.ownerId,config:()=>config});t.after(()=>restored.close());await restored.reconcile();assert.equal(f.store.read(f.contextId).context.revision,unchanged);
 // A current stream grace change is a new basis, not a reason to discard the
 // original preparation or perform an effect during this metadata pass.
 const sealTime=Date.parse(snapshot.controlState.streamRuns[run.id].recordedAt);assert.equal(f.write('stream.configure',{stream:{...f.stream,revision:2,retention:{...f.stream.retention,minimumGraceMillis:1000}}}).ok,true);
 engine.now=()=>sealTime+1;await engine.reconcile();assert.equal(f.store.read(f.contextId).controlState.managedEvents['lifecycle:'+run.id].value.state,'grace');assert.equal(engine.nextDelay(),999);engine.now=()=>sealTime+1001;await engine.reconcile();assert.equal(f.store.read(f.contextId).controlState.managedEvents['lifecycle:'+run.id].value.state,'prepared');
 const original=f.store.read(f.contextId).controlState.incidents[f.target.incidentId].value;assert.equal(f.write('incident.update',{incidentId:f.target.incidentId,incident:{...original,purpose:'Changed actual consumer purpose'},evidence:f.evidence}).ok,true);await engine.reconcile();prepared=f.store.read(f.contextId).controlState.managedEvents['lifecycle:'+run.id];assert.equal(prepared.value.state,'held');assert.match(prepared.value.holds.join(' '),/current evidence head/);
 const stale=f.call('artifact.resolve',{contextId:f.contextId,id:f.binding.ref.id,effect:'retire',review:permit});assert.equal(stale.ok,true);assert.equal(stale.value.admitted,false);assert.match(stale.value.reasons.join(' '),/Prepared lifecycle meaning changed/);await assert.rejects(applyCaptureCohort(f.root,guardedPlan,f.domain),process.platform==='darwin'?/Prepared lifecycle meaning changed/:error=>error.code==='CAPABILITY_UNAVAILABLE');
 // A policy refresh or daemon restart cannot reset the already spent hourly
 // preparation budget. Disabling clears a due grace/rate timer as well.
 engine.now=()=>Date.now();assert.equal(f.write('managed.configure',{policy:{...f.hostPolicy,revision:2,resources:{...f.hostPolicy.resources,maximumPreparationsPerHour:1}}}).ok,true);config.policyDigest=f.store.read(f.contextId).controlState.managedPolicies.current.digest;
 const charged=f.store.read(f.contextId).controlState.managedEvents['lifecycle-budget'].value;await assert.rejects(engine.reconcile(),/persisted hourly window/);const budgetRef=f.store.read(f.contextId).controlState.managedEvents['lifecycle-budget'];assert.deepEqual(budgetRef.value,charged);assert.ok(engine.nextDelay()>0);
 const restarted=new ManagedLifecycle(f.root,{kernel:f.kernel,principalId:f.ownerId,config:()=>config});t.after(()=>restarted.close());await assert.rejects(restarted.reconcile(),/persisted hourly window/);assert.deepEqual(f.store.read(f.contextId).controlState.managedEvents['lifecycle-budget'],budgetRef);config.enabled=false;await restarted.reconcile();assert.equal(restarted.nextDelay(),null);
 assert.equal(f.store.read(f.contextId).controlState.incidents[f.target.incidentId].value.status,'open');assert.equal(await retainedCapture(f.root,f.target,f.domain),undefined);assert.equal(readFileSync(join(f.output,'old/a.jar'),'utf8'),'obsolete');assert.equal(readFileSync(join(f.output,'keeper.txt'),'utf8'),'retained');
});

test('a disabled producer stream keeps original indexed evidence readable and holds new retirement',async t=>{
 const f=await fixture(t),before=f.store.read(f.contextId).controlState.streamRuns[f.sealBase.id].value,version=f.call('control.get',{contextId:f.contextId,ref:before.streamBasis.ref});assert.equal(version.ok,true);assert.equal(version.value.digest,before.streamBasis.digest);assert.equal(version.value.value.stream.value.revision,1);
 assert.equal(f.write('stream.configure',{stream:{...f.stream,revision:2,enabled:false}}).ok,true);
 assert.deepEqual(f.call('control.get',{contextId:f.contextId,ref:before.streamBasis.ref}).value,version.value);
 const read=f.call('artifact.resolve',{contextId:f.contextId,id:f.binding.ref.id,effect:'read'}),retire=f.call('artifact.resolve',{contextId:f.contextId,id:f.binding.ref.id,effect:'retire'});assert.equal(read.ok,true);assert.equal(read.value.admitted,true);assert.equal(retire.ok,true);assert.equal(retire.value.admitted,false);assert.match(retire.value.reasons.join(' '),/disabled stream/);assert.equal(readFileSync(join(f.output,'old/a.jar'),'utf8'),'obsolete');
});

test('native retirement resources are independently adopted and original producer origin is not retroactively rewritten',async t=>{
 const f=await fixture(t,{preexisting:true}),run=f.store.read(f.contextId).controlState.streamRuns[f.sealBase.id].value;
 assert.equal(run.outputOrigins.length,1);assert.equal(run.outputOrigins[0].state,'pre-existing');assert.equal(run.outputOrigins[0].id,'out');assert.equal(run.outputOrigins[0].path,f.output);assert.equal(readFileSync(join(f.output,'legacy.txt'),'utf8'),'Existing bytes are not automatically adopted');
 const original=f.call('control.get',{contextId:f.contextId,ref:run.policyBasis.ref});assert.equal(original.ok,true);assert.equal(original.value.digest,run.policyBasis.digest);assert.equal(original.value.value.nativeRetirement,undefined);
 const frame={limits:{...limits,minimumFreeBytes:managedDefaultResources.minimumAvailableBytes},maximumGenerationFiles:4096,maximumCalls:8,maximumCampaignMillis:120000};
 const rejected=f.call('managed.configure',{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),policy:{...f.hostPolicy,revision:2,nativeRetirement:{...frame,limits:{...frame.limits,minimumFreeBytes:0}}}});assert.equal(rejected.ok,false);assert.equal(rejected.error.code,'FORBIDDEN');
 assert.equal(f.write('managed.configure',{policy:{...f.hostPolicy,revision:2,nativeRetirement:frame}}).ok,true);
 assert.deepEqual(f.call('control.get',{contextId:f.contextId,ref:run.policyBasis.ref}).value,original.value);assert.deepEqual(f.store.read(f.contextId).controlState.streamRuns[run.id].value.outputOrigins,run.outputOrigins);
 const refused=f.call('stream.configure',{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),stream:{...f.stream,revision:2,nativeRetirement:{...frame,limits:{...frame.limits,maximumMillis:frame.limits.maximumMillis+1}}}});assert.equal(refused.ok,false);assert.equal(refused.error.code,'FORBIDDEN');
 assert.equal(f.write('stream.configure',{stream:{...f.stream,revision:2,nativeRetirement:{...frame,limits:{...frame.limits,residentMembers:32}}}}).ok,true);
 assert.equal(f.store.read(f.contextId).controlState.managedPolicies.current.value.nativeRetirement.limits.maximumRssBytes,frame.limits.maximumRssBytes);assert.equal(f.store.read(f.contextId).controlState.streamRuns[run.id].value.profile.name,'native-command');
});

test('successive producer roots share one capture history while each original namespace remains independently qualified',{skip:process.platform!=='darwin'},async t=>{
 const f=await fixture(t,{legacyHeads:true}),nextOutput=f.output+'-next';mkdirSync(nextOutput);
 assert.equal(f.write('stream.configure',{stream:{...f.stream,revision:2,outputRoots:[{...f.stream.outputRoots[0],path:nextOutput}]}}).ok,true);
 const original=f.call('artifact.resolve',{contextId:f.contextId,id:f.binding.ref.id,effect:'retire'});assert.equal(original.ok,true);assert.equal(original.value.admitted,true,JSON.stringify(original));assert.equal(original.value.location.path,f.output);
 const participationId=randomUUID();assert.equal(f.write('participation.claim',{id:participationId,session:f.session,work:f.target,role:'produce',resources:[{kind:'stream',streamId:f.stream.id,revision:2}],evidence:f.evidence}).ok,true);
 const begun=f.write('stream.begin',{id:randomUUID(),streamId:f.stream.id,session:f.session,participationId,sourceBasis:[],invocation:{argv:[realpathSync(process.execPath),'-e',"const f=require('node:fs');f.mkdirSync('generated-next/old');f.writeFileSync('generated-next/old/a.jar','second');f.writeFileSync('generated-next/keeper.txt','new keeper');"],environment:{},secretsExcluded:true},expectedOutputBytes:64,evidence:f.evidence});
 const completed=await f.producer.execute({contextId:f.contextId,id:begun.value.id});assert.equal(completed.operation.state,'succeeded');assert.equal(f.write('stream.seal',{id:begun.value.id,streamId:f.stream.id,operation:completed.operation,artifacts:[],outcome:'Second original native producer',evidence:f.evidence}).ok,true);
 assert.equal(f.write('participation.release',{id:participationId,session:f.session,operations:[completed.operation],evidence:f.evidence}).value.state,'released');
 const next=f.write('artifact.bind',{id:randomUUID(),runId:begun.value.id,target:f.target,outputId:'out',evidence:f.evidence});assert.notEqual(next.value.value.namespace,f.binding.value.namespace);
 assert.ok(Object.entries(f.store.read(f.contextId).controlState.artifactRootHeads).some(([key,value])=>key.endsWith(':'+f.binding.value.namespaceId)&&value.id===f.binding.ref.id));
 const firstPlan=await f.plan(await f.inspect()),first=await applyCaptureCohort(f.root,firstPlan,f.domain);assert.equal(first.state,'complete');assert.equal(existsSync(join(f.output,'old/a.jar')),false);assert.equal(readFileSync(join(nextOutput,'old/a.jar'),'utf8'),'second');
 f.policy.namespace=next.value.value.namespace;f.policy.namespaceBinding={ref:next.value.ref,digest:next.value.digest};f.policy.roots=[{...f.policy.roots[0],path:f.policy.namespace+'/old'}];f.policy.keepers=[{path:f.policy.namespace+'/keeper.txt',digest:bytesDigest(readFileSync(join(nextOutput,'keeper.txt'))),evidence:f.evidence}];f.save();
 const secondPlan=await f.plan(await f.inspect()),second=await applyCaptureCohort(f.root,secondPlan,f.domain);assert.equal(second.state,'complete');assert.equal(existsSync(join(nextOutput,'old/a.jar')),false);
 const current=await retainedCapture(f.root,f.target,f.domain);assert.equal(current.manifest.namespaceMode,'per-cohort');assert.equal(current.manifest.cohortCatalogue.operations,2);assert.equal(current.manifest.namespace.path,f.binding.value.namespace);assert.equal(current.manifest.cohorts[0].managedNamespace.path,next.value.value.namespace);
 const old=await captureRead(f.root,{target:f.target,cohort:{operationId:firstPlan.id},maximumBytes:65536},f.domain),latest=await captureRead(f.root,{target:f.target,cohort:{operationId:secondPlan.id},maximumBytes:65536},f.domain);assert.equal(old.cohort.members[0].member.path,join(f.output,'old/a.jar'));assert.equal(latest.cohort.members[0].member.path,join(nextOutput,'old/a.jar'));assert.equal(old.cohort.members[0].availability,'intentionally-retired');assert.equal(latest.cohort.members[0].availability,'intentionally-retired');
 const project=join(f.output,'..'),moved=project+'-moved';renameSync(project,moved);const movedOld=join(moved,'generated'),movedNext=join(moved,'generated-next'),checkout=f.store.read(f.contextId).controlState.checkouts[f.stream.checkoutId].value;
 assert.equal(f.write('checkout.observe',{checkoutId:checkout.id,projectId:checkout.projectId,location:moved,evidence:f.evidence}).value.generation,1);assert.equal(f.write('stream.configure',{stream:{...f.stream,revision:3,outputRoots:[{...f.stream.outputRoots[0],path:movedNext}]}}).ok,true);
 assert.equal(f.write('artifact.bind',{id:randomUUID(),runId:f.sealBase.id,target:f.target,outputId:'out',previous:f.binding.ref,evidence:f.evidence}).value.value.location.path,movedOld);
 assert.equal(f.write('artifact.bind',{id:randomUUID(),runId:begun.value.id,target:f.target,outputId:'out',previous:next.value.ref,evidence:f.evidence}).value.value.location.path,movedNext);
 const movedRead=await captureRead(f.root,{target:f.target,cohort:{operationId:firstPlan.id},maximumBytes:65536},f.domain);assert.equal(movedRead.cohort.members[0].member.path,join(f.output,'old/a.jar'));assert.equal(movedRead.cohort.members[0].currentPath,join(movedOld,'old/a.jar'));
 assert.equal(f.write('managed.configure',{policy:{...f.hostPolicy,revision:2,roots:[{path:movedNext,read:true,produce:true,retire:true}]}}).ok,true);
 const independent=await captureRead(f.root,{target:f.target,cohort:{operationId:secondPlan.id},maximumBytes:65536},f.domain);assert.equal(independent.cohort.members[0].availability,'intentionally-retired');await assert.rejects(captureRead(f.root,{target:f.target,cohort:{operationId:firstPlan.id},maximumBytes:65536},f.domain),/withdrew/);
 assert.equal(readFileSync(join(movedOld,'keeper.txt'),'utf8'),'retained');assert.equal(readFileSync(join(movedNext,'keeper.txt'),'utf8'),'new keeper');
});

test('a settled successor in the same namespace preserves the original run and cannot expand its frozen retirement',{skip:process.platform!=='darwin'},async t=>{
 const f=await fixture(t),original=await f.inspect(),participationId=randomUUID();assert.equal(f.write('participation.claim',{id:participationId,session:f.session,work:f.target,role:'produce',resources:[{kind:'stream',streamId:f.stream.id,revision:1}],evidence:f.evidence}).ok,true);
 const next=f.write('stream.begin',{id:randomUUID(),streamId:f.stream.id,session:f.session,participationId,sourceBasis:[],invocation:{argv:[realpathSync(process.execPath),'-e',"require('node:fs').writeFileSync('generated/old/b.jar','new unselected bytes')"],environment:{},secretsExcluded:true},expectedOutputBytes:64,evidence:f.evidence});
 const terminal=await f.producer.execute({contextId:f.contextId,id:next.value.id});assert.equal(terminal.operation.state,'succeeded');
 const rebound=f.write('artifact.bind',{id:randomUUID(),runId:next.value.id,target:f.target,outputId:'out',previous:f.binding.ref,evidence:f.evidence});assert.equal(rebound.value.value.namespace,f.binding.value.namespace);assert.equal(rebound.value.value.runId,next.value.id);assert.notEqual(rebound.value.ref.id,f.binding.ref.id);
 assert.equal(f.write('stream.seal',{id:next.value.id,streamId:f.stream.id,operation:terminal.operation,artifacts:[],outcome:'Attributable successor; its new output remains unselected',evidence:f.evidence}).ok,true);assert.equal(f.write('participation.release',{id:participationId,session:f.session,operations:[terminal.operation],evidence:f.evidence}).value.state,'released');
 const old=f.call('artifact.resolve',{contextId:f.contextId,id:f.binding.ref.id,effect:'retire'});assert.equal(old.value.admitted,true,JSON.stringify(old));assert.equal(old.value.state,'historical');assert.equal(old.value.binding.value.runId,f.sealBase.id);assert.equal(old.value.currentBinding.value.runId,next.value.id);
 const planned=await f.plan(original),done=await applyCaptureCohort(f.root,planned,f.domain);assert.equal(done.state,'complete');assert.equal(done.confirmed,1);assert.equal(existsSync(join(f.output,'old/a.jar')),false);assert.equal(readFileSync(join(f.output,'old/b.jar'),'utf8'),'new unselected bytes');assert.equal(readFileSync(join(f.output,'keeper.txt'),'utf8'),'retained');
 const read=await captureRead(f.root,{target:f.target,cohort:{operationId:planned.id},maximumBytes:65536},f.domain);assert.equal(read.cohort.snapshot.files,1);assert.equal(read.cohort.members[0].availability,'intentionally-retired');assert.equal(read.cohort.members[0].member.path,join(f.output,'old/a.jar'));
});
