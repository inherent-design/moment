import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {start,stop,cli} from './daemon-fixture.mjs';
import {createClient} from '../runtime/client.mjs';
import {issueCredential} from '../runtime/credentials.mjs';
import {limits,incident} from './helpers.mjs';
import {canonical,bytesDigest,digest} from '../runtime/json.mjs';

test('actual CLI publishes and a fresh consumer retrieves original evidence without silent owner fallback',async t=>{
 const root=mkdtempSync(join(tmpdir(),'mhc-'));let child=await start(root);
 t.after(async()=>{await stop(child);rmSync(root,{recursive:true,force:true});});
 const client=createClient(root),contextId=randomUUID(),incidentId=randomUUID(),call=async(method,input)=>{const r=await client.call(method,input);assert.equal(r.ok,true,JSON.stringify(r));return r.value;};
 await call('context.create',{id:contextId,label:'Owned CLI package',bootstrapProfile:'owner-local',idempotencyKey:randomUUID(),limits});
 await call('incident.create',{contextId,id:incidentId,incident,expectedRevision:1,idempotencyKey:randomUUID()});
 const target={systemId:JSON.parse(readFileSync(join(root,'registry.json'))).systemId,contextId,incidentId},evidence={sources:[],method:'Actual owned CLI fixture',artifactDigests:[]},dir=join(root,'incidents',incidentId,'captures');mkdirSync(dir,{recursive:true,mode:0o700});
 const original='Original negative: retry must distinguish missing input from repaired behavior.\n',shared='Retained shared producer input.\n';writeFileSync(join(dir,'negative.txt'),original);writeFileSync(join(dir,'input.txt'),shared);
 const save=(name,value)=>{const path=join(root,name);writeFileSync(path,canonical(value),{mode:0o600});return path;};
 const run=(args,{credential=join(root,'runtime/owner.json'),json=true}={})=>{
  const result=spawnSync(process.execPath,[cli.pathname,...args],{env:{...process.env,MOMENT_HOME:root,MOMENT_CREDENTIAL_FILE:credential},encoding:'utf8',timeout:15000});
  assert.equal(result.signal,null,result.stderr);assert.equal(result.stderr,'');return {status:result.status,...(json?JSON.parse(result.stdout):{text:result.stdout})};
 };
 const manifest={formatVersion:1,id:randomUUID(),target,generation:1,run:{id:'owned-cli-run',category:'cli-resumption',state:'completed',current:false,order:1,pins:[],dependencies:[]},provenance:{dirtyInputDigests:[],tools:['Owned Node CLI'],commands:['Observe original negative'],environment:[],outcomes:['negative'],limitations:[]},claims:[{id:'negative',summary:'Original fixture negative',outcome:'observed',sources:[],payloadIds:['witness'],limitations:[]}],payloads:[{id:'witness',path:'captures/negative.txt',kind:'observation',bytes:Buffer.byteLength(original),digest:bytesDigest(original),pins:[],dependencies:[],requiredBy:['negative'],availability:{kind:'present'}}],continuation:{summary:'Retain negative and next action',unresolved:[]},evidence};
 manifest.payloads.push({id:'input',path:'captures/input.txt',kind:'cache',bytes:Buffer.byteLength(shared),digest:bytesDigest(shared),pins:[],dependencies:[],requiredBy:[],availability:{kind:'present'}});
 const capture=run(['captures','record','--file',save('capture.json',{contextId,expectedRevision:2,idempotencyKey:randomUUID(),manifest}),'--json']);assert.equal(capture.status,0,JSON.stringify(capture));
 const experiment={formatVersion:1,id:manifest.run.id,target,manifestDigest:capture.value.digest,artifacts:[{id:'witness',role:'witness'}],resumption:{question:'Can a fresh consumer recover a useful original?',outcome:'Observed negative; no repaired-behavior claim',nextAction:'Read negative.txt and test missing-input handling',unresolved:['Cause is not established'],inputs:[{label:'Historical full environment',identity:'not-retained',availability:'unavailable',effort:'Requires a new independently qualified environment'}],witnesses:[{artifact:{target,payloadId:'witness'},rationale:'Original negative attribution'}],dependencies:[],recipe:[],replayability:'intentionally-unavailable',limitations:['Historical full environment replay is intentionally unavailable; original negative remains.']},evidence:{...evidence,sources:[capture.value.record]}};
 experiment.artifacts.push({id:'input',role:'shared-input'});
 const input={contextId,expectedRevision:(await call('context.get',{contextId})).revision,idempotencyKey:randomUUID(),id:randomUUID(),experiment},file=save('package.json',input);
 const delegate=issueCredential(root,randomUUID(),{}),denied=run(['housekeeping','record','--file',file,'--json'],{credential:delegate});assert.equal(denied.status,1);assert.equal(denied.error.code,'FORBIDDEN');
 const published=run(['housekeeping','record','--file',file,'--json']);assert.equal(published.status,0,JSON.stringify(published));assert.equal(published.value.replayed,false);
 assert.equal(run(['housekeeping','record','--file',file,'--json']).value.replayed,true);
 const fresh=run(['housekeeping','read','--context',contextId,'--incident',incidentId,'--json']);assert.equal(fresh.value.current,true);assert.deepEqual(fresh.value.experiment,experiment);
 const availability=run(['captures','read','--context',contextId,'--incident',incidentId,'--payloads','["witness"]','--json']);assert.equal(availability.value.payloads[0].observation,'present-unverified');
 assert.equal(readFileSync(join(root,'incidents',incidentId,availability.value.payloads[0].path),'utf8'),original);
 const human=run(['housekeeping','read','--context',contextId,'--incident',incidentId],{json:false});assert.match(human.text,/Replayability: intentionally-unavailable/);assert.match(human.text,/Next: Read negative.txt/);
 const absent=run(['housekeeping','read','--context',contextId,'--incident',incidentId,'--json'],{credential:join(root,'absent-credential.json')});assert.equal(absent.status,1);assert.equal(absent.error.code,'UNAUTHENTICATED');
 const initialStatus=run(['housekeeping','status','--json']);assert.equal(initialStatus.value.state,'disabled');
 const verification={id:randomUUID(),contextId,expectedRevision:(await call('context.get',{contextId})).revision,idempotencyKey:randomUUID(),parent:target,sharedInput:{target,payloadId:'input'},expectedDigest:'sha256:'+'0'.repeat(64),category:'actual-cli-roundtrip',order:1,question:'What actual digest does this retained input have?',nextAction:'Read the original report and try the observed digest as the next explicitly selected expectation.',maximumInputBytes:1048576,maximumOutputBytes:2097152,recoveryBytes:0,scratchBytes:131075};
 const verifyFile=save('verify.json',verification),deniedVerify=run(['housekeeping','verify','--file',verifyFile,'--json'],{credential:delegate});assert.equal(deniedVerify.error.code,'FORBIDDEN');
 const negative=run(['housekeeping','verify','--file',verifyFile,'--json']);assert.equal(negative.status,0,JSON.stringify(negative));assert.equal(negative.value.matched,false);
 await stop(child);child=await start(root);
 const resume=run(['housekeeping','read','--context',contextId,'--incident',verification.id,'--json']);assert.match(resume.value.experiment.resumption.outcome,/mismatch/);
 const disposition=run(['captures','read','--context',contextId,'--incident',verification.id,'--payloads','["report"]','--json']);assert.equal(disposition.value.payloads[0].observation,'present-unverified');
 const originalReport=JSON.parse(readFileSync(join(root,'incidents',verification.id,disposition.value.payloads[0].path),'utf8'));assert.equal(originalReport.matched,false);assert.equal(originalReport.actualDigest,bytesDigest(shared));
 const continued={...verification,id:randomUUID(),idempotencyKey:randomUUID(),expectedRevision:(await call('context.get',{contextId})).revision,expectedDigest:originalReport.actualDigest,order:2,question:'Does the fresh experiment confirm the digest observed in the retained original report?'};
 const next=run(['housekeeping','verify','--file',save('continue.json',continued),'--json']);assert.equal(next.status,0,JSON.stringify(next));assert.equal(next.value.matched,true);assert.equal(run(['housekeeping','verify','--file',verifyFile,'--json']).value.replayed,true);
 assert.equal(readFileSync(join(dir,'input.txt'),'utf8'),shared);assert.equal(readFileSync(join(dir,'negative.txt'),'utf8'),original);
 const prior=run(['housekeeping','read','--context',contextId,'--incident',verification.id,'--json']);assert.match(prior.value.experiment.resumption.outcome,/mismatch/);assert.deepEqual((await call('incident.get',{contextId,incidentId})).value.continuation,[published.value.record,published.value.history]);
 const policyFile=save('read-only-policy.json',{formatVersion:1,id:randomUUID(),revision:1,enabled:true,effects:[],scope:[target],kinds:['observation'],maximumFiles:1,maximumBytes:Buffer.byteLength(original),authority:experiment.evidence});
 const custodyFile=save('read-only-custody.json',{formatVersion:1,id:randomUUID(),revision:1,policyDigest:bytesDigest(readFileSync(policyFile)),scope:[target],ownerPid:process.pid,participants:['Owned fixture writer'],confirmed:false,unknownWriters:[],exclusions:[],evidence:experiment.evidence,consumers:{complete:false,readers:[]}});
 save('runtime/housekeeping-preparation.json',{formatVersion:1,enabled:true,maximumPreparationsPerHour:8,reconciliationMillis:60000,groups:[{id:'owned-cli',frontier:[target],reviews:[{target,policyFile,custodyFile,payloadIds:['witness']}]}]});
 let prepared;
 for(let n=0;n<20;n++){prepared=run(['housekeeping','status','--job','owned-cli','--json']);if(prepared.ok&&prepared.value.jobs[0]?.phase==='held')break;await new Promise(resolve=>setTimeout(resolve,20));}
 assert.equal(prepared.value.jobs[0].phase,'held',JSON.stringify(prepared));assert.equal(prepared.value.proposal.value.kind,'housekeeping.consolidation-proposal/1');
 assert.equal(readFileSync(join(dir,'negative.txt'),'utf8'),original);
 const forbiddenStatus=run(['housekeeping','status','--json'],{credential:delegate});assert.equal(forbiddenStatus.status,1);assert.equal(forbiddenStatus.error.code,'FORBIDDEN');
 const missingJob=run(['housekeeping','status','--proposal',prepared.value.proposal.digest,'--json']);assert.equal(missingJob.status,1);assert.equal(missingJob.error.code,'INVALID_ARGUMENT');
 const malformed=run(['housekeeping','read','--context',contextId,'--incident',incidentId,'--maximum-bytes','NaN','--json']);assert.equal(malformed.status,1);assert.equal(malformed.error.code,'INVALID_ARGUMENT');
 const third={...continued,id:randomUUID(),idempotencyKey:randomUUID(),expectedRevision:(await call('context.get',{contextId})).revision,order:3};
 assert.equal(run(['housekeeping','verify','--file',save('third.json',third),'--json']).status,0);
 const oldTarget=negative.value.target,executionEvidence={sources:[negative.value.package.record],method:'Only owned isolated producer/consumer fixtures: superseded environment may retire; preserve original negative/report/source and latest2 working packages.',artifactDigests:[negative.value.capture.digest]};
 const originalEnvironment=run(['captures','read','--context',contextId,'--incident',verification.id,'--payloads','["environment","scratch"]','--json']);
 const originalBytes=new Map(originalEnvironment.value.payloads.map(row=>[row.path,bytesDigest(readFileSync(join(root,'incidents',verification.id,row.path)))]));
 const effectPolicy=save('execution-policy.json',{formatVersion:1,id:randomUUID(),revision:1,enabled:true,effects:['retire','recover'],scope:[oldTarget],kinds:['cache'],maximumFiles:2,maximumBytes:2097152,authority:executionEvidence,retention:[{target:oldTarget,manifestDigest:negative.value.capture.digest,payloads:['environment','scratch'].map(id=>({id,guarantee:'meaning',lossAcknowledged:true,limitations:['Historical scratch/workspace replay intentionally lost; the useful report, shared input and new bounded resumption remain.'],evidence:executionEvidence})),claims:[]}]});
 const effectCustody=save('execution-custody.json',{formatVersion:1,id:randomUUID(),revision:1,policyDigest:bytesDigest(readFileSync(effectPolicy)),scope:[oldTarget],ownerPid:process.pid,participants:['Owned isolated CLI producer and disposition-aware test consumer'],confirmed:true,unknownWriters:[],exclusions:[],evidence:executionEvidence,consumers:{complete:true,readers:[]}});
 const executionGroup={id:'owned-cli-environments',frontier:[target,negative.value.target,next.value.target,{...target,incidentId:third.id}],reviews:[{target:oldTarget,policyFile:effectPolicy,custodyFile:effectCustody,payloadIds:['environment','scratch']}]};
 const currentPreparation=JSON.parse(readFileSync(join(root,'runtime/housekeeping-preparation.json')));currentPreparation.groups.push(executionGroup);save('runtime/housekeeping-preparation.json',currentPreparation);
 save('runtime/housekeeping-execution.json',{formatVersion:1,enabled:true,groups:[{id:executionGroup.id,selectionDigest:digest(executionGroup)}],maximumBatchesPerHour:4,reconciliationMillis:60000,maximumFiles:2,maximumBytes:2097152,metadataReserveBytes:1048576,foregroundReserveBytes:0,recoveryBytes:0,lowWaterBytes:0,targetWaterBytes:0});
 let executed;
 for(let n=0;n<40;n++){executed=run(['housekeeping','status','--json']);if(['complete','recovery-required',...(process.platform==='darwin'?[]:['held'])].includes(executed.value?.execution?.jobs[0]?.phase))break;await new Promise(resolve=>setTimeout(resolve,100));}
 // Metadata publication, verification, and coordination above work on Linux.
 // Native file effects remain Darwin-only: an unsupported host must preserve
 // both availability and the exact original bytes, not pretend to retire them.
 if(process.platform!=='darwin'){
  assert.equal(executed.value.execution.jobs[0].phase,'held',JSON.stringify(executed));
  assert.match(executed.value.execution.jobs[0].reason,/preservation\/readership admission defers/);
  const kept=run(['captures','read','--context',contextId,'--incident',verification.id,'--payloads','["environment","scratch"]','--json']);
  assert.equal(kept.value.generation,originalEnvironment.value.generation);
  assert.equal(kept.value.payloads.length,2);
  for(const row of kept.value.payloads){assert.equal(row.declared.kind,'present');assert.equal(row.observation,'present-unverified');assert.equal(bytesDigest(readFileSync(join(root,'incidents',verification.id,row.path))),originalBytes.get(row.path));}
  assert.deepEqual(run(['housekeeping','read','--context',contextId,'--incident',verification.id,'--json']).value.experiment,prior.value.experiment);
  return;
 }
 if(executed.value?.execution?.jobs[0]?.phase!=='complete'){const path=executed.value?.execution?.jobs[0]?.journalPath;if(path){const journal=JSON.parse(readFileSync(path));console.log(JSON.stringify({executionFailure:{phase:journal.phase,error:journal.error,hasSource:!!journal.source,hasPlan:!!journal.plan,hasNativeReceipt:!!journal.nativeReceipt}}));}}
 assert.equal(executed.value.execution.jobs[0].phase,'complete',JSON.stringify(executed));
 const minimized=run(['captures','read','--context',contextId,'--incident',verification.id,'--payloads','["scratch","report"]','--json']);assert.equal(minimized.value.payloads.find(row=>row.id==='scratch').observation,'absent');assert.equal(minimized.value.payloads.find(row=>row.id==='scratch').declared.kind,'intentionally-retired');
 const minimizedPackage=run(['housekeeping','read','--context',contextId,'--incident',verification.id,'--json']);assert.match(minimizedPackage.value.experiment.resumption.outcome,/mismatch/);assert.match(minimizedPackage.value.experiment.resumption.limitations.at(-1),/intentionally retired/);assert.equal(JSON.parse(readFileSync(join(root,'incidents',verification.id,'captures/report.json'))).matched,false);
 assert.equal(run(['housekeeping','verify','--file',verifyFile,'--json']).value.replayed,true);assert.equal(readFileSync(join(dir,'input.txt'),'utf8'),shared);
 const executionBeforeRestart=JSON.parse(readFileSync(join(root,'runtime/housekeeping/execution-state.json')));await stop(child);child=await start(root);
 const afterRestart=run(['housekeeping','status','--json']);assert.equal(afterRestart.value.execution.jobs[0].phase,'complete');assert.equal(JSON.parse(readFileSync(join(root,'runtime/housekeeping/execution-state.json'))).budget.count,executionBeforeRestart.budget.count);
 const afterAvailability=run(['captures','read','--context',contextId,'--incident',verification.id,'--payloads','["scratch","report"]','--json']);assert.equal(afterAvailability.value.generation,minimized.value.generation);assert.equal(afterAvailability.value.payloads.find(row=>row.id==='scratch').observation,'absent');
 const fourth={...continued,id:randomUUID(),idempotencyKey:randomUUID(),expectedRevision:(await call('context.get',{contextId})).revision,order:4};assert.equal(run(['housekeeping','verify','--file',save('after-retirement.json',fourth),'--json']).value.matched,true);assert.equal(JSON.parse(readFileSync(join(root,'incidents',verification.id,'captures/report.json'))).matched,false);
});
