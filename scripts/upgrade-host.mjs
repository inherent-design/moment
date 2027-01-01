import {readFileSync,writeFileSync,lstatSync,fstatSync,readdirSync,opendirSync,realpathSync,readlinkSync,symlinkSync,renameSync,unlinkSync,mkdirSync,openSync,closeSync,fsyncSync,constants,statfsSync} from 'node:fs';
import {join,dirname,basename,delimiter} from 'node:path';
import {homedir} from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import {nativeStartupReservation} from '../runtime/native-startup.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const optional=path=>{try{return lstatSync(path);}catch(error){if(error.code==='ENOENT')return;throw error;}};
const requireThat=(value,message)=>{if(!value)throw Error(message);};
function directory(path) {
 const st=lstatSync(path);requireThat(st.isDirectory()&&!st.isSymbolicLink()&&st.uid===process.getuid(),`Expected owned direct directory: ${path}`);
 return st;
}
function regular(path,maximum=1048576) {
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try {const st=fstatSync(fd);requireThat(st.isFile()&&st.uid===process.getuid()&&st.size<=maximum,`Expected bounded owned regular file: ${path}`);return readFileSync(fd);}finally{closeSync(fd);}
}
function durable(path,value,exclusive=false) {
 const bytes=typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value,null,2)+'\n';
 const fd=openSync(path,constants.O_WRONLY|constants.O_CREAT|(exclusive?constants.O_EXCL:constants.O_TRUNC)|constants.O_NOFOLLOW,0o600);
 try{writeFileSync(fd,bytes);fsyncSync(fd);}finally{closeSync(fd);}
 const parent=openSync(dirname(path),'r');try{fsyncSync(parent);}finally{closeSync(parent);}
}
function envelope(text) {const parsed=JSON.parse(text),result=parsed.result??parsed;requireThat(result.ok===true,result.error?.message??'Moment command did not succeed');return result.value;}
export function clientProcesses(text,ownPid=process.pid,executables='') {
 const callers=new Set(),codex=name=>/^(?:codex|Codex|codex-moment|codex-tui)(?:\.exe)?$/.test(basename(name));
 for(const [body,names] of [[text,false],[executables,true]])for(const line of body.split('\n')){
  const match=line.trim().match(/^(\d+)\s+(.+)$/);if(!match||Number(match[1])===ownPid)continue;
  const [,pid,value]=match;
  const caller=!names&&/(?:^|[\s/])(?:(?:runtime\/cli\.mjs|moment)\s+(?:mcp|call|captures|managed|memory|guidance|housekeeping|connect|disconnect|show|list|start|restart|stop|workspace|matrix|brief|project|projects|timeline)|runtime\/mcp\.mjs|(?:managed|memory)-hook\.mjs)\b/.test(value);
  if(codex(names?value:value.split(/\s+/,1)[0])||caller)callers.add(Number(pid));
 }
 return [...callers].map(pid=>({pid,kind:'Codex/TUI or Moment caller'}));
}
function nativeLabor(home) {
 const path=join(home,'runtime/native-labor.json'),st=optional(path);
 if(!st)return;
 const message='Native memory/guidance settlement is uncertain. Inspect the retained slot';
 requireThat(st.isFile()&&st.nlink===1&&!(st.mode&0o077),message);
 const value=JSON.parse(regular(path,8192)),holder=value?.holder;
 requireThat(value?.formatVersion===1&&Object.keys(value).every(key=>['formatVersion','holder'].includes(key))&&
  (holder===undefined||(['memory','guidance'].includes(holder?.component)&&typeof holder.dispatchId==='string'&&typeof holder.inputDigest==='string')),message);
 return value;
}
/** The new service may begin native work during its first managed read.
 * Observe only. A timeout, missing slot or unknown state never releases work. */
async function observeStartupLabor(home,state,save,timeout=60000) {
 const first=nativeLabor(home)?.holder;
 if(!first)return;
 const deadline=performance.now()+Math.min(timeout,60000);
 state.startupLabor={component:first.component,dispatchId:first.dispatchId,idleObserved:false};save();
 while(performance.now()<deadline){
  await new Promise(resolve=>setTimeout(resolve,250));
  const slot=nativeLabor(home);
  requireThat(slot,'Native memory/guidance slot disappeared. Inspect settlement before refreshing hooks');
  if(!slot.holder&&performance.now()<=deadline){state.startupLabor.idleObserved=true;save();return;}
 }
 throw Error('Native memory/guidance work is still busy. Hook refresh has not been dispatched');
}
// A crashed publisher can leave a marker even after the last caller exited.
// Inspect only names, metadata and the counter. The service owns event bodies.
function inspectHookIntake(home) {
 const path=join(home,'runtime/managed-hook-intake'),before=optional(path);
 if(!before)return;
 const problem='Managed hook intake is active or uncertain. Preserve the original files and check the current service before switching.';
 const check=ok=>requireThat(ok,problem);
 check(before.isDirectory()&&before.uid===process.getuid()&&!(before.mode&0o077));
 const dir=opendirSync(path),ordinals=new Set();
 let sequence=0,entry;
 try{
  while((entry=dir.readSync())){
   const name=entry.name,file=join(path,name),st=optional(file);
   check(st?.isFile()&&st.uid===process.getuid()&&!(st.mode&0o077)&&st.nlink===1);
   if(name==='.admission.sqlite'){check(st.size===0);continue;}
   if(name==='.sequence.json'){
    check(st.size>0&&st.size<=512);
    let counter;
    try{counter=JSON.parse(regular(file,512));}catch{throw Error(problem);}
    check(Number.isSafeInteger(counter?.sequence)&&counter.sequence>=0&&Object.keys(counter).every(k=>['sequence','eventDigest'].includes(k)));
    check(counter.eventDigest===undefined||(typeof counter.eventDigest==='string'&&/^sha256:[a-f0-9]{64}$/.test(counter.eventDigest)));
    sequence=counter.sequence;continue;
   }
   const match=/^event-([0-9]{16})-[a-f0-9]{64}\.json$/.exec(name);
   check(match&&st.size>0&&st.size<=131072&&ordinals.size<64);
   const ordinal=Number(match[1]);check(ordinal>0&&!ordinals.has(ordinal));ordinals.add(ordinal);
  }
 }finally{dir.closeSync();}
 const after=optional(path);
 check([...ordinals].every(n=>n<=sequence)&&after?.dev===before.dev&&after.ino===before.ino&&
  after.ctimeMs===before.ctimeMs&&after.mtimeMs===before.mtimeMs);
}
/** Metadata/control checks only. Never settle reservations or erase recovery. */
export function inspectUpgradeGuards(home) {
 inspectHookIntake(home);
 for(const name of ['runtime/.managed-setup.lock','.project-association.lock'])
  requireThat(!optional(join(home,name)),'An active or uncertain writer needs settlement before upgrade at '+name);
 requireThat(!nativeLabor(home)?.holder,'Native memory/guidance work needs settlement before upgrade');
 const migration=join(home,'runtime/storage-migration.json');
 if(optional(migration))requireThat(JSON.parse(regular(migration,262144)).stage==='complete','Storage migration requires forward recovery before upgrade');
 const incidents=join(home,'incidents');if(optional(incidents))directory(incidents);
 const entries=optional(incidents)?readdirSync(incidents,{withFileTypes:true}):[];requireThat(entries.length<=4096,'Incident control frontier exceeds the upgrade bound');
 for(const entry of entries){
  // Finder's regular metadata file cannot contain a capture controller. Keep
  // it byte-for-byte; links or any other unknown entry still require review.
  if(entry.name==='.DS_Store'&&entry.isFile()&&!entry.isSymbolicLink())continue;
  requireThat(entry.isDirectory()&&!entry.isSymbolicLink(),'Unknown incident control entry; inspect before upgrade');
  const captures=join(incidents,entry.name,'captures');if(optional(captures))directory(captures);
  const control=join(captures,'retention');
  if(!optional(control))continue;
  directory(control);
  for(const name of ['scope.lock','lifecycle-pending.json'])requireThat(!optional(join(control,name)),`Capture work needs settlement: ${entry.name}/${name}`);
 }
 const ledger=join(home,'runtime/housekeeping/coordination.sqlite');
 if(optional(ledger)){
  const st=lstatSync(ledger);requireThat(st.isFile()&&!st.isSymbolicLink()&&st.uid===process.getuid()&&!(st.mode&0o077),'Housekeeping ledger is not private and owned');
  const db=new DatabaseSync(ledger,{readOnly:true});
  try {
   requireThat(db.prepare('PRAGMA user_version').get().user_version===2,'Unknown housekeeping ledger version; preserve it');
   for(const table of ['holders','reservations'])requireThat(db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n===0,'Housekeeping readers/capacity reservations need their owner settlement');
   requireThat(!db.prepare("SELECT 1 FROM operations WHERE phase NOT IN ('prepared','complete','cancelled','refused') LIMIT 1").get(),'Housekeeping effect/recovery is unsettled');
   requireThat(!db.prepare('SELECT 1 FROM preparations WHERE active IS NOT NULL LIMIT 1').get(),'Housekeeping preparation is active');
  }finally{db.close();}
 }
 return {incidentControls:entries.length,unsettled:false};
}
export function switchCurrent(link,expected,next) {
 const st=lstatSync(link);requireThat(st.isSymbolicLink()&&st.uid===process.getuid()&&readlinkSync(link)===expected,'Current installation changed; inspect before cutover');
 const temporary=link+'.upgrade-'+randomUUID();symlinkSync(next,temporary);
 try {
  requireThat(readlinkSync(link)===expected,'Current installation changed during cutover');renameSync(temporary,link);
  const fd=openSync(dirname(link),'r');try{fsyncSync(fd);}finally{closeSync(fd);}
 }finally{if(optional(temporary))unlinkSync(temporary);}
}
/** An explicitly pinned baseline can survive a restart of an idle producer.
 * Bind the observed bytes for cutover. No work, policy, or witness can drift. */
export function selectProducerBasis(root,expected,run) {
 const live=regular(join(root,'runtime/housekeeping/producer/state.json'));
 if(sha(live)===expected.stateSha256)return expected;
 requireThat(expected.epochBaseline,'Producer changed since qualification. Inspect its new work');
 const baseline=regular(expected.epochBaseline);
 requireThat(sha(baseline)===expected.stateSha256,'Producer epoch baseline changed');
 const stable=bytes=>{
  const state=JSON.parse(bytes),epoch=state.epoch;
  requireThat(state.pending===false&&epoch?.files?.length===0&&!epoch.group&&!epoch.groupDigest&&
   Number.isSafeInteger(epoch.ownerPid)&&epoch.ownerPid>0&&/^sha256:[a-f0-9]{64}$/.test(epoch.digest),'Producer restart is not an idle epoch');
  delete epoch.digest;delete epoch.ownerPid;
  return JSON.stringify(state);
 };
 requireThat(stable(live)===stable(baseline),'Producer work or policy changed beyond restart telemetry');
 durable(join(run,'producer-current-epoch-basis.json'),{baselineSha256:sha(baseline),currentSha256:sha(live),allowedDifferences:['epoch.digest','epoch.ownerPid']},true);
 return {...expected,stateSha256:sha(live)};
}
async function readProducerBasis(root,build,expected,sourceDigest) {
 for(const path of [root,join(root,'runtime'),join(root,'runtime/housekeeping'),join(root,'runtime/housekeeping/producer')])directory(path);
 const configPath=join(root,'runtime/housekeeping-producer.json'),statePath=join(root,'runtime/housekeeping/producer/state.json');
 const beforeConfig=regular(configPath),beforeState=regular(statePath),proof=regular(expected.qualificationPath);
 requireThat(sha(beforeConfig)===expected.configurationSha256&&sha(beforeState)===expected.stateSha256&&sha(proof)===expected.qualificationSha256,'Producer reconciliation basis changed; preserve its current enrollment');
 const qualification=JSON.parse(proof),config=JSON.parse(beforeConfig),state=JSON.parse(beforeState);
 const {canonical,digest}=await import(pathToFileURL(join(build,'runtime/json.mjs')));
 requireThat(qualification.status==='EXACT_EXISTING_PRODUCER_REBIND_QUALIFIED'&&qualification.catalog.sourceDigest===sourceDigest&&qualification.retainedChildren===2&&qualification.eligibleArtifacts===0&&qualification.stagedEpochHasEffectRoute===false,'Producer has no matching qualified no-loss reconciliation');
 requireThat(config.enabled===true&&config.producer==='reform.native-platform/1'&&state.children?.length===2&&state.pending===false&&state.epoch?.files?.length===0&&!state.epoch.group&&state.configurationDigest===digest(config),'Retained producer work requires its separate recovery procedure');
 const nextConfig={...config,sourceDigest},nextState={...state,configurationDigest:digest(nextConfig)};
 requireThat(qualification.oldConfigDigest===digest(config)&&qualification.newConfigDigest===digest(nextConfig),'Qualified producer scope differs');
 return {configPath,statePath,beforeConfig,beforeState,config,canonical,nextConfig,nextState};
}
/** Explicit, version-bound reconciliation. Absent selection preserves policies. */
export async function reconcileProducer(root,build,expected,sourceDigest,run,onStep=()=>{}) {
 const {configPath,statePath,beforeConfig,beforeState,config,canonical,nextConfig,nextState}=await readProducerBasis(root,build,expected,sourceDigest);
 durable(join(run,'producer-configuration-before.json'),beforeConfig,true);durable(join(run,'producer-state-before.json'),beforeState,true);
 const replace=(path,before,after)=>{
  const prior=lstatSync(path);requireThat(prior.isFile()&&!prior.isSymbolicLink()&&!(prior.mode&0o077)&&sha(regular(path))===sha(before),'Producer state changed before replacement');
  const temporary=path+'.upgrade-'+randomUUID();durable(temporary,after,true);
  try {
   const now=lstatSync(path);requireThat(now.dev===prior.dev&&now.ino===prior.ino&&sha(regular(path))===sha(before),'Producer state changed during replacement');renameSync(temporary,path);
   const fd=openSync(dirname(path),'r');try{fsyncSync(fd);}finally{closeSync(fd);}
  }finally{if(optional(temporary))unlinkSync(temporary);}
 };
 const disabled=Buffer.from(canonical({...config,enabled:false})+'\n'),configBytes=Buffer.from(canonical(nextConfig)+'\n'),stateBytes=Buffer.from(canonical(nextState)+'\n');
 durable(join(run,'producer-reconciliation-intent.json'),{configurationBefore:sha(beforeConfig),stateBefore:sha(beforeState),configurationAfter:sha(configBytes),stateAfter:sha(stateBytes),changes:['configuration.sourceDigest','state.configurationDigest'],childrenPreserved:2},true);
 // A stopped-service failure between these writes leaves a disabled policy.
 // No old controller can execute against a partly rebound enrollment.
 replace(configPath,beforeConfig,disabled);onStep('disabled');replace(statePath,beforeState,stateBytes);onStep('state-rebound');replace(configPath,disabled,configBytes);onStep('enabled');
 requireThat(sha(regular(configPath))===sha(configBytes)&&sha(regular(statePath))===sha(stateBytes),'Producer reconciliation readback differs');
 const result={configurationSha256:sha(configBytes),stateSha256:sha(stateBytes),sourceDigest,childrenPreserved:2,retiredOrEnrolledRuns:0};durable(join(run,'producer-reconciliation-result.json'),result,true);return result;
}
// A successful stop request can outlast the CLI's ten-second observation.
// Attribute it to the original service and observe only. Never resend a write.
async function settleAcceptedStop(stopped,instanceId,root,build,run,inspect) {
 requireThat(stopped.accepted===true&&typeof instanceId==='string'&&stopped.instanceId===instanceId&&
  (!stopped.health?.instanceId||stopped.health.instanceId===instanceId),'No attributable pending stop request. Inspect its original receipt');
 const service=inspect?undefined:(await import(pathToFileURL(join(build,'runtime/service.mjs')))).createService({root,startupMillis:1000});
 const observe=inspect??(()=>service.inspect()),until=performance.now()+60000;
 for(let count=1;performance.now()<until;count++){
  const health=await observe();
  durable(join(run,'old-stop-observation-'+count+'.json'),{instanceId,health},true);
  requireThat(!health.instanceId||health.instanceId===instanceId,'A different service appeared while observing retirement. No cutover occurred');
  if(health.state==='stopped'){
   const settled={accepted:true,instanceId,retired:true,health};
   durable(join(run,'old-stop-settlement.json'),settled,true);return settled;
  }
  requireThat(['ready','starting','unavailable'].includes(health.state),'Service retirement is uncertain. Inspect the accepted stop request');
  await new Promise(resolve=>setTimeout(resolve,250));
 }
 throw Error('Retirement remains unconfirmed after one minute. No cutover or second stop was attempted');
}
function managedControls(moment,codex) {
 const read=path=>{
  const st=lstatSync(path);
  requireThat(st.isFile()&&st.nlink===1&&!(st.mode&0o077),'Expected private setup control at '+path);
  const bytes=regular(path);return {value:JSON.parse(bytes),digest:'sha256:'+sha(bytes)};
 };
 return {host:read(join(moment,'runtime/managed-host.json')),setup:read(join(moment,'runtime/managed-setup.json')),hooks:read(join(codex,'hooks.json'))};
}
function checkRefreshBasis(moment,codex,plan) {
 const {host,setup,hooks}=managedControls(moment,codex);
 requireThat(host.digest===plan.expectedConfigurationDigest&&setup.digest===plan.expectedSetupDigest&&hooks.digest===plan.expectedHooksDigest,'Managed setup changed since review. Refresh refused');
 requireThat(host.value.enabled===true&&host.value.codexHome===codex&&host.value.policyDigest===plan.policyDigest&&
  setup.value.configurationDigest===host.digest&&setup.value.hooksDigest===hooks.digest&&
  Array.isArray(setup.value.owned)&&setup.value.owned.length===9,'Existing enabled nine-hook setup does not match');
 requireThat(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(plan.setupId)&&
  !optional(join(moment,'runtime','managed-setup-'+plan.setupId+'.json')),'Inspect the existing setup request before another refresh');
 return host.value;
}
function refreshManagedHooks(moment,codex,plan,run,invoke) {
 const {contextId,hostId,policyDigest}=checkRefreshBasis(moment,codex,plan);
 const checkPolicy=label=>{
  const status=invoke(label,['call','managed.status',JSON.stringify({contextId,sections:[],maximumBytes:16384,limit:1})]);
  requireThat(status.policy?.enabled&&status.policy.digest===policyDigest,'Managed policy differs. No new enrollment was selected');
 };
 checkPolicy('managed-before');
 const {setupId:id,expectedConfigurationDigest,expectedHooksDigest}=plan;
 const file=join(run,'managed-refresh-request.json');
 durable(file,{formatVersion:1,id,hostId,contextId,codexHome:codex,enabled:true,policyDigest,expectedConfigurationDigest,expectedHooksDigest,retireHooks:[]},true);
 const command=['managed','setup','--file',file,'--json'];
 const preview=invoke('managed-preview',command);
 requireThat(preview.state==='planned'&&preview.configurationDigest===expectedConfigurationDigest,'Preview would change the managed setup identity or policy');
 checkRefreshBasis(moment,codex,plan);
 durable(join(run,'managed-refresh-dispatch.json'),{id,file},true);
 const result=invoke('managed-apply',[...command,'--apply']);
 const {host,hooks,setup}=managedControls(moment,codex);
 requireThat(result.state==='configured'&&result.configurationDigest===expectedConfigurationDigest&&result.hooksDigest===preview.hooksDigest&&
  host.digest===expectedConfigurationDigest&&hooks.digest===result.hooksDigest&&setup.value.configurationDigest===host.digest&&
  setup.value.hooksDigest===hooks.digest&&setup.value.owned?.length===9&&setup.value.receipt===join(moment,'runtime','managed-setup-'+id+'.json'),
  'Hook refresh differs from its preview. Reconcile the original setup request');
 checkPolicy('managed-after');
 return {id,configurationDigest:host.digest,hooksDigest:hooks.digest,setupDigest:setup.digest,ownedRows:9,nativeCoverage:'unobserved'};
}
// Verify the selected launcher and the running service separately. The
// private socket name is ephemeral and does not belong in an upgrade receipt.
function guardedLauncher(entry,node,next,moment,release) {
 const {launcher,ownedEntryDigest}=entry;
 requireThat(/^sha256:[a-f0-9]{64}$/.test(ownedEntryDigest)&&launcher?.command===realpathSync(node)&&
  launcher.args?.length===2&&launcher.args[0]===join(next,'runtime/cli.mjs')&&launcher.args[1]==='mcp'&&
  launcher.env?.MOMENT_HOME===moment&&launcher.env.MOMENT_CATALOG_REVISION===release.catalogDigest&&
  launcher.env.MOMENT_LOCAL_READ_GUARDS==='1','Local read guard launcher differs from the selected registration');
 return ownedEntryDigest;
}
async function observeReadGuard(next,moment,contextId) {
 const {request}=await import(pathToFileURL(join(next,'runtime/client.mjs')));
 let guard;
 const reply=await request(moment,'context.get',{contextId},{timeoutMillis:5000,onReadGuard:name=>{guard=name;}});
 requireThat(reply.result?.ok&&reply.result.value?.id===contextId&&/^r-[a-f0-9]{32}$/.test(guard),'Service did not return a local read guard for the selected context');
 const entry=optional(join(moment,'runtime',guard));
 requireThat(entry?.isSocket()&&entry.uid===process.getuid(),'Local read guard is unavailable. Inspect the current service before continuing');
}

/** All subprocesses are bounded and waited. Failed writes retain their receipts. */
export async function upgradeHost(release,options={}) {
 const home=options.home??homedir(),node=options.node??process.execPath,pnpm=options.pnpm??join(home,'.local/share/mise/installs/aqua-pnpm-pnpm/12.18.0/pnpm');
 requireThat(process.platform==='darwin'||process.platform==='linux','This upgrade script supports the qualified macOS/Linux hosts only');
 requireThat(process.versions.node==='26.13.0','Use the pinned Node26.13.0 executable');
 requireThat(release.name==='@inherent.design/moment'&&/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/.test(release.version)&&/^sha512-[A-Za-z0-9+/]+=*$/.test(release.integrity)&&/^[a-f0-9]{64}$/.test(release.sha256),'Invalid exact release descriptor');
 requireThat(release.localReadGuards===undefined||typeof release.localReadGuards==='boolean','Invalid local read guard selection');
 const guarded=release.localReadGuards===true;
 requireThat(!guarded||process.platform==='darwin','Local read guards need macOS');
 const cliRoot=join(home,'.local/share/moment-cli'),moment=join(home,'.local/share/moment'),codex=join(home,'.codex'),link=join(cliRoot,'current');
 directory(home);directory(cliRoot);directory(moment);directory(codex);directory(join(cliRoot,'releases'));
 const registry=JSON.parse(regular(join(moment,'registry.json'))),database=join(moment,'runtime/store.sqlite');
 requireThat(typeof registry.systemId==='string'&&optional(database)?.isFile(),'Select the existing initialized Moment store; this script does not initialize or migrate it');
 const registryHash=sha(regular(join(moment,'registry.json'))),oldLink=readlinkSync(link),old=realpathSync(link),oldVersion=JSON.parse(regular(join(old,'package.json'))).version;
 requireThat(old.startsWith(join(cliRoot,'releases')+'/'),'Current does not select the existing versioned installation');
 requireThat(Array.isArray(release.supportedFrom)&&release.supportedFrom.includes(oldVersion),'This previous version has no qualified upgrade in the selected descriptor');
 const local=options.localArchive!==undefined;
 requireThat(!local||(typeof options.localArchive==='string'&&options.registry===undefined&&options.archive===undefined),'Select exactly one archive source');
 const stage=local?release.version+'-local-'+release.sha256:release.version;
 const recipient=join(cliRoot,'releases',stage),run=join(cliRoot,'upgrades',new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID());
 mkdirSync(dirname(run),{recursive:true,mode:0o700});directory(dirname(run));mkdirSync(run,{mode:0o700});
 const lock=join(cliRoot,'upgrade.lock'),lockValue={pid:process.pid,run,version:release.version};durable(lock,lockValue,true);
 const state={status:'PREPARING',source:local?'local-archive':'npm',version:release.version,previousVersion:oldVersion,previousLink:oldLink,run,steps:[],hostCutover:false};
 const save=()=>durable(join(run,'status.json'),state);
 const env={...process.env,HOME:home,CODEX_HOME:codex,MOMENT_HOME:moment,PATH:dirname(node)+delimiter+(process.env.PATH??'')};
 delete env.MOMENT_LOCAL_READ_GUARDS;
 const runCommand=options.command??((program,args,environment=env)=>{
  const result=spawnSync(program,args,{env:environment,cwd:run,encoding:'utf8',maxBuffer:4194304,timeout:180000});
  return {status:result.status,stdout:result.stdout??'',stderr:result.stderr??'',error:result.error?.message};
 });
 const command=(label,program,args)=>{
  const environment=guarded&&label==='new-start'?{...env,MOMENT_LOCAL_READ_GUARDS:'1'}:env;
  const result=runCommand(program,args,environment);durable(join(run,label+'.json'),{program,args,...result});
  state.steps.push({label,status:result.status});save();
  requireThat(!result.error&&result.status===0,`${label} failed; keep callers closed if cutover began and inspect ${run}/${label}.json`);return result.stdout;
 };
 const call=(label,build,args)=>envelope(command(label,node,[join(build,'runtime/cli.mjs'),...args]));
 const quiet=()=>{
  // Darwin truncates comm before another column, even when the final
  // column is wide. Collect both last-column views and retain no arguments.
  const views=['args','comm'].map(column=>{
   const observed=runCommand('/bin/ps',['-axww','-o','pid=,'+column+'=']);
   requireThat(observed.status===0&&!observed.error&&observed.stdout.split('\n').some(line=>Number(line.trim().split(/\s+/,1)[0])===process.pid),'Cannot verify client retirement');
   return observed.stdout;
  });
  const callers=clientProcesses(views[0],process.pid,views[1]);durable(join(run,'caller-check-'+state.steps.length+'.json'),{callers});
  requireThat(!callers.length,`Close Codex/TUIs and Moment callers before proceeding. Live caller PIDs: ${callers.map(row=>row.pid).join(', ')}`);
  return (options.inspectGuards??inspectUpgradeGuards)(moment);
 };
 const preservedPaths=[join(codex,'hooks.json'),...['managed-host.json','managed-setup.json','housekeeping-producer.json','housekeeping-family.json','housekeeping-preparation.json','housekeeping-execution.json','capture-assessment.json'].map(name=>join(moment,'runtime',name))];
 const preserved=()=>Object.fromEntries(preservedPaths.map(path=>[path,optional(path)?sha(regular(path)):null]));
 let before,startup;
 try {
  before=preserved();save();quiet();
  if(release.managedRefresh){
   checkRefreshBasis(moment,codex,release.managedRefresh);
   const check=nativeStartupReservation(moment);
   requireThat(!check||check.release,'Another operator holds native startup. Leave the current service in place');
   check?.release();
  }
  requireThat(command('pnpm-version',pnpm,['--version']).trim()==='12.18.0','Use pinned pnpm12.18.0');
  const contextId=registry.projects?.flatMap(project=>project.contextIds??[])[0];requireThat(contextId,'Existing project context is required for meaningful upgrade readback');
  const oldStatus=call('old-status',old,['status','--context',contextId,'--json']);
  requireThat(['ready','stopped'].includes(oldStatus.health?.state),'Old service identity is uncertain; inspect it before upgrade');
  const previousContext=oldStatus.health.state==='ready'?oldStatus.contexts?.find(row=>row.id===contextId):null;
  requireThat(oldStatus.health.state==='stopped'||previousContext,'Existing selected context could not be read');
  const download=async(url,maximum)=>{
   const response=await fetch(url,{signal:AbortSignal.timeout(30000)});requireThat(response.ok&&new URL(response.url).hostname==='registry.npmjs.org','Exact npm download is unavailable or changed origin');
   const parts=[];let bytes=0;for await(const part of response.body){bytes+=part.length;requireThat(bytes<=maximum,'Registry response exceeds the bounded download');parts.push(part);}return Buffer.concat(parts);
  };
  const existing=optional(recipient);
  const verifyArchive=bytes=>requireThat(bytes.length<=16777216&&sha(bytes)===release.sha256&&'sha512-'+createHash('sha512').update(bytes).digest('base64')===release.integrity,'Selected archive differs from qualified bytes');
  let input;
  if(local){
   input=regular(options.localArchive,16777216);verifyArchive(input);
  }else{
   const metadata=options.registry??JSON.parse(await download('https://registry.npmjs.org/@inherent.design%2fmoment/'+release.version,1048576));
   requireThat(metadata.version===release.version&&metadata.dist?.integrity===release.integrity,'Public npm integrity differs; no installation was changed');
   if(!existing){
    const url=new URL(metadata.dist.tarball);requireThat(url.protocol==='https:'&&url.hostname==='registry.npmjs.org','Unexpected registry tarball origin');
    input=options.archive??await download(url,16777216);verifyArchive(input);
   }
  }
  if(!existing){
   requireThat(statfsSync(cliRoot).bavail*statfsSync(cliRoot).bsize>=536870912,'Less than512MiB free; staging refused without removing anything');
   mkdirSync(recipient,{mode:0o700});durable(join(recipient,'upgrade-stage.json'),{version:release.version,integrity:release.integrity,sha256:release.sha256},true);
   const archivePath=join(recipient,'moment.tgz');durable(archivePath,input,true);
   durable(join(recipient,'package.json'),JSON.stringify({name:'moment-host-upgrade',private:true,packageManager:'pnpm@12.18.0'})+'\n',true);
   durable(join(recipient,'pnpm-workspace.yaml'),'packages:\n  - .\nignoreScripts: true\n',true);
   command('install',pnpm,['--dir',recipient,'add','--save-exact','--prod','--ignore-scripts',...(local?['--offline']:[]),archivePath]);
  }
  directory(recipient);
  const marker=JSON.parse(regular(join(recipient,'upgrade-stage.json')));
  requireThat(marker.version===release.version&&marker.integrity===release.integrity&&marker.sha256===release.sha256,'Existing release directory is not this script’s verified stage; inspect it without overwriting');
  verifyArchive(regular(join(recipient,'moment.tgz'),16777216));
  const next=realpathSync(join(recipient,'node_modules/@inherent.design/moment'));
  requireThat(next.startsWith(recipient+'/')&&JSON.parse(regular(join(next,'package.json'))).version===release.version,'Installed package identity differs');
  const offline=command('offline-catalog',node,[join(next,'runtime/cli.mjs'),'agents','system.describe']).split('\n').filter(Boolean).map(line=>JSON.parse(line));
  requireThat(offline[0]?.catalog?.digest===release.catalogDigest,'Installed catalog differs from the qualified release');
  const connect=['connect','--codex-home',codex,'--moment-home',moment,...(guarded?['--local-read-guards']:[])];
  const preview=call('connect-preview',next,[...connect,'--json']);
  requireThat(['planned','unchanged'].includes(preview.state),'MCP registration conflicts or needs recovery; current installation is preserved');
  const entry=guarded&&guardedLauncher(preview,node,next,moment,release);
  quiet();requireThat(sha(regular(join(moment,'registry.json')))===registryHash,'Project registry changed; inspect the current selected store');
  const producer=release.producerReconciliation&&selectProducerBasis(moment,release.producerReconciliation,run);
  if(producer)await readProducerBasis(moment,next,producer,offline[0].catalog.sourceDigest);
  if(release.managedRefresh)checkRefreshBasis(moment,codex,release.managedRefresh);
  if(old!==next){
   state.status='STOPPING_OLD_SERVICE';save();
   const args=[join(old,'runtime/cli.mjs'),'stop','--json'],result=runCommand(node,args);
   durable(join(run,'old-stop.json'),{program:node,args,...result},true);
   state.steps.push({label:'old-stop',status:result.status});save();
   requireThat(!result.error&&[0,1].includes(result.status),'old-stop failed. Inspect the original receipt');
   let stopped=envelope(result.stdout);
   requireThat(result.status===0||stopped.retired===false,'old-stop failed without an attributable pending request');
   if(stopped.retired===false)stopped=await settleAcceptedStop(stopped,oldStatus.health.instanceId,moment,old,run,options.inspectStoppedService);
   requireThat(stopped.retired===true&&stopped.health?.state==='stopped','Old service retirement is unconfirmed or another service appeared; do not cut over');
   quiet();requireThat(readlinkSync(link)===oldLink,'Current changed after service retirement; inspect before retrying');
   if(release.managedRefresh){
    startup=nativeStartupReservation(moment,{create:true});
    requireThat(startup.release,'Another operator holds native startup. Preserve the stopped installation');
    state.nativeStartup='reserved';save();
   }
   state.status='SWITCH_INTENT';state.nextLink=next;save();switchCurrent(link,oldLink,next);state.hostCutover=true;state.status='SWITCHED';save();
  }
  const applied=call('connect-apply',next,[...connect,'--apply','--json']);
  requireThat(['applied','unchanged'].includes(applied.state),'MCP registration is not settled; retain the exact installer journal before retrying');
  if(guarded)requireThat(guardedLauncher(applied,node,next,moment,release)===entry,'Applied local read guard differs from the preview');
  if(release.producerReconciliation){
   state.producerReconciliation=await reconcileProducer(moment,next,producer,offline[0].catalog.sourceDigest,run);
   before[join(moment,'runtime/housekeeping-producer.json')]=state.producerReconciliation.configurationSha256;save();
  }
  requireThat(JSON.stringify(preserved())===JSON.stringify(before),'A hook or maintenance policy changed; preserve it and inspect before starting new work');
  // A guarded launcher cannot opt an on-demand service into local reads.
  // Perform the explicit start before any managed request could start it.
  if(guarded){
   const started=call('new-start',next,['start','--json']);
   requireThat(started.action==='start'&&started.health?.state==='ready','Inspect local read guard startup');
  }
  let maintenance=call('new-managed-status',next,['housekeeping','status','--maximum-bytes','65536','--json']);
  if(release.producerReconciliation){
   const until=Date.now()+30000;
   while((maintenance.state!=='ready'||maintenance.family?.state!=='ready')&&Date.now()<until){await new Promise(resolve=>setTimeout(resolve,100));maintenance=call('producer-status-'+state.steps.length,next,['housekeeping','status','--maximum-bytes','65536','--json']);}
   requireThat(maintenance.state==='ready'&&maintenance.family?.state==='ready'&&maintenance.family.children===2,'Producer reconciliation is not ready; preserve its exact receipts and original witnesses');
  }
  const description=call('new-description',next,['call','system.describe',JSON.stringify({protocolVersion:'0.1',includeCapabilities:true,includeCohorts:true})]);
  requireThat(description.systemId===registry.systemId&&description.catalog?.digest===release.catalogDigest&&description.captureAdmission==='scoped-v1'&&description.captureCohorts==='indexed-v1','Running service/catalog/cohort capability differs');
  const context=call('new-context-read',next,['call','context.get',JSON.stringify({contextId})]);
  requireThat(context.id===contextId&&typeof context.label==='string'&&(!previousContext||context.label===previousContext.label),'Existing context readback differs; retain receipts and inspect');
  if(release.managedRefresh){
   state.status='REFRESHING_MANAGED_HOOKS';save();
   await observeStartupLabor(moment,state,save,options.nativeSettlementMillis);
   quiet();
   requireThat(realpathSync(link)===next&&sha(regular(join(moment,'registry.json')))===registryHash,'Installation or project registry changed before hook refresh');
   requireThat(JSON.stringify(preserved())===JSON.stringify(before),'A hook or maintenance policy changed before hook refresh');
   state.refresh=refreshManagedHooks(moment,codex,release.managedRefresh,run,(label,args)=>call(label,next,args));
   before[join(codex,'hooks.json')]=state.refresh.hooksDigest.slice(7);
   before[join(moment,'runtime/managed-setup.json')]=state.refresh.setupDigest.slice(7);
   requireThat(JSON.stringify(preserved())===JSON.stringify(before),'An unrelated policy changed during hook refresh. Inspect the retained setup request');
  }
  if(guarded){
   await observeReadGuard(next,moment,contextId);
   state.localReadGuards='observed';save();
  }
  if(startup){
   const guard=startup;startup=undefined;guard.release();state.nativeStartup='released';
  }
  state.status='COMPLETE';state.catalog=description.catalog;state.preservedPoliciesAndHooks=!state.refresh;save();
  if(state.refresh)console.log('Nine Moment hook entries refreshed. Review hook trust on restart and verify an ordinary message.');
  console.log(`Moment ${release.version} is installed and verified. Reopen Codex/TUIs now.\nReceipts: ${run}\n`+(release.producerReconciliation?'The separately qualified producer enrollment was reconciled; both retained runs were preserved.':'Source-bound maintenance enrollment was preserved; it may hold until separately requalified.'));
  return state;
 }catch(error){
  state.status='STOPPED_FOR_INSPECTION';state.error=error.message;state.observedCurrent=optional(link)?.isSymbolicLink()?readlinkSync(link):null;
  const guidance=state.hostCutover?'The installation already switched. Inspect current and the retained requests before any further write.':'Inspect current before retrying.';
  try{save();}catch{}throw Error(`${error.message}\nReceipts: ${run}\n${guidance} No database rollback or forced cleanup was performed.`);
 }finally{
  try{
   if(startup?.release){startup.release();state.nativeStartup='released after interruption';save();}
  }finally{
   const actual=JSON.parse(regular(lock));requireThat(actual.pid===lockValue.pid&&actual.run===run,'Upgrade lock changed; preserve it');unlinkSync(lock);
  }
 }
}

export function renderUpgradeScript(release,{localArchive=false}={}) {
 const source=readFileSync(new URL(import.meta.url),'utf8').split('\nexport function renderUpgradeScript')[0].replace(/^export /gm,'')
  .replace("import {nativeStartupReservation} from '../runtime/native-startup.mjs';",()=>nativeStartupReservation.toString());
 const args=localArchive?",{localArchive:join(dirname(realpathSync(process.argv[2])),'moment.tgz')}":'';
 return '#!/bin/bash\nset -euo pipefail\n# Close Codex/TUIs and other Moment callers before running. This script never closes them for you.\nexec "$HOME/.local/share/mise/installs/node/26.13.0/bin/node" --input-type=module - "$0" <<\'MOMENT_UPGRADE_JS\'\n'+source+'\ntry { await upgradeHost('+JSON.stringify(release)+args+'); } catch(error) { console.error(error.message); process.exitCode=1; }\nMOMENT_UPGRADE_JS\n';
}
