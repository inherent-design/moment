import {existsSync,openSync,closeSync,fstatSync,readSync,constants,statfsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {canonical,digest,fail} from './json.mjs';
import {catalog,validateSurface} from './bindings.mjs';
import {readPrivateJson,publishPrivate,replacePrivate} from './private-files.mjs';
import {captureDirectory,capturePath,captureLock,readCaptureHead,retainedCapture,historicalCapture,publishCapture,completedCapturePublication} from './captures.mjs';
import {currentCohortFiles,cohortAdmission,cohortDescription,cohortSelection,cohortId,readCohortSelection,sameCohortAdmission,nativeCohort,readCohortProgress,withCohortIndex} from './capture-cohorts.mjs';
import {captureCohortWindow,captureCohortTune,counterNext} from './semantic-core.mjs';
import {appendCohortCatalogue,readCatalogueOperation,validateCatalogueSuccessor} from './capture-cohort-catalogue.mjs';
import {reviewCohortLegacy} from './capture-cohort-legacy.mjs';
import {cohortStoreObservation,cohortMemoryReservation} from './capture-cohort-resources.mjs';

const same=(a,b)=>canonical(a)===canonical(b),running=new Set();
const selectedHead=head=>head?{generation:head.generation,digest:head.digest,record:head.record}:null;
const alive=pid=>{try{process.kill(pid,0);return true;}catch(error){return error.code!=='ESRCH';}};
const directoryFor=(root,target)=>capturePath(captureDirectory(root,target,{create:true}),'cohorts',{create:true});

function fileDigest(path){
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW),hash=createHash('sha256'),buffer=Buffer.alloc(1048576);let at=0,n;
 try{const before=fstatSync(fd,{bigint:true});while((n=readSync(fd,buffer,0,buffer.length,at))){hash.update(buffer.subarray(0,n));at+=n;}const after=fstatSync(fd,{bigint:true});if(before.dev!==after.dev||before.ino!==after.ino||before.size!==after.size||before.mtimeNs!==after.mtimeNs||before.ctimeNs!==after.ctimeNs)fail('IDENTITY_CONFLICT','Native state changed during effect-evidence observation');return {digest:'sha256:'+hash.digest('hex'),bytes:at};}finally{closeSync(fd);}
}

function successor(root,original,plan,summary,{id=randomUUID(),catalogue,limits=plan.limits}={}){
 const source={policy:plan.publicationBasis};
 const prior=original?.manifest,manifest=prior?structuredClone(prior):{
  id:randomUUID(),target:plan.target,generation:0,
  run:{id:plan.snapshot.id,category:'foreground-cohort-retirement',state:'active',current:false,order:1,pins:[],dependencies:[]},
  provenance:{dirtyInputDigests:[],tools:[],commands:[],environment:[],outcomes:[],limitations:['Native cohort preservation and interruption limits are in the selected operation.']},
  claims:[],payloads:[],continuation:source.policy.continuation,evidence:source.policy.findings,
  namespace:{path:source.policy.namespace,evidence:source.policy.authority,...(source.policy.managedNamespace?{binding:source.policy.managedNamespace.binding,origin:source.policy.managedNamespace.origin}:{})},cohorts:[]
 };
 if(prior?.formatVersion<3&&source.policy.namespace!=='captures'||prior?.formatVersion>=3&&prior.namespace.path!==source.policy.namespace&&!(prior.formatVersion===5&&source.policy.managedNamespace))fail('IDENTITY_CONFLICT','Indexed cohort cannot relabel another capture namespace');
 manifest.formatVersion=source.policy.managedNamespace?5:4;manifest.id=id;manifest.generation=counterNext(prior?.generation??0);
 if(source.policy.managedNamespace)manifest.namespaceMode='per-cohort';
 if(prior){manifest.previousDigest=original.head.digest;manifest.history={record:original.head.record,digest:original.head.digest,generation:prior.generation,limitations:['Prior paths and operation state are historical declarations, not current raw presence or restoration.']};}
 manifest.namespace??={path:source.policy.namespace,evidence:source.policy.authority};
 const previous=manifest.cohorts??[];
 if(previous.some(row=>row.operationId!==plan.id&&row.state!=='complete'))fail('REVISION_CONFLICT','Another indexed operation is unsettled; reconcile its original selection first');
 const kept=previous.filter(row=>row.operationId!==plan.id);
 manifest.cohorts=[summary,...kept].slice(0,4);
 manifest.cohortCatalogue=catalogue??appendCohortCatalogue(root,plan.target,prior,summary,manifest.id,{maximumBytes:limits.maximumMetadataBytes});
 if(!prior||prior.run.id===plan.snapshot.id)manifest.run.state=summary.state==='complete'?'completed':'active';
 manifest.evidence={sources:[...source.policy.findings.sources,...(original?[original.head.record]:[])],method:'Operator-selected immutable cohort and current native disposition, with explicit preservation and replay limits.',artifactDigests:[plan.snapshot.snapshotDigest,digest(plan)]};
 // Keep the current operation hot; older completions remain addressable in the
 // immutable catalogue. Reserve room for completion/receipt fields before loss.
 while(Buffer.byteLength(canonical(manifest))>258048&&manifest.cohorts.length>1)manifest.cohorts.pop();
 if(Buffer.byteLength(canonical(manifest))>258048)fail('LIMIT_EXCEEDED','Indexed header plus settlement reserve exceeds the existing disposition envelope; retain the prepared index and reconcile the named legacy/header footprint before data effects');
 return manifest;
}

async function completedResult(root,plan,domain,state,identity){
 validateSurface('CaptureCohortProgress',state.result);
 const facts=readCohortProgress(root,plan.target,plan.id),published=state.steps.complete?.request;
 if(!facts||facts.state!=='effects-complete'||facts.planDigest!==identity||facts.snapshotDigest!==plan.snapshot.snapshotDigest||facts.confirmed!==plan.files||facts.remaining||facts.uncertain||state.result.planDigest!==identity||!published||!same(state.result.publication,selectedHead(state.steps.complete.result)))fail('IDENTITY_CONFLICT','Completed cohort receipt has no matching native and publication evidence');
 const retained=await historicalCapture(plan.target,state.result.publication,domain);
 if(!same(retained.manifest,published.manifest))fail('IDENTITY_CONFLICT','Completed cohort publication differs from its asserted historical body');
 return state.result;
}

/** Read only the original complete receipt, native state and asserted historical
 * publication. This cannot acquire custody, dispatch, reconcile or publish. */
export async function readCompletedCaptureCohort(root,plan,domain){
 validateSurface('CaptureCohortPlan',plan);cohortId(plan.id);await cohortDescription(plan.target,domain);
 const directory=capturePath(captureDirectory(root,plan.target),'cohorts');let state;
 try{state=readPrivateJson(join(directory,plan.id+'.controller.json'),524288);}catch(error){if(error.code==='ENOENT')return;throw error;}
 if(state.formatVersion!==1||!same(state.plan,plan))fail('IDENTITY_CONFLICT','Retained cohort controller names another original physical selection');
 if(state.result?.state!=='complete'||!(state.coordination?.release?.result||state.coordination?.settlement?.state==='observed-absent'))return;
 return completedResult(root,plan,domain,state,digest(plan));
}

/** One foreground owner. This controller never starts a background worker. */
export async function applyCaptureCohort(root,plan,domain,{reconcile=false,policyFile=plan.request.policyFile,custodyFile=plan.request.custodyFile,backend=nativeCohort,signal}={}){
 validateSurface('CaptureCohortPlan',plan);plan=structuredClone(plan);
 cohortId(plan.id);cohortId(plan.snapshot.id);
 if(!same(plan.target,plan.request.target)||plan.id!==plan.request.id||plan.operation!==plan.request.operation||plan.snapshot.snapshotDigest!==plan.request.snapshotDigest)fail('IDENTITY_CONFLICT','Cohort plan differs from its original request');
 await cohortDescription(plan.target,domain);
 const identity=digest(plan),key=resolve(root)+':'+identity;if(running.has(key))fail('IDENTITY_CONFLICT','This exact cohort controller is already running');running.add(key);
 let release;
 try{
  const directory=directoryFor(root,plan.target),statePath=join(directory,plan.id+'.controller.json'),nativePath=join(directory,plan.id+'.native.sqlite'),cache=new Map();
  let state=existsSync(statePath)?readPrivateJson(statePath,524288):{formatVersion:1,plan,steps:{}};
  if(state.formatVersion!==1||!same(state.plan,plan))fail('IDENTITY_CONFLICT','Retained cohort controller names another original physical selection');
  if(state.result?.state==='complete'&&(state.coordination?.release?.result||state.coordination?.settlement?.state==='observed-absent')){
   return completedResult(root,plan,domain,state,identity);
  }
  if(existsSync(statePath)&&!reconcile)fail('REVISION_CONFLICT','Cohort controller state already exists; inspect or reconcile its original plan');
  if(reconcile&&state.nativePhase==='starting'&&state.nativePid&&!state.nativeTermination?.observed&&alive(state.nativePid))fail('CAPABILITY_UNAVAILABLE','The recorded native PID is still present and has no observed terminal result; do not overlap it, signal an unidentified process, or infer retirement from elapsed time');
  const performed=readCohortProgress(root,plan.target,plan.id),publicationOnly=reconcile&&performed?.state==='effects-complete'&&performed.planDigest===identity&&performed.snapshotDigest===plan.snapshot.snapshotDigest&&performed.confirmed===plan.files&&!performed.uncertain&&!performed.remaining;
  if(!publicationOnly&&process.platform!=='darwin')fail('CAPABILITY_UNAVAILABLE','This host supports indexed inspection and reads, but cohort data effects require the qualified Darwin native profile; no pending disposition or native work was started');
  let files,admitted;
  if(publicationOnly){
   if(plan.request.snapshotFile!==join(directory,plan.snapshot.id+'.json')||plan.snapshot.index.path!==join(directory,plan.snapshot.id+'.sqlite')||!same(readPrivateJson(plan.request.snapshotFile,262144),plan.snapshot))fail('IDENTITY_CONFLICT','Completed native work has no matching original immutable snapshot');
   withCohortIndex(plan.snapshot,()=>{});
   files={policy:{...plan.publicationBasis,limits:{...performed.resourceProfile.limits,minimumFreeBytes:0}},policyDigest:plan.policyDigest,custodyDigest:plan.custodyDigest};
   state.native=performed;state.nativePhase='terminal-reconciled';
  }else{
  files=currentCohortFiles(policyFile,custodyFile);
  if(!reconcile&&!same(plan.publicationBasis,{namespace:files.policy.namespace,authority:files.policy.authority,findings:files.policy.findings,continuation:files.policy.continuation,...(plan.publicationBasis.managedNamespace?{managedNamespace:plan.publicationBasis.managedNamespace}:{})}))fail('IDENTITY_CONFLICT','Original publication basis differs from the admitted policy');
  const priorProfile=performed?.resourceProfile??{digest:digest(plan.limits),limits:plan.limits},amendment=files.policy.recoveryBudget;
  const additional=new Set(['maximumActiveMillis','maximumReadBytes','maximumWriteBytes','maximumMetadataBytes','maximumStoreBytes','maximumScratchBytes']);
  for(const [name,value] of Object.entries(files.policy.limits)){
   const before=priorProfile.limits[name]??value,minimum=['minimumFreeBytes','recoveryReserveMillis'].includes(name);
   if(minimum?value<before:value>before){
    if(minimum||!reconcile||!additional.has(name)||amendment?.planDigest!==identity||amendment.previousLimitsDigest!==priorProfile.digest)fail('FORBIDDEN','Recovery cannot expand '+name+' without an explicit original-plan and prior-profile-bound cumulative budget amendment; membership, rates and charged work remain unchanged');
   }
  }
  if(files.policy.admittedSnapshotDigest!==plan.snapshot.snapshotDigest)fail('FORBIDDEN','Current operator admission does not name this immutable membership snapshot');
  if(cohortSelection(files.policy,files.custody)!==plan.snapshot.selectionDigest)fail('IDENTITY_CONFLICT','Fresh cohort admission cannot change the original physical membership, source or preservation scope');
  if(!same(files.policy.target,plan.target)||!files.policy.effects.includes(plan.operation)||reconcile&&!files.policy.effects.includes('recover'))fail('FORBIDDEN','Current owner policy does not admit this cohort or its recovery');
  if(!reconcile&&(files.policyDigest!==plan.policyDigest||files.custodyDigest!==plan.custodyDigest))fail('REVISION_CONFLICT','Original cohort policy or custody changed before dispatch');
  if(plan.snapshot.coverage!=='complete'||plan.snapshot.held)fail('FORBIDDEN','Partial membership cannot be applied');
  admitted=await cohortAdmission(plan.target,files,domain,{cache});
  if(!same(readCohortSelection(root,{...plan.request,policyFile,custodyFile},files).snapshot,plan.snapshot))fail('IDENTITY_CONFLICT','Retained cohort plan differs from its original immutable membership descriptor');
  if(plan.admission.managedNamespace&&!same(plan.admission.managedNamespace,admitted.managedNamespace))fail('IDENTITY_CONFLICT','Managed namespace changed after physical planning; preserve the original operation without path remapping');
  if(!reconcile&&!sameCohortAdmission(plan.admission,admitted))fail('REVISION_CONFLICT','Selected cohort support or authority changed after planning');
  }
  const save=()=>{const bytes=canonical(state)+'\n';if(Buffer.byteLength(bytes)>524288)fail('LIMIT_EXCEEDED','Cohort controller metadata exceeds512KiB; retain its original state');replacePrivate(statePath,bytes);};
  if(!existsSync(statePath))publishPrivate(statePath,canonical(state)+'\n');
  release=captureLock(root,plan.target,{operationDigest:identity,reconcile});
  state.controllerPid=process.pid;save();
  // Native state, two catalogue versions and the largest concurrent SQLite
  // rollback journal must fit before data work. Control accounting charges
  // each byte twice for its retained/graph copies; future removal supplies no
  // reserve. Metadata-only settlement dispatches no new native work.
  cohortStoreObservation(root,plan.target,files.policy.limits,{reserveBytes:(publicationOnly?4:8)*files.policy.limits.maximumMetadataBytes+1048576});
  const summary={snapshotId:plan.snapshot.id,snapshotDigest:plan.snapshot.snapshotDigest,snapshot:plan.snapshot,operationId:plan.id,planDigest:identity,operation:plan.operation,state:'pending',...(plan.publicationBasis.managedNamespace?{managedNamespace:plan.publicationBasis.managedNamespace}:{}),...(plan.request.members?{members:plan.request.members}:{})};
  let original;
  if(!state.steps.pending){
   original=await retainedCapture(root,plan.target,domain);
   if(!same(selectedHead(original?.head),plan.dispositionBefore??null))fail('REVISION_CONFLICT','Capture disposition changed before cohort publication');
   const manifest=successor(root,original,plan,summary,{limits:files.policy.limits});
   state.steps.pending={request:{contextId:plan.target.contextId,expectedRevision:(await domain('context.get',{contextId:plan.target.contextId})).revision,idempotencyKey:identity.slice(7)+':cohort-pending',manifest}};save();
  }
  async function validatePublication(name,entry,before,selected){
   if(!entry?.request||Object.keys(entry.request).sort().join(',')!=='contextId,expectedRevision,idempotencyKey,manifest'||entry.request.contextId!==plan.target.contextId||entry.request.idempotencyKey!==identity.slice(7)+':cohort-'+name||!Number.isSafeInteger(entry.request.expectedRevision))fail('IDENTITY_CONFLICT','Saved cohort '+name+' publication is not its original scoped request');
   const manifest=entry.request.manifest;validateSurface(manifest.formatVersion===5?'CaptureManagedManifest':'CaptureIndexedManifest',manifest);cohortId(manifest.id);
   if(!manifest.cohortCatalogue)fail('IDENTITY_CONFLICT','Saved cohort publication is missing its exact indexed catalogue');
   const expected=successor(root,before,plan,selected,{id:manifest.id,catalogue:manifest.cohortCatalogue});
   if(!same(manifest,expected)||!same(readCatalogueOperation(root,plan.target,manifest,{operationId:plan.id}),selected))fail('IDENTITY_CONFLICT','Saved cohort '+name+' publication differs from the original membership, predecessor or preservation basis');
   validateCatalogueSuccessor(root,plan.target,before?.manifest,manifest,selected);
   if(entry.result&&(entry.result.digest!==digest(manifest)||!same(entry.result.target,plan.target)||entry.result.record.id!==manifest.id||entry.result.generation!==manifest.generation))fail('IDENTITY_CONFLICT','Saved cohort publication result differs from its exact request');
  }
  const originalBasis=plan.dispositionBefore?await historicalCapture(plan.target,plan.dispositionBefore,domain):undefined;
  await validatePublication('pending',state.steps.pending,originalBasis,summary);
  if(!state.steps.pending.result){state.steps.pending.result=await publishCapture(root,structuredClone(state.steps.pending.request),domain,{lease:release.lease});save();}
  if(state.steps.complete){
   if(!state.effectRef||state.effectRef.systemId!==plan.target.systemId||state.effectRef.contextId!==plan.target.contextId)fail('IDENTITY_CONFLICT','Saved completion names another effect context');cohortId(state.effectRef.id);
   const pending=await historicalCapture(plan.target,{record:state.steps.pending.result.record,digest:state.steps.pending.result.digest},domain);
   await validatePublication('complete',state.steps.complete,pending,{...summary,state:'complete',receipt:state.effectRef});
   if(!state.steps.complete.result){const settled=completedCapturePublication(root,state.steps.complete.request);if(settled){state.steps.complete.result=settled;save();}}
  }
  const expectedHead=selectedHead(state.steps.pending.result);
  if(!same(selectedHead(readCaptureHead(root,plan.target)),expectedHead)&&!state.steps.complete?.result)fail('REVISION_CONFLICT','Another disposition replaced this original pending cohort; preserve its native state');
  async function coordinated(name,build){
   state.coordination??={};let entry=state.coordination[name];
   if(!entry||entry.refused){
    const current=await domain('housekeeping.status',{});
    if(current.coordinationRevision===undefined&&current.omittedFields?.includes('retainedJobs'))fail('CAPABILITY_UNAVAILABLE','Retained reader coordination is not loaded; preserve the original operation');
    const revision=current.coordinationRevision??0;
    entry=state.coordination[name]={request:{expectedRevision:revision,idempotencyKey:randomUUID(),...build()}};save();
   }
   if(!entry.result){try{entry.result=await domain('housekeeping.'+(name==='acquire'?'acquire':'release'),structuredClone(entry.request));save();}catch(error){if(['REVISION_CONFLICT','CAPABILITY_UNAVAILABLE'].includes(error.code)){entry.refused={code:error.code,message:error.message};save();}throw error;}}
   return entry.result;
  }
  if(!publicationOnly&&!state.steps.complete?.result)await coordinated('acquire',()=>({kind:'cohort',holder:'cohort:'+plan.id,target:plan.target,manifestDigest:expectedHead.digest,operationId:plan.id,snapshotDigest:plan.snapshot.snapshotDigest,mode:'write'}));
  const observeManaged=async()=>{
   const leases=state.coordination?.acquire?.result?.leases;
   if(!leases?.length)fail('CAPABILITY_UNAVAILABLE','Cohort has no retained managed-reader fence');
   const seen=await domain('housekeeping.status',{handleIds:leases.map(lease=>lease.id),maximumBytes:65536});
   return {leases,seen,held:leases.every(lease=>seen.handles?.some(row=>row.id===lease.id&&row.state==='held'&&row.digest===digest(lease))),absent:leases.every(lease=>seen.handles?.some(row=>row.id===lease.id&&row.state==='absent'))};
  };
  if(state.native?.state!=='effects-complete'){
   const current=await observeManaged();
   if(!current.held){
    if(!current.absent)fail('CAPABILITY_UNAVAILABLE','Managed reader-fence state is unavailable or mixed; preserve its exact handles, not an assumed expiry');
    state.coordination.acquire.refused={code:'LEASE_STALE',message:'The exact previous handles were explicitly observed absent; no expiry was inferred.'};save();
    await coordinated('acquire',()=>({kind:'cohort',holder:'cohort:'+plan.id,target:plan.target,manifestDigest:expectedHead.digest,operationId:plan.id,snapshotDigest:plan.snapshot.snapshotDigest,mode:'write'}));
    if(!(await observeManaged()).held)fail('CAPABILITY_UNAVAILABLE','Fresh exact managed custody could not be verified');
   }
  }
  const legacyCache=new Map();
  let chunkFiles=Math.min(files.policy.limits.chunkFiles,files.policy.limits.residentMembers,256),lastPrepareTime;
  const authorize=async message=>{
   if(signal?.aborted)return {cancelled:true};
   if(!(await observeManaged()).held)fail('LEASE_STALE','The original managed-reader fence changed; preserve performed work and re-admit only this original plan');
   const current=currentCohortFiles(policyFile,custodyFile);
   if(current.policyDigest!==files.policyDigest||current.custodyDigest!==files.custodyDigest||!same(selectedHead(readCaptureHead(root,plan.target)),expectedHead)||!sameCohortAdmission(admitted,await cohortAdmission(plan.target,current,domain,{cache})))fail('REVISION_CONFLICT','Cohort head, selected support, authority or live custody changed');
   const legacy=plan.operation==='retire'&&plan.legacyReview?await reviewCohortLegacy(root,current,plan.snapshot,domain,{original:plan.dispositionBefore,currentDigest:expectedHead.digest,cache:legacyCache}):undefined;
   if(!same(legacy??null,plan.legacyReview??null))fail('REVISION_CONFLICT','Legacy preservation basis changed after the original cohort admission');
   const decision=captureCohortWindow(message.snapshotDigest===plan.snapshot.snapshotDigest,true,true,message.cursor,plan.files);
   if(!['ready','membership-exhausted'].includes(decision))fail('REVISION_CONFLICT','Cohort cursor is not admitted: '+decision);
   if(message.phase==='prepare'){
    const elapsed=message.metrics.elapsedMillis-(lastPrepareTime??message.metrics.elapsedMillis);
    if(lastPrepareTime!==undefined)chunkFiles=captureCohortTune(chunkFiles,Math.min(current.policy.limits.chunkFiles,current.policy.limits.residentMembers),elapsed>current.policy.limits.targetChunkMillis*2||message.metrics.pressure!=='normal',elapsed<current.policy.limits.targetChunkMillis/2&&message.metrics.pressure==='normal');
    lastPrepareTime=message.metrics.elapsedMillis;
   }
   const space=statfsSync(root,{bigint:true}),available=space.bavail*space.bsize;
   cohortMemoryReservation(current.policy.limits,message.metrics.peakRssBytes);
   cohortStoreObservation(root,plan.target,current.policy.limits,{reserveBytes:1048576});
   if(process.memoryUsage().rss+message.metrics.peakRssBytes>current.policy.limits.maximumRssBytes)fail('LIMIT_EXCEEDED','Controller/native RSS envelope reached; preserve progress and yield before another window');
   if(available<BigInt(current.policy.limits.minimumFreeBytes))fail('LIMIT_EXCEEDED','Cohort free-space reserve is unavailable; no future removals are credited');
   return {chunkFiles};
  };
  if(!state.native||state.native.state!=='effects-complete'){
   const settlementBytes=Buffer.byteLength(canonical(state))+Buffer.byteLength(canonical(state.steps.pending.request.manifest))+Buffer.byteLength(canonical(catalog.surfaceSchemas.CaptureCohortProgress))*2+131072;
   if(settlementBytes>524288)fail('LIMIT_EXCEEDED','Original controller plus its settlement reserve exceeds512KiB before native dispatch; retain the prepared selection and reduce the named header duplication');
   let source;
   if(plan.operation==='materialize'){
    const current=await retainedCapture(root,plan.target,domain),original=readCatalogueOperation(root,plan.target,current.manifest,{operationId:cohortId(plan.request.sourceOperation)});
    const native=original&&readCohortProgress(root,plan.target,original.operationId);
    if(!original||original.state!=='complete'||original.operation!=='retire'||original.snapshotDigest!==plan.snapshot.snapshotDigest||native?.operation!=='retire'||native.state!=='effects-complete'||native.planDigest!==original.planDigest)fail('FORBIDDEN','Current source operation does not prove the selected original exact retirement');
    source={sourceStatePath:join(directory,original.operationId+'.native.sqlite'),sourcePlanDigest:original.planDigest};
   }
   state.dispatch??={attempts:0,observedStarts:0,chargedMillis:performed?.metrics.chargedActiveMillis??0};
   if(!['attempts','observedStarts','chargedMillis'].every(key=>Number.isSafeInteger(state.dispatch[key])&&state.dispatch[key]>=0))fail('IDENTITY_CONFLICT','Original controller dispatch charges are invalid; preserve its state');
   const priorCharge=state.dispatch.chargedMillis,invocationMillis=Math.min(files.policy.limits.maximumMillis,files.policy.limits.maximumActiveMillis-priorCharge);
   if(invocationMillis<=files.policy.limits.recoveryReserveMillis)fail('LIMIT_EXCEEDED','Cumulative controller dispatch allowance is exhausted; retain this original operation and explicitly amend its budget before another native start');
   state.dispatch.attempts=counterNext(state.dispatch.attempts);state.dispatch.chargedMillis+=invocationMillis;
   state.nativePhase='starting';save(); // Durable before spawn, including failed/unfinished initialization.
   const dispatchedAt=performance.now();let observedTerminal=false;
   try{state.native=await backend({formatVersion:1,operation:'run',plan,planDigest:identity,policyFile,custodyFile,policyDigest:files.policyDigest,custodyDigest:files.custodyDigest,scopeLock:join(captureDirectory(root,plan.target),'scope.lock'),controllerPid:process.pid,statePath:nativePath,limits:files.policy.limits,invocationMillis,reconcile,...source},{authorize,timeoutMillis:invocationMillis,signal,onSpawn:child=>{state.nativePid=child.pid;state.dispatch.observedStarts=counterNext(state.dispatch.observedStarts);delete state.nativeTermination;save();}});observedTerminal=true;}
   catch(error){if(error.nativeTermination){observedTerminal=error.nativeTermination.observed===true;state.nativeTermination=error.nativeTermination;state.nativePhase='terminal-uncertain';save();}throw error;}
   finally{if(observedTerminal){state.dispatch.chargedMillis=priorCharge+Math.ceil(performance.now()-dispatchedAt);save();}}
   state.nativePhase='terminal';save();
  }
  const observed=readCohortProgress(root,plan.target,plan.id);
  if(!observed||observed.planDigest!==identity||observed.snapshotDigest!==plan.snapshot.snapshotDigest)fail('IDENTITY_CONFLICT','Native cohort reply has no matching durable state');
  if(state.native.state!=='effects-complete')return {...observed,limitations:[...observed.limitations,'Disposition remains pending; current raw availability requires its indexed progress.']};
  if(observed.state!=='effects-complete'||observed.confirmed!==plan.files||observed.uncertain||observed.remaining)fail('IDENTITY_CONFLICT','Native effect completion does not settle the complete original selection');
  if(!same(observed,state.native))fail('IDENTITY_CONFLICT','Saved native completion differs from its current durable aggregate and item evidence');
  const nativeEvidence=fileDigest(nativePath);
  if(state.nativeEvidence&&!same(state.nativeEvidence,nativeEvidence))fail('IDENTITY_CONFLICT','Original native settlement bytes changed after publication preparation; retain both states for review');
  if(!state.nativeEvidence){state.nativeEvidence=nativeEvidence;save();}
  const schema={name:'local.capture-cohort-effect',version:'1',digest:digest(catalog.surfaceSchemas.CaptureCohortProgress)};
  async function step(name,method,build){
   const entry=state.steps[name]??={request:structuredClone(await build())};save();
   if(entry.request.contextId!==plan.target.contextId||entry.request.idempotencyKey!==identity.slice(7)+':cohort-'+(name==='schema'?'effect-schema':'effect'))fail('IDENTITY_CONFLICT','Saved effect publication has an unrelated context or retry key');
   if(name==='schema'&&(!same(entry.request.schema,schema)||!same(entry.request.document,catalog.surfaceSchemas.CaptureCohortProgress)))fail('IDENTITY_CONFLICT','Saved cohort schema publication differs from the executed progress surface');
   if(name==='effect'){
    const changes=entry.request.changes,assertion=changes?.[1]?.assertion;
    if(!Array.isArray(changes)||changes.length!==2||!same(changes[0],{kind:'record.put',record:{kind:'atom',id:state.effectRef.id,schema,value:state.native}})||changes[1].kind!=='assertion.put'||!same(assertion.record,state.effectRef)||!same(assertion.evidence,{sources:[state.steps.pending.result.record],method:'Observed complete native cohort, immutable membership and settled durable intents; no physical exclusive-yield claim.',artifactDigests:[identity,plan.snapshot.index.digest,state.nativeEvidence.digest]}))fail('IDENTITY_CONFLICT','Saved cohort effect request differs from actual native settlement');cohortId(assertion.id);
   }
   if(entry.result)return entry.result;
   entry.result=structuredClone(await domain(method,structuredClone(entry.request)));save();return entry.result;
  }
  if(!state.effectSchema){try{await domain('schema.get',{contextId:plan.target.contextId,schema});state.effectSchema=true;save();}catch(error){if(error.code!=='NOT_FOUND')throw error;}}
  if(!state.effectSchema){await step('schema','schema.publish',async()=>({contextId:plan.target.contextId,expectedRevision:(await domain('context.get',{contextId:plan.target.contextId})).revision,idempotencyKey:identity.slice(7)+':cohort-effect-schema',schema,document:catalog.surfaceSchemas.CaptureCohortProgress}));state.effectSchema=true;save();}
  if(!state.effectRef){state.effectRef={systemId:plan.target.systemId,contextId:plan.target.contextId,id:randomUUID()};save();}
  if(Object.keys(state.effectRef).sort().join(',')!=='contextId,id,systemId'||state.effectRef.systemId!==plan.target.systemId||state.effectRef.contextId!==plan.target.contextId)fail('IDENTITY_CONFLICT','Saved effect reference belongs to another context');cohortId(state.effectRef.id);
  await step('effect','graph.transact',async()=>({contextId:plan.target.contextId,expectedRevision:(await domain('context.get',{contextId:plan.target.contextId})).revision,idempotencyKey:identity.slice(7)+':cohort-effect',changes:[{kind:'record.put',record:{kind:'atom',id:state.effectRef.id,schema,value:state.native}},{kind:'assertion.put',assertion:{id:randomUUID(),record:state.effectRef,evidence:{sources:[state.steps.pending.result.record],method:'Observed complete native cohort, immutable membership and settled durable intents; no physical exclusive-yield claim.',artifactDigests:[identity,plan.snapshot.index.digest,state.nativeEvidence.digest]}}}]}));
  const found=await domain('graph.query',{contextId:plan.target.contextId,selector:{ids:[state.effectRef.id],assertionStatus:'asserted'},limit:1});
  if(!found.items.some(item=>same(item.record.ref,state.effectRef)&&same(item.record.value.value,state.native)))fail('IDENTITY_CONFLICT','Cohort effect publication readback differs from actual native evidence');
  if(!state.steps.complete){
   const before=await retainedCapture(root,plan.target,domain);if(!same(selectedHead(before?.head),expectedHead))fail('REVISION_CONFLICT','Pending cohort advanced before complete publication; retain performed effects');
   const manifest=successor(root,before,plan,{...summary,state:'complete',receipt:state.effectRef},{limits:files.policy.limits});
   state.steps.complete={request:{contextId:plan.target.contextId,expectedRevision:(await domain('context.get',{contextId:plan.target.contextId})).revision,idempotencyKey:identity.slice(7)+':cohort-complete',manifest}};save();
  }
  const pendingBasis=await historicalCapture(plan.target,{record:state.steps.pending.result.record,digest:state.steps.pending.result.digest},domain);
  await validatePublication('complete',state.steps.complete,pendingBasis,{...summary,state:'complete',receipt:state.effectRef});
  if(!state.steps.complete.result){state.steps.complete.result=await publishCapture(root,structuredClone(state.steps.complete.request),domain,{lease:release.lease});save();}
  const completed=await historicalCapture(plan.target,{record:state.steps.complete.result.record,digest:state.steps.complete.result.digest},domain);
  if(!same(completed.manifest,state.steps.complete.request.manifest))fail('IDENTITY_CONFLICT','Completed availability readback differs from its exact original request');
  state.result={...state.native,state:'complete',publication:selectedHead(state.steps.complete.result),nextAction:'Read the current indexed disposition before reusing or materializing historical paths.'};validateSurface('CaptureCohortProgress',state.result);save();
  const coordination=await observeManaged();
  if(coordination.held)await coordinated('release',()=>({kind:'artifacts',leases:state.coordination.acquire.result.leases}));
  else if(coordination.absent){state.coordination.settlement={state:'observed-absent',observation:coordination.seen};save();}
  else fail('CAPABILITY_UNAVAILABLE','Native work is complete, but managed custody settlement is unavailable; reconcile this original publication without repeating data effects');
  return state.result;
 }finally{release?.();running.delete(key);}
}
