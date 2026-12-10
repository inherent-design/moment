import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync,lstatSync,readdirSync,existsSync,realpathSync,statfsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {performance} from 'node:perf_hooks';
import {setup,incident,schema,atom} from '../test/helpers.mjs';
import {canonical,bytesDigest,digest,DomainError} from '../runtime/json.mjs';
import {catalogIdentity} from '../runtime/bindings.mjs';
import {replacePrivate,publishPrivate} from '../runtime/private-files.mjs';
import {HousekeepingLedger} from '../runtime/housekeeping-ledger.mjs';
import {acquireHousekeeping,releaseHousekeeping} from '../runtime/housekeeping-coordination.mjs';
import {inspectCaptureCohort,planCaptureCohort,nativeCohort,readCohortMembers} from '../runtime/capture-cohorts.mjs';
import {applyCaptureCohort} from '../runtime/capture-cohort-controller.mjs';
import {captureDirectory,captureRead,retainedCapture} from '../runtime/captures.mjs';

// Explicit scripts/test.mjs --script qualification. Inputs can supply read-only
// copy sources, but all effects remain below this newly owned fixture root.
const [envelopePath,outputPath]=process.argv.slice(2).map(value=>resolve(value));
assert.ok(envelopePath&&outputPath&&!existsSync(outputPath),'Select a predeclared envelope and a new private report');
assert.equal(process.platform,'darwin','Physical effects require the qualified Darwin profile');
const envelopeBytes=readFileSync(envelopePath),envelope=JSON.parse(envelopeBytes),cleanup=[];
assert.equal(envelope.formatVersion,1);assert.ok(['controlled-world','released-copy'].includes(envelope.kind));
assert.ok(Number.isSafeInteger(envelope.minimumFiles)&&envelope.minimumFiles>0);
const report={formatVersion:1,kind:'moment.foreground-cohort-service-qualification/1',state:'running',source:catalogIdentity,runnerDigest:bytesDigest(readFileSync(new URL(import.meta.url))),envelope:{path:envelopePath,digest:bytesDigest(envelopeBytes),value:envelope},startedAt:new Date().toISOString(),phases:{},domain:{},checks:[],limitations:['Owned isolated kernel/store and actual Darwin filesystem work; no primary installation, original-world restoration, or production cleanup.','Foreground probes are authenticated in-process domain calls, not socket/TUI latency.','Read/write counters cover instrumented body work and conservative clone extents; filesystem/kernel/SQLite hardware I/O is not fully observed.','Allocation includes shared APFS blocks. Host free-space changes are concurrent, with exclusive benefit unknown.','Read-only source copying checks root identity/timestamps, not all original body hashes. APFS clone/refcount bookkeeping can change; no original disposal is selected.']};
const save=()=>replacePrivate(outputPath+'.progress.json',canonical(report)+'\n');
save();
let f,ledger,timer,pending=0,foreground=[],nextDue=0,nativeStarts=0,boundaries=0,maximumNative=0,activeNative=0;
const free=path=>{const value=statfsSync(path,{bigint:true});return Number(value.bavail*value.bsize);};
function allocation(path){
 let files=0,directories=0,logicalBytes=0,allocatedBytes=0;
 function visit(at){const value=lstatSync(at);assert.equal(value.isSymbolicLink(),false,'No symbolic fixture membership');allocatedBytes+=value.blocks*512;if(value.isDirectory()){directories++;for(const name of readdirSync(at))visit(join(at,name));}else{assert.equal(value.isFile(),true);files++;logicalBytes+=value.size;}}
 visit(path);return {files,directories,logicalBytes,allocatedBytes};
}
function check(name,passed,actual,expected){report.checks.push({name,passed,actual,expected});}
const phase=async(name,run)=>{const start=performance.now(),cpu=process.cpuUsage();try{return await run();}finally{report.phases[name]={millis:performance.now()-start,controllerCpuMicros:process.cpuUsage(cpu),controllerPeakRssBytes:process.resourceUsage().maxRSS*1024};save();}};
try{
 f=setup({after:fn=>cleanup.push(fn)});const root=realpathSync(f.directory),namespace='coordination/qualification',base=join(root,namespace);mkdirSync(base,{recursive:true});report.ownedRoot=root;report.hostFreeBefore=free(root);assert.ok(report.hostFreeBefore>=envelope.limits.minimumFreeBytes+envelope.limits.maximumMetadataBytes*4);
 const created=f.write('incident.create',{id:randomUUID(),incident});assert.equal(created.ok,true);const target={systemId:f.systemId,contextId:f.contextId,incidentId:created.value.ref.id};
 const shape=schema(f),record=atom(shape),attribution={systemId:f.systemId,contextId:f.contextId,id:record.id};record.value=canonical({purpose:envelope.kind,source:report.envelope.digest,limitations:report.limitations});
 assert.equal(f.write('graph.transact',{changes:[{kind:'record.put',record},{kind:'assertion.put',assertion:{id:randomUUID(),record:attribution,evidence:{sources:[],artifactDigests:[report.envelope.digest],method:'Explicit owned qualification inputs; not an assertion of production disposal'}}}]}).ok,true);
 const evidence={sources:[attribution],artifactDigests:[report.envelope.digest],method:'Owned creator/terminal and loss decisions for this isolated qualification'},roots=[];
 await phase('prepare',async()=>{
  if(envelope.kind==='controlled-world'){
   assert.ok(envelope.files<=150000&&envelope.directories>=1&&envelope.directories<=2048&&envelope.files>=envelope.minimumFiles);
   const selected=join(base,'world');mkdirSync(selected);for(let n=1;n<envelope.directories;n++)mkdirSync(join(selected,'region-'+n));
   const bytes=Buffer.alloc(envelope.fileBytes??32,0x5a);assert.ok(bytes.length<=4096);
   for(let n=0;n<envelope.files;n++){const parent=envelope.directories>1?join(selected,'region-'+(1+n%(envelope.directories-1))):selected;writeFileSync(join(parent,'r.'+n+'.mca'),bytes,{flag:'wx',mode:0o600});}
   roots.push({id:'world',path:namespace+'/world',kind:'task-world',guarantee:'meaning',cutover:'scope',removeEmptyDirectories:true});
  }else{
   assert.ok(envelope.sourceRoots.length>0&&envelope.sourceRoots.length<=8);report.copySources=[];
   for(const [i,source] of envelope.sourceRoots.entries()){
    assert.equal(resolve(source),source);const before=lstatSync(source,{bigint:true});assert.equal(before.isDirectory(),true);assert.equal(before.isSymbolicLink(),false);
    const relative='example-'+i,destination=join(base,relative),copy=spawnSync('/bin/cp',['-cR',source,destination],{encoding:'utf8',timeout:180000,maxBuffer:65536});assert.equal(copy.status,0,copy.stderr);
    const after=lstatSync(source,{bigint:true});for(const key of ['dev','ino','mtimeNs','ctimeNs'])assert.equal(after[key],before[key],'Original root changed during copy');
    report.copySources.push({source,destination,originalIdentity:{dev:String(before.dev),ino:String(before.ino)},copiedBy:'/bin/cp -cR',originalEffects:0});
    assert.notEqual(lstatSync(destination).ino,Number(before.ino));roots.push({id:relative,path:namespace+'/'+relative,kind:'generated',guarantee:'meaning',cutover:'members',removeEmptyDirectories:true});
   }
  }
 });
 const keeper=join(base,'canonical-finding.json'),keeperValue={outcome:'Only obsolete generated inputs were selected',resume:'Use current public products and source; exact old environment replay is withdrawn',source:report.envelope.digest};writeFileSync(keeper,canonical(keeperValue)+'\n',{mode:0o600});const keeperDigest=bytesDigest(readFileSync(keeper)),keepers=[{path:namespace+'/canonical-finding.json',digest:keeperDigest,evidence}];let keeperBytes=lstatSync(keeper).size;
 assert.ok((envelope.sourceReceipts??[]).length<=8);report.retainedCreatorRecords=[];
 for(const [i,source]of(envelope.sourceReceipts??[]).entries()){
  const stat=lstatSync(source.path);assert.ok(stat.isFile()&&!stat.isSymbolicLink()&&stat.size<=262144);const bytes=readFileSync(source.path);assert.equal(bytesDigest(bytes),'sha256:'+source.sha256);keeperBytes+=bytes.length;assert.ok(keeperBytes<=524288);
  const path=namespace+'/retained-creator-'+i+'.json';writeFileSync(join(root,path),bytes,{flag:'wx',mode:0o600});keepers.push({path,digest:bytesDigest(bytes),evidence});report.retainedCreatorRecords.push({original:source.path,path,digest:bytesDigest(bytes),bytes:bytes.length});
 }
 const policy={formatVersion:1,id:randomUUID(),revision:1,enabled:true,target,namespace,roots:roots.map(row=>({...row,role:'released',creator:evidence,terminal:evidence,release:evidence,lossAcknowledged:true,limitations:['Exact fixture bytes and in-place replay intentionally withdrawn; retained finding and useful current inputs remain.']})),exclusions:[],authority:evidence,findings:evidence,continuation:{summary:keeperValue.resume,unresolved:[]},effects:['retire','recover'],limits:envelope.limits,keepers},policyFile=join(root,'cohort-policy.json'),custodyFile=join(root,'cohort-custody.json'),custody={formatVersion:1,id:randomUUID(),revision:1,policyDigest:'',scope:[target],ownerPid:process.pid,participants:['Owned qualification controller and useful disposition consumer'],confirmed:true,unknownWriters:[],exclusions:[],evidence,consumers:{complete:true,readers:[]}};
 const controls=()=>{writeFileSync(policyFile,canonical(policy)+'\n',{mode:0o600});custody.policyDigest=bytesDigest(readFileSync(policyFile));writeFileSync(custodyFile,canonical(custody)+'\n',{mode:0o600});};controls();
 ledger=new HousekeepingLedger(join(root,'runtime/housekeeping/coordination.sqlite'),f.systemId);
 const domain=async(method,input)=>{
  const start=performance.now(),metric=report.domain[method]??={calls:0,requestBytes:0,responseBytes:0,millis:0};metric.calls++;metric.requestBytes+=Buffer.byteLength(canonical(input));
  try{let value;if(method==='housekeeping.status')value={coordinationRevision:ledger.revision(),omittedFields:[],...(input.handleIds?{handles:ledger.observeHandles(input.handleIds)}:{})};else if(method==='housekeeping.acquire')value=await acquireHousekeeping(root,f.systemId,ledger,input,domain);else if(method==='housekeeping.release')value=releaseHousekeeping(ledger,input);else{const reply=f.call(method,input);if(!reply.ok)throw new DomainError(reply.error.code,reply.error.message,reply.error.retry);value=method==='system.describe'?{...reply.value,principalId:f.ownerId}:reply.value;}metric.responseBytes+=Buffer.byteLength(canonical(value));return value;}finally{metric.millis+=performance.now()-start;}
 };
 report.before=roots.reduce((total,row)=>{const data=allocation(join(root,row.path));for(const key of Object.keys(total))total[key]+=data[key];return total;},{files:0,directories:0,logicalBytes:0,allocatedBytes:0});assert.ok(report.before.files>=envelope.minimumFiles);assert.ok(report.before.logicalBytes>=envelope.minimumLogicalBytes);
 const inspected=await phase('inspect',()=>inspectCaptureCohort(root,{formatVersion:6,operation:'inspect',id:randomUUID(),target,policyFile,custodyFile},domain));report.snapshot=inspected.snapshot;assert.equal(inspected.snapshot.coverage,'complete');assert.equal(inspected.snapshot.files,report.before.files);assert.equal(inspected.snapshot.directories,report.before.directories);policy.admittedSnapshotDigest=inspected.snapshot.snapshotDigest;controls();
 const plan=await phase('plan',()=>planCaptureCohort(root,{formatVersion:6,operation:'retire',id:randomUUID(),target,snapshotFile:inspected.snapshotFile,snapshotDigest:inspected.snapshot.snapshotDigest,policyFile,custodyFile},domain));report.planDigest=digest(plan);
 nextDue=performance.now()+250;timer=setInterval(()=>{const due=nextDue;nextDue=performance.now()+250;pending++;void domain('context.get',{contextId:target.contextId}).then(()=>{assert.ok(foreground.length<8192);foreground.push(Math.max(0,performance.now()-due));}).catch(error=>{report.foregroundFailure=String(error);}).finally(()=>pending--);},250);
 report.result=await phase('apply',()=>applyCaptureCohort(root,plan,domain,{backend:async(input,options)=>{maximumNative=Math.max(maximumNative,++activeNative);try{return await nativeCohort(input,{...options,onSpawn:child=>{nativeStarts++;options.onSpawn?.(child);},authorize:async message=>{boundaries++;return options.authorize(message);}});}finally{activeNative--;}}}));
 clearInterval(timer);timer=undefined;while(pending)await new Promise(done=>setImmediate(done));assert.equal(report.result.state,'complete',JSON.stringify(report.result));
 report.controls=allocation(captureDirectory(root,target));report.foreground={samples:foreground.length,maximumMillis:Math.max(0,...foreground),p95Millis:foreground.toSorted((a,b)=>a-b)[Math.floor(foreground.length*.95)]??null};report.native={starts:nativeStarts,maximumConcurrent:maximumNative,boundaries};
 await phase('usefulConsumer',async()=>{
  const current=await retainedCapture(root,target,domain),packet=await captureRead(root,{target,cohort:{operationId:plan.id,limit:64},maximumBytes:65536},domain);assert.ok(packet.cohort.members.length>0);assert.ok(packet.cohort.members.every(row=>row.availability==='intentionally-retired'));report.consumerRead={members:packet.cohort.members.length,nextCursor:packet.cohort.nextCursor};assert.equal(bytesDigest(readFileSync(keeper)),keeperDigest);const finding=JSON.parse(readFileSync(keeper,'utf8'));assert.equal(finding.resume,keeperValue.resume);
  const creatorRecords=report.retainedCreatorRecords.map(source=>{const bytes=readFileSync(join(root,source.path));assert.equal(bytesDigest(bytes),source.digest);const value=JSON.parse(bytes);return {digest:source.digest,state:value.state??null,files:value.files??null,limitations:'Creator metadata remains historically scoped; candidate-copy retirement is not original disposal clearance.'};});
  const next={...atom(shape),value:canonical({action:'Resume from retained current products and findings',basis:current.head.record,unavailable:'Old selected runtime/world replay',finding,creatorRecords})};
  const written=f.write('graph.transact',{changes:[{kind:'record.put',record:next},{kind:'assertion.put',assertion:{id:randomUUID(),record:{...attribution,id:next.id},evidence:{sources:[current.head.record,attribution],method:'Fresh consumer used actual current retirement and canonical retained finding to record its next input path',artifactDigests:[keeperDigest]}}}]});assert.equal(written.ok,true);f.reopen();const read=await domain('graph.query',{contextId:target.contextId,selector:{ids:[next.id],assertionStatus:'asserted'},limit:1});assert.equal(read.items[0].record.value.value,next.value);report.consumer={ref:read.items[0].record.ref,digest:read.items[0].record.digest,findingDigest:keeperDigest,readbackAfterStoreReopen:true,limitations:['Bounded continuation consumer; no graphical renderer, old full-environment replay, or primary-owner adoption is claimed.']};
 });
 for(const selected of roots)assert.equal(existsSync(join(root,selected.path)),false,'Every explicitly selected root closed');assert.equal(ledger.status().holders.length,0);assert.equal(readCohortMembers(inspected.snapshot,{limit:1}).members.length,1);
 check('complete original membership',report.result.confirmed===report.before.files,report.result.confirmed,report.before.files);
 check('single persistent native worker',nativeStarts===1&&maximumNative===1,report.native,{starts:1,maximumConcurrent:1});
 check('active work envelope',report.phases.apply.millis<=envelope.maximumApplyMillis,report.phases.apply.millis,envelope.maximumApplyMillis);
 check('foreground response',foreground.length>0&&!report.foregroundFailure&&report.foreground.maximumMillis<=envelope.maximumForegroundMillis,report.foreground,envelope.maximumForegroundMillis);
 check('retained metadata envelope',report.controls.logicalBytes*2<=envelope.limits.maximumStoreBytes,report.controls,envelope.limits.maximumStoreBytes);
 check('no loss-mode target body reads',report.result.metrics.readBytes===keeperBytes,report.result.metrics.readBytes,'Only retained canonical/creator metadata is hashed by the final native check; inspection hashes it separately');
 report.hostFreeAfter=free(root);report.hostFreeDelta=report.hostFreeAfter-report.hostFreeBefore;report.state=report.checks.every(row=>row.passed)?'passed':'failed-envelope';
}catch(error){report.state='failed';report.failure={code:error.code??null,message:error.message,stack:error.stack};}
finally{
 clearInterval(timer);ledger?.close();
 if(report.state==='passed'){for(const fn of cleanup.reverse())await fn();report.ownedCleanup='complete';}
 else report.ownedCleanup='retained for original-operation diagnosis; no cleanup or native retry';
 report.finishedAt=new Date().toISOString();save();publishPrivate(outputPath,canonical(report)+'\n');console.log(JSON.stringify({state:report.state,report:outputPath,phases:report.phases,checks:report.checks,failure:report.failure}));if(report.state!=='passed')process.exitCode=1;
}
