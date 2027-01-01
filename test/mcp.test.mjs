import { test } from 'node:test';
import {selectionData,pin as recordPin} from './selection-fixture.mjs';
import {assessmentFixture} from './assessment-fixture.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync, statSync, writeFileSync, mkdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import Ajv2020 from 'ajv/dist/2020.js';
import {documentedSchema} from '../runtime/documented-schema.mjs';
import { bindingMap, exposedOperations, catalogIdentity, catalog } from '../runtime/bindings.mjs';
import { createClient } from '../runtime/client.mjs';
import { digest, bytesDigest, DomainError } from '../runtime/json.mjs';
import {installGuidance} from '../runtime/guidance-commands.mjs';
import { installVerifier } from '../runtime/providers/bytes-runtime.mjs';
import { recommendedLimits } from '../runtime/providers/bytes-definition.mjs';
import { createService } from '../runtime/service.mjs';
import { createManaged } from '../runtime/managed.mjs';
import { managedMethods } from '../runtime/operations.mjs';
import { promptSchema } from '../runtime/builtins.mjs';
import {managedDefaultResources,managedDefaultProducerResources} from '../runtime/managed-work.mjs';
import { SessionMemory } from '../runtime/session-memory.mjs';
import {publishCapture} from '../runtime/captures.mjs';
import { issueCredential } from '../runtime/credentials.mjs';
import { start, stop, cli } from './daemon-fixture.mjs';
import { limits, incident } from './helpers.mjs';

function cliResult(root,operation,input) {
  const reply=spawnSync(process.execPath,[cli.pathname,'call',operation,'--file','-'],{env:{...process.env,MOMENT_HOME:root},input:JSON.stringify(input),encoding:'utf8',timeout:15000,maxBuffer:2097152});
  assert.equal(reply.stderr,'');const wire=JSON.parse(reply.stdout);
  // The raw operator CLI retains the JSON-RPC envelope. Compare its explicit
  // pre-dispatch refusal to the typed clients' domain projection.
  if(wire.error){assert.ok([-32601,-32602].includes(wire.error.code));assert.equal(reply.status,1);return {ok:false,error:{code:'INVALID_ARGUMENT',message:wire.error.message,retry:'never',details:null}};}
  const result=wire.result;
  assert.equal(reply.status,result.ok?0:1);return result;
}

async function connect(t,root,version='2025-11-25',profile='continuity',credentialFile) {
  const versions=[];
  class VersionTransport extends StdioClientTransport {
    async send(message) {
      if(message.method==='initialize') {message={...message,params:{...message.params,protocolVersion:version}};versions.push(message.params.protocolVersion);}
      if(message.params?._meta?.['io.modelcontextprotocol/protocolVersion']) versions.push(message.params._meta['io.modelcontextprotocol/protocolVersion']);
      return super.send(message);
    }
  }
  const transport=new VersionTransport({command:process.execPath,args:[cli.pathname,'mcp','--profile',profile],env:{...process.env,MOMENT_HOME:root,...(credentialFile?{MOMENT_CREDENTIAL_FILE:credentialFile}:{})},stderr:'pipe',maxBufferSize:1048576});
  let diagnostics='';transport.stderr.on('data',bytes=>{diagnostics=(diagnostics+bytes).slice(-8192);});
  const client=new Client({name:'moment-conformance',version:'1'},{...(version==='2026-07-28'?{versionNegotiation:{mode:{pin:version}}}:{})});
  t.after(()=>client.close());
  await client.connect(transport);
  return {client,transport,versions,diagnostics:()=>diagnostics};
}

test('SDK negotiates legacy and modern revisions and discovers the exact offline profile without initializing state',async t=>{
  const parent=mkdtempSync(join(tmpdir(),'moment-mcp-offline-'));t.after(()=>rmSync(parent,{recursive:true,force:true}));
  for(const version of ['2025-06-18','2025-11-25','2026-07-28']) {
    const root=join(parent,version),f=await connect(t,root,version);
    assert.equal(f.client.getInstructions(),catalog.instructions);
    const listing=await f.client.listTools();
    const descriptions=listing.tools.map(tool=>tool.description).join('\n');
    const describe=name=>listing.tools.find(tool=>tool.name===name).description;
    assert.match(describe('moment_memory_focus'),/work:null.*guidance:\[\]/);
    assert.match(describe('moment_memory_read'),/compareWork/);
    assert.match(describe('moment_memory_recovery_read'),/stalled automatic memory/);
    assert.match(describe('moment_workspace_read'),/continuation membership/);
    assert.match(describe('moment_managed_status'),/work as an object/);
    assert.match(f.client.getInstructions(),/moment matrix review/);
    // The qualified Codex client advertises only the first 250 characters
    // of the first line for a deferred server, before tool discovery.
    const [cue]=f.client.getInstructions().split('\n');
    assert.ok([...cue].length<=250);
    assert.match(cue,/location.*browse:\{query:.*without browse/);
    assert.match(f.client.getInstructions(),/matrix intake/);
    assert.match(describe('moment_bindings_discover'),/--schema/);
    assert.match(describe('moment_workspace_attach'),/browse:\{\}/);
    assert.match(cue,/handoff or pause.*workspace\.attach then workspace\.read/);
    assert.match(cue,/earlier read can be stale/);
    assert.match(cue,/Skip this lookup when current evidence is already supplied/);
    const status=listing.tools.find(tool=>tool.name==='moment_managed_status');
    const work=status.inputSchema.properties.work;
    const shape=status.inputSchema.$defs[work.$ref.split('/').at(-1)];
    assert.equal(shape.type,'object');
    assert.deepEqual([...shape.required].sort(),['contextId','incidentId','systemId']);
    assert.match(describe('moment_guidance_read'),/historical/);
    assert.match(describe('moment_workspace_read'),/resume entry marked disputed/);
    assert.match(describe('moment_workspace_read'),/returnPoint.state/);
    assert.match(describe('moment_matrix_assess'),/selection.digest/);
    assert.match(f.client.getInstructions(),/Discussion, investigation, writing an intent and implementation/);
    assert.match(f.client.getInstructions(),/OUTCOME_UNKNOWN/);
    t.diagnostic(JSON.stringify({version,tools:listing.tools.length,instructionBytes:Buffer.byteLength(f.client.getInstructions()),
      descriptionBytes:Buffer.byteLength(descriptions),listingBytes:Buffer.byteLength(JSON.stringify(listing))}));
    assert.deepEqual(listing.tools.map(tool=>tool.name).sort(),exposedOperations().map(id=>bindingMap.get(id).mcpName).sort());
    for(const name of ['moment_incident_create','moment_housekeeping_acquire','moment_housekeeping_release']){
      const {annotations}=listing.tools.find(tool=>tool.name===name);
      assert.equal(annotations.readOnlyHint,false,name);
      assert.equal(annotations.destructiveHint,true,name);
      assert.equal(annotations.idempotentHint,true,name);
    }
    for(const tool of listing.tools) {
      const binding=[...bindingMap.values()].find(b=>b.mcpName===tool.name);
      assert.deepEqual(tool.inputSchema,binding.inputSchema.document);
      assert.deepEqual(tool.outputSchema,binding.envelopeSchema);
      assert.equal(tool._meta['moment/catalog'],catalogIdentity.digest);
      assert.equal(tool.description,[binding.summary,...binding.preconditions].join(' '));
    }
    assert.ok(f.versions.includes(version),JSON.stringify(f.versions));
    const result=await f.client.callTool({name:'moment_bindings_discover',arguments:{operationId:'workspace.read'}});
    assert.equal(result.isError,false);assert.equal(result.structuredContent.result.ok,true);
    assert.equal(result._meta['moment/protocolVersion'],version);
    assert.equal(result._meta['moment/readPreparationMs'],undefined);
    assert.deepEqual(JSON.parse(result.content[0].text),result.structuredContent);
    assert.equal(existsSync(root),false);
    await f.client.close();assert.equal(f.diagnostics(),'');
  }
});

test('historical initial states share evidence and retry semantics across actual MCP, native and CLI surfaces',async t=>{
  const root=mkdtempSync(join(tmpdir(),'moment-mcp-history-')),child=await start(root);
  t.after(async()=>{await stop(child);rmSync(root,{recursive:true,force:true});});
  const {client}=await connect(t,root),native=createClient(root),contextId=randomUUID(),id=randomUUID();
  const invoke=async(operation,input)=>client.callTool({name:bindingMap.get(operation).mcpName,arguments:input});
  assert.equal((await native.call('context.create',{id:contextId,label:'Historical intake',bootstrapProfile:'owner-local',idempotencyKey:'bootstrap',limits})).ok,true);
  const document={type:'string'},sourceSchema={name:'test.historical-intent',version:'1',digest:digest(document)};
  assert.equal((await native.call('schema.publish',{contextId,expectedRevision:1,idempotencyKey:'source-schema',schema:sourceSchema,document})).ok,true);
  const sourceRef={systemId:(await native.call('system.describe',{protocolVersion:'0.1'})).value.systemId,contextId,id:randomUUID()};
  assert.equal((await native.call('graph.transact',{contextId,expectedRevision:2,idempotencyKey:'source',changes:[{kind:'record.put',record:{kind:'atom',id:sourceRef.id,schema:sourceSchema,value:'Fixture original intent reports completed prior work.'}}]})).ok,true);
  const evidence={sources:[sourceRef],artifactDigests:[],method:'Retain the admitted historical source without replaying work'};
  const input={contextId,expectedRevision:3,idempotencyKey:'historical-completion',id,incident:{...incident,status:'completed'},evidence};
  const saved=await invoke('incident.create',input);assert.equal(saved.structuredContent.result.ok,true,JSON.stringify(saved));
  assert.deepEqual(saved.structuredContent.result.value.evidence,evidence);
  assert.deepEqual(saved.structuredContent.result,await native.call('incident.create',input));
  assert.deepEqual(saved.structuredContent.result,cliResult(root,'incident.create',input));
  const packet=await invoke('workspace.read',{target:{systemId:sourceRef.systemId,contextId,incidentId:id}});
  assert.equal(packet.structuredContent.result.value.incident.value.status,'completed');
  assert.deepEqual(packet.structuredContent.result.value.incident.evidence,evidence);
  assert.equal((await native.call('incident.list',{contextId,statuses:['open','resting'],limit:10})).value.items.length,0);
  const invalid={...input,expectedRevision:4,id:randomUUID(),idempotencyKey:'missing-history-evidence'};delete invalid.evidence;
  const refused=await invoke('incident.create',invalid);
  assert.equal(refused.structuredContent?.result.error.code,'INVALID_ARGUMENT');
  assert.deepEqual(refused.structuredContent.result,await native.call('incident.create',invalid));
  assert.deepEqual(refused.structuredContent.result,cliResult(root,'incident.create',invalid));
});

test('actual SDK bridge shares admitted kernel results and preserves its service after bridge exit',async t=>{
  const root=mkdtempSync(join(tmpdir(),'moment-mcp-live-')),child=await start(root);
  t.after(async()=>{await stop(child);rmSync(root,{recursive:true,force:true});});
  const {client}=await connect(t,root),native=createClient(root),contextId=randomUUID(),id=randomUUID();
  const invoke=async(operation,input)=>client.callTool({name:bindingMap.get(operation).mcpName,arguments:input});
  const input={id:contextId,label:'MCP context',bootstrapProfile:'owner-local',idempotencyKey:'bootstrap',limits};
  const created=await invoke('context.create',input);
  assert.equal(created.structuredContent.result.ok,true,JSON.stringify(created));
  assert.deepEqual(created.structuredContent.result,await native.call('context.create',input));
  const mutation={contextId,expectedRevision:1,idempotencyKey:'save',id,incident};
  const saved=await invoke('incident.create',mutation);assert.equal(saved.structuredContent.result.ok,true);
  assert.deepEqual(saved.structuredContent.result,await native.call('incident.create',mutation));
  const completion={contextId,expectedRevision:2,idempotencyKey:'completion-without-sources',incidentId:id,incident:{...incident,status:'completed'},evidence:{sources:[],method:'Private diagnostic fixture',artifactDigests:[]}};
  const missingEvidence=await invoke('incident.update',completion);
  assert.equal(missingEvidence.isError,true);
  assert.equal(missingEvidence.structuredContent.result.error.details.reason,'IncidentCompletionMissing');
  assert.equal(missingEvidence.structuredContent.result.error.details.path,'/evidence/sources');
  assert.match(missingEvidence.structuredContent.result.error.message,/evidence\.sources/);
  assert.deepEqual(missingEvidence.structuredContent.result,await native.call('incident.update',completion));
  assert.deepEqual(missingEvidence.structuredContent.result,cliResult(root,'incident.update',completion));
  const find={contextId,browse:{query:id,limit:1}};
  const schema=(op,side)=>new Ajv2020({strict:true}).compile(documentedSchema(op,side));
  const attachResult=schema('workspace.attach','output');
  const unscoped=await invoke('workspace.attach',{browse:find.browse});
  assert.ok(attachResult(unscoped.structuredContent.result.value));
  assert.equal(unscoped.structuredContent.result.value.reason,'no_context');
  assert.ok(schema('workspace.attach','input')(find));
  const discovery=await invoke('workspace.attach',find);
  assert.deepEqual(discovery.structuredContent.result,await native.call('workspace.attach',find));
  const choices=discovery.structuredContent.result.value;
  assert.ok(attachResult(choices));
  assert.ok(!('attachment' in choices));
  const search={contextId,view:'workspace',browse:{query:id},limit:1};
  assert.ok(schema('incident.list','input')(search));
  assert.ok(schema('incident.list','output')(choices.page));
  const op=(await connect(t,root,'2025-11-25','operator')).client;
  const list=limit=>op.callTool({name:bindingMap.get('incident.list').mcpName,arguments:{...search,limit}});
  const listPage=await list(1);
  assert.deepEqual(listPage.structuredContent.result.value,choices.page);
  const tooManyRows=await list(21);
  assert.equal(tooManyRows.structuredContent.result.error.code,'INVALID_ARGUMENT');
  assert.equal(choices.kind,'workspace');assert.equal(choices.page.items[0].ref.id,id);
  assert.equal(choices.page.items[0].status,'open');
  const attachment=await invoke('workspace.attach',{contextId,incidentId:id});
  assert.ok(attachResult(attachment.structuredContent.result.value));
  assert.equal(attachment.structuredContent.result.value.attachment.incidentId,id);
  const description=await native.call('system.describe',{protocolVersion:'0.1'});
  const packet=await invoke('workspace.read',{target:{systemId:description.value.systemId,contextId,incidentId:id}});
  const validPacket=schema('workspace.read','output');
  assert.ok(validPacket(packet.structuredContent.result.value));
  assert.ok(!validPacket(packet.structuredContent));
  assert.ok(!validPacket({...packet.structuredContent.result.value,$schema:'./extra.json'}));
  assert.equal(packet.structuredContent.result.value.incident.value.purpose,incident.purpose);
  const staleInput={...mutation,id:randomUUID(),idempotencyKey:'stale'},stale=await invoke('incident.create',staleInput);
  assert.equal(stale.isError,true);assert.equal(stale.structuredContent.result.error.code,'REVISION_CONFLICT');
  assert.deepEqual(stale.structuredContent.result,cliResult(root,'incident.create',staleInput));
  const invalid=await invoke('incident.create',{...mutation,unexpected:true});
  assert.equal(invalid.isError,true);assert.equal(invalid.structuredContent?.result.error.code,'INVALID_ARGUMENT',JSON.stringify(invalid));
  assert.deepEqual(invalid.structuredContent.result,await native.call('incident.create',{...mutation,unexpected:true}));
  assert.deepEqual(invalid.structuredContent.result,cliResult(root,'incident.create',{...mutation,unexpected:true}));
  const tooMany={contextId,expectedRevision:2,idempotencyKey:'too-many-changes',changes:Array.from({length:20001},()=>({}))};
  const refused=await invoke('graph.transact',tooMany);
  assert.deepEqual(refused.structuredContent?.result,await native.call('graph.transact',tooMany));
  assert.deepEqual(refused.structuredContent.result,cliResult(root,'graph.transact',tooMany));
  assert.equal(refused.structuredContent.result.error.code,'INVALID_ARGUMENT');
  await client.close();
  assert.equal((await native.call('context.get',{contextId})).value.revision,2);
});

test('strict framing refuses duplicates, malformed UTF-8, oversized and incomplete input before SDK decode',async t=>{
  const parent=mkdtempSync(join(tmpdir(),'moment-mcp-frame-'));t.after(()=>rmSync(parent,{recursive:true,force:true}));
  for(const bytes of [Buffer.from('{"jsonrpc":"2.0","id":1,"id":2,"method":"ping"}\n'),Buffer.from('{"a":1,"\\u0061":2}\n'),Buffer.from([123,34,120,34,58,34,255,34,125,10]),Buffer.alloc(1048578,32),Buffer.from('{')]) {
    const root=join(parent,randomUUID()),child=spawn(process.execPath,[cli.pathname,'mcp'],{env:{...process.env,MOMENT_HOME:root},stdio:['pipe','pipe','pipe']});
    let stdout='',stderr='';child.stdout.on('data',bytes=>stdout+=bytes);child.stderr.on('data',bytes=>stderr+=bytes);
    const exit=once(child,'exit');child.stdin.on('error',()=>{});child.stdin.end(bytes);
    const timer=setTimeout(()=>child.kill('SIGKILL'),5000);const [code]=await exit;clearTimeout(timer);
    assert.equal(code,1,stderr);assert.equal(stdout,'');assert.match(stderr,/framing/);assert.equal(existsSync(root),false);
  }
});

test('oversized admitted MCP results retain a private exact request for receipt reconciliation',async t=>{
  const root=mkdtempSync(join(tmpdir(),'moment-mcp-retry-')),child=await start(root);
  t.after(async()=>{await stop(child);rmSync(root,{recursive:true,force:true});});
  const {client}=await connect(t,root,'2025-06-18','operator'),native=createClient(root),contextId=randomUUID();
  assert.equal((await native.call('context.create',{id:contextId,label:'Bounded MCP result',bootstrapProfile:'owner-local',idempotencyKey:'bootstrap',limits})).ok,true);
  const document={type:'string',$comment:'x'.repeat(600000)},schema={name:'fixture.mcp-large',version:'1',digest:digest(document)};
  const input={contextId,expectedRevision:1,idempotencyKey:'large-result',schema,document};
  const response=await client.callTool({name:'moment_schema_publish',arguments:input});
  assert.equal(response.isError,true);const result=response.structuredContent.result;
  assert.equal(result.error.code,'OUTCOME_UNKNOWN',JSON.stringify(response));
  assert.ok(Buffer.byteLength(JSON.stringify(response))<1048576);
  const retained=JSON.parse(readFileSync(result.error.details.requestFile,'utf8'));
  assert.equal(statSync(result.error.details.requestFile).mode&0o077,0);
  assert.deepEqual(retained.params,input);assert.equal(retained.method,'schema.publish');assert.equal(Object.hasOwn(retained,'token'),false);
  assert.equal((await native.call('context.get',{contextId})).value.revision,2);
  const retry=await native.call(retained.method,retained.params);assert.equal(retry.ok,true);
  assert.deepEqual(retry.value.value.document,document);
  assert.equal((await native.call('context.get',{contextId})).value.revision,2);
});

test('the first actual MCP domain call starts a shared service that survives both bridge connections',async t=>{
  const parent=mkdtempSync(join(tmpdir(),'moment-mm-')),root=join(parent,'s'),service=createService({root});
  t.after(async()=>{
    let state=await service.inspect();
    if(state.state==='ready') await service.stop(state.instanceId);
    for(let n=0;n<100;n++) {state=await service.inspect();if(state.state==='stopped') break;await new Promise(resolve=>setTimeout(resolve,20));}
    assert.equal(state.state,'stopped','Preserve test state if retirement cannot be proven');rmSync(parent,{recursive:true,force:true});
  });
  const peers=await Promise.all(Array.from({length:3},()=>connect(t,root))),first=peers[0],contextId=randomUUID();
  assert.equal(existsSync(root),false);
  const results=await Promise.all(peers.map(peer=>peer.client.callTool({name:'moment_context_create',arguments:{id:contextId,label:'On-demand MCP',bootstrapProfile:'owner-local',idempotencyKey:'bootstrap',limits}})));
  for(const created of results) {
    assert.equal(created.structuredContent.result.ok,true,JSON.stringify({response:created,serviceLog:existsSync(join(root,'runtime/service.log'))?readFileSync(join(root,'runtime/service.log'),'utf8'):'absent'}));
    assert.deepEqual(created.structuredContent.result,results[0].structuredContent.result);
  }
  const instance=(await service.inspect()).instanceId;
  await Promise.all(peers.map(peer=>peer.client.close()));assert.equal((await service.inspect()).instanceId,instance);
  const second=await connect(t,root);
  const attached=await second.client.callTool({name:'moment_workspace_attach',arguments:{contextId}});
  assert.equal(attached.structuredContent.result.value.attachment.contextId,contextId);
  assert.equal((await service.inspect()).instanceId,instance);
  await second.client.close();assert.equal((await service.inspect()).state,'ready');
});

test('MCP distinguishes a successful failed-execution read from a fault and preserves real late completion after cancellation',async t=>{
  const root=mkdtempSync(join(tmpdir(),'moment-mx-')),child=await start(root,{entrypoint:new URL('./held-provider.mjs',import.meta.url)});
  t.after(async()=>{if(child.exitCode===null && child.signalCode===null) await stop(child,'SIGKILL');rmSync(root,{recursive:true,force:true});});
  const {client}=await connect(t,root,'2025-06-18','operator'),native=createClient(root),contextId=randomUUID(),incidentId=randomUUID();
  const envelope={...recommendedLimits('USD'),cpuMillis:100000,outputBytes:100000};
  const call=async(method,input)=>{const result=await native.call(method,input);assert.equal(result.ok,true,JSON.stringify(result));return result.value;};
  const mutate=async(method,input)=>call(method,{contextId,expectedRevision:(await call('context.get',{contextId})).revision,idempotencyKey:randomUUID(),...input});
  await call('context.create',{id:contextId,label:'Actual MCP outcome',bootstrapProfile:'owner-local',idempotencyKey:'create',limits:envelope});
  await mutate('incident.create',{id:incidentId,incident});const registration=await installVerifier(root,contextId),executionId=randomUUID();
  const bytes=Buffer.from('Real completion precedes its delayed delivery');
  await mutate('execution.request',{execution:{id:executionId,incidentId,capability:registration.capability,grant:registration.grant,input:{contentBase64:bytes.toString('base64'),expectedDigest:bytesDigest(bytes)},limits:registration.limits}});
  const until=Date.now()+5000;
  while(!existsSync(join(root,'before-finish.json'))) {assert.equal(child.exitCode,null);assert.ok(Date.now()<until,'Actual worker did not reach the owned delivery barrier');await new Promise(resolve=>setTimeout(resolve,20));}
  const cancellation={contextId,expectedRevision:(await call('context.get',{contextId})).revision,idempotencyKey:'explicit-cancel',executionId,reason:'Cancel races with a real retained result'};
  const cancelled=await client.callTool({name:'moment_execution_cancel',arguments:cancellation});assert.equal(cancelled.isError,false,JSON.stringify(cancelled));
  assert.deepEqual(cancelled.structuredContent.result,await native.call('execution.cancel',cancellation));
  writeFileSync(join(root,'release-finish'),'release',{mode:0o600});
  async function terminal(id) {
    const until=Date.now()+5000;
    do {const value=await call('execution.get',{contextId,executionId:id});if(['succeeded','failed'].includes(value.state)) return value;await new Promise(resolve=>setTimeout(resolve,20));}while(Date.now()<until);
    assert.fail('Retained execution did not reach its observed outcome');
  }
  const observed=await terminal(executionId);assert.equal(observed.state,'succeeded');assert.equal(observed.outcome.output.observedDigest,bytesDigest(bytes));
  // Retire the first test-only barrier marker; the retained release lets the
  // next real report return immediately. Provider receipts remain untouched.
  rmSync(join(root,'before-finish.json'));
  const failedId=randomUUID();
  await mutate('execution.request',{execution:{id:failedId,incidentId,capability:registration.capability,grant:registration.grant,input:{contentBase64:bytes.toString('base64'),expectedDigest:'sha256:'+'0'.repeat(64)},limits:registration.limits}});
  const failed=await terminal(failedId);
  assert.equal(failed.state,'failed');
  const read=await client.callTool({name:'moment_execution_get',arguments:{contextId,executionId:failedId}});
  assert.equal(read.isError,false,JSON.stringify(read));assert.equal(read.structuredContent.result.ok,true);assert.equal(read.structuredContent.result.value.state,'failed');
});

test('every continuity tool executes a connected admitted workflow with native-equivalent outcomes',async t=>{
  const root=mkdtempSync(join(tmpdir(),'moment-ma-')),child=await start(root);
  t.after(async()=>{await stop(child);rmSync(root,{recursive:true,force:true});});
  const {client}=await connect(t,root),native=createClient(root),managed=createManaged({root}),seen=new Set();
  const equivalent=async(operation,input)=>{
    const mcp=await client.callTool({name:bindingMap.get(operation).mcpName,arguments:input}),result=mcp.structuredContent?.result;
    assert.equal(result?.ok,true,JSON.stringify(mcp));assert.equal(mcp.isError,false);assert.deepEqual(JSON.parse(mcp.content[0].text),mcp.structuredContent);
    const other=await (managedMethods.includes(operation)?managed:native).call(operation,input);
    if(operation==='events.read') {
      assert.equal(typeof result.value.nextCursor,'string');assert.equal(typeof other.value.nextCursor,'string');
      const {nextCursor:a,...first}=result.value,{nextCursor:b,...second}=other.value;assert.deepEqual(first,second);
    } else if(['memory.configure','memory.focus','housekeeping.record'].includes(operation)) {const {replayed:a,...first}=result.value,{replayed:b,...second}=other.value;assert.equal(a,false);assert.equal(b,true);assert.deepEqual(first,second);}
    else assert.deepEqual(result,other);
    if(!managedMethods.includes(operation)) {
      const cli=cliResult(root,operation,input);
      if(operation==='events.read') {
        const {nextCursor:a,...first}=result.value,{nextCursor:b,...second}=cli.value;assert.equal(typeof b,'string');assert.deepEqual(first,second);
      } else if(['memory.configure','memory.focus'].includes(operation)) {const {replayed:a,...first}=result.value,{replayed:b,...second}=cli.value;assert.equal(b,true);assert.deepEqual(first,second);}
      else assert.deepEqual(result,cli);
    }
    seen.add(operation);return result.value;
  };
  const contextId=randomUUID(),incidentId=randomUUID(),system=(await native.call('system.describe',{protocolVersion:'0.1'})).value;
  const ref=id=>({systemId:system.systemId,contextId,id}),context=async()=>{const result=await native.call('context.get',{contextId});assert.equal(result.ok,true);return result.value;};
  const write=async(operation,input)=>equivalent(operation,{contextId,expectedRevision:(await context()).revision,idempotencyKey:randomUUID(),...input});
  await equivalent('bindings.discover',{operationId:'workspace.read'});
  await equivalent('context.create',{id:contextId,label:'Complete continuity profile',bootstrapProfile:'owner-local',idempotencyKey:'create',limits:{...limits,cpuMillis:300000,memoryBytes:268435456,outputBytes:1048576,modelTokens:100000}});
  await write('incident.create',{id:incidentId,incident});
  const document={type:'string'},schema={name:'fixture.continuity',version:'1',digest:digest(document)};
  assert.equal((await native.call('schema.publish',{contextId,expectedRevision:(await context()).revision,idempotencyKey:'schema',schema,document})).ok,true);
  const sourceId=randomUUID(),templateId=randomUUID(),evidence={sources:[],method:'Owner admits SDK boundary fixture',artifactDigests:[]};
  await write('graph.transact',{changes:[
    {kind:'record.put',record:{kind:'atom',id:sourceId,schema,value:'Observed through the actual SDK bridge'}},
    {kind:'record.put',record:{kind:'atom',id:templateId,schema:promptSchema,value:{text:'Summarize {{source}} as quoted evidence.',sourceSlots:['source']}}},
    ...[sourceId,templateId].map(id=>({kind:'assertion.put',assertion:{id:randomUUID(),record:ref(id),evidence}})),
  ]});
  await write('incident.update',{incidentId,incident:{...incident,continuation:[ref(sourceId)]},evidence:{...evidence,sources:[ref(sourceId)]}});
  await equivalent('workspace.attach',{contextId,incidentId});
  const readRequest={target:{systemId:system.systemId,contextId,incidentId},detailRefs:[ref(sourceId)]};
  const fullRead=await equivalent('workspace.read',readRequest);
  const {directives}=fullRead.instructions,knownDirectiveDigest=directives[0].digest;
  const reusing=await equivalent('workspace.read',{...readRequest,knownDirectiveDigest});
  assert.deepEqual(reusing,{...fullRead,instructions:{directives,reusedDigest:knownDirectiveDigest}});
  await equivalent('captures.read',{target:{systemId:system.systemId,contextId,incidentId}});
  const housekeepingId=randomUUID(),housekeepingTarget={systemId:system.systemId,contextId,incidentId:housekeepingId};
  await write('incident.create',{id:housekeepingId,incident:{...incident,purpose:'Owned SDK experiment; parent work remains independent'}});
  const packageManifest={formatVersion:1,id:randomUUID(),target:housekeepingTarget,generation:1,run:{id:'sdk-run',category:'sdk-package',state:'active',current:true,order:1,pins:[],dependencies:[]},provenance:{dirtyInputDigests:[],tools:[],commands:[],environment:[],outcomes:[],limitations:[]},claims:[],payloads:[],continuation:{summary:'Inline SDK result',unresolved:[]},evidence:{...evidence,sources:[ref(sourceId)]}};
  const packageCapture=await publishCapture(root,{contextId,expectedRevision:(await context()).revision,idempotencyKey:randomUUID(),manifest:packageManifest},async(method,input)=>{const r=await native.call(method,input);if(!r.ok)throw new DomainError(r.error.code,r.error.message,r.error.retry);return r.value;});
  const experiment={formatVersion:1,id:'sdk-run',target:housekeepingTarget,parent:{systemId:system.systemId,contextId,incidentId},manifestDigest:packageCapture.digest,artifacts:[],resumption:{question:'Can the real SDK retain this package?',outcome:'Inline admitted source',nextAction:'Read the exact package before any next work',unresolved:[],inputs:[],witnesses:[],dependencies:[],recipe:[],replayability:'intentionally-unavailable',limitations:['No runnable environment is claimed by this SDK fixture.']},evidence:{...evidence,sources:[packageCapture.record]}};
  await equivalent('housekeeping.record',{contextId,expectedRevision:(await context()).revision,idempotencyKey:randomUUID(),id:randomUUID(),experiment});
  await equivalent('housekeeping.read',{target:housekeepingTarget});
  const coordination=await equivalent('housekeeping.status',{});
  const capacity=await equivalent('housekeeping.acquire',{kind:'capacity',holder:'SDK-owned bounded observation',expectedRevision:coordination.coordinationRevision??0,idempotencyKey:randomUUID(),bytes:1,recoveryBytes:0});
  await equivalent('housekeeping.release',{kind:'capacity',expectedRevision:capacity.revision,idempotencyKey:randomUUID(),reservation:capacity.reservation});
  await equivalent('graph.query',{contextId,selector:{ids:[sourceId],assertionStatus:'asserted'},limit:20});
  const basis=await context(),proposalId=randomUUID(),reified=randomUUID();
  await write('transition.propose',{proposal:{id:proposalId,incidentId,basisRevision:basis.revision,policy:basis.policy,changes:[{kind:'record.put',record:{kind:'atom',id:reified,schema,value:'Admitted reification'}}],executions:[],evidence:{...evidence,sources:[ref(sourceId)]}}});
  await write('transition.commit',{proposalId});
  const messageId=randomUUID();
  await write('messages.send',{message:{id:messageId,incidentId,recipientId:system.principalId,kind:'notice',summary:'An admitted transition is available for review',detailRefs:[ref(sourceId)]}});
  await equivalent('messages.read',{contextId,limit:20,includeAcknowledged:false});
  await write('messages.ack',{messageIds:[messageId]});
  const indexed=await equivalent('workspace.read',{target:{systemId:system.systemId,contextId,incidentId},timeline:{question:'resume'}});
  const [entry]=indexed.timeline.entries;
  assert.deepEqual(entry.currentSupport,{asserted:1,withdrawn:0});
  assert.equal(entry.needsDetail,true);
  const prompt=await equivalent('prompt.compose',{contextId,incidentId,template:ref(templateId),sourceRefs:[entry.ref],outputSchema:schema,maximumInputBytes:16384});
  assert.match(prompt.content,/Observed through the actual SDK bridge/);
  t.diagnostic(JSON.stringify({promptContentBytes:Buffer.byteLength(prompt.content),promptArtifactBytes:Buffer.byteLength(JSON.stringify(prompt))}));
  await equivalent('events.read',{contextId,limit:100,waitMillis:0});
  const memorySession={runtimeId:'sdk-fixture',sessionId:randomUUID()};
  const enrollment=await equivalent('memory.configure',{session:memorySession,expectedRevision:0,idempotencyKey:'sdk-enroll',enabled:true});
  assert.equal(enrollment.subscription.enabled,true);assert.equal(enrollment.subscription.revision,1);
  const memoryInput=await native.call('memory.observe',{session:memorySession,deliveryId:'sdk-source',message:{text:'Maybe preserve this wording as a proposal.',authorship:'human'}});
  assert.equal(memoryInput.ok,true,JSON.stringify(memoryInput));
  const memory=await equivalent('memory.read',{session:memorySession,sourceIds:memoryInput.value.sourceIds});
  assert.equal(memory.recovery,undefined);
  const inspected=await equivalent('memory.recovery.read',{session:memorySession});
  assert.equal(inspected.recovery.projection,'current');assert.equal(inspected.recovery.enabledSessions,1);
  assert.equal(inspected.recovery.configurationReceipts,1);assert.equal(inspected.recovery.preservedJournals,0);
  assert.equal(memory.sources[0].text,'Maybe preserve this wording as a proposal.');assert.equal(memory.pending.length,1);assert.equal(memory.worker.state,'disabled');
  const component=new SessionMemory(join(root,'runtime/session-memory.sqlite'),system.systemId);
  let assessedReceipt;
  try {
    const dispatch=component.claim({id:'owned-sdk-fixture',model:'scripted'});
    assessedReceipt=component.finish(dispatch.id,{kind:'replace',entries:[{sourceId:memoryInput.value.sourceIds[0],weight:0.8}],explanation:'Retain the tentative qualification for later continuation.'});
    assert.equal(assessedReceipt.status,'succeeded');
  } finally {component.close();}
  const assessed=await equivalent('memory.read',{session:memorySession});assert.deepEqual(assessed.lastAssessment,{dispatchId:assessedReceipt.dispatchId,sequence:1,explanation:assessedReceipt.explanation,workingSetId:assessed.focus.workingSetId,incomingSourceIds:memoryInput.value.sourceIds,basisAvailability:'retained'});assert.equal(assessed.pending.length,0);
  const history=await equivalent('memory.assessments.read',{session:memorySession,assessmentId:assessedReceipt.dispatchId,maximumBytes:262144});assert.equal(history.assessment.request.sources[0].text,'Maybe preserve this wording as a proposal.');assert.equal(history.assessment.outcome.receipt.status,'succeeded');
  const workTarget={systemId:system.systemId,contextId,incidentId};
  const changed=await equivalent('memory.focus',{session:memorySession,expectedFocusRevision:0,idempotencyKey:'sdk-focus',action:{kind:'select',purposeKey:'bounded-sdk-work',seedFrom:assessed.focus.workingSetId,work:workTarget}});assert.equal(changed.focus.revision,1);
  const selected=await equivalent('memory.read',{session:memorySession,includeWorkingSets:true});assert.equal(selected.focus.workingSetId,changed.focus.workingSetId);assert.equal(selected.workingSets.length,2);assert.equal(selected.entries[0].sourceId,memoryInput.value.sourceIds[0]);
  assert.deepEqual(selected.bindings.work.target,workTarget);
  const registeredId=randomUUID();
  await write('guidance.register',{id:registeredId,definition:{label:'SDK guide',locator:{kind:'record',ref:ref(sourceId)},selection:{kind:'json-pointer',pointer:'/value'},locations:[root],classification:'private',evidence},active:true});
  await write('guidance.refresh',{sourceId:registeredId});
  const registration=await installGuidance(root,contextId,{additionalRefs:[ref(sourceId)]});assert.equal(registration.state,'ready');
  const guidance=await equivalent('guidance.read',{contextId,location:root});assert.equal(guidance.captures[0].text,'Observed through the actual SDK bridge');
  const compareGuide={contextId,location:root,compare:{}};
  const comparison=await equivalent('guidance.read',compareGuide);
  const ajv=new Ajv2020({strict:true});
  assert.ok(ajv.compile(documentedSchema('guidance.read','input'))(compareGuide));
  const guideOutput=ajv.compile(documentedSchema('guidance.read','output'));
  assert.ok(guideOutput(guidance)&&guideOutput(comparison));
  assert.equal(comparison.comparison.matches[0].sourceId,registeredId);
  assert.deepEqual(comparison.captures,[]);
  const sourceBinding={source:ref(registeredId),capture:guidance.captures[0].stored.ref,contentDigest:bytesDigest(guidance.captures[0].text),representation:'selected',applicability:'Only for this owned SDK bridge task.',materialOmissions:[]};
  await equivalent('memory.focus',{session:memorySession,expectedFocusRevision:1,idempotencyKey:'sdk-guidance-binding',action:{kind:'select',purposeKey:'bounded-sdk-work',guidance:[sourceBinding]}});
  const bound=await equivalent('memory.read',{session:memorySession});assert.deepEqual(bound.bindings.guidance[0].binding,sourceBinding);assert.deepEqual(bound.subscription,selected.subscription);
  const review=()=>({id:randomUUID(),incidentId,task:{description:'Prepare a scoped native handoff.',location:root,sourceRefs:[ref(sourceId)]},capability:registration.capability,grant:registration.grant,limits:registration.limits});
  const queued=await write('guidance.review',review());
  await equivalent('guidance.read',{contextId,executionId:queued.intent.id});
  const cancelled=await write('execution.cancel',{executionId:queued.intent.id,reason:'The native consumer withdrew this queued assessment'});assert.equal(cancelled.state,'cancelled');
  const recoverable=await write('guidance.review',review()),nativeWrite=async(operation,input)=>{
    const result=await native.call(operation,{contextId,expectedRevision:(await context()).revision,idempotencyKey:randomUUID(),...input});assert.equal(result.ok,true,JSON.stringify(result));return result.value;
  };
  const leased=await nativeWrite('execution.claim',{executionId:recoverable.intent.id,leaseMillis:30000}),lease={leaseId:leased.lease.id,fencingToken:leased.lease.fencingToken};
  await nativeWrite('execution.heartbeat',{executionId:recoverable.intent.id,...lease,leaseMillis:30000});
  const uncertain=await nativeWrite('execution.finish',{executionId:recoverable.intent.id,...lease,outcome:{kind:'unknown',detail:'Owned SDK protocol fixture',evidence:{...evidence,sources:[registration.capability]}},usage:{cpuMillis:0,memoryBytes:0,outputBytes:64,modelTokens:0,apiSpendMicrounits:0}});
  const reconciled=await write('execution.reconcile',{executionId:uncertain.intent.id,attempt:1,resolution:{kind:'observed',outcome:{kind:'cancelled',evidence:{...evidence,sources:[registration.capability]}}},usage:uncertain.usage});assert.equal(reconciled.state,'cancelled');
  // Exercise the newly installed managed domain through the same actual MCP,
  // native socket and CLI boundary rather than reducing this coverage check.
  const projectPath=join(root,'sdk-producer');mkdirSync(projectPath);const projectId=randomUUID(),profile={name:'native-command',version:'1',semanticDigest:digest('sdk-owned-native-profile')},managedEvidence={...evidence,sources:[ref(sourceId)]};
  const policy={formatVersion:1,id:randomUUID(),revision:1,enabled:true,runtimes:[{runtimeId:memorySession.runtimeId,contractDigest:digest('sdk-owned-hook'),kinds:['work']}],defaults:{memory:true,guidance:true,preparation:false,production:true,retirement:false},roots:[{path:projectPath,read:true,produce:true,retire:false}],profiles:[profile],resources:managedDefaultResources,nativeProducer:managedDefaultProducerResources,privacy:{captureHistory:false,includeSecrets:false},evidence:managedEvidence};
  assert.equal((await native.call('managed.configure',{contextId,expectedRevision:(await context()).revision,idempotencyKey:randomUUID(),policy})).ok,true);
  const registrationInput={contextId,expectedRevision:(await context()).revision,idempotencyKey:randomUUID(),expectedRegistryDigest:bytesDigest(readFileSync(join(root,'registry.json'))),project:{id:projectId,label:'Owned SDK native project'},location:projectPath,evidence:managedEvidence},projectRegistration=await createManaged({root,profile:'operator'}).call('workspace.register',registrationInput);assert.equal(projectRegistration.ok,true,JSON.stringify(projectRegistration));
  const checkout=await write('checkout.observe',{checkoutId:projectRegistration.value.checkout.id,projectId,location:projectPath,evidence:managedEvidence});
  await write('session.attach',{observation:{kind:'explicit-registration',hostId:randomUUID(),contractDigest:digest('sdk-owned-hook'),eventId:randomUUID(),session:memorySession,sessionKind:'work',observedAt:new Date().toISOString()}});
  const focused=await native.call('memory.read',{session:memorySession});assert.equal(focused.ok,true);
  await write('session.bind',{session:memorySession,expectedFocusRevision:focused.value.focus.revision,work:workTarget,checkouts:[checkout.id],purpose:'Continue this exact MCP-managed work'});
  await equivalent('session.read',{contextId,session:memorySession,maximumBytes:16384});
  const sourcePacket=await native.call('graph.query',{contextId,selector:{ids:[sourceId],assertionStatus:'asserted'},limit:1}),sourceDigest=sourcePacket.value.items[0].record.digest,priorIncident=await native.call('incident.get',{contextId,incidentId});
  const head={formatVersion:1,work:workTarget,summary:'Source selected through the actual connected SDK workflow',state:'open',basis:[{key:`ref:${system.systemId}/${contextId}/${sourceId}`,revision:sourceDigest}],findings:[],provisional:[],required:[{ref:ref(sourceId),use:'support',qualification:'Original quoted SDK fixture source',availability:'present'}],history:[],pendingOperations:[],nextAction:'Run the selected owned zero-output process',evidence:managedEvidence};
  await write('work.publish',{id:randomUUID(),historyId:randomUUID(),incidentId,expectedIncidentDigest:priorIncident.value.digest,head});
  const stream={formatVersion:1,id:randomUUID(),revision:1,work:workTarget,checkoutId:checkout.id,checkoutGeneration:checkout.generation,profile,sourceBasis:[],outputRoots:[{id:'out',path:projectPath,namespace:'project-generated'}],retention:{meaningLossAcknowledged:true,minimumGraceMillis:1000,reviewAfterMillis:1000,maximumRecentRuns:2,maximumRecentBytes:1048576,allowLegacy:false,evidence:managedEvidence},resources:managedDefaultResources,nativeProducer:managedDefaultProducerResources,consumers:[],enabled:true,evidence:managedEvidence};
  await write('stream.configure',{stream});
  const participationId=randomUUID();await write('participation.claim',{id:participationId,session:memorySession,work:workTarget,role:'produce',resources:[{kind:'stream',streamId:stream.id,revision:1}],evidence:managedEvidence});
  const run=await write('stream.begin',{id:randomUUID(),streamId:stream.id,session:memorySession,participationId,sourceBasis:[],invocation:{argv:[realpathSync(process.execPath),'-e','0'],environment:{},secretsExcluded:true},expectedOutputBytes:0,evidence:managedEvidence});
  const produced=await native.call('host.produce',{contextId,id:run.id});assert.equal(produced.ok,true,JSON.stringify(produced));assert.equal(produced.value.operation.state,'succeeded');
  await write('stream.observe',{id:run.id});
  await write('stream.seal',{id:run.id,streamId:stream.id,operation:produced.value.operation,artifacts:[],outcome:'The owned zero-output process actually exited0; no product or artifact acceptance inferred',evidence:managedEvidence});
  await write('participation.release',{id:participationId,session:memorySession,operations:[produced.value.operation],evidence:managedEvidence});
  await write('session.close',{session:memorySession,reason:'The actual SDK-native fixture is terminal and sealed',operations:[produced.value.operation]});
  const currentIncident=(await native.call('incident.get',{contextId,incidentId})).value;
  const completed=await write('incident.update',{incidentId,incident:{...currentIncident.value,status:'completed'},evidence:managedEvidence});
  await write('incident.reopen',{incidentId,expectedIncidentDigest:completed.digest,state:'resting',reason:'Restore a resting purpose without activating a native goal',evidence:managedEvidence});
  const current=await equivalent('managed.status',{contextId,session:memorySession,work:workTarget,maximumBytes:65536});assert.equal(current.workApplicability.state,'historical');assert.equal(current.session.lifecycle,'closed');assert.equal(current.runs[0].state,'sealed');
  const reviewer=await selectionData(root,system.systemId,root);
  const paired=await assessmentFixture(reviewer);
  const matrixResult=await equivalent('matrix.assess',await paired.prepare());
  assert.equal(matrixResult.rows.at(-1).observation.outcome,'fail');
  assert.equal(matrixResult.acceptance,'unassessed');
  const candidateRecord=await reviewer.put(paired.candidate);
  const observation=await reviewer.put({...paired.observation,inputs:paired.candidate.inputs,evidence:digest('receiving inputs')});
  await reviewer.amend({sources:[candidateRecord,observation]});
  const guarded=await equivalent('workspace.read',{target:reviewer.target,select:{}});
  const challenge=await equivalent('matrix.challenge',{target:reviewer.target,select:{expected:guarded.selection.digest},
    candidate:recordPin(candidateRecord),witness:recordPin(observation),receiver:'viewer',cell:'pair'});
  assert.equal(challenge.state,'propose');
  assert.deepEqual(challenge.undeclared,['decoder']);
  const notice=await equivalent('memory.notice.read',{session:memorySession});
  assert.deepEqual(notice.session,memorySession);
  assert.deepEqual([...seen].sort(),exposedOperations().sort());
});

test('the actual SDK bridge retains selected delegate scope, current revocation and missing-credential refusal',async t=>{
  const root=mkdtempSync(join(tmpdir(),'moment-md-')),child=await start(root);
  t.after(async()=>{await stop(child);rmSync(root,{recursive:true,force:true});});
  const owner=createClient(root),contextId=randomUUID(),incidentId=randomUUID(),actor=randomUUID(),allowed=randomUUID(),hidden=randomUUID();
  const call=async(method,input)=>{const result=await owner.call(method,input);assert.equal(result.ok,true,JSON.stringify(result));return result.value;};
  const write=async(method,input)=>call(method,{contextId,expectedRevision:(await call('context.get',{contextId})).revision,idempotencyKey:randomUUID(),...input});
  await call('context.create',{id:contextId,label:'Selected MCP delegation',bootstrapProfile:'owner-local',idempotencyKey:'create',limits});
  await write('incident.create',{id:incidentId,incident});
  const system=(await call('system.describe',{protocolVersion:'0.1'})),ref=id=>({systemId:system.systemId,contextId,id}),document={type:'string'},schema={name:'fixture.delegate',version:'1',digest:digest(document)};
  await write('schema.publish',{schema,document});await write('graph.transact',{changes:[allowed,hidden].map(id=>({kind:'record.put',record:{kind:'atom',id,schema,value:id===allowed?'Selected detail':'Hidden detail'}}))});
  const context=await call('context.get',{contextId}),old=await call('control.get',{contextId,ref:context.policy}),actions=['context.get','incident.get','incident.list','graph.query'];
  const candidate=await write('policy.publish',{policy:{...old.value,id:randomUUID(),parent:context.policy,rules:[...old.value.rules,{id:'selected-mcp-actor',effect:'permit',actions,when:{kind:'equal',left:{kind:'binding',name:'principalId'},right:{kind:'literal',value:actor}}}]}});
  await write('policy.activate',{policy:candidate.ref,evidence:{sources:[],method:'Owner admits selected MCP scope',artifactDigests:[]}});
  const grant=await write('grant.issue',{grant:{id:randomUUID(),principalId:actor,actions,incidentIds:[incidentId],resourceRefs:[ref(allowed)],delegable:false,limits}}),credentialFile=issueCredential(root,actor,{[contextId]:grant.ref});
  const {client}=await connect(t,root,'2025-06-18','operator',credentialFile),native=createClient(root,{credentialFile});
  const attached=await client.callTool({name:'moment_workspace_attach',arguments:{contextId,incidentId}});
  assert.equal(attached.structuredContent.result.value.attachment.principalId,actor);
  const query={contextId,selector:{ids:[allowed,hidden],assertionStatus:'any'},limit:1};
  const selected=await client.callTool({name:'moment_graph_query',arguments:query});assert.deepEqual(selected.structuredContent.result,await native.call('graph.query',query));assert.deepEqual(selected.structuredContent.result.value.items.map(item=>item.record.ref.id),[allowed]);
  const closeInput={contextId,expectedRevision:(await call('context.get',{contextId})).revision,idempotencyKey:'denied-close',reason:'Operator profile is not an authority grant'};
  const denied=await client.callTool({name:'moment_context_close',arguments:closeInput});assert.deepEqual(denied.structuredContent.result,await native.call('context.close',closeInput));assert.equal(denied.structuredContent.result.error.code,'FORBIDDEN');
  await write('grant.revoke',{grant:grant.ref,reason:'Current authority revoked'});
  const revoked=await client.callTool({name:'moment_graph_query',arguments:query});assert.deepEqual(revoked.structuredContent.result,await native.call('graph.query',query));assert.equal(revoked.structuredContent.result.error.code,'FORBIDDEN');
  const missing=await connect(t,root,'2025-06-18','continuity',join(root,'missing.json'));
  const refused=await missing.client.callTool({name:'moment_workspace_attach',arguments:{contextId,incidentId}});
  assert.equal(refused.structuredContent.result.error.code,'UNAUTHENTICATED');assert.equal((await owner.call('context.get',{contextId})).ok,true);
  const unreadable=await missing.client.callTool({name:'moment_workspace_read',arguments:{target:{systemId:system.systemId,contextId,incidentId}}});
  assert.equal(unreadable.structuredContent.result.error.code,'UNAUTHENTICATED');
  assert.equal(unreadable._meta['moment/readPreparationMs'],undefined);
});

test('timeline through MCP distinguishes a moved programme, inherited intent and a blocked observation',async t=>{
 const root=mkdtempSync(join(tmpdir(),'moment-mcp-timeline-')),child=await start(root);
 t.after(async()=>{await stop(child);rmSync(root,{recursive:true,force:true});});
 const {client}=await connect(t,root),native=createClient(root),contextId=randomUUID(),incidentId=randomUUID();
 const call=async(method,input)=>{const result=await native.call(method,input);assert.equal(result.ok,true,JSON.stringify(result.error));return result.value;};
 const systemId=(await call('system.describe',{protocolVersion:'0.1'})).systemId;
 await call('context.create',{id:contextId,label:'Timeline fixture',bootstrapProfile:'owner-local',idempotencyKey:'bootstrap',limits});
 let revision=1;
 const write=async(method,input)=>call(method,{contextId,expectedRevision:revision++,idempotencyKey:randomUUID(),...input});
 const document={type:'object'},schema={name:'local.timeline',version:'1',digest:digest(document)};
 await write('schema.publish',{schema,document});
 const refs=Array.from({length:4},()=>({contextId,systemId,id:randomUUID()}));
 const target={contextId,systemId,incidentId};
 const add=async(i,facet,summary,links=[])=>write('graph.transact',{changes:[{kind:'record.put',record:{id:refs[i].id,kind:'atom',schema,
   value:{kind:'project-timeline/1',subject:'generation/performance',facet,summary,links,report:'raw report '.repeat(360)}}}]});
 await add(0,'requirement','The pack still requires the original terrain checks.');
 await add(1,'selection','Former pack #20 selects preparation only.');
 const prior=(await call('graph.query',{contextId,selector:{ids:[refs[1].id],assertionStatus:'any'},limit:1})).items[0].record;
 const move={kind:'moved-from',id:prior.ref.id,digest:prior.digest,from:{project:'Terrain pack',portfolio:'pack',slot:'20'},
   to:{project:'World generator',portfolio:'mod',slot:'1'},survives:[refs[0].id]};
 await add(2,'selection','Independent mod #1 continues iterative profiling.',[{kind:'supersedes',id:refs[1].id},{kind:'serves',id:refs[0].id},move]);
 await add(3,'state','Client check blocked on headroom.',[{kind:'qualifies',id:refs[2].id}]);
 await write('incident.create',{id:incidentId,incident:{...incident,continuation:[...refs].reverse()}});
 const invoke=async args=>{
  const response=await client.callTool({name:'moment_workspace_read',arguments:{target,maximumBytes:60000,...args}});
  assert.equal(response.structuredContent?.result.ok,true,JSON.stringify(response.structuredContent?.result.error??response.content[0]).slice(0,400));
  const prepare=response._meta['moment/readPreparationMs'];
  assert.ok(Number.isSafeInteger(prepare)&&prepare>=0,'read preparation is measured on this successful call');
  assert.ok(!JSON.stringify(response.structuredContent).includes('moment/readPreparationMs'));
  assert.deepEqual(JSON.parse(response.content[0].text),response.structuredContent);
  return response.structuredContent.result.value;
 };
 const full=await invoke({}),timeline=await invoke({timeline:{question:'resume'}});
 assert.equal(full.timeline,undefined);assert.equal(full.records.length,4);
 assert.deepEqual(timeline.timeline.entries.map(e=>e.ref.id),refs.slice().reverse().map(r=>r.id));
 assert.deepEqual(timeline.timeline.entries[1].links[2],move);
 assert.equal(timeline.timeline.entries[2].supersededBy[0],refs[2].id);
 assert.equal(timeline.timeline.entries[3].supersededBy.length,0);
 assert.equal(timeline.records.length,0);
 assert.match(timeline.timeline.guidance,/authority/);
 const peer=randomUUID();
 await call('context.create',{id:peer,label:'Unselected project',bootstrapProfile:'owner-local',idempotencyKey:'peer',limits});
 await call('incident.create',{contextId:peer,id:randomUUID(),incident,expectedRevision:1,idempotencyKey:'other'});
 assert.deepEqual(await invoke({timeline:{question:'resume'}}),timeline);
 const earlier=await invoke({timeline:{question:'explain',throughRevision:4}});
 assert.deepEqual(earlier.timeline.entries.map(e=>e.ref.id),refs.slice(0,2).map(r=>r.id));
 assert.equal(earlier.timeline.entries[1].supersededBy.length,0);
 const impact=await invoke({timeline:{question:'impact',focusId:refs[0].id}});
 assert.equal(impact.timeline.entries[0].ref.id,refs[2].id);
 const detail=await invoke({target:{systemId,contextId},detailRefs:[refs[2]]});
 assert.equal(detail.records[0].record.digest,timeline.timeline.entries[1].digest);
 const combined=await invoke({timeline:{question:'resume',expectedRevision:revision,originalId:refs[2].id}});
 assert.deepEqual(combined.records,detail.records);
 const single=await invoke({limit:1,timeline:{question:'resume',originalId:refs[2].id}});
 assert.deepEqual(single.timeline.entries.map(e=>e.ref),[refs[2]]);
 assert.equal(single.omittedRefs.length,3);
 const refused=await client.callTool({name:'moment_workspace_read',arguments:{target,maximumBytes:Buffer.byteLength(JSON.stringify(single))-1,timeline:single.timeline.selection}});
 assert.equal(refused.structuredContent.result.error.code,'LIMIT_EXCEEDED');
 assert.equal(refused._meta['moment/readPreparationMs'],undefined);
 const bytes=v=>Buffer.byteLength(JSON.stringify(v));
 assert.ok(bytes(combined)<bytes(timeline)+bytes(detail));
 assert.ok(bytes(timeline)<bytes(full));
 t.diagnostic(JSON.stringify({ordinaryBytes:bytes(full),timelineBytes:bytes(timeline),oneDetailBytes:bytes(detail),combinedBytes:bytes(combined),guidanceBytes:bytes(timeline.timeline.guidance)}));
});

test('a fresh MCP reader recovers current limits and a historical witness after a crowded handoff',async t=>{
 const root=mkdtempSync(join(tmpdir(),'moment-head-')),child=await start(root);
 t.after(async()=>{await stop(child);rmSync(root,{recursive:true,force:true});});
 const native=createClient(root),contextId=randomUUID(),incidentId=randomUUID();
 const ok=r=>{assert.equal(r.ok,true,JSON.stringify(r.error));return r.value;};
 const {systemId}=ok(await native.call('system.describe',{protocolVersion:'0.1'}));
 const target={systemId,contextId,incidentId},ref=()=>({systemId,contextId,id:randomUUID()});
 const doc={type:'object'},schema={name:'local.current',version:'1',digest:digest(doc)};
 const put=(r,value)=>({kind:'record.put',record:{kind:'atom',id:r.id,schema,value}});
 const mutation=expectedRevision=>({contextId,expectedRevision,idempotencyKey:randomUUID()});
 ok(await native.call('context.create',{id:contextId,label:'Long history',bootstrapProfile:'owner-local',idempotencyKey:'start',limits}));
 ok(await native.call('schema.publish',{...mutation(1),schema,document:doc}));
 const history=Array.from({length:119},ref);
 ok(await native.call('graph.transact',{...mutation(2),changes:history.map((r,index)=>put(r,{index,state:index===118?'failed':'observed'}))}));
 ok(await native.call('incident.create',{...mutation(3),id:incidentId,incident:{...incident,continuation:history}}));
 const read=async(client,args={})=>(await client.callTool({name:'moment_workspace_read',
   arguments:{target,limit:1,maximumBytes:14000,includeMessages:false,...args}})).structuredContent.result;
 const writer=(await connect(t,root)).client;
 const crowded=await read(writer);
 assert.equal(crowded.error.code,'LIMIT_EXCEEDED');
 const prior=ok(await read(writer,{maximumBytes:60000}));
 assert.equal(prior.omittedRefs.length,118);
 const pages=Array.from({length:4},ref),head=ref();
 const current={purpose:'Inspect the failed run',limit:'No launch',next:'Verify the witness',witness:history[118],pages};
 const proposal={...mutation(4),changes:[...pages.map((r,i)=>put(r,{refs:history.slice(i*30,i*30+30)})),put(head,current)]};
 const published=ok(await native.call('graph.transact',proposal));
 assert.deepEqual(ok(await native.call('graph.transact',proposal)),published);
 // Graph publication alone cannot change which continuation a consumer sees.
 assert.deepEqual(ok(await read(writer,{maximumBytes:60000})).incident.value.continuation,history);
 const staged=ok(await read(writer,{target:{systemId,contextId},detailRefs:[head]}));
 assert.deepEqual(staged.records[0].record.value.value,current);
 const select={...mutation(5),incidentId,incident:{...incident,continuation:[head]},
   evidence:{sources:[head],artifactDigests:[],method:'Select the verified current account with its retained history'}};
 const selected=ok(await native.call('incident.update',select));
 assert.deepEqual(ok(await native.call('incident.update',select)),selected);
 const stale=await native.call('incident.update',{...select,idempotencyKey:'competing',incident:{...incident,continuation:history}});
 assert.equal(stale.error.code,'REVISION_CONFLICT');
 const fresh=(await connect(t,root)).client;
 const resumed=ok(await read(fresh));
 assert.deepEqual(resumed.records[0].record.value.value,current);
 const detail=async r=>ok(await read(fresh,{target:{systemId,contextId},detailRefs:[r]})).records[0].record.value.value;
 const value=resumed.records[0].record.value.value,refs=[];
 for(const page of value.pages)refs.push(...(await detail(page)).refs);
 assert.deepEqual(refs,history);
 assert.deepEqual(await detail(value.witness),{index:118,state:'failed'});
 const bytes=v=>Buffer.byteLength(JSON.stringify(v));
 assert.ok(bytes(resumed)<=14000);
 t.diagnostic(JSON.stringify({priorBytes:bytes(prior),currentBytes:bytes(resumed),historical:refs.length}));
});

test('independent return distinguishes ordinary evidence, scoped publication and withdrawal',async t=>{
 const root=mkdtempSync(join(tmpdir(),'moment-return-')),location=join(root,'checkout');
 let daemon=await start(root);
 t.after(async()=>{await stop(daemon);rmSync(root,{recursive:true,force:true});});
 mkdirSync(location);
 const contextId=randomUUID(),incidentId=randomUUID(),other=randomUUID(),projectId=randomUUID();
 const native=createClient(root);
 const ok=r=>{assert.equal(r.ok,true,JSON.stringify(r.error));return r.value;};
 const call=async(method,input)=>ok(await native.call(method,input));
 const {systemId,principalId}=await call('system.describe',{protocolVersion:'0.1'});
 const target={systemId,contextId,incidentId},context=()=>call('context.get',{contextId});
 const request=async input=>({contextId,expectedRevision:(await context()).revision,idempotencyKey:randomUUID(),...input});
 const write=async(method,input)=>call(method,await request(input));
 await call('context.create',{id:contextId,label:'Independent return',bootstrapProfile:'owner-local',idempotencyKey:randomUUID(),limits});
 const document={type:'object'},schema={name:'local.return',version:'1',digest:digest(document)};
 await write('schema.publish',{schema,document});
 const ref={systemId,contextId,id:randomUUID()};
 // A previous build omitted an entry. The new one must be checked independently.
 const archive=join(location,'entries.json');
 writeFileSync(archive,'["runtime"]');
 const missing=()=>!JSON.parse(readFileSync(archive,'utf8')).includes('sources');
 assert.equal(missing(),true);
 await write('graph.transact',{changes:[{kind:'record.put',record:{id:ref.id,kind:'atom',schema,value:{summary:'Earlier check failed',missing:'sources',build:bytesDigest(readFileSync(archive))}}}]});
 writeFileSync(archive,'["runtime","sources"]');
 const evidence={sources:[ref],method:'Isolated return fixture',artifactDigests:[]};
 const source=(await call('graph.query',{contextId,selector:{ids:[ref.id],assertionStatus:'any'},limit:1})).items[0].record;
 const operator=createManaged({root,profile:'operator'});
 await write('managed.configure',{policy:{formatVersion:1,id:randomUUID(),revision:1,enabled:true,
  runtimes:[{runtimeId:'codex',contractDigest:digest('return-hook'),kinds:['work']}],
  defaults:{memory:false,guidance:false,preparation:false,production:false,retirement:false},
  roots:[{path:location,read:true,produce:false,retire:false}],profiles:[{name:'native-command',version:'1',semanticDigest:digest('fixture')}],
  resources:managedDefaultResources,nativeProducer:managedDefaultProducerResources,privacy:{captureHistory:false,includeSecrets:false},evidence}});
 ok(await operator.call('workspace.register',await request({expectedRegistryDigest:bytesDigest(readFileSync(join(root,'registry.json'))),project:{id:projectId,label:'Return fixture'},location,evidence})));
 await write('incident.create',{id:incidentId,incident:{...incident,continuation:[ref]}});
 await write('incident.create',{id:other,incident});
 const lookup=id=>call('incident.get',{contextId,incidentId:id});
 const publication=async id=>request({id:randomUUID(),historyId:randomUUID(),incidentId:id,expectedIncidentDigest:(await lookup(id)).digest,
  head:{formatVersion:1,work:{...target,incidentId:id},state:'open',summary:'Keep the adverse case',nextAction:'Check the receiving build',
   basis:[{key:'ref:'+systemId+'/'+contextId+'/'+ref.id,revision:source.digest}],findings:[],provisional:[],required:[{ref,use:'support',availability:'present',qualification:'Original failure'}],history:[ref],pendingOperations:[],evidence}});
 const policy=async()=>call('control.get',{contextId,ref:(await context()).policy});
 const activate=async rules=>{
  const old=await policy(),candidate=await write('policy.publish',{policy:{...old.value,id:randomUUID(),parent:old.ref,rules}});
  await write('policy.activate',{policy:candidate.ref,evidence});
 };
 const [owner]=(await policy()).value.rules;
 assert.ok(owner.actions.includes('work.publish'));
 const limited={...owner,actions:owner.actions.filter(x=>x!=='work.publish')};
 await activate([limited]);
 const before=await lookup(incidentId);
 const denied=cliResult(root,'work.publish',await publication(incidentId));
 assert.equal(denied.error.code,'FORBIDDEN');
 assert.deepEqual(await lookup(incidentId),before);
 const resume={target,timeline:{question:'resume'},includeMessages:false};
 const ordinary=ok(await operator.call('workspace.read',resume));
 assert.equal(ordinary.timeline.entries[0].needsDetail,true);
 const empty=await operator.call('workspace.read',{...resume,target:{...target,incidentId:other}});
 assert.equal(empty.error.code,'INVALID_ARGUMENT');
 await activate([limited,{id:'one-incident',effect:'permit',actions:['work.publish'],when:{kind:'all',terms:[owner.when,
  {kind:'equal',left:{kind:'binding',name:'incidentId'},right:{kind:'literal',value:incidentId}}]}}]);
 assert.equal((await native.call('work.publish',await publication(other))).error.code,'FORBIDDEN');
 const stale=await publication(incidentId);
 const published=ok(cliResult(root,'work.publish',await publication(incidentId)));
 assert.equal((await native.call('work.publish',{...stale,expectedRevision:(await context()).revision})).error.code,'REVISION_CONFLICT');
 await activate([limited]);
 await stop(daemon);
 daemon=await start(root);
 const {client}=await connect(t,root);
 const invoke=async(name,args)=>(await client.callTool({name:'moment_'+name,arguments:args})).structuredContent.result;
 const attached=ok(await invoke('workspace_attach',{location,incidentId})).attachment;
 assert.equal(attached.projectId,projectId);
 assert.equal(attached.principalId,principalId);
 const rejected=await invoke('work_publish',await publication(incidentId));
 assert.deepEqual(rejected.error,denied.error);
 const show=(...args)=>{
  const reply=spawnSync(process.execPath,[cli.pathname,'show',incidentId,'--context',contextId,...args],{env:{...process.env,MOMENT_HOME:root},encoding:'utf8',timeout:15000});
  assert.equal(reply.status,0,reply.stderr+reply.stdout.slice(0,200));return reply.stdout;
 };
 const applicability=async()=>ok(await invoke('managed_status',{contextId,work:target})).workApplicability;
 assert.equal((await applicability()).state,'current');
 assert.equal((await invoke('managed_status',{contextId,work:incidentId})).error.code,'INVALID_ARGUMENT');
 const startRead=performance.now(),packet=ok(await invoke('workspace_read',resume)),elapsed=performance.now()-startRead;
 const entry=packet.timeline.entries.find(e=>e.ref.id===published.current.id);
 assert.equal(entry.nextAction,'Check the receiving build');
 assert.equal(entry.needsDetail,true);
 assert.deepEqual(packet.omittedRefs,[]);
 const detail=ok(await invoke('workspace_read',{target:{...target,projectId},includeMessages:false}));
 assert.deepEqual(detail.controls.find(c=>c.ref.id===published.history.id).value.previous,[ref]);
 const selected=detail.controls.find(c=>c.ref.id===entry.ref.id);
 assert.equal(selected.digest,entry.digest);
 const original=ok(await invoke('workspace_read',{target,detailRefs:[selected.value.required[0].ref]})).records[0].record;
 assert.deepEqual(original,source);
 assert.equal(selected.value.basis[0].revision,original.digest);
 const prior=original.value.value;
 assert.notEqual(bytesDigest(readFileSync(archive)),prior.build);
 assert.ok(JSON.parse(readFileSync(archive,'utf8')).includes(prior.missing));
 const unknown=await invoke('workspace_read',{target,detailRefs:[{...ref,id:randomUUID()}]});
 const wrong=await invoke('workspace_read',{target:{...target,projectId:randomUUID()}});
 assert.equal(unknown.error.code,'NOT_FOUND');
 assert.deepEqual(wrong.error,unknown.error);
 const tight=await invoke('workspace_read',{...resume,maximumBytes:1024});
 assert.equal(tight.error.code,'LIMIT_EXCEEDED');
 const human=show();
 t.diagnostic(JSON.stringify({mcpMs:elapsed,mcpBytes:Buffer.byteLength(JSON.stringify(packet)),humanBytes:Buffer.byteLength(human),humanNext:human.includes(entry.nextAction),denied:denied.error.message,ordinary:ordinary.timeline.guidance,empty:empty.error.message}));
 assert.ok(human.includes(entry.nextAction));
 assert.match(denied.error.message,/work\.publish/);
 assert.match(empty.error.message,/no continuation/i);
 assert.match(ordinary.timeline.guidance,/no published work head/i);
 const begin=performance.now(),json=show('--resume','--json');
 assert.deepEqual(ok(JSON.parse(json)),packet);
 t.diagnostic(JSON.stringify({cliMs:performance.now()-begin,cliBytes:Buffer.byteLength(json)}));
 assert.ok(show('--resume').includes(entry.nextAction));
 const deniedView=(...args)=>{
  const result=spawnSync(process.execPath,[cli.pathname,'show',incidentId,'--context',contextId,'--position',...args],{cwd:location,env:{...process.env,MOMENT_HOME:root},encoding:'utf8'});
  assert.equal(result.status,1);return result.stderr+result.stdout;
 };
 deniedView('--checkout',root);
 const position=show('--position','--checkout',location);
 assert.ok(position.includes(entry.digest)&&position.includes(entry.nextAction));
 const snapshot=show('--snapshot','--checkout',location);
 assert.ok(snapshot.includes('Original failure')&&snapshot.includes(ref.id));
 assert.ok(Buffer.byteLength(snapshot)<=8192);
 const latest=await lookup(incidentId);
 await write('incident.update',{incidentId,incident:{...latest.value,purpose:'Owner changed the decision'},evidence});
 assert.equal((await applicability()).state,'historical');
 const outdated=await invoke('workspace_read',{...resume,timeline:{question:'resume',expectedRevision:packet.context.revision}});
 assert.equal(outdated.error.code,'REVISION_CONFLICT');
 assert.equal(outdated.error.retry,'refresh');
 const corrected=ok(await invoke('workspace_read',resume));
 const changed=show();
 const oldDigest=position.match(/<!-- (sha256:[0-9a-f]{64}) -->/)[1];
 assert.match(deniedView('--checkout',location,'--save-position',oldDigest),/differs from the preview/);
 assert.match(show('--snapshot','--checkout',location),/Incident was recorded again/);
 assert.match(changed,/Incident was recorded again after this work head/);
 assert.match(corrected.timeline.guidance,/Incident was recorded again after this work head/);
 assert.ok(changed.includes(published.history.id),'Plain output identifies preserved history');
 assert.ok(changed.includes(entry.digest),'Plain output identifies the recorded head exactly');
 assert.equal(corrected.timeline.entries.find(e=>e.ref.id===entry.ref.id).digest,entry.digest);
 assert.deepEqual(ok(await invoke('workspace_read',{target,detailRefs:[ref]})).records[0].record,source);
 // Returning to the exact original value restores the digest, but it remains
 // a later recording. The presentation must not infer semantic drift.
 await write('incident.update',{incidentId,incident:latest.value,evidence});
 assert.equal((await lookup(incidentId)).digest,latest.digest);
 assert.equal((await applicability()).state,'current');
 assert.match(show(),/A later recording need not change meaning/);
 const identical=await lookup(incidentId);
 await write('incident.update',{incidentId,incident:identical.value,evidence});
 assert.equal((await lookup(incidentId)).digest,identical.digest);
 assert.match(ok(await invoke('workspace_read',resume)).timeline.guidance,/recorded again/);
 const cutoff=ok(await invoke('workspace_read',{...resume,timeline:{question:'resume',throughRevision:entry.revision}}));
 assert.equal(cutoff.incident,undefined);
 assert.match(cutoff.timeline.guidance,/No incident selected for comparison/);
 assert.doesNotMatch(cutoff.timeline.guidance,/Work head is selected in the incident continuation|recorded again/);
 const foreign=ok(await invoke('workspace_read',{target:{...target,incidentId:other},detailRefs:[published.current],timeline:{question:'resume'}}));
 assert.match(foreign.timeline.guidance,/different incident/);
 const withdrawn=await lookup(incidentId);
 await write('incident.update',{incidentId,incident:{...withdrawn.value,continuation:[ref]},evidence});
 const unselected=ok(await invoke('workspace_read',{...resume,detailRefs:[published.current]}));
 assert.match(unselected.timeline.guidance,/outside the selected incident continuation/);
 await activate([{...limited,actions:limited.actions.filter(action=>action!=='managed.status')}]);
 assert.equal((await invoke('managed_status',{contextId,work:target})).error.code,'FORBIDDEN');
 const limitedBrief=JSON.parse(show('--brief','--checkout',location,'--json'));
 assert.equal(limitedBrief.display.recordedAction,undefined);
 assert.ok(!limitedBrief.selection.ids.includes(published.current.id));
 assert.match(ok(await invoke('workspace_read',{...resume,detailRefs:[published.current]})).timeline.guidance,/outside the selected incident continuation/);
 const preserved=ok(await invoke('workspace_read',{target,detailRefs:[published.current,published.history,ref]}));
 assert.deepEqual(preserved.controls.find(c=>c.ref.id===published.current.id),selected);
 assert.deepEqual(preserved.controls.find(c=>c.ref.id===published.history.id),detail.controls.find(c=>c.ref.id===published.history.id));
 assert.deepEqual(preserved.records[0].record,source);
 // The maximum selection must still fit at the default budget with one entry,
 // even when many selected heads need comparison after a later recording.
 await activate([owner]);
 const heads=[published.current];
 let newest;
 for(let i=1;i<32;i++){
  newest=ok(await native.call('work.publish',await publication(incidentId)));
  heads.push(newest.current);
 }
 const many=await lookup(incidentId);
 await write('incident.update',{incidentId,incident:{...many.value,continuation:heads},evidence});
 const crowded={...resume,detailRefs:heads,limit:1};
 const measured=ok(await invoke('workspace_read',{...crowded,maximumBytes:32768}));
 const bytes=v=>Buffer.byteLength(JSON.stringify(v));
 t.diagnostic(JSON.stringify({selected:heads.length,withOneEntry:bytes(measured),instructions:bytes(measured.instructions),
  guidance:bytes(measured.timeline.guidance),entries:measured.timeline.entries.length}));
 assert.equal(measured.timeline.entries.length,1);
 const all=ok(await invoke('workspace_read',crowded));
 assert.deepEqual(all,measured);
 assert.equal(all.timeline.entries.length,1);
 assert.equal(all.omittedRefs.length,31);
 assert.ok(Buffer.byteLength(JSON.stringify(all))<=16384);
 assert.ok(Buffer.byteLength(all.timeline.guidance)<1500);
 const mixed=await lookup(incidentId);
 await write('incident.update',{incidentId,incident:{...mixed.value,continuation:[newest.current,newest.history]},evidence});
 const one=ok(await invoke('workspace_read',crowded));
 assert.match(one.timeline.guidance,/recorded again/);
 assert.ok(one.timeline.guidance.includes(newest.current.id));
 assert.equal(one.omittedRefs.length,31);
 assert.ok(Buffer.byteLength(JSON.stringify(one))<=16384);
 assert.ok(Buffer.byteLength(one.timeline.guidance)<1500);
});
