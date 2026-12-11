import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,readlinkSync,symlinkSync,existsSync,rmSync,readdirSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {upgradeHost,inspectUpgradeGuards,switchCurrent,clientProcesses,renderUpgradeScript,reconcileProducer} from '../scripts/upgrade-host.mjs';
import {canonical,digest} from '../runtime/json.mjs';
import {fileURLToPath} from 'node:url';

const archive=Buffer.from('Owned fixture archive'),release={name:'@inherent.design/moment',version:'0.2.0-preview.7',supportedFrom:['0.2.0-preview.5','0.2.0-preview.7'],sha256:createHash('sha256').update(archive).digest('hex'),integrity:'sha512-'+createHash('sha512').update(archive).digest('base64'),catalogDigest:'sha256:fixture'};
function fixture(t,scenario={}) {
 const home=realpathSync(mkdtempSync(join(tmpdir(),'moment-upgrade-'))),moment=join(home,'.local/share/moment'),cli=join(home,'.local/share/moment-cli'),old=join(cli,'releases/0.2.0-preview.5'),recipient=join(cli,'releases',release.version),next=join(recipient,'node_modules/@inherent.design/moment'),link=join(cli,'current'),calls=[];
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
  return {status:0,stderr:'',stdout:label==='ps'?(scenario.live?'123 codex codex app-server\n':''):label==='pnpm-version'?'12.18.0\n':label==='describe'&&args.includes('agents')?JSON.stringify({catalog:{digest:release.catalogDigest}})+'\n':value?JSON.stringify({ok:true,value}):''};
 };
 return {home,moment,cli,old,next,link,recipient,calls,options:{home,node:process.execPath,pnpm:'/owned/pnpm',registry,archive,command}};
}
test('single upgrade stages exact archive, switches once and preserves hooks/policy with actual selected readback',async t=>{
 const f=fixture(t),policy=join(f.moment,'runtime/housekeeping-producer.json');writeFileSync(policy,'{"enabled":true,"sourceDigest":"old"}');
 const result=await upgradeHost(release,f.options);assert.equal(result.status,'COMPLETE');assert.equal(readlinkSync(f.link),f.next);assert.equal(readFileSync(policy,'utf8'),'{"enabled":true,"sourceDigest":"old"}');
 assert.ok(f.calls.indexOf('preview')<f.calls.indexOf('stop'));assert.ok(f.calls.indexOf('stop')<f.calls.indexOf('apply'));assert.equal(f.calls.filter(x=>x==='stop').length,1);
 assert.equal(existsSync(join(f.cli,'upgrade.lock')),false);
});
test('upgrade preserves configured managed-host adoption and its exact setup receipt',async t=>{
 const f=fixture(t),paths=['managed-host.json','managed-setup.json'].map(name=>join(f.moment,'runtime',name));
 for(const path of paths)writeFileSync(path,JSON.stringify({owned:'original managed configuration',enabled:false})+'\n',{mode:0o600});
 const before=paths.map(path=>readFileSync(path));await upgradeHost(release,f.options);for(const [i,path]of paths.entries())assert.deepEqual(readFileSync(path),before[i]);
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
