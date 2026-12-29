import {watch,existsSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {MetadataSignals} from './metadata-signals.mjs';
import {readPrivateJson,readPrivateBytes,replacePrivate} from './private-files.mjs';
import {canonical,digest,fail} from './json.mjs';
import {validateSurface} from './bindings.mjs';
import {parseJson} from './wire.mjs';
import {HousekeepingEffects,validateHousekeepingOccurrence} from './housekeeping-effects.mjs';
import {capacityObservation} from './housekeeping-coordination.mjs';
import * as core from './semantic-core.mjs';

const limits=['Execution enrollment grants no effect authority; every native batch needs its current independent policy/custody/preservation/readership admission.','One substantial native batch per observed store volume within this cooperating controller; unmanaged writers and host-free changes remain external.','Preparation proposals are nominations, not executable or permanently retained plans. Unknown native outcomes retain exact recovery custody.'];
function processObservation(pid){if(!Number.isSafeInteger(pid)||pid<1||pid>2147483647)return 'unknown';try{process.kill(pid,0);return 'live';}catch(error){return error.code==='ESRCH'?'retired':'unknown';}}
function configuration(value){
 validateSurface('HousekeepingExecutionConfiguration',value);
 if(Buffer.byteLength(canonical(value))>65536||value.groups.length>8||new Set(value.groups.map(group=>group.id)).size!==value.groups.length||value.groups.some(group=>!group.id.length||group.id.length>128)||value.enabled&&!value.groups.length)fail('LIMIT_EXCEEDED','Select1–8 exact execution groups within64KiB');
 for(const [key,min,max]of [['maximumBatchesPerHour',1,128],['reconciliationMillis',1000,86400000],['maximumFiles',1,4],['maximumBytes',1,16777216],['metadataReserveBytes',262144,8388608],['foregroundReserveBytes',0,Number.MAX_SAFE_INTEGER],['recoveryBytes',0,Number.MAX_SAFE_INTEGER],['lowWaterBytes',0,Number.MAX_SAFE_INTEGER],['targetWaterBytes',0,Number.MAX_SAFE_INTEGER]])if(!Number.isSafeInteger(value[key])||value[key]<min||value[key]>max)fail('LIMIT_EXCEEDED','Invalid execution '+key);
 if(value.targetWaterBytes<value.lowWaterBytes||!Number.isSafeInteger(value.foregroundReserveBytes+value.recoveryBytes))fail('INVALID_ARGUMENT','Select ordered watermarks and exact resource reserves');return value;
}

/** Durable bounded executor on the daemon's existing maintenance timer. No
 * configuration means no ledger, project observations, queue writes or effects.
 */
export class HousekeepingBackground{
 constructor(root,preparation,domain,{now=()=>Date.now(),watchFiles=true,onChange=()=>{},instanceId=randomUUID(),backend}={}){
  Object.assign(this,{root,preparation,domain,now,onChange,instanceId,backend});this.configPath=join(root,'runtime/housekeeping-execution.json');this.statePath=join(root,'runtime/housekeeping/execution-state.json');this.state={state:'disabled',reason:'Background effects are disabled: no standing producer or explicit execution scope is enabled'};
  if(existsSync(this.statePath))try{this.load();}catch(error){this.state={state:'unavailable',reason:error.code??'Retained execution state requires inspection'};}
  this.onConfigurationSignal=()=>this.reload();this.signals=new MetadataSignals({automatic:watchFiles});this.signals.select([{path:this.configPath,notify:this.onConfigurationSignal}]);
  // Darwin can block the event loop on FSEvents teardown. The selected configuration paths already share a metadata timer.
  if(watchFiles&&process.platform!=='darwin')try{this.watcher=watch(join(root,'runtime'),(_event,name)=>{if(name?.toString()==='housekeeping-execution.json')this.reload();}).on('error',()=>{this.watchIssue='Configuration notifications unavailable; bounded metadata reconciliation remains active';});}catch{this.watchIssue='Configuration notifications unavailable; bounded metadata reconciliation remains active';}
  this.reload();
 }
 load(){
  const value=readPrivateJson(this.statePath,131072);
  if(value.formatVersion!==1||Object.keys(value).some(key=>!['formatVersion','budget','pressure','jobs'].includes(key))||typeof value.pressure!=='boolean'||!value.jobs||Array.isArray(value.jobs)||Object.keys(value.jobs).length>8||!Number.isSafeInteger(value.budget?.windowStart)||!Number.isInteger(value.budget?.count)||value.budget.count<0||value.budget.count>128)fail('IDENTITY_CONFLICT','Unknown bounded execution state; preserve it');
  for(const [id,job]of Object.entries(value.jobs)){
   if(!id.length||id.length>128||!['ready','applying','waiting','yielded','held','complete','recovery-required'].includes(job.phase)||Object.keys(job).some(key=>!['phase','reason','current','last','consumedProposal','attemptBasis','errorCode'].includes(key)))fail('IDENTITY_CONFLICT','Retained execution job has an unknown phase or field');
   if(job.current){if(Object.keys(job.current).sort().join(',')!=='configurationDigest,request'||!/^sha256:[0-9a-f]{64}$/.test(job.current.configurationDigest)||job.current.request?.job!==id)fail('IDENTITY_CONFLICT','Retained occurrence routing is unsupported');validateHousekeepingOccurrence(job.current.request);}
  }
  return this.saved=value;
 }
 ensure(){return this.saved??=(existsSync(this.statePath)?this.load():{formatVersion:1,budget:{windowStart:this.now(),count:0},pressure:false,jobs:{}});}
 save(){const bytes=canonical(this.ensure())+'\n';if(Buffer.byteLength(bytes)>131072)fail('LIMIT_EXCEEDED','Execution queue exceeds128KiB; preserve current recovery');replacePrivate(this.statePath,bytes);}
 unavailable(reason){this.config=undefined;this.state={state:'unavailable',reason};this.onChange();}
 reload(){
  if(this.closed)return;this.signals.select([{path:this.configPath,notify:this.onConfigurationSignal}],{refresh:true});
  try{
   if(!this.saved&&existsSync(this.statePath))this.load();
   const raw=existsSync(this.configPath)?readPrivateBytes(this.configPath,65536):undefined,explicit=raw?configuration(parseJson(raw.toString('utf8'))):undefined;
   if(explicit?.enabled&&this.preparation.family?.config?.enabled)fail('REVISION_CONFLICT','Explicit execution and standing family scopes conflict; no foreign policy is overwritten');
   this.config=explicit?.enabled?explicit:this.preparation.family?.executionConfiguration()??explicit;this.configDigest=this.config?digest(this.config):undefined;
   this.state={state:this.config?.enabled||this.preparation.family?.config?.enabled?'ready':'disabled',reason:this.config?.enabled?'Bounded background effects are explicitly enabled':this.preparation.family?.config?.enabled?'Standing producer is enabled; waiting for a sealed child and current native admission':'Background effects are disabled: no standing producer or explicit execution scope is enabled'};
   if(this.config?.enabled){this.preparation.ensureLedger();this.ensure();for(const [id,job]of Object.entries(this.saved.jobs))if(!this.config.groups.some(group=>group.id===id)&&!job.current)delete this.saved.jobs[id];this.save();this.nextReconcile=this.now()+this.config.reconciliationMillis;this.wake();}
   else if(this.preparation.family?.config?.enabled)this.nextReconcile=this.now()+this.preparation.family.config.reconciliationMillis;
   if(this.preparation.family?.needsRefresh())this.wake();
   this.onChange();
  }catch(error){this.unavailable(error.code??'Execution configuration is unavailable');}
 }
 foreground(){return (this.preparation.foreground?.size??0)>0||this.preparation.ledger?.status().reservations.some(row=>!row.holder.startsWith('maintenance:'));}
 wake(){
  if(this.closed||this.state.state==='unavailable'||!this.config?.enabled&&!this.preparation.family?.needsRefresh())return;
  if(this.running){this.wakePending=true;return;}if(this.scheduled)return;
  this.scheduled=setImmediate(()=>{this.scheduled=undefined;this.running=this.drain().finally(()=>{this.running=undefined;const pending=this.wakePending;this.wakePending=false;this.onChange();if(pending)this.wake();});});
 }
 nextDelay(){return this.closed||this.state.state==='unavailable'||!this.config?.enabled&&!this.preparation.family?.config?.enabled?null:Math.max(0,Math.ceil(Math.min(this.nextReconcile??Infinity,this.budgetUntil??Infinity)-this.now()));}
 maintain(){const selected=this.config?.enabled?this.config:this.preparation.family?.config;if(this.closed||this.state.state==='unavailable'||!selected?.enabled)return;if(this.now()>=(this.nextReconcile??Infinity)){this.nextReconcile=this.now()+selected.reconciliationMillis;this.wake();}if(this.now()>=(this.budgetUntil??Infinity)){this.budgetUntil=undefined;this.wake();}}
 deferRefresh(){
  if(!this.foreground())return false;
  this.state={state:'yielded',reason:'Waiting for foreground work or its capacity reservation before reviewing the producer family'};
  return true;
 }
 async drain(){
  const seen=new Set();
  while(!this.closed&&(this.config?.enabled||this.preparation.family?.needsRefresh())){
   try{
    // Cold pending families may have no epoch route yet. Load persisted holds
    // before checking foreground work or unfinished cutover operations.
    if(this.preparation.family?.needsRefresh())this.preparation.ensureLedger();
    if(this.preparation.family?.needsRefresh()&&!Object.values(this.saved?.jobs??{}).some(job=>job.current)){
     // A pending family may have no route yet. A current occurrence still
     // goes through the cancellation and recovery path below.
     if(this.deferRefresh())return;
     if(this.preparation.ledger?.status().operations.some(row=>!['complete','cancelled'].includes(row.phase)))fail('OUTCOME_UNKNOWN','An existing coordination operation must settle before a family epoch can change');
     await this.preparation.idle();
     if(this.closed||this.deferRefresh())return;
     if(await this.preparation.family.refresh()){
      this.preparation.reload();await this.preparation.idle();this.preparation.wake();await this.preparation.idle();this.reload();seen.delete(this.preparation.family.route()?.id);
     }
    }
    if(!this.config?.enabled)return;
    const config=this.config,identity=this.configDigest,saved=this.ensure(),ledger=this.preparation.ensureLedger(),space=capacityObservation(this.root),available=space.availableBytes;
    saved.pressure=core.housekeepingPressure({active:saved.pressure,available,low:config.lowWaterBytes,target:config.targetWaterBytes});
    if(this.now()-saved.budget.windowStart>=3600000)saved.budget={windowStart:this.now(),count:0};
    const choices=[],states={};
    for(const selected of config.groups){
     const route=this.preparation.config?.enabled&&this.preparation.config.groups.find(group=>group.id===selected.id);
     let job=saved.jobs[selected.id];if(!job){if(Object.keys(saved.jobs).length>=8)fail('LIMIT_EXCEEDED','Execution backlog is full; reconcile removed active scopes');job=saved.jobs[selected.id]={phase:'ready'};}
     if(!route||digest(route)!==selected.selectionDigest){job.phase=job.current?'recovery-required':'held';job.reason='Current preparation routing differs from the exact execution enrollment';continue;}
     let row;try{row=ledger.readPreparation(selected.id);}catch(error){job.phase='held';job.reason=error.code??'Selected preparation is unavailable';continue;}
     if(job.current&&job.current.configurationDigest!==identity){job.phase='recovery-required';job.reason='Pending occurrence belongs to different execution configuration; retain its exact native obligation';continue;}
     let waiting=[],processes=[];if(job.current)try{const native=readPrivateJson(join(this.root,'runtime/housekeeping','effect-'+job.current.request.id+'.json'),2097152);if(native.plan&&native.groups)waiting=ledger.readOperation(digest(native.plan)).waiting;processes=(native.children??[]).slice(0,128).map(child=>({pid:child.pid,state:child.state,observation:processObservation(child.pid)}));}catch{/* Current execute verifies exact missing/settled state. */}
     const others=ledger.status().reservations.filter(item=>item.volume===space.volume&&item.holder!=='maintenance:'+job.current?.request.id).map(item=>item.bytes),spaceReady=core.housekeepingCapacity(available,[config.metadataReserveBytes,config.foregroundReserveBytes,config.recoveryBytes,...others]);
     const foreground=this.foreground(),basis=digest({signal:row.signal,pending:row.pending,proposal:row.proposal?.digest??null,waiting,processes,foreground,spaceReady,pressure:saved.pressure,owner:this.instanceId});
     if(seen.has(selected.id)||job.attemptBasis===basis||!job.current&&(row.phase!=='prepared'||!row.proposal||job.consumedProposal===row.proposal.digest))continue;
     if(!job.current&&Object.values(saved.jobs).some(other=>other.current))continue;
     if(!job.current&&saved.budget.count>=config.maximumBatchesPerHour){this.budgetUntil=saved.budget.windowStart+3600000;this.state={state:'budget',reason:'Execution hourly budget is exhausted; nominated work is retained'};continue;}
     choices.push([selected.id,{value:{incidentId:selected.id}}]);states[selected.id]={state:'active',lastSeq:0,blockedActivity:-1,pending:[{order:row.pending}],activeExecutionIds:[]};
     job.next={basis,proposalDigest:row.proposal?.digest};
    }
    const selected=core.scheduleChoose(choices,states,ledger.revision());
    if(!selected){for(const job of Object.values(saved.jobs))delete job.next;this.save();if(this.state.state!=='budget'){const pending=Object.values(saved.jobs).find(job=>job.current)||Object.values(saved.jobs).find(job=>['held','yielded'].includes(job.phase));this.state={state:pending?pending.phase==='complete'?'ready':pending.phase:'ready',reason:pending?.reason??'Selected execution is settled or held; waiting for a relevant change'};}return;}
    const id=selected[0],job=saved.jobs[id],next=job.next;for(const value of Object.values(saved.jobs))delete value.next;seen.add(id);
    const effects=new HousekeepingEffects(this.root,this.preparation,this.domain,{...(this.backend?{backend:this.backend}:{}),admit:()=>{if(this.closed||!this.config?.enabled||this.configDigest!==identity)fail('REVISION_CONFLICT','Execution enrollment changed; preserve the current native operation','reconcile');}});
    if(this.foreground()){
     if(job.current)try{const yielded=effects.cancel(job.current.request);job.last={id:job.current.request.id,state:yielded.state};delete job.current;}catch(error){if(error.code!=='OUTCOME_UNKNOWN')throw error;}
     if(!job.current){job.phase='yielded';job.reason='Foreground work has the resource slot; prepared maintenance can resume after release';job.attemptBasis=next.basis;this.state={state:'yielded',reason:job.reason};this.save();return;}
    }
    if(!job.current){
     const selection=config.groups.find(group=>group.id===id),request={id:randomUUID(),job:id,proposalDigest:next.proposalDigest,selectionDigest:selection.selectionDigest,maximumFiles:config.maximumFiles,maximumBytes:config.maximumBytes,metadataReserveBytes:config.metadataReserveBytes,foregroundReserveBytes:config.foregroundReserveBytes,recoveryBytes:config.recoveryBytes};
     job.current={request,configurationDigest:identity};saved.budget.count++;
    }
    job.phase='applying';job.attemptBasis=next.basis;this.state={state:'applying',reason:'Applying one bounded native occurrence; unrelated work remains available'};this.save();this.onChange();
    try{
     const result=await effects.execute(job.current.request);delete job.errorCode;job.phase=result.state==='waiting'?'waiting':result.state==='complete'?'complete':result.state==='cancelled'?'yielded':'held';job.reason=result.reason??'Native effect, availability and resumption package verified';
     if(result.state!=='waiting'){job.last={id:job.current.request.id,state:result.state,...(result.state==='complete'?{logicalBytesRemoved:result.nativeReceipt.logicalBytesRemoved,allocatedUpperBound:result.nativeReceipt.allocatedUpperBound}:{})};job.consumedProposal=job.current.request.proposalDigest;delete job.current;if(result.state==='complete')this.preparation.family?.changed();}
    }catch(error){
     let phase=error.details?.phase;if(!phase)try{phase=readPrivateJson(join(this.root,'runtime/housekeeping','effect-'+job.current.request.id+'.json'),2097152).phase;}catch{}
     job.phase=['unknown','effects','verifying'].includes(phase)?'recovery-required':'held';job.errorCode=error.code??'OUTCOME_UNKNOWN';job.reason=error.code?(error.code+': '+error.message).slice(0,2048):'Native operation requires inspection';
    }
    this.save();this.state={state:job.phase==='complete'?'ready':job.phase,reason:job.reason};this.onChange();await new Promise(resolve=>setImmediate(resolve));
   }catch(error){for(const job of Object.values(this.saved?.jobs??{}))delete job.next;if(error.code==='REVISION_CONFLICT'&&this.preparation.family?.needsRefresh()){this.state={state:'held',reason:'REVISION_CONFLICT: '+error.message};this.nextReconcile=this.now()+this.preparation.family.config.reconciliationMillis;this.onChange();}else this.unavailable(error.code??'Execution queue requires inspection');return;}
  }
 }
 status(){
  const value={...this.state,...(this.watchIssue?{reason:this.state.reason+'; '+this.watchIssue}:{}),pressure:this.saved?.pressure??false,jobs:Object.entries(this.saved?.jobs??{}).map(([id,job])=>({id,phase:job.phase,...(job.current?{occurrenceId:job.current.request.id,journalPath:join(this.root,'runtime/housekeeping','effect-'+job.current.request.id+'.json')}:{ }),...(job.reason?{reason:job.reason}:{}),...(job.errorCode?{errorCode:job.errorCode}:{})})),limitations:limits};validateSurface('HousekeepingExecutionStatus',value);return value;
 }
 async idle(){while(this.scheduled||this.running){if(this.scheduled)await new Promise(resolve=>setImmediate(resolve));if(this.running)await this.running;}}
 async close(){this.closed=true;this.signals?.close();clearImmediate(this.scheduled);this.scheduled=undefined;this.watcher?.close();if(this.running)await this.running;}
}
