import {watch,lstatSync} from 'node:fs';
import {join,dirname,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import {MetadataSignals} from './metadata-signals.mjs';
import {HousekeepingLedger} from './housekeeping-ledger.mjs';
import {HousekeepingProducerFamily} from './housekeeping-producer.mjs';
import {HousekeepingFamily} from './housekeeping-family.mjs';
import {acquireHousekeeping,releaseHousekeeping} from './housekeeping-coordination.mjs';
import {housekeepingFrontier} from './housekeeping-records.mjs';
import {buildHousekeepingIndex,artifactKey} from './housekeeping-index.mjs';
import {reviewCaptureRetention} from './capture-retention.mjs';
import {captureDirectory,captureTarget} from './captures.mjs';
import {readPrivateBytes,readPrivateJson,replacePrivate} from './private-files.mjs';
import {canonical,digest,bytesDigest,fail,failReadBudget} from './json.mjs';
import {validateSurface} from './bindings.mjs';
import {parseJson} from './wire.mjs';
import * as core from './semantic-core.mjs';

const limitations=['Read-only preparation; proposals grant no filesystem effect, recovery, goal activation or complete global non-use claim.','Two immutable proposal observations per group are retained; expired proposals require current preparation, not an assumed executable plan.','Current native authority, actual readers, identities, preservation and capacity must be admitted separately before any effect.'];
const optional=(path,bound)=>{try{return readPrivateBytes(path,bound);}catch(error){if(error.code==='ENOENT')return;throw error;}};
const targetKey=target=>canonical(target);
const candidate=decision=>['CaptureRetentionCandidateExact','CaptureRetentionCandidateRebuild','CaptureRetentionCandidateMeaning'].includes(decision);
function validatePreparationConfiguration(value){
 validateSurface('HousekeepingPreparationConfiguration',value);
 if(Buffer.byteLength(canonical(value))>65536)fail('LIMIT_EXCEEDED','Preparation configuration exceeds64KiB');
 if(value.enabled&&!value.groups.length)fail('INVALID_ARGUMENT','Enabled preparation requires an explicit nonempty scope');
 if(!Number.isInteger(value.maximumPreparationsPerHour)||value.maximumPreparationsPerHour<1||value.maximumPreparationsPerHour>128||!Number.isInteger(value.reconciliationMillis)||value.reconciliationMillis<1000||value.reconciliationMillis>86400000||value.groups.length>8)fail('LIMIT_EXCEEDED','Preparation requires1–128 observations/hour, a1s–24h explicit reconciliation interval and at most8 groups');
 const jobs=new Set();
 for(const group of value.groups){
  if(!group.id.length||group.id.length>128||jobs.has(group.id)||!group.frontier.length||group.frontier.length>8||!group.reviews.length||group.reviews.length>8)fail('INVALID_ARGUMENT','Select distinct bounded preparation groups and1–8 registered frontiers/reviews');jobs.add(group.id);
  const targets=new Set();for(const target of group.frontier){captureTarget(target);if(targets.has(targetKey(target)))fail('INVALID_ARGUMENT','Duplicate preparation frontier');targets.add(targetKey(target));}
  const reviewed=new Set();let ids=0;
  for(const review of group.reviews){
   captureTarget(review.target);if(!targets.has(targetKey(review.target))||reviewed.has(targetKey(review.target)))fail('INVALID_ARGUMENT','Select distinct reviews inside the explicit frontier');reviewed.add(targetKey(review.target));
   if(![review.policyFile,review.custodyFile].every(isAbsolute)||!review.payloadIds.length||review.payloadIds.some(id=>!id.length||id.length>256)||new Set(review.payloadIds).size!==review.payloadIds.length)fail('INVALID_ARGUMENT','Select absolute private policy/custody files and distinct declared payload IDs');ids+=review.payloadIds.length;
  }
  if(ids>128||Buffer.byteLength(canonical(group))>32768)fail('LIMIT_EXCEEDED','One group selects at most128 review IDs and32KiB routing metadata');
 }
 return value;
}

/** One authenticated daemon component. No models, payload reads or effect imports.
 * It reuses the daemon's maintenance timer and the existing core scheduler.
 */
export class HousekeepingRuntime{
 constructor(root,systemId,domain,{now=()=>Date.now(),watchFiles=true,onChange=()=>{},instanceId=randomUUID()}={}){
  Object.assign(this,{root,systemId,domain,now,watchFiles,onChange,instanceId});this.dir=join(root,'runtime/housekeeping');this.configPath=join(root,'runtime/housekeeping-preparation.json');this.watchers=[];this.dependencies=new Map();this.state={state:'disabled',reason:'Concurrent preparation is not enabled'};
  this.verifierFamily=new HousekeepingFamily(root,domain);this.producerFamily=new HousekeepingProducerFamily(root,domain);this.family=this.verifierFamily;
  this.onConfigurationSignal=()=>this.reload();this.signals=new MetadataSignals({automatic:watchFiles});this.signals.select(this.configurationSignals());
  // Darwin can block the event loop on FSEvents teardown. The selected configuration paths already share a metadata timer.
  if(watchFiles&&process.platform!=='darwin')try{this.configWatcher=watch(join(root,'runtime'),(_kind,name)=>{if(['housekeeping-preparation.json','housekeeping-family.json','housekeeping-producer.json'].includes(name?.toString()))this.reload();}).on('error',()=>{this.watchIssue='Configuration notifications unavailable; bounded metadata reconciliation remains active';});}catch{this.watchIssue='Configuration notifications unavailable; bounded metadata reconciliation remains active';}
  this.reload();
 }
 configurationSignals(){return ['housekeeping-preparation.json','housekeeping-family.json','housekeeping-producer.json'].map(name=>({path:join(this.root,'runtime',name),notify:this.onConfigurationSignal}));}
 change(method,input){return this.ledger[method]({expectedRevision:this.ledger.revision(),idempotencyKey:randomUUID(),...input});}
 ensureLedger(){return this.ledger??=new HousekeepingLedger(join(this.dir,'coordination.sqlite'),this.systemId);}
 async enroll(input){if(this.family!==this.producerFamily)fail('CAPABILITY_UNAVAILABLE','No ordinary producer is enrolled; select its explicit standing policy first');const result=await this.producerFamily.enroll(input);this.onChange('configuration');return result;}
 async acquire(input){const result=await acquireHousekeeping(this.root,this.systemId,this.ensureLedger(),input,this.domain);this.onChange();return result;}
 release(input){const result=releaseHousekeeping(this.ensureLedger(),input);this.onChange();return result;}
 async runProducer(run){
  if(this.closed)fail('CAPABILITY_UNAVAILABLE','The producer runtime is closing; preserve the selected work');
  this.foreground??=new Set();const work=Promise.resolve().then(run);this.foreground.add(work);this.onChange();
  try{return await work;}finally{this.foreground.delete(work);this.onChange();}
 }
 unavailable(reason){this.signals.select(this.configurationSignals());this.config=undefined;this.state={state:'unavailable',reason};for(const w of this.watchers)w.close();this.watchers=[];this.onChange();}
 reload(){
  if(this.closed)return;this.signals.select(this.configurationSignals(),{refresh:true});this.generation=(this.generation??0)+1;for(const w of this.watchers)w.close();this.watchers=[];
  try{
   this.verifierFamily.reload();this.producerFamily.reload();
   if(this.verifierFamily.error)throw this.verifierFamily.error;if(this.producerFamily.error)throw this.producerFamily.error;
   if(this.verifierFamily.config?.enabled&&this.producerFamily.config?.enabled)fail('REVISION_CONFLICT','Choose one standing producer; existing verifier/ordinary enrollment is not overwritten');
   this.family=this.producerFamily.config?.enabled?this.producerFamily:this.verifierFamily;
   const bytes=optional(this.configPath),explicit=bytes?validatePreparationConfiguration(parseJson(bytes.toString('utf8'))):undefined;
   if(explicit?.enabled&&this.family.config?.enabled)fail('REVISION_CONFLICT','Explicit preparation and standing family routes need separate operator selection; neither is overwritten');
   this.config=explicit?.enabled?explicit:this.family.preparationConfiguration()??explicit;
   this.state={state:this.config?.enabled||this.family.config?.enabled?'ready':'disabled',reason:this.config?.enabled?'Read-only preparation is enabled':this.family.config?.enabled?'Standing producer is enabled; waiting for an admitted sealed child':'Concurrent preparation is not enabled'};
   if(!this.config?.enabled){this.onChange('configuration');return;}
   if(this.config.groups.some(group=>group.frontier.some(target=>target.systemId!==this.systemId)))fail('INVALID_ARGUMENT','Preparation targets must name this authenticated system');
   this.ensureLedger();
   for(const row of this.ledger.db.prepare('SELECT id FROM preparations WHERE active IS NOT NULL').all()){
    if(this.running)break;const job=this.ledger.readPreparation(row.id);this.change('recoverPreparation',{job:row.id,claim:job.claim});
   }
   this.nextReconcile=this.now()+this.config.reconciliationMillis;
   const files=new Map();
   const signalFiles=this.configurationSignals();
   for(const group of this.config.groups){
    const paths=[...group.frontier.map(target=>join(captureDirectory(this.root,target),'current.json')),...group.reviews.flatMap(review=>[review.policyFile,review.custodyFile])];
    const notify=()=>this.notice(group,'metadata-reconciliation');for(const path of paths)signalFiles.push({path,notify});
    for(const path of paths){if(!files.has(dirname(path)))files.set(dirname(path),new Map());const dir=files.get(dirname(path));if(!dir.has(path))dir.set(path,[]);dir.get(path).push(group);}
   }
   this.signals.select(signalFiles);for(const group of this.config.groups)this.notice(group,'startup:'+this.instanceId);
   if(this.watchFiles)for(const [dir,paths]of files){
    const stat=lstatSync(dir);if(!stat.isDirectory()||stat.isSymbolicLink()||stat.uid!==process.getuid())fail('IDENTITY_CONFLICT','Preparation watches only existing owned metadata directories');
    let watcher;try{watcher=watch(dir,(_kind,name)=>{for(const [path,groups]of paths)if(!name||join(dir,name.toString())===path)for(const group of groups)this.notice(group,'metadata');});}catch{this.watchIssue='Input notifications unavailable; bounded metadata reconciliation remains active';continue;}watcher.on('error',()=>{this.watchIssue='Input notifications unavailable; bounded metadata reconciliation remains active';watcher.close();});this.watchers.push(watcher);
   }
   this.wake();this.onChange('configuration');
  }catch(error){this.unavailable(error.code??'Preparation configuration/custody is unavailable');}
 }
 notice(group,cause){
  if(!this.config?.enabled||this.closed||!this.config.groups.some(current=>canonical(current)===canonical(group)))return;
  try{
   const values=[...group.frontier.map(target=>join(captureDirectory(this.root,target),'current.json')),...group.reviews.flatMap(review=>[review.policyFile,review.custodyFile])].map(path=>{try{return {path,digest:bytesDigest(readPrivateBytes(path))};}catch(error){return {path,error:error.code??'unavailable'};}});
   this.change('notice',{job:group.id,selection:group,signal:digest({cause,group,values})});this.wake();
  }catch(error){this.state={state:'unavailable',reason:error.code??'Preparation backlog is unavailable'};this.onChange();}
 }
 committed(event){
  if(!this.config?.enabled)return;
  for(const group of this.config.groups){
   const refs=this.dependencies.get(group.id)??group.frontier.map(target=>({systemId:target.systemId,contextId:target.contextId,id:target.incidentId}));
   if(core.captureAuthorityChange(event.method)&&refs.some(ref=>ref.contextId===event.contextId)||event.subjectRefs?.some(ref=>refs.some(item=>targetKey(item)===targetKey(ref))))this.notice(group,'commit:'+digest(event));
  }
 }
 budget(){
  const path=join(this.dir,'preparation-budget.json');let value;try{value=readPrivateJson(path,1024);}catch(error){if(error.code!=='ENOENT')throw error;value={formatVersion:1,windowStart:this.now(),count:0};}
  if(value.formatVersion!==1||Object.keys(value).sort().join(',')!=='count,formatVersion,windowStart'||!Number.isSafeInteger(value.windowStart)||!Number.isInteger(value.count)||value.count<0||value.count>128)fail('IDENTITY_CONFLICT','Preparation budget is unsupported; preserve it');
  if(this.now()-value.windowStart>=3600000)value={formatVersion:1,windowStart:this.now(),count:0};return value;
 }
 nextDelay(){
  if(!this.config?.enabled||this.closed)return null;
  return Math.max(0,Math.ceil(Math.min(this.nextReconcile??Infinity,this.budgetUntil??Infinity)-this.now()));
 }
 maintain(){
  this.signals.poll();
  if(!this.config?.enabled||this.closed)return;
  if(this.now()>=(this.nextReconcile??Infinity)){this.nextReconcile=this.now()+this.config.reconciliationMillis;for(const group of this.config.groups)this.notice(group,'reconcile:'+this.now());}
  if(this.now()>=(this.budgetUntil??Infinity)){this.budgetUntil=undefined;this.wake();}
 }
 async read(method,input){if(this.closed||!this.config?.enabled||this.activeGeneration!==this.generation)fail('CAPABILITY_UNAVAILABLE','Selected preparation configuration changed; preserve queued work');const value=await this.domain(method,input);await new Promise(resolve=>setImmediate(resolve));return value;}
 async observe(group){
  const domain=(method,input)=>this.read(method,input),selections=group.frontier.map(target=>({target})),frontier=await housekeepingFrontier(this.root,selections,domain),index=buildHousekeepingIndex(frontier.entries,{complete:frontier.complete}),reviews=[],authorities=[],refs=[];
  for(const target of group.frontier){const {revision:_,...context}=await domain('context.get',{contextId:target.contextId,includeAuthorityRevision:true});authorities.push(context);refs.push({systemId:target.systemId,contextId:target.contextId,id:target.incidentId});}
  for(const selection of group.reviews){
   const item=frontier.entries.find(entry=>targetKey(entry.experiment.target)===targetKey(selection.target));
   if(!item){reviews.push({target:selection.target,error:'Current package is unavailable in the authorized frontier'});continue;}
   const selected=selection.payloadIds.map(id=>item.payloads.find(payload=>payload.id===id));
   if(selected.every(payload=>payload?.availability.kind==='intentionally-retired')){
    reviews.push({target:selection.target,items:[],basis:[],unavailableSelections:selected.map(payload=>({id:payload.id,availability:payload.availability.kind,rawPresence:'unverified'}))});continue;
   }
   const {contextRevision:_,...review}=await reviewCaptureRetention(this.root,{...selection,manifestDigest:item.experiment.manifestDigest,maximumBytes:65536},domain);reviews.push(review);for(const basis of review.basis)refs.push(basis.ref);
  }
  for(const entry of frontier.entries){refs.push(entry.source);for(const dependency of entry.experiment.resumption.dependencies)refs.push({systemId:dependency.target.systemId,contextId:dependency.target.contextId,id:dependency.target.incidentId});}
  const unique=[...new Map(refs.map(ref=>[canonical(ref),ref])).values()];if(unique.length>256)fail('LIMIT_EXCEEDED','Preparation dependency watch exceeds256 references');
  return {inputDigest:digest({group,index,frontierGaps:frontier.gaps,reviews,authorities}),index,frontier,reviews,refs:unique};
 }
 proposal(group,observed){
  const {index,frontier,reviews}=observed,proposal={formatVersion:1,kind:'housekeeping.consolidation-proposal/1',group:group.id,inputDigest:observed.inputDigest,coverage:index.complete,frontier:frontier.entries.map(entry=>({target:entry.experiment.target,manifestDigest:entry.experiment.manifestDigest,manifestRecord:{systemId:entry.manifest.target.systemId,contextId:entry.manifest.target.contextId,id:entry.manifest.id},packageRecord:entry.source,packageDigest:entry.sourceDigest,members:entry.payloads.length})),gaps:[...frontier.gaps,...index.gaps],items:[],unavailableSelections:[],omittedItems:group.reviews.flatMap(review=>review.payloadIds.map(id=>({target:review.target,id}))),limitations};
  const fits=()=>Buffer.byteLength(canonical(proposal))<=65536;
  for(const review of reviews)for(const row of review.unavailableSelections??[]){
   const prior=proposal.omittedItems;proposal.omittedItems=prior.filter(ref=>!(ref.id===row.id&&targetKey(ref.target)===targetKey(review.target)));proposal.unavailableSelections.push({...row,target:review.target});if(!fits()){proposal.unavailableSelections.pop();proposal.omittedItems=prior;}
  }
  for(const review of reviews)for(const row of review.items??[]){
   const item=index.items.find(item=>item.key===artifactKey(review.target,row.id));if(!item)continue;
   const eligible=candidate(row.decision),decision=core.housekeepingDecision({role:item.role,protected:item.protected,selected:item.selected,terminal:item.terminal,sealed:item.sealed,coverage:index.complete,required:item.required,readers:row.decision==='CaptureRetentionDeferConsumers',policy:row.decision!=='CaptureRetentionDeferPolicy',evidence:eligible,loss:eligible});
   const omitted=proposal.omittedItems;proposal.omittedItems=omitted.filter(ref=>!(ref.id===row.id&&targetKey(ref.target)===targetKey(review.target)));proposal.items.push({...row,target:review.target,role:item.role,decision,reviewDecision:row.decision});
   if(!fits()){proposal.items.pop();proposal.omittedItems=omitted;}
  }
  if(!fits())fail('LIMIT_EXCEEDED','Preparation basis and omission identities exceed64KiB');
  return proposal;
 }
 wake(){if(this.closed||!this.config?.enabled||this.scheduled||this.running)return;this.scheduled=setImmediate(()=>{this.scheduled=undefined;this.running=this.drain().finally(()=>{this.running=undefined;this.onChange();});});}
 async drain(){
  while(!this.closed&&this.config?.enabled){
   let claim;
   try{
    const budget=this.budget();if(budget.count>=this.config.maximumPreparationsPerHour){this.budgetUntil=budget.windowStart+3600000;this.state={state:'budget',reason:'Preparation hourly budget is exhausted; queued work is retained'};return;}
    claim=this.change('claimPreparation',{holder:'daemon:'+this.instanceId,allowedJobs:this.config.groups.map(group=>group.id)}).claim;if(!claim){this.state={state:'ready',reason:'Selected preparation is settled or held; waiting for relevant changes'};return;}
    const generation=this.generation;this.activeGeneration=generation;this.state={state:'preparing',reason:'Preparing sealed input metadata; unrelated work remains available'};this.onChange();budget.count++;replacePrivate(join(this.dir,'preparation-budget.json'),canonical(budget)+'\n');
    let proposal,state;
    try{
     if(canonical(this.config.groups.find(group=>group.id===claim.job)??null)!==canonical(claim.selection))fail('REVISION_CONFLICT','Queued routing differs from the current explicit configuration; await reconciliation');
     const observed=await this.observe(claim.selection),after=await this.observe(claim.selection);
     if(observed.inputDigest!==after.inputDigest)fail('REVISION_CONFLICT','Selected preparation inputs changed; await a relevant event or reconciliation');
     this.dependencies.set(claim.job,after.refs);proposal=this.proposal(claim.selection,after);state=proposal.coverage&&!proposal.omittedItems.length&&proposal.items.some(item=>item.decision==='HousekeepingCandidate')?'prepared':'held';
    }catch(error){proposal={formatVersion:1,kind:'housekeeping.consolidation-proposal/1',group:claim.job,error:{code:error.code??'CAPABILITY_UNAVAILABLE',message:error.code?error.message:'Preparation inputs are unavailable'},limitations};state='held';}
    if(this.closed||generation!==this.generation||!this.config?.enabled){this.change('returnPreparation',{claim});return;}
    this.change('finishPreparation',{claim,state,proposal});claim=undefined;await new Promise(resolve=>setImmediate(resolve));
   }catch(error){this.state={state:'unavailable',reason:error.code??'Preparation coordination needs inspection'};if(claim)try{this.change('returnPreparation',{claim});}catch{/* Preserve an uncertain exact claim. */}return;}
  }
 }
 async authorizeStatus({job,proposalDigest}={}){
  if(!job||!this.ledger)return;
  const row=this.ledger.readPreparation(job),proposal=proposalDigest?this.ledger.readPreparation(job,proposalDigest):row.proposal;
  const targets=[...(row.selection.frontier??[]),...(proposal?.value.frontier??[]).map(entry=>entry.target)],seen=new Set();
  for(const target of targets){const key=targetKey(target);if(seen.has(key))continue;seen.add(key);await this.domain('incident.get',{contextId:target.contextId,incidentId:target.incidentId});}
  for(const entry of proposal?.value.frontier??[])for(const ref of [entry.manifestRecord,entry.packageRecord]){
   if(ref.systemId!==this.systemId)fail('FORBIDDEN','Prepared source is outside this system');
   const value=await this.domain('graph.query',{contextId:ref.contextId,selector:{ids:[ref.id],assertionStatus:'asserted'},limit:1});if(!value.items.some(item=>canonical(item.record.ref)===canonical(ref)))fail('NOT_FOUND','Prepared source was withdrawn or is inaccessible; obtain current preparation');
  }
  return {job,proposalDigest:proposal?.digest??null};
 }
 status({job,proposalDigest,maximumBytes=16384,handleIds}={},admitted){
  if(!Number.isSafeInteger(maximumBytes)||maximumBytes<1024||maximumBytes>65536)fail('INVALID_ARGUMENT','Preparation status budget must be1024–65536bytes');
  if(proposalDigest&&!job)fail('INVALID_ARGUMENT','Select --job with its exact proposal digest');
  const jobs=this.ledger?this.ledger.db.prepare('SELECT id FROM preparations ORDER BY id').all().map(row=>{const value=this.ledger.readPreparation(row.id);return {id:row.id,phase:value.phase,...(value.proposal?{proposalDigest:value.proposal.digest}:{})};}):[];
  let unloaded=false;if(!this.ledger)try{lstatSync(join(this.dir,'coordination.sqlite'));unloaded=true;}catch(error){if(error.code!=='ENOENT')unloaded=true;}
  const value={...this.state,...(this.watchIssue?{reason:this.state.reason+'; '+this.watchIssue}:{}),...(this.ledger?{coordinationRevision:this.ledger.revision()}:{}),jobs,...(this.executionStatus?{execution:this.executionStatus()}:{}),...(this.family.config||this.family.error||this.family.saved?{family:this.family.status()}:{}),omittedFields:unloaded?['retainedJobs']:[],limitations};
  if(handleIds){if(!Array.isArray(handleIds)||handleIds.length<1||handleIds.length>64||new Set(handleIds).size!==handleIds.length)fail('INVALID_ARGUMENT','Observe1–64 distinct exact handle IDs');value.handles=this.ledger?this.ledger.observeHandles(handleIds):handleIds.map(id=>({id,state:unloaded?'unavailable':'absent'}));}
  if(job){
   if(!this.ledger)fail(unloaded?'CAPABILITY_UNAVAILABLE':'NOT_FOUND',unloaded?'Retained preparation is not loaded; inspect the reported configuration/custody fault':'No preparation is retained');
   if(admitted&&admitted.job!==job)fail('IDENTITY_CONFLICT','Preparation read admission names a different job');
   const selected=admitted?admitted.proposalDigest:proposalDigest,retained=this.ledger.readPreparation(job,selected??undefined),proposal=selected?retained:retained.proposal;
   if(admitted&&admitted.proposalDigest===null){if(proposal)value.omittedFields.push('proposalChanged');}
   else if(proposal)value.proposal=proposal;
  }
  if(Buffer.byteLength(canonical(value))>maximumBytes){delete value.proposal;value.omittedFields.push('proposal');}
  if(value.execution&&Buffer.byteLength(canonical(value))>maximumBytes){delete value.execution;value.omittedFields.push('execution');}
  if(value.family&&Buffer.byteLength(canonical(value))>maximumBytes){delete value.family;value.omittedFields.push('family');}
  const requiredBytes=Buffer.byteLength(canonical(value));if(requiredBytes>maximumBytes)failReadBudget('Preparation status metadata exceeds its budget',{operation:'housekeeping.status',maximumBytes,requiredBytes,maximumAllowedBytes:65536,recovery:{...(job?{job}:{}),maximumBytes:65536}});
  validateSurface('HousekeepingPreparationStatus',value);return value;
 }
 async idle(){this.signals.poll(true);while(this.scheduled||this.running){if(this.scheduled)await new Promise(resolve=>setImmediate(resolve));if(this.running)await this.running;}}
 close(){
  if(this.closing)return this.closing;this.closed=true;this.signals.close();clearImmediate(this.scheduled);this.scheduled=undefined;this.configWatcher?.close();for(const w of this.watchers)w.close();
  return this.closing=(async()=>{if(this.running)await this.running;if(this.foreground?.size)await Promise.allSettled([...this.foreground]);this.ledger?.close();})();
 }
}
