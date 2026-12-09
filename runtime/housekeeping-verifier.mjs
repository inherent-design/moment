import {open,readFile} from 'node:fs/promises';
import {constants,lstatSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {canonical,digest,bytesDigest,fail,DomainError} from './json.mjs';
import {validateSurface,catalogIdentity} from './bindings.mjs';
import {readPrivateJson,publishPrivate,replacePrivate} from './private-files.mjs';
import {retainedCapture,captureFrontier,payloadPath,capturePath,publishCapture,validateCaptureManifest} from './captures.mjs';
import {publishHousekeeping,readHousekeeping} from './housekeeping-records.mjs';
import {capacityObservation} from './housekeeping-coordination.mjs';
import {scratchShape,materializeScratch} from './housekeeping-scratch.mjs';
import * as core from './semantic-core.mjs';

const active=new Set(),same=(a,b)=>canonical(a)===canonical(b),metadataReservationBytes=2097152;
const limits=['A bounded input-verification outcome, not a product repair or timing-causality claim.','The environment is a small descriptor over an independently retained shared input; no input corpus or workstation is copied.','Historical environment/timing replay may be intentionally unavailable after separately admitted retirement; inspect current captures before using any path.','Capacity forecasts and observed free space do not enforce an exclusive host disk quota.'];
function sourceIdentity(stat){return {dev:String(stat.dev),ino:String(stat.ino),size:String(stat.size),mtimeNs:String(stat.mtimeNs),ctimeNs:String(stat.ctimeNs)};}
async function verifySource(root,target,payload,maximum,admit){
 if(payload.kind==='tree'||core.captureProtection(payload)||core.captureProtectedPath(payload.path)||!['present','exact-shared'].includes(payload.availability.kind)||payload.bytes>maximum)fail('FORBIDDEN','Verification requires an admitted bounded regular unprotected shared input');
 const path=payloadPath(root,target,payload.path),file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{
  const before=await file.stat({bigint:true});if(!before.isFile()||before.uid!==BigInt(process.getuid())||before.nlink!==1n||before.size!==BigInt(payload.bytes))fail('IDENTITY_CONFLICT','Shared input identity or declared size differs');
  const hash=createHash('sha256'),buffer=Buffer.alloc(65536);let bytes=0;
  while(true){admit();const read=await file.read(buffer,0,buffer.length,null);if(!read.bytesRead)break;bytes+=read.bytesRead;if(bytes>maximum||bytes>payload.bytes)fail('LIMIT_EXCEEDED','Shared input grew beyond its admitted bound');hash.update(buffer.subarray(0,read.bytesRead));await new Promise(resolve=>setImmediate(resolve));}
  const after=await file.stat({bigint:true}),current=lstatSync(path,{bigint:true}),actualDigest='sha256:'+hash.digest('hex');
  if(!same(sourceIdentity(before),sourceIdentity(after))||!same(sourceIdentity(before),sourceIdentity(current))||actualDigest!==payload.digest||bytes!==payload.bytes)fail('IDENTITY_CONFLICT','Shared input changed or does not match its original manifest');
  return {actualDigest,bytes};
 }finally{await file.close();}
}
function checkInput(input){
 validateSurface('HousekeepingVerifyInput',input);
 if(input.idempotencyKey.length>64||!input.idempotencyKey.length||input.contextId!==input.parent.contextId||input.sharedInput.target.systemId!==input.parent.systemId||input.id===input.parent.incidentId||!input.question.trim()||Buffer.byteLength(input.question)>2048||!input.nextAction.trim()||Buffer.byteLength(input.nextAction)>4096||!input.category.length||input.category.length>128||!Number.isSafeInteger(input.order)||input.order<0)fail('INVALID_ARGUMENT','Select an exact bounded verification purpose, parent and native retry identity');
 for(const [name,value,min,max]of [['maximumInputBytes',input.maximumInputBytes,1,16777216],['maximumOutputBytes',input.maximumOutputBytes,65536,16777216],['recoveryBytes',input.recoveryBytes,0,Number.MAX_SAFE_INTEGER],['scratchBytes',input.scratchBytes??0,0,16711680]])if(!Number.isSafeInteger(value)||value<min||value>max)fail('LIMIT_EXCEEDED','Invalid verification '+name);
 if((input.scratchBytes??0)+65536>input.maximumOutputBytes)fail('LIMIT_EXCEEDED','Scratch experiment plus report reserve exceeds the output forecast');
}
/** Actual producer integration: role registration precedes descriptor creation;
 * hashing reads shared bytes through a held descriptor; no arbitrary command runs.
 */
export async function verifyHousekeeping(root,input,domain,coordinator){
 checkInput(input);input=structuredClone(input);const identity=digest(input),key=root+':'+input.id;if(active.has(key))fail('CAPABILITY_UNAVAILABLE','This exact verification is still running; inspect its eventual receipt','reconcile');active.add(key);
 try{
  const result=await run(root,input,identity,domain,coordinator);if(!result.replayed)(coordinator.verifierFamily??coordinator.family)?.completed(input,result);return result;
 }catch(error){
  const journalPath=join(root,'runtime/housekeeping','verification-'+input.id+'.json');
  if(existsSync(journalPath)){
   const retained=readPrivateJson(journalPath,1048576);
   if(retained.identity===identity&&retained.refused)await (coordinator.verifierFamily??coordinator.family)?.refused(input,coordinator.ensureLedger());
   if(retained.identity===identity&&!retained.refused&&!retained.result){error.retry='reconcile';error.details={target:{...input.parent,incidentId:input.id},journalPath,recovery:'Preserve this journal and exact reservations. Retry only the unchanged original verification request; do not start a replacement experiment.',cause:error.code??'NATIVE_IO_FAILURE'};}
  }
  if(!(error instanceof DomainError)){const wrapped=new DomainError('OUTCOME_UNKNOWN','Producer I/O did not finish; preserve its original work and inspect the exact journal','reconcile');wrapped.details=error.details??{cause:error.code??'NATIVE_IO_FAILURE'};throw wrapped;}
  throw error;
 }finally{active.delete(key);}
}
async function run(root,input,identity,domain,coordinator){
 const target={systemId:input.parent.systemId,contextId:input.contextId,incidentId:input.id},context=await domain('context.get',{contextId:input.contextId}),parent=await domain('incident.get',{contextId:input.parent.contextId,incidentId:input.parent.incidentId});
 coordinator.ensureLedger();const journalPath=join(root,'runtime/housekeeping','verification-'+input.id+'.json');let state;
 if(existsSync(journalPath)){
  state=readPrivateJson(journalPath,1048576);if(state.formatVersion!==1||state.identity!==identity||!same(state.input,input)||!state.steps||!Array.isArray(state.ids)||state.ids.length!==4||state.ids.some(id=>!/^[-0-9a-f]{36}$/.test(id))||state.producer?.formatVersion!==1||!/^sha256:[0-9a-f]{64}$/.test(state.producer.sourceDigest)||typeof state.producer.nodeVersion!=='string')fail('IDENTITY_CONFLICT','Verification journal differs from the exact original request or supported producer protocol');
 }else{
  if(core.incidentTerminal(parent.value.status))fail('FORBIDDEN','The selected ongoing parent no longer accepts a new bounded experiment');
  if(context.revision!==input.expectedRevision)fail('REVISION_CONFLICT','Verification admission revision changed; no experiment was started','refresh');
  state={formatVersion:1,identity,input,producer:{formatVersion:1,sourceDigest:catalogIdentity.sourceDigest,nodeVersion:process.version},ids:Array.from({length:4},()=>randomUUID()),steps:{}};
 }
 const save=()=>{const body=canonical(state)+'\n';if(Buffer.byteLength(body)>1048576)fail('LIMIT_EXCEEDED','Verification recovery metadata exceeds1MiB');replacePrivate(journalPath,body);};
 const admit=()=>{if(coordinator.closed)fail('CAPABILITY_UNAVAILABLE','The producer runtime is closing; preserve this exact request, partial work and reservations','reconcile');};
 async function validateResult(result){
  validateSurface('HousekeepingVerifyResult',result);const historical=await readHousekeeping(root,{target,record:result.package.record,maximumBytes:65536},domain),experiment=historical.experiment;
  if(!experiment||experiment.manifestDigest!==result.capture.digest||!same(result.target,target)||result.package.record.id!==state.ids[3]||result.capture.record.id!==state.ids[2]||result.expectedDigest!==input.expectedDigest||result.actualDigest!==experiment.resumption.inputs[0]?.identity||result.matched!==(result.actualDigest===input.expectedDigest)||result.package.digest!==historical.sourceDigest||experiment.resumption.question!==input.question||!same(experiment.parent,input.parent))fail('IDENTITY_CONFLICT','Verification receipt lacks its exact admitted outcome/package');
  if(!same(result.scratch??null,input.scratchBytes?scratchShape(result.actualDigest,input.scratchBytes):null))fail('IDENTITY_CONFLICT','Scratch receipt differs from the originally selected roundtrip');
  const reference=experiment.evidence.sources[0],observed=await domain('graph.query',{contextId:reference.contextId,selector:{ids:[reference.id],assertionStatus:'asserted'},limit:1}),record=observed.items.find(item=>same(item.record.ref,reference))?.record.value;
  if(record?.kind!=='atom')fail('NOT_FOUND','Original shared input declaration is unavailable');const manifest=validateCaptureManifest(record.value);if(!same(manifest.target,input.sharedInput.target))fail('IDENTITY_CONFLICT','Historical shared input target differs');
  const original=(await captureFrontier(manifest,domain)).payloads.find(payload=>payload.id===input.sharedInput.payloadId);if(!original||original.bytes!==result.inputBytesRead||original.digest!==result.actualDigest)fail('IDENTITY_CONFLICT','Historical verification measurements differ from the admitted input');
 }
 async function settle(){
  const ledger=coordinator.ensureLedger();
  for(const name of ['writer','source','capacity']){
   const acquisition=state.steps[name];
   if(acquisition?.kind!=='coordination.acquire'||!acquisition.result)fail('IDENTITY_CONFLICT','Completed producer lacks an original acquisition receipt');
   const request=acquisition.request,isCapacity=name==='capacity';
   if(request.holder!=='verification:'+input.id||request.idempotencyKey!==input.idempotencyKey+':'+name||request.kind!==(isCapacity?'capacity':'artifacts'))fail('IDENTITY_CONFLICT','Completed producer acquisition is outside the selected request');
   const handles=isCapacity?[acquisition.result.reservation]:acquisition.result.leases;
   const settled=ledger.settleAcquisition({expectedRevision:ledger.revision(),idempotencyKey:input.idempotencyKey+':settle:'+name+':'+ledger.revision(),acquisition:{method:isCapacity?'reserve':'acquire-observed',input:request},handles});
   state.settlement??={};state.settlement[name]=settled;save();
  }
  state.result=state.finished;save();return state.result;
 }
 if(state.result){await validateResult(state.result);return {...state.result,replayed:true};}
 if(state.finished){await validateResult(state.finished);await (coordinator.verifierFamily??coordinator.family)?.admit(input,{resumeOnly:true});return {...await settle(),replayed:true};}
 if(state.refused)fail(state.refused.code,state.refused.message,'refresh');
 await (coordinator.verifierFamily??coordinator.family)?.admit(input);
 if(core.incidentTerminal(parent.value.status))fail('FORBIDDEN','The parent no longer admits unfinished producer work; preserve its exact journal and reservations');
 save();
 async function step(name,kind,build,dispatch){
  const old=state.steps[name],request=old?.request??await build();if(old&&(!same(request,await build(old.request))||old.kind!==kind||Object.keys(old).some(key=>!['kind','request','result'].includes(key))))fail('IDENTITY_CONFLICT','Retained verification step differs from its selected producer input');
  if(old?.result){
   const actual=await dispatch(request),normalize=value=>{if(!value||typeof value!=='object'||!Object.hasOwn(value,'replayed'))return value;const {replayed:_,...rest}=value;return rest;};
   if(!same(normalize(actual),normalize(old.result)))fail('IDENTITY_CONFLICT','Verification step receipt differs from actual retained admission');return old.result;
  }
  if(!old){state.steps[name]={kind,request};save();}
  const result=await dispatch(request);state.steps[name].result=result;save();return result;
 }
 const native=(name,method,body)=>step(name,method,async old=>({contextId:input.contextId,expectedRevision:old?.expectedRevision??(await domain('context.get',{contextId:input.contextId})).revision,idempotencyKey:input.idempotencyKey+':'+name,...body}),request=>{admit();return domain(method,request);});
 const coord=(name,method,body)=>step(name,'coordination.'+method,async old=>({expectedRevision:old?.expectedRevision??coordinator.ensureLedger().revision(),idempotencyKey:input.idempotencyKey+':'+name,...body}),request=>{if(method==='acquire')admit();return coordinator[method](request);});
 const shared=await retainedCapture(root,input.sharedInput.target,domain);if(!shared)fail('NOT_FOUND','Shared input has no current capture disposition');
 const frontier=await captureFrontier(shared.manifest,domain),source=frontier.payloads.find(row=>row.id===input.sharedInput.payloadId);if(!source)fail('NOT_FOUND','Shared input is outside its admitted membership');
 if(source.kind==='tree'||core.captureProtection(source)||core.captureProtectedPath(source.path)||!['present','exact-shared'].includes(source.availability.kind)||source.bytes>input.maximumInputBytes)fail('FORBIDDEN','Verification requires an admitted bounded regular unprotected shared input');
 const held=()=>{const actual=coordinator.ensureLedger().status();return [...actual.holders,...actual.reservations].some(row=>row.holder==='verification:'+input.id);};
 let reservation;
 try{reservation=await coord('capacity','acquire',{kind:'capacity',holder:'verification:'+input.id,bytes:input.maximumOutputBytes+metadataReservationBytes,recoveryBytes:input.recoveryBytes});}
 catch(error){
  // A refusal is terminal only before child dispatch and with no actual handle.
  // A lost acquisition acknowledgment can have the same error code; retain it.
  if(error instanceof DomainError&&error.code==='LIMIT_EXCEEDED'&&!state.steps.child&&!held()){state.refused={code:error.code,message:'No experiment started; capacity admission refused. '+error.message};save();}
  throw error;
 }
 try{await coord('source','acquire',{kind:'artifacts',target:input.sharedInput.target,manifestDigest:shared.head.digest,payloadIds:[source.id],mode:'read',holder:'verification:'+input.id});}
 catch(error){
  const actual=coordinator.ensureLedger().status();
  if(!state.steps.child&&!actual.holders.some(row=>row.holder==='verification:'+input.id)&&['FORBIDDEN','NOT_FOUND','REVISION_CONFLICT','INVALID_ARGUMENT','LIMIT_EXCEEDED','CAPABILITY_UNAVAILABLE'].includes(error.code)){
   await coord('refused-capacity-release','release',{kind:'capacity',reservation:reservation.reservation});state.refused={code:error.code,message:'No experiment started; source admission refused. '+error.message};save();
  }
  throw error;
 }
 const evidence={sources:[shared.head.record],method:'Owner-selected bounded verification over an admitted shared input; no product acceptance or cleanup authority is inferred.',artifactDigests:[shared.head.digest,state.producer.sourceDigest]},incident={purpose:input.question,completionCriteria:['Record the actual bounded verification outcome and useful resumption without changing the ongoing parent.'],status:'open',continuation:[]};
 await native('child','incident.create',{id:input.id,incident});
 const scratch=input.scratchBytes?scratchShape(source.digest,input.scratchBytes):null,descriptor={formatVersion:1,kind:'moment.shared-input-verification/1',sharedInput:input.sharedInput,sourceDigest:source.digest,expectedDigest:input.expectedDigest,producer:state.producer.sourceDigest,...(scratch?{scratch}: {})},environment=canonical(descriptor)+'\n';
 const payload=(id,path,body,kind)=>({id,path,bytes:Buffer.byteLength(body),digest:bytesDigest(body),kind,availability:{kind:'present'},pins:[],dependencies:[],requiredBy:[]});
 const environmentRoles=[{id:'environment',role:'environment'},...(scratch?[{id:'scratch',role:'environment'}]:[])];
 const initial={formatVersion:1,id:state.ids[0],target,generation:1,run:{id:input.id,category:input.category,state:'active',current:true,order:input.order,pins:[],dependencies:[]},provenance:{dirtyInputDigests:[],tools:['Moment input verifier',state.producer.nodeVersion,state.producer.sourceDigest],commands:['moment housekeeping verify --file INPUT --json'],environment:['Shared immutable input; independent small writable descriptor'],outcomes:['Not started'],limitations:['The declared environment is allocated, not yet materialized or verified.']},claims:[],payloads:[payload('environment','captures/environment.json',environment,'cache'),...(scratch?[{id:'scratch',path:'captures/working.bin',bytes:scratch.bytes,digest:scratch.digest,kind:'cache',availability:{kind:'present'},pins:[],dependencies:[],requiredBy:[]}]:[])],continuation:{summary:'Allocated verification; current work remains protected',nextAction:'Complete the selected verification or inspect its exact recovery journal',unresolved:[]},evidence};
 const publish=(name,manifest)=>step(name,'captures.record',async old=>({contextId:input.contextId,expectedRevision:old?.expectedRevision??(await domain('context.get',{contextId:input.contextId})).revision,idempotencyKey:input.idempotencyKey+':'+name,manifest}),request=>{admit();return publishCapture(root,request,domain);});
 const capsule=(manifestDigest,outcome,artifacts)=>({formatVersion:1,id:input.id,target,parent:input.parent,manifestDigest,artifacts,resumption:{question:input.question,outcome,nextAction:input.nextAction,unresolved:[],inputs:[{label:'Admitted shared input',identity:source.digest,availability:'present',effort:'Read current disposition and stream the retained shared input; no workstation copy is needed.'}],witnesses:artifacts.some(row=>row.id==='report')?[{artifact:{target,payloadId:'report'},rationale:'Actual original verification outcome, including a negative expectation control'}]:[],dependencies:[{...input.sharedInput,use:'runtime'}],recipe:['Read this package and current captures; inspect the original report before continuing.','Reserve the admitted shared input and capacity, then invoke a new bounded verification with an explicitly selected expectation.'],replayability:'rebuild-with-effort',limitations:limits},evidence});
 const publishPackage=(name,id,experiment)=>step(name,'housekeeping.record',async old=>({contextId:input.contextId,expectedRevision:old?.expectedRevision??(await domain('context.get',{contextId:input.contextId})).revision,idempotencyKey:input.idempotencyKey+':'+name,id,experiment}),request=>{admit();return publishHousekeeping(root,request,domain);});
 const allocated=await publish('allocation',initial);await publishPackage('allocation-package',state.ids[1],capsule(allocated.digest,'Allocated; no verification result is claimed',environmentRoles));
 await coord('writer','acquire',{kind:'artifacts',target,manifestDigest:allocated.digest,payloadIds:environmentRoles.map(row=>row.id),mode:'write',support:true,holder:'verification:'+input.id});
 capturePath(root,'incidents/'+input.id+'/captures',{create:true});const envPath=payloadPath(root,target,'captures/environment.json');
 if(existsSync(envPath)){if(!(await readFile(envPath)).equals(Buffer.from(environment)))fail('IDENTITY_CONFLICT','Allocated descriptor has newer or partial bytes; preserve it');}else publishPrivate(envPath,environment);
 if(capacityObservation(root).availableBytes<input.recoveryBytes)fail('LIMIT_EXCEEDED','Available capacity no longer covers the producer recovery floor; current work is retained');
 const observed=await verifySource(root,input.sharedInput.target,source,input.maximumInputBytes,admit),matched=observed.actualDigest===input.expectedDigest;
 if(scratch)await materializeScratch(payloadPath(root,target,'captures/working.bin'),source.digest,scratch,state.scratchFile,owned=>{state.scratchFile=owned;save();},()=>{admit();if(capacityObservation(root).availableBytes<input.recoveryBytes+65536)fail('LIMIT_EXCEEDED','Scratch write must yield to the retained recovery floor');});
 const report={formatVersion:1,kind:'moment.input-verification-result/1',question:input.question,sharedInput:input.sharedInput,sourceManifest:shared.head.record,producer:state.producer.sourceDigest,expectedDigest:input.expectedDigest,actualDigest:observed.actualDigest,matched,inputBytesRead:observed.bytes,...(scratch?{scratch}:{}),nextAction:input.nextAction,limitations:limits},reportText=canonical(report)+'\n';
 if(Buffer.byteLength(environment)+Buffer.byteLength(reportText)+(scratch?.bytes??0)>input.maximumOutputBytes)fail('LIMIT_EXCEEDED','Producer outputs exceed their admitted bound');
 const reportPath=payloadPath(root,target,'captures/report.json');if(existsSync(reportPath)){if(!(await readFile(reportPath)).equals(Buffer.from(reportText)))fail('IDENTITY_CONFLICT','Original report differs; preserve it without overwriting');}else publishPrivate(reportPath,reportText);
 const outcome=matched?'Observed shared-input hash match':'Observed expectation mismatch; no product repair is claimed',sealed={...initial,id:state.ids[2],generation:2,previousDigest:allocated.digest,run:{...initial.run,state:'completed',current:false},provenance:{...initial.provenance,outcomes:[outcome],limitations:limits},claims:[{id:'verification',summary:outcome,outcome:'observed',sources:[shared.head.record],payloadIds:['report'],limitations:limits}],payloads:[...initial.payloads,{...payload('report','captures/report.json',reportText,'observation'),requiredBy:['verification']}],continuation:{summary:outcome,nextAction:input.nextAction,unresolved:[]}};
 const captured=await publish('seal',sealed);const packaged=await publishPackage('seal-package',state.ids[3],capsule(captured.digest,outcome,[...environmentRoles,{id:'report',role:'witness'}]));
 await native('terminal','incident.update',{incidentId:input.id,incident:{...incident,status:'completed',continuation:[packaged.record,packaged.history]},evidence:{sources:[packaged.record],method:'The bounded outcome and resumption package are admitted; mismatch is an observed negative, not unfinished observation or product success.',artifactDigests:[packaged.digest]}});
 state.finished={target,capture:captured,package:packaged,matched,actualDigest:observed.actualDigest,expectedDigest:input.expectedDigest,inputBytesRead:observed.bytes,reportPayloadId:'report',replayed:false,limitations:limits,...(scratch?{scratch}:{})};validateSurface('HousekeepingVerifyResult',state.finished);save();return settle();
}
