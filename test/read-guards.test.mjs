import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { ReadGuards } from '../runtime/read-guards.mjs';
import { request } from '../runtime/client.mjs';
import { createService } from '../runtime/service.mjs';
import { execFileSync } from 'node:child_process';
import { cli, start, stop } from './daemon-fixture.mjs';
import { limits as contextLimits } from './helpers.mjs';

function fixture(t) {
  // Darwin limits socket paths to 103 bytes, including in long CI homes.
  const root=mkdtempSync(join(realpathSync('/tmp'),'mr-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  return root;
}
function reachable(path) {
  return new Promise(resolve=>{
    const socket=createConnection(path);
    function done(ok){socket.destroy();resolve(ok);}
    socket.setTimeout(1000,()=>done(false));
    socket.once('connect',()=>done(true));
    socket.once('error',()=>done(false));
  });
}

test('local guards share one scope, isolate viewers and cap outstanding listeners',{skip:process.platform!=='darwin'},async t=>{
  const root=fixture(t),guards=new ReadGuards(root);
  t.after(()=>guards.close());
  const get=()=>guards.issue('one',7,'owner');
  chmodSync(root,0o750);assert.equal(get(),undefined);
  chmodSync(root,0o700);
  const a=get(),b=guards.issue('one',7,'peer'),c=guards.issue('one',7,'peer','other'),d=guards.issue('two',7,'owner');
  assert.equal(get(),a);
  assert.equal(new Set([a,b,c,d]).size,4);
  assert(await reachable(join(root,a)));
  for(let i=0;i<60;i++)assert(guards.issue('two',7,'additional-'+i));
  assert.equal(guards.issue('three',1,'owner'),undefined);
  assert.equal(get(),a);
  guards.invalidate('one');
  for(const name of [a,b,c])assert(!await reachable(join(root,name)));
  assert(await reachable(join(root,d)));
  const replacement=get();assert(replacement && replacement!==a);
  guards.close();
  assert.equal(get(),undefined);
  assert(!existsSync(join(root,replacement)));
});

test('only a newly launched service takes the explicit macOS read guard setting',async t=>{
  const root=fixture(t),contextId=randomUUID();
  const action=(command,flag)=>{
    const env={...process.env,MOMENT_HOME:root};
    if(flag===undefined)delete env.MOMENT_LOCAL_READ_GUARDS;
    else env.MOMENT_LOCAL_READ_GUARDS=flag;
    const result=JSON.parse(execFileSync(process.execPath,[cli.pathname,command,'--json'],{env,timeout:30000}));
    assert.equal(result.ok,true);
    return result.value;
  };
  const observe=async enabled=>{
    let name;
    const read=await request(root,'context.get',{contextId},{onReadGuard:value=>{name=value;}});
    assert.equal(read.result?.ok,true);
    if(!enabled||process.platform!=='darwin')return assert.equal(name,undefined);
    assert.match(name,/^r-[0-9a-f]{32}$/);
    assert.ok(await reachable(join(root,'runtime',name)));
  };
  try{
    const first=action('start');
    const created=await request(root,'context.create',{id:contextId,label:'Local reader',bootstrapProfile:'owner-local',idempotencyKey:randomUUID(),limits:contextLimits});
    assert.equal(created.result?.ok,true);
    await observe(false);
    assert.equal(action('start','1').health.instanceId,first.health.instanceId);
    await observe(false);
    action('restart','1');
    await observe(true);
    action('restart','true');
    await observe(false);
    assert.ok(action('stop').retired);
    action('start','1');
    await observe(true);
    assert.ok(action('stop').retired);
    // A client can opt in to requesting guards without choosing the
    // startup settings of the shared service it wakes on demand.
    const prior=process.env.MOMENT_LOCAL_READ_GUARDS;
    try{
      process.env.MOMENT_LOCAL_READ_GUARDS='1';
      assert.ok((await createService({root}).ensure()).ok);
      await observe(false);
    }finally{
      if(prior===undefined)delete process.env.MOMENT_LOCAL_READ_GUARDS;
      else process.env.MOMENT_LOCAL_READ_GUARDS=prior;
    }
  }finally{assert.ok(action('stop').retired);}
});

test('a real grant revocation or server loss closes the named reader before reuse',{skip:process.platform!=='darwin'},async t=>{
  const root=fixture(t),limits={concurrentExecutions:1,cpuMillis:1000,memoryBytes:1000,outputBytes:1000,modelTokens:0,apiSpendMicrounits:0,currency:'USD'};
  const prior=process.env.MOMENT_LOCAL_READ_GUARDS;
  process.env.MOMENT_LOCAL_READ_GUARDS='1';
  t.after(()=>{if(prior===undefined)delete process.env.MOMENT_LOCAL_READ_GUARDS;else process.env.MOMENT_LOCAL_READ_GUARDS=prior;});
  let child=await start(root);
  t.after(async()=>{if(child.exitCode===null && child.signalCode===null)await stop(child);});
  const { issueCredential }=await import('../runtime/credentials.mjs');
  const call=async(method,params)=>{ const reply=await request(root,method,params);assert.ok(!reply.error,JSON.stringify(reply));return reply.result; };
  const contextId=randomUUID();
  await call('context.create',{ id:contextId,label:'Delegation',bootstrapProfile:'owner-local',idempotencyKey:'create',limits });
  const write=async(method,input)=>{
    const context=(await call('context.get',{ contextId })).value;
    return call(method,{ contextId,expectedRevision:context.revision,idempotencyKey:randomUUID(),...input });
  };
  const context=(await call('context.get',{ contextId })).value;
  const original=(await call('control.get',{ contextId,ref:context.policy })).value.value;
  const policy={ ...original,id:randomUUID(),rules:[...original.rules,{ id:'delegates',effect:'permit',actions:['context.get'],when:{ kind:'equal',left:{ kind:'literal',value:true },right:{ kind:'literal',value:true } } }] };
  const candidate=(await write('policy.publish',{ policy })).value;
  assert.equal((await write('policy.activate',{ policy:candidate.ref,evidence:{ sources:[],method:'operator-approved',artifactDigests:[] } })).ok,true);
  const principalId=randomUUID();
  const grant=(await write('grant.issue',{ grant:{ id:randomUUID(),principalId,actions:['context.get'],incidentIds:'all',resourceRefs:[],delegable:false,limits } })).value;
  const credentialFile=issueCredential(root,principalId,{ [contextId]:grant.ref });

  const guards=[];
  const read=(options={})=>request(root,'context.get',{contextId},{...options,onReadGuard:name=>guards.push(join(root,'runtime',name))});
  const bare=await request(root,'context.get',{contextId});
  assert.equal(bare._meta,undefined);
  assert.deepEqual((await read()).result,bare.result);
  assert.equal((await read({credentialFile})).result.ok,true);
  assert.equal(guards.length,2);assert.notEqual(guards[0],guards[1]);
  for(const path of guards)assert(await reachable(path));
  assert.equal((await write('grant.revoke',{grant:grant.ref,reason:'revoked'})).ok,true);
  for(const path of guards)assert(!await reachable(path));
  assert.equal((await read({credentialFile})).result.error.code,'FORBIDDEN');
  assert.equal(guards.length,2);
  await read();assert(await reachable(guards[2]));
  await stop(child,'SIGKILL');
  assert(!await reachable(guards[2]));
  child=await start(root);
  await read();assert(await reachable(guards[3]));
  assert.notEqual(guards[2],guards[3]);assert(!await reachable(guards[2]));
  assert.equal((await read({credentialFile})).result.error.code,'FORBIDDEN');
});

test('a live listener cannot stand in for history or a moving clock',{skip:process.platform!=='darwin'},async t=>{
  const root=fixture(t),limits={concurrentExecutions:1,cpuMillis:1000,memoryBytes:1000,outputBytes:1000,modelTokens:0,apiSpendMicrounits:0,currency:'USD'};
  const prior=process.env.MOMENT_LOCAL_READ_GUARDS;
  process.env.MOMENT_LOCAL_READ_GUARDS='1';
  t.after(()=>{if(prior===undefined)delete process.env.MOMENT_LOCAL_READ_GUARDS;else process.env.MOMENT_LOCAL_READ_GUARDS=prior;});
  let child=await start(root);
  t.after(async()=>{if(child.exitCode===null && child.signalCode===null)await stop(child);});
  const { issueCredential }=await import('../runtime/credentials.mjs');
  const call=async(method,params)=>{ const reply=await request(root,method,params);assert.ok(!reply.error,JSON.stringify(reply));return reply.result; };
  const contextId=randomUUID();
  await call('context.create',{ id:contextId,label:'Delegation',bootstrapProfile:'owner-local',idempotencyKey:'create',limits });
  const write=async(method,input)=>{
    const context=(await call('context.get',{ contextId })).value;
    return call(method,{ contextId,expectedRevision:context.revision,idempotencyKey:randomUUID(),...input });
  };
  const context=(await call('context.get',{ contextId })).value;
  const original=(await call('control.get',{ contextId,ref:context.policy })).value.value;
  const observations={};
  const read=async(key,args={},credentialFile)=>{
    let issued;
    const reply=await request(root,'context.get',{contextId,...args},{credentialFile,onReadGuard:name=>{issued=name;}});
    assert.equal(reply.result.ok,true,JSON.stringify(reply.result));
    observations[key]=!!issued;
    return reply.result.value;
  };
  await read('plain');
  const allow={id:'delegates',effect:'permit',actions:['context.get'],when:{kind:'equal',left:{kind:'literal',value:true},right:{kind:'literal',value:true}}};
  const activate=async rule=>{
    const policy={...original,id:randomUUID(),rules:[...original.rules,rule]};
    const stored=await write('policy.publish',{policy});
    assert.equal(stored.ok,true,JSON.stringify(stored));
    assert.equal((await write('policy.activate',{policy:stored.value.ref,evidence:{sources:[],method:'operator-approved',artifactDigests:[]}})).ok,true);
  };
  await activate(allow);
  assert.equal((await read('historical',{atRevision:context.revision})).revision,context.revision);
  for(const key of ['expires','deadline']){
    const principalId=randomUUID(),end=new Date(Date.now()+60000).toISOString();
    const grant={id:randomUUID(),principalId,actions:['context.get'],incidentIds:'all',resourceRefs:[],delegable:false,limits,...(key==='expires'?{expiresAt:end}:{limits:{...limits,deadline:end}})};
    const made=await write('grant.issue',{grant});assert.ok(made.ok,JSON.stringify(made));
    await read(key,{},issueCredential(root,principalId,{[contextId]:made.value.ref}));
  }
  const clock={kind:'binding',name:'now'};
  await activate({...allow,when:{kind:'all',terms:[{kind:'equal',left:clock,right:clock}]}});
  await read('clock');
  assert.deepEqual(observations,{plain:true,historical:false,expires:false,deadline:false,clock:false});
});
