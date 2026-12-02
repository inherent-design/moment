import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,readdirSync,lstatSync,statfsSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {housekeepingFamilyFixture} from '../test/housekeeping-fixture.mjs';
import {captureRead,retainedCapture,publishCapture} from '../runtime/captures.mjs';
import {readHousekeeping,publishHousekeeping} from '../runtime/housekeeping-records.mjs';
import {nativeCapture} from '../runtime/capture-maintenance.mjs';
import {canonical,bytesDigest} from '../runtime/json.mjs';
import {catalogIdentity} from '../runtime/bindings.mjs';
import {publishPrivate,replacePrivate} from '../runtime/private-files.mjs';

// Run only through scripts/test.mjs --script, with the independently retained
// predeclared envelope and a new explicit private report path. No host store.
const [envelopePath,outputPath]=process.argv.slice(2).map(value=>resolve(value));
if(!envelopePath||!outputPath||existsSync(outputPath))throw Error('Select an existing envelope and a new output report');
const envelopeBytes=readFileSync(envelopePath),envelope=JSON.parse(envelopeBytes),cleanup=[];
assert.equal(envelope.cycles,8);assert.equal(envelope.sharedInputBytes,4194304);assert.equal(envelope.scratchBytesPerExperiment,4194304);
const report={formatVersion:1,kind:'moment.housekeeping-growth-qualification/1',state:'running',envelope:{path:envelopePath,digest:bytesDigest(envelopeBytes),value:envelope},source:catalogIdentity,runnerDigest:bytesDigest(readFileSync(new URL(import.meta.url))),startedAt:new Date().toISOString(),cycles:[],checks:[],privateAllocation:'unknown; this experiment measures kernel gross allocation, not exclusive APFS extents',limitations:['Component integration over actual native effects; foreground samples are authenticated in-process domain calls, not socket/TUI performance.','Directory allocation is sampled at named boundaries; sampled peak is not a universal peak or exclusive host quota.','Test-owned stores and payloads are retired after evidence collection; the report retains compact source/run/native evidence, not full workstations.']};
const save=()=>replacePrivate(outputPath+'.progress.json',canonical(report)+'\n');save();
const t={after:fn=>cleanup.push(fn)},data=Buffer.alloc(envelope.sharedInputBytes,0x5a),nativeTimings=[],foreground=[];let nativeActive=0,nativeMaximum=0,foregroundOverflow=false;
const backend=async(operation,input,options)=>{const started=performance.now();nativeMaximum=Math.max(nativeMaximum,++nativeActive);if(optimized)peakAllocated=Math.max(peakAllocated,allocation(optimized.root).allocatedBytes);try{return await nativeCapture(operation,input,options);}finally{nativeActive--;nativeTimings.push({operation,millis:performance.now()-started});if(optimized)peakAllocated=Math.max(peakAllocated,allocation(optimized.root).allocatedBytes);}};
function allocation(root){let total=0,logical=0,payload=0,payloadAllocated=0,metadata=0,files=0;const pending=[root];while(pending.length){const path=pending.pop(),stat=lstatSync(path);assert.equal(stat.isSymbolicLink(),false);total+=stat.blocks*512;if(stat.isDirectory()){for(const name of readdirSync(path))pending.push(join(path,name));}else if(stat.isFile()){files++;logical+=stat.size;if(/\/captures\/(working\.bin|input(?:-copy-\d+)?\.jar)$/.test(path)){payload+=stat.size;payloadAllocated+=stat.blocks*512;}else metadata+=stat.blocks*512;}}return {allocatedBytes:total,logicalBytes:logical,payloadBytes:payload,payloadAllocatedBytes:payloadAllocated,metadataAllocatedBytes:metadata,regularFiles:files};}
function settle(f){f.store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');f.preparation.ledger?.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');}
function free(root){const value=statfsSync(root,{bigint:true});return Number(value.bavail*value.bsize);}
function input(f,order){return {...f.input(order),maximumInputBytes:envelope.sharedInputBytes,maximumOutputBytes:envelope.scratchBytesPerExperiment+65536,scratchBytes:envelope.scratchBytesPerExperiment,...(order===1?{expectedDigest:'sha256:'+'0'.repeat(64)}:{})};}
async function copiedInput(f,order){
 const retained=await retainedCapture(f.root,f.target,f.domain),current=await readHousekeeping(f.root,{target:f.target,maximumBytes:65536},f.domain),id='copy-'+order,path='captures/input-copy-'+order+'.jar';
 const manifest={...retained.manifest,id:randomUUID(),generation:retained.manifest.generation+1,previousDigest:retained.head.digest,payloads:[...retained.manifest.payloads,{id,path,bytes:data.length,digest:bytesDigest(data),kind:'cache',availability:{kind:'present'},pins:[],dependencies:[],requiredBy:[]}]};
 const capture=await publishCapture(f.root,{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest},f.domain),experiment={...current.experiment,manifestDigest:capture.digest,artifacts:[...current.experiment.artifacts,{id,role:'shared-input'}]};
 await publishHousekeeping(f.root,{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),id:randomUUID(),experiment},f.domain);
 // The baseline actually reads this independently written full copy through
 // the same verifier; it is not a fictitious same-name duplicate estimate.
 const full=join(f.root,'incidents',f.target.incidentId,path);writeFileSync(full,data,{flag:'wx',mode:0o600});assert.notEqual(lstatSync(full).ino,lstatSync(join(f.dir,'input.jar')).ino);
 return {target:f.target,payloadId:id};
}
let baseline,optimized,timer,expectedAt=performance.now(),peakAllocated=0;
try{
 const changes={maximumInputBytes:data.length,maximumOutputBytes:envelope.scratchBytesPerExperiment+65536,maximumScratchBytes:envelope.scratchBytesPerExperiment,maximumBytes:envelope.proposedEnvelopes.maximumSingleNativeBatchBytes};
 baseline=await housekeepingFamilyFixture(t,{data,changes:{...changes,enabled:false}});optimized=await housekeepingFamilyFixture(t,{data,changes,backend});
 const originals={baseline:await baseline.domain('incident.get',{contextId:baseline.contextId,incidentId:baseline.parent.ref.id}),optimized:await optimized.domain('incident.get',{contextId:optimized.contextId,incidentId:optimized.parent.ref.id})};
 settle(baseline);settle(optimized);report.initial={baseline:allocation(baseline.root),optimized:allocation(optimized.root),hostAvailableBytes:free(optimized.root)};
 const baselineChildren=[],optimizedChildren=[];
 expectedAt=performance.now()+25;timer=setInterval(()=>{const at=performance.now(),due=expectedAt;expectedAt=at+25;void optimized.domain('context.get',{contextId:optimized.contextId}).then(()=>{if(foreground.length>=8192){foregroundOverflow=true;return;}foreground.push({millis:performance.now()-at,eventLoopLagMillis:Math.max(0,at-due),scheduledToCompletionMillis:Math.max(0,performance.now()-due)});});},25);
 for(let order=1;order<=envelope.cycles;order++){
  const baselineStart=performance.now(),baselineRequest={...input(baseline,order),sharedInput:await copiedInput(baseline,order)};baselineRequest.expectedRevision=baseline.store.read(baseline.contextId).context.revision;
  baselineChildren.push(await baseline.run(baselineRequest));await baseline.background.idle();settle(baseline);
  const start=performance.now(),request=input(optimized,order),result=await optimized.run(request);optimizedChildren.push(result);
  peakAllocated=Math.max(peakAllocated,allocation(optimized.root).allocatedBytes);await optimized.background.idle();settle(optimized);
  const optimizedAllocation=allocation(optimized.root);peakAllocated=Math.max(peakAllocated,optimizedAllocation.allocatedBytes);
  report.cycles.push({order,baseline:{...allocation(baseline.root),producerMillis:start-baselineStart,result:baselineChildren.at(-1)},optimized:{...optimizedAllocation,producerAndMaintenanceMillis:performance.now()-start,result},workingChildren:optimized.preparation.family.saved.children.length,consolidated:optimized.preparation.family.saved.retiredCount,execution:optimized.background.status(),hostAvailableBytes:free(optimized.root)});save();
  console.log('Completed bounded producer/consolidation cycle '+order+'/'+envelope.cycles);
 }
 clearInterval(timer);timer=undefined;await new Promise(resolve=>setImmediate(resolve));
 for(const [name,f,children]of [['baseline',baseline,baselineChildren],['optimized',optimized,optimizedChildren]]){
  for(let i=0;i<children.length;i++){
   const child=children[i],packet=await captureRead(f.root,{target:child.target,payloadIds:['scratch','report'],maximumBytes:65536},f.domain),scratch=packet.payloads.find(row=>row.id==='scratch'),witness=JSON.parse(readFileSync(join(f.root,'incidents',child.target.incidentId,'captures/report.json')));
   assert.equal(witness.matched,i!==0);assert.equal(witness.actualDigest,bytesDigest(data));assert.equal(witness.scratch.digest,child.scratch.digest);
   assert.equal(scratch.declared.kind,name==='optimized'&&i<6?'intentionally-retired':'present');assert.equal(scratch.observation,name==='optimized'&&i<6?'absent':'present-unverified');
   if(scratch.observation!=='absent')assert.equal(bytesDigest(readFileSync(join(f.root,'incidents',child.target.incidentId,'captures/working.bin'))),child.scratch.digest);
  }
  assert.deepEqual(await f.domain('incident.get',{contextId:f.contextId,incidentId:f.parent.ref.id}),originals[name]);
 }
 const end=report.cycles.at(-1),bounds=envelope.proposedEnvelopes,baselineGrowth=report.cycles.map((row,i)=>row.baseline.payloadBytes-(i?report.cycles[i-1].baseline.payloadBytes:report.initial.baseline.payloadBytes)),nativeMillis=nativeTimings.reduce((sum,row)=>sum+row.millis,0),reduction=1-end.optimized.allocatedBytes/end.baseline.allocatedBytes;
 report.measurements={baselineGrowth,allocationReductionFraction:reduction,nativeMillis,nativeTimings:structuredClone(nativeTimings),foregroundSamples:foreground.length,foregroundObservations:foreground,maximumScheduledToCompletionMillis:Math.max(0,...foreground.map(row=>row.scheduledToCompletionMillis)),maximumForegroundMillis:Math.max(0,...foreground.map(row=>row.millis)),maximumObservedEventLoopLagMillis:Math.max(0,...foreground.map(row=>row.eventLoopLagMillis)),sampledOptimizedPeakAllocatedBytes:peakAllocated,latestScratchBytes:optimizedChildren.slice(-2).reduce((sum,row)=>sum+row.scratch.bytes,0),maximumConcurrentNativeCalls:nativeMaximum,nativeConcurrency:'Observed calls from this cooperating controller only; not OS-global exclusion',processResourceUsage:process.resourceUsage()};
 const check=(name,passed,actual,limit)=>report.checks.push({name,passed,actual,limit});
 check('additive full-copy plus scratch growth',baselineGrowth.every(value=>value===bounds.baselinePayloadGrowthBytesPerCycle),baselineGrowth,bounds.baselinePayloadGrowthBytesPerCycle);
 check('selected scratch bound',report.measurements.latestScratchBytes<=bounds.selectedScratchPayloadBytes,report.measurements.latestScratchBytes,bounds.selectedScratchPayloadBytes);
 check('optimized retained allocation',end.optimized.allocatedBytes<=bounds.optimizedRetainedAllocationMaximum,end.optimized.allocatedBytes,bounds.optimizedRetainedAllocationMaximum);
 check('allocation reduction',reduction>=bounds.minimumMeasuredAllocationReductionFraction,reduction,bounds.minimumMeasuredAllocationReductionFraction);
 check('small foreground observation latency',foreground.length>0&&!foregroundOverflow&&report.measurements.maximumScheduledToCompletionMillis<=bounds.foregroundSmallRequestMaximumMillis,report.measurements.maximumScheduledToCompletionMillis,bounds.foregroundSmallRequestMaximumMillis);
 check('finite native work',nativeMillis<=bounds.totalFiniteEffectTimeMaximumMillis,nativeMillis,bounds.totalFiniteEffectTimeMaximumMillis);
 check('cooperating native concurrency',nativeMaximum<=bounds.maximumSubstantialBatchesPerVolume,nativeMaximum,bounds.maximumSubstantialBatchesPerVolume);
 report.measuredProducerIO={sourceBytesRead:report.cycles.length*envelope.sharedInputBytes,scratchBytesWrittenAndReadEach:report.cycles.length*envelope.scratchBytesPerExperiment,baselineAdditionalInputBytesWritten:report.cycles.length*envelope.sharedInputBytes,limitations:'Exact producer-port amounts; native/SQLite/metadata total I/O is not fully instrumented. Process resource counters exclude native child I/O.'};
 // A new consumer reads the original negative and current absence, then does
 // useful new work. This ninth request is outside the declared eight-cycle measurement.
 const original=await readHousekeeping(optimized.root,{target:optimizedChildren[0].target,maximumBytes:65536},optimized.domain);assert.match(original.experiment.resumption.outcome,/mismatch/);assert.match(original.experiment.resumption.limitations.join(' '),/intentionally retired/);
 const resumptionStart=nativeTimings.length,resumed=await optimized.run(input(optimized,9));await optimized.background.idle();assert.equal(resumed.matched,true);report.freshConsumer={originalRecord:original.record,negativeRetained:true,newVerification:resumed,nativeTimings:nativeTimings.slice(resumptionStart)};
 report.nativeEvidence=[];
 for(const name of readdirSync(join(optimized.root,'runtime/housekeeping')).filter(name=>/^effect-.*\.json$/.test(name))){const path=join(optimized.root,'runtime/housekeeping',name),bytes=readFileSync(path),value=JSON.parse(bytes);assert.equal(value.phase,'complete');assert.ok(value.children.every(child=>child.state==='closed'));report.nativeEvidence.push({name,digest:bytesDigest(bytes),value});}
 assert.equal(optimized.preparation.ledger.status().operations.length,0);assert.equal(optimized.preparation.ledger.status().reservations.length,0);report.finalStatus=optimized.background.status();
 report.state=report.checks.every(row=>row.passed)?'passed':'failed-envelope';
}catch(error){report.state='failed';report.failure={message:error.message,code:error.code??null,stack:error.stack};}
finally{
 clearInterval(timer);
 const pending=optimized?.background.status().jobs.filter(job=>job.occurrenceId)??[];
 if(pending.length){report.state='recovery-required';report.retainedFixtureObligations={roots:[baseline?.root,optimized?.root].filter(Boolean),jobs:pending};}
 else for(const fn of cleanup.reverse())try{await fn();}catch(error){report.state='failed-cleanup';report.cleanupFailure={message:error.message};}
 report.finishedAt=new Date().toISOString();save();publishPrivate(outputPath,canonical(report)+'\n');console.log(JSON.stringify({state:report.state,report:outputPath,checks:report.checks}));if(report.state!=='passed')process.exitCode=1;
}
