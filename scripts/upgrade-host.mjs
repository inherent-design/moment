import {readFileSync,writeFileSync,lstatSync,fstatSync,readdirSync,realpathSync,readlinkSync,symlinkSync,renameSync,unlinkSync,mkdirSync,openSync,closeSync,fsyncSync,constants,statfsSync} from 'node:fs';
import {join,dirname,basename,delimiter} from 'node:path';
import {homedir} from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';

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
export function clientProcesses(text,ownPid=process.pid) {
 return text.split('\n').flatMap(line=>{
  const match=line.trim().match(/^(\d+)\s+(\S+)\s+(.*)$/);if(!match||Number(match[1])===ownPid)return [];
  const [,pid,name,args]=match;
  return /^(codex|Codex)(?:\.exe)?$/.test(basename(name))||/\b(?:runtime\/cli\.mjs\s+mcp|runtime\/mcp\.mjs|memory-hook\.mjs)\b/.test(args)?[{pid:Number(pid),kind:'Codex/TUI or Moment caller'}]:[];
 });
}
/** Metadata/control checks only. Never settle reservations or erase recovery. */
export function inspectUpgradeGuards(home) {
 const labor=join(home,'runtime/native-labor.json');
 if(optional(labor)){const value=JSON.parse(regular(labor,8192));requireThat(value.formatVersion===1&&!value.holder,'Native memory/guidance work needs settlement before upgrade');}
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
/** All subprocesses are bounded and waited. Failed writes retain their receipts. */
export async function upgradeHost(release,options={}) {
 const home=options.home??homedir(),node=options.node??process.execPath,pnpm=options.pnpm??join(home,'.local/share/mise/installs/aqua-pnpm-pnpm/12.18.0/pnpm');
 requireThat(process.platform==='darwin'||process.platform==='linux','This upgrade script supports the qualified macOS/Linux hosts only');
 requireThat(process.versions.node==='26.13.0','Use the pinned Node26.13.0 executable');
 requireThat(release.name==='@inherent.design/moment'&&/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/.test(release.version)&&/^sha512-[A-Za-z0-9+/]+=*$/.test(release.integrity)&&/^[a-f0-9]{64}$/.test(release.sha256),'Invalid exact release descriptor');
 const cliRoot=join(home,'.local/share/moment-cli'),moment=join(home,'.local/share/moment'),codex=join(home,'.codex'),link=join(cliRoot,'current');
 directory(home);directory(cliRoot);directory(moment);directory(codex);directory(join(cliRoot,'releases'));
 const registry=JSON.parse(regular(join(moment,'registry.json'))),database=join(moment,'runtime/store.sqlite');
 requireThat(typeof registry.systemId==='string'&&optional(database)?.isFile(),'Select the existing initialized Moment store; this script does not initialize or migrate it');
 const registryHash=sha(regular(join(moment,'registry.json'))),oldLink=readlinkSync(link),old=realpathSync(link),oldVersion=JSON.parse(regular(join(old,'package.json'))).version;
 requireThat(old.startsWith(join(cliRoot,'releases')+'/'),'Current does not select the existing versioned installation');
 requireThat(Array.isArray(release.supportedFrom)&&release.supportedFrom.includes(oldVersion),'This previous version has no qualified upgrade in the selected descriptor');
 const recipient=join(cliRoot,'releases',release.version),run=join(cliRoot,'upgrades',new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID());
 mkdirSync(dirname(run),{recursive:true,mode:0o700});directory(dirname(run));mkdirSync(run,{mode:0o700});
 const lock=join(cliRoot,'upgrade.lock'),lockValue={pid:process.pid,run,version:release.version};durable(lock,lockValue,true);
 const state={status:'PREPARING',version:release.version,previousVersion:oldVersion,previousLink:oldLink,run,steps:[],hostCutover:false};
 const save=()=>durable(join(run,'status.json'),state);
 const env={...process.env,HOME:home,CODEX_HOME:codex,MOMENT_HOME:moment,PATH:dirname(node)+delimiter+(process.env.PATH??'')};
 const runCommand=options.command??((program,args)=>{
  const result=spawnSync(program,args,{env,cwd:run,encoding:'utf8',maxBuffer:4194304,timeout:180000});
  return {status:result.status,stdout:result.stdout??'',stderr:result.stderr??'',error:result.error?.message};
 });
 const command=(label,program,args)=>{
  const result=runCommand(program,args);durable(join(run,label+'.json'),{program,args,...result});
  state.steps.push({label,status:result.status});save();
  requireThat(!result.error&&result.status===0,`${label} failed; keep callers closed if cutover began and inspect ${run}/${label}.json`);return result.stdout;
 };
 const call=(label,build,args)=>envelope(command(label,node,[join(build,'runtime/cli.mjs'),...args]));
 const quiet=()=>{
  const observed=runCommand('/bin/ps',['-axo','pid=,comm=,args=']);requireThat(observed.status===0&&!observed.error,'Cannot verify client retirement');
  const callers=clientProcesses(observed.stdout);durable(join(run,'caller-check-'+state.steps.length+'.json'),{callers});
  requireThat(!callers.length,`Close Codex/TUIs and Moment callers, then rerun. Live caller PIDs: ${callers.map(row=>row.pid).join(', ')}`);
  return (options.inspectGuards??inspectUpgradeGuards)(moment);
 };
 const preservedPaths=[join(codex,'hooks.json'),...['housekeeping-producer.json','housekeeping-family.json','housekeeping-preparation.json','housekeeping-execution.json','capture-assessment.json'].map(name=>join(moment,'runtime',name))];
 const preserved=()=>Object.fromEntries(preservedPaths.map(path=>[path,optional(path)?sha(regular(path)):null]));
 let before;
 try {
  before=preserved();save();quiet();requireThat(command('pnpm-version',pnpm,['--version']).trim()==='12.18.0','Use pinned pnpm12.18.0');
  const contextId=registry.projects?.flatMap(project=>project.contextIds??[])[0];requireThat(contextId,'Existing project context is required for meaningful upgrade readback');
  const oldStatus=call('old-status',old,['status','--context',contextId,'--json']);
  requireThat(['ready','stopped'].includes(oldStatus.health?.state),'Old service identity is uncertain; inspect it before upgrade');
  const previousContext=oldStatus.health.state==='ready'?oldStatus.contexts?.find(row=>row.id===contextId):null;
  requireThat(oldStatus.health.state==='stopped'||previousContext,'Existing selected context could not be read');
  const download=async(url,maximum)=>{
   const response=await fetch(url,{signal:AbortSignal.timeout(30000)});requireThat(response.ok&&new URL(response.url).hostname==='registry.npmjs.org','Exact npm download is unavailable or changed origin');
   const parts=[];let bytes=0;for await(const part of response.body){bytes+=part.length;requireThat(bytes<=maximum,'Registry response exceeds the bounded download');parts.push(part);}return Buffer.concat(parts);
  };
  const metadata=options.registry??JSON.parse(await download('https://registry.npmjs.org/@inherent.design%2fmoment/'+release.version,1048576));
  requireThat(metadata.version===release.version&&metadata.dist?.integrity===release.integrity,'Public npm integrity differs; no installation was changed');
  if(!optional(recipient)){
   requireThat(statfsSync(cliRoot).bavail*statfsSync(cliRoot).bsize>=536870912,'Less than512MiB free; staging refused without removing anything');
   mkdirSync(recipient,{mode:0o700});durable(join(recipient,'upgrade-stage.json'),{version:release.version,integrity:release.integrity,sha256:release.sha256},true);
   const url=new URL(metadata.dist.tarball);requireThat(url.protocol==='https:'&&url.hostname==='registry.npmjs.org','Unexpected registry tarball origin');
   const archive=options.archive??await download(url,16777216);
   requireThat(archive.length<=16777216&&sha(archive)===release.sha256&&'sha512-'+createHash('sha512').update(archive).digest('base64')===release.integrity,'Downloaded archive differs from qualified bytes');
   const archivePath=join(recipient,'moment.tgz');durable(archivePath,archive,true);
   durable(join(recipient,'package.json'),JSON.stringify({name:'moment-host-upgrade',private:true,packageManager:'pnpm@12.18.0'})+'\n',true);
   durable(join(recipient,'pnpm-workspace.yaml'),'packages:\n  - .\nignoreScripts: true\n',true);
   command('install',pnpm,['--dir',recipient,'add','--save-exact','--prod','--ignore-scripts',archivePath]);
  }
  directory(recipient);
  const marker=JSON.parse(regular(join(recipient,'upgrade-stage.json')));
  requireThat(marker.version===release.version&&marker.integrity===release.integrity&&marker.sha256===release.sha256,'Existing release directory is not this script’s verified stage; inspect it without overwriting');
  const archive=regular(join(recipient,'moment.tgz'),16777216);requireThat(sha(archive)===release.sha256,'Staged archive changed');
  const next=realpathSync(join(recipient,'node_modules/@inherent.design/moment'));
  requireThat(next.startsWith(recipient+'/')&&JSON.parse(regular(join(next,'package.json'))).version===release.version,'Installed package identity differs');
  const offline=command('offline-catalog',node,[join(next,'runtime/cli.mjs'),'agents','system.describe']).split('\n').filter(Boolean).map(line=>JSON.parse(line));
  requireThat(offline[0]?.catalog?.digest===release.catalogDigest,'Installed catalog differs from the qualified release');
  const preview=call('connect-preview',next,['connect','--codex-home',codex,'--moment-home',moment,'--json']);
  requireThat(['planned','unchanged'].includes(preview.state),'MCP registration conflicts or needs recovery; current installation is preserved');
  quiet();requireThat(sha(regular(join(moment,'registry.json')))===registryHash,'Project registry changed; inspect the current selected store');
  if(old!==next){
   state.status='STOPPING_OLD_SERVICE';save();
   const stopped=call('old-stop',old,['stop','--json']);
   requireThat(stopped.retired===true&&stopped.health?.state==='stopped','Old service retirement is unconfirmed or another service appeared; do not cut over');
   quiet();requireThat(readlinkSync(link)===oldLink,'Current changed after service retirement; inspect before retrying');
   state.status='SWITCH_INTENT';state.nextLink=next;save();switchCurrent(link,oldLink,next);state.hostCutover=true;state.status='SWITCHED';save();
  }
  const applied=call('connect-apply',next,['connect','--codex-home',codex,'--moment-home',moment,'--apply','--json']);
  requireThat(['applied','unchanged'].includes(applied.state),'MCP registration is not settled; retain the exact installer journal before retrying');
  requireThat(JSON.stringify(preserved())===JSON.stringify(before),'A hook or maintenance policy changed; preserve it and inspect before starting new work');
  // Raw `call` deliberately does not start a service. This supported managed
  // read performs authenticated matching-build startup, without enabling work.
  call('new-managed-status',next,['housekeeping','status','--maximum-bytes','65536','--json']);
  const description=call('new-description',next,['call','system.describe',JSON.stringify({protocolVersion:'0.1',includeCapabilities:true,includeCohorts:true})]);
  requireThat(description.systemId===registry.systemId&&description.catalog?.digest===release.catalogDigest&&description.captureAdmission==='scoped-v1'&&description.captureCohorts==='indexed-v1','Running service/catalog/cohort capability differs');
  const context=call('new-context-read',next,['call','context.get',JSON.stringify({contextId})]);
  requireThat(context.id===contextId&&typeof context.label==='string'&&(!previousContext||context.label===previousContext.label),'Existing context readback differs; retain receipts and inspect');
  state.status='COMPLETE';state.catalog=description.catalog;state.preservedPoliciesAndHooks=true;save();
  console.log(`Moment ${release.version} is installed and verified. Reopen Codex/TUIs now.\nReceipts: ${run}\nSource-bound maintenance enrollment was preserved; it may hold until separately requalified.`);
  return state;
 }catch(error){
  state.status='STOPPED_FOR_INSPECTION';state.error=error.message;state.observedCurrent=optional(link)?.isSymbolicLink()?readlinkSync(link):null;
  try{save();}catch{}throw Error(`${error.message}\nReceipts: ${run}\nInspect current before retrying; no database rollback or forced cleanup was performed.`);
 }finally{
  const actual=JSON.parse(regular(lock));requireThat(actual.pid===lockValue.pid&&actual.run===run,'Upgrade lock changed; preserve it');unlinkSync(lock);
 }
}

export function renderUpgradeScript(release) {
 const source=readFileSync(new URL(import.meta.url),'utf8').split('\nexport function renderUpgradeScript')[0].replace(/^export /gm,'');
 return '#!/bin/bash\nset -euo pipefail\n# Close Codex/TUIs and other Moment callers before running. This script never closes them for you.\nexec "$HOME/.local/share/mise/installs/node/26.13.0/bin/node" --input-type=module - <<\'MOMENT_UPGRADE_JS\'\n'+source+'\ntry { await upgradeHost('+JSON.stringify(release)+'); } catch(error) { console.error(error.message); process.exitCode=1; }\nMOMENT_UPGRADE_JS\n';
}
