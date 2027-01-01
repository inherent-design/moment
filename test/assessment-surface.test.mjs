import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {promisify} from 'node:util';
import test from 'node:test';
import Ajv from 'ajv/dist/2020.js';
import {Client} from '@modelcontextprotocol/client';
import {StdioClientTransport} from '@modelcontextprotocol/client/stdio';
import {bindingMap} from '../runtime/bindings.mjs';
import {documentedSchema} from '../runtime/documented-schema.mjs';
import {recordSchema,validRecord,projectionSchema} from '../runtime/evidence-records.mjs';
import {projectMatrix} from '../runtime/matrix-projection.mjs';
import {matrixView} from '../runtime/matrix.mjs';
import {digest} from '../runtime/json.mjs';
import {cli} from './daemon-fixture.mjs';
import {assessmentFixture} from './assessment-fixture.mjs';
import {selectionFixture,pin,ok} from './selection-fixture.mjs';

const app=(root,...args)=>promisify(execFile)(process.execPath,[cli.pathname,...args],{
 env:{...process.env,MOMENT_HOME:root},timeout:20000,maxBuffer:2097152});
const save=(root,name,value)=>{
 const path=join(root,name+'.json');
 writeFileSync(path,JSON.stringify(value),{mode:0o600,flag:'wx'});
 return path;
};

test('CLI, authorized MCP and a second guarded read agree on selection, comparison, originals and later refusal',async t=>{
 const f=await selectionFixture(t),d=await assessmentFixture(f),request=await d.prepare(),{root,target}=f;
 const transport=new StdioClientTransport({command:process.execPath,args:[cli.pathname,'mcp'],env:{...process.env,MOMENT_HOME:root},stderr:'pipe',maxBufferSize:1048576});
 const client=new Client({name:'independent-review',version:'1'});
 t.after(()=>client.close());
 await client.connect(transport);
 const invoke=async(operation,input)=>{
  const reply=await client.callTool({name:bindingMap.get(operation).mcpName,arguments:input});
  assert.deepEqual(JSON.parse(reply.content[0].text),reply.structuredContent);
  assert.equal(reply.structuredContent.operation,operation);
  assert.equal(reply.isError,!reply.structuredContent.result.ok);
  return reply.structuredContent.result;
 };
 const tool=(await client.listTools()).tools.find(x=>x.name===bindingMap.get('matrix.assess').mcpName);
 assert.equal(tool.annotations.readOnlyHint,true);
 assert.match(tool.description,/selection.digest/);
 const first=ok(await invoke('workspace.read',{target,select:{}}));
 const show=['show',target.incidentId,'--context',target.contextId,'--select'];
 assert.deepEqual(ok(JSON.parse((await app(root,...show,'--json')).stdout)),first);
 const {point}=first.returnPoint;
 const plain=(await app(root,...show)).stdout;
 for(const text of [point.decision,...point.holds,point.next,point.previous.id,request.select.expected])assert.ok(plain.includes(text),text);
 const original=[...show,'--at',first.selection.digest,'--original',point.previous.id,'--json'];
 const previous=ok(JSON.parse((await app(root,...original)).stdout));
 assert.deepEqual(previous.records.map(r=>r.record.digest),[point.previous.digest]);
 const live=ok(await f.reader.call('matrix.assess',request)),wire=ok(await invoke('matrix.assess',request));
 assert.deepEqual(wire,live);
 const assess=['matrix','assess','--file',save(root,'request',request)];
 assert.deepEqual(JSON.parse((await app(root,...assess,'--json')).stdout),wire);
 const named=['matrix','assess','--context',target.contextId,'--incident',target.incidentId,'--at',request.select.expected,'--candidate',request.candidate.id,'--receiver',request.receiver,'--json'];
 assert.deepEqual(JSON.parse((await app(root,...named)).stdout),wire);
 assert.deepEqual(JSON.parse((await app(root,...named,'--cell','pair')).stdout).rows,[wire.rows[0]]);
 const text=(await app(root,...assess)).stdout;
 for(const line of [wire.receiver,'Earlier fail',d.observation.measured,'readiness qualifiable','local · active','server · unknown',d.use.check,'Acceptance unassessed'])assert.ok(text.includes(line),line);
 const paths=['matrix','project','--file',save(root,'snapshot',d.matrixValue),'--assessment',save(root,'value',live)];
 const projected=JSON.parse((await app(root,...paths)).stdout);
 assert.deepEqual(projected,projectMatrix(d.matrixValue,live));
 const v1=await app(root,...paths,'--v1');
 assert.deepEqual(JSON.parse(v1.stdout),d.matrixValue);
 for(const loss of projected.outsideV1)assert.ok(v1.stderr.includes(loss));
 await f.amend({decision:'Hold for correction'});
 assert.equal((await invoke('matrix.assess',request)).error.code,'REVISION_CONFLICT');
 for(const args of [original,[...assess,'--json'],named])
  await assert.rejects(app(root,...args),e=>e.code===1&&JSON.parse(e.stdout).error.code==='REVISION_CONFLICT');
});

test('a brief and a checkout-bound assessment return the same decision with its independent hold',async t=>{
 const f=await selectionFixture(t),{root}=f,{target,checkout}=await f.register(),d=await assessmentFixture(f);
 const request=await d.prepare(d.candidate,{body:{report:'x'.repeat(18000)}});
 const show=['show',target.incidentId,'--context',target.contextId,'--checkout',checkout.location];
 const bound=[...show,'--host-context',checkout.contextId,'--select'];
 const packet=ok(JSON.parse((await app(root,...bound,'--json')).stdout));
 const {point}=packet.returnPoint;
 assert.equal(packet.selection.checkout.kind,'directory');
 assert.notEqual(packet.selection.digest,request.select.expected);
 const brief=(await app(root,...show,'--brief')).stdout;
 assert.ok(Buffer.byteLength(brief)<=2048);
 for(const text of [point.decision,...point.holds])assert.ok(brief.includes(text));
 const selected={...request,target,select:{checkout,expected:packet.selection.digest}};
 const result=JSON.parse((await app(root,'matrix','assess','--file',save(root,'bound',selected),'--json')).stdout);
 assert.deepEqual(result,ok(await f.reader.call('matrix.assess',selected)));
 const original=[...bound,'--at',packet.selection.digest,'--original',point.previous.id,'--json'];
 assert.equal(ok(JSON.parse((await app(root,...original)).stdout)).records[0].record.digest,point.previous.digest);
 await assert.rejects(app(root,...bound,'--at',request.select.expected,'--json'),
  e=>e.code===1&&JSON.parse(e.stdout).error.code==='REVISION_CONFLICT');
});

test('versioned records and offline associations preserve strict originals and scope',async t=>{
 const f=await selectionFixture(t),d=await assessmentFixture(f),request=await d.prepare();
 const packet=ok(await f.read({select:{}})),result=ok(await f.reader.call('matrix.assess',request));
 const fixtures={return:packet.returnPoint.point,candidate:d.candidate,observation:d.observation,exercise:d.exercise,activity:d.activity};
 for(const [name,value] of Object.entries(fixtures)){
  const doc=recordSchema(name),valid=new Ajv().compile(doc);
  assert.equal(valid(value),true,name);
  assert.equal(validRecord(name,value),true,name);
  assert.equal(valid({...value,$schema:'injected'}),false);
  assert.equal(valid({...value,kind:'moment.'+name+'/2'}),false);
  for(const def of [doc,...Object.values(doc.$defs??{})])
   for(const field of Object.values(def.properties??{}))assert.ok(field.description);
 }
 const when=observedAt=>validRecord('activity',{...d.activity,observedAt});
 for(const suffix of ['Z','.1Z','.25Z','.125Z'])assert.equal(when('2026-01-01T01:02:03'+suffix),true);
 assert.equal(when('2026-02-30T00:00:00Z'),false);
 assert.equal(validRecord('candidate',{...d.candidate,inputs:[d.candidate.inputs[0],{...d.candidate.inputs[0],value:digest(2)}]}),false);
 assert.equal(validRecord('candidate',{...d.candidate,uses:[d.use,{...d.use,check:'Other check'}]}),false);
 assert.equal(validRecord('return',{...fixtures.return,decision:'   '}),false);
 const operations=[['workspace.read',{target:f.target,select:{}},packet],['matrix.assess',request,result]];
 for(const [name,input,output] of operations)for(const [side,value] of [['input',input],['output',output]]){
  const doc=documentedSchema(name,side),valid=new Ajv().compile(doc);
  assert.ok(doc.$comment.includes(bindingMap.get(name)[side+'Schema'].ref.digest));
  assert.equal(valid(value),true,JSON.stringify(valid.errors));
  assert.equal(valid({...value,accepted:true}),false);
 }
 const before=projectMatrix(d.matrixValue);
 assert.ok(before.cells.every(c=>c.stage==='implemented'&&c.readiness==='unknown'&&!c.runtimes.length));
 const partial=ok(await f.reader.call('matrix.assess',{...request,cell:'pair'}));
 const after=projectMatrix(d.matrixValue,partial);
 const projection=projectionSchema();
 assert.equal(new Ajv().compile(projection)(after),true);
 for(const def of [projection,...Object.values(projection.$defs??{})])
  for(const field of Object.values(def.properties??{}))assert.ok(field.description);
 const reported=after.cells.find(c=>c.id==='pair').runtimes;
 assert.equal(reported[0].observedAt,d.activity.observedAt,'an offline display must preserve when activity was observed');
 assert.deepEqual(reported[0].observation,partial.rows[0].runtimes[0].source.pin);
 assert.deepEqual(reported[1],{name:'dev',reported:'unknown'});
 assert.equal(after.artifact,result.artifact);
 assert.equal(after.selection,result.selection.digest);
 const adverse=projectMatrix(d.matrixValue,result).cells.find(c=>c.id==='reader');
 assert.equal(adverse.applicability,'matches');
 assert.equal(adverse.outcome,'fail');
 const changed=await d.assess(d.change({criterion:digest('stricter')}));
 const delivery=projectMatrix(d.matrixValue,changed).cells.find(c=>c.id==='delivery');
 assert.equal(delivery.applicability,'matches');
 assert.deepEqual(delivery.recheckPath,['delivery','display','pair']);
 assert.equal(after.cells.find(c=>c.id==='pair').stage,'qualifiable');
 assert.equal(after.cells.find(c=>c.id==='control').comparison,'omitted');
 assert.equal(after.cells.find(c=>c.id==='unseen').comparison,'unexamined');
 assert.throws(()=>matrixView(after));
 assert.throws(()=>matrixView({...d.matrixValue,readiness:'ready'}));
 assert.throws(()=>projectMatrix(d.matrixValue,{...result,matrixDigest:digest('elsewhere')}));
 assert.throws(()=>projectMatrix(d.matrixValue,{...partial,omitted:[]}));
 assert.equal(matrixView(d.matrixValue).digest,after.matrixDigest);
 const undated=structuredClone(partial);
 delete undated.rows[0].runtimes[0].observedAt;
 assert.throws(()=>projectMatrix(d.matrixValue,undated));
 const stale=structuredClone(result);
 stale.rows[0].review.verdict='hold';
 assert.throws(()=>projectMatrix(d.matrixValue,stale));
});

test('independent CLI, stdio and explicit documented readers agree with native notice and challenge',async t=>{
 const f=await selectionFixture(t),{root,target}=f;
 const session={runtimeId:'codex',sessionId:randomUUID()};
 await f.call('memory.focus',{session,idempotencyKey:randomUUID(),expectedFocusRevision:0,action:{kind:'select',purposeKey:'default',work:target}});
 const d=await assessmentFixture(f),candidate=await f.put(d.candidate);
 const witness=await f.put({...d.observation,outcome:'fail',inputs:d.candidate.inputs,evidence:digest('separate observation')});
 await f.amend({sources:[candidate,witness]});
 const {selection}=ok(await f.read({select:{}}));
 const input={target,receiver:'viewer',cell:'pair',candidate:pin(candidate),witness:pin(witness),select:{expected:selection.digest}};
 const client=new Client({name:'review',version:'1'});
 t.after(()=>client.close());
 await client.connect(new StdioClientTransport({command:process.execPath,args:[cli.pathname,'mcp'],env:{...process.env,MOMENT_HOME:root},stderr:'pipe'}));
 const {tools}=await client.listTools(),validator=new Ajv({strict:false});
 assert.ok(!tools.some(x=>x.name==='moment_memory_hook'));
 for(const [id,args,command,expected] of [
  ['matrix.challenge',input,['matrix','challenge','--file',save(root,'challenge',input)],'propose'],
  ['memory.notice.read',{session},['memory','notice','--session',session.sessionId],'changed'],
 ]){
  const tool=tools.find(item=>item.name===bindingMap.get(id).mcpName);
  assert.equal(tool.annotations.readOnlyHint,true);
  const output=ok(await f.reader.call(id,args));assert.equal(output.state,expected);
  const result=await client.callTool({name:tool.name,arguments:args});
  assert.deepEqual(ok(result.structuredContent.result),output);
  assert.deepEqual(JSON.parse(result.content[0].text),result.structuredContent);
  for(const [side,object] of [['input',args],['output',output]]){
   const schema=documentedSchema(id,side);
   assert.ok(validator.validate(schema,object),JSON.stringify(validator.errors));
   assert.equal(validator.validate(schema,{...object,undeclaredProperty:1}),false);
   assert.deepEqual(JSON.parse((await app(root,'agents',id,'--schema',side)).stdout),schema);
  }
  const {stdout}=await app(root,...command,'--json');
  assert.deepEqual(id==='matrix.challenge'?JSON.parse(stdout):ok(JSON.parse(stdout)),output);
  const text=(await app(root,...command)).stdout;
  assert.ok(text.includes(expected));
  if(id==='matrix.challenge')for(const line of [witness.ref.id,'decoder','Do not release','Retain the wet control',d.observation.measured,d.observation.limits])assert.ok(text.includes(line));
  else for(const key of ['id','digest'])assert.ok(text.includes(output.current.returnPoint[key]));
 }
 await f.update({...((await f.call('incident.get',{contextId:target.contextId,incidentId:target.incidentId})).value),purpose:'Changed'});
 const result=await client.callTool({name:bindingMap.get('matrix.challenge').mcpName,arguments:input});
 assert.equal(result.structuredContent.result.error.code,'REVISION_CONFLICT');
});
