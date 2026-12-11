import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,writeFileSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {housekeepingFixture,housekeepingExecutionFixture} from './housekeeping-fixture.mjs';
import {HousekeepingRuntime} from '../runtime/housekeeping-runtime.mjs';
import {HousekeepingBackground} from '../runtime/housekeeping-background.mjs';
import {canonical,digest} from '../runtime/json.mjs';
import {nativeCapture} from '../runtime/capture-maintenance.mjs';

function selected(f,changes={}){return {formatVersion:1,enabled:true,groups:[{id:f.group.id,selectionDigest:digest(f.group)}],maximumBatchesPerHour:4,reconciliationMillis:60000,maximumFiles:2,maximumBytes:1048576,metadataReserveBytes:1048576,foregroundReserveBytes:0,recoveryBytes:0,lowWaterBytes:0,targetWaterBytes:0,...changes};}
function enrolled(t,f,{config=selected(f),...options}={}){
 const file=join(f.root,'runtime/housekeeping-execution.json');writeFileSync(file,canonical(config),{mode:0o600});
 const background=new HousekeepingBackground(f.root,f.preparation,f.domain,{watchFiles:false,...options});f.preparation.onChange=()=>background.wake();t.after(()=>background.close());return background;
}
const native={skip:process.platform!=='darwin'};

test('absent execution enrollment starts no effect queue, ledger or project observation',async t=>{
 const f=await housekeepingFixture(t);let reads=0;
 const preparation=new HousekeepingRuntime(f.directory,f.systemId,async()=>{reads++;throw Error('No default project read');},{watchFiles:false}),background=new HousekeepingBackground(f.directory,preparation,async()=>{reads++;throw Error('No default project read');},{watchFiles:false});
 await background.idle();assert.equal(background.status().state,'disabled');assert.equal(reads,0);assert.equal(existsSync(background.statePath),false);assert.equal(existsSync(join(f.directory,'runtime/housekeeping/coordination.sqlite')),false);await background.close();await preparation.close();
});

test('explicit background enrollment settles one native occurrence and unchanged signals do not repeat effects',native,async t=>{
 const f=await housekeepingExecutionFixture(t),background=enrolled(t,f);await background.idle();assert.equal(background.status().jobs[0].phase,'complete',JSON.stringify(background.status()));
 const stored=JSON.parse(readFileSync(background.statePath)),id=stored.jobs[f.group.id].last.id;assert.equal(stored.budget.count,1);assert.equal(f.preparation.ledger.status().operations.length,0);
 background.wake();await background.idle();assert.equal(JSON.parse(readFileSync(background.statePath)).budget.count,1);assert.equal(JSON.parse(readFileSync(background.statePath)).jobs[f.group.id].last.id,id);
 f.preparation.notice(f.group,'actual post-effect reconciliation');await f.preparation.idle();await background.idle();
 const prepared=f.preparation.status({job:f.group.id,maximumBytes:65536});assert.equal(prepared.proposal.value.omittedItems.length,0);assert.equal(prepared.proposal.value.unavailableSelections.length,2);assert.equal(prepared.proposal.value.items.some(row=>row.decision==='HousekeepingCandidate'),false);
});

test('foreground reservations yield background work until actual release without changing the selected task',native,async t=>{
 const f=await housekeepingExecutionFixture(t),ledger=f.preparation.ledger,hold=await f.preparation.acquire({kind:'capacity',holder:'actual-foreground',bytes:65536,recoveryBytes:0,expectedRevision:ledger.revision(),idempotencyKey:randomUUID()}),background=enrolled(t,f);
 await background.idle();assert.equal(background.status().state,'yielded');assert.ok(existsSync(join(f.root,'incidents',f.target.incidentId,'captures/working.bin')));assert.equal(ledger.status().operations.length,0);
 f.preparation.release({kind:'capacity',reservation:hold.reservation,expectedRevision:ledger.revision(),idempotencyKey:randomUUID()});await background.idle();assert.equal(background.status().jobs[0].phase,'complete');
});

test('execution budget survives component restart and backward time, then admits the same real candidate in the next window',native,async t=>{
 const f=await housekeepingExecutionFixture(t);let now=10000000;
 const path=join(f.root,'runtime/housekeeping/execution-state.json');writeFileSync(path,canonical({formatVersion:1,budget:{windowStart:now,count:1},pressure:false,jobs:{}}),{mode:0o600});
 const config=selected(f,{maximumBatchesPerHour:1}),first=enrolled(t,f,{config,now:()=>now});await first.idle();assert.equal(first.status().state,'budget');assert.equal(f.preparation.ledger.status().operations.length,0);await first.close();
 now-=1000;const second=enrolled(t,f,{config,now:()=>now});await second.idle();assert.equal(second.status().state,'budget');assert.equal(JSON.parse(readFileSync(path)).budget.count,1);
 now=13600001;second.maintain();await second.idle();assert.equal(second.status().jobs[0].phase,'complete');assert.equal(JSON.parse(readFileSync(path)).budget.count,1);
});

test('disabling actual execution during native admission retains recovery and a matching restart reconciles only the same occurrence',native,async t=>{
 const f=await housekeepingExecutionFixture(t),config=selected(f);let background,disabled=false;
 const backend=(operation,args,options)=>nativeCapture(operation,args,{...options,...(operation==='lifecycle-one'?{authorize:async message=>{await options.authorize(message);if(!disabled){disabled=true;writeFileSync(join(f.root,'runtime/housekeeping-execution.json'),canonical({...config,enabled:false}),{mode:0o600});background.reload();}}}:{})});
 background=enrolled(t,f,{config,backend});await background.idle();const pending=JSON.parse(readFileSync(background.statePath)).jobs[f.group.id].current;assert.ok(pending);assert.equal(background.status().jobs[0].phase,'recovery-required');assert.ok(f.preparation.ledger.status().operations.some(row=>row.phase==='unknown'));await background.close();
 const restarted=enrolled(t,f,{config});await restarted.idle();assert.equal(restarted.status().jobs[0].phase,'complete',JSON.stringify(restarted.status()));const completed=JSON.parse(readFileSync(restarted.statePath)).jobs[f.group.id];assert.equal(completed.last.id,pending.request.id);assert.equal(JSON.parse(readFileSync(restarted.statePath)).budget.count,1);
});

test('changed group names cannot enlarge execution scope and unknown queue phases preserve their bytes',native,async t=>{
 const f=await housekeepingExecutionFixture(t),config=selected(f,{groups:[{id:f.group.id,selectionDigest:'sha256:'+'0'.repeat(64)}]}),background=enrolled(t,f,{config});await background.idle();assert.equal(background.status().jobs[0].phase,'held');assert.equal(f.preparation.ledger.status().operations.length,0);await background.close();
 const original=JSON.parse(readFileSync(background.statePath));original.jobs[f.group.id].phase='future-effects';const bytes=canonical(original);writeFileSync(background.statePath,bytes,{mode:0o600});const refused=enrolled(t,f);await refused.idle();assert.equal(refused.status().state,'unavailable');assert.equal(readFileSync(background.statePath,'utf8'),bytes);
});

test('an explicit static group name is not an implicit producer-family enrollment',native,async t=>{
 const f=await housekeepingExecutionFixture(t);f.group={...f.group,id:'verifier-family:explicit-static-owner'};
 writeFileSync(f.preparation.configPath,canonical({...f.preparation.config,groups:[f.group]}),{mode:0o600});f.preparation.reload();await f.preparation.idle();
 assert.equal(f.preparation.family.config,undefined);
 const background=enrolled(t,f);await background.idle();assert.equal(background.status().jobs[0].phase,'complete',JSON.stringify(background.status()));assert.equal(f.preparation.family.saved,undefined);
});


test('a relevant wake arriving during a draining turn is carried to exactly one subsequent turn',async t=>{
 const f=await housekeepingFixture(t),preparation={family:{needsRefresh:()=>true,executionConfiguration:()=>undefined}},background=new HousekeepingBackground(f.directory,preparation,async()=>assert.fail('No domain access in the scheduler barrier'),{watchFiles:false});
 t.after(()=>background.close());let entered,release,calls=0;const first=new Promise(resolve=>entered=resolve),resume=new Promise(resolve=>release=resolve);
 background.drain=async()=>{calls++;if(calls===1){entered();await resume;}};
 background.wake();await first;background.wake();background.wake();release();await background.idle();assert.equal(calls,2);
 await new Promise(resolve=>setImmediate(resolve));assert.equal(calls,2);
});
