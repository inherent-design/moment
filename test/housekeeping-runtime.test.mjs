import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdirSync,writeFileSync,readFileSync,existsSync,statSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {housekeepingFixture} from './housekeeping-fixture.mjs';
import {incident} from './helpers.mjs';
import {publishHousekeeping} from '../runtime/housekeeping-records.mjs';
import {HousekeepingRuntime} from '../runtime/housekeeping-runtime.mjs';
import {canonical,bytesDigest} from '../runtime/json.mjs';
import {replacePrivate} from '../runtime/private-files.mjs';

async function fixture(t,{watchFiles=false,maximumPreparationsPerHour=20}={}){
 const f=await housekeepingFixture(t);mkdirSync(join(f.directory,'runtime'),{recursive:true,mode:0o700});
 const published=await publishHousekeeping(f.directory,f.input(),f.domain),evidence={sources:[published.record],method:'Explicit isolated preparation only, not native effects',artifactDigests:[published.digest]};
 const policyFile=join(f.directory,'runtime/owned-policy.json'),custodyFile=join(f.directory,'runtime/owned-custody.json');
 const policy={formatVersion:1,id:randomUUID(),revision:1,enabled:true,effects:[],scope:[f.target],kinds:['cache'],maximumFiles:1,maximumBytes:7,authority:evidence,retention:[{target:f.target,manifestDigest:f.capture.digest,payloads:[{id:'input',guarantee:'meaning',lossAcknowledged:true,limitations:['Exact staging replay may be intentionally unavailable after separately admitted retirement.'],evidence}],claims:[]}]};
 const custody={formatVersion:1,id:randomUUID(),revision:1,policyDigest:'',scope:[f.target],ownerPid:process.pid,participants:['Owned fixture producer'],confirmed:false,unknownWriters:[],exclusions:[],evidence,consumers:{complete:false,readers:[]}};
 const save=()=>{replacePrivate(policyFile,canonical(policy));custody.policyDigest=bytesDigest(readFileSync(policyFile));replacePrivate(custodyFile,canonical(custody));};save();
 const group={id:'experiments',frontier:[f.target],reviews:[{target:f.target,policyFile,custodyFile,payloadIds:['input']}]},config={formatVersion:1,enabled:true,maximumPreparationsPerHour,reconciliationMillis:60000,groups:[group]},configPath=join(f.directory,'runtime/housekeeping-preparation.json');replacePrivate(configPath,canonical(config));
 let at=10000000,calls=0;const domain=async(method,input)=>{calls++;return f.domain(method,input);};
 const worker=new HousekeepingRuntime(f.directory,f.systemId,domain,{watchFiles,now:()=>at});const onCommit=event=>worker.committed(event);f.store.notifications.on('commit',onCommit);
 t.after(async()=>{f.store.notifications.off('commit',onCommit);await worker.close();});
 await worker.idle();return {...f,worker,config,configPath,group,policy,custody,save,domain,calls:()=>calls,setTime:value=>at=value};
}

test('preparation is absent by default without creating coordination or a recurring timer',async t=>{
 const f=await housekeepingFixture(t);mkdirSync(join(f.directory,'runtime'),{mode:0o700});let calls=0;
 const worker=new HousekeepingRuntime(f.directory,f.systemId,async()=>{calls++;assert.fail('Disabled preparation must not read project state');},{watchFiles:false});
 t.after(()=>worker.close());await worker.idle();assert.equal(worker.status().state,'disabled');assert.equal(worker.nextDelay(),null);assert.equal(calls,0);assert.equal(existsSync(join(f.directory,'runtime/housekeeping')),false);
});

test('holds rest, producer custody change yields an immutable proposal, and payload/parent meaning remains unchanged',async t=>{
 const f=await fixture(t),before=statSync(join(f.dir,'input.jar'),{bigint:true}),parent=f.call('incident.get',{contextId:f.contextId,incidentId:f.parent.ref.id}).value;
 const first=f.worker.status({job:'experiments'});assert.equal(first.jobs[0].phase,'held');assert.equal(first.proposal.value.items[0].reviewDecision,'CaptureRetentionDeferConsumers');
 const calls=f.calls();f.worker.wake();await f.worker.idle();assert.equal(f.calls(),calls);
 f.write('incident.create',{id:randomUUID(),incident});await f.worker.idle();assert.equal(f.calls(),calls);
 f.custody.confirmed=true;f.custody.consumers.complete=true;f.save();f.worker.notice(f.group,'metadata');await f.worker.idle();
 const ready=f.worker.status({job:'experiments'});assert.equal(ready.jobs[0].phase,'prepared',JSON.stringify(ready));assert.equal(ready.proposal.value.items[0].decision,'HousekeepingCandidate');
 assert.notEqual(ready.proposal.digest,first.proposal.digest);assert.equal(f.worker.status({job:'experiments',proposalDigest:first.proposal.digest}).proposal.value.items[0].reviewDecision,'CaptureRetentionDeferConsumers');
 assert.equal(statSync(join(f.dir,'input.jar'),{bigint:true}).ino,before.ino);assert.equal(readFileSync(join(f.dir,'input.jar'),'utf8'),'fixture');assert.deepEqual(f.call('incident.get',{contextId:f.contextId,incidentId:f.parent.ref.id}).value,parent);
});

test('a paused preparation permits unrelated foreground commits and preserves an event arriving during its observation',async t=>{
 const f=await fixture(t);let entered,release,once=false;
 const waiting=new Promise(resolve=>entered=resolve),resume=new Promise(resolve=>release=resolve);
 f.worker.domain=async(method,input)=>{if(!once&&method==='incident.get'){once=true;entered();await resume;}return f.domain(method,input);};
 f.worker.notice(f.group,'changed');await waiting;
 const progress=f.write('incident.create',{id:randomUUID(),incident:{...incident,purpose:'Unrelated foreground makes useful progress'}});assert.equal(progress.ok,true);
 f.custody.confirmed=true;f.custody.consumers.complete=true;f.save();f.worker.notice(f.group,'metadata');release();await f.worker.idle();
 assert.equal(f.worker.status({job:'experiments'}).jobs[0].phase,'prepared');assert.equal(f.worker.ledger.db.prepare('SELECT active FROM preparations').get().active,null);
});

test('reconciliation and persisted budgets use the daemon timer contract while backward time cannot refill allowance',async t=>{
 const f=await fixture(t,{maximumPreparationsPerHour:1});f.custody.confirmed=true;f.custody.consumers.complete=true;f.save();f.worker.notice(f.group,'metadata');await f.worker.idle();assert.equal(f.worker.status().state,'budget');
 f.setTime(1);f.worker.maintain();await f.worker.idle();assert.equal(f.worker.status().state,'budget');
 f.setTime(13600000);f.worker.maintain();await f.worker.idle();assert.equal(f.worker.status({job:'experiments'}).jobs[0].phase,'prepared');
 const budget=JSON.parse(readFileSync(join(f.directory,'runtime/housekeeping/preparation-budget.json')));assert.equal(budget.count,1);
});

test('disabling during observation yields only its no-effect claim and suppresses late publication',async t=>{
 const f=await fixture(t),before=f.worker.status({job:'experiments'}).proposal;let entered,release,once=false;
 const waiting=new Promise(resolve=>entered=resolve),resume=new Promise(resolve=>release=resolve);f.worker.domain=async(method,input)=>{if(!once&&method==='incident.get'){once=true;entered();await resume;}return f.domain(method,input);};
 f.worker.notice(f.group,'new');await waiting;replacePrivate(f.configPath,canonical({...f.config,enabled:false}));f.worker.reload();release();await f.worker.idle();
 assert.equal(f.worker.status().state,'disabled');assert.deepEqual(f.worker.status({job:'experiments'}).proposal,before);assert.equal(f.worker.ledger.readPreparation('experiments').claim,null);assert.equal(f.worker.nextDelay(),null);
});

test('actual metadata replacement wakes preparation and a disabled configuration leaves ordinary context reads available',async t=>{
 const f=await fixture(t,{watchFiles:true});
 // Native watch delivery may queue a startup observation after fixture idle.
 // Establish the actual held baseline before changing producer custody.
 for(let i=0;i<50&&f.worker.status({job:'experiments'}).jobs[0].phase!=='held';i++)await new Promise(resolve=>setTimeout(resolve,20));
 assert.equal(f.worker.status({job:'experiments'}).jobs[0].phase,'held');
 f.custody.confirmed=true;f.custody.consumers.complete=true;f.save();
 for(let i=0;i<50&&f.worker.status({job:'experiments'}).jobs[0].phase!=='prepared';i++)await new Promise(resolve=>setTimeout(resolve,20));
 await f.worker.idle();assert.equal(f.worker.status({job:'experiments'}).jobs[0].phase,'prepared');
 replacePrivate(f.configPath,canonical({...f.config,enabled:false}));for(let i=0;i<50&&f.worker.status().state!=='disabled';i++)await new Promise(resolve=>setTimeout(resolve,20));
 assert.equal(f.worker.status().state,'disabled');assert.equal(f.worker.nextDelay(),null);assert.equal(f.call('context.get',{contextId:f.contextId}).ok,true);
});

test('a retained proposal cannot bypass current incident or asserted-source access',async t=>{
 const f=await fixture(t),before=f.worker.status({job:'experiments'}).proposal;
 await f.worker.authorizeStatus({job:'experiments',proposalDigest:before.digest});let attempted=[];
 f.worker.domain=async(method,input)=>{attempted.push(method);if(method==='incident.get')throw Object.assign(new Error('Current target denied'),{code:'FORBIDDEN'});return f.domain(method,input);};
 await assert.rejects(f.worker.authorizeStatus({job:'experiments'}),error=>error.code==='FORBIDDEN');assert.deepEqual(attempted,['incident.get']);
 assert.equal(f.worker.ledger.readPreparation('experiments').proposal.digest,before.digest);
 f.worker.domain=async(method,input)=>method==='graph.query'?{items:[]}:f.domain(method,input);
 await assert.rejects(f.worker.authorizeStatus({job:'experiments'}),error=>error.code==='NOT_FOUND');
});

test('proposal admission binds the exact body across a newer preparation, rather than authorizing a later substitute',async t=>{
 const f=await fixture(t),original=f.worker.status({job:'experiments'}).proposal,admitted=await f.worker.authorizeStatus({job:'experiments'});
 f.custody.confirmed=true;f.custody.consumers.complete=true;f.save();f.worker.notice(f.group,'metadata');await f.worker.idle();
 assert.notEqual(f.worker.status({job:'experiments'}).proposal.digest,original.digest);
 assert.equal(f.worker.status({job:'experiments'},admitted).proposal.digest,original.digest);
});
