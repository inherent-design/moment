import {canonical,digest,fail,DomainError} from './json.mjs';
import {mutationEvents} from './events.mjs';
import {managedProducerProfiles} from './managed-profiles.mjs';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import * as core from './semantic-core.mjs';
import {ManagedRetirement} from './managed-retirement.mjs';
import {buildManagedUseIndex} from './managed-use-index.mjs';
import {sameManagedWork} from './managed-work.mjs';

const same=(a,b)=>canonical(a)===canonical(b);
const id=value=>{const h=digest(value).slice(7,39);return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;};

/** Coalesced preparation of current, explicitly selected producer frontiers.
 * No payload reads, inference, process launch, capture publication or effects.
 * Native retirement admission remains a separate consumer of a prepared basis. */
export class ManagedLifecycle {
 constructor(root,{kernel,principalId,config,domain,onChange=()=>{},now=()=>Date.now()}={}){
  Object.assign(this,{root,kernel,principalId,config,onChange,now});this.contexts=new Set();this.problem=undefined;
  this.reviewPort=(snapshot,selection,binding,access,roots)=>this.qualifyReview(snapshot,selection,binding,access,roots);kernel.managed.nativeLifecycleReview=this.reviewPort;
  if(domain&&process.platform==='darwin')this.retirement=new ManagedRetirement(this,domain);
  else if(domain)this.retirementUnavailable='Indexed preparation is available; automatic physical cohort effects require the qualified Darwin native profile';
 }
 coverage(){const production=!!this.kernel.managed.nativeReceipt;return {preparation:true,production,retirement:!!this.retirement,...(production?{partialFeatures:['production']}:{})};}
 status(){return {preparation:{loaded:true,pending:!!this.pending||!!this.running,diagnostic:this.problem??null},production:{loaded:!!this.kernel.managed.nativeReceipt,reason:'The qualified foreground producer port is available; ordinary unwrapped tools, escaped descendants, and remote provider finality remain outside its observation'},retirement:this.retirement?.status()??{loaded:false,reason:this.retirementUnavailable??'Prepared meaning still requires current native effect admission'}};}
 observed(session){
  const config=this.config();if(!config?.enabled)return [];const bound=config&&this.kernel.store.read(config.contextId).controlState.managedSessions?.[digest(session).slice(7)]?.value;
  const current=map=>{const value=map?.get(digest(session));return value?.policyDigest===config?.policyDigest&&(!bound?.work||sameManagedWork(bound.work,value.work));};
  return [...(current(this.observedSessions)?['preparation']:[]),...(current(this.observedProduction)?['production']:[]),...(current(this.retirement?.observedSessions)?['retirement']:[])];
 }
 observe(){this.wake();}
 committed(event){if(this.closed||event.method.startsWith('$managed.lifecycle.'))return;try{const config=this.config();if(config?.enabled&&(event.contextId===config.contextId||this.contexts.has(event.contextId))){
   if(event.method==='stream.observe'&&event.contextId===config.contextId){const snapshot=this.kernel.store.read(config.contextId);for(const ref of event.subjectRefs??[]){const run=snapshot.controlState.streamRuns?.[ref.id]?.value,receipt=run&&this.kernel.managed.nativeReceipt?.(config.contextId,run.id);if(run&&receipt?.requestDigest===run.requestDigest&&run.policyBasis?.digest===config.policyDigest){this.observedProduction??=new Map();this.observedProduction.set(digest(run.session),{policyDigest:config.policyDigest,work:snapshot.controlState.streams[run.streamId].value.work});while(this.observedProduction.size>snapshot.controlState.managedPolicies.current.value.resources.maximumResidentSessions)this.observedProduction.delete(this.observedProduction.keys().next().value);}}}
   this.wake();
  }}catch(error){this.problem={code:error.code??'IO_ERROR',message:String(error.message).slice(0,256),recovery:'Review the retained managed-host configuration'};}}
 nextDelay(){return this.nextAt===undefined?null:Math.max(0,this.nextAt-this.now());}
 maintain(){if(this.nextAt!==undefined&&this.now()>=this.nextAt)this.wake();}
 wake(){
  if(this.closed)return;if(this.running){this.again=true;return;}if(this.pending)return;
  this.pending=setImmediate(()=>{this.pending=undefined;this.running=this.reconcile().catch(error=>{this.problem={code:error.code??'IO_ERROR',message:String(error.message).slice(0,256),recovery:'Read the original source and current policy before changing this preparation'};}).finally(()=>{this.running=undefined;this.onChange();if(this.again){this.again=false;this.wake();}});});
 }
 save(snapshot,key,value){
  const contextId=snapshot.context.id,previous=snapshot.controlState.managedEvents?.[key];if(previous&&same(previous.value,value))return previous;
  const revision=snapshot.context.revision+1,stored=this.kernel.stored(contextId,value,revision,this.principalId,id([key,digest(value)])),mutation={contextId,expectedRevision:snapshot.context.revision,idempotencyKey:'managed-preparation:'+digest([key,value])};
  const controlChanges=[{namespace:'managedEvents',key,value:stored}];
  if(previous)controlChanges.push({namespace:'managedEvents',key:previous.ref.id,value:previous});
  const batch={mutation,principalId:this.principalId,requestDigest:digest([key,value]),changes:[],controlChanges,events:[],outbox:[],response:stored};
  batch.events=mutationEvents(this.kernel,'$managed.lifecycle.review',mutation,snapshot,batch,id([key,value]));
  const result=this.kernel.store.commit(batch,'$managed.lifecycle.review');if(!result.ok)fail(result.error.code,result.error.message,result.error.retry);return stored;
 }
 finishPending(snapshot,streamId,runId){
  const key='lifecycle-pending:'+streamId,queue=snapshot.controlState.managedEvents?.[key]?.value;
  if(queue?.runIds.includes(runId)){this.save(snapshot,key,{...queue,runIds:queue.runIds.filter(value=>value!==runId)});return this.kernel.store.read(snapshot.context.id);}return snapshot;
 }
 qualifyReview(snapshot,selection,binding,access,selectedRoots){
  if(this.closed)fail('CAPABILITY_UNAVAILABLE','Native lifecycle review is closed');
  if(selection.ref.contextId!==snapshot.context.id||selection.ref.systemId!==this.kernel.store.systemId)fail('FORBIDDEN','Lifecycle review must belong to the original native producer realm');
  const m=this.kernel.managed,stored=m.resolve(snapshot,selection.ref,access),review=stored.value;
  if(stored.digest!==selection.digest||review.kind!=='lifecycle-preparation'||!['prepared','partial'].includes(review.state)||review.run.id!==binding.value.runId||review.streamId!==binding.value.streamId)fail('IDENTITY_CONFLICT','This namespace does not match its original prepared lifecycle review');
  const config=this.config(),policy=snapshot.controlState.managedPolicies?.current;
  if(!config?.enabled||config.contextId!==snapshot.context.id||config.policyDigest!==policy?.digest||!policy.value.defaults.retirement)fail('FORBIDDEN','Current host adoption does not admit native retirement');
  const stream=m.entry(snapshot,'streams',review.streamId,access),run=m.entry(snapshot,'streamRuns',review.run.id,access,{owner:true}),current=this.selection(snapshot,stream,run,access,policy);
  const ready=core.managedReview({event:'review-due',terminal:['sealed','reviewed','settled'].includes(run.value.state)&&run.value.operation.childrenRetired,condition:!current.holds.length&&!current.waiting&&current.roots.some(row=>row.decision==='meaning-prepared'),budget:true});
  if(ready!=='review-queued'||digest(current.basis)!==review.sourceDigest||!same(current.roots,review.roots))fail('REVISION_CONFLICT','Prepared lifecycle meaning changed; preserve the original operation and review the current head, sources, policy and grace before another effect','refresh');
  const eligible=new Set(current.roots.filter(row=>row.decision==='meaning-prepared').map(row=>row.id));
  if(!selectedRoots?.length||new Set(selectedRoots.map(row=>row.id)).size!==selectedRoots.length||selectedRoots.some(row=>!eligible.has(row.id)||!run.value.artifactIndex.observedRoots.some(root=>root.id===row.id&&root.path===row.path)))fail('FORBIDDEN','Native retirement must select only the exact prepared root IDs and original indexed paths; other roots and missing legacy paths remain held');
  return {review:stored,run,stream,frontier:current.frontier,roots:current.roots.filter(row=>row.decision==='meaning-prepared').map(row=>row.id)};
 }
 selection(snapshot,stream,run,access,policy){
  const m=this.kernel.managed,scope=m.scope(snapshot,stream.value.work,access,'incident.get',{incidentId:stream.value.work.incidentId}),incident=m.target(snapshot,stream.value.work,access);
  this.contexts.add(scope.snapshot.context.id);
  const pointer=scope.snapshot.controlState.currentWorkHeads?.[stream.value.work.incidentId],head=pointer&&scope.snapshot.controlState.workHeads?.[pointer.id];
  const useIndex=buildManagedUseIndex(this.kernel,snapshot,access,{maximumBytes:Math.min(1048576,policy.value.resources.maximumControlBytes)});
  const basis={policy:policy.digest,stream:stream.digest,run:run.digest,head:head?.digest??null,incident:incident.digest,uses:useIndex.digest};
  const holds=[],roots=[],frontier=head?.value.artifactFrontier?.find(row=>same(row.run,this.kernel.ref(snapshot.context.id,run.value.id)));
  if(!head||pointer.incidentDigest!==incident.digest)holds.push('Publish the useful current evidence head against the current incident');
  if(!useIndex.complete)holds.push('The admitted current dependency/use frontier is incomplete: '+useIndex.gaps.slice(0,3).map(row=>row.reason).join('; '));
  if(head){try{m.currentBasis(scope.snapshot,head.value.basis,scope.access);}catch(error){if(!(error instanceof DomainError))throw error;holds.push(error.code+': '+error.message);basis.sourceProblem=digest([error.code,error.message]);}}
  if(!stream.value.enabled)holds.push('The current producer stream is disabled');
  if(!policy.value.defaults.preparation)holds.push('The current host preparation default is off');
  const session=snapshot.controlState.managedSessions?.[digest(run.value.session).slice(7)]?.value;
  if(!session||!['work','helper'].includes(session.kind)||session.overrides.preparation==='disabled')holds.push('The original session does not admit automatic preparation');
  if(!run.value.profile||!same(run.value.profile,stream.value.profile)||!managedProducerProfiles().some(profile=>same(profile,run.value.profile))||!policy.value.profiles.some(profile=>same(profile,run.value.profile)))holds.push('The original native profile needs current compatibility admission');
  if(!run.value.artifactIndex||!run.value.outputQualification?.nativeMembership||!run.value.operation.childrenRetired||!['sealed','reviewed','settled'].includes(run.value.state))holds.push('Complete the original native producer, indexed membership and profile declaration');
  if(!frontier)holds.push('Select the useful evidence and explicit transient/KEEP/unknown dispositions for this original run');
  if(run.value.pendingOperations.length||head?.value.pendingOperations.length)holds.push('Reconcile the retained pending operations before transient admission');
  if(frontier){
   if(frontier.snapshotDigest!==run.value.artifactIndex?.snapshotDigest)holds.push('Current evidence head selects a different producer snapshot');
   for(const root of frontier.roots){
    const qualification=run.value.outputQualification?.roots.find(row=>row.id===root.id);
    const required=useIndex.uses.some(use=>same(use.run,this.kernel.ref(snapshot.context.id,run.value.id))&&(!use.rootIds.length||use.rootIds.includes(root.id)));
    roots.push({id:root.id,disposition:root.disposition,decision:root.disposition!=='transient'||required?'held':qualification?.decision!=='declaration-current'?'held':'meaning-prepared',reason:required?'A current raw-support, runtime, pin, recovery, or positive identity obligation retains this original root':root.disposition!=='transient'?root.reason:qualification?.decision!=='declaration-current'?'The original producer declaration retains a role, dependency or profile condition':root.reason});
   }
  }
  const graceUntil=Date.parse(run.recordedAt)+Math.max(stream.value.retention.minimumGraceMillis,stream.value.retention.reviewAfterMillis);
  if(!Number.isFinite(graceUntil))holds.push('The native seal time is unavailable');
  const waiting=Number.isFinite(graceUntil)&&this.now()<graceUntil;
  return {basis,holds,roots,frontier,waiting,graceUntil};
 }
 async reconcile(){
  this.nextAt=undefined;const turnStarted=performance.now(),config=this.config();if(this.closed||!config?.enabled)return;let snapshot=this.kernel.store.read(config.contextId),policy=snapshot.controlState.managedPolicies?.current;
  if(!policy?.value.enabled||!policy.value.defaults.preparation||policy.digest!==config.policyDigest)return;
  const streams=Object.values(snapshot.controlState.streams??{}).filter(row=>row.value.enabled);
  if(streams.length>policy.value.resources.maximumResidentStreams)fail('LIMIT_EXCEEDED','Current producer stream frontier exceeds the adopted resident limit');
  this.contexts=new Set();this.observedSessions??=new Map();
  const maximum=policy.value.resources.maximumPendingEvents;let prepared=0;
  for(const stream of streams){
   if(this.closed)break;
   snapshot=this.kernel.store.read(config.contextId);policy=snapshot.controlState.managedPolicies.current;
   if(policy.digest!==config.policyDigest||!policy.value.enabled)break;
   const access=this.kernel.authorize(snapshot,'managed.status',this.principalId,{contextId:config.contextId});if(!access.operator)fail('FORBIDDEN','Automatic preparation requires its current private host owner');
   const scope=this.kernel.managed.scope(snapshot,stream.value.work,access,'incident.get',{incidentId:stream.value.work.incidentId});this.contexts.add(scope.snapshot.context.id);
   const pointer=scope.snapshot.controlState.currentWorkHeads?.[stream.value.work.incidentId],head=pointer&&scope.snapshot.controlState.workHeads?.[pointer.id];
   const runIds=new Set((head?.value.artifactFrontier??[]).filter(item=>item.run.contextId===config.contextId&&item.run.systemId===this.kernel.store.systemId).map(item=>item.run.id));
   for(const runId of snapshot.controlState.managedEvents?.['lifecycle-pending:'+stream.value.id]?.value.runIds??[])runIds.add(runId);
   const selected=[...runIds].map(runId=>({run:this.kernel.ref(config.contextId,runId)}));
   if(selected.length>maximum)fail('LIMIT_EXCEEDED','The selected evidence frontier exceeds the adopted preparation queue; retain all remaining runs');
   for(const item of selected){
    const started=performance.now();if(started-turnStarted>=policy.value.resources.maximumInvocationMillis){this.nextAt=this.now()+1000;fail('LIMIT_EXCEEDED','This bounded preparation turn yielded before its next original run; no artifact was changed');}
    if(item.run.contextId!==config.contextId||item.run.systemId!==this.kernel.store.systemId)continue;
    const run=snapshot.controlState.streamRuns?.[item.run.id];if(!run||run.value.streamId!==stream.value.id)continue;
    const result=this.selection(snapshot,stream,run,access,policy),key='lifecycle:'+run.value.id,old=snapshot.controlState.managedEvents?.[key]?.value;
    const sourceDigest=digest(result.basis),heldRoots=result.roots.filter(row=>row.decision==='held').length,reviewDecision=core.managedReview({event:'run-sealed',terminal:['sealed','reviewed','settled'].includes(run.value.state)&&run.value.operation.childrenRetired,condition:!result.holds.length&&!result.waiting&&heldRoots<result.roots.length,budget:true}),state=reviewDecision==='review-queued'?(heldRoots?'partial':'prepared'):result.waiting&&!result.holds.length?'grace':'held';
    if(result.waiting)this.nextAt=Math.min(this.nextAt??Infinity,result.graceUntil);
    if(old?.sourceDigest===sourceDigest&&old.state===state){snapshot=this.finishPending(snapshot,stream.value.id,run.value.id);continue;}
    if(prepared>=maximum)fail('LIMIT_EXCEEDED','This preparation turn reached the adopted queue bound; remaining meaning is unchanged');
    const hour=Math.floor(this.now()/3600000),budgetKey='lifecycle-budget',previous=snapshot.controlState.managedEvents?.[budgetKey]?.value,budget=previous?.hour===hour?previous:{kind:'lifecycle-budget',hour,attempts:0,activeMillis:0,controlBytes:0};
    if(budget.attempts>=policy.value.resources.maximumPreparationsPerHour||budget.activeMillis>=policy.value.resources.maximumActiveMillis){this.nextAt=(hour+1)*3600000;fail('LIMIT_EXCEEDED','Preparation rate or active budget is exhausted for this persisted hourly window; no artifact was changed');}
    const value={kind:'lifecycle-preparation',run:this.kernel.ref(config.contextId,run.value.id),streamId:stream.value.id,sourceDigest,basis:result.basis,state,roots:result.roots,holds:result.holds,...(result.waiting?{reviewAfter:new Date(result.graceUntil).toISOString()}:{}),coverage:'declared-membership',effectScope:'preparation-only',nativeEffectAdmitted:false,limitations:['Native membership and producer-declared meaning are distinct.','This preparation performed no disposal. Later operations have separate current indexed dispositions and maintenance receipts; fresh native preservation, reader, authority and resource admission still apply.'],evidence:head?.value.evidence??run.value.operation.evidence};
    const bytes=Buffer.byteLength(canonical({output:value,policy,stream,run,head:head??null}));if(Buffer.byteLength(canonical(value))>65536||budget.controlBytes+bytes>policy.value.resources.maximumControlBytes){this.nextAt=(hour+1)*3600000;fail('LIMIT_EXCEEDED','Selected preparation controls exceed their persisted finite allowance');}
    this.save(snapshot,budgetKey,{...budget,attempts:budget.attempts+1,controlBytes:budget.controlBytes+bytes});snapshot=this.kernel.store.read(config.contextId);
    this.save(snapshot,key,value);snapshot=this.kernel.store.read(config.contextId);const charged=snapshot.controlState.managedEvents[budgetKey].value;this.save(snapshot,budgetKey,{...charged,activeMillis:charged.activeMillis+Math.ceil(performance.now()-started)});
    snapshot=this.kernel.store.read(config.contextId);snapshot=this.finishPending(snapshot,stream.value.id,run.value.id);
    prepared++;this.observedSessions.set(digest(run.value.session),{policyDigest:config.policyDigest,work:stream.value.work});while(this.observedSessions.size>policy.value.resources.maximumResidentSessions)this.observedSessions.delete(this.observedSessions.keys().next().value);await yieldTurn();
    snapshot=this.kernel.store.read(config.contextId);if(snapshot.controlState.streams[stream.value.id].digest!==stream.digest){this.again=true;break;}
   }
  }
  this.problem=undefined;
  this.retirement?.wake();
 }
 async close(){await this.retirement?.close();this.closed=true;clearImmediate(this.pending);this.pending=undefined;await this.running;if(this.kernel.managed.nativeLifecycleReview===this.reviewPort)delete this.kernel.managed.nativeLifecycleReview;}
}
