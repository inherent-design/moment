import {workspaceTimeline} from '../runtime/workspace-timeline.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdirSync,renameSync,rmdirSync,writeFileSync,readFileSync,existsSync,realpathSync,readdirSync,symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {setup,schema,atom,incident} from './helpers.mjs';
import {digest,bytesDigest,DomainError} from '../runtime/json.mjs';
import {managedDefaultResources,managedDefaultProducerResources} from '../runtime/managed-work.mjs';
import {ManagedProducer} from '../runtime/managed-producer.mjs';
import {ManagedHost} from '../runtime/managed-host.mjs';
import {createMemoryBindings} from '../runtime/memory-bindings.mjs';
import {SessionMemory} from '../runtime/session-memory.mjs';
import {publishPrivate} from '../runtime/private-files.mjs';
import {setupManagedHost} from '../runtime/managed-setup.mjs';
import {managedHookContractDigest} from '../runtime/managed-hooks.mjs';
import {registerProject} from '../runtime/project-registration.mjs';
import {readPrivateJson} from '../runtime/private-files.mjs';
import {GuidanceBodies} from '../runtime/guidance.mjs';
import {enqueueManagedHook,pendingManagedHooks,readManagedHook,acknowledgeManagedHook,managedHookDelivery} from '../runtime/managed-hook-intake.mjs';

function fixture(t){
 const f=setup(t),type=schema(f),record=atom(type);
 assert.equal(f.write('graph.transact',{changes:[{kind:'record.put',record},{kind:'assertion.put',assertion:{id:randomUUID(),record:f.kernel.ref(f.contextId,record.id),evidence:{sources:[],method:'Independent owned fixture observation',artifactDigests:[]}}}]}).ok,true);
 const evidence={sources:[f.kernel.ref(f.contextId,record.id)],method:'Owned native fixture, not production adoption',artifactDigests:[]};
 const profile={name:'native-command',version:'1',semanticDigest:digest('native-command')};
 const policy={formatVersion:1,id:randomUUID(),revision:1,enabled:true,runtimes:[{runtimeId:'codex',contractDigest:digest('hook'),kinds:['work','helper']}],defaults:{memory:true,guidance:true,preparation:true,production:true,retirement:true},roots:[{path:f.directory,read:true,produce:true,retire:false}],profiles:[profile],resources:managedDefaultResources,nativeProducer:managedDefaultProducerResources,privacy:{captureHistory:false,includeSecrets:false},evidence};
 let p=f.write('managed.configure',{policy});assert.equal(p.ok,true,JSON.stringify(p));
 const selected=f.store.read(f.contextId).controlState.managedPolicies.current;assert.equal(f.call('control.get',{contextId:f.contextId,ref:selected.ref}).ok,true);
 const id=randomUUID();assert.equal(f.write('incident.create',{id,incident}).ok,true);
 const work={systemId:f.systemId,contextId:f.contextId,incidentId:id};
 const session={runtimeId:'codex',sessionId:randomUUID()},observation={kind:'explicit-registration',hostId:randomUUID(),contractDigest:digest('hook'),eventId:randomUUID(),session,sessionKind:'work',observedAt:'2026-12-11T00:00:00Z'};
 return {...f,evidence,work,session,observation,policy,profile,record};
}

test('managed policy and private sessions persist while direct registration proves no native coverage',t=>{
 const f=fixture(t);const r=f.write('session.attach',{observation:f.observation});assert.equal(r.ok,true,JSON.stringify(r));
 assert.ok(r.value.features.every(x=>x.state==='awaiting-host'&&!x.observed));
 f.reopen();const read=f.call('session.read',{contextId:f.contextId,session:f.session,maximumBytes:16384});assert.equal(read.ok,true,JSON.stringify(read));assert.deepEqual(read.value.session.session,f.session);
 const wrong=f.write('managed.configure',{policy:{...f.policy,revision:1}});assert.equal(wrong.error.code,'REVISION_CONFLICT');
});

test('managed policy and observed-root references retain their original version after reconfiguration',t=>{
 const f=fixture(t),before=f.store.read(f.contextId),policy=before.controlState.managedPolicies.current,roots=before.controlState.managedRoots.current;
 assert.equal(f.write('managed.configure',{policy:{...f.policy,revision:2,defaults:{...f.policy.defaults,production:false}}}).ok,true);
 const after=f.store.read(f.contextId);assert.notDeepEqual(after.controlState.managedPolicies.current.ref,policy.ref);assert.notDeepEqual(after.controlState.managedRoots.current.ref,roots.ref);assert.equal(after.controlState.managedPolicies.current.value.id,f.policy.id);
 assert.deepEqual(f.call('control.get',{contextId:f.contextId,ref:policy.ref}).value,policy);assert.deepEqual(f.call('control.get',{contextId:f.contextId,ref:roots.ref}).value,roots);
});

test('work publication commits current and recoverable history atomically and rejects stale head writes',t=>{
 const f=fixture(t),before=f.call('incident.get',{contextId:f.contextId,incidentId:f.work.incidentId}).value;
 const support={ref:f.evidence.sources[0],use:'support',qualification:'Original fixture text',availability:'present'};
 const head={formatVersion:1,work:f.work,summary:'Current useful result',state:'open',basis:[{key:`ref:${f.systemId}/${f.contextId}/${f.record.id}`,revision:f.kernel.lookup(f.store.read(f.contextId),f.evidence.sources[0]).digest}],findings:[{id:'finding',text:'Observed native result',status:'observed',support:[support]}],provisional:[],required:[support],history:[],pendingOperations:[],nextAction:'Continue the selected work',evidence:f.evidence};
 const input={id:randomUUID(),historyId:randomUUID(),incidentId:f.work.incidentId,expectedIncidentDigest:before.digest,head};
 const r=f.write('work.publish',input,'publish-once');assert.equal(r.ok,true,JSON.stringify(r));
 const after=f.call('incident.get',{contextId:f.contextId,incidentId:f.work.incidentId}).value;
 assert.deepEqual(after.value.completionCriteria,before.value.completionCriteria);assert.deepEqual(after.value.continuation,[r.value.current,r.value.history]);
 const history=f.call('control.get',{contextId:f.contextId,ref:r.value.history});assert.equal(history.ok,true,JSON.stringify(history));assert.deepEqual(history.value.value.previous,[]);
 assert.equal(f.write('work.publish',{...input,id:randomUUID(),historyId:randomUUID()}).error.code,'REVISION_CONFLICT');
 const visible=after.value.continuation.map(ref=>({field:'controls',item:f.call('control.get',{contextId:f.contextId,ref}).value}));
 const projected=workspaceTimeline({question:'resume'},after.revision,visible);
 const summary=projected.entries.find(e=>e.facet==='work-head');
 assert.equal(summary.summary,head.summary);
 assert.equal(summary.nextAction,head.nextAction);
 assert.equal(summary.state,after.value.status);
 assert.equal(summary.digest,visible[0].item.digest);
 assert.equal(projected.entries.find(e=>e.ref.id===input.historyId).needsDetail,true);
 const current=f.call('managed.status',{contextId:f.contextId,work:f.work});assert.equal(current.ok,true,JSON.stringify(current));assert.equal(current.value.work.summary,head.summary);assert.equal(current.value.workApplicability.state,'current');
 assert.deepEqual(after.evidence.sources,[r.value.current]);
 const changed=f.write('incident.update',{incidentId:f.work.incidentId,incident:{...after.value,purpose:'Owner changed the next purpose'},evidence:f.evidence});assert.equal(changed.ok,true,JSON.stringify(changed));
 const historical=f.call('managed.status',{contextId:f.contextId,work:f.work});assert.equal(historical.value.workApplicability.state,'historical');assert.equal(historical.value.work.summary,head.summary);
 const mismatch=f.write('work.publish',{...input,id:randomUUID(),historyId:randomUUID(),expectedIncidentDigest:changed.value.digest,head:{...head,state:'completed'}});assert.equal(mismatch.error.code,'REVISION_CONFLICT');
});

test('explicit incident reopen preserves original criteria and terminal history without activating a goal',t=>{
 const f=fixture(t),completed=f.write('incident.update',{incidentId:f.work.incidentId,incident:{...incident,status:'completed'},evidence:f.evidence});assert.equal(completed.ok,true);
 assert.equal(f.write('incident.update',{incidentId:f.work.incidentId,incident:{...incident,status:'resting'},evidence:f.evidence}).error.code,'FORBIDDEN');
 const r=f.write('incident.reopen',{incidentId:f.work.incidentId,expectedIncidentDigest:completed.value.digest,state:'resting',reason:'Owner restores resting purpose',evidence:f.evidence});assert.equal(r.ok,true,JSON.stringify(r));
 const value=f.call('incident.get',{contextId:f.contextId,incidentId:f.work.incidentId}).value;
 assert.deepEqual(value.value.completionCriteria,completed.value.value.completionCriteria);assert.equal(value.value.status,'resting');assert.deepEqual(value.evidence,f.evidence);
 assert.equal(Object.values(f.store.read(f.contextId).controlState.incidentReopenings).length,1);
});

test('one host session binds to an admitted work context while that work remains unchanged',t=>{
 const f=fixture(t);assert.equal(f.write('session.attach',{observation:f.observation}).ok,true);
 const otherContext=randomUUID(),otherWork=randomUUID();
 const created=f.call('context.create',{id:otherContext,label:'A separate project purpose',bootstrapProfile:'owner-local',idempotencyKey:'other-project',limits:f.store.read(f.contextId).context.limits});assert.equal(created.ok,true,JSON.stringify(created));
 const selected=f.call('incident.create',{contextId:otherContext,expectedRevision:1,idempotencyKey:'separate-work',id:otherWork,incident});assert.equal(selected.ok,true,JSON.stringify(selected));
 const work={systemId:f.systemId,contextId:otherContext,incidentId:otherWork};
 const bound=f.write('session.bind',{session:f.session,expectedFocusRevision:0,work,purpose:'Continue the selected separate project'});assert.equal(bound.ok,true,JSON.stringify(bound));assert.deepEqual(bound.value.work,work);
 assert.deepEqual(f.call('incident.get',{contextId:otherContext,incidentId:otherWork}).value,selected.value);assert.equal(f.store.read(otherContext).context.revision,2);
 const policyRef=f.store.read(otherContext).context.policy,original=f.kernel.lookup(f.store.read(otherContext),policyRef).value;
 const policy={...original,id:randomUUID(),parent:policyRef,rules:[{id:'current-work-read-denied',effect:'deny',actions:['incident.get'],when:{kind:'equal',left:{kind:'literal',value:true},right:{kind:'literal',value:true}}},...original.rules]};
 const published=f.call('policy.publish',{contextId:otherContext,expectedRevision:2,idempotencyKey:'foreign-policy',policy});assert.equal(published.ok,true,JSON.stringify(published));
 const activated=f.call('policy.activate',{contextId:otherContext,expectedRevision:3,idempotencyKey:'foreign-deny',policy:published.value.ref,evidence:{sources:[],method:'Owner current foreign read restriction',artifactDigests:[]}});assert.equal(activated.ok,true,JSON.stringify(activated));
 const refused=f.write('session.bind',{session:f.session,expectedFocusRevision:1,work,purpose:'A past binding cannot override current work access'});assert.equal(refused.error.code,'FORBIDDEN');
});

test('checkout replacement invalidates generation while scoped participants permit disjoint work',t=>{
 const f=fixture(t),root=join(f.directory,'source');mkdirSync(root);
 const checkoutId=randomUUID(),observe={checkoutId,projectId:randomUUID(),location:root,evidence:f.evidence};
 const c=f.write('checkout.observe',observe);assert.equal(c.ok,true,JSON.stringify(c));assert.equal(c.value.generation,1);
 assert.equal(f.write('session.attach',{observation:f.observation}).ok,true);
 const claim={id:randomUUID(),session:f.session,work:f.work,role:'edit',resources:[{kind:'checkout',checkoutId,generation:1,components:['src'],recursive:true}],evidence:f.evidence};
 const admitted=f.write('participation.claim',claim);assert.equal(admitted.ok,true);assert.equal(admitted.value.resourceScopes[0].paths[0].path,join(realpathSync(root),'src'));
 assert.equal(f.write('participation.claim',{...claim,id:randomUUID()}).error.code,'REVISION_CONFLICT');
 const other={...f.observation,session:{runtimeId:'codex',sessionId:randomUUID()},eventId:randomUUID()};assert.equal(f.write('session.attach',{observation:other}).ok,true);
 assert.equal(f.write('participation.claim',{...claim,id:randomUUID(),session:other.session}).error.code,'REVISION_CONFLICT');
 assert.equal(f.write('participation.claim',{...claim,id:randomUUID(),session:other.session,resources:[{...claim.resources[0],components:['docs']}]}).ok,true);
 renameSync(root,root+'-before');mkdirSync(root);const replacement=f.write('checkout.observe',observe);assert.equal(replacement.ok,true,JSON.stringify(replacement));assert.equal(replacement.value.generation,2);
 assert.equal(f.write('participation.claim',{...claim,id:randomUUID()}).error.code,'REVISION_CONFLICT');
 // New generations do not silently redirect or erase the old claim.
 assert.equal(f.write('participation.claim',{...claim,id:randomUUID(),resources:[{...claim.resources[0],generation:2}]}).error.code,'REVISION_CONFLICT');
 const movedId=randomUUID();assert.equal(f.write('checkout.observe',{...observe,checkoutId:movedId,location:root+'-before'}).ok,true);
 assert.equal(f.write('participation.claim',{...claim,id:randomUUID(),resources:[{...claim.resources[0],checkoutId:movedId}]}).error.code,'REVISION_CONFLICT');
});

test('stream reconfiguration cannot move an existing participant to a different output scope',t=>{
 const f=fixture(t),project=join(f.directory,'project'),old=join(project,'old'),next=join(project,'next');mkdirSync(old,{recursive:true});mkdirSync(next);
 const checkoutId=randomUUID();assert.equal(f.write('checkout.observe',{checkoutId,projectId:randomUUID(),location:project,evidence:f.evidence}).ok,true);
 assert.equal(f.write('session.attach',{observation:f.observation}).ok,true);
 const stream={formatVersion:1,id:randomUUID(),revision:1,work:f.work,checkoutId,checkoutGeneration:1,profile:f.profile,sourceBasis:[],outputRoots:[{id:'out',path:old,namespace:'project-generated'}],retention:{meaningLossAcknowledged:true,minimumGraceMillis:0,reviewAfterMillis:0,maximumRecentRuns:1,maximumRecentBytes:1024,allowLegacy:false,evidence:f.evidence},resources:managedDefaultResources,consumers:[],enabled:true,evidence:f.evidence};
 assert.equal(f.write('stream.configure',{stream}).ok,true);
 const claim={id:randomUUID(),session:f.session,work:f.work,role:'edit',resources:[{kind:'stream',streamId:stream.id,revision:1}],evidence:f.evidence};const first=f.write('participation.claim',claim);assert.equal(first.ok,true);
 assert.equal(f.write('stream.configure',{stream:{...stream,revision:2,outputRoots:[{...stream.outputRoots[0],path:next}]}}).ok,true);
 const at=components=>f.write('participation.claim',{...claim,id:randomUUID(),resources:[{kind:'checkout',checkoutId,generation:1,components,recursive:true}]});
 assert.equal(at(['old']).error.code,'REVISION_CONFLICT');assert.equal(at(['next']).ok,true);
 assert.deepEqual(f.store.read(f.contextId).controlState.participations[claim.id].value,first.value);
});

test('caller-supplied native-success receipt cannot manufacture producer terminal coverage',t=>{
 const f=fixture(t),root=join(f.directory,'output');mkdirSync(root);const checkoutId=randomUUID();assert.equal(f.write('checkout.observe',{checkoutId,projectId:randomUUID(),location:root,evidence:f.evidence}).ok,true);
 const stream={formatVersion:1,id:randomUUID(),revision:1,work:f.work,checkoutId,checkoutGeneration:1,profile:f.profile,sourceBasis:[],outputRoots:[{id:'output',path:root,namespace:'project-generated'}],retention:{meaningLossAcknowledged:true,minimumGraceMillis:1000,reviewAfterMillis:1000,maximumRecentRuns:2,maximumRecentBytes:1048576,allowLegacy:false,evidence:f.evidence},resources:managedDefaultResources,nativeProducer:managedDefaultProducerResources,consumers:[],enabled:true,evidence:f.evidence};
 assert.equal(f.write('stream.configure',{stream}).ok,true);
 assert.equal(f.write('session.attach',{observation:f.observation}).ok,true);
 const participationId=randomUUID();assert.equal(f.write('participation.claim',{id:participationId,session:f.session,work:f.work,role:'produce',resources:[{kind:'stream',streamId:stream.id,revision:stream.revision}],evidence:f.evidence}).ok,true);
 const run=f.write('stream.begin',{id:randomUUID(),streamId:stream.id,session:f.session,participationId,sourceBasis:[],invocation:{argv:['node','owned-fixture.mjs'],environment:{},secretsExcluded:true},expectedOutputBytes:16,evidence:f.evidence});assert.equal(run.ok,true,JSON.stringify(run));
 const supplied={...run.value.operation,state:'succeeded',childrenRetired:true,effect:'complete'};
 const result=f.write('stream.seal',{id:run.value.id,streamId:stream.id,operation:supplied,artifacts:[],outcome:'caller assertion',evidence:f.evidence});assert.equal(result.ok,true,JSON.stringify(result));assert.equal(result.value.state,'uncertain');assert.equal(result.value.operation.effect,'unknown');
});

test('actual private attachment enrolls new ordinary sessions, captures only new input and preserves explicit off',async t=>{
 const f=fixture(t);mkdirSync(join(f.directory,'runtime'));
 const memory=new SessionMemory(join(f.directory,'memory.sqlite'),f.systemId);t.after(()=>memory.close());let wakes=0;
 const host=new ManagedHost(f.directory,{kernel:f.kernel,memory,memoryWorker:{wake:()=>wakes++},principalId:f.ownerId});
 const config={formatVersion:1,hostId:randomUUID(),contextId:f.contextId,runtimeId:'codex',contractDigest:digest('hook'),codexHome:join(f.directory,'owned-codex'),enabled:true,policyDigest:digest(f.policy)};
 publishPrivate(join(f.directory,'runtime/managed-host.json'),JSON.stringify(config));
 const event={hook_event_name:'SessionStart',session_id:f.session.sessionId,cwd:f.directory};
 const start=await host.observe({id:randomUUID(),configurationDigest:digest(config),event});assert.equal(start.accepted,true);assert.equal(memory.read({session:f.session}).subscription.enabled,true);assert.equal(wakes,0);
 assert.equal(start.session.features.find(x=>x.feature==='memory').observed,false);
 assert.doesNotMatch(start.hookOutput.hookSpecificOutput.additionalContext,/workspace\.attach/);
 const prompt=await host.observe({id:randomUUID(),configurationDigest:digest(config),event:{...event,hook_event_name:'UserPromptSubmit',prompt:'Retain this new scoped preference.'}});assert.equal(prompt.accepted,true);assert.equal(wakes,1);assert.equal(memory.read({session:f.session}).observedThrough,1);
 assert.equal(prompt.session.features.find(x=>x.feature==='memory').observed,true);
 assert.doesNotMatch(prompt.hookOutput.hookSpecificOutput.additionalContext,/workspace\.attach/);
 const back=await host.observe({id:randomUUID(),configurationDigest:digest(config),event});
 const restored=back.hookOutput.hookSpecificOutput.additionalContext;
 assert.match(restored,/workspace\.attach then workspace\.read/);
 assert.ok(Buffer.byteLength(restored)<=4096);assert.equal(wakes,1);
 const tool=await host.observe({id:randomUUID(),configurationDigest:digest(config),event:{...event,hook_event_name:'PreToolUse'}});assert.equal(tool.accepted,true);assert.equal(tool.session.features.find(x=>x.feature==='memory').observed,true,'A later tool event cannot erase actual intake observed under the same native basis');
 const sub=memory.read({session:f.session}).subscription;
 memory.configure({session:f.session,expectedRevision:sub.revision,idempotencyKey:'explicit-off',enabled:false},f.ownerId);
 const stopped=await host.observe({id:randomUUID(),configurationDigest:digest(config),event:{...event,hook_event_name:'UserPromptSubmit',prompt:'Do not capture this input.'}});
 assert.deepEqual(stopped.hookOutput,{});assert.equal(memory.read({session:f.session}).observedThrough,1);assert.equal(memory.read({session:f.session}).subscription.enabled,false);
 const parent='not-a-child-identity';const child=await host.observe({id:randomUUID(),configurationDigest:digest(config),event:{...event,session_id:parent,agent_id:'unqualified-child'}});
 assert.equal(child.accepted,false);assert.equal(memory.read({session:{runtimeId:'codex',sessionId:parent}}).subscription.revision,0);
 const helper=await host.observe({id:randomUUID(),configurationDigest:digest(config),event:{...event,hook_event_name:'SubagentStart',agent_id:'native-helper-id'}});
 assert.equal(helper.accepted,true);assert.equal(helper.session.kind,'helper');assert.deepEqual(helper.session.parentSession,f.session);assert.notEqual(helper.session.session.sessionId,f.session.sessionId);
 assert.equal(helper.session.overrides.memory,'disabled');assert.equal(memory.read({session:helper.session.session}).subscription.enabled,false);assert.equal(memory.read({session:f.session}).observedThrough,1);
 const ended=await host.observe({id:randomUUID(),configurationDigest:digest(config),event:{...event,hook_event_name:'SubagentStop',agent_id:'native-helper-id'}});assert.equal(ended.session.lifecycle,'active');assert.equal(ended.session.endSignal.qualification,'incarnation-unavailable');
 const off=memory.read({session:f.session}).subscription;memory.configure({session:f.session,expectedRevision:off.revision,idempotencyKey:'explicit-on',enabled:true},f.ownerId);
 const resumed=await host.observe({id:randomUUID(),configurationDigest:digest(config),event:{...event,hook_event_name:'UserPromptSubmit',prompt:'Resume the explicitly enabled ordinary session.'}});assert.equal(resumed.accepted,true);assert.equal(memory.read({session:f.session}).observedThrough,2,'Explicit on must lift an override derived only from the older subscription off');
 assert.equal(resumed.session.overrides.memory,undefined);assert.equal(resumed.session.features.find(row=>row.feature==='memory').observed,true);
 const restricted=f.write('session.attach',{observation:{...f.observation,hostId:config.hostId,eventId:randomUUID()},overrides:{memory:'disabled'}});assert.equal(restricted.ok,true,JSON.stringify(restricted));
 const privateOff=await host.observe({id:randomUUID(),configurationDigest:digest(config),event:{...event,hook_event_name:'UserPromptSubmit',prompt:'The separate explicit session restriction still wins.'}});
 assert.equal(privateOff.session.overrides.memory,'disabled');assert.equal(memory.read({session:f.session}).observedThrough,2);assert.deepEqual(privateOff.hookOutput,{});
});

test('managed native guidance captures the canonical source and refreshes its changed version without a model turn',async t=>{
 const f=fixture(t);mkdirSync(join(f.directory,'runtime'));const path=join(f.directory,'AGENTS.md');writeFileSync(path,'Keep useful original failures.\n');
 f.kernel.guidance.bodies=new GuidanceBodies(join(f.directory,'guidance-bytes'));
 const memory=new SessionMemory(join(f.directory,'memory.sqlite'),f.systemId);let modelWakes=0;
 const host=new ManagedHost(f.directory,{kernel:f.kernel,memory,memoryWorker:{wake:()=>modelWakes++},principalId:f.ownerId});t.after(async()=>{await host.close();memory.close();});
 const config={formatVersion:1,hostId:randomUUID(),contextId:f.contextId,runtimeId:'codex',contractDigest:digest('hook'),codexHome:join(f.directory,'owned-codex'),enabled:true,policyDigest:digest(f.policy)};publishPrivate(join(f.directory,'runtime/managed-host.json'),JSON.stringify(config));
 const start=await host.observe({id:randomUUID(),configurationDigest:digest(config),event:{hook_event_name:'SessionStart',session_id:f.session.sessionId,cwd:f.directory}});
 assert.equal(start.session.features.find(x=>x.feature==='guidance').observed,true);assert.equal(modelWakes,0);
 const source=Object.values(f.store.read(f.contextId).controlState.guidanceSources)[0];const original=source.value.latest.capture;
 writeFileSync(path,'Keep useful original failures and current recovery.\n');
 const until=Date.now()+3000;let current;
 while(Date.now()<until){host.maintain();current=f.store.read(f.contextId).controlState.guidanceSources[source.ref.id].value.latest.capture;if(current.id!==original.id)break;await new Promise(resolve=>setTimeout(resolve,20));}
 assert.notEqual(current.id,original.id,JSON.stringify({events:host.guidanceWatchEvents,watchers:host.guidanceWatchers.size,problems:[...host.guidanceProblems]}));assert.equal(modelWakes,0);
 const old=f.call('guidance.read',{contextId:f.contextId,captureIds:[original.id],representation:'selected',maximumBytes:16384,limit:1});assert.equal(old.ok,true,JSON.stringify(old));assert.equal(old.value.captures[0].text,'Keep useful original failures.\n');
 const fresh=f.call('guidance.read',{contextId:f.contextId,captureIds:[current.id],representation:'selected',maximumBytes:16384,limit:1});assert.equal(fresh.ok,true,JSON.stringify(fresh));assert.equal(fresh.value.captures[0].text,'Keep useful original failures and current recovery.\n');
});

test('managed guidance restarts refresh unchanged sources without conflicting with older receipts',async t=>{
 const f=fixture(t);mkdirSync(join(f.directory,'runtime'));writeFileSync(join(f.directory,'AGENTS.md'),'Owned guidance across restart.\n');f.kernel.guidance.bodies=new GuidanceBodies(join(f.directory,'guidance-bytes'));
 const memory=new SessionMemory(join(f.directory,'memory.sqlite'),f.systemId);let host;
 const config={formatVersion:1,hostId:randomUUID(),contextId:f.contextId,runtimeId:'codex',contractDigest:digest('hook'),codexHome:join(f.directory,'owned-codex'),enabled:true,policyDigest:digest(f.policy)};publishPrivate(join(f.directory,'runtime/managed-host.json'),JSON.stringify(config));
 const start=()=>new ManagedHost(f.directory,{kernel:f.kernel,memory,memoryWorker:{wake:()=>assert.fail('Guidance invokes no model')},principalId:f.ownerId});
 const event={hook_event_name:'SessionStart',session_id:f.session.sessionId,cwd:f.directory},observe=()=>host.observe({id:randomUUID(),configurationDigest:digest(config),event});
 t.after(async()=>{await host?.close();memory.close();});host=start();const first=await observe();assert.equal(first.session.features.find(row=>row.feature==='guidance').observed,true);
 const capture=Object.values(f.store.read(f.contextId).controlState.guidanceSources)[0].value.latest.capture;await host.close();host=start();
 const after=await observe();assert.equal(after.accepted,true);assert.equal(after.session.features.find(row=>row.feature==='guidance').observed,true);assert.deepEqual(Object.values(f.store.read(f.contextId).controlState.guidanceSources)[0].value.latest.capture,capture);assert.equal(Object.keys(f.store.read(f.contextId).controlState.guidanceCaptures).length,1);
});

test('uncertain automatic guidance refresh replays its exact original request after restart and charges once',async t=>{
 const f=fixture(t);mkdirSync(join(f.directory,'runtime'));writeFileSync(join(f.directory,'AGENTS.md'),'Preserve the exact original refresh.\n');f.kernel.guidance.bodies=new GuidanceBodies(join(f.directory,'guidance-bytes'));
 const memory=new SessionMemory(join(f.directory,'memory.sqlite'),f.systemId);let host;
 const config={formatVersion:1,hostId:randomUUID(),contextId:f.contextId,runtimeId:'codex',contractDigest:digest('hook'),codexHome:join(f.directory,'owned-codex'),enabled:true,policyDigest:digest(f.policy)};publishPrivate(join(f.directory,'runtime/managed-host.json'),JSON.stringify(config));
 const start=()=>new ManagedHost(f.directory,{kernel:f.kernel,memory,memoryWorker:{wake:()=>assert.fail('No inference')},principalId:f.ownerId}),event={hook_event_name:'SessionStart',session_id:f.session.sessionId,cwd:f.directory},seen=[];
 t.after(async()=>{await host?.close();memory.close();});host=start();const domain=host.domain.bind(host);let lost=true;
 host.domain=(method,input)=>{if(method==='guidance.refresh')seen.push(structuredClone(input));const value=domain(method,input);if(method==='guidance.refresh'&&lost){lost=false;throw new DomainError('OUTCOME_UNKNOWN','Owned lost acknowledgment after refresh commit','reconcile');}return value;};
 await assert.rejects(host.observe({id:randomUUID(),configurationDigest:digest(config),event}),{code:'OUTCOME_UNKNOWN'});const charged=readPrivateJson(join(f.directory,'runtime/managed-guidance-budget.json'));assert.equal(charged.count,1);await host.close();host=start();const recoveredDomain=host.domain.bind(host);host.domain=(method,input)=>{if(method==='guidance.refresh')seen.push(structuredClone(input));return recoveredDomain(method,input);};
 const result=await host.observe({id:randomUUID(),configurationDigest:digest(config),event});assert.equal(result.accepted,true);assert.deepEqual(seen[1],seen[0]);assert.equal(readPrivateJson(join(f.directory,'runtime/managed-guidance-budget.json')).count,charged.count);assert.equal(Object.keys(f.store.read(f.contextId).controlState.guidanceCaptures).length,1);
});

test('a committed guidance registration with a lost reply is reconciled before refresh',async t=>{
 const f=fixture(t);mkdirSync(join(f.directory,'runtime'));writeFileSync(join(f.directory,'AGENTS.md'),'Owned registration recovery.\n');f.kernel.guidance.bodies=new GuidanceBodies(join(f.directory,'guidance-bytes'));const memory=new SessionMemory(join(f.directory,'memory.sqlite'),f.systemId);let host;
 const config={formatVersion:1,hostId:randomUUID(),contextId:f.contextId,runtimeId:'codex',contractDigest:digest('hook'),codexHome:join(f.directory,'owned-codex'),enabled:true,policyDigest:digest(f.policy)};publishPrivate(join(f.directory,'runtime/managed-host.json'),JSON.stringify(config));
 const start=()=>new ManagedHost(f.directory,{kernel:f.kernel,memory,memoryWorker:{wake:()=>{}},principalId:f.ownerId}),event={hook_event_name:'SessionStart',session_id:f.session.sessionId,cwd:f.directory},seen=[];t.after(async()=>{await host?.close();memory.close();});host=start();const domain=host.domain.bind(host);
 host.domain=(method,input)=>{const value=domain(method,input);if(method==='guidance.register'){seen.push(structuredClone(input));throw new DomainError('OUTCOME_UNKNOWN','Owned lost registration reply','reconcile');}return value;};
 await assert.rejects(host.observe({id:randomUUID(),configurationDigest:digest(config),event}),{code:'OUTCOME_UNKNOWN'});await host.close();host=start();const recovered=host.domain.bind(host);host.domain=(method,input)=>{if(method==='guidance.register')seen.push(structuredClone(input));return recovered(method,input);};
 const result=await host.observe({id:randomUUID(),configurationDigest:digest(config),event});assert.equal(result.accepted,true);assert.deepEqual(seen[1],seen[0]);assert.equal(Object.keys(f.store.read(f.contextId).controlState.guidanceSources).length,1);assert.equal(result.session.features.find(row=>row.feature==='guidance').observed,true);
});

test('an exhausted existing guidance budget does not block new memory intake or reset its charges',async t=>{
 const f=fixture(t);mkdirSync(join(f.directory,'runtime'));writeFileSync(join(f.directory,'AGENTS.md'),'Bounded guidance does not stop conversation.\n');f.kernel.guidance.bodies=new GuidanceBodies(join(f.directory,'guidance-bytes'));const memory=new SessionMemory(join(f.directory,'memory.sqlite'),f.systemId);let wakes=0;
 const config={formatVersion:1,hostId:randomUUID(),contextId:f.contextId,runtimeId:'codex',contractDigest:digest('hook'),codexHome:join(f.directory,'owned-codex'),enabled:true,policyDigest:digest(f.policy)};publishPrivate(join(f.directory,'runtime/managed-host.json'),JSON.stringify(config));
 const budget={formatVersion:1,windowStart:Date.now(),count:f.policy.resources.maximumPreparationsPerHour,sourceBytes:1234};publishPrivate(join(f.directory,'runtime/managed-guidance-budget.json'),JSON.stringify(budget));
 const host=new ManagedHost(f.directory,{kernel:f.kernel,memory,memoryWorker:{wake:()=>wakes++},principalId:f.ownerId});t.after(async()=>{await host.close();memory.close();});
 const result=await host.observe({id:randomUUID(),configurationDigest:digest(config),event:{hook_event_name:'UserPromptSubmit',session_id:f.session.sessionId,cwd:f.directory,prompt:'Continue this new input while guidance is held.'}});assert.equal(result.accepted,true);assert.equal(wakes,1);assert.equal(memory.read({session:f.session}).observedThrough,1);assert.deepEqual(readPrivateJson(join(f.directory,'runtime/managed-guidance-budget.json')),budget);assert.equal(Object.keys(f.store.read(f.contextId).controlState.guidanceCaptures??{}).length,0);
});


test('project association refuses missing policy and out-of-scope paths before selecting either routing file',async t=>{
 const outside=setup(t).directory;
 for(const enabled of [false,true]){
  const f=enabled?fixture(t):setup(t),registryPath=join(f.directory,'registry.json');
  const registry={formatVersion:1,systemId:f.systemId,projects:[]};
  const initial=JSON.stringify(registry),home={root:f.directory,registry};
  publishPrivate(registryPath,initial);
  const location=join(f.directory,'project');symlinkSync(outside,location);
  const domain=async(method,input)=>{
   assert.notEqual(method,'checkout.observe');
   const r=f.call(method,input);assert.ok(r.ok,JSON.stringify(r));return r.value;
  };
  const original=f.store.read(f.contextId).context.revision;
  for(const path of enabled?[outside,location]:[f.directory]){
   await assert.rejects(registerProject(home,domain,{contextId:f.contextId,expectedRevision:original,
    idempotencyKey:randomUUID(),expectedRegistryDigest:bytesDigest(readFileSync(registryPath)),
    project:{id:randomUUID(),label:'Refused project'},location:path,evidence:f.evidence??{method:'Unconfigured',sources:[],artifactDigests:[]}
   }),{code:'FORBIDDEN'});
   assert.equal(readFileSync(registryPath,'utf8'),initial);
   assert.equal(existsSync(join(f.directory,'contexts',f.contextId,'manifest.json')),false);
   assert.deepEqual(readdirSync(join(f.directory,'runtime','managed-registrations')),[]);
   assert.equal(f.store.read(f.contextId).context.revision,original);
  }
 }
});

test('project association validates registry CAS before native publication and preserves a partial original retry',async t=>{
 const f=fixture(t),registryPath=join(f.directory,'registry.json'),registry={formatVersion:1,systemId:f.systemId,projects:[]};mkdirSync(join(f.directory,'runtime'));
 publishPrivate(registryPath,JSON.stringify(registry));f.kernel.managed.projectRegistry=()=>readPrivateJson(registryPath,1048576);
 const location=join(f.directory,'project');mkdirSync(location);const projectId=randomUUID(),home={root:f.directory,registry};
 const input={contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:'associate',expectedRegistryDigest:bytesDigest(readFileSync(registryPath)),project:{id:projectId,label:'Registered source'},location,evidence:f.evidence};
 let nativeCalls=0,interrupt=true;
 const domain=async(method,input)=>{if(method==='checkout.observe'){nativeCalls++;if(interrupt)throw new DomainError('CAPABILITY_UNAVAILABLE','Owned interruption before native checkout dispatch');}const r=f.call(method,input);if(!r.ok)throw Object.assign(new DomainError(r.error.code,r.error.message,r.error.retry),{details:r.error.details});return r.value;};
 const originalRevision=f.store.read(f.contextId).context.revision;
 await assert.rejects(registerProject(home,domain,{...input,idempotencyKey:'stale-registry',expectedRegistryDigest:digest('wrong')}),{code:'REVISION_CONFLICT'});assert.equal(nativeCalls,0);assert.equal(f.store.read(f.contextId).context.revision,originalRevision);assert.deepEqual(JSON.parse(readFileSync(registryPath)),registry);
 await assert.rejects(registerProject(home,domain,input),{code:'OUTCOME_UNKNOWN'});assert.equal(nativeCalls,1);assert.equal(f.store.read(f.contextId).context.revision,originalRevision);
 const selected=JSON.parse(readFileSync(registryPath));assert.equal(selected.projects[0].id,projectId);assert.ok(existsSync(join(f.directory,'contexts',f.contextId,'manifest.json')));
 interrupt=false;const result=await registerProject(home,domain,input);assert.equal(result.checkout.projectId,projectId);assert.equal(result.checkout.path,realpathSync(location));assert.equal(result.registryDigest,bytesDigest(readFileSync(registryPath)));
 const replay=await registerProject(home,domain,input);assert.deepEqual(replay,result);assert.equal(nativeCalls,2);
 const refused=f.write('checkout.observe',{checkoutId:randomUUID(),projectId:randomUUID(),location,evidence:f.evidence});assert.equal(refused.error.code,'NOT_FOUND');
});


test('native binding retains the original memory request across an uncertain commit and cannot restore later focus',async t=>{
 const f=fixture(t);assert.equal(f.write('session.attach',{observation:f.observation}).ok,true);mkdirSync(join(f.directory,'runtime'));
 const memory=new SessionMemory(join(f.directory,'memory.sqlite'),f.systemId),host=new ManagedHost(f.directory,{kernel:f.kernel,memory,memoryWorker:{wake:()=>assert.fail('Binding invokes no model')},principalId:f.ownerId});t.after(async()=>{await host.close();memory.close();});
 const input={contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:'native-bind-once',session:f.session,expectedFocusRevision:0,work:f.work,purpose:'Continue the exact selected work'};
 memory.bindingPort=createMemoryBindings({root:f.directory,kernel:f.kernel,principalId:f.ownerId});
 const original=memory.focus.bind(memory);let calls=0;
 memory.focus=(...args)=>{calls++;const result=original(...args);if(calls===1)throw new DomainError('OUTCOME_UNKNOWN','Owned interruption after actual focus commit','reconcile');return result;};
 await assert.rejects(host.bind(input),error=>{assert.equal(error.code,'OUTCOME_UNKNOWN');assert.equal(error.details.stage,'kernel-selected',JSON.stringify(error.details));assert.equal(calls,1,JSON.stringify(error.details));return true;});assert.equal(memory.read({session:f.session}).focus.revision,1);assert.equal(f.call('session.read',{contextId:f.contextId,session:f.session}).value.session.binding.state,'pending');
 const recovered=await host.bind(input);assert.equal(recovered.binding.state,'current');assert.equal(recovered.focusRevision,1);assert.equal(calls,2);
 assert.deepEqual(await host.bind(input),recovered);assert.equal(calls,2);
 const changed=original({session:f.session,expectedFocusRevision:1,idempotencyKey:'user-new-focus',action:{kind:'select',purposeKey:'discussion',purpose:'A new owner-selected purpose'}},f.ownerId);
 const replay=await host.bind(input);assert.equal(replay.binding.state,'superseded');assert.equal(memory.read({session:f.session}).focus.revision,changed.focus.revision);assert.equal(calls,2);
});


test('managed setup preserves foreign hooks, recovers its exact partial selection and cannot revive an older enabled setup',async t=>{
 const f=fixture(t);mkdirSync(join(f.directory,'runtime'));publishPrivate(join(f.directory,'runtime/owner.json'),JSON.stringify({formatVersion:1,principalId:f.ownerId,token:'0'.repeat(64)}));
 const policy={...f.policy,revision:2,runtimes:[{runtimeId:'codex',contractDigest:managedHookContractDigest,kinds:['work','helper']}]};assert.equal(f.write('managed.configure',{policy}).ok,true);
 const codexHome=join(realpathSync(f.directory),'owned-codex');mkdirSync(codexHome);const path=join(codexHome,'hooks.json'),foreign={hooks:[{type:'command',command:'printf foreign'}]};publishPrivate(path,JSON.stringify({hooks:{SessionStart:[foreign]}}));
 const home={root:f.directory,registry:{systemId:f.systemId}},domain=async(method,input)=>{if(method==='system.describe')return {systemId:f.systemId,principalId:f.ownerId};const r=f.call(method,input);if(!r.ok)throw Object.assign(new DomainError(r.error.code,r.error.message,r.error.retry),{details:r.error.details});return r.value;};
 const input={formatVersion:1,id:randomUUID(),hostId:randomUUID(),contextId:f.contextId,codexHome,enabled:true,policyDigest:digest(policy),expectedConfigurationDigest:null,expectedHooksDigest:bytesDigest(readFileSync(path)),retireHooks:[]};
 const planned=await setupManagedHost(home,domain,input);assert.equal(planned.state,'planned');assert.equal(existsSync(join(f.directory,'runtime/managed-host.json')),false);assert.deepEqual(JSON.parse(readFileSync(path)).hooks.SessionStart,[foreign]);
 await assert.rejects(setupManagedHost(home,domain,input,{apply:true,afterHooksSelected:()=>{throw Error('Owned stop between the two selections');}}),error=>{assert.equal(error.code,'OUTCOME_UNKNOWN');assert.equal(error.details.phase,'hooks-selected');return true;});
 assert.equal(existsSync(join(f.directory,'runtime/managed-host.json')),false);assert.equal(JSON.parse(readFileSync(path)).hooks.SessionStart.length,2);
 const configured=await setupManagedHost(home,domain,input,{apply:true});assert.equal(configured.state,'configured');assert.equal(readPrivateJson(join(f.directory,'runtime/managed-host.json')).enabled,true);assert.deepEqual(JSON.parse(readFileSync(path)).hooks.SessionStart[0],foreign);
 assert.deepEqual(await setupManagedHost(home,domain,input,{apply:true}),configured);
 const disabled={...input,id:randomUUID(),enabled:false,expectedConfigurationDigest:bytesDigest(readFileSync(join(f.directory,'runtime/managed-host.json'))),expectedHooksDigest:bytesDigest(readFileSync(path))};
 await setupManagedHost(home,domain,disabled,{apply:true});assert.deepEqual(JSON.parse(readFileSync(path)).hooks.SessionStart,[foreign]);
 await assert.rejects(setupManagedHost(home,domain,input,{apply:true}),{code:'REVISION_CONFLICT'});assert.equal(readPrivateJson(join(f.directory,'runtime/managed-host.json')).enabled,false);
});


test('a definitive focus conflict settles the old binding as superseded and preserves the newer selection',async t=>{
 const f=fixture(t);assert.equal(f.write('session.attach',{observation:f.observation}).ok,true);mkdirSync(join(f.directory,'runtime'));
 const memory=new SessionMemory(join(f.directory,'memory.sqlite'),f.systemId),host=new ManagedHost(f.directory,{kernel:f.kernel,memory,memoryWorker:{wake:()=>assert.fail('No model')},principalId:f.ownerId});memory.bindingPort=createMemoryBindings({root:f.directory,kernel:f.kernel,principalId:f.ownerId});t.after(async()=>{await host.close();memory.close();});
 const original=memory.focus.bind(memory);let called=false;
 memory.focus=(input,actor)=>{if(!called){called=true;original({session:f.session,expectedFocusRevision:0,idempotencyKey:'newer-owner-purpose',action:{kind:'select',purposeKey:'new-purpose',purpose:'Newer owner selection wins'}},actor);}return original(input,actor);};
 const result=await host.bind({contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:'stale-native-bind',session:f.session,expectedFocusRevision:0,work:f.work,purpose:'The older binding'});
 assert.equal(result.binding.state,'superseded');assert.equal(result.work,undefined);assert.equal(memory.read({session:f.session}).workingSet.purposeKey,'new-purpose');assert.equal(memory.read({session:f.session}).focus.revision,1);
});


test('known native binding refusal is checked before committing a kernel work selection',async t=>{
 const f=fixture(t);assert.equal(f.write('session.attach',{observation:f.observation}).ok,true);mkdirSync(join(f.directory,'runtime'));
 const memory=new SessionMemory(join(f.directory,'memory.sqlite'),f.systemId),host=new ManagedHost(f.directory,{kernel:f.kernel,memory,memoryWorker:{wake:()=>assert.fail('No model')},principalId:f.ownerId});t.after(async()=>{await host.close();memory.close();});
 memory.bindingPort={validate:()=>{throw new DomainError('FORBIDDEN','Current native work scope is not admitted');},read:()=>({guidance:[],omitted:[]})};
 const revision=f.store.read(f.contextId).context.revision;
 await assert.rejects(host.bind({contextId:f.contextId,expectedRevision:revision,idempotencyKey:'refused-before-selection',session:f.session,expectedFocusRevision:0,work:f.work,purpose:'An inaccessible native work binding'}),{code:'FORBIDDEN'});
 assert.equal(f.store.read(f.contextId).context.revision,revision);assert.equal(existsSync(join(f.directory,'runtime/managed-intake')),false);assert.equal(memory.read({session:f.session}).exists,false);
});


function heldFixture(t,limits={}){
 const f=fixture(t);mkdirSync(join(f.directory,'runtime'));
 const config={formatVersion:1,hostId:randomUUID(),contextId:f.contextId,runtimeId:'codex',contractDigest:digest('hook'),codexHome:join(f.directory,'owned-codex'),enabled:true,policyDigest:digest(f.policy)};
 publishPrivate(join(f.directory,'runtime/managed-host.json'),JSON.stringify(config));
 const prompt=(text,session=f.session)=>({id:randomUUID(),configurationDigest:digest(config),event:{hook_event_name:'UserPromptSubmit',session_id:session.sessionId,prompt:text}});
 const memory=new SessionMemory(join(f.directory,'memory.sqlite'),f.systemId,{maxPending:1,...limits});
 const host=new ManagedHost(f.directory,{kernel:f.kernel,memory,memoryWorker:{wake(){}},principalId:f.ownerId});
 t.after(async()=>{await host.close();memory.close();});
 const turns=async()=>{for(let i=0;i<12;i++)await new Promise(resolve=>setImmediate(resolve));};
 return {...f,host,memory,prompt,turns,queue:input=>enqueueManagedHook(f.directory,input)};
}

test('a committed memory slot wakes held prompts in retained order without a new callback',async t=>{
 const {directory,host,session,memory,prompt,queue,turns}=heldFixture(t);
 const first=prompt('first'),second=prompt('second'),third=prompt('third');
 await host.observe(first);
 await queue(second);await queue(third);
 await turns();
 assert.equal(host.status().heldEvents,2);
 assert.equal(memory.read({session}).observedThrough,1);
 const claim=memory.claim({id:'fixture',model:'test'});
 memory.unknown(claim.id,'A checker answer is uncertain');
 await turns();assert.equal(host.status().heldEvents,2);
 memory.reconcile(claim.id,{kind:'cancelled',evidence:'The owned checker confirmed cancellation.'});
 await turns();
 assert.equal(memory.read({session}).observedThrough,2);
 assert.deepEqual(pendingManagedHooks(directory).map(x=>readManagedHook(x.path).id),[third.id]);
 assert.ok(memory.nativeReceipt(session,second.id));assert.equal(memory.nativeReceipt(session,third.id),undefined);
 assert.equal(host.status().heldEvents,1);
 memory.cancel(session,2);await turns();
 assert.equal(pendingManagedHooks(directory).length,0);assert.equal(host.status().heldEvents,0);
 assert.equal(memory.read({session}).observedThrough,3);
 await host.observe(second);await host.observe(third);
 assert.equal(memory.read({session}).observedThrough,3);
});

test('a processing slot can unblock another session, without retrying permanent input limits',async t=>{
 const {host,session,memory,prompt,queue,turns}=heldFixture(t,{maxSessions:1,maxInputs:1});
 const other={...session,sessionId:randomUUID()};
 await host.observe(prompt('first'));
 const full=prompt('terminal limit'),waiting=prompt('different session',other);
 await queue(full);await queue(waiting);
 await turns();assert.equal(host.status().heldEvents,2);
 const seen=[],observe=host.observeCurrent.bind(host);
 host.observeCurrent=(input,live)=>{seen.push(input.id);return observe(input,live);};
 memory.cancel(session,1);await turns();
 assert.deepEqual(seen,[waiting.id]);assert.equal(host.status().heldEvents,1);
 assert.equal(memory.read({session:other}).observedThrough,1);
 memory.cancel(other,1);await turns();assert.deepEqual(seen,[waiting.id]);
});

test('a live callback cannot take the slot of an earlier held prompt',async t=>{
 const {directory,host,session,memory,prompt,queue,turns}=heldFixture(t);
 await host.observe(prompt('first'));
 const second=prompt('second'),third=prompt('third');
 await queue(second);await turns();
 assert.equal(host.status().heldEvents,1);
 const path=await queue(third);
 memory.cancel(session,1);
 await assert.rejects(host.observe(managedHookDelivery(path,third)),{code:'LIMIT_EXCEEDED'});
 await turns();
 assert.ok(memory.nativeReceipt(session,second.id));assert.equal(memory.nativeReceipt(session,third.id),undefined);
 memory.cancel(session,2);await turns();
 assert.equal(memory.read({session}).observedThrough,3);
 assert.equal(pendingManagedHooks(directory).length,0);
});

test('held capacity never acknowledges a disabled or changed original',async t=>{
 for(const change of ['opt-out','modified']){
  const {directory,host,session,memory,prompt,queue,turns,ownerId}=heldFixture(t);
  await host.observe(prompt('first'));
  const waiting=prompt('held');const path=await queue(waiting);
  await turns();assert.equal(host.status().heldEvents,1);
  if(change==='opt-out'){
   memory.configure({session,expectedRevision:1,idempotencyKey:'off',enabled:false},ownerId);
  }else{
   const event=readPrivateJson(path);
   event.input.event.prompt='different';
   writeFileSync(path,JSON.stringify(event));memory.cancel(session,1);
  }
  await turns();assert.equal(host.status().heldEvents,1,change);
  assert.equal(pendingManagedHooks(directory).length,1);
  assert.equal(memory.read({session}).observedThrough,1);
  assert.equal(memory.nativeReceipt(session,waiting.id),undefined);
 }
});

test('held prompts ignore a rolled back settlement and a different session until capacity returns',async t=>{
 const {host,session,memory,prompt,queue,turns}=heldFixture(t);
 const other={...session,sessionId:randomUUID()};
 await host.observe(prompt('first'));await host.observe(prompt('independent',other));
 await queue(prompt('second'));await turns();
 const seen=[],observe=host.observeCurrent.bind(host);
 host.observeCurrent=(input,live)=>{seen.push(input.id);return observe(input,live);};
 const advance=memory.advance;
 memory.advance=()=>{throw Error('injected rollback');};
 assert.throws(()=>memory.cancel(session,1),/injected rollback/);
 memory.advance=advance;
 memory.cancel(other,1);await turns();
 assert.deepEqual(seen,[]);assert.equal(host.status().heldEvents,1);
 memory.cancel(session,1);await turns();
 assert.equal(seen.length,1);assert.equal(host.status().heldEvents,0);
});

test('hook recovery keeps original ordering, deduplicates exact delivery and cannot close a resumed session',async t=>{
 const f=fixture(t);mkdirSync(join(f.directory,'runtime'));const config={formatVersion:1,hostId:randomUUID(),contextId:f.contextId,runtimeId:'codex',contractDigest:digest('hook'),codexHome:join(f.directory,'owned-codex'),enabled:true,policyDigest:digest(f.policy)};
 publishPrivate(join(f.directory,'runtime/managed-host.json'),JSON.stringify(config));
 const first={id:randomUUID(),configurationDigest:digest(config),event:{hook_event_name:'SessionStart',session_id:f.session.sessionId,cwd:f.directory}},prompt={id:randomUUID(),configurationDigest:digest(config),event:{hook_event_name:'UserPromptSubmit',session_id:f.session.sessionId,prompt:'The admitted new preference.'}};
 const path=await enqueueManagedHook(f.directory,first);assert.equal(await enqueueManagedHook(f.directory,first),path);await enqueueManagedHook(f.directory,prompt);
 assert.deepEqual(pendingManagedHooks(f.directory).map(row=>readManagedHook(row.path).id),[first.id,prompt.id]);
 await assert.rejects(enqueueManagedHook(f.directory,{...first,event:{...first.event,cwd:'/different'}}),{code:'IDENTITY_CONFLICT'});
 const memory=new SessionMemory(join(f.directory,'memory.sqlite'),f.systemId),host=new ManagedHost(f.directory,{kernel:f.kernel,memory,memoryWorker:{wake:()=>{}},principalId:f.ownerId});t.after(async()=>{await host.close();memory.close();});
 const until=Date.now()+3000;while(pendingManagedHooks(f.directory).length&&Date.now()<until)await new Promise(resolve=>setTimeout(resolve,10));
 assert.equal(pendingManagedHooks(f.directory).length,0,JSON.stringify(host.status()));assert.equal(memory.read({session:f.session}).observedThrough,1);
 await host.observe({...first,id:randomUUID()});
 const ended=await host.observe({id:randomUUID(),configurationDigest:digest(config),event:{hook_event_name:'SessionEnd',session_id:f.session.sessionId}});
 assert.equal(ended.session.lifecycle,'active');assert.equal(ended.session.endSignal.qualification,'incarnation-unavailable');assert.equal(memory.focusState(f.session).subscription.enabled,true);
 const oldRead=memory.read;memory.read=()=>assert.fail('Metadata coordination must not retrieve originals');assert.equal(memory.focusState(f.session).exists,true);assert.equal(f.kernel.managed.nativeFocus(f.session),0);memory.read=oldRead;
});

test('native intake refuses full and uncertain-writer queues while retaining every original',async t=>{
 const f=setup(t);mkdirSync(join(f.directory,'runtime'));const make=()=>({id:randomUUID(),configurationDigest:digest('config'),event:{hook_event_name:'SessionEnd',session_id:randomUUID()}});
 const original=make(),path=await enqueueManagedHook(f.directory,original);
 for(let i=1;i<64;i++)await enqueueManagedHook(f.directory,make());
 assert.equal(pendingManagedHooks(f.directory).length,64);await assert.rejects(enqueueManagedHook(f.directory,make()),{code:'LIMIT_EXCEEDED'});assert.equal(await enqueueManagedHook(f.directory,original),path);
 const lock=join(f.directory,'runtime/managed-hook-intake/.writer');mkdirSync(lock,{mode:0o700});await assert.rejects(enqueueManagedHook(f.directory,make()),{code:'REVISION_CONFLICT'});
 assert.equal(pendingManagedHooks(f.directory).length,64);assert.equal(acknowledgeManagedHook(path,original),false);assert.equal(pendingManagedHooks(f.directory).length,64);
 rmdirSync(lock);assert.equal(acknowledgeManagedHook(path,original),true);assert.equal(pendingManagedHooks(f.directory).length,63);
});

test('recovery defers acknowledgment behind a publisher and resumes without duplicating admitted input',async t=>{
 const f=fixture(t);mkdirSync(join(f.directory,'runtime'));const config={formatVersion:1,hostId:randomUUID(),contextId:f.contextId,runtimeId:'codex',contractDigest:digest('hook'),codexHome:join(f.directory,'owned-codex'),enabled:true,policyDigest:digest(f.policy)};
 publishPrivate(join(f.directory,'runtime/managed-host.json'),JSON.stringify(config));
 const first={id:randomUUID(),configurationDigest:digest(config),event:{hook_event_name:'SessionStart',session_id:f.session.sessionId,cwd:f.directory}},prompt={id:randomUUID(),configurationDigest:digest(config),event:{hook_event_name:'UserPromptSubmit',session_id:f.session.sessionId,prompt:'Retain this one admitted input across deferred acknowledgment.'}};
 await enqueueManagedHook(f.directory,first);await enqueueManagedHook(f.directory,prompt);
 const lock=join(f.directory,'runtime/managed-hook-intake/.writer');mkdirSync(lock,{mode:0o700});const held=readPrivateJson(join(f.directory,'runtime/managed-hook-intake/.sequence.json'));
 const memory=new SessionMemory(join(f.directory,'memory.sqlite'),f.systemId),host=new ManagedHost(f.directory,{kernel:f.kernel,memory,memoryWorker:{wake:()=>{}},principalId:f.ownerId});t.after(async()=>{await host.close();memory.close();});
 const until=Date.now()+3000;while(!memory.focusState(f.session).exists&&Date.now()<until)await new Promise(r=>setTimeout(r,10));
 while(memory.read({session:f.session}).observedThrough<1&&Date.now()<until)await new Promise(r=>setTimeout(r,10));
 assert.equal(memory.read({session:f.session}).observedThrough,1);assert.equal(pendingManagedHooks(f.directory).length,2);assert.equal(host.status().heldEvents,0);
 rmdirSync(lock);const drained=Date.now()+3000;while(pendingManagedHooks(f.directory).length&&Date.now()<drained)await new Promise(r=>setTimeout(r,10));
 assert.equal(pendingManagedHooks(f.directory).length,0,JSON.stringify(host.status()));assert.equal(memory.read({session:f.session}).observedThrough,1);assert.deepEqual(readPrivateJson(join(f.directory,'runtime/managed-hook-intake/.sequence.json')),held);
});


test('managed status cursors include the foreign work revision and selected memory enrollment',t=>{
 const f=fixture(t),otherContext=randomUUID(),incidentId=randomUUID();assert.equal(f.call('context.create',{id:otherContext,label:'Foreign current work',bootstrapProfile:'owner-local',idempotencyKey:'foreign-cursor-context',limits:f.store.read(f.contextId).context.limits}).ok,true);
 const foreign=f.call('incident.create',{contextId:otherContext,expectedRevision:1,idempotencyKey:'foreign-cursor-incident',id:incidentId,incident});assert.equal(foreign.ok,true,JSON.stringify(foreign));
 const work={systemId:f.systemId,contextId:otherContext,incidentId},root=join(f.directory,'outputs');mkdirSync(root);const checkoutId=randomUUID();assert.equal(f.write('checkout.observe',{checkoutId,projectId:randomUUID(),location:root,evidence:f.evidence}).ok,true);
 for(let i=0;i<2;i++){const stream={formatVersion:1,id:randomUUID(),revision:1,work,checkoutId,checkoutGeneration:1,profile:f.profile,sourceBasis:[],outputRoots:[{id:'output',path:root,namespace:'project-generated'}],retention:{meaningLossAcknowledged:true,minimumGraceMillis:1000,reviewAfterMillis:1000,maximumRecentRuns:2,maximumRecentBytes:1048576,allowLegacy:false,evidence:f.evidence},resources:managedDefaultResources,nativeProducer:managedDefaultProducerResources,consumers:[],enabled:true,evidence:f.evidence};const r=f.write('stream.configure',{stream});assert.equal(r.ok,true,JSON.stringify(r));}
 const selection={contextId:f.contextId,work,limit:1,sections:['streams'],maximumBytes:16384},first=f.call('managed.status',selection);assert.equal(first.ok,true,JSON.stringify(first));assert.ok(first.value.nextCursor);const localRevision=f.store.read(f.contextId).context.revision;
 assert.equal(f.call('incident.update',{contextId:otherContext,expectedRevision:2,idempotencyKey:'foreign-purpose-changed',incidentId,incident:{...incident,purpose:'Changed current foreign purpose'},evidence:{sources:[],method:'Owner change',artifactDigests:[]}}).ok,true);assert.equal(f.store.read(f.contextId).context.revision,localRevision);
 const stale=f.call('managed.status',{...selection,cursor:first.value.nextCursor});assert.equal(stale.error.code,'CURSOR_EXPIRED',JSON.stringify(stale));
 assert.equal(f.write('session.attach',{observation:f.observation}).ok,true);
 const memory=new SessionMemory(join(f.directory,'enrollment.sqlite'),f.systemId);
 t.after(()=>memory.close());
 f.kernel.managed.nativeState=session=>memory.focusState(session);
 const query={...selection,session:f.session};
 const next=()=>{
  const page=f.call('managed.status',query);
  assert.equal(page.ok,true,JSON.stringify(page));
  assert.ok(page.value.nextCursor);
  return {...query,cursor:page.value.nextCursor};
 };
 const initial=next();
 const change=session=>memory.configure({session,expectedRevision:0,idempotencyKey:randomUUID(),enabled:true},f.ownerId);
 change({...f.session,sessionId:randomUUID()});
 assert.equal(f.call('managed.status',initial).ok,true,'A separate enrollment must leave the cursor usable');
 const held=next();
 const revision=f.store.read(f.contextId).context.revision;
 change(f.session);
 assert.equal(f.store.read(f.contextId).context.revision,revision);
 assert.equal(f.call('managed.status',held).error.code,'CURSOR_EXPIRED');
});


test('a managed mutation cannot bypass current local incident-read policy or project association',t=>{
 const f=fixture(t);assert.equal(f.write('session.attach',{observation:f.observation}).ok,true);
 f.kernel.managed.projectAssociation=()=>false;
 const wrong=f.write('session.bind',{session:f.session,expectedFocusRevision:0,work:{...f.work,projectId:randomUUID()},purpose:'Unassociated project cannot widen work'});assert.equal(wrong.error.code,'NOT_FOUND');
 const snapshot=f.store.read(f.contextId),ref=snapshot.context.policy,original=f.kernel.lookup(snapshot,ref).value;
 const policy={...original,id:randomUUID(),parent:ref,rules:[{id:'deny-local-incident-read',effect:'deny',actions:['incident.get'],when:{kind:'equal',left:{kind:'literal',value:true},right:{kind:'literal',value:true}}},...original.rules]};
 const published=f.write('policy.publish',{policy});assert.equal(published.ok,true,JSON.stringify(published));assert.equal(f.write('policy.activate',{policy:published.value.ref,evidence:f.evidence}).ok,true);
 const denied=f.write('session.bind',{session:f.session,expectedFocusRevision:0,work:f.work,purpose:'Binding respects the separate current reader gate'});assert.equal(denied.error.code,'FORBIDDEN',JSON.stringify(denied));
});


test('native producer observes the same owned child, persists terminal receipts and never relaunches an uncertain dispatch',async t=>{
 const f=fixture(t),root=join(f.directory,'producer-output');mkdirSync(root);const checkoutId=randomUUID();assert.equal(f.write('checkout.observe',{checkoutId,projectId:randomUUID(),location:root,evidence:f.evidence}).ok,true);assert.equal(f.write('session.attach',{observation:f.observation}).ok,true);
 const stream={formatVersion:1,id:randomUUID(),revision:1,work:f.work,checkoutId,checkoutGeneration:1,profile:f.profile,sourceBasis:[],outputRoots:[{id:'output',path:root,namespace:'project-generated'}],retention:{meaningLossAcknowledged:true,minimumGraceMillis:1000,reviewAfterMillis:1000,maximumRecentRuns:2,maximumRecentBytes:1048576,allowLegacy:false,evidence:f.evidence},resources:{...managedDefaultResources,maximumInvocationMillis:1,maximumOutputBytes:1024},nativeProducer:{...managedDefaultProducerResources,maximumMillis:2000,maximumConsoleBytes:200000},consumers:[],enabled:true,evidence:f.evidence};assert.equal(f.write('stream.configure',{stream}).ok,true);
 const participationId=randomUUID();assert.equal(f.write('participation.claim',{id:participationId,session:f.session,work:f.work,role:'produce',resources:[{kind:'stream',streamId:stream.id,revision:1}],evidence:f.evidence}).ok,true);
 const begin=code=>{const r=f.write('stream.begin',{id:randomUUID(),streamId:stream.id,session:f.session,participationId,sourceBasis:[],invocation:{argv:[realpathSync(process.execPath),'-e',code],environment:{},secretsExcluded:true},expectedOutputBytes:1024,evidence:f.evidence});assert.equal(r.ok,true,JSON.stringify(r));return r.value;};
 const producer=new ManagedProducer(f.directory,{kernel:f.kernel,principalId:f.ownerId});t.after(()=>producer.close());
 const run=begin("setTimeout(()=>{require('node:fs').writeFileSync('result.txt','owned outcome');process.stdout.write('x'.repeat(70000));},100);"),input={contextId:f.contextId,id:run.id};
 assert.equal(f.call('session.read',{contextId:f.contextId,session:f.session}).value.session.pendingOperations.length,1);
 const result=await producer.execute(input);assert.equal(f.call('session.read',{contextId:f.contextId,session:f.session}).value.session.pendingOperations.length,0);assert.equal(result.operation.state,'succeeded',JSON.stringify(result));assert.equal(result.operation.childrenRetired,true);assert.equal(readFileSync(join(root,'result.txt'),'utf8'),'owned outcome');
 assert.equal(producer.read(f.contextId,run.id).output.stdout.bytes,70000);assert.equal(result.console.stdout.text.length,8192);assert.equal(result.console.stdout.omittedBytes,70000-8192);assert.equal(producer.read(f.contextId,run.id).output.stdout.text,undefined);const replayed=await producer.execute(input);assert.equal(replayed.replayed,true);assert.deepEqual(replayed.console,{availability:'not-retained'});
 const forged=f.write('stream.seal',{id:run.id,streamId:stream.id,operation:{...result.operation,childrenRetired:false},artifacts:[],outcome:'Contradicting actual native receipt',evidence:f.evidence});assert.equal(forged.error.code,'IDENTITY_CONFLICT');
 const sealed=f.write('stream.seal',{id:run.id,streamId:stream.id,operation:result.operation,artifacts:[],outcome:'Actual owned fixture child exited0; no artifact index or product acceptance claimed',evidence:f.evidence});assert.equal(sealed.ok,true,JSON.stringify(sealed));assert.equal(sealed.value.state,'sealed');
 const failed=begin('process.exitCode=7'),negative=await producer.execute({contextId:f.contextId,id:failed.id});assert.equal(negative.operation.state,'failed');assert.equal(producer.read(f.contextId,failed.id).result.code,7);
 const failedSeal=f.write('stream.seal',{id:failed.id,streamId:stream.id,operation:negative.operation,artifacts:[],outcome:'Actual nonzero fixture retained',evidence:f.evidence});assert.equal(failedSeal.ok,true,JSON.stringify(failedSeal));
 const unknown=begin("require('node:fs').writeFileSync('must-not-run.txt','unexpected');"),directory=join(f.directory,'runtime/managed-producers');publishPrivate(producer.path(f.contextId,unknown.id),JSON.stringify({formatVersion:1,contextId:f.contextId,run:unknown,identity:digest(unknown),stage:'dispatch-intent'}));
 await assert.rejects(producer.execute({contextId:f.contextId,id:unknown.id}),{code:'OUTCOME_UNKNOWN'});assert.equal(existsSync(join(root,'must-not-run.txt')),false);assert.equal(existsSync(directory),true);
 const blocked=f.write('stream.begin',{id:randomUUID(),streamId:stream.id,session:f.session,participationId,sourceBasis:[],invocation:{argv:[realpathSync(process.execPath),'-e','0'],environment:{},secretsExcluded:true},expectedOutputBytes:0,evidence:f.evidence});assert.equal(blocked.error.code,'REVISION_CONFLICT');

});


test('retained native sessions do not consume the finite producer processing slots',t=>{
 const f=fixture(t),policy={...f.policy,revision:2,resources:{...managedDefaultResources,maximumResidentSessions:1}};assert.equal(f.write('managed.configure',{policy}).ok,true);
 for(let i=0;i<3;i++){const result=f.write('session.attach',{observation:{...f.observation,session:{runtimeId:'codex',sessionId:randomUUID()},eventId:randomUUID()}});assert.equal(result.ok,true,JSON.stringify(result));}
 const status=f.call('managed.status',{contextId:f.contextId,sections:[]});assert.equal(status.ok,true,JSON.stringify(status));assert.deepEqual(status.value.residency,{retainedSessions:3,processingSessions:0,maximumProcessingSessions:1});
});


test('an admitted old hook cannot reopen explicit closure; a later queued native start can resume',async t=>{
 const f=fixture(t);assert.equal(f.write('session.attach',{observation:f.observation}).ok,true);mkdirSync(join(f.directory,'runtime'));const config={formatVersion:1,hostId:f.observation.hostId,contextId:f.contextId,runtimeId:'codex',contractDigest:digest('hook'),codexHome:join(f.directory,'owned-codex'),enabled:true,policyDigest:digest(f.policy)};publishPrivate(join(f.directory,'runtime/managed-host.json'),JSON.stringify(config));
 const memory=new SessionMemory(join(f.directory,'memory.sqlite'),f.systemId),host=new ManagedHost(f.directory,{kernel:f.kernel,memory,memoryWorker:{wake:()=>assert.fail('No prompt/model')},principalId:f.ownerId});t.after(async()=>{await host.close();memory.close();});
 const input={id:randomUUID(),configurationDigest:digest(config),event:{hook_event_name:'SessionStart',session_id:f.session.sessionId}},path=await enqueueManagedHook(f.directory,input);
 const closed=f.write('session.close',{session:f.session,operations:[],reason:'Explicit owner closure before old queue recovery'});assert.equal(closed.ok,true);assert.equal(closed.value.closedAtEventOrdinal,1);
 const stale=await host.observe(managedHookDelivery(path,input));assert.equal(stale.accepted,false);assert.equal(host.session(f.contextId,f.session).lifecycle,'closed');assert.equal(memory.focusState(f.session).exists,false);
 const fresh={...input,id:randomUUID()},newPath=await enqueueManagedHook(f.directory,fresh);const resumed=await host.observe(managedHookDelivery(newPath,fresh));assert.equal(resumed.accepted,true);assert.equal(resumed.session.lifecycle,'active');assert.equal(memory.focusState(f.session).subscription.enabled,true);
});


test('a work purpose remains the same across separately qualified project routing selections',t=>{
 const f=fixture(t);f.kernel.managed.projectAssociation=()=>true;const projectId=randomUUID(),root=join(f.directory,'cross-project');mkdirSync(root);const checkoutId=randomUUID();assert.equal(f.write('checkout.observe',{checkoutId,projectId,location:root,evidence:f.evidence}).ok,true);assert.equal(f.write('session.attach',{observation:f.observation}).ok,true);
 const stream={formatVersion:1,id:randomUUID(),revision:1,work:{...f.work,projectId},checkoutId,checkoutGeneration:1,profile:f.profile,sourceBasis:[],outputRoots:[{id:'out',path:root,namespace:'project-generated'}],retention:{meaningLossAcknowledged:true,minimumGraceMillis:1000,reviewAfterMillis:1000,maximumRecentRuns:2,maximumRecentBytes:1048576,allowLegacy:false,evidence:f.evidence},resources:managedDefaultResources,nativeProducer:managedDefaultProducerResources,consumers:[],enabled:true,evidence:f.evidence};assert.equal(f.write('stream.configure',{stream}).ok,true);
 const participationId=randomUUID();const participant=f.write('participation.claim',{id:participationId,session:f.session,work:f.work,role:'produce',resources:[{kind:'stream',streamId:stream.id,revision:1}],evidence:f.evidence});assert.equal(participant.ok,true,JSON.stringify(participant));
 const run=f.write('stream.begin',{id:randomUUID(),streamId:stream.id,session:f.session,participationId,sourceBasis:[],invocation:{argv:[realpathSync(process.execPath),'-e','0'],environment:{},secretsExcluded:true},expectedOutputBytes:0,evidence:f.evidence});assert.equal(run.ok,true,JSON.stringify(run));
 const status=f.call('managed.status',{contextId:f.contextId,work:f.work,sections:['streams','runs']});assert.equal(status.ok,true,JSON.stringify(status));assert.equal(status.value.streams.length,1);assert.equal(status.value.runs.length,1);
});


test('artifact namespace binding preserves same-object relocation and holds replacement or policy withdrawal',async t=>{
 const f=fixture(t),enabledPolicy={...f.policy,revision:2,roots:[{...f.policy.roots[0],retire:true}]};assert.equal(f.write('managed.configure',{policy:enabledPolicy}).ok,true);const project=join(f.directory,'artifact-project'),output=join(project,'generated');mkdirSync(output,{recursive:true});const checkoutId=randomUUID();assert.equal(f.write('checkout.observe',{checkoutId,projectId:randomUUID(),location:project,evidence:f.evidence}).ok,true);assert.equal(f.write('session.attach',{observation:f.observation}).ok,true);
 const stream={formatVersion:1,id:randomUUID(),revision:1,work:f.work,checkoutId,checkoutGeneration:1,profile:f.profile,sourceBasis:[],outputRoots:[{id:'out',path:output,namespace:'project-generated'}],retention:{meaningLossAcknowledged:true,minimumGraceMillis:1000,reviewAfterMillis:1000,maximumRecentRuns:2,maximumRecentBytes:1048576,allowLegacy:false,evidence:f.evidence},resources:managedDefaultResources,nativeProducer:managedDefaultProducerResources,consumers:[],enabled:true,evidence:f.evidence};assert.equal(f.write('stream.configure',{stream}).ok,true);
 const participationId=randomUUID();assert.equal(f.write('participation.claim',{id:participationId,session:f.session,work:f.work,role:'produce',resources:[{kind:'stream',streamId:stream.id,revision:1}],evidence:f.evidence}).ok,true);
 const run=f.write('stream.begin',{id:randomUUID(),streamId:stream.id,session:f.session,participationId,sourceBasis:[],invocation:{argv:[realpathSync(process.execPath),'-e',"require('node:fs').writeFileSync('generated/observed.txt','preserved');"],environment:{},secretsExcluded:true},expectedOutputBytes:1024,evidence:f.evidence});assert.equal(run.ok,true,JSON.stringify(run));
 const location={path:project,kind:'directory'};
 const registration={id:f.store.read(f.contextId).controlState.checkouts[checkoutId].value.projectId,locations:[location]};
 f.kernel.managed.projectRegistry=()=>({systemId:f.systemId,projects:[registration]});
 const id=randomUUID(),bound=f.write('artifact.bind',{id,runId:run.value.id,target:f.work,outputId:'out',evidence:f.evidence});assert.equal(bound.ok,true,JSON.stringify(bound));assert.equal(bound.value.value.namespace,'managed/'+id);
 const read=f.call('artifact.resolve',{contextId:f.contextId,id,effect:'read'});assert.equal(read.ok,true,JSON.stringify(read));assert.equal(read.value.admitted,true);assert.equal(read.value.location.path,realpathSync(output));
 const retire=f.call('artifact.resolve',{contextId:f.contextId,id,effect:'retire'});assert.equal(retire.ok,true);assert.equal(retire.value.admitted,false);
 renameSync(output,output+'-retained');mkdirSync(output);const replaced=f.call('artifact.resolve',{contextId:f.contextId,id,effect:'read'});assert.equal(replaced.ok,true);assert.equal(replaced.value.state,'held');assert.equal(replaced.value.location,undefined);assert.deepEqual(replaced.value.binding,bound.value);
 rmdirSync(output);renameSync(output+'-retained',output);
 const producer=new ManagedProducer(f.directory,{kernel:f.kernel,principalId:f.ownerId});t.after(()=>producer.close());
 const task={contextId:f.contextId,id:run.value.id};
 location.path=output;
 assert.throws(()=>producer.current(task),e=>e.code==='IDENTITY_CONFLICT');
 // The bound original stays readable. Producer or retirement permission
 // also requires a current project route.
 assert.equal(f.call('artifact.resolve',{contextId:f.contextId,id,effect:'read'}).value.admitted,true);
 for(const effect of ['produce','retire']){
  const held=f.call('artifact.resolve',{contextId:f.contextId,id,effect}).value;
  assert.equal(held.admitted,false);
  assert.match(held.reasons[0],/^IDENTITY_CONFLICT: Checkout is not independently associated/);
 }
 location.path=project;
 assert.equal(f.call('artifact.resolve',{contextId:f.contextId,id,effect:'produce'}).value.admitted,true);
 assert.equal(producer.current(task).run.id,run.value.id);
 const completed=await producer.execute(task);assert.equal(completed.operation.state,'succeeded');assert.equal(f.write('stream.seal',{id:run.value.id,streamId:stream.id,operation:completed.operation,artifacts:[],outcome:'Actual producer terminal; namespace metadata is not artifact membership',evidence:f.evidence}).ok,true);
 const heldWriter=f.call('artifact.resolve',{contextId:f.contextId,id,effect:'retire'});assert.equal(heldWriter.ok,true);assert.equal(heldWriter.value.admitted,false);assert.match(heldWriter.value.reasons.join(' '),/cooperative writer/);
 assert.equal(f.write('participation.release',{id:participationId,session:f.session,operations:[completed.operation],evidence:f.evidence}).ok,true);
 const namespacePermission=f.call('artifact.resolve',{contextId:f.contextId,id,effect:'retire'});assert.equal(namespacePermission.ok,true,JSON.stringify(namespacePermission));assert.equal(namespacePermission.value.admitted,true);assert.equal(namespacePermission.value.scope,'namespace-only');
 const movedProject=project+'-relocated';renameSync(project,movedProject);location.path=movedProject;const observed=f.write('checkout.observe',{checkoutId,projectId:f.store.read(f.contextId).controlState.checkouts[checkoutId].value.projectId,location:movedProject,evidence:f.evidence});assert.equal(observed.ok,true,JSON.stringify(observed));assert.equal(observed.value.generation,1);
 const movedOutput=join(movedProject,'generated');const configured=f.write('stream.configure',{stream:{...stream,revision:2,outputRoots:[{...stream.outputRoots[0],path:movedOutput}]}});assert.equal(configured.ok,true,JSON.stringify(configured));
 const successor=f.write('artifact.bind',{id:randomUUID(),runId:run.value.id,target:f.work,outputId:'out',previous:bound.value.ref,evidence:f.evidence});assert.equal(successor.ok,true,JSON.stringify(successor));assert.equal(successor.value.value.namespace,bound.value.value.namespace);assert.deepEqual(successor.value.value.previous,bound.value.ref);
 const relocated=f.call('artifact.resolve',{contextId:f.contextId,id,effect:'read'});assert.equal(relocated.ok,true,JSON.stringify(relocated));assert.equal(relocated.value.state,'historical');assert.equal(relocated.value.admitted,true);assert.deepEqual(relocated.value.binding,bound.value);assert.deepEqual(relocated.value.currentBinding,successor.value);assert.equal(relocated.value.location.path,realpathSync(movedOutput));assert.equal(readFileSync(join(movedOutput,'observed.txt'),'utf8'),'preserved');
 const next={...enabledPolicy,revision:3,roots:[{...enabledPolicy.roots[0],read:false,produce:false}]};assert.equal(f.write('managed.configure',{policy:next}).ok,true);
 const withdrawn=f.call('artifact.resolve',{contextId:f.contextId,id,effect:'read'});assert.equal(withdrawn.ok,true);assert.equal(withdrawn.value.admitted,false);assert.match(withdrawn.value.reasons.join(' '),/withdrew/);assert.deepEqual(withdrawn.value.binding,bound.value);
});

test('nullable transcript recovery preserves identity and missing guidance cannot strand a tool event',async t=>{
 const f=fixture(t);mkdirSync(join(f.directory,'runtime'));
 const config={formatVersion:1,hostId:randomUUID(),contextId:f.contextId,runtimeId:'codex',contractDigest:digest('hook'),codexHome:join(f.directory,'owned-codex'),enabled:true,policyDigest:digest(f.policy)};
 publishPrivate(join(f.directory,'runtime/managed-host.json'),JSON.stringify(config));
 const event=(hook_event_name,extra={})=>({id:randomUUID(),configurationDigest:digest(config),event:{hook_event_name,session_id:f.session.sessionId,transcript_path:null,...extra}});
 const prompt=event('UserPromptSubmit',{prompt:'A single contribution'});
 for(const input of [event('SessionStart'),prompt,event('Interrupt'),event('SessionEnd')])await enqueueManagedHook(f.directory,input);
 const memory=new SessionMemory(join(f.directory,'memory.sqlite'),f.systemId),host=new ManagedHost(f.directory,{kernel:f.kernel,memory,memoryWorker:{wake(){}},principalId:f.ownerId});
 t.after(async()=>{await host.close();memory.close();});
 await host.recoverIntake();
 assert.equal(host.status().heldEvents,0);assert.equal(pendingManagedHooks(f.directory).length,0);
 assert.equal(memory.read({session:f.session}).observedThrough,1);
 await host.observe(prompt);
 assert.equal(memory.read({session:f.session}).observedThrough,1);
 for(const extra of [{cwd:null},{transcript_path:42},{transcript_path:'x'.repeat(4097)}])await assert.rejects(host.observe(event('PreToolUse',extra)),{code:'INVALID_ARGUMENT'});
 const tool=await host.observe(event('PreToolUse',{cwd:join(f.directory,'gone','old')}));
 assert.equal(tool.accepted,true);
 assert.equal(tool.session.features.find(x=>x.feature==='guidance').observed,false);
});

test('native prompt retries keep the first visible exchange across prepare, commit and reopen',async t=>{
 const f=fixture(t),codexHome=join(f.directory,'codex'),sessions=join(codexHome,'sessions');
 mkdirSync(sessions,{recursive:true});mkdirSync(join(f.directory,'runtime'));
 const config={formatVersion:1,hostId:randomUUID(),contextId:f.contextId,runtimeId:'codex',contractDigest:digest('hook'),codexHome,enabled:true,policyDigest:digest(f.policy)};
 publishPrivate(join(f.directory,'runtime/managed-host.json'),JSON.stringify(config));
 const transcript_path=join(sessions,'selected.jsonl'),session_id=f.session.sessionId;
 function show(text){
  const meta={type:'session_meta',payload:{id:session_id,cli_version:'0.180.0'}};
  const answer={type:'response_item',payload:{type:'message',role:'assistant',phase:'final',content:[{type:'output_text',text}]}};
  writeFileSync(transcript_path,JSON.stringify(meta)+'\n'+JSON.stringify(answer)+'\n',{mode:0o600});
 }
 const input=()=>({id:randomUUID(),configurationDigest:digest(config),event:{session_id,hook_event_name:'UserPromptSubmit',hook_event_id:randomUUID(),turn_id:'same-turn',prompt:'Again',transcript_path}});
 let host,memory;
 const open=()=>{
  memory=new SessionMemory(join(f.directory,'memory.sqlite'),f.systemId);
  host=new ManagedHost(f.directory,{kernel:f.kernel,memory,memoryWorker:{wake(){}},principalId:f.ownerId});
 };
 const close=async()=>{await host.close();memory.close();};
 open();t.after(close);
 const first=input();show('Original response');
 await host.observe({id:randomUUID(),configurationDigest:digest(config),event:{session_id,hook_event_name:'SessionStart'}});
 const observe=memory.observe.bind(memory);
 memory.observe=()=>{throw Error('Stopped before commit');};
 await assert.rejects(host.observe(first),/Stopped before commit/);
 memory.observe=observe;
 assert.equal(memory.read({session:f.session}).observedThrough,0);
 await close();show('Later response');open();
 const changed={...first,event:{...first.event,prompt:'Changed'}};
 await assert.rejects(host.observe(changed),{code:'IDENTITY_CONFLICT'});
 const admitted=await host.observe(first);
 assert.match(admitted.hookOutput.hookSpecificOutput.additionalContext,/producer-event/);
 const replay=()=>host.observe(first);
 await replay();
 const second=input();
 host.memoryWorker.wake=()=>{throw Error('Stopped after commit');};
 await assert.rejects(host.observe(second),/Stopped after commit/);
 assert.equal(memory.read({session:f.session}).observedThrough,2);
 await close();show('Unrelated answer');open();
 await replay();await host.observe(second);
 await assert.rejects(host.observe(changed),{code:'IDEMPOTENCY_CONFLICT'});
 const rows=memory.db.prepare('SELECT value FROM inputs ORDER BY sequence').all().map(r=>JSON.parse(r.value));
 assert.equal(rows.length,2);
 assert.deepEqual(rows.map(r=>r.contextIds.map(id=>memory.source(id).text)),[['Original response'],['Later response']]);
 assert.deepEqual(rows.map(r=>memory.source(r.primaryIds[0]).authorship),['unknown','unknown']);
 assert.notEqual(rows[0].nativeReceipt,rows[1].nativeReceipt);
 assert.equal(host.status().heldEvents,0);
 const legacy=input();delete legacy.event.hook_event_id;
 const map=(await host.observe(legacy)).hookOutput.hookSpecificOutput.additionalContext;
 assert.match(map,/callback replay may duplicate/);
 assert.match(memory.read({session:f.session}).automation.reason,/local delivery IDs/);
 await host.observe(legacy);
 assert.equal(memory.read({session:f.session}).observedThrough,3);
 // A delayed callback has the original delivery ID. An off/on change
 // between deliveries does not make that original a new observation.
 const view=()=>{
  const answer=f.call('session.read',{contextId:f.contextId,session:f.session});
  assert.equal(answer.ok,true,JSON.stringify(answer));
  const feature=answer.value.features.find(x=>x.feature==='memory');
  assert.deepEqual(answer.value.session.features.find(x=>x.feature==='memory'),feature);
  return feature;
 };
 assert.equal(view().observed,true);
 const subscription=memory.read({session:f.session}).subscription;
 memory.configure({session:f.session,expectedRevision:subscription.revision,idempotencyKey:'paused-intake',enabled:false},f.ownerId);
 assert.equal(view().observed,false,'No old coverage while disabled, even before the next hook');
 assert.equal(view().state,'off');
 const offRevision=memory.read({session:f.session}).subscription.revision;
 memory.configure({session:f.session,expectedRevision:offRevision,idempotencyKey:'resumed-intake',enabled:true},f.ownerId);
 assert.equal(view().observed,false,'No stale coverage immediately after re-enrollment');
 const enabled=await host.observe({id:randomUUID(),configurationDigest:digest(config),event:{session_id,hook_event_name:'SessionStart'}});
 assert.equal(enabled.session.features.find(x=>x.feature==='memory').observed,false,'New enrollment has no automatic input');
 const retry=await replay(),after=memory.read({session:f.session});
 assert.equal(after.observedThrough,3);
 assert.equal(after.automation.state,'awaiting-input');
 assert.equal(retry.session.features.find(x=>x.feature==='memory').observed,false,'Replay did not establish new intake');
 const original=input();
 host.memoryWorker.wake=()=>{throw Error('Input committed before session projection');};
 await assert.rejects(host.observe(original),/Input committed before session projection/);
 assert.equal(view().observed,false,'A reader cannot create a native session receipt');
 await close();open();
 const next=await host.observe(original);
 assert.equal(next.session.features.find(x=>x.feature==='memory').observed,true,'Current enrollment can recover its own projection');
 assert.equal(memory.read({session:f.session}).observedThrough,4);
 assert.equal(view().observed,true);
});

test('startup settles only an exact committed observation and preserves changed and missing inputs',async t=>{
 const f=fixture(t);mkdirSync(join(f.directory,'runtime'));
 const memory=new SessionMemory(join(f.directory,'memory.sqlite'),f.systemId);
 const options={kernel:f.kernel,memory,memoryWorker:{wake:()=>assert.fail('no replay')},principalId:f.ownerId};
 const first=new ManagedHost(f.directory,options);
 const input={session:f.session,deliveryId:randomUUID(),message:{text:'one',authorship:'unknown'}};
 const prepare=input=>first.prepare('native-input:'+input.deliveryId,{input,stage:'prepared'});
 const committed=prepare(input);memory.observe(input);
 const second={...input,deliveryId:randomUUID()};memory.observe(second);
 const mismatch=prepare({...second,message:{...second.message,text:'changed'}});
 const missing=prepare({...input,deliveryId:randomUUID()});
 await first.close();
 const restarted=new ManagedHost(f.directory,options);t.after(async()=>{await restarted.close();memory.close();});
 assert.equal(existsSync(committed),false);assert.ok(existsSync(mismatch));assert.ok(existsSync(missing));
 assert.equal(memory.read({session:f.session}).observedThrough,2);
});

test('checkout observation cannot bind a sibling or copied pointer through a broader admitted root',t=>{
 const f=fixture(t),projectId=randomUUID(),location=join(f.directory,'src'),peer=join(f.directory,'peer');
 const git=(...args)=>execFileSync('git',args,{stdio:'pipe'});
 git('init','--initial-branch=main',f.directory);
 mkdirSync(location);mkdirSync(peer);
 const locations=[{kind:'directory',path:location}];
 f.kernel.managed.projectRegistry=()=>({systemId:f.systemId,projects:[{id:projectId,locations}]});
 const observe=path=>f.write('checkout.observe',{projectId,checkoutId:randomUUID(),location:path,evidence:f.evidence});
 const wrong=observe(peer);
 assert.equal(wrong.error?.code,'IDENTITY_CONFLICT');
 const selected=observe(location);
 assert.equal(selected.ok,true,JSON.stringify(selected));
 assert.equal(selected.value.kind,'directory');
 assert.equal(selected.value.path,realpathSync(location));
 const main=join(f.directory,'main'),linked=join(f.directory,'linked');
 git('init','--initial-branch=main',main);
 git('-C',main,'-c','user.name=Test','-c','user.email=test@example.invalid','-c','commit.gpgsign=false','commit','--allow-empty','-m','start');
 git('-C',main,'worktree','add','-b','linked',linked);
 locations[0]={kind:'git-worktree',path:main};
 const valid=observe(linked);
 assert.equal(valid.ok,true,JSON.stringify(valid));
 writeFileSync(join(peer,'.git'),'gitdir: ../main/.git\n');
 assert.equal(observe(peer).error?.code,'IDENTITY_CONFLICT');
 locations[0]={kind:'git-worktree',path:peer};
 assert.equal(observe(main).error?.code,'IDENTITY_CONFLICT');
});

test('managed guidance follows a registered directory and a new nested checkout without inheriting the enclosing repository',async t=>{
 const f=fixture(t),outer=join(f.directory,'umbrella'),project=join(outer,'selected'),middle=join(project,'middle'),cwd=join(middle,'nested');
 mkdirSync(cwd,{recursive:true});mkdirSync(join(f.directory,'runtime'));
 const git=dir=>execFileSync('git',['init','--quiet',dir],{stdio:'pipe'});
 git(outer);
 for(const dir of [outer,project,middle,cwd])writeFileSync(join(dir,'AGENTS.md'),'Selected in '+dir);
 const locations=[{kind:'directory',path:project}],registry={formatVersion:1,systemId:f.systemId,projects:[{id:randomUUID(),locations,contextIds:[f.contextId],label:'Project',origins:[]}]};
 const registryFile=join(f.directory,'registry.json');
 publishPrivate(registryFile,JSON.stringify(registry));
 f.kernel.guidance.bodies=new GuidanceBodies(join(f.directory,'guidance-bytes'));
 const memory=new SessionMemory(join(f.directory,'memory.sqlite'),f.systemId);
 const host=new ManagedHost(f.directory,{kernel:f.kernel,memory,memoryWorker:{wake(){}},principalId:f.ownerId});
 t.after(async()=>{await host.close();memory.close();});
 const config={formatVersion:1,hostId:randomUUID(),contextId:f.contextId,runtimeId:'codex',contractDigest:digest('hook'),codexHome:join(f.directory,'owned-codex'),enabled:true,policyDigest:digest(f.policy)};
 publishPrivate(join(f.directory,'runtime/managed-host.json'),JSON.stringify(config));
 const check=async expected=>{
  const observation=await host.observe({id:randomUUID(),configurationDigest:digest(config),
   event:{hook_event_name:'SessionStart',session_id:randomUUID(),cwd}});
  assert.equal(observation.session.features.find(x=>x.feature==='guidance').observed,true);
  const current=host.guidance(config,{cwd}),sources=f.store.read(f.contextId).controlState.guidanceSources;
  assert.equal(sources[current.source.id].value.definition.locator.path,realpathSync(join(expected,'AGENTS.md')));
  assert.ok(!Object.values(sources).some(s=>s.value.definition.locator.path===realpathSync(join(outer,'AGENTS.md'))));
 };
 await check(project);
 locations.push({kind:'directory',path:middle});
 writeFileSync(registryFile,JSON.stringify(registry));
 await check(middle);
 git(cwd);
 await check(cwd);
 for(const bad of [null,{...registry,formatVersion:2}]){
  writeFileSync(registryFile,JSON.stringify(bad));
  assert.equal(host.guidance(config,{cwd}).scope,false);
 }
});

test('managed recovery can admit a prompt but only a live callback can prepare the return notice',async t=>{
 const f=fixture(t);mkdirSync(join(f.directory,'runtime'));
 const config={formatVersion:1,hostId:randomUUID(),contextId:f.contextId,runtimeId:'codex',contractDigest:digest('hook'),
  codexHome:join(f.directory,'owned-codex'),enabled:true,policyDigest:digest(f.policy)};
 publishPrivate(join(f.directory,'runtime/managed-host.json'),JSON.stringify(config));
 const memory=new SessionMemory(join(f.directory,'memory.sqlite'),f.systemId,
  {},{bindings:createMemoryBindings({kernel:f.kernel,root:f.directory,principalId:f.ownerId})});
 const session=f.session,params={session,expectedFocusRevision:0,idempotencyKey:randomUUID(),action:{kind:'select',purposeKey:'pending',work:f.work}};
 memory.focus(params,f.ownerId);
 assert.equal(f.write('incident.update',{incidentId:f.work.incidentId,incident:{...incident,purpose:'Review the changed client'},evidence:f.evidence}).ok,true);
 const event=(name,x={})=>({id:randomUUID(),configurationDigest:digest(config),event:{hook_event_name:name,cwd:f.directory,session_id:session.sessionId,...x}});
 await enqueueManagedHook(f.directory,event('SessionStart'));
 await enqueueManagedHook(f.directory,event('UserPromptSubmit',{prompt:'Existing input'}));
 const host=new ManagedHost(f.directory,{kernel:f.kernel,memory,memoryWorker:{wake(){}},principalId:f.ownerId});
 t.after(async()=>{await host.close();memory.close();});
 const until=Date.now()+3000;
 while(pendingManagedHooks(f.directory).length&&Date.now()<until)await new Promise(resolve=>setTimeout(resolve,10));
 assert.equal(pendingManagedHooks(f.directory).length,0,JSON.stringify(host.status()));
 assert.equal(memory.read({session}).observedThrough,1);
 assert.equal(memory.notice({session}).state,'changed');
 const live=await host.observe(event('UserPromptSubmit',{prompt:'Next choice',hook_event_id:randomUUID()}));
 const map=JSON.parse(live.hookOutput.hookSpecificOutput.additionalContext.split('\n').at(-1));
 assert.equal(map.notice.state,'changed');
 assert.equal(map.delivery,'producer-event');
 assert.equal(memory.notice({session}).state,'quiet');
 assert.equal(memory.read({session}).observedThrough,2);
});
