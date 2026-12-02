import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {housekeepingFamilyFixture as familyFixture} from './housekeeping-fixture.mjs';
import {HousekeepingRuntime} from '../runtime/housekeeping-runtime.mjs';
import {HousekeepingBackground} from '../runtime/housekeeping-background.mjs';
import {readHousekeeping} from '../runtime/housekeeping-records.mjs';
import {captureRead} from '../runtime/captures.mjs';
import {canonical,bytesDigest} from '../runtime/json.mjs';
import {nativeCapture} from '../runtime/capture-maintenance.mjs';

const native={skip:process.platform!=='darwin',timeout:30000};

test('standing enrollment admits only its native producer invocation and never adopts generic recorded experiments',async t=>{
 const f=await familyFixture(t);await f.background.idle();assert.equal(f.preparation.family.saved,undefined);assert.equal(f.background.saved,undefined);
 assert.equal(existsSync(f.preparation.family.statePath),false);assert.equal(f.preparation.family.route(),undefined);
 const input=f.input(1);input.category='unrelated-native-work';const result=await f.run(input);await f.background.idle();assert.equal(result.matched,true);assert.equal(f.preparation.family.saved,undefined);assert.ok(existsSync(join(f.root,'incidents',input.id,'captures/working.bin')));
});

test('new actual sealed children enroll, superseded scratch retires and truthful fresh resumption remains useful',native,async t=>{
 const f=await familyFixture(t),parent=await f.domain('incident.get',{contextId:f.contextId,incidentId:f.parent.ref.id}),children=[];
 for(let order=1;order<=5;order++){
  const input=f.input(order);if(order===1)input.expectedDigest='sha256:'+'0'.repeat(64);
  children.push(await f.run(input));await f.background.idle();assert.notEqual(f.background.status().state,'unavailable',JSON.stringify(f.background.status()));
  assert.ok(f.preparation.family.saved.children.length<=2,JSON.stringify({background:f.background.status(),preparation:f.preparation.status({job:f.preparation.family.route().id,maximumBytes:65536})}));assert.ok(f.preparation.family.route().frontier.length<=3);
 }
 for(let i=0;i<children.length;i++){
  const current=await captureRead(f.root,{target:children[i].target,payloadIds:['scratch','report'],maximumBytes:65536},f.domain),scratch=current.payloads.find(row=>row.id==='scratch');
  assert.equal(scratch.declared.kind,i<3?'intentionally-retired':'present');assert.equal(scratch.observation,i<3?'absent':'present-unverified');if(i>=3)assert.equal(bytesDigest(readFileSync(join(f.root,'incidents',children[i].target.incidentId,'captures/working.bin'))),children[i].scratch.digest);
  const report=JSON.parse(readFileSync(join(f.root,'incidents',children[i].target.incidentId,'captures/report.json')));assert.equal(report.matched,i!==0);
 }
 const original=await readHousekeeping(f.root,{target:children[0].target},f.domain);assert.match(original.experiment.resumption.outcome,/mismatch/);assert.match(original.experiment.resumption.limitations.join(' '),/intentionally retired/);
 assert.deepEqual(await f.domain('incident.get',{contextId:f.contextId,incidentId:f.parent.ref.id}),parent);assert.equal(f.preparation.family.saved.retiredCount,3);assert.equal(f.preparation.ledger.status().operations.length,0);assert.equal(f.preparation.ledger.status().reservations.length,0);
 const prior=JSON.stringify(f.background.saved.budget);f.background.wake();await f.background.idle();assert.equal(JSON.stringify(f.background.saved.budget),prior);
 // A historical retry stays historical after rotation; it cannot re-create bytes.
 const first=JSON.parse(readFileSync(join(f.root,'runtime/housekeeping','verification-'+children[0].target.incidentId+'.json'))).input;
 const replay=await f.run(first);assert.equal(replay.replayed,true);assert.equal(f.preparation.family.saved.children.length,2);assert.equal(existsSync(join(f.root,'incidents',first.id,'captures/working.bin')),false);
});

test('family source, resource, order and actual principal refusals occur before new child creation',async t=>{
 const f=await familyFixture(t);
 const wrong=f.input(1);wrong.sharedInput.payloadId='report';await assert.rejects(f.run(wrong),error=>error.code==='FORBIDDEN');assert.equal(f.call('incident.get',{contextId:f.contextId,incidentId:wrong.id}).ok,false);
 const oversized=f.input(1);oversized.scratchBytes=f.config.maximumScratchBytes+1;await assert.rejects(f.run(oversized),error=>error.code==='FORBIDDEN');
 await f.run(f.input(1));await f.background.idle();const repeated=f.input(1);await assert.rejects(f.run(repeated),error=>error.code==='REVISION_CONFLICT');
 const previous=readFileSync(f.file);writeFileSync(f.file,canonical({...f.config,principalId:randomUUID()}),{mode:0o600});f.preparation.family.reload();await assert.rejects(f.run(f.input(2)),error=>error.code==='REVISION_CONFLICT');assert.equal(f.preparation.family.saved.children.length,1);writeFileSync(f.file,previous);
});

test('an explicit static route is not overwritten by standing producer enrollment',async t=>{
 const f=await familyFixture(t),path=f.preparation.configPath,bytes=canonical({formatVersion:1,enabled:true,maximumPreparationsPerHour:4,reconciliationMillis:60000,groups:[{id:'foreign-operator-scope',frontier:[f.target],reviews:[{target:f.target,policyFile:'/private/foreign-policy.json',custodyFile:'/private/foreign-custody.json',payloadIds:['input']}]}]});
 writeFileSync(path,bytes,{mode:0o600});f.preparation.reload();assert.equal(f.preparation.status().state,'unavailable');assert.equal(readFileSync(path,'utf8'),bytes);assert.equal(f.preparation.config,undefined);assert.equal(f.preparation.family.route(),undefined);
});

test('pending new children do not rewrite a selected native occurrence or its custody',native,async t=>{
 let reached,release,entered=false;const boundary=new Promise(resolve=>{reached=resolve;}),gate=new Promise(resolve=>{release=resolve;});
 const backend=(operation,args,options)=>nativeCapture(operation,args,{...options,...(operation==='lifecycle-one'?{authorize:async message=>{await options.authorize(message);if(!entered){entered=true;reached();await gate;}}}:{})});
 t.after(()=>release());
 const f=await familyFixture(t,{backend});for(let order=1;order<=2;order++){await f.run(f.input(order));await f.background.idle();}
 await f.run(f.input(3));await Promise.race([boundary,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('Native cutover boundary was not reached')),15000);timer.unref();})]);
 const before=structuredClone(f.preparation.family.saved.epoch),current=Object.values(f.background.saved.jobs)[0].current;assert.ok(current);
 const bytes=before.group.reviews.map(row=>[readFileSync(row.policyFile),readFileSync(row.custodyFile)]);
 await f.run(f.input(4));assert.deepEqual(f.preparation.family.saved.epoch,before);assert.equal(f.preparation.family.saved.pending,true);
 before.group.reviews.forEach((row,i)=>{assert.deepEqual(readFileSync(row.policyFile),bytes[i][0]);assert.deepEqual(readFileSync(row.custodyFile),bytes[i][1]);});
 release();await f.background.idle();assert.equal(f.preparation.family.saved.children.length,2);assert.equal(f.preparation.family.saved.retiredCount,2);assert.equal(f.background.saved.jobs[before.group.id].current,undefined);
});

test('the fixed seven-child working frontier refuses overflow without scanning or creating another child',async t=>{
 const f=await familyFixture(t);f.preparation.onChange=()=>{};
 for(let order=1;order<=7;order++)await f.run(f.input(order));
 const eighth=f.input(8);await assert.rejects(f.run(eighth),error=>error.code==='LIMIT_EXCEEDED');assert.equal(f.call('incident.get',{contextId:f.contextId,incidentId:eighth.id}).ok,false);assert.equal(f.preparation.family.saved.children.length,7);assert.equal(f.background.saved,undefined);
});


test('single-file native batches finish a partially retired child before rotation',native,async t=>{
 const f=await familyFixture(t,{changes:{maximumFiles:1}}),children=[];
 for(let order=1;order<=3;order++){children.push(await f.run(f.input(order)));await f.background.idle();}
 const old=await captureRead(f.root,{target:children[0].target,payloadIds:['environment','scratch','report'],maximumBytes:65536},f.domain);
 assert.equal(old.payloads.filter(row=>row.declared.kind==='intentionally-retired'&&row.observation==='absent').length,2,JSON.stringify(f.background.status()));
 assert.equal(f.preparation.family.saved.children.length,2);assert.equal(f.preparation.family.saved.retiredCount,1);assert.equal(f.background.saved.budget.count,2);
});

test('changed original report evidence prevents family retirement instead of relabeling the outcome',async t=>{
 const f=await familyFixture(t),first=await f.run(f.input(1));await f.background.idle();
 const path=join(f.root,'incidents',first.target.incidentId,'captures/report.json'),bytes=readFileSync(path);writeFileSync(path,Buffer.concat([bytes,Buffer.from(' ')]));
 await f.run(f.input(2));await f.background.idle();assert.equal(f.background.status().state,'unavailable');assert.ok(existsSync(join(f.root,'incidents',first.target.incidentId,'captures/working.bin')));assert.equal(f.preparation.ledger.status().operations.length,0);assert.equal(f.preparation.family.saved.children.length,2);
});

test('component restart preserves settled family routing and never repeats a native retirement',native,async t=>{
 const f=await familyFixture(t);for(let order=1;order<=3;order++){await f.run(f.input(order));await f.background.idle();}
 const before=structuredClone(f.preparation.family.saved),budget=f.background.saved.budget.count;
 await f.background.close();await f.preparation.close();
 const preparation=new HousekeepingRuntime(f.root,f.systemId,f.domain,{watchFiles:false}),background=new HousekeepingBackground(f.root,preparation,f.domain,{watchFiles:false});preparation.onChange=()=>background.wake();t.after(async()=>{await background.close();await preparation.close();});
 await preparation.idle();await background.idle();assert.notEqual(background.status().state,'unavailable',JSON.stringify(background.status()));assert.deepEqual(preparation.family.saved,before);assert.equal(background.saved.budget.count,budget);assert.equal(preparation.ledger.status().operations.length,0);
});
