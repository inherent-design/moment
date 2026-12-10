import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,readlinkSync,symlinkSync,existsSync,rmSync,readdirSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {upgradeHost,inspectUpgradeGuards,switchCurrent,clientProcesses,renderUpgradeScript} from '../scripts/upgrade-host.mjs';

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
