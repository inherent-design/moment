import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,statSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setup,incident} from './helpers.mjs';
import {publishCapture} from '../runtime/captures.mjs';
import {CaptureAssessmentRuntime,readCaptureAssessment} from '../runtime/capture-assessment.mjs';
import {canonical,bytesDigest,digest,DomainError} from '../runtime/json.mjs';
import {replacePrivate} from '../runtime/private-files.mjs';

async function fixture(t,{maximumAssessmentsPerHour=16,watchFiles=false}={}){
  const f=setup(t);mkdirSync(join(f.directory,'runtime'),{mode:0o700});
  const created=f.write('incident.create',{id:randomUUID(),incident});assert.equal(created.ok,true);
  const target={systemId:f.systemId,contextId:f.contextId,incidentId:created.value.ref.id};
  const dir=join(f.directory,'incidents',target.incidentId,'captures');mkdirSync(dir,{recursive:true,mode:0o700});writeFileSync(join(dir,'cache.zip'),'fixture');
  const calls=[],domain=async(method,input)=>{calls.push({method,input});const result=f.call(method,input);if(!result.ok)throw new DomainError(result.error.code,result.error.message,result.error.retry);return result.value;};
  const manifest={formatVersion:1,id:randomUUID(),target,generation:1,run:{id:'completed-run',category:'qualified-inputs',state:'completed',current:false,order:1,pins:[],dependencies:[]},provenance:{dirtyInputDigests:[],tools:[],commands:[],environment:[],outcomes:[],limitations:[]},claims:[],payloads:[{id:'cache',path:'captures/cache.zip',kind:'cache',digest:bytesDigest('fixture'),bytes:7,availability:{kind:'present'},pins:[],dependencies:[],requiredBy:[]}],continuation:{summary:'Retain meaningful history',unresolved:[]},evidence:{sources:[],method:'Owned test fixture',artifactDigests:[]}};
  const publication=await publishCapture(f.directory,{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest},domain);
  const evidence={sources:[publication.record],method:'Retain observed historical meaning; no raw replay guarantee',artifactDigests:[publication.digest]};
  assert.equal(f.write('incident.update',{incidentId:target.incidentId,incident:{...incident,status:'completed'},evidence}).ok,true);
  const policyFile=join(f.directory,'policy.json'),custodyFile=join(f.directory,'custody.json');
  const policy={formatVersion:1,id:randomUUID(),revision:1,enabled:true,effects:[],scope:[target],kinds:['cache'],maximumFiles:1,maximumBytes:7,authority:evidence,retention:[{target,manifestDigest:digest(manifest),payloads:[{id:'cache',guarantee:'meaning',lossAcknowledged:true,limitations:['Original raw staging replay intentionally unavailable if separately admitted.'],evidence}],claims:[]}]};
  const custody={formatVersion:1,id:randomUUID(),revision:1,policyDigest:'',scope:[target],ownerPid:process.pid,participants:['Owned test operator'],confirmed:false,unknownWriters:[],exclusions:[],evidence,consumers:{complete:false,readers:[]}};
  const save=()=>{replacePrivate(policyFile,canonical(policy)+'\n');custody.policyDigest=bytesDigest(readFileSync(policyFile));replacePrivate(custodyFile,canonical(custody)+'\n');};save();
  const configPath=join(f.directory,'runtime/capture-assessment.json'),selection={target,policyFile,custodyFile,payloadIds:['cache'],maximumBytes:8192},config={formatVersion:1,enabled:true,maximumAssessmentsPerHour,selections:[selection]};replacePrivate(configPath,canonical(config)+'\n');
  let at=10000000;const worker=new CaptureAssessmentRuntime(f.directory,domain,{watchFiles,now:()=>at});
  const onCommit=event=>worker.committed(event);f.store.notifications.on('commit',onCommit);
  t.after(async()=>{f.store.notifications.off('commit',onCommit);await worker.close();});
  const report=()=>readCaptureAssessment(f.directory,target),budget=()=>JSON.parse(readFileSync(join(f.directory,'runtime/capture-assessments/budget.json'),'utf8'));
  await worker.idle();return {...f,target,dir,calls,domain,manifest,publication,policy,custody,save,selection,config,configPath,worker,report,budget,setTime:value=>at=value};
}

test('assessment is absent by default and never reads a context or starts a provider',async t=>{
  const f=setup(t);mkdirSync(join(f.directory,'runtime'),{mode:0o700});let calls=0;
  const worker=new CaptureAssessmentRuntime(f.directory,async()=>{calls++;throw Error('Unexpected domain read');},{watchFiles:false});
  await worker.idle();assert.equal(worker.status().state,'disabled');assert.equal(calls,0);await worker.close();
});

test('coalesced holds rest; unrelated committed graph work and disk growth do not reassess',async t=>{
  const f=await fixture(t),before=statSync(join(f.dir,'cache.zip'),{bigint:true});
  assert.equal(f.report().state,'held');assert.equal(f.report().review.items[0].decision,'CaptureRetentionDeferConsumers');assert.equal(f.budget().count,1);
  for(let i=0;i<20;i++)f.worker.enqueue(f.selection);await f.worker.idle();assert.equal(f.budget().count,1);
  const queries=f.calls.length;
  assert.equal(f.write('incident.create',{id:randomUUID(),incident}).ok,true);writeFileSync(join(f.dir,'unrelated.bin'),'unrelated');await f.worker.idle();assert.equal(f.calls.length,queries);
  f.custody.confirmed=true;f.custody.consumers.complete=true;f.save();for(let i=0;i<20;i++)f.worker.enqueue(f.selection);await f.worker.idle();
  assert.equal(f.budget().count,2);assert.equal(f.report().state,'assessed');assert.equal(f.report().review.items[0].decision,'CaptureRetentionCandidateMeaning');
  assert.equal(statSync(join(f.dir,'cache.zip'),{bigint:true}).ino,before.ino);assert.equal(readFileSync(join(f.dir,'cache.zip'),'utf8'),'fixture');
  const revision=f.store.read(f.contextId).context.revision;await f.worker.close();
  const resumed=new CaptureAssessmentRuntime(f.directory,f.domain,{watchFiles:false,now:()=>10000000});await resumed.idle();assert.equal(f.budget().count,2);assert.equal(f.store.read(f.contextId).context.revision,revision);await resumed.close();
});

test('real private-file atomic replacement wakes an opted-in assessment without a timer loop',async t=>{
  const f=await fixture(t,{watchFiles:true});assert.equal(f.report().state,'held');
  f.custody.confirmed=true;f.custody.consumers.complete=true;f.save();
  for(let i=0;i<50&&f.report().state!=='assessed';i++)await new Promise(resolve=>setTimeout(resolve,20));
  await f.worker.idle();assert.equal(f.report().state,'assessed');assert.equal(f.budget().count,2);
  replacePrivate(f.configPath,canonical({...f.config,enabled:false})+'\n');
  for(let i=0;i<50&&f.worker.status().state!=='disabled';i++)await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(f.worker.status().state,'disabled');f.custody.confirmed=false;f.save();await new Promise(resolve=>setTimeout(resolve,40));assert.equal(f.budget().count,2);
});

test('relevant support withdrawal wakes current refusal; restored evidence is not assumed',async t=>{
  const f=await fixture(t),snapshot=f.store.read(f.contextId),support=snapshot.assertions.find(item=>item.assertion.value.record.id===f.publication.record.id);
  const result=f.write('graph.transact',{changes:[{kind:'assertion.withdraw',assertionId:support.assertion.ref.id,reason:'Owned fixture withdrawal'}]});
  assert.equal(result.ok,true,JSON.stringify(result));await f.worker.idle();assert.equal(f.budget().count,2);assert.equal(f.report().state,'unavailable');assert.equal(f.report().error.code,'NOT_FOUND');
});

test('budget survives restart and rests on exhaustion; backward time cannot reset it',async t=>{
  const f=await fixture(t,{maximumAssessmentsPerHour:1});f.custody.confirmed=true;f.custody.consumers.complete=true;f.save();f.worker.enqueue(f.selection);await f.worker.idle();
  assert.equal(f.report().state,'budget');assert.equal(f.budget().count,1);
  f.setTime(1);f.worker.enqueue(f.selection);await f.worker.idle();assert.equal(f.report().state,'budget');assert.equal(f.budget().count,1);
  f.setTime(13600000);f.worker.enqueue(f.selection);await f.worker.idle();assert.equal(f.report().state,'assessed');assert.equal(f.budget().count,1);
});

test('invalid configuration disables only the observer and preserves the last report',async t=>{
  const f=await fixture(t),before=canonical(f.report());replacePrivate(f.configPath,canonical({...f.config,selections:Array.from({length:9},()=>f.selection)})+'\n');
  f.worker.reload();await f.worker.idle();assert.equal(f.worker.status().state,'unavailable');assert.equal(canonical(f.report()),before);assert.equal(f.call('context.get',{contextId:f.contextId}).ok,true);
});

test('disabling enrollment during an observation suppresses late assessment publication',async t=>{
  const f=await fixture(t),before=canonical(f.report());let release,entered;
  const blocked=new Promise(resolve=>entered=resolve),resume=new Promise(resolve=>release=resolve);let once=false;
  f.worker.domain=async(method,input)=>{if(method==='context.get'&&!once){once=true;entered();await resume;}return f.domain(method,input);};
  f.custody.confirmed=true;f.save();f.worker.enqueue(f.selection);await blocked;
  replacePrivate(f.configPath,canonical({...f.config,enabled:false})+'\n');f.worker.reload();release();await f.worker.idle();
  assert.equal(canonical(f.report()),before);assert.equal(f.budget().count,1);assert.equal(f.worker.status().state,'disabled');
});

test('an in-flight failure after disable retains pending observation without publishing a late verdict',async t=>{
  const f=await fixture(t);let release,entered,count=0;
  const blocked=new Promise(resolve=>entered=resolve),resume=new Promise(resolve=>release=resolve);
  f.worker.domain=async(method,input)=>{if(method==='context.get'&&++count===2){entered();await resume;throw new DomainError('REVISION_CONFLICT','Owned in-flight failure');}return f.domain(method,input);};
  f.custody.confirmed=true;f.save();f.worker.enqueue(f.selection);await blocked;
  assert.equal(f.report().state,'pending');replacePrivate(f.configPath,canonical({...f.config,enabled:false})+'\n');f.worker.reload();release();await f.worker.idle();
  assert.equal(f.report().state,'pending');assert.equal(f.report().review,undefined);
});
