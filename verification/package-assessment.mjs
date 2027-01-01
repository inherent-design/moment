import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {digest} from '../runtime/json.mjs';

// Continue only the disposable handoff in check-package. Compare independently
// installed readers, including an earlier negative and a later correction.
export async function qualifyPackagedAssessment({recipient,domain,client,command,validate,records,snapshot,initial}){
 const {target}=snapshot,{systemId,contextId,incidentId}=target;
 const ref=id=>({systemId,contextId,id});
 const call=async(op,args)=>{
  const reply=await domain.call(op,args);
  assert.ok(reply.ok,op+' '+JSON.stringify(reply.error));
  return reply.value;
 };
 const revision=async()=>(await call('context.get',{contextId})).revision;
 const put=async(op,changes,expectedRevision)=>call(op,{contextId,expectedRevision,idempotencyKey:randomUUID(),...changes});
 const document={type:'object',additionalProperties:true};
 const schema={name:'package.evidence',version:'1',digest:digest(document)};
 const evidence={sources:[],method:'Observed by the package recipient',artifactDigests:[]};
 await put('schema.publish',{schema,document},await revision());
 const record=async(value,id=randomUUID())=>{
  const record={kind:'atom',id,schema,value};
  const assertion={id:randomUUID(),record:ref(id),evidence:{...evidence,artifactDigests:[value.evidence??digest(value)]}};
  const write=await put('graph.transact',{changes:[{kind:'record.put',record},{kind:'assertion.put',assertion}]},await revision());
  return {id,digest:digest(record),revision:write.revision};
 };
 const matrix=await record(snapshot),cell=snapshot.cells[0].id,receiver='installed';
 const artifact=digest('private-artifact'),recipe=digest('decode'),criterion=digest('preserve-decision');
 const inputs=[{name:'payload',meaning:digest('schema-v1'),value:digest('prior')}];
 const observation={kind:'moment.observation/1',target,matrix,cell,receiver,artifact,inputs,recipe,criterion,
  outcome:'fail',measured:'Decoder lost a retained duty',limits:'Single synthetic packet',evidence:digest('adverse')};
 assert.ok(records.observation(observation));
 const prior=await record(observation);
 const candidate={kind:'moment.candidate/1',target,matrix,artifact,inputs,uses:[{cell,receiver,recipe,criterion,
  dimensions:['payload'],observation:prior,runtimes:[],check:'Check the next duty in the installed reader'}]};
 assert.ok(records.candidate(candidate));
 const source=await record(candidate),id=randomUUID(),incident={...initial,continuation:[ref(id)]};
 const witness=await record({...observation,evidence:digest('separate receipt'),inputs:[...inputs,
  {name:'second-file',meaning:digest('manifest'),value:digest('observed')} ]});
 const session={runtimeId:'codex',sessionId:randomUUID()};
 await call('memory.focus',{session,idempotencyKey:randomUUID(),expectedFocusRevision:0,action:{kind:'select',purposeKey:'default',work:target}});
 const point={kind:'moment.return/1',target,incidentRevision:await revision()+2,incidentDigest:digest(incident),
  decision:'Review the adverse case',holds:['Keep the original'],next:'Check the retained duty',previous:null,sources:[source,witness]};
 assert.ok(records.return(point));
 const head=await record({returnPoint:point,report:'a'.repeat(18000)},id);
 await put('incident.update',{incidentId,incident,evidence},head.revision);
 const first=await call('workspace.read',{target,select:{}});
 assert.deepEqual(first.omittedRefs,[ref(id)]);
 assert.deepEqual(first.returnPoint.point,point);
 const show=['show',incidentId,'--context',contextId,'--select'];
 assert.deepEqual(JSON.parse(command([...show,'--json'])).value,first);
 assert.match(command(show),/Keep the original/);
 const req={target,select:{expected:first.selection.digest},candidate:source,receiver};
 assert.ok(validate['matrix.assess'].input(req));
 const result=await call('matrix.assess',req);
 assert.equal(result.rows[0].applicability,'matches');
 assert.equal(result.rows[0].observation.outcome,'fail');
 assert.equal(result.rows[0].readiness,'unknown');
 assert.ok(validate['matrix.assess'].output(result));
 const mcp=()=>client.callTool({name:'moment_matrix_assess',arguments:req});
 assert.deepEqual((await mcp()).structuredContent.result.value,result);
 const cli=command(['matrix','assess','--context',contextId,'--incident',incidentId,'--at',req.select.expected,'--candidate',source.id,'--receiver',receiver,'--json']);
 assert.deepEqual(JSON.parse(cli),result);
 const challenge={...req,cell,witness};
 assert.ok(validate['matrix.challenge'].input(challenge));
 const checked=await call('matrix.challenge',challenge);
 assert.equal(checked.state,'propose');
 assert.deepEqual(checked.undeclared,['second-file']);
 assert.deepEqual(checked.holds,point.holds);
 assert.ok(validate['matrix.challenge'].output(checked));
 const path=join(recipient,'challenge.json');
 writeFileSync(path,JSON.stringify(challenge),{flag:'wx'});
 assert.deepEqual(JSON.parse(command(['matrix','challenge','--file',path,'--json'])),checked);
 const challenged=()=>client.callTool({name:'moment_matrix_challenge',arguments:challenge});
 assert.deepEqual((await challenged()).structuredContent.result.value,checked);
 assert.ok(validate['memory.notice.read'].input({session}));
 const noticed=await call('memory.notice.read',{session});
 assert.equal(noticed.state,'changed');
 assert.equal(noticed.enabled,false);
 assert.equal(noticed.current.revision,point.incidentRevision);
 assert.ok(validate['memory.notice.read'].output(noticed));
 assert.deepEqual(JSON.parse(command(['memory','notice','--session',session.sessionId,'--json'])).value,noticed);
 assert.deepEqual((await client.callTool({name:'moment_memory_notice_read',arguments:{session}})).structuredContent.result.value,noticed);
 const matrixPath=join(recipient,'prior.moment.matrix.json'),reportPath=join(recipient,'reviewed.json');
 writeFileSync(matrixPath,JSON.stringify(snapshot),{flag:'wx'});
 writeFileSync(reportPath,cli,{flag:'wx'});
 const project=['matrix','project','--file',matrixPath,'--assessment',reportPath];
 const projected=JSON.parse(command(project));
 assert.ok(records.projection(projected));
 const selected=projected.cells.find(c=>c.id===cell);
 assert.equal(selected.outcome,'fail');
 assert.equal(selected.applicability,'matches');
 assert.equal(projected.selection,req.select.expected);
 assert.deepEqual(JSON.parse(command([...project,'--v1'])),snapshot);
 assert.equal(await revision(),point.incidentRevision);
 await put('incident.update',{incidentId,incident:{...incident,purpose:'Hold for another review'},evidence},point.incidentRevision);
 assert.equal((await mcp()).structuredContent.result.error.code,'REVISION_CONFLICT');
 assert.equal((await challenged()).structuredContent.result.error.code,'REVISION_CONFLICT');
 const amended=await call('workspace.read',{target});
 assert.deepEqual(amended.returnPoint,{state:'changed',source:head});
}
