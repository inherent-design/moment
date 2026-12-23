// Explicit, account-free protocol test. No inference or primary home access.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,realpathSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {nativeEnvironment,qualifyNative,startNative} from '../verification/native-session.mjs';
import {toolPlan} from '../runtime/operational-commands.mjs';

const root=realpathSync(mkdtempSync(join(tmpdir(),'moment-scope-')));
const workspace=join(root,'work'),env=nativeEnvironment(root),file=join(env.CODEX_HOME,'config.toml');
mkdirSync(workspace,{mode:0o700});
const log=join(root,'calls.jsonl'),servers=['core','design','game'];
const fixture=fileURLToPath(new URL('../verification/scope-catalog.mjs',import.meta.url));
const config=['cli_auth_credentials_store="ephemeral"','web_search="disabled"','project_doc_max_bytes=0','model_reasoning_effort="high"',
  '[features]','shell_tool=false','apps=false','plugins=false','hooks=false','[agents]','enabled=false',
  ...servers.map(k=>'[mcp_servers.'+k+']\ncommand='+JSON.stringify(process.execPath)+'\nargs='+JSON.stringify([fixture,k,log]))].join('\n')+'\n';
writeFileSync(file,config,{mode:0o600});
const {binary,version}=qualifyNative(root,env,workspace);
const options={model:'gpt-6.1-sol',cwd:workspace,approvalPolicy:'never',sandbox:'read-only'};
const cases=[],calls=[],starts=[];
const launch=()=>startNative({binary,env,workspace,onObservation:(method,p)=>{if(method==='turn/started')starts.push(p.threadId);}});
const cli=(program,args)=>execFileSync(program,args,{env,cwd:workspace,encoding:'utf8',timeout:15000});
const proposed=toolPlan('game').config,other=toolPlan('design').config;
let native,passed=false;
const call=(name,args)=>native.call(name,args,12000);
const session=async(method,args)=>(await call('thread/'+method,{...options,...args})).thread.id;
async function verify(name,threadId,disabled){
  const expected=servers.filter(server=>server!==disabled);
  let actual;
  for(let n=0;n<60;n++){
    const page=await call('mcpServerStatus/list',{threadId});
    assert.ok(!page.nextCursor);
    actual=Object.fromEntries(page.data.map(row=>[row.name,Object.keys(row.tools).sort()]));
    if(expected.every(key=>actual[key]?.includes('inspect')))break;
    await wait(100);
  }
  assert.deepEqual(Object.keys(actual).sort(),servers);
  for(const server of servers){
    const invoke=()=>call('mcpServer/tool/call',{threadId,server,tool:'inspect',arguments:{}});
    if(disabled===server){
      assert.deepEqual(actual[server],[]);
      await assert.rejects(invoke(),/rejected mcpServer\/tool\/call \(-32603\)/);
    }else{
      assert.deepEqual(actual[server],['details','inspect']);
      assert.equal((await invoke()).content[0].text,server+':inspect');
      calls.push(server);
    }
  }
  cases.push({name,enabled:expected});
}
try{
  const command=fileURLToPath(new URL('../runtime/cli.mjs',import.meta.url));
  const profile=cli(process.execPath,[command,'tools','plan','--without','design,game','--toml']);
  writeFileSync(join(env.CODEX_HOME,'focus.config.toml'),profile,{mode:0o600});
  const configured=args=>JSON.parse(cli(binary,[...args,'mcp','list','--json'])).filter(row=>row.enabled).map(row=>row.name).sort();
  assert.deepEqual(configured([]),servers);
  assert.deepEqual(configured(['--profile','focus']),['core']);
  native=await launch();
  const parent=await session('start',{ephemeral:false,config:proposed});
  const control=await session('start',{ephemeral:true,config:{}});
  assert.notEqual(parent,control);
  await verify('new',parent,'game');await verify('sibling',control);
  await call('thread/inject_items',{threadId:parent,items:[{type:'message',role:'user',content:[{type:'input_text',text:'Synthetic fork fixture.'}]}]});
  const fork={threadId:parent,ephemeral:false,excludeTurns:true,deferGoalContinuation:false,attachToSource:false};
  const implicit=await session('fork',fork),explicit=await session('fork',{...fork,config:other});
  assert.equal(new Set([implicit,explicit,parent,control]).size,4);
  await verify('implicit fork',implicit);await verify('explicit fork',explicit,'design');
  assert.equal(await session('resume',{threadId:parent,config:other}),parent);
  await verify('already loaded',parent,'game');
  await verify('sibling after',control);
  await assert.rejects(session('start',{ephemeral:true,config:toolPlan('missing').config}),/rejected thread\/start \(-32600\)/);
  for(const [name,override] of [['cold implicit',undefined],['cold explicit',other]]){
    await native.close();native=await launch();
    assert.equal(await session('resume',{threadId:parent,...(override?{config:override}:{})}),parent);
    await verify(name,parent,override?'design':undefined);
  }
  await native.close();native=undefined;
  const observed=readFileSync(log,'utf8').trim().split('\n').map(line=>JSON.parse(line)).filter(x=>x.event==='called');
  assert.deepEqual(observed.map(row=>row.name+':'+row.tool),calls.map(name=>name+':inspect'));
  assert.deepEqual(starts,[]);assert.equal(readFileSync(file,'utf8'),config);
  assert.equal(existsSync(join(env.CODEX_HOME,'auth.json')),false);
  console.log(JSON.stringify({version,cases,observedCalls:calls.length,turns:starts.length,profile:['core'],baseUnchanged:true}));
  passed=true;
}finally{
  if(native)await native.close();
  if(passed)rmSync(root,{recursive:true,force:true});
  else console.error('Retained scope fixture at '+root);
}
