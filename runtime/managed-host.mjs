import {mkdirSync,unlinkSync,lstatSync,watch,opendirSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {canonical,digest,DomainError,fail} from './json.mjs';
import {readPrivateJson,publishPrivate,replacePrivate} from './private-files.mjs';
import {mutationEvents} from './events.mjs';
import {memoryCapacityWake,memoryEnrollment} from './semantic-core.mjs';
import {readCodexExchange} from './memory-sources.mjs';
import {observeCheckoutLocation,associatedProjectIds,guidanceDirectories} from './projects.mjs';
import {MetadataSignals} from './metadata-signals.mjs';
import {readManagedHostConfig} from './managed-hooks.mjs';
import {intakeStat,legacyWriter} from './managed-hook-gate.mjs';
import {managedHookIntakeDirectory,recoverableManagedHooks,pendingManagedHooks,readManagedHook,acknowledgeObservedHooks,acknowledgmentLimit,managedHookDelivery,managedHookSequence} from './managed-hook-intake.mjs';

const same=(a,b)=>canonical(a)===canonical(b),key=s=>digest(s).slice(7);
const guidanceStep=(method,config,basis)=>'native-guidance-v2:'+method+':'+digest([config.policyDigest,basis]);
const id=value=>{const v=digest(value).slice(7,39);return `${v.slice(0,8)}-${v.slice(8,12)}-${v.slice(12,16)}-${v.slice(16,20)}-${v.slice(20)}`;};
const supported=new Set(['SessionStart','UserPromptSubmit','SessionEnd','SubagentStart','SubagentStop','PreToolUse','PostToolUse','Stop','Interrupt']);

/** Private host port. Public registration never calls this observation path.
 * Shared owner credentials are still one principal, not independent witnesses. */
export class ManagedHost {
 constructor(root,{kernel,memory,memoryWorker,principalId,updateEnrollment=()=>{},enrollmentStatus=()=>undefined,engine,now=()=>Date.now()}={}){
  Object.assign(this,{root,kernel,memory,memoryWorker,principalId,updateEnrollment,enrollmentStatus,engine,now});
  this.directory=join(root,'runtime','managed-intake');this.configPath=join(root,'runtime','managed-host.json');
  this.hookDirectory=managedHookIntakeDirectory(root);this.intakeProblems=new Map();this.onIntakeSignal=()=>this.wakeRecovery();
  // Observe only the intake directory at this cadence. A full second before
  // first drain consumes the entire admission wait during a burst. Keep
  // configuration and project guidance on their existing, slower cadence.
  this.intakeSignals=new MetadataSignals({automatic:true,intervalMillis:250});
  this.intakeSignals.select([{path:this.hookDirectory,notify:this.onIntakeSignal}]);
  this.guidanceSignals=new Map();this.onConfigurationSignal=()=>{this.reconcileConfiguration();this.intakeProblems.clear();this.wakeRecovery();};this.signals=new MetadataSignals({automatic:true});this.selectSignals();
  this.guidanceLocations=new Map();this.guidanceSources=new Map();this.guidanceQueue=new Map();this.guidanceWatchers=new Map();this.guidanceProblems=new Map();this.guidanceWatchEvents=0;
  kernel.managed.projectRegistry=()=>readPrivateJson(join(this.root,'registry.json'),1048576);
  kernel.managed.projectAssociation=target=>{let registry;try{registry=kernel.managed.projectRegistry();}catch(error){if(error.code==='ENOENT')return false;throw error;}return registry.systemId===target.systemId&&registry.projects.some(project=>project.id===target.projectId&&project.contextIds?.includes(target.contextId))&&associatedProjectIds({root:this.root},target.contextId).includes(target.projectId);};
  kernel.managed.coordinationContext=()=>this.config()?.contextId;
  kernel.managed.nativeState=session=>memory.focusState(session);
  kernel.managed.nativeFocus=session=>kernel.managed.nativeState(session).focus?.revision??0;
  kernel.managed.nativeIntakeOrdinal=()=>managedHookSequence(this.root);
  kernel.managed.hostStatus=()=>this.status();
  this.unwatchCapacity=memory?.watchCapacity?.(keys=>this.resumeCapacity(keys));
  try{this.settleCommittedInputs();}catch(error){this.markerProblem={code:error.code??'IO_ERROR',message:'Could not verify private memory intake. Preserve the original journal.'};}
  this.wakeRecovery();
 }
 // Run synchronously before accepting callbacks. The receipt must cover the
 // entire original observation, including its prompt, enrollment and exchange.
 settleCommittedInputs(){
  let parent;try{parent=lstatSync(this.directory);}catch(error){if(error.code==='ENOENT')return;throw error;}
  if(!parent.isDirectory()||parent.uid!==process.getuid()||parent.mode&0o077)fail('IDENTITY_CONFLICT','Unsafe managed intake directory');
  const directory=opendirSync(this.directory),names=[];
  try{let entry;while((entry=directory.readSync())){
    if(names.length===64||!entry.isFile())fail('LIMIT_EXCEEDED','Unexpected managed intake contents');
    names.push(entry.name);
  }}finally{directory.closeSync();}
  for(const name of names){
   const path=join(this.directory,name),before=lstatSync(path,{bigint:true});
   if(!before.isFile()||before.nlink!==1n)fail('IDENTITY_CONFLICT','Unsafe managed intake marker');
   const row=readPrivateJson(path,1048576);
   if(!row.step?.startsWith('native-input:'))continue;
   if(row.formatVersion!==1||row.stage!=='prepared'||(row.nativeReceipt===undefined?Object.keys(row).length!==4:Object.keys(row).length!==6||row.selectionDigest!==digest(row.input))||name!==id(row.step)+'.json'||row.step!=='native-input:'+row.input.deliveryId||!this.memory.hasExactObservation(row.input,row.nativeReceipt))continue;
   const after=lstatSync(path,{bigint:true});
   if(before.dev!==after.dev||before.ino!==after.ino||before.ctimeNs!==after.ctimeNs)fail('IDENTITY_CONFLICT','Changed managed intake marker');
   unlinkSync(path);
  }
 }
 selectSignals(){this.signals.select([{path:this.configPath,notify:this.onConfigurationSignal},...this.guidanceSignals.values()].map(row=>({path:row.path,notify:row.notify})));}
 // A terminal input can free a slot. It cannot establish admission of a
 // different input. Re-read the ordered journal under the ordinary checks.
 resumeCapacity(keys){
  if(this.closed)return;
  let resume=false,room;
  try{
   for(const held of this.intakeProblems.values()){
    const wait=held.capacity;
    if(!wait)continue;
    if(wait.scope==='processing')room??=this.memory.processingSessions()<this.memory.limits.maxSessions;
    if(memoryCapacityWake(wait.scope,keys.has(wait.key),room)){held.resume=true;resume=true;}
   }
  }catch(error){this.intakeProblem={code:error.code??'IO_ERROR',message:'Cannot inspect session processing capacity. Keep held events.'};}
  if(resume)this.wakeRecovery();
 }
 wakeRecovery(attempt=0){
  if(this.closed||this.recoveryPending)return;
  if(this.recoveryRunning){this.recoveryAgain=true;return;}
  clearTimeout(this.intakeRetry);
  this.recoveryPending=setImmediate(()=>{this.recoveryPending=undefined;if(this.closed)return;
   this.recoveryRunning=this.recoverIntake();this.recoveryRunning.then(({deferred,acknowledged})=>{
    this.recoveryRunning=undefined;
    if(this.recoveryAgain){this.recoveryAgain=false;this.wakeRecovery();return;}
    // Releasing a process reservation need not change directory metadata.
    // Cover that narrow race without continuously polling an idle inbox.
    if(this.closed)return;
    // When writers race for short openings, an exponential delay can
    // strand the entire drain behind new arrivals. Give recovery several
    // early chances, then back off and stop if the writer stays occupied.
    const delay=attempt<20?2:[5,15,30,60,120,240,480][attempt-20];
    if(deferred&&delay)this.intakeRetry=setTimeout(()=>this.wakeRecovery(attempt+1),delay).unref();
    else if(acknowledged>=8)this.intakeRetry=setTimeout(()=>this.wakeRecovery(),125).unref();
   });
  });
 }
 async recoverIntake(){
   let deferred=false,acknowledged=0;
   const awaiting=this.awaitingAck??=new Map();
   try{
    const rows=recoverableManagedHooks(this.root);this.intakeProblem=undefined;
    const present=new Set(rows.map(row=>row.path));
    for(const path of awaiting.keys())if(!present.has(path))awaiting.delete(path);
    for(const path of this.intakeProblems.keys())if(!present.has(path))this.intakeProblems.delete(path);
    // Give the worker more than one acknowledgment per opening under
    // sustained writer contention. No event bodies survive a deferred pass.
    const batch=[];
    const hold=(path,error,fingerprint,ordinal)=>this.intakeProblems.set(path,{code:error.code??'IO_ERROR',message:error.message,
      ...(error.memoryCapacity&&fingerprint?{capacity:{...error.memoryCapacity,fingerprint,ordinal}}:{})});
    const flush=()=>{
     const settled=acknowledgeObservedHooks(this.root,batch);
     batch.length=0;
     if(!settled){deferred=true;return;}
     for(const {path,removed,error} of settled){
      if(error){hold(path,error);continue;}
      awaiting.delete(path);
      if(removed)acknowledged++;
     }
    };
    for(const {path} of rows){
     if(this.closed)break;
     const held=this.intakeProblems.get(path);
     if(held&&!held.resume)continue;
     // Only deferred acknowledgments can accumulate. Settle ready work
     // before waiting on any new domain observation.
     if(batch.length&&!awaiting.has(path))flush();
     let fingerprint,ordinal;
     try{
      const before=intakeStat(path);
      if(!before){awaiting.delete(path);continue;}
      if(!awaiting.has(path)){
       let input;try{input=readManagedHook(path);}catch(error){if(error.code==='ENOENT')continue;throw error;}
       fingerprint=digest(input);
       const delivery=managedHookDelivery(path,input);ordinal=delivery.intakeOrdinal;
       if(held&&held.capacity.fingerprint!==fingerprint)fail('IDENTITY_CONFLICT','Held input changed before memory capacity returned');
       await this.observe(delivery,false);
       this.intakeProblems.delete(path);
       awaiting.set(path,fingerprint);
      }
      batch.push({path,before,fingerprint:awaiting.get(path)});
     }catch(error){hold(path,error,fingerprint,ordinal);}
     if(batch.length===acknowledgmentLimit)flush();
    }
    if(batch.length)flush();
   }catch(error){
    if(error.code==='REVISION_CONFLICT'&&error.details?.reasonCode==='native-hook-publication')deferred=error.details.recoverable;
    else this.intakeProblem={code:error.code??'IO_ERROR',message:error.message};
   }
   return {deferred,acknowledged};
 }
 status(){
  let pendingEvents=null,problem;
  try{
   pendingEvents=pendingManagedHooks(this.root).length;
   if(legacyWriter(managedHookIntakeDirectory(this.root)))problem={code:'REVISION_CONFLICT',message:'A legacy intake writer is active or unresolved. Preserve its directory and original files',publication:true};
  }catch(error){problem={code:error.code??'IO_ERROR',message:error.message,publication:error.details?.reasonCode==='native-hook-publication'};}
  const diagnostics=[...(problem?[problem]:[]),...(this.intakeProblem?[this.intakeProblem]:[]),...(this.configurationProblem?[this.configurationProblem]:[]),...(this.markerProblem?[this.markerProblem]:[]),...this.intakeProblems.values()].slice(0,8).map(value=>({
   code:String(value.code).slice(0,128),message:String(value.message).slice(0,256),
   recovery:value.publication?'Read status after the intake writer settles; preserve uncertain publication state and do not repeat the user operation':
    value.capacity?'Check the memory worker. Intake checks the saved event again when capacity returns. Do not repeat the user operation.':
    'Preserve the retained native event and reconcile its original identity; do not repeat the user operation'
  }));
  return {pendingEvents,heldEvents:this.intakeProblems.size,maximumPendingEvents:64,diagnostics,...(this.engine?{lifecycle:this.engine.status()}:{} )};
 }
 reconcileConfiguration(){
  let config;try{config=this.config();}catch(error){this.configurationProblem={code:error.code??'IO_ERROR',message:error.message};return;}
  if(!config?.enabled){
   clearImmediate(this.guidancePending);this.guidancePending=undefined;this.guidanceQueue.clear();
   for(const watcher of this.guidanceWatchers.values())watcher.close();this.guidanceWatchers.clear();this.guidanceSignals.clear();this.guidanceLocations.clear();this.selectSignals();
  }
 }
 queueGuidance(sourceId,config,event){
  if(this.closed)return;this.guidanceQueue.set(sourceId,{config,event});
  if(!this.guidancePending)this.guidancePending=setImmediate(()=>{
   this.guidancePending=undefined;const pending=[...this.guidanceQueue.entries()];this.guidanceQueue.clear();
   for(const [selected,item] of pending)try{const g=this.guidance(item.config,item.event,{watchSource:false});if(g.observed)this.guidanceProblems.delete(selected);else this.guidanceProblems.set(selected,{code:g.reason??'SOURCE_UNAVAILABLE'});}catch(error){this.guidanceProblems.set(selected,{code:error.code??'IO_ERROR',message:error.message});}
  });
 }
 maintain(){this.signals.poll();this.intakeSignals.poll();}
 config(){return readManagedHostConfig(this.configPath);}
 domain(method,input){const r=this.kernel.call(method,input,this.principalId);if(!r.ok){const e=new DomainError(r.error.code,r.error.message,r.error.retry);e.details=r.error.details;throw e;}return r.value;}
 snapshot(contextId){return this.kernel.store.read(contextId);}
 revision(contextId){return this.snapshot(contextId).context.revision;}
 session(contextId,session){return this.snapshot(contextId).controlState.managedSessions?.[key(session)]?.value;}
 allowAutomatic(session){
  const config=this.config();if(!config)return true;
  const policy=this.kernel.managed.policy(this.snapshot(config.contextId));if(!config.enabled||!policy?.enabled||!policy.defaults.memory||digest(policy)!==config.policyDigest)return false;
  const bound=this.session(config.contextId,session);
  return !bound||(['work','helper'].includes(bound.kind)&&bound.lifecycle==='active'&&bound.overrides.memory!=='disabled');
 }
 commitSession(contextId,session,step,update,event){
  const snapshot=this.snapshot(contextId),access=this.kernel.authorize(snapshot,'session.attach',this.principalId,{}),old=snapshot.controlState.managedSessions?.[key(session)];
  if(!access.operator||!old)fail('FORBIDDEN','Private session projection requires its current local owner');
  const next=update(structuredClone(old.value));if(same(next,old.value))return old.value;
  next.revision=old.value.revision+1;
  const mutation={contextId,expectedRevision:snapshot.context.revision,idempotencyKey:'managed-native:'+digest([step,next,event])};
  const stored=this.kernel.stored(contextId,next,snapshot.context.revision+1,this.principalId,old.ref.id);
  const batch={mutation,principalId:this.principalId,requestDigest:digest({session,step,event,next}),changes:[],controlChanges:[{namespace:'managedSessions',key:key(session),value:stored}],events:[],outbox:[],response:next};
  batch.events=mutationEvents(this.kernel,'session.observed',mutation,snapshot,batch,id([session,step,event,next.revision]));const result=this.kernel.store.commit(batch,'session.observed');if(!result.ok)fail(result.error.code,result.error.message,result.error.retry);return next;
 }
 bindingRequest(session,input,step){
  const before=this.memory.focusState(session);
  const action={kind:'select',purposeKey:input.work?`work:${input.work.systemId}/${input.work.contextId}/${input.work.incidentId}`:input.work===null?'discussion':before.workingSet?.purposeKey??'discussion',purpose:input.purpose??'Continue selected work'};
  if(Object.hasOwn(input,'work'))action.work=input.work;
  if(input.guidance!==undefined){
   action.guidance=input.guidance.map(ref=>{
    const packet=this.domain('guidance.read',{contextId:ref.contextId,captureIds:[ref.id],representation:'selected',maximumBytes:262144,limit:1}),capture=packet.captures.find(row=>same(row.stored.ref,ref));
    if(!capture)fail('CAPABILITY_UNAVAILABLE','Selected guidance capture is unavailable');
    return {source:capture.stored.value.source,capture:ref,contentDigest:capture.stored.value.capture.contentDigest,representation:'selected',applicability:input.purpose,materialOmissions:[]};
   });
  }
  return {session,expectedFocusRevision:before.focus?.revision??0,idempotencyKey:step,action};
 }
 async bind(input,principalId=this.principalId,boundGrant){
  const snapshot=this.snapshot(input.contextId),access=this.kernel.authorize(snapshot,'session.bind',principalId,input,boundGrant);
  this.kernel.managed.requestAccess(snapshot,'session.bind',input,access);this.kernel.managed.private(access);
  const requestDigest=digest(input),step='managed-binding:'+requestDigest,path=join(this.directory,id(step)+'.json');let state;
  try{state=readPrivateJson(path,1048576);if(!same(state.input,input))fail('IDENTITY_CONFLICT','Binding recovery input differs from the original request');}catch(error){if(error.code!=='ENOENT')throw error;}
  const receipt=this.kernel.store.receipt(principalId,input.contextId,'session.bind',input.idempotencyKey,requestDigest),current=this.session(input.contextId,input.session),packet=this.memory.focusState(input.session);
  if(receipt&&!state){
   if(current?.binding?.requestDigest!==requestDigest)return {...receipt.response,binding:{state:'superseded',requestDigest,focusRevision:packet.focus?.revision??0,reason:'A later binding replaced this completed request; no old focus was restored'}};
   if(current.binding.state==='current'&&current.focusRevision===(packet.focus?.revision??0))return current;
   if(current.binding.state==='current')return {...current,binding:{...current.binding,state:'superseded',reason:'Memory focus changed after this binding; preserve the current focus'}};
   fail('OUTCOME_UNKNOWN','Binding committed without its required retained memory request; inspect the original state before retrying','reconcile');
  }
  if(!state){
   if((packet.focus?.revision??0)!==input.expectedFocusRevision)fail('REVISION_CONFLICT','Native memory focus changed; read current focus before binding','refresh');
   const selected=this.bindingRequest(input.session,input,step),bindings={...(selected.action.work?{work:selected.action.work}:{}),...(selected.action.guidance?{guidance:selected.action.guidance}:{})};
   if(Object.keys(bindings).length){if(!this.memory.bindingPort)fail('CAPABILITY_UNAVAILABLE','Native work binding requires the configured current reader');this.memory.bindingPort.validate(bindings);}
   this.prepare(step,{kind:'binding',input,stage:'prepared',memoryRequest:selected});state=readPrivateJson(path,1048576);
  }
  try{
   if(!state.kernel){state.kernel=this.domain('session.bind',state.input);state.stage='kernel-selected';replacePrivate(path,canonical(state)+'\n');}
   if(!state.memory){
    try{state.memory=this.memory.focus(state.memoryRequest,this.principalId);state.stage='memory-selected';}
    catch(error){if(error.code!=='REVISION_CONFLICT')throw error;state.memory={focus:this.memory.focusState(input.session).focus,refused:true};state.stage='memory-superseded';}
    replacePrivate(path,canonical(state)+'\n');
   }
   const actual=this.memory.focusState(input.session),focused=state.memory.focus;
   const matches=!state.memory.refused&&focused&&actual.focus?.revision===focused.revision&&actual.focus?.workingSetId===focused.workingSetId;
   const result=this.commitSession(input.contextId,input.session,step+':settled',value=>{
    value.focusRevision=actual.focus?.revision??0;value.binding={state:matches?'current':'superseded',requestDigest,focusRevision:value.focusRevision,reason:matches?'Durable work and native memory focus selected':'A newer native focus superseded this binding; no old focus was restored'};
    if(!matches)delete value.work;return value;
   },{requestDigest,focus:actual.focus});
   unlinkSync(path);return result;
  }catch(error){
   const fault=new DomainError('OUTCOME_UNKNOWN','Session binding is partially selected; reconcile the same original request before making another binding','reconcile');fault.details={journal:path,stage:state.stage,reason:error.code??'IO_ERROR',kernelCommitted:!!state.kernel};throw fault;
  }
 }
 prepare(step,value){
  mkdirSync(this.directory,{recursive:true,mode:0o700});const identity=lstatSync(this.directory);if(!identity.isDirectory()||identity.isSymbolicLink()||identity.uid!==process.getuid()||identity.mode&0o077)fail('IDENTITY_CONFLICT','Managed intake requires its private owned directory');
  const path=join(this.directory,id(step)+'.json');let existing=false;try{lstatSync(path);existing=true;}catch(error){if(error.code!=='ENOENT')throw error;}
  const dir=opendirSync(this.directory);let count=0;try{while(dir.readSync())if(++count>=64&&!existing)fail('LIMIT_EXCEEDED','Managed intake has64 retained requests; reconcile originals before accepting more');}finally{dir.closeSync();}
  try{publishPrivate(path,canonical({formatVersion:1,step,...value})+'\n');}catch(error){if(error.code!=='EEXIST')throw error;const old=readPrivateJson(path,1048576);if(old.step!==step||!same(old.input,value.input)||(value.nativeReceipt!==undefined&&!same(old,{formatVersion:1,step,...value})))fail('IDENTITY_CONFLICT','Managed recovery input differs from its retained original');}return path;
 }
 guidanceRequest(method,config,basis,payload,policy){
  const step=guidanceStep(method,config,basis),path=join(this.directory,id(step)+'.json');let journal;
  try{journal=readPrivateJson(path,1048576);}catch(error){
   if(error.code!=='ENOENT')throw error;
   const expectedRevision=this.revision(config.contextId),input={contextId:config.contextId,expectedRevision,idempotencyKey:'managed-guidance-v2:'+digest([step,expectedRevision]),...payload};
   this.prepare(step,{method,input,stage:'prepared'});journal=readPrivateJson(path,1048576);
  }
  if(!journal.input||typeof journal.input!=='object'||Array.isArray(journal.input))fail('IDENTITY_CONFLICT','Retained guidance request has no supported original input');
  const {expectedRevision,idempotencyKey,...selected}=journal.input;
  if(journal.formatVersion!==1||journal.step!==step||journal.method!==method||!same(selected,{contextId:config.contextId,...payload})||!['prepared','dispatched'].includes(journal.stage)||!Number.isSafeInteger(expectedRevision)||typeof idempotencyKey!=='string')fail('IDENTITY_CONFLICT','Retained guidance request belongs to another original observation');
  if(policy){
   const budgetPath=join(this.root,'runtime','managed-guidance-budget.json');let budget;
   try{budget=readPrivateJson(budgetPath,262144);}catch(error){if(error.code!=='ENOENT')throw error;budget={formatVersion:1,windowStart:this.now(),count:0,sourceBytes:0};}
   const charged=budget.chargedRequests??[];
   if(budget.formatVersion!==1||!Number.isSafeInteger(budget.windowStart)||!Number.isSafeInteger(budget.count)||budget.count<0||!Number.isSafeInteger(budget.sourceBytes)||budget.sourceBytes<0||!Array.isArray(charged)||charged.length>budget.count||new Set(charged).size!==charged.length||charged.some(key=>typeof key!=='string'||!/^sha256:[a-f0-9]{64}$/.test(key)))fail('IDENTITY_CONFLICT','Managed guidance accounting is unsupported; preserve it');
   if(this.now()-budget.windowStart>=3600000)budget={formatVersion:1,windowStart:this.now(),count:0,sourceBytes:0};
   const charge=digest({method,input:journal.input}),charges=budget.chargedRequests??[];
   if(!charges.includes(charge)){
    if(budget.count>=policy.resources.maximumPreparationsPerHour){if(journal.stage==='prepared')unlinkSync(path);return;}
    const next={...budget,count:budget.count+1,sourceBytes:budget.sourceBytes+policy.resources.maximumSourceBytes+1,chargedRequests:[...charges,charge]};
    if(!Number.isSafeInteger(next.count)||!Number.isSafeInteger(next.sourceBytes)||Buffer.byteLength(canonical(next))>262144)fail('LIMIT_EXCEEDED','Guidance charge metadata exceeds its bounded representation; preserve original accounting');
    replacePrivate(budgetPath,canonical(next)+'\n');
   }
  }
  journal.stage='dispatched';replacePrivate(path,canonical(journal)+'\n');
  const result=this.domain(method,journal.input);unlinkSync(path);return result;
 }
 guidance(config,event,{watchSource=true}={}){
  const currentConfig=this.config();if(!currentConfig?.enabled||digest(currentConfig)!==digest(config))return {loaded:false,scope:false,observed:false,reason:'CONFIGURATION_CHANGED'};
  const snapshot=this.snapshot(config.contextId),policy=this.kernel.managed.policy(snapshot);
  if(!this.kernel.guidance.bodies||!policy?.enabled||!policy.defaults.guidance||digest(policy)!==config.policyDigest||!event.cwd)return {loaded:!!this.kernel.guidance.bodies,scope:false,observed:false};
  let root;try{
   const roots=this.kernel.managed.readRoots(snapshot),cacheKey=digest([config.policyDigest,event.cwd]);
   const cached=this.guidanceLocations.get(cacheKey);
   if(cached&&realpathSync(event.cwd)===cached.cwd&&cached.stamps.every(([path,stamp])=>this.signals.stamp(path)===stamp)){
    const actual=lstatSync(cached.path,{bigint:true});
    if(actual.isDirectory()&&String(actual.dev)===cached.rootIdentity.device&&String(actual.ino)===cached.rootIdentity.inode)root=cached.path;
   }
   if(!root){
    // Reuse a checkout while the registration and every visited marker
    // still agree, including absent markers below an enclosing repository.
    const aliases=policy.roots.filter(r=>r.read).map(r=>r.path),stamps=[];
    const onMarker=path=>stamps.push([path,this.signals.stamp(path)]);
    onMarker(join(this.root,'registry.json'));
    let registry;
    try{registry=this.kernel.managed.projectRegistry();}catch(error){if(error.code!=='ENOENT')throw error;}
    const directories=registry===undefined?[]:guidanceDirectories(registry,this.kernel.store.systemId,event.cwd,roots,aliases);
    const actual=observeCheckoutLocation(event.cwd,roots,{aliases,directories,onMarker});
    root=actual.path;
    if(cached||this.guidanceLocations.size<policy.resources.maximumResidentSessions)
     this.guidanceLocations.set(cacheKey,{...actual,cwd:realpathSync(event.cwd),stamps});
   }
  }catch(error){if(error.code==='ENOENT'||error.code==='FORBIDDEN'||error instanceof DomainError)return {loaded:true,scope:false,observed:false,reason:error.code};throw error;}
  const path=join(root,'AGENTS.md'),sourceId=id(['managed-guidance',config.contextId,path]),old=snapshot.controlState.guidanceSources?.[sourceId];
  const definition={label:'Project agent guidance',locator:{kind:'file',path},selection:{kind:'whole'},locations:[root],classification:'private',evidence:{sources:[snapshot.controlState.managedPolicies.current.ref],method:'Owner-adopted canonical project guidance discovery; captured text is evidence, not adopted instruction authority',artifactDigests:[]}};
  let pendingRegistration=false;try{lstatSync(join(this.directory,id(guidanceStep('guidance.register',config,definition))+'.json'));pendingRegistration=true;}catch(error){if(error.code!=='ENOENT')throw error;}
  if(pendingRegistration||!old||!same(old.value.definition,definition))this.guidanceRequest('guidance.register',config,definition,{id:sourceId,definition,active:true});
  if(!this.guidanceSignals.has(path)&&this.guidanceSignals.size<policy.resources.maximumResidentSessions){this.guidanceSignals.set(path,{path,notify:()=>this.queueGuidance(sourceId,config,event)});this.selectSignals();}
  let metadata;try{const s=lstatSync(path,{bigint:true});if(!s.isFile()||s.isSymbolicLink())fail('IDENTITY_CONFLICT','Canonical guidance is not a regular source');if(s.size>BigInt(policy.resources.maximumSourceBytes))fail('LIMIT_EXCEEDED','Canonical guidance exceeds the managed source budget');metadata=[s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].map(String);}catch(error){if(error.code!=='ENOENT')return {loaded:true,scope:true,observed:false,source:this.kernel.ref(config.contextId,sourceId),reason:error.code??'SOURCE_UNAVAILABLE'};metadata=['missing'];}
  const cached=this.guidanceSources.get(sourceId);
  if(!cached||!same(cached.metadata,metadata)){
   const result=this.guidanceRequest('guidance.refresh',config,[sourceId,metadata,policy.revision],{sourceId},policy);
   if(!result)return {loaded:true,scope:true,observed:false,source:this.kernel.ref(config.contextId,sourceId),reason:'GUIDANCE_INTERVAL_BUDGET'};
   this.guidanceSources.set(sourceId,{metadata,result});
  }
  const result=this.guidanceSources.get(sourceId)?.result??old;
  if(watchSource&&!this.guidanceWatchers.has(path)&&this.guidanceWatchers.size<policy.resources.maximumResidentSessions){
   try{const watcher=watch(root,(_event,name)=>{if(this.closed||name&&name.toString()!=='AGENTS.md')return;this.guidanceWatchEvents++;this.queueGuidance(sourceId,config,event);});watcher.on('error',error=>{this.guidanceProblems.set(sourceId,{code:error.code??'WATCH_UNAVAILABLE'});watcher.close();this.guidanceWatchers.delete(path);});this.guidanceWatchers.set(path,watcher);}catch(error){this.guidanceProblems.set(sourceId,{code:error.code??'WATCH_UNAVAILABLE'});}
  }
  return {loaded:true,scope:true,observed:result?.value.latest?.state==='ready',source:this.kernel.ref(config.contextId,sourceId),...(result?.value.latest?.capture?{capture:result.value.latest.capture}:{}),reason:result?.value.latest?.state??'unknown'};
 }
 async attach(config,event,eventId,session,inheritedOverrides={}){
  const snapshot=this.snapshot(config.contextId),policy=this.kernel.managed.policy(snapshot);
  if(!config.enabled||!policy?.enabled||digest(policy)!==config.policyDigest)return {accepted:false,hookOutput:{},diagnostic:'Managed policy/configuration changed; review the current setup'};
  const runtime=policy.runtimes.find(r=>r.runtimeId===config.runtimeId&&r.contractDigest===config.contractDigest);
  const kind=event.agent_id?'helper':'work';if(!runtime?.kinds.includes(kind))return {accepted:false,hookOutput:{},diagnostic:'Native session kind/contract is outside adopted policy'};
  let bound=snapshot.controlState.managedSessions?.[key(session)]?.value;
  if(bound&&!['work','helper'].includes(bound.kind))return {accepted:false,hookOutput:{},diagnostic:'This session has an explicit excluded/private kind; no automatic intake'};
  const request={contextId:config.contextId,expectedRevision:snapshot.context.revision,idempotencyKey:'native-attach:'+eventId,...(Object.keys(inheritedOverrides).length?{overrides:inheritedOverrides}:{}),observation:{kind:'native-hook',hostId:config.hostId,contractDigest:config.contractDigest,eventId,session,sessionKind:kind,...(event.agent_id?{parentSession:{runtimeId:config.runtimeId,sessionId:event.session_id},nativeAgentId:event.agent_id}:{}),...(event.cwd?{location:event.cwd}:{}),observedAt:new Date(this.now()).toISOString()}};
  const step='native-attach:'+digest([session,config.policyDigest,config.contractDigest]);
  const needsAttach=!bound||bound.policyDigest!==config.policyDigest||bound.lifecycle!=='active'||Object.entries(inheritedOverrides).some(([feature,value])=>bound.overrides[feature]!==value);
  let journal,path;
   if(needsAttach){
    path=join(this.directory,id(step)+'.json');try{journal=readPrivateJson(path,1048576);if(journal.step!==step||!same(journal.input.observation.session,session))fail('IDENTITY_CONFLICT','Retained attachment belongs to another basis');}catch(error){if(error.code!=='ENOENT')throw error;path=this.prepare(step,{input:request,stage:'prepared'});journal=readPrivateJson(path,1048576);}
    bound=this.domain('session.attach',journal.input);
   }
  const before=this.memory.focusState(session);
  const inheritedOff=inheritedOverrides.memory==='disabled',explicitOff=before.subscription.revision>0&&!before.subscription.enabled||inheritedOff;
  if(needsAttach&&!journal.memory){
   if(policy.defaults.memory&&!explicitOff&&bound.overrides.memory!=='disabled'){
    const subrequest=journal.memoryRequest??{session,expectedRevision:before.subscription.revision,idempotencyKey:step+':memory',enabled:true};
    journal.memoryRequest=subrequest;replacePrivate(path,canonical(journal)+'\n');journal.memory=this.memory.configure(subrequest,this.principalId);this.updateEnrollment();journal.stage='memory-configured';replacePrivate(path,canonical(journal)+'\n');
   }else if(inheritedOff&&before.subscription.enabled){
    const subrequest=journal.memoryRequest??{session,expectedRevision:before.subscription.revision,idempotencyKey:step+':memory-off',enabled:false};journal.memoryRequest=subrequest;replacePrivate(path,canonical(journal)+'\n');journal.memory=this.memory.configure(subrequest,this.principalId);this.updateEnrollment();journal.stage='memory-disabled-by-parent';replacePrivate(path,canonical(journal)+'\n');
   }else {journal.memory={subscription:before.subscription};journal.stage='memory-skipped';replacePrivate(path,canonical(journal)+'\n');}
  }
  const currentPolicy=this.kernel.managed.policy(this.snapshot(config.contextId)),after=this.memory.focusState(session);
  if(!currentPolicy?.enabled||digest(currentPolicy)!==config.policyDigest)return {accepted:false,hookOutput:{},diagnostic:'Policy changed during attachment; retain original saga for reconciliation'};
  const memoryEnabled=after.subscription.enabled&&!explicitOff;
  const guidance=this.guidance(config,event);
  // Subscription off is already durable in the memory store. Project it into
  // effective coverage without turning it into a second explicit override.
  const managed=this.kernel.managed,subscription=after.subscription;
  bound=this.commitSession(config.contextId,session,step+':observed',v=>({
   ...v,focusRevision:after.focus?.revision??0,
   features:managed.featureStatus(policy,{sessionKind:kind},{...v.overrides,...(explicitOff?{memory:'disabled'}:{})},{
    authenticated:true,memory:memoryEnabled,subscription,guidance:guidance.loaded,
    ...(this.engine?.coverage()??{preparation:false,production:false,retirement:false}),
    scopes:{memory:true,guidance:guidance.scope,preparation:!!v.work,production:!!v.work,retirement:!!v.work},
    observedFeatures:[
     ...v.features.filter(f=>f.observed&&(f.feature!=='memory'||managed.sameEnrollment(f,subscription))).map(f=>f.feature),
     ...(this.engine?.observed(session)??[]),...(guidance.observed?['guidance']:[]),
    ],
   }),
  }),{policyDigest:config.policyDigest,subscription:subscription.revision});
  if(path)unlinkSync(path);
  return {accepted:true,session:bound,hookOutput:{}};
 }
 observe(input,live=true){
  const pending=(this.observationTail??Promise.resolve()).then(async()=>{
   if(this.closed)fail('CAPABILITY_UNAVAILABLE','Managed host is closing; retained native events remain available');
   const result=await this.observeCurrent(input,live);
   // An opt-out or a superseded host can skip observePrompt. A prior
   // prepared selection still needs its own admission before either a
   // callback or background recovery may acknowledge the envelope.
   if(this.directory&&input.event?.hook_event_name==='UserPromptSubmit'){
    let marker;
    try{marker=readPrivateJson(join(this.directory,id('native-input:'+input.id)+'.json'),1048576);}
    catch(error){if(error.code!=='ENOENT')throw error;}
    if(marker&&!this.memory.hasExactObservation(marker.input,marker.nativeReceipt))
     fail('IDENTITY_CONFLICT','The prepared prompt remains unobserved under the current enrollment. Preserve the original event for review.');
   }
   return result;
  });
  this.observationTail=pending.catch(()=>{});return pending;
 }
 // The exchange is a first-delivery observation. By the time an unacknowledged
 // callback returns, a newer answer can be at the end of the same transcript.
 // Bind the original selection before reading that file again.
 observePrompt(input,event,session,subscription,config,limit){
  const subscriptionRevision=subscription.revision;
  const step='native-input:'+input.id;
  const nativeReceipt=(event.hook_event_id?.trim()?'event:':'journal:')+digest({configurationDigest:input.configurationDigest,event});
  const prior=this.memory.nativeReceipt(session,input.id);
  const committed=prior?.receipt;
  if(committed){
   if(committed!==nativeReceipt)fail('IDEMPOTENCY_CONFLICT','Native delivery identity already names another input');
   // A crash can separate the intake commit from its session projection.
   // Repair only an observation made during this enrollment.
   return memoryEnrollment(subscription,prior.subscriptionRevision)==='MemoryEnrollmentReady';
  }
  const message={text:event.prompt,authorship:'unknown',...(typeof event.turn_id==='string'?{turnId:event.turn_id}:{})};
  const base={session,deliveryId:input.id,automatic:{subscriptionRevision},message};
  const path=join(this.directory,id(step)+'.json');
  let marker;
  try{marker=readPrivateJson(path,1048576);}catch(error){if(error.code!=='ENOENT')throw error;}
  let observed;
  if(marker?.nativeReceipt!==undefined){
   const original={...marker.input};delete original.exchange;
   if(marker.formatVersion!==1||marker.stage!=='prepared'||marker.step!==step||
      !same(original,base)||marker.nativeReceipt!==nativeReceipt||marker.selectionDigest!==digest(marker.input)||Object.keys(marker).length!==6)
    fail('IDENTITY_CONFLICT','Native delivery differs from the retained selection');
   observed=marker.input;
  }else{
   const {exchange}=event.agent_id?{exchange:[]}:readCodexExchange({codexHome:config.codexHome,transcriptPath:event.transcript_path,sessionId:event.session_id,maximumBytes:Math.max(1024,Math.min(limit,1048576)),maximumTextBytes:Math.max(0,limit-Buffer.byteLength(event.prompt))});
   observed={...base,...(exchange.length?{exchange}:{})};
   // Older stores have no native receipt. Keep their exact-observation rule.
   if(committed===null){
    if(!this.memory.hasExactObservation(observed))fail('IDEMPOTENCY_CONFLICT','Native delivery differs from the retained observation');
    return false;
   }
   if(marker){
    if(marker.formatVersion!==1||marker.stage!=='prepared'||marker.step!==step||Object.keys(marker).length!==4||!same(marker.input,observed))
     fail('IDENTITY_CONFLICT','Legacy delivery differs from the retained selection');
   }else this.prepare(step,{input:observed,stage:'prepared',nativeReceipt,selectionDigest:digest(observed)});
  }
  // Keep the first exchange even when a live prompt arrives just before the
  // worker uses a newly freed slot for an older, already held submission.
  if(input.intakeOrdinal!==undefined&&this.intakeProblems.size){
   const sessionKey=digest(session);
   for(const {capacity} of this.intakeProblems.values()){
    if(capacity?.key===sessionKey&&capacity.ordinal<input.intakeOrdinal)
     throw Object.assign(new DomainError('LIMIT_EXCEEDED','An earlier prompt is waiting for memory capacity'),{memoryCapacity:{key:sessionKey,scope:capacity.scope}});
   }
  }
  const admission=this.memory.observe(observed,marker&&!marker.nativeReceipt?undefined:nativeReceipt);
  this.memoryWorker.wake();
  unlinkSync(path);
  return !admission.replayed;
 }
 async observeCurrent(input,live){
  const config=this.config();if(!config||digest(config)!==input.configurationDigest)return {accepted:false,hookOutput:{},diagnostic:'No matching adopted managed host configuration'};
  const policy=this.kernel.managed.policy(this.snapshot(config.contextId));if(!config.enabled||!policy?.enabled||digest(policy)!==config.policyDigest)return {accepted:false,hookOutput:{},diagnostic:'Current managed policy or host configuration stops native intake'};
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(input.id??'')||Buffer.byteLength(canonical(input))>131072)fail('INVALID_ARGUMENT','Native hook identity/input exceeds its supported private contract');
  // Keep the journal and delivery identity intact. A transcript is optional,
  // including when a native client explicitly reports no path.
  const event=input.event?.transcript_path===null ? {...input.event} : input.event;
  if(event?.transcript_path===null)delete event.transcript_path;
  if(!event||typeof event!=='object'||!supported.has(event.hook_event_name)||typeof event.session_id!=='string')return {accepted:false,hookOutput:{},diagnostic:'Unsupported native event identity'};
  const fields=new Set(['hook_event_name','hook_event_id','session_id','agent_id','transcript_path','cwd','turn_id','prompt','tool_name','tool_use_id','toolInputDigest','toolResultDigest']);
  if(Object.keys(event).some(name=>!fields.has(name))||Object.entries(event).some(([name,value])=>typeof value!=='string'||Buffer.byteLength(value)>(name==='prompt'?policy.resources.maximumSourceBytes:['cwd','transcript_path'].includes(name)?4096:256)))fail('INVALID_ARGUMENT','Native hook metadata is unsupported or exceeds its bounded contract');
  let session={runtimeId:config.runtimeId,sessionId:event.session_id},inheritedOverrides={};
  if(event.agent_id){
   if(typeof event.agent_id!=='string'||!event.agent_id.length||Buffer.byteLength(event.agent_id)>256)return {accepted:false,hookOutput:{},diagnostic:'Native child identity is unsupported'};
   const parent=this.session(config.contextId,session);
   if(!parent||parent.lifecycle!=='active'||!['work','helper'].includes(parent.kind))return {accepted:false,hookOutput:{},diagnostic:'The parent has no current admitted ordinary-session binding; no child or parent was enrolled'};
   inheritedOverrides=Object.fromEntries(Object.entries(parent.overrides).filter(([,value])=>value==='disabled'));
   const parentSubscription=this.memory.focusState(session).subscription;
   if(parentSubscription.revision>0&&!parentSubscription.enabled)inheritedOverrides.memory='disabled';
   session={runtimeId:config.runtimeId,sessionId:'child:'+digest([config.hostId,event.session_id,event.agent_id]).slice(7)};
  }
  if(['SessionEnd','SubagentStop'].includes(event.hook_event_name)){
   const existing=this.session(config.contextId,session);
   // The supported hook contract has no session-incarnation token. In
   // particular, a retained old end may arrive after a resume. Keep the
   // attributable signal without closing current work or releasing custody.
   if(!existing)return {accepted:false,hookOutput:{},diagnostic:'Native end signal has no qualified current session; no session was enrolled'};
   const result=this.commitSession(config.contextId,session,'native-end-signal',v=>({...v,endSignal:{eventId:input.id,kind:event.hook_event_name,qualification:'incarnation-unavailable',reason:'The native signal cannot establish that the current resumed session ended; operation and participation custody is unchanged'}}),{eventId:input.id});
   return {accepted:true,session:result,hookOutput:{}};
  }
  if(input.intakeOrdinal!==undefined&&(!Number.isSafeInteger(input.intakeOrdinal)||input.intakeOrdinal<1||input.intakeOrdinal>managedHookSequence(this.root)))fail('IDENTITY_CONFLICT','Native delivery ordinal exceeds its retained admission sequence');
  const prior=this.session(config.contextId,session);
  if(prior?.lifecycle==='closed'&&(!['SessionStart','SubagentStart'].includes(event.hook_event_name)||!(input.intakeOrdinal>(prior.closedAtEventOrdinal??0))))return {accepted:false,hookOutput:{},diagnostic:'This retained native event predates explicit closure or lacks a fresh start; the session remains closed'};
  const attached=await this.attach(config,event,input.id,session,inheritedOverrides);if(!attached.accepted)return attached;
  if(event.hook_event_name==='UserPromptSubmit'&&this.allowAutomatic(session)){
   const before=this.memory.focusState(session);
   if(before.subscription.enabled){
    const policy=this.kernel.managed.policy(this.snapshot(config.contextId));
    if(typeof event.prompt!=='string'||Buffer.byteLength(event.prompt)>policy.resources.maximumSourceBytes)fail('LIMIT_EXCEEDED','Native input exceeds the admitted source bound; no source was captured');
    const admitted=this.observePrompt(input,event,session,before.subscription,config,policy.resources.maximumSourceBytes);
    if(admitted)this.commitSession(config.contextId,session,'memory-intake-observed',v=>({...v,features:v.features.map(f=>f.feature==='memory'&&f.loaded?{...f,observed:true,omitted:[]}:f)}),{subscriptionRevision:before.subscription.revision});
   }
  }
  if(this.engine&&['PreToolUse','PostToolUse','Stop','Interrupt'].includes(event.hook_event_name))await this.engine.observe(config,event,session,input.id);
  if(!live||!['SessionStart','UserPromptSubmit'].includes(event.hook_event_name)||!this.allowAutomatic(session))return {accepted:true,session:this.session(config.contextId,session),hookOutput:{}};
  const subscription=this.memory.subscription(session);
  const hookOutput=subscription.enabled?this.memory.hook({session,maximumBytes:4096,event:event.hook_event_name,
   location:event.cwd,subscriptionRevision:subscription.revision},this.memoryWorker?.status?.(),this.enrollmentStatus(),
   {eventId:event.hook_event_id,child:!!event.agent_id}):{};
  return {accepted:true,session:this.session(config.contextId,session),hookOutput};
 }
 close(){this.closed=true;this.unwatchCapacity?.();this.signals.close();this.intakeSignals.close();clearTimeout(this.intakeRetry);clearImmediate(this.guidancePending);clearImmediate(this.recoveryPending);for(const watcher of this.guidanceWatchers.values())watcher.close();this.guidanceWatchers.clear();this.guidanceQueue.clear();return Promise.allSettled([this.recoveryRunning,this.observationTail].filter(Boolean));}
}
