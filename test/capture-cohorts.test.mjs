import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,mkdirSync,writeFileSync,readFileSync,rmSync,lstatSync,symlinkSync,linkSync,chmodSync,readdirSync,renameSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {nativeCohort,readCohortMembers,readCohortProgress,cohortAdmission,sameCohortAdmission,inspectCaptureCohort,planCaptureCohort} from '../runtime/capture-cohorts.mjs';
import {setup,incident,schema,atom} from './helpers.mjs';
import {canonical,bytesDigest,DomainError} from '../runtime/json.mjs';
import {digest} from '../runtime/json.mjs';
import {captureLock,captureDirectory} from '../runtime/captures.mjs';
import {captureRead,retainedCapture,publishCapture} from '../runtime/captures.mjs';
import {applyCaptureCohort} from '../runtime/capture-cohort-controller.mjs';
import {appendCohortCatalogue,readCatalogueOperation,protectCohortSources} from '../runtime/capture-cohort-catalogue.mjs';
import {HousekeepingLedger} from '../runtime/housekeeping-ledger.mjs';
import {acquireHousekeeping,releaseHousekeeping} from '../runtime/housekeeping-coordination.mjs';
import {housekeepingFixture} from './housekeeping-fixture.mjs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const limits={residentMembers:256,residentBytes:1048576,chunkFiles:32,chunkBytes:1073741824,targetChunkMillis:500,maximumMillis:60000,maximumActiveMillis:240000,maximumRssBytes:536870912,maximumStoreBytes:1073741824,recoveryReserveMillis:1000,maximumMetadataBytes:67108864,maximumLogicalBytes:1073741824,maximumReadBytes:1073741824,maximumWriteBytes:1073741824,minimumFreeBytes:0,maximumScratchBytes:67108864,readBytesPerSecond:67108864,writeBytesPerSecond:16777216,cpuMillisPerSecond:500};
function fixture(t,files=129){
 const root=realpathSync(mkdtempSync(join(tmpdir(),'moment-cohort-')));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const selected=join(root,'selected');mkdirSync(selected);
 for(let i=0;i<files;i++)writeFileSync(join(selected,'member-'+String(i).padStart(6,'0')),Buffer.alloc(i%32,37));
 return {root,selected,input:{formatVersion:1,operation:'index',id:randomUUID(),target:{systemId:randomUUID(),contextId:randomUUID(),incidentId:randomUUID()},namespace:'captures',indexPath:join(root,'index.sqlite'),roots:[{id:'selected',path:selected,kind:'generated',guarantee:'meaning'}],exclusions:[],limits,policyDigest:'sha256:'+'1'.repeat(64),custodyDigest:'sha256:'+'2'.repeat(64),evidence:{sources:[],artifactDigests:[],method:'Controlled owned membership fixture'}}};
}

test('immutable index pages complete membership beyond the old64 boundary without reading loss-mode bodies',async t=>{
 const f=fixture(t),snapshot=await nativeCohort(f.input);assert.equal(snapshot.coverage,'complete',JSON.stringify(snapshot));assert.equal(snapshot.files,129);assert.equal(snapshot.directories,1);assert.equal(snapshot.metrics.readBytes,0);assert.equal(snapshot.roots[0].scopeEligible,true);
 let cursor=0,total=0;const ids=new Set();
 do{const page=readCohortMembers(snapshot,{cursor,limit:17,maximumBytes:16384});assert.ok(page.members.length<=17);assert.ok(page.bytes<=16384);for(const row of page.members){assert.equal(row.before.digestObservation,'not-read');assert.equal(row.before.sha256,undefined);assert.ok(!ids.has(row.id));ids.add(row.id);}total+=page.members.length;cursor=page.nextCursor;}while(cursor!==undefined);
 assert.equal(total,129);assert.equal(lstatSync(f.input.indexPath).mode&0o222,0);assert.equal(readFileSync(join(f.selected,'member-000000')).length,0);
 await assert.rejects(nativeCohort(f.input),/File exists/);
});

test('partial membership remains inspectable and reports the actual cutoff, not complete coverage',async t=>{
 const f=fixture(t,8),snapshot=await nativeCohort({...f.input,limits:{...limits,maximumFiles:3}});assert.equal(snapshot.coverage,'partial');assert.equal(snapshot.files,3);assert.match(snapshot.limitations.join('\n'),/cutoff/);assert.equal(snapshot.roots[0].files,3);assert.equal(readCohortMembers(snapshot).members.length,3);
});

test('SQLite refuses index growth at its allocation ceiling and still retains an addressable partial header',async t=>{
 const f=fixture(t,400),maximumMetadataBytes=131072,snapshot=await nativeCohort({...f.input,limits:{...limits,maximumMetadataBytes}});
 assert.equal(snapshot.coverage,'partial',JSON.stringify(snapshot));assert.match(snapshot.limitations.join('\n'),/full|budget/i);assert.ok(lstatSync(f.input.indexPath).size<=maximumMetadataBytes);assert.equal(readCohortMembers(snapshot,{limit:4096}).members.length,snapshot.files);assert.equal(readdirSync(f.selected).length,400);
});

test('streamed literal intake selects only named files without walking mixed surrounding contents',async t=>{
 const f=fixture(t,129),unselected=join(f.selected,'unselected-link');symlinkSync('/not-selected',unselected);
 const source=join(f.root,'selection.jsonl'),bytes=Buffer.from(Array.from({length:129},(_,i)=>canonical({rootId:'selected',path:'member-'+String(i).padStart(6,'0')})+'\n').join(''));writeFileSync(source,bytes,{mode:0o600});
 const snapshot=await nativeCohort({...f.input,membership:{formatVersion:1,path:source,digest:bytesDigest(bytes),rows:129}});
 assert.equal(snapshot.coverage,'complete',JSON.stringify(snapshot));assert.equal(snapshot.files,129);assert.equal(snapshot.membershipKind,'files');assert.equal(snapshot.roots[0].scopeEligible,false);assert.equal(lstatSync(unselected).isSymbolicLink(),true);assert.equal(snapshot.metrics.readBytes,0);
 const g=fixture(t,2),selection=join(g.root,'selection.jsonl'),repeated=canonical({rootId:'selected',path:'member-000001'})+'\n';writeFileSync(selection,repeated+repeated,{mode:0o600});
 const duplicate=await nativeCohort({...g.input,membership:{formatVersion:1,path:selection,digest:bytesDigest(repeated+repeated),rows:2}});assert.equal(duplicate.coverage,'partial');assert.match(duplicate.limitations.join('\n'),/UNIQUE/);
});

test('literal intake refuses changed bytes, traversal, exclusions and incomplete rows without claiming tree coverage',async t=>{
 for(const kind of ['digest','traversal','exclusion','incomplete']){
  const f=fixture(t,2),source=join(f.root,'selection.jsonl'),line=canonical({rootId:'selected',path:kind==='traversal'?'../outside':'member-000001'})+(kind==='incomplete'?'':'\n');writeFileSync(source,line,{mode:0o600});
  const snapshot=await nativeCohort({...f.input,exclusions:kind==='exclusion'?[join(f.selected,'member-000001')]:[],membership:{formatVersion:1,path:source,digest:bytesDigest(kind==='digest'?'wrong':line),rows:1}});assert.equal(snapshot.coverage,'partial',kind);assert.equal(snapshot.membershipKind,'files');assert.equal(snapshot.roots[0].scopeEligible,false);
 }
});

test('exclusions preserve bytes and disable whole-scope eligibility',async t=>{
 const f=fixture(t,2),kept=join(f.selected,'member-000001'),snapshot=await nativeCohort({...f.input,exclusions:[kept]});assert.equal(snapshot.coverage,'complete');assert.equal(snapshot.files,1);assert.equal(snapshot.roots[0].scopeEligible,false);assert.equal(readFileSync(kept).length,1);
});

test('canonical keeper bytes are verified independently and physical aliases stay excluded',async t=>{
 const f=fixture(t,2),keeper=join(f.selected,'member-000001'),expected=bytesDigest(readFileSync(keeper));
 const snapshot=await nativeCohort({...f.input,keepers:[{path:keeper,digest:expected}]});
 assert.equal(snapshot.coverage,'partial');assert.match(snapshot.limitations.join('\n'),/keeper/i);
 const g=fixture(t,2),kept=join(g.selected,'member-000001');
 const complete=await nativeCohort({...g.input,exclusions:[kept],keepers:[{path:kept,digest:bytesDigest(readFileSync(kept))}]});
 assert.equal(complete.coverage,'complete',JSON.stringify(complete));assert.equal(complete.files,1);assert.equal(complete.metrics.readBytes,2);assert.equal(readFileSync(kept).length,1);
 const h=fixture(t,1),external=join(h.root,'kept');writeFileSync(external,'Canonical');
 const refused=await nativeCohort({...h.input,keepers:[{path:external,digest:bytesDigest(Buffer.from('wrong'))}]});assert.equal(refused.coverage,'partial');assert.match(refused.limitations.join('\n'),/keeper bytes/i);
});

test('changed keeper stops whole-root cutover before any selected world path moves', {skip:process.platform!=='darwin'},async t=>{
 const f=fixture(t,2),keeper=join(f.root,'canonical');writeFileSync(keeper,'Keep');f.input.roots[0].kind='task-world';f.input.roots[0].cutover='scope';f.input.keepers=[{path:keeper,digest:bytesDigest(readFileSync(keeper))}];
 const snapshot=await nativeCohort(f.input);assert.equal(snapshot.coverage,'complete');
 const policyFile=join(f.root,'policy.json'),custodyFile=join(f.root,'custody.json'),policy={enabled:true,effects:['retire','recover'],admittedSnapshotDigest:snapshot.snapshotDigest,limits},custody={confirmed:true,unknownWriters:[],ownerPid:process.pid};writeFileSync(policyFile,canonical(policy),{mode:0o600});writeFileSync(custodyFile,canonical(custody),{mode:0o600});
 const plan={formatVersion:6,id:randomUUID(),operation:'retire',target:f.input.target,snapshot},planDigest=digest(plan),release=captureLock(f.root,plan.target,{operationDigest:planDigest});
 writeFileSync(keeper,'New canonical');
 try{const result=await nativeCohort({formatVersion:1,operation:'run',plan,planDigest,policyFile,custodyFile,policyDigest:bytesDigest(readFileSync(policyFile)),custodyDigest:bytesDigest(readFileSync(custodyFile)),controllerPid:process.pid,scopeLock:join(captureDirectory(f.root,plan.target),'scope.lock'),statePath:join(f.root,'state.sqlite'),limits,reconcile:false},{authorize:async()=>({chunkFiles:32})});assert.equal(result.state,'needs-recovery');assert.equal(result.confirmed,0);assert.equal(readdirSync(f.selected).length,2);assert.equal(readFileSync(keeper,'utf8'),'New canonical');}finally{release();}
});

test('symbolic, hardlinked and physical-alias membership cannot become an admitted complete snapshot',async t=>{
 for(const kind of ['symlink','hardlink','duplicate-root']){
  const f=fixture(t,1);let input=f.input;
  if(kind==='symlink')symlinkSync(join(f.selected,'member-000000'),join(f.selected,'alias'));
  else if(kind==='hardlink')linkSync(join(f.selected,'member-000000'),join(f.selected,'alias'));
  else input={...input,roots:[...input.roots,{...input.roots[0],id:'alias'}]};
  const snapshot=await nativeCohort(input);assert.equal(snapshot.coverage,'partial',kind);assert.ok(snapshot.limitations.length>1);
 }
});

test('page reader refuses index replacement or byte mutation before trusting its immutable membership',async t=>{
 const f=fixture(t,4),snapshot=await nativeCohort(f.input);assert.throws(()=>readCohortMembers(snapshot,{cursor:-1}),{code:'LIMIT_EXCEEDED'});assert.throws(()=>readCohortMembers(snapshot,{limit:4097}),{code:'LIMIT_EXCEEDED'});
 const changed=structuredClone(snapshot);changed.roots[0].cutover='scope';assert.throws(()=>readCohortMembers(changed),{code:'IDENTITY_CONFLICT'});
 chmodSync(f.input.indexPath,0o600);writeFileSync(f.input.indexPath,'replacement');assert.throws(()=>readCohortMembers(snapshot),{code:'IDENTITY_CONFLICT'});
});

test('immutable cold catalogue keeps earlier operations addressable beyond the bounded hot header',async t=>{
 const f=fixture(t,1),snapshot=await nativeCohort(f.input);let manifest,first;
 for(let i=0;i<12;i++){
  const summary={snapshotId:snapshot.id,snapshotDigest:snapshot.snapshotDigest,snapshot,operationId:randomUUID(),planDigest:digest({i}),operation:'retire',state:'complete'};first??=summary;
  const cohortCatalogue=appendCohortCatalogue(f.root,f.input.target,manifest,summary,randomUUID());manifest={cohortCatalogue,cohorts:[summary]};
 }
 assert.equal(manifest.cohortCatalogue.operations,12);assert.deepEqual(readCatalogueOperation(f.root,f.input.target,manifest,{operationId:first.operationId}),first);
 assert.equal(readCatalogueOperation(f.root,f.input.target,manifest).operationId,manifest.cohorts[0].operationId);
 const historical=structuredClone(manifest);historical.cohortCatalogue.identity.size++;assert.throws(()=>readCatalogueOperation(f.root,f.input.target,historical),{code:'IDENTITY_CONFLICT'});
 chmodSync(manifest.cohortCatalogue.path,0o600);writeFileSync(manifest.cohortCatalogue.path,'replaced');assert.throws(()=>readCatalogueOperation(f.root,f.input.target,manifest),{code:'IDENTITY_CONFLICT'});
});

test('current exact retirement sources stay pinned until a current materialization replaces the retired member mapping',async t=>{
 const f=fixture(t,1),source=join(f.root,'source');mkdirSync(source);writeFileSync(join(source,'member-000000'),Buffer.alloc(0));Object.assign(f.input.roots[0],{guarantee:'exact',sourceRoot:source});
 const snapshot=await nativeCohort(f.input);assert.equal(snapshot.coverage,'complete',JSON.stringify(snapshot));
 const original={snapshotId:snapshot.id,snapshotDigest:snapshot.snapshotDigest,snapshot,operationId:randomUUID(),planDigest:digest({test:'original'}),operation:'retire',state:'complete'},id=randomUUID(),cohortCatalogue=appendCohortCatalogue(f.root,f.input.target,undefined,original,id),manifest={cohortCatalogue,cohorts:[original]};
 const candidate=await nativeCohort({...f.input,id:randomUUID(),indexPath:join(f.root,'source-index.sqlite'),roots:[{id:'source',path:source,kind:'generated',guarantee:'meaning'}]});
 assert.throws(()=>protectCohortSources(f.root,f.input.target,manifest,candidate),{code:'FORBIDDEN'});
 const materialized={...original,operationId:randomUUID(),planDigest:digest({test:'materialized'}),operation:'materialize'},next={cohorts:[materialized],cohortCatalogue:appendCohortCatalogue(f.root,f.input.target,manifest,materialized,randomUUID())};
 assert.doesNotThrow(()=>protectCohortSources(f.root,f.input.target,next,candidate));assert.equal(readFileSync(join(source,'member-000000')).length,0);
});

async function domainFixture(t){
 const f=setup(t),created=f.write('incident.create',{id:randomUUID(),incident});assert.equal(created.ok,true);
 const target={systemId:f.systemId,contextId:f.contextId,incidentId:created.value.ref.id},shape=schema(f),record=atom(shape),assertionId=randomUUID();
 assert.equal(f.write('graph.transact',{changes:[{kind:'record.put',record},{kind:'assertion.put',assertion:{id:assertionId,record:{systemId:f.systemId,contextId:f.contextId,id:record.id},evidence:{sources:[],artifactDigests:[],method:'Owned current source'}}}]}).ok,true);
 const evidence={sources:[{systemId:f.systemId,contextId:f.contextId,id:record.id}],artifactDigests:[],method:'Reviewed creator, outcome and explicit raw loss'},dir=realpathSync(f.directory),selected=join(dir,'coordination','owned','old');mkdirSync(selected,{recursive:true});writeFileSync(join(selected,'member'),'owned');
 const policy={formatVersion:1,id:randomUUID(),revision:1,enabled:true,target,namespace:'coordination/owned',roots:[{id:'old',path:'coordination/owned/old',kind:'generated',guarantee:'meaning',role:'released',creator:evidence,terminal:evidence,release:evidence,lossAcknowledged:true,limitations:['Exact old bytes and in-place replay intentionally withdrawn.']}],exclusions:[],authority:evidence,findings:evidence,continuation:{summary:'Retain the bounded historical finding',unresolved:[]},effects:['retire','recover'],limits,keepers:[]};
 const policyFile=join(dir,'policy.json'),custodyFile=join(dir,'custody.json');writeFileSync(policyFile,canonical(policy)+'\n',{mode:0o600});const custody={formatVersion:1,id:randomUUID(),revision:1,policyDigest:bytesDigest(readFileSync(policyFile)),scope:[target],ownerPid:process.pid,participants:['Owned fixture'],confirmed:true,unknownWriters:[],exclusions:[],evidence,consumers:{complete:true,readers:[]}};writeFileSync(custodyFile,canonical(custody)+'\n',{mode:0o600});
 const ledger=new HousekeepingLedger(join(dir,'runtime/housekeeping/coordination.sqlite'),f.systemId);t.after(()=>ledger.close());
 let queries=0;const domain=async(method,input)=>{if(method==='housekeeping.status')return {coordinationRevision:ledger.revision(),omittedFields:[],...(input.handleIds?{handles:ledger.observeHandles(input.handleIds)}:{})};if(method==='housekeeping.acquire')return acquireHousekeeping(dir,f.systemId,ledger,input,domain);if(method==='housekeeping.release')return releaseHousekeeping(ledger,input);if(method==='graph.query')queries++;const reply=f.call(method,input);if(!reply.ok)throw new DomainError(reply.error.code,reply.error.message,reply.error.retry);return method==='system.describe'?{...reply.value,principalId:f.ownerId}:reply.value;};
 return {...f,root:dir,target,policy,custody,policyFile,custodyFile,assertionId,domain,ledger,get queries(){return queries;}};
}

function admitSnapshot(f,snapshot){
 assert.equal(snapshot.coverage,'complete');f.policy.admittedSnapshotDigest=snapshot.snapshotDigest;
 writeFileSync(f.policyFile,canonical(f.policy)+'\n');f.custody.policyDigest=bytesDigest(readFileSync(f.policyFile));writeFileSync(f.custodyFile,canonical(f.custody)+'\n');
}

async function registeredCohortFixture(t){
 const f=await housekeepingFixture(t),root=realpathSync(f.directory),ledger=new HousekeepingLedger(join(root,'runtime/housekeeping/coordination.sqlite'),f.systemId);t.after(()=>ledger.close());
 const domain=async(method,input)=>{if(method==='housekeeping.status')return {coordinationRevision:ledger.revision(),omittedFields:[],...(input.handleIds?{handles:ledger.observeHandles(input.handleIds)}:{})};if(method==='housekeeping.acquire')return acquireHousekeeping(root,f.systemId,ledger,input,domain);if(method==='housekeeping.release')return releaseHousekeeping(ledger,input);const value=await f.domain(method,input);return method==='system.describe'?{...value,principalId:f.ownerId}:value;};
 const before=await retainedCapture(root,f.target,domain),manifest=structuredClone(before.manifest);mkdirSync(join(f.dir,'old'));renameSync(join(f.dir,'input.jar'),join(f.dir,'old/input.jar'));manifest.id=randomUUID();manifest.generation++;manifest.previousDigest=before.head.digest;manifest.payloads.find(row=>row.id==='input').path='captures/old/input.jar';
 const publication=await publishCapture(root,{contextId:f.contextId,expectedRevision:(await domain('context.get',{contextId:f.contextId})).revision,idempotencyKey:randomUUID(),manifest},domain),evidence={sources:[publication.record],method:'Owned current preservation and explicit loss judgment',artifactDigests:[publication.digest]};
 const legacyPolicyFile=join(root,'legacy-policy.json'),legacyCustodyFile=join(root,'legacy-custody.json'),legacyPolicy={formatVersion:1,id:randomUUID(),revision:1,enabled:true,effects:['retire','recover'],scope:[f.target],kinds:['cache'],maximumFiles:64,maximumBytes:1048576,authority:evidence,retention:[{target:f.target,manifestDigest:publication.digest,payloads:[{id:'input',guarantee:'meaning',lossAcknowledged:true,limitations:['Original fixture replay intentionally withdrawn; independent negative and report stay.'],evidence}],claims:[]}]};
 const policyFile=join(root,'cohort-policy.json'),custodyFile=join(root,'cohort-custody.json'),policy={formatVersion:1,id:randomUUID(),revision:1,enabled:true,target:f.target,namespace:'captures',roots:[{id:'old',path:'captures/old',kind:'generated',guarantee:'meaning',role:'released',creator:evidence,terminal:evidence,release:evidence,lossAcknowledged:true,limitations:['Exact old staging and in-place replay withdrawn.']}],exclusions:[],authority:evidence,findings:evidence,continuation:{summary:'Keep the actual original negative and canonical input purpose',unresolved:[]},effects:['retire','recover'],limits,keepers:[{path:'captures/report.txt',digest:bytesDigest(readFileSync(join(f.dir,'report.txt'))),evidence}],legacy:{policyFile:legacyPolicyFile,custodyFile:legacyCustodyFile,manifestDigest:publication.digest}},custody={formatVersion:1,id:randomUUID(),revision:1,policyDigest:'',scope:[f.target],ownerPid:process.pid,participants:['Owned current operator and disposition-aware consumer'],confirmed:true,unknownWriters:[],exclusions:[],evidence,consumers:{complete:true,readers:[]}};
 const save=()=>{writeFileSync(legacyPolicyFile,canonical(legacyPolicy),{mode:0o600});writeFileSync(legacyCustodyFile,canonical({...custody,policyDigest:bytesDigest(readFileSync(legacyPolicyFile))}),{mode:0o600});writeFileSync(policyFile,canonical(policy),{mode:0o600});custody.policyDigest=bytesDigest(readFileSync(policyFile));writeFileSync(custodyFile,canonical(custody),{mode:0o600});};save();
 const result=await inspectCaptureCohort(root,{formatVersion:6,operation:'inspect',id:randomUUID(),target:f.target,policyFile,custodyFile},domain);
 const ready={...f,root,ledger,domain,policy,custody,policyFile,custodyFile,legacyPolicy,legacyPolicyFile,save,publication,snapshot:result.snapshot};admitSnapshot(ready,result.snapshot);
 const request={formatVersion:6,operation:'retire',id:randomUUID(),target:f.target,snapshotFile:result.snapshotFile,snapshotDigest:result.snapshot.snapshotDigest,policyFile,custodyFile};return {...ready,request};
}

test('legacy intake preserves original claim obligations and requires an explicit legacy loss review',async t=>{
 const f=await registeredCohortFixture(t),legacy=f.policy.legacy;delete f.policy.legacy;f.save();await assert.rejects(planCaptureCohort(f.root,f.request,f.domain),{code:'IDENTITY_CONFLICT'});
 f.policy.legacy=legacy;f.save();f.legacyPolicy.retention[0].payloads=[];f.save();await assert.rejects(planCaptureCohort(f.root,f.request,f.domain),{code:'FORBIDDEN'});
});

test('prior managed readers block selected cutover, new readers see pending state, and disjoint findings remain usable', {skip:process.platform!=='darwin'},async t=>{
 const f=await registeredCohortFixture(t),plan=await planCaptureCohort(f.root,f.request,f.domain);assert.equal(plan.legacyReview.intersections,1);
 const acquire=(payloadIds,manifestDigest=f.publication.digest)=>f.domain('housekeeping.acquire',{kind:'artifacts',target:f.target,manifestDigest,payloadIds,mode:'read',holder:'Actual old consumer',expectedRevision:f.ledger.revision(),idempotencyKey:randomUUID()});
 const held=await acquire(['input']);let nativeRuns=0;const backend=async(...args)=>{nativeRuns++;return nativeCohort(...args);};
 await assert.rejects(applyCaptureCohort(f.root,plan,f.domain,{backend}),{code:'CAPABILITY_UNAVAILABLE'});assert.equal(nativeRuns,0);assert.equal(readFileSync(join(f.dir,'old/input.jar'),'utf8'),'fixture');
 const pending=await retainedCapture(f.root,f.target,f.domain);await assert.rejects(acquire(['input'],pending.head.digest),{code:'CAPABILITY_UNAVAILABLE'});
 const unrelated=await acquire(['report'],pending.head.digest);assert.equal(unrelated.leases.length,1);
 await f.domain('housekeeping.release',{kind:'artifacts',leases:held.leases,expectedRevision:f.ledger.revision(),idempotencyKey:randomUUID()});
 const result=await applyCaptureCohort(f.root,plan,f.domain,{reconcile:true,backend});assert.equal(result.state,'complete');assert.equal(nativeRuns,1);
 const current=await retainedCapture(f.root,f.target,f.domain);await assert.rejects(captureRead(f.root,{target:f.target,payloadIds:['input','report'],maximumBytes:65536},f.domain),error=>error.code==='CAPABILITY_UNAVAILABLE'&&error.details?.reason==='INDEXED_COHORT_READER_REQUIRED'&&error.details.manifestDigest===current.head.digest&&canonical(error.details.record)===canonical(current.head.record));
 const packet=await captureRead(f.root,{target:f.target,payloadIds:['input','report'],cohort:{},maximumBytes:65536},f.domain);assert.equal(packet.payloads[0].cohort.availability,'intentionally-retired');assert.equal(packet.payloads[0].observation,'absent');assert.equal(packet.payloads[1].cohort,undefined);assert.equal(packet.payloads[1].observation,'present-unverified');
 await assert.rejects(acquire(['input'],current.head.digest),{code:'CAPABILITY_UNAVAILABLE'});
 const history=await captureRead(f.root,{target:f.target,payloadIds:['input'],historical:{record:f.publication.record,digest:f.publication.digest},maximumBytes:65536},f.domain);assert.equal(history.payloads[0].observation,'historical-declaration');assert.equal(history.payloads[0].cohort,undefined);
 await f.domain('housekeeping.release',{kind:'artifacts',leases:unrelated.leases,expectedRevision:f.ledger.revision(),idempotencyKey:randomUUID()});assert.equal(f.ledger.status().holders.length,0);
});

test('support reuse is scoped to the observed context revision, not authority epoch alone',async t=>{
 const f=await domainFixture(t),cache=new Map(),files={policy:f.policy,custody:f.custody},first=await cohortAdmission(f.target,files,f.domain,{cache}),queries=f.queries;
 assert.ok(queries>0);assert.deepEqual(await cohortAdmission(f.target,files,f.domain,{cache}),first);assert.equal(f.queries,queries);
 const other=atom(schema(f));assert.equal(f.write('graph.transact',{changes:[{kind:'record.put',record:other}]}).ok,true);
 const unrelated=await cohortAdmission(f.target,files,f.domain,{cache});assert.ok(f.queries>queries);assert.equal(first.authorityRevision,unrelated.authorityRevision);assert.equal(sameCohortAdmission(first,unrelated),true);
 assert.equal(f.write('graph.transact',{changes:[{kind:'assertion.withdraw',assertionId:f.assertionId,reason:'Explicit support withdrawal'}]}).ok,true);
 assert.equal(f.call('context.get',{contextId:f.contextId,includeAuthorityRevision:true}).value.authorityRevision,first.authorityRevision);
 await assert.rejects(cohortAdmission(f.target,files,f.domain,{cache}),{code:'FORBIDDEN'});
});

test('support withdrawn during collection is refused by the final context fence',async t=>{
 const f=await domainFixture(t);let changed=false;
 const domain=async(method,input)=>{const result=await f.domain(method,input);if(method==='graph.query'&&!changed){changed=true;assert.equal(f.write('graph.transact',{changes:[{kind:'assertion.withdraw',assertionId:f.assertionId,reason:'Concurrent owned support withdrawal'}]}).ok,true);}return result;};
 await assert.rejects(cohortAdmission(f.target,{policy:f.policy,custody:f.custody},domain),{code:'FORBIDDEN'});assert.equal(changed,true);
});

test('one operator cohort inspection binds current evidence, policy, custody and exact namespace without payload effects',async t=>{
 const f=await domainFixture(t),result=await inspectCaptureCohort(f.root,{formatVersion:6,operation:'inspect',id:randomUUID(),target:f.target,policyFile:f.policyFile,custodyFile:f.custodyFile},f.domain);
 assert.equal(result.snapshot.coverage,'complete');assert.equal(result.snapshot.files,1);assert.equal(readCohortMembers(result.snapshot).members[0].before.digestObservation,'not-read');assert.equal(readFileSync(join(f.root,'coordination/owned/old/member'),'utf8'),'owned');
 const request={formatVersion:6,id:randomUUID(),operation:'retire',target:f.target,snapshotFile:result.snapshotFile,snapshotDigest:result.snapshot.snapshotDigest,policyFile:f.policyFile,custodyFile:f.custodyFile};await assert.rejects(planCaptureCohort(f.root,request,f.domain),{code:'FORBIDDEN'});admitSnapshot(f,result.snapshot);
 const plan=await planCaptureCohort(f.root,request,f.domain);assert.equal(plan.files,1);assert.equal(plan.snapshot.id,result.snapshot.id);assert.equal(plan.operation,'retire');
});

test('native and publication metadata are reserved before any cohort data work or pending publication',async t=>{
 const f=await domainFixture(t),inspected=await inspectCaptureCohort(f.root,{formatVersion:6,operation:'inspect',id:randomUUID(),target:f.target,policyFile:f.policyFile,custodyFile:f.custodyFile},f.domain);admitSnapshot(f,inspected.snapshot);
 f.policy.limits={...limits,maximumStoreBytes:3*limits.maximumMetadataBytes};admitSnapshot(f,inspected.snapshot);
 const plan=await planCaptureCohort(f.root,{formatVersion:6,operation:'retire',id:randomUUID(),target:f.target,snapshotFile:inspected.snapshotFile,snapshotDigest:inspected.snapshot.snapshotDigest,policyFile:f.policyFile,custodyFile:f.custodyFile},f.domain);let calls=0;
 await assert.rejects(applyCaptureCohort(f.root,plan,f.domain,{backend:()=>{calls++;throw Error('No native dispatch expected');}}),{code:process.platform==='darwin'?'LIMIT_EXCEEDED':'CAPABILITY_UNAVAILABLE'});assert.equal(calls,0);assert.equal(await retainedCapture(f.root,f.target,f.domain),undefined);assert.equal(readFileSync(join(f.root,'coordination/owned/old/member'),'utf8'),'owned');
});

test('candidate inspection does not require accepting loss or clearing current consumer unknowns first',async t=>{
 const f=await domainFixture(t),missing={sources:[],artifactDigests:[],method:'Not yet classified'};Object.assign(f.policy.roots[0],{role:'held',lossAcknowledged:false,creator:missing,terminal:missing,release:missing});f.custody.unknownWriters=['Unresolved role'];f.custody.consumers.complete=false;writeFileSync(f.policyFile,canonical(f.policy));f.custody.policyDigest=bytesDigest(readFileSync(f.policyFile));writeFileSync(f.custodyFile,canonical(f.custody));
 const inspected=await inspectCaptureCohort(f.root,{formatVersion:6,operation:'inspect',id:randomUUID(),target:f.target,policyFile:f.policyFile,custodyFile:f.custodyFile},f.domain);assert.equal(inspected.snapshot.coverage,'complete');assert.match(inspected.snapshot.limitations.join('\n'),/grants no release/);
 const request={formatVersion:6,operation:'retire',id:randomUUID(),target:f.target,snapshotFile:inspected.snapshotFile,snapshotDigest:inspected.snapshot.snapshotDigest,policyFile:f.policyFile,custodyFile:f.custodyFile};await assert.rejects(planCaptureCohort(f.root,request,f.domain),{code:'FORBIDDEN'});
 Object.assign(f.policy.roots[0],{role:'released',lossAcknowledged:true,creator:f.policy.authority,terminal:f.policy.authority,release:f.policy.authority});f.custody.unknownWriters=[];f.custody.consumers.complete=true;admitSnapshot(f,inspected.snapshot);assert.equal((await planCaptureCohort(f.root,request,f.domain)).files,1);
});

test('persistent native cohort retires more than64 loss-mode files with one owned child and exact durable membership', {skip:process.platform!=='darwin'},async t=>{
 const f=fixture(t,80),snapshot=await nativeCohort(f.input),policyFile=join(f.root,'policy.json'),custodyFile=join(f.root,'custody.json');
 const policy={enabled:true,effects:['retire','recover'],admittedSnapshotDigest:snapshot.snapshotDigest,limits},custody={confirmed:true,unknownWriters:[],ownerPid:process.pid};writeFileSync(policyFile,canonical(policy),{mode:0o600});writeFileSync(custodyFile,canonical(custody),{mode:0o600});
 const plan={formatVersion:6,id:randomUUID(),operation:'retire',target:f.input.target,snapshot},planDigest=digest(plan),release=captureLock(f.root,plan.target,{operationDigest:planDigest});let spawns=0,checks=0;
 try{
  const result=await nativeCohort({formatVersion:1,operation:'run',plan,planDigest,policyFile,custodyFile,policyDigest:bytesDigest(readFileSync(policyFile)),custodyDigest:bytesDigest(readFileSync(custodyFile)),controllerPid:process.pid,scopeLock:join(captureDirectory(f.root,plan.target),'scope.lock'),statePath:join(f.root,'effects.sqlite'),limits,reconcile:false},{onSpawn:()=>spawns++,authorize:async()=>{checks++;return {chunkFiles:32};}});
  assert.equal(result.state,'effects-complete',JSON.stringify(result));assert.equal(result.confirmed,80);assert.equal(result.cursor,80);assert.equal(result.remaining,0);assert.equal(spawns,1);assert.equal(checks,9);assert.equal(result.metrics.readBytes,0);
  assert.equal(readCohortMembers(snapshot).members.length,64);
 }finally{release();}
});

async function nativeEffectFixture(t,files=3,rootOptions={},profile=limits,prepare=()=>{}){
 const f=fixture(t,files);Object.assign(f.input.roots[0],rootOptions);prepare(f);if(rootOptions.guarantee==='exact'){const source=join(f.root,'source');mkdirSync(source);for(const name of readdirSync(f.selected))writeFileSync(join(source,name),readFileSync(join(f.selected,name)));f.input.roots[0].sourceRoot=source;}f.input.limits=profile;const snapshot=await nativeCohort(f.input),policyFile=join(f.root,'policy.json'),custodyFile=join(f.root,'custody.json');
 const policy={enabled:true,effects:['retire','recover'],admittedSnapshotDigest:snapshot.snapshotDigest,limits:profile},custody={confirmed:true,unknownWriters:[],ownerPid:process.pid};writeFileSync(policyFile,canonical(policy),{mode:0o600});writeFileSync(custodyFile,canonical(custody),{mode:0o600});
 const plan={formatVersion:6,id:randomUUID(),operation:'retire',target:f.input.target,snapshot},planDigest=digest(plan),input={formatVersion:1,operation:'run',plan,planDigest,policyFile,custodyFile,policyDigest:bytesDigest(readFileSync(policyFile)),custodyDigest:bytesDigest(readFileSync(custodyFile)),controllerPid:process.pid,scopeLock:join(captureDirectory(f.root,plan.target),'scope.lock'),statePath:join(f.root,plan.id+'.native.sqlite'),limits:profile,reconcile:false};
 const run=async(options={},reconcile=false)=>{const release=captureLock(f.root,plan.target,{operationDigest:planDigest});try{return await nativeCohort({...input,reconcile},{authorize:async()=>({chunkFiles:profile.chunkFiles}),...options});}finally{release();}};
 return {...f,snapshot,plan,input,run};
}

test('explicit member directory cleanup removes only enumerated empty identities and preserves new and excluded children', {skip:process.platform!=='darwin'},async t=>{
 const f=await nativeEffectFixture(t,0,{removeEmptyDirectories:true},limits,f=>{
  mkdirSync(join(f.selected,'used'));mkdirSync(join(f.selected,'empty'));mkdirSync(join(f.selected,'kept'));
  writeFileSync(join(f.selected,'used','member'),'old');writeFileSync(join(f.selected,'kept','original'),'Keep');f.input.exclusions=[join(f.selected,'kept','original')];
 });
 writeFileSync(join(f.selected,'new-arrival'),'New');
 const result=await f.run();assert.equal(result.state,'effects-complete',JSON.stringify(result));assert.equal(result.confirmed,1);assert.deepEqual(result.directories,{removed:2,retained:2,uncertain:0});assert.deepEqual(readdirSync(f.selected).sort(),['kept','new-arrival']);assert.equal(readFileSync(join(f.selected,'kept','original'),'utf8'),'Keep');
 const g=await nativeEffectFixture(t,1);const unchanged=await g.run();assert.equal(unchanged.state,'effects-complete');assert.equal(lstatSync(g.selected).isDirectory(),true);assert.deepEqual(unchanged.directories,{removed:0,retained:0,uncertain:0});
});

test('interruption after an enumerated member-directory removal reconciles its original removal intent', {skip:process.platform!=='darwin'},async t=>{
 const f=await nativeEffectFixture(t,0,{removeEmptyDirectories:true},limits,f=>{mkdirSync(join(f.selected,'child'));writeFileSync(join(f.selected,'child','member'),'old');});
 const adapter=join(f.root,'rmdir-death.py'),original=readFileSync(new URL('../runtime/capture-cohort-effects.py',import.meta.url),'utf8');writeFileSync(adapter,original+"\n_rmdir = os.rmdir\ndef _die_after_rmdir(path, *args, **kwargs):\n    result = _rmdir(path, *args, **kwargs)\n    if str(path) == 'child': os._exit(77)\n    return result\nos.rmdir = _die_after_rmdir\n");
 await assert.rejects(f.run({effectsAdapter:adapter}),error=>error.nativeTermination?.exitCode===77);
 const result=await f.run({},true);assert.equal(result.state,'effects-complete',JSON.stringify(result));assert.deepEqual(result.directories,{removed:2,retained:0,uncertain:0});assert.throws(()=>lstatSync(f.selected),{code:'ENOENT'});
});

test('native cohort refuses revoked boundary admission and then resumes the same physical selection', {skip:process.platform!=='darwin'},async t=>{
 const f=await nativeEffectFixture(t),refused=await f.run({authorize:async message=>{if(message.phase==='cutover')throw new DomainError('FORBIDDEN','Support withdrawn');return {chunkFiles:16};}});
 assert.equal(refused.state,'needs-recovery');assert.equal(refused.confirmed,0);assert.equal(readFileSync(join(f.selected,'member-000001')).length,1);
 const recovered=await f.run({},true);assert.equal(recovered.state,'effects-complete');assert.equal(recovered.confirmed,3);assert.equal(recovered.planDigest,refused.planDigest);assert.equal(recovered.snapshotDigest,refused.snapshotDigest);
});

test('cancellation retains the exact prepared quarantine and requires explicit same-plan recovery', {skip:process.platform!=='darwin'},async t=>{
 const f=await nativeEffectFixture(t,3),controller=new AbortController();
 const cancelled=await f.run({signal:controller.signal,authorize:async message=>{if(message.phase==='purge')controller.abort();return {chunkFiles:16};}});
 assert.equal(cancelled.state,'cancelled-partial',JSON.stringify(cancelled));assert.equal(cancelled.confirmed,0);assert.equal(cancelled.uncertain,3);assert.ok(cancelled.metrics.chargedActiveMillis>0);
 const recovered=await f.run({},true);assert.equal(recovered.state,'effects-complete',JSON.stringify(recovered));assert.equal(recovered.confirmed,3);assert.ok(recovered.metrics.chargedActiveMillis>=cancelled.metrics.chargedActiveMillis);
});

test('critical observed pressure yields before data loss and missing telemetry remains bounded', {skip:process.platform!=='darwin'},async t=>{
 const original=readFileSync(new URL('../runtime/capture-cohort-native.py',import.meta.url),'utf8');
 for(const level of ['critical','unknown']){
  const f=await nativeEffectFixture(t,3),adapter=join(f.root,'pressure.py');writeFileSync(adapter,original.replace('def host_pressure():','def host_pressure():\n    return '+JSON.stringify(level)));
  const result=await f.run({adapter});assert.equal(result.metrics.pressure,level);
  if(level==='critical'){assert.equal(result.state,'yielded',JSON.stringify(result));assert.equal(result.confirmed,0);assert.equal(readdirSync(f.selected).length,3);assert.equal((await f.run({},true)).state,'effects-complete');}
  else {assert.equal(result.state,'effects-complete',JSON.stringify(result));assert.equal(result.confirmed,3);}
 }
});

test('body work is charged before dispatch and interrupted exact proof reservations survive restart', {skip:process.platform!=='darwin'},async t=>{
 const f=await nativeEffectFixture(t,2,{guarantee:'exact'}),profile={...limits,maximumReadBytes:0},policy=JSON.parse(readFileSync(f.input.policyFile,'utf8'));policy.limits=profile;writeFileSync(f.input.policyFile,canonical(policy));
 const plan={...f.plan,files:1,request:{members:['selected:member-000001']}},planDigest=digest(plan),input={...f.input,plan,planDigest,policyDigest:bytesDigest(readFileSync(f.input.policyFile)),limits:profile},release=captureLock(f.root,plan.target,{operationDigest:planDigest});
 try{const stopped=await nativeCohort(input,{authorize:async()=>({chunkFiles:16})});assert.equal(stopped.state,'needs-recovery');assert.equal(stopped.confirmed,0);assert.equal(stopped.metrics.readBytes,0);assert.equal(stopped.metrics.chargedReadBytes,0);assert.equal(readFileSync(join(f.selected,'member-000001')).length,1);}finally{release();}
 const g=await nativeEffectFixture(t,2,{guarantee:'exact'}),source=readFileSync(new URL('../runtime/capture-cohort-effects.py',import.meta.url),'utf8'),adapter=join(g.root,'proof-interrupted.py');writeFileSync(adapter,source.replace('    return restored','    os._exit(77)\n    return restored'));
 await assert.rejects(g.run({effectsAdapter:adapter}),{code:'OUTCOME_UNKNOWN'});
 const recovered=await g.run({},true);assert.equal(recovered.state,'effects-complete',JSON.stringify(recovered));assert.ok(recovered.metrics.chargedActiveMillis>=limits.maximumMillis);assert.ok(recovered.metrics.chargedReadBytes>=recovered.metrics.readBytes);assert.ok(recovered.metrics.chargedWriteBytes>=recovered.metrics.writeBytes);
});

test('actual native process interruption after cutover and unlink reconciles the original durable intent once', {skip:process.platform!=='darwin'},async t=>{
 const original=readFileSync(new URL('../runtime/capture-cohort-effects.py',import.meta.url),'utf8');
 for(const anchor of ['                            move_exclusive(row[\'path\'], stage)',"        os.unlink(Path(path).name, dir_fd=parent)"]){
  const f=await nativeEffectFixture(t),adapter=join(f.root,'interrupted.py');assert.ok(original.includes(anchor));const indent=anchor.match(/^ */)[0];writeFileSync(adapter,original.replace(anchor,anchor+'\n'+indent+'os._exit(77)'));
  await assert.rejects(f.run({effectsAdapter:adapter}),{code:'OUTCOME_UNKNOWN'});
  const result=await f.run({},true);assert.equal(result.state,'effects-complete',JSON.stringify(result));assert.equal(result.confirmed,3);assert.equal(result.cursor,3);assert.equal(result.logicalBytesRetired,3);
  const replay=await f.run({},true);assert.equal(replay.confirmed,3);assert.equal(replay.logicalBytesRetired,3);
 }
});

test('a replacement after quarantine survives recovery without being overwritten or retired', {skip:process.platform!=='darwin'},async t=>{
 const f=await nativeEffectFixture(t,1),original=readFileSync(new URL('../runtime/capture-cohort-effects.py',import.meta.url),'utf8'),adapter=join(f.root,'interrupted.py'),anchor="                            move_exclusive(row['path'], stage)";
 writeFileSync(adapter,original.replace(anchor,anchor+'\n                            os._exit(77)'));
 await assert.rejects(f.run({effectsAdapter:adapter}),{code:'OUTCOME_UNKNOWN'});writeFileSync(join(f.selected,'member-000000'),'New independent owner bytes');const result=await f.run({},true);
 assert.equal(result.state,'needs-recovery');assert.equal(readFileSync(join(f.selected,'member-000000'),'utf8'),'New independent owner bytes');assert.equal(result.confirmed,0);
});

test('whole-scope task-world retirement streams more than1024 members and removes only enumerated empty directories', {skip:process.platform!=='darwin'},async t=>{
 const f=await nativeEffectFixture(t,1025,{kind:'task-world',cutover:'scope'},{...limits,chunkFiles:256}),result=await f.run();
 assert.equal(result.state,'effects-complete',JSON.stringify(result));assert.equal(result.confirmed,1025);assert.equal(result.metrics.readBytes,0);assert.throws(()=>lstatSync(f.selected),{code:'ENOENT'});
});

test('whole-scope cutover refuses a newly added unlisted member before moving the original root', {skip:process.platform!=='darwin'},async t=>{
 const f=await nativeEffectFixture(t,3,{kind:'task-world',cutover:'scope'});writeFileSync(join(f.selected,'new-independent-member'),'Keep');const result=await f.run();
 assert.equal(result.state,'needs-recovery');assert.equal(result.confirmed,0);assert.equal(readFileSync(join(f.selected,'new-independent-member'),'utf8'),'Keep');
});

test('whole-scope process interruption after root cutover or final directory removal resumes the same inventory', {skip:process.platform!=='darwin'},async t=>{
 const original=readFileSync(new URL('../runtime/capture-cohort-effects.py',import.meta.url),'utf8');
 for(const anchor of ["            move_exclusive(root['path'], stage)","            os.rmdir(Path(path).name, dir_fd=parent)","                os.rmdir(Path(item['private']).name, dir_fd=parent)"]){
  const f=await nativeEffectFixture(t,3,{kind:'task-world',cutover:'scope'}),adapter=join(f.root,'scope-interrupted.py'),indent=anchor.match(/^ */)[0];assert.ok(original.includes(anchor));writeFileSync(adapter,original.replace(anchor,anchor+'\n'+indent+'os._exit(77)'));
  await assert.rejects(f.run({effectsAdapter:adapter}),{code:'OUTCOME_UNKNOWN'});const recovered=await f.run({},true);assert.equal(recovered.state,'effects-complete',JSON.stringify(recovered));assert.equal(recovered.confirmed,3);assert.throws(()=>lstatSync(f.selected),{code:'ENOENT'});
 }
});

test('foreground operator connects immutable inspection, native work, publication and an actual disposition reader', {skip:process.platform!=='darwin'},async t=>{
 const f=await domainFixture(t),inspected=await inspectCaptureCohort(f.root,{formatVersion:6,operation:'inspect',id:randomUUID(),target:f.target,policyFile:f.policyFile,custodyFile:f.custodyFile},f.domain);admitSnapshot(f,inspected.snapshot);const plan=await planCaptureCohort(f.root,{formatVersion:6,id:randomUUID(),operation:'retire',target:f.target,snapshotFile:inspected.snapshotFile,snapshotDigest:inspected.snapshot.snapshotDigest,policyFile:f.policyFile,custodyFile:f.custodyFile},f.domain);
 const result=await applyCaptureCohort(f.root,plan,f.domain);assert.equal(result.state,'complete');assert.equal(result.confirmed,1);assert.equal(result.remaining,0);
 const current=await retainedCapture(f.root,f.target,f.domain);assert.equal(current.manifest.formatVersion,4);assert.equal(current.manifest.cohorts[0].state,'complete');assert.equal(current.manifest.cohorts[0].snapshotDigest,plan.snapshot.snapshotDigest);
 const packet=await captureRead(f.root,{target:f.target,cohort:{operationId:plan.id,limit:1},maximumBytes:65536},f.domain);assert.equal(packet.cohort.members.length,1);assert.equal(packet.cohort.members[0].availability,'intentionally-retired');assert.equal(packet.cohort.progress.state,'effects-complete');
 const {service,progress:{metrics,resourceProfile}}=packet.cohort;
 assert.deepEqual(service.accounting,{profileDigest:resourceProfile.digest,
  nativeMillisLeft:plan.limits.maximumActiveMillis-metrics.chargedActiveMillis,
  controllerMillisLeft:plan.limits.maximumActiveMillis-service.dispatch.chargedMillis,
  readBytesLeft:plan.limits.maximumReadBytes-metrics.chargedReadBytes,
  writeBytesLeft:plan.limits.maximumWriteBytes-metrics.chargedWriteBytes,reserveMillis:plan.limits.recoveryReserveMillis});
});

test('a lost committed effect or availability reply reconciles publication without repeating native loss', {skip:process.platform!=='darwin'},async t=>{
 for(const boundary of ['effect','availability']){
  const f=await domainFixture(t),inspected=await inspectCaptureCohort(f.root,{formatVersion:6,operation:'inspect',id:randomUUID(),target:f.target,policyFile:f.policyFile,custodyFile:f.custodyFile},f.domain);admitSnapshot(f,inspected.snapshot);const plan=await planCaptureCohort(f.root,{formatVersion:6,id:randomUUID(),operation:'retire',target:f.target,snapshotFile:inspected.snapshotFile,snapshotDigest:inspected.snapshot.snapshotDigest,policyFile:f.policyFile,custodyFile:f.custodyFile},f.domain);
  let lost=false,nativeRuns=0;
  const domain=async(method,input)=>{const result=await f.domain(method,input),record=input.changes?.find(change=>change.kind==='record.put')?.record;
   const selected=boundary==='effect'?record?.schema?.name==='local.capture-cohort-effect':record?.schema?.name==='local.capture-manifest'&&record.value.cohorts?.[0]?.state==='complete';
   if(!lost&&method==='graph.transact'&&selected){lost=true;throw new DomainError('OUTCOME_UNKNOWN','Owned transport lost the accepted commit response','same_request');}return result;
  };
  const backend=async(...args)=>{nativeRuns++;return nativeCohort(...args);};
  await assert.rejects(applyCaptureCohort(f.root,plan,domain,{backend}),{code:'OUTCOME_UNKNOWN'});assert.equal(lost,true);assert.equal(nativeRuns,1);
  const result=await applyCaptureCohort(f.root,plan,f.domain,{reconcile:true,backend});assert.equal(result.state,'complete');assert.equal(result.confirmed,1);assert.equal(nativeRuns,1);assert.equal((await retainedCapture(f.root,f.target,f.domain)).manifest.cohorts[0].state,'complete');
 }
});

test('actual controller death during native work or after availability cutover recovers original processes and publication', {skip:process.platform!=='darwin'},async t=>{
 for(const fault of ['during-native','after-publication']){
  const f=await domainFixture(t),inspected=await inspectCaptureCohort(f.root,{formatVersion:6,operation:'inspect',id:randomUUID(),target:f.target,policyFile:f.policyFile,custodyFile:f.custodyFile},f.domain);admitSnapshot(f,inspected.snapshot);
  const plan=await planCaptureCohort(f.root,{formatVersion:6,id:randomUUID(),operation:'retire',target:f.target,snapshotFile:inspected.snapshotFile,snapshotDigest:inspected.snapshot.snapshotDigest,policyFile:f.policyFile,custodyFile:f.custodyFile},f.domain);
  const child=spawnSync(process.execPath,[fileURLToPath(new URL('./fixtures/cohort-controller-child.mjs',import.meta.url))],{input:JSON.stringify({root:f.root,systemId:f.systemId,ownerId:f.ownerId,plan,fault}),env:{PATH:process.env.PATH,HOME:f.root},timeout:30000,encoding:'utf8',maxBuffer:65536});assert.equal(child.status,77,child.stderr);
  const statePath=join(captureDirectory(f.root,f.target),'cohorts',plan.id+'.controller.json'),recorded=JSON.parse(readFileSync(statePath,'utf8'));
  if(fault==='during-native'){
   let absent=false;for(let n=0;n<100;n++){try{process.kill(recorded.nativePid,0);}catch(error){if(error.code==='ESRCH'){absent=true;break;}throw error;}await new Promise(done=>setTimeout(done,50));}assert.equal(absent,true,'Old native worker must actually retire before recovery');
  }
  let nativeRuns=0;const result=await applyCaptureCohort(f.root,plan,f.domain,{reconcile:true,backend:async(...args)=>{nativeRuns++;return nativeCohort(...args);}});assert.equal(result.state,'complete');assert.equal(result.confirmed,1);assert.equal(nativeRuns,fault==='during-native'?1:0);assert.equal(f.ledger.status().holders.length,0);
  assert.equal((await captureRead(f.root,{target:f.target,cohort:{operationId:plan.id},maximumBytes:65536},f.domain)).cohort.members[0].availability,'intentionally-retired');
 }
});

test('a process exit before native initialization remains charged and exposes bounded unknown-state recovery references', {skip:process.platform!=='darwin'},async t=>{
 const f=await domainFixture(t),inspected=await inspectCaptureCohort(f.root,{formatVersion:6,operation:'inspect',id:randomUUID(),target:f.target,policyFile:f.policyFile,custodyFile:f.custodyFile},f.domain);admitSnapshot(f,inspected.snapshot);
 const plan=await planCaptureCohort(f.root,{formatVersion:6,id:randomUUID(),operation:'retire',target:f.target,snapshotFile:inspected.snapshotFile,snapshotDigest:inspected.snapshot.snapshotDigest,policyFile:f.policyFile,custodyFile:f.custodyFile},f.domain),original=readFileSync(new URL('../runtime/capture-cohort-effects.py',import.meta.url),'utf8'),anchor="        selected_ids = plan.get('request', {}).get('members')",adapter=join(f.root,'before-initialization.py');assert.ok(original.includes(anchor));writeFileSync(adapter,original.replace(anchor,'        os._exit(77)\n'+anchor));
 await assert.rejects(applyCaptureCohort(f.root,plan,f.domain,{backend:(input,options)=>nativeCohort(input,{...options,effectsAdapter:adapter})}),{code:'OUTCOME_UNKNOWN'});
 const packet=await captureRead(f.root,{target:f.target,cohort:{operationId:plan.id},maximumBytes:65536},f.domain);assert.equal(packet.cohort.progress,undefined);assert.equal(packet.cohort.service.accounting,undefined);assert.equal(packet.cohort.service.dispatch.attempts,1);assert.equal(packet.cohort.service.dispatch.observedStarts,1);assert.ok(packet.cohort.service.dispatch.chargedMillis>0);assert.equal(packet.cohort.service.native.recordedPhase,'terminal-uncertain');assert.match(packet.cohort.omissions.join(' '),/no completion|incomplete/);assert.equal(packet.cohort.members[0].availability,'present-unverified');
 await assert.rejects(applyCaptureCohort(f.root,plan,f.domain,{reconcile:true}),error=>error.code==='CAPABILITY_UNAVAILABLE'&&error.details?.reason==='COHORT_NATIVE_STATE_UNAVAILABLE');assert.equal(readFileSync(join(f.root,'coordination/owned/old/member'),'utf8'),'owned');
});

test('explicit recovery budget amendment retains the original operation and pessimistic interrupted charges', {skip:process.platform!=='darwin'},async t=>{
 const f=await domainFixture(t);f.policy.limits={...limits,maximumMillis:20000,maximumActiveMillis:20000};admitSnapshot(f,{coverage:'complete',snapshotDigest:'sha256:'+'0'.repeat(64)});
 const inspected=await inspectCaptureCohort(f.root,{formatVersion:6,operation:'inspect',id:randomUUID(),target:f.target,policyFile:f.policyFile,custodyFile:f.custodyFile},f.domain);admitSnapshot(f,inspected.snapshot);
 const plan=await planCaptureCohort(f.root,{formatVersion:6,id:randomUUID(),operation:'retire',target:f.target,snapshotFile:inspected.snapshotFile,snapshotDigest:inspected.snapshot.snapshotDigest,policyFile:f.policyFile,custodyFile:f.custodyFile},f.domain),source=readFileSync(new URL('../runtime/capture-cohort-effects.py',import.meta.url),'utf8'),adapter=join(f.root,'reserved-death.py'),anchor="                            move_exclusive(row['path'], stage)";
 assert.ok(source.includes(anchor));writeFileSync(adapter,source.replace(anchor,anchor+'\n                            os._exit(77)'));
 await assert.rejects(applyCaptureCohort(f.root,plan,f.domain,{backend:(input,options)=>nativeCohort(input,{...options,effectsAdapter:adapter})}),{code:'OUTCOME_UNKNOWN'});
 const stopped=await applyCaptureCohort(f.root,plan,f.domain,{reconcile:true});assert.equal(stopped.state,'needs-recovery');assert.match(stopped.reason,/active-time reserve exhausted/);assert.ok(stopped.metrics.chargedActiveMillis>=20000);
 const previous=readCohortProgress(f.root,f.target,plan.id);f.policy.limits.maximumActiveMillis=40000;admitSnapshot(f,inspected.snapshot);await assert.rejects(applyCaptureCohort(f.root,plan,f.domain,{reconcile:true}),{code:'FORBIDDEN'});
 f.policy.recoveryBudget={planDigest:digest(plan),previousLimitsDigest:previous.resourceProfile.digest,evidence:f.policy.authority};admitSnapshot(f,inspected.snapshot);
 const complete=await applyCaptureCohort(f.root,plan,f.domain,{reconcile:true});assert.equal(complete.state,'complete',JSON.stringify(complete));assert.equal(complete.operationId,plan.id);assert.equal(complete.resourceProfile.digest,digest(f.policy.limits));assert.ok(complete.metrics.chargedActiveMillis>=20000);assert.equal(complete.confirmed,1);
});

test('new exact cohort proves independent restoration and materializes without requiring source and target timestamps to match', {skip:process.platform!=='darwin'},async t=>{
 const f=await nativeEffectFixture(t,3,{guarantee:'exact'});assert.equal(f.snapshot.coverage,'complete',JSON.stringify(f.snapshot));
 const retired=await f.run();assert.equal(retired.state,'effects-complete',JSON.stringify(retired));assert.equal(retired.confirmed,3);
 const plan={...f.plan,id:randomUUID(),operation:'materialize',request:{sourceOperation:f.plan.id}},identity=digest(plan),input={...f.input,plan,planDigest:identity,sourceStatePath:f.input.statePath,sourcePlanDigest:f.input.planDigest,statePath:join(f.root,'materialize.sqlite')},policyFile=f.input.policyFile;
 const policy=JSON.parse(readFileSync(policyFile,'utf8'));policy.effects.push('materialize');writeFileSync(policyFile,canonical(policy));input.policyDigest=bytesDigest(readFileSync(policyFile));
 const release=captureLock(f.root,plan.target,{operationDigest:identity});try{const restored=await nativeCohort(input,{authorize:async()=>({chunkFiles:32})});assert.equal(restored.state,'effects-complete',JSON.stringify(restored));assert.equal(restored.confirmed,3);for(let i=0;i<3;i++)assert.equal(readFileSync(join(f.selected,'member-'+String(i).padStart(6,'0'))).length,i);}finally{release();}
});

test('connected mixed cohort materializes only named exact members from its completed original retirement', {skip:process.platform!=='darwin'},async t=>{
 const f=await domainFixture(t),selected=join(f.root,'coordination/owned/old'),donor=join(f.root,'coordination/owned/donor'),frames=join(f.root,'coordination/owned/frames');mkdirSync(donor);mkdirSync(frames);writeFileSync(join(selected,'other'),'Independent runtime input');for(const name of readdirSync(selected))writeFileSync(join(donor,name),readFileSync(join(selected,name)));writeFileSync(join(frames,'frame.png'),'Disposable encoded frame');
 f.policy.roots[0].guarantee='exact';f.policy.roots[0].sourceRoot='coordination/owned/donor';f.policy.roots.push({...f.policy.roots[0],id:'frames',path:'coordination/owned/frames',guarantee:'meaning'});delete f.policy.roots[1].sourceRoot;f.policy.effects.push('materialize');writeFileSync(f.policyFile,canonical(f.policy));f.custody.policyDigest=bytesDigest(readFileSync(f.policyFile));writeFileSync(f.custodyFile,canonical(f.custody));
 const inspected=await inspectCaptureCohort(f.root,{formatVersion:6,operation:'inspect',id:randomUUID(),target:f.target,policyFile:f.policyFile,custodyFile:f.custodyFile},f.domain);admitSnapshot(f,inspected.snapshot);assert.equal(inspected.snapshot.files,3);
 const request={formatVersion:6,id:randomUUID(),operation:'retire',target:f.target,snapshotFile:inspected.snapshotFile,snapshotDigest:inspected.snapshot.snapshotDigest,policyFile:f.policyFile,custodyFile:f.custodyFile},retirement=await planCaptureCohort(f.root,request,f.domain);assert.equal((await applyCaptureCohort(f.root,retirement,f.domain)).state,'complete');
 const materialize={...request,id:randomUUID(),operation:'materialize',sourceOperation:retirement.id,members:['old:other']};
 await assert.rejects(planCaptureCohort(f.root,{...materialize,members:['frames:frame.png']},f.domain),{code:'FORBIDDEN'});
 await assert.rejects(planCaptureCohort(f.root,{...materialize,sourceOperation:randomUUID()},f.domain),{code:'FORBIDDEN'});
 const plan=await planCaptureCohort(f.root,materialize,f.domain);assert.equal(plan.files,1);const result=await applyCaptureCohort(f.root,plan,f.domain);assert.equal(result.state,'complete');assert.equal(result.cursor,1);assert.equal(result.confirmed,1);
 assert.equal(readFileSync(join(selected,'other'),'utf8'),'Independent runtime input');assert.throws(()=>lstatSync(join(selected,'member')),{code:'ENOENT'});assert.throws(()=>lstatSync(join(frames,'frame.png')),{code:'ENOENT'});
 const packet=await captureRead(f.root,{target:f.target,cohort:{operationId:retirement.id,limit:8},maximumBytes:65536},f.domain),actual=new Map(packet.cohort.members.map(row=>[row.member.id,row.availability]));assert.equal(actual.get('old:other'),'present-unverified');assert.equal(actual.get('old:member'),'materialization-required');assert.equal(actual.get('frames:frame.png'),'intentionally-retired');
 assert.equal(f.ledger.status().holders.length,0);
 const current=await retainedCapture(f.root,f.target,f.domain),reader=await f.domain('housekeeping.acquire',{kind:'cohort',target:f.target,manifestDigest:current.head.digest,operationId:plan.id,snapshotDigest:inspected.snapshot.snapshotDigest,mode:'read',holder:'Actual materialized input consumer',expectedRevision:f.ledger.revision(),idempotencyKey:randomUUID()});
 f.policy.roots=f.policy.roots.slice(0,1);f.policy.roots[0].guarantee='meaning';delete f.policy.roots[0].sourceRoot;admitSnapshot(f,inspected.snapshot);
 const next=await inspectCaptureCohort(f.root,{formatVersion:6,operation:'inspect',id:randomUUID(),target:f.target,policyFile:f.policyFile,custodyFile:f.custodyFile},f.domain);admitSnapshot(f,next.snapshot);
 const later=await planCaptureCohort(f.root,{...request,id:randomUUID(),snapshotFile:next.snapshotFile,snapshotDigest:next.snapshot.snapshotDigest},f.domain);
 await assert.rejects(applyCaptureCohort(f.root,later,f.domain),{code:'CAPABILITY_UNAVAILABLE'});assert.equal(readFileSync(join(selected,'other'),'utf8'),'Independent runtime input');
 await f.domain('housekeeping.release',{kind:'artifacts',leases:reader.leases,expectedRevision:f.ledger.revision(),idempotencyKey:randomUUID()});assert.equal((await applyCaptureCohort(f.root,later,f.domain,{reconcile:true})).state,'complete');assert.equal(f.ledger.status().holders.length,0);
});

test('exact clone and materialization interruptions reconcile durable named stages without overwriting destinations', {skip:process.platform!=='darwin'},async t=>{
 const original=readFileSync(new URL('../runtime/capture-cohort-effects.py',import.meta.url),'utf8');
 for(const anchor of ['    return restored',"                        move_exclusive(stage, row['path'])"]){
  const f=await nativeEffectFixture(t,1,{guarantee:'exact'});assert.equal((await f.run()).state,'effects-complete');
  const plan={...f.plan,id:randomUUID(),operation:'materialize',request:{sourceOperation:f.plan.id}},identity=digest(plan),adapter=join(f.root,'materialize-interrupted.py');assert.ok(original.includes(anchor));const indent=anchor.match(/^ */)[0];writeFileSync(adapter,original.replace(anchor,anchor==='    return restored'?'    os._exit(77)\n'+anchor:anchor+'\n'+indent+'os._exit(77)'));
  const policy=JSON.parse(readFileSync(f.input.policyFile,'utf8'));policy.effects.push('materialize');writeFileSync(f.input.policyFile,canonical(policy));
  const input={...f.input,plan,planDigest:identity,sourceStatePath:f.input.statePath,sourcePlanDigest:f.input.planDigest,statePath:join(f.root,plan.id+'.native.sqlite'),policyDigest:bytesDigest(readFileSync(f.input.policyFile))},release=captureLock(f.root,plan.target,{operationDigest:identity});
  try{await assert.rejects(nativeCohort(input,{effectsAdapter:adapter,authorize:async()=>({chunkFiles:16})}),{code:'OUTCOME_UNKNOWN'});const restored=await nativeCohort({...input,reconcile:true},{authorize:async()=>({chunkFiles:16})});assert.equal(restored.state,'effects-complete',JSON.stringify(restored));assert.equal(restored.confirmed,1);assert.equal(readFileSync(join(f.selected,'member-000000')).length,0);}finally{release();}
 }
});

test('descriptor failure in the reader census preserves scope and requires same-plan recovery',{skip:process.platform!=='darwin'},async t=>{
 const f=await nativeEffectFixture(t,3,{kind:'task-world',cutover:'scope'});
 const source=readFileSync(new URL('../runtime/capture-cohort-effects.py',import.meta.url),'utf8'),adapter=join(f.root,'bad-fd.py');
 const anchor='block = os.read(key.fileobj.fileno(), 65536)';
 assert.ok(source.includes(anchor));
 writeFileSync(adapter,source.replace(anchor,'block = os.read(-1, 65536)'));
 const before=await f.run({effectsAdapter:adapter});
 assert.equal(before.state,'needs-recovery');assert.equal(before.confirmed,0);
 assert.ok(lstatSync(f.selected).isDirectory());
 assert.match(before.reason,/reader_guard.*Errno 9/);
 const after=await f.run({},true);
 assert.equal(after.operationId,before.operationId);assert.equal(after.confirmed,3);
 assert.equal(after.state,'effects-complete');
});
