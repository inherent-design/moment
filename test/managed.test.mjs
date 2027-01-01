import {publishCapture} from '../runtime/captures.mjs';
import {DomainError} from '../runtime/json.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync, renameSync, symlinkSync, unlinkSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openHome } from '../runtime/home.mjs';
import { serve } from '../runtime/server.mjs';
import { Kernel } from '../runtime/kernel.mjs';
import { createManaged } from '../runtime/managed.mjs';
import { createClient,request } from '../runtime/client.mjs';
import { issueCredential } from '../runtime/credentials.mjs';
import { digest, canonical } from '../runtime/json.mjs';
import { start, stop, cli } from './daemon-fixture.mjs';
import { limits, incident } from './helpers.mjs';

const evidence={sources:[],method:'Managed boundary test',artifactDigests:[]};
async function fixture(t,{inProcess=false}={}) {
  const root=mkdtempSync(join(tmpdir(),'moment-context-'));
  const child=inProcess?await serve(root,openHome({override:root}).registry.systemId):await start(root);
  t.after(async()=>{if(inProcess)await child.close();else await stop(child);rmSync(root,{recursive:true,force:true});});
  const client=createClient(root),contextId=randomUUID(),projectId=randomUUID(),location=join(root,'project');mkdirSync(location);
  const domain=async(method,input)=>{const result=await client.call(method,input);assert.equal(result.ok,true,JSON.stringify(result));return result.value;};
  await domain('context.create',{id:contextId,label:'Selected context',bootstrapProfile:'owner-local',idempotencyKey:'create',limits});
  const registry=JSON.parse(readFileSync(join(root,'registry.json')));
  registry.projects=[{id:projectId,label:'Selected project',locations:[{path:location,kind:'directory'}],origins:[],contextIds:[contextId]}];
  writeFileSync(join(root,'registry.json'),JSON.stringify(registry),{mode:0o600});
  const directory=join(root,'contexts',contextId);mkdirSync(directory,{recursive:true,mode:0o700});
  writeFileSync(join(directory,'manifest.json'),JSON.stringify({formatVersion:1,id:contextId,label:'Selected context',projectIds:[projectId]}),{mode:0o600});
  const write=async(method,input)=>domain(method,{contextId,expectedRevision:(await domain('context.get',{contextId})).revision,idempotencyKey:randomUUID(),...input});
  const createIncident=async(overrides={})=>write('incident.create',{id:randomUUID(),incident:{...incident,...overrides}});
  const managed=createManaged({root});
  const systemId=registry.systemId,owner=JSON.parse(readFileSync(join(root,'runtime/owner.json')));
  const delegate=async(incidentIds,resourceRefs=[],extra={})=>{
    const context=await domain('context.get',{contextId}),old=await domain('control.get',{contextId,ref:context.policy});
    const actions=['context.get','incident.get','incident.list','graph.query','control.get','messages.read'];
    const policy=await write('policy.publish',{policy:{...old.value,id:randomUUID(),parent:context.policy,rules:[...old.value.rules,{id:'admitted-delegates',effect:'permit',actions,when:{kind:'equal',left:{kind:'literal',value:true},right:{kind:'literal',value:true}}}]}});
    await write('policy.activate',{policy:policy.ref,evidence});
    const principalId=randomUUID(),grant=await write('grant.issue',{grant:{id:randomUUID(),principalId,actions,incidentIds,resourceRefs,delegable:false,limits,...(typeof extra==='function'?extra():extra)}});
    const credentialFile=issueCredential(root,principalId,{[contextId]:grant.ref});
    return {principalId,grant,client:createClient(root,{credentialFile}),managed:createManaged({root,credentialFile}),credentialFile};
  };
  return {root,contextId,projectId,systemId,location,domain,write,createIncident,client,managed,delegate,owner};
}

test('a read cannot splice a corrected incident into a packet at the prior revision',async t=>{
  const f=await fixture(t,{inProcess:true}),{contextId,systemId}=f;
  const selected=await f.createIncident(),incidentId=selected.ref.id,target={systemId,contextId,incidentId};
  const call=Kernel.prototype.call;
  let correction;
  t.mock.method(Kernel.prototype,'call',function(method,input,...rest){
    const result=call.call(this,method,input,...rest);
    if(!correction && method==='context.get' && input.contextId===contextId && result.ok)
      correction=call.call(this,'incident.update',{contextId,incidentId,idempotencyKey:randomUUID(),expectedRevision:result.value.revision,
        incident:{...selected.value,purpose:'Do not release the artifact'},evidence},f.owner.principalId);
    return result;
  });
  const packet=await f.managed.call('workspace.read',{target,includeMessages:false});
  assert.equal(correction?.ok,true,JSON.stringify(correction));
  assert.equal(packet.error?.code,'REVISION_CONFLICT',JSON.stringify({context:packet.value?.context.revision,incident:packet.value?.incident.revision,error:packet.error}));
  assert.equal(packet.error.retry,'refresh');
  const fresh=await f.client.call('workspace.read',{target});
  assert.equal(fresh.value.incident.value.purpose,'Do not release the artifact');
  assert.equal(fresh.value.incident.revision,fresh.value.context.revision);
});

test('last-part grant loss, credential rebinding and project removal discard all earlier details',async t=>{
  const f=await fixture(t,{inProcess:true}),{contextId,systemId,projectId}=f;
  const incidentId=(await f.createIncident({purpose:'Selected detail'})).ref.id;
  const target={contextId,systemId,projectId,incidentId};
  const d=await f.delegate([incidentId]);
  const other=await f.write('grant.issue',{grant:{...d.grant.value,id:randomUUID()}});
  const call=Kernel.prototype.call;
  let change;
  t.mock.method(Kernel.prototype,'call',function(method,input,...rest){
    const result=call.call(this,method,input,...rest);
    if(change && method==='graph.query' && input.contextId===contextId && result.ok) {
      const run=change;change=undefined;run(this);
    }
    return result;
  });
  const read=()=>d.managed.call('workspace.read',{target,includeMessages:false});
  assert.equal((await read()).value.incident.ref.id,incidentId);
  async function denied(inject,code) {
    change=inject;
    const packet=await read();
    assert.equal(change,undefined);
    assert.equal(packet.error?.code,code);
    assert.equal(Object.hasOwn(packet,'value'),false);
    assert.ok(!JSON.stringify(packet.error).includes('Selected detail'));
  }
  const registry=join(f.root,'registry.json'),initial=readFileSync(registry);
  await denied(()=>writeFileSync(registry,JSON.stringify({...JSON.parse(initial),projects:[]})),'NOT_FOUND');
  writeFileSync(registry,initial);
  await denied(()=>writeFileSync(registry,JSON.stringify({...JSON.parse(initial),systemId:randomUUID()})),'NOT_FOUND');
  writeFileSync(registry,initial);
  const original=readFileSync(d.credentialFile);
  await denied(()=>writeFileSync(d.credentialFile,JSON.stringify({...JSON.parse(original),grants:{[contextId]:other.ref}})),'REVISION_CONFLICT');
  writeFileSync(d.credentialFile,original);
  const expectedRevision=(await f.domain('context.get',{contextId})).revision;
  let revoked;
  await denied(kernel=>{
    revoked=call.call(kernel,'grant.revoke',{contextId,expectedRevision,idempotencyKey:randomUUID(),grant:d.grant.ref,reason:'Late change'},f.owner.principalId);
  },'FORBIDDEN');
  assert.equal(revoked.ok,true);
  assert.equal((await read()).error.code,'FORBIDDEN');
  assert.equal((await f.client.call('workspace.read',{target})).ok,true);
});

for(const via of ['finding','evidence','basis'])test('a receiving decision in the '+via+' changes without editing the action',async t=>{
  const {readBrief}=await import('../runtime/brief.mjs');
  const f=await fixture(t,{inProcess:true}),{systemId,contextId,projectId}=f;
  const main=await f.createIncident(),incidentId=main.ref.id,target={systemId,contextId,projectId,incidentId};
  const receiver=await f.createIncident({purpose:'Receiver approval'});
  const other=await f.createIncident({purpose:'Fixed source'});
  const ref=receiver.ref,nextAction='Prepare a local copy';
  const result=await f.write('work.publish',{id:randomUUID(),historyId:randomUUID(),incidentId,expectedIncidentDigest:main.digest,
    head:{formatVersion:1,work:target,summary:'Approved for review',state:'open',nextAction,
      basis:[{key:'ref:'+systemId+'/'+contextId+'/'+ref.id,revision:receiver.digest},
        {key:'ref:'+systemId+'/'+contextId+'/'+other.ref.id,revision:other.digest}],
      evidence:{...evidence,sources:via==='evidence'?[ref]:[other.ref]},
      required:[],provisional:[],history:[],pendingOperations:[],
      findings:via!=='finding'?[]:[{id:'review',text:'Read the receiving decision',status:'observed',
        support:[{ref,use:'support',qualification:'Required check',availability:'present'}]}]}});
  const change=receipt=>f.write('incident.update',{incidentId:receipt.ref.id,incident:{...receipt.value,status:'resting'},evidence});
  const compare=async changed=>{
    const status=await f.domain('managed.status',{contextId,work:target});
    assert.equal(status.workApplicability.state,changed?'historical':'current');
    const brief=await readBrief(f.managed,target,f.location);
    assert.equal(brief.ok,true,JSON.stringify(brief.error));
    assert.equal(brief.value.display.recordedAction,changed?undefined:nextAction);
    const page=await f.managed.call('workspace.read',{target,timeline:{question:'resume'}});
    const entry=page.value.timeline.entries.find(row=>row.ref.id===result.current.id);
    assert.equal(!!entry.disputed,changed);
    assert.equal(entry.nextAction,changed?undefined:nextAction);
  };
  await change(await f.createIncident({purpose:'Independent correction'}));
  await compare(false);
  await change(receiver);
  await compare(true);
  assert.equal((await f.domain('control.get',{contextId,ref:result.current})).value.nextAction,nextAction);
});

test('an individually named receipt loses applicability even if another assertion remains',async t=>{
  const f=await fixture(t,{inProcess:true}),{systemId,contextId,projectId}=f;
  const first=await f.createIncident(),incidentId=first.ref.id,target={systemId,contextId,projectId,incidentId};
  const document={type:'string'},schema={name:'receipt.item',version:'1',digest:digest(document)};
  await f.write('schema.publish',{schema,document});
  const record={systemId,contextId,id:randomUUID()};
  const claim=()=>({kind:'assertion.put',assertion:{id:randomUUID(),record,evidence}});
  const chosen=claim();
  await f.write('graph.transact',{changes:[{kind:'record.put',record:{kind:'atom',id:record.id,schema,value:'J'}},chosen,claim()]});
  const item=(await f.domain('graph.query',{contextId,selector:{ids:[record.id],assertionStatus:'any'},limit:1})).items[0];
  const receipt=item.support.find(row=>row.assertion.ref.id===chosen.assertion.id).assertion;
  const ref=receipt.ref;
  await f.write('work.publish',{id:randomUUID(),historyId:randomUUID(),incidentId,expectedIncidentDigest:first.digest,
    head:{formatVersion:1,work:target,summary:'Specific receipt',state:'open',nextAction:'Review',
      basis:[{key:'ref:'+systemId+'/'+contextId+'/'+ref.id,revision:receipt.digest}],evidence:{...evidence,sources:[ref]},
      required:[{ref,use:'support',qualification:'Receipt',availability:'present'}],provisional:[],findings:[],history:[],pendingOperations:[]}});
  const status=async()=>(await f.domain('managed.status',{contextId,work:target})).workApplicability.state;
  const resume=async()=>{
    // A workspace caller cannot query an assertion by id or borrow managed.status.
    const result=await f.managed.call('workspace.read',{target,timeline:{question:'resume'}});
    assert.equal(result.ok,false);assert.equal(result.error.code,'NOT_FOUND');
  };
  assert.equal(await status(),'current');
  await resume();
  await f.write('graph.transact',{changes:[{kind:'assertion.withdraw',assertionId:ref.id,reason:'Rejected J'}]});
  assert.equal(await status(),'historical');
  await resume();
});

test('resume sees a required withdrawal outside the page and preserves the signed recording',async t=>{
  const {readBrief,briefText}=await import('../runtime/brief.mjs');
  const f=await fixture(t,{inProcess:true}),{systemId,contextId,projectId}=f;
  const first=await f.createIncident(),incidentId=first.ref.id,target={systemId,contextId,projectId,incidentId};
  const document={type:'string'},schema={name:'support.claim',version:'1',digest:digest(document)};
  await f.write('schema.publish',{schema,document});
  const ref={systemId,contextId,id:randomUUID()},unrelated={...ref,id:randomUUID()};
  const add=r=>({kind:'record.put',record:{kind:'atom',id:r.id,schema,value:'Receiving check'}});
  const claim=r=>({kind:'assertion.put',assertion:{id:randomUUID(),record:r,evidence}});
  const a=claim(ref),b=claim(ref),other=claim(unrelated);
  await f.write('graph.transact',{changes:[add(ref),add(unrelated),a,b,other]});
  const source=(await f.domain('graph.query',{contextId,selector:{ids:[ref.id],assertionStatus:'any'},limit:1})).items[0].record;
  const publish=async()=>{
    const before=await f.domain('incident.get',{contextId,incidentId});
    return f.write('work.publish',{id:randomUUID(),historyId:randomUUID(),incidentId,expectedIncidentDigest:before.digest,
      head:{formatVersion:1,work:target,summary:'Receiving check recorded',state:'open',nextAction:'Prepare a local copy',
        basis:[{key:'ref:'+systemId+'/'+contextId+'/'+ref.id,revision:source.digest}],evidence:{...evidence,sources:[ref]},
        required:[{ref,use:'support',qualification:'Receipt',availability:'present'}],provisional:[],findings:[],history:[],pendingOperations:[]}});
  };
  const withdraw=assertion=>f.write('graph.transact',{changes:[{kind:'assertion.withdraw',assertionId:assertion.assertion.id,reason:'Corrected at source'}]});
  const status=async()=>(await f.domain('managed.status',{contextId,work:target})).workApplicability.state;
  const brief=async()=>{
    const r=await readBrief(f.managed,target,f.location);
    assert.equal(r.ok,true,JSON.stringify(r.error));return r.value.display.recordedAction;
  };
  const head=await publish();
  const original=()=>f.domain('control.get',{contextId,ref:head.current});
  const prior=await original();
  await withdraw(other);
  assert.equal(await status(),'current');
  assert.equal(await brief(),prior.value.nextAction);
  await withdraw(a);
  const page=async more=>(await f.managed.call('workspace.read',{target,limit:1,timeline:{question:'resume',...more}})).value;
  const held=(await page()).timeline.entries[0];
  assert.equal(held.disputed,true);
  assert.equal(held.nextAction,undefined);
  assert.equal(held.digest,prior.digest);
  const hidden=await page({originalId:head.history.id});
  assert.deepEqual(hidden.omittedRefs,[head.current]);
  assert.match(hidden.timeline.guidance,/required source changed/);
  const report=(await readBrief(f.managed,target,f.location)).value;
  assert.match(report.notes.join(' '),/disputed.*withdrawal/);
  assert.match(briefText(report),/disputed[\s\S]+Recorded text · Receiving check recorded/);
  assert.equal(await brief(),undefined);
  assert.equal(await status(),'historical');
  assert.deepEqual(await original(),prior);
  await publish();
  assert.equal(await status(),'current');
  assert.equal(await brief(),prior.value.nextAction);
  await withdraw(b);
  await publish();
  assert.equal(await status(),'historical');
  assert.equal(await brief(),undefined);
  assert.deepEqual(await original(),prior);
});

test('a brief fences one incident on the selected grant, never borrowing a context neighbor',async t=>{
  const {readBrief}=await import('../runtime/brief.mjs');
  const f=await fixture(t),{systemId,projectId,contextId,location}=f;
  const selected=await f.createIncident({purpose:'Inspect only',continuation:[]}),incidentId=selected.ref.id;
  const work={systemId,projectId,contextId,incidentId},source={systemId,contextId,id:randomUUID()};
  const document={type:'string'},schema={name:'brief.source',version:'1',digest:digest(document)};
  await f.write('schema.publish',{schema,document});
  const body='Do not retry. Preserve the unrelated correction.';
  await f.write('graph.transact',{changes:[{kind:'record.put',record:{kind:'atom',id:source.id,schema,value:body}}]});
  const current=async(refId,client=f.managed)=>{
    const r=await readBrief(client,work,location,refId);assert.equal(r.ok,true,JSON.stringify(r));return r.value;
  };
  const empty=await current();
  assert.equal(empty.selection.kind,'empty');
  assert.equal(empty.coverage.state,'unknown');
  assert.ok(!JSON.stringify(empty).includes(body));
  assert.equal((await readBrief(f.managed,work,location,source.id)).error.code,'NOT_FOUND');
  await f.write('incident.update',{incidentId,incident:{...selected.value,continuation:[source]},evidence});
  const delegate=await f.delegate([incidentId],[source]);
  const choice=await current(undefined,delegate.managed);
  assert.equal(choice.selection.kind,'choices');assert.deepEqual(choice.selection.ids,[source.id]);
  assert.equal((await current(source.id,delegate.managed)).display.quote,body);
  const original=await f.domain('incident.get',{contextId,incidentId});
  const head={formatVersion:1,work,summary:'Keep the independent correction',state:'open',
    basis:[{key:'ref:'+systemId+'/'+contextId+'/'+source.id,revision:(await current(source.id)).selection.source.digest}],
    findings:[],provisional:[],required:[],history:[],pendingOperations:[],nextAction:'Prepare the local check',evidence:{...evidence,sources:[source]}};
  const saved=await f.write('work.publish',{id:randomUUID(),historyId:randomUUID(),incidentId,expectedIncidentDigest:original.digest,head});
  const listing=async (client=f.managed)=>{
    const r=await client.call('workspace.attach',{contextId,location,browse:{query:incidentId}});
    assert.equal(r.ok,true,JSON.stringify(r.error));
    assert.equal(r.value.page.total,1);
    const row=r.value.page.items[0];
    for(const quote of [head.nextAction,head.summary,body])assert.ok(!JSON.stringify(row).includes(quote));
    return row;
  };
  const listed=await listing();
  assert.deepEqual(listed.recorded,{id:saved.current.id,revision:listed.revision,state:'open',pending:0,projectId:work.projectId});
  const active=await current();
  assert.equal(active.selection.source.id,saved.current.id);
  assert.equal(active.display.recordedAction,head.nextAction);
  assert.equal(active.pending,0);
  const before=await f.domain('incident.get',{contextId,incidentId});
  const changed={...before.value,purpose:'Hold the local check. Preserve the correction.'};
  const crossing=await readBrief({call:async(op,args)=>{
    if(args.timeline)await f.write('incident.update',{incidentId,incident:changed,evidence});
    return f.managed.call(op,args);
  }},work,location);
  assert.equal(crossing.error.code,'REVISION_CONFLICT');
  assert.ok(!JSON.stringify(crossing).includes(head.nextAction));
  const corrected=await current(saved.current.id);
  assert.equal(corrected.display.purpose,changed.purpose);
  assert.equal(corrected.display.recordedAction,undefined);
  assert.match(corrected.notes.join(' '),/different revisions/);
  const after=await f.domain('incident.get',{contextId,incidentId});
  assert.equal(corrected.asOf,after.revision);
  const held=await listing();assert.ok(held.revision>held.recorded.revision);
  await f.write('incident.update',{incidentId,incident:{...changed,continuation:[source]},evidence});
  assert.equal((await readBrief(f.managed,work,location,saved.current.id)).error.code,'NOT_FOUND');
  assert.equal((await listing()).recorded,undefined);
  assert.deepEqual((await f.domain('control.get',{contextId,ref:saved.current})).value,head);
});

test('the public client routes adapter calls locally and keeps the selected credential',async t=>{
  const f=await fixture(t),{client,contextId,systemId,root}=f;
  const {ref}=await f.createIncident(),hidden=await f.createIncident({purpose:'Other work'});
  const selected={contextId,incidentId:ref.id};
  const raw=await request(root,'workspace.attach',selected);
  assert.equal(raw.error?.code,-32601,'an adapter is not a socket method');
  const attached=await client.call('workspace.attach',selected);
  assert.equal(attached.ok,true,JSON.stringify(attached));
  assert.equal(attached.value.attachment.incidentId,ref.id);
  const delegate=await f.delegate([ref.id]);
  const input={target:{systemId,...selected}};
  const pending=delegate.client.call('workspace.read',input);
  input.target.incidentId=hidden.ref.id;
  const packet=await pending;
  assert.equal(packet.ok,true,JSON.stringify(packet));
  assert.equal(packet.value.attachment.principalId,delegate.principalId);
  assert.equal(packet.value.incident.ref.id,ref.id);
  assert.equal((await delegate.client.call('workspace.read',input)).error.code,'NOT_FOUND');
  const {token}=JSON.parse(readFileSync(delegate.credentialFile));
  assert.equal((await createClient(root,{token}).call('workspace.read',input)).error.code,'NOT_FOUND');
  // An omitted home must not retarget an explicit credential to MOMENT_HOME.
  const prior=process.env.MOMENT_HOME;
  try {
    process.env.MOMENT_HOME=root;
    const invalid=await createClient(undefined,{token}).call('workspace.attach',selected);
    assert.equal(invalid.error?.code,'INVALID_ARGUMENT');
  } finally {
    if(prior===undefined)delete process.env.MOMENT_HOME;
    else process.env.MOMENT_HOME=prior;
  }
  const missing=createClient(root,{credentialFile:join(root,'absent')});
  assert.equal((await missing.call('workspace.attach',selected)).error.code,'UNAUTHENTICATED');
  assert.equal((await client.call('workspace.read',{target:{...input.target,principalId:f.owner.principalId}})).error.code,'INVALID_ARGUMENT');
});

test('public client discovery is offline and a missing store stays absent',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'moment-offline-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const root=join(dir,'absent'),client=createClient(root);
  const result=await client.call('bindings.discover',{operationId:'workspace.read'});
  assert.equal(result.ok,true,JSON.stringify(result.error));
  assert.equal(result.value.operations[0].id,'workspace.read');
  assert.equal((await client.call('workspace.attach',{})).ok,false);
  assert.equal(existsSync(root),false);
});

test('offline bindings discovery does not initialize or start a personal store',async t=>{
  const parent=mkdtempSync(join(tmpdir(),'moment-offline-'));t.after(()=>rmSync(parent,{recursive:true,force:true}));
  const root=join(parent,'absent');
  const result=await createManaged({root}).call('bindings.discover',{});
  assert.equal(result.ok,true);assert.equal(result.value.exposedOperations.length,49);
  assert.ok(result.value.exposedOperations.includes('matrix.challenge'));
  assert.ok(result.value.exposedOperations.includes('memory.notice.read'));
  assert.ok(!result.value.exposedOperations.includes('memory.hook'));
  assert.ok(result.value.exposedOperations.includes('matrix.assess'));
  assert.ok(result.value.exposedOperations.includes('memory.recovery.read'));
  assert.ok(!result.value.exposedOperations.includes('memory.observe'));
  assert.ok(result.value.exposedOperations.includes('housekeeping.record'));assert.ok(result.value.exposedOperations.includes('housekeeping.read'));assert.ok(result.value.exposedOperations.includes('memory.read'));assert.ok(result.value.exposedOperations.includes('memory.assessments.read'));assert.ok(result.value.exposedOperations.includes('memory.focus'));assert.ok(result.value.exposedOperations.includes('memory.configure'));assert.ok(result.value.exposedOperations.includes('guidance.review'));assert.equal(existsSync(root),false);
  for(const operation of ['checkout.observe','session.attach','session.bind','session.read','session.close','work.publish','participation.claim','participation.release','stream.configure','stream.begin','stream.observe','stream.seal','managed.status','incident.reopen'])assert.ok(result.value.exposedOperations.includes(operation),operation);
});

test('native context reads discover capture disposition and deny its body under current delegated authority',async t=>{
  const f=await fixture(t),created=await f.createIncident(),target={systemId:f.systemId,contextId:f.contextId,incidentId:created.ref.id},manifest={formatVersion:1,id:randomUUID(),target,generation:1,run:{id:'fixture',category:'checks',state:'completed',current:false,order:1,pins:[],dependencies:[]},provenance:{dirtyInputDigests:[],tools:[],commands:[],environment:[],outcomes:[],limitations:[]},claims:[],payloads:[],continuation:{summary:'Selected capture meaning',unresolved:[]},evidence};
  const captureDomain=async(m,a)=>{const result=await f.client.call(m,a);if(!result.ok)throw new DomainError(result.error.code,result.error.message,result.error.retry);return result.value;};
  await publishCapture(f.root,{contextId:f.contextId,expectedRevision:(await f.domain('context.get',{contextId:f.contextId})).revision,idempotencyKey:randomUUID(),manifest},captureDomain);
  const packet=await f.managed.call('workspace.read',{target});assert.equal(packet.ok,true,JSON.stringify(packet));assert.equal(packet.value.captureDisposition.availability,'registered');
  const read=await f.managed.call('captures.read',{target});assert.equal(read.ok,true,JSON.stringify(read));assert.deepEqual(read.value.manifest,manifest);
  const delegate=await f.delegate([target.incidentId],[{systemId:f.systemId,contextId:f.contextId,id:randomUUID()}]);
  const limited=await delegate.managed.call('workspace.read',{target});assert.equal(limited.ok,true,JSON.stringify(limited));assert.equal(limited.value.captureDisposition.availability,'unavailable');assert.equal(limited.value.captureDisposition.record,undefined);
  const denied=await delegate.managed.call('captures.read',{target});assert.equal(denied.ok,false);assert.equal(denied.error.code,'NOT_FOUND');
});

test('explicit project/location/context selects central work without guessing the bridge directory',async t=>{
  const f=await fixture(t);
  const empty=await f.managed.call('workspace.attach',{});
  assert.deepEqual(empty.value,{kind:'needs_selection',reason:'no_context',candidates:[],more:false});
  const selected=await f.managed.call('workspace.attach',{projectId:f.projectId,location:f.location});
  assert.equal(selected.ok,true,JSON.stringify(selected));assert.equal(selected.value.kind,'attached');
  assert.equal(selected.value.attachment.contextId,f.contextId);assert.equal(selected.value.attachment.incidentId,undefined);
  const one=await f.createIncident(),two=await f.createIncident({purpose:'Another independent purpose'});
  const ambiguous=await f.managed.call('workspace.attach',{contextId:f.contextId});
  assert.equal(ambiguous.value.reason,'ambiguous_incident');assert.equal(ambiguous.value.candidates.length,2);
  const exact=await f.managed.call('workspace.attach',{contextId:f.contextId,incidentId:two.ref.id});
  assert.equal(exact.value.attachment.incidentId,two.ref.id);
  assert.equal(exact.value.attachment.principalId,f.owner.principalId);
  assert.equal((await f.managed.call('workspace.attach',{contextId:f.contextId,projectId:randomUUID()})).error.code,'NOT_FOUND');
  assert.equal((await f.managed.call('workspace.attach',{contextId:f.contextId,projectId:f.projectId,location:tmpdir()})).error.code,'INVALID_ARGUMENT');
  assert.equal((await f.managed.call('workspace.attach',{contextId:f.contextId,location:tmpdir(),incidentId:randomUUID()})).error.code,'INVALID_ARGUMENT');
  assert.equal(existsSync(join(f.location,'.moment')),false);
  assert.equal(one.ref.contextId,f.contextId);
});

test('incident listing filters current per-incident admission before pagination and historical reads',async t=>{
  const f=await fixture(t),hidden=await f.createIncident({purpose:'Invisible'}),visible=await f.createIncident({purpose:'Visible'});
  const d=await f.delegate([visible.ref.id]);
  const page=await d.client.call('incident.list',{contextId:f.contextId,limit:1});
  assert.equal(page.ok,true,JSON.stringify(page));assert.deepEqual(page.value.items.map(i=>i.ref.id),[visible.ref.id]);assert.equal(page.value.nextCursor,undefined);
  assert.equal((await d.client.call('incident.list',{contextId:f.contextId,limit:1,statuses:[]})).value.items.length,0);
  const selected=await d.managed.call('workspace.attach',{projectId:f.projectId});
  assert.equal(selected.value.attachment.incidentId,visible.ref.id);
  assert.equal(selected.value.attachment.principalId,d.principalId);
  assert.deepEqual(selected.value.attachment.grant,d.grant.ref);
  assert.equal((await d.managed.call('workspace.attach',{contextId:f.contextId,incidentId:hidden.ref.id})).error.code,'NOT_FOUND');
  const revision=(await f.domain('context.get',{contextId:f.contextId})).revision;
  await f.write('grant.revoke',{grant:d.grant.ref,reason:'Current authority changed'});
  assert.equal((await d.client.call('incident.list',{contextId:f.contextId,atRevision:revision,limit:10})).error.code,'FORBIDDEN');
  assert.equal((await d.managed.call('workspace.read',{target:selected.value.attachment})).error.code,'INVALID_ARGUMENT'); // authentication fields are not routing input
  assert.equal((await d.managed.call('workspace.read',{target:{systemId:f.systemId,contextId:f.contextId,incidentId:visible.ref.id}})).ok,false);
});

test('incident cursors retain their snapshot and refuse cross-selection or principal reuse',async t=>{
  const f=await fixture(t);await f.createIncident();await f.createIncident();
  const page=await f.domain('incident.list',{contextId:f.contextId,limit:1});assert.ok(page.nextCursor);
  await f.createIncident();
  const next=await f.domain('incident.list',{contextId:f.contextId,limit:1,cursor:page.nextCursor});
  assert.equal(next.snapshotRevision,page.snapshotRevision);assert.equal(next.nextCursor,undefined);
  assert.notEqual(next.items[0].ref.id,page.items[0].ref.id);
  assert.equal((await f.client.call('incident.list',{contextId:f.contextId,limit:1,cursor:page.nextCursor,statuses:['resting']})).error.code,'INVALID_ARGUMENT');
  const d=await f.delegate('all');
  assert.equal((await d.client.call('incident.list',{contextId:f.contextId,limit:1,cursor:page.nextCursor})).error.code,'INVALID_ARGUMENT');
});

test('context packets preserve exact stored digests, enforce byte bounds and refuse inaccessible explicit detail',async t=>{
  const f=await fixture(t),selected=await f.createIncident();
  const document={type:'string'},schema={name:'fixture.packet',version:'1',digest:digest(document)};await f.write('schema.publish',{schema,document});
  const id=randomUUID(),hiddenId=randomUUID();
  await f.write('graph.transact',{changes:[id,hiddenId].map(id=>({kind:'record.put',record:{kind:'atom',id,schema,value:id===hiddenId?'hidden detail':'Visible observation'}}))});
  const ref={systemId:f.systemId,contextId:f.contextId,id},target={systemId:f.systemId,contextId:f.contextId,incidentId:selected.ref.id};
  await f.write('incident.update',{incidentId:selected.ref.id,incident:{...selected.value,continuation:[ref]},evidence});
  const d=await f.delegate([selected.ref.id],[ref]);
  const result=await d.managed.call('workspace.read',{target,detailRefs:[ref]});
  assert.equal(result.ok,true,JSON.stringify(result));assert.ok(Buffer.byteLength(canonical(result.value))<=16384);
  assert.equal(result.value.records.length,1);const stored=result.value.records[0].record;
  assert.equal(stored.digest,digest(stored.value));assert.equal(stored.value.value,'Visible observation');
  assert.equal((await d.managed.call('workspace.read',{target,maximumBytes:1})).error.code,'LIMIT_EXCEEDED');
  const inaccessible={...ref,id:hiddenId};
  const timeline={question:'resume'};
  for(const denied of [inaccessible,{...ref,contextId:randomUUID()}]){
    const read=await d.managed.call('workspace.read',{target,timeline,detailRefs:[ref,denied],limit:1});
    assert.equal(read.error.code,'NOT_FOUND');
  }
  assert.equal((await d.managed.call('workspace.read',{target,detailRefs:[ref,inaccessible],limit:1})).error.code,'NOT_FOUND');
  assert.equal((await d.managed.call('workspace.read',{target:{...target,systemId:randomUUID()}})).error.code,'NOT_FOUND');
  assert.equal((await d.managed.call('workspace.read',{target,detailRefs:[{...ref,contextId:randomUUID()}]})).error.code,'NOT_FOUND');
  assert.equal((await d.managed.call('workspace.read',{target:{...target,projectId:randomUUID()}})).error.code,'NOT_FOUND');
  const missing=createManaged({root:f.root,credentialFile:join(f.root,'missing.json')});
  assert.equal((await missing.call('workspace.read',{target})).error.code,'UNAUTHENTICATED');
});

async function packetFixture(t,values) {
  const f=await fixture(t),selected=await f.createIncident();
  const document={type:'string'},schema={name:'fixture.packing',version:'1',digest:digest(document)};
  await f.write('schema.publish',{schema,document});
  const records=values.map(value=>({kind:'atom',id:randomUUID(),schema,value}));
  await f.write('graph.transact',{changes:records.map(record=>({kind:'record.put',record}))});
  const refs=records.map(record=>({systemId:f.systemId,contextId:f.contextId,id:record.id}));
  await f.write('incident.update',{incidentId:selected.ref.id,incident:{...selected.value,continuation:refs},evidence});
  const target={systemId:f.systemId,contextId:f.contextId,incidentId:selected.ref.id};
  return {...f,selected,records,refs,target,read:options=>f.managed.call('workspace.read',{target,maximumBytes:65536,...options})};
}

test('incident evidence and continuation references resolve as incidents under current authority',async t=>{
  const f=await packetFixture(t,['Current handoff']),created=await f.createIncident({purpose:'Resting future work'});
  const child=await f.write('incident.update',{incidentId:created.ref.id,incident:{...created.value,status:'resting'},evidence});
  const assertionId=randomUUID();
  await f.write('graph.transact',{changes:[{kind:'assertion.put',assertion:{id:assertionId,record:f.refs[0],evidence:{...evidence,sources:[child.ref]}}}]});
  const explicit=await f.read({detailRefs:[f.refs[0]]});assert.equal(explicit.ok,true,JSON.stringify(explicit));assert.equal(explicit.value.records[0].record.ref.id,f.refs[0].id);
  await f.write('incident.update',{incidentId:f.selected.ref.id,incident:{...f.selected.value,continuation:[child.ref,f.refs[0]]},evidence});
  const automatic=await f.read();assert.equal(automatic.ok,true,JSON.stringify(automatic));
  assert.equal(automatic.value.referencedIncidents[0].ref.id,child.ref.id);assert.equal(automatic.value.referencedIncidents[0].value.status,'resting');
  const detail=await f.read({detailRefs:[child.ref]});assert.equal(detail.ok,true,JSON.stringify(detail));assert.equal(detail.value.referencedIncidents[0].digest,child.digest);
  const denied=await f.delegate([f.selected.ref.id],f.refs);
  const hidden=await denied.managed.call('workspace.read',{target:f.target,detailRefs:[f.refs[0]],maximumBytes:1});
  assert.equal(hidden.error.code,'NOT_FOUND','Explicit dependency denial precedes byte omission');
  const hiddenIncident=await denied.managed.call('workspace.read',{target:f.target,detailRefs:[child.ref]});assert.equal(hiddenIncident.error.code,'NOT_FOUND');
});

test('current-checkpoint publication retains75 historical references across partial publication, conflicts and exact replay',async t=>{
  const f=await packetFixture(t,Array.from({length:75},(_,i)=>'Historical '+i+': '+'old qualification '.repeat(40)));
  const resting=await f.write('incident.update',{incidentId:f.selected.ref.id,incident:{...f.selected.value,status:'resting',continuation:f.refs},evidence});
  const current={kind:'atom',id:randomUUID(),schema:f.records[0].schema,value:'Current: qualification complete; next wait for the owner decision. Native goal stays paused.'};
  const history={...current,id:randomUUID(),value:canonical({role:'historical selection, not current directions',refs:f.refs})};
  const request={contextId:f.contextId,expectedRevision:(await f.domain('context.get',{contextId:f.contextId})).revision,idempotencyKey:randomUUID(),changes:[current,history].map(record=>({kind:'record.put',record}))};
  const publication=await f.domain('graph.transact',request);
  assert.deepEqual((await f.domain('incident.get',{contextId:f.contextId,incidentId:f.selected.ref.id})).value,resting.value,'Prepared graph records do not implicitly select themselves');
  const currentRef={systemId:f.systemId,contextId:f.contextId,id:current.id},historyRef={...currentRef,id:history.id};
  const pointer={contextId:f.contextId,expectedRevision:publication.revision,idempotencyKey:randomUUID(),incidentId:f.selected.ref.id,incident:{...resting.value,continuation:[currentRef,historyRef]},evidence};
  await f.createIncident({purpose:'Unrelated concurrent work'});
  assert.equal((await f.client.call('incident.update',pointer)).error.code,'REVISION_CONFLICT');
  assert.equal((await f.domain('graph.query',{contextId:f.contextId,selector:{ids:[current.id,history.id],assertionStatus:'any'},limit:2})).items.length,2,'Conflict preserves both prepared records');
  const unchanged=await f.domain('incident.get',{contextId:f.contextId,incidentId:f.selected.ref.id});assert.equal(unchanged.digest,resting.digest);
  const refreshed={...pointer,idempotencyKey:randomUUID(),expectedRevision:(await f.domain('context.get',{contextId:f.contextId})).revision};
  await f.domain('incident.update',refreshed); // Discard the acknowledgment, retaining the exact request.
  const beforeReplay=(await f.domain('context.get',{contextId:f.contextId})).revision;
  const replay=await f.domain('incident.update',refreshed);assert.equal(replay.value.status,'resting');
  assert.equal((await f.domain('context.get',{contextId:f.contextId})).revision,beforeReplay,'Exact uncertain-request reconciliation creates no extra revision');
  const packet=await f.read({maximumBytes:16384,limit:1});assert.equal(packet.ok,true,JSON.stringify(packet));assert.equal(packet.value.records[0].record.ref.id,current.id);assert.deepEqual(packet.value.omittedRefs,[historyRef]);
  const recovered=await f.read({detailRefs:[historyRef],maximumBytes:32768});assert.equal(recovered.ok,true,JSON.stringify(recovered));
  assert.deepEqual(JSON.parse(recovered.value.records[0].record.value.value).refs,f.refs);
  const historical=await f.domain('graph.query',{contextId:f.contextId,selector:{ids:f.refs.map(r=>r.id),assertionStatus:'any'},limit:100});assert.equal(historical.items.length,75);
  const competing=await f.write('incident.update',{incidentId:f.selected.ref.id,incident:{...replay.value,continuation:[historyRef,currentRef]},evidence});
  assert.notEqual(competing.digest,replay.digest,'A changed incident basis requires a new writer decision, not blind retry');
  const oldReceipt=await f.domain('incident.update',refreshed);assert.equal(oldReceipt.digest,replay.digest);
  assert.equal((await f.domain('incident.get',{contextId:f.contextId,incidentId:f.selected.ref.id})).digest,competing.digest,'Historical receipt replay does not overwrite a later writer');
});

test('typed controls, cyclic relation dependencies and read-budget recovery stay bounded and authorized',async t=>{
  const f=await packetFixture(t,['Current state']),context=await f.domain('context.get',{contextId:f.contextId});
  const control=await f.read({detailRefs:[context.policy],limit:1});assert.equal(control.ok,true,JSON.stringify(control));assert.equal(control.value.controls[0].ref.id,context.policy.id);assert.deepEqual(control.value.records,[]);
  const document={type:'object',additionalProperties:true},schema={name:'fixture.dependencies',version:'1',digest:digest(document)};await f.write('schema.publish',{schema,document});
  const a=randomUUID(),b=randomUUID(),ref=id=>({systemId:f.systemId,contextId:f.contextId,id});
  await f.write('graph.transact',{changes:[{kind:'record.put',record:{kind:'relation',id:a,schema,roles:{next:[ref(b)]}}},{kind:'record.put',record:{kind:'relation',id:b,schema,roles:{next:[ref(a)]}}}]});
  const cycle=await f.read({detailRefs:[ref(a)]});assert.equal(cycle.ok,true,JSON.stringify(cycle));assert.equal(cycle.value.records[0].record.ref.id,a);
  const timeline={question:'explain'},detailRefs=[ref(a),ref(b),context.policy,ref(b)];
  const view=await f.read({timeline,detailRefs});
  assert.equal(view.ok,true,JSON.stringify(view.error));
  const entries=view.value.timeline.entries;
  assert.equal(entries.length,3);
  assert.equal(entries.find(e=>e.kind==='control').needsDetail,true);
  assert.ok(entries.filter(e=>e.kind==='relation').every(e=>e.cyclic));
  assert.deepEqual(entries.find(e=>e.ref.id===a).links,[{kind:'cites',id:b}]);
  for(const [options,code] of [
    [{timeline:{...timeline,expectedRevision:1}},'REVISION_CONFLICT'],
    [{timeline:{...timeline,throughRevision:9999}},'INVALID_ARGUMENT'],
    [{timeline:{...timeline,originalId:randomUUID()}},'NOT_FOUND'],
    [{timeline:{...timeline,focusId:a,throughRevision:1}},'NOT_FOUND'],
    [{includeMessages:true},'INVALID_ARGUMENT'],
    [{detailRefs:Array(33).fill(ref(a))},'INVALID_ARGUMENT'],
    [{target:{systemId:f.systemId,contextId:f.contextId},detailRefs:[]},'INVALID_ARGUMENT'],
    [{maximumBytes:1},'LIMIT_EXCEEDED']
  ])assert.equal((await f.read({timeline,detailRefs,...options})).error.code,code);
  const tiny=await f.read({detailRefs:[f.refs[0]],maximumBytes:1});assert.equal(tiny.error.code,'LIMIT_EXCEEDED');assert.ok(tiny.error.details.requiredBytes>1);assert.equal(tiny.error.details.maximumAllowedBytes,65536);assert.deepEqual(tiny.error.details.recovery.target,f.target);
  const recovered=await f.read({detailRefs:[f.refs[0]],maximumBytes:Math.min(65536,tiny.error.details.requiredBytes+4096)});assert.equal(recovered.ok,true,JSON.stringify(recovered));assert.equal(recovered.value.records[0].record.ref.id,f.refs[0].id);
  const delegated=await f.delegate([f.selected.ref.id],[ref(a)]);assert.equal((await delegated.managed.call('workspace.read',{target:f.target,detailRefs:[ref(a)]})).error.code,'NOT_FOUND','A visible relation cannot bypass its hidden cyclic endpoint');
  assert.equal((await delegated.managed.call('workspace.read',{target:f.target,timeline,detailRefs:[ref(a)]})).error.code,'NOT_FOUND');
  await f.write('incident.update',{incidentId:f.selected.ref.id,incident:{...f.selected.value,purpose:'p'.repeat(65000),continuation:f.refs},evidence});
  const huge=await f.read({maximumBytes:65536});assert.equal(huge.error.code,'LIMIT_EXCEEDED');assert.ok(huge.error.details.requiredBytes>65536);
  const selected=await f.managed.call('workspace.read',{target:huge.error.details.recovery.contextOnlyTarget,detailRefs:[f.refs[0]],maximumBytes:16384});assert.equal(selected.ok,true,JSON.stringify(selected));assert.equal(selected.value.records[0].record.ref.id,f.refs[0].id);
});

test('context packing honors explicit details then writer continuation order under record and UTF-8 byte limits',async t=>{
  const f=await packetFixture(t,['Older goal index. '.repeat(80),'🐟 Current resume state.\n'.repeat(500)]);
  await f.write('incident.update',{incidentId:f.selected.ref.id,incident:{...f.selected.value,continuation:[f.refs[1],f.refs[0]]},evidence});
  const full=await f.read();assert.equal(full.ok,true,JSON.stringify(full));
  assert.deepEqual(full.value.records.map(item=>item.record.ref.id),[f.refs[1].id,f.refs[0].id]);
  const limited=await f.read({limit:1});assert.equal(limited.ok,true,JSON.stringify(limited));
  assert.deepEqual(limited.value.records.map(item=>item.record.ref.id),[f.refs[1].id]);
  const explicit=await f.read({detailRefs:[f.refs[0]],limit:1});assert.equal(explicit.ok,true,JSON.stringify(explicit));
  assert.deepEqual(explicit.value.records.map(item=>item.record.ref.id),[f.refs[0].id]);
  const first=full.value.records[0],maximumBytes=Buffer.byteLength(canonical({...full.value,records:[first],omittedRefs:[f.refs[0]]}));
  const tight=await f.read({maximumBytes});assert.equal(tight.ok,true,JSON.stringify(tight));
  assert.deepEqual(tight.value.records,[first]);assert.deepEqual(tight.value.omittedRefs,[f.refs[0]]);
  assert.equal(Buffer.byteLength(canonical(tight.value)),maximumBytes);
  assert.equal(tight.value.records[0].record.value.value,f.records[1].value);
});

test('context packing reserves omission references and permits recoverable metadata-only results',async t=>{
  const f=await packetFixture(t,['🐟'.repeat(2500),'Larger checkpoint. '.repeat(1000)]);
  const full=await f.read();assert.equal(full.ok,true,JSON.stringify(full));
  const first=full.value.records[0],maximumBytes=Buffer.byteLength(canonical({...full.value,records:[first],omittedRefs:[]}));
  const partial=await f.read({maximumBytes});assert.equal(partial.ok,true,JSON.stringify(partial));
  assert.deepEqual(partial.value.records,[]);assert.deepEqual(partial.value.omittedRefs,f.refs);
  assert.ok(Buffer.byteLength(canonical(partial.value))<=maximumBytes);
  const minimumBytes=Buffer.byteLength(canonical({...full.value,records:[],omittedRefs:f.refs}));
  const minimum=await f.read({maximumBytes:minimumBytes});assert.equal(minimum.ok,true,JSON.stringify(minimum));
  assert.equal(Buffer.byteLength(canonical(minimum.value)),minimumBytes);
  assert.equal((await f.read({maximumBytes:minimumBytes-1})).error.code,'LIMIT_EXCEEDED');
  const recovered=await f.read({detailRefs:[f.refs[0]],limit:1});assert.equal(recovered.ok,true,JSON.stringify(recovered));
  assert.deepEqual(recovered.value.records,[first]);assert.deepEqual(recovered.value.omittedRefs,[f.refs[1]]);
  const small={kind:'atom',id:randomUUID(),schema:f.records[0].schema,value:'Compact useful state.'},smallRef={...f.refs[0],id:small.id};
  await f.write('graph.transact',{changes:[{kind:'record.put',record:small}]});
  await f.write('incident.update',{incidentId:f.selected.ref.id,incident:{...f.selected.value,continuation:[f.refs[1],f.refs[0],smallRef]},evidence});
  const laterFull=await f.read();assert.equal(laterFull.ok,true,JSON.stringify(laterFull));
  const smallItem=laterFull.value.records.find(item=>item.record.ref.id===small.id);
  const compactBytes=Buffer.byteLength(canonical({...laterFull.value,records:[smallItem],omittedRefs:[f.refs[1],f.refs[0]]}));
  const compact=await f.read({maximumBytes:compactBytes,limit:1});assert.equal(compact.ok,true,JSON.stringify(compact));
  assert.deepEqual(compact.value.records,[smallItem]);assert.deepEqual(compact.value.omittedRefs,[f.refs[1],f.refs[0]]);
});

test('context packing reserves optional-message omissions before selecting records and can retain a smaller message',async t=>{
  const f=await packetFixture(t,['Record payload. '.repeat(1200)]),id=randomUUID();
  await f.write('messages.send',{message:{id,incidentId:f.selected.ref.id,recipientId:f.owner.principalId,kind:'notice',summary:'m'.repeat(8192),detailRefs:[]}});
  const full=await f.read({includeMessages:true});assert.equal(full.ok,true,JSON.stringify(full));
  assert.equal(full.value.records.length,1);assert.equal(full.value.messages.length,1);
  const maximumBytes=Buffer.byteLength(canonical({...full.value,messages:[],omittedRefs:[]}));
  const partial=await f.read({maximumBytes,includeMessages:true});assert.equal(partial.ok,true,JSON.stringify(partial));
  assert.deepEqual(partial.value.records,[]);assert.deepEqual(partial.value.messages,full.value.messages);
  assert.deepEqual(partial.value.omittedRefs,f.refs);assert.ok(Buffer.byteLength(canonical(partial.value))<=maximumBytes);
  const recovered=await f.read({detailRefs:f.refs,limit:1});assert.equal(recovered.ok,true,JSON.stringify(recovered));
  assert.deepEqual(recovered.value.records,full.value.records);assert.deepEqual(recovered.value.messages,[]);
});


test('selected credential metadata cannot impersonate the authenticated owner or expand saved policy',async t=>{
  const f=await fixture(t),file=join(f.root,'claimed-principal.json');
  writeFileSync(file,JSON.stringify({...f.owner,principalId:randomUUID()}),{mode:0o600});
  const m=createManaged({root:f.root,credentialFile:file});
  const result=await m.call('workspace.attach',{contextId:f.contextId});assert.equal(result.ok,true,JSON.stringify(result));
  assert.equal(result.value.attachment.principalId,f.owner.principalId);
  const context=await f.domain('context.get',{contextId:f.contextId}),policy=await f.domain('control.get',{contextId:f.contextId,ref:context.policy});
  const narrowed=await f.write('policy.publish',{policy:{...policy.value,id:randomUUID(),parent:context.policy,rules:policy.value.rules.map(rule=>({...rule,actions:rule.actions.filter(action=>action!=='incident.list')}))}});
  await f.write('policy.activate',{policy:narrowed.ref,evidence});
  assert.equal((await m.call('workspace.attach',{contextId:f.contextId})).error.code,'FORBIDDEN');
});

test('owner discovery compatibility upgrade preserves delegated recovery and denied enumeration',async t=>{
  const f=await fixture(t),visible=await f.createIncident(),hidden=await f.createIncident({purpose:'Outside delegated incident scope'});
  const d=await f.delegate([visible.ref.id]);
  const context=await f.domain('context.get',{contextId:f.contextId}),policy=await f.domain('control.get',{contextId:f.contextId,ref:context.policy});
  const narrowed=await f.write('policy.publish',{policy:{...policy.value,id:randomUUID(),parent:context.policy,rules:policy.value.rules.map(rule=>({...rule,actions:rule.actions.filter(action=>action!=='incident.list')}))}});
  await f.write('policy.activate',{policy:narrowed.ref,evidence});
  assert.equal((await f.managed.call('workspace.attach',{location:f.location})).error.code,'FORBIDDEN');
  assert.equal((await d.managed.call('workspace.attach',{contextId:f.contextId})).error.code,'FORBIDDEN');
  const explicit=await d.managed.call('workspace.attach',{contextId:f.contextId,incidentId:visible.ref.id});
  assert.equal(explicit.ok,true,JSON.stringify(explicit));
  assert.equal(explicit.value.attachment.principalId,d.principalId);
  assert.deepEqual(explicit.value.attachment.grant,d.grant.ref);
  const selected=await d.managed.call('workspace.read',{target:{systemId:f.systemId,contextId:f.contextId,incidentId:visible.ref.id}});
  assert.equal(selected.ok,true,JSON.stringify(selected));
  assert.equal(selected.value.incident.ref.id,visible.ref.id);
  assert.equal((await d.managed.call('workspace.attach',{contextId:f.contextId,incidentId:hidden.ref.id})).error.code,'NOT_FOUND');
  const upgrade={...narrowed.value,id:randomUUID(),parent:narrowed.ref,rules:narrowed.value.rules.map(rule=>rule.id==='owner-local'?{...rule,actions:[...rule.actions,'incident.list']}:rule)};
  assert.deepEqual(upgrade.authorityIssuers,narrowed.value.authorityIssuers);assert.deepEqual(upgrade.limits,narrowed.value.limits);
  assert.deepEqual(upgrade.rules.filter(rule=>rule.id!=='owner-local'),narrowed.value.rules.filter(rule=>rule.id!=='owner-local'));
  assert.deepEqual(upgrade.rules.find(rule=>rule.id==='owner-local').when,narrowed.value.rules.find(rule=>rule.id==='owner-local').when);
  const published=await f.write('policy.publish',{policy:upgrade});await f.write('policy.activate',{policy:published.ref,evidence});
  const discovered=await f.managed.call('workspace.attach',{location:f.location});assert.equal(discovered.ok,true,JSON.stringify(discovered));
  assert.equal(discovered.value.reason,'ambiguous_incident');assert.deepEqual(new Set(discovered.value.candidates.map(x=>x.incidentId)),new Set([visible.ref.id,hidden.ref.id]));
  assert.equal((await d.managed.call('workspace.attach',{contextId:f.contextId})).error.code,'FORBIDDEN');
  assert.equal((await d.managed.call('workspace.attach',{contextId:f.contextId,incidentId:visible.ref.id})).value.attachment.principalId,d.principalId);
  assert.equal((await d.managed.call('workspace.attach',{contextId:f.contextId,incidentId:hidden.ref.id})).error.code,'NOT_FOUND');
});

test('attachment preserves registered worktree identity and requires a confirmed clone/move association',async t=>{
  const f=await fixture(t),git=args=>execFileSync('git',args,{stdio:'pipe'});
  git(['init','--initial-branch=main',f.location]);
  git(['-C',f.location,'-c','user.name=Moment test','-c','user.email=test@example.invalid','-c','commit.gpgsign=false','commit','--allow-empty','-m','fixture']);
  git(['-C',f.location,'remote','add','origin','git@github.com:example/project.git']);
  const worktree=join(f.root,'worktree'),clone=join(f.root,'clone'),moved=join(f.root,'moved');
  git(['-C',f.location,'worktree','add','-b','fixture',worktree]);git(['clone',f.location,clone]);
  git(['-C',clone,'remote','set-url','origin','https://github.com/example/project.git']);
  const registry=JSON.parse(readFileSync(join(f.root,'registry.json')));registry.projects[0].origins=['git@github.com:example/project.git'];
  writeFileSync(join(f.root,'registry.json'),JSON.stringify(registry));
  assert.equal((await f.managed.call('workspace.attach',{location:worktree})).value.attachment.projectId,f.projectId);
  assert.equal((await f.managed.call('workspace.attach',{location:clone})).value.reason,'ambiguous_project');
  renameSync(clone,moved);
  assert.equal((await f.managed.call('workspace.attach',{location:moved})).value.reason,'ambiguous_project');
  registry.projects[0].locations.push({path:moved,kind:'git-worktree'});writeFileSync(join(f.root,'registry.json'),JSON.stringify(registry));
  assert.equal((await f.managed.call('workspace.attach',{location:moved})).value.attachment.projectId,f.projectId);
  assert.equal(existsSync(join(moved,'.moment')),false);
});

test('terminal incidents remain explicit, required hidden continuation refuses bytes, and expired grants never fall back',async t=>{
  const f=await fixture(t),selected=await f.createIncident();
  await f.write('incident.update',{incidentId:selected.ref.id,incident:{...selected.value,status:'cancelled'},evidence});
  const explicit=await f.managed.call('workspace.attach',{contextId:f.contextId,incidentId:selected.ref.id});
  assert.equal(explicit.value.attachment.incidentId,selected.ref.id);
  assert.equal((await f.managed.call('workspace.attach',{contextId:f.contextId})).value.attachment.incidentId,undefined);
  // Start expiry after policy preparation, then observe that issued deadline.
  // A 100 ms deadline computed before setup could expire before grant.issue.
  const d=await f.delegate('all',[],()=>({expiresAt:new Date(Date.now()+1000).toISOString()}));
  await new Promise(resolve=>setTimeout(resolve,Math.max(0,Date.parse(d.grant.value.expiresAt)-Date.now()+20)));
  const expired=await d.managed.call('workspace.attach',{contextId:f.contextId});assert.equal(expired.error.code,'NOT_FOUND');
  const open=await f.createIncident(),hiddenRef={systemId:f.systemId,contextId:f.contextId,id:randomUUID()};
  await f.write('incident.update',{incidentId:open.ref.id,incident:{...open.value,continuation:[hiddenRef]},evidence});
  const other=await f.delegate([open.ref.id]);
  assert.equal((await other.managed.call('workspace.attach',{contextId:f.contextId,incidentId:open.ref.id})).error.code,'NOT_FOUND');
  assert.equal((await other.managed.call('workspace.read',{target:{systemId:f.systemId,contextId:f.contextId,incidentId:open.ref.id}})).error.code,'NOT_FOUND');
});

test('attachment pages keep final singletons explicit and bind the summary selection to its reader',async t=>{
  const f=await fixture(t),contextId=f.contextId,created=new Set();
  const purpose='A visible label\n'+('Private long-form report. '.repeat(100));
  for(let n=0;n<21;n++)created.add((await f.createIncident({purpose})).ref.id);
  const attach=arg=>f.managed.call('workspace.attach',arg);
  const first=await attach({contextId});assert.ok(first.ok,JSON.stringify(first.error));
  const page=first.value,incidentCursor=page.nextCursor;
  assert.equal(page.kind,'needs_selection');assert.ok(page.more&&incidentCursor);
  assert.equal(page.candidates.length,20);assert.ok(page.candidates.every(c=>c.label==='A visible label…'&&c.labelTruncated));
  assert.doesNotMatch(canonical(page),/long-form/);
  assert.equal((await attach({incidentCursor})).error.code,'INVALID_ARGUMENT');
  assert.equal((await attach({contextId,incidentCursor,incidentId:page.candidates[0].incidentId})).error.code,'INVALID_ARGUMENT');
  assert.equal((await f.client.call('incident.list',{contextId,cursor:incidentCursor,limit:20,statuses:['open','resting']})).error.code,'INVALID_ARGUMENT');
  await f.createIncident({purpose:'More recent work'});
  const next=await attach({contextId,incidentCursor});
  assert.equal(next.value?.kind,'needs_selection',JSON.stringify(next.error));
  assert.equal(next.value.snapshotRevision,page.snapshotRevision);
  assert.equal(next.value.candidates.length,1);assert.equal(next.value.more,false);
  assert.equal(next.value.nextCursor,undefined);
  assert.deepEqual(new Set([...page.candidates,...next.value.candidates].map(r=>r.incidentId)),created);
  const id=next.value.candidates[0].incidentId;
  assert.equal((await attach({contextId,incidentId:id})).value.attachment.incidentId,id);
  const d=await f.delegate('all');
  assert.equal((await d.managed.call('workspace.attach',{contextId,incidentCursor})).error.code,'INVALID_ARGUMENT');
});

test('a reader can elide only the installed instruction bytes it already holds',async t=>{
  const f=await fixture(t),target={systemId:f.systemId,contextId:f.contextId};
  const read=options=>f.managed.call('workspace.read',{target,...options});
  const first=await read({});assert.ok(first.ok,JSON.stringify(first.error));
  const binding=first.value.instructions.directives[0],knownDirectiveDigest=binding.digest;
  const {bytesDigest}=await import('../runtime/json.mjs');
  assert.equal(bytesDigest(first.value.instructions.text),knownDirectiveDigest);
  const compact=await read({knownDirectiveDigest});
  assert.equal(compact.ok,true,JSON.stringify(compact.error));
  assert.deepEqual(compact.value,{...first.value,instructions:{directives:[binding],reusedDigest:knownDirectiveDigest}});
  const fullBytes=Buffer.byteLength(canonical(first.value)),compactBytes=Buffer.byteLength(canonical(compact.value));
  t.diagnostic(JSON.stringify({fullBytes,compactBytes,knownDirectiveDigest}));
  assert.ok(compactBytes<fullBytes);
  assert.equal((await read({knownDirectiveDigest,maximumBytes:compactBytes})).ok,true);
  assert.equal((await read({knownDirectiveDigest,maximumBytes:compactBytes-1})).error.code,'LIMIT_EXCEEDED');
  const stale=digest('prior');
  assert.deepEqual(await read({knownDirectiveDigest:stale}),first);
  assert.equal((await read({knownDirectiveDigest:stale,maximumBytes:compactBytes})).error.code,'LIMIT_EXCEEDED');
  assert.equal((await read({knownDirectiveDigest:'invalid'})).error.code,'INVALID_ARGUMENT');
  assert.equal((await read({knownDirectiveDigest,target:{...target,systemId:randomUUID()}})).error.code,'NOT_FOUND');
});

test('an implementation handoff checks authorized record versions on the selected receiver and admits no sibling or unselected evidence',async t=>{
  const f=await fixture(t),{systemId,contextId,location}=f,work=await f.createIncident();
  const target={systemId,contextId,incidentId:work.ref.id};
  const document={type:'object',additionalProperties:true},schema={name:'fixture.handoff',version:'1',digest:digest(document)};
  await f.write('schema.publish',{schema,document});
  const refs=[];
  async function put(value){
    const id=randomUUID(),ref={systemId,contextId,id};
    await f.write('graph.transact',{changes:[
      {kind:'record.put',record:{kind:'atom',id,schema,value}},
      {kind:'assertion.put',assertion:{id:randomUUID(),record:ref,evidence:value.resultDigest?{...evidence,artifactDigests:[value.resultDigest]}:evidence}}
    ]});
    const [{record}]=(await f.domain('graph.query',{contextId,selector:{ids:[id],assertionStatus:'asserted'},limit:1})).items;
    refs.push(ref);return {id,digest:record.digest};
  }
  const receiver={name:'integration',revision:digest('tree+pack'),checkouts:[{location,revision:digest('local edits')}]};
  const finding=await put({kind:'implementation-finding/1',implementation:{name:'alternative',revision:'a'.repeat(40)},summary:'Reopening loses the chosen exit.'});
  const check=await put({kind:'implementation-check/1',receiver,finding,test:'Stop, reopen, and exit.',outcome:'pass',resultDigest:digest({exit:'chosen'})});
  const head=await put({kind:'implementation-handoff/1',receiver,objective:'Keep the chosen exit across a restart.',constraints:['Keep per-player ownership.'],
    decisions:['Persist the anchor.'],failed:['Caching a live location.'],unverified:['A late occupant.'],nextTest:'Occupy the landing after restart.',guidance:[],
    transfers:[{finding,decision:'adapt',reason:'Use the receiving save format.',check}]});
  await f.write('incident.update',{incidentId:work.ref.id,incident:{...work.value,continuation:refs},evidence});
  const timeline={question:'handoff',receiver};
  const read=async(options={})=>f.managed.call('workspace.read',{target,timeline,limit:1,...options});
  const packet=await read();
  assert.equal(packet.ok,true,JSON.stringify(packet.error));
  const [entry]=packet.value.timeline.entries;
  assert.equal(entry.ref.id,head.id);assert.equal(entry.handoff.match,'matches');
  assert.equal(entry.handoff.transfers[0].state,'passed');assert.equal(entry.handoff.transfers[0].check.digest,check.digest);
  assert.equal(packet.value.omittedRefs.length,2);assert.deepEqual(packet.value.records,[]);
  const full=await read({timeline:{...timeline,originalId:check.id},maximumBytes:65536});
  assert.equal(full.value.records[0].record.ref.id,check.id);
  const incomplete=await read({detailRefs:[refs[0],refs[2]]});
  const adoption=incomplete.value.timeline.entries[0].handoff.transfers[0];
  assert.equal(adoption.state,'unresolved');assert.equal(adoption.check,undefined);
  const sibling={...receiver,checkouts:[{...receiver.checkouts[0],location:location+'-other'}]};
  const elsewhere=(await read({timeline:{...timeline,receiver:sibling}})).value.timeline.entries[0];
  assert.equal(elsewhere.handoff.match,'different');assert.equal(elsewhere.handoff.transfers[0].state,'unresolved');
  const unfinished=await read({maximumBytes:Buffer.byteLength(canonical(packet.value))-1});
  assert.equal(unfinished.error.code,'LIMIT_EXCEEDED');
  assert.equal((await read({maximumBytes:unfinished.error.details.requiredBytes})).ok,true);
  assert.equal((await read({timeline:{...timeline,question:'learn'}})).error.code,'INVALID_ARGUMENT');
  const restricted=await f.delegate([work.ref.id],[work.ref,refs[0],refs[2]]);
  const denied=await restricted.managed.call('workspace.read',{target,timeline,detailRefs:refs});
  assert.equal(denied.ok,false);assert.ok(['NOT_FOUND','FORBIDDEN'].includes(denied.error.code));
  assert.ok(!JSON.stringify(denied).includes('Stop, reopen'));
});

test('workspace browsing finds shared, unassigned and resting work after the first page without selecting it',async t=>{
  const f=await fixture(t),{root,location,contextId,projectId}=f;
  const registry=JSON.parse(readFileSync(join(root,'registry.json')));
  const other=randomUUID();
  registry.projects.push({id:other,label:'Engine intake',locations:[],origins:[],contextIds:[contextId]});
  writeFileSync(join(root,'registry.json'),JSON.stringify(registry));
  writeFileSync(join(root,'contexts',contextId,'manifest.json'),JSON.stringify({formatVersion:1,id:contextId,projectIds:[projectId,other]}));
  const source=(await f.domain('context.get',{contextId})).policy;
  const ids=Array.from({length:25},(_,i)=>'00000000-0000-4000-8000-'+String(i+1).padStart(12,'0'));
  for (const [i,id] of ids.entries()){
    const status=i===24?'resting':i===23?'completed':'open';
    await f.write('incident.create',{id,incident:{...incident,purpose:i===24?'Previous delivery\nCurrent build differs by release':('Review '+i),status},evidence:{...evidence,sources:[source]}});
  }
  mkdirSync(join(root,'intents'),{recursive:true});
  function route(index,name,projectIds){
    const id=ids[index],dir=join(root,'incidents',id);mkdirSync(dir,{recursive:true});
    writeFileSync(join(dir,'intent.md'),'Do not infer status from this file.');
    symlinkSync('../incidents/'+id+'/intent.md',join(root,'intents',name+'.md'));
    if(projectIds)writeFileSync(join(dir,'manifest.json'),JSON.stringify({formatVersion:1,id,contextId,projectIds}));
  }
  route(24,'release-notes',[projectId,other]);route(24,'old-release');
  route(22,'one-owner',[projectId]);route(20,'engine-only',[other]);
  const browse=async (params={},after={})=>f.managed.call('workspace.attach',{location,browse:params,...after});
  const view=async(...args)=>{const r=await browse(...args);assert.equal(r.ok,true,JSON.stringify(r));assert.equal(r.value.kind,'workspace');return r.value.page;};
  const first=await view({limit:4});
  assert.equal(first.projectId,projectId);assert.equal(first.state,'open');
  assert.deepEqual(first.counts,{open:23,resting:1,completed:1,cancelled:0});
  assert.equal(first.total,23);assert.equal(first.items[0].ref.id,ids[22]);
  assert.equal(first.items[0].link,'direct');
  const all=[...first.items];
  for(let next=first.nextCursor;next;){
    const page=await view({limit:4},{contextId,incidentCursor:next});
    all.push(...page.items);next=page.nextCursor;
  }
  assert.deepEqual(all.map(i=>i.ref.id).sort(),ids.slice(0,23));
  assert.equal(all.find(i=>i.ref.id===ids[20]).link,'related');
  assert.equal(all.filter(i=>i.link==='unassigned').length,21);
  for(const query of ['release-notes','OLD-release',ids[24],'engine NOTES','current build']){
    const page=await view({query});
    assert.deepEqual(page.items.map(i=>i.ref.id),[ids[24]]);
    assert.equal(page.items[0].link,'shared');assert.equal(page.items[0].labelTruncated,true);
    assert.equal(page.items[0].status,'resting');assert.equal(page.nextCursor,undefined);
  }
  assert.deepEqual((await view({state:'history'})).items.map(i=>i.ref.id),[ids[23]]);
  assert.equal((await view({state:'resting'})).items.length,1);
  assert.equal((await view({query:'no-match'})).total,0);
  assert.equal((await browse({query:'changed'},{contextId,incidentCursor:first.nextCursor})).error.code,'INVALID_ARGUMENT');
  assert.equal((await browse({},{incidentId:ids[0]})).error.code,'INVALID_ARGUMENT');
  assert.equal((await f.domain('context.get',{contextId})).revision,first.snapshotRevision);
  unlinkSync(join(root,'intents','one-owner.md'));
  assert.equal((await browse({},{contextId,incidentCursor:first.nextCursor})).error.code,'REVISION_CONFLICT');
  const fresh=await view({limit:1});
  await f.createIncident({purpose:'Changed context'});
  assert.equal((await browse({},{contextId,incidentCursor:fresh.nextCursor})).error.code,'REVISION_CONFLICT');
});


test('local hints never extend delegated visibility, and invalid metadata never selects or filters out work',async t=>{
  const f=await fixture(t),{location,contextId,root}=f;
  const visible=await f.createIncident({purpose:'One visible incident'}),privateRow=await f.createIncident({purpose:'Invisible purpose'});
  const id=visible.ref.id;
  const intents=join(root,'intents'),directory=join(root,'incidents',id);
  mkdirSync(intents,{recursive:true});mkdirSync(directory,{recursive:true});
  writeFileSync(join(directory,'intent.md'),'Ignored words');
  symlinkSync('../incidents/'+id+'/intent.md',join(intents,'private-label.md'));
  symlinkSync(join(root,'registry.json'),join(directory,'manifest.json'));
  symlinkSync(join(root,'registry.json'),join(intents,'foreign-name.md'));
  const d=await f.delegate([id]);
  const list=async(managed,query)=>{
    const r=await managed.call('workspace.attach',{location,browse:query?{query}:{}});
    assert.equal(r.ok,true,JSON.stringify(r));return r.value.page;
  };
  const owner=await list(f.managed,'private-label');
  assert.equal(owner.total,1);assert.equal(owner.metadata,'partial');
  assert.equal(owner.items[0].link,'unassigned');
  for(const name of ['foreign-name','Ignored words'])assert.equal((await list(f.managed,name)).total,0);
  const view=await list(d.managed);
  assert.deepEqual(view.items.map(item=>item.ref.id),[id]);assert.equal(view.counts.open,1);
  assert.equal(view.metadata,'restricted');assert.equal(view.items[0].link,'restricted');
  assert.deepEqual(view.items[0].aliases,[]);assert.equal(view.projectLabel,undefined);
  for(const query of ['private-label',privateRow.ref.id,'Invisible purpose']){
    assert.equal((await list(d.managed,query)).total,0);
  }
  assert.equal((await d.managed.call('workspace.attach',{browse:{projectName:'Selected project'}})).error.code,'NOT_FOUND');
  const cursor=(await f.managed.call('workspace.attach',{location,browse:{limit:1}})).value.page.nextCursor;
  assert.equal((await d.managed.call('workspace.attach',{location,contextId,browse:{},incidentCursor:cursor})).error.code,'INVALID_ARGUMENT');
  assert.equal((await d.managed.call('workspace.attach',{contextId,incidentId:privateRow.ref.id})).error.code,'NOT_FOUND');
  for(const browse of [{query:' '},{query:'one\ntwo'},{query:'x'.repeat(129)},{limit:21},{query:'a b c d e f g h i'}]){
    assert.equal((await f.managed.call('workspace.attach',{location,browse})).error.code,'INVALID_ARGUMENT');
  }
  for(const invalid of [{view:'summary',browse:{}},{view:'workspace',statuses:['open']},{view:'workspace',atRevision:1},{view:'workspace',limit:21}]){
    assert.equal((await f.client.call('incident.list',{contextId,limit:1,...invalid})).error.code,'INVALID_ARGUMENT');
  }
});

test('workspace command reads a running service, keeps scope on later pages and leaves stopped homes alone',async t=>{
  const f=await fixture(t),{root,contextId,location}=f;
  const command=(args,home=root,cwd=location,credentialFile)=>{
    const env={...process.env,MOMENT_HOME:home,...(credentialFile?{MOMENT_CREDENTIAL_FILE:credentialFile}:{})};
    const r=spawnSync(process.execPath,[cli.pathname,'workspace',...args],{cwd,env,encoding:'utf8',timeout:12000});
    assert.equal(r.stderr,'');assert.equal(r.signal,null);
    return {code:r.status,text:r.stdout,value:args.includes('--json')?JSON.parse(r.stdout):undefined};
  };
  const empty=command([]);
  assert.equal(empty.code,0);assert.match(empty.text,/No visible matches/);
  const item=await f.createIncident({purpose:'Recover the release'});
  await f.createIncident({purpose:'Compare the earlier installation'});
  assert.match(command(['release']).text,new RegExp('moment show '+item.ref.id+' --context '+contextId));
  const fromAnotherDirectory=command(['--checkout',location,'release'],root,root);
  assert.match(fromAnotherDirectory.text,/--checkout PATH --brief/);
  assert.doesNotMatch(fromAnotherDirectory.text,/\$PWD/);
  const byName=command(['--project','Selected project','release','--json']);
  assert.equal(byName.value.value.basis,'project');
  assert.equal(byName.value.value.page.items[0].ref.id,item.ref.id);
  const page=command(['--limit','1','--json']).value.value;
  const expected=await f.managed.call('workspace.attach',{location,browse:{limit:1}});
  assert.deepEqual({...page.page,nextCursor:null},{...expected.value.page,nextCursor:null});
  const next=command(['--page','2','--limit','1','--json']).value.value;
  const after=command(['--cursor',page.page.nextCursor,'--limit','1','--context',contextId,'--checkout','.','--json']);
  assert.deepEqual(next,after.value.value);
  assert.equal(next.page.nextCursor,undefined);assert.notEqual(page.page.items[0].ref.id,next.page.items[0].ref.id);
  assert.match(command(['--page','2','--limit','1']).text,/selected/);
  assert.equal(command(['--current','--history','--json']).value.error.code,'INVALID_ARGUMENT');
  assert.equal(command(['--limit','1','--page','3','--json']).value.error.code,'INVALID_ARGUMENT');
  assert.equal(command(['--json'],root,root).value.value.reason,'no_context');
  const user=await f.delegate([item.ref.id]);
  const limited=command(['--json'],root,location,user.credentialFile);
  assert.equal(limited.value.value.page.total,1);assert.equal(limited.value.value.page.metadata,'restricted');
  const stopped=join(root,'not-started');
  assert.equal(command(['--json'],stopped).value.error.code,'CAPABILITY_UNAVAILABLE');
  assert.equal(existsSync(stopped),false);
});


test('workspace pending counts require independent control access and never include a saved action',async t=>{
  const f=await fixture(t),{contextId,systemId,projectId,location}=f;
  const original=await f.createIncident({purpose:'Inspect the queue'}),incidentId=original.ref.id;
  const dependency=await f.createIncident({purpose:'Another commitment'});
  const work={systemId,contextId,projectId,incidentId};
  const selected=await f.write('work.publish',{id:randomUUID(),historyId:randomUUID(),incidentId,expectedIncidentDigest:original.digest,
    head:{formatVersion:1,work,state:'open',summary:'Private publication',nextAction:'Never auto-continue this action',
      basis:[{key:'ref:'+systemId+'/'+contextId+'/'+dependency.ref.id,revision:dependency.digest}],
      evidence:{...evidence,sources:[dependency.ref]},findings:[],required:[],provisional:[],history:[],pendingOperations:[dependency.ref]}});
  const restricted=await f.delegate([incidentId,dependency.ref.id],[selected.current,selected.history,dependency.ref],
    {actions:['context.get','incident.get','incident.list','graph.query']});
  const input={location,browse:{query:'queue'}};
  const revision=(await f.domain('context.get',{contextId})).revision;
  const owner=await f.managed.call('workspace.attach',input);
  assert.equal(owner.value.page.items[0].recorded.pending,1);
  assert.doesNotMatch(JSON.stringify(owner),/Private publication|Never auto/);
  assert.equal((await restricted.client.call('control.get',{contextId,ref:selected.current})).error.code,'FORBIDDEN');
  const result=await restricted.managed.call('workspace.attach',input);
  assert.equal(result.ok,true,JSON.stringify(result));
  assert.equal(result.value.page.items[0].continuationCount,2);
  assert.equal(result.value.page.items[0].recorded,undefined);
  assert.doesNotMatch(JSON.stringify(result),/Private publication|Never auto|pending/);
  const cliRead=spawnSync(process.execPath,[cli.pathname,'workspace','queue'],{cwd:location,env:{...process.env,MOMENT_HOME:f.root},encoding:'utf8'});
  assert.equal(cliRead.status,0,cliRead.stderr);
  assert.match(cliRead.stdout,/1 pending when recorded/);
  assert.equal((await f.domain('context.get',{contextId})).revision,revision);
});

test('owner directories group safe names without assigning work or expanding a restricted read',async t=>{
  const f=await fixture(t),{root,projectId,contextId}=f;
  const id=(await f.createIncident()).ref.id;
  const intents=join(root,'intents'),doc=join(root,'incidents',id);
  for(const d of [doc,join(intents,'client'),join(intents,'archive')])mkdirSync(d,{recursive:true});
  for(const file of [join(doc,'intent.md'),join(intents,'client','reference.md'),join(intents,'archive','old.md')])
    writeFileSync(file,'Secret document body');
  symlinkSync('../incidents/'+id+'/intent.md',join(intents,'button.md'));
  symlinkSync('../incidents/'+id+'/intent.md',join(intents,'legend.md'));
  symlinkSync('client/reference.md',join(intents,'names.md'));
  symlinkSync('archive/old.md',join(intents,'hidden.md'));
  symlinkSync('../registry.json',join(intents,'bad.md'));
  const read=(directory,client=f.client)=>client.call('workspace.attach',{directory});
  const projects=await read({index:'projects',query:'Selected'});
  assert.equal(projects.value.kind,'directory');
  assert.equal(projects.value.items.length,1);
  assert.deepEqual(projects.value.items[0],{projectId,label:'Selected project',labelTruncated:false,contexts:[contextId],omittedContexts:0,locations:1});
  const result=await read({index:'files',limit:1});
  assert.equal(result.value.total,2);
  assert.equal(result.value.partial,true);
  const another=await read({index:'files',limit:1,page:2,expectedDigest:result.value.digest});
  const rows=[...result.value.items,...another.value.items];
  assert.deepEqual(rows.map(r=>r.names),[['button.md','legend.md'],['client/reference.md','names.md']]);
  assert.equal(rows[0].incidentId,id);
  assert.doesNotMatch(JSON.stringify(rows),/Secret|bad\.md|archive|hidden|status|action|attachment/i);
  assert.equal((await read({index:'files',query:'legend button'})).value.total,1);
  assert.equal((await read({index:'files',query:'Secret'})).value.total,0);
  assert.equal((await read({index:'files'},f.managed)).error.code,'FORBIDDEN');
  assert.equal((await f.client.call('workspace.attach',{directory:{index:'files'},contextId})).error.code,'INVALID_ARGUMENT');
  const restricted=await f.delegate([id]);
  for(const index of ['projects','files'])assert.equal((await read({index},restricted.client)).error.code,'FORBIDDEN');
  const cliList=(args,credentialFile)=>spawnSync(process.execPath,[cli.pathname,'workspace',...args,'--json'],{
    env:{...process.env,MOMENT_HOME:root,...(credentialFile?{MOMENT_CREDENTIAL_FILE:credentialFile}:{})},
    encoding:'utf8',cwd:f.location});
  assert.deepEqual(JSON.parse(cliList(['--files','--limit','1']).stdout),result);
  assert.deepEqual(JSON.parse(cliList(['--projects','Selected']).stdout),projects);
  assert.equal(JSON.parse(cliList(['--projects'],restricted.credentialFile).stdout).error.code,'FORBIDDEN');
  for(const flags of [['--files','--history'],['--files','--projects'],['--files','--context',contextId]])
    assert.equal(JSON.parse(cliList(flags).stdout).error.code,'INVALID_ARGUMENT');
  unlinkSync(join(intents,'legend.md'));
  assert.equal((await read({index:'files',limit:1,page:2,expectedDigest:result.value.digest})).error.code,'REVISION_CONFLICT');
});

test('duplicate project names in one context return both authorized IDs, never an arbitrary owner',async t=>{
  const f=await fixture(t),{root,location,contextId,projectId}=f;
  const other=randomUUID();
  const registry=JSON.parse(readFileSync(join(root,'registry.json')));
  registry.projects.push({...registry.projects[0],id:other});
  writeFileSync(join(root,'registry.json'),JSON.stringify(registry));
  writeFileSync(join(root,'contexts',contextId,'manifest.json'),JSON.stringify({formatVersion:1,id:contextId,projectIds:[projectId,other]}));
  const id=(await f.createIncident()).ref.id;
  const reader=await f.delegate([id]);
  const byName={browse:{projectName:'Selected project'}};
  for(const input of [byName,{location,browse:{}}]){
    const r=await f.client.call('workspace.attach',input);
    assert.equal(r.value.reason,'ambiguous_project');
    assert.deepEqual(r.value.candidates.map(c=>c.projectId).sort(),[projectId,other].sort());
    for(const c of r.value.candidates)assert.equal(c.contextId,contextId);
  }
  const selected=await f.client.call('workspace.attach',{projectId:other,contextId,browse:{}});
  assert.equal(selected.value.page.projectId,other);
  assert.equal((await reader.client.call('workspace.attach',byName)).error.code,'NOT_FOUND');
});
