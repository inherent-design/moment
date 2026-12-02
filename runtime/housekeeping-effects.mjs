import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {canonical,digest,fail} from './json.mjs';
import {readPrivateJson,replacePrivate} from './private-files.mjs';
import {housekeepingFrontier,publishHousekeeping,readHousekeeping} from './housekeeping-records.mjs';
import {buildHousekeepingIndex,artifactKey} from './housekeeping-index.mjs';
import {artifactGroup,capacityObservation} from './housekeeping-coordination.mjs';
import {captureFrontier,retainedCapture,captureRead} from './captures.mjs';
import {planCaptureLifecycle,applyCaptureLifecycle} from './capture-lifecycle.mjs';
import {nativeCapture} from './capture-maintenance.mjs';
import {reviewCaptureRetention} from './capture-retention.mjs';
import {validateSurface} from './bindings.mjs';
import * as core from './semantic-core.mjs';

const active=new Set(),same=(a,b)=>canonical(a)===canonical(b),targetKey=target=>canonical(target);
export function validateHousekeepingOccurrence(input){
 const keys=['id','job','proposalDigest','selectionDigest','maximumFiles','maximumBytes','metadataReserveBytes','foregroundReserveBytes','recoveryBytes'];
 if(!input||Object.keys(input).some(key=>!keys.includes(key))||keys.some(key=>!Object.hasOwn(input,key))||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(input.id)||typeof input.job!=='string'||!input.job.length||input.job.length>128||![input.proposalDigest,input.selectionDigest].every(value=>/^sha256:[0-9a-f]{64}$/.test(value)))fail('INVALID_ARGUMENT','Select one exact prepared job and bounded effect occurrence');
 for(const [name,min,max]of [['maximumFiles',1,4],['maximumBytes',1,16777216],['metadataReserveBytes',262144,8388608],['foregroundReserveBytes',0,Number.MAX_SAFE_INTEGER],['recoveryBytes',0,Number.MAX_SAFE_INTEGER]])if(!Number.isSafeInteger(input[name])||input[name]<min||input[name]>max)fail('LIMIT_EXCEEDED','Invalid maintenance '+name);
 if(!Number.isSafeInteger(input.foregroundReserveBytes+input.recoveryBytes))fail('LIMIT_EXCEEDED','Maintenance reserves exceed exact accounting');
 return structuredClone(input);
}
function retired(pid){
 if(!Number.isSafeInteger(pid)||pid<1||pid>2147483647)fail('IDENTITY_CONFLICT','Retained native process identity is invalid');
 try{process.kill(pid,0);return false;}catch(error){if(error.code==='ESRCH')return true;throw error;}
}

/** Internal admitted executor. A daemon scheduler supplies an explicitly enabled
 * occurrence; preparation alone never invokes this component. Every effect still
 * passes the installed policy/custody/preservation/native-reader admission.
 */
export class HousekeepingEffects{
 constructor(root,preparation,domain,{backend=nativeCapture,admit=()=>{}}={}){Object.assign(this,{root,preparation,domain,backend,admit});}
 cancel(value){
  const input=validateHousekeepingOccurrence(value),key=this.root+':'+input.id,path=join(this.root,'runtime/housekeeping','effect-'+input.id+'.json');
  if(active.has(key))fail('CAPABILITY_UNAVAILABLE','The controller is running; let it reach a named safe boundary before yielding');
  const state=readPrivateJson(path,2097152),ledger=this.preparation.ensureLedger();
  if(state.formatVersion!==1||state.identity!==digest(input)||!same(state.input,input)||!state.plan||state.plan.id!==input.id||!state.groups||state.children.some(child=>child.state==='running'&&!retired(child.pid)))fail('OUTCOME_UNKNOWN','Only an exact prepared operation with terminal native readers can yield','reconcile');
  if(state.ownerPid!==process.pid&&!retired(state.ownerPid))fail('CAPABILITY_UNAVAILABLE','The original controller is still live; let it settle before yielding');
  if(state.result?.state==='cancelled')return {...state.result,replayed:true};
  const operation=digest(state.plan),op=ledger.readOperation(operation);
  if(!['prepared','cancelled'].includes(op.phase))fail('OUTCOME_UNKNOWN','Entered native effects require their exact receipt/recovery; they cannot be cancelled as preparation','reconcile');
  const cancelled=op.phase==='cancelled'?{observation:'exact-operation-already-cancelled'}:ledger.cancel({expectedRevision:ledger.revision(),idempotencyKey:input.id+':cancel',operationDigest:operation});
  const acquisition=state.steps.capacity;
  if(acquisition?.result?.reservation){
   if(acquisition.request.holder!=='maintenance:'+input.id||acquisition.request.idempotencyKey!==input.id+':capacity')fail('IDENTITY_CONFLICT','Yield cannot release a different producer reservation');
   ledger.settleAcquisition({expectedRevision:ledger.revision(),idempotencyKey:input.id+':cancel-capacity:'+ledger.revision(),acquisition:{method:'reserve',input:acquisition.request},handles:[acquisition.result.reservation]});
  }
  state.phase='cancelled';state.result={state:'cancelled',reason:'Prepared maintenance yielded without entering native effects; original task and existing readers remain',cancelled,replayed:false};replacePrivate(path,canonical(state)+'\n');
  // Cancelled preparations need no live operation root. Keep groups/readers;
  // otherwise a later completed occurrence could never collect shared groups.
  try{state.collection=ledger.collect({expectedRevision:ledger.revision(),idempotencyKey:input.id+':collect-cancelled',operations:[{operationDigest:operation,phase:'cancelled'}],groups:[]});replacePrivate(path,canonical(state)+'\n');}catch{/* Retain exact settled metadata if observation/collection failed. */}
  return state.result;
 }
 selection(input){
  this.admit(input);
  const group=this.preparation.config?.enabled&&this.preparation.config.groups.find(group=>group.id===input.job);
  if(!group||digest(group)!==input.selectionDigest)fail('REVISION_CONFLICT','Selected preparation routing changed or is disabled; preserve the exact effect obligation','reconcile');
  if(this.preparation.family?.config?.enabled&&group.id==='verifier-family:'+this.preparation.family.config.id)this.preparation.family.assertScope(group);
  return group;
 }
 async fresh(group){
  const frontier=await housekeepingFrontier(this.root,group.frontier.map(target=>({target})),this.domain),index=buildHousekeepingIndex(frontier.entries,{complete:frontier.complete});
  if(!index.complete||frontier.gaps.length)fail('CAPABILITY_UNAVAILABLE','The current authorized dependency frontier is incomplete; no effect is admitted: '+canonical([...frontier.gaps,...index.gaps]));
  return {frontier,index};
 }
 async execute(value){
  const input=validateHousekeepingOccurrence(value),key=this.root+':'+input.id;
  if(active.has(key))fail('CAPABILITY_UNAVAILABLE','This exact maintenance occurrence is still running; inspect its eventual receipt','reconcile');active.add(key);
  try{return await this.run(input);}finally{active.delete(key);}
 }
 async run(input){
  let group=this.selection(input);const ledger=this.preparation.ensureLedger(),path=join(this.root,'runtime/housekeeping','effect-'+input.id+'.json'),identity=digest(input),resuming=existsSync(path);let state;
  if(resuming){
   state=readPrivateJson(path,2097152);
   if(state.formatVersion!==1||state.identity!==identity||!same(state.input,input)||!same(state.selection,group)||!Array.isArray(state.children)||state.children.length>128||!state.steps||!['preparing','waiting','effects','unknown','verifying','held','complete','cancelled'].includes(state.phase)||Object.keys(state).some(key=>!['formatVersion','identity','input','selection','ownerPid','children','steps','source','plan','groups','packageId','phase','nativeReceipt','package','outcome','result','error','collection'].includes(key)))fail('IDENTITY_CONFLICT','Retained housekeeping operation differs from its exact occurrence; preserve it');
   if(state.ownerPid!==process.pid&&!retired(state.ownerPid))fail('CAPABILITY_UNAVAILABLE','The original effect controller is still live; wait for its actual terminal handback','reconcile');
   for(const child of state.children){
    if(!['running','closed','retirement-observed'].includes(child.state))fail('IDENTITY_CONFLICT','Unknown native child observation; preserve its recovery custody');
    if(!state.result&&child.state!=='running'&&!retired(child.pid))fail('CAPABILITY_UNAVAILABLE','A recorded native PID is live despite its retained closure label; obtain actual process-identity/closure evidence before recovery','reconcile');
    if(child.state==='running'){if(!retired(child.pid))fail('CAPABILITY_UNAVAILABLE','An original native child is still live; do not launch another apply','reconcile');child.state='retirement-observed';}
   }
   state.ownerPid=process.pid;
  }else state={formatVersion:1,identity,input,selection:group,ownerPid:process.pid,children:[],steps:{},packageId:randomUUID(),phase:'preparing'};
  const save=()=>{const bytes=canonical(state)+'\n';if(Buffer.byteLength(bytes)>2097152)fail('LIMIT_EXCEEDED','Effect recovery metadata exceeds2MiB; retain its exact native plan/journal');replacePrivate(path,bytes);};save();
  const change=(method,fields)=>ledger[method]({expectedRevision:ledger.revision(),idempotencyKey:randomUUID(),...fields});
  const step=async(name,kind,build,dispatch)=>{
   const old=state.steps[name],args=old?.request??await build();
   if(old&&(old.kind!==kind||!same(args,await build(old.request))||Object.keys(old).some(key=>!['kind','request','result'].includes(key))))fail('IDENTITY_CONFLICT','Retained maintenance step differs from its actual scope');
   if(old?.result)return old.result;
   if(!old){state.steps[name]={kind,request:args};save();}
   const result=await dispatch(args);state.steps[name].result=result;save();return result;
  };
  const backend=async(operation,args,options={})=>{
   if(state.children.length>=128)fail('LIMIT_EXCEEDED','Native operation history is full; retain its exact recovery obligation');
   let observed,saveError;
   const result=await this.backend(operation,args,{...options,onSpawn:child=>{
    observed={pid:child.pid,operation,state:'running'};state.children.push(observed);save();
    child.once('close',(code,signal)=>{observed.state='closed';observed.code=code;observed.signal=signal;try{save();}catch(error){saveError=error;}});
   },...(options.authorize?{authorize:async message=>{await options.authorize(message);await guard();}}:{})});
   if(saveError)throw saveError;
   if(observed?.state==='running')fail('OUTCOME_UNKNOWN','Native result arrived without observed child closure; preserve its custody','reconcile');
   return result;
  };
  const capacity=()=>{
   const observed=capacityObservation(this.root),own=state.steps.capacity?.result?.reservation,others=ledger.status().reservations.filter(row=>row.id!==own?.id&&row.volume===observed.volume).map(row=>row.bytes);
   if(own&&!ledger.status().reservations.some(row=>row.id===own.id&&row.volume===own.volume&&row.bytes===own.bytes&&row.holder===own.holder))fail('LEASE_STALE','The exact maintenance capacity reservation is unavailable');
   if(!core.housekeepingCapacity(observed.availableBytes,[input.metadataReserveBytes,input.foregroundReserveBytes,input.recoveryBytes,...others]))fail('LIMIT_EXCEEDED','Maintenance must yield to foreground, existing work and recovery reserves','reconcile');
   return observed;
  };
  const validatePlan=()=>{
   validateSurface('CaptureLifecyclePlan',state.plan);
   if(state.plan.operation!=='retire'||state.plan.id!==input.id||!same(state.plan.target,state.source?.experiment.target)||state.plan.items.length>input.maximumFiles||state.plan.items.some(item=>item.guarantee!=='meaning'||!state.source.ids.includes(item.targetId)||item.before.dev!==capacityObservation(this.root).volume)||core.captureSum(state.plan.items.map(item=>item.before.size))>input.maximumBytes)fail('FORBIDDEN','Native plan exceeds the exact disposable occurrence or its observed capacity volume');
   const review=group.reviews.find(review=>same(review.target,state.plan.target));
   if(!review||state.plan.policyFile!==review.policyFile||state.plan.custodyFile!==review.custodyFile||state.plan.items.some(item=>!review.payloadIds.includes(item.targetId)))fail('FORBIDDEN','Native plan is outside the currently selected policy/custody frontier');
  };
  const guard=async()=>{
   group=this.selection(input);validatePlan();capacity();
   const op=ledger.readOperation(digest(state.plan));
   if(!['effects','unknown'].includes(op.phase)||op.waiting.length||!same(op.groups,state.groups))fail('CAPABILITY_UNAVAILABLE','Exact retiring groups, fences or readers changed; retain the native transaction','reconcile');
   await indexGuard();
  };
  const indexGuard=async()=>{
   const current=await this.fresh(group),source=current.frontier.entries.find(entry=>same(entry.experiment.target,state.source.experiment.target));
   if(!source||source.sourceDigest!==state.source.sourceDigest||source.experiment.manifestDigest!==state.source.experiment.manifestDigest)fail('REVISION_CONFLICT','Selected package or capture changed before native retirement','reconcile');
   const selected=group.reviews.find(review=>same(review.target,source.experiment.target));if(!selected)fail('FORBIDDEN','Current occurrence has no selected preservation review');
   const reviewed=await reviewCaptureRetention(this.root,{...selected,payloadIds:state.source.ids,manifestDigest:source.experiment.manifestDigest,maximumBytes:65536},this.domain);
   if(reviewed.omittedPayloadIds.length)fail('LIMIT_EXCEEDED','Current preservation review is incomplete');
   for(const id of state.source.ids){
    const item=current.index.items.find(item=>item.key===artifactKey(source.experiment.target,id)),row=reviewed.items.find(row=>row.id===id),eligible=row?.decision==='CaptureRetentionCandidateMeaning';
    if(!item||!row||core.housekeepingDecision({role:item.role,protected:item.protected,selected:item.selected,terminal:item.terminal,sealed:item.sealed,coverage:current.index.complete,required:item.required,readers:row.decision==='CaptureRetentionDeferConsumers',policy:row.decision!=='CaptureRetentionDeferPolicy',evidence:eligible,loss:eligible})!=='HousekeepingCandidate')fail('FORBIDDEN','Current support, reader, preservation or current/fallback obligations retain this environment');
   }
  };
  try{
   if(state.result){if(state.result.state==='complete'){validatePlan();const actual=await applyCaptureLifecycle(this.root,state.plan,this.domain,{backend,reconcile:true});if(!same(actual,state.nativeReceipt))fail('IDENTITY_CONFLICT','Completed effect receipt differs from the actual native transaction');}return {...state.result,replayed:true};}
   if(!state.source){
    const nominated=ledger.readPreparation(input.job,input.proposalDigest).value;
    if(!nominated.coverage||nominated.omittedItems?.length||nominated.kind!=='housekeeping.consolidation-proposal/1')fail('CAPABILITY_UNAVAILABLE','The selected proposal is incomplete or held; obtain a current bounded preparation');
    const current=await this.fresh(group);
    if(nominated.frontier.length!==current.frontier.entries.length||current.frontier.entries.some(entry=>!nominated.frontier.some(row=>same(row.target,entry.experiment.target)&&row.manifestDigest===entry.experiment.manifestDigest&&row.packageDigest===entry.sourceDigest&&same(row.packageRecord,entry.source))))fail('REVISION_CONFLICT','Prepared package frontier changed; obtain a new proposal');
    const candidates=nominated.items.filter(row=>row.decision==='HousekeepingCandidate');
    const first=candidates[0],entry=first&&current.frontier.entries.find(entry=>same(entry.experiment.target,first.target));
    if(!entry){state.result={state:'held',reason:'No admitted disposable environment in this exact proposal',replayed:false};save();return state.result;}
    const ids=[];let bytes=0;
    for(const row of candidates.filter(row=>same(row.target,entry.experiment.target))){const item=current.index.items.find(item=>item.key===artifactKey(row.target,row.id));if(!item||bytes+item.bytes>input.maximumBytes||ids.length>=input.maximumFiles)continue;ids.push(row.id);bytes+=item.bytes;}
    if(!ids.length)fail('LIMIT_EXCEEDED','No selected disposable artifact fits this occurrence');
    state.source={experiment:entry.experiment,source:entry.source,sourceDigest:entry.sourceDigest,ids};save();await indexGuard();
   }
   if(!state.nativeReceipt){
    const reservation=await step('capacity','capacity',old=>({kind:'capacity',expectedRevision:old?.expectedRevision??ledger.revision(),idempotencyKey:input.id+':capacity',holder:'maintenance:'+input.id,bytes:input.metadataReserveBytes,recoveryBytes:input.foregroundReserveBytes+input.recoveryBytes}),args=>this.preparation.acquire(args));
    if(!reservation.reservation)fail('IDENTITY_CONFLICT','Maintenance lacks an actual capacity receipt');capacity();
    if(!state.plan){
     const review=group.reviews.find(review=>same(review.target,state.source.experiment.target));if(!review)fail('FORBIDDEN','No native preservation policy selected for this environment');
     state.plan=await planCaptureLifecycle(this.root,{formatVersion:2,id:input.id,operation:'retire',target:state.source.experiment.target,manifestDigest:state.source.experiment.manifestDigest,policyFile:review.policyFile,custodyFile:review.custodyFile,selections:state.source.ids.map(targetId=>({targetId}))},this.domain,backend);save();
    }
    validatePlan();
    if(!state.plan.items.length){await settleCapacity();state.phase='held';state.result={state:'held',reason:'Current native preservation/readership admission defers every selected artifact',deferred:state.plan.deferred,replayed:false};save();return state.result;}
    if(!state.groups){
     const retained=await retainedCapture(this.root,state.plan.target,this.domain),frontier=await captureFrontier(retained.manifest,this.domain),selected=state.plan.items.map(item=>({group:artifactGroup(state.plan.target,item.targetId),basis:digest({target:state.plan.target,payload:frontier.payloads.find(row=>row.id===item.targetId)})}));
     selected.push({group:'capture-support:'+canonical(state.plan.target),basis:digest({target:state.plan.target,kind:'capture-support'})},{group:'housekeeping-volume:'+capacityObservation(this.root).volume,basis:digest({volume:capacityObservation(this.root).volume})});
     for(const item of selected)change('define',item);
     let op;try{op=ledger.readOperation(digest(state.plan));}catch(error){if(error.code!=='NOT_FOUND')throw error;}
     if(op){if(!same(op.groups.map(({group,basis})=>({group,basis})),selected))fail('IDENTITY_CONFLICT','Retained operation has a different exact group basis');}
     else op=change('begin',{operationDigest:digest(state.plan),groups:selected});
     state.groups=op.groups;state.phase=op.phase==='prepared'?'waiting':'unknown';save();
    }
    const op=ledger.readOperation(digest(state.plan));
    if(op.phase==='prepared'){
     if(op.waiting.length)return {state:'waiting',reason:'Existing selected artifact readers may finish naturally; unrelated work is available',waiting:op.waiting,journalPath:path,replayed:false};
     await indexGuard();capacity();this.selection(input);change('enter',{operationDigest:digest(state.plan)});state.phase='effects';save();
    }else if(!['effects','unknown'].includes(op.phase))fail('OUTCOME_UNKNOWN','The retained effect operation requires its exact native settlement','reconcile');
    state.nativeReceipt=await applyCaptureLifecycle(this.root,state.plan,this.domain,{backend,reconcile:resuming||state.phase==='unknown'});validateSurface('CaptureLifecycleReceipt',state.nativeReceipt);state.phase='verifying';save();
   }
   validatePlan();
   const actual=await applyCaptureLifecycle(this.root,state.plan,this.domain,{backend,reconcile:true});if(actual.state!=='complete'||!same(actual,state.nativeReceipt)||!actual.publication)fail('OUTCOME_UNKNOWN','Actual native effects/availability are not settled','reconcile');
   const packet=await captureRead(this.root,{target:state.plan.target,payloadIds:state.plan.items.map(item=>item.targetId),maximumBytes:65536,includeLifecycle:true},this.domain);
   if(packet.manifestDigest!==actual.publication.digest||packet.omittedPayloadIds.length||packet.payloads.length!==state.plan.items.length||packet.payloads.some(item=>item.declared.kind!=='intentionally-retired'||item.observation!=='absent'))fail('OUTCOME_UNKNOWN','Current managed availability does not match the admitted intentional retirement','reconcile');
   const experiment=structuredClone(state.source.experiment);experiment.manifestDigest=actual.publication.digest;
   experiment.resumption.limitations=[...new Set([...experiment.resumption.limitations,'Original environment artifacts '+state.plan.items.map(item=>item.targetId).join(', ')+' were intentionally retired; retained reports/major witnesses and shared inputs support resumption, not exact historical timing/workspace replay.'])];
   experiment.evidence={sources:[state.source.source,actual.publication.record],method:'Actual native meaning-preserving retirement and managed availability readback; original outcome/witnesses retained without acceptance relabeling.',artifactDigests:[digest(state.plan),digest(actual)]};
   state.package=await step('package','housekeeping.record',async old=>({id:state.packageId,contextId:state.plan.target.contextId,expectedRevision:old?.expectedRevision??(await this.domain('context.get',{contextId:state.plan.target.contextId})).revision,idempotencyKey:input.id+':package',experiment}),args=>publishHousekeeping(this.root,args,this.domain));
   const packageRead=await readHousekeeping(this.root,{target:state.plan.target,record:state.package.record,maximumBytes:65536},this.domain);
   if(!same(packageRead.experiment,experiment)||packageRead.capture?.state!=='matching')fail('OUTCOME_UNKNOWN','Additive post-retirement resumption package is not verified','reconcile');
   let op;try{op=ledger.readOperation(digest(state.plan));}catch(error){if(error.code!=='NOT_FOUND'||state.outcome!=='complete'||ledger.status().groups.some(group=>group.retiring===digest(state.plan)))throw error;}
   if(!op){state.collection={observation:'exact-operation-and-retiring-fences-absent'};}
   else if(op.phase==='complete'){if(op.receipt!==digest(actual))fail('IDENTITY_CONFLICT','Settled ledger receipt differs from the native operation');}
   else change('recordOutcome',{operationDigest:digest(state.plan),outcome:'complete',receiptDigest:digest(actual)});
   state.outcome='complete';save();await settleCapacity();
   if(op)try{state.collection=change('collect',{operations:[{operationDigest:digest(state.plan),phase:'complete',receiptDigest:digest(actual)}],groups:state.groups.map(item=>({group:item.group,basis:item.basis,fence:item.fence}))});}catch(error){state.collection={held:true,reason:error.code??'CAPABILITY_UNAVAILABLE'};}
   state.phase='complete';state.result={state:'complete',target:state.plan.target,planDigest:digest(state.plan),nativeReceipt:actual,package:state.package,collection:state.collection,replayed:false,limitations:['Logical removal and native allocated upper bounds are not exclusive host/private reclamation.','Cooperative per-volume execution is not OS-global exclusion or a complete reverse-reference census.']};save();return state.result;
  }catch(error){
   state.error={code:error.code??'OUTCOME_UNKNOWN',message:error.code?error.message:'Native maintenance did not settle; preserve its exact journal'};
   if(state.plan&&state.groups){let op;try{op=ledger.readOperation(digest(state.plan));}catch{}if(op&&['effects','unknown'].includes(op.phase)){state.phase='unknown';change('recordOutcome',{operationDigest:digest(state.plan),outcome:'unknown',receiptDigest:digest(state.error)});}}
   save();error.details={journalPath:path,planDigest:state.plan?digest(state.plan):null,phase:state.phase,cause:error.code??'NATIVE_IO_FAILURE'};error.retry='reconcile';throw error;
  }
  async function settleCapacity(){
   const acquisition=state.steps.capacity;if(!acquisition?.result?.reservation)return;
   const result=ledger.settleAcquisition({expectedRevision:ledger.revision(),idempotencyKey:input.id+':settle-capacity:'+ledger.revision(),acquisition:{method:'reserve',input:acquisition.request},handles:[acquisition.result.reservation]});state.steps.capacitySettlement={kind:'settlement',request:{acquisitionKey:acquisition.request.idempotencyKey},result};save();
  }
 }
}
