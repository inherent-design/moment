import {spawn} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {closeSync,constants,existsSync,fstatSync,lstatSync,openSync,readSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {canonical,bytesDigest,digest,fail,DomainError} from './json.mjs';
import {readPrivateBytes,readPrivateJson,publishPrivate} from './private-files.mjs';
import {parseJson} from './wire.mjs';
import {catalog,validateSurface} from './bindings.mjs';
import {captureDirectory,capturePath,captureRoots,retainedCapture,readCaptureHead,captureLock} from './captures.mjs';
import {scopedCaptureDescription,captureContext} from './capture-maintenance.mjs';
import * as core from './semantic-core.mjs';
import {readCatalogueOperation,readCatalogueMember,protectCohortSources} from './capture-cohort-catalogue.mjs';
import {reviewCohortLegacy} from './capture-cohort-legacy.mjs';
import {validateCohortLimits} from './capture-cohort-limits.mjs';
import {admitManagedNamespace,managedNamespacePath,managedCaptureLocation,managedLogicalPath,managedCurrentPath,managedMemberKey} from './capture-managed-namespace.mjs';
import {cohortStoreObservation,cohortMemoryReservation} from './capture-cohort-resources.mjs';

const nativePath=fileURLToPath(new URL('./capture-cohort-native.py',import.meta.url));
const effectsPath=fileURLToPath(new URL('./capture-cohort-effects.py',import.meta.url));
const alive=pid=>{if(!Number.isSafeInteger(pid)||pid<1)return false;try{process.kill(pid,0);return true;}catch{return false;}};
const within=(path,root)=>path===root||path.startsWith(root+'/');
const same=(a,b)=>canonical(a)===canonical(b);
const indexIdentity=stat=>({dev:String(stat.dev),ino:String(stat.ino),size:Number(stat.size),mtimeNs:String(stat.mtimeNs),ctimeNs:String(stat.ctimeNs)});
const byteBound=262144;
const verifiedIndexes=new Map();
const progressCache=new Map();
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function cohortId(value){if(!uuid.test(value))fail('INVALID_ARGUMENT','Cohort operation and snapshot IDs must be UUIDs');return value;}
const cohortDirectory=(root,target,{create=false}={})=>capturePath(captureDirectory(root,target,{create}),'cohorts',{create});
export function cohortSelection(policy,custody){
 const compare=(a,b)=>a<b?-1:a>b?1:0;
 return digest({target:policy.target,namespace:policy.namespace,...(policy.namespaceBinding?{namespaceBinding:policy.namespaceBinding}:{}),roots:policy.roots.map(row=>({id:row.id,path:row.path,kind:row.kind,guarantee:row.guarantee,cutover:row.cutover??'members',removeEmptyDirectories:row.removeEmptyDirectories??false,...(row.sourceRoot?{sourceRoot:row.sourceRoot}:{})})).toSorted((a,b)=>compare(a.id,b.id)),membership:policy.membership??null,exclusions:[...new Set([...policy.exclusions,...custody.exclusions])].sort(),keepers:policy.keepers.map(row=>({path:row.path,digest:row.digest})).toSorted((a,b)=>compare(a.path,b.path)),legacy:policy.legacy?.manifestDigest??null});
}

/** Verified source bytes, one waited owned process, bounded control output. */
export function nativeCohort(input,{timeoutMillis=180000,onSpawn=()=>{},adapter=nativePath,effectsAdapter=effectsPath,authorize,signal}={}){
 const code=readFileSync(adapter),effects=readFileSync(effectsAdapter);
 if(code.length+effects.length>262144||adapter===nativePath&&bytesDigest(code)!==catalog.sources.find(source=>source.path==='runtime/capture-cohort-native.py')?.digest||effectsAdapter===effectsPath&&bytesDigest(effects)!==catalog.sources.find(source=>source.path==='runtime/capture-cohort-effects.py')?.digest)fail('CAPABILITY_UNAVAILABLE','Cohort native source is not the qualified installed representation');
 if(input.operation==='run'&&typeof authorize!=='function')fail('CAPABILITY_UNAVAILABLE','Cohort execution requires the current owning admission channel');
 const frame=canonical(input)+'\n';if(Buffer.byteLength(frame)>524288)fail('LIMIT_EXCEEDED','Cohort native frame exceeds512KiB');
 const loader=`import sys;__file__=${JSON.stringify(adapter)};sys.argv[0]=__file__;exec(compile(sys.stdin.buffer.read(${code.length}),__file__,'exec'));exec(compile(sys.stdin.buffer.read(${effects.length}),${JSON.stringify(effectsAdapter)},'exec'));main()`;
 return new Promise((accept,reject)=>{
  const child=spawn('/usr/bin/python3',['-I','-S','-c',loader],{env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin',LANG:'C.UTF-8'},stdio:['pipe','pipe','pipe']});
  child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
  let stdout='',stderr='',expired=false,dispatchError,checking=false,final,boundaryError,admissionStarted=false;
  const cancel=()=>{if(admissionStarted&&!final)child.kill('SIGUSR1');};signal?.addEventListener('abort',cancel,{once:true});
  const timer=setTimeout(()=>{expired=true;child.kill('SIGKILL');},timeoutMillis);
  child.stdout.on('data',async chunk=>{
   try{
    stdout+=chunk;if(Buffer.byteLength(stdout)>524288)throw new DomainError('OUTCOME_UNKNOWN','Cohort native control output exceeded its bound','reconcile');
    for(;;){const newline=stdout.indexOf('\n');if(newline<0)break;const message=parseJson(stdout.slice(0,newline));stdout=stdout.slice(newline+1);
     if(message.admit){
      admissionStarted=true;
      if(checking||final||input.operation!=='run')throw new DomainError('OUTCOME_UNKNOWN','Unexpected concurrent cohort admission request','reconcile');
      const request=message.admit;
      if(request.planDigest!==input.planDigest||request.snapshotDigest!==input.plan.snapshot.snapshotDigest||!Number.isSafeInteger(request.cursor)||request.cursor<0||request.cursor>input.plan.snapshot.files||!['prepare','cutover','scope','purge','materialize','directories','publish'].includes(request.phase))throw new DomainError('IDENTITY_CONFLICT','Native admission differs from its original cohort selection');
      checking=true;const reply=signal?.aborted?{cancelled:true}:await authorize(request);checking=false;
      child.stdin.write(canonical({...reply,ok:true,planDigest:input.planDigest,snapshotDigest:input.plan.snapshot.snapshotDigest,cursor:request.cursor})+'\n');
     }else{if(final)throw new DomainError('OUTCOME_UNKNOWN','Repeated final cohort native reply','reconcile');final=message;}
    }
   }catch(error){boundaryError=error;checking=false;child.stdin.end('{"ok":false}\n');}
  });
  child.stderr.on('data',chunk=>{if(stderr.length<8192)stderr+=chunk.toString().slice(0,8192-stderr.length);});
  child.stdin.on('error',()=>{});
  child.once('error',error=>{clearTimeout(timer);reject(new DomainError('CAPABILITY_UNAVAILABLE','Cohort native process could not start: '+error.code));});
  child.once('close',code=>{
   clearTimeout(timer);
   signal?.removeEventListener('abort',cancel);
   const retired=error=>reject(Object.assign(error,{nativeTermination:{pid:child.pid,exitCode:code,observed:true}}));
   if(dispatchError)return retired(dispatchError);
   if(expired)return retired(new DomainError('OUTCOME_UNKNOWN','Cohort native process exceeded its bound; inspect retained state before retrying','reconcile'));
   const result=final;if(!result)return retired(boundaryError??new DomainError('OUTCOME_UNKNOWN','Cohort native reply is incomplete; preserve its retained state','reconcile'));
   if(!result.ok||code!==0)return retired(new DomainError(result.error?.code??'OUTCOME_UNKNOWN',result.error?.message??'Cohort native process failed',result.error?.retry??'reconcile'));
   accept(result.value);
  });
  try{onSpawn(child);const payload=Buffer.concat([code,effects,Buffer.from(frame)]);if(input.operation==='run')child.stdin.write(payload);else child.stdin.end(payload);}
  catch(error){dispatchError=error;child.stdin.end();}
 });
}

/** Operator limits are finite service controls, not a maximum lifetime membership. */
export function currentCohortFiles(policyFile,custodyFile,{inspection=false}={}){
 const raw=readPrivateBytes(policyFile,byteBound),custodyRaw=readPrivateBytes(custodyFile,byteBound),policy=parseJson(raw.toString()),custody=parseJson(custodyRaw.toString());
 validateSurface('CaptureCohortPolicy',policy);validateSurface('CaptureCustody',custody);
 if(!policy.enabled||!custody.confirmed||!alive(custody.ownerPid)||!custody.participants.length||!custody.scope.some(target=>same(target,policy.target))||!inspection&&(custody.unknownWriters.length||custody.consumers?.complete!==true||custody.consumers.readers.some(reader=>!reader.released)))fail('FORBIDDEN','Cohort data work requires enabled policy, live coordinated custody and a complete released-reader frontier; metadata inspection grants no loss authority');
 const policyDigest=bytesDigest(raw),custodyDigest=bytesDigest(custodyRaw);
 if(custody.policyDigest!==policyDigest)fail('REVISION_CONFLICT','Cohort custody names different policy bytes','refresh');
 const limits=policy.limits;
 validateCohortLimits(limits);
 if(!policy.roots.length||policy.roots.length>128||policy.exclusions.length>128||policy.keepers.length>256)fail('LIMIT_EXCEEDED','Cohort declaration exceeds the bounded root/exclusion/keeper header');
 if(policy.namespaceBinding&&policy.roots.some(row=>row.kind!=='generated'))fail('CAPABILITY_UNAVAILABLE','Managed project outputs currently admit regular generated artifacts; task-world namespaces need their independently qualified adapter');
 if(new Set(policy.roots.map(row=>row.id)).size!==policy.roots.length)fail('INVALID_ARGUMENT','Cohort root IDs must be distinct');
 if(policy.membership&&(!Number.isSafeInteger(policy.membership.rows)||policy.membership.rows<0||policy.membership.path[0]!=='/'||policy.roots.some(row=>row.cutover==='scope')))fail('INVALID_ARGUMENT','Literal membership needs an absolute private input, exact row count and member-only cutover');
 for(const root of policy.roots)if(!inspection&&(root.role!=='released'||!root.lossAcknowledged)||!root.limitations.some(text=>text.trim())||root.guarantee==='exact'&&!root.sourceRoot)fail('FORBIDDEN','Each effect root needs an explicit released role and loss limits; inspection alone cannot supply them');
 return {policy,custody,policyDigest,custodyDigest};
}

export async function cohortAdmission(target,files,domain,{cache=new Map(),attempt=0,inspection=false}={}){
 const managedNamespace=await admitManagedNamespace(files.policy,target,domain,inspection?'read':'retire');
 const description=await scopedCaptureDescription(domain,target),context=await captureContext(domain,target,true),incident=await domain('incident.get',{contextId:target.contextId,incidentId:target.incidentId});
 const available=new Map(),contexts=new Map([[target.contextId,context.revision]]);let evidenceBytes=0;
 const optional=[files.policy.findings,...files.policy.roots.flatMap(row=>[row.creator,row.terminal,row.release]),...files.policy.keepers.map(row=>row.evidence)];
 const observations=[files.policy.authority,files.custody.evidence,...(files.policy.recoveryBudget?[files.policy.recoveryBudget.evidence]:[]),...(inspection?optional.filter(row=>row?.sources.length):optional)];
 for(const evidence of observations){
  if(!evidence?.method.trim()||!evidence.sources.length||evidence.sources.length>64)fail('FORBIDDEN','Cohort creator, release, finding and custody evidence must be attributable and nonempty');
  for(const ref of evidence.sources){
   if(ref.systemId!==target.systemId)fail('FORBIDDEN','Cohort evidence belongs to another system');
   const key=canonical(ref);if(available.has(key))continue;
   if(available.size>=128)fail('LIMIT_EXCEEDED','Cohort evidence exceeds128 distinct current support records');
   if(!contexts.has(ref.contextId))contexts.set(ref.contextId,(await captureContext(domain,{...target,contextId:ref.contextId},true)).revision);
   const revision=contexts.get(ref.contextId),cached=cache.get(key);
   if(cached?.revision===revision){available.set(key,cached.basis);continue;}
   const result=await domain('graph.query',{contextId:ref.contextId,selector:{ids:[ref.id],assertionStatus:'asserted'},limit:1}),found=result.items.find(item=>same(item.record.ref,ref));
   if(!found)fail('FORBIDDEN','Selected cohort support is no longer asserted');
   evidenceBytes+=Buffer.byteLength(canonical(found));if(evidenceBytes>524288)fail('LIMIT_EXCEEDED','Cohort support exceeds512KiB');
   const basis={ref,digest:found.record.digest,supportDigest:digest(found.support)};available.set(key,basis);cache.set(key,{revision,basis});
  }
 }
 for(const [contextId,revision]of contexts){
  const after=await captureContext(domain,{...target,contextId},true);
  if(after.revision!==revision){if(attempt===0)return cohortAdmission(target,files,domain,{cache,attempt:1,inspection});fail('REVISION_CONFLICT','Cohort support kept changing during its bounded current-admission observation; preserve the original operation');}
 }
 return {authorityRevision:context.authorityRevision,principalId:description.principalId,incidentRevision:incident.revision,incidentDigest:digest(incident.value),contextRevision:context.revision,evidence:[...available.values()],...(managedNamespace?{managedNamespace}:{})};
}

export function sameCohortAdmission(before,after){
 const projection=({contextRevision,...basis})=>basis;
 return same(projection(before),projection(after));
}

export async function cohortDescription(target,domain){
 let description;
 try{description=await domain('system.describe',{protocolVersion:'0.1',includeCapabilities:true,includeCohorts:true});}
 catch(error){if(['INVALID_ARGUMENT','UNSUPPORTED_VERSION'].includes(error.code))fail('CAPABILITY_UNAVAILABLE','Running host cannot negotiate indexed cohort execution; install the qualified matching host before planning effects');throw error;}
 if(description.systemId!==target.systemId||!description.principalId)fail('IDENTITY_CONFLICT','Indexed cohort host identity or authenticated principal differs');
 if(description.captureAdmission!=='scoped-v1'||description.captureCohorts!=='indexed-v1')fail('CAPABILITY_UNAVAILABLE','Running host lacks indexed cohort execution and managed-reader coordination; old capture limits are unchanged');
 return description;
}

function cohortPaths(root,policy,custody){
 const pseudo={formatVersion:3,namespace:{path:policy.namespace}},base=managedNamespacePath(policy.namespace)?managedCaptureLocation(policy):captureRoots(root,policy.target,pseudo)[0];
 const confined=name=>{
  if(typeof name!=='string'||!name.startsWith(policy.namespace+'/'))fail('INVALID_ARGUMENT','Cohort member scope must be below its one exact namespace');
  const relative=name.slice(policy.namespace.length+1);return capturePath(base,relative);
 };
 const selected=policy.roots.map(row=>({...row,path:confined(row.path),...(row.sourceRoot?{sourceRoot:confined(row.sourceRoot)}:{})}));
 const controls=captureDirectory(root,policy.target);
 for(const [i,row]of selected.entries()){
  if(policy.namespace==='captures'&&[row.path,row.sourceRoot].filter(Boolean).some(path=>path.slice(base.length+1).normalize('NFD').split('/')[0]?.toLowerCase()==='retention'))fail('FORBIDDEN','Capture controls stay protected through filesystem case and normalization aliases');
  if(within(row.path,controls)||within(controls,row.path)||row.sourceRoot&&(within(row.sourceRoot,controls)||within(controls,row.sourceRoot)))fail('FORBIDDEN','Capture operation, membership and recovery controls cannot become cohort payloads or counterparts');
  if(selected.some((other,j)=>i!==j&&(within(row.path,other.path)||within(other.path,row.path))))fail('IDENTITY_CONFLICT','Cohort roots overlap');
  if(row.sourceRoot&&selected.some(other=>within(row.sourceRoot,other.path)||within(other.path,row.sourceRoot)))fail('IDENTITY_CONFLICT','Retained counterpart overlaps selected membership');
  if(row.kind!=='task-world'&&core.captureProtectedPath(row.path.slice(base.length+1))){const error=new DomainError('FORBIDDEN','Selected root '+row.id+' has a protected path component. Preserve it or qualify its actual task-world role; changing a label does not qualify service/recovery data.');error.details={reason:'PROTECTED_COHORT_ROOT',rootId:row.id,path:row.path};throw error;}
 }
 const exclusions=[...policy.exclusions,...custody.exclusions,...policy.keepers.map(row=>row.path)].map(confined);
 if(selected.some(row=>exclusions.some(name=>within(row.path,name))))fail('FORBIDDEN','Selected root is inside an excluded or keeper path');
 return {base,roots:selected,exclusions,keepers:policy.keepers.map(row=>({...row,path:confined(row.path)}))};
}

export async function inspectCaptureCohort(root,input,domain,options={}){
 validateSurface('CaptureCohortInspectRequest',input);
 cohortId(input.id);
 const files=currentCohortFiles(input.policyFile,input.custodyFile,{inspection:true});
 if(!same(input.target,files.policy.target))fail('IDENTITY_CONFLICT','Cohort inspection target differs from its operator policy');
 const admission=await cohortAdmission(input.target,files,domain,{inspection:true}),paths=cohortPaths(root,files.policy,files.custody);
 // Until legacy intersections have been reviewed, a second label cannot grant loss.
 const directory=cohortDirectory(root,input.target,{create:true}),indexPath=join(directory,input.id+'.sqlite'),snapshotFile=join(directory,input.id+'.json');
 if(existsSync(indexPath)||existsSync(snapshotFile))fail('IDEMPOTENCY_CONFLICT','Cohort inspection ID already exists; inspect its immutable result instead of replacing it');
 const release=captureLock(root,input.target,{operationDigest:digest(input)});
 try{
 cohortMemoryReservation(files.policy.limits);
 cohortStoreObservation(root,input.target,files.policy.limits,{reserveBytes:2*files.policy.limits.maximumMetadataBytes+524288});
 const snapshot=await nativeCohort({formatVersion:1,operation:'index',id:input.id,target:input.target,namespace:files.policy.namespace,selectionDigest:cohortSelection(files.policy,files.custody),indexPath,roots:paths.roots,exclusions:paths.exclusions,keepers:paths.keepers,...(files.policy.membership?{membership:files.policy.membership}:{}),protectedComponents:core.captureProtectedParts(),limits:files.policy.limits,policyDigest:files.policyDigest,custodyDigest:files.custodyDigest,evidence:files.policy.findings},options);
 const after=currentCohortFiles(input.policyFile,input.custodyFile,{inspection:true});
 if(after.policyDigest!==files.policyDigest||after.custodyDigest!==files.custodyDigest||!sameCohortAdmission(await cohortAdmission(input.target,after,domain,{inspection:true}),admission))snapshot.coverage='partial',snapshot.limitations.push('Current support or custody changed during membership observation.');
 snapshot.limitations.push('Metadata inspection grants no release, active disposition, or permission to apply. Current effect admission is separate.');
 publishPrivate(snapshotFile,canonical(snapshot)+'\n');
 return {snapshotFile,snapshot};
 }finally{release();}
}

export function readCohortSelection(root,input,files){
 const directory=cohortDirectory(root,input.target);
 if(typeof input.snapshotFile!=='string'||!input.snapshotFile.startsWith(directory+'/')||input.snapshotFile!==join(directory,cohortId(input.snapshotFile.slice(directory.length+1,-5))+'.json'))fail('IDENTITY_CONFLICT','Membership selection is outside its exact private target directory');
 const bytes=readPrivateBytes(input.snapshotFile,262144),snapshot=parseJson(bytes.toString());validateSurface('CaptureCohortSnapshot',snapshot);
 if(input.snapshotFile!==join(directory,cohortId(snapshot.id)+'.json')||snapshot.index.path!==join(directory,snapshot.id+'.sqlite')||snapshot.snapshotDigest!==input.snapshotDigest||!same(snapshot.target,input.target)||snapshot.namespace!==files.policy.namespace||snapshot.selectionDigest!==cohortSelection(files.policy,files.custody))fail('IDENTITY_CONFLICT','Cohort request differs from the complete membership, preservation scope or admitted index location');
 if(snapshot.coverage!=='complete'||snapshot.held)fail('FORBIDDEN','Partial or held membership cannot become an effect plan');
 readCohortMembers(snapshot,{limit:1});
 const paths=cohortPaths(root,files.policy,files.custody);
 if(!same(snapshot.roots.map(row=>({id:row.id,path:row.path,kind:row.kind})),paths.roots.map(row=>({id:row.id,path:row.path,kind:row.kind}))))fail('IDENTITY_CONFLICT','Snapshot root declarations differ from the operator scope');
 return {snapshot,paths};
}

/** A read-only plan retains one membership snapshot, never an array of all files. */
export async function planCaptureCohort(root,input,domain){
 validateSurface('CaptureCohortRequest',input);cohortId(input.id);
 await cohortDescription(input.target,domain);
 const files=currentCohortFiles(input.policyFile,input.custodyFile);
 if(!same(files.policy.target,input.target)||!files.policy.effects.includes(input.operation))fail('FORBIDDEN','Current policy does not admit this selected cohort operation');
 const admission=await cohortAdmission(input.target,files,domain),{snapshot}=readCohortSelection(root,input,files),retained=await retainedCapture(root,input.target,domain);
 if(retained?.manifest.formatVersion===5&&retained.manifest.namespaceMode!=='per-cohort')await admitManagedNamespace(retained.manifest,input.target,domain);
 if(retained?.manifest.formatVersion>=4&&readCatalogueOperation(root,input.target,retained.manifest,{operationId:input.id}))fail('IDEMPOTENCY_CONFLICT','This operation ID already has a disposition; inspect or reconcile its original plan instead of selecting new work');
 if(files.policy.admittedSnapshotDigest!==snapshot.snapshotDigest)fail('FORBIDDEN','Current operator policy has not admitted this exact observed membership snapshot; retain the index and bind the actual selection after review');
 const chosen=cohortRequestSelection(snapshot,input);
 if(input.operation==='retire')protectCohortSources(root,input.target,retained?.manifest,snapshot);
 if(input.operation==='materialize'){
  if(!input.sourceOperation)fail('INVALID_ARGUMENT','Materialization requires its completed original retirement operation');
  const source=retained?.manifest.formatVersion>=4?readCatalogueOperation(root,input.target,retained.manifest,{operationId:cohortId(input.sourceOperation)}):undefined;
  const observed=source&&readCohortProgress(root,input.target,source.operationId);
  if(!source||source.operation!=='retire'||source.state!=='complete'||source.snapshotDigest!==snapshot.snapshotDigest||!observed||observed.operation!=='retire'||observed.state!=='effects-complete'||observed.planDigest!==source.planDigest)fail('FORBIDDEN','Materialization has no completed same-snapshot original retirement and native disposition');
 }
 const legacyReview=input.operation==='retire'?await reviewCohortLegacy(root,files,snapshot,domain):undefined;
 const plan={formatVersion:6,id:input.id,operation:input.operation,target:input.target,catalog:catalog.identity,request:input,snapshot,policyDigest:files.policyDigest,custodyDigest:files.custodyDigest,admission,files:snapshot.files,held:snapshot.held,logicalBytes:snapshot.logicalBytes,...(retained?{dispositionBefore:{generation:retained.head.generation,digest:retained.head.digest,record:retained.head.record}}:{}),protections:files.policy.keepers.map(row=>row.path),limitations:[...snapshot.limitations,'Read-only plan; current native admission, keeper checks, scoped reservations and publication are required before physical work.']};
 Object.assign(plan,chosen,{limits:files.policy.limits,publicationBasis:{namespace:files.policy.namespace,authority:files.policy.authority,findings:files.policy.findings,continuation:files.policy.continuation,...(admission.managedNamespace?{managedNamespace:admission.managedNamespace}:{})}});
 if(legacyReview)plan.legacyReview=legacyReview;
 validateSurface('CaptureCohortPlan',plan);return plan;
}

export function cohortRequestSelection(snapshot,input){
 const ids=input.members;
 if(ids&&(!ids.length||ids.length>128||ids.some(id=>typeof id!=='string'||!id.length||Buffer.byteLength(id)>4096)||new Set(ids).size!==ids.length))fail('LIMIT_EXCEEDED','Select1–128 distinct exact member IDs, or omit members for the whole frozen cohort');
 if(ids&&snapshot.roots.some(row=>row.cutover==='scope'))fail('FORBIDDEN','A member subset cannot authorize whole-root cutover');
 return withCohortIndex(snapshot,db=>{
  const query=ids?'SELECT body FROM members WHERE id IN ('+ids.map(()=>'?').join(',')+') ORDER BY position':'SELECT body FROM members ORDER BY position';let files=0,logicalBytes=0;
  for(const row of db.prepare(query).iterate(...(ids??[]))){const value=parseJson(row.body);if(input.operation==='materialize'&&(value.guarantee!=='exact'||!value.source))fail('FORBIDDEN','Meaning-only retired bytes have no exact materialization promise');files++;logicalBytes+=value.before.size;}
  if(ids&&files!==ids.length)fail('NOT_FOUND','Selected member is outside the original immutable membership');
  return {files,logicalBytes};
 });
}

export function readCohortProgress(root,target,operationId){
 const directory=cohortDirectory(root,target),path=capturePath(directory,cohortId(operationId)+'.native.sqlite');
 if(!existsSync(path))return;
 const stat=lstatSync(path,{bigint:true});
 if(!stat.isFile()||stat.uid!==BigInt(process.getuid())||(stat.mode&0o077n)!==0n||stat.nlink!==1n||stat.size>1073741824n)fail('IDENTITY_CONFLICT','Cohort native state ownership, identity or byte bound differs');
 const version=canonical({path,identity:indexIdentity(stat)}),cached=progressCache.get(version);
 if(cached)return structuredClone(cached);
 const db=new DatabaseSync(path,{readOnly:true,allowExtension:false});
 try{
  db.exec('BEGIN');
  if(db.prepare('SELECT value FROM info WHERE key=?').get('format')?.value!=='moment-cohort-native-state/1')fail('CAPABILITY_UNAVAILABLE','Native cohort status has an unsupported original format; preserve its original plan and journal');
  const state=parseJson(db.prepare('SELECT value FROM info WHERE key=?').get('state')?.value??'null');
  if(!state||!same(state.target,target)||state.operationId!==operationId)fail('IDENTITY_CONFLICT','Cohort status belongs to another operation');
  const charges=parseJson(db.prepare('SELECT value FROM info WHERE key=?').get('charges')?.value??'null');
  if(!charges||!['read','write','active'].every(key=>Number.isSafeInteger(charges[key])&&charges[key]>=0))fail('IDENTITY_CONFLICT','Cohort charged resource state is unavailable or invalid');
  Object.assign(state.metrics,{chargedReadBytes:charges.read,chargedWriteBytes:charges.write,chargedActiveMillis:charges.active});
  const pending=db.prepare('SELECT count(*) AS n FROM items WHERE phase<>?').get('complete').n;
  const complete=db.prepare('SELECT count(*) AS n,coalesce(sum(selection.logical_bytes),0) AS logical,coalesce(sum(selection.allocated_bytes),0) AS allocated FROM selection JOIN items USING(position) WHERE phase=?').get('complete');
  const observed=db.prepare("SELECT coalesce(sum(CASE WHEN json_extract(body,'$.observation')='unlink-returned' THEN 1 ELSE 0 END),0) AS direct,coalesce(sum(CASE WHEN json_extract(body,'$.observation')='absence-reconciled' THEN 1 ELSE 0 END),0) AS reconciled FROM items WHERE phase='complete'").get();
  state.observedRetirements=observed.direct;state.reconciledAbsences=observed.reconciled;
  const next=db.prepare('SELECT min(ordinal) AS cursor FROM selection LEFT JOIN items USING(position) WHERE phase IS NULL OR phase<>?').get('complete').cursor;
  state.confirmed=complete.n;state.cursor=next??state.files;state.remaining=state.files-state.confirmed;
  state.directories={removed:0,retained:0,uncertain:0};
  for(const row of db.prepare('SELECT phase,count(*) AS count FROM directory_outcomes GROUP BY phase').iterate())state.directories[row.phase==='intent'?'uncertain':row.phase]=row.count;
  if(state.operation==='retire'){state.logicalBytesRetired=complete.logical;state.allocatedUpperBound=complete.allocated;}
  if(pending){state.uncertain=pending;if(!['cancelled-partial','yielded'].includes(state.state))state.state='needs-recovery';state.nextAction='Inspect and reconcile the original plan; unsettled durable native intents remain.';}
  validateSurface('CaptureCohortProgress',state);
  if(same(indexIdentity(lstatSync(path,{bigint:true})),indexIdentity(stat))){if(progressCache.size>=16)progressCache.delete(progressCache.keys().next().value);progressCache.set(version,structuredClone(state));}
  return state;
 }catch(error){
  if(error.code==='ERR_SQLITE_ERROR'){
   const unavailable=new DomainError('CAPABILITY_UNAVAILABLE','Original native state is incomplete or needs SQLite recovery. Preserve its exact plan and files; this read performs no repair or new effects.','reconcile');
   unavailable.details={reason:'COHORT_NATIVE_STATE_UNAVAILABLE',operationId,target,nativeStateFile:path};throw unavailable;
  }
  throw error;
 }finally{db.close();}
}

export function readCaptureCohort(root,target,selection,retained,{maximumBytes=65536,historical=false,managedScope}={}){
 if(![4,5].includes(retained?.manifest.formatVersion))fail('CAPABILITY_UNAVAILABLE','This disposition has no indexed cohort membership');
 const selected=readCatalogueOperation(root,target,retained.manifest,selection);
 if(!selected)fail('NOT_FOUND','Selected cohort is absent from this indexed current or historical catalogue');
 if(!historical&&retained.manifest.formatVersion===5&&(!managedScope||!same(managedScope.namespace,selected.managedNamespace)))fail('FORBIDDEN','Current indexed reads require the independently qualified selected native namespace');
 const snapshot=selected.snapshot,directory=cohortDirectory(root,target);
 const base=retained.manifest.formatVersion===5?selected.managedNamespace.origin.path:captureRoots(root,target,retained.manifest)[0],controls=captureDirectory(root,target);
 if(snapshot.roots.some(row=>!within(row.path,base)||row.path===base||within(row.path,controls)||row.sourceRoot&&(!within(row.sourceRoot,base)||row.sourceRoot===base||within(row.sourceRoot,controls))))fail('IDENTITY_CONFLICT','Indexed cohort roots or counterparts are outside their actual same-target namespace');
 if(snapshot.index.path!==join(directory,cohortId(snapshot.id)+'.sqlite'))fail('IDENTITY_CONFLICT','Cohort membership index is outside its same-target private store');
 let progress;const omissions=[];
 if(!historical)try{progress=readCohortProgress(root,target,selected.operationId);}catch(error){if(error.code!=='CAPABILITY_UNAVAILABLE'||error.details?.reason!=='COHORT_NATIVE_STATE_UNAVAILABLE')throw error;omissions.push(error.message);}
 if(!historical&&!progress)omissions.push('Local native progress is unavailable; no completion or removal is inferred. Preserve the original recovery references.');
 const packet={target,snapshot,...(progress?{progress}:{}),...(!historical?{service:cohortService(root,target,selected)}:{}),members:[],omissions};
 // These independent counters can diverge after an interrupted call. Never
 // add them or treat historical headroom as permission to resume.
 if(progress?.resourceProfile&&packet.service?.dispatch){
  const {limits,digest:profileDigest}=progress.resourceProfile;
  const {chargedActiveMillis,chargedReadBytes,chargedWriteBytes}=progress.metrics;
  packet.service.accounting={profileDigest,
   nativeMillisLeft:Math.max(0,limits.maximumActiveMillis-chargedActiveMillis),
   controllerMillisLeft:Math.max(0,limits.maximumActiveMillis-packet.service.dispatch.chargedMillis),
   readBytesLeft:Math.max(0,limits.maximumReadBytes-chargedReadBytes),
   writeBytesLeft:Math.max(0,limits.maximumWriteBytes-chargedWriteBytes),reserveMillis:limits.recoveryReserveMillis};
 }
 const headerBytes=Buffer.byteLength(canonical(packet));if(headerBytes+1024>maximumBytes)fail('LIMIT_EXCEEDED','Cohort header exceeds the remaining read budget; request a larger total maximumBytes or a smaller surrounding selection');
 const page=readCohortMembers(snapshot,{cursor:selection.cursor??0,limit:selection.limit??64,maximumBytes:Math.min(16777216,maximumBytes-headerBytes)}),observations=new Map([[selected.operationId,progress??null]]);
 for(const member of page.members){
  let availability='historical-declaration',disposition;
  if(!historical){
   const currentPath=retained.manifest.formatVersion===5?managedCurrentPath(managedScope,managedMemberKey(selected,member.path)):member.path;
   let exists=false;try{const at=lstatSync(currentPath);if(!at.isFile()||at.isSymbolicLink())fail('IDENTITY_CONFLICT','Cohort member path has a newer unsupported representation');exists=true;}catch(error){if(error.code!=='ENOENT')throw error;}
   const current=cohortAvailability(root,target,retained.manifest,currentPath,observations,managedScope);
   if(retained.manifest.formatVersion===5)disposition=current;
   availability=current?.availability??(exists?'present-unverified':'unknown');
  }
  const evidence=disposition?.evidence??selected.receipt;
  packet.members.push({member,...(!historical&&retained.manifest.formatVersion===5?{currentPath:managedCurrentPath(managedScope,managedMemberKey(selected,member.path)),...(disposition?{currentDisposition:disposition}:{})}:{}),availability,...(evidence?{evidence}:{})});
  if(Buffer.byteLength(canonical(packet))>maximumBytes){packet.members.pop();break;}
 }
 if(!historical&&selected.state!=='complete')packet.omissions.push('Native work and its disposition publication may still be incomplete; consult progress before using legacy paths.');
 // The footer is part of the same byte budget. If it displaces a member,
 // resume at that member, never at the end of the underlying SQLite page.
 const cursor=selection.cursor??0;
 let next=packet.members.length?packet.members.at(-1).member.position+1:cursor;
 while(true){
  if(next<snapshot.files){
   if(!packet.members.length)fail('LIMIT_EXCEEDED','Cohort page cannot fit one member and its cursor; increase maximumBytes or reduce the surrounding selection');
   if(packet.nextCursor===undefined)packet.omissions.push('More immutable members remain in this same snapshot.');
   packet.nextCursor=next;
  }
  if(Buffer.byteLength(canonical(packet))<=maximumBytes)break;
  if(!packet.members.length)fail('LIMIT_EXCEEDED','Cohort response exceeds the remaining read budget');
  next=packet.members.pop().member.position;
 }
 return packet;
}

function cohortService(root,target,summary){
 const directory=cohortDirectory(root,target),controllerFile=join(directory,cohortId(summary.operationId)+'.controller.json'),nativeStateFile=join(directory,summary.operationId+'.native.sqlite');
 const value={observedAt:new Date().toISOString(),recovery:{controllerFile,nativeStateFile,snapshotFile:join(directory,cohortId(summary.snapshotId)+'.json')},limitations:['PID presence does not identify a process start or authorize a signal/retry. Recorded native phase and current presence are separate observations.','Staging bytes are not measured by this bounded status read; do not count them as recovered space.']};
 const presence=pid=>{try{process.kill(pid,0);return 'present-unverified';}catch(error){return error.code==='ESRCH'?'absent':'unavailable';}};
 try{
  const state=readPrivateJson(controllerFile,524288);
  if(digest(state.plan)!==summary.planDigest||state.plan?.snapshot.snapshotDigest!==summary.snapshotDigest)fail('IDENTITY_CONFLICT','Status controller differs from its original operation');
  if(Number.isSafeInteger(state.controllerPid)&&state.controllerPid>0)value.controller={pid:state.controllerPid,presence:presence(state.controllerPid)};
  if(Number.isSafeInteger(state.nativePid)&&state.nativePid>0)value.native={pid:state.nativePid,presence:presence(state.nativePid),recordedPhase:state.nativePhase??'unavailable'};
  if(state.dispatch&&['attempts','observedStarts','chargedMillis'].every(key=>Number.isSafeInteger(state.dispatch[key])&&state.dispatch[key]>=0))value.dispatch={attempts:state.dispatch.attempts,observedStarts:state.dispatch.observedStarts,chargedMillis:state.dispatch.chargedMillis};
  if(existsSync(nativeStateFile)){
   const stat=lstatSync(nativeStateFile);if(!stat.isFile()||stat.isSymbolicLink()||stat.uid!==process.getuid()||stat.mode&0o077||stat.nlink!==1||stat.size>1073741824)fail('IDENTITY_CONFLICT','Status native state ownership or size differs');
   const db=new DatabaseSync(nativeStateFile,{readOnly:true,allowExtension:false});
   try{value.staging={unsettledMembers:db.prepare("SELECT count(*) AS n FROM items WHERE phase<>'complete'").get().n,wholeScopes:db.prepare("SELECT count(*) AS n FROM roots WHERE phase IN ('preparing','quarantined','closing')").get().n,measuredBytes:'unknown'};}finally{db.close();}
  }
 }catch(error){value.limitations.push('Original local process/staging status is unavailable: '+(error.code??'CAPABILITY_UNAVAILABLE')+'. Preserve the referenced original recovery files.');}
 return value;
}

/** Current availability is an indexed overlay, never a rewrite of an old
 * manifest/page or an inference that a missing path was actually unlinked.
 */
export function cohortAvailability(root,target,manifest,path,observations=new Map(),managedScope){
 const scope=managedScope??manifest,key=manifest.formatVersion===5?managedLogicalPath(scope.namespace.path,managedCaptureLocation(scope),path):path;
 const mapped=readCatalogueMember(root,target,manifest,key);if(!mapped)return;
 const {summary,position}=mapped,directory=cohortDirectory(root,target);
 if(!observations.has(summary.operationId)){try{observations.set(summary.operationId,readCohortProgress(root,target,summary.operationId));}catch(error){if(error.code!=='CAPABILITY_UNAVAILABLE'||error.details?.reason!=='COHORT_NATIVE_STATE_UNAVAILABLE')throw error;observations.set(summary.operationId,null);}}
 const state=observations.get(summary.operationId);let completed=false;
 if(state){
  if(state.planDigest!==summary.planDigest||state.snapshotDigest!==summary.snapshotDigest)fail('IDENTITY_CONFLICT','Current native availability belongs to another original operation or snapshot');
  if(state.state==='effects-complete'&&state.confirmed===state.files&&!state.remaining&&!state.uncertain)completed=true;
  else{const db=new DatabaseSync(join(directory,cohortId(summary.operationId)+'.native.sqlite'),{readOnly:true,allowExtension:false});try{completed=db.prepare('SELECT phase FROM items WHERE position=?').get(position)?.phase==='complete';}finally{db.close();}}
 }
 let present=false;try{const at=lstatSync(path);if(!at.isFile()||at.isSymbolicLink())fail('IDENTITY_CONFLICT','Indexed member has a newer unsupported representation');present=true;}catch(error){if(error.code!=='ENOENT')throw error;}
 const member=withCohortIndex(summary.snapshot,db=>parseJson(db.prepare('SELECT body FROM members WHERE position=?').get(position).body));
 if(managedMemberKey(summary,member.path)!==key)fail('IDENTITY_CONFLICT','Indexed current availability points to another immutable member path');
 return {operationId:summary.operationId,snapshotDigest:summary.snapshotDigest,state:summary.state,availability:completed&&summary.operation==='retire'?(present?'unexpectedly-present':member.guarantee==='exact'?'materialization-required':'intentionally-retired'):present?'present-unverified':'unknown',...(summary.receipt?{evidence:summary.receipt}:{})};
}

/** One synchronous bounded projection over a verified immutable index. */
export function withCohortIndex(snapshot,read){
 const path=resolve(snapshot.index.path),parent=resolve(path,'..');capturePath(parent,path.slice(parent.length+1));
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);let db;
 try{
  const before=fstatSync(fd,{bigint:true});if(!same(indexIdentity(before),snapshot.index.identity)||before.uid!==BigInt(process.getuid())||!before.isFile()||(before.mode&0o222n)!==0n||before.nlink!==1n)fail('IDENTITY_CONFLICT','Cohort index identity or immutable ownership differs');
  const verificationKey=canonical({identity:snapshot.index.identity,digest:snapshot.index.digest});
  if(!verifiedIndexes.has(verificationKey)){const hash=createHash('sha256'),buffer=Buffer.alloc(1048576);let position=0,n;while((n=readSync(fd,buffer,0,buffer.length,position))){hash.update(buffer.subarray(0,n));position+=n;}if('sha256:'+hash.digest('hex')!==snapshot.index.digest)fail('IDENTITY_CONFLICT','Cohort index bytes differ');if(verifiedIndexes.size>=8)verifiedIndexes.delete(verifiedIndexes.keys().next().value);verifiedIndexes.set(verificationKey,true);}
  db=new DatabaseSync(path,{readOnly:true,enableForeignKeyConstraints:true,allowExtension:false});
  if(!same(indexIdentity(lstatSync(path,{bigint:true})),snapshot.index.identity)||db.prepare('SELECT value FROM info WHERE key=?').get('format')?.value!=='moment-cohort-index/1')fail('IDENTITY_CONFLICT','Cohort index format or selected path differs');
  const summary=parseJson(db.prepare('SELECT value FROM info WHERE key=?').get('summary')?.value??'null');
  if(!summary||Object.keys(summary).some(key=>!['coverage','limitations'].includes(key)&&!same(summary[key],snapshot[key]))||summary.coverage==='partial'&&snapshot.coverage!=='partial'||!same(snapshot.limitations.slice(0,summary.limitations.length),summary.limitations))fail('IDENTITY_CONFLICT','Cohort index header differs from its immutable snapshot or would discard a refusal');
  const totals=db.prepare('SELECT count(*) AS files,min(position) AS first,max(position) AS last FROM members').get();
  if(totals.files!==snapshot.files||totals.files>0&&(totals.first!==0||totals.last!==totals.files-1))fail('IDENTITY_CONFLICT','Cohort index has missing, extra or noncontiguous members');
  const result=read(db);if(result&&typeof result.then==='function')fail('INVALID_ARGUMENT','Cohort index projection must finish synchronously');
  if(!same(indexIdentity(fstatSync(fd,{bigint:true})),snapshot.index.identity)||!same(indexIdentity(lstatSync(path,{bigint:true})),snapshot.index.identity))fail('IDENTITY_CONFLICT','Cohort index changed during page read');
  return result;
 }finally{db?.close();closeSync(fd);}
}

/** A bounded page never reconstructs the whole membership union in memory. */
export function readCohortMembers(snapshot,{cursor=0,limit=64,maximumBytes=65536}={}){
 if(!Number.isSafeInteger(cursor)||cursor<0||!Number.isSafeInteger(limit)||limit<1||limit>4096||!Number.isSafeInteger(maximumBytes)||maximumBytes<1024||maximumBytes>16777216)fail('LIMIT_EXCEEDED','Cohort page bounds are invalid');
 return withCohortIndex(snapshot,db=>{
  const members=[];let bytes=0;
  for(const row of db.prepare('SELECT position,body FROM members WHERE position>=? ORDER BY position LIMIT ?').iterate(cursor,limit)){
   const cost=Buffer.byteLength(row.body);if(cost>16384)fail('IDENTITY_CONFLICT','Cohort row exceeds its qualified representation');if(bytes+cost>maximumBytes)break;
   const member=parseJson(row.body),selected=snapshot.roots.find(root=>root.id===member.rootId);
   if(member.position!==row.position||!selected||resolve(member.path)!==member.path||member.path.includes('\\')||member.path.includes('\0')||member.path===selected.path||!within(member.path,selected.path)||member.id!==selected.id+':'+member.path.slice(selected.path.length+1)||member.guarantee!==selected.guarantee||member.guarantee==='exact'&&member.source?.path!==join(selected.sourceRoot??'',member.path.slice(selected.path.length+1)))fail('IDENTITY_CONFLICT','Cohort row cursor, root, identity or preservation sort differs');
   members.push(member);bytes+=cost;
  }
  const next=members.length?members.at(-1).position+1:cursor;
  return {members,...(next<snapshot.files?{nextCursor:next}:{}),bytes,omissions:next<snapshot.files?['Additional immutable members remain; continue with the returned cursor.']:[]};
 });
}
