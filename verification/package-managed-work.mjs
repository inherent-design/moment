import assert from 'node:assert/strict';
import Ajv from 'ajv';
import {execFileSync} from 'node:child_process';
import {mkdirSync,writeFileSync,readFileSync,realpathSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {Client} from '@modelcontextprotocol/client';
import {StdioClientTransport} from '@modelcontextprotocol/client/stdio';

/** Product modules, contracts, native commands, service and reads resolve from
 * the production-only recipient. This creates no primary enrollment and makes
 * no claim that test-owned hook configuration acquired native Codex trust. */
export async function qualifyPackagedManagedWork({installed,home,bin,recipient,description,contextId,domain,run,environment,journey}){
 const load=path=>import(pathToFileURL(join(installed,path))),{canonical,digest,bytesDigest}=await load('runtime/json.mjs'),{managedDefaultResources,managedDefaultProducerResources}=await load('runtime/managed-work.mjs'),{managedHookContractDigest}=await load('runtime/managed-hooks.mjs');
 const call=async(method,input)=>{const result=await domain.call(method,input);assert.equal(result.ok,true,method+': '+JSON.stringify(result));return result.value;};
 const write=async(method,input)=>call(method,{contextId,expectedRevision:(await call('context.get',{contextId})).revision,idempotencyKey:randomUUID(),...input});
 const root=realpathSync(home),project=join(root,'managed-project'),output=join(project,'generated'),codexHome=join(root,'managed-codex');mkdirSync(output,{recursive:true});mkdirSync(codexHome);
 const selected=journey?await journey({project,output,root,installed}):null;
 const shape={type:'string'},schema={name:'package.managed-producer',version:'1',digest:digest(shape)};await write('schema.publish',{schema,document:shape});const source={systemId:description.systemId,contextId,id:randomUUID()};
 await write('graph.transact',{changes:[{kind:'record.put',record:{kind:'atom',id:source.id,schema,value:'Owned exact-package producer and scoped generated-output loss; retain the useful input and finding.'}},{kind:'assertion.put',assertion:{id:randomUUID(),record:source,evidence:{sources:[],artifactDigests:[],method:'Actual owned recipient setup and declared fixture purpose'}}}]});
 const evidence={sources:[source],artifactDigests:[],method:'Owned package creator and reviewed meaning-only fixture retirement'},profile=(await call('managed.status',{contextId,includeProfiles:true,sections:[],maximumBytes:16384})).profiles.find(row=>row.name===(selected?.profile??'native-command'));assert.ok(profile);
 const limits={residentMembers:64,residentBytes:262144,chunkFiles:16,chunkBytes:1048576,targetChunkMillis:500,maximumMillis:60000,maximumActiveMillis:240000,maximumRssBytes:536870912,maximumStoreBytes:1073741824,recoveryReserveMillis:1000,maximumMetadataBytes:33554432,maximumLogicalBytes:1048576,maximumReadBytes:1048576,maximumWriteBytes:1048576,minimumFreeBytes:managedDefaultResources.minimumAvailableBytes,maximumScratchBytes:1048576,readBytesPerSecond:16777216,writeBytesPerSecond:16777216,cpuMillisPerSecond:500};
 const nativeRetirement={limits,maximumGenerationFiles:2,maximumCalls:8,maximumCampaignMillis:180000},policy={formatVersion:1,id:randomUUID(),revision:1,enabled:true,runtimes:[{runtimeId:'codex',contractDigest:managedHookContractDigest,kinds:['work','helper']}],defaults:{memory:true,guidance:true,preparation:true,production:true,retirement:true},roots:[{path:root,read:true,produce:true,retire:true}],profiles:[profile],resources:managedDefaultResources,nativeProducer:managedDefaultProducerResources,nativeRetirement,privacy:{captureHistory:false,includeSecrets:false},evidence};
 const configured=await write('managed.configure',{policy}),setupFile=join(root,'managed-setup-input.json');writeFileSync(setupFile,canonical({formatVersion:1,id:randomUUID(),hostId:randomUUID(),contextId,codexHome,enabled:true,policyDigest:configured.policyDigest,expectedConfigurationDigest:null,expectedHooksDigest:null,retireHooks:[]})+'\n',{mode:0o600});
 const setup=JSON.parse(run(bin,['managed','setup','--file',setupFile,'--apply','--json'],recipient));assert.equal(setup.ok,true,JSON.stringify(setup));assert.equal(setup.value.state,'configured');assert.match(setup.value.coverage,/native trust/);
 const registration=await write('workspace.register',{expectedRegistryDigest:bytesDigest(readFileSync(join(root,'registry.json'))),project:{id:randomUUID(),label:'Owned managed recipient'},location:project,evidence});
 const incidentId=randomUUID(),incident={purpose:'Keep current findings while retiring generated child output',completionCriteria:['Useful evidence, truthful current availability, and no old environment restoration'],status:'open',continuation:[]};await write('incident.create',{id:incidentId,incident});const target={systemId:description.systemId,contextId,incidentId},work={...target,projectId:registration.checkout.projectId},session={runtimeId:'codex',sessionId:randomUUID()};
 await write('session.attach',{observation:{kind:'explicit-registration',hostId:setup.value.hostId,contractDigest:managedHookContractDigest,eventId:randomUUID(),session,sessionKind:'work',observedAt:new Date().toISOString()}});
 const stream={formatVersion:1,id:randomUUID(),revision:1,work,checkoutId:registration.checkout.id,checkoutGeneration:registration.checkout.generation,profile,sourceBasis:[],outputRoots:[{id:'generated',path:output,namespace:'project-generated'}],retention:{meaningLossAcknowledged:true,minimumGraceMillis:0,reviewAfterMillis:0,maximumRecentRuns:1,maximumRecentBytes:1048576,allowLegacy:false,evidence},resources:managedDefaultResources,nativeProducer:managedDefaultProducerResources,nativeRetirement,consumers:[],enabled:true,evidence};await write('stream.configure',{stream});
 const participationId=randomUUID();await write('participation.claim',{id:participationId,session,work,role:'produce',resources:[{kind:'stream',streamId:stream.id,revision:1}],evidence});
 const {openAttempt}=await load('runtime/producer-intake.mjs');
 const receiptRoot=join(root,'launcher');mkdirSync(receiptRoot,{mode:0o700});
 const invocation={argv:selected?.argv??[realpathSync(process.execPath),'-e',"const f=require('node:fs');f.mkdirSync('generated/transient');for(let i=0;i<3;i++)f.writeFileSync('generated/transient/'+i+'.bin','obsolete');f.writeFileSync('generated/keeper.txt','useful next input');process.stderr.write('Actual package producer complete');"],environment:{},secretsExcluded:true};
 const attempt={id:randomUUID(),project:'moment',profile:profile.name,mode:'managed',observer:'recipient',stream:digest(stream),
  generation:digest(registration.checkout),invocation:digest(invocation),predecessor:null};
 const entry=openAttempt(receiptRoot,attempt);assert.ok(entry.created);
 const producer=await write('stream.begin',{id:attempt.id,streamId:stream.id,session,participationId,sourceBasis:[],invocation,expectedOutputBytes:1024,evidence});
 const linked=entry.route({outcome:'managed',run:producer.id,request:producer.requestDigest});assert.ok(linked.created);

 assert.equal((await call('control.get',{contextId,ref:producer.streamBasis.ref})).value.kind,'stream-version');
 const launch=join(root,'managed-produce.json');writeFileSync(launch,canonical({contextId,id:producer.id})+'\n',{mode:0o600});const executed=JSON.parse(run(bin,['managed','produce','--file',launch,'--json'],recipient));assert.equal(executed.ok,true,JSON.stringify(executed));assert.equal(executed.value.operation.state,'succeeded',JSON.stringify(executed));if(!selected)assert.equal(executed.value.console.stderr.text,'Actual package producer complete');
 const binding=await write('artifact.bind',{id:randomUUID(),runId:producer.id,target,outputId:'generated',evidence}),namespace=binding.value.namespace;
 const inspectionPolicy={formatVersion:1,id:randomUUID(),revision:1,enabled:true,target,namespace,namespaceBinding:{ref:binding.ref,digest:binding.digest},roots:[{id:'transient',path:namespace+'/transient',kind:'generated',guarantee:'meaning',role:'candidate',creator:evidence,terminal:evidence,release:evidence,lossAcknowledged:true,limitations:['Exact fixture bytes and old environment replay are withdrawn only after current semantic/native admission']}],exclusions:[],authority:evidence,findings:evidence,continuation:{summary:'Keep the useful original finding and input',unresolved:[]},effects:['retire','recover'],limits,keepers:[{path:namespace+'/keeper.txt',digest:bytesDigest(readFileSync(join(output,'keeper.txt'))),evidence}]},policyFile=join(root,'managed-index-policy.json'),custodyFile=join(root,'managed-index-custody.json');writeFileSync(policyFile,canonical(inspectionPolicy)+'\n',{mode:0o600});writeFileSync(custodyFile,canonical({formatVersion:1,id:randomUUID(),revision:1,policyDigest:bytesDigest(readFileSync(policyFile)),scope:[target],ownerPid:process.pid,participants:['Owned metadata observer; no data-effect selection'],confirmed:true,unknownWriters:[],exclusions:[],evidence,consumers:{complete:true,readers:[]}})+'\n',{mode:0o600});
 const inspectFile=join(root,'managed-index-request.json');writeFileSync(inspectFile,canonical({formatVersion:6,operation:'inspect',id:randomUUID(),target,policyFile,custodyFile})+'\n',{mode:0o600});const inspected=JSON.parse(run(bin,['captures','cohort-inspect','--file',inspectFile,'--json'],recipient));assert.equal(inspected.ok,true,JSON.stringify(inspected));assert.equal(inspected.value.snapshot.coverage,'complete');assert.equal(inspected.value.snapshot.files,3);
 const artifactIndex={target,binding:{ref:binding.ref,digest:binding.digest},snapshotId:inspected.value.snapshot.id,snapshotDigest:inspected.value.snapshot.snapshotDigest,memberCount:3,scope:'declared-membership'},outputContract={formatVersion:1,runId:producer.id,requestDigest:producer.requestDigest,snapshotDigest:artifactIndex.snapshotDigest,profile,roots:[{id:'transient',role:'staging',requiredBy:[],limitations:['Declared owned terminal fixture output; not a general process-write census']}],tools:selected?.tools??[{name:'Node',version:process.version,digest:digest(process.version)}],details:selected?.details({source})??{kind:'native-command',escapedProcesses:'none'},evidence};
 const sealed=await write('stream.seal',{id:producer.id,streamId:stream.id,operation:executed.value.operation,artifacts:[],artifactIndex,outputContract,outcome:'Actual installed producer and complete native membership',evidence});assert.equal(sealed.outputQualification.nativeMembership,true);await write('participation.release',{id:participationId,session,operations:[sealed.operation],evidence});
 const keeper=readFileSync(join(output,'keeper.txt'));
 assert.ok(linked.finish({exit:0,retired:sealed.operation.childrenRetired,verdict:'pass',receipt:digest(sealed),
  outputs:[{identity:digest([producer.id,'keeper',bytesDigest(keeper)]),bytes:keeper.length,role:'original',readers:[]}]}));
 assert.equal(openAttempt(receiptRoot,attempt).created,false);
 const intake=JSON.parse(run(bin,['housekeeping','intake','--directory',receiptRoot,'--json'],recipient)).value;
 assert.equal(intake.attempts[0].state,'reported');assert.equal(intake.runs,1);assert.equal(intake.outputs[0].held,true);
 const runRef={systemId:description.systemId,contextId,id:producer.id},runStored=await call('control.get',{contextId,ref:runRef}),sourceStored=(await call('graph.query',{contextId,selector:{ids:[source.id],assertionStatus:'asserted'},limit:1})).items[0].record,head={formatVersion:1,work,summary:'Preserve the useful result and next input; exact terminal staging output is obsolete',state:'open',basis:[runStored,sourceStored].map(row=>({key:`ref:${row.ref.systemId}/${row.ref.contextId}/${row.ref.id}`,revision:row.digest})),findings:[],provisional:[],required:[],history:[],pendingOperations:[],nextAction:'Read current availability and use the retained input',evidence,artifactFrontier:[{run:runRef,snapshotDigest:artifactIndex.snapshotDigest,coverage:'declared-roots',roots:[{id:'transient',disposition:'transient',releaseOf:[],reason:'Reviewed terminal fixture output is no longer needed',evidence}],keepers:[{path:'keeper.txt',digest:inspectionPolicy.keepers[0].digest,evidence}],limitations:['Meaning only; no exact old fixture replay or global non-use assertion']}]};
 const published=await write('work.publish',{id:randomUUID(),historyId:randomUUID(),incidentId,expectedIncidentDigest:(await call('incident.get',{contextId,incidentId})).digest,head});
 assert.equal((await call('control.get',{contextId,ref:published.history})).value.previousIncident.ref.id,incidentId);
 let status;const deadline=Date.now()+120000;
 do{status=await call('managed.status',{contextId,work,streamIds:[stream.id],sections:['maintenance'],includeUseIndex:true,maximumBytes:65536});if(process.platform!=='darwin'||status.maintenance.some(row=>row.runId===producer.id&&['complete','held'].includes(row.state)))break;await new Promise(resolve=>setTimeout(resolve,100));}while(Date.now()<deadline);
 assert.equal(status.useIndex.complete,true);assert.equal(status.work.summary,head.summary);assert.equal(status.workApplicability.state,'current');
 if(process.platform==='darwin'){
  const result=status.maintenance.find(row=>row.runId===producer.id);assert.equal(result?.state,'complete',JSON.stringify(status));assert.equal(result.confirmedCompletedGenerations,2);assert.equal(result.confirmedMembers,3);
  for(let i=0;i<3;i++)assert.equal(existsSync(join(output,'transient',i+'.bin')),false);const current=await call('captures.read',{target,cohort:{},maximumBytes:65536});assert.equal(current.cohort.members[0].availability,'intentionally-retired');
 }else assert.equal(status.host.lifecycle.retirement.loaded,false);
 assert.equal(readFileSync(join(output,'keeper.txt'),'utf8'),'useful next input');assert.equal((await call('incident.get',{contextId,incidentId})).value.status,'open');
 const transport=new StdioClientTransport({command:bin,args:['mcp'],cwd:recipient,env:{...environment,MOMENT_HOME:home}}),consumer=new Client({name:'managed-package-consumer',version:'1'});
 try{await consumer.connect(transport);const packet=await consumer.callTool({name:'moment_managed_status',arguments:{contextId,work,streamIds:[stream.id],sections:['maintenance'],includeUseIndex:true,maximumBytes:65536}});assert.equal(packet.structuredContent?.result?.ok,true,JSON.stringify(packet));assert.equal(packet.structuredContent.result.value.work.summary,head.summary);assert.deepEqual(packet.structuredContent.result.value.maintenance,status.maintenance);
  const show=['show',incidentId,'--context',contextId];
  const human=run(bin,show,recipient);
  assert.ok(human.includes(head.nextAction));
  assert.ok(human.includes(published.history.id));
  assert.match(human,/Work head is selected in the incident continuation/);
  const resume=await consumer.callTool({name:'moment_workspace_read',arguments:{target,includeMessages:false,timeline:{question:'resume'}}});
  const answer=resume.structuredContent?.result;
  assert.equal(answer?.ok,true,JSON.stringify(answer?.error));
  assert.equal(answer.value.timeline.entries.find(e=>e.ref.id===published.current.id)?.nextAction,head.nextAction);
  assert.deepEqual(JSON.parse(run(bin,[...show,'--resume','--json'],recipient)),answer);
  const brief=[...show,'--checkout',project,'--brief'];
  const checkBrief=new Ajv().compile(JSON.parse(run(bin,['show','--brief','--schema'],recipient)));
  const readBrief=(...args)=>{
   const raw=run(bin,[...brief,...args,'--json'],recipient);
   const value=JSON.parse(raw);
   assert.ok(checkBrief(value),JSON.stringify(checkBrief.errors));
   assert.ok(Buffer.byteLength(raw)<=2048);
   return value;
  };
  const currentBrief=readBrief();
  assert.equal(currentBrief.selection.source.id,published.current.id);
  assert.equal(currentBrief.display.recordedAction,head.nextAction);
  assert.equal(currentBrief.asOf,answer.value.context.revision);
  assert.ok(run(bin,brief,recipient).includes(head.nextAction));
  const preview=[...show,'--checkout',project,'--position'];
  const position=run(bin,preview,recipient);
  assert.ok(position.includes(published.current.id));
  const pin=position.match(/<!-- (sha256:[0-9a-f]{64}) -->/)[1];
  assert.match(run(bin,[...preview,'--save-position',pin],recipient),/^Saved /);
  assert.match(run(bin,[...preview,'--save-position',pin],recipient),/^Already saved /);
  assert.ok(run(bin,[...show,'--checkout',project,'--snapshot'],recipient).includes(head.nextAction));
  const originalHead=await call('control.get',{contextId,ref:published.current});
  const originalIncident=await call('incident.get',{contextId,incidentId});
  await write('incident.update',{incidentId,incident:{...originalIncident.value,purpose:'Review the corrected producer conclusion'},evidence});
  const corrected=await consumer.callTool({name:'moment_workspace_read',arguments:{target,includeMessages:false,timeline:{question:'resume'}}});
  assert.equal(corrected.structuredContent?.result?.ok,true,JSON.stringify(corrected));
  assert.match(corrected.structuredContent.result.value.timeline.guidance,/Incident was recorded again after this work head/);
  const changedBrief=readBrief('--ref',published.current.id);
  assert.equal(changedBrief.display.recordedAction,undefined);
  assert.match(changedBrief.notes.join(' '),/different revisions/);
  assert.ok(!run(bin,brief,recipient).includes(head.nextAction));
  assert.notEqual(run(bin,preview,recipient),position);
  assert.match(run(bin,show,recipient),/Incident was recorded again after this work head/);
  assert.deepEqual(await call('control.get',{contextId,ref:published.current}),originalHead);
  const ordinary=randomUUID();
  await write('incident.create',{id:ordinary,incident:{...incident,purpose:'Keep the independent correction',continuation:[source]}});
  const ordinaryArgs=['show',ordinary,'--context',contextId,'--checkout',project,'--brief'];
  const choice=JSON.parse(run(bin,[...ordinaryArgs,'--json'],recipient));
  assert.equal(choice.selection.kind,'choices');assert.deepEqual(choice.selection.ids,[source.id]);
  const selectedText=JSON.parse(run(bin,[...ordinaryArgs,'--ref',source.id,'--json'],recipient));
  assert.ok(checkBrief(selectedText),JSON.stringify(checkBrief.errors));
  assert.equal(selectedText.display.quote,sourceStored.value.value);
  assert.equal(selectedText.display.recordedAction,undefined);
  const ordinaryRead=await consumer.callTool({name:'moment_workspace_read',arguments:{target:{...work,incidentId:ordinary},detailRefs:[source],includeMessages:false}});
  assert.equal(ordinaryRead.structuredContent.result.value.records[0].record.digest,selectedText.selection.source.digest);
  const editorSchema=JSON.parse(run(bin,['matrix','schema'],recipient));
  assert.equal(editorSchema.properties.kind.const,'moment.matrix/1');
  assert.match(editorSchema.properties.cells.items.properties.needs.description,/prerequisites/);
  const matrixShape={type:'object'},matrixSchema={name:'package.matrix',version:'1',digest:digest(matrixShape)};
  await write('schema.publish',{schema:matrixSchema,document:matrixShape});
  const id=randomUUID(),snapshot={kind:'moment.matrix/1',target,parent:null,cells:[{
   id:'producer',claim:'Verify launcher',axes:{area:'intake'},phase:'implemented',integration:'partial',
   join:'Isolated recipient',lane:'active',needs:[],related:[]}]};
  await write('graph.transact',{changes:[{kind:'record.put',record:{kind:'atom',id,schema:matrixSchema,value:snapshot}}]});
  const ref={systemId:target.systemId,contextId,id};
  const response=await consumer.callTool({name:'moment_workspace_read',arguments:{target,detailRefs:[ref],includeMessages:false}});
  const {recordedMatrix,matrixView}=await load('runtime/matrix.mjs');
  const value=recordedMatrix(response.structuredContent.result.value,target,id,digest(snapshot));
  assert.deepEqual(value,snapshot);
  const read=['matrix','show','--incident',incidentId,'--context',contextId,'--record',id,'--digest',digest(value),'area=intake','--json'];
  const view=JSON.parse(run(bin,read,recipient));
  assert.deepEqual(view,matrixView(snapshot));assert.equal(view.cells[0].complete,false);
  const complete={...value,cells:[{...value.cells[0],phase:'qualified',integration:'verified',accepted:'Recipient only',proof:digest(evidence)}]};
  const file=join(root,'matrix-complete.json'),retiredFile=join(root,'matrix-retired.json');
  writeFileSync(file,JSON.stringify(complete),{flag:'wx'});
  const wider={...complete,parent:digest(complete),cells:[{...complete.cells[0],claim:'Verify installed production behavior'}]};
  const widerFile=join(root,'matrix-expanded.json');
  writeFileSync(widerFile,JSON.stringify(wider),{flag:'wx'});
  const review=['matrix','review','--file',widerFile,'--against',file,'--around','producer'];
  const reviewed=JSON.parse(run(bin,[...review,'--json'],recipient));
  const checkReview=new Ajv().compile(JSON.parse(run(bin,['matrix','schema','review'],recipient)));
  assert.ok(checkReview(reviewed),JSON.stringify(checkReview.errors));
  assert.equal(reviewed.comparison.relation,'direct-parent');
  assert.equal(reviewed.cells[0].recordedComplete,true);
  assert.equal(reviewed.cells[0].reuse,'retained');
  assert.deepEqual(reviewed.cells[0].recheck.fields,['claim']);
  assert.equal(reviewed.support,'unassessed');
  assert.match(run(bin,review,recipient),/same evidence/);
  assert.deepEqual(JSON.parse(readFileSync(widerFile)),wider);
  const retired=JSON.parse(run(bin,['matrix','retire','--file',file,'--digest',digest(complete),'--cell','producer','--reason','Review closed'],recipient));
  assert.equal(retired.cells[0].snapshot,digest(complete));
  writeFileSync(retiredFile,JSON.stringify(retired),{flag:'wx'});
  const restored=JSON.parse(run(bin,['matrix','restore','--file',retiredFile,'--digest',digest(retired),'--cell','producer','--original',file],recipient));
  assert.deepEqual(restored.cells,complete.cells);
  assert.deepEqual(JSON.parse(readFileSync(file)),complete);
 }finally{await consumer.close();await transport.close();}

 // Drive the shipped callback directly. No native trust change, account,
 // submitted prompt, or inference is needed to exercise a scoped return.
 const returning={runtimeId:'codex',sessionId:randomUUID()};
 const start=()=>JSON.parse(execFileSync(process.execPath,[join(installed,'runtime/managed-hook.mjs')],{
  cwd:project,env:{...environment,CODEX_HOME:codexHome},encoding:'utf8',timeout:15000,
  input:JSON.stringify({hook_event_name:'SessionStart',hook_event_id:randomUUID(),session_id:returning.sessionId,cwd:project})
 }));
 const excluded=['internal','test','private','unknown'].includes(environment.MOMENT_SESSION_KIND);
 const first=start();
 if(excluded)assert.deepEqual(first,{});
 else{
 assert.equal(first.hookSpecificOutput?.hookEventName,'SessionStart',JSON.stringify(first));
 assert.doesNotMatch(first.hookSpecificOutput.additionalContext,/workspace\.attach/);
 const memory=await call('memory.read',{session:returning,includeWorkingSets:true,maximumBytes:16384});
 assert.equal(memory.subscription.enabled,true);
 await call('memory.focus',{session:returning,expectedFocusRevision:memory.focus.revision,idempotencyKey:randomUUID(),
  action:{kind:'select',purposeKey:'package-return',returnPoint:'Review the corrected handoff.'}});
 const next=start().hookSpecificOutput;
 assert.equal(next?.hookEventName,'SessionStart');
 assert.match(next.additionalContext,/workspace\.attach then workspace\.read/);
 assert.match(next.additionalContext,/Review the corrected handoff\./);
 assert.ok(Buffer.byteLength(next.additionalContext)<=4096);
 await call('memory.configure',{session:returning,expectedRevision:memory.subscription.revision,idempotencyKey:randomUUID(),enabled:false});
 assert.deepEqual(start(),{});
 const after=await call('memory.read',{session:returning,maximumBytes:16384});
 assert.equal(after.observedThrough,0);
 assert.equal(after.subscription.enabled,false);
 }
 return {state:process.platform==='darwin'?'automatic-native-retirement-and-current-readback-qualified':'metadata-qualified-native-effect-profile-unavailable',profile:profile.name,files:3,residentMembers:64,maximumGenerationFiles:2,publication:published.current,observed:status.maintenance,consumer:'Installed MCP, maintenance, corrected brief, ordinary record, changed claim, both offline schemas, and '+(excluded?'excluded hook':'SessionStart return and opt-out'),limits:['Owned publisher/foreground native port; no primary Codex hook trust, ordinaryA3, escaped-child or remote-provider coverage claimed',...(selected?.limitations??[])]};
}
