import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {housekeepingFixture} from './housekeeping-fixture.mjs';
import {HousekeepingLedger} from '../runtime/housekeeping-ledger.mjs';
import {acquireHousekeeping,releaseHousekeeping,capacityObservation,artifactGroup} from '../runtime/housekeeping-coordination.mjs';

async function fixture(t){const f=await housekeepingFixture(t),ledger=new HousekeepingLedger(join(f.directory,'coordination/ledger.sqlite'),f.systemId);t.after(()=>ledger.close());return {...f,ledger,input(fields){return {expectedRevision:ledger.revision(),idempotencyKey:randomUUID(),...fields};},acquire(input){return acquireHousekeeping(f.directory,f.systemId,ledger,input,f.domain);}};}

test('native capture observations bind exact multi-artifact reservations and stale mixed release is atomic',async t=>{
 const f=await fixture(t),request=f.input({kind:'artifacts',target:f.target,manifestDigest:f.capture.digest,payloadIds:['input','report'],mode:'read',holder:'fresh consumer'}),held=await f.acquire(request);
 assert.equal(held.leases.length,2);assert.deepEqual(await f.acquire(request),held);
 assert.equal(held.leases[0].group,artifactGroup(f.target,'input'));
 await assert.rejects(f.acquire(f.input({...request,expectedRevision:f.ledger.revision(),idempotencyKey:randomUUID(),payloadIds:['input'],mode:'write'})),error=>error.code==='CAPABILITY_UNAVAILABLE');
 assert.throws(()=>releaseHousekeeping(f.ledger,f.input({kind:'artifacts',leases:[held.leases[0],{...held.leases[1],token:'stale'}]})),error=>error.code==='LEASE_STALE');assert.equal(f.ledger.status().holders.length,2);
 releaseHousekeeping(f.ledger,f.input({kind:'artifacts',leases:held.leases}));assert.equal(f.ledger.status().holders.length,0);
});

test('a blocked member rolls back the whole acquisition and unrelated artifacts still progress during a retiring fence',async t=>{
 const f=await fixture(t),base={kind:'artifacts',target:f.target,manifestDigest:f.capture.digest,holder:'consumer',mode:'read'},held=await f.acquire(f.input({...base,payloadIds:['input']}));
 const group=f.ledger.group(held.leases[0].group);f.ledger.begin(f.input({operationDigest:'native-owned-plan',groups:[{group:group.id,basis:group.basis}]}));
 await assert.rejects(f.acquire(f.input({...base,payloadIds:['report','input']})),error=>error.code==='CAPABILITY_UNAVAILABLE');assert.equal(f.ledger.status().holders.length,1);
 const report=await f.acquire(f.input({...base,payloadIds:['report']}));assert.equal(report.leases.length,1);
 releaseHousekeeping(f.ledger,f.input({kind:'artifacts',leases:held.leases}));assert.equal(f.ledger.readOperation('native-owned-plan').ready,true);
});

test('capacity uses native volume/free observations, exact retry and separate recovery reserve without accepting caller free-space claims',async t=>{
 const f=await fixture(t),observed=capacityObservation(f.directory);assert.equal(typeof observed.volume,'string');assert.ok(observed.availableBytes>=0);
 const input=f.input({kind:'capacity',holder:'owned reader',bytes:1,recoveryBytes:0}),reservation=await f.acquire(input);assert.equal(reservation.reservation.volume,observed.volume);assert.ok(reservation.observation.availableBytes>=0);assert.deepEqual(await f.acquire(input),reservation);
 await assert.rejects(f.acquire(f.input({kind:'capacity',holder:'too large',bytes:Number.MAX_SAFE_INTEGER,recoveryBytes:1})),error=>error.code==='LIMIT_EXCEEDED');
 releaseHousekeeping(f.ledger,f.input({kind:'capacity',reservation:reservation.reservation}));assert.equal(f.ledger.status().reservations.length,0);
});

test('unregistered or inaccessible artifacts cannot obtain a reservation through a native owner fallback',async t=>{
 const f=await fixture(t),base={kind:'artifacts',target:f.target,manifestDigest:f.capture.digest,holder:'consumer',mode:'read'};
 await assert.rejects(f.acquire(f.input({...base,payloadIds:['not-declared']})),error=>error.code==='NOT_FOUND');assert.equal(f.ledger.status().holders.length,0);
 await assert.rejects(acquireHousekeeping(f.directory,f.systemId,f.ledger,f.input({...base,payloadIds:['input']}),async()=>{throw Object.assign(new Error('Denied'),{code:'FORBIDDEN'});}),error=>error.code==='FORBIDDEN');assert.equal(f.ledger.status().holders.length,0);
});

test('lost acquisition responses remain recoverable across unrelated receipt pressure until their exact handles release',async t=>{
 const f=await fixture(t),capacity=f.input({kind:'capacity',holder:'producer',bytes:1024,recoveryBytes:0}),first=await f.acquire(capacity),artifacts=f.input({kind:'artifacts',target:f.target,manifestDigest:f.capture.digest,payloadIds:['input'],mode:'read',holder:'producer'}),second=await f.acquire(artifacts);
 for(let i=0;i<100;i++)f.ledger.define(f.input({group:'unrelated',basis:'v'+i}));
 assert.deepEqual(await f.acquire(capacity),first);assert.deepEqual(await f.acquire(artifacts),second);assert.equal(f.ledger.status().holders.length,1);assert.equal(f.ledger.status().reservations.length,1);
 releaseHousekeeping(f.ledger,f.input({kind:'artifacts',leases:second.leases}));releaseHousekeeping(f.ledger,f.input({kind:'capacity',reservation:first.reservation}));
 for(let i=0;i<70;i++)f.ledger.define(f.input({group:'unrelated',basis:'after'+i}));
 await assert.rejects(f.acquire(capacity),error=>error.code==='REVISION_CONFLICT');await assert.rejects(f.acquire(artifacts),error=>error.code==='REVISION_CONFLICT');
});
