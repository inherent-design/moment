import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {HousekeepingLedger} from '../runtime/housekeeping-ledger.mjs';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';

function fixture(t,options){
 const dir=mkdtempSync(join(tmpdir(),'moment-hk-ledger-')),file=join(dir,'ledger.sqlite'),system=randomUUID(),ledger=new HousekeepingLedger(file,system,options),opened=[ledger];
 t.after(()=>{for(const db of opened)db.close();rmSync(dir,{recursive:true,force:true});});
 return {ledger,file,system,open(){const db=new HousekeepingLedger(file,system,options);opened.push(db);return db;},call(method,input={},db=ledger){return db[method]({expectedRevision:db.revision(),idempotencyKey:randomUUID(),...input});}};
}

test('old readers drain while new readers are excluded; unrelated artifact work continues',t=>{
 const f=fixture(t),db=f.ledger;
 f.call('define',{group:'old',basis:'v1'});f.call('define',{group:'new',basis:'v1'});
 const first=f.call('acquire',{group:'old',basis:'v1',mode:'read',holder:'foreground'}).lease;
 const operation=f.call('begin',{operationDigest:'plan1',groups:[{group:'old',basis:'v1'}]});
 assert.equal(operation.ready,false);assert.equal(operation.waiting[0].holder,'foreground');
 assert.throws(()=>f.call('acquire',{group:'old',basis:'v1',mode:'read',holder:'late reader'}),error=>error.code==='CAPABILITY_UNAVAILABLE');
 const newer=f.call('acquire',{group:'new',basis:'v1',mode:'write',holder:'new foreground'}).lease;
 assert.throws(()=>f.call('enter',{operationDigest:'plan1'}),error=>error.code==='CAPABILITY_UNAVAILABLE');
 f.call('release',{lease:first});assert.equal(db.readOperation('plan1').ready,true);
 f.call('enter',{operationDigest:'plan1'});
 assert.throws(()=>f.call('cancel',{operationDigest:'plan1'}),error=>error.code==='OUTCOME_UNKNOWN');
 f.call('recordOutcome',{operationDigest:'plan1',outcome:'complete',receiptDigest:'verified-native-receipt'});
 assert.equal(db.group('old').retiring,null);assert.equal(db.status().holders.length,1);
 f.call('release',{lease:newer});
});

test('two connections serialize acquisition and preserve exact retries across unrelated writes',t=>{
 const f=fixture(t),other=f.open();f.call('define',{group:'a',basis:'v1'});
 const request={group:'a',basis:'v1',mode:'write',holder:'producer',expectedRevision:f.ledger.revision(),idempotencyKey:randomUUID()};
 const held=f.ledger.acquire(request);
 assert.throws(()=>f.call('acquire',{group:'a',basis:'v1',mode:'read',holder:'other'},other),error=>error.code==='CAPABILITY_UNAVAILABLE');
 f.call('define',{group:'b',basis:'v2'},other);
 assert.deepEqual(other.acquire(request),held);
 assert.throws(()=>other.acquire({...request,holder:'different'}),error=>error.code==='IDEMPOTENCY_CONFLICT');
 f.call('release',{lease:held.lease},other);
});

test('unknown native outcomes and crashed-holder reservations survive reopening without timeout eviction',t=>{
 const f=fixture(t);f.call('define',{group:'a',basis:'v1'});
 const lease=f.call('acquire',{group:'a',basis:'v1',mode:'read',holder:'crashed producer'}).lease;
 const other=f.open();assert.equal(other.status().holders.length,1);
 assert.throws(()=>f.call('release',{lease:{...lease,token:'wrong'}},other),error=>error.code==='LEASE_STALE');
 f.call('release',{lease},other);f.call('begin',{operationDigest:'p',groups:[{group:'a',basis:'v1'}]},other);f.call('enter',{operationDigest:'p'},other);
 f.call('recordOutcome',{operationDigest:'p',outcome:'unknown',receiptDigest:'actual-unknown'},other);
 assert.equal(f.ledger.readOperation('p').phase,'unknown');assert.equal(f.ledger.group('a').retiring,'p');
 assert.throws(()=>f.call('define',{group:'a',basis:'v2'}),error=>error.code==='REVISION_CONFLICT');
});

test('capacity accounts for other admitted work and rejects stale releases',t=>{
 const f=fixture(t);const a=f.call('reserve',{volume:'volume1',bytes:60,availableBytes:100,recoveryBytes:20,holder:'foreground'}).reservation;
 assert.throws(()=>f.call('reserve',{volume:'volume1',bytes:21,availableBytes:100,recoveryBytes:20,holder:'maintenance'}),error=>error.code==='LIMIT_EXCEEDED');
 const b=f.call('reserve',{volume:'volume2',bytes:80,availableBytes:100,recoveryBytes:20,holder:'other volume'}).reservation;
 assert.throws(()=>f.call('releaseCapacity',{reservation:{...a,token:'stale'}}),error=>error.code==='LEASE_STALE');
 f.call('releaseCapacity',{reservation:a});f.call('releaseCapacity',{reservation:b});assert.deepEqual(f.ledger.status().reservations,[]);
});

test('recent retry collection preserves live acquisition receipts and cannot replay a collected released mutation',t=>{
 const f=fixture(t,{maximumReceipts:2});f.call('define',{group:'a',basis:'v1'});
 const request={group:'a',basis:'v1',mode:'read',holder:'consumer',expectedRevision:f.ledger.revision(),idempotencyKey:randomUUID()},held=f.ledger.acquire(request);
 f.call('define',{group:'b',basis:'v1'});f.call('define',{group:'c',basis:'v1'});
 assert.equal(f.ledger.status().receiptCount,3);assert.equal(f.ledger.status().holders.length,1);assert.deepEqual(f.ledger.acquire(request),held);
 f.call('release',{lease:held.lease});f.call('define',{group:'b',basis:'v2'});f.call('define',{group:'c',basis:'v2'});
 assert.equal(f.ledger.status().receiptCount,2);assert.throws(()=>f.ledger.acquire(request),error=>error.code==='REVISION_CONFLICT');
});

test('cancel before effects releases only its exact groups; new generations fence old holders',t=>{
 const f=fixture(t);const old=f.call('define',{group:'a',basis:'v1'}).group;
 f.call('begin',{operationDigest:'p',groups:[{group:'a',basis:'v1'}]});f.call('cancel',{operationDigest:'p'});
 const changed=f.call('define',{group:'a',basis:'v2'}).group;assert.ok(changed.fence>old.fence);
 assert.throws(()=>f.call('acquire',{group:'a',basis:'v1',mode:'read',holder:'stale'}),error=>error.code==='REVISION_CONFLICT');
});

test('independent worker connections cannot both acquire the same write group',async t=>{
 const f=fixture(t);f.call('define',{group:'a',basis:'v1'});
 const module=new URL('../runtime/housekeeping-ledger.mjs',import.meta.url).href;
 const script=`const {parentPort,workerData}=require('node:worker_threads');
 (async()=>{const {HousekeepingLedger}=await import(workerData.module);const {randomUUID}=await import('node:crypto');
 const db=new HousekeepingLedger(workerData.file,workerData.system);const revision=db.revision();parentPort.postMessage('ready');
 parentPort.once('message',()=>{let outcome;
 try{outcome=db.acquire({group:'a',basis:'v1',mode:'write',holder:workerData.name,expectedRevision:revision,idempotencyKey:randomUUID()});}
 catch(error){if(error.code==='REVISION_CONFLICT'){try{outcome=db.acquire({group:'a',basis:'v1',mode:'write',holder:workerData.name,expectedRevision:db.revision(),idempotencyKey:randomUUID()});}catch(fresh){outcome={error:fresh.code};}}else outcome={error:error.code};}
 db.close();parentPort.postMessage(outcome);parentPort.close();});})();`;
 const workers=['one','two'].map(name=>new Worker(script,{eval:true,workerData:{module,file:f.file,system:f.system,name}}));
 t.after(async()=>{for(const worker of workers)await worker.terminate();});
 const exits=workers.map(worker=>once(worker,'exit'));
 await Promise.all(workers.map(worker=>once(worker,'message')));
 const outcomes=workers.map(worker=>once(worker,'message'));for(const worker of workers)worker.postMessage('acquire');
 const rows=(await Promise.all(outcomes)).map(([row])=>row);
 assert.equal(rows.filter(row=>row.lease).length,1);assert.equal(rows.filter(row=>row.error==='CAPABILITY_UNAVAILABLE').length,1);
 assert.equal(f.ledger.status().holders.length,1);assert.deepEqual(await Promise.all(exits),[[0],[0]]);
});

test('unsupported metadata is preserved and a foreign identity cannot open the ledger',t=>{
 const f=fixture(t);f.call('define',{group:'a',basis:'v1'});
 assert.throws(()=>new HousekeepingLedger(f.file,randomUUID()),error=>error.code==='IDENTITY_CONFLICT');
 f.ledger.db.prepare("UPDATE metadata SET value='' WHERE key='revision'").run();
 assert.throws(()=>f.open(),error=>error.code==='UNSUPPORTED_VERSION');
 assert.equal(f.ledger.db.prepare("SELECT value FROM metadata WHERE key='revision'").get().value,'');
 assert.equal(f.ledger.group('a').basis,'v1');
});

test('logical budget refusal rolls back group, fence and retry changes without dropping accepted reservations',t=>{
 const f=fixture(t,{maximumBytes:4096});const before=f.ledger.status();
 assert.throws(()=>f.call('define',{group:'g'.repeat(4096),basis:'v1'}),error=>error.code==='LIMIT_EXCEEDED');
 assert.deepEqual(f.ledger.status(),before);assert.equal(f.ledger.fence(),0);
 const held=f.call('reserve',{volume:'v',bytes:1,availableBytes:10,recoveryBytes:1,holder:'work'}).reservation;
 assert.equal(f.ledger.status().reservations[0].id,held.id);
});

test('settled collection preserves active readers, unknown recovery and newer generations atomically',t=>{
 const f=fixture(t),first=f.call('define',{group:'a',basis:'v1'}).group;
 const held=f.call('acquire',{group:'a',basis:'v1',mode:'read',holder:'foreground'}).lease;
 assert.throws(()=>f.call('collect',{operations:[],groups:[{group:'a',basis:'v1',fence:first.fence}]}),error=>error.code==='CAPABILITY_UNAVAILABLE');
 f.call('release',{lease:held});f.call('begin',{operationDigest:'p',groups:[{group:'a',basis:'v1'}]});f.call('enter',{operationDigest:'p'});
 f.call('recordOutcome',{operationDigest:'p',outcome:'unknown',receiptDigest:'unknown'});
 assert.throws(()=>f.call('collect',{operations:[{operationDigest:'p',phase:'unknown',receiptDigest:'unknown'}],groups:[]}),error=>error.code==='OUTCOME_UNKNOWN');
 f.call('recordOutcome',{operationDigest:'p',outcome:'complete',receiptDigest:'native-complete'});
 const next=f.call('define',{group:'a',basis:'v2'}).group;
 assert.throws(()=>f.call('collect',{operations:[{operationDigest:'p',phase:'complete',receiptDigest:'native-complete'}],groups:[{group:'a',basis:'v1',fence:first.fence}]}),error=>error.code==='REVISION_CONFLICT');
 assert.equal(f.ledger.status().operations.length,1);assert.equal(f.ledger.group('a').basis,'v2');
 f.call('collect',{operations:[{operationDigest:'p',phase:'complete',receiptDigest:'native-complete'}],groups:[{group:'a',basis:'v2',fence:next.fence}]});
 const recreated=f.call('define',{group:'a',basis:'v1'}).group;assert.ok(recreated.fence>next.fence);
 assert.throws(()=>f.call('release',{lease:held}),error=>error.code==='LEASE_STALE');
});

test('hundreds of settled cycles keep coordination bounded without repeating a collected mutation',t=>{
 const f=fixture(t,{maximumGroups:2,maximumReceipts:8});let oldRequest,previousFence=0,maximumLogicalBytes=0;
 for(let i=0;i<300;i++){
  const request={group:'cohort',basis:'basis-'+i,expectedRevision:f.ledger.revision(),idempotencyKey:randomUUID()};if(i===0)oldRequest=request;
  const group=f.ledger.define(request).group;assert.ok(group.fence>previousFence);previousFence=group.fence;
  f.call('begin',{operationDigest:'op-'+i,groups:[{group:'cohort',basis:group.basis}]});f.call('enter',{operationDigest:'op-'+i});
  f.call('recordOutcome',{operationDigest:'op-'+i,outcome:'complete',receiptDigest:'native-receipt-'+i});
  f.call('collect',{operations:[{operationDigest:'op-'+i,phase:'complete',receiptDigest:'native-receipt-'+i}],groups:[{group:'cohort',basis:group.basis,fence:group.fence}]});
  const status=f.ledger.status();assert.equal(status.groups.length,0);assert.equal(status.operations.length,0);assert.ok(status.receiptCount<=8);maximumLogicalBytes=Math.max(maximumLogicalBytes,status.logicalBytes);
 }
 assert.ok(maximumLogicalBytes<16384,String(maximumLogicalBytes));
 assert.throws(()=>f.ledger.define(oldRequest),error=>error.code==='REVISION_CONFLICT');
 const other=f.open();assert.equal(other.status().operations.length,0);assert.equal(other.fence(),previousFence);
});

test('durable preparation coalesces signals, keeps an active snapshot and queues the newer selection fairly',t=>{
 const f=fixture(t),claim=()=>f.call('claimPreparation',{holder:'owned-worker',allowedJobs:['a','b']}).claim;
 for(let i=0;i<100;i++)f.call('notice',{job:'a',signal:'change-'+i,selection:{revision:i}});
 const a=claim();assert.equal(a.selection.revision,99);assert.equal(claim(),null);
 f.call('notice',{job:'b',signal:'first',selection:{revision:1}});
 f.call('notice',{job:'a',signal:'newer',selection:{revision:100}});
 const settled=f.call('finishPreparation',{claim:a,state:'prepared',proposal:{basis:'old',decision:'candidate-not-authority'}});assert.equal(settled.phase,'queued');
 const b=claim();assert.equal(b.job,'b');f.call('finishPreparation',{claim:b,state:'held',proposal:{basis:'b',reason:'Reader not released'}});
 const newer=claim();assert.equal(newer.job,'a');assert.equal(newer.selection.revision,100);
 assert.throws(()=>f.call('finishPreparation',{claim:a,state:'prepared',proposal:{basis:'substituted'}}),error=>error.code==='LEASE_STALE');
 f.call('finishPreparation',{claim:newer,state:'held',proposal:{basis:'new',reason:'No admitted effect'}});
 assert.equal(claim(),null);assert.equal(f.ledger.readPreparation('a').phase,'held');
 f.call('notice',{job:'a',signal:'newer',selection:{revision:100}});assert.equal(claim(),null);
});

test('preparation proposals retain two immutable observations and never imply retention of an expired proposal',t=>{
 const f=fixture(t),digests=[];
 for(let i=0;i<10;i++){
  f.call('notice',{job:'a',signal:'s'+i,selection:{revision:i}});
  const claim=f.call('claimPreparation',{holder:'worker',allowedJobs:['a']}).claim;
  digests.push(f.call('finishPreparation',{claim,state:'prepared',proposal:{basis:'s'+i,limitations:['Not an effect admission']}}).proposalDigest);
 }
 assert.throws(()=>f.ledger.readPreparation('a',digests[0]),error=>error.code==='NOT_FOUND');
 assert.equal(f.ledger.readPreparation('a',digests[8]).value.basis,'s8');assert.equal(f.ledger.readPreparation('a',digests[9]).value.basis,'s9');
 for(let i=0;i<7;i++)f.call('notice',{job:'other'+i,signal:'s',selection:{}});
 assert.throws(()=>f.call('notice',{job:'overflow',signal:'s',selection:{}}),error=>error.code==='LIMIT_EXCEEDED');
 assert.equal(f.ledger.readPreparation('a',digests[9]).value.basis,'s9');
});

test('only exact no-effect claims can yield, while a live preparer cannot be recovered by a restart assumption',t=>{
 const f=fixture(t);f.call('notice',{job:'a',signal:'first',selection:{}});
 const claim=f.call('claimPreparation',{holder:'live',allowedJobs:['a']}).claim;
 assert.throws(()=>f.call('recoverPreparation',{job:'a',claim}),error=>error.code==='CAPABILITY_UNAVAILABLE');
 assert.throws(()=>f.call('returnPreparation',{claim:{...claim,token:'wrong'}}),error=>error.code==='LEASE_STALE');
 f.call('returnPreparation',{claim});const again=f.call('claimPreparation',{holder:'again',allowedJobs:['a']}).claim;assert.notEqual(again.token,claim.token);
});

test('preparation recovery requires the actual recorded process to retire and leaves FS recovery fences intact',async t=>{
 const {spawn}=await import('node:child_process'),f=fixture(t);f.call('notice',{job:'a',signal:'first',selection:{}});
 f.call('define',{group:'fs',basis:'v1'});f.call('begin',{operationDigest:'fs-unknown',groups:[{group:'fs',basis:'v1'}]});f.call('enter',{operationDigest:'fs-unknown'});f.call('recordOutcome',{operationDigest:'fs-unknown',outcome:'unknown',receiptDigest:'native-unknown'});
 const module=new URL('../runtime/housekeeping-ledger.mjs',import.meta.url).href;
 const script=`import {HousekeepingLedger} from ${JSON.stringify(module)};const db=new HousekeepingLedger(process.argv[1],process.argv[2]);console.log(JSON.stringify(db.claimPreparation({holder:'owned child',allowedJobs:['a'],expectedRevision:db.revision(),idempotencyKey:'child-claim'}).claim));setInterval(()=>{},1000);`;
 const child=spawn(process.execPath,['--input-type=module','-e',script,f.file,f.system],{stdio:['ignore','pipe','pipe']});
 t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){const exited=once(child,'exit');child.kill('SIGKILL');await exited;}});
 const [bytes]=await once(child.stdout,'data'),claim=JSON.parse(bytes.toString());assert.equal(claim.pid,child.pid);
 assert.throws(()=>f.call('recoverPreparation',{job:'a',claim}),error=>error.code==='CAPABILITY_UNAVAILABLE');
 const exited=once(child,'exit');child.kill('SIGKILL');await exited;
 f.call('recoverPreparation',{job:'a',claim});assert.equal(f.ledger.readPreparation('a').phase,'queued');
 assert.equal(f.ledger.group('fs').retiring,'fs-unknown');assert.equal(f.ledger.readOperation('fs-unknown').phase,'unknown');
});

test('known v1 coordination migrates atomically without changing existing holder identities or admitting foreign metadata',t=>{
 const f=fixture(t);f.call('define',{group:'a',basis:'v1'});const held=f.call('acquire',{group:'a',basis:'v1',mode:'read',holder:'reader'}).lease;
 f.ledger.db.exec('DROP TABLE preparations; PRAGMA user_version=1');
 assert.throws(()=>new HousekeepingLedger(f.file,randomUUID()),error=>error.code==='IDENTITY_CONFLICT');
 assert.equal(f.ledger.db.prepare('PRAGMA user_version').get().user_version,1);assert.equal(f.ledger.db.prepare("SELECT name FROM sqlite_master WHERE name='preparations'").get(),undefined);
 const migrated=f.open();assert.equal(migrated.db.prepare('PRAGMA user_version').get().user_version,2);assert.equal(migrated.status().holders[0].id,held.id);
 f.call('release',{lease:held},migrated);f.call('notice',{job:'a',signal:'fresh',selection:{}},migrated);assert.equal(migrated.readPreparation('a').phase,'queued');
});

test('modified proposal bodies and unknown queue phases refuse before reuse without rewriting their retained bytes',t=>{
 const f=fixture(t);f.call('notice',{job:'a',signal:'first',selection:{}});const claim=f.call('claimPreparation',{holder:'worker',allowedJobs:['a']}).claim;
 f.call('finishPreparation',{claim,state:'held',proposal:{basis:'original'}});
 const original=f.ledger.db.prepare("SELECT proposal FROM preparations WHERE id='a'").get().proposal,changed=JSON.parse(original);changed.value.basis='substituted';
 f.ledger.db.prepare("UPDATE preparations SET proposal=? WHERE id='a'").run(JSON.stringify(changed));
 assert.throws(()=>f.ledger.readPreparation('a'),error=>error.code==='IDENTITY_CONFLICT');assert.throws(()=>f.call('notice',{job:'a',signal:'new',selection:{}}),error=>error.code==='IDENTITY_CONFLICT');
 assert.equal(f.ledger.db.prepare("SELECT proposal FROM preparations WHERE id='a'").get().proposal,JSON.stringify(changed));
 f.ledger.db.prepare("UPDATE preparations SET proposal=?,phase='future' WHERE id='a'").run(original);
 assert.throws(()=>f.call('claimPreparation',{holder:'worker',allowedJobs:['a']}),error=>error.code==='UNSUPPORTED_VERSION');assert.equal(f.ledger.db.prepare("SELECT phase FROM preparations WHERE id='a'").get().phase,'future');
});
