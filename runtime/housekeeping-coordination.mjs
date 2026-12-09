import {statfsSync,statSync} from 'node:fs';
import {canonical,digest,fail} from './json.mjs';
import {retainedCapture,captureFrontier,readCaptureHead} from './captures.mjs';
import {artifactKey} from './housekeeping-index.mjs';

export const artifactGroup=(target,id)=>'artifact:'+artifactKey(target,id);
const supportGroup=target=>'capture-support:'+canonical(target);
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
 return ledger.acquireObserved(input,()=>{
  if(retained.head.digest!==input.manifestDigest||readCaptureHead(root,input.target)?.digest!==input.manifestDigest)fail('REVISION_CONFLICT','Artifact disposition changed; inspect current availability','refresh');
  const groups=input.payloadIds.map(id=>{
   const payload=frontier.payloads.find(item=>item.id===id);if(!payload)fail('NOT_FOUND','Selected artifact is not in the admitted capture frontier');
   if(payload.kind==='tree')fail('INVALID_ARGUMENT','Select explicit regular member IDs; this reservation is not a recursive tree lease');
   return {group:artifactGroup(input.target,id),basis:digest({target:input.target,payload}),mode:input.mode};
  });
  if(input.support)groups.push({group:supportGroup(input.target),basis:digest({target:input.target,kind:'capture-support'}),mode:input.mode});
  return groups;
 });
}
export function releaseHousekeeping(ledger,input){return input.kind==='capacity'?ledger.releaseCapacity(input):ledger.releaseObserved(input);}
