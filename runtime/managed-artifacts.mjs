import {realpathSync,lstatSync} from 'node:fs';
import {relative,isAbsolute,sep,resolve} from 'node:path';
import {digest,canonical,fail,DomainError} from './json.mjs';
import * as core from './semantic-core.mjs';
import {observeParticipationPath,participationPaths,participationPathsOverlap} from './managed-resources.mjs';
import {observeManagedOutputScope} from './managed-output-scope.mjs';
import {capturePath} from './captures.mjs';

const same=(a,b)=>canonical(a)===canonical(b),targetKey=target=>digest([target.systemId,target.contextId,target.incidentId]).slice(7);
const inside=(root,path)=>{const part=relative(root,path);return part!=='..'&&!part.startsWith('..'+sep)&&!isAbsolute(part);};
const terminal=run=>['sealed','reviewed','settled'].includes(run.state)&&run.operation.childrenRetired;

/** Native namespace metadata only. Neither binding nor resolution enumerates,
 * copies, registers payload membership or grants retirement/loss authority. */
export class ManagedArtifacts {
 constructor(kernel,managed){this.k=kernel;this.m=managed;}
 validateFrontier(snapshot,head,access){
  const uses=head.artifactUses??[];
  if(uses.length>128||Buffer.byteLength(canonical(uses))>65536)fail('LIMIT_EXCEEDED','Select a bounded current artifact-use frontier');
  for(const use of uses){
   const scope=this.m.scope(snapshot,use.run,access,'control.get',{ref:use.run}),run=this.m.entry(scope.snapshot,'streamRuns',use.run.id,scope.access,{owner:true}).value;
   if(!use.reason.trim()||use.rootIds.length>128||new Set(use.rootIds).size!==use.rootIds.length||new Set(use.requires).size!==use.requires.length||use.use==='mention'&&use.requires.length||use.use!=='mention'&&!use.requires.length)fail('INVALID_ARGUMENT','Artifact use must distinguish meaning-only mention from explicit raw or identity requirements');
   if(use.rootIds.some(id=>!run.artifactIndex?.observedRoots?.some(root=>root.id===id)))fail('NOT_FOUND','An artifact-use root is not in its original native producer index');
   this.m.evidence(snapshot,use.evidence,access,true);
  }
  const frontier=head.artifactFrontier??[];
  if(frontier.length>64||Buffer.byteLength(canonical(frontier))>65536)fail('LIMIT_EXCEEDED','Select at most64 producer frontiers within64KiB; retain other scopes through explicit recovery references');
  const seen=new Set();
  for(const selection of frontier){
   const key=canonical(selection.run);if(seen.has(key))fail('INVALID_ARGUMENT','Select one disposition per exact producer run');seen.add(key);
   const scope=this.m.scope(snapshot,selection.run,access,'control.get',{ref:selection.run});
   const run=this.m.entry(scope.snapshot,'streamRuns',selection.run.id,scope.access,{owner:true}).value,stream=this.m.entry(scope.snapshot,'streams',run.streamId,scope.access).value;
   if(!this.m.sameWork(stream.work,head.work))fail('IDENTITY_CONFLICT','An artifact frontier cannot change another work purpose');
   const index=run.artifactIndex;
   if(!index||index.snapshotDigest!==selection.snapshotDigest||!['sealed','reviewed','settled'].includes(run.state)||!run.operation.childrenRetired||!index.observedRoots)fail('CAPABILITY_UNAVAILABLE','Artifact disposition needs its original complete native index and attributable settled producer; preserve missing or unknown observations');
   const ids=selection.roots.map(root=>root.id);
   if(ids.length>128||new Set(ids).size!==ids.length||!same([...ids].sort(),index.observedRoots.map(root=>root.id).sort()))fail('IDENTITY_CONFLICT','Artifact disposition must cover exactly its declared native root frontier');
   if(selection.keepers.length>256||!selection.limitations.length||selection.limitations.length>16||selection.limitations.some(text=>!text.trim()))fail('INVALID_ARGUMENT','Artifact frontier requires bounded keepers and explicit coverage/loss limitations');
   for(const root of selection.roots){
    if(!root.reason.trim()||root.releaseOf.length>64||new Set(root.releaseOf.map(canonical)).size!==root.releaseOf.length)fail('INVALID_ARGUMENT','Each artifact disposition needs a reason and distinct bounded obligation references');
    this.m.evidence(snapshot,root.evidence,access,true);for(const ref of root.releaseOf)this.m.resolve(snapshot,ref,access);
    const previous=run.outputContract?.roots.find(row=>row.id===root.id)?.requiredBy??[];
    if(root.disposition==='transient'&&!same(root.releaseOf.map(canonical).sort(),previous.map(canonical).sort()))fail('FORBIDDEN','A transient successor must explicitly account for every original declared obligation; a missing edge is not its release');
   }
   const paths=new Set();
   for(const keeper of selection.keepers){
    if(!keeper.path||keeper.path.startsWith('/')||keeper.path.includes('\\')||keeper.path.includes(String.fromCharCode(0))||keeper.path.split('/').some(part=>!part||part==='.'||part==='..')||paths.has(keeper.path))fail('INVALID_ARGUMENT','Keeper paths must be distinct confined names relative to the bound artifact namespace');
    paths.add(keeper.path);this.m.evidence(snapshot,keeper.evidence,access,true);
   }
  }
 }
 selected(snapshot,runId,outputId,access){
  try{return this.observeSelected(snapshot,runId,outputId,access);}catch(error){if(error instanceof DomainError)throw error;if(error.code)fail('CAPABILITY_UNAVAILABLE','Native artifact metadata is unavailable ('+error.code+'); no namespace binding changed','refresh');throw error;}
 }
 observeSelected(snapshot,runId,outputId,access){
  const run=this.m.entry(snapshot,'streamRuns',runId,access,{owner:true}).value,stream=this.m.entry(snapshot,'streams',run.streamId,access).value;
  this.m.target(snapshot,stream.work,access);
  const version=run.streamBasis&&this.m.entry(snapshot,'managedEvents',run.streamBasis.ref.id,access,{owner:true});
  if(!version||version.digest!==run.streamBasis.digest||version.value.kind!=='stream-version'||version.value.stream.value.id!==stream.id||version.value.stream.value.revision!==run.streamRevision||!version.value.checkout)fail('CAPABILITY_UNAVAILABLE','Original producer namespace observation is unavailable; retain historical evidence and qualify its source instead of following a mutable stream');
  const original=version.value.stream.value,recordedCheckout=version.value.checkout.value,latest=this.m.entry(snapshot,'checkouts',original.checkoutId,access).value;
  const checkout=latest.generation===recordedCheckout.generation&&same(latest.rootIdentity,recordedCheckout.rootIdentity)?latest:recordedCheckout;
  const observed=original.outputIdentities?.find(row=>row.id===outputId),candidate=stream.outputIdentities?.find(row=>row.id===outputId),sameOutput=observed&&candidate&&['device','inode','birthtimeNs'].every(key=>observed[key]===candidate[key]);
  const output=original.outputRoots.find(row=>row.id===outputId);
  if(!output||!observed)fail('INVALID_ARGUMENT','Select one natively observed output root');
  const selectedPath=sameOutput?candidate.realPath:inside(recordedCheckout.path,observed.realPath)?resolve(checkout.path,relative(recordedCheckout.path,observed.realPath)):observed.realPath;
  const policy=this.m.policy(snapshot),roots=snapshot.controlState.managedRoots?.current;
  if(!policy?.enabled||roots?.value.policyDigest!==digest(policy)||!roots.value.roots.some(root=>root.read&&inside(root.realPath,selectedPath)))fail('FORBIDDEN','Current native read policy does not admit this output namespace; no filesystem observation was made');
  this.m.readRoots(snapshot);
  const checkoutPath=realpathSync(checkout.path),native=lstatSync(checkoutPath,{bigint:true});
  if(String(native.dev)!==checkout.rootIdentity.device||String(native.ino)!==checkout.rootIdentity.inode||checkout.generation!==original.checkoutGeneration)fail('IDENTITY_CONFLICT','Artifact checkout identity/generation changed');
  if(this.m.projectRegistry)this.m.verifyProject(snapshot,checkout.projectId,{path:checkoutPath,commonDir:checkout.commonDir,commonDirIdentity:checkout.commonDirIdentity});
  const path=realpathSync(selectedPath);if(path!==selectedPath)fail('IDENTITY_CONFLICT','Artifact output path now resolves through an unexpected alias');
  const s=lstatSync(path,{bigint:true});
  if(!s.isDirectory()||String(s.dev)!==observed.device||String(s.ino)!==observed.inode||observed.birthtimeNs!==undefined&&String(s.birthtimeNs)!==observed.birthtimeNs)fail('IDENTITY_CONFLICT','Artifact output root differs from its original native observation');
  const selected=observeManagedOutputScope({storeRoot:this.m.nativeStoreRoot,checkout:{...checkout,path:checkoutPath},path,namespace:output.namespace,work:original.work,readRoots:this.m.readRoots(snapshot)});
  return {run,stream,checkout,...selected,location:{path,device:String(s.dev),inode:String(s.ino),birthtimeNs:String(s.birthtimeNs)}};
 }
 handle(method,snapshot,input,principal,access,control,revision){
  this.m.private(access);
  if(method==='artifact.bind'){
   if(Buffer.byteLength(canonical(input))>65536||input.evidence.sources.length>64)fail('LIMIT_EXCEEDED','Artifact binding requires at most64 source references within64KiB');
   this.k.ensureNewId(snapshot,input.id);this.m.target(snapshot,input.target,access);this.m.evidence(snapshot,input.evidence,access,true);
   const current=this.selected(snapshot,input.runId,input.outputId,access),policy=this.m.policy(snapshot),roots=snapshot.controlState.managedRoots?.current,policyRecord=snapshot.controlState.managedPolicies?.current;
   if(!policy?.enabled||!roots||roots.value.policyDigest!==digest(policy))fail('CAPABILITY_UNAVAILABLE','Artifact binding needs current adopted native roots');
   const realm=targetKey(input.target),heads=snapshot.controlState.artifactRootHeads??{},head=heads[realm];let previous;
   if(input.previous){
    this.k.local(input.previous,snapshot.context.id);previous=this.m.entry(snapshot,'artifactRoots',input.previous.id,access,{owner:true});
    const selectedHead=heads[realm+':'+previous.value.namespaceId]??head;
    if(selectedHead?.id!==previous.ref.id)fail('REVISION_CONFLICT','Rebind only the current locator of this artifact namespace; preserve its predecessor','refresh');
    const old=previous.value;
    const predecessor=this.m.entry(snapshot,'streamRuns',old.runId,access,{owner:true}).value,sameRun=old.runId===current.run.id&&old.runRequestDigest===current.run.requestDigest;
    const settledProducer=terminal(predecessor)&&predecessor.requestDigest===old.runRequestDigest&&['terminal','sealed','reviewed','settled'].includes(current.run.state)&&current.run.operation.childrenRetired;
    if(!(sameRun?terminal(current.run):settledProducer)||targetKey(old.target)!==targetKey(input.target)||old.streamId!==current.stream.id||old.outputId!==input.outputId||old.checkoutId!==current.checkout.id||old.checkoutGeneration!==current.checkout.generation||old.location.device!==current.location.device||old.location.inode!==current.location.inode||!/^(0|[1-9][0-9]{0,31})$/.test(old.location.birthtimeNs??'')||BigInt(old.location.birthtimeNs)<=0n||old.location.birthtimeNs!==current.location.birthtimeNs||!same(old.relativePath,current.parts))fail('IDENTITY_CONFLICT','A namespace successor needs attributable settled producer receipts, the same checkout and the same physical output object; replacement/reconstruction requires separate admission');
   }
   if(head){
    const known=new Set([head.id,...Object.entries(heads).filter(([key])=>key.startsWith(realm+':')).map(([,value])=>value.id)]);
    for(const id of known){const old=this.m.entry(snapshot,'artifactRoots',id,access,{owner:true}).value;
     if(previous&&old.namespaceId===previous.value.namespaceId)continue;
     if(inside(old.location.path,current.location.path)||inside(current.location.path,old.location.path)||old.location.device===current.location.device&&old.location.inode===current.location.inode&&old.location.birthtimeNs===current.location.birthtimeNs)fail('IDENTITY_CONFLICT','A known artifact namespace overlaps this physical output; preserve its identity and qualify its explicit successor');
    }
   }
   if(previous&&(!same(previous.value.nativeScope?.kind??null,current.nativeScope?.kind??null)||current.nativeScope&&['device','inode','birthtimeNs'].some(key=>previous.value.nativeScope.anchor[key]!==current.nativeScope.anchor[key])))fail('IDENTITY_CONFLICT','A namespace successor cannot replace its canonical anchor identity or namespace class');
   const value={formatVersion:1,id:input.id,namespaceId:previous?.value.namespaceId??input.id,namespace:'managed/'+(previous?.value.namespaceId??input.id),target:input.target,work:current.stream.work,runId:current.run.id,runRequestDigest:current.run.requestDigest,streamId:current.stream.id,streamRevision:current.run.streamRevision,checkoutId:current.checkout.id,checkoutGeneration:current.checkout.generation,outputId:input.outputId,relativePath:current.parts,...(current.nativeScope?{nativeScope:current.nativeScope}:{}),location:current.location,policy:{ref:policyRecord.ref,digest:policyRecord.digest},roots:{ref:roots.ref,digest:roots.digest},...(previous?{previous:previous.ref}:{}),evidence:input.evidence};
   if(head){const legacy=this.m.entry(snapshot,'artifactRoots',head.id,access,{owner:true}).value;if(!heads[realm+':'+legacy.namespaceId])control('artifactRootHeads',realm+':'+legacy.namespaceId,head);}
   const stored=this.m.put(snapshot,'artifactRoots',input.id,value,principal,control,revision);control('artifactRootHeads',realm,{id:input.id});control('artifactRootHeads',realm+':'+value.namespaceId,{id:input.id});return stored;
  }
  const binding=this.m.entry(snapshot,'artifactRoots',input.id,access,{owner:true}),heads=snapshot.controlState.artifactRootHeads??{},head=heads[targetKey(binding.value.target)+':'+binding.value.namespaceId]??heads[targetKey(binding.value.target)],currentBinding=head?this.m.entry(snapshot,'artifactRoots',head.id,access,{owner:true}):undefined;
  if(!currentBinding||binding.value.namespaceId!==currentBinding.value.namespaceId)fail('IDENTITY_CONFLICT','Artifact namespace has no matching current locator');
  this.m.target(snapshot,currentBinding.value.target,access);this.m.target(snapshot,currentBinding.value.work,access);
  const value=currentBinding.value,policy=this.m.policy(snapshot),reasons=[],limits=['Namespace permission is not artifact coverage, release, reader/claim closure, loss admission or a native effect plan.','Root identity is a cooperative observation, not OS writer isolation. Historical locators and original receipts remain unchanged.'];
  let location;
  try{
   if(!policy?.enabled)fail('FORBIDDEN','Managed host policy is disabled');
   const observed=snapshot.controlState.managedRoots?.current;if(observed?.value.policyDigest!==digest(policy))fail('REVISION_CONFLICT','Native managed roots need current policy observation');
   const permission=observed.value.roots.some(root=>root.read&&root[input.effect==='read'?'read':input.effect==='produce'?'produce':'retire']&&inside(root.realPath,value.location.path));
   if(!permission)fail('FORBIDDEN','Current policy withdrew this artifact namespace permission');
   this.m.readRoots(snapshot);
   const path=realpathSync(value.location.path),s=lstatSync(path,{bigint:true});if(!/^(0|[1-9][0-9]{0,31})$/.test(value.location.birthtimeNs??'')||BigInt(value.location.birthtimeNs)<=0n)fail('CAPABILITY_UNAVAILABLE','Native directory creation identity is unavailable; qualify a supported locator without guessing object continuity');if(path!==value.location.path||!s.isDirectory()||String(s.dev)!==value.location.device||String(s.ino)!==value.location.inode||String(s.birthtimeNs)!==value.location.birthtimeNs)fail('IDENTITY_CONFLICT','Current artifact locator was replaced or moved; retain old evidence and qualify its locator update');
   if(value.nativeScope){const anchor=value.nativeScope.anchor,a=lstatSync(anchor.path,{bigint:true});if(!a.isDirectory()||a.isSymbolicLink()||realpathSync(anchor.path)!==anchor.path||String(a.dev)!==anchor.device||String(a.ino)!==anchor.inode||String(a.birthtimeNs)!==anchor.birthtimeNs||capturePath(anchor.path,value.relativePath.join('/'))!==path)fail('IDENTITY_CONFLICT','Current canonical artifact anchor differs from its original bound namespace');}
   if(input.effect!=='read'){
    const selected=this.selected(snapshot,binding.value.runId,binding.value.outputId,access);
    if(!same(selected.location,value.location))fail('IDENTITY_CONFLICT','Artifact stream now selects another physical root');
    if(input.effect==='produce'&&(!policy.defaults.production||!selected.stream.enabled||!['admitted','started'].includes(selected.run.state)))fail('FORBIDDEN','The current producer run does not admit new production');
    const protectedPath=value.relativePath[0].toLowerCase()==='.git'?value.relativePath.slice(2).join('/'):value.relativePath.join('/');
    if(input.effect==='retire'&&(!policy.defaults.retirement||!selected.stream.enabled||!terminal(selected.run)||!selected.stream.retention.meaningLossAcknowledged||core.captureProtectedPath(protectedPath)))fail('FORBIDDEN','Namespace retirement remains held by current run, policy, disabled stream or protected-role scope');
    if(input.effect==='retire'){
     if(input.review){
      if(!this.m.nativeLifecycleReview)fail('CAPABILITY_UNAVAILABLE','Current native lifecycle-review qualification is not loaded');
      this.m.nativeLifecycleReview(snapshot,input.review,binding,access,input.roots);
     }
     if(!selected.run.profile||!same(selected.run.profile,selected.stream.profile))fail('CAPABILITY_UNAVAILABLE','The original producer profile is unavailable or differs from the current stream; preserve its historical meaning and qualify compatibility before retirement');
     if(!policy.profiles.some(profile=>same(profile,selected.stream.profile)))fail('FORBIDDEN','The original producer profile has no current compatibility admission');
     const overlaps=path=>inside(path,value.location.path)||inside(value.location.path,path);
     const streamPaths=stream=>[...(stream?.outputIdentities??[]).map(root=>root.realPath),...(stream?.outputRoots??[]).map(root=>resolve(root.path))];
     if(Object.values(snapshot.controlState.streamRuns??{}).some(row=>!['sealed','settled','reviewed'].includes(row.value.state)&&streamPaths(snapshot.controlState.streams?.[row.value.streamId]?.value).some(overlaps)))fail('FORBIDDEN','A known unsettled producer retains this output namespace');
     const namespaceScope=observeParticipationPath(selected.location.path,[],true);
     if(Object.values(snapshot.controlState.participations??{}).some(({value:p})=>{if(p.state==='released'||!['edit','publish','produce','retire'].includes(p.role)||!p.resources.some(r=>r.kind!=='record'))return false;const paths=participationPaths(p);return !paths||paths.some(path=>participationPathsOverlap(path,namespaceScope));}))fail('FORBIDDEN','A known cooperative writer still retains this namespace; release only its actual settled participation');
    }
   }
   location=value.location;
  }catch(error){if(!error.code)throw error;reasons.push(error.code+': '+error.message);}
  const historical=binding.ref.id!==currentBinding.ref.id||currentBinding.value.policy.digest!==snapshot.controlState.managedPolicies?.current?.digest;
  if(historical)reasons.push('The original binding basis is historical; the current locator and current native permission were checked separately');
  return {scope:'namespace-only',binding,currentBinding,state:!location?'held':historical?'historical':'current',admitted:!!location,effect:input.effect,...(location?{location}:{}),reasons,limitations:limits};
 }
}
