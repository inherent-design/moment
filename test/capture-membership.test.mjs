import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync,unlinkSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setup,incident} from './helpers.mjs';
import {DomainError,bytesDigest,digest,canonical} from '../runtime/json.mjs';
import {publishCapture,captureRead,captureFrontier,captureTreeDigest,captureSchema} from '../runtime/captures.mjs';
import {reviewCaptureRetention} from '../runtime/capture-retention.mjs';
import {captureDependencies} from '../runtime/semantic-core.mjs';

function fixture(t,count=140){
  const f=setup(t),created=f.write('incident.create',{id:randomUUID(),incident});assert.equal(created.ok,true);
  const target={systemId:f.systemId,contextId:f.contextId,incidentId:created.value.ref.id},dir=join(f.directory,'incidents',target.incidentId);mkdirSync(join(dir,'captures/cohort'),{recursive:true,mode:0o700});
  const members=Array.from({length:count},(_value,index)=>{const text='input-'+index,path='captures/cohort/'+(index===0?'saves/level.dat':index+'.jar');mkdirSync(dirname(join(dir,path)),{recursive:true});writeFileSync(join(dir,path),text);return {id:'member-'+index,path,bytes:Buffer.byteLength(text),digest:bytesDigest(text),kind:index===0?'world':'archive',availability:{kind:'present'},pins:[],dependencies:[],requiredBy:[]};});
  const tree={id:'cohort',path:'captures/cohort',bytes:members.reduce((sum,m)=>sum+m.bytes,0),digest:'',kind:'tree',availability:{kind:'members'},pins:[],dependencies:[],requiredBy:[],membership:{files:count,pages:[]}},pages=[];
  for(let index=0;index<Math.ceil(count/64);index++){
    const id=randomUUID(),page={formatVersion:1,target,treeId:tree.id,root:tree.path,index,members:members.slice(index*64,index*64+64)};pages.push({id,page});tree.membership.pages.push({index,digest:digest(page),record:{systemId:f.systemId,contextId:f.contextId,id}});
  }
  tree.digest=captureTreeDigest(tree);
  const manifest={formatVersion:2,id:randomUUID(),target,generation:1,run:{id:'paged-run',category:'historical-runtime',state:'completed',current:false,order:1,pins:[],dependencies:[]},provenance:{dirtyInputDigests:[],tools:[],commands:['Owned small metadata fixture'],environment:[],outcomes:['Historical qualification retained'],limitations:[]},claims:[],payloads:[tree],continuation:{summary:'Retain this meaningful run, not an unbounded file manifest',unresolved:[]},evidence:{sources:[],method:'Owned membership fixture',artifactDigests:[]}};
  const domain=async(method,input)=>{const result=f.call(method,input);if(!result.ok)throw new DomainError(result.error.code,result.error.message,result.error.retry);return result.value;};
  const request={contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest,membershipPages:pages};
  return {...f,target,dir,members,tree,pages,manifest,domain,request,get store(){return f.store;}};
}

test('a bounded tree publishes more than128 file declarations atomically and real readers recover selected member pages',async t=>{
  const f=fixture(t),published=await publishCapture(f.directory,f.request,f.domain),queries=[];
  const root=await captureRead(f.directory,{target:f.target},f.domain);assert.equal(root.manifest.formatVersion,2);assert.equal(root.manifest.payloads.length,1);assert.equal(root.payloads[0].observation,'membership-required');
  const page=await captureRead(f.directory,{target:f.target,membership:{payloadId:'cohort',page:1},maximumBytes:65536},async(method,input)=>{if(method==='graph.query')queries.push(input.selector.ids[0]);return f.domain(method,input);});
  assert.equal(page.membership.members.length,64);assert.deepEqual(page.membership.omittedMemberIds,[]);assert.equal(page.membership.members[0].payload.id,'member-64');assert.equal(page.membership.members[0].observation,'present-unverified');
  assert.ok(queries.includes(f.pages[1].id));assert.ok(!queries.includes(f.pages[0].id));assert.ok(!queries.includes(f.pages[2].id));
  f.reopen();const frontier=await captureFrontier(f.manifest,f.domain);assert.equal(frontier.payloads.length,141);assert.equal(frontier.basis.length,3);assert.equal(frontier.payloads.find(p=>p.id==='member-0').kind,'world');
  assert.equal(captureDependencies(['cohort'],frontier.payloads).length,141);
  const before=f.store.read(f.contextId).context.revision;assert.equal((await publishCapture(f.directory,f.request,f.domain)).digest,published.digest);assert.equal(f.store.read(f.contextId).context.revision,before);
});

test('tree preservation and consumer rules reach members while protected children and pinned originals remain kept',async t=>{
 const f=fixture(t,3),first=await publishCapture(f.directory,f.request,f.domain),evidence={sources:[first.record],method:'Owned explicit fixture preservation policy',artifactDigests:[first.digest]};
 assert.equal(f.write('incident.update',{incidentId:f.target.incidentId,incident:{...incident,status:'completed'},evidence}).ok,true);
 const policyFile=join(f.directory,'retention-policy.json'),custodyFile=join(f.directory,'retention-custody.json'),policy={formatVersion:1,id:randomUUID(),revision:1,enabled:true,scope:[f.target],kinds:['archive'],maximumFiles:8,maximumBytes:65536,authority:evidence,retention:[{target:f.target,manifestDigest:first.digest,payloads:[{id:'cohort',guarantee:'meaning',lossAcknowledged:true,limitations:['Historical staging replay intentionally lost; selected results remain.'],evidence}],claims:[]}]},custody={formatVersion:1,id:randomUUID(),revision:1,policyDigest:'',scope:[f.target],ownerPid:process.pid,participants:['Owned metadata fixture'],confirmed:true,unknownWriters:[],exclusions:[],evidence,consumers:{complete:true,readers:[]}};
 const save=()=>{writeFileSync(policyFile,canonical(policy),{mode:0o600});custody.policyDigest=bytesDigest(readFileSync(policyFile));writeFileSync(custodyFile,canonical(custody),{mode:0o600});};save();
 const input={target:f.target,manifestDigest:first.digest,policyFile,custodyFile,payloadIds:['member-0','member-1'],maximumBytes:65536};
 let review=await reviewCaptureRetention(f.directory,input,f.domain);assert.equal(review.items[0].decision,'CaptureRetentionKeepProtected');assert.equal(review.items[1].decision,'CaptureRetentionCandidateMeaning');assert.ok(review.basis.some(item=>item.ref.id===f.pages[0].id));
 custody.consumers.readers=[{id:'raw-cohort-consumer',payloadIds:['cohort'],representation:'raw',released:false,evidence}];save();review=await reviewCaptureRetention(f.directory,input,f.domain);assert.equal(review.items[1].decision,'CaptureRetentionDeferConsumers');
 const pinned=fixture(t,2);pinned.tree.pins=['Required original milestone'];const published=await publishCapture(pinned.directory,pinned.request,pinned.domain),pinnedEvidence={sources:[published.record],method:'Owned pinned-original fixture',artifactDigests:[published.digest]};assert.equal(pinned.write('incident.update',{incidentId:pinned.target.incidentId,incident:{...incident,status:'completed'},evidence:pinnedEvidence}).ok,true);
 const pinnedPolicy={...policy,id:randomUUID(),scope:[pinned.target],authority:pinnedEvidence,retention:[{...policy.retention[0],target:pinned.target,manifestDigest:published.digest,payloads:[{...policy.retention[0].payloads[0],evidence:pinnedEvidence}]}]};writeFileSync(policyFile,canonical(pinnedPolicy));writeFileSync(custodyFile,canonical({...custody,id:randomUUID(),scope:[pinned.target],policyDigest:bytesDigest(readFileSync(policyFile)),evidence:pinnedEvidence,consumers:{complete:true,readers:[]}}));
 const kept=await reviewCaptureRetention(pinned.directory,{...input,target:pinned.target,manifestDigest:published.digest,payloadIds:['member-1']},pinned.domain);assert.equal(kept.items[0].decision,'CaptureRetentionDeferDependencies');
});

test('member reads preserve budgeted omissions and recheck page authority rather than trusting a root reference',async t=>{
  const f=fixture(t);await publishCapture(f.directory,f.request,f.domain);
  const page=await captureRead(f.directory,{target:f.target,membership:{payloadId:'cohort',page:0},maximumBytes:4096},f.domain);
  assert.ok(Buffer.byteLength(canonical(page))<=4096);assert.ok(page.membership.members.length<64);assert.equal(page.membership.members.length+page.membership.omittedMemberIds.length,64);assert.equal(page.membership.record.id,f.pages[0].id);
  const denied=async(method,input)=>{if(method==='graph.query'&&input.selector.ids.includes(f.pages[0].id))throw new DomainError('NOT_FOUND','Selected membership support unavailable');return f.domain(method,input);};
  await assert.rejects(captureRead(f.directory,{target:f.target,membership:{payloadId:'cohort',page:0}},denied),{code:'NOT_FOUND'});
  await assert.rejects(captureRead(f.directory,{target:f.target,membership:{payloadId:'cohort',page:3}},f.domain),{code:'NOT_FOUND'});
});

test('new member availability is additive and an old exact publication replay does not rewind a later disposition',async t=>{
  const f=fixture(t,2),first=await publishCapture(f.directory,f.request,f.domain),next=structuredClone(f.manifest),page=structuredClone(f.pages[0].page),pageId=randomUUID();
  next.id=randomUUID();next.generation=2;next.previousDigest=first.digest;page.members[1].availability={kind:'intentionally-retired',reason:'Owned fixture intentionally loses raw staging replay',dispositionEvidence:[first.record]};
  next.payloads[0].membership.pages[0]={index:0,digest:digest(page),record:{...first.record,id:pageId}};next.payloads[0].digest=captureTreeDigest(next.payloads[0]);
  unlinkSync(join(f.dir,f.members[1].path));await publishCapture(f.directory,{...f.request,idempotencyKey:randomUUID(),expectedRevision:f.store.read(f.contextId).context.revision,manifest:next,membershipPages:[{id:pageId,page}]},f.domain);
  let read=await captureRead(f.directory,{target:f.target,membership:{payloadId:'cohort',page:0}},f.domain);assert.equal(read.membership.members[1].observation,'absent');
  writeFileSync(join(f.dir,f.members[1].path),'Later unrelated owner bytes');read=await captureRead(f.directory,{target:f.target,membership:{payloadId:'cohort',page:0}},f.domain);assert.equal(read.membership.members[1].observation,'unexpectedly-present');
  await publishCapture(f.directory,f.request,f.domain);assert.equal((await captureRead(f.directory,{target:f.target},f.domain)).generation,2);
  const original=await f.domain('graph.query',{contextId:f.contextId,selector:{ids:[f.pages[0].id],assertionStatus:'asserted'},limit:1});assert.equal(original.items[0].record.value.value.members[1].availability.kind,'present');
});

test('lost membership admission acknowledgment replays the exact batch without duplicating schema, page or manifest records',async t=>{
  const f=fixture(t,65);let lost=true;
  const uncertain=async(method,input)=>{const result=await f.domain(method,input);if(method==='graph.transact'&&lost){lost=false;throw new DomainError('OUTCOME_UNKNOWN','Owned lost batch acknowledgment','reconcile');}return result;};
  await assert.rejects(publishCapture(f.directory,f.request,uncertain),{code:'OUTCOME_UNKNOWN'});const revision=f.store.read(f.contextId).context.revision;
  await publishCapture(f.directory,f.request,f.domain);assert.equal(f.store.read(f.contextId).context.revision,revision);assert.equal((await captureRead(f.directory,{target:f.target,membership:{payloadId:'cohort',page:1}},f.domain)).membership.members.length,1);
});

test('lost schema acknowledgments reconcile the exact write instead of inferring its receipt from schema presence',async t=>{
 for(const name of ['local.capture-manifest','local.capture-membership']){
  const f=fixture(t,2);let lost=true;
  const uncertain=async(method,input)=>{const result=await f.domain(method,input);if(method==='schema.publish'&&input.schema.name===name&&lost){lost=false;throw new DomainError('OUTCOME_UNKNOWN','Owned lost schema acknowledgment','reconcile');}return result;};
  await assert.rejects(publishCapture(f.directory,f.request,uncertain),{code:'OUTCOME_UNKNOWN'});
  await publishCapture(f.directory,f.request,f.domain);assert.equal(f.store.read(f.contextId).context.revision,f.request.expectedRevision+3);assert.equal((await captureRead(f.directory,{target:f.target,membership:{payloadId:'cohort',page:0}},f.domain)).membership.members.length,2);
 }
});

test('wrong digest, incomplete coverage, unsafe members, duplicate identity and protected retirement refuse before graph writes',async t=>{
  for(const kind of ['digest','count','escape','duplicate','protected']){
    const f=fixture(t,2),page=f.pages[0].page;
    if(kind==='digest')page.members[1].bytes++;
    if(kind==='count')f.tree.membership.files++;
    if(kind==='escape')page.members[1].path='captures/cohort/../foreign.jar';
    if(kind==='duplicate')page.members[1].id=page.members[0].id;
    if(kind==='protected')page.members[0].availability={kind:'intentionally-retired',reason:'Invalid protected fixture',dispositionEvidence:[{systemId:f.systemId,contextId:f.contextId,id:randomUUID()}]};
    if(kind!=='digest')f.tree.membership.pages[0].digest=digest(page);f.tree.digest=captureTreeDigest(f.tree);
    const revision=f.store.read(f.contextId).context.revision;
    await assert.rejects(publishCapture(f.directory,f.request,f.domain),kind==='protected'?{code:'FORBIDDEN'}:undefined);assert.equal(f.store.read(f.contextId).context.revision,revision);assert.equal(readFileSync(join(f.dir,f.members[0].path),'utf8'),'input-0');
  }
});

test('version1 manifests keep their schema identity and can advance to a version2 tree without rewriting history',async t=>{
  const f=fixture(t,2),legacy={...f.manifest,formatVersion:1,payloads:[f.members[1]]},input={...f.request,manifest:legacy};delete input.membershipPages;
  const before=captureSchema(),first=await publishCapture(f.directory,input,f.domain);assert.equal(before.version,'1');
  const next={...f.manifest,id:randomUUID(),generation:2,previousDigest:first.digest};await publishCapture(f.directory,{...f.request,idempotencyKey:randomUUID(),expectedRevision:f.store.read(f.contextId).context.revision,manifest:next},f.domain);
  assert.equal((await captureRead(f.directory,{target:f.target},f.domain)).manifest.formatVersion,2);const old=await f.domain('graph.query',{contextId:f.contextId,selector:{ids:[legacy.id],assertionStatus:'asserted'},limit:1});assert.deepEqual(old.items[0].record.value.value,legacy);assert.deepEqual(old.items[0].record.value.schema,before);
});
