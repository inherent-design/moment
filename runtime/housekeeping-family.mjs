import {existsSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {canonical,digest,bytesDigest,fail} from './json.mjs';
import {readPrivateJson,readPrivateBytes,replacePrivate,publishPrivate} from './private-files.mjs';
import {validateSurface,catalogIdentity} from './bindings.mjs';
import {housekeepingFrontier,readHousekeeping} from './housekeeping-records.mjs';
import {payloadPath,capturePath,captureTarget} from './captures.mjs';
import {buildHousekeepingIndex,artifactKey} from './housekeeping-index.mjs';
import {parseJson} from './wire.mjs';
import * as core from './semantic-core.mjs';

const same=(a,b)=>canonical(a)===canonical(b),key=target=>canonical(target);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,sha=/^sha256:[0-9a-f]{64}$/;
const stableId=value=>{const hex=digest(value).slice(7);return hex.slice(0,8)+'-'+hex.slice(8,12)+'-'+hex.slice(12,16)+'-'+hex.slice(16,20)+'-'+hex.slice(20,32);};
function checkedSurface(name,value,code){try{validateSurface(name,value);}catch(error){if(error.code!=='INTERNAL')throw error;fail(code,name+' does not match its declared schema; preserve the current file and inspect its fields');}}
const loss='Historical scratch/workspace replay is intentionally unavailable; original reports, major witnesses and the shared source remain. Rebuild a new experiment with effort; do not assume historical timing equivalence.';
function configuration(value){
 checkedSurface('HousekeepingFamilyConfiguration',value,'INVALID_ARGUMENT');
 captureTarget(value.parent);captureTarget(value.sharedInput.target);
 if(!uuid.test(value.id)||!uuid.test(value.principalId)||!value.sharedInput.payloadId.length||value.sharedInput.payloadId.length>256)fail('INVALID_ARGUMENT','Select exact family/principal identities and a bounded shared input ID');
 if(Buffer.byteLength(canonical(value))>32768||value.enabled&&value.sourceDigest!==catalogIdentity.sourceDigest||value.producer!=='moment.input-verification/1'||!value.category.length||value.category.length>128||(!value.authority.sources.length||value.authority.sources.length>63)||!value.authority.method.trim()||!value.loss.limitations.length||value.loss.limitations.some(row=>!row.trim()||Buffer.byteLength(row)>2048)||!value.consumers.participants.length||value.consumers.participants.some(row=>!row.trim()||row.length>256)||value.parent.systemId!==value.sharedInput.target.systemId)fail('INVALID_ARGUMENT','Select the current built-in producer, exact parent/source and attributable loss/consumer commitments');
 for(const [name,min,max]of [['maximumInputBytes',1,16777216],['maximumOutputBytes',65536,16777216],['maximumScratchBytes',0,16711680],['maximumPreparationsPerHour',1,128],['maximumBatchesPerHour',1,128],['reconciliationMillis',1000,86400000],['maximumFiles',1,4],['maximumBytes',1,16777216],['metadataReserveBytes',262144,8388608],['foregroundReserveBytes',0,Number.MAX_SAFE_INTEGER],['recoveryBytes',0,Number.MAX_SAFE_INTEGER],['lowWaterBytes',0,Number.MAX_SAFE_INTEGER],['targetWaterBytes',0,Number.MAX_SAFE_INTEGER]])if(!Number.isSafeInteger(value[name])||value[name]<min||value[name]>max)fail('LIMIT_EXCEEDED','Invalid family '+name);
 if(value.targetWaterBytes<value.lowWaterBytes||!Number.isSafeInteger(value.foregroundReserveBytes+value.recoveryBytes))fail('INVALID_ARGUMENT','Select ordered family watermarks and exact reserves');
 return value;
}

/** One explicitly enrolled native producer. Its bounded working frontier is
 * not a global registry: immutable report/package history stays in the graph.
 * Only verifyHousekeeping's admitted invocation may add a new child here.
 */
export class HousekeepingFamily{
 constructor(root,domain){this.root=root;this.domain=domain;this.path=join(root,'runtime/housekeeping-family.json');this.directory=join(root,'runtime/housekeeping/family');this.statePath=join(this.directory,'state.json');this.reload();}
 reload(){
  this.error=undefined;
  try{
   capturePath(this.root,'runtime/housekeeping-family.json');capturePath(this.root,'runtime/housekeeping/family/state.json');
   this.config=existsSync(this.path)?configuration(readPrivateJson(this.path,32768)):undefined;this.configDigest=this.config?digest(this.config):undefined;
   if(existsSync(this.statePath)){
    const state=readPrivateJson(this.statePath,262144);
    if(state.formatVersion!==1||Object.keys(state).some(k=>!['formatVersion','configurationDigest','lastOrder','children','epoch','retiredCount','pending','admissionRevision'].includes(k))||!Number.isSafeInteger(state.lastOrder)||state.lastOrder< -1||!Number.isSafeInteger(state.retiredCount)||state.retiredCount<0||!Array.isArray(state.children)||state.children.length>7||typeof state.pending!=='boolean'||state.admissionRevision!==undefined&&(!Number.isSafeInteger(state.admissionRevision)||state.admissionRevision<0))fail('IDENTITY_CONFLICT','Unknown producer-family recovery state; preserve it');
    const ids=new Set();for(const row of state.children){
     if(!row||!row.input||!uuid.test(row.input.id)||row.identity!==digest(row.input)||ids.has(row.input.id)||Object.keys(row).some(k=>!['input','identity','result'].includes(k)))fail('IDENTITY_CONFLICT','Family child differs from its original admitted request');
     checkedSurface('HousekeepingVerifyInput',row.input,'IDENTITY_CONFLICT');captureTarget(row.input.parent);captureTarget(row.input.sharedInput.target);
     if(row.input.contextId!==row.input.parent.contextId)fail('IDENTITY_CONFLICT','Retained producer context differs from its exact parent');
     if(row.result){checkedSurface('HousekeepingVerifyResult',row.result,'IDENTITY_CONFLICT');if(!same(row.result.target,{...row.input.parent,incidentId:row.input.id})||!same(row.result.capture.target,row.result.target)||!same(row.result.package.target,row.result.target)||row.result.expectedDigest!==row.input.expectedDigest)fail('IDENTITY_CONFLICT','Retained producer result names another child');}
     ids.add(row.input.id);
    }
    if(state.epoch){
     const epoch=state.epoch;
     if(Object.keys(epoch).some(k=>!['digest','ownerPid','files','group','groupDigest'].includes(k))||!sha.test(epoch.digest)||!Number.isInteger(epoch.ownerPid)||epoch.ownerPid<1||epoch.ownerPid>2147483647||!Array.isArray(epoch.files)||epoch.files.length>14||epoch.files.some(row=>!row||typeof row!=='object'||Object.keys(row).sort().join(',')!=='digest,path'||typeof row.path!=='string'||!sha.test(row.digest))||new Set(epoch.files.map(row=>row.path)).size!==epoch.files.length||!epoch.group&&(epoch.files.length||epoch.groupDigest))fail('IDENTITY_CONFLICT','Unknown family epoch identity/paths; preserve it without reading its selected files');
    }
    this.saved=state;
   }
   if(this.saved&&this.config?.enabled&&this.saved.configurationDigest!==this.configDigest)fail('REVISION_CONFLICT','Family enrollment changed; retain its original children/epoch and obtain explicit reconciliation');
   if(this.saved?.epoch&&this.config?.enabled){if(this.saved.epoch.group)this.assertScope(this.saved.epoch.group);if(this.saved.epoch.ownerPid!==process.pid)this.saved.pending=true;}
  }catch(error){this.error=error;this.config=undefined;}
 }
 save(){capturePath(this.root,'runtime/housekeeping/family',{create:true});const body=canonical(this.saved)+'\n';if(Buffer.byteLength(body)>262144)fail('LIMIT_EXCEEDED','Family working metadata exceeds256KiB');replacePrivate(this.statePath,body);}
 assertCurrent(){
  if(this.error)throw this.error;
  if(!this.config?.enabled)fail('CAPABILITY_UNAVAILABLE','The standing producer enrollment is disabled; preserve its exact current work');
  if(digest(configuration(readPrivateJson(this.path,32768)))!==this.configDigest)fail('REVISION_CONFLICT','Standing producer enrollment changed; do not expand an active operation');
 }
 async authorize({ongoing=false}={}){
  this.assertCurrent();const description=await this.domain('system.describe',{protocolVersion:'0.1'});
  if(description.systemId!==this.config.parent.systemId||description.principalId!==this.config.principalId)fail('FORBIDDEN','Standing family admission requires its actual authenticated local principal/system');
  const parent=await this.domain('incident.get',{contextId:this.config.parent.contextId,incidentId:this.config.parent.incidentId});
  if(ongoing&&core.incidentTerminal(parent.value.status))fail('FORBIDDEN','The parent no longer admits new standing producer work');
  let bytes=0;
  for(const ref of this.config.authority.sources){
   if(ref.systemId!==description.systemId)fail('FORBIDDEN','Family authority evidence must be admitted in this system');
   const found=await this.domain('graph.query',{contextId:ref.contextId,selector:{ids:[ref.id],assertionStatus:'asserted'},limit:1});
   if(!found.items.some(item=>same(item.record.ref,ref)))fail('NOT_FOUND','Standing family authority evidence is unavailable');
   bytes+=Buffer.byteLength(canonical(found));if(bytes>262144)fail('LIMIT_EXCEEDED','Family evidence exceeds256KiB');
  }
  this.assertCurrent();
 }
 async admit(input,{resumeOnly=false}={}){
  if(this.error)throw this.error;
  const config=this.config;if(!config?.enabled||!same(input.parent,config.parent)||input.category!==config.category)return false;
  await this.authorize({ongoing:!resumeOnly});
  if(!same(input.sharedInput,config.sharedInput)||input.maximumInputBytes>config.maximumInputBytes||input.maximumOutputBytes>config.maximumOutputBytes||(input.scratchBytes??0)>config.maximumScratchBytes||input.recoveryBytes<config.recoveryBytes)fail('FORBIDDEN','The selected producer request exceeds its standing family source/resource scope');
  this.saved??={formatVersion:1,configurationDigest:this.configDigest,lastOrder:-1,children:[],retiredCount:0,pending:false,admissionRevision:0};
  const revision=this.saved.admissionRevision??0;if(revision===Number.MAX_SAFE_INTEGER)fail('LIMIT_EXCEEDED','Family admission revision is exhausted; preserve its current work');
  const advance=()=>{this.saved.admissionRevision=revision+1;this.saved.pending=true;this.save();};
  const old=this.saved.children.find(row=>row.input.id===input.id);
  if(old){if(old.identity!==digest(input)||old.result)fail('IDENTITY_CONFLICT','The retained family child input or completed journal regressed; preserve its original resumption');advance();return true;}
  // Native completed journals make a retry historical; they cannot re-enroll a
  // child rotated out after retirement, or consume another family's slot.
  const journalPath=join(this.root,'runtime/housekeeping','verification-'+input.id+'.json');
  if(existsSync(journalPath)){const journal=readPrivateJson(journalPath,1048576);if(journal.identity===digest(input)&&journal.result)return false;}
  if(input.order<=this.saved.lastOrder)fail('REVISION_CONFLICT','New family experiments require strictly increasing order; resume the exact original request instead');
  if(this.saved.children.length>=7)fail('LIMIT_EXCEEDED','The seven-child family working frontier is full; finish admitted consolidation or reconcile the named held work before another experiment');
  this.saved.children.push({identity:digest(input),input:structuredClone(input)});this.saved.lastOrder=input.order;advance();return true;
 }
 completed(input,result){
  const row=this.saved?.children.find(row=>row.input.id===input.id);if(!row)return;
  this.assertCurrent();if(row.identity!==digest(input)||!same(result.target,{...input.parent,incidentId:input.id})||result.expectedDigest!==input.expectedDigest)fail('IDENTITY_CONFLICT','Native producer completion differs from the enrolled request');
  const journal=readPrivateJson(join(this.root,'runtime/housekeeping','verification-'+input.id+'.json'),1048576);
  if(journal.producer.sourceDigest!==this.config.sourceDigest||journal.identity!==row.identity||!same(journal.result,{...result,replayed:false})||!journal.settlement?.writer||!journal.settlement?.source||!journal.settlement?.capacity)fail('IDENTITY_CONFLICT','Enrollment requires the actual settled built-in producer receipt');
  const normalized={...result,replayed:false};if(row.result){if(!same(row.result,normalized))fail('IDENTITY_CONFLICT','Original enrolled producer outcome changed');return;}
  row.result=normalized;this.saved.pending=true;this.save();
 }
 async refused(input,ledger){
  const row=this.saved?.children.find(row=>row.input.id===input.id);if(!row)return;
  this.assertCurrent();const journal=readPrivateJson(join(this.root,'runtime/housekeeping','verification-'+input.id+'.json'),1048576),actual=ledger.status();
  if(row.identity!==digest(input)||row.result||journal.formatVersion!==1||journal.producer?.sourceDigest!==this.config.sourceDigest||journal.identity!==row.identity||!same(journal.input,input)||!journal.steps||!journal.refused||!['FORBIDDEN','NOT_FOUND','REVISION_CONFLICT','INVALID_ARGUMENT','LIMIT_EXCEEDED','CAPABILITY_UNAVAILABLE'].includes(journal.refused.code)||journal.steps.child||journal.result||journal.finished||[...actual.holders,...actual.reservations].some(item=>item.holder==='verification:'+input.id))fail('OUTCOME_UNKNOWN','A refused producer still has uncertain work or handles; preserve its family slot and exact journal','reconcile');
  let absent=false;try{await this.domain('incident.get',{contextId:input.contextId,incidentId:input.id});}catch(error){if(error.code==='NOT_FOUND')absent=true;else throw error;}
  if(!absent)fail('OUTCOME_UNKNOWN','The refused producer has an actual native child; retain its exact work','reconcile');
  this.assertCurrent();const revision=this.saved.admissionRevision??0;if(revision===Number.MAX_SAFE_INTEGER)fail('LIMIT_EXCEEDED','Family admission revision is exhausted; preserve its current work');
  // Keep the immutable failed request and monotonic order. Only its never-started
  // working-frontier slot is released, never a child, payload, or native handle.
  this.saved.children=this.saved.children.filter(item=>item!==row);this.saved.admissionRevision=revision+1;this.saved.pending=true;this.save();
 }
 async reconcileCompleted(){
  for(const row of this.saved.children.filter(row=>!row.result)){
   const path=join(this.root,'runtime/housekeeping','verification-'+row.input.id+'.json');if(!existsSync(path))continue;
   const journal=readPrivateJson(path,1048576);if(!journal.result)continue;
   if(journal.identity!==row.identity||!same(journal.input,row.input)||journal.producer?.sourceDigest!==this.config.sourceDigest||!same(journal.finished,journal.result))fail('IDENTITY_CONFLICT','A completed producer journal differs from its original family admission');
   checkedSurface('HousekeepingVerifyResult',journal.result,'IDENTITY_CONFLICT');
   const result=journal.result;if(!same(result.target,{...row.input.parent,incidentId:row.input.id})||!same(result.capture.target,result.target)||!same(result.package.target,result.target)||result.package.record.systemId!==result.target.systemId||result.package.record.contextId!==result.target.contextId||result.package.record.id!==journal.ids?.[3]||result.capture.record.id!==journal.ids?.[2])fail('IDENTITY_CONFLICT','Completed journal names work outside the exact admitted child');
   const actual=await readHousekeeping(this.root,{target:result.target,record:result.package.record,maximumBytes:65536},this.domain);
   if(!actual.experiment||actual.sourceDigest!==result.package.digest||actual.experiment.manifestDigest!==result.capture.digest||actual.experiment.id!==row.input.id||!same(actual.experiment.parent,this.config.parent)||actual.experiment.resumption.inputs[0]?.identity!==result.actualDigest)fail('IDENTITY_CONFLICT','The finished producer lacks its actual admitted native package; no enrollment is inferred');
   // This observes completed work only. It never resumes unfinished user work,
   // creates another child, or takes over an unresolved native operation.
   this.completed(row.input,result);
  }
 }
 route(){return !this.error&&this.config?.enabled&&this.saved?.configurationDigest===this.configDigest?this.saved.epoch?.group:undefined;}
 assertScope(group){
  this.assertCurrent();const epoch=this.saved?.epoch;
  if(!epoch||!same(epoch.group,group)||epoch.groupDigest!==digest(group)||group.id!=='verifier-family:'+this.config.id||!Array.isArray(epoch.files)||epoch.files.length!==group.reviews.length*2)fail('IDENTITY_CONFLICT','Derived family scope differs from its original exact epoch');
  checkedSurface('HousekeepingPreparationConfiguration',{formatVersion:1,enabled:true,maximumPreparationsPerHour:this.config.maximumPreparationsPerHour,reconciliationMillis:this.config.reconciliationMillis,groups:[group]},'IDENTITY_CONFLICT');
  const children=new Map(this.saved.children.filter(row=>row.result).map(row=>[key(row.result.target),row]));
  if(!group.frontier.some(target=>same(target,this.config.sharedInput.target))||group.frontier.some(target=>!same(target,this.config.sharedInput.target)&&!children.has(key(target))))fail('FORBIDDEN','Derived family routing names an unenrolled child');
  for(const review of group.reviews){
   const child=children.get(key(review.target)),dir=join(this.directory,epoch.digest.slice(7));
   if(!child||review.policyFile!==join(dir,child.input.id+'-policy.json')||review.custodyFile!==join(dir,child.input.id+'-custody.json')||review.payloadIds.some(id=>!['environment',...(child.result.scratch?['scratch']:[])].includes(id)))fail('FORBIDDEN','Derived family policy is outside the exact admitted native producer');
   for(const path of [review.policyFile,review.custodyFile])if(!epoch.files.some(row=>row.path===path&&row.digest===bytesDigest(readPrivateBytes(path))))fail('REVISION_CONFLICT','Derived family policy/custody bytes changed; retain the original native obligation');
  }
 }
 preparationConfiguration(){const group=this.route();return group?{formatVersion:1,enabled:true,maximumPreparationsPerHour:this.config.maximumPreparationsPerHour,reconciliationMillis:this.config.reconciliationMillis,groups:[group]}:undefined;}
 executionConfiguration(){
  const group=this.route(),c=this.config;if(!group)return;
  return {formatVersion:1,enabled:true,groups:[{id:group.id,selectionDigest:digest(group)}],maximumBatchesPerHour:c.maximumBatchesPerHour,reconciliationMillis:c.reconciliationMillis,maximumFiles:c.maximumFiles,maximumBytes:c.maximumBytes,metadataReserveBytes:c.metadataReserveBytes,foregroundReserveBytes:c.foregroundReserveBytes,recoveryBytes:c.recoveryBytes,lowWaterBytes:c.lowWaterBytes,targetWaterBytes:c.targetWaterBytes};
 }
 needsRefresh(){return !!this.config?.enabled&&!!this.saved?.pending;}
 changed(){if(this.config?.enabled&&this.saved){this.saved.pending=true;this.save();}}
 async refresh(){
  if(!this.needsRefresh())return false;
  const admissionRevision=this.saved.admissionRevision??0;
  await this.authorize();
  const oldPid=this.saved.epoch?.ownerPid;
  if(oldPid&&oldPid!==process.pid){let retired=false;try{process.kill(oldPid,0);}catch(error){if(error.code==='ESRCH')retired=true;else throw error;}if(!retired)fail('CAPABILITY_UNAVAILABLE','The original family custodian is still live; wait for its actual terminal handoff');}
  await this.reconcileCompleted();
  if(admissionRevision!==(this.saved.admissionRevision??0))fail('REVISION_CONFLICT','A producer was admitted during family preparation; retain its pending completion for reconciliation');
  const snapshot=digest(this.saved),children=this.saved.children.filter(row=>row.result);
  if(!children.length)return false;
  const targets=[this.config.sharedInput.target,...children.map(row=>row.result.target)],frontier=await housekeepingFrontier(this.root,targets.map(target=>({target})),this.domain),index=buildHousekeepingIndex(frontier.entries,{complete:frontier.complete});
  if(!index.complete||frontier.gaps.length)fail('CAPABILITY_UNAVAILABLE','Family dependency frontier is incomplete; retain every current child');
  const removed=new Set(),reviews=[];
  const epoch=digest({configuration:this.configDigest,frontier:frontier.entries.map(row=>({source:row.source,digest:row.sourceDigest})),ownerPid:process.pid});
  const epochDirectory=join(this.directory,epoch.slice(7));
  for(const row of children){
   const original=readPrivateJson(join(this.root,'runtime/housekeeping','verification-'+row.input.id+'.json'),1048576);
   if(original.identity!==row.identity||original.producer?.sourceDigest!==this.config.sourceDigest||!same(original.result,row.result))fail('IDENTITY_CONFLICT','Family selection lacks its exact original settled native producer journal');
   const target=row.result.target,entry=frontier.entries.find(entry=>same(entry.experiment.target,target)),exp=entry?.experiment,manifest=entry?.manifest;
   if(!entry||!same(exp.parent,this.config.parent)||manifest.run.category!==this.config.category||exp.id!==row.input.id||manifest.run.order!==row.input.order||manifest.run.state!=='completed'||manifest.run.current||!same(exp.resumption.dependencies,[{...this.config.sharedInput,use:'runtime'}]))fail('IDENTITY_CONFLICT','The enrolled family child has changed producer/parent/dependency semantics');
   const reportPayload=entry.payloads.find(payload=>payload.id==='report');
   if(!reportPayload||reportPayload.bytes>65536||!['present','exact-shared'].includes(reportPayload.availability.kind))fail('FORBIDDEN','The original family witness must remain present and bounded');
   const reportBytes=readPrivateBytes(payloadPath(this.root,target,reportPayload.path),65536),report=parseJson(new TextDecoder('utf8',{fatal:true}).decode(reportBytes));
   if(bytesDigest(reportBytes)!==reportPayload.digest||report.matched!==row.result.matched||report.actualDigest!==row.result.actualDigest||report.expectedDigest!==row.input.expectedDigest||report.question!==row.input.question||!same(report.sharedInput,this.config.sharedInput))fail('IDENTITY_CONFLICT','The retained original report no longer supports the native producer outcome');
   const ids=row.result.scratch?['environment','scratch']:['environment'];
   if(exp.artifacts.length!==ids.length+1||!ids.every(id=>exp.artifacts.some(item=>item.id===id&&item.role==='environment'))||!exp.artifacts.some(item=>item.id==='report'&&item.role==='witness')||!exp.resumption.witnesses.some(item=>item.artifact.payloadId==='report'&&same(item.artifact.target,target)))fail('FORBIDDEN','Family maintenance preserves all original report/witness roles');
   const items=ids.map(id=>index.items.find(item=>item.key===artifactKey(target,id))),payloads=ids.map(id=>entry.payloads.find(payload=>payload.id===id));
   const retired=payloads.every(payload=>payload?.availability.kind==='intentionally-retired');
   if(retired&&items.every(item=>!item.selected&&!item.required)){
    for(const payload of payloads){try{lstatSync(payloadPath(this.root,target,payload.path));fail('IDENTITY_CONFLICT','A retired family path contains bytes; retain it for explicit reconciliation');}catch(error){if(error.code!=='ENOENT')throw error;}}
    removed.add(row.input.id);continue;
   }
   if(!payloads.every(payload=>['present','exact-shared','intentionally-retired'].includes(payload?.availability.kind)))fail('CAPABILITY_UNAVAILABLE','Family working availability needs explicit reconciliation');
   const presentIds=ids.filter((id,i)=>['present','exact-shared'].includes(payloads[i].availability.kind));if(!presentIds.length)continue;
   const evidence={sources:[...this.config.authority.sources,entry.source],method:'Explicit owner standing verifier-family loss/consumer admission and actual settled native child. '+loss,artifactDigests:[this.configDigest,row.result.package.digest,entry.sourceDigest]};
   const policy={formatVersion:1,id:stableId({epoch,target,kind:'policy'}),revision:1,enabled:true,effects:['retire','recover'],scope:[target],kinds:['cache'],maximumFiles:this.config.maximumFiles,maximumBytes:this.config.maximumBytes,authority:evidence,retention:[{target,manifestDigest:exp.manifestDigest,payloads:presentIds.map(id=>({id,guarantee:'meaning',lossAcknowledged:true,limitations:[loss,...this.config.loss.limitations],evidence})),claims:[]}]};
   const policyText=canonical(policy)+'\n',custody={formatVersion:1,id:stableId({epoch,target,kind:'custody'}),revision:1,policyDigest:bytesDigest(Buffer.from(policyText)),scope:[target],ownerPid:process.pid,participants:this.config.consumers.participants,confirmed:true,unknownWriters:[],exclusions:['captures/report.json'],evidence,consumers:{complete:true,readers:[{id:'built-in-disposition-aware-verifier',payloadIds:ids,representation:'disposition',released:true,evidence}]}};
   validateSurface('CaptureMaintenancePolicy',policy);validateSurface('CaptureCustody',custody);
   reviews.push({target,policy,custody,policyText,payloadIds:presentIds});
  }
  this.assertCurrent();if(snapshot!==digest(this.saved))fail('REVISION_CONFLICT','New producer work arrived during preparation; keep the old exact epoch and reconcile');
  const kept=this.saved.children.filter(row=>!removed.has(row.input.id)),routeTargets=[this.config.sharedInput.target,...kept.filter(row=>row.result).map(row=>row.result.target)];
  if(routeTargets.length>8||new Set(routeTargets.map(key)).size!==routeTargets.length)fail('LIMIT_EXCEEDED','Family route exceeds its exact eight-frontier bound');
  // Publish an immutable derived epoch, never overwrite foreign operator files
  // or change a policy already bound into a native operation.
  let group;const files=[];
  if(reviews.length){
   capturePath(this.root,'runtime/housekeeping/family/'+epoch.slice(7),{create:true});
   const selection=[];
   for(const review of reviews){const policyFile=join(epochDirectory,review.target.incidentId+'-policy.json'),custodyFile=join(epochDirectory,review.target.incidentId+'-custody.json');
    for(const [path,body]of [[policyFile,review.policyText],[custodyFile,canonical(review.custody)+'\n']]){if(existsSync(path)){if(!readPrivateBytes(path).equals(Buffer.from(body)))fail('IDENTITY_CONFLICT','Existing family epoch differs; preserve its original bytes');}else publishPrivate(path,body);files.push({path,digest:bytesDigest(Buffer.from(body))});}
    selection.push({target:review.target,policyFile,custodyFile,payloadIds:review.payloadIds});
   }
   group={id:'verifier-family:'+this.config.id,frontier:routeTargets,reviews:selection};
  }
  this.saved.children=kept;this.saved.retiredCount+=removed.size;this.saved.pending=false;this.saved.epoch={digest:epoch,ownerPid:process.pid,files,...(group?{group,groupDigest:digest(group)}:{})};this.save();return true;
 }
 status(){return {state:this.error?'unavailable':this.config?.enabled?this.saved?.pending?'pending':'ready':'disabled',reason:this.error?.message??(this.config?.enabled?'Only admitted built-in children join the bounded working frontier; original history remains retained':'Standing producer enrollment is not enabled'),children:this.saved?.children.length??0,retired:this.saved?.retiredCount??0,...(this.config?{id:this.config.id}:{}),...(typeof this.error?.code==='string'?{errorCode:this.error.code}:{}),awaitingCompletion:(this.saved?.children??[]).filter(row=>!row.result).map(row=>({requestId:row.input.id,journalPath:join(this.root,'runtime/housekeeping','verification-'+row.input.id+'.json')}))};}
}
