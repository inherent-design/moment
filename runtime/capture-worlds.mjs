import {resolve} from 'node:path';
import {bytesDigest,canonical,fail} from './json.mjs';
import {readPrivateBytes} from './private-files.mjs';
import {parseJson} from './wire.mjs';
import {payloadPath,retainedCapture,captureRoots} from './captures.mjs';
import {validateSurface} from './bindings.mjs';

export const taskWorldFor=(manifest,payload)=>payload.kind==='world'&&manifest.formatVersion===3?manifest.taskWorlds?.find(world=>payload.path.startsWith(world.root+'/')):undefined;

export async function snapshotCaptureWorld(root,input,domain){
 validateSurface('CaptureWorldSnapshotRequest',input);
 // Dynamic import keeps the read-only projection independent of the native
 // controller's module initialization; this is the same qualified adapter.
 const {currentCaptureFiles,nativeCapture}=await import('./capture-maintenance.mjs');
 const files=currentCaptureFiles(input.policyFile,input.custodyFile),scope=canonical(input.target);
 if(!files.policy.scope.some(target=>canonical(target)===scope)||!files.custody.scope.some(target=>canonical(target)===scope)||files.custody.consumers?.complete!==true||files.custody.consumers.readers.some(reader=>!reader.released))fail('FORBIDDEN','World census requires current selected reader custody');
 const retained=await retainedCapture(root,input.target,domain);
 if(!retained||retained.head.digest!==input.manifestDigest)fail('REVISION_CONFLICT','World census disposition changed','refresh');
 const manifest=retained.manifest,world=manifest.taskWorlds?.find(value=>value.id===input.worldId),grant=files.policy.worlds?.find(value=>canonical(value.target)===scope&&value.id===input.worldId);
 if(!world||files.policy.formatVersion!==2||!grant||grant.manifestDigest!==input.manifestDigest||grant.role!=='released')fail('FORBIDDEN','World census requires an explicit declared terminal task world and exact released role');
 for(const evidence of [world.creator,world.terminal,grant.evidence,files.policy.authority,files.custody.evidence]){
  if(!evidence.method.trim()||!evidence.sources.length||evidence.sources.length>16)fail('FORBIDDEN','World census evidence is incomplete');
  for(const ref of evidence.sources){
   if(ref.systemId!==input.target.systemId)fail('FORBIDDEN','World census evidence belongs to another system');
   const found=await domain('graph.query',{contextId:ref.contextId,selector:{ids:[ref.id],assertionStatus:'asserted'},limit:1});
   if(!found.items.some(item=>canonical(item.record.ref)===canonical(ref)))fail('FORBIDDEN','World creator, terminal or custody evidence is unavailable');
  }
 }
 const snapshot=await nativeCapture('inspect-world',{paths:[payloadPath(root,input.target,world.root,manifest)],roots:captureRoots(root,input.target,manifest),protectedPaths:files.custody.exclusions.map(path=>payloadPath(root,input.target,path,manifest))},{timeoutMillis:files.policy.nativeTimeoutMillis??30000});
 const after=currentCaptureFiles(input.policyFile,input.custodyFile);
 if(after.policyDigest!==files.policyDigest||after.custodyDigest!==files.custodyDigest||(await retainedCapture(root,input.target,domain))?.head.digest!==input.manifestDigest)fail('REVISION_CONFLICT','World census custody changed during observation','refresh');
 return snapshot;
}

/** Project a bound private inventory, not permission inferred from a save name. */
export function captureWorlds(root,target,manifest,entries,policy,selectedIds){
 const declarations=[...new Set(entries.filter(payload=>selectedIds.includes(payload.id)).map(payload=>taskWorldFor(manifest,payload)).filter(Boolean))];
 return declarations.map(world=>{
  const grant=policy.formatVersion===2?policy.worlds?.find(value=>canonical(value.target)===canonical(target)&&value.id===world.id):undefined;
  if(!grant?.snapshot||grant.role!=='released'||!grant.lossAcknowledged||!policy.capacity)fail('FORBIDDEN','Task-world inventory needs explicit released custody, loss and capacity');
  const file=resolve(grant.snapshot.file),raw=readPrivateBytes(file,2097152);
  if(bytesDigest(raw)!==grant.snapshot.digest)fail('IDENTITY_CONFLICT','Task-world metadata inventory changed');
  const inventory=parseJson(raw.toString('utf8')),path=payloadPath(root,target,world.root,manifest);
  if(inventory.formatVersion!==1||inventory.root!==path||!Array.isArray(inventory.files)||inventory.files.length>1024)fail('IDENTITY_CONFLICT','Task-world inventory root or bound differs');
  const members=entries.filter(payload=>payload.path.startsWith(world.root+'/')&&payload.kind!=='tree');
  if(members.length!==inventory.files.length||members.some(payload=>payload.kind!=='world'||!inventory.files.some(row=>payload.path===world.root+'/'+row.path&&payload.bytes===row.size)||!['present','intentionally-retired'].includes(payload.availability.kind)))fail('FORBIDDEN','Task-world membership is incomplete, mixed, or unsupported');
  return {root:path,snapshotFile:file,snapshotDigest:grant.snapshot.digest,retired:members.filter(payload=>payload.availability.kind==='intentionally-retired').map(payload=>payload.path.slice(world.root.length+1))};
 });
}
