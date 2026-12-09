import {existsSync,lstatSync} from 'node:fs';
import {open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {canonical,digest,bytesDigest,fail} from './json.mjs';
import {readPrivateJson,readPrivateBytes,replacePrivate,publishPrivate} from './private-files.mjs';
import {validateSurface,catalogIdentity} from './bindings.mjs';
import {capturePath,captureTarget,payloadPath} from './captures.mjs';
import {readHousekeeping,housekeepingFrontier} from './housekeeping-records.mjs';
import {buildHousekeepingIndex,artifactKey} from './housekeeping-index.mjs';
import * as core from './semantic-core.mjs';

const same=(a,b)=>canonical(a)===canonical(b);
const stableId=value=>{const h=digest(value).slice(7);return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20,32);};
const transient=new Set(['environment','staging','intermediate']);
const loss='Superseded full transient output is intentionally unavailable. Retained results, major witnesses and resumption instructions remain; historical replay/timing equivalence is not promised.';
function configuration(value){
 validateSurface('HousekeepingProducerConfiguration',value);captureTarget(value.parent);
 if(Buffer.byteLength(canonical(value))>32768||!value.producer.trim()||value.producer.length>128||!value.category.trim()||value.category.length>128||value.enabled&&value.sourceDigest!==catalogIdentity.sourceDigest||!value.authority.sources.length||value.authority.sources.length>63||!value.authority.method.trim()||!value.loss.limitations.length||!value.consumers.participants.length)fail('INVALID_ARGUMENT','Select this installed producer source and exact attributable scope, loss and consumer commitments');
 for(const [name,min,max]of [['maximumPreparationsPerHour',1,128],['maximumBatchesPerHour',1,128],['reconciliationMillis',1000,86400000],['maximumFiles',1,64],['maximumBytes',1,1073741824],['maximumWitnessBytes',1,67108864],['metadataReserveBytes',262144,8388608],['foregroundReserveBytes',0,Number.MAX_SAFE_INTEGER],['recoveryBytes',0,Number.MAX_SAFE_INTEGER],['lowWaterBytes',0,Number.MAX_SAFE_INTEGER],['targetWaterBytes',0,Number.MAX_SAFE_INTEGER]])if(!Number.isSafeInteger(value[name])||value[name]<min||value[name]>max)fail('LIMIT_EXCEEDED','Invalid producer '+name);
 if(value.targetWaterBytes<value.lowWaterBytes||!Number.isSafeInteger(value.foregroundReserveBytes+value.recoveryBytes))fail('INVALID_ARGUMENT','Select ordered producer watermarks and exact reserves');
 return value;
}
function terminal(pid){
 if(!Number.isInteger(pid)||pid<1||pid>2147483647)fail('INVALID_ARGUMENT','Completion requires exact actual process identities');
 try{process.kill(pid,0);}catch(error){if(error.code==='ESRCH')return;throw error;}
 fail('CAPABILITY_UNAVAILABLE','A named producer is still live; finish the actual wrapper/native work before enrollment');
}
const fileIdentity=s=>[s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs,s.nlink].map(String);
async function verifyWitness(root,target,payload,admit){
 const path=payloadPath(root,target,payload.path),fd=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{const before=await fd.stat({bigint:true});if(!before.isFile()||before.uid!==BigInt(process.getuid())||before.nlink!==1n||before.size!==BigInt(payload.bytes))fail('IDENTITY_CONFLICT','Retained producer witness identity differs');const hash=createHash('sha256'),buffer=Buffer.alloc(65536);let bytes=0;while(true){admit();const read=await fd.read(buffer,0,buffer.length,null);if(!read.bytesRead)break;bytes+=read.bytesRead;if(bytes>payload.bytes)fail('IDENTITY_CONFLICT','Original producer witness grew');hash.update(buffer.subarray(0,read.bytesRead));await new Promise(resolve=>setImmediate(resolve));}if(bytes!==payload.bytes||'sha256:'+hash.digest('hex')!==payload.digest||!same(fileIdentity(before),fileIdentity(await fd.stat({bigint:true})))||!same(fileIdentity(before),fileIdentity(lstatSync(path,{bigint:true}))))fail('IDENTITY_CONFLICT','Retained original producer witness changed; preserve full output');}finally{await fd.close();}
}

/** One explicitly enrolled ordinary producer. It executes no commands, discovers
 * no paths and accepts only already published sealed capture packages. The
 * existing native retention/index/reader/capacity gates still own every effect. */
export class HousekeepingProducerFamily{
 constructor(root,domain){this.root=root;this.domain=domain;this.path=join(root,'runtime/housekeeping-producer.json');this.directory=join(root,'runtime/housekeeping/producer');this.statePath=join(this.directory,'state.json');this.reload();}
 reload(){
  this.error=undefined;
  try{
   capturePath(this.root,'runtime/housekeeping-producer.json');capturePath(this.root,'runtime/housekeeping/producer/state.json');
   this.config=existsSync(this.path)?configuration(readPrivateJson(this.path,32768)):undefined;this.configDigest=this.config?digest(this.config):undefined;
   if(existsSync(this.statePath)){
    const state=readPrivateJson(this.statePath,262144);
    if(state.formatVersion!==1||Object.keys(state).some(k=>!['formatVersion','configurationDigest','children','lastOrder','retiredCount','pending','admissionRevision','epoch'].includes(k))||!Array.isArray(state.children)||state.children.length>8||!Number.isSafeInteger(state.lastOrder)||state.lastOrder< -1||!Number.isSafeInteger(state.retiredCount)||state.retiredCount<0||!Number.isSafeInteger(state.admissionRevision)||state.admissionRevision<0||typeof state.pending!=='boolean')fail('IDENTITY_CONFLICT','Unknown ordinary producer recovery state; preserve it');
    const ids=new Set();for(const row of state.children){validateSurface('HousekeepingEnrollment',row.input);if(Object.keys(row).sort().join(',')!=='identity,input,order'||row.identity!==digest(row.input)||!Number.isSafeInteger(row.order)||row.order<0||ids.has(row.input.target.incidentId))fail('IDENTITY_CONFLICT','Original producer enrollment identity changed');ids.add(row.input.target.incidentId);}
    if(state.epoch){const e=state.epoch;if(Object.keys(e).some(k=>!['digest','ownerPid','files','group','groupDigest'].includes(k))||typeof e.digest!=='string'||!/^sha256:[0-9a-f]{64}$/.test(e.digest)||!Number.isInteger(e.ownerPid)||e.ownerPid<1||!Array.isArray(e.files)||e.files.length>16||e.files.some(f=>!f||Object.keys(f).sort().join(',')!=='digest,path'||typeof f.path!=='string'||!/^sha256:[0-9a-f]{64}$/.test(f.digest)))fail('IDENTITY_CONFLICT','Unsupported ordinary producer epoch; preserve its exact files');}
    this.saved=state;
   }
   if(this.config?.enabled&&this.saved&&this.saved.configurationDigest!==this.configDigest)fail('REVISION_CONFLICT','Producer enrollment changed; preserve original children/authority and reconcile explicitly');
   if(this.config?.enabled&&this.saved?.epoch){if(this.saved.epoch.group)this.assertScope(this.saved.epoch.group);if(this.saved.epoch.ownerPid!==process.pid)this.saved.pending=true;}
  }catch(error){this.error=error;this.config=undefined;}
 }
 save(){capturePath(this.root,'runtime/housekeeping/producer',{create:true});const body=canonical(this.saved)+'\n';if(Buffer.byteLength(body)>262144)fail('LIMIT_EXCEEDED','Producer working metadata exceeds256KiB');replacePrivate(this.statePath,body);}
 assertCurrent(){if(this.error)throw this.error;if(!this.config?.enabled)fail('CAPABILITY_UNAVAILABLE','Ordinary producer enrollment is disabled');if(digest(configuration(readPrivateJson(this.path,32768)))!==this.configDigest)fail('REVISION_CONFLICT','Producer enrollment changed; preserve current authority and recovery');}
 async authorize({ongoing=false}={}){
  this.assertCurrent();const description=await this.domain('system.describe',{protocolVersion:'0.1'});
  if(description.systemId!==this.config.parent.systemId||description.principalId!==this.config.principalId)fail('FORBIDDEN','Ordinary producer enrollment requires the actual authenticated local principal/system');
  const parent=await this.domain('incident.get',{contextId:this.config.parent.contextId,incidentId:this.config.parent.incidentId});if(ongoing&&core.incidentTerminal(parent.value.status))fail('FORBIDDEN','The selected parent no longer admits new ordinary producer work');
  let bytes=0;for(const ref of this.config.authority.sources){if(ref.systemId!==description.systemId)fail('FORBIDDEN','Producer authority must be admitted in this system');const found=await this.domain('graph.query',{contextId:ref.contextId,selector:{ids:[ref.id],assertionStatus:'asserted'},limit:1});if(!found.items.some(item=>same(item.record.ref,ref)))fail('NOT_FOUND','Producer authority evidence is unavailable');bytes+=Buffer.byteLength(canonical(found));if(bytes>262144)fail('LIMIT_EXCEEDED','Producer authority exceeds256KiB');}this.assertCurrent();
 }
 async observe(input,{historical=false}={}){
  validateSurface('HousekeepingEnrollment',input);captureTarget(input.target);
  if(input.producer!==this.config.producer||input.target.contextId!==this.config.parent.contextId||input.target.systemId!==this.config.parent.systemId||same(input.target,this.config.parent)||!same(input.record,{systemId:input.target.systemId,contextId:input.target.contextId,id:input.record.id}))fail('FORBIDDEN','The publication is outside this explicitly enrolled producer/parent');
  const original=await readHousekeeping(this.root,{target:input.target,record:input.record,maximumBytes:65536},this.domain),exp=original.experiment;
  if(!exp||exp.manifestDigest!==input.manifestDigest||!same(exp.parent,this.config.parent)||!historical&&!original.current)fail('REVISION_CONFLICT','Select the original current package and its exact capture generation');
  const frontier=await housekeepingFrontier(this.root,[{target:input.target}],this.domain),entry=frontier.entries[0];
  if(!frontier.complete||frontier.gaps.length||!entry?.sealed||entry.manifest.run.state==='active'||entry.manifest.run.current||entry.manifest.run.category!==this.config.category||entry.experiment.id!==exp.id||!same(entry.experiment.artifacts,exp.artifacts)||entry.experiment.resumption.outcome!==exp.resumption.outcome)fail('FORBIDDEN','Only sealed independent runs with unchanged roles/outcome join the standing producer');
  // Deliberately no global source discovery: a cross-run runtime/support edge
  // needs an explicitly qualified larger frontier rather than silently omitting it.
  if(exp.resumption.dependencies.some(d=>!same(d.target,input.target))||entry.manifest.run.dependencies.some(id=>id!==exp.id))fail('CAPABILITY_UNAVAILABLE','This producer lane requires independent packages; retain cross-run dependency work for explicit admission');
  if(exp.artifacts.length!==entry.payloads.length||!entry.payloads.every(p=>exp.artifacts.some(a=>a.id===p.id)))fail('FORBIDDEN','Every producer payload requires an explicit original role');
  const witnesses=exp.resumption.witnesses.filter(w=>same(w.artifact.target,input.target));if(!witnesses.length||witnesses.some(w=>!exp.artifacts.some(a=>a.id===w.artifact.payloadId&&['result','witness'].includes(a.role))))fail('FORBIDDEN','Retain an explicit useful original result/witness');
  const observedIds=new Set([...witnesses.map(w=>w.artifact.payloadId),...exp.artifacts.filter(a=>a.role==='source').map(a=>a.id)]);let witnessBytes=0;for(const id of observedIds){const p=entry.payloads.find(p=>p.id===id);if(!p||!['present','exact-shared'].includes(p.availability.kind))fail('FORBIDDEN','The original major result/source/witness must remain available');witnessBytes+=p.bytes;if(witnessBytes>this.config.maximumWitnessBytes)fail('LIMIT_EXCEEDED','Original producer witnesses exceed the enrolled observation budget');await verifyWitness(this.root,input.target,p,()=>this.assertCurrent());}
  if(!historical){terminal(input.completion.wrapperPid);for(const pid of input.completion.nativePids)terminal(pid);}
  return entry;
 }
 async enroll(input){
  input=structuredClone(input);await this.authorize({ongoing:true});
  const old=this.saved?.children.find(r=>same(r.input.target,input.target));
  if(old){if(old.identity!==digest(input))fail('IDENTITY_CONFLICT','Retained producer completion differs from this request');await this.observe(input,{historical:true});for(const marker of [join(this.directory,input.target.incidentId+'.json'),join(this.directory,'order-'+old.order+'.json')]){if(!existsSync(marker))publishPrivate(marker,canonical(old)+'\n');else if(!same(readPrivateJson(marker,65536),old))fail('IDENTITY_CONFLICT','Original producer admission marker changed');}return {target:input.target,record:input.record,enrolled:true,replayed:true};}
  // An immutable admission marker makes an old retry historical even after its
  // child rotates out. Never recreate retired bytes or consume another slot.
  const marker=join(this.directory,input.target.incidentId+'.json');
  if(existsSync(marker)){const row=readPrivateJson(marker,65536);if(row.identity!==digest(input)||!same(row.input,input))fail('IDENTITY_CONFLICT','Historical producer admission differs');await this.observe(input,{historical:true});return {target:input.target,record:input.record,enrolled:true,replayed:true};}
  const entry=await this.observe(input),order=entry.manifest.run.order;
  this.assertCurrent();this.saved??={formatVersion:1,configurationDigest:this.configDigest,children:[],lastOrder:-1,retiredCount:0,pending:false,admissionRevision:0};
  const orderMarker=join(this.directory,'order-'+order+'.json');
  if(this.saved.children.some(r=>r.order===order)||existsSync(orderMarker))fail('IDENTITY_CONFLICT','A different original producer run already owns this order; preserve its identity');
  if(this.saved.children.length>=8)fail('LIMIT_EXCEEDED','The eight-run producer frontier is full; settle named maintenance/holds before producing another run');
  if(this.saved.admissionRevision===Number.MAX_SAFE_INTEGER)fail('LIMIT_EXCEEDED','Producer admission revision exhausted');
  const row={input,identity:digest(input),order};capturePath(this.root,'runtime/housekeeping/producer',{create:true});
  // Save mutable routing first. A crash before the marker is repaired on the
  // unchanged retry; a marker alone must never masquerade as a queued child.
  this.saved.children.push(row);this.saved.lastOrder=Math.max(order,this.saved.lastOrder);this.saved.pending=true;this.saved.admissionRevision++;this.save();publishPrivate(marker,canonical(row)+'\n');publishPrivate(orderMarker,canonical(row)+'\n');
  return {target:input.target,record:input.record,enrolled:true,replayed:false};
 }
 route(){return !this.error&&this.config?.enabled&&this.saved?.configurationDigest===this.configDigest?this.saved.epoch?.group:undefined;}
 assertScope(group){
  this.assertCurrent();const e=this.saved?.epoch;
  if(!e||!same(e.group,group)||e.groupDigest!==digest(group)||group.id!=='producer:'+this.config.id||e.files.length!==group.reviews.length*2)fail('IDENTITY_CONFLICT','Producer scope differs from its exact admitted epoch');
  validateSurface('HousekeepingPreparationConfiguration',{formatVersion:1,enabled:true,maximumPreparationsPerHour:this.config.maximumPreparationsPerHour,reconciliationMillis:this.config.reconciliationMillis,groups:[group]});
  const children=new Map(this.saved.children.map(r=>[canonical(r.input.target),r]));if(group.frontier.some(t=>!children.has(canonical(t))))fail('FORBIDDEN','Producer route names an unenrolled child');
  for(const r of group.reviews){const child=children.get(canonical(r.target)),dir=join(this.directory,e.digest.slice(7));if(!child||r.policyFile!==join(dir,r.target.incidentId+'-policy.json')||r.custodyFile!==join(dir,r.target.incidentId+'-custody.json'))fail('FORBIDDEN','Producer policy is outside the original child epoch');for(const path of [r.policyFile,r.custodyFile])if(!e.files.some(f=>f.path===path&&f.digest===bytesDigest(readPrivateBytes(path))))fail('REVISION_CONFLICT','Producer policy/custody bytes changed; preserve current native recovery');}
 }
 preparationConfiguration(){const group=this.route();return group?{formatVersion:1,enabled:true,maximumPreparationsPerHour:this.config.maximumPreparationsPerHour,reconciliationMillis:this.config.reconciliationMillis,groups:[group]}:undefined;}
 executionConfiguration(){const group=this.route(),c=this.config;return group?{formatVersion:1,enabled:true,groups:[{id:group.id,selectionDigest:digest(group)}],maximumBatchesPerHour:c.maximumBatchesPerHour,reconciliationMillis:c.reconciliationMillis,maximumFiles:c.maximumFiles,maximumBytes:c.maximumBytes,metadataReserveBytes:c.metadataReserveBytes,foregroundReserveBytes:c.foregroundReserveBytes,recoveryBytes:c.recoveryBytes,lowWaterBytes:c.lowWaterBytes,targetWaterBytes:c.targetWaterBytes}:undefined;}
 needsRefresh(){return !!this.config?.enabled&&!!this.saved?.pending;}
 changed(){if(this.config?.enabled&&this.saved){this.saved.pending=true;this.save();}}
 async refresh(){
  if(!this.needsRefresh())return false;await this.authorize();
  const pid=this.saved.epoch?.ownerPid;if(pid&&pid!==process.pid)terminal(pid);
  const snapshot=digest(this.saved),children=this.saved.children.slice(),frontier=await housekeepingFrontier(this.root,children.map(r=>({target:r.input.target})),this.domain),index=buildHousekeepingIndex(frontier.entries,{complete:frontier.complete});
  if(!index.complete||frontier.gaps.length)fail('CAPABILITY_UNAVAILABLE','Producer dependency frontier is incomplete; retain original runs');
  const epoch=digest({configuration:this.configDigest,frontier:frontier.entries.map(e=>({source:e.source,digest:e.sourceDigest})),ownerPid:process.pid}),dir=join(this.directory,epoch.slice(7)),files=[],reviews=[],removed=new Set();let retired=0;
  for(const row of children){
   for(const marker of [join(this.directory,row.input.target.incidentId+'.json'),join(this.directory,'order-'+row.order+'.json')])if(!existsSync(marker)||!same(readPrivateJson(marker,65536),row))fail('IDENTITY_CONFLICT','Producer admission marker is missing or changed; retry only the original enrollment to reconcile');
   const entry=await this.observe(row.input,{historical:true}),target=row.input.target,exp=entry.experiment;
   const ids=exp.artifacts.filter(a=>transient.has(a.role)).map(a=>a.id),items=ids.map(id=>index.items.find(i=>i.key===artifactKey(target,id)));
   const selected=index.items.some(i=>same(i.target,target)&&i.selected),allRetired=ids.length&&ids.every(id=>entry.payloads.find(p=>p.id===id).availability.kind==='intentionally-retired');
   if(allRetired&&!selected){for(const id of ids){const p=entry.payloads.find(p=>p.id===id);try{lstatSync(payloadPath(this.root,target,p.path));fail('IDENTITY_CONFLICT','A retired producer path contains bytes; retain exact recovery');}catch(error){if(error.code!=='ENOENT')throw error;}}removed.add(target.incidentId);retired++;continue;}
   // Major/negative packages remain intact. Old immutable history can leave the
   // working index only when it has no selected/required cross-package use.
   if((row.input.completion.major||!ids.length)&&!selected){removed.add(target.incidentId);continue;}
   if(row.input.completion.major)continue;
   const payloadIds=ids.filter((id,i)=>{const p=entry.payloads.find(p=>p.id===id);return !items[i].selected&&!items[i].required&&!items[i].protected&&p.kind==='cache'&&['present','exact-shared'].includes(p.availability.kind);});if(!payloadIds.length)continue;
   const evidence={sources:[...this.config.authority.sources,entry.source],artifactDigests:[this.configDigest,entry.sourceDigest],method:'Explicit standing ordinary-producer loss/consumer admission and sealed independent package. '+loss};
   const policy={formatVersion:1,id:stableId({epoch,target,kind:'policy'}),revision:1,enabled:true,effects:['retire','recover'],scope:[target],kinds:['cache'],maximumFiles:this.config.maximumFiles,maximumBytes:this.config.maximumBytes,authority:evidence,retention:[{target,manifestDigest:exp.manifestDigest,payloads:payloadIds.map(id=>({id,guarantee:'meaning',lossAcknowledged:true,limitations:[loss,...this.config.loss.limitations],evidence})),claims:[]}]},policyText=canonical(policy)+'\n';
   const custody={formatVersion:1,id:stableId({epoch,target,kind:'custody'}),revision:1,policyDigest:bytesDigest(Buffer.from(policyText)),scope:[target],ownerPid:process.pid,participants:this.config.consumers.participants,confirmed:true,unknownWriters:[],exclusions:entry.payloads.filter(p=>!payloadIds.includes(p.id)).map(p=>p.path),evidence,consumers:{complete:true,readers:[{id:this.config.producer,payloadIds,representation:'disposition',released:true,evidence}]}};
   validateSurface('CaptureMaintenancePolicy',policy);validateSurface('CaptureCustody',custody);
   capturePath(this.root,'runtime/housekeeping/producer/'+epoch.slice(7),{create:true});const policyFile=join(dir,target.incidentId+'-policy.json'),custodyFile=join(dir,target.incidentId+'-custody.json');
   for(const [path,body]of [[policyFile,policyText],[custodyFile,canonical(custody)+'\n']]){if(existsSync(path)){if(!readPrivateBytes(path).equals(Buffer.from(body)))fail('IDENTITY_CONFLICT','Existing producer epoch differs');}else publishPrivate(path,body);files.push({path,digest:bytesDigest(Buffer.from(body))});}
   reviews.push({target,policyFile,custodyFile,payloadIds});
  }
  this.assertCurrent();if(snapshot!==digest(this.saved))fail('REVISION_CONFLICT','New producer completion arrived; preserve the current exact epoch');
  const kept=children.filter(r=>!removed.has(r.input.target.incidentId)),group=reviews.length?{id:'producer:'+this.config.id,frontier:kept.map(r=>r.input.target),reviews}:undefined;
  this.saved.children=kept;this.saved.retiredCount+=retired;this.saved.pending=false;this.saved.epoch={digest:epoch,ownerPid:process.pid,files,...(group?{group,groupDigest:digest(group)}:{})};this.save();return true;
 }
 status(){return {state:this.error?'unavailable':this.config?.enabled?this.saved?.pending?'pending':'ready':'disabled',reason:this.error?.message??(this.config?.enabled?'Ordinary sealed producer is enrolled; only explicit transient roles may retire, with native admission':'No ordinary producer is enrolled'),children:this.saved?.children.length??0,retired:this.saved?.retiredCount??0,...(this.config?{id:this.config.id}:{}),...(this.error?.code?{errorCode:this.error.code}:{}),awaitingCompletion:[]};}
}
