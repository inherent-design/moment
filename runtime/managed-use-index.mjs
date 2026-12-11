import {canonical,digest,DomainError} from './json.mjs';
import {managedEdge} from './semantic-core.mjs';

const key=ref=>canonical([ref.systemId,ref.contextId,ref.id]);

/** Rebuildable control-only index of the admitted work frontier. No pathname
 * discovery, body parsing, absent-edge authority, or historical reclassification.
 * Strong links to old heads are followed; historical mentions are not roots. */
export function buildManagedUseIndex(kernel,snapshot,access,{maximumBytes=1048576,maximumNodes=256}={}){
 const m=kernel.managed,scopes=new Map([[snapshot.context.id,{snapshot,access}]]),sources=new Map(),uses=[],mentions=[],gaps=[],pending=[],seen=new Set();let bytes=0,frontierCount=0,edges=0;
 const gap=(ref,reason)=>{if(gaps.length<128)gaps.push({ref,reason});};
 const enqueue=(stored,scope)=>{if(seen.has(key(stored.ref)))return;seen.add(key(stored.ref));if(seen.size>maximumNodes){gap(stored.ref,'Current dependency frontier exceeds its finite node bound');return;}pending.push({stored,scope});};
 for(const stream of Object.values(snapshot.controlState.streams??{})){
  try{const scope=m.scope(snapshot,stream.value.work,access,'incident.get',{incidentId:stream.value.work.incidentId});m.target(scope.snapshot,stream.value.work,scope.access);scopes.set(scope.snapshot.context.id,scope);}
  catch(error){if(!(error instanceof DomainError))throw error;gap(stream.ref,'A declared work context is inaccessible; its current obligations are unknown');}
 }
 frontier:for(const scope of scopes.values())for(const pointer of Object.values(scope.snapshot.controlState.currentWorkHeads??{})){
  if(++frontierCount>maximumNodes){gap(kernel.ref(scope.snapshot.context.id,pointer.id),'The admitted current-head frontier exceeds its finite bound');break frontier;}
  const stored=scope.snapshot.controlState.workHeads?.[pointer.id];
  try{
   if(!stored||!m.visible(scope.snapshot,stored,scope.access))throw new DomainError('NOT_FOUND','Current head is unavailable');
   const incident=m.target(scope.snapshot,stored.value.work,scope.access);
   if(pointer.incidentDigest!==incident.digest)gap(stored.ref,'Current incident differs from its selected evidence head');
   m.currentBasis(scope.snapshot,stored.value.basis,scope.access);enqueue(stored,scope);
  }catch(error){if(!(error instanceof DomainError))throw error;gap(stored?.ref??kernel.ref(scope.snapshot.context.id,pointer.id),'A current head or required source is inaccessible or stale');}
 }
 while(pending.length){
  const {stored,scope}=pending.shift(),head=stored.value;bytes+=Buffer.byteLength(canonical(stored));
  if(bytes>maximumBytes){gap(stored.ref,'Current dependency controls exceed their finite byte allowance');break;}
  sources.set(key(stored.ref),{ref:stored.ref,digest:stored.digest});
  for(const use of head.artifactUses??[]){
   const entry={head:stored.ref,run:use.run,rootIds:use.rootIds,use:use.use,requires:use.requires,reason:use.reason};
   (managedEdge({use:use.use})==='required'?uses:mentions).push(entry);
  }
  const links=[...head.required,...head.findings.flatMap(row=>row.support),...head.provisional.flatMap(row=>row.support)];
  for(const link of links){
   if(++edges>1024){gap(stored.ref,'The admitted dependency edge frontier exceeds its finite bound');pending.length=0;break;}
   const decision=managedEdge({use:link.use});if(decision==='historical'){mentions.push({head:stored.ref,ref:link.ref,use:link.use});continue;}
   if(decision!=='required'){gap(link.ref,'The current dependency has an unknown use role');continue;}
   try{
    const selected=m.scope(scope.snapshot,link.ref,scope.access,'control.get',{ref:link.ref}),value=m.resolve(selected.snapshot,link.ref,selected.access);
    if(!sources.has(key(value.ref)))bytes+=Buffer.byteLength(canonical(value));
    if(bytes>maximumBytes){gap(link.ref,'Positive dependency controls exceed the finite byte allowance');pending.length=0;break;}
    sources.set(key(value.ref),{ref:value.ref,digest:value.digest});
    const knownHead=selected.snapshot.controlState.workHeads?.[link.ref.id];
    if(knownHead){enqueue(knownHead,selected);continue;}
    // Producer metadata can support a finding without requiring all raw output.
    // Demand an explicit artifact-use mapping instead of guessing either way.
    if(selected.snapshot.controlState.streamRuns?.[link.ref.id]&&!(head.artifactUses??[]).some(use=>key(use.run)===key(link.ref)))gap(link.ref,'Positive producer reference lacks an explicit meaning-only or raw artifact-use mapping');
   }catch(error){if(!(error instanceof DomainError))throw error;gap(link.ref,'A positive current dependency is unavailable in the admitted frontier');}
  }
 }
 const basis={sources:[...sources.values()].sort((a,b)=>key(a.ref).localeCompare(key(b.ref))),contexts:[...scopes.keys()].sort(),uses,mentions,gaps};
 return {formatVersion:1,complete:gaps.length===0,digest:digest(basis),...basis,controlBytes:bytes,limitations:['Only current heads in the admitted producer/work contexts and their explicit positive head closure were examined.','Missing edges outside that frontier prove no non-use or disposal authority.','Historical mention does not itself promise raw bytes, an old environment, or permanent inode/ctime identity.']};
}
