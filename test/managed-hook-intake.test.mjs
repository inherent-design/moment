import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,mkdirSync,rmSync,rmdirSync,readFileSync,lstatSync,symlinkSync,existsSync,writeFileSync,renameSync,chmodSync} from 'node:fs';
import net from 'node:net';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import timers from 'node:timers/promises';
import {digest} from '../runtime/json.mjs';
import {enqueueManagedHook,pendingManagedHooks,readManagedHook,acknowledgeManagedHook} from '../runtime/managed-hook-intake.mjs';
import {managedHookContractDigest} from '../runtime/managed-hooks.mjs';
import {publishPrivate} from '../runtime/private-files.mjs';
import {createService} from '../runtime/service.mjs';
import {createClient} from '../runtime/client.mjs';
import {readJsonInput} from '../runtime/input.mjs';
import {ManagedHost} from '../runtime/managed-host.mjs';

function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'moment-hook-intake-'));
 const directory=join(root,'runtime','managed-hook-intake');mkdirSync(directory,{recursive:true,mode:0o700});
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 return {root,directory,lock:join(directory,'.writer')};
}
const input=()=>({id:randomUUID(),configurationDigest:digest('owned-hook-config'),event:{hook_event_name:'PostToolUse',session_id:'owned-native-session'}});
for(const damage of ['ordinal','id','configurationDigest'])test('committed hook '+damage+' must still match its published name',async t=>{
 const f=fixture(t),event=input(),path=await enqueueManagedHook(f.root,event);
 const retained=JSON.parse(readFileSync(path));
 if(damage==='ordinal')retained.ordinal++;
 else retained.input[damage]=damage==='id'?randomUUID():digest('different');
 const bytes=JSON.stringify(retained);writeFileSync(path,bytes);
 assert.throws(()=>readManagedHook(path),{code:'IDENTITY_CONFLICT'});
 assert.throws(()=>acknowledgeManagedHook(path,retained.input),{code:'IDENTITY_CONFLICT'});
 let deliveries=0;
 const host=protocolHost(f.root,async()=>{deliveries++;return {accepted:true};});
 await host.recoverIntake();
 assert.equal(deliveries,0);assert.equal(host.status().heldEvents,1);
 assert.equal(readFileSync(path,'utf8'),bytes);
});
test('a non-string event digest cannot authorize another admission',async t=>{
 const f=fixture(t),path=join(f.directory,'.sequence.json');
 const bytes=JSON.stringify({sequence:1,eventDigest:[digest('not text')]});
 writeFileSync(path,bytes,{mode:0o600});
 await assert.rejects(enqueueManagedHook(f.root,input()),{code:'IDENTITY_CONFLICT'});
 assert.equal(readFileSync(path,'utf8'),bytes);
});
const protocolHost=(root,observeCurrent=async()=>({accepted:true,hookOutput:{}}))=>Object.assign(Object.create(ManagedHost.prototype),{root,intakeProblems:new Map(),closed:false,observeCurrent});

test('a live callback acknowledging a listed event does not leave a phantom recovery hold',async t=>{
 const f=fixture(t),first=input(),second=input(),observed=[];const firstPath=await enqueueManagedHook(f.root,first),secondPath=await enqueueManagedHook(f.root,second);void firstPath;
 let enterFirst,enterSecond,releaseFirst,releaseSecond;const enteredFirst=new Promise(r=>enterFirst=r),enteredSecond=new Promise(r=>enterSecond=r),firstGate=new Promise(r=>releaseFirst=r),secondGate=new Promise(r=>releaseSecond=r);
 const host=protocolHost(f.root,async value=>{observed.push(value.id);if(value.id===first.id){enterFirst();await firstGate;}else{enterSecond();await secondGate;}return {accepted:true,hookOutput:{}};});
 try{
  const live=host.observe(second).then(()=>acknowledgeManagedHook(secondPath,second));await enteredSecond;
  const recovering=host.recoverIntake();releaseSecond();await enteredFirst;assert.equal(await live,true);releaseFirst();await recovering;
  assert.deepEqual(observed,[second.id,first.id]);assert.equal(host.status().pendingEvents,0);assert.equal(host.status().heldEvents,0);assert.deepEqual(host.status().diagnostics,[]);
  await host.recoverIntake();assert.equal(host.status().heldEvents,0);
 }finally{releaseFirst();releaseSecond();}
});

test('an ENOENT raised by domain observation remains held with its original event',async t=>{
 const f=fixture(t),event=input(),path=await enqueueManagedHook(f.root,event),host=protocolHost(f.root,async()=>{throw Object.assign(Error('Owned domain input is missing'),{code:'ENOENT'});});
 await host.recoverIntake();assert.equal(host.status().pendingEvents,1);assert.equal(host.status().heldEvents,1);assert.equal(host.status().diagnostics[0].code,'ENOENT');assert.deepEqual(readManagedHook(path),event);
});

test('actual exclusive publication is busy observation, not a full queue or a persistent recovery fault',async t=>{
 const f=fixture(t),event=input(),host=protocolHost(f.root,async()=>assert.fail('No partial publication may be observed')),original=fs.linkSync;let during,persisted,seen=false;
 fs.linkSync=(from,to,...args)=>{const result=original(from,to,...args);if(to.includes('/event-')){seen=true;during=host.status();host.recoverIntake();persisted=host.intakeProblem;}return result;};syncBuiltinESMExports();
 try{await enqueueManagedHook(f.root,event);}finally{fs.linkSync=original;syncBuiltinESMExports();}
 assert.equal(seen,true);assert.equal(during.diagnostics[0].code,'REVISION_CONFLICT');assert.match(during.diagnostics[0].message,/publication/);assert.equal(persisted,undefined);
 assert.equal(host.status().pendingEvents,1);assert.deepEqual(host.status().diagnostics,[]);
});

test('orphan publication state and unexpected intake entries remain explicit refusals',async t=>{
 const f=fixture(t),host=protocolHost(f.root),name='event-0000000000000001-'+'0'.repeat(64)+'.json.'+randomUUID()+'.publishing';
 writeFileSync(join(f.directory,name),'{}',{mode:0o600});assert.equal(host.status().diagnostics[0].code,'LIMIT_EXCEEDED');assert.equal(existsSync(join(f.directory,name)),true);
 fs.unlinkSync(join(f.directory,name));writeFileSync(join(f.directory,'unknown-input'),'{}',{mode:0o600});mkdirSync(f.lock,{mode:0o700});assert.equal(host.status().diagnostics[0].code,'LIMIT_EXCEEDED');assert.equal(existsSync(join(f.directory,'unknown-input')),true);
});

test('an actual hook reports uncertain publication without calling it a one-second writer wait',async t=>{
 const f=fixture(t);configureHook(f);const staged=join(f.directory,'event-0000000000000001-'+'0'.repeat(64)+'.json.'+randomUUID()+'.publishing');writeFileSync(staged,'{}',{mode:0o600});
 const result=await runHook(f,{hook_event_name:'PostToolUse',session_id:'owned-uncertain-publication'});assert.equal(result.code,0,JSON.stringify(result));
 const message=JSON.parse(result.stdout).systemMessage;assert.match(message,/during intake.*REVISION_CONFLICT.*Reason:.*publication/);assert.doesNotMatch(message,/stayed busy for one second/);assert.equal(existsSync(staged),true);assert.equal(existsSync(join(f.directory,'.sequence.json')),false);
});

test('a consumer cannot remove an enumerated event while a publisher holds the admission fence',async t=>{
 const f=fixture(t),first=input(),second=input(),path=await enqueueManagedHook(f.root,first),original=fs.lstatSync;
 let attempted=false,acknowledged;
 fs.lstatSync=(selected,...args)=>{if(selected===path&&!attempted){attempted=true;acknowledged=acknowledgeManagedHook(path,first);}return original(selected,...args);};syncBuiltinESMExports();
 try{await assert.doesNotReject(enqueueManagedHook(f.root,second));}
 finally{fs.lstatSync=original;syncBuiltinESMExports();}
 assert.equal(attempted,true);assert.equal(acknowledged,false,'Busy publication retains the original for later acknowledgment');
 assert.equal(pendingManagedHooks(f.root).length,2);assert.equal(acknowledgeManagedHook(path,first),true);
 assert.deepEqual(pendingManagedHooks(f.root).map(row=>readManagedHook(row.path)),[second]);
});

test('an observational scan skips a concurrently acknowledged name and still returns its surviving events',async t=>{
 const f=fixture(t),first=input(),second=input(),path=await enqueueManagedHook(f.root,first);await enqueueManagedHook(f.root,second);
 const original=fs.lstatSync;let removed=false;
 fs.lstatSync=(selected,...args)=>{if(selected===path&&!removed){removed=true;acknowledgeManagedHook(path,first);}return original(selected,...args);};syncBuiltinESMExports();
 let rows;try{rows=pendingManagedHooks(f.root);}finally{fs.lstatSync=original;syncBuiltinESMExports();}
 assert.equal(removed,true);assert.deepEqual(rows.map(row=>readManagedHook(row.path)),[second]);
});

test('acknowledgment preserves a busy or substituted writer and never treats deferral as deletion',async t=>{
 const f=fixture(t),event=input(),path=await enqueueManagedHook(f.root,event);mkdirSync(f.lock,{mode:0o700});const held=lstatSync(f.lock);
 assert.equal(acknowledgeManagedHook(path,event),false);assert.equal(lstatSync(f.lock).ino,held.ino);assert.deepEqual(readManagedHook(path),event);
 rmdirSync(f.lock);const outside=join(f.root,'foreign');mkdirSync(outside,{mode:0o700});symlinkSync(outside,f.lock,'dir');
 assert.throws(()=>acknowledgeManagedHook(path,event),{code:'IDENTITY_CONFLICT'});assert.deepEqual(readManagedHook(path),event);
 fs.unlinkSync(f.lock);assert.equal(acknowledgeManagedHook(path,event),true);assert.deepEqual(pendingManagedHooks(f.root),[]);
});

function configureHook(f){
 if(!existsSync(join(f.root,'registry.json')))publishPrivate(join(f.root,'registry.json'),JSON.stringify({formatVersion:1,systemId:randomUUID(),projects:[]}));
 publishPrivate(join(f.root,'runtime','managed-host.json'),JSON.stringify({formatVersion:1,hostId:randomUUID(),contextId:randomUUID(),runtimeId:'codex',contractDigest:managedHookContractDigest,codexHome:join(f.root,'codex'),enabled:true,policyDigest:digest('owned-policy')}));
}
function runHook(f,event){return runProgram(f,'managed-hook.mjs',[],event);}
function runProgram(f,script,args,event){return new Promise((resolve,reject)=>{
 const child=spawn(process.execPath,[new URL('../runtime/'+script,import.meta.url).pathname,...args],{env:{...process.env,MOMENT_HOME:f.root,MOMENT_SESSION_KIND:'work'},stdio:['pipe','pipe','pipe']});
 let stdout='',stderr='';child.stdout.on('data',part=>stdout+=part);child.stderr.on('data',part=>stderr+=part);
 child.stdin.on('error',error=>{if(error.code!=='EPIPE')reject(error);});
 const timeout=setTimeout(()=>child.kill('SIGKILL'),5000),started=performance.now();
 child.once('error',reject);child.once('close',(code,signal)=>{clearTimeout(timeout);resolve({code,signal,stdout,stderr,elapsedMillis:performance.now()-started});});
 child.stdin.end(JSON.stringify(event));
});}

test('ordinary native tool callbacks retain events without probing or starting a service',async t=>{
 for(const hook_event_name of ['PreToolUse','PostToolUse','Stop','SubagentStart','SubagentStop']){
  const f=fixture(t);configureHook(f);writeFileSync(join(f.root,'runtime','moment.sock'),'owned non-socket sentinel',{mode:0o600});
  const result=await runHook(f,{hook_event_name,session_id:'owned-callback-session',hook_event_id:'original-'+hook_event_name});
  assert.equal(result.code,0,JSON.stringify(result));assert.deepEqual(JSON.parse(result.stdout),{},JSON.stringify(result));
  t.diagnostic(JSON.stringify({callback:hook_event_name,elapsedMillis:result.elapsedMillis,retained:true,serviceAccess:false}));
  const rows=pendingManagedHooks(f.root);assert.equal(rows.length,1);assert.equal(readManagedHook(rows[0].path).event.hook_event_name,hook_event_name);
  assert.equal(existsSync(join(f.root,'runtime','store.sqlite')),false);assert.equal(existsSync(join(f.root,'runtime','service.log')),false);
 }
});

test('a recorded pre-tool review runs no optional intake and cannot hide the next live call',async t=>{
 const f=fixture(t);configureHook(f);
 const raw={hook_event_name:'PreToolUse',session_id:'recorded-review',tool_name:'Bash',tool_use_id:'same-call',tool_input:{command:'echo hello'}};
 const review=await runHook(f,{...raw,review_only:true});
 assert.equal(review.code,0);assert.deepEqual(JSON.parse(review.stdout),{});
 assert.equal(pendingManagedHooks(f.root).length,0);
 const actual=await runHook(f,{...raw,hook_event_id:'live-only'});
 assert.equal(actual.code,0);assert.deepEqual(JSON.parse(actual.stdout),{});
 const rows=pendingManagedHooks(f.root);assert.equal(rows.length,1);
 const event=readManagedHook(rows[0].path).event;
 assert.equal(event.tool_use_id,raw.tool_use_id);assert.equal(event.hook_event_id,'live-only');
 assert.equal(event.toolInputDigest,digest(raw.tool_input));
});

test('native tool callbacks reduce bounded large tool replies before journaling while ordinary command input stays bounded',async t=>{
 const f=fixture(t);configureHook(f);const large='PRIVATE_TOOL_REPLY_SENTINEL:'+ 'x'.repeat(2*1048576);
 const raw={hook_event_name:'PostToolUse',session_id:'owned-large-tool-session',hook_event_id:'original-large-tool',tool_name:'owned-tool',tool_input:{instruction:'owned input'},tool_response:large};
 const result=await runHook(f,raw);assert.equal(result.code,0,JSON.stringify(result));assert.deepEqual(JSON.parse(result.stdout),{},JSON.stringify(result));
 const rows=pendingManagedHooks(f.root);assert.equal(rows.length,1);const retained=readManagedHook(rows[0].path);
 assert.equal(retained.event.toolResultDigest,digest(large));assert.equal(retained.event.toolInputDigest,digest(raw.tool_input));
 assert.ok(readFileSync(rows[0].path).length<2048);assert.equal(readFileSync(rows[0].path,'utf8').includes('PRIVATE_TOOL_REPLY_SENTINEL'),false);
 const command=join(f.root,'oversized-command.json');writeFileSync(command,JSON.stringify({large}));await assert.rejects(readJsonInput(command),{code:'LIMIT_EXCEEDED'});
});

test('native raw input above its finite envelope reports the stage and admits no event',async t=>{
 const f=fixture(t);configureHook(f);const result=await runHook(f,{hook_event_name:'PostToolUse',session_id:'owned-too-large-session',tool_response:'x'.repeat(8*1048576)});
 assert.equal(result.code,0,JSON.stringify(result));assert.match(JSON.parse(result.stdout).systemMessage,/native hook input.*8 MiB.*not saved.*LIMIT_EXCEEDED/);
 assert.deepEqual(pendingManagedHooks(f.root),[]);assert.equal(existsSync(join(f.root,'runtime','store.sqlite')),false);
});

test('context callbacks retain the original when delivery stalls or the service cannot be verified',async t=>{
 for(const blocked of ['readiness','delivery','malformed','catalog','identity']){
 const f=fixture(t),children=[],service=createService({root:f.root,onSpawn:child=>children.push(child)}),connections=new Set();let proxy;
 const socket=join(f.root,'runtime','moment.sock'),backend=join(f.root,'runtime','held.sock');let moved=false;
 try{
  const ready=await service.ensure();assert.equal(ready.ok,true,JSON.stringify(ready));configureHook(f);
  let description;
  if(blocked==='catalog'||blocked==='identity'){
   description=await createClient(f.root).call('system.describe',{protocolVersion:'0.1'});
   assert.equal(description.value.instanceId,ready.value.instanceId);
   description.value.catalog.digest='sha256:'+'0'.repeat(64);
   if(blocked==='identity')description.value.instanceId=randomUUID();
  }
  renameSync(socket,backend);moved=true;proxy=net.createServer(front=>{
   connections.add(front);front.on('error',()=>{});front.on('close',()=>connections.delete(front));
   let buffered=Buffer.alloc(0),selected=false;
   front.on('data',part=>{
    if(selected)return;buffered=Buffer.concat([buffered,part]);const lines=buffered.toString().split('\n');if(lines.length<3)return;selected=true;
    const request=JSON.parse(lines[1]);
    if(blocked==='malformed'){front.end(JSON.stringify({jsonrpc:'2.0',id:'not-the-original-request',result:{ok:true,value:{}}})+'\n');return;}
    if(description){
     assert.equal(request.method,'system.describe');
     front.end(JSON.stringify({jsonrpc:'2.0',id:request.id,result:description})+'\n');return;
    }
    if(blocked==='readiness'||request.method==='host.observe')return;
    const back=net.createConnection(backend);connections.add(back);back.on('error',()=>front.destroy());back.on('close',()=>connections.delete(back));
    front.removeAllListeners('data');back.once('connect',()=>{back.write(buffered);front.pipe(back);});back.pipe(front);front.once('close',()=>back.destroy());
   });
  });
  await new Promise((resolve,reject)=>{proxy.once('error',reject);proxy.listen(socket,resolve);});chmodSync(socket,0o600);
  const result=await runHook(f,{hook_event_name:'SessionStart',session_id:'owned-slow-context',hook_event_id:'original-slow-context'});
  assert.equal(result.code,0,JSON.stringify(result));assert.ok(result.elapsedMillis<4500,JSON.stringify(result));
  if(blocked==='malformed')assert.match(JSON.parse(result.stdout).systemMessage,/CAPABILITY_UNAVAILABLE.*Reason:.*readiness response/,JSON.stringify(result));
  else if(description){
   const {systemMessage,hookSpecificOutput}=JSON.parse(result.stdout);
   assert.equal(hookSpecificOutput,undefined);
   assert.match(systemMessage,/saved this hook event.*UNSUPPORTED_VERSION.*Do not repeat/);
   assert.doesNotMatch(systemMessage,/\.\. Continue/);
   if(blocked==='catalog')assert.match(systemMessage,/different catalogs.*same Moment build\. Continue/);
   else assert.doesNotMatch(systemMessage,/different catalogs/);
   const status=await runProgram(f,'cli.mjs',['managed','status','--json']);
   assert.equal(status.code,1);assert.equal(status.stderr,'');
   const {error}=JSON.parse(status.stdout);
   assert.equal(error.code,'CAPABILITY_UNAVAILABLE');
   assert.ok(error.message.includes((await service.inspect()).reason));
   assert.match(error.message,/moment status --details/);
   assert.doesNotMatch(error.message,/before starting/);
   const text=await runProgram(f,'cli.mjs',['managed','status']);
   assert.equal(text.code,1);assert.equal(text.stdout,'');assert.ok(text.stderr.includes(error.message));
  }
  else assert.deepEqual(JSON.parse(result.stdout),{},JSON.stringify(result));
  t.diagnostic(JSON.stringify({blocked,elapsedMillis:result.elapsedMillis,originalRetained:true}));
  const rows=pendingManagedHooks(f.root);assert.equal(rows.length,1);assert.equal(readManagedHook(rows[0].path).event.hook_event_id,'original-slow-context');
 }finally{
  for(const connection of connections)connection.destroy();if(proxy)await new Promise(resolve=>proxy.close(resolve));if(moved)renameSync(backend,socket);
  for(const child of children)if(child.exitCode===null&&child.signalCode===null){const terminal=once(child,'exit');child.kill('SIGTERM');await terminal;}
 }
 }
});

test('concurrent native hook processes wait for intake and retain unique events exactly once',async t=>{
 const f=fixture(t),events=Array.from({length:4},input);mkdirSync(f.lock,{mode:0o700});
 const module=new URL('../runtime/managed-hook-intake.mjs',import.meta.url).href;
 const script=`import {enqueueManagedHook} from ${JSON.stringify(module)};
 process.send({ready:true});
 process.once('message',async()=>{
  process.send({attempt:true});
  try{const path=await enqueueManagedHook(process.argv[1],JSON.parse(process.argv[2]));process.send({ok:true,path});}
  catch(error){process.send({ok:false,code:error.code,message:error.message});}
  finally{process.disconnect();}
 });`;
 const children=[...events,events[0],events[1]].map(event=>{
  const child=spawn(process.execPath,['--input-type=module','-e',script,f.root,JSON.stringify(event)],{stdio:['ignore','ignore','pipe','ipc']});
  let stderr='';child.stderr.on('data',part=>stderr+=part);
  const ready=new Promise(resolve=>child.on('message',value=>{if(value.ready)resolve();}));
  const attempt=new Promise(resolve=>child.on('message',value=>{if(value.attempt)resolve();}));
  let result;child.on('message',value=>{if('ok' in value)result=value;});
  const terminal=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',code=>resolve({code,result,stderr}));});
  return {child,ready,attempt,terminal};
 });
 const timeout=setTimeout(()=>{for(const {child} of children)child.kill('SIGKILL');},10000);
 try{
  await Promise.all(children.map(row=>row.ready));for(const {child} of children)child.send({start:true});
  await Promise.all(children.map(row=>row.attempt));await delay(100);rmdirSync(f.lock);
  const results=await Promise.all(children.map(row=>row.terminal));
  assert.ok(results.every(row=>row.code===0&&row.result?.ok),JSON.stringify(results));
  const rows=pendingManagedHooks(f.root);assert.equal(rows.length,4);
  assert.deepEqual(rows.map(row=>row.ordinal),[1,2,3,4]);
  assert.deepEqual(rows.map(row=>readManagedHook(row.path).id).sort(),events.map(event=>event.id).sort());
  assert.equal(JSON.parse(readFileSync(join(f.directory,'.sequence.json'),'utf8')).sequence,4);
 }finally{clearTimeout(timeout);for(const {child} of children)if(child.exitCode===null)child.kill('SIGKILL');await Promise.allSettled(children.map(row=>row.terminal));}
});

test('a waiting publisher can catch a short gap between consecutive admissions',async t=>{
 const f=fixture(t),event=input();
 const {tryIntakeWriter}=await import('../runtime/managed-hook-gate.mjs');
 // Simulate recurring busy intervals of 47 ms followed by a 3 ms gap.
 // Keep real SQLite reservations, file publication, and sequence checks.
 let time=0,cycle=0,release=tryIntakeWriter(f.directory);
 assert.ok(release);
 const timeout=timers.setTimeout;
 t.mock.method(performance,'now',()=>time);
 timers.setTimeout=async ms=>{
  assert.ok(ms>0);
  time+=ms;
  if(Math.floor(time/50)!==cycle){
   release();cycle++;
   await enqueueManagedHook(f.root,input());
   release=tryIntakeWriter(f.directory);
   assert.ok(release);
  }
  if(time%50>=47){release();release=undefined;}
 };
 syncBuiltinESMExports();
 let path;
 try{path=await enqueueManagedHook(f.root,event);}
 finally{timers.setTimeout=timeout;syncBuiltinESMExports();release?.();}
 assert.ok(time<1000);
 assert.equal(pendingManagedHooks(f.root).length,cycle+1);
 assert.deepEqual(readManagedHook(path),event);
});

test('a retained intake writer times out without stealing its lock or admitting an event',async t=>{
 const f=fixture(t);mkdirSync(f.lock,{mode:0o700});const before=lstatSync(f.lock);
 const started=performance.now();
 await assert.rejects(async()=>enqueueManagedHook(f.root,input()),{code:'REVISION_CONFLICT'});
 assert.ok(performance.now()-started>=900,'Contention must receive the bounded wait before refusal');
 assert.equal(lstatSync(f.lock).ino,before.ino);assert.deepEqual(pendingManagedHooks(f.root),[]);
 assert.throws(()=>readFileSync(join(f.directory,'.sequence.json')),{code:'ENOENT'});
});

test('intake refuses a substituted writer instead of following or removing it',async t=>{
 const f=fixture(t),other=join(f.root,'other');mkdirSync(other);symlinkSync(other,f.lock);
 await assert.rejects(enqueueManagedHook(f.root,input()),{code:'IDENTITY_CONFLICT'});
 assert.equal(lstatSync(f.lock).isSymbolicLink(),true);assert.deepEqual(pendingManagedHooks(f.root),[]);
});

test('actual hook distinguishes unadmitted contention and retains an available terminal event without a service',async t=>{
 const f=fixture(t);publishPrivate(join(f.root,'registry.json'),JSON.stringify({formatVersion:1,systemId:randomUUID(),projects:[]}));
 const config={formatVersion:1,hostId:randomUUID(),contextId:randomUUID(),runtimeId:'codex',contractDigest:managedHookContractDigest,codexHome:join(f.root,'codex'),enabled:true,policyDigest:digest('owned-policy')};
 publishPrivate(join(f.root,'runtime','managed-host.json'),JSON.stringify(config));mkdirSync(f.lock,{mode:0o700});
 const run=()=>new Promise((resolve,reject)=>{
  const child=spawn(process.execPath,[new URL('../runtime/managed-hook.mjs',import.meta.url).pathname],{env:{...process.env,MOMENT_HOME:f.root,MOMENT_SESSION_KIND:'work'},stdio:['pipe','pipe','pipe']});
  let stdout='',stderr='';child.stdout.on('data',part=>stdout+=part);child.stderr.on('data',part=>stderr+=part);
  const timeout=setTimeout(()=>child.kill('SIGKILL'),5000);
  child.once('error',reject);child.once('close',code=>{clearTimeout(timeout);resolve({code,stdout,stderr});});
  child.stdin.end(JSON.stringify({session_id:'owned-terminal-session',hook_event_name:'SessionEnd',hook_event_id:'original-native-end'}));
 });
 const refused=await run();assert.equal(refused.code,0,refused.stderr);
 assert.match(JSON.parse(refused.stdout).systemMessage,/could not save this hook event.*writer stayed busy.*REVISION_CONFLICT/);
 assert.match(JSON.parse(refused.stdout).systemMessage,/moment managed status.*Do not repeat the user operation/);
 assert.deepEqual(pendingManagedHooks(f.root),[]);rmdirSync(f.lock);
 const admitted=await run();assert.equal(admitted.code,0,admitted.stderr);assert.deepEqual(JSON.parse(admitted.stdout),{});
 assert.equal(pendingManagedHooks(f.root).length,1);assert.equal(readManagedHook(pendingManagedHooks(f.root)[0].path).event.hook_event_id,'original-native-end');
 assert.equal(existsSync(join(f.root,'runtime','store.sqlite')),false);assert.equal(existsSync(join(f.root,'runtime','service.log')),false);
});

// End the actual publisher without running JavaScript cleanup. These points
// straddle both durable boundaries in the admission protocol.
async function interruptPublisher(f,event,point){
 const program=`
 import fs from 'node:fs';
 import {syncBuiltinESMExports} from 'node:module';
 const [root,json,point]=process.argv.slice(1);
 const die=()=>process.kill(process.pid,'SIGKILL');
 const {renameSync,linkSync}=fs;
 fs.renameSync=(from,to,...rest)=>{
  if(to.endsWith('/.sequence.json')&&point==='counter')die();
  const result=renameSync(from,to,...rest);
  if(to.endsWith('/.sequence.json')&&point==='committed')die();
  return result;
 };
 fs.linkSync=(from,to,...rest)=>{
  const result=linkSync(from,to,...rest);
  if(to.includes('/event-')&&point==='linked')die();
  return result;
 };
 syncBuiltinESMExports();
 const {enqueueManagedHook}=await import(${JSON.stringify(new URL('../runtime/managed-hook-intake.mjs',import.meta.url).href)});
 await enqueueManagedHook(root,JSON.parse(json));`;
 const child=spawn(process.execPath,['--input-type=module','-e',program,f.root,JSON.stringify(event),point],{stdio:['ignore','ignore','pipe']});
 let stderr='';child.stderr.on('data',data=>stderr+=data);
 const [code,signal]=await once(child,'close');assert.equal(signal,'SIGKILL',JSON.stringify({code,stderr}));
}
for(const point of ['counter','committed','linked'])test('a killed publisher leaves one recoverable original at '+point,async t=>{
 const f=fixture(t),first=input(),next=input(),later=input(),observed=[];
 const host=protocolHost(f.root,async event=>{observed.push([event.id,event.intakeOrdinal]);return {accepted:true,hookOutput:{}};});
 const firstPath=await enqueueManagedHook(f.root,first),bytes=readFileSync(firstPath);
 await interruptPublisher(f,next,point);
 const status=host.status();assert.equal(status.pendingEvents,null);assert.ok(status.diagnostics.length);
 assert.deepEqual(readFileSync(firstPath),bytes);
 if(point==='counter'){
  await enqueueManagedHook(f.root,later);
  const rows=pendingManagedHooks(f.root);assert.deepEqual(rows.map(row=>row.ordinal),[1,2,3]);
  assert.deepEqual(rows.map(row=>readManagedHook(row.path)),[first,next,later]);
  assert.equal(await enqueueManagedHook(f.root,next),rows[1].path);
 }else{
  // A new callback is not required for recovery.
  await host.recoverIntake();
  assert.deepEqual(observed,[[first.id,1],[next.id,2]]);
  await enqueueManagedHook(f.root,later);
 }
 await host.recoverIntake();await host.recoverIntake();
 assert.deepEqual(observed,[[first.id,1],[next.id,2],[later.id,3]]);
 assert.equal(host.status().pendingEvents,0);assert.deepEqual(host.status().diagnostics,[]);
 assert.equal(JSON.parse(readFileSync(join(f.directory,'.sequence.json'))).sequence,3);
});

test('a real live publisher cannot be stolen, even by a recovering service',async t=>{
 const f=fixture(t),event=input(),first=await enqueueManagedHook(f.root,event);
 const module=new URL('../runtime/managed-hook-gate.mjs',import.meta.url).href;
 const child=spawn(process.execPath,['--input-type=module','-e',`
  import {tryIntakeWriter} from ${JSON.stringify(module)};
  const release=tryIntakeWriter(process.argv[1]);if(!release)throw Error('No writer');
  process.on('message',()=>{release();process.exit(0);});process.send('reserved');
 `,f.directory],{stdio:['pipe','ignore','inherit','ipc']});
 const end=once(child,'exit');
 try{
  assert.equal((await once(child,'message'))[0],'reserved');
  const before=lstatSync(join(f.directory,'.admission.sqlite'));
  assert.equal(acknowledgeManagedHook(first,event),false);
  await assert.rejects(enqueueManagedHook(f.root,input()),{code:'REVISION_CONFLICT'});
  assert.deepEqual(readManagedHook(first),event);
  assert.equal(lstatSync(join(f.directory,'.admission.sqlite')).ino,before.ino);
 }finally{child.kill('SIGKILL');await end;}
 assert.equal(acknowledgeManagedHook(first,event),true);
 const path=await enqueueManagedHook(f.root,event);
 assert.equal(pendingManagedHooks(f.root)[0].ordinal,2);
 assert.deepEqual(readManagedHook(path),event);
 assert.deepEqual(fs.readdirSync(f.directory).filter(name=>name.includes('sqlite')),['.admission.sqlite']);
});

test('recovery wakes once the reservation releases without another filesystem signal',async t=>{
 const f=fixture(t),host=protocolHost(f.root);let seen=0;
 host.observeCurrent=async()=>{seen++;return {accepted:true,hookOutput:{}};};
 await interruptPublisher(f,input(),'counter');
 const {tryIntakeWriter}=await import('../runtime/managed-hook-gate.mjs');
 const release=tryIntakeWriter(f.directory);
 try{
  host.wakeRecovery();await delay(45);
  assert.equal(seen,0);assert.equal(host.status().pendingEvents,null);
 }finally{release();}
 const end=performance.now()+2500;while(!seen&&performance.now()<end)await delay(20);
 assert.equal(seen,1);assert.equal(host.status().pendingEvents,0);assert.deepEqual(host.status().diagnostics,[]);
});

for(const damage of ['event','counter','ordinal','digest','link','second'])test('interrupted publication preserves ambiguous '+damage+' without admitting or deleting',async t=>{
 const f=fixture(t),event=input(),first=await enqueueManagedHook(f.root,event);
 await interruptPublisher(f,input(),['counter','event','second'].includes(damage)?'counter':'committed');
 const name=prefix=>join(f.directory,fs.readdirSync(f.directory).find(n=>n.startsWith(prefix)));
 const stage=name('.event-v2-'),seq=join(f.directory,'.sequence.json');
 if(damage==='event')writeFileSync(stage,readFileSync(stage,'utf8').replace('PostToolUse','PreToolUse'));
 if(damage==='counter')writeFileSync(name('.counter-v2-'),'{"sequence":3}\n');
 if(damage==='ordinal')writeFileSync(seq,'{"sequence":12}\n');
 if(damage==='digest')writeFileSync(seq,JSON.stringify({sequence:2,eventDigest:digest('different')}));
 if(damage==='link')fs.linkSync(stage,join(f.root,'other'));
 if(damage==='second')writeFileSync(join(f.directory,'.event-v2-'+'a'.repeat(64)),readFileSync(stage),{mode:0o600});
 const snapshot=()=>fs.readdirSync(f.directory).sort().map(n=>[n,lstatSync(join(f.directory,n)).ino,readFileSync(join(f.directory,n))]);
 const before=snapshot(),host=protocolHost(f.root,async()=>assert.fail('Do not observe an uncertain event'));
 await assert.rejects(enqueueManagedHook(f.root,input()),{code:'IDENTITY_CONFLICT'});
 await host.recoverIntake();assert.equal(host.status().pendingEvents,null);
 assert.ok(host.status().diagnostics.some(row=>row.code==='IDENTITY_CONFLICT'));
 assert.deepEqual(snapshot(),before);assert.deepEqual(readManagedHook(first),event);
});
test('legacy private counters and retained envelopes advance without rewriting prior events',async t=>{
 const f=fixture(t),original=input(),next=input(),name='event-0000000000000032-'+digest([original.configurationDigest,original.id]).slice(7)+'.json';
 const file=join(f.directory,name),old=JSON.stringify({formatVersion:1,ordinal:32,input:original})+'\n';
 writeFileSync(file,old,{mode:0o600});writeFileSync(join(f.directory,'.sequence.json'),'{"sequence":32}\n',{mode:0o600});
 const before=lstatSync(file);
 await enqueueManagedHook(f.root,next);assert.deepEqual(pendingManagedHooks(f.root).map(row=>row.ordinal),[32,33]);
 assert.equal(readFileSync(file,'utf8'),old);assert.equal(lstatSync(file).ino,before.ino);
 assert.equal(acknowledgeManagedHook(file,original),true);
});
test('reservation rejects non-private, nonempty, linked and sidecar state before SQLite access',async t=>{
 for(const kind of ['directory','public','nonempty','hardlink','symlink','-wal','-shm','-journal']){
  const f=fixture(t),other=join(f.root,'other'),file=join(f.directory,'.admission.sqlite');
  writeFileSync(other,'',{mode:0o600});
  if(kind==='directory')mkdirSync(file,{mode:0o700});
  if(kind==='public'){writeFileSync(file,'');chmodSync(file,0o644);}
  if(kind==='nonempty')writeFileSync(file,'existing',{mode:0o600});
  if(kind==='hardlink')fs.linkSync(other,file);
  if(kind==='symlink')symlinkSync(other,file);
  if(kind.startsWith('-'))writeFileSync(file+kind,'original',{mode:0o600});
  const prior=fs.readdirSync(f.directory);
  await assert.rejects(enqueueManagedHook(f.root,input()),{code:'IDENTITY_CONFLICT'});
  assert.deepEqual(fs.readdirSync(f.directory),prior);assert.equal(readFileSync(other).length,0);
  if(kind.startsWith('-'))assert.equal(readFileSync(file+kind,'utf8'),'original');
 }
});

test('transiently full intake releases the writer to make room without increasing the cap',async t=>{
 const f=fixture(t),first=input(),path=await enqueueManagedHook(f.root,first);
 for(let i=1;i<64;i++)await enqueueManagedHook(f.root,input());
 const next=input(),waiting=enqueueManagedHook(f.root,next);
 await delay(20);
 assert.equal(pendingManagedHooks(f.root).length,64);
 assert.equal(acknowledgeManagedHook(path,first),true);
 const result=await waiting,rows=pendingManagedHooks(f.root);
 assert.equal(rows.length,64);assert.equal(rows.at(-1).ordinal,65);
 assert.equal(rows.at(-1).path,result);assert.deepEqual(readManagedHook(result),next);
});

test('a busy acknowledgment never repeats domain work and a changed original remains held',async t=>{
 for(const changed of [false,true]){
  const f=fixture(t),event=input(),file=await enqueueManagedHook(f.root,event);let count=0;
  const host=protocolHost(f.root,async()=>{count++;return {accepted:true,hookOutput:{}};});
  mkdirSync(f.lock,{mode:0o700});await host.recoverIntake();await host.recoverIntake();
  assert.equal(host.status().pendingEvents,1);assert.equal(host.status().diagnostics[0].code,'REVISION_CONFLICT');
  assert.equal(count,1);
  rmdirSync(f.lock);
  if(changed)writeFileSync(file,JSON.stringify({formatVersion:1,ordinal:1,input:{...event,event:{...event.event,cwd:'changed'}}}));
  await host.recoverIntake();assert.equal(count,1);assert.equal(existsSync(file),changed);
  assert.equal(host.status().heldEvents,changed?1:0);
  if(changed)assert.equal(host.status().diagnostics[0].code,'IDENTITY_CONFLICT');
  else assert.equal(host.awaitingAck.size,0);
 }
});

test('a busy intake releases one group of eight verified acknowledgments in a single writer opening',async t=>{
 const f=fixture(t),paths=[],seen=[];
 for(let i=0;i<10;i++)paths.push(await enqueueManagedHook(f.root,input()));
 const host=protocolHost(f.root,async event=>{seen.push(event.id);return {accepted:true,hookOutput:{}};});
 mkdirSync(f.lock,{mode:0o700});
 await host.recoverIntake();
 assert.equal(seen.length,10);assert.equal(host.awaitingAck.size,10);
 rmdirSync(f.lock);
 // The first group has one writer opening. Another publisher wins the next.
 const {DatabaseSync}=await import('node:sqlite');
 const {tryIntakeWriter}=await import('../runtime/managed-hook-gate.mjs');
 const close=DatabaseSync.prototype.close;
 let release;
 DatabaseSync.prototype.close=function(...args){
  const result=close.apply(this,args);
  DatabaseSync.prototype.close=close;
  release=tryIntakeWriter(f.directory);
  return result;
 };
 try{await host.recoverIntake();}
 finally{DatabaseSync.prototype.close=close;release?.();}
 assert.ok(release);assert.equal(paths.filter(file=>!existsSync(file)).length,8);
 assert.equal(host.awaitingAck.size,2);
 await host.recoverIntake();
 assert.equal(seen.length,10);assert.equal(host.awaitingAck.size,0);assert.equal(host.status().pendingEvents,0);
});

test('a substituted acknowledgment stays held while independent observed events settle',async t=>{
 const f=fixture(t),paths=[],seen=[];
 for(let i=0;i<6;i++)paths.push(await enqueueManagedHook(f.root,input()));
 const host=protocolHost(f.root,async event=>{seen.push(event.id);return {accepted:true,hookOutput:{}};});
 mkdirSync(f.lock,{mode:0o700});await host.recoverIntake();rmdirSync(f.lock);
 const changed=JSON.parse(readFileSync(paths[1]));changed.input.event.cwd='changed';
 writeFileSync(paths[1],JSON.stringify(changed));
 fs.unlinkSync(paths[2]); // The live caller already acknowledged this one.
 await host.recoverIntake();await host.recoverIntake();
 assert.equal(seen.length,6);assert.equal(host.status().heldEvents,1);
 assert.equal(host.status().diagnostics[0].code,'IDENTITY_CONFLICT');
 assert.deepEqual(pendingManagedHooks(f.root).map(row=>row.path),[paths[1]]);
 assert.deepEqual(readManagedHook(paths[1]),changed.input);
});

test('a slow next observation never holds up a ready acknowledgment or the writer',async t=>{
 const f=fixture(t),first=input(),next=input();
 const file=await enqueueManagedHook(f.root,first);
 await enqueueManagedHook(f.root,next);
 let absent,unlocked;
 const {tryIntakeWriter}=await import('../runtime/managed-hook-gate.mjs');
 const host=protocolHost(f.root,async event=>{
  if(event.id===next.id){
   absent=!existsSync(file);
   const release=tryIntakeWriter(f.directory);unlocked=!!release;release?.();
  }
  return {accepted:true,hookOutput:{}};
 });
 await host.recoverIntake();
 assert.equal(absent,true);assert.equal(unlocked,true);
 assert.equal(host.status().pendingEvents,0);
});

test('an overdue timer observes the actual reservation once before reporting contention',async t=>{
 const f=fixture(t),event=input(),timeout=timers.setTimeout;
 const {tryIntakeWriter}=await import('../runtime/managed-hook-gate.mjs');
 let time=0,waits=0,release=tryIntakeWriter(f.directory);
 t.mock.method(performance,'now',()=>time);
 timers.setTimeout=async()=>{waits++;time+=1050;release();release=null;};
 syncBuiltinESMExports();
 try{
  const path=await enqueueManagedHook(f.root,event);
  assert.equal(waits,1);
  assert.deepEqual(readManagedHook(path),event);
  assert.equal(await enqueueManagedHook(f.root,event),path);
  assert.equal(pendingManagedHooks(f.root).length,1);
 }finally{timers.setTimeout=timeout;syncBuiltinESMExports();release?.();}
});
