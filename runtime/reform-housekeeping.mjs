import {existsSync,readdirSync,openSync,closeSync,fstatSync,readSync,lstatSync,constants} from 'node:fs';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {canonical,digest,bytesDigest,fail} from './json.mjs';
import {capturePath,payloadPath,publishCapture,readCaptureHead,captureLock} from './captures.mjs';
import {publishHousekeeping} from './housekeeping-records.mjs';
import {readPrivateJson,readPrivateBytes,publishPrivate,replacePrivate} from './private-files.mjs';
import {validateSurface,catalogIdentity} from './bindings.mjs';
import {parseJson} from './wire.mjs';

const producer='reform.native-platform/1',same=(a,b)=>canonical(a)===canonical(b),uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const limitations=['Producer-reported native outcome; inspect original reports for the exact assertions and negative attribution.','Superseded successful full logs may be intentionally unavailable after separate native admission; all original results/images and major negatives remain.','Rebuild from the independently retained immutable product/source; historical timing/replay equivalence is not promised.'];
function checkedProvenance(value){
 const sensitive=/(?:Bearer\s+[a-z0-9._-]{12,}|sk-(?:proj-)?[a-z0-9_-]{20,}|["']?(?:password|api[_-]?key|access[_-]?token|refresh[_-]?token|resume[_-]?token|lease[_-]?token)["']?\s*[:=]\s*["'][^"']{8,}["'])/i;
 if(!value||Object.keys(value).sort().join(',')!=='files,invocation,secretsExcluded'||value.secretsExcluded!==true||!Array.isArray(value.files)||!value.files.length||value.files.length>8)fail('INVALID_ARGUMENT','Select reviewed nonsecret controller/helper provenance, not ambient credentials or an environment dump');
 const names=new Set();let total=0;const files=value.files.map(row=>{
  if(!row||Object.keys(row).sort().join(',')!=='dataBase64,digest,name'||typeof row.name!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/.test(row.name)||row.name==='invocation.json'||names.has(row.name)||typeof row.dataBase64!=='string')fail('INVALID_ARGUMENT','Select distinct bounded source-provenance leaf names');
  const bytes=Buffer.from(row.dataBase64,'base64');total+=bytes.length;if(!bytes.length||bytes.length>131072||total>262144||bytes.toString('base64')!==row.dataBase64||bytesDigest(bytes)!==row.digest)fail('IDENTITY_CONFLICT','Source-provenance bytes differ from their bounded exact identities');
  let text;try{text=new TextDecoder('utf8',{fatal:true}).decode(bytes);}catch{fail('INVALID_ARGUMENT','Controller/helper provenance must be selected UTF-8 source');}if(sensitive.test(text))fail('FORBIDDEN','Source provenance contains a credential-like literal; retain it outside this capsule and resolve the producer boundary without copying secrets');names.add(row.name);return {name:row.name,bytes};
 });
 const invocation=value.invocation,allowed=new Set(['JAVA_HOME','GRADLE_USER_HOME','PATH','LANG','LC_ALL']);
 if(!invocation||Object.keys(invocation).sort().join(',')!=='argv,environment'||!Array.isArray(invocation.argv)||!invocation.argv.length||invocation.argv.length>32||invocation.argv.some(s=>typeof s!=='string'||!s.length||s.length>4096||s.includes('\0')||sensitive.test(s)||/^--(?:password|api-key|access-token|refresh-token|resume-token|lease-token|credential)(?:=|$)/i.test(s))||!invocation.environment||typeof invocation.environment!=='object'||Array.isArray(invocation.environment)||Object.entries(invocation.environment).some(([name,v])=>!allowed.has(name)||typeof v!=='string'||v.length>4096||v.includes('\0')||sensitive.test(v))||Buffer.byteLength(canonical(invocation))>32768)fail('INVALID_ARGUMENT','Select a bounded nonsecret argv and explicit execution environment allowlist');
 return files;
}
function checkBegin(input){
 if(!input||Object.keys(input).sort().join(',')!=='category,dirtyInputDigests,id,library,maximumOutputBytes,nextAction,order,parent,provenance,question,recoveryBytes,reportDirectory,sourceRevision'||!uuid.test(input.id)||!Array.isArray(input.dirtyInputDigests)||input.dirtyInputDigests.length>64||input.dirtyInputDigests.some(value=>!/^sha256:[0-9a-f]{64}$/.test(value))||!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(input.sourceRevision)||!input.category?.trim()||!input.question?.trim()||!input.nextAction?.trim()||!Number.isSafeInteger(input.order)||input.order<0||!Number.isSafeInteger(input.maximumOutputBytes)||input.maximumOutputBytes<65536||input.maximumOutputBytes>268435456||!Number.isSafeInteger(input.recoveryBytes)||input.recoveryBytes<0||!Number.isSafeInteger(input.maximumOutputBytes+input.recoveryBytes+2097152)||!input.library||Object.keys(input.library).sort().join(',')!=='sha256,version'||!input.library.version?.trim()||!/^[0-9a-f]{64}$/.test(input.library.sha256)||!/^([a-z0-9][a-z0-9_-]*\/){2}[a-z0-9][a-z0-9_-]*$/.test(input.reportDirectory)||Buffer.byteLength(canonical(input))>393216)fail('INVALID_ARGUMENT','Select exact bounded native run, report subdirectory, immutable library and resource forecast');
 const files=checkedProvenance(input.provenance);if(files.reduce((sum,file)=>sum+file.bytes.length,0)+Buffer.byteLength(canonical(input.provenance.invocation))+73728>input.maximumOutputBytes)fail('LIMIT_EXCEEDED','Producer forecast must cover retained sources, resolved invocation and a64KiB report reserve');return files;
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
const allocationState=state=>state.steps.allocationRepair??state.steps.allocation;
async function observeAuthority(evidence,target,domain){
 let bytes=0;const observed=[];
 for(const ref of evidence.sources){
  if(ref.systemId!==target.systemId)fail('FORBIDDEN','Native producer authority must be in the admitted system');
  const result=await domain('graph.query',{contextId:ref.contextId,selector:{ids:[ref.id],assertionStatus:'asserted'},limit:1}),item=result.items.find(item=>same(item.record.ref,ref));
  if(!item)fail('NOT_FOUND','Native producer authority evidence is unavailable');
  bytes+=Buffer.byteLength(canonical(result));if(bytes>262144)fail('LIMIT_EXCEEDED','Native producer authority exceeds256KiB');
  observed.push({ref,digest:item.record.digest});
 }
 return {evidence,observed};
}
function scopedManifest(manifest,child,authority){
 return {...manifest,evidence:{...manifest.evidence,sources:[child.ref],artifactDigests:[...manifest.evidence.artifactDigests,digest(authority)],method:'Authenticated producer allocation in this child context; original separately observed authority is retained in provenance. '+manifest.evidence.method},provenance:{...manifest.provenance,environment:[...manifest.provenance.environment,'Original standing producer authority observation: '+canonical(authority)]}};
}

/** Foreground adapter, not a daemon command runner. It assigns roles and reserves
 * measured capacity before the caller launches its existing native harness. */
export async function beginReformHousekeeping(root,input,domain){
 const sourceFiles=checkBegin(input);input=structuredClone(input);const config=readPrivateJson(join(root,'runtime/housekeeping-producer.json'),32768);validateSurface('HousekeepingProducerConfiguration',config);
 if(!config.enabled||config.producer!==producer||config.sourceDigest!==catalogIdentity.sourceDigest||!same(config.parent,input.parent)||config.category!==input.category||input.recoveryBytes<config.recoveryBytes)fail('FORBIDDEN','Select the current explicitly enrolled native producer/parent/category and recovery budget');
 const description=await domain('system.describe',{protocolVersion:'0.1'});if(description.systemId!==input.parent.systemId||description.principalId!==config.principalId)fail('FORBIDDEN','Native producer requires the actual authenticated selected owner');
 const retained=journal(root,input.id),state=retained.state??{formatVersion:1,input,identity:digest(input),ids:Array.from({length:3},()=>randomUUID()),roles:{'first.log':'intermediate only after non-major PASS','reopen.log':'intermediate only after non-major PASS','result.json':'witness','provenance':'protected original source/invocation bytes','other':'witness; never automatically retired'},steps:{}};checkedState(state,input.id);
 if(!same(state.input,input))fail('IDENTITY_CONFLICT','Native run retry must preserve the original exact allocation');
 if(state.finished||state.sealed||state.completion||state.abortion)fail('FORBIDDEN','This native run is already sealed or being settled; preserve its original journal');
 capturePath(root,'runtime/housekeeping',{create:true});const {save,step,native}=session(root,state,retained.path,domain);save();
 const status=await domain('housekeeping.status',{maximumBytes:16384});if(status.family?.id!==config.id||status.family.state==='unavailable'||status.family.children>=8)fail('CAPABILITY_UNAVAILABLE','The actual native producer queue is unavailable/full; settle named work before allocating another run');
 const parent=await domain('incident.get',{contextId:input.parent.contextId,incidentId:input.parent.incidentId});if(parent.value.status!=='open')fail('FORBIDDEN','The selected parent no longer admits new native work');
 const authority=await observeAuthority(config.authority,input.parent,domain);
 await step('capacity','housekeeping.acquire',async()=>({kind:'capacity',expectedRevision:(await domain('housekeeping.status',{maximumBytes:16384})).coordinationRevision??0,idempotencyKey:input.id+':capacity',holder:'producer:'+input.id,bytes:input.maximumOutputBytes+2097152,recoveryBytes:input.recoveryBytes}),args=>domain('housekeeping.acquire',args));
 const incident={purpose:input.question,completionCriteria:['Original native outcome and resumption package retained; no product acceptance inferred'],status:'open',continuation:[]};
 const child=await native('child','incident.create',{id:input.id,incident});
 if(!same((await domain('incident.get',{contextId:input.parent.contextId,incidentId:input.id})).value,incident))fail('REVISION_CONFLICT','Allocated child changed; preserve its original request and capacity');
 const target={...input.parent,incidentId:input.id};capturePath(root,'incidents/'+input.id+'/captures/native',{create:true});capturePath(root,'incidents/'+input.id+'/captures/provenance',{create:true});const reportRoot=payloadPath(root,target,'captures/native'),invocation={...input.provenance.invocation,argv:input.provenance.invocation.argv.map(arg=>arg==='@moment-report-root'?reportRoot:arg),limitations:['Selected nonsecret invocation/environment only; ambient environment and credentials are intentionally not captured.']};sourceFiles.push({name:'invocation.json',bytes:Buffer.from(canonical(invocation)+'\n')});
 const sourcePayloads=sourceFiles.map((file,i)=>{const path='captures/provenance/'+file.name,selected=payloadPath(root,target,path);if(existsSync(selected)){if(!readPrivateBytes(selected,262144).equals(file.bytes))fail('IDENTITY_CONFLICT','Original source provenance changed; preserve it without overwrite');}else publishPrivate(selected,file.bytes);return {id:'provenance-'+i,path,bytes:file.bytes.length,digest:bytesDigest(file.bytes),kind:'authored',availability:{kind:'present'},pins:[],dependencies:[],requiredBy:['source-provenance']};});
 const manifest={formatVersion:1,id:state.ids[0],target,generation:1,run:{id:input.id,category:input.category,state:'active',current:true,order:input.order,pins:[],dependencies:[]},provenance:{revision:input.sourceRevision,dirtyInputDigests:input.dirtyInputDigests,tools:[producer,catalogIdentity.sourceDigest],commands:[canonical(invocation.argv)],environment:['Only selected nonsecret execution environment is captured; ambient values are not a replay guarantee.',canonical(invocation.environment),'Only first.log/reopen.log may become transient after non-major PASS; every result/image/other output remains a witness.'],outcomes:['Allocated; source/invocation retained; no native observation yet'],limitations},claims:[{id:'source-provenance',summary:'Selected original controller/helper bytes and bounded nonsecret invocation retained',outcome:'observed',sources:[],payloadIds:sourcePayloads.map(p=>p.id),limitations:['Caller-selected source files, not a complete workstation or ambient environment snapshot']}],payloads:sourcePayloads,continuation:{summary:'Native run allocated; preserve active producer and capacity',nextAction:input.nextAction,unresolved:[]},evidence:config.authority};
 const originalManifest=state.steps.allocation?.input.manifest;
 if(originalManifest?.evidence.sources.some(ref=>ref.contextId!==target.contextId)){
  const tools=originalManifest.provenance.tools;
  if(tools.length!==2||tools[0]!==producer||!/^sha256:[0-9a-f]{64}$/.test(tools[1])||!same(originalManifest,{...manifest,provenance:{...manifest.provenance,tools}}))fail('IDENTITY_CONFLICT','Legacy allocation no longer matches its exact source, roles, scope and authority');
 }
 const publishRepair=async args=>{
  // The exact request is saved by step before acquiring its recoverable lock.
  // A process death therefore leaves one request/lock identity, not two.
  const release=captureLock(root,target,{operationDigest:digest(args),reconcile:true});
  try{
   const found=await domain('graph.query',{contextId:target.contextId,selector:{ids:[args.manifest.id],assertionStatus:'any'},limit:1}),head=readCaptureHead(root,target);
   if(found.items.some(item=>item.record.value.kind!=='atom'||!same(item.record.value.value,args.manifest))||head&&head.digest!==digest(args.manifest))fail('CAPABILITY_UNAVAILABLE','Original allocation publication may exist; reconcile it without replacing evidence');
   return await publishCapture(root,args,domain,{lease:release.lease});
  }finally{release();}
 };
 if(!state.steps.allocationRepair){
  try{
   await step('allocation','captures.record',async()=>state.steps.allocation?.input??({contextId:input.parent.contextId,expectedRevision:(await domain('context.get',{contextId:input.parent.contextId})).revision,idempotencyKey:input.id+':allocation',manifest:scopedManifest(manifest,child,authority)}),args=>publishCapture(root,args,domain));
  }catch(error){
   const original=state.steps.allocation;
   const refusedScope=error.code==='NOT_FOUND'&&error.retry==='never'&&error.message==='Reference is not in this context',refusedRevision=error.code==='REVISION_CONFLICT'&&error.retry==='refresh';
   if(!refusedScope&&!refusedRevision||original?.result||!original?.input.manifest.evidence.sources.some(ref=>ref.contextId!==input.parent.contextId)||!same(original.input.manifest.evidence,config.authority))throw error;
   // A legacy allocation kept foreign assertion sources. Replay its exact
   // request first; only a definite scope/basis refusal admits a successor. The
   // refused request and publication journal remain immutable evidence.
   await step('allocationRepair','captures.record',async()=>({contextId:target.contextId,expectedRevision:(await domain('context.get',{contextId:target.contextId})).revision,idempotencyKey:input.id+':allocation-local-evidence',manifest:scopedManifest(original.input.manifest,child,authority)}),publishRepair);
  }
 }else{
  if(!same(state.steps.allocationRepair.input.manifest,scopedManifest(originalManifest,child,authority)))fail('IDENTITY_CONFLICT','Allocation successor differs from its original scoped evidence');
  await step('allocationRepair','captures.record',async()=>state.steps.allocationRepair.input,publishRepair);
 }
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
 const retained=journal(root,input.id),state=retained.state;checkedState(state,input.id);if(state.abortion)fail('FORBIDDEN','This run uses its original abort settlement; retry that exact request');if(state.completion&&!same(state.completion,input.completion))fail('IDENTITY_CONFLICT','Original native terminal evidence changed');
 const enrollmentShape={producer,target:{...state.input.parent,incidentId:input.id},record:{systemId:state.input.parent.systemId,contextId:state.input.parent.contextId,id:state.ids[2]},manifestDigest:'sha256:'+'0'.repeat(64),completion:input.completion};validateSurface('HousekeepingEnrollment',enrollmentShape);
 if(state.finished)return {...state.finished,replayed:true};
 for(const pid of [input.completion.wrapperPid,...input.completion.nativePids]){try{process.kill(pid,0);}catch(error){if(error.code==='ESRCH')continue;throw error;}fail('CAPABILITY_UNAVAILABLE','Named native producer is still live; preserve current output and reservation');}
 const {save,step,native}=session(root,state,retained.path,domain);state.completion=structuredClone(input.completion);save();
 const target=enrollmentShape.target,base='captures/native/'+state.input.reportDirectory,directory=payloadPath(root,target,base);
 if(!state.sealed){
  const names=readdirSync(directory).sort();if(!names.includes('result.json')||names.length>64)fail('LIMIT_EXCEEDED','Native seal requires the original result and at most64 explicit top-level report files');
  const original=observedFile(payloadPath(root,target,base+'/result.json'),8388608,{body:true});let report;try{report=parseJson(new TextDecoder('utf8',{fatal:true}).decode(original.body));}catch{fail('INVALID_ARGUMENT','Original native result is not valid unambiguous UTF-8 JSON');}
  if(!['PASS','FAIL'].includes(report.status)||report.fixtureRemoved!==true||!Array.isArray(report.boots)||!report.boots.length||report.version!==state.input.library.version||report.sha256!==state.input.library.sha256)fail('FORBIDDEN','Retain unresolved native result/fixture or mismatched original library; no seal/enrollment is inferred');
  const sources=allocationState(state).input.manifest.payloads,major=input.completion.major||report.status!=='PASS',payloads=structuredClone(sources),artifacts=sources.map(p=>({id:p.id,role:'source'})),witnesses=[];let bytes=sources.reduce((sum,p)=>sum+p.bytes,0);
  for(const [i,name]of names.entries()){
   if(!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(name))fail('INVALID_ARGUMENT','Native report leaf is outside the fixed regular report namespace');
   const path=base+'/'+name,observed=observedFile(payloadPath(root,target,path),state.input.maximumOutputBytes-bytes),id='output-'+i;bytes+=observed.bytes;const disposable=!major&&['first.log','reopen.log'].includes(name);
   payloads.push({id,path,kind:disposable?'cache':'observation',bytes:observed.bytes,digest:observed.digest,pins:[],dependencies:[],requiredBy:disposable?[]:['native-outcome'],availability:{kind:'present'}});artifacts.push({id,role:disposable?'intermediate':'witness'});if(!disposable)witnesses.push({artifact:{target,payloadId:id},rationale:'Original native result/image or raw major/negative evidence'});
  }
  const result=payloads.find(p=>p.path===base+'/result.json');if(result.digest!==original.digest)fail('IDENTITY_CONFLICT','Native terminal result changed during the complete seal');
  const outcome='Producer reported '+report.status+' for '+report.version+'; retain original assertions and negative attribution',initial=allocationState(state)?.result;if(!initial)fail('IDENTITY_CONFLICT','Native run has no admitted creation-time role allocation');
  const manifest={...allocationState(state).input.manifest,id:state.ids[1],generation:2,previousDigest:initial.digest,run:{...allocationState(state).input.manifest.run,state:'completed',current:false},provenance:{...allocationState(state).input.manifest.provenance,outcomes:[outcome]},claims:[...allocationState(state).input.manifest.claims,{id:'native-outcome',summary:outcome,outcome:'observed',sources:[],payloadIds:witnesses.map(w=>w.artifact.payloadId),limitations}],payloads,continuation:{summary:outcome,nextAction:state.input.nextAction,unresolved:report.status==='FAIL'?['Original negative remains attributed; inspect the report before changing product or observer']:[]}};
  state.sealed={major,manifest,artifacts,witnesses,outcome};save();
 }
 const captured=await step('capture','captures.record',async()=>({contextId:target.contextId,expectedRevision:(await domain('context.get',{contextId:target.contextId})).revision,idempotencyKey:input.id+':capture',manifest:state.sealed.manifest}),args=>publishCapture(root,args,domain));
 const sources=allocationState(state).input.manifest.payloads,experiment={formatVersion:1,id:input.id,target,parent:state.input.parent,manifestDigest:captured.digest,artifacts:state.sealed.artifacts,resumption:{question:state.input.question,outcome:state.sealed.outcome,nextAction:state.input.nextAction,unresolved:state.sealed.manifest.continuation.unresolved,inputs:[...sources.map(p=>({label:p.path,identity:p.digest,availability:'present',effort:'Read current capture disposition for retained protected source '+p.id})),{label:'Original producer source',identity:state.input.sourceRevision,availability:'fetch-required',effort:'Recover the exact source/dirty inputs named by the original capture provenance from producer-owned evidence; a digest alone is not reconstruction. Preserve missing-input blockers.'},{label:'Independently retained immutable re:form product',identity:state.input.library.version+' sha256:'+state.input.library.sha256,availability:'fetch-required',effort:'Resolve exact bytes from the producer-owned immutable product/source index at '+state.input.sourceRevision+'; if unavailable, preserve that blocker. Never substitute mutable staging.'}],witnesses:state.sealed.witnesses,dependencies:sources.map(p=>({target,payloadId:p.id,use:'support'})),recipe:['Read current housekeeping/capture dispositions, original result/images and retained controller/helper/invocation bytes.','Use the independently retained exact library/source with native_platform_probe.run and a fresh allocated report_root.'],replayability:'rebuild-with-effort',limitations},evidence:{sources:[captured.record],artifactDigests:[captured.digest],method:'Actual terminal native producer output, explicit role allocation and immutable library; original reported outcome is not independent acceptance.'}};
 const packaged=await step('package','housekeeping.record',async()=>({contextId:target.contextId,expectedRevision:(await domain('context.get',{contextId:target.contextId})).revision,idempotencyKey:input.id+':package',id:state.ids[2],experiment}),args=>publishHousekeeping(root,args,domain));
 await native('terminal','incident.update',{incidentId:input.id,incident:{...state.steps.child.input.incident,status:'completed',continuation:[packaged.record,packaged.history]},evidence:experiment.evidence});
 const reservation=state.steps.capacity?.result?.reservation;if(!reservation)fail('IDENTITY_CONFLICT','Native allocation lacks its exact capacity receipt');
 await step('release','housekeeping.release',async()=>({kind:'capacity',expectedRevision:(await domain('housekeeping.status',{maximumBytes:16384})).coordinationRevision??0,idempotencyKey:input.id+':release',reservation}),args=>domain('housekeeping.release',args));
 const enrolled=await step('enroll','housekeeping.enroll',()=>({...enrollmentShape,record:packaged.record,manifestDigest:captured.digest,completion:{...input.completion,major:state.sealed.major}}),args=>domain('housekeeping.enroll',args));
 state.finished={target,record:packaged.record,enrolled:enrolled.enrolled,major:state.sealed.major,replayed:false};save();return state.finished;
}

function abortReports(root,target,reportDirectory){
 let directory=payloadPath(root,target,'captures/native');
 for(const part of reportDirectory.split('/')){
  const names=readdirSync(directory);if(!names.length)return [];
  if(names.length!==1||names[0]!==part)fail('FORBIDDEN','Unclassified output outside the exact report branch; retain the allocation');
  directory=join(directory,part);const stat=lstatSync(directory);
  if(!stat.isDirectory()||stat.isSymbolicLink())fail('FORBIDDEN','Report branch is not an independent directory');
 }
 const names=readdirSync(directory).sort();if(names.length>63)fail('LIMIT_EXCEEDED','Abort retains at most63 original report files plus its settlement witness');
 return names.map(name=>{
  if(!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(name))fail('FORBIDDEN','Unclassified native report leaf; retain original output');
  return 'captures/native/'+reportDirectory+'/'+name;
 });
}
/** Settle an allocated attempt which never produced a sealable native result.
 * This retains all bytes and never enrolls the failed attempt for retirement. */
export async function abortReformHousekeeping(root,input,domain){
 const end=input?.termination,alternative=Object.hasOwn(input??{},'reportDirectory');
 if(!input||Object.keys(input).sort().join(',')!==(alternative?'id,reason,reportDirectory,termination':'id,reason,termination')||!uuid.test(input.id)||typeof input.reason!=='string'||!input.reason.trim()||Buffer.byteLength(input.reason)>4096||!end||!['not-started','terminal'].includes(end.kind)||end.writerReleased!==true||end.fixtureRemoved!==true||end.desktopReleased!==true||Object.keys(end).sort().join(',')!==(end.kind==='terminal'?'desktopReleased,fixtureRemoved,kind,nativePids,wrapperPid,writerReleased':'desktopReleased,fixtureRemoved,kind,writerReleased')||alternative&&(end.kind!=='terminal'||typeof input.reportDirectory!=='string'||input.reportDirectory.length>767||!/^([a-z0-9][a-z0-9_-]*\/){2}[a-z0-9][a-z0-9_-]*$/.test(input.reportDirectory)))fail('INVALID_ARGUMENT','Select the original allocation, truthful failure reason and explicit released writer/fixture/desktop termination; an actual report branch requires terminal evidence');
 const retained=journal(root,input.id),state=retained.state;checkedState(state,input.id);
 if(state.abortion&&!same(state.abortion,input))fail('IDENTITY_CONFLICT','Retry the unchanged original abort request');
 const reportDirectory=input.reportDirectory??state.input.reportDirectory;
 if(reportDirectory.split('/').slice(0,2).join('/')!==state.input.reportDirectory.split('/').slice(0,2).join('/'))fail('FORBIDDEN','Select only the actual report branch within the original allocated target and scene');
 if(state.finished||state.sealed||['capture','package','terminal','release','enroll'].some(name=>state.steps[name]))fail('FORBIDDEN','Native sealing has begun publication; reconcile its original seal instead of aborting');
 const config=readPrivateJson(join(root,'runtime/housekeeping-producer.json'),32768);validateSurface('HousekeepingProducerConfiguration',config);
 const description=await domain('system.describe',{protocolVersion:'0.1'});
 if(config.producer!==producer||!same(config.parent,state.input.parent)||config.category!==state.input.category||description.systemId!==state.input.parent.systemId||description.principalId!==config.principalId)fail('FORBIDDEN','Settle only the original selected owner and producer scope');
 if(state.abortFinished)return {...state.abortFinished,replayed:true};
 if(end.kind==='terminal'){
  validateSurface('HousekeepingEnrollment',{producer,target:state.input.parent,record:{systemId:state.input.parent.systemId,contextId:state.input.parent.contextId,id:state.ids[2]},manifestDigest:'sha256:'+'0'.repeat(64),completion:{writerReleased:true,wrapperPid:end.wrapperPid,nativePids:end.nativePids,major:true}});
  for(const pid of [end.wrapperPid,...end.nativePids]){try{process.kill(pid,0);}catch(error){if(error.code==='ESRCH')continue;throw error;}fail('CAPABILITY_UNAVAILABLE','Named producer is still live; keep its exact reservation and all output');}
 }
 if(state.completion&&(end.kind!=='terminal'||state.completion.wrapperPid!==end.wrapperPid||!same(state.completion.nativePids,end.nativePids)))fail('IDENTITY_CONFLICT','Abort termination must retain the actual processes from the refused seal');
 if(!state.steps.capacity?.result?.reservation||!state.steps.child?.result||!allocationState(state)?.result)fail('CAPABILITY_UNAVAILABLE','Reconcile the unchanged original begin before settling an incomplete allocation');
 const {save,step,native}=session(root,state,retained.path,domain),target={...state.input.parent,incidentId:input.id};
 if(!state.abortSnapshot){const child=await domain('incident.get',{contextId:target.contextId,incidentId:input.id});if(!same(child.value,state.steps.child.input.incident))fail('REVISION_CONFLICT','Allocated child changed; retain its exact reservation and current meaning');}
 const reportPaths=abortReports(root,target,reportDirectory);
 if(alternative&&!reportPaths.length)fail('NOT_FOUND','The selected actual report branch has no original reports; retain the allocation');
 if(end.kind==='not-started'&&reportPaths.length)fail('FORBIDDEN','Retain unexpected output; a not-started assertion requires no report files');
 if(state.abortSnapshot&&!same(reportPaths,state.abortSnapshot.manifest.payloads.filter(p=>p.path.startsWith('captures/native/')).map(p=>p.path)))fail('IDENTITY_CONFLICT','Abort report membership changed; retain the exact settlement and every original output');
 if(!state.abortSnapshot){
  const original=allocationState(state).input.manifest,payloads=structuredClone(original.payloads),artifacts=payloads.map(p=>({id:p.id,role:'source'}));let bytes=0;
  for(const p of payloads){const observed=observedFile(payloadPath(root,target,p.path),p.bytes);if(observed.bytes!==p.bytes||observed.digest!==p.digest)fail('IDENTITY_CONFLICT','Original producer source changed; retain the attempt');bytes+=p.bytes;}
  for(const [i,path]of reportPaths.entries()){
   const observed=observedFile(payloadPath(root,target,path),state.input.maximumOutputBytes-bytes),id='aborted-output-'+i;bytes+=observed.bytes;
   payloads.push({id,path,kind:'observation',...observed,pins:[],dependencies:[],requiredBy:['attempt-settlement'],availability:{kind:'present'}});artifacts.push({id,role:'witness'});
  }
  const outcome='Attempt cancelled without native outcome qualification: '+input.reason,summary={status:'ABORTED',reason:input.reason,termination:end,library:state.input.library,sourceRevision:state.input.sourceRevision,...(alternative?{originalReportDirectory:state.input.reportDirectory,reportDirectory}:{}),limitations:['No successful or completed native boot is fabricated or inferred; original output retains its own observations.','All observed partial output and original source remain required witnesses; no failed output is enrolled for retirement.']},body=Buffer.from(canonical(summary)+'\n'),path='captures/abort.json',selected=payloadPath(root,target,path);
  if(bytes+body.length>state.input.maximumOutputBytes)fail('LIMIT_EXCEEDED','Abort evidence exceeds original output forecast; retain exact reservation');
  state.abortion=structuredClone(input);save();
  if(existsSync(selected)){if(!readPrivateBytes(selected,16384).equals(body))fail('IDENTITY_CONFLICT','Original abort summary differs');}else publishPrivate(selected,body);
  payloads.push({id:'attempt-summary',path,bytes:body.length,digest:bytesDigest(body),kind:'observation',pins:[],dependencies:[],requiredBy:['attempt-settlement'],availability:{kind:'present'}});artifacts.push({id:'attempt-summary',role:'result'});
  const witnesses=payloads.filter(p=>p.kind==='observation').map(p=>({artifact:{target,payloadId:p.id},rationale:'Original partial output or explicit attempt settlement; no fabricated native boot'}));
  const manifest={...original,id:state.ids[1],generation:2,previousDigest:allocationState(state).result.digest,run:{...original.run,state:'cancelled',current:false},provenance:{...original.provenance,outcomes:[outcome]},claims:[...original.claims,{id:'attempt-settlement',summary:outcome,outcome:'observed',sources:[],payloadIds:witnesses.map(w=>w.artifact.payloadId),limitations:summary.limitations}],payloads,continuation:{summary:outcome,nextAction:state.input.nextAction,unresolved:[input.reason]}};
  state.abortSnapshot={manifest,artifacts,witnesses,outcome};save();
 }
 for(const p of state.abortSnapshot.manifest.payloads){const seen=observedFile(payloadPath(root,target,p.path),p.bytes);if(seen.bytes!==p.bytes||seen.digest!==p.digest)fail('IDENTITY_CONFLICT','Abort witness changed; preserve original settlement and reservation');}
 const captured=await step('abortCapture','captures.record',async()=>({contextId:target.contextId,expectedRevision:(await domain('context.get',{contextId:target.contextId})).revision,idempotencyKey:input.id+':abort-capture',manifest:state.abortSnapshot.manifest}),args=>publishCapture(root,args,domain));
 const experiment={formatVersion:1,id:input.id,target,parent:state.input.parent,manifestDigest:captured.digest,artifacts:state.abortSnapshot.artifacts,resumption:{question:state.input.question,outcome:state.abortSnapshot.outcome,nextAction:state.input.nextAction,unresolved:[input.reason],inputs:[{label:'Original producer source/product identities',identity:state.input.sourceRevision+' '+state.input.library.sha256,availability:'fetch-required',effort:'Recover independently retained exact product/source and inspect current original source and partial witnesses before another run.'},{label:'Producer-owned controller outcome evidence',identity:canonical(state.input.provenance.invocation.argv),availability:'fetch-required',effort:'Retrieve original controller start/terminal/desktop receipts and diagnostic logs from the producer-owned invocation directory. These external witnesses are not copied by this adapter; preserve missing-evidence blockers.'}],witnesses:state.abortSnapshot.witnesses,dependencies:allocationState(state).input.manifest.payloads.map(p=>({target,payloadId:p.id,use:'support'})),recipe:['Read current capture disposition, original protected source and partial output, and the truthful abort summary.','Resolve the recorded failure before selecting a new independent ordinary run.'],replayability:'rebuild-with-effort',limitations:['Native acceptance was not qualified by this settlement. All original observations remain retained; historical replay is not promised.']},evidence:{sources:[captured.record],artifactDigests:[captured.digest],method:'Original allocated attempt, caller termination assertions, actual named process absence and retained source/partial witnesses. No boot or product acceptance is fabricated.'}};
 const packaged=await step('abortPackage','housekeeping.record',async()=>({contextId:target.contextId,expectedRevision:(await domain('context.get',{contextId:target.contextId})).revision,idempotencyKey:input.id+':abort-package',id:state.ids[2],experiment}),args=>publishHousekeeping(root,args,domain));
 if(!state.steps.abortTerminal){const current=await domain('incident.get',{contextId:target.contextId,incidentId:input.id});if(!same(current.value,{...state.steps.child.input.incident,continuation:[packaged.record,packaged.history]}))fail('REVISION_CONFLICT','Child meaning changed after abort publication; preserve exact settlement');}
 await native('abortTerminal','incident.update',{incidentId:input.id,incident:{...state.steps.child.input.incident,status:'cancelled',continuation:[packaged.record,packaged.history]},evidence:experiment.evidence});
 await step('abortRelease','housekeeping.release',async()=>({kind:'capacity',expectedRevision:(await domain('housekeeping.status',{maximumBytes:16384})).coordinationRevision??0,idempotencyKey:input.id+':abort-release',reservation:state.steps.capacity.result.reservation}),args=>domain('housekeeping.release',args));
 state.abortFinished={target,record:packaged.record,cancelled:true,enrolled:false,replayed:false};save();return state.abortFinished;
}
