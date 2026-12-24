import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync,realpathSync,readdirSync,symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {digest} from '../runtime/json.mjs';
import {intakeStatus,openAttempt,observeProducer} from '../runtime/producer-intake.mjs';

function fixture(t){
 const dir=realpathSync(mkdtempSync(join(tmpdir(),'producer-window-')));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir;
}
const attempt=(mode='managed')=>({id:randomUUID(),project:'moment',generation:digest(3),stream:digest('suite'),profile:'native-command',observer:'test',invocation:digest('test'),mode,predecessor:null});
const direct={outcome:'direct',run:null,request:null};
const admitted=()=>({outcome:'managed',run:randomUUID(),request:digest('admitted')});
const terminal={exit:0,retired:true,verdict:'pass',receipt:digest('done'),outputs:[]};
const output={identity:digest('one'),role:'intermediate',bytes:23,readers:[digest('client')]};

test('cold intake counts three distinct attempts, one run and two held outputs without redispatch',async t=>{
 const dir=fixture(t),request=attempt(),decision=admitted();
 let calls=0;
 const launch=async()=>{calls++;return {...terminal,outputs:[output,{...output,identity:digest('two'),role:'unknown',readers:[]}]};};
 await observeProducer(dir,attempt('direct'),()=>direct,()=>terminal);
 await observeProducer(dir,attempt(),()=>({...direct,outcome:'refused'}),launch);
 const results=await Promise.all([1,2].map(()=>observeProducer(dir,request,()=>decision,launch)));
 assert.equal(calls,1);assert.deepEqual(results.map(x=>x.state).sort(),['reconcile','reported']);
 const replay=openAttempt(dir,request).route(decision);
 assert.equal(replay.created,false);
 const report=intakeStatus(dir);
 assert.equal(replay.finish(report.attempts.find(x=>x.id===request.id).terminal),false);
 assert.throws(()=>replay.finish(terminal),/Conflicting/);
 assert.throws(()=>openAttempt(dir,{...request,generation:digest(4)}),/Conflicting/);
 assert.deepEqual(report.attempts.map(a=>a.state).sort(),['refused','reported','reported']);
 assert.equal(report.runs,1);assert.equal(report.outputs.length,2);
 assert.ok(report.outputs.every(o=>o.held));assert.equal(report.effectsAuthorized,false);
 const args=[fileURLToPath(new URL('../runtime/cli.mjs',import.meta.url)),'housekeeping','intake','--directory',dir];
 assert.deepEqual(JSON.parse(execFileSync(process.execPath,[...args,'--json'])).value,report);
 assert.match(execFileSync(process.execPath,args,{encoding:'utf8'}),/3 attempts, 1 linked run, 2 distinct held outputs/);
});

test('preflight refusal, interrupted admission, and missing terminal require reconciliation',async t=>{
 const dir=fixture(t),request=attempt(),decision=admitted();
 const crash=()=>{throw Error('lost');};
 await assert.rejects(observeProducer(dir,attempt(),crash,crash),/lost/);
 await assert.rejects(observeProducer(dir,request,()=>decision,crash),/lost/);
 assert.equal((await observeProducer(dir,request,crash,crash)).state,'reconcile');
 assert.deepEqual(intakeStatus(dir).attempts.map(a=>a.state).sort(),['pending','unresolved']);
 assert.throws(()=>openAttempt(dir,request).route(direct));
 const prior=openAttempt(dir,request).route(decision);
 prior.finish({...terminal,retired:false});
 assert.ok(intakeStatus(dir).attempts.every(a=>a.state==='unresolved'));
 const res=await observeProducer(dir,attempt(),admitted,()=>({...terminal,exit:9,raw:'private'}));
 assert.equal(res.exit,9);assert.equal(res.state,'receipt-missing');
 for(const path of readdirSync(dir))assert.ok(!readFileSync(join(dir,path),'utf8').includes('private'));
});

test('two readers, one failed export, and a new input version stay distinct',async t=>{
 const dir=fixture(t);
 for(const [customer,exit] of [['client',0],['server',1],['new',0]]){
  await observeProducer(dir,attempt(),admitted,()=>({...terminal,exit,verdict:exit?'fail':'pass',outputs:[{...output,identity:customer==='new'?digest(2):output.identity,readers:[digest(customer)]}]}));
 }
 const report=intakeStatus(dir);
 assert.equal(report.runs,3);assert.equal(report.outputs.length,2);
 assert.equal(report.outputs.find(o=>o.identity===output.identity).readers.length,2);
 assert.equal(report.attempts.filter(a=>a.terminal.verdict==='fail').length,1);
});

test('foreign receipt entries and changed chains refuse without following a link',t=>{
 const dir=fixture(t),a=attempt();
 openAttempt(dir,a).route(admitted());
 const path=join(dir,a.id+'.attempt'),body=JSON.parse(readFileSync(path));
 writeFileSync(path,JSON.stringify({...body,at:body.at+1}));
 assert.throws(()=>intakeStatus(dir));
 const neighbor=fixture(t);symlinkSync(path,join(neighbor,a.id+'.attempt'));
 assert.throws(()=>intakeStatus(neighbor));
});
