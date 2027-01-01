import {randomUUID} from 'node:crypto';
import {lstatSync,realpathSync,statfsSync} from 'node:fs';
import {isAbsolute,resolve,relative,sep,join} from 'node:path';
import {canonical,digest,fail,DomainError,failReadBudget} from './json.mjs';
import {observeCheckoutLocation,ownsMain} from './projects.mjs';
import {sealCursor,openCursor} from './cursors.mjs';
import {boundLimits} from './authority.mjs';
import * as core from './semantic-core.mjs';
import {basisReference,supportChanged} from './work-support.mjs';
import {ManagedArtifacts} from './managed-artifacts.mjs';
import {buildManagedUseIndex} from './managed-use-index.mjs';
import {managedProducerProfiles,qualifyProducerOutput,producerOutputRefs} from './managed-profiles.mjs';
import {observeParticipationPath,participationPaths,participationPathsOverlap} from './managed-resources.mjs';
import {validateCohortLimits} from './capture-cohort-limits.mjs';

const managedFeatures=Object.freeze(['memory','guidance','preparation','production','retirement']);
const managedProfileNames=Object.freeze(['native-command','gradle-java','native-review','node-web','edge-deployment','cargo-package','formal-model']);
export const managedDefaultResources=Object.freeze({maximumResidentSessions:128,maximumResidentStreams:64,maximumPendingEvents:64,maximumPreparationsPerHour:16,maximumControlBytes:33554432,maximumSourceBytes:65536,maximumOutputBytes:65536,maximumScratchBytes:8388608,minimumAvailableBytes:2147483648,maximumActiveMillis:1200000,maximumInvocationMillis:180000,inference:{concurrentExecutions:1,cpuMillis:100000,memoryBytes:402653184,outputBytes:65536,modelTokens:16384,apiSpendMicrounits:0,currency:'USD'}});
export const managedDefaultProducerResources=Object.freeze({maximumMillis:3600000,maximumConsoleBytes:16777216,maximumForecastBytes:8589934592,minimumAvailableBytes:2147483648,recoveryBytes:33554432});
const sessionKey=session=>digest(session).slice(7);
const uuidFrom=value=>{const v=digest(value).slice(7,39);return `${v.slice(0,8)}-${v.slice(8,12)}-${v.slice(12,16)}-${v.slice(16,20)}-${v.slice(20)}`;};
const same=(a,b)=>canonical(a)===canonical(b);
export const sameManagedWork=(a,b)=>!!a&&!!b&&a.systemId===b.systemId&&a.contextId===b.contextId&&a.incidentId===b.incidentId;
const objects=(snapshot,namespace)=>Object.values(snapshot.controlState[namespace]??{});
const refs=head=>[...head.required,...head.findings.flatMap(item=>item.support),...head.provisional.flatMap(item=>item.support)].map(item=>item.ref).concat((head.artifactFrontier??[]).flatMap(selection=>[selection.run,...selection.roots.flatMap(root=>[...root.releaseOf,...root.evidence.sources]),...selection.keepers.flatMap(keeper=>keeper.evidence.sources)]),(head.artifactUses??[]).flatMap(use=>[use.run,...use.evidence.sources]));
const refKey=ref=>`ref:${ref.systemId}/${ref.contextId}/${ref.id}`;
const inside=(root,path)=>{const r=relative(root,path);return !isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+sep);};
function problem(code,message,path,retry='never') {const error=new DomainError(code,message,retry);error.details={path};throw error;}
function bounded(value,max,label){if(Buffer.byteLength(canonical(value))>max)problem('LIMIT_EXCEEDED',label+' exceeds its byte bound',label);}
function resources(value){
 for(const [name,n] of Object.entries(value))if(name!=='inference'&&(!Number.isSafeInteger(n)||n<1))problem('INVALID_ARGUMENT','Resource bounds must be positive safe integers','/resources/'+name);
 if(value.maximumResidentSessions>4096||value.maximumResidentStreams>4096||value.maximumPendingEvents>4096||value.maximumPreparationsPerHour>1024||value.maximumControlBytes>67108864||value.maximumInvocationMillis>value.maximumActiveMillis)fail('LIMIT_EXCEEDED','Managed resources exceed the supported resident/control/time envelope');
 boundLimits(value.inference,value.inference);return value;
}
function nativeResources(value){
 if(Object.keys(value).length!==5||Object.entries(value).some(([name,n])=>!['maximumMillis','maximumConsoleBytes','maximumForecastBytes','minimumAvailableBytes','recoveryBytes'].includes(name)||!Number.isSafeInteger(n)||n<0)||value.maximumMillis<1||value.maximumMillis>86400000||value.maximumConsoleBytes<1024||value.maximumConsoleBytes>1073741824||value.maximumForecastBytes<1||value.maximumForecastBytes>1099511627776)fail('INVALID_ARGUMENT','Select a finite independent native-producer time, console, forecast and recovery frame');return value;
}
function retirementResources(value,host){
 validateCohortLimits(value.limits);
 if(!Number.isSafeInteger(value.maximumGenerationFiles)||value.maximumGenerationFiles<1||value.maximumGenerationFiles>65536||!Number.isSafeInteger(value.maximumCalls)||value.maximumCalls<1||value.maximumCalls>4096||!Number.isSafeInteger(value.maximumCampaignMillis)||value.maximumCampaignMillis<value.limits.maximumMillis||value.maximumCampaignMillis>86400000)fail('INVALID_ARGUMENT','Adopt finite native retirement generation, call and campaign bounds');
 if(value.limits.minimumFreeBytes<host.resources.minimumAvailableBytes)fail('FORBIDDEN','Native retirement cannot lower the independently adopted host free-space reserve');
}

/** Semantic state stays in the existing kernel transaction. Native observations
 * enter through ports, never through a caller's label or Boolean permission. */
export class ManagedWork {
 constructor(kernel){this.k=kernel;this.artifacts=new ManagedArtifacts(kernel,this);}
 sameWork(a,b){return sameManagedWork(a,b);}
 policy(snapshot){return snapshot.controlState.managedPolicies?.current?.value;}
 resourceScope(snapshot,resource,access){
  const basis=[],paths=[];
  const source=stored=>basis.push({key:refKey(stored.ref),revision:stored.digest});
  const checkout=id=>{const c=this.entry(snapshot,'checkouts',id,access);source(c);const s=lstatSync(c.value.path,{bigint:true});if(s.isSymbolicLink()||!s.isDirectory()||String(s.dev)!==c.value.rootIdentity.device||String(s.ino)!==c.value.rootIdentity.inode)fail('REVISION_CONFLICT','Checkout object was replaced','refresh');return c.value;};
  if(resource.kind==='record'){source(this.resolve(snapshot,resource.ref,access));}
  else if(resource.kind==='checkout'){
   const c=checkout(resource.checkoutId);if(c.generation!==resource.generation)fail('REVISION_CONFLICT','Checkout generation changed','refresh');
   paths.push(observeParticipationPath(c.path,resource.components,resource.recursive));
  }else if(resource.kind==='stream'){
   const stored=this.entry(snapshot,'streams',resource.streamId,access),stream=stored.value;this.target(snapshot,stream.work,access);source(stored);
   if(stream.revision!==resource.revision)fail('REVISION_CONFLICT','Stream scope changed','refresh');
   const c=checkout(stream.checkoutId);if(c.generation!==stream.checkoutGeneration)fail('REVISION_CONFLICT','Stream checkout generation changed','refresh');
   for(const root of stream.outputRoots){
    const native=stream.outputIdentities?.find(row=>row.id===root.id);if(!native)fail('CAPABILITY_UNAVAILABLE','Stream has no original native root observation');
    const s=lstatSync(native.realPath,{bigint:true});if(!s.isDirectory()||s.isSymbolicLink()||String(s.dev)!==native.device||String(s.ino)!==native.inode||String(s.birthtimeNs)!==native.birthtimeNs||realpathSync(root.path)!==native.realPath)fail('REVISION_CONFLICT','Stream output root changed','refresh');
    const observed=inside(c.path,native.realPath)?observeParticipationPath(c.path,relative(c.path,native.realPath).split(sep).filter(Boolean),true):observeParticipationPath(native.realPath,[],true);
    paths.push(observed);if(resolve(root.path)!==observed.path)paths.push({...observed,path:resolve(root.path)});
   }
  }else{this.target(snapshot,resource.target,access);fail('CAPABILITY_UNAVAILABLE','Artifact participation requires the current native capture-reader adapter');}
  return {resource,basis,paths};
 }
 processingSessions(snapshot){return new Set(objects(snapshot,'streamRuns').filter(item=>!['sealed','reviewed','settled'].includes(item.value.state)).map(item=>sessionKey(item.value.session)));}
 readRoots(snapshot,projectId){
  const policy=this.policy(snapshot),observed=snapshot.controlState.managedRoots?.current?.value;
  if(!policy?.enabled||!observed||observed.policyDigest!==digest(policy))fail('CAPABILITY_UNAVAILABLE','Managed filesystem roots need a current native observation');
  return observed.roots.filter(root=>root.read&&(!projectId||!root.projectId||root.projectId===projectId)).map(root=>{
   let real,s;
   try{real=realpathSync(root.path);s=lstatSync(real,{bigint:true});}
   catch(error){
    if(['ENOENT','ENOTDIR','EACCES','ELOOP','EPERM'].includes(error.code))
     fail('CAPABILITY_UNAVAILABLE','An admitted root is no longer accessible. Review its policy and location.');
    throw error;
   }
   if(real!==root.realPath||String(s.dev)!==root.device||String(s.ino)!==root.inode||!s.isDirectory())
    fail('IDENTITY_CONFLICT','An admitted managed root was replaced; review its new identity');
   return real;
  });
 }
 entry(snapshot,namespace,id,access,{owner=false}={}){
  const item=snapshot.controlState[namespace]?.[id];
  if(!item||owner&&!access.operator||!access.canRead(item.ref))fail('NOT_FOUND','Selected managed work is unavailable');return item;
 }
 private(access){if(!access.operator)fail('FORBIDDEN','Private session and host policy operations require the local owner');}
 scope(snapshot,ref,access,method,input={}){
  if(ref.systemId!==this.k.store.systemId)fail('NOT_FOUND','The selected reference belongs to another system');
  if(ref.contextId===snapshot.context.id)return {snapshot,access};
  // A local grant is never reused in another context. Only the authenticated
  // host owner may request an independently authorized foreign read.
  this.private(access);let foreign=this.readFrame?.get(ref.contextId);
  if(!foreign){foreign=this.k.store.read(ref.contextId);this.readFrame?.set(ref.contextId,foreign);}
  const qualified=this.k.authorize(foreign,method,this.k.ownerId,{contextId:ref.contextId,...input});
  if(!qualified.operator)fail('NOT_FOUND','The selected work has no admitted owner binding');
  return {snapshot:foreign,access:qualified};
 }
 resolve(snapshot,ref,access){
  const selected=this.scope(snapshot,ref,access,'control.get',{ref});
  if(!selected.access.canRead(ref))fail('NOT_FOUND','Source basis is unavailable');
  this.k.managed.guardControl(selected.snapshot,ref,selected.access);return this.k.lookup(selected.snapshot,ref);
 }
 target(snapshot,target,access){
  const selected=this.scope(snapshot,target,access,'incident.get',{incidentId:target.incidentId});
  if(target.contextId===snapshot.context.id){const leaf=access.chain?.[0],principal=access.operator?this.k.ownerId:leaf?.principalId;if(!principal)fail('FORBIDDEN','Work lookup requires its current authenticated reader');selected.access=this.k.authorize(snapshot,'incident.get',principal,{contextId:snapshot.context.id,incidentId:target.incidentId},access.operator?undefined:this.k.ref(snapshot.context.id,leaf.id));}
  if(target.projectId){if(!this.projectAssociation)fail('CAPABILITY_UNAVAILABLE','Work project association requires its native registry reader');if(!this.projectAssociation(target))fail('NOT_FOUND','Project and work association is unavailable');}
  if(target.projectId&&this.readFrame)this.readFrame.projectUsed=true;
  const incident=selected.snapshot.controlState.incidents?.[target.incidentId];
  if(!incident||!selected.access.canIncident(target.incidentId)||!this.k.incidentVisible(incident,selected.access))fail('NOT_FOUND','Selected work is inaccessible');return incident;
 }
 evidence(snapshot,evidence,access,required=false){
  if(!core.executionEvidence(required,evidence.sources))fail('INVALID_ARGUMENT','Managed work requires attributable source evidence');
  for(const ref of evidence.sources)this.resolve(snapshot,ref,access);
 }
 requestAccess(snapshot,method,input,access){
  const scoped=['managed.configure','managed.status','checkout.observe','session.attach','session.bind','session.read','session.close','participation.claim','participation.release','stream.configure','stream.begin','stream.observe','stream.seal','artifact.bind','artifact.resolve'];
  if(scoped.includes(method)){
   const realm=this.coordinationContext?.();if(realm&&realm!==snapshot.context.id)problem('INVALID_ARGUMENT','Use the adopted host coordination context','/contextId');
   if(method!=='managed.status'||input.session)this.private(access);
  }
  const work=input.work??input.head?.work??input.stream?.work;
  if(work)this.target(snapshot,work,access);
 }
 put(snapshot,namespace,key,value,principal,control,revision,id=value.id??key){
  const old=snapshot.controlState[namespace]?.[key];if(!old)this.k.ensureNewId(snapshot,id);
  const stored=this.k.stored(snapshot.context.id,value,revision,principal,id);control(namespace,key,stored);return stored;
 }
 currentBasis(snapshot,required,access,dependencies=[]){
  if(required.length>256)fail('LIMIT_EXCEEDED','Select at most256 source dependencies');
  const actual=[];
  for(const item of required){
   const ref=basisReference(item.key,{systemId:this.k.store.systemId,contextId:snapshot.context.id});
   const revision=item.key.startsWith('checkout:')?digest(this.entry(snapshot,'checkouts',ref.id,access).value):this.resolve(snapshot,ref,access).digest;
   actual.push({key:item.key,revision});
  }
  if(!core.compositionFresh(required,actual))fail('REVISION_CONFLICT','Declared source basis changed; read current evidence','refresh');
  for(const ref of dependencies)if(!required.some(item=>item.key===refKey(ref)))fail('INVALID_ARGUMENT','Declare the complete selected support basis');
 }
 observe(snapshot,input,access){
  this.private(access);const policy=this.policy(snapshot);
  if(!policy?.enabled||!policy.roots.some(root=>root.read&&inside(resolve(root.path),resolve(input.location))))fail('FORBIDDEN','Checkout observation is outside the admitted read roots');
  if(!isAbsolute(input.location))fail('INVALID_ARGUMENT','Checkout location must be absolute');
  const actual=this.identifyCheckout(snapshot,input.projectId,input.location),rootIdentity=actual.rootIdentity;
  const value={id:input.checkoutId,systemId:this.k.store.systemId,projectId:input.projectId,path:actual.path,kind:actual.kind,rootIdentity,status:'current',evidence:input.evidence};
  if(actual.commonDir){
   value.commonDir=actual.commonDir;value.commonDirIdentity=actual.commonDirIdentity;
  }
  if(actual.gitDir){value.gitDir=actual.gitDir;value.gitDirIdentity=actual.gitDirIdentity;}
  if(actual.head)value.head=actual.head;
  const old=snapshot.controlState.checkouts?.[input.checkoutId]?.value;
  if(old&&old.projectId!==input.projectId)fail('IDENTITY_CONFLICT','A checkout cannot change project identity');
  value.generation=old?core.counterAdd(old.generation,same(old.rootIdentity,rootIdentity)&&same(old.commonDirIdentity??null,value.commonDirIdentity??null)?0:1,'Checkout generation'):1;
  return value;
 }
 // Discovery, launch and artifact binding all need a native checkout.
 // Never requalify from the stored common directory alone.
 identifyCheckout(snapshot,projectId,location){
  const roots=this.readRoots(snapshot,projectId);
  const aliases=this.policy(snapshot).roots.filter(root=>root.read&&(!root.projectId||root.projectId===projectId)).map(root=>root.path);
  if(!roots.length)fail('FORBIDDEN','The project has no admitted read root.');
  const locations=this.projectRegistry?this.projectLocations(projectId,roots,aliases):undefined;
  const directories=locations?.filter(l=>l.kind==='directory').map(l=>l.path);
  const actual=observeCheckoutLocation(location,roots,{aliases,directories});
  if(locations)this.verifyProject(locations,actual,roots,aliases);
  return actual;
 }
 recheckCheckout(snapshot,checkout){
  const current=this.identifyCheckout(snapshot,checkout.projectId,checkout.path);
  for(const key of ['path','kind','rootIdentity','gitDir','gitDirIdentity','commonDir','commonDirIdentity'])
   if(!same(current[key]??null,checkout[key]??null))fail('IDENTITY_CONFLICT','The observed checkout changed. Review the project and its checkout again.');
 }
 projectLocations(projectId,roots,aliases){
  const registry=this.projectRegistry();if(registry.systemId!==this.k.store.systemId||registry.projects.length>256)fail('IDENTITY_CONFLICT','Project registry has an unsupported identity or bound');
  const selected=registry.projects.find(project=>project.id===projectId);if(!selected||!Array.isArray(selected.locations)||selected.locations.length>64)fail('NOT_FOUND','Register the selected project location before observing its checkout');
  const locations=[];
  for(const entry of selected.locations){
   if(!isAbsolute(entry.path)||![...roots,...aliases].some(root=>inside(root,entry.path)))continue;
   let path;try{path=realpathSync(entry.path);}catch(error){if(error.code==='ENOENT')continue;throw error;}
   if(roots.some(root=>inside(root,path)))locations.push({path,kind:entry.kind});
  }
  return locations;
 }
 verifyProject(locations,actual,roots,aliases){
  if(locations.some(l=>l.path===actual.path))return;
  const checkout=c=>c.gitDir!==c.commonDir||c.gitDir===join(c.path,'.git');
  for(const {path,kind} of locations){
   if(!actual.commonDir||!checkout(actual))break;
   if(kind==='git-worktree'&&ownsMain(path,actual.commonDir))return;
   const observed=observeCheckoutLocation(path,roots,{aliases,directories:[path]});
   if(observed.path===path&&observed.commonDir===actual.commonDir&&checkout(observed)&&same(observed.commonDirIdentity,actual.commonDirIdentity))return;
  }
  fail('IDENTITY_CONFLICT','Checkout is not independently associated with this project; register a clone or relocated root explicitly');
 }
 sameEnrollment(feature,subscription){
  return feature.basis.some(b=>b.key==='memory-enrollment'&&b.revision===String(subscription.revision));
 }
 featureStatus(policy,observation,overrides,coverage={}){
  return managedFeatures.map(feature=>{
   const requested=!!policy?.enabled&&policy.defaults[feature]&&overrides?.[feature]!=='disabled';
   const loaded=coverage[feature]===true,scope=coverage.scopes?.[feature]??feature==='memory';
   const decision=core.managedEnrollment({kind:observation.sessionKind,authenticated:coverage.authenticated===true,policy:requested,off:overrides?.[feature]==='disabled',capability:loaded,budget:coverage.budget!==false});
   const admitted=decision==='enabled'&&scope,observed=admitted&&coverage.observedFeatures?.includes(feature)===true;
   const reason=decision==='enabled'&&!scope?'scope-required':decision;
   const partial=admitted&&coverage.partialFeatures?.includes(feature),gaps=partial?['Ordinary unwrapped tools, escaped children and remote effects remain outside the foreground producer observation']:[];
   const basis=policy?[{key:'managed-policy',revision:digest(policy)}]:[];
   if(feature==='memory'&&coverage.subscription)basis.push({key:'memory-enrollment',revision:String(coverage.subscription.revision)});
   return {feature,requested,configured:!!policy,admitted,loaded,observed,state:admitted?(partial?'partial':'ready'):reason==='scope-required'?'awaiting-scope':decision==='off-explicit'||decision==='excluded-kind'||!requested?'off':decision==='awaiting-host'?'awaiting-host':decision==='resource-held'?'held':'unavailable',reasonCode:partial?'foreground-port-only':reason,reason:admitted?(partial?'The native foreground producer port is available; ambient tools remain uncovered':'Qualified current integration is available'):reason==='scope-required'?'Select the applicable work, source or producer stream':decision==='awaiting-host'?'Awaiting an actual qualified host event':decision,basis,omitted:[...(observed?[]:['No actual event coverage established for this feature']),...gaps]};
  });
 }
 visible(snapshot,stored,access){
  if(!access.canRead(stored.ref))return false;
  const value=stored.value;
  if(value.session&&!access.operator)return false;
  const work=value.work;if(work)try{this.target(snapshot,work,access);}catch(error){if(error instanceof DomainError)return false;throw error;}
  const links=[...(value.evidence?.sources??[]),...producerOutputRefs(value.outputContract),...(value.formatVersion===1&&Array.isArray(value.findings)&&Array.isArray(value.required)?refs(value):[]),...(Array.isArray(value.previous)?value.previous:[]),...(value.selectedHistory??[])];return links.every(ref=>{try{const selected=this.scope(snapshot,ref,access,'control.get',{ref});return selected.access.canRead(ref);}catch(error){if(error instanceof DomainError)return false;throw error;}});
 }
 // A discovery page can mention one selected publication. It cannot
 // follow a link into another context or borrow managed.status authority.
 workspaceRecording(snapshot,incident,principal,boundGrant){
  const heads=incident.value.continuation.map(ref=>snapshot.controlState.workHeads?.[ref.id]).filter(Boolean);
  if(heads.length!==1)return;
  const [{value,ref,revision}]=heads,{work,pendingOperations}=value;
  if(!sameManagedWork(work,{...incident.ref,incidentId:incident.ref.id})||
     !incident.value.continuation.some(r=>same(r,ref)))return;
  try{
   const access=this.k.authorize(snapshot,'control.get',principal,{contextId:snapshot.context.id,ref},boundGrant);
   const links=[...refs(value),...value.evidence.sources,...pendingOperations,...value.history];
   if(!links.every(r=>r.systemId===ref.systemId&&r.contextId===ref.contextId&&access.canRead(r)))return;
   this.guardControl(snapshot,ref,access);
   return {id:ref.id,revision,state:value.state,pending:pendingOperations.length,...(work.projectId?{projectId:work.projectId}:{})};
  }catch(error){if(!(error instanceof DomainError))throw error;}
 }
 guardControl(snapshot,ref,access){
  for(const name of ['managedSessions','managedPolicies','managedRoots','managedEvents','artifactRoots'])if(objects(snapshot,name).some(item=>item.ref?.id===ref.id))this.private(access);
  for(const name of ['workHeads','workHistories','streams','streamRuns','participations','incidentReopenings','artifactRoots']){
   const item=objects(snapshot,name).find(item=>item.ref?.id===ref.id);if(item&&!this.visible(snapshot,item,access))fail('NOT_FOUND','Managed record dependencies are inaccessible');
  }
 }
 contestedSupport(snapshot,head,principal,access){
  const contextId=snapshot.context.id,sources=new Set(),named=new Set();
  for(const {key} of head.value.basis){
   if(key.startsWith('checkout:'))continue;
   const ref=basisReference(key,head.value.work);
   if(ref.contextId!==contextId)fail('NOT_FOUND','A required source needs its own context');
   sources.add(ref.id);
  }
  if(!sources.size)return false;
  const ids=new Set(sources);
  // An assertion has a stable body even after withdrawal. Find it through
  // its record, then require that exact assertion in the authorized result.
  for(const {assertion} of snapshot.assertions)if(ids.has(assertion.ref.id)){
   named.add(assertion.ref.id);
   ids.add(assertion.value.record.id);
  }
  // Control and incident versions were already checked by currentBasis.
  const records=snapshot.records.filter(r=>ids.has(r.ref.id)).map(r=>r.ref.id);
  const grant=access.operator?undefined:this.k.ref(contextId,access.chain[0].id);
  for(let i=0;i<records.length;i+=100){
   const input={contextId,selector:{ids:records.slice(i,i+100),assertionStatus:'any'},limit:100};
   const reader=this.k.authorize(snapshot,'graph.query',principal,input,grant);
   const {items}=this.k.query(snapshot,input,principal,reader);
   if(items.length!==input.selector.ids.length)fail('NOT_FOUND','A required record is unavailable');
   for(const {record,support} of items){
    if(sources.has(record.ref.id)&&supportChanged(head,support))return true;
    for(const row of support){
     const {assertion}=row;
     if(named.delete(assertion.ref.id)&&supportChanged(head,[row]))return true;
    }
   }
  }
  if(named.size)fail('NOT_FOUND','A required assertion is unavailable');
  return false;
 }
 status(snapshot,input,principal,access){
  const previous=this.readFrame;this.readFrame=new Map([[snapshot.context.id,snapshot]]);
  try{return this.statusPage(snapshot,input,principal,access);}finally{this.readFrame=previous;}
 }
 statusPage(snapshot,input,principal,access){
  if(input.session||input.checkoutLocation)this.private(access);
  if(input.checkoutLocation&&!input.work?.projectId)
   fail('INVALID_ARGUMENT','Select work with a project for checkout observation.');
  let selected=input.session?snapshot.controlState.managedSessions?.[sessionKey(input.session)]?.value:undefined;
  const native=input.session&&this.nativeState?.(input.session);
  const focus=native?(native.focus?.revision??0):null,subscription=native?.subscription;
  if(selected?.binding?.state==='current'&&native&&selected.focusRevision!==focus){selected={...selected,binding:{...selected.binding,state:'superseded',reason:'Native memory focus changed after this work binding'}};delete selected.work;}
  const policy=this.policy(snapshot),limits=policy?.resources??managedDefaultResources;
  // A subscription can change without a context commit or a hook call.
  // A read may withdraw old coverage, never manufacture a new observation.
  const memory=selected?.features.find(f=>f.feature==='memory');
  if(memory&&subscription?.revision&&!this.sameEnrollment(memory,subscription)){
   const overrides=subscription.enabled?selected.overrides:{...selected.overrides,memory:'disabled'};
   const current=this.featureStatus(policy,{sessionKind:selected.kind},overrides,{authenticated:true,subscription}).find(f=>f.feature==='memory');
   selected={...selected,features:selected.features.map(f=>f===memory?current:f)};
  }
  const output={streams:[],runs:[],participations:[],maintenance:[],features:selected?.features??[],coverage:'selected',omitted:[],limits,atRevision:snapshot.context.revision};
  if(input.includeProfiles)output.profiles=managedProducerProfiles();
  if(input.includeUseIndex){
   this.private(access);const index=buildManagedUseIndex(this.k,snapshot,access,{maximumBytes:Math.min(1048576,limits.maximumControlBytes)});
   output.useIndex={digest:index.digest,complete:index.complete,contexts:index.contexts,sources:index.sources.slice(0,8),required:index.uses.slice(0,16).map(({head,run,rootIds,use,requires})=>({head,run,rootIds,use,requires})),gaps:index.gaps.slice(0,8),omitted:{sources:Math.max(0,index.sources.length-8),required:Math.max(0,index.uses.length-16),gaps:Math.max(0,index.gaps.length-8),mentions:index.mentions.length},controlBytes:index.controlBytes,limitations:index.limitations};
  }
  if(access.operator)output.residency={retainedSessions:objects(snapshot,'managedSessions').length,processingSessions:this.processingSessions(snapshot).size,maximumProcessingSessions:limits.maximumResidentSessions};
  if(selected)output.session=selected;
  if(access.operator&&this.hostStatus)output.host=this.hostStatus();
  if(policy&&access.operator){const stored=snapshot.controlState.managedPolicies.current;output.policy={ref:stored.ref,digest:stored.digest,revision:policy.revision,enabled:policy.enabled};}
  if(input.work){
   const incident=this.target(snapshot,input.work,access),selected=this.scope(snapshot,input.work,access,'incident.get',{incidentId:input.work.incidentId}),workSnapshot=selected.snapshot,workAccess=selected.access,current=workSnapshot.controlState.currentWorkHeads?.[input.work.incidentId];
   if(input.checkoutLocation){
    // Reuse the native read roots and bidirectional Git checks. This observation
    // neither creates a checkout nor implies anything about dirty files.
    const actual=this.identifyCheckout(snapshot,input.work.projectId,input.checkoutLocation);
    output.checkout={kind:actual.kind,digest:digest({projectId:input.work.projectId,actual,policy:output.policy.digest}),
     ...(actual.head?{head:actual.head}:{})};
   }
   if(current){const h=this.entry(workSnapshot,'workHeads',current.id,workAccess);if(this.visible(workSnapshot,h,workAccess)){
    output.work=h.value;const reasons=[];
    if(current.incidentDigest!==incident.digest)reasons.push('Incident changed after this head was selected');
    if(h.value.state!==incident.value.status)reasons.push('Head state differs from the current incident');
    try{
     this.currentBasis(workSnapshot,h.value.basis,workAccess,refs(h.value));
     if(this.contestedSupport(workSnapshot,h,principal,workAccess))reasons.push('Required support changed. Review the current evidence.');
    }catch(error){if(!(error instanceof DomainError))throw error;reasons.push('Selected source basis is no longer current or accessible');}
    output.workApplicability={state:reasons.length?'historical':'current',head:h.ref,headDigest:h.digest,incidentDigest:incident.digest,reasons};
   }}
  }
  const maximumBytes=input.maximumBytes??16384,limit=input.limit??20;if(!Number.isSafeInteger(limit)||limit<1||limit>100||maximumBytes<1024||maximumBytes>262144)fail('INVALID_ARGUMENT','Select a bounded status page');
  const query=digest({...(input.checkoutLocation?{checkout:output.checkout}:{}),session:input.session??null,work:input.work??null,streamIds:input.streamIds??null,sections:input.sections??null,includeProfiles:input.includeProfiles??false,includeUseIndex:input.includeUseIndex??false,limit,maximumBytes}),scope=access.scopeKey;
  let offset=0;
  let cursor;
  if(input.cursor){cursor=openCursor(input.cursor,this.k.cursorKey);if(cursor.query!==query||cursor.principal!==principal||cursor.scope!==scope||cursor.context!==snapshot.context.id||cursor.revision!==snapshot.context.revision)fail('CURSOR_EXPIRED','Managed status changed; start a fresh selection','refresh');offset=cursor.offset;}
  const selectedStreams=new Set(input.streamIds??[]),rows=[];
  for(const [namespace,field] of [['streams','streams'],['streamRuns','runs'],['participations','participations']])for(const item of input.sections&&!input.sections.includes(field)?[]:objects(snapshot,namespace))if(this.visible(snapshot,item,access)&&(!input.work||sameManagedWork(item.value.work??snapshot.controlState.streams?.[item.value.streamId]?.value.work,input.work))&&(!selectedStreams.size||selectedStreams.has(item.value.streamId??item.value.id)))rows.push({field,item});
  if(access.operator&&(!input.sections||input.sections.includes('maintenance')))for(const run of objects(snapshot,'streamRuns')){
   const stored=snapshot.controlState.managedEvents?.['retirement:'+run.value.id];if(stored?.value.kind!=='managed-retirement')continue;
   const value=stored.value,stream=snapshot.controlState.streams?.[run.value.streamId];
   if(!run||!stream||!this.visible(snapshot,run,access)||input.work&&!sameManagedWork(stream.value.work,input.work)||selectedStreams.size&&!selectedStreams.has(stream.value.id))continue;
   const projected={runId:value.runId,record:stored.ref,digest:stored.digest,state:value.state,confirmedCompletedGenerations:value.generation??0,confirmedMembers:value.confirmed??0,observedConfirmed:value.observedConfirmed??value.confirmed??0,calls:value.calls??0,limitations:value.limitations??['No data effect was admitted.'],...(value.operationId?{operationId:value.operationId}:{}),...(value.controlDirectory?{controlDirectory:value.controlDirectory}:{}),...(value.error?{error:value.error}:{})};
   rows.push({field:'maintenance',item:{...stored,value:projected}});
  }
  rows.sort((a,b)=>(a.field+'/'+a.item.ref.id).localeCompare(b.field+'/'+b.item.ref.id));
  const basis=digest({contexts:[...this.readFrame].map(([id,value])=>[id,value.context.revision]).sort((a,b)=>a[0].localeCompare(b[0])),focus,...(selected&&subscription?{enrollment:subscription.revision}:{}),projects:this.readFrame.projectUsed&&this.projectRegistry?digest(this.projectRegistry()):null});
  if(cursor&&cursor.basis!==basis)fail('CURSOR_EXPIRED','Selected work, project association, native focus or enrollment changed. Start a fresh selection.','refresh');
  bounded(output,maximumBytes,'Required managed status');let next=offset;
  for(;next<rows.length&&next-offset<limit;next++){
   const row=rows[next];output[row.field].push(row.item.value);
   if(Buffer.byteLength(canonical(output))+1600>maximumBytes){output[row.field].pop();if(next===offset)failReadBudget('Selected managed object exceeds the page; use a larger bound',{operation:'managed.status',maximumBytes,requiredBytes:Buffer.byteLength(canonical(row.item.value)),maximumAllowedBytes:262144,recovery:{streamIds:[row.item.value.streamId??row.item.ref.id]}});break;}
  }
  if(next<rows.length){output.nextCursor=sealCursor({query,principal,scope,context:snapshot.context.id,revision:snapshot.context.revision,basis,offset:next},this.k.cursorKey);output.omitted.push({kind:'page',reason:'More selected managed objects remain',recovery:'Use nextCursor with the same selection'});}
  bounded(output,maximumBytes,'Managed status page');return output;
 }
 handle(method,snapshot,input,principal,access,control,revision,boundGrant){
  if(method==='artifact.bind'||method==='artifact.resolve')return this.artifacts.handle(method,snapshot,input,principal,access,control,revision);
  const put=(namespace,key,value,id)=>this.put(snapshot,namespace,key,value,principal,control,revision,id);
  if(method==='managed.status'||method==='session.read')return this.status(snapshot,input,principal,access);
  if(method==='managed.configure'){
   this.private(access);bounded(input.policy,65536,'/policy');resources(input.policy.resources);this.evidence(snapshot,input.policy.evidence,access);
   if(input.policy.nativeProducer)nativeResources(input.policy.nativeProducer);
   if(input.policy.nativeRetirement)retirementResources(input.policy.nativeRetirement,input.policy);
   const old=this.policy(snapshot);if(input.policy.revision!==(old?core.counterNext(old.revision,'Policy revision'):1))fail('REVISION_CONFLICT','Managed policy revision changed','refresh');
   if(old&&old.id!==input.policy.id)fail('IDENTITY_CONFLICT','Managed policy retains its identity across revisions');
   if(input.policy.roots.some(root=>!isAbsolute(root.path)||resolve(root.path)!==root.path))fail('INVALID_ARGUMENT','Use normalized absolute managed roots');
   if(input.policy.roots.length>64||input.policy.runtimes.length>32)fail('LIMIT_EXCEEDED','Select at most64 managed roots and32 runtime contracts');
   const roots=input.policy.roots.map(root=>{const realPath=realpathSync(root.path),s=lstatSync(realPath,{bigint:true});if(!s.isDirectory())fail('IDENTITY_CONFLICT','Managed root must be an actual directory');return {...root,realPath,device:String(s.dev),inode:String(s.ino)};});
   if(new Set(input.policy.profiles.map(p=>p.name)).size!==input.policy.profiles.length||input.policy.profiles.some(p=>!managedProfileNames.includes(p.name)))fail('INVALID_ARGUMENT','Select distinct qualified producer profile families');
   const previousPolicy=snapshot.controlState.managedPolicies?.current,previousRoots=snapshot.controlState.managedRoots?.current;
   const policyVersionId=old?uuidFrom(['managed-policy-version',input.policy.id,input.policy.revision]):input.policy.id,rootsVersionId=old?uuidFrom(['managed-roots',input.policy.id,input.policy.revision]):uuidFrom(['managed-roots',input.policy.id]);
   if(previousPolicy){this.k.ensureNewId(snapshot,policyVersionId);control('managedPolicies',previousPolicy.ref.id,previousPolicy);}
   if(previousRoots){this.k.ensureNewId(snapshot,rootsVersionId);control('managedRoots',previousRoots.ref.id,previousRoots);}
   put('managedPolicies','current',input.policy,policyVersionId);put('managedRoots','current',{policyDigest:digest(input.policy),roots},rootsVersionId);return {revision:input.policy.revision,policyDigest:digest(input.policy),applied:true,requiresReload:true};
  }
  if(method==='checkout.observe'){
   this.evidence(snapshot,input.evidence,access);const value=this.observe(snapshot,input,access);put('checkouts',value.id,value);return value;
  }
  if(method==='session.attach'){
   this.private(access);const o=input.observation,key=sessionKey(o.session),old=snapshot.controlState.managedSessions?.[key]?.value,policy=this.policy(snapshot);
   const previousEvent=snapshot.controlState.managedEvents?.[o.eventId]?.value;
   if(previousEvent){if(previousEvent.kind!=='session-attachment'||!same(previousEvent.observation,o))fail('IDENTITY_CONFLICT','Native event identity already has different observations');if(!old)fail('IDENTITY_CONFLICT','Retained attachment has no original session');return old;}
   if(input.work)this.target(snapshot,input.work,access);
   const value={session:o.session,revision:core.counterNext(old?.revision??0,'Session revision'),kind:o.sessionKind,hostId:o.hostId,...(o.parentSession?{parentSession:o.parentSession}:{}),...(o.nativeAgentId?{nativeAgentId:o.nativeAgentId}:{}),overrides:{...old?.overrides,...input.overrides},policyDigest:digest(policy??null),focusRevision:old?.focusRevision??0,...(input.work?{work:input.work}:old?.work?{work:old.work}:{}),checkouts:old?.checkouts??[],participations:old?.participations??[],features:this.featureStatus(policy,o,{...old?.overrides,...input.overrides}),lifecycle:'active',pendingOperations:old?.pendingOperations??[]};
   if(old&&(old.hostId!==o.hostId||old.kind!==o.sessionKind))fail('IDENTITY_CONFLICT','Native session identity/kind cannot be silently rebound');
   // These are durable identity/history rows, not resident work slots. New
   // sessions must not eventually fail merely because earlier ones existed.
   put('managedSessions',key,value,uuidFrom(o.session));put('managedEvents',o.eventId,{id:o.eventId,kind:'session-attachment',session:o.session,observation:o,stage:'prepared',requestDigest:digest(input)});return value;
  }
  if(method==='session.bind'||method==='session.close'){
   this.private(access);const key=sessionKey(input.session),old=this.entry(snapshot,'managedSessions',key,access,{owner:true}).value;
   const value=structuredClone(old);value.revision=core.counterNext(value.revision,'Session revision');
   if(method==='session.bind'){
    const focus=this.nativeFocus?this.nativeFocus(input.session):old.focusRevision;
    if(input.expectedFocusRevision!==focus)fail('REVISION_CONFLICT','Session focus changed','refresh');
    if(input.work)this.target(snapshot,input.work,access);
    if(Object.hasOwn(input,'work')){if(input.work===null)delete value.work;else value.work=input.work;}
    if(input.checkouts){for(const id of input.checkouts)this.entry(snapshot,'checkouts',id,access);value.checkouts=input.checkouts;}
    value.focusRevision=this.nativeFocus?focus:core.counterNext(old.focusRevision,'Focus revision');
    value.binding={state:this.nativeFocus?'pending':'current',requestDigest:digest(input),focusRevision:value.focusRevision,reason:this.nativeFocus?'Kernel work selected; native memory propagation remains pending':'Kernel-only binding selected; no native host propagation claimed'};
   }else{
    const unresolved=objects(snapshot,'streamRuns').filter(x=>same(x.value.session??null,input.session)&&!['settled','sealed','reviewed'].includes(x.value.state));
    value.lifecycle=unresolved.length||input.operations.some(o=>!o.childrenRetired||['running','unknown'].includes(o.state))?'settling':'closed';
    value.closedAtEventOrdinal=this.nativeIntakeOrdinal?.()??0;
   }
   put('managedSessions',key,value,uuidFrom(input.session));return value;
  }
  if(method==='work.publish'){
   this.k.local(input.head.work,snapshot.context.id);
   const incident=this.target(snapshot,input.head.work,access);if(input.incidentId!==input.head.work.incidentId||incident.digest!==input.expectedIncidentDigest)fail('REVISION_CONFLICT','Incident/head basis changed','refresh');
   if(input.head.state!==incident.value.status)fail('REVISION_CONFLICT','Publish a head consistent with the current incident state','refresh');
   this.artifacts.validateFrontier(snapshot,input.head,access);
   const dependencies=[...refs(input.head),...input.head.evidence.sources,...input.head.history,...input.head.pendingOperations];this.evidence(snapshot,input.head.evidence,access,true);for(const ref of dependencies)this.resolve(snapshot,ref,access);
   this.currentBasis(snapshot,input.head.basis,access,dependencies);this.k.ensureNewId(snapshot,input.id);this.k.ensureNewId(snapshot,input.historyId);if(input.id===input.historyId)fail('IDENTITY_CONFLICT','Head and history require distinct identities');
   const current=this.k.ref(input.contextId,input.id),history=this.k.ref(input.contextId,input.historyId);
   this.k.authorize(snapshot,'graph.transact',principal,{resourceRefs:[current,history,...dependencies]},boundGrant);this.k.authorize(snapshot,'incident.update',principal,{incidentId:input.incidentId},boundGrant);
   const decision=core.managedHead({authority:true,current:true,evidence:true,history:true});if(decision!=='ready')fail('FORBIDDEN',decision);
   const prior={...incident.value},previous=put('workHistories',input.historyId,{id:input.historyId,work:input.head.work,previous:prior.continuation,previousIncident:incident,previousIncidentDigest:incident.digest,selectedHistory:input.head.history,evidence:input.head.evidence});
   const selected=put('workHeads',input.id,input.head),next={...prior,continuation:[current,history]},evidence={sources:[current],method:'Atomic current evidence-head selection; inspect its attributed source basis and preserved predecessor',artifactDigests:[selected.digest]};
   const preview={...snapshot,controlState:{...snapshot.controlState,workHeads:{...snapshot.controlState.workHeads,[input.id]:selected},workHistories:{...snapshot.controlState.workHistories,[input.historyId]:previous}}};
   this.k.incidentEvidence(preview,next,evidence,access);const saved=put('incidents',input.incidentId,next,input.incidentId);saved.evidence=evidence;
   control('currentWorkHeads',input.incidentId,{id:input.id,incidentDigest:saved.digest});
   return {current,history,revision,incidentDigest:saved.digest};
  }
  if(method==='incident.reopen'){
   const old=snapshot.controlState.incidents?.[input.incidentId];if(!old||!access.canIncident(input.incidentId))fail('NOT_FOUND','Incident unavailable');
   this.k.authorize(snapshot,'incident.update',principal,{incidentId:input.incidentId},boundGrant);this.evidence(snapshot,input.evidence,access,true);
   const changed=input.criteria!==undefined&&!same(input.criteria,old.value.completionCriteria);if(changed){this.private(access);if(!input.criteriaChangeEvidence)fail('INVALID_ARGUMENT','Changed criteria require separate owner evidence');this.evidence(snapshot,input.criteriaChangeEvidence,access,true);}
   const decision=core.managedReopen({terminal:core.incidentTerminal(old.value.status),authority:true,current:old.digest===input.expectedIncidentDigest,evidence:true,criteria:!changed||!!input.criteriaChangeEvidence,history:true});
   if(decision!=='ready')fail(decision==='stale-basis'?'REVISION_CONFLICT':'FORBIDDEN','Cannot reopen incident: '+decision,decision==='stale-basis'?'refresh':'never');
   const historyId=randomUUID();put('incidentReopenings',historyId,{id:historyId,previous:old,reason:input.reason,evidence:input.evidence});
   const next={...old.value,status:input.state,...(input.criteria?{completionCriteria:input.criteria}:{})};this.k.incidentEvidence(snapshot,next,input.evidence,access);const saved=put('incidents',input.incidentId,next,input.incidentId);saved.evidence=input.evidence;return {incident:old.ref,revision,previousDigest:old.digest};
  }
  if(method==='participation.claim'){
   this.k.ensureNewId(snapshot,input.id);
   this.target(snapshot,input.work,access);this.evidence(snapshot,input.evidence,access);const policy=this.policy(snapshot);if(!policy?.enabled)fail('FORBIDDEN','Managed participation requires adopted policy');
   if(!input.resources.length||input.resources.length>64)fail('LIMIT_EXCEEDED','Select1–64 exact participation resources');
   const session=this.entry(snapshot,'managedSessions',sessionKey(input.session),access,{owner:true}).value;if(session.lifecycle!=='active')fail('FORBIDDEN','Session is not active');
   const resourceScopes=input.resources.map(resource=>this.resourceScope(snapshot,resource,access)),selectedPaths=resourceScopes.flatMap(scope=>scope.paths);
   const write=role=>['edit','publish','produce','retire'].includes(role);
   const conflict=objects(snapshot,'participations').some(({value:p})=>{
    if(p.state==='released'||!write(p.role)&&!write(input.role))return false;
    if(p.resources.some(a=>a.kind==='record'&&input.resources.some(b=>b.kind==='record'&&same(a.ref,b.ref))))return true;
    if(!p.resources.some(r=>r.kind!=='record')||!selectedPaths.length)return false;
    const paths=participationPaths(p);return !paths||paths.some(a=>selectedPaths.some(b=>participationPathsOverlap(a,b)));
   });
   const d=core.managedParticipation({authority:true,scope:true,current:true,conflict});if(d!=='ready')problem('REVISION_CONFLICT','An overlapping participant still holds the selected resource','/resources','refresh');
   const value={id:input.id,session:input.session,work:input.work,role:input.role,resources:input.resources,resourceScopes,revision:1,fence:revision,state:'admitted',cooperativeOnly:true,operations:[],basis:resourceScopes.flatMap(scope=>scope.basis),evidence:input.evidence};put('participations',input.id,value);return value;
  }
  if(method==='participation.release'){
   const old=this.entry(snapshot,'participations',input.id,access).value;if(!same(old.session,input.session))fail('FORBIDDEN','Release only the original participant');this.evidence(snapshot,input.evidence,access);
   const active=objects(snapshot,'streamRuns').some(run=>run.value.participationId===input.id&&!['sealed','settled','reviewed'].includes(run.value.state));
   const unknown=active||input.operations.some(o=>!o.childrenRetired||['running','unknown'].includes(o.state));
   const value={...old,revision:core.counterNext(old.revision,'Participation revision'),state:unknown?'uncertain':'released',evidence:input.evidence};put('participations',input.id,value);return value;
  }
  if(method==='stream.configure'){
   this.target(snapshot,input.stream.work,access);this.evidence(snapshot,input.stream.evidence,access);const policy=this.policy(snapshot);if(!policy?.enabled||!policy.profiles.some(p=>same(p,input.stream.profile)))fail('FORBIDDEN','Producer profile is outside current managed policy');
   const c=this.entry(snapshot,'checkouts',input.stream.checkoutId,access).value;if(c.generation!==input.stream.checkoutGeneration)fail('REVISION_CONFLICT','Producer checkout generation changed','refresh');
   if(input.stream.outputRoots.some(r=>!isAbsolute(r.path)||!policy.roots.some(p=>p.produce&&inside(resolve(p.path),resolve(r.path)))))fail('FORBIDDEN','Producer output roots exceed admitted namespaces');
   this.readRoots(snapshot);
   const outputIdentities=input.stream.outputRoots.map(root=>{const realPath=realpathSync(root.path),s=lstatSync(realPath,{bigint:true});if(!s.isDirectory()||!policy.roots.some(allowed=>allowed.produce&&inside(realpathSync(allowed.path),realPath)))fail('FORBIDDEN','Producer output namespace is outside the observed policy roots');return {id:root.id,realPath,device:String(s.dev),inode:String(s.ino),birthtimeNs:String(s.birthtimeNs)};});
   if(input.stream.outputIdentities&&!same(input.stream.outputIdentities,outputIdentities))fail('IDENTITY_CONFLICT','Supplied producer root identities differ from native observation');
   resources(input.stream.resources);for(const [name,n] of Object.entries(input.stream.resources))if(name!=='inference'&&(name==='minimumAvailableBytes'?n<policy.resources[name]:n>policy.resources[name]))fail('FORBIDDEN','Stream resources exceed host policy');
   if(input.stream.nativeProducer){nativeResources(input.stream.nativeProducer);if(!policy.nativeProducer)fail('FORBIDDEN','The adopted host policy has no native producer resource frame');for(const [name,n] of Object.entries(input.stream.nativeProducer))if(['minimumAvailableBytes','recoveryBytes'].includes(name)?n<policy.nativeProducer[name]:n>policy.nativeProducer[name])fail('FORBIDDEN','Native producer resources exceed the independently adopted host frame');}
   if(input.stream.nativeRetirement){
    retirementResources(input.stream.nativeRetirement,policy);if(!policy.nativeRetirement)fail('FORBIDDEN','The adopted host has no independent native-retirement frame');
    for(const name of ['maximumGenerationFiles','maximumCalls','maximumCampaignMillis'])if(input.stream.nativeRetirement[name]>policy.nativeRetirement[name])fail('FORBIDDEN','Stream retirement resources exceed the adopted host frame');
    for(const [name,value]of Object.entries(input.stream.nativeRetirement.limits)){const before=policy.nativeRetirement.limits[name];if(before===undefined||(['minimumFreeBytes','recoveryReserveMillis'].includes(name)?value<before:value>before))fail('FORBIDDEN','Stream retirement limits exceed the adopted host frame');}
   }
   boundLimits(input.stream.resources.inference,policy.resources.inference);this.currentBasis(snapshot,input.stream.sourceBasis,access);
   const previousStream=snapshot.controlState.streams?.[input.stream.id],old=previousStream?.value;if(input.stream.revision!==(old?old.revision+1:1))fail('REVISION_CONFLICT','Stream revision changed','refresh');
   if(old&&objects(snapshot,'streamRuns').some(item=>item.value.streamId===old.id&&!['sealed','settled','reviewed'].includes(item.value.state))){
    const withoutEpoch=value=>{const {revision,enabled,evidence,...rest}=value;void revision;void enabled;void evidence;return rest;};
    if(input.stream.enabled||!same(withoutEpoch({...input.stream,outputIdentities}),withoutEpoch(old)))fail('REVISION_CONFLICT','An unsettled native run retains its original stream scope; only disabling that unchanged scope is admitted','refresh');
   }
   if(old&&!sameManagedWork(old.work,input.stream.work))fail('IDENTITY_CONFLICT','A stream cannot silently change work identity');
   if(!old&&objects(snapshot,'streams').filter(x=>x.value.enabled).length>=policy.resources.maximumResidentStreams)fail('LIMIT_EXCEEDED','Resident stream capacity is full');
   if(previousStream){const historyId=uuidFrom(['stream-version',previousStream.ref,old.revision]),retained=snapshot.controlState.managedEvents?.[historyId];if(retained){if(!same(retained.value.stream,previousStream))fail('IDENTITY_CONFLICT','Original stream version differs from its immutable recorded source');}else put('managedEvents',historyId,{id:historyId,kind:'stream-version',streamId:old.id,stream:previousStream,stage:'recorded',evidence:input.stream.evidence});}
   const value={...input.stream,outputIdentities},stored=put('streams',input.stream.id,value),historyId=uuidFrom(['stream-version',stored.ref,input.stream.revision]);put('managedEvents',historyId,{id:historyId,kind:'stream-version',streamId:value.id,stream:stored,checkout:snapshot.controlState.checkouts[value.checkoutId],stage:'recorded',evidence:input.stream.evidence});return value;
  }
  if(method==='stream.begin'){
   const stream=this.entry(snapshot,'streams',input.streamId,access).value;this.target(snapshot,stream.work,access);this.evidence(snapshot,input.evidence,access);this.currentBasis(snapshot,input.sourceBasis,access);
   const participant=this.entry(snapshot,'participations',input.participationId,access).value;
   const session=this.entry(snapshot,'managedSessions',sessionKey(input.session),access,{owner:true}).value;
   if(session.lifecycle!=='active'||session.overrides.production==='disabled')fail('FORBIDDEN','A new producer needs the current active session and production admission');
   if(session.pendingOperations.length>=this.policy(snapshot)?.resources.maximumPendingEvents)fail('LIMIT_EXCEEDED','The session native-operation frontier is full; reconcile the original operations');
   if(participant.state!=='admitted'||participant.role!=='produce'||!same(participant.session,input.session)||!sameManagedWork(participant.work,stream.work)||!participant.resources.some(r=>r.kind==='stream'&&r.streamId===stream.id&&r.revision===stream.revision))fail('FORBIDDEN','Producer needs the current scoped participant for this stream');
   if(!stream.enabled||!this.policy(snapshot)?.enabled)fail('FORBIDDEN','Producer stream is disabled');
   if((snapshot.controlState.managedEvents?.['lifecycle-pending:'+stream.id]?.value.runIds.length??0)>=this.policy(snapshot).resources.maximumPendingEvents)fail('LIMIT_EXCEEDED','The bounded producer preparation queue is full; retain and review its original runs before another admission');
   if(!same(input.sourceBasis,stream.sourceBasis))fail('REVISION_CONFLICT','Producer source basis changed','refresh');
   const paths=value=>[...value.outputRoots.map(root=>resolve(root.path)),...(value.outputIdentities??[]).map(root=>root.realPath)];
   if(objects(snapshot,'streamRuns').some(item=>!['sealed','settled','reviewed'].includes(item.value.state)&&paths(snapshot.controlState.streams?.[item.value.streamId]?.value??{outputRoots:[]}).some(before=>paths(stream).some(after=>inside(before,after)||inside(after,before)))))fail('REVISION_CONFLICT','An unsettled producer retains the overlapping output namespace; reconcile its original run first','reconcile');
   const processing=this.processingSessions(snapshot);if(!processing.has(sessionKey(input.session))&&processing.size>=this.policy(snapshot).resources.maximumResidentSessions)fail('LIMIT_EXCEEDED','Managed producer processing slots are full; retained sessions and unknown operations are unchanged');
   if(!Number.isSafeInteger(input.expectedOutputBytes)||input.expectedOutputBytes<0)fail('INVALID_ARGUMENT','Producer output forecast must be a nonnegative safe integer');
   bounded(input.invocation,16384,'/invocation');if(Object.keys(input.invocation.environment).length)fail('FORBIDDEN','Default producer manifests exclude environment values; use declared nonsecret recipe references');
   const root=stream.outputRoots[0]?.path;if(!root)fail('INVALID_ARGUMENT','Producer needs a declared output root');
   let space;try{space=statfsSync(root,{bigint:true});}catch{fail('CAPABILITY_UNAVAILABLE','Output capacity is unavailable; establish the declared root first');}
   const free=space.bavail*space.bsize,reserve=BigInt(stream.resources.minimumAvailableBytes)+BigInt(stream.resources.maximumScratchBytes)+BigInt(input.expectedOutputBytes);
   if(free<reserve)fail('LIMIT_EXCEEDED','Producer completion and recovery reserve does not fit');
   const version=this.entry(snapshot,'managedEvents',uuidFrom(['stream-version',this.k.ref(snapshot.context.id,stream.id),stream.revision]),access,{owner:true});
   if(version.value.kind!=='stream-version'||version.value.stream.digest!==snapshot.controlState.streams[stream.id].digest)fail('IDENTITY_CONFLICT','Producer admission needs its exact immutable stream version');
   const adopted=snapshot.controlState.managedPolicies.current;
   const value={id:input.id,streamId:stream.id,streamRevision:stream.revision,profile:structuredClone(stream.profile),streamBasis:{ref:version.ref,digest:version.digest,revision:stream.revision},policyBasis:{ref:adopted.ref,digest:adopted.digest},session:input.session,participationId:input.participationId,revision:1,requestDigest:digest(input),sourceBasis:input.sourceBasis,invocation:input.invocation,expectedOutputBytes:input.expectedOutputBytes,state:'admitted',operation:{operationId:input.id,source:'native-process',requestDigest:digest(input),state:'not-started',childrenRetired:false,effect:'none',evidence:input.evidence},artifacts:[],pendingOperations:[]};put('streamRuns',input.id,value);
   put('managedSessions',sessionKey(input.session),{...session,revision:core.counterNext(session.revision,'Session revision'),pendingOperations:[...session.pendingOperations,this.k.ref(snapshot.context.id,input.id)]},uuidFrom(input.session));return value;
  }
  if(method==='stream.observe'){
   this.private(access);const old=this.entry(snapshot,'streamRuns',input.id,access,{owner:true}).value,stream=this.entry(snapshot,'streams',old.streamId,access).value;this.target(snapshot,stream.work,access);
   const native=this.nativeReceipt?.(snapshot.context.id,input.id);if(!native)fail('CAPABILITY_UNAVAILABLE','No attributable native producer observation is available');
   if(native.operationId!==old.id||native.requestDigest!==old.requestDigest)fail('IDENTITY_CONFLICT','Native observation names another original producer run');
   if(['sealed','settled','reviewed'].includes(old.state)){if(!same(old.operation,native))fail('IDENTITY_CONFLICT','A sealed run has a different native observation');return old;}
   if(same(old.operation,native))return old;
   const final=core.managedFinalization({matches:true,terminal:native.childrenRetired,known:['succeeded','failed','cancelled'].includes(native.state),success:native.state==='succeeded'});
   const state=native.state==='running'?'started':final==='unknown'?'uncertain':'terminal';
   const origins=this.nativeProducerOrigins?.(snapshot.context.id,input.id);
   const value={...old,revision:core.counterNext(old.revision,'Run revision'),state,operation:native,...(origins?{outputOrigins:origins}:{})};put('streamRuns',input.id,value);
   if(state==='terminal'){const session=this.entry(snapshot,'managedSessions',sessionKey(old.session),access,{owner:true}).value;put('managedSessions',sessionKey(old.session),{...session,revision:core.counterNext(session.revision,'Session revision'),pendingOperations:session.pendingOperations.filter(ref=>ref.contextId!==snapshot.context.id||ref.id!==input.id)},uuidFrom(old.session));}
   return value;
  }
  if(method==='stream.seal'){
   if(input.head)fail('INVALID_ARGUMENT','Publish a work head explicitly after sealing; this operation cannot silently select it');
   const old=this.entry(snapshot,'streamRuns',input.id,access).value,stream=this.entry(snapshot,'streams',input.streamId,access).value;this.target(snapshot,stream.work,access);this.evidence(snapshot,input.evidence,access);
   if(old.streamId!==input.streamId||input.operation.operationId!==old.operation.operationId||input.operation.requestDigest!==old.requestDigest)fail('IDENTITY_CONFLICT','Seal the original producer operation/request');
   if(['sealed','settled','reviewed'].includes(old.state))fail('REVISION_CONFLICT','Producer is already sealed; inspect its original receipt','refresh');
   const native=this.nativeReceipt?.(snapshot.context.id,input.id),verified=native&&same(native,input.operation);
   if(native&&!verified)fail('IDENTITY_CONFLICT','The supplied seal differs from the actual native observation; preserve that original receipt');
   const decision=core.managedFinalization({matches:!!verified,terminal:!!verified&&native.childrenRetired,known:!!verified&&['succeeded','failed','cancelled'].includes(native.state),success:!!verified&&native.state==='succeeded'});
   for(const a of input.artifacts){const r=stream.outputRoots.find(r=>r.id===a.rootId);if(!r||!inside(resolve(r.path),resolve(r.path,a.path))||isAbsolute(a.path)||a.path.split('/').includes('..'))fail('FORBIDDEN','Artifact is outside its declared output root');}
   let artifactIndex;
   if(input.artifactIndex){
    this.private(access);
    if(decision==='unknown'||!this.nativeArtifactIndex)fail('CAPABILITY_UNAVAILABLE','Indexed sealing needs an attributable terminal producer and the qualified native index adapter');
    const selected=input.artifactIndex;this.k.local(selected.binding.ref,snapshot.context.id);this.target(snapshot,selected.target,access);
    const bound=this.entry(snapshot,'artifactRoots',selected.binding.ref.id,access,{owner:true}),binding=bound.value;
    if(bound.digest!==selected.binding.digest||binding.runId!==old.id||binding.runRequestDigest!==old.requestDigest||!sameManagedWork(binding.target,selected.target)||!sameManagedWork(selected.target,stream.work)||snapshot.controlState.artifactRootHeads?.[digest([binding.target.systemId,binding.target.contextId,binding.target.incidentId]).slice(7)]?.id!==bound.ref.id)fail('IDENTITY_CONFLICT','Producer index must bind its own current output namespace, not another run or historical locator');
    const observed=this.artifacts.selected(snapshot,old.id,binding.outputId,access);
    if(!same(observed.location,binding.location))fail('IDENTITY_CONFLICT','Producer output moved or was replaced before indexed sealing');
    artifactIndex=this.nativeArtifactIndex(selected,{binding,maximumControlBytes:Math.min(stream.resources.maximumControlBytes,this.policy(snapshot).resources.maximumControlBytes)});
   }
   let outputQualification;
   if(input.outputContract){
    bounded(input.outputContract,65536,'/outputContract');this.evidence(snapshot,input.outputContract.evidence,access,true);
    for(const ref of producerOutputRefs(input.outputContract))this.resolve(snapshot,ref,access);
    outputQualification=qualifyProducerOutput(input.outputContract,{run:old,stream,index:artifactIndex,terminal:decision!=='unknown'});
   }
   const value={...old,revision:core.counterNext(old.revision,'Run revision'),state:decision==='unknown'?'uncertain':'sealed',operation:verified?native:{...input.operation,state:'unknown',effect:'unknown',childrenRetired:false},artifacts:input.artifacts,...(artifactIndex?{artifactIndex}:{}),...(outputQualification?{outputContract:input.outputContract,outputQualification}:{}),pendingOperations:old.pendingOperations};put('streamRuns',input.id,value);
   if(decision!=='unknown'){
    const eventId=uuidFrom(['run-sealed',stream.id,input.id]);put('managedEvents',eventId,{id:eventId,kind:'run-sealed',streamId:stream.id,runId:input.id,sourceBasis:old.sourceBasis,stage:'pending',charged:{controlBytes:0,activeMillis:0},evidence:input.evidence});
    const queueKey='lifecycle-pending:'+stream.id,previous=snapshot.controlState.managedEvents?.[queueKey],queue=previous?.value;
    if(previous)control('managedEvents',previous.ref.id,previous);
    put('managedEvents',queueKey,{kind:'lifecycle-pending',streamId:stream.id,runIds:[...new Set([...(queue?.runIds??[]),input.id])]},uuidFrom(['lifecycle-pending',stream.id,input.id,revision]));
   }
   return value;
  }
  fail('INVALID_ARGUMENT','Unknown managed-work operation');
 }
}
