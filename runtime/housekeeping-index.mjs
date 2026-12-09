import {canonical,digest,fail} from './json.mjs';
import * as core from './semantic-core.mjs';
import {validateSurface} from './bindings.mjs';

const targetKeys=['systemId','contextId','incidentId'];
const uses=['mention','support','runtime','pin'];
const targetKey=target=>{
 if(!target||targetKeys.some(key=>typeof target[key]!=='string'||!target[key]))fail('INVALID_ARGUMENT','Select an exact housekeeping artifact target');
 return canonical(Object.fromEntries(targetKeys.map(key=>[key,target[key]])));
};
export const artifactKey=(target,id)=>canonical([targetKey(target),id]);

/** Inputs are the explicitly authorized frontier, never a filesystem census.
 * This rebuildable index establishes neither read access nor effect authority.
 */
export function buildHousekeepingIndex(frontier,{complete,excludedTargets=[]}={}){
 if(typeof complete!=='boolean'||!Array.isArray(frontier)||frontier.length>256)fail('LIMIT_EXCEEDED','Select at most256 experiment frontiers and explicit coverage');
 if(!Array.isArray(excludedTargets)||excludedTargets.length>256)fail('LIMIT_EXCEEDED','Select a bounded explicit exclusion frontier');
 if(frontier.some(entry=>!Array.isArray(entry?.payloads)||entry.payloads.length>4224)||frontier.reduce((sum,entry)=>sum+entry.payloads.length,0)>8192)fail('LIMIT_EXCEEDED','Select at most8192 members total and4224 per experiment; partition larger frontiers with explicit coverage gaps');
 if(Buffer.byteLength(canonical(frontier))>16777216)fail('LIMIT_EXCEEDED','Housekeeping index input exceeds16MiB');
 const excluded=new Set(excludedTargets.map(targetKey));
 const items=[],byKey=new Map(),packages=new Set(),gaps=[],mentions=[],edges=[];
 for(const entry of frontier){
  if(!entry||!entry.experiment||!entry.manifest)fail('INVALID_ARGUMENT','Select observed experiment and capture bodies');
  validateSurface('HousekeepingExperiment',entry.experiment);
  validateSurface(entry.manifest.formatVersion===2?'CaptureTreeManifest':'CaptureManifest',entry.manifest);
  if(digest(entry.manifest)!==entry.experiment.manifestDigest)fail('REVISION_CONFLICT','Experiment capture basis changed; rebuild its observation');
 }
 const manifests=frontier.map(entry=>entry.manifest),knownRuns=new Set(manifests.map(m=>m.run.id));
 for(const manifest of manifests)for(const id of manifest.run.dependencies)if(!knownRuns.has(id))gaps.push({target:manifest.target,payloadId:id,reason:'Required run is outside the authorized frontier'});
 // Keep the selected closure we can actually observe, but qualify missing
 // runs as incomplete coverage. No candidate can use that incomplete index.
 const selected=new Set(core.captureRuns(manifests.map(m=>({...m,run:{...m.run,dependencies:m.run.dependencies.filter(id=>knownRuns.has(id))}}))));
 for(const entry of frontier){
  const {experiment,manifest,payloads}=entry;
  if(!experiment||!manifest||targetKey(experiment.target)!==targetKey(manifest.target)||experiment.id!==manifest.run.id||!Array.isArray(experiment.artifacts)||experiment.artifacts.length>128)fail('INVALID_ARGUMENT','Experiment roles must bind the actual bounded capture run');
  const packageKey=targetKey(experiment.target);
  if(packages.has(packageKey))fail('IDENTITY_CONFLICT','Duplicate experiment target');packages.add(packageKey);
  const roles=new Map();
  for(const artifact of experiment.artifacts){if(roles.has(artifact.id))fail('IDENTITY_CONFLICT','Duplicate artifact role');roles.set(artifact.id,artifact.role);}
  const roleOf=payload=>roles.get(payload.id)??(payload.parentTree?roles.get(payload.parentTree):undefined)??'unknown';
  const claims=new Set(manifest.claims.flatMap(claim=>claim.payloadIds));
  const requiredBy=new Set(payloads.flatMap(payload=>payload.requiredBy));
  const localIds=new Set(payloads.map(payload=>payload.id));
  const protectedRoots=payloads.filter(payload=>core.captureProtection(payload)||core.captureProtectedPath(payload.path)||core.housekeepingProtectedRole(roles.get(payload.id)??'unknown')).map(payload=>payload.path);
  if([...roles.keys()].some(id=>!localIds.has(id)))fail('NOT_FOUND','An artifact role names an unavailable member');
  if(!experiment.resumption||!Array.isArray(experiment.resumption.dependencies))fail('INVALID_ARGUMENT','An experiment needs its explicit resumption dependencies');
  for(const payload of payloads){
   const key=artifactKey(manifest.target,payload.id),role=roleOf(payload);
   if(byKey.has(key))fail('IDENTITY_CONFLICT','Duplicate artifact identity');
   const protection=excluded.has(packageKey)||protectedRoots.some(path=>payload.path===path||payload.path.startsWith(path+'/'));
   const retained=selected.has(manifest.run.id),terminal=['completed','cancelled'].includes(manifest.run.state);
   const root=core.housekeepingIndexRoot(role,retained,terminal,protection||claims.has(payload.id)||payload.requiredBy.length>0);
   const item={key,target:manifest.target,id:payload.id,role,path:payload.path,bytes:payload.bytes,selected:retained,terminal,sealed:entry.sealed===true,protected:protection,required:root,dependencies:payload.dependencies.map(id=>artifactKey(manifest.target,id)),requiredBy:[...payload.requiredBy]};
   items.push(item);byKey.set(key,item);
   for(const dependency of item.dependencies)edges.push({from:key,to:dependency,use:'runtime'});
  }
  for(const payload of payloads)if(payload.parentTree){
   const parent=byKey.get(artifactKey(manifest.target,payload.parentTree)),child=artifactKey(manifest.target,payload.id);
   if(!parent)gaps.push({target:manifest.target,payloadId:payload.parentTree,reason:'Selected member has no observed container'});
   else if(!parent.dependencies.includes(child))parent.dependencies.push(child);
  }
  // An original claim always retains its selected raw support, independently
  // of the producer's preferred classification or historical wording.
  for(const id of claims)if(!localIds.has(id))gaps.push({target:manifest.target,payloadId:id,reason:'Original claim support is outside the supplied frontier'});
  if(requiredBy.size>128)fail('LIMIT_EXCEEDED','Capture claim dependency frontier is too large');
  for(const dependency of experiment.resumption.dependencies){
   if(!uses.includes(dependency.use))fail('INVALID_ARGUMENT','Unknown artifact dependency use');
   const edge={from:packageKey,to:artifactKey(dependency.target,dependency.payloadId),use:dependency.use};
   if(dependency.use==='mention')mentions.push(edge);
   else if(core.housekeepingUseRoot(dependency.use))edges.push({...edge,original:true});
   else{
    // A package dependency is live only while a retained artifact from the
    // package is required; propagate that obligation in the closure below.
    for(const item of items.filter(item=>targetKey(item.target)===packageKey))edges.push({...edge,from:item.key});
   }
  }
  for(const witness of experiment.resumption.witnesses){
   const key=artifactKey(witness.artifact.target,witness.artifact.payloadId);
   // Original witnesses remain independent roots, even for an unselected run.
   edges.push({from:packageKey,to:key,use:'support',original:true});
  }
 }
 for(const edge of edges){
  if(!byKey.has(edge.to))gaps.push({key:edge.to,from:edge.from,use:edge.use,reason:'Required reference is missing or inaccessible in this frontier'});
  else{if(edge.original)byKey.get(edge.to).required=true;const from=byKey.get(edge.from);if(from&&!from.dependencies.includes(edge.to))from.dependencies.push(edge.to);}
 }
 const pending=items.filter(item=>item.required).map(item=>item.key),visited=new Set();
 while(pending.length){
  const key=pending.pop();if(visited.has(key))continue;visited.add(key);
  const item=byKey.get(key);if(!item)continue;item.required=true;
  for(const dependency of item.dependencies)if(byKey.has(dependency))pending.push(dependency);
 }
 const index={formatVersion:1,complete:complete&&gaps.length===0,frontier:frontier.map(({experiment,payloads})=>({target:experiment.target,manifestDigest:experiment.manifestDigest,payloadIds:payloads.map(payload=>payload.id)})),items,gaps,mentions,limitations:['Only the supplied authorized frontier; absence outside it proves no non-use.','Historical mentions do not keep bytes alive; original support, runnable dependencies, pins and actual readers have separate obligations.','No artifact classification or index grants effect authority or certifies unmodified external consumers.']};
 return {...index,inputDigest:digest({frontier,complete,excludedTargets}),digest:digest(index)};
}
