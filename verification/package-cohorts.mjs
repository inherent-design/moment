import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync,realpathSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';

/** All product code, schema checks and native closure resolve inside the exact
 * production-only recipient. No source checkout or primary service is used. */
export async function qualifyPackagedCohorts({installed,home,bin,recipient,description,contextId,domain,run}){
 const {canonical,bytesDigest,digest}=await import(pathToFileURL(join(installed,'runtime/json.mjs'))),{createManaged}=await import(pathToFileURL(join(installed,'runtime/managed.mjs'))),{readCaptureHead}=await import(pathToFileURL(join(installed,'runtime/captures.mjs'))),managed=createManaged({root:home}),root=realpathSync(home);
 const call=async(method,input)=>{const result=await domain.call(method,input);assert.equal(result.ok,true,method+': '+JSON.stringify(result));return result.value;};
 const write=async(method,input)=>call(method,{contextId,expectedRevision:(await call('context.get',{contextId})).revision,idempotencyKey:randomUUID(),...input});
 const described=await call('system.describe',{protocolVersion:'0.1',includeCapabilities:true,includeCohorts:true});assert.equal(described.captureCohorts,'indexed-v1');assert.equal(described.captureAdmission,'scoped-v1');
 const shape={type:'string'},schema={name:'package.cohort-input',version:'1',digest:digest(shape)};await write('schema.publish',{schema,document:shape});const record={systemId:description.systemId,contextId,id:randomUUID()};
 await write('graph.transact',{changes:[{kind:'record.put',record:{kind:'atom',id:record.id,schema,value:'Owned generated frame/runtime copies; retain exact installed product input and canonical finding.'}},{kind:'assertion.put',assertion:{id:randomUUID(),record,evidence:{sources:[],artifactDigests:[],method:'Observed owned recipient fixture creation and release'}}}]});
 const evidence={sources:[record],artifactDigests:[],method:'Exact installed-recipient creator, terminal and intentional fixture-replay loss'},id=randomUUID(),incident={purpose:'Qualify indexed foreground work without resuming its resting producer',completionCriteria:['Current findings, original exact input, retired frames and useful continuation'],status:'resting',continuation:[]};await write('incident.create',{id,incident,evidence});const target={systemId:description.systemId,contextId,incidentId:id},before=await call('incident.get',{contextId,incidentId:id});
 const namespace='coordination/package-cohort',base=join(root,namespace);for(const name of ['frames','binary-copy','input'])mkdirSync(join(base,name),{recursive:true,mode:0o700});
 const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64');for(let n=0;n<80;n++)writeFileSync(join(base,'frames',String(n).padStart(6,'0')+'.png'),image,{mode:0o600});
 const product=readFileSync(join(installed,'package.json'));writeFileSync(join(base,'binary-copy','installed-manifest.bin'),product,{mode:0o600});writeFileSync(join(base,'input','installed-manifest.bin'),product,{mode:0o600});const finding=Buffer.from('Use the retained installed product input; exhaustive encoded-frame replay is withdrawn.\n');writeFileSync(join(base,'finding.txt'),finding,{mode:0o600});
 const limits={residentMembers:128,residentBytes:262144,chunkFiles:128,chunkBytes:16777216,targetChunkMillis:1500,maximumMillis:120000,maximumActiveMillis:360000,maximumRssBytes:536870912,maximumStoreBytes:268435456,recoveryReserveMillis:1000,maximumMetadataBytes:8388608,maximumLogicalBytes:67108864,maximumReadBytes:67108864,maximumWriteBytes:67108864,minimumFreeBytes:0,maximumScratchBytes:16777216,readBytesPerSecond:16777216,writeBytesPerSecond:16777216,cpuMillisPerSecond:500};
 const role={role:'released',creator:evidence,terminal:evidence,release:evidence,lossAcknowledged:true,limitations:['Old paths/inodes and exhaustive encoded sequence replay are withdrawn; exact installed input survives independently.']},policy={formatVersion:1,id:randomUUID(),revision:1,enabled:true,target,namespace,roots:[{...role,id:'frames',path:namespace+'/frames',kind:'generated',guarantee:'meaning',removeEmptyDirectories:true},{...role,id:'compiled',path:namespace+'/binary-copy',kind:'generated',guarantee:'exact',sourceRoot:namespace+'/input'}],exclusions:[],authority:evidence,findings:evidence,continuation:{summary:'Resume from retained product input and finding; select exact materialization only when needed',unresolved:[]},effects:['retire','recover','materialize'],limits,keepers:[{path:namespace+'/finding.txt',digest:bytesDigest(finding),evidence}]};
 const policyFile=join(root,'package-cohort-policy.json'),custodyFile=join(root,'package-cohort-custody.json'),custody={formatVersion:1,id:randomUUID(),revision:1,policyDigest:'',scope:[target],ownerPid:process.pid,participants:['Owned installed-recipient writer and fresh consumer'],confirmed:true,unknownWriters:[],exclusions:[],evidence,consumers:{complete:true,readers:[]}};
 const controls=()=>{writeFileSync(policyFile,canonical(policy)+'\n',{mode:0o600});custody.policyDigest=bytesDigest(readFileSync(policyFile));writeFileSync(custodyFile,canonical(custody)+'\n',{mode:0o600});};controls();
 const command=(operation,input)=>{const path=join(root,'package-cohort-'+operation+'-'+randomUUID()+'.json');writeFileSync(path,canonical(input)+'\n',{mode:0o600});const result=JSON.parse(run(bin,['captures',operation,'--file',path,'--json'],recipient));assert.equal(result.ok,true,JSON.stringify(result));return result.value;};
 const inspected=command('cohort-inspect',{formatVersion:6,operation:'inspect',id:randomUUID(),target,policyFile,custodyFile});assert.equal(inspected.snapshot.coverage,'complete');assert.equal(inspected.snapshot.files,81);policy.admittedSnapshotDigest=inspected.snapshot.snapshotDigest;controls();
 const request={formatVersion:6,operation:'retire',id:randomUUID(),target,snapshotFile:inspected.snapshotFile,snapshotDigest:inspected.snapshot.snapshotDigest,policyFile,custodyFile},plan=command('plan',request);
 if(process.platform!=='darwin'){
  let refusal;try{command('apply',plan);}catch(error){refusal=JSON.parse(String(error.stdout));}assert.equal(refusal?.ok,false);assert.equal(refusal.error.code,'CAPABILITY_UNAVAILABLE');assert.equal(readCaptureHead(root,target),undefined);assert.equal(readFileSync(join(base,'binary-copy','installed-manifest.bin')).equals(product),true);
  return {state:'metadata-qualified-effects-unavailable',snapshotDigest:inspected.snapshot.snapshotDigest,files:81,platform:process.platform,refusal:refusal.error.code};
 }
 const retired=command('apply',plan);assert.equal(retired.state,'complete');assert.equal(retired.confirmed,81);assert.equal(existsSync(join(base,'frames')),false);assert.equal(existsSync(join(base,'binary-copy','installed-manifest.bin')),false);
 const strict=await managed.call('captures.read',{target,maximumBytes:65536});assert.equal(strict.ok,false);assert.equal(strict.error.details.reason,'INDEXED_COHORT_READER_REQUIRED');
 let cursor=0;
 do{
  const read=JSON.parse(run(bin,['captures','read','--context',contextId,'--incident',id,'--cohort',canonical({operationId:plan.id,limit:64,cursor}),'--maximum-bytes','65536','--json'],recipient));
  assert.equal(read.ok,true);assert.ok(Buffer.byteLength(canonical(read.value))<=65536);
  const {members,progress,service,nextCursor}=read.value.cohort;
  assert.ok(members.length>0&&members.length<=64);assert.equal(progress.state,'effects-complete');assert.equal(service.native.recordedPhase,'terminal');
  assert.equal(service.accounting.profileDigest,progress.resourceProfile.digest);
  for(const {member} of members)assert.equal(member.position,cursor++);
  assert.equal(nextCursor,cursor<81?cursor:undefined);
 }while(cursor<81);
 assert.equal(cursor,81);
 const materialize=command('plan',{...request,id:randomUUID(),operation:'materialize',sourceOperation:plan.id,members:['compiled:installed-manifest.bin']}),restored=command('apply',materialize);assert.equal(restored.state,'complete');assert.equal(restored.confirmed,1);
 const current=JSON.parse(readFileSync(join(base,'binary-copy','installed-manifest.bin'),'utf8'));assert.equal(current.version,description.implementationVersion);assert.equal(bytesDigest(readFileSync(join(base,'input','installed-manifest.bin'))),bytesDigest(product));assert.equal(readFileSync(join(base,'finding.txt')).equals(finding),true);assert.deepEqual(await call('incident.get',{contextId,incidentId:id}),before);
 const replay=command('reconcile',materialize);assert.equal(replay.operationId,materialize.id);assert.equal(replay.state,'complete');
 return {state:'passed',snapshotDigest:inspected.snapshot.snapshotDigest,files:81,retirement:retired.operationId,materialization:restored.operationId,restingIncidentPreserved:true,installedVersionUsed:current.version,strictReaderRefusal:strict.error.code,nativeMetrics:retired.metrics};
}
