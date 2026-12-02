import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {existsSync,readFileSync,statSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {housekeepingFixture} from './housekeeping-fixture.mjs';
import {HousekeepingRuntime} from '../runtime/housekeeping-runtime.mjs';
import {verifyHousekeeping} from '../runtime/housekeeping-verifier.mjs';
import {readHousekeeping} from '../runtime/housekeeping-records.mjs';
import {captureRead} from '../runtime/captures.mjs';
import {DomainError} from '../runtime/json.mjs';

async function fixture(t){const f=await housekeepingFixture(t),coordinator=new HousekeepingRuntime(f.directory,f.systemId,f.domain,{watchFiles:false});t.after(()=>coordinator.close());return {...f,coordinator,input(changes={}){return {id:randomUUID(),contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),parent:{systemId:f.systemId,contextId:f.contextId,incidentId:f.parent.ref.id},sharedInput:{target:f.target,payloadId:'input'},expectedDigest:f.experiment.resumption.inputs[0].identity,category:'owned-input-verification',order:1,question:'Does the admitted shared input match the selected expectation?',nextAction:'Inspect the original report and run the next expectation control.',maximumInputBytes:1048576,maximumOutputBytes:2097152,recoveryBytes:0,...changes};}};}

test('the real producer declares roles before materialization, references shared bytes and seals an honest original negative',async t=>{
 const f=await fixture(t),input=f.input({expectedDigest:'sha256:'+'0'.repeat(64)}),parent=f.call('incident.get',{contextId:f.contextId,incidentId:f.parent.ref.id}).value,sourceBefore=statSync(join(f.dir,'input.jar'),{bigint:true});let allocated=false;
 const domain=async(method,args)=>{const value=await f.domain(method,args);if(!allocated&&method==='incident.update'&&args.incidentId===input.id&&args.incident.status==='open'){allocated=true;assert.equal(existsSync(join(f.directory,'incidents',input.id,'captures/environment.json')),false);}return value;};
 const result=await verifyHousekeeping(f.directory,input,domain,f.coordinator);assert.equal(allocated,true);assert.equal(result.matched,false);assert.equal(result.inputBytesRead,7);
 const capsule=await readHousekeeping(f.directory,{target:result.target},f.domain),current=await captureRead(f.directory,{target:result.target,maximumBytes:65536},f.domain);
 assert.equal(capsule.experiment.artifacts.find(row=>row.id==='environment').role,'environment');assert.match(capsule.experiment.resumption.outcome,/mismatch/);assert.equal(current.manifest.run.state,'completed');
 const report=JSON.parse(readFileSync(join(f.directory,'incidents',input.id,'captures/report.json')));assert.equal(report.matched,false);assert.equal(report.expectedDigest,input.expectedDigest);assert.equal(report.actualDigest,result.actualDigest);
 assert.equal(readFileSync(join(f.directory,'incidents',input.id,'captures/environment.json')).includes(Buffer.from('fixture')),false);assert.ok(current.manifest.payloads.every(row=>row.bytes<4096));
 assert.deepEqual(f.call('incident.get',{contextId:f.contextId,incidentId:f.parent.ref.id}).value,parent);assert.equal(statSync(join(f.dir,'input.jar'),{bigint:true}).ino,sourceBefore.ino);
 assert.equal(f.coordinator.ledger.status().holders.length,0);assert.equal(f.coordinator.ledger.status().reservations.length,0);
 const replay=await verifyHousekeeping(f.directory,input,f.domain,f.coordinator);assert.equal(replay.replayed,true);assert.equal(replay.package.record.id,result.package.record.id);
});

test('lost native capture acknowledgment resumes the exact producer rather than creating another child or changing the parent',async t=>{
 const f=await fixture(t),input=f.input();let lost=false;
 const uncertain=async(method,args)=>{const value=await f.domain(method,args);if(!lost&&method==='graph.transact'){lost=true;throw new DomainError('OUTCOME_UNKNOWN','Owned lost acknowledgment','reconcile');}return value;};
 await assert.rejects(verifyHousekeeping(f.directory,input,uncertain,f.coordinator),error=>error.code==='OUTCOME_UNKNOWN');
 assert.ok(f.coordinator.ledger.status().reservations.length>0);
 const result=await verifyHousekeeping(f.directory,input,f.domain,f.coordinator);assert.equal(result.matched,true);assert.equal(result.target.incidentId,input.id);assert.equal(f.coordinator.ledger.status().holders.length,0);assert.equal(f.coordinator.ledger.status().reservations.length,0);
});

test('capacity refusal creates no child or leaked reservation and never substitutes cleanup for the selected task',async t=>{
 const f=await fixture(t),input=f.input({recoveryBytes:Number.MAX_SAFE_INTEGER});await assert.rejects(verifyHousekeeping(f.directory,input,f.domain,f.coordinator),error=>error.code==='LIMIT_EXCEEDED');
 assert.equal(f.call('incident.get',{contextId:f.contextId,incidentId:input.id}).ok,false);assert.equal(existsSync(join(f.directory,'incidents',input.id)),false);assert.equal(f.coordinator.ledger.status().reservations.length,0);
});

for(const code of ['FORBIDDEN','CAPABILITY_UNAVAILABLE'])test('known '+code+' source-admission refusal before child creation releases prospective capacity',async t=>{
 const f=await fixture(t),input=f.input(),acquire=f.coordinator.acquire.bind(f.coordinator);f.coordinator.acquire=async request=>{if(request.kind==='artifacts')throw new DomainError(code,'Source use is denied or busy','never');return acquire(request);};
 await assert.rejects(verifyHousekeeping(f.directory,input,f.domain,f.coordinator),error=>error.code===code);
 assert.equal(f.coordinator.ledger.status().reservations.length,0);assert.equal(f.call('incident.get',{contextId:f.contextId,incidentId:input.id}).ok,false);
});

for(const lostAt of [1,3])test('lost settlement acknowledgment at step '+lostAt+' recovers after old settled receipts are collected',async t=>{
 const f=await fixture(t),input=f.input(),ledger=f.coordinator.ensureLedger(),settle=ledger.settleAcquisition.bind(ledger);let calls=0;
 ledger.settleAcquisition=request=>{const value=settle(request);if(++calls===lostAt)throw new DomainError('OUTCOME_UNKNOWN','Settlement acknowledgment lost','reconcile');return value;};
 await assert.rejects(verifyHousekeeping(f.directory,input,f.domain,f.coordinator),error=>error.code==='OUTCOME_UNKNOWN');
 for(let i=0;i<100;i++)ledger.define({expectedRevision:ledger.revision(),idempotencyKey:'unrelated:'+i,group:'unrelated',basis:'unchanged'});
 ledger.settleAcquisition=settle;const result=await verifyHousekeeping(f.directory,input,f.domain,f.coordinator);
 assert.equal(result.replayed,true);assert.equal(result.matched,true);assert.equal(ledger.status().holders.length,0);assert.equal(ledger.status().reservations.length,0);
 const journal=JSON.parse(readFileSync(join(f.directory,'runtime/housekeeping','verification-'+input.id+'.json')));
 assert.equal(journal.settlement.writer.observation,'exact-handles-absent');assert.equal(journal.settlement.capacity.observation,lostAt===3?'exact-handles-absent':'admitted-handles-released');
});

test('recovery cannot release another task capacity through a modified producer journal',async t=>{
 const f=await fixture(t),input=f.input(),ledger=f.coordinator.ensureLedger(),settle=ledger.settleAcquisition.bind(ledger);let lost=true;
 ledger.settleAcquisition=request=>{if(lost){lost=false;throw new DomainError('OUTCOME_UNKNOWN','Before settlement','reconcile');}return settle(request);};
 await assert.rejects(verifyHousekeeping(f.directory,input,f.domain,f.coordinator),error=>error.code==='OUTCOME_UNKNOWN');
 const other=await f.coordinator.acquire({kind:'capacity',holder:'another-task',bytes:1,recoveryBytes:0,expectedRevision:ledger.revision(),idempotencyKey:'other-task'}),path=join(f.directory,'runtime/housekeeping','verification-'+input.id+'.json'),journal=JSON.parse(readFileSync(path));
 journal.steps.capacity.result.reservation=other.reservation;writeFileSync(path,JSON.stringify(journal));
 await assert.rejects(verifyHousekeeping(f.directory,input,f.domain,f.coordinator),error=>error.code==='IDENTITY_CONFLICT');
 assert.ok(ledger.status().reservations.some(row=>row.id===other.reservation.id));assert.ok(ledger.status().reservations.some(row=>row.holder==='verification:'+input.id));
});

test('the actual producer registers scratch before writing and retains a small truthful roundtrip witness',async t=>{
 const f=await fixture(t),input=f.input({scratchBytes:1048579}),path=join(f.directory,'incidents',input.id,'captures/working.bin');let registered=false;
 const domain=async(method,args)=>{const value=await f.domain(method,args);if(!registered&&method==='incident.update'&&args.incidentId===input.id&&args.incident.status==='open'){registered=true;assert.equal(existsSync(path),false);}return value;};
 const result=await verifyHousekeeping(f.directory,input,domain,f.coordinator),current=await captureRead(f.directory,{target:result.target,maximumBytes:65536},f.domain),report=JSON.parse(readFileSync(join(f.directory,'incidents',input.id,'captures/report.json'))),capsule=await readHousekeeping(f.directory,{target:result.target},f.domain);
 assert.equal(registered,true);assert.equal(statSync(path).size,input.scratchBytes);assert.equal(result.scratch.bytes,input.scratchBytes);assert.deepEqual(report.scratch,result.scratch);assert.ok(statSync(join(f.directory,'incidents',input.id,'captures/report.json')).size<4096);
 assert.equal(current.manifest.payloads.find(row=>row.id==='scratch').digest,result.scratch.digest);assert.equal(capsule.experiment.artifacts.find(row=>row.id==='scratch').role,'environment');assert.equal(current.manifest.claims[0].payloadIds.includes('scratch'),false);
 const replay=await verifyHousekeeping(f.directory,input,f.domain,f.coordinator);assert.equal(replay.replayed,true);assert.deepEqual(replay.scratch,result.scratch);
});

test('scratch bytes cannot exceed the original output forecast before any experiment starts',async t=>{
 const f=await fixture(t),input=f.input({scratchBytes:1048576,maximumOutputBytes:1048576});await assert.rejects(verifyHousekeeping(f.directory,input,f.domain,f.coordinator),error=>error.code==='LIMIT_EXCEEDED');assert.equal(f.call('incident.get',{contextId:f.contextId,incidentId:input.id}).ok,false);
});

test('closing the runtime waits for tracked foreground yield and a fresh runtime resumes its exact original request',async t=>{
 const f=await fixture(t),input=f.input({scratchBytes:1048576});let reached,release,blocked=false;
 const reachedNative=new Promise(resolve=>{reached=resolve;}),gate=new Promise(resolve=>{release=resolve;}),domain=async(method,args)=>{const value=await f.domain(method,args);if(method==='graph.transact'&&!blocked){blocked=true;reached();await gate;}return value;};
 const work=f.coordinator.runProducer(()=>verifyHousekeeping(f.directory,input,domain,f.coordinator));await reachedNative;assert.equal(f.coordinator.foreground.size,1);
 const closing=f.coordinator.close();release();await assert.rejects(work,error=>error.code==='CAPABILITY_UNAVAILABLE'&&error.retry==='reconcile'&&error.details.journalPath.endsWith(input.id+'.json'));await closing;assert.equal(f.coordinator.foreground.size,0);
 const next=new HousekeepingRuntime(f.directory,f.systemId,f.domain,{watchFiles:false});t.after(()=>next.close());assert.ok(next.ensureLedger().status().reservations.length);
 const resumed=await next.runProducer(()=>verifyHousekeeping(f.directory,input,f.domain,next));assert.equal(resumed.matched,true);assert.equal(resumed.target.incidentId,input.id);assert.equal(next.ledger.status().holders.length,0);assert.equal(next.ledger.status().reservations.length,0);
});
