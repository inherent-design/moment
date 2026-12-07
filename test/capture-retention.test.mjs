import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setup,incident} from './helpers.mjs';
import {publishCapture} from '../runtime/captures.mjs';
import {reviewCaptureRetention} from '../runtime/capture-retention.mjs';
import {canonical,bytesDigest,digest,DomainError} from '../runtime/json.mjs';

async function fixture(t,change=()=>{},closeParent=true){
  const f=setup(t),created=f.write('incident.create',{id:randomUUID(),incident});assert.equal(created.ok,true);
  const target={systemId:f.systemId,contextId:f.contextId,incidentId:created.value.ref.id},dir=join(f.directory,'incidents',target.incidentId,'captures');mkdirSync(dir,{recursive:true,mode:0o700});
  const domain=async(method,input)=>{const result=f.call(method,input);if(!result.ok)throw new DomainError(result.error.code,result.error.message,result.error.retry);return result.value;};
  const payload=id=>({id,path:'captures/'+id+'.jar',bytes:7,digest:bytesDigest('fixture'),kind:'archive',availability:{kind:'present'},pins:[],dependencies:[],requiredBy:[]});
  const manifest={formatVersion:1,id:randomUUID(),target,generation:1,run:{id:'review-run',category:'closed-fixture-inputs',state:'completed',current:false,order:1,pins:[],dependencies:[]},provenance:{dirtyInputDigests:[],tools:[],commands:[],environment:[],outcomes:[],limitations:[]},claims:[],payloads:[payload('keeper'),payload('retire')],continuation:{summary:'Meaningful historical checkpoint',unresolved:[]},evidence:{sources:[],method:'Owned fixture only',artifactDigests:[]}};
  change(manifest);for(const p of manifest.payloads)writeFileSync(join(dir,p.path.slice(9)),'fixture');
  const publication=await publishCapture(f.directory,{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest},domain);
  const evidence={sources:[publication.record],method:'Operator-reviewed historical fixture basis',artifactDigests:[publication.digest]};
  if(closeParent){const closed=f.write('incident.update',{incidentId:target.incidentId,incident:{...incident,status:'completed'},evidence});assert.equal(closed.ok,true,JSON.stringify(closed));}
  const policyFile=join(f.directory,'policy.json'),custodyFile=join(f.directory,'custody.json'),policy={formatVersion:1,id:randomUUID(),revision:1,enabled:true,scope:[target],kinds:['archive'],maximumFiles:8,maximumBytes:65536,authority:evidence,retention:[{target,manifestDigest:digest(manifest),payloads:[{id:'retire',guarantee:'meaning',lossAcknowledged:true,limitations:['Retain the historical outcome; exact original staging replay is intentionally lost.'],evidence}],claims:[]}]};
  const custody={formatVersion:1,id:randomUUID(),revision:1,policyDigest:'',scope:[target],ownerPid:process.pid,participants:['Owned fixture operator'],confirmed:true,unknownWriters:[],exclusions:[],evidence,consumers:{complete:true,readers:[]}};
  const save=()=>{writeFileSync(policyFile,canonical(policy)+'\n',{mode:0o600});custody.policyDigest=bytesDigest(readFileSync(policyFile));writeFileSync(custodyFile,canonical(custody)+'\n',{mode:0o600});};save();
  const input={target,manifestDigest:publication.digest,policyFile,custodyFile};
  return {...f,target,dir,manifest,publication,evidence,policy,custody,save,input,domain,review:(overrides={},via=domain)=>reviewCaptureRetention(f.directory,{...input,...overrides},via)};
}

test('retention review connects operator preservation, actual support retrieval and the Bend decision without payload or graph effects',async t=>{
  const f=await fixture(t),before=statSync(join(f.dir,'retire.jar'),{bigint:true}),revision=f.store.read(f.contextId).context.revision,queries=[];
  const packet=await f.review({},async(method,input)=>{if(method==='graph.query')queries.push(input);return f.domain(method,input);});
  assert.deepEqual(packet.items.map(item=>[item.id,item.decision]),[['keeper','CaptureRetentionKeepOriginal'],['retire','CaptureRetentionCandidateMeaning']]);
  assert.ok(queries.some(query=>query.selector.ids.includes(f.publication.record.id)));
  assert.ok(packet.basis.some(item=>item.ref.id===f.publication.record.id));assert.deepEqual(packet.omittedPayloadIds,[]);
  assert.equal(f.store.read(f.contextId).context.revision,revision);assert.equal(statSync(join(f.dir,'retire.jar'),{bigint:true}).ino,before.ino);assert.equal(readFileSync(join(f.dir,'retire.jar'),'utf8'),'fixture');
  assert.deepEqual(await f.review(),packet);
});

test('a released terminal child can consolidate under an open parent without changing legacy policy or active work',async t=>{
  const f=await fixture(t,()=>{},false);
  assert.equal((await f.review()).items[1].decision,'CaptureRetentionKeepActive');
  f.policy.formatVersion=2;
  f.policy.work=[{target:f.target,manifestDigest:f.publication.digest,runId:f.manifest.run.id,role:'released',reason:'Superseded terminal fixture; retain the outcome, withdraw raw replay.',releaseWhen:'No selected current, fallback, recovery or raw reader uses this run.',evidence:f.evidence}];f.save();
  assert.equal((await f.review()).items[1].decision,'CaptureRetentionCandidateMeaning');
  const parent=await f.domain('incident.get',{contextId:f.contextId,incidentId:f.target.incidentId});assert.equal(parent.value.status,'open');
  f.policy.work[0].role='fallback';f.save();assert.equal((await f.review()).items[1].decision,'CaptureRetentionKeepActive');
  f.policy.work[0].role='released';f.policy.work[0].runId='another-run';f.save();await assert.rejects(f.review(),{code:'REVISION_CONFLICT'});
  f.policy.work[0].runId=f.manifest.run.id;f.policy.work[0].evidence={...f.evidence,sources:[{...f.publication.record,id:randomUUID()}]};f.save();
  assert.equal((await f.review()).items[1].decision,'CaptureRetentionKeepActive');
});

test('work releases do not surrender a current run, run pin, original claim, or protected payload',async t=>{
  for(const change of [manifest=>{manifest.run.current=true;},manifest=>{manifest.run.state='active';},manifest=>{manifest.run.pins=['Selected baseline'];}]){
    const f=await fixture(t,change,false);f.policy.formatVersion=2;
    f.policy.work=[{target:f.target,manifestDigest:f.publication.digest,runId:f.manifest.run.id,role:'released',reason:'Proposed old fixture',releaseWhen:'Terminal and no selected consumer',evidence:f.evidence}];f.save();
    assert.equal((await f.review()).items[1].decision,'CaptureRetentionKeepActive');
  }
  const f=await fixture(t,manifest=>{manifest.payloads[1].pins=['Original required'];},false);f.policy.formatVersion=2;
  f.policy.work=[{target:f.target,manifestDigest:f.publication.digest,runId:f.manifest.run.id,role:'released',reason:'Terminal fixture',releaseWhen:'No selected consumer',evidence:f.evidence}];f.save();
  assert.equal((await f.review()).items[1].decision,'CaptureRetentionKeepProtected');
});

test('original failure support and transitive protected dependencies cannot be made disposable by a payload rule',async t=>{
  const f=await fixture(t,manifest=>{manifest.payloads[0].kind='world';manifest.payloads[0].dependencies=['retire'];});
  assert.equal((await f.review()).items[1].decision,'CaptureRetentionDeferDependencies');
  const failure=await fixture(t,manifest=>{manifest.claims=[{id:'unique-failure',summary:'Original failure evidence',outcome:'observed',sources:[],payloadIds:['retire'],limitations:[]}];});
  assert.equal((await failure.review()).items[1].decision,'CaptureRetentionDeferDependencies');
  failure.policy.retention[0].claims=[{id:'unique-failure',support:'historical',limitations:['Explicit historical claim, not current raw reproduction.'],evidence:failure.evidence}];failure.save();
  assert.equal((await failure.review()).items[1].decision,'CaptureRetentionCandidateMeaning');
});

test('a protected descendant excludes a parent selection, and a policy cannot reduce an unselected payload class',async t=>{
  const f=await fixture(t);f.custody.exclusions=['captures/retire.jar/required-original'];f.save();
  assert.equal((await f.review()).items[1].decision,'CaptureRetentionKeepProtected');
  f.custody.exclusions=[];f.policy.kinds=['cache'];f.save();assert.equal((await f.review()).items[1].decision,'CaptureRetentionDeferPolicy');
});

test('deferred and unselected raw payloads retain their dependencies until they are also admitted for reduction',async t=>{
 const f=await fixture(t,manifest=>{manifest.payloads[0].dependencies=['retire'];});
 const keeper={...f.policy.retention[0].payloads[0],id:'keeper',evidence:{...f.evidence,sources:[{...f.publication.record,id:randomUUID()}]}};f.policy.retention[0].payloads.push(keeper);f.save();
 let review=await f.review();assert.equal(review.items[0].decision,'CaptureRetentionDeferEvidence');assert.equal(review.items[1].decision,'CaptureRetentionDeferDependencies');
 keeper.evidence=f.evidence;f.save();review=await f.review({payloadIds:['retire']});assert.equal(review.items[0].decision,'CaptureRetentionDeferDependencies');
 review=await f.review();assert.deepEqual(review.items.map(item=>item.decision),['CaptureRetentionCandidateMeaning','CaptureRetentionCandidateMeaning']);
});

test('unknown, live, unaware or unsupported consumers remain distinct deferrals',async t=>{
  const f=await fixture(t);
  delete f.custody.consumers;f.save();assert.equal((await f.review()).items[1].decision,'CaptureRetentionDeferConsumers');
  f.custody.consumers={complete:true,readers:[{id:'old-raw-reader',payloadIds:['retire'],representation:'raw',released:true,evidence:f.evidence}]};f.save();assert.equal((await f.review()).items[1].decision,'CaptureRetentionDeferConsumers');
  f.custody.consumers.readers[0].representation='disposition';f.custody.consumers.readers[0].released=false;f.save();assert.equal((await f.review()).items[1].decision,'CaptureRetentionDeferConsumers');
  f.custody.consumers.readers=[];f.custody.unknownWriters=['Unresolved external reader'];f.save();assert.equal((await f.review()).items[1].decision,'CaptureRetentionDeferConsumers');
});

test('review does not turn a digest, inaccessible source, recipe declaration or disabled policy into recovery authority',async t=>{
  const f=await fixture(t),preservation=f.policy.retention[0].payloads[0];
  preservation.guarantee='exact';f.save();assert.equal((await f.review()).items[1].decision,'CaptureRetentionDeferRecovery');
  preservation.guarantee='rebuild';f.save();const rebuilt=await f.review();assert.equal(rebuilt.items[1].decision,'CaptureRetentionCandidateRebuild');assert.ok(rebuilt.limitations.some(text=>text.includes('not qualified')));
  preservation.evidence={...f.evidence,sources:[{...f.publication.record,id:randomUUID()}]};f.save();assert.equal((await f.review()).items[1].decision,'CaptureRetentionDeferEvidence');
  preservation.evidence=f.evidence;preservation.lossAcknowledged=false;f.save();assert.equal((await f.review()).items[1].decision,'CaptureRetentionDeferLoss');
  f.policy.enabled=false;f.save();assert.equal((await f.review()).items[1].decision,'CaptureRetentionDeferPolicy');
});

test('stale disposition, changing operator bytes and duplicated selections refuse, while unrelated graph writes are preserved',async t=>{
  const f=await fixture(t);
  await assert.rejects(f.review({manifestDigest:digest('stale')}),{code:'REVISION_CONFLICT'});
  await assert.rejects(f.review({payloadIds:['retire','retire']}),{code:'INVALID_ARGUMENT'});
  let changed=false;
  await assert.rejects(f.review({},async(method,input)=>{const reply=await f.domain(method,input);if(method==='graph.query'&&!changed){changed=true;f.policy.enabled=false;f.save();}return reply;}),{code:'REVISION_CONFLICT'});
  f.policy.enabled=true;f.save();const other=f.write('incident.create',{id:randomUUID(),incident});assert.equal(other.ok,true);const revision=f.store.read(f.contextId).context.revision;
  assert.equal((await f.review()).items[1].decision,'CaptureRetentionCandidateMeaning');assert.equal(f.store.read(f.contextId).context.revision,revision);
});

test('review reports bounded recoverable omissions and preserves legacy manifest/schema identities',async t=>{
  const f=await fixture(t),packet=await f.review({maximumBytes:1024});
  assert.ok(Buffer.byteLength(canonical(packet))<=1024);assert.ok(packet.omittedPayloadIds.length>0);assert.ok(packet.basis.some(item=>item.ref.id===f.publication.record.id));
  const full=await f.review({payloadIds:packet.omittedPayloadIds,maximumBytes:65536});assert.deepEqual(full.omittedPayloadIds,[]);
  const current=await f.domain('graph.query',{contextId:f.contextId,selector:{ids:[f.publication.record.id],assertionStatus:'asserted'},limit:1});assert.deepEqual(current.items[0].record.value.value,f.manifest);assert.equal(full.basis[0].digest,current.items[0].record.digest);
});
