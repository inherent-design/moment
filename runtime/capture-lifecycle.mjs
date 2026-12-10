import {existsSync,statfsSync,unlinkSync,lstatSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import * as core from './semantic-core.mjs';
import {canonical,digest,bytesDigest,fail} from './json.mjs';
import {validateSurface,validateBoundary,catalog} from './bindings.mjs';
import {publishPrivate,replacePrivate,readPrivateJson,readPrivateBytes} from './private-files.mjs';
import {captureDirectory,captureLock,settleCaptureLock,readCaptureHead,payloadPath,captureRoots,captureNamespaceRule,retainedCapture,captureFrontier,captureTreeDigest,validateCaptureManifest,publishCapture,selectCaptureRuns} from './captures.mjs';
import {currentCaptureFiles,scopedCaptureDescription,captureContext,nativeCapture,capturePhysicalSelection} from './capture-maintenance.mjs';
import {reviewCaptureRetention} from './capture-retention.mjs';
import {captureWorlds,taskWorldFor} from './capture-worlds.mjs';

const held=new Map(),running=new Set(),same=(a,b)=>canonical(a)===canonical(b),inScope=(scope,target)=>scope.some(value=>same(value,target));
const support=(retained,frontier)=>digest(retained.manifest.formatVersion>=2?{manifest:retained.support,pages:frontier.basis}:retained.support);
const reviewInput=request=>({target:request.target,manifestDigest:request.manifestDigest,policyFile:request.policyFile,custodyFile:request.custodyFile,payloadIds:request.selections.map(item=>item.targetId),maximumBytes:65536});
const protectedFrontier=(root,target,entries,custody,manifest)=>[...entries.filter(value=>core.captureProtection(value)&&!taskWorldFor(manifest,value)).map(value=>payloadPath(root,target,value.path,manifest)),...custody.exclusions.map(path=>payloadPath(root,target,path,manifest))];
function originalAliasGuard(root,target,manifest,entries,required,items){
 const identity=stat=>canonical([String(stat.dev),String(stat.ino)]),selected=new Set(items.map(item=>item.targetId)),protectedIds=new Set();
 for(const payload of entries){
  if(!required?.has(payload.id)||selected.has(payload.id))continue;
  const paths=[payload.path,...(['packed','referenced'].includes(payload.availability.kind)?[payload.availability.path]:[])].filter(Boolean);
  for(const path of paths){try{const stat=lstatSync(payloadPath(root,target,path,manifest),{bigint:true});if(stat.isSymbolicLink())fail('IDENTITY_CONFLICT','Required original support is symbolic');protectedIds.add(identity(stat));}catch(error){if(error.code!=='ENOENT')throw error;}}
 }
 for(const row of items){
  if(protectedIds.has(canonical([row.before.dev,row.before.ino])))fail('FORBIDDEN','Lifecycle target aliases independently required original support');
  let parent=dirname(row.target);const roots=captureRoots(root,target,manifest);
  while(roots.some(root=>parent===root||parent.startsWith(root+'/'))){try{if(protectedIds.has(identity(lstatSync(parent,{bigint:true}))))fail('FORBIDDEN','Lifecycle parent aliases required original support');}catch(error){if(error.code!=='ENOENT')throw error;}const next=dirname(parent);if(next===parent)break;parent=next;}
 }
}
function filesFor(request){
 const files=currentCaptureFiles(request.policyFile,request.custodyFile),{policy,custody}=files;
 if(!inScope(policy.scope,request.target)||!inScope(custody.scope,request.target)||!core.textContains(policy.effects??['exact-share'],request.operation))fail('FORBIDDEN','Operator policy/custody does not admit the selected lifecycle effect');
 if(custody.consumers?.complete!==true)fail('FORBIDDEN','Lifecycle effects require a complete consumer frontier');
 return files;
}
async function basis(root,request,domain){
 const files=filesFor(request),description=await scopedCaptureDescription(domain,request.target),context=await captureContext(domain,request.target,true),incident=await domain('incident.get',{contextId:request.target.contextId,incidentId:request.target.incidentId}),retained=await retainedCapture(root,request.target,domain);
 if(!retained||retained.head.digest!==request.manifestDigest)fail('REVISION_CONFLICT','Lifecycle disposition changed or is unavailable','refresh');
 const frontier=await captureFrontier(retained.manifest,domain);
 const selectedIds=request.selections.map(selection=>selection.targetId),groups=frontier.payloads.filter(payload=>selectedIds.includes(payload.id)).map(payload=>payload.parentTree).filter(Boolean),readers=files.custody.consumers.readers.filter(reader=>reader.payloadIds.some(id=>selectedIds.includes(id)||groups.includes(id)));
 if(readers.some(reader=>!reader.released||reader.representation!=='disposition'))fail('FORBIDDEN','Selected lifecycle consumers must be released and disposition-aware');
 if(!Number.isSafeInteger(context.authorityRevision)||context.authorityRevision<0)fail('CAPABILITY_UNAVAILABLE','Running host cannot supply the capture authority epoch');
 return {...files,description,context,incident,retained,frontier,readers,admission:{kind:'scoped',authorityRevision:context.authorityRevision,principalId:description.principalId,incidentRevision:incident.revision,incidentDigest:incident.digest,supportDigest:support(retained,frontier)}};
}
async function asserted(domain,target,ref){
 if(ref.systemId!==target.systemId)fail('FORBIDDEN','Lifecycle evidence must be accessible in the selected system');
 const result=await domain('graph.query',{contextId:ref.contextId,selector:{ids:[ref.id],assertionStatus:'asserted'},limit:1}),item=result.items.find(item=>same(item.record.ref,ref));
 if(!item)fail('NOT_FOUND','Required lifecycle evidence is unavailable');return item;
}
async function readerEvidence(domain,target,policy,custody,readers,retained){
 const namespace=retained?.manifest.formatVersion>=3?captureNamespaceRule(policy,retained.manifest,retained.head.digest):undefined;
 if(retained?.manifest.formatVersion>=3&&!namespace)fail('FORBIDDEN','Materialization requires explicit namespace admission');
 const seen=new Set();let bytes=0;
 for(const evidence of [policy.authority,custody.evidence,...readers.map(reader=>reader.evidence),...(namespace?[namespace.evidence,retained.manifest.namespace.evidence]:[])]){
  if(!evidence.method.trim()||!evidence.sources.length||evidence.sources.length>64)fail('FORBIDDEN','Lifecycle authority and reader custody require bounded attributable evidence');
  for(const ref of evidence.sources){const key=canonical(ref);if(seen.has(key))continue;if(seen.size>=64)fail('LIMIT_EXCEEDED','Lifecycle evidence exceeds 64 distinct references');seen.add(key);bytes+=Buffer.byteLength(canonical(await asserted(domain,target,ref)));if(bytes>262144)fail('LIMIT_EXCEEDED','Lifecycle evidence exceeds 262144 bytes');}
 }
}
async function recoveryEvidence(domain,target,payload){
 const reference=payload.availability;
 if(reference.verifiedEvidence.length<1||reference.verifiedEvidence.length>64)fail('LIMIT_EXCEEDED','Recovery evidence needs a bounded native result');
 for(const ref of reference.verifiedEvidence){
  const item=await asserted(domain,target,ref),record=item.record.value,schema={name:'local.capture-effect',version:'1',digest:digest(catalog.surfaceSchemas.CaptureLifecycleReceipt)};
  if(record.kind!=='atom'||!same(record.schema,schema))fail('IDENTITY_CONFLICT','Recovery evidence is not a supported native lifecycle result');
  validateSurface('CaptureLifecycleReceipt',record.value);
  const effect=record.value.effects.find(effect=>effect.id===payload.id);
  if(record.value.planDigest!==reference.operationDigest||!same(record.value.target,target)||!effect?.rawAbsenceObserved||effect.guarantee!=='exact'||!effect.proof||!semanticFile(effect.proof.restored,reference.before))fail('IDENTITY_CONFLICT','Restoration evidence names another operation or payload');
 }
}
const semanticFile=(a,b)=>['dev','size','sha256','mode','uid','gid','flags','attrs','birth','mtime_ns'].every(key=>same(a[key],b[key]));
function validateState(state,plan,identity,journalPath){
 if(!state||state.formatVersion!==2||!same(state.plan,plan)||!state.steps||Object.keys(state).some(key=>!['formatVersion','plan','steps','effectRecordId','freeBefore','freeAfter','finishedAt','effects','schemaPresent','publication','result','recoveryAdmissions','authorityBasis','originalDisposition'].includes(key))||Object.keys(state.steps).some(key=>!['schema','record'].includes(key)))fail('UNSUPPORTED_VERSION','Lifecycle controller state is unsupported or names another plan; preserve it');
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(state.effectRecordId))fail('IDENTITY_CONFLICT','Lifecycle effect record identity is invalid');
 if(state.schemaPresent!==undefined&&state.schemaPresent!==true||state.schemaPresent&&state.steps.schema)fail('IDENTITY_CONFLICT','Lifecycle schema presence and owned receipt disagree');
 if(state.authorityBasis){
  if(!Array.isArray(state.authorityBasis)||state.authorityBasis.length>8)fail('LIMIT_EXCEEDED','Retained lifecycle authority exceeds its bound');
  for(const item of state.authorityBasis)for(const [name,expected]of [['policyBytes',item.policyDigest],['custodyBytes',item.custodyDigest]]){if(typeof item[name]!=='string')fail('IDENTITY_CONFLICT','Retained authority bytes are missing');const bytes=Buffer.from(item[name],'base64');if(bytes.toString('base64')!==item[name]||bytesDigest(bytes)!==expected)fail('IDENTITY_CONFLICT','Retained authority bytes differ from their observed identity');}
 }
 if(state.effects&&!same(state.effects,nativeEffects(plan,identity,journalPath)))fail('IDENTITY_CONFLICT','Controller effects differ from their retained native observations');
 if(state.result){
  validateSurface('CaptureLifecycleReceipt',state.result);
  if(state.result.state!=='complete'||state.result.planDigest!==identity||!same(state.result.target,plan.target)||state.result.journalPath!==journalPath||!state.publication||state.result.publication?.digest!==digest(state.publication.manifest)||state.result.effects.length!==plan.items.length||!state.result.effects.every((effect,index)=>effect.id===plan.items[index].targetId))fail('IDENTITY_CONFLICT','Completed lifecycle receipt differs from its exact request');
 }
}
function proofFor(row,message){
 if(!message?.proof)return false;
 validateSurface('CaptureRestorationProof',message.proof);
 return same(message.proof.source,row.source_before)&&semanticFile(message.proof.restored,row.before)&&![row.before.ino,row.source_before.ino].includes(message.proof.restored.ino);
}
function nativeEffects(plan,identity,journalPath){
 const journal=readPrivateJson(journalPath,524288);
 if(journal.formatVersion!==2||journal.planDigest!==identity||!journal.items||Object.keys(journal).sort().join(',')!=='formatVersion,items,planDigest'||Object.keys(journal.items).length!==plan.items.length)fail('OUTCOME_UNKNOWN','Native lifecycle evidence is incomplete or unsupported; preserve its exact journal','reconcile');
 return plan.items.map((row,index)=>{
  const item=journal.items[String(index)],stem='.moment-lifecycle-'+identity.slice(7,27)+'-'+index,at=row.target.slice(0,row.target.lastIndexOf('/')+1);
  if(!item||item.phase!=='complete'||item.stage!==at+stem+'.restore'||item.quarantine!==at+stem+'.original'||Object.keys(item).some(key=>!['phase','stage','quarantine','proof','quarantined','after','rawAbsenceObserved'].includes(key)))fail('OUTCOME_UNKNOWN','Native lifecycle item is unsettled or names another path','reconcile');
  if(row.guarantee==='exact'&&!proofFor(row,item)||row.guarantee==='meaning'&&item.proof!==null)fail('IDENTITY_CONFLICT','Retained native restoration proof differs');
  if(plan.operation==='retire'&&(item.rawAbsenceObserved!==true||item.after!==undefined)||plan.operation==='materialize'&&(!item.after||item.rawAbsenceObserved!==undefined||!semanticFile(item.after,item.proof.restored)||item.after.ino!==item.proof.restored.ino))fail('IDENTITY_CONFLICT','Native lifecycle final observation differs from the selected effect');
  return {id:row.targetId,guarantee:row.guarantee,proof:item.proof,...(item.rawAbsenceObserved?{rawAbsenceObserved:true}:{}),...(item.after?{after:item.after}:{})};
 });
}

/** Payloads are only read here; native restoration is exercised again before raw loss. */
export async function planCaptureLifecycle(root,request,domain,backend=nativeCapture){
 validateSurface('CaptureLifecycleRequest',request);request=structuredClone(request);
 const selected=await basis(root,request,domain),{policy,custody,context,retained,frontier}=selected,entries=frontier.payloads;
 if(!core.captureTargets(request.selections.map(item=>item.targetId),policy.maximumFiles))fail('LIMIT_EXCEEDED','Select bounded distinct lifecycle targets');
 if(request.operation==='materialize')await readerEvidence(domain,request.target,policy,custody,selected.readers,retained);
 let originalRequired;
 const review=request.operation==='retire'?await reviewCaptureRetention(root,reviewInput(request),domain,{onAnalysis:analysis=>{originalRequired=analysis.originalRequired;}}):undefined;
 if(review?.omittedPayloadIds.length)fail('LIMIT_EXCEEDED','Lifecycle review is partial; reduce the selected batch');
 const roots=captureRoots(root,request.target,retained.manifest),protectedPaths=protectedFrontier(root,request.target,entries,custody,retained.manifest),items=[],deferred=[];
 let bytes=0;
 for(const selection of request.selections){
  const target=entries.find(item=>item.id===selection.targetId),reject=reason=>deferred.push({id:selection.targetId,reason});
  if(!target)fail('NOT_FOUND','Selected lifecycle payload is unavailable');
  const world=taskWorldFor(retained.manifest,target);
  if(target.kind==='tree'||core.captureLifecycleProtection(target,!!world)||!core.textContains(policy.kinds,target.kind)){reject('Protected, pinned or unsupported payload class');continue;}
  if(originalRequired?.has(target.id)){reject('Original or protected support retains this payload');continue;}
  const targetPath=payloadPath(root,request.target,target.path,retained.manifest),decision=review?.items.find(item=>item.id===target.id);
  const reference=target.availability.kind==='referenced'?target.availability:undefined;
  const guarantee=request.operation==='materialize'?'exact':decision.guarantee;
  if(world&&(request.operation!=='retire'||guarantee!=='meaning')){reject('Task-world admission supports explicit meaning retirement only; exact world staging is not qualified');continue;}
  if(request.operation==='retire'&&!['CaptureRetentionDeferRecovery','CaptureRetentionCandidateExact','CaptureRetentionCandidateMeaning'].includes(decision.decision)){reject(decision.decision);continue;}
  if(!['exact','meaning'].includes(guarantee)){reject('Reconstruction is not a qualified restoration protocol');continue;}
  if(request.operation==='materialize'&&!reference){reject('No admitted exact recovery reference');continue;}
  if(!core.captureCapacity(items.length+1,policy.maximumFiles,bytes+target.bytes,policy.maximumBytes)){reject('Operation byte budget');continue;}
  const sourceId=request.operation==='materialize'?reference.sourceId:selection.sourceId,source=sourceId?entries.find(item=>item.id===sourceId):undefined;
  if(guarantee==='meaning'&&selection.sourceId!==undefined)fail('INVALID_ARGUMENT','Meaning preservation does not select an exact recovery source');
  if(request.operation==='materialize'&&selection.sourceId&&selection.sourceId!==reference.sourceId)fail('IDENTITY_CONFLICT','Materialization source differs from the admitted reference');
  if(guarantee==='exact'&&(!source||request.selections.some(item=>item.targetId===source.id)||core.captureProtection(source)||core.captureProtectedPath(source.path)||!['present','exact-shared'].includes(source.availability.kind))){reject('Exact recovery needs an independent eligible retained source');continue;}
  if(request.operation==='retire'&&!['present','exact-shared'].includes(target.availability.kind)){reject('Original local representation is not present');continue;}
  const dependencies=core.captureDependencies([target.id],entries).filter(id=>id!==target.id);
  if(request.operation==='retire'&&dependencies.some(id=>request.selections.some(item=>item.targetId===id))){reject('Joint dependency retirement requires a separately qualified ordering');continue;}
  try{
   const paths=request.operation==='materialize'?[payloadPath(root,request.target,source.path,retained.manifest)]:[targetPath,...(source?[payloadPath(root,request.target,source.path,retained.manifest)]:[])];
   if(request.operation==='materialize'){
    if(existsSync(targetPath))fail('IDENTITY_CONFLICT','Materialization destination exists; preserve it');
    await recoveryEvidence(domain,request.target,target);
   }
   const worlds=captureWorlds(root,request.target,retained.manifest,entries,policy,[target.id]);
   const observations=await backend('inspect',{paths,roots,protectedPaths,maximumBytes:policy.maximumBytes,...(worlds.length?{worlds}:{})},{timeoutMillis:policy.nativeTimeoutMillis??30000}),before=request.operation==='materialize'?reference.before:observations[0],source_before=source?observations[request.operation==='materialize'?0:1]:undefined;
   if(request.operation==='retire'&&source_before&&(source_before.dev!==before.dev||source_before.ino===before.ino))fail('IDENTITY_CONFLICT','An independent same-volume recovery source is required');
   if(core.captureObservedPair(source??target,target,source_before??before,before)!=='CapturePairReady')fail('IDENTITY_CONFLICT','Lifecycle bytes or qualified preservation metadata differ');
   items.push({target:targetPath,targetId:target.id,before,guarantee,...(source?{source:payloadPath(root,request.target,source.path,retained.manifest),sourceId:source.id,source_before}:{})});bytes+=target.bytes;
  }catch(error){if(error.code==='OUTCOME_UNKNOWN')throw error;reject(error.message);}
 }
 if(request.operation==='retire'){
  // Native deferrals shrink the admitted set. Those files still keep their
  // dependencies, even when the original semantic proposal selected them.
  let changed=true;
  while(changed&&items.length){
   changed=false;const admitted={...request,selections:items.map(row=>({targetId:row.targetId}))},checked=await reviewCaptureRetention(root,reviewInput(admitted),domain);
   if(checked.omittedPayloadIds.length)fail('LIMIT_EXCEEDED','Admitted lifecycle review is partial');
   for(let index=items.length-1;index>=0;index--){const row=items[index],decision=checked.items.find(item=>item.id===row.targetId)?.decision,expected=row.guarantee==='exact'?'CaptureRetentionDeferRecovery':'CaptureRetentionCandidateMeaning';if(decision!==expected){deferred.push({id:row.targetId,reason:decision??'Omitted admitted-set review'});items.splice(index,1);changed=true;}}
  }
 }
 const plan={formatVersion:2,id:request.id,operation:request.operation,target:request.target,contextRevision:context.revision,admission:selected.admission,manifestDigest:retained.head.digest,policyFile:resolve(request.policyFile),policyDigest:selected.policyDigest,custodyFile:resolve(request.custodyFile),custodyDigest:selected.custodyDigest,roots,items,protectedPaths,deferred,retainedRunIds:selectCaptureRuns([retained.manifest]),allocatedUpperBound:core.captureSum(items.map(item=>item.before.allocated)),request,limitations:['Selected bounded frontier and cooperative consumer custody; no universal reverse-reference or OS isolation claim.','Exact preservation covers bytes and qualified metadata, not inode/ctime or power-loss recovery.','Meaning preservation intentionally loses raw replay under explicit operator policy.','Logical removal and allocated upper bounds are not exclusive APFS reclamation.']};
 validateSurface('CaptureLifecyclePlan',plan);
 if(items.length)capturePhysicalSelection(items);
 originalAliasGuard(root,request.target,retained.manifest,entries,originalRequired,items);
 if(Buffer.byteLength(canonical(plan))>450000)fail('LIMIT_EXCEEDED','Lifecycle plan exceeds the bounded native envelope; reduce the selected batch');
 if(items.length){const forecast=successor(retained,frontier,plan,{systemId:request.target.systemId,contextId:request.target.contextId,id:randomUUID()});validateCaptureManifest(forecast.manifest);await captureFrontier(forecast.manifest,domain,forecast.membershipPages);if(forecast.membershipPages.length>16||Buffer.byteLength(canonical(forecast))>500000)fail('LIMIT_EXCEEDED','Successor availability exceeds a bounded publication; reduce the selected lifecycle batch');}
 return plan;
}

/** Current authority may resume an unchanged physical transaction, never bless new paths. */
export async function planCaptureRecovery(root,input,domain){
 validateSurface('CaptureRecoveryRequest',input);input=structuredClone(input);
 const plan=input.originalPlan,identity=digest(plan),dir=captureDirectory(root,plan.target),state=readPrivateJson(join(dir,'lifecycle-'+identity.slice(7)+'.controller.json'),2097152);
 validateState(state,plan,identity,join(dir,'lifecycle-'+identity.slice(7)+'.journal.json'));
 if(state.result?.state==='complete')fail('INVALID_ARGUMENT','Lifecycle is already complete; read or reconcile its exact original receipt');
 const current=await basis(root,{...plan.request,policyFile:input.policyFile,custodyFile:input.custodyFile},domain);
 if(!core.textContains(current.policy.effects??[],'recover'))fail('FORBIDDEN','Fresh operator policy does not admit recovery');
 const journalPath=join(dir,'lifecycle-'+identity.slice(7)+'.journal.json');
 const recovery={formatVersion:1,id:input.id,planDigest:identity,target:plan.target,manifestDigest:plan.manifestDigest,admission:current.admission,policyFile:resolve(input.policyFile),policyDigest:current.policyDigest,custodyFile:resolve(input.custodyFile),custodyDigest:current.custodyDigest,...(existsSync(journalPath)?{nativeJournalDigest:bytesDigest(readPrivateBytes(journalPath))}:{})};
 const result={formatVersion:3,originalPlan:plan,recovery};validateSurface('CaptureRecoveryPlan',result);return result;
}

function successor(retained,frontier,plan,evidenceRef,identities){
 const manifest=structuredClone(retained.manifest),changed=new Map(plan.items.map(item=>[item.targetId,item]));
 manifest.formatVersion=manifest.formatVersion>=3?manifest.formatVersion:2;manifest.id=identities?.id??randomUUID();manifest.generation=core.counterNext(manifest.generation);manifest.previousDigest=retained.head.digest;
 if(manifest.formatVersion>=3)manifest.history={record:retained.head.record,digest:retained.head.digest,generation:retained.manifest.generation,limitations:['Prior availability is historical; its original paths are not a current presence or restoration observation.']};
 const update=payload=>{
  const row=changed.get(payload.id);if(!row)return payload;
  if(plan.operation==='materialize')return {...payload,availability:{kind:'present'}};
  if(row.guarantee==='meaning')return {...payload,availability:{kind:'intentionally-retired',reason:'Operator-admitted meaning preservation; raw replay intentionally retired.',dispositionEvidence:[evidenceRef]}};
  const source=frontier.payloads.find(value=>value.id===row.sourceId);
  return {...payload,availability:{kind:'referenced',sourceId:row.sourceId,path:source.path,operationDigest:digest(plan),verifiedEvidence:[evidenceRef],before:row.before}};
 };
 const pages=[];
 manifest.payloads=manifest.payloads.map(payload=>{
  if(payload.kind!=='tree')return update(payload);
  const members=frontier.pages.filter(page=>page.treeId===payload.id);payload.membership.pages=payload.membership.pages.map(descriptor=>{
   const old=members.find(value=>value.descriptor.index===descriptor.index),updated=old.page.members.map(update);if(same(updated,old.page.members))return descriptor;
   const id=identities?.payloads.find(item=>item.id===payload.id)?.membership?.pages.find(item=>item.index===descriptor.index)?.record.id??randomUUID(),page={...old.page,members:updated};pages.push({id,page});return {...descriptor,digest:digest(page),record:{...descriptor.record,id}};
  });payload.digest=captureTreeDigest(payload);return payload;
 });
 for(const claim of manifest.claims){if(plan.operation==='retire'&&claim.payloadIds.some(id=>changed.has(id)||frontier.payloads.some(payload=>payload.parentTree===id&&changed.has(payload.id))))claim.limitations=[...new Set([...claim.limitations,'Historical claim retained; current raw availability is described by this generation.'])];}
 manifest.evidence={sources:[retained.head.record,evidenceRef],method:'Native lifecycle effects and additive availability readback; no source history rewritten.',artifactDigests:[digest(plan)]};return {manifest,membershipPages:pages};
}

/** Parent custody remains held across effects, evidence admission and disposition publication. */
export async function applyCaptureLifecycle(root,plan,domain,options={}){
 validateSurface('CaptureLifecyclePlan',plan);plan=structuredClone(plan);const key=resolve(root)+':'+digest(plan);
 if(running.has(key))fail('IDENTITY_CONFLICT','This exact lifecycle controller is still running; wait for its outcome before reconciliation');
 running.add(key);try{return await applyLifecycle(root,plan,domain,options);}finally{running.delete(key);}
}
async function applyLifecycle(root,plan,domain,{backend=nativeCapture,reconcile=false,recovery}={}){
 validateSurface('CaptureLifecyclePlan',plan);validateSurface('CaptureLifecycleRequest',plan.request);plan=structuredClone(plan);
 if(plan.id!==plan.request.id||plan.operation!==plan.request.operation||!same(plan.target,plan.request.target)||plan.manifestDigest!==plan.request.manifestDigest||resolve(plan.request.policyFile)!==plan.policyFile||resolve(plan.request.custodyFile)!==plan.custodyFile)fail('IDENTITY_CONFLICT','Lifecycle plan differs from its retained request');
 const identity=digest(plan),key=resolve(root)+':'+identity,dir=captureDirectory(root,plan.target,{create:true}),statePath=join(dir,'lifecycle-'+identity.slice(7)+'.controller.json'),journalPath=join(dir,'lifecycle-'+identity.slice(7)+'.journal.json');
 await domain('incident.get',{contextId:plan.target.contextId,incidentId:plan.target.incidentId});
 const state=existsSync(statePath)?readPrivateJson(statePath,2097152):{formatVersion:2,plan,steps:{},effectRecordId:randomUUID()};
 validateState(state,plan,identity,journalPath);
 if(recovery){validateSurface('CaptureRecoveryAdmission',recovery);recovery=structuredClone(recovery);if(!reconcile||recovery.planDigest!==identity||!same(recovery.target,plan.target)||recovery.manifestDigest!==plan.manifestDigest)fail('IDENTITY_CONFLICT','Fresh recovery admission names another exact transaction');}
 for(const previous of state.recoveryAdmissions??[]){validateSurface('CaptureRecoveryAdmission',previous);if(previous.planDigest!==identity||!same(previous.target,plan.target)||previous.manifestDigest!==plan.manifestDigest)fail('IDENTITY_CONFLICT','Retained recovery admission names another transaction');}
 recovery??=state.recoveryAdmissions?.at(-1);
 const authority=recovery??plan,authorizationRequest={...plan.request,policyFile:authority.policyFile,custodyFile:authority.custodyFile};
 const pendingPath=join(dir,'lifecycle-pending.json'),pending={formatVersion:1,planDigest:identity};
 const clearPending=(strict=true)=>{if(existsSync(pendingPath)){if(!same(readPrivateJson(pendingPath,8192),pending)){if(strict)fail('IDENTITY_CONFLICT','A different lifecycle owns the pending availability marker');return;}unlinkSync(pendingPath);}};
 if(state.result?.state==='complete'){clearPending(false);if(held.has(key)){held.get(key)();held.delete(key);}else if(reconcile)settleCaptureLock(root,plan.target,identity);return state.result;}
 if(!core.captureTargets(plan.items.map(item=>item.targetId),64)||!plan.items.every(item=>plan.request.selections.some(selection=>selection.targetId===item.targetId)))fail('INVALID_ARGUMENT','Lifecycle plan has no bounded eligible selection');
 capturePhysicalSelection(plan.items);
 if(held.has(key)&&!reconcile)fail('IDENTITY_CONFLICT','Interrupted lifecycle custody requires exact reconciliation');
 const release=held.get(key)??captureLock(root,plan.target,{operationDigest:identity,reconcile});held.set(key,release);
 const operativeRequest={...authorizationRequest,selections:plan.items.map(row=>({targetId:row.targetId,...(row.sourceId?{sourceId:row.sourceId}:{})}))};
 const save=()=>{const bytes=canonical(state)+'\n';if(Buffer.byteLength(bytes)>2097152)fail('LIMIT_EXCEEDED','Lifecycle controller recovery exceeds 2 MiB');replacePrivate(statePath,bytes);},free=()=>{const value=statfsSync(root);return value.bavail*value.bsize;};
 if(state.freeBefore===undefined)state.freeBefore=free();save();
 if(existsSync(pendingPath)){if(!same(readPrivateJson(pendingPath,8192),pending))fail('IDENTITY_CONFLICT','Another lifecycle has unresolved availability');}else publishPrivate(pendingPath,canonical(pending)+'\n');
 async function check(index,message,attempt=0){
  const now=await basis(root,operativeRequest,domain),{policy,custody,frontier,retained}=now;
  if(!same(now.admission,authority.admission)||now.context.state!=='open'||now.policyDigest!==authority.policyDigest||now.custodyDigest!==authority.custodyDigest)fail('REVISION_CONFLICT','Lifecycle authority, selected incident/support or custody changed','refresh');
  if(recovery&&!core.textContains(policy.effects??[],'recover'))fail('FORBIDDEN','Current operator policy no longer admits recovery');
  if(!same(plan.roots,captureRoots(root,plan.target,retained.manifest))||!same(plan.protectedPaths,protectedFrontier(root,plan.target,frontier.payloads,custody,retained.manifest)))fail('FORBIDDEN','Lifecycle protected frontier differs');
  if(!core.captureCapacity(plan.items.length,policy.maximumFiles,core.captureSum(plan.items.map(item=>item.before.size)),policy.maximumBytes))fail('LIMIT_EXCEEDED','Lifecycle plan exceeds current resource ceilings');
  if(plan.operation==='materialize')await readerEvidence(domain,plan.target,policy,custody,now.readers,retained);
  for(const row of plan.items){
   const target=frontier.payloads.find(value=>value.id===row.targetId),source=frontier.payloads.find(value=>value.id===row.sourceId),selection=plan.request.selections.find(value=>value.targetId===row.targetId);
   if(!target||target.kind==='tree'||core.captureLifecycleProtection(target,!!taskWorldFor(retained.manifest,target))||!core.textContains(policy.kinds,target.kind)||row.target!==payloadPath(root,plan.target,target.path,retained.manifest)||row.before.size!==target.bytes||'sha256:'+row.before.sha256!==target.digest)fail('FORBIDDEN','Lifecycle target is not admitted by its current manifest');
   if(row.guarantee==='exact'&&(!source||row.source!==payloadPath(root,plan.target,source.path,retained.manifest)||plan.items.some(item=>item.targetId===source.id)||core.captureObservedPair(source,target,row.source_before,row.before)!=='CapturePairReady'))fail('FORBIDDEN','Lifecycle restoration basis differs');
   if(plan.operation==='materialize'&&(target.availability.kind!=='referenced'||row.sourceId!==target.availability.sourceId||!same(row.before,target.availability.before)))fail('FORBIDDEN','Materialization has no matching admitted recovery reference');
   if(plan.operation==='materialize')await recoveryEvidence(domain,plan.target,target);
   if(plan.operation==='retire'&&row.guarantee==='exact'&&selection.sourceId!==row.sourceId)fail('FORBIDDEN','Retirement source differs from its selected request');
  }
  if(plan.operation==='retire'){
   const row=plan.items[index],qualifiedRecoveryIds=new Set();
   if(row.guarantee==='exact'&&message?.phase!=='preflight'){
    if(!proofFor(row,message))fail('IDENTITY_CONFLICT','Native restoration evidence differs from the admitted bytes/metadata');qualifiedRecoveryIds.add(row.targetId);
   }
   let originalRequired;
   const reviewed=await reviewCaptureRetention(root,reviewInput(operativeRequest),domain,{qualifiedRecoveryIds,onAnalysis:analysis=>{originalRequired=analysis.originalRequired;}});
   originalAliasGuard(root,plan.target,retained.manifest,frontier.payloads,originalRequired,plan.items);
   const selected=reviewed.items.find(item=>item.id===row.targetId),allowed=row.guarantee==='meaning'?'CaptureRetentionCandidateMeaning':message?.phase==='preflight'||!message?'CaptureRetentionDeferRecovery':'CaptureRetentionCandidateExact';
   if(reviewed.omittedPayloadIds.length||selected?.guarantee!==row.guarantee||selected?.decision!==allowed)fail('FORBIDDEN','Current preservation review defers this effect: '+(selected?.decision??'omitted'));
  }
  const files=filesFor(operativeRequest),after=await captureContext(domain,plan.target,true);
  if(files.policyDigest!==authority.policyDigest||files.custodyDigest!==authority.custodyDigest||readCaptureHead(root,plan.target)?.digest!==plan.manifestDigest)fail('REVISION_CONFLICT','Lifecycle custody changed during observation','refresh');
  if(after.revision!==now.context.revision){if(attempt===0)return check(index,message,1);fail('REVISION_CONFLICT','Lifecycle basis kept changing during admission','refresh');}
  if(!state.authorityBasis?.some(item=>item.policyDigest===now.policyDigest&&item.custodyDigest===now.custodyDigest)){
   if((state.authorityBasis?.length??0)>=8)fail('LIMIT_EXCEEDED','Lifecycle authority history exceeds eight bounded admissions');
   state.authorityBasis??=[];state.authorityBasis.push({policyDigest:now.policyDigest,custodyDigest:now.custodyDigest,policyBytes:now.policyBytes.toString('base64'),custodyBytes:now.custodyBytes.toString('base64')});save();
  }
  if(!state.originalDisposition){state.originalDisposition=now.retained.head.record;save();}
  if(recovery&&!state.recoveryAdmissions?.some(item=>same(item,recovery))){
   const journal=existsSync(journalPath)?readPrivateBytes(journalPath):undefined;
   if((journal?bytesDigest(journal):undefined)!==recovery.nativeJournalDigest)fail('REVISION_CONFLICT','Native recovery progress changed after fresh admission; retain it and refresh the recovery plan','refresh');
   if(journal){const beforePath=join(dir,'recovery-'+digest(recovery).slice(7)+'.journal-before.json');if(existsSync(beforePath)){if(!readPrivateBytes(beforePath).equals(journal))fail('IDENTITY_CONFLICT','Recovery predecessor evidence differs');}else publishPrivate(beforePath,journal);}
   state.recoveryAdmissions??=[];if(state.recoveryAdmissions.length>=8)fail('LIMIT_EXCEEDED','Lifecycle recovery exceeds eight bounded admissions');state.recoveryAdmissions.push(recovery);save();
  }
  return now;
 }
 try{
  if(!state.effects){
   const effects=[];
   for(const [index,row]of plan.items.entries()){
    const now=await check(index,{phase:'preflight'}),worlds=captureWorlds(root,plan.target,now.retained.manifest,now.frontier.payloads,now.policy,plan.items.map(row=>row.targetId)),result=await backend('lifecycle-one',{plan,planDigest:identity,index,journalPath,scopeLock:join(dir,'scope.lock'),controllerPid:process.pid,maximumBytes:now.policy.maximumBytes,reconcile,...(worlds.length?{worlds}:{}),...(recovery?{recoveryAdmission:recovery}:{})},{authorize:message=>check(index,message),timeoutMillis:now.policy.nativeTimeoutMillis??30000});
    effects.push({id:row.targetId,guarantee:row.guarantee,proof:result.proof,...(result.rawAbsenceObserved?{rawAbsenceObserved:true}:{}),...(result.after?{after:result.after}:{})});
   }
   const observed=nativeEffects(plan,identity,journalPath);if(!same(effects,observed))fail('IDENTITY_CONFLICT','Native response differs from its durable effect evidence');
   state.effects=observed;state.freeAfter=free();state.finishedAt=new Date().toISOString();save();
  }
  // No raw effect follows this point. Recovery may still record performed facts
  // under current graph authority after the old effect authority was revoked.
  const result={formatVersion:2,planDigest:identity,target:plan.target,state:'effects-complete',effects:state.effects,journalPath,logicalPathsRemoved:plan.operation==='retire'?plan.items.length:0,logicalBytesRemoved:plan.operation==='retire'?core.captureSum(plan.items.map(item=>item.before.size)):0,allocatedUpperBound:plan.allocatedUpperBound,observedFreeBytesBefore:state.freeBefore,observedFreeBytesAfter:state.freeAfter,finishedAt:state.finishedAt,limitations:plan.limitations,...(state.recoveryAdmissions?.length?{recoveryAdmissions:state.recoveryAdmissions}:{})};
  validateSurface('CaptureLifecycleReceipt',result);
  const schema={name:'local.capture-effect',version:'1',digest:digest(catalog.surfaceSchemas.CaptureLifecycleReceipt)};
  async function step(name,method,build){
   let entry=state.steps[name];if(!entry){entry=state.steps[name]={request:structuredClone(await build())};save();}
   if(Object.keys(entry).some(key=>!['request','result'].includes(key)))fail('UNSUPPORTED_VERSION','Lifecycle step contains unsupported state');
   validateBoundary(method,'input',entry.request);
   const expected=await build(entry.request);
   if(!same(entry.request,expected))fail('IDENTITY_CONFLICT','Retained lifecycle request differs from its exact admitted target and evidence');
   if(entry.result){validateBoundary(method,'output',entry.result);return entry.result;}
   const accepted=await domain(method,structuredClone(entry.request));entry.result=structuredClone(accepted);save();return accepted;
  }
  if(!state.schemaPresent&&!state.steps.schema){try{await domain('schema.get',{contextId:plan.target.contextId,schema});state.schemaPresent=true;save();}catch(error){if(error.code!=='NOT_FOUND')throw error;}}
  if(!state.schemaPresent)await step('schema','schema.publish',async original=>({contextId:plan.target.contextId,expectedRevision:original?.expectedRevision??(await captureContext(domain,plan.target,false)).revision,idempotencyKey:identity.slice(7)+':schema',schema,document:catalog.surfaceSchemas.CaptureLifecycleReceipt}));
  const ref={systemId:plan.target.systemId,contextId:plan.target.contextId,id:state.effectRecordId};
  if(!state.originalDisposition||state.originalDisposition.systemId!==plan.target.systemId||state.originalDisposition.contextId!==plan.target.contextId)fail('IDENTITY_CONFLICT','Original lifecycle provenance is missing or outside its target');
  const before=await asserted(domain,plan.target,state.originalDisposition);if(before.record.value.kind!=='atom'||digest(before.record.value.value)!==plan.manifestDigest)fail('IDENTITY_CONFLICT','Original lifecycle provenance differs from the selected disposition');
  await step('record','graph.transact',async original=>({contextId:plan.target.contextId,expectedRevision:original?.expectedRevision??(await captureContext(domain,plan.target,false)).revision,idempotencyKey:identity.slice(7)+':effect',changes:[{kind:'record.put',record:{kind:'atom',id:ref.id,schema,value:result}},{kind:'assertion.put',assertion:{id:original?.changes?.[1]?.assertion?.id??randomUUID(),record:ref,evidence:{sources:[state.originalDisposition],method:'Observed native lifecycle result; original authority and physical journal retained by exact plan digest.',artifactDigests:[identity,digest(result)]}}}]}));
  const actual=await asserted(domain,plan.target,ref);if(!same(actual.record.value.value,result))fail('IDENTITY_CONFLICT','Lifecycle evidence admission readback differs');
  if(!state.publication){
   const retained=await retainedCapture(root,plan.target,domain);if(retained?.head.digest!==plan.manifestDigest)fail('REVISION_CONFLICT','Disposition advanced before lifecycle publication; preserve performed effects','reconcile');
   const frontier=await captureFrontier(retained.manifest,domain),next=successor(retained,frontier,plan,ref);
   state.publication={contextId:plan.target.contextId,expectedRevision:(await captureContext(domain,plan.target,false)).revision,idempotencyKey:identity.slice(7)+':availability',...next};save();
  }
  validateSurface('CapturePublication',state.publication);
  const original={manifest:before.record.value.value,head:{digest:plan.manifestDigest,record:state.originalDisposition}},oldFrontier=await captureFrontier(original.manifest,domain),expectedPublication={contextId:plan.target.contextId,expectedRevision:state.publication.expectedRevision,idempotencyKey:identity.slice(7)+':availability',...successor(original,oldFrontier,plan,ref,state.publication.manifest)};
  if(!same(state.publication,expectedPublication))fail('IDENTITY_CONFLICT','Retained availability request differs from the selected native effects');
  result.publication=await publishCapture(root,state.publication,domain,{lease:release.lease});result.state='complete';validateSurface('CaptureLifecycleReceipt',result);state.result=result;save();clearPending();release();held.delete(key);return result;
 }catch(error){save();throw error;} // Exact guard and journal remain for reconciliation.
}
