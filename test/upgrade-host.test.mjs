import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,readlinkSync,symlinkSync,existsSync,rmSync,readdirSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {upgradeHost,inspectUpgradeGuards,switchCurrent,clientProcesses,renderUpgradeScript,reconcileProducer,selectProducerBasis} from '../scripts/upgrade-host.mjs';
import {canonical,digest} from '../runtime/json.mjs';
import {NativeLabor} from '../runtime/native-labor.mjs';
import {nativeStartupReservation} from '../runtime/native-startup.mjs';
import {fileURLToPath} from 'node:url';

const archive=Buffer.from('Owned fixture archive'),release={name:'@inherent.design/moment',version:'0.2.0-preview.7',supportedFrom:['0.2.0-preview.5','0.2.0-preview.7'],sha256:createHash('sha256').update(archive).digest('hex'),integrity:'sha512-'+createHash('sha512').update(archive).digest('base64'),catalogDigest:'sha256:fixture'};
function fixture(t,scenario={}) {
 // The guarded upgrade binds a real socket under .local/share/moment/runtime.
 const base=process.platform==='darwin'?'/tmp':tmpdir();
 const home=realpathSync(mkdtempSync(join(base,'moment-upgrade-'))),moment=join(home,'.local/share/moment'),cli=join(home,'.local/share/moment-cli'),old=join(cli,'releases/0.2.0-preview.5'),recipient=join(cli,'releases',release.version),next=join(recipient,'node_modules/@inherent.design/moment'),link=join(cli,'current'),calls=[];
 t.after(()=>rmSync(home,{recursive:true,force:true}));
 for(const path of [join(home,'.codex'),join(moment,'runtime'),join(moment,'incidents'),old])mkdirSync(path,{recursive:true,mode:0o700});
 writeFileSync(join(moment,'registry.json'),JSON.stringify({systemId:'system',projects:[{contextIds:['context']}]}),{mode:0o600});writeFileSync(join(moment,'runtime/store.sqlite'),'owned fixture');writeFileSync(join(old,'package.json'),JSON.stringify({version:'0.2.0-preview.5'}));symlinkSync(old,link);
 const stage=()=>{mkdirSync(next,{recursive:true,mode:0o700});writeFileSync(join(next,'package.json'),JSON.stringify({version:release.version}));};
 const registry={version:release.version,dist:{integrity:release.integrity,tarball:'https://registry.npmjs.org/fixture.tgz'}};
 const command=(program,args)=>{
  const label=args.includes('stop')?'stop':args.includes('--apply')?'apply':args.includes('connect')?'preview':args.includes('system.describe')?'describe':args.includes('context.get')?'context':args.includes('housekeeping')?'managed-status':args.includes('status')?'old-status':program==='/bin/ps'?'ps':args.includes('add')?'install':'pnpm-version';calls.push(label);
  if(label===scenario.fail)return {status:1,stdout:'',stderr:'Owned failure'};
  if(label==='install')stage();
  if(label==='apply'&&scenario.mutatePolicy)writeFileSync(join(moment,'runtime/housekeeping-producer.json'),'changed');
  const value=label==='old-status'?{health:{state:'ready'},contexts:[{id:'context',label:'Preserved context'}]}:label==='managed-status'?{state:'disabled'}:label==='stop'?{retired:true,health:{state:scenario.competingService?'ready':'stopped'}}:label==='preview'?{state:scenario.conflict?'conflict':'planned'}:label==='apply'?{state:'applied'}:label==='context'?{id:'context',label:'Preserved context'}:label==='describe'?{systemId:'system',catalog:{digest:release.catalogDigest},captureAdmission:'scoped-v1',captureCohorts:'indexed-v1'}:null;
  if(label==='ps'){
   const names=args.at(-1)==='pid=,comm=';
   assert.deepEqual(args,['-axww','-o',names?'pid=,comm=':'pid=,args=']);
   const self=scenario.emptyNames&&names?'':process.pid+' node\n';
   return {status:0,stdout:self+(scenario.live&&names?'123 /private/long path/bin/codex\n':'')};
  }
  return {status:0,stderr:'',stdout:label==='pnpm-version'?'12.18.0\n':label==='describe'&&args.includes('agents')?JSON.stringify({catalog:{digest:release.catalogDigest}})+'\n':value?JSON.stringify({ok:true,value}):''};
 };
 return {home,moment,cli,old,next,link,recipient,calls,options:{home,node:process.execPath,pnpm:'/owned/pnpm',registry,archive,command}};
}
test('the upgrade descriptor requires an explicit supported local guard selection before staging', async t=>{
 const f=fixture(t);
 await assert.rejects(upgradeHost({...release,localReadGuards:'1'},f.options),/guard selection/);
 assert.deepEqual(f.calls,[]);
});
for(const challenge of ['preview','apply','missing','correct']){
 test('opted-in host checks both launcher receipts and service guard · '+challenge, {skip:process.platform!=='darwin'}, async t=>{
  const f=fixture(t),seen=[],ownedEntryDigest='sha256:'+'4'.repeat(64);
  const service=await import('node:net');
  const socket=service.createServer(s=>s.destroy());
  const name='r-'+'b'.repeat(32);
  const path=join(f.moment,'runtime',name);
  const command=(program,args,env)=>{
   const result=f.options.command(program,args);
   if(args.includes('add')){
    mkdirSync(join(f.next,'runtime'));
    writeFileSync(join(f.next,'runtime/client.mjs'),`export async function request(root,method,input,{onReadGuard}){
      if(method==='context.get'&&input.contextId==='context')onReadGuard('${name}');
      return {result:{ok:true,value:{id:input.contextId}}};
    }`);
   }
   if(args.includes('connect')){
    assert.ok(args.includes('--local-read-guards'));
    const step=args.includes('--apply')?'apply':'preview';
    seen.push(step);
    const value=JSON.parse(result.stdout).value;
    value.launcher={command:process.execPath,args:[join(f.next,'runtime/cli.mjs'),'mcp'],env:{MOMENT_HOME:f.moment,MOMENT_CATALOG_REVISION:release.catalogDigest,MOMENT_LOCAL_READ_GUARDS:'1'}};
    value.ownedEntryDigest=ownedEntryDigest;
    if(challenge===step){
      if(step==='preview')delete value.launcher.env.MOMENT_LOCAL_READ_GUARDS;
      else value.ownedEntryDigest='sha256:'+'5'.repeat(64);
    }
    return {...result,stdout:JSON.stringify({ok:true,value})};
   }
   if(args.includes('start')){
    assert.equal(env.MOMENT_LOCAL_READ_GUARDS,'1');
    seen.push('start');
    return {status:0,stdout:JSON.stringify({ok:true,value:{action:'start',health:{state:'ready',instanceId:'instance'}}})};
   }
   return result;
  };
  if(challenge==='correct'){
   await new Promise((resolve,reject)=>socket.once('error',reject).listen(path,resolve));
   t.after(()=>socket.close());
  }
  const attempt=upgradeHost({...release,localReadGuards:true},{...f.options,command});
  if(challenge==='correct'){
   const state=await attempt;
   assert.equal(state.localReadGuards,'observed');
  }else await assert.rejects(attempt,/read guard/);
  if(challenge==='preview')assert.ok(!f.calls.includes('stop'));
  assert.deepEqual(seen,challenge==='preview'?['preview']:challenge==='apply'?['preview','apply']:['preview','apply','start']);
 });
}
test('single upgrade stages exact archive, switches once and preserves hooks/policy with actual selected readback',async t=>{
 const f=fixture(t),policy=join(f.moment,'runtime/housekeeping-producer.json');writeFileSync(policy,'{"enabled":true,"sourceDigest":"old"}');
 const result=await upgradeHost(release,f.options);assert.equal(result.status,'COMPLETE');assert.equal(readlinkSync(f.link),f.next);assert.equal(readFileSync(policy,'utf8'),'{"enabled":true,"sourceDigest":"old"}');
 assert.ok(f.calls.indexOf('preview')<f.calls.indexOf('stop'));assert.ok(f.calls.indexOf('stop')<f.calls.indexOf('apply'));assert.equal(f.calls.filter(x=>x==='stop').length,1);
 assert.equal(existsSync(join(f.cli,'upgrade.lock')),false);
});
test('managed hooks, foreground calls and active setup writers prevent a partial operator cutover',async t=>{
 const census=['31 node /a/runtime/managed-hook.mjs Stop','32 node /a/runtime/cli.mjs captures reconcile',
  '33 node /a/runtime/cli.mjs managed setup','34 node /a/runtime/managed-service.mjs','35 node /a/runtime/cli.mjs mcp'].join('\n');
 assert.deepEqual(clientProcesses(census,35).map(row=>row.pid),[31,32,33]);
 for(const name of ['runtime/.managed-setup.lock','.project-association.lock']){
  const f=fixture(t);mkdirSync(join(f.moment,name));
  await assert.rejects(upgradeHost(release,f.options),/active or uncertain writer/);
  assert.deepEqual(f.calls,['ps','ps']);assert.equal(readlinkSync(f.link),f.old);
 }
});
test('upgrade preserves configured managed-host adoption and its exact setup receipt',async t=>{
 const f=fixture(t),paths=['managed-host.json','managed-setup.json'].map(name=>join(f.moment,'runtime',name));
 for(const path of paths)writeFileSync(path,JSON.stringify({owned:'original managed configuration',enabled:false})+'\n',{mode:0o600});
 const before=paths.map(path=>readFileSync(path));await upgradeHost(release,f.options);for(const [i,path]of paths.entries())assert.deepEqual(readFileSync(path),before[i]);
});

test('a selected refresh checks the original setup, waits for startup work and dispatches at most once',async t=>{
 for(const mode of ['changed','lost','completed','startup','busy','late-writer','missing-slot'])await t.test(mode,async t=>{
  const f=fixture(t),path=name=>join(f.moment,'runtime',name+'.json'),hooks=join(f.home,'.codex/hooks.json');
  const put=(file,value)=>{writeFileSync(file,canonical(value)+'\n',{mode:0o600});return 'sha256:'+createHash('sha256').update(readFileSync(file)).digest('hex');};
  const policyDigest=digest({example:true}),setupId='effa1208-1590-4bc6-b43b-430c720c4d0f';
  const expectedHooksDigest=put(hooks,{foreign:true});
  const expectedConfigurationDigest=put(path('managed-host'),{contextId:'context',enabled:true,hostId:'host',codexHome:join(f.home,'.codex'),policyDigest});
  const setup={configurationDigest:expectedConfigurationDigest,hooksDigest:expectedHooksDigest,owned:Array(9).fill('fixture')};
  const expectedSetupDigest=put(path('managed-setup'),setup);
  const managedRefresh={setupId,expectedConfigurationDigest,expectedSetupDigest,expectedHooksDigest,policyDigest};
  if(mode==='changed')put(hooks,{foreign:'edit'});
  let dispatched=0,request;
  const labor=new NativeLabor(f.moment),dispatch={id:'owned-startup',inputDigest:digest({input:1})};
  const attempt=upgradeHost({...release,managedRefresh},{...f.options,nativeSettlementMillis:mode==='busy'?0:5000,command(program,args){
   const reply=value=>({status:0,stdout:JSON.stringify({ok:true,value}),stderr:''});
   if(args.includes('context.get')&&['startup','busy','late-writer','missing-slot'].includes(mode)){
    labor.retain(mode==='busy'?'guidance':'memory',dispatch);
    if(mode!=='busy'){
     const settle=setImmediate(()=>{
      if(mode==='missing-slot')return rmSync(labor.path);
      labor.release('memory',dispatch.id);
      if(mode==='late-writer')mkdirSync(join(f.moment,'runtime/.managed-setup.lock'));
     });
     t.after(()=>clearImmediate(settle));
    }
   }
   if(args.includes('managed.status')){
    assert.equal(nativeStartupReservation(f.moment).release,undefined,'operator reservation must span the refresh');
    return reply({policy:{enabled:true,digest:policyDigest}});
   }
   if(!args.includes('setup'))return f.options.command(program,args);
   request=args[args.indexOf('--file')+1];
   const input=JSON.parse(readFileSync(request));assert.deepEqual(input.retireHooks,[]);assert.equal(input.id,setupId);
   if(!args.includes('--apply'))return reply({...setup,state:'planned'});
   dispatched++;put(path('managed-setup'),{...setup,receipt:path('managed-setup-'+input.id)});
   return mode==='lost'?{status:1,stdout:'',stderr:'lost'}:reply({...setup,state:'configured'});
  }});
  if(mode==='changed'){
   await assert.rejects(attempt,/changed since review/);assert.equal(dispatched,0);assert.deepEqual(f.calls,['ps','ps']);
  }else if(['busy','late-writer','missing-slot'].includes(mode)){
   await assert.rejects(attempt,mode==='busy'?/still busy/:mode==='late-writer'?/active or uncertain writer/:/disappeared/);
   assert.equal(dispatched,0);assert.equal(request,undefined);assert.equal(readlinkSync(f.link),f.next);
   if(mode==='busy')assert.deepEqual(JSON.parse(readFileSync(labor.path)).holder,{component:'guidance',dispatchId:dispatch.id,inputDigest:dispatch.inputDigest});
  }else{
   if(mode==='lost'){
    await assert.rejects(attempt,/managed-apply failed/);
    assert.ok(existsSync(request));assert.ok(existsSync(join(request,'..','managed-refresh-dispatch.json')));
   }else{
    const result=await attempt;
    assert.equal(result.status,'COMPLETE');assert.equal(result.refresh.nativeCoverage,'unobserved');
    assert.equal(result.nativeStartup,'released');
    if(mode==='startup'){
     assert.equal(result.startupLabor.dispatchId,dispatch.id);assert.equal(result.startupLabor.idleObserved,true);
     assert.equal(f.calls.filter(label=>label==='stop').length,1);assert.equal(f.calls.filter(label=>label==='apply').length,1);
    }
   }
   assert.equal(dispatched,1);assert.equal(readlinkSync(f.link),f.next);
  }
  if(mode!=='changed')nativeStartupReservation(f.moment).release();
 });
});

test('live clients and registration conflicts refuse without stopping or changing current',async t=>{
 for(const scenario of [{live:true},{conflict:true}]){
  const f=fixture(t,scenario);await assert.rejects(upgradeHost(release,f.options),scenario.live?/Close Codex/:/conflicts/);assert.equal(readlinkSync(f.link),f.old);assert.ok(!f.calls.includes('stop'));
 }
});
test('wrong registry integrity or archive bytes refuse before cutover',async t=>{
 for(const change of [{registry:{version:release.version,dist:{integrity:'wrong'}}},{archive:Buffer.from('substituted')}]){
  const f=fixture(t);await assert.rejects(upgradeHost(release,{...f.options,...change}),/integrity differs|archive differs/);assert.equal(readlinkSync(f.link),f.old);assert.ok(!f.calls.includes('stop'));
 }
});
test('a replaced service is not retirement and refuses switching',async t=>{
 const f=fixture(t,{competingService:true});await assert.rejects(upgradeHost(release,f.options),/another service/);assert.equal(readlinkSync(f.link),f.old);assert.ok(!f.calls.includes('apply'));
});
test('a local candidate uses the pinned sibling archive offline, isolated from public version stages',async t=>{
 const f=fixture(t),localArchive=join(f.home,'moment.tgz'),{registry,archive:bytes,...options}=f.options;
 writeFileSync(localArchive,bytes);
 const recipient=join(f.cli,'releases',release.version+'-local-'+release.sha256);
 const result=await upgradeHost(release,{...options,localArchive,command(program,args){
  if(!args.includes('add'))return options.command(program,args);
  assert.ok(args.includes('--offline'));assert.equal(args.at(-1),join(recipient,'moment.tgz'));
  const next=join(recipient,'node_modules/@inherent.design/moment');
  mkdirSync(next,{recursive:true});writeFileSync(join(next,'package.json'),JSON.stringify({version:release.version}));
  return {status:0,stdout:'',stderr:''};
 }});
 assert.equal(result.status,'COMPLETE');assert.equal(result.source,'local-archive');assert.equal(existsSync(f.recipient),false);
 const script=join(f.home,'offline script.sh');writeFileSync(script,renderUpgradeScript(release,{localArchive:true}));
 execFileSync('/bin/bash',['-n',script]);assert.match(readFileSync(script,'utf8'),/process\.argv\[2\]/);
});
test('reject missing, changed, linked or mixed local input before staging or stopping',async t=>{
 const f=fixture(t),localArchive=join(f.home,'moment.tgz'),{registry,archive:bytes,...options}=f.options;
 await assert.rejects(upgradeHost(release,{...options,localArchive}),/ENOENT/);
 writeFileSync(localArchive,'bad');
 await assert.rejects(upgradeHost(release,{...options,localArchive}),/archive differs/);
 await assert.rejects(upgradeHost(release,{...f.options,localArchive}),/one archive source/);
 const link=join(f.home,'link.tgz');writeFileSync(localArchive,bytes);symlinkSync(localArchive,link);
 await assert.rejects(upgradeHost(release,{...options,localArchive:link}),/ELOOP/);
 assert.equal(f.calls.includes('stop'),false);assert.equal(readlinkSync(f.link),f.old);
 assert.deepEqual(readdirSync(join(f.cli,'releases')),['0.2.0-preview.5']);
});
test('observe a pending accepted stop once, never resend or treat a different service as stopped',async t=>{
 for(const outcome of ['stopped','replaced','uncertain','wrong-request']){
  const f=fixture(t);let observations=0;
  const attempt=upgradeHost(release,{...f.options,command(program,args){
   const result=f.options.command(program,args);
   const as=(value,status=0)=>({...result,status,stdout:JSON.stringify({ok:true,value})});
   if(args.includes('stop'))return as({accepted:true,instanceId:outcome==='wrong-request'?'stranger':'before',retired:false,health:{state:'ready',instanceId:'before'}},1);
   if(args.includes('status')&&!args.includes('housekeeping')){
    const {value}=JSON.parse(result.stdout);return as({...value,health:{...value.health,instanceId:'before'}});
   }
   return result;
  },inspectStoppedService:async()=>{observations++;return outcome==='replaced'?{state:'ready',instanceId:'other'}:{state:outcome};}});
  if(outcome==='stopped'){
   const settled=await attempt;assert.equal(settled.status,'COMPLETE');
   assert.equal(JSON.parse(readFileSync(join(settled.run,'old-stop-settlement.json'))).instanceId,'before');
  }else{await assert.rejects(attempt,/different service|uncertain|attributable/);assert.equal(readlinkSync(f.link),f.old);}
  assert.equal(observations,outcome==='wrong-request'?0:1);assert.equal(f.calls.filter(s=>s==='stop').length,1);
 }
});
test('post-switch failure retains exact partial state and never rolls a database back or retries the write',async t=>{
 const f=fixture(t,{fail:'apply'});await assert.rejects(upgradeHost(release,f.options),/apply failed/);assert.equal(readlinkSync(f.link),f.next);assert.equal(f.calls.filter(x=>x==='apply').length,1);
 const dirs=readdirSync(join(f.cli,'upgrades'));const saved=JSON.parse(readFileSync(join(f.cli,'upgrades',dirs[0],'status.json')));assert.equal(saved.status,'STOPPED_FOR_INSPECTION');assert.equal(saved.observedCurrent,f.next);assert.equal(saved.hostCutover,true);
});
test('unexpected policy change is visible and does not start the new service',async t=>{
 const f=fixture(t,{mutatePolicy:true});await assert.rejects(upgradeHost(release,f.options),/policy changed/);assert.equal(readlinkSync(f.link),f.next);assert.equal(f.calls.filter(x=>x==='describe').length,1,'offline discovery only; no live new description');
});
test('metadata preflight preserves native labor, capture and managed reservation holds',t=>{
 const f=fixture(t),labor=join(f.moment,'runtime/native-labor.json');writeFileSync(labor,'{"formatVersion":1,"holder":{"component":"memory"}}');assert.throws(()=>inspectUpgradeGuards(f.moment),/settlement/);rmSync(labor);
 const control=join(f.moment,'incidents/owned/captures/retention');mkdirSync(control,{recursive:true});writeFileSync(join(control,'scope.lock'),'owned');assert.throws(()=>inspectUpgradeGuards(f.moment),/Capture work/);rmSync(join(control,'scope.lock'));
 const ledger=join(f.moment,'runtime/housekeeping/coordination.sqlite');mkdirSync(join(f.moment,'runtime/housekeeping'));const db=new DatabaseSync(ledger);db.exec('PRAGMA user_version=2; CREATE TABLE holders(id TEXT); CREATE TABLE reservations(id TEXT); CREATE TABLE operations(phase TEXT); CREATE TABLE preparations(active TEXT); INSERT INTO reservations VALUES (\'keep\')');db.close();
 // The real ledger is private; the test creates that actual precondition too.
 execFileSync('/bin/chmod',['600',ledger]);assert.throws(()=>inspectUpgradeGuards(f.moment),/reservations/);assert.equal(existsSync(ledger),true);
});
test('an initialized context-only store without incident controls remains a valid upgrade recipient',t=>{
 const f=fixture(t);rmSync(join(f.moment,'incidents'),{recursive:true});assert.deepEqual(inspectUpgradeGuards(f.moment),{incidentControls:0,unsettled:false});
});
test('upgrade distinguishes managed service lifetime from CLI users of the service',()=>{
 const commands=['start','restart','show','guidance','stop','list','status','version','serve','tools'];
 const census=commands.map((command,i)=>(i+1)+' node /a/runtime/cli.mjs '+command).join('\n');
 assert.deepEqual(clientProcesses(census,0).map(row=>row.pid),[1,2,3,4,5,6]);
});
test('host upgrade sees full executable paths, requires both process views and saves no arguments',async t=>{
 const names='11 /private/long path/test/bin/codex\n12 /private/other/codex-moment\n13 node\n14 node\n';
 const args='11 private-argv0\n12 codex-moment resume\n13 node /path/to/moment matrix show --private-value\n14 node /root/runtime/managed-service.mjs\n';
 const callers=clientProcesses(args,0,names);
 assert.deepEqual(callers.map(row=>row.pid).sort(),[11,12,13]);
 assert.doesNotMatch(JSON.stringify(callers),/private-value|private-argv0|long path/);
 const f=fixture(t,{emptyNames:true});
 await assert.rejects(upgradeHost(release,f.options),/Cannot verify client retirement/);
 assert.deepEqual(f.calls,['ps','ps']);assert.equal(readlinkSync(f.link),f.old);
});
test('a pending publication blocks upgrade before stop, even without a live hook process',async t=>{
 for(const name of ['.writer','.sequence.json.00000000-0000-4000-8000-000000000001.publishing','.event-v2-'+'a'.repeat(64),'.counter-v2-'+'d'.repeat(64),'.admission.sqlite-journal','unknown']){
  const f=fixture(t),inbox=join(f.moment,'runtime/managed-hook-intake'),file=join(inbox,name);
  mkdirSync(inbox,{mode:0o700});
  if(name==='.writer')mkdirSync(file,{mode:0o700});else writeFileSync(file,'unsettled',{mode:0o600});
  await assert.rejects(upgradeHost(release,f.options),/hook intake/i);
  assert.equal(readlinkSync(f.link),f.old);assert.equal(f.calls.includes('stop'),false);
  assert.deepEqual(readdirSync(inbox),[name]);if(name!=='.writer')assert.equal(readFileSync(file,'utf8'),'unsettled');
 }
});
test('the final pre-switch check preserves a late intake marker after the old stop',async t=>{
 const f=fixture(t),inbox=join(f.moment,'runtime/managed-hook-intake');
 await assert.rejects(upgradeHost(release,{...f.options,command(program,args){
  const result=f.options.command(program,args);
  if(args.includes('stop'))mkdirSync(join(inbox,'.writer'),{recursive:true,mode:0o700});
  return result;
 }}),/hook intake/i);
 assert.equal(f.calls.filter(x=>x==='stop').length,1);
 assert.equal(readlinkSync(f.link),f.old);assert.deepEqual(readdirSync(inbox),['.writer']);
});
test('intake preflight keeps committed rows for the service and refuses inconsistent control metadata',t=>{
 const f=fixture(t),inbox=join(f.moment,'runtime/managed-hook-intake'),seq=join(inbox,'.sequence.json');
 mkdirSync(inbox,{mode:0o700});
 const item={formatVersion:1,ordinal:2,input:{id:'saved',configurationDigest:digest('fixture'),event:{hook_event_name:'Stop'}}};
 const path=join(inbox,'event-0000000000000002-'+digest([item.input.configurationDigest,item.input.id]).slice(7)+'.json');
 const raw=canonical(item)+'\n';
 writeFileSync(path,raw,{mode:0o600});
 const refuse=()=>assert.throws(()=>inspectUpgradeGuards(f.moment),/hook intake/i);
 refuse();
 for(const bad of ['{','{"sequence":1}','{"sequence":2,"other":0}','{"sequence":2,"eventDigest":[]}']){
  writeFileSync(seq,bad,{mode:0o600});refuse();
 }
 writeFileSync(seq,'{"sequence":2}');inspectUpgradeGuards(f.moment);
 const gate=join(inbox,'.admission.sqlite');
 writeFileSync(gate,'',{mode:0o600});
 const counter=canonical({sequence:2,eventDigest:'sha256:'+createHash('sha256').update(raw).digest('hex')});
 writeFileSync(seq,counter);inspectUpgradeGuards(f.moment);
 writeFileSync(gate,'unexpected');refuse();
 assert.equal(readFileSync(seq,'utf8'),counter);assert.equal(readFileSync(path,'utf8'),raw);
});
test('ordinary Finder metadata is preserved, while a linked incident entry refuses',t=>{
 const f=fixture(t),metadata=join(f.moment,'incidents/.DS_Store');writeFileSync(metadata,'owned Finder metadata');inspectUpgradeGuards(f.moment);assert.equal(readFileSync(metadata,'utf8'),'owned Finder metadata');
 rmSync(metadata);symlinkSync(f.home,metadata);assert.throws(()=>inspectUpgradeGuards(f.moment),/Unknown incident/);
});
test('current-link CAS refuses stale expected identity and generated standalone script parses',t=>{
 const f=fixture(t);assert.throws(()=>switchCurrent(f.link,'not-the-old-link',f.next),/changed/);assert.equal(readlinkSync(f.link),f.old);
 const script=join(f.home,'upgrade.sh');writeFileSync(script,renderUpgradeScript(release));execFileSync('/bin/bash',['-n',script]);assert.ok(!readFileSync(script,'utf8').includes("from './"));
 const callers=clientProcesses('12 codex codex\n13 node /a/runtime/cli.mjs mcp\n14 node /a/runtime/cli.mjs serve\n');assert.deepEqual(callers.map(row=>row.pid),[12,13]);
});

function producerFixture(t){
 const f=fixture(t),configuration={enabled:true,producer:'reform.native-platform/1',sourceDigest:'old',maximumFiles:2,maximumBytes:16777216},state={configurationDigest:digest(configuration),children:[{id:'first-original'},{id:'second-original'}],pending:false,lastOrder:3,admissionRevision:32,retiredCount:0,epoch:{ownerPid:1,files:[]}},sourceDigest='qualified-new-source';
 const configPath=join(f.moment,'runtime/housekeeping-producer.json'),statePath=join(f.moment,'runtime/housekeeping/producer/state.json'),proofPath=join(f.home,'qualification.json'),run=join(f.home,'reconciliation');mkdirSync(join(f.moment,'runtime/housekeeping/producer'),{recursive:true});mkdirSync(run);
 writeFileSync(configPath,canonical(configuration)+'\n',{mode:0o600});writeFileSync(statePath,canonical(state)+'\n',{mode:0o600});
 writeFileSync(proofPath,JSON.stringify({status:'EXACT_EXISTING_PRODUCER_REBIND_QUALIFIED',catalog:{sourceDigest},retainedChildren:2,eligibleArtifacts:0,stagedEpochHasEffectRoute:false,oldConfigDigest:digest(configuration),newConfigDigest:digest({...configuration,sourceDigest})}),{mode:0o600});
 const hash=path=>createHash('sha256').update(readFileSync(path)).digest('hex'),expected={configurationSha256:hash(configPath),stateSha256:hash(statePath),qualificationPath:proofPath,qualificationSha256:hash(proofPath)};
 return {...f,configuration,state,sourceDigest,configPath,statePath,expected,run,build:fileURLToPath(new URL('../',import.meta.url))};
}
test('only an explicit epoch baseline can absorb idle restart telemetry',t=>{
 const f=producerFixture(t),epochBaseline=join(f.home,'original.json');
 f.state.epoch.digest=digest({original:true});
 writeFileSync(epochBaseline,canonical(f.state));
 const expected={...f.expected,stateSha256:createHash('sha256').update(readFileSync(epochBaseline)).digest('hex')};
 const next={...f.state,epoch:{ownerPid:2,digest:digest({new:true}),files:[]}};
 writeFileSync(f.statePath,canonical(next));
 assert.throws(()=>selectProducerBasis(f.moment,expected,f.run),/changed/);
 const selected=selectProducerBasis(f.moment,{...expected,epochBaseline},f.run);
 assert.equal(selected.stateSha256,createHash('sha256').update(canonical(next)).digest('hex'));
 for(const change of [{children:[]},{pending:true},{epoch:{...next.epoch,files:['pending']}},{admissionRevision:33}]){
  writeFileSync(f.statePath,canonical({...next,...change}));
  assert.throws(()=>selectProducerBasis(f.moment,{...expected,epochBaseline},f.run),/idle epoch|beyond restart telemetry/);
 }
});
test('explicit producer reconciliation preserves original runs and changes only qualified bindings',async t=>{
 const f=producerFixture(t),steps=[];await reconcileProducer(f.moment,f.build,f.expected,f.sourceDigest,f.run,step=>steps.push(step));
 assert.deepEqual(steps,['disabled','state-rebound','enabled']);
 assert.deepEqual(JSON.parse(readFileSync(f.configPath)),{...f.configuration,sourceDigest:f.sourceDigest});assert.deepEqual(JSON.parse(readFileSync(f.statePath)),{...f.state,configurationDigest:digest({...f.configuration,sourceDigest:f.sourceDigest})});
 assert.deepEqual(JSON.parse(readFileSync(join(f.run,'producer-state-before.json'))),f.state);
});
test('producer reconciliation refuses changed enrollment or proof before any configuration write',async t=>{
 for(const pathKey of ['configPath','statePath']){const f=producerFixture(t),before=readFileSync(f.configPath);writeFileSync(f[pathKey],readFileSync(f[pathKey],'utf8')+' ');await assert.rejects(reconcileProducer(f.moment,f.build,f.expected,f.sourceDigest,f.run),/basis changed/);assert.equal(readFileSync(f.configPath,'utf8'),before.toString()+(pathKey==='configPath'?' ':''));}
});
test('even a hash-matched pending producer requires native recovery instead of rebinding',async t=>{
 const f=producerFixture(t),before=readFileSync(f.configPath);writeFileSync(f.statePath,canonical({...f.state,pending:true})+'\n');f.expected.stateSha256=createHash('sha256').update(readFileSync(f.statePath)).digest('hex');
 await assert.rejects(reconcileProducer(f.moment,f.build,f.expected,f.sourceDigest,f.run),/separate recovery/);assert.deepEqual(readFileSync(f.configPath),before);assert.equal(existsSync(join(f.run,'producer-reconciliation-intent.json')),false);
});
test('interrupted producer reconciliation leaves disabled enrollment and exact partial state',async t=>{
 for(const stop of ['disabled','state-rebound']){const f=producerFixture(t);await assert.rejects(reconcileProducer(f.moment,f.build,f.expected,f.sourceDigest,f.run,step=>{if(step===stop)throw Error('Owned interruption');}),/Owned interruption/);
 assert.deepEqual(JSON.parse(readFileSync(f.configPath)),{...f.configuration,enabled:false});assert.deepEqual(JSON.parse(readFileSync(f.statePath)),stop==='disabled'?f.state:{...f.state,configurationDigest:digest({...f.configuration,sourceDigest:f.sourceDigest})});assert.ok(existsSync(join(f.run,'producer-reconciliation-intent.json')));assert.equal(existsSync(join(f.run,'producer-reconciliation-result.json')),false);
 }
});
