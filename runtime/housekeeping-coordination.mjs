import {statfsSync,statSync,lstatSync} from 'node:fs';
import {canonical,digest,fail} from './json.mjs';
import {parseJson} from './wire.mjs';
import {retainedCapture,captureFrontier,readCaptureHead,payloadPath} from './captures.mjs';
import {artifactKey} from './housekeeping-index.mjs';
import {withCohortIndex,cohortAvailability} from './capture-cohorts.mjs';
import {readCatalogueOperation} from './capture-cohort-catalogue.mjs';

export const artifactGroup=(target,id)=>'artifact:'+artifactKey(target,id);
const supportGroup=target=>'capture-support:'+canonical(target);
const cohortGroup=(target,operationId)=>'cohort:v1:'+canonical(target)+':'+operationId;

function intersects(root,target,manifest,payload,snapshot){
 const path=payloadPath(root,target,payload.path,manifest);let physical;
 try{physical=lstatSync(path,{bigint:true});}catch(error){if(error.code!=='ENOENT')throw error;}
 return withCohortIndex(snapshot,db=>!!db.prepare('SELECT 1 FROM members WHERE path=? OR json_extract(body,\'$.source.path\')=? LIMIT 1').get(path,path)||!!physical&&(
  !!db.prepare('SELECT 1 FROM members WHERE dev=? AND ino=? LIMIT 1').get(String(physical.dev),String(physical.ino))||
  !!db.prepare('SELECT 1 FROM members WHERE json_extract(body,\'$.source.before.dev\')=? AND json_extract(body,\'$.source.before.ino\')=? LIMIT 1').get(String(physical.dev),String(physical.ino))));
}
function fencePending(root,target,manifest,payload){
 for(const row of manifest.cohorts??[])if(row.state!=='complete'&&intersects(root,target,manifest,payload,row.snapshot))fail('CAPABILITY_UNAVAILABLE','Selected member has a pending cohort disposition; reconcile its original operation before acquiring a new reader or writer','reconcile');
 const current=cohortAvailability(root,target,manifest,payloadPath(root,target,payload.path,manifest));
 if(current&&current.availability!=='present-unverified')fail('CAPABILITY_UNAVAILABLE','Selected raw artifact is '+current.availability+'; read its current cohort disposition before materialization or reuse','reconcile');
}
function cohortIntersects(a,b){
 return withCohortIndex(a.snapshot,left=>withCohortIndex(b.snapshot,right=>{
  const ids=a.members?new Set(a.members):undefined;
  const at=right.prepare("SELECT id FROM members WHERE (path=? OR json_extract(body,'$.source.path')=? OR (dev=? AND ino=?) OR (json_extract(body,'$.source.before.dev')=? AND json_extract(body,'$.source.before.ino')=?))"+(b.members?' AND id IN ('+b.members.map(()=>'?').join(',')+')':'')+' LIMIT 1');
  for(const row of left.prepare('SELECT id,body FROM members').iterate()){
   if(ids&&!ids.has(row.id))continue;const member=parseJson(row.body);
   for(const value of [{path:member.path,before:member.before},...(member.source?[member.source]:[])]){
    const found=at.get(value.path,value.path,value.before.dev,value.before.ino,value.before.dev,value.before.ino,...(b.members??[]));
    if(found)return true;
   }
  }
  return false;
 }));
}
export function capacityObservation(root){
 const file=statSync(root,{bigint:true}),space=statfsSync(root,{bigint:true}),bytes=space.bavail*space.bsize;
 if(bytes<0n||bytes>BigInt(Number.MAX_SAFE_INTEGER))fail('LIMIT_EXCEEDED','Filesystem capacity is outside the exact accounting domain');
 return {volume:String(file.dev),availableBytes:Number(bytes)};
}
/** Cooperative handles are not file access, retirement permission or PID leases. */
export async function acquireHousekeeping(root,systemId,ledger,input,domain){
 if(input.kind==='capacity')return ledger.reserve(input,capacityObservation(root));
 if(input.target.systemId!==systemId)fail('NOT_FOUND','Selected artifact belongs to another system');
 await domain('incident.get',{contextId:input.target.contextId,incidentId:input.target.incidentId});
 const retained=await retainedCapture(root,input.target,domain);if(!retained)fail('NOT_FOUND','Register actual capture membership before reserving artifacts');
 const frontier=await captureFrontier(retained.manifest,domain);
  const cohortHolders=[];
  if(input.kind==='cohort')for(const holder of ledger.status().holders){
   if(!holder.group_id.startsWith('cohort:')||input.mode==='read'&&holder.mode==='read')continue;
   if(cohortHolders.some(row=>row.group===holder.group_id))continue;
   const split=holder.group_id.lastIndexOf(':'),currentGroup=holder.group_id.startsWith('cohort:v1:'),target=parseJson(holder.group_id.slice(currentGroup?10:7,split)),id=holder.group_id.slice(split+1);
   if(target.systemId!==systemId)fail('IDENTITY_CONFLICT','Retained cohort custody belongs to another system');
   await domain('incident.get',{contextId:target.contextId,incidentId:target.incidentId});
   const current=canonical(target)===canonical(input.target)?retained:await retainedCapture(root,target,domain),summary=current&&readCatalogueOperation(root,target,current.manifest,currentGroup?{operationId:id}:{snapshotId:id});
   if(!summary)fail('CAPABILITY_UNAVAILABLE','A retained cohort holder has no accessible original membership; preserve its exact handle and resolve it before overlapping custody');
   cohortHolders.push({group:holder.group_id,target,head:current.head.digest,summary});
  }
 return ledger.acquireObserved(input,()=>{
  if(retained.head.digest!==input.manifestDigest||readCaptureHead(root,input.target)?.digest!==input.manifestDigest)fail('REVISION_CONFLICT','Artifact disposition changed; inspect current availability','refresh');
  if(input.kind==='cohort'){
   const selected=readCatalogueOperation(root,input.target,retained.manifest,{operationId:input.operationId});
   if(!selected||selected.snapshotDigest!==input.snapshotDigest)fail('IDENTITY_CONFLICT','Cohort reservation differs from its current indexed operation');
   if(input.mode==='read'&&selected.state!=='complete'||input.mode==='write'&&selected.state==='complete')fail('CAPABILITY_UNAVAILABLE','Read completed cohort availability; write custody requires its explicitly pending operation','reconcile');
   if(input.mode==='read'&&selected.operation!=='materialize')fail('CAPABILITY_UNAVAILABLE','A retired cohort is a semantic declaration, not readable raw bytes; materialize selected exact members before acquiring a raw reader');
   for(const held of cohortHolders){
    if(readCaptureHead(root,held.target)?.digest!==held.head)fail('REVISION_CONFLICT','Held cohort disposition changed during physical-intersection admission');
    if(cohortIntersects(selected,held.summary))fail('CAPABILITY_UNAVAILABLE','An existing managed cohort reader or writer holds overlapping paths, physical members or exact sources; preserve its exact lease until that owner releases it','refresh');
   }
   if(input.mode==='write'){
    const held=new Set(ledger.status().holders.map(row=>row.group_id));
    for(const payload of frontier.payloads)if(held.has(artifactGroup(input.target,payload.id))&&intersects(root,input.target,retained.manifest,payload,selected.snapshot))fail('CAPABILITY_UNAVAILABLE','A prior managed artifact reader or writer holds this selected member; preserve its exact lease and reconcile after its owner releases it','refresh');
   }
   return [{group:cohortGroup(input.target,selected.operationId),basis:selected.snapshotDigest,mode:input.mode}];
  }
  const groups=input.payloadIds.map(id=>{
   const payload=frontier.payloads.find(item=>item.id===id);if(!payload)fail('NOT_FOUND','Selected artifact is not in the admitted capture frontier');
   if(payload.kind==='tree')fail('INVALID_ARGUMENT','Select explicit regular member IDs; this reservation is not a recursive tree lease');
   fencePending(root,input.target,retained.manifest,payload);
   return {group:artifactGroup(input.target,id),basis:digest({target:input.target,payload}),mode:input.mode};
  });
  if(input.support)groups.push({group:supportGroup(input.target),basis:digest({target:input.target,kind:'capture-support'}),mode:input.mode});
  return groups;
 });
}
export function releaseHousekeeping(ledger,input){return input.kind==='capacity'?ledger.releaseCapacity(input):ledger.releaseObserved(input);}
