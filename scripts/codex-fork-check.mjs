// Opt-in compatibility observation. No primary session, login, inference or active goal.
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {assertCodexThread} from '../runtime/codex-api.mjs';
import {nativeEnvironment,qualifyNative,startNative} from '../verification/native-session.mjs';

const root=realpathSync(mkdtempSync(join(tmpdir(),'moment-fork-')));
const workspace=join(root,'workspace'),env=nativeEnvironment(root);
mkdirSync(workspace,{mode:0o700});
writeFileSync(join(env.CODEX_HOME,'config.toml'),[
  'cli_auth_credentials_store="ephemeral"','web_search="disabled"','model_reasoning_effort="high"',
  '[features]','shell_tool=false','apps=false','plugins=false','hooks=false','[agents]','enabled=false',''
].join('\n'),{mode:0o600});
const {binary,version}=qualifyNative(root,env,workspace);
const startSchema=JSON.parse(readFileSync(join(root,'schema/v2/ThreadStartParams.json')));
const requests={cwd:workspace,approvalPolicy:'never',sandbox:'read-only',model:'gpt-6.1-sol',
  baseInstructions:'Private protocol observation only.',developerInstructions:'No work is assigned.'};
const report={version,isolatedDynamicTools:'not-advertised'};
const starts=[];
const server=await startNative({binary,env,workspace,onObservation:(name,p)=>{
  if(name==='turn/started')starts.push(p.threadId);
}});
try{
  const call=server.call,goal=async threadId=>(await call('thread/goal/get',{threadId})).goal;
  function check(answer){
    assertCodexThread(answer,{...requests,version});
    assert.equal(answer.cwd,workspace);
    assert.equal(answer.reasoningEffort,'high');
    assert.equal(answer.thread.status.type,'idle');
    return answer.thread.id;
  }
  if(startSchema.properties.isolatedDynamicTools){
    const isolated=await call('thread/start',{...requests,ephemeral:true,environments:[],selectedCapabilityRoots:[],isolatedDynamicTools:true});
    check(isolated);assert.equal(isolated.thread.ephemeral,true);assert.equal(isolated.isolatedDynamicTools,true);
    report.isolatedDynamicTools='confirmed';
  }
  const parent=check(await call('thread/start',{...requests,ephemeral:false,historyMode:'paginated'}));
  await call('thread/inject_items',{threadId:parent,items:[{type:'message',role:'user',content:[{type:'input_text',text:'Protocol marker only.'}]}]});
  const objective='Private paused fixture. No actions.';
  await call('thread/goal/set',{threadId:parent,objective,status:'paused',origin:'user'});
  const original=await goal(parent);
  assert.equal(original.status,'paused');
  const seen=new Set([parent]);
  for(const deferGoalContinuation of [false,true]){
    const child=await call('thread/fork',{...requests,threadId:parent,excludeTurns:true,deferGoalContinuation});
    const id=check(child);
    assert.ok(!seen.has(id));seen.add(id);
    assert.equal(child.thread.forkedFromId,parent);
    const inherited=await goal(id);
    if(deferGoalContinuation){
      assert.equal(inherited.status,'paused');
      assert.equal(inherited.objective,objective);
    }else assert.equal(inherited,null);
    report[deferGoalContinuation?'deferred':'ordinary']={distinct:true,goal:inherited?.status??null};
  }
  assert.deepEqual(await goal(parent),original);
  assert.deepEqual(starts,[]);
  assert.deepEqual(server.diagnostics().refusedRequests,[]);
  report.originalGoal=original.status;report.turnsStarted=starts.length;
}finally{
  await server.close();
  rmSync(root,{recursive:true,force:true});
}
console.log(JSON.stringify(report));
