import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {readFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {housekeepingExecutionFixture} from './housekeeping-fixture.mjs';
import {captureRead,captureDirectory} from '../runtime/captures.mjs';
import {planCaptureRecovery,applyCaptureLifecycle} from '../runtime/capture-lifecycle.mjs';
import {canonical,digest,bytesDigest} from '../runtime/json.mjs';

const absent=pid=>{try{process.kill(pid,0);return false;}catch(error){if(error.code==='ESRCH')return true;throw error;}};
async function retired(pids){const until=Date.now()+10000;while(pids.some(pid=>!absent(pid))&&Date.now()<until)await delay(25);assert.ok(pids.every(absent),'Recorded owned native PIDs must actually retire before recovery');}

test('actual controller death retains quarantine and needs fresh authority to finish its unchanged occurrence',{skip:process.platform!=='darwin',timeout:45000},async t=>{
 const cleanup=[],f=await housekeepingExecutionFixture({after:fn=>cleanup.push(fn)}),pids=[],reportPath=join(f.root,'incidents',f.target.incidentId,'captures/report.json'),reportBefore=bytesDigest(readFileSync(reportPath));let settled=false,closed=false,diagnostic='';
 const controller=fork(new URL('./housekeeping-controller.mjs',import.meta.url),[],{stdio:['ignore','pipe','pipe','ipc'],env:process.env});
 const closure=once(controller,'close').then(result=>{closed=true;return result;});
 controller.stdout.on('data',bytes=>{diagnostic+=bytes.toString().slice(0,4096-diagnostic.length);});controller.stderr.on('data',bytes=>{diagnostic+=bytes.toString().slice(0,4096-diagnostic.length);});
 t.after(async()=>{if(!closed){controller.kill('SIGKILL');await closure;}if(settled){for(const fn of cleanup.reverse())await fn();}else{await f.preparation.close();f.store.close();console.error('Unsettled owned recovery retained at '+f.root);}});
 const boundary=new Promise((resolve,reject)=>{controller.on('message',message=>{if(message.event==='native-spawn')pids.push(message.pid);if(message.event==='quarantined')resolve(message);if(message.event==='error'||message.event==='result')reject(Error('Controller missed interruption boundary: '+JSON.stringify(message)));});controller.once('error',reject);controller.once('close',()=>reject(Error('Controller closed before boundary: '+diagnostic)));});
 controller.send({root:f.root,systemId:f.systemId,ownerId:f.ownerId,input:f.input});await boundary;
 const path=join(f.root,'runtime/housekeeping','effect-'+f.input.id+'.json'),pending=JSON.parse(readFileSync(path)),original=canonical(pending.plan),planDigest=digest(pending.plan),dir=captureDirectory(f.root,f.target),journalPath=join(dir,'lifecycle-'+planDigest.slice(7)+'.journal.json'),native=JSON.parse(readFileSync(journalPath)),quarantine=native.items['0'].quarantine;
 assert.equal(pending.ownerPid,controller.pid);assert.ok(existsSync(quarantine));assert.ok(pids.some(pid=>!absent(pid)));assert.equal(native.items['0'].phase,'quarantined');
 await assert.rejects(f.effects.execute(f.input),{code:'CAPABILITY_UNAVAILABLE'});assert.equal(canonical(JSON.parse(readFileSync(path)).plan),original);
 controller.kill('SIGKILL');const [code,signal]=await closure;assert.equal(code,null);assert.equal(signal,'SIGKILL');assert.equal(absent(controller.pid),true);await retired(pids);
 const retainedJournal=readFileSync(journalPath),context=await f.domain('context.get',{contextId:f.contextId});assert.equal(f.write('policy.activate',{policy:context.policy,evidence:f.policy.authority}).ok,true);
 await assert.rejects(f.effects.execute(f.input),{code:'REVISION_CONFLICT'});assert.ok(existsSync(quarantine));assert.equal(canonical(JSON.parse(readFileSync(path)).plan),original);assert.ok(f.preparation.ledger.status().reservations.length);
 const recovery=await planCaptureRecovery(f.root,{formatVersion:3,id:randomUUID(),originalPlan:pending.plan,policyFile:f.policyFile,custodyFile:f.custodyFile},f.domain);assert.equal(recovery.recovery.planDigest,planDigest);assert.notDeepEqual(recovery.recovery.admission,pending.plan.admission);
 const result=await applyCaptureLifecycle(f.root,pending.plan,f.domain,{reconcile:true,recovery:recovery.recovery});assert.equal(result.state,'complete');assert.equal(existsSync(quarantine),false);
 const archived=join(dir,'recovery-'+digest(recovery.recovery).slice(7)+'.journal-before.json');assert.deepEqual(readFileSync(archived),retainedJournal);
 const completed=await f.effects.execute(f.input);assert.equal(completed.state,'complete');assert.equal(completed.planDigest,planDigest);assert.equal(canonical(JSON.parse(readFileSync(path)).plan),original);
 const packet=await captureRead(f.root,{target:f.target,payloadIds:['environment','scratch','report'],maximumBytes:65536},f.domain);assert.equal(packet.omittedPayloadIds.length,0);assert.equal(packet.payloads.filter(row=>row.declared.kind==='intentionally-retired'&&row.observation==='absent').length,2);assert.equal(packet.payloads.find(row=>row.id==='report').declared.kind,'present');
 assert.equal(f.preparation.ledger.status().operations.length,0);assert.equal(f.preparation.ledger.status().reservations.length,0);assert.equal(pids.every(absent),true);assert.equal(bytesDigest(readFileSync(reportPath)),reportBefore);
 settled=true;
});
