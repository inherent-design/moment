import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,existsSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {housekeepingExecutionFixture as fixture} from './housekeeping-fixture.mjs';
import {HousekeepingEffects} from '../runtime/housekeeping-effects.mjs';
import {verifyHousekeeping} from '../runtime/housekeeping-verifier.mjs';
import {publishHousekeeping,readHousekeeping} from '../runtime/housekeeping-records.mjs';
import {captureRead} from '../runtime/captures.mjs';
import {nativeCapture} from '../runtime/capture-maintenance.mjs';
import {DomainError} from '../runtime/json.mjs';

const native={skip:process.platform!=='darwin'};

test('prepared native retirement preserves actual producer reports/source/latest2 and publishes an additive useful resumption',native,async t=>{
 const f=await fixture(t),beforeParent=f.call('incident.get',{contextId:f.contextId,incidentId:f.parent.ref.id}).value,oldReport=readFileSync(join(f.root,'incidents',f.target.incidentId,'captures/report.json')),sourceBefore=statSync(join(f.dir,'input.jar'),{bigint:true});
 const result=await f.effects.execute(f.input);assert.equal(result.state,'complete',JSON.stringify(result));assert.equal(result.nativeReceipt.logicalPathsRemoved,2);assert.ok(result.nativeReceipt.logicalBytesRemoved>65539);
 const current=await captureRead(f.root,{target:f.target,maximumBytes:65536},f.domain),capsule=await readHousekeeping(f.root,{target:f.target},f.domain);
 assert.equal(current.manifestDigest,capsule.experiment.manifestDigest);assert.equal(current.payloads.find(row=>row.id==='scratch').declared.kind,'intentionally-retired');assert.match(capsule.experiment.resumption.outcome,/mismatch/);assert.match(capsule.experiment.resumption.limitations.at(-1),/intentionally retired/);
 assert.deepEqual(readFileSync(join(f.root,'incidents',f.target.incidentId,'captures/report.json')),oldReport);assert.equal(existsSync(join(f.root,'incidents',f.target.incidentId,'captures/working.bin')),false);
 for(const child of f.children.slice(1))assert.equal(statSync(join(f.root,'incidents',child.target.incidentId,'captures/working.bin')).size,65539);
 assert.equal(statSync(join(f.dir,'input.jar'),{bigint:true}).ino,sourceBefore.ino);assert.deepEqual(f.call('incident.get',{contextId:f.contextId,incidentId:f.parent.ref.id}).value,beforeParent);
 const resumed=await verifyHousekeeping(f.root,{...f.producerInput(4),expectedDigest:JSON.parse(oldReport).actualDigest},f.domain,f.preparation);assert.equal(resumed.matched,true);
 const replay=await f.effects.execute(f.input);assert.equal(replay.replayed,true);assert.equal(f.preparation.ledger.status().holders.length,0);assert.equal(f.preparation.ledger.status().reservations.length,0);assert.equal(f.preparation.ledger.status().operations.length,0);
});

test('retiring fence drains selected cooperative readers while unrelated witness reads continue',native,async t=>{
 const f=await fixture(t),ledger=f.preparation.ledger,held=await f.preparation.acquire({kind:'artifacts',target:f.target,manifestDigest:f.children[0].capture.digest,payloadIds:['scratch'],mode:'read',holder:'existing-reader',expectedRevision:ledger.revision(),idempotencyKey:randomUUID()});
 const waiting=await f.effects.execute(f.input);assert.equal(waiting.state,'waiting');assert.equal(waiting.waiting[0].holder,'existing-reader');assert.ok(existsSync(join(f.root,'incidents',f.target.incidentId,'captures/working.bin')));
 await assert.rejects(f.preparation.acquire({kind:'artifacts',target:f.target,manifestDigest:f.children[0].capture.digest,payloadIds:['scratch'],mode:'read',holder:'late-reader',expectedRevision:ledger.revision(),idempotencyKey:randomUUID()}),error=>error.code==='CAPABILITY_UNAVAILABLE');
 const witness=await f.preparation.acquire({kind:'artifacts',target:f.target,manifestDigest:f.children[0].capture.digest,payloadIds:['report'],mode:'read',holder:'unrelated-witness-reader',expectedRevision:ledger.revision(),idempotencyKey:randomUUID()});
 f.preparation.release({kind:'artifacts',leases:held.leases,expectedRevision:ledger.revision(),idempotencyKey:randomUUID()});const completed=await f.effects.execute(f.input);assert.equal(completed.state,'complete');assert.ok(ledger.status().holders.some(row=>row.id===witness.leases[0].id));
 f.preparation.release({kind:'artifacts',leases:witness.leases,expectedRevision:ledger.revision(),idempotencyKey:randomUUID()});
});

test('an actual native result lost before controller acknowledgment reconciles the unchanged operation',native,async t=>{
 const f=await fixture(t);let lost=false;
 const backend=async(operation,args,options)=>{const value=await nativeCapture(operation,args,options);if(operation==='lifecycle-one'&&!lost){lost=true;throw new DomainError('OUTCOME_UNKNOWN','Actual native completion acknowledgment lost','reconcile');}return value;};
 const effects=new HousekeepingEffects(f.root,f.preparation,f.domain,{backend});await assert.rejects(effects.execute(f.input),error=>error.code==='OUTCOME_UNKNOWN');assert.ok(f.preparation.ledger.status().operations.some(row=>row.phase==='unknown'));assert.ok(f.preparation.ledger.status().reservations.length);
 const recovered=await f.effects.execute(f.input);assert.equal(recovered.state,'complete');assert.equal(recovered.nativeReceipt.logicalPathsRemoved,2);assert.equal(f.preparation.ledger.status().operations.length,0);
});

test('changed preservation authority refuses retirement and retains exact recovery custody',native,async t=>{
 const f=await fixture(t);let revoked=false;
 const backend=async(operation,args,options)=>nativeCapture(operation,args,{...options,...(operation==='lifecycle-one'?{authorize:async message=>{await options.authorize(message);if(!revoked){revoked=true;f.custody.confirmed=false;f.save();}}}:{})});
 const effects=new HousekeepingEffects(f.root,f.preparation,f.domain,{backend});await assert.rejects(effects.execute(f.input),error=>['REVISION_CONFLICT','CAPABILITY_UNAVAILABLE','FORBIDDEN','OUTCOME_UNKNOWN'].includes(error.code));
 const operation=f.preparation.ledger.status().operations[0];assert.equal(operation.phase,'unknown');assert.ok(f.preparation.ledger.status().reservations.length);assert.ok(existsSync(join(f.root,'incidents',f.target.incidentId,'captures/report.json')));
 assert.throws(()=>effects.cancel(f.input),error=>error.code==='OUTCOME_UNKNOWN');
 await assert.rejects(f.effects.execute(f.input),error=>['REVISION_CONFLICT','FORBIDDEN','CAPABILITY_UNAVAILABLE','OUTCOME_UNKNOWN'].includes(error.code));assert.equal(f.preparation.ledger.status().operations[0].phase,'unknown');
});

test('foreground priority can cancel only prepared maintenance without expiring its existing reader',native,async t=>{
 const f=await fixture(t),ledger=f.preparation.ledger,held=await f.preparation.acquire({kind:'artifacts',target:f.target,manifestDigest:f.children[0].capture.digest,payloadIds:['scratch'],mode:'read',holder:'long-reader',expectedRevision:ledger.revision(),idempotencyKey:randomUUID()});
 assert.equal((await f.effects.execute(f.input)).state,'waiting');const cancelled=f.effects.cancel(f.input);assert.equal(cancelled.state,'cancelled');assert.equal(ledger.status().operations.length,0);assert.ok(ledger.status().groups.every(group=>group.retiring===null));assert.equal(ledger.status().reservations.length,0);assert.ok(ledger.status().holders.some(row=>row.id===held.leases[0].id));assert.ok(existsSync(join(f.root,'incidents',f.target.incidentId,'captures/working.bin')));
 assert.equal((await f.effects.execute(f.input)).state,'cancelled');
});

test('a newly admitted required use at a reader-drain boundary keeps the environment and yields without loss',native,async t=>{
 const f=await fixture(t),ledger=f.preparation.ledger,held=await f.preparation.acquire({kind:'artifacts',target:f.target,manifestDigest:f.children[0].capture.digest,payloadIds:['scratch'],mode:'read',holder:'current-reader',expectedRevision:ledger.revision(),idempotencyKey:randomUUID()});
 assert.equal((await f.effects.execute(f.input)).state,'waiting');
 const current=await readHousekeeping(f.root,{target:{systemId:f.systemId,contextId:f.contextId,incidentId:f.experiment.target.incidentId},maximumBytes:65536},f.domain),changed=structuredClone(current.experiment);changed.resumption.dependencies.push({target:f.target,payloadId:'scratch',use:'pin'});
 await publishHousekeeping(f.root,{id:randomUUID(),contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),experiment:changed},f.domain);
 f.preparation.release({kind:'artifacts',leases:held.leases,expectedRevision:ledger.revision(),idempotencyKey:randomUUID()});await assert.rejects(f.effects.execute(f.input),error=>error.code==='FORBIDDEN');assert.ok(existsSync(join(f.root,'incidents',f.target.incidentId,'captures/working.bin')));assert.equal(ledger.status().operations[0].phase,'prepared');assert.equal(f.effects.cancel(f.input).state,'cancelled');
});

test('a stored closure label cannot hide a currently live recorded PID during pending recovery',native,async t=>{
 const f=await fixture(t),ledger=f.preparation.ledger,held=await f.preparation.acquire({kind:'artifacts',target:f.target,manifestDigest:f.children[0].capture.digest,payloadIds:['scratch'],mode:'read',holder:'existing-reader',expectedRevision:ledger.revision(),idempotencyKey:randomUUID()});assert.equal((await f.effects.execute(f.input)).state,'waiting');
 const path=join(f.root,'runtime/housekeeping','effect-'+f.input.id+'.json'),journal=JSON.parse(readFileSync(path));assert.ok(journal.children.length);journal.children[0]={...journal.children[0],pid:process.pid,state:'closed',code:0,signal:null};const bytes=JSON.stringify(journal);writeFileSync(path,bytes);
 await assert.rejects(f.effects.execute(f.input),error=>error.code==='CAPABILITY_UNAVAILABLE');assert.equal(readFileSync(path,'utf8'),bytes);assert.ok(ledger.status().holders.some(row=>row.id===held.leases[0].id));assert.ok(existsSync(join(f.root,'incidents',f.target.incidentId,'captures/working.bin')));
});
