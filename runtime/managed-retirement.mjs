import {mkdirSync,lstatSync,statfsSync,openSync,writeSync,fsyncSync,closeSync,constants} from 'node:fs';
import {join,relative,sep} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {canonical,digest,bytesDigest,fail,DomainError} from './json.mjs';
import {publishPrivate,readPrivateBytes,readPrivateJson} from './private-files.mjs';
import {captureDirectory,capturePath} from './captures.mjs';
import {inspectCaptureCohort,planCaptureCohort,withCohortIndex,readCohortProgress} from './capture-cohorts.mjs';
import {applyCaptureCohort,readCompletedCaptureCohort} from './capture-cohort-controller.mjs';
import {participationPaths,participationPathsOverlap,observeParticipationPath} from './managed-resources.mjs';

const same=(a,b)=>canonical(a)===canonical(b);
const additive={maximumActiveMillis:'chargedActiveMillis',maximumReadBytes:'chargedReadBytes',maximumWriteBytes:'chargedWriteBytes',maximumMetadataBytes:'metadataBytes'};
const timeYield='Invocation time reserve reached';
// Match the existing native file_same version boundary. Access time can
// advance on a legitimate reader; allocated blocks are accounting telemetry.
// Neither changes the original descriptor or weakens native effect admission.
const fileVersion=value=>Object.fromEntries(Object.entries(value??{}).filter(([key])=>!['atime_ns','allocated'].includes(key)));

/** One serial consumer of already prepared, forward-enrolled producer output.
 * It never infers an old artifact's role, runs a producer, or replaces an
 * uncertain operation. Native cohort admission and effects remain the owner. */
export class ManagedRetirement {
 constructor(engine,domain){this.engine=engine;this.domain=domain;this.root=engine.root;this.kernel=engine.kernel;this.observedSessions=new Map();}
 status(){return {loaded:true,reason:'Current native admission is required for each prepared, forward-enrolled generated scope',pending:!!this.pending||!!this.running,diagnostic:this.problem??null,limitations:['Only prepared, indexed, forward-enrolled generated roots are covered.','Unknown dispatches and non-time yields need explicit original-operation recovery.']};}
 wake(){
  if(this.closed||this.pending||this.running)return;
  this.pending=setImmediate(()=>{this.pending=undefined;this.running=this.reconcile().catch(error=>{this.problem={code:error.code??'IO_ERROR',message:String(error.message).slice(0,256),recovery:'Read the retained managed retirement and reconcile its original native operation; do not select a replacement.'};}).finally(()=>{this.running=undefined;this.engine.onChange();});});
 }
 state(contextId,runId){return this.kernel.store.read(contextId).controlState.managedEvents?.['retirement:'+runId]?.value;}
 save(contextId,runId,value){return this.engine.save(this.kernel.store.read(contextId),'retirement:'+runId,value).value;}
 async observeRecovery(contextId,runId,state){
  if(state?.state!=='held'||!state.operationId||!state.controlDirectory||!state.selection||state.cursor>=state.selection.cursor)return false;
  const plan=readPrivateJson(join(state.controlDirectory,'plan.json'),1048576);
  if(plan.id!==state.operationId||digest(plan)!==state.planDigest||plan.files!==state.selection.rows)fail('IDENTITY_CONFLICT','Managed recovery no longer names its original generation plan');
  const result=await readCompletedCaptureCohort(this.root,plan,this.domain);if(!result)return false;
  if(result.confirmed!==state.selection.rows||result.remaining||result.uncertain)fail('IDENTITY_CONFLICT','Recovered native completion differs from the original generation');
  const charges={...state.charges};for(const counter of Object.values(additive))charges[counter]=(charges[counter]??0)+(result.metrics[counter]??0)+(state.indexCharge?.[counter]??0);
  const {error,...prior}=state;this.save(contextId,runId,{...prior,state:state.selection.complete?'complete':'held',effect:'complete',externalRecovery:true,cursor:state.selection.cursor,generation:state.generation+1,confirmed:state.confirmed+result.confirmed,observedConfirmed:state.confirmed+result.confirmed,logicalBytesRetired:state.logicalBytesRetired+result.logicalBytesRetired,allocatedUpperBound:state.allocatedUpperBound+result.allocatedUpperBound,charges,native:result,coveredRootIds:state.selection.complete?[...new Set([...state.coveredRootIds,...state.epochRootIds])].sort():state.coveredRootIds,limitations:[...state.limitations,'Original native completion was separately recovered and read back; no data dispatch occurred during this observation.','Automatic continuation remains stopped after external recovery; reported calls cover this supervisor, not unobserved external invocations.']});return true;
 }
 admissionBasis(contextId,runId){
  const snapshot=this.kernel.store.read(contextId),run=snapshot.controlState.streamRuns?.[runId],stream=run&&snapshot.controlState.streams?.[run.value.streamId],original=run?.value.streamBasis&&snapshot.controlState.managedEvents?.[run.value.streamBasis.ref.id]?.value.stream;
  return {digest:digest({run:run?.digest??null,stream:stream?.digest??null,policy:snapshot.controlState.managedPolicies?.current?.digest??null,roots:snapshot.controlState.managedRoots?.current?.digest??null,review:snapshot.controlState.managedEvents?.['lifecycle:'+runId]?.digest??null,authority:snapshot.context.authorityRevision,participants:Object.values(snapshot.controlState.participations??{}).filter(row=>row.value.state!=='released').map(row=>({ref:row.ref,digest:row.digest})).sort((a,b)=>a.ref.id.localeCompare(b.ref.id)),locators:snapshot.controlState.artifactRootHeads??{}}),maximumAdmissions:original?.value.nativeRetirement?.maximumCalls??0};
 }
 current(contextId,runId,selectedRootIds){
  const snapshot=this.kernel.store.read(contextId),m=this.kernel.managed,access=this.kernel.authorize(snapshot,'managed.status',this.engine.principalId,{contextId});m.private(access);
  const run=m.entry(snapshot,'streamRuns',runId,access,{owner:true}),stream=m.entry(snapshot,'streams',run.value.streamId,access),review=snapshot.controlState.managedEvents?.['lifecycle:'+runId],config=this.engine.config(),policy=snapshot.controlState.managedPolicies?.current;
  if(!config?.enabled||config.contextId!==contextId||config.policyDigest!==policy?.digest||!policy.value.defaults.retirement||!policy.value.nativeRetirement)fail('FORBIDDEN','Current managed host has no automatic native-retirement admission');
  if(!run.value.policyBasis||!run.value.streamBasis||!run.value.artifactIndex)fail('CAPABILITY_UNAVAILABLE','Original producer adoption or indexed membership is unavailable; no legacy enrollment is inferred');
  const originalPolicy=m.resolve(snapshot,run.value.policyBasis.ref,access),version=m.resolve(snapshot,run.value.streamBasis.ref,access),originalStream=version.value.stream;
  if(originalPolicy.digest!==run.value.policyBasis.digest||version.digest!==run.value.streamBasis.digest||version.value.kind!=='stream-version'||!originalPolicy.value.defaults.retirement||!originalPolicy.value.nativeRetirement||!originalStream?.value.nativeRetirement)fail('FORBIDDEN','This producer predates explicit native-retirement adoption; legacy output remains held');
  const frame=originalStream.value.nativeRetirement;
  for(const current of [policy.value.nativeRetirement,stream.value.nativeRetirement]){
   if(!current)fail('FORBIDDEN','Current stream withdrew automatic native retirement');
   for(const name of ['maximumGenerationFiles','maximumCalls','maximumCampaignMillis'])if(frame[name]>current[name])fail('FORBIDDEN','Original retirement exceeds the current native frame');
   for(const [name,value]of Object.entries(frame.limits))if(current.limits[name]===undefined||(['minimumFreeBytes','recoveryReserveMillis'].includes(name)?value<current.limits[name]:value>current.limits[name]))fail('FORBIDDEN','Original retirement exceeds the current native '+name+' allowance');
  }
  const session=snapshot.controlState.managedSessions?.[digest(run.value.session).slice(7)]?.value;
  if(!session||!['work','helper'].includes(session.kind)||session.overrides.retirement==='disabled')fail('FORBIDDEN','The original session withdrew retirement admission');
  const index=run.value.artifactIndex,binding=index&&m.resolve(snapshot,index.binding.ref,access);
  if(!binding||binding.digest!==index.binding.digest)fail('IDENTITY_CONFLICT','Original producer index has no exact namespace binding');
  const origin=run.value.outputOrigins?.find(row=>row.id===binding.value.outputId);
  if(!origin||origin.state!=='empty'||origin.device!==binding.value.location.device||origin.inode!==binding.value.location.inode||origin.birthtimeNs!==binding.value.location.birthtimeNs)fail('FORBIDDEN','Automatic disposal requires the original native empty-output observation; pre-existing or unknown bytes are not adopted');
  if(!review)fail('FORBIDDEN','This producer has no current prepared meaning');
  const result=this.engine.selection(snapshot,stream,run,access,policy),ids=new Set(selectedRootIds??result.roots.filter(row=>row.decision==='meaning-prepared').map(row=>row.id)),roots=index.observedRoots.filter(row=>ids.has(row.id)).map(({id,path})=>({id,path}));
  this.engine.qualifyReview(snapshot,{ref:review.ref,digest:review.digest},binding,access,roots);
  const resolved=this.kernel.call('artifact.resolve',{contextId,id:binding.ref.id,effect:'retire',review:{ref:review.ref,digest:review.digest},roots},this.engine.principalId);
  if(!resolved.ok)fail(resolved.error.code,resolved.error.message,resolved.error.retry);const bound=resolved.value;
  if(!bound.admitted||!bound.location||!same(bound.location,binding.value.location))fail('FORBIDDEN','The original physical namespace is held or moved; automatic retirement cannot remap its snapshot');
  const namespaceScope=observeParticipationPath(bound.location.path,[],true);
  for(const {value:p}of Object.values(snapshot.controlState.participations??{})){
   if(p.state==='released'||!p.resources.some(row=>row.kind!=='record'))continue;
   const paths=participationPaths(p);if(!paths||paths.some(path=>participationPathsOverlap(path,namespaceScope)))fail('FORBIDDEN','A known reader, writer, or uncertain participation retains this generated namespace');
  }
  const space=statfsSync(bound.location.path,{bigint:true});if(space.bavail*space.bsize<BigInt(frame.limits.minimumFreeBytes)+BigInt(frame.limits.maximumScratchBytes))fail('LIMIT_EXCEEDED','Automatic retirement lacks its current free and recovery reserve');
  return {snapshot,run,stream,review,policy,frame,index,binding,roots,frontier:result.frontier,location:bound.location};
 }
 originalSnapshot(basis){
  const index=basis.index,target=index.target,directory=capturePath(captureDirectory(this.root,target),'cohorts'),path=join(directory,index.snapshotId+'.json');
  const raw=readPrivateBytes(path,262144),snapshot=JSON.parse(raw.toString());
  if(snapshot.snapshotDigest!==index.snapshotDigest||snapshot.id!==index.snapshotId||snapshot.index.path!==join(directory,index.snapshotId+'.sqlite')||snapshot.coverage!=='complete'||snapshot.held||snapshot.files!==index.memberCount)fail('IDENTITY_CONFLICT','Original producer membership descriptor changed');
  withCohortIndex(snapshot,()=>{});return {snapshot,bytes:raw.length};
 }
 generation(basis,state,directory){
  const {snapshot,bytes}=this.originalSnapshot(basis),selected=new Set(basis.roots.map(row=>row.id)),keepers=new Set(basis.frontier.keepers.map(row=>basis.binding.value.namespace+'/'+row.path)),file=join(directory,'membership.jsonl');
  const fd=openSync(file,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600),hash=createHash('sha256');let cursor=state.cursor,rows=0,charged=bytes+snapshot.index.identity.size,complete=false;
  try{
   withCohortIndex(snapshot,db=>{
    const read=db.prepare('SELECT position,root_id,path,body FROM members WHERE position>=? ORDER BY position LIMIT ?');
    outer:for(;;){const page=read.all(cursor,Math.min(64,basis.frame.limits.residentMembers));if(!page.length){complete=true;break;}
     for(const row of page){const body=JSON.parse(row.body);charged+=Buffer.byteLength(row.body);if(charged>basis.policy.value.resources.maximumControlBytes)fail('LIMIT_EXCEEDED','Original membership selection exceeds the finite managed control allowance');
      const root=snapshot.roots.find(root=>root.id===row.root_id),logical=basis.binding.value.namespace+'/'+relative(basis.location.path,row.path).split(sep).join('/');
      cursor=row.position+1;
      if(!selected.has(row.root_id)||keepers.has(logical))continue;
      if(!root||body.held||body.guarantee!=='meaning'||body.kind!=='cache'||row.path!==body.path)fail('FORBIDDEN','Original indexed member is held or outside the generated meaning-only class');
      const part=relative(root.path,row.path).split(sep).join('/');if(!part||part.startsWith('../'))fail('IDENTITY_CONFLICT','Original member escaped its declared root');
      const line=canonical({rootId:row.root_id,path:part})+'\n';writeSync(fd,line);hash.update(line);rows++;
      if(rows===basis.frame.maximumGenerationFiles)break outer;
     }
    }
   });fsyncSync(fd);
  }finally{closeSync(fd);}
  return {snapshot,cursor,complete,charged,membership:{formatVersion:1,path:file,digest:'sha256:'+hash.digest('hex'),rows}};
 }
 compareMembership(original,current){
  withCohortIndex(original,left=>withCohortIndex(current,right=>{
   const find=left.prepare('SELECT body FROM members WHERE id=?');
   for(const row of right.prepare('SELECT id,body FROM members').iterate()){
    const prior=find.get(row.id),before=prior&&JSON.parse(prior.body),after=JSON.parse(row.body);
    if(!before||before.rootId!==after.rootId||before.path!==after.path||!same(fileVersion(before.before),fileVersion(after.before))||after.held){const error=new DomainError('IDENTITY_CONFLICT','A frozen producer member changed before automatic retirement; retain the original selection');error.details={memberId:row.id,missingOriginal:!before,rootChanged:before?.rootId!==after.rootId,pathChanged:before?.path!==after.path,versionFields:[...new Set([...Object.keys(fileVersion(before?.before)),...Object.keys(fileVersion(after.before))])].filter(key=>!same(before?.before?.[key]??null,after.before[key]??null)),held:!!after.held};throw error;}
   }
  }));
 }
 async run(contextId,runId){
  let state=this.state(contextId,runId);if(state?.externalRecovery)return;const admission=this.admissionBasis(contextId,runId);
  const completed=state?.state==='complete'&&Array.isArray(state.coveredRootIds);
  if(state&&!completed&&(state.effect!=='none'||state.blockedBasis===admission.digest||state.admissionAttempts>=(state.maximumAdmissions??0)))return;
  let basis=this.current(contextId,runId),admissionAttempts=(state?.admissionAttempts??0)+1;
  const coveredRootIds=state?.coveredRootIds??[],epochRootIds=basis.roots.map(root=>root.id).filter(id=>!coveredRootIds.includes(id));if(!epochRootIds.length)return;
  basis=this.current(contextId,runId,epochRootIds);
  const previous=state&&this.kernel.store.read(contextId).controlState.managedEvents['retirement:'+runId];
  const started=this.engine.now(),deadline=started+basis.frame.maximumCampaignMillis;
  state=this.save(contextId,runId,{kind:'managed-retirement',runId,indexDigest:basis.index.snapshotDigest,frame:structuredClone(basis.frame),admissionAttempts,startedAt:state?.startedAt??started,epochStartedAt:started,epochId:randomUUID(),deadline,epochRootIds,coveredRootIds,...(previous?{previousEpoch:{ref:previous.ref,digest:previous.digest}}:{}),ownerPid:process.pid,state:'preparing',cursor:0,generation:state?.generation??0,calls:state?.calls??0,confirmed:state?.confirmed??0,observedConfirmed:state?.observedConfirmed??0,logicalBytesRetired:state?.logicalBytesRetired??0,allocatedUpperBound:state?.allocatedUpperBound??0,charges:state?.charges??{},controlBytes:state?.controlBytes??0,limitations:['Declared native membership only; no complete host non-use or exclusive physical yield claim.','Meaning-only retirement withdraws exact old bytes and environment replay.','A new root scope requires a new accepted review after complete settlement; cumulative producer counters are retained.']});
  const finished=()=>({...state,state:'complete',coveredRootIds:[...new Set([...state.coveredRootIds,...state.epochRootIds])].sort()});
  const abort=new AbortController();this.abort=abort;const timer=setTimeout(()=>abort.abort(),basis.frame.maximumCampaignMillis);timer.unref();
  try{
   for(;;){
    basis=this.current(contextId,runId,state.epochRootIds);
    if(this.closed||this.engine.now()>=deadline)fail('LIMIT_EXCEEDED','The original finite retirement campaign stopped; preserve its cursor and native state');
    const directory=join(this.root,'runtime','managed-retirement',runId,state.epochId,String(state.generation));mkdirSync(directory,{recursive:true,mode:0o700});const native=lstatSync(directory);if(!native.isDirectory()||native.isSymbolicLink()||native.uid!==process.getuid()||native.mode&0o077)fail('IDENTITY_CONFLICT','Managed retirement controls require their private owned directory');
    const generation=this.generation(basis,state,directory);state.controlBytes+=generation.charged;
    if(state.controlBytes>basis.policy.value.resources.maximumControlBytes)fail('LIMIT_EXCEEDED','The original retirement campaign exhausted its managed control allowance');
    if(!generation.membership.rows){state={...state,cursor:generation.cursor};this.save(contextId,runId,finished());return;}
    const limits=structuredClone(basis.frame.limits);for(const [name,counter]of Object.entries(additive))limits[name]-=state.charges[counter]??0;
    limits.maximumLogicalBytes-=state.logicalBytesRetired;
    if(limits.maximumActiveMillis<=limits.recoveryReserveMillis||Object.keys(additive).some(name=>limits[name]<=0))fail('LIMIT_EXCEEDED','Original cumulative native resources are exhausted; charges cannot reset at a generation boundary');
    limits.maximumMillis=Math.min(limits.maximumMillis,limits.maximumActiveMillis,deadline-this.engine.now());
    const evidence=basis.frontier.roots.find(row=>basis.roots.some(root=>root.id===row.id)).evidence;
    const policy={formatVersion:1,id:randomUUID(),revision:1,enabled:true,target:basis.index.target,namespace:basis.binding.value.namespace,namespaceBinding:{ref:basis.binding.ref,digest:basis.binding.digest,review:{ref:basis.review.ref,digest:basis.review.digest}},roots:basis.roots.map(root=>({...root,kind:'generated',guarantee:'meaning',role:'released',creator:basis.run.value.operation.evidence,terminal:basis.run.value.operation.evidence,release:evidence,lossAcknowledged:true,limitations:basis.frontier.limitations})),membership:generation.membership,exclusions:[],authority:basis.policy.value.evidence,findings:evidence,continuation:{summary:'Use the current work evidence head and indexed disposition; exact old generated replay is withdrawn.',unresolved:[]},effects:['retire','recover'],limits,keepers:basis.frontier.keepers.map(row=>({...row,path:basis.binding.value.namespace+'/'+row.path}))};
    const custody={formatVersion:1,id:randomUUID(),revision:1,policyDigest:'',scope:[policy.target],ownerPid:process.pid,participants:['Qualified managed host; declared participation and native managed-reader frontier'],confirmed:true,unknownWriters:[],exclusions:[],evidence,consumers:{complete:true,readers:[]}};
    const policyFile=join(directory,'policy.json'),custodyFile=join(directory,'custody.json');
    const saveInputs=()=>{const p=canonical(policy)+'\n';publishPrivate(policyFile,p);custody.policyDigest=bytesDigest(Buffer.from(p));publishPrivate(custodyFile,canonical(custody)+'\n');};saveInputs();
    const inspection=await inspectCaptureCohort(this.root,{formatVersion:6,operation:'inspect',id:randomUUID(),target:policy.target,policyFile,custodyFile},this.domain,{signal:abort.signal});
    if(inspection.snapshot.coverage!=='complete'||inspection.snapshot.held||inspection.snapshot.files!==generation.membership.rows)fail('FORBIDDEN','Automatic retirement inspection is partial, held, or differs from frozen membership');
    this.compareMembership(generation.snapshot,inspection.snapshot);
    // Index observations are additional work, separate from the native effect
    // controller's own lifetime counters. Carry both across generations.
    const indexCharge={chargedReadBytes:inspection.snapshot.metrics.readBytes,chargedActiveMillis:Math.ceil(inspection.snapshot.metrics.elapsedMillis),metadataBytes:inspection.snapshot.index.identity.size};
    for(const [counter,n]of Object.entries(indexCharge))if((state.charges[counter]??0)+n>basis.frame.limits[Object.entries(additive).find(([,key])=>key===counter)[0]])fail('LIMIT_EXCEEDED','Original cumulative resources cannot fit this index observation');
    for(const [name,counter]of Object.entries(additive))limits[name]-=indexCharge[counter]??0;
    limits.maximumMillis=Math.min(limits.maximumMillis,limits.maximumActiveMillis);
    // Admission adds an exact snapshot digest, in new private files; originals
    // remain immutable and current custody is bound to the actual new bytes.
    policy.admittedSnapshotDigest=inspection.snapshot.snapshotDigest;
    const admittedPolicyFile=join(directory,'admitted-policy.json'),admittedCustodyFile=join(directory,'admitted-custody.json'),policyBytes=canonical(policy)+'\n';publishPrivate(admittedPolicyFile,policyBytes);custody.policyDigest=bytesDigest(Buffer.from(policyBytes));publishPrivate(admittedCustodyFile,canonical(custody)+'\n');
    const plan=await planCaptureCohort(this.root,{formatVersion:6,operation:'retire',id:randomUUID(),target:policy.target,snapshotFile:inspection.snapshotFile,snapshotDigest:inspection.snapshot.snapshotDigest,policyFile:admittedPolicyFile,custodyFile:admittedCustodyFile},this.domain);
    publishPrivate(join(directory,'plan.json'),canonical(plan)+'\n');
    state={...state,state:'planned',operationId:plan.id,planDigest:digest(plan),controlDirectory:directory,selection:{cursor:generation.cursor,complete:generation.complete,rows:generation.membership.rows},indexCharge};this.save(contextId,runId,state);
    let previous=0,result;
    for(;;){
     const current=this.current(contextId,runId,state.epochRootIds);if(current.review.digest!==basis.review.digest)fail('REVISION_CONFLICT','Prepared meaning changed after native planning; preserve this original operation');
     // The campaign's original timer still cancels this same owned child at
     // its deadline. A per-invocation maximum is not a minimum reservation:
     // short remaining work may finish before it. Keep the recovery reserve.
     if(this.closed||state.calls>=basis.frame.maximumCalls||this.engine.now()+limits.recoveryReserveMillis>=deadline)fail('LIMIT_EXCEEDED','The original call or wall allowance cannot fit another native window');
     state={...state,state:'dispatching',calls:state.calls+1};this.save(contextId,runId,state);
     result=await applyCaptureCohort(this.root,plan,this.domain,{reconcile:previous>0,signal:abort.signal});
     state={...state,state:result.state,native:result,observedConfirmed:state.confirmed+result.confirmed};this.save(contextId,runId,state);
     if(result.state==='complete')break;
     if(result.state!=='yielded'||result.reason!==timeYield||result.uncertain||result.confirmed<=previous||result.confirmed+result.remaining!==plan.files)fail('OUTCOME_UNKNOWN','Native retirement stopped outside a clean positive-progress time yield; inspect and recover the same original operation','reconcile');
     previous=result.confirmed;await yieldTurn();
    }
    for(const counter of Object.values(additive))state.charges[counter]=(state.charges[counter]??0)+(result.metrics[counter]??0)+(indexCharge[counter]??0);
    state={...state,state:'generation-complete',cursor:generation.cursor,generation:state.generation+1,confirmed:state.confirmed+result.confirmed,logicalBytesRetired:state.logicalBytesRetired+result.logicalBytesRetired,allocatedUpperBound:state.allocatedUpperBound+result.allocatedUpperBound};
    this.save(contextId,runId,state);this.observedSessions.set(digest(basis.run.value.session),{policyDigest:basis.policy.digest,work:basis.stream.value.work});while(this.observedSessions.size>basis.policy.value.resources.maximumResidentSessions)this.observedSessions.delete(this.observedSessions.keys().next().value);
    if(generation.complete){this.save(contextId,runId,finished());return;}await yieldTurn();
   }
  }catch(error){
   let progress;if(state.operationId)try{progress=readCohortProgress(this.root,basis.index.target,state.operationId);}catch{/* The original read failure remains primary; native paths stay retained. */}
   const unfinished=state.selection&&state.cursor<state.selection.cursor;
   this.save(contextId,runId,{...state,state:'held',...(progress?{native:progress,observedConfirmed:state.confirmed+(unfinished?progress.confirmed:0)}:{}),error:{code:error.code??'IO_ERROR',message:String(error.message).slice(0,512),recovery:'Read the retained preparation and native evidence before any continuation; preserve operation IDs, cursor, and charges.'}});throw error;
  }
  finally{clearTimeout(timer);this.abort=undefined;}
 }
 async reconcile(){
  const config=this.engine.config();if(this.closed||!config?.enabled)return;const snapshot=this.kernel.store.read(config.contextId),policy=snapshot.controlState.managedPolicies?.current;
  if(!policy?.value.nativeRetirement||!policy.value.defaults.retirement||policy.digest!==config.policyDigest)return;
  let count=0,recoveryBytes=0,failure;for(const stream of Object.values(snapshot.controlState.streams??{})){
   const m=this.kernel.managed,access=this.kernel.authorize(snapshot,'managed.status',this.engine.principalId,{contextId:config.contextId}),scope=m.scope(snapshot,stream.value.work,access,'incident.get',{incidentId:stream.value.work.incidentId}),headRef=scope.snapshot.controlState.currentWorkHeads?.[stream.value.work.incidentId],head=headRef&&scope.snapshot.controlState.workHeads?.[headRef.id];
   for(const frontier of head?.value.artifactFrontier??[]){
    if(this.closed)return;if(frontier.run.contextId!==config.contextId||frontier.run.systemId!==this.kernel.store.systemId||snapshot.controlState.streamRuns?.[frontier.run.id]?.value.streamId!==stream.value.id)continue;
    const prior=this.state(config.contextId,frontier.run.id),admission=this.admissionBasis(config.contextId,frontier.run.id),prepared=snapshot.controlState.managedEvents?.['lifecycle:'+frontier.run.id]?.value;
    if(prior?.state==='held'&&prior.operationId&&prior.selection&&prior.cursor<prior.selection.cursor){
     // Conservative reservation for the bounded plan/controller/native status
     // and authenticated publication packets. No global history scan.
     recoveryBytes+=8388608;if(++count>policy.value.resources.maximumPendingEvents||recoveryBytes>policy.value.resources.maximumControlBytes)fail('LIMIT_EXCEEDED','Original recovery readback exceeds the finite selected control allowance');
     if(await this.observeRecovery(config.contextId,frontier.run.id,prior))continue;
    }
    const nextScope=prior?.state==='complete'&&!prior.externalRecovery&&Array.isArray(prior.coveredRootIds)&&prepared?.roots.some(root=>root.decision==='meaning-prepared'&&!prior.coveredRootIds.includes(root.id));
    // Only a proven pre-entry refusal can be reconsidered after an actual
    // control change. Prepared/partial/uncertain native work never gets a new ID.
    if(prior&&!nextScope&&(prior.effect!=='none'||prior.blockedBasis===admission.digest||prior.admissionAttempts>=(prior.maximumAdmissions??0)))continue;
    if(++count>policy.value.resources.maximumPendingEvents)fail('LIMIT_EXCEEDED','Automatic retirement reached its finite selected frontier');
    if(!['prepared','partial'].includes(prepared?.state))continue;
    try{await this.run(config.contextId,frontier.run.id);}catch(error){
     const after=this.state(config.contextId,frontier.run.id);
     if(!after||after.effect==='none'||after.state==='complete')this.save(config.contextId,frontier.run.id,{...after,kind:'managed-retirement',runId:frontier.run.id,state:'held',effect:'none',sourceDigest:digest(frontier),blockedBasis:admission.digest,admissionAttempts:(prior?.admissionAttempts??0)+1,maximumAdmissions:prior?.maximumAdmissions??admission.maximumAdmissions,error:{code:error.code??'IO_ERROR',message:String(error.message).slice(0,512)}});
     failure??=error;
    }await yieldTurn();
   }
  }if(failure)throw failure;this.problem=undefined;
 }
 async close(){this.closed=true;clearImmediate(this.pending);this.pending=undefined;this.abort?.abort();await this.running;}
}
