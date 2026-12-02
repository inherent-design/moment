import {existsSync,readdirSync,openSync,closeSync,fstatSync,readSync,lstatSync,constants} from 'node:fs';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {canonical,digest,fail} from './json.mjs';
import {capturePath,payloadPath,publishCapture} from './captures.mjs';
import {publishHousekeeping} from './housekeeping-records.mjs';
import {readPrivateJson,replacePrivate} from './private-files.mjs';
import {validateSurface,catalogIdentity} from './bindings.mjs';

const producer='reform.native-platform/1',same=(a,b)=>canonical(a)===canonical(b),uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const limitations=['Producer-reported native outcome; inspect original reports for the exact assertions and negative attribution.','Superseded successful full logs may be intentionally unavailable after separate native admission; all original results/images and major negatives remain.','Rebuild from the independently retained immutable product/source; historical timing/replay equivalence is not promised.'];
function checkBegin(input){
 if(!input||Object.keys(input).sort().join(',')!=='category,id,library,maximumOutputBytes,nextAction,order,parent,question,recoveryBytes,reportDirectory,sourceRevision'||!uuid.test(input.id)||!/^[0-9a-f]{40,64}$/.test(input.sourceRevision)||!input.category?.trim()||!input.question?.trim()||!input.nextAction?.trim()||!Number.isSafeInteger(input.order)||input.order<0||!Number.isSafeInteger(input.maximumOutputBytes)||input.maximumOutputBytes<65536||input.maximumOutputBytes>268435456||!Number.isSafeInteger(input.recoveryBytes)||input.recoveryBytes<0||!Number.isSafeInteger(input.maximumOutputBytes+input.recoveryBytes+2097152)||!input.library||Object.keys(input.library).sort().join(',')!=='sha256,version'||!input.library.version?.trim()||!/^[0-9a-f]{64}$/.test(input.library.sha256)||!/^([a-z0-9][a-z0-9_-]*\/){2}[a-z0-9][a-z0-9_-]*$/.test(input.reportDirectory)||Buffer.byteLength(canonical(input))>16384)fail('INVALID_ARGUMENT','Select exact bounded native run, report subdirectory, immutable library and resource forecast');
}
function journal(root,id){if(!uuid.test(id))fail('INVALID_ARGUMENT','Select the original native run ID');const path=join(root,'runtime/housekeeping/reform-'+id+'.json');return {path,state:existsSync(path)?readPrivateJson(path,1048576):undefined};}
function session(root,state,path,domain){
 const save=()=>{const bytes=canonical(state)+'\n';if(Buffer.byteLength(bytes)>1048576)fail('LIMIT_EXCEEDED','Native adapter recovery metadata exceeds1MiB');replacePrivate(path,bytes);};
 const step=async(name,kind,build,dispatch)=>{
  const old=state.steps[name];if(old&&(old.kind!==kind||old.requestDigest!==digest(old.input)))fail('IDENTITY_CONFLICT','Native adapter recovery request differs');if(old?.result)return old.result;
  const proposed=await build();if(old){if(Object.hasOwn(proposed,'expectedRevision'))proposed.expectedRevision=old.input.expectedRevision;if(!same(proposed,old.input))fail('IDENTITY_CONFLICT','Native adapter request exceeds its original allocation');}
  if(!old){state.steps[name]={kind,input:proposed,requestDigest:digest(proposed)};save();}
  const current=state.steps[name];let result;
  try{result=await dispatch(current.input);}catch(error){
   // Only a definite coordination-revision rejection (before any receipt or
   // handle exists) permits one fresh observation. Lost acknowledgments keep
   // the exact original request and are never refreshed or repeated as new work.
   if(!['housekeeping.acquire','housekeeping.release'].includes(kind)||current.input.kind!=='capacity'||error.code!=='REVISION_CONFLICT'||error.retry!=='refresh'||current.refusals?.length)throw error;
   current.refusals=[{input:current.input,code:error.code,message:error.message,retry:error.retry}];save();
   current.input={...current.input,expectedRevision:(await domain('housekeeping.status',{maximumBytes:16384})).coordinationRevision};current.requestDigest=digest(current.input);save();result=await dispatch(current.input);
  }
  current.result=result;save();return result;
 };
 const native=(name,kind,fields)=>step(name,kind,async()=>({contextId:state.input.parent.contextId,expectedRevision:(await domain('context.get',{contextId:state.input.parent.contextId})).revision,idempotencyKey:state.input.id+':'+name,...fields}),args=>domain(kind,args));
 return {save,step,native};
}
function checkedState(state,id){if(state?.formatVersion!==1||state.identity!==digest(state.input)||state.input.id!==id||!state.steps||!Array.isArray(state.ids)||state.ids.length!==3||state.ids.some(id=>!uuid.test(id))||Object.values(state.steps).some(step=>!step?.input||step.requestDigest!==digest(step.input)))fail('IDENTITY_CONFLICT','Preserve the original native producer journal; its input/request identity differs');checkBegin(state.input);}

/** Foreground adapter, not a daemon command runner. It assigns roles and reserves
 * measured capacity before the caller launches its existing native harness. */
export async function beginReformHousekeeping(root,input,domain){
 checkBegin(input);input=structuredClone(input);const config=readPrivateJson(join(root,'runtime/housekeeping-producer.json'),32768);validateSurface('HousekeepingProducerConfiguration',config);
 if(!config.enabled||config.producer!==producer||config.sourceDigest!==catalogIdentity.sourceDigest||!same(config.parent,input.parent)||config.category!==input.category||input.recoveryBytes<config.recoveryBytes)fail('FORBIDDEN','Select the current explicitly enrolled native producer/parent/category and recovery budget');
 const description=await domain('system.describe',{protocolVersion:'0.1'});if(description.systemId!==input.parent.systemId||description.principalId!==config.principalId)fail('FORBIDDEN','Native producer requires the actual authenticated selected owner');
 const retained=journal(root,input.id),state=retained.state??{formatVersion:1,input,identity:digest(input),ids:Array.from({length:3},()=>randomUUID()),roles:{'first.log':'intermediate only after non-major PASS','reopen.log':'intermediate only after non-major PASS','result.json':'witness','other':'witness; never automatically retired'},steps:{}};checkedState(state,input.id);
 if(!same(state.input,input))fail('IDENTITY_CONFLICT','Native run retry must preserve the original exact allocation');
 if(state.finished||state.sealed||state.completion)fail('FORBIDDEN','This native run is already sealed; allocate a new run instead of overwriting historical reports');
 capturePath(root,'runtime/housekeeping',{create:true});const {save,step,native}=session(root,state,retained.path,domain);save();
 const status=await domain('housekeeping.status',{maximumBytes:16384});if(status.family?.id!==config.id||status.family.state==='unavailable'||status.family.children>=8)fail('CAPABILITY_UNAVAILABLE','The actual native producer queue is unavailable/full; settle named work before allocating another run');
 await step('capacity','housekeeping.acquire',async()=>({kind:'capacity',expectedRevision:(await domain('housekeeping.status',{maximumBytes:16384})).coordinationRevision??0,idempotencyKey:input.id+':capacity',holder:'producer:'+input.id,bytes:input.maximumOutputBytes+2097152,recoveryBytes:input.recoveryBytes}),args=>domain('housekeeping.acquire',args));
 const incident={purpose:input.question,completionCriteria:['Original native outcome and resumption package retained; no product acceptance inferred'],status:'open',continuation:[]};
 await native('child','incident.create',{id:input.id,incident});
 const target={...input.parent,incidentId:input.id},manifest={formatVersion:1,id:state.ids[0],target,generation:1,run:{id:input.id,category:input.category,state:'active',current:true,order:input.order,pins:[],dependencies:[]},provenance:{revision:input.sourceRevision,dirtyInputDigests:[],tools:[producer,catalogIdentity.sourceDigest],commands:['Existing native_platform_probe.run with explicit report_root'],environment:['Only first.log/reopen.log may become transient after non-major PASS; every result/image/other output remains a witness.'],outcomes:['Allocated; no native observation yet'],limitations},claims:[],payloads:[],continuation:{summary:'Native run allocated; preserve active producer and capacity',nextAction:input.nextAction,unresolved:[]},evidence:config.authority};
 await step('allocation','captures.record',async()=>({contextId:input.parent.contextId,expectedRevision:(await domain('context.get',{contextId:input.parent.contextId})).revision,idempotencyKey:input.id+':allocation',manifest}),args=>publishCapture(root,args,domain));
 capturePath(root,'incidents/'+input.id+'/captures/native',{create:true});
 return {target,reportRoot:payloadPath(root,target,'captures/native'),reportDirectory:payloadPath(root,target,'captures/native/'+input.reportDirectory),journalPath:retained.path,roles:state.roles,next:'Run the existing producer with reportRoot, then seal only after actual wrapper/native termination and desktop release.'};
}

function fileIdentity(s){return [s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs,s.nlink].map(String);}
function observedFile(path,maximum,{body=false}={}){
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{const before=fstatSync(fd,{bigint:true});if(!before.isFile()||before.uid!==BigInt(process.getuid())||before.nlink!==1n||before.size>BigInt(maximum))fail('IDENTITY_CONFLICT','Native report must be an owned bounded independent regular file');const hash=createHash('sha256'),buffer=Buffer.alloc(65536),parts=[];let bytes=0,n;while((n=readSync(fd,buffer,0,buffer.length,null))){bytes+=n;if(bytes>maximum)fail('LIMIT_EXCEEDED','Native report exceeded the admitted output forecast');hash.update(buffer.subarray(0,n));if(body)parts.push(Buffer.from(buffer.subarray(0,n)));}if(!same(fileIdentity(before),fileIdentity(fstatSync(fd,{bigint:true})))||!same(fileIdentity(before),fileIdentity(lstatSync(path,{bigint:true}))))fail('IDENTITY_CONFLICT','Native report changed during sealing');return {bytes,digest:'sha256:'+hash.digest('hex'),...(body?{body:Buffer.concat(parts)}:{})};}finally{closeSync(fd);}
}
export async function sealReformHousekeeping(root,input,domain){
 if(!input||Object.keys(input).sort().join(',')!=='completion,id'||!uuid.test(input.id))fail('INVALID_ARGUMENT','Select the exact native allocation and actual completion evidence');
 const retained=journal(root,input.id),state=retained.state;checkedState(state,input.id);if(state.completion&&!same(state.completion,input.completion))fail('IDENTITY_CONFLICT','Original native terminal evidence changed');
 const enrollmentShape={producer,target:{...state.input.parent,incidentId:input.id},record:{systemId:state.input.parent.systemId,contextId:state.input.parent.contextId,id:state.ids[2]},manifestDigest:'sha256:'+'0'.repeat(64),completion:input.completion};validateSurface('HousekeepingEnrollment',enrollmentShape);
 if(state.finished)return {...state.finished,replayed:true};
 for(const pid of [input.completion.wrapperPid,...input.completion.nativePids]){try{process.kill(pid,0);}catch(error){if(error.code==='ESRCH')continue;throw error;}fail('CAPABILITY_UNAVAILABLE','Named native producer is still live; preserve current output and reservation');}
 const {save,step,native}=session(root,state,retained.path,domain);state.completion=structuredClone(input.completion);save();
 const target=enrollmentShape.target,base='captures/native/'+state.input.reportDirectory,directory=payloadPath(root,target,base);
 if(!state.sealed){
  const names=readdirSync(directory).sort();if(!names.includes('result.json')||names.length>64)fail('LIMIT_EXCEEDED','Native seal requires the original result and at most64 explicit top-level report files');
  const original=observedFile(payloadPath(root,target,base+'/result.json'),8388608,{body:true});let report;try{report=JSON.parse(original.body.toString('utf8'));}catch{fail('INVALID_ARGUMENT','Original native result is not valid JSON');}
  if(!['PASS','FAIL'].includes(report.status)||report.fixtureRemoved!==true||!Array.isArray(report.boots)||!report.boots.length||report.version!==state.input.library.version||report.sha256!==state.input.library.sha256)fail('FORBIDDEN','Retain unresolved native result/fixture or mismatched original library; no seal/enrollment is inferred');
  const major=input.completion.major||report.status!=='PASS',payloads=[],artifacts=[],witnesses=[];let bytes=0;
  for(const [i,name]of names.entries()){
   if(!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(name))fail('INVALID_ARGUMENT','Native report leaf is outside the fixed regular report namespace');
   const path=base+'/'+name,observed=observedFile(payloadPath(root,target,path),state.input.maximumOutputBytes-bytes),id='output-'+i;bytes+=observed.bytes;const disposable=!major&&['first.log','reopen.log'].includes(name);
   payloads.push({id,path,kind:disposable?'cache':'observation',bytes:observed.bytes,digest:observed.digest,pins:[],dependencies:[],requiredBy:disposable?[]:['native-outcome'],availability:{kind:'present'}});artifacts.push({id,role:disposable?'intermediate':'witness'});if(!disposable)witnesses.push({artifact:{target,payloadId:id},rationale:'Original native result/image or raw major/negative evidence'});
  }
  const result=payloads.find(p=>p.path===base+'/result.json');if(result.digest!==original.digest)fail('IDENTITY_CONFLICT','Native terminal result changed during the complete seal');
  const outcome='Producer reported '+report.status+' for '+report.version+'; retain original assertions and negative attribution',initial=state.steps.allocation?.result;if(!initial)fail('IDENTITY_CONFLICT','Native run has no admitted creation-time role allocation');
  const manifest={...state.steps.allocation.input.manifest,id:state.ids[1],generation:2,previousDigest:initial.digest,run:{...state.steps.allocation.input.manifest.run,state:'completed',current:false},provenance:{...state.steps.allocation.input.manifest.provenance,outcomes:[outcome]},claims:[{id:'native-outcome',summary:outcome,outcome:'observed',sources:[],payloadIds:witnesses.map(w=>w.artifact.payloadId),limitations}],payloads,continuation:{summary:outcome,nextAction:state.input.nextAction,unresolved:report.status==='FAIL'?['Original negative remains attributed; inspect the report before changing product or observer']:[]}};
  state.sealed={major,manifest,artifacts,witnesses,outcome};save();
 }
 const captured=await step('capture','captures.record',async()=>({contextId:target.contextId,expectedRevision:(await domain('context.get',{contextId:target.contextId})).revision,idempotencyKey:input.id+':capture',manifest:state.sealed.manifest}),args=>publishCapture(root,args,domain));
 const experiment={formatVersion:1,id:input.id,target,parent:state.input.parent,manifestDigest:captured.digest,artifacts:state.sealed.artifacts,resumption:{question:state.input.question,outcome:state.sealed.outcome,nextAction:state.input.nextAction,unresolved:state.sealed.manifest.continuation.unresolved,inputs:[{label:'Independently retained immutable re:form product',identity:state.input.library.version+' sha256:'+state.input.library.sha256,availability:'fetch-required',effort:'Resolve exact bytes from the producer-owned immutable product/source index at '+state.input.sourceRevision+'; if unavailable, preserve that blocker. Never substitute mutable staging.'}],witnesses:state.sealed.witnesses,dependencies:[],recipe:['Read current housekeeping/capture dispositions and original result/images.','Use the independently retained exact library/source with native_platform_probe.run and a fresh allocated report_root.'],replayability:'rebuild-with-effort',limitations},evidence:{sources:[captured.record],artifactDigests:[captured.digest],method:'Actual terminal native producer output, explicit role allocation and immutable library; original reported outcome is not independent acceptance.'}};
 const packaged=await step('package','housekeeping.record',async()=>({contextId:target.contextId,expectedRevision:(await domain('context.get',{contextId:target.contextId})).revision,idempotencyKey:input.id+':package',id:state.ids[2],experiment}),args=>publishHousekeeping(root,args,domain));
 await native('terminal','incident.update',{incidentId:input.id,incident:{...state.steps.child.input.incident,status:'completed',continuation:[packaged.record,packaged.history]},evidence:experiment.evidence});
 const reservation=state.steps.capacity?.result?.reservation;if(!reservation)fail('IDENTITY_CONFLICT','Native allocation lacks its exact capacity receipt');
 await step('release','housekeeping.release',async()=>({kind:'capacity',expectedRevision:(await domain('housekeeping.status',{maximumBytes:16384})).coordinationRevision,idempotencyKey:input.id+':release',reservation}),args=>domain('housekeeping.release',args));
 const enrolled=await step('enroll','housekeeping.enroll',()=>({...enrollmentShape,record:packaged.record,manifestDigest:captured.digest,completion:{...input.completion,major:state.sealed.major}}),args=>domain('housekeeping.enroll',args));
 state.finished={target,record:packaged.record,enrolled:enrolled.enrolled,major:state.sealed.major,replayed:false};save();return state.finished;
}
