import {spawn} from 'node:child_process';
import {mkdirSync,lstatSync,realpathSync,statfsSync,opendirSync} from 'node:fs';
import {join,isAbsolute,relative,sep} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {canonical,digest,DomainError,fail} from './json.mjs';
import {readPrivateJson,publishPrivate,replacePrivate} from './private-files.mjs';
import {catalogIdentity} from './bindings.mjs';
import {sameManagedWork} from './managed-work.mjs';
import {readManagedArtifactIndex} from './managed-artifact-index.mjs';

const same=(a,b)=>canonical(a)===canonical(b),key=s=>digest(s).slice(7);
const inside=(root,path)=>{const part=relative(root,path);return part!== '..'&&!part.startsWith('..'+sep)&&!isAbsolute(part);};
const sensitive=/(?:Bearer\s+\S+|sk-(?:proj-)?[a-z0-9_-]{20,}|--(?:password|api-key|access-token|refresh-token|credential)(?:=|$))/i;

/** An explicitly selected foreground launcher, not a background command runner.
 * A retained dispatch intent is never respawned after loss of its actual handle.
 * Group observation covers the owned group, not escaped/detached descendants. */
export class ManagedProducer {
 constructor(root,{kernel,principalId,now=()=>Date.now()}={}){
  Object.assign(this,{root,kernel,principalId,now});this.running=new Map();
  kernel.managed.nativeReceipt=(contextId,id)=>this.receipt(contextId,id);
  kernel.managed.nativeArtifactIndex=(selection,basis)=>readManagedArtifactIndex(this.root,selection,basis);
  kernel.managed.nativeProducerOrigins=(contextId,id)=>this.read(contextId,id)?.outputOrigins;
  kernel.managed.nativeStoreRoot=realpathSync(root);
 }
 path(contextId,id){return join(this.root,'runtime','managed-producers',key([contextId,id])+'.json');}
 read(contextId,id){let value;try{value=readPrivateJson(this.path(contextId,id),131072);}catch(error){if(error.code==='ENOENT')return;throw error;}
  if(value.formatVersion!==1||value.contextId!==contextId||value.run?.id!==id||value.identity!==digest(value.run)||value.terminal&&value.terminalDigest!==digest(value.terminal)||value.outputOrigins&&value.outputOriginsDigest!==digest(value.outputOrigins))fail('IDENTITY_CONFLICT','Native producer journal differs from its original run/receipt');return value;
 }
 origins(stream){
  return stream.outputIdentities.map(root=>{
   const value={id:root.id,path:root.realPath,device:root.device,inode:root.inode,birthtimeNs:root.birthtimeNs??'0'};let directory;
   try{
    const before=lstatSync(root.realPath,{bigint:true});directory=opendirSync(root.realPath);const present=!!directory.readSync(),after=lstatSync(root.realPath,{bigint:true});
    if(before.birthtimeNs<=0n||String(before.dev)!==root.device||String(before.ino)!==root.inode||String(before.birthtimeNs)!==root.birthtimeNs||before.dev!==after.dev||before.ino!==after.ino||before.birthtimeNs!==after.birthtimeNs||before.mtimeNs!==after.mtimeNs||before.ctimeNs!==after.ctimeNs)return {...value,state:'unknown',reason:'Native root identity or contents changed during its pre-dispatch metadata observation'};
    return {...value,state:present?'pre-existing':'empty'};
   }catch(error){return {...value,state:'unknown',reason:'Native pre-dispatch directory observation unavailable ('+(error.code??'IO_ERROR')+')'};}
   finally{directory?.closeSync();}
  });
 }
 receipt(contextId,id){const state=this.read(contextId,id);return state?.terminal??state?.observation;}
 publishObservation(state,save,phase){
  state.observations??={};let step=state.observations[phase];
  if(step?.result)return step.result;
  if(!step){step=state.observations[phase]={input:{contextId:state.contextId,expectedRevision:this.kernel.store.read(state.contextId).context.revision,idempotencyKey:'native-producer:'+state.dispatchId+':'+phase,id:state.run.id}};save();}
  const publish=()=>{const value=this.domain('stream.observe',step.input);return {revision:value.revision,state:value.state,requestDigest:value.requestDigest};};
  try{step.result=publish();}
  catch(error){
   if(error.code!=='REVISION_CONFLICT'||error.retry!=='refresh'||step.refusal)throw error;
   step.refusal={input:step.input,code:error.code,retry:error.retry};step.input={...step.input,expectedRevision:this.kernel.store.read(state.contextId).context.revision};save();step.result=publish();
  }
  save();return step.result;
 }
 domain(method,input){const result=this.kernel.call(method,input,this.principalId);if(!result.ok)throw Object.assign(new DomainError(result.error.code,result.error.message,result.error.retry),{details:result.error.details});return result.value;}
 current(input){
  const snapshot=this.kernel.store.read(input.contextId),access=this.kernel.authorize(snapshot,'stream.begin',this.principalId,{contextId:input.contextId});this.kernel.managed.private(access);
  const run=this.kernel.managed.entry(snapshot,'streamRuns',input.id,access,{owner:true}).value,stream=this.kernel.managed.entry(snapshot,'streams',run.streamId,access).value,policy=this.kernel.managed.policy(snapshot);
  this.kernel.managed.target(snapshot,stream.work,access);this.kernel.managed.currentBasis(snapshot,run.sourceBasis,access);
  const version=run.streamBasis&&snapshot.controlState.managedEvents?.[run.streamBasis.ref.id];
  if(!version||version.digest!==run.streamBasis.digest||version.value.kind!=='stream-version'||version.value.stream.digest!==snapshot.controlState.streams[stream.id].digest)fail('IDENTITY_CONFLICT','Original producer stream version is missing or changed; no command was launched');
  if(!policy?.enabled||!policy.defaults.production||!stream.enabled||stream.revision!==run.streamRevision||!run.profile||!same(run.profile,stream.profile)||!policy.profiles.some(profile=>same(profile,stream.profile)))fail('REVISION_CONFLICT','Producer policy, stream or profile changed; no command was launched','refresh');
  if(!policy.nativeProducer||!stream.nativeProducer)fail('CAPABILITY_UNAVAILABLE','Native execution needs its independently adopted producer resource frame; checker limits do not constrain a build');
  for(const [name,value] of Object.entries(stream.nativeProducer))if(['minimumAvailableBytes','recoveryBytes'].includes(name)?value<policy.nativeProducer[name]:value>policy.nativeProducer[name])fail('FORBIDDEN','Current native producer resource policy narrowed');
  if(run.expectedOutputBytes>stream.nativeProducer.maximumForecastBytes)fail('LIMIT_EXCEEDED','The declared artifact forecast exceeds this native producer frame');
  const participant=this.kernel.managed.entry(snapshot,'participations',run.participationId,access).value,session=snapshot.controlState.managedSessions?.[key(run.session)]?.value;
  if(participant.state!=='admitted'||participant.role!=='produce'||!same(participant.session,run.session)||!sameManagedWork(participant.work,stream.work)||session?.lifecycle!=='active'||session.overrides.production==='disabled')fail('FORBIDDEN','The current native producer participant/session does not admit this command');
  const checkout=this.kernel.managed.entry(snapshot,'checkouts',stream.checkoutId,access).value;
  if(checkout.generation!==stream.checkoutGeneration)fail('REVISION_CONFLICT','Producer checkout changed','refresh');
  const roots=this.kernel.managed.readRoots(snapshot),cwd=realpathSync(checkout.path),stat=lstatSync(cwd,{bigint:true});
  if(cwd!==checkout.path||String(stat.dev)!==checkout.rootIdentity.device||String(stat.ino)!==checkout.rootIdentity.inode||!roots.some(root=>inside(root,cwd)))fail('IDENTITY_CONFLICT','Native producer checkout identity changed');
  if(this.kernel.managed.projectRegistry)this.kernel.managed.verifyProject(snapshot,checkout.projectId,{path:cwd,commonDir:checkout.commonDir,commonDirIdentity:checkout.commonDirIdentity});
  const storeSpace=statfsSync(this.root,{bigint:true});if(storeSpace.bavail*storeSpace.bsize<BigInt(policy.resources.minimumAvailableBytes)+131072n)fail('LIMIT_EXCEEDED','The producer receipt store has no control/recovery reserve');
  for(const root of stream.outputRoots){const actual=realpathSync(root.path),s=lstatSync(actual,{bigint:true}),before=stream.outputIdentities?.find(item=>item.id===root.id);if(!before||actual!==before.realPath||String(s.dev)!==before.device||String(s.ino)!==before.inode||before.birthtimeNs!==undefined&&String(s.birthtimeNs)!==before.birthtimeNs||!s.isDirectory()||!policy.roots.some(allowed=>allowed.produce&&inside(realpathSync(allowed.path),actual)))fail('IDENTITY_CONFLICT','Producer output root identity or admitted namespace changed');const space=statfsSync(actual,{bigint:true});if(space.bavail*space.bsize<BigInt(stream.nativeProducer.minimumAvailableBytes)+BigInt(stream.nativeProducer.recoveryBytes)+BigInt(run.expectedOutputBytes??0))fail('LIMIT_EXCEEDED','Producer completion/recovery capacity no longer fits');}
  if(!run.invocation||!run.invocation.argv.length||run.invocation.argv.length>64||run.invocation.argv.some(arg=>!arg||arg.includes('\0')||sensitive.test(arg))||Object.keys(run.invocation.environment).length)fail('FORBIDDEN','Native execution requires its bounded original nonsecret argv and no captured ambient environment');
  // Resolving a PATH entry in a later daemon would execute another program.
  if(!isAbsolute(run.invocation.argv[0])||realpathSync(run.invocation.argv[0])!==run.invocation.argv[0])fail('INVALID_ARGUMENT','Select the canonical absolute executable in the original invocation');
  return {snapshot,run,stream,cwd};
 }
 async execute(input){
  if(this.closed)fail('CAPABILITY_UNAVAILABLE','The producer launcher is closing');
  const activeKey=key(input);if(this.running.has(activeKey))return this.running.get(activeKey);
  const task=this.run(input);this.running.set(activeKey,task);try{return await task;}finally{this.running.delete(activeKey);}
 }
 async run(input){
  const retained=this.read(input.contextId,input.id);
  if(retained?.terminal){this.current(input);this.publishObservation(retained,()=>replacePrivate(this.path(input.contextId,input.id),canonical(retained)+'\n'),'terminal');return {operation:retained.terminal,coverage:retained.coverage,replayed:true,console:{availability:'not-retained'}};}
  if(retained)fail('OUTCOME_UNKNOWN','The original native dispatch has no attributable terminal receipt; inspect it without relaunching the command','reconcile');
  const {run,stream,cwd}=this.current(input);if(run.state!=='admitted')fail('FORBIDDEN','Only an admitted, never-launched producer may execute');
  if(this.running.size>=1)fail('LIMIT_EXCEEDED','The foreground producer slot is occupied; no command was launched');
  const directory=join(this.root,'runtime','managed-producers');mkdirSync(directory,{recursive:true,mode:0o700});const native=lstatSync(directory);if(!native.isDirectory()||native.isSymbolicLink()||native.uid!==process.getuid()||native.mode&0o077)fail('IDENTITY_CONFLICT','Native producer receipts require their private owned directory');
  const outputOrigins=this.origins(stream);
  const state={formatVersion:1,contextId:input.contextId,run,identity:digest(run),adapterSource:catalogIdentity.sourceDigest,outputOrigins,outputOriginsDigest:digest(outputOrigins),stage:'dispatch-intent',dispatchId:randomUUID(),limitations:['Only the foreground child and its owned process group are observed. Escaped/detached processes and remote provider outcomes are not established.','Pre-dispatch empty/nonempty metadata is not proof of exclusive writes or blanket generated origin.','Output declarations, artifact membership and semantic review remain separate from native process completion. No artifact was retired.']};
  const path=this.path(input.contextId,input.id),save=()=>{const bytes=canonical(state)+'\n';if(Buffer.byteLength(bytes)>131072)fail('LIMIT_EXCEEDED','Native producer receipt exceeded its reserved control bound; preserve its original dispatch');replacePrivate(path,bytes);};if(Buffer.byteLength(canonical(state))+32768>131072)fail('LIMIT_EXCEEDED','Native producer request leaves no terminal-receipt reserve; select a smaller declared source basis');publishPrivate(path,canonical(state)+'\n');
  // Recheck current authority after durable intent and immediately before spawn.
  this.current(input);let child,start=performance.now(),stopReason,signalSent=false;
  const observed={stdout:{bytes:0,hash:createHash('sha256'),tail:Buffer.alloc(0)},stderr:{bytes:0,hash:createHash('sha256'),tail:Buffer.alloc(0)}};
  const stop=reason=>{if(signalSent)return;stopReason=reason;signalSent=true;
   if(child?.pid&&child.exitCode===null&&child.signalCode===null)try{process.kill(-child.pid,'SIGINT');}catch(error){if(error.code!=='ESRCH')state.signalError=error.code??'IO_ERROR';}
   else if(child){state.groupObservation='ROOT_TERMINAL_DESCENDANTS_UNSETTLED';child.stdout.destroy();child.stderr.destroy();}
  };
  this.cancel=()=>stop('owner-shutdown');
  let result,writeError;
  try{
   child=spawn(run.invocation.argv[0],run.invocation.argv.slice(1),{cwd,env:{...process.env},detached:true,stdio:['ignore','pipe','pipe']});
   const timer=setTimeout(()=>stop('invocation-wall-limit'),stream.nativeProducer.maximumMillis);timer.unref();
   result=await new Promise(resolve=>{
    let error;child.once('error',cause=>{error=cause;});
    child.once('spawn',()=>{state.stage='started';state.process={pid:child.pid,startIdentity:state.dispatchId+':'+child.pid};state.observation={...run.operation,process:state.process,state:'running',effect:'unknown'};try{save();this.publishObservation(state,save,'started');}catch(cause){writeError=cause;stop('receipt-write-failed');}});
    for(const name of ['stdout','stderr'])child[name].on('data',bytes=>{const output=observed[name];output.bytes+=bytes.length;output.hash.update(bytes);output.tail=Buffer.concat([output.tail,bytes.subarray(-8192)]).subarray(-8192);if(observed.stdout.bytes+observed.stderr.bytes>stream.nativeProducer.maximumConsoleBytes)stop('output-limit');});
    child.once('close',(code,signal)=>{clearInterval(timer);resolve({code,signal,...(error?{error:error.code??'SPAWN_ERROR'}:{})});});
   });
  }finally{this.cancel=undefined;}
  let groupAbsent=!child.pid;if(child.pid)try{process.kill(-child.pid,0);}catch(error){if(error.code==='ESRCH')groupAbsent=true;else state.groupObservation=error.code??'IO_ERROR';}
  const known=groupAbsent&&!writeError&&!state.signalError;
  const terminal={operationId:run.id,source:'native-process',requestDigest:run.requestDigest,state:known?(stopReason?'cancelled':result.code===0?'succeeded':'failed'):'unknown',...(state.process?{process:state.process}:{}),childrenRetired:known,effect:known?(result.error?'none':'complete'):'unknown',evidence:run.operation.evidence};
  state.stage='terminal';state.terminal=terminal;state.terminalDigest=digest(terminal);state.finishedAt=new Date(this.now()).toISOString();state.elapsedMillis=Math.ceil(performance.now()-start);state.result=result;state.stopReason=stopReason??null;state.coverage=known?'owned-process-group-terminal':'incomplete';state.output=Object.fromEntries(Object.entries(observed).map(([name,value])=>[name,{bytes:value.bytes,digest:'sha256:'+value.hash.digest('hex')} ]));save();this.publishObservation(state,save,'terminal');
  return {operation:terminal,coverage:state.coverage,replayed:false,console:{availability:'response-only',...Object.fromEntries(Object.entries(observed).map(([name,value])=>[name,{text:value.tail.toString('utf8'),observedBytes:value.bytes,omittedBytes:value.bytes-value.tail.length,encoding:'utf8-replacement'}]))}};
 }
 async close(){this.closed=true;this.cancel?.();await Promise.allSettled(this.running.values());}
}
