import * as core from './semantic-core.mjs';
import {spawn} from 'node:child_process';
import {existsSync,statfsSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {canonical,digest,bytesDigest,fail,DomainError} from './json.mjs';
import {readPrivateJson,readPrivateBytes,publishPrivate,replacePrivate} from './private-files.mjs';
import {validateSurface,catalog} from './bindings.mjs';
import {parseJson} from './wire.mjs';
import {captureDirectory,captureLock,settleCaptureLock,payloadPath,retainedCapture,readCaptureHead,selectCaptureRuns,captureFrontier} from './captures.mjs';

const maximumOperationBytes=1073741824;
function alive(pid){if(!Number.isSafeInteger(pid)||pid<1)return false;try{process.kill(pid,0);return true;}catch{return false;}}
export function currentCaptureFiles(policyFile,custodyFile){
  const policyBytes=readPrivateBytes(policyFile),custodyBytes=readPrivateBytes(custodyFile),policy=parseJson(policyBytes.toString('utf8')),custody=parseJson(custodyBytes.toString('utf8'));
  validateSurface('CaptureOperatorPolicy',policy);validateSurface('CaptureCustody',custody);
  if(!core.captureCustody(policy,custody,alive(custody.ownerPid)))fail('FORBIDDEN','Capture policy or coordinated live owner custody is unavailable');
  for(const [name,value,max] of [['maximumFiles',policy.maximumFiles,64],['maximumBytes',policy.maximumBytes,maximumOperationBytes]])if(!Number.isSafeInteger(value)||value<1||value>max)fail('INVALID_ARGUMENT','Invalid capture policy '+name);
  if(policy.formatVersion===2&&policy.capacity&&Object.values(policy.capacity).some(value=>!Number.isSafeInteger(value)||value<0))fail('INVALID_ARGUMENT','Capture free-space and scratch bounds must be nonnegative safe byte counts');
  if(policy.formatVersion===2&&policy.nativeTimeoutMillis!==undefined&&(!Number.isSafeInteger(policy.nativeTimeoutMillis)||policy.nativeTimeoutMillis<30000||policy.nativeTimeoutMillis>120000))fail('INVALID_ARGUMENT','Capture native watchdog must be30000–120000ms');
  const policyDigest=bytesDigest(policyBytes),custodyDigest=bytesDigest(custodyBytes);
  if(custody.policyDigest!==policyDigest)fail('IDENTITY_CONFLICT','Capture custody names a different policy representation');
  return {policy,custody,policyDigest,custodyDigest,policyBytes,custodyBytes};
}
const currentFiles=currentCaptureFiles;
export function capturePhysicalSelection(items){
  const identity=file=>canonical([file.dev,file.ino]),targets=items.map(row=>identity(row.before)),sources=items.filter(row=>row.source_before).map(row=>identity(row.source_before));
  if(!core.captureTargets(targets,64)||!core.captureSurvivors(sources,targets))fail('IDENTITY_CONFLICT','Distinct logical selections alias a target or retained recovery source');
}
function included(scope,target){return core.textContains(scope.map(canonical),canonical(target));}
const supportDigest=(retained,frontier)=>digest(retained.manifest.formatVersion===2?{manifest:retained.support,pages:frontier.basis}:retained.support);
const authorityEpoch=context=>{
  if(!Number.isSafeInteger(context.authorityRevision)||context.authorityRevision<0||context.authorityRevision>context.revision)fail('CAPABILITY_UNAVAILABLE','Scoped capture admission requires an epoch-aware context reader; preserve the whole-context fence on older hosts');
  return context.authorityRevision;
};
function scopedHost(description,target){
  if(description.systemId!==target.systemId)fail('IDENTITY_CONFLICT','Capture admission host belongs to another system');
  if(description.captureAdmission!=='scoped-v1')fail('CAPABILITY_UNAVAILABLE','Running host does not advertise scoped capture admission; a retained epoch field alone is insufficient');
  if(typeof description.principalId!=='string'||!description.principalId)fail('CAPABILITY_UNAVAILABLE','Scoped capture admission requires an authenticated principal observation');
}
export async function scopedCaptureDescription(domain,target){
  let value;
  try{value=await domain('system.describe',{protocolVersion:'0.1',includeCapabilities:true});}
  catch(error){if(['INVALID_ARGUMENT','UNSUPPORTED_VERSION'].includes(error.code))fail('CAPABILITY_UNAVAILABLE','Running host does not support scoped capture admission negotiation');throw error;}
  scopedHost(value,target);return value;
}
const scopedDescription=scopedCaptureDescription;
export async function captureContext(domain,target,scoped){
  try{return await domain('context.get',{contextId:target.contextId,...(scoped?{includeAuthorityRevision:true}:{})});}
  catch(error){if(scoped&&['INVALID_ARGUMENT','UNSUPPORTED_VERSION'].includes(error.code))fail('CAPABILITY_UNAVAILABLE','Running host cannot supply the requested capture authority epoch');throw error;}
}
const nativePath=fileURLToPath(new URL('./capture-native.py',import.meta.url));

/** A finite owned subprocess; never an inference worker or primary process. */
export function nativeCapture(operation,input,{python='/usr/bin/python3',adapter=nativePath,onSpawn=()=>{},timeoutMillis=30000,authorize}={}){
  if(process.platform!=='darwin')return Promise.reject(new DomainError('CAPABILITY_UNAVAILABLE','Native exact-sharing adapter requires qualified Darwin APIs'));
  const scoped=!!input.plan?.admission;
  if(scoped&&typeof authorize!=='function')return Promise.reject(new DomainError('CAPABILITY_UNAVAILABLE','Scoped native capture requires the owning controller admission channel'));
  const frame={...input,formatVersion:input.worlds?.length||operation==='inspect-world'?4:scoped?3:2,protectedComponents:core.captureProtectedParts()};
  if(!core.resourceLessOrEqual(Buffer.byteLength(canonical(frame)),520000))return Promise.reject(new DomainError('LIMIT_EXCEEDED','Native capture input exceeds its bounded frame'));
  let code;
  try{
    code=readFileSync(adapter);
    if(code.length>262144||adapter===nativePath&&bytesDigest(code)!==catalog.sources.find(source=>source.path==='runtime/capture-native.py')?.digest)return Promise.reject(new DomainError('CAPABILITY_UNAVAILABLE','Native capture source differs from the qualified installed bytes'));
  }catch{return Promise.reject(new DomainError('CAPABILITY_UNAVAILABLE','Selected native capture source is unavailable'));}
  // Execute the verified bytes, rather than reopening a mutable path after
  // spawn. Preserve the script's argv/__file__ convention and owned callbacks.
  const loader=`import sys;__file__=${JSON.stringify(adapter)};sys.argv[0]=__file__;exec(compile(sys.stdin.buffer.read(${code.length}),__file__,'exec'))`;
  return new Promise((resolve,reject)=>{
    const child=spawn(python,['-I','-c',loader,operation],{env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin',LANG:'C.UTF-8'},stdio:['pipe','pipe','pipe',...(scoped?['pipe']:[])]});
    let output='',diagnostic='',finished=false,expired=false,boundaryError,dispatchError;
    const timer=setTimeout(()=>{expired=true;child.kill('SIGKILL');},timeoutMillis);
    child.stdout.on('data',b=>{output+=b;if(Buffer.byteLength(output)>524288){expired=true;child.kill('SIGKILL');}});
    child.stderr.on('data',b=>{if(diagnostic.length<8192)diagnostic+=b.toString().slice(0,8192-diagnostic.length);});
    if(scoped){
      const channel=child.stdio[3];let pending='',checking=false,checks=0;
      channel.on('error',()=>{});
      channel.on('data',async bytes=>{
        try{
          pending+=bytes.toString('utf8');
          if(checking||Buffer.byteLength(pending)>8192)throw new DomainError('OUTCOME_UNKNOWN','Native capture admission channel exceeded its bound','reconcile');
          const newline=pending.indexOf('\n');if(newline<0)return;
          const message=parseJson(pending.slice(0,newline));pending=pending.slice(newline+1);
          const base={planDigest:input.planDigest,index:input.index},lifecycle=input.plan?.formatVersion===2;
          if(pending||++checks>8||canonical(message)!==canonical({...base,...(lifecycle?{phase:message.phase,proof:message.proof}:{})})||lifecycle&&!['preflight','prepared','quarantined','purging','materialized'].includes(message.phase))throw new DomainError('OUTCOME_UNKNOWN','Native capture admission request differs from its owned operation','reconcile');
          checking=true;if(lifecycle)await authorize(message);else await authorize();checking=false;channel.write('{"ok":true}\n');
        }catch(error){boundaryError=error;checking=false;channel.end('{"ok":false}\n');}
      });
    }
    const done=(error,value)=>{if(finished)return;finished=true;clearTimeout(timer);error?reject(error):resolve(value);};
    child.once('error',()=>done(new DomainError('CAPABILITY_UNAVAILABLE','Selected native capture adapter could not start')));
    child.once('close',()=>{
      if(expired)return done(new DomainError('OUTCOME_UNKNOWN','Owned capture adapter stopped without a complete observation; retain the exact plan/journal','reconcile'));
      if(dispatchError)return done(dispatchError);
      try{const result=parseJson(output);if(!result.ok)return done(boundaryError??new DomainError(result.error.code,result.error.message,result.error.retry));if(boundaryError)return done(new DomainError('OUTCOME_UNKNOWN','Native capture reported success after refused boundary admission; preserve its exact journal','reconcile'));done(null,result.value);}
      catch{return done(new DomainError('OUTCOME_UNKNOWN','Capture adapter output is unavailable; preserve its exact journal','reconcile'));}
    });
    child.stdin.on('error',()=>{});
    try{onSpawn(child);}catch(error){
      dispatchError=new DomainError('CAPABILITY_UNAVAILABLE','Native child custody could not be retained; no input frame was dispatched','reconcile');dispatchError.details={cause:error.code??'CUSTODY_PERSISTENCE_FAILED'};
      // Empty input lets this exact owned child close. Do not return merely
      // because the custody observer threw, or dispatch an unrecorded effect.
      child.stdin.end();return;
    }
    child.stdin.end(Buffer.concat([code,Buffer.from(canonical(frame))]));
  });
}

export async function planCaptureMaintenance(root,input,domain,backend=nativeCapture){
  validateSurface('CaptureMaintenanceRequest',input);
  const {policy,custody,policyDigest,custodyDigest}=currentFiles(input.policyFile,input.custodyFile);
  if(!core.textContains(policy.effects??['exact-share'],'exact-share'))fail('FORBIDDEN','Operator policy does not admit exact sharing');
  if(!included(policy.scope,input.target)||!included(custody.scope,input.target))fail('FORBIDDEN','Capture target is outside the coordinated policy scope');
  if(!core.captureTargets(input.pairs.map(x=>x.targetId),policy.maximumFiles))fail('LIMIT_EXCEEDED','Select bounded distinct target payloads');
  const description=input.admission==='scoped'?await scopedDescription(domain,input.target):undefined;
  const context=await captureContext(domain,input.target,!!description),incident=await domain('incident.get',{contextId:input.target.contextId,incidentId:input.target.incidentId});
  const retained=await retainedCapture(root,input.target,domain);if(!retained||retained.head.digest!==input.manifestDigest)fail('REVISION_CONFLICT','Selected capture disposition changed or is unavailable','refresh');
  if(retained.manifest.formatVersion===3)fail('CAPABILITY_UNAVAILABLE','Namespaced captures require the scoped lifecycle route; this exact-sharing route accepts incident-only dispositions');
  const manifest=retained.manifest,frontier=await captureFrontier(manifest,domain),entries=frontier.payloads,roots=[join(root,'incidents',input.target.incidentId,'captures')],protectedPaths=[...entries.filter(x=>core.captureProtection(x)).map(x=>payloadPath(root,input.target,x.path)),...custody.exclusions.map(x=>payloadPath(root,input.target,x))],items=[],deferred=[];
  if(!core.captureSurvivors(input.pairs.map(x=>x.sourceId),input.pairs.map(x=>x.targetId)))fail('INVALID_ARGUMENT','A retained survivor cannot also be replaced in the same plan');
  let bytes=0;
  for(const pair of input.pairs){
    const source=entries.find(x=>x.id===pair.sourceId),target=entries.find(x=>x.id===pair.targetId);
    if(!source||!target)fail('NOT_FOUND','Selected capture payload identity is unavailable');
    const reject=reason=>deferred.push({id:pair.targetId,reason});
    const candidate=core.captureCandidate(source,target,policy.kinds,bytes,policy.maximumBytes),reasons={CaptureCandidateProtected:'Protected, pinned or unsupported capture class',CaptureCandidateAbsent:'Exact local survivor/target representation is not present',CaptureCandidateDifferent:'Original byte identities differ',CaptureCandidateBudget:'Operation byte budget'};
    if(candidate!=='CaptureCandidateReady'){reject(reasons[candidate]);continue;}
    const paths=[payloadPath(root,input.target,source.path),payloadPath(root,input.target,target.path)];
    try{
      const [a,b]=await backend('inspect',{paths,roots,protectedPaths,maximumBytes:policy.maximumBytes},{timeoutMillis:policy.nativeTimeoutMillis??30000});
      if(a.dev!==b.dev||a.ino===b.ino){reject('An independent same-volume survivor is required');continue;}
      const observed=core.captureObservedPair(source,target,a,b);
      if(observed==='CapturePairBytes')fail('IDENTITY_CONFLICT','Current bytes differ from the retained payload identity');
      if(observed==='CapturePairMetadata'){reject('Preservation metadata differs');continue;}
      if(observed==='CapturePairExecutable'){reject('Executable preservation requires a separately qualified adapter');continue;}
      items.push({source:paths[0],target:paths[1],sourceId:source.id,targetId:target.id,source_before:a,before:b});bytes=core.counterAdd(bytes,target.bytes);
    }catch(e){if(e.code==='OUTCOME_UNKNOWN')throw e;reject(e.message);}
  }
  const plan={formatVersion:1,id:input.id,operation:'exact-share',target:input.target,contextRevision:context.revision,manifestDigest:retained.head.digest,policyFile:resolve(input.policyFile),policyDigest,custodyFile:resolve(input.custodyFile),custodyDigest,roots,items,protectedPaths,deferred,retainedRunIds:selectCaptureRuns([manifest]),duplicateAllocatedUpperBound:core.captureSum(items.map(x=>x.before.allocated)),limitations:['Selected incident/frontier only; no claim of complete reverse-reference discovery.','Writer custody is cooperative and confirmed by the operator, not a security boundary.','Preserves paths, bytes and qualified metadata; inode/ctime change.','Allocated upper bounds and observed free-space changes do not measure exclusive APFS extents.','Exact byte sharing only; no raw retirement, orphan pruning or world/state effects.']};
  if(input.admission==='scoped'){
    plan.admission={kind:'scoped',authorityRevision:authorityEpoch(context),principalId:description.principalId,incidentRevision:incident.revision,incidentDigest:incident.digest,supportDigest:supportDigest(retained,frontier)};
    plan.limitations.push('Scoped admission binds the current authority epoch, selected incident/support and private custody; unrelated graph updates may continue.');
  }
  validateSurface('CaptureMaintenancePlan',plan);if(items.length)capturePhysicalSelection(items);return plan;
}

export async function applyCaptureMaintenance(root,plan,domain,{backend=nativeCapture,reconcile=false}={}){
  validateSurface('CaptureMaintenancePlan',plan);
  const identity=digest(plan),dir=captureDirectory(root,plan.target,{create:true}),receiptPath=join(dir,'maintenance-'+identity.slice(7)+'.receipt.json'),journalPath=join(dir,'maintenance-'+identity.slice(7)+'.journal.json');
  await domain('incident.get',{contextId:plan.target.contextId,incidentId:plan.target.incidentId});
  if(existsSync(receiptPath)){
    const old=readPrivateJson(receiptPath,524288);validateSurface('CaptureMaintenanceReceipt',old);
    if(old.planDigest!==identity||!core.sameValue(old.target,plan.target)||old.journalPath!==journalPath)fail('IDENTITY_CONFLICT','Capture receipt names a different plan or recovery journal');
    const state=core.captureReceipt(old,plan.items.length);
    if(state==='CaptureReceiptUnknown')fail('OUTCOME_UNKNOWN','Capture receipt is incomplete; preserve its exact plan/journal for qualified recovery','reconcile');
    if(state==='CaptureReceiptRefused')fail('FORBIDDEN','Capture operation has a retained refusal; preserve its receipt');
    if(state==='CaptureReceiptUnsupported')fail('UNSUPPORTED_VERSION','Capture receipt state is unsupported; preserve its evidence');
    if(state!=='CaptureReceiptReplay')fail('IDENTITY_CONFLICT','Completed capture receipt coverage differs from its plan');
    if(reconcile)settleCaptureLock(root,plan.target,identity);return old;
  }
  const statePath=join(dir,'maintenance-'+identity.slice(7)+'.plan.json');
  if(existsSync(statePath)){if(canonical(readPrivateJson(statePath,524288))!==canonical(plan))fail('IDENTITY_CONFLICT','Retained maintenance plan differs');}
  else publishPrivate(statePath,canonical(plan)+'\n');
  const release=captureLock(root,plan.target,{operationDigest:identity,reconcile});
  const check=async(attempt=0)=>{
    const {policy,custody,policyDigest,custodyDigest}=currentFiles(plan.policyFile,plan.custodyFile);
    if(!core.textContains(policy.effects??['exact-share'],'exact-share'))fail('FORBIDDEN','Operator policy does not admit exact sharing');
    if(policyDigest!==plan.policyDigest||custodyDigest!==plan.custodyDigest||!included(policy.scope,plan.target)||!included(custody.scope,plan.target))fail('REVISION_CONFLICT','Capture policy/custody changed since preview','refresh');
    const description=plan.admission?await scopedDescription(domain,plan.target):undefined,context=await captureContext(domain,plan.target,!!plan.admission);
    const current=await retainedCapture(root,plan.target,domain);if(!current||current.head.digest!==plan.manifestDigest)fail('REVISION_CONFLICT','Capture disposition changed since preview','refresh');
    const frontier=await captureFrontier(current.manifest,domain),entries=frontier.payloads;
    let authority=true,incident=true,support=true,principal=true;
    if(plan.admission){
      const selected=await domain('incident.get',{contextId:plan.target.contextId,incidentId:plan.target.incidentId});
      authority=authorityEpoch(context)===plan.admission.authorityRevision;
      incident=selected.revision===plan.admission.incidentRevision&&selected.digest===plan.admission.incidentDigest;
      support=supportDigest(current,frontier)===plan.admission.supportDigest;
      principal=description.systemId===plan.target.systemId&&description.principalId===plan.admission.principalId;
    }
    if(!core.captureAdmission(!!plan.admission,context.revision===plan.contextRevision,authority,incident,support,principal,context.state==='open'))fail('REVISION_CONFLICT','Capture admission basis changed since preview','refresh');
    if(!core.captureCapacity(plan.items.length,policy.maximumFiles,core.captureSum(plan.items.map(x=>x.before.size)),policy.maximumBytes))fail('LIMIT_EXCEEDED','Frozen plan exceeds current operation bounds');
    const expectedProtected=[...entries.filter(x=>core.captureProtection(x)).map(x=>payloadPath(root,plan.target,x.path)),...custody.exclusions.map(x=>payloadPath(root,plan.target,x))];if(canonical(expectedProtected)!==canonical(plan.protectedPaths))fail('FORBIDDEN','Protected capture frontier differs');
    if(!core.captureTargets(plan.items.map(x=>x.targetId),policy.maximumFiles)||!core.captureSurvivors(plan.items.map(x=>x.sourceId),plan.items.map(x=>x.targetId)))fail('INVALID_ARGUMENT','Select distinct replacements and unchanged survivors');
    capturePhysicalSelection(plan.items);
    // Reconstruct the allowlist from the current manifest; a hand-edited plan cannot add paths.
    const rootPath=join(root,'incidents',plan.target.incidentId,'captures');if(canonical(plan.roots)!==canonical([rootPath]))fail('INVALID_ARGUMENT','Capture plan roots differ');
    for(const item of plan.items){
      const source=entries.find(x=>x.id===item.sourceId),target=entries.find(x=>x.id===item.targetId);
      if(!source||!target||item.source!==payloadPath(root,plan.target,source.path)||item.target!==payloadPath(root,plan.target,target.path)||core.captureCandidate(source,target,policy.kinds,0,policy.maximumBytes)!=='CaptureCandidateReady'||core.captureObservedPair(source,target,item.source_before,item.before)!=='CapturePairReady')fail('FORBIDDEN','Plan is not eligible under its current payload manifest and qualified adapter');
    }
    const finalFiles=currentFiles(plan.policyFile,plan.custodyFile);
    if(finalFiles.policyDigest!==plan.policyDigest||finalFiles.custodyDigest!==plan.custodyDigest||readCaptureHead(root,plan.target)?.digest!==plan.manifestDigest)fail('REVISION_CONFLICT','Capture custody/disposition changed during admission observation','refresh');
    const after=await captureContext(domain,plan.target,!!plan.admission);
    if(after.revision!==context.revision){
      // Recollect once rather than bless a mixture of independent snapshots.
      // A busy writer remains busy; this never freezes or rewinds its work.
      if(plan.admission&&attempt===0)return check(1);
      fail('REVISION_CONFLICT','Capture admission inputs changed while being observed; retain the plan and obtain a stable current basis','refresh');
    }
    return policy;
  };
  const free=()=>{const fs=statfsSync(root);return fs.bavail*fs.bsize;},before=free();
  try{
    let completed=0;
    for(let index=0;index<plan.items.length;index++){
      const policy=await check();await backend('apply-one',{plan,planDigest:identity,index,journalPath,scopeLock:join(dir,'scope.lock'),controllerPid:process.pid,maximumBytes:policy.maximumBytes,reconcile},{authorize:check,timeoutMillis:policy.nativeTimeoutMillis??30000});completed++;
    }
    const receipt={formatVersion:1,planDigest:identity,target:plan.target,state:'complete',completedItems:completed,files:plan.items.length,logicalPathsRemoved:0,logicalBytesRemoved:0,observedFreeBytesBefore:before,observedFreeBytesAfter:free(),finishedAt:new Date().toISOString(),limitations:plan.limitations,journalPath};
    validateSurface('CaptureMaintenanceReceipt',receipt);publishPrivate(receiptPath,canonical(receipt)+'\n');return receipt;
  }finally{release();}
}
