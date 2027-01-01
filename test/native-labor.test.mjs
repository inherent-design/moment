import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,mkdirSync,writeFileSync,readFileSync,renameSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {nativeStartupReservation} from '../runtime/native-startup.mjs';
import {NativeLabor} from '../runtime/native-labor.mjs';
import {SessionMemory} from '../runtime/session-memory.mjs';
import {MemoryWorker} from '../runtime/memory-worker.mjs';
import {CodexMemoryProvider} from '../runtime/codex-memory.mjs';
const pause=()=>new Promise(setImmediate);
test('an exited startup owner cannot strand native preparation',async t=>{
 const root=mkdtempSync(join(tmpdir(),'moment-exit-'));
 const labor=new NativeLabor(root);
 const code=`import {nativeStartupReservation as take} from ${JSON.stringify(new URL('../runtime/native-startup.mjs',import.meta.url).href)};
   const guard=take(process.argv[1],{create:true});
   if(!guard.release)process.exit(1);
   process.stdout.write('held');
   process.stdin.once('data',()=>process.exit(9));`;
 const owner=spawn(process.execPath,['--input-type=module','-e',code,root],{stdio:['pipe','pipe','inherit']});
 t.after(()=>{labor.close();if(owner.exitCode===null)owner.kill();rmSync(root,{recursive:true,force:true});});
 const exit=once(owner,'exit');
 await Promise.race([once(owner.stdout,'data'),exit.then(()=>{throw Error('Owner exited before reservation');})]);
 let entered=false;
 const preparing=labor.acquire('memory').then(()=>{entered=true;});
 await pause();assert.equal(entered,false);
 owner.stdin.end('exit');assert.deepEqual(await exit,[9,null]);
 await preparing;assert.equal(entered,true);labor.release('memory');
});
test('changed startup reservation, sidecars and shutdown cannot grant preparation',async t=>{
 for(const reason of ['changed','sidecar','close']){
  const root=mkdtempSync(join(tmpdir(),'moment-change-')),labor=new NativeLabor(root);
  const owner=nativeStartupReservation(root,{create:true}),path=join(root,'runtime/.native-startup.sqlite');
  t.after(()=>{labor.close();rmSync(root,{recursive:true,force:true});});
  const preparing=labor.acquire('guidance');
  if(reason==='changed'){renameSync(path,path+'.old');writeFileSync(path,'',{mode:0o600});}
  if(reason==='sidecar')writeFileSync(path+'-wal','preserve',{mode:0o600});
  if(reason==='close'){labor.close();owner.release();}else assert.throws(owner.release,/reservation changed/);
  await assert.rejects(preparing,reason==='close'?/closed/:/reservation changed/);
  if(reason==='sidecar')assert.equal(readFileSync(path+'-wal','utf8'),'preserve');
  assert.equal(labor.preparing,undefined);
 }
});
test('the operator startup reservation precedes native preparation and releases both consumers in order',async t=>{
 const root=mkdtempSync(join(tmpdir(),'moment-startup-'));mkdirSync(join(root,'runtime'),{mode:0o700});
 const path=join(root,'runtime/.native-startup.sqlite');writeFileSync(path,'',{mode:0o600});
 const owner=new DatabaseSync(path);owner.exec('PRAGMA journal_mode=MEMORY; BEGIN IMMEDIATE');
 const labor=new NativeLabor(root),entered=[];
 t.after(()=>{labor.close();if(owner.isOpen)owner.close();rmSync(root,{recursive:true,force:true});});
 const memory=labor.acquire('memory').then(()=>entered.push('memory'));
 const guidance=labor.acquire('guidance').then(()=>entered.push('guidance'));
 await pause();assert.deepEqual(entered,[]);
 owner.close();
 await memory;assert.deepEqual(entered,['memory']);
 labor.release('memory');await guidance;assert.deepEqual(entered,['memory','guidance']);labor.release('guidance');
 assert.equal(readFileSync(path).length,0);
});
test('shared native preparation is FIFO, unknown dispatch remains durable, and wrong settlement cannot release another consumer',async t=>{
 const root=mkdtempSync(join(tmpdir(),'moment-labor-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 let slot=new NativeLabor(root),entered=[];await slot.acquire('memory');entered.push('memory');const waiting=slot.acquire('guidance').then(()=>entered.push('guidance'));await pause();assert.deepEqual(entered,['memory']);
 const d={id:randomUUID(),inputDigest:'sha256:'+'a'.repeat(64)};slot.retain('memory',d);assert.throws(()=>slot.release('guidance',d.id),/another dispatch/);slot.close();await assert.rejects(waiting,/closed/);
 slot=new NativeLabor(root);assert.deepEqual(slot.holder,{component:'memory',dispatchId:d.id,inputDigest:d.inputDigest});let advanced=false;const second=slot.acquire('guidance').then(()=>advanced=true);await pause();assert.equal(advanced,false);
 slot.release('memory',d.id);await second;assert.equal(advanced,true);slot.release('guidance');slot.close();
});
test('restart after memory commit but before native settlement recovers the shared slot from exact retained receipt',async t=>{
 const root=mkdtempSync(join(tmpdir(),'moment-labor-memory-'));mkdirSync(join(root,'runtime'));const memory=new SessionMemory(join(root,'runtime/memory.sqlite'),randomUUID());
 const binary=join(root,'codex.mjs');writeFileSync(binary,'#!'+process.execPath+'\n'+readFileSync(new URL('./codex-memory-fixture.mjs',import.meta.url)),{mode:0o700});const credentialFile=join(root,'access.json'),claims=Buffer.from(JSON.stringify({exp:Math.floor(Date.now()/1000)+3600})).toString('base64url');writeFileSync(credentialFile,JSON.stringify({tokens:{access_token:'fixture.'+claims+'.signature',account_id:'normal'}}),{mode:0o600});
 const session={runtimeId:'owned',sessionId:randomUUID()},engine=new CodexMemoryProvider(root,{binary,credentialFile}),first=new NativeLabor(root),provider=first.provider('memory',engine);
 memory.observe({session,deliveryId:randomUUID(),message:{text:'Preserve this exact wording.',authorship:'human'}});
 const dispatch=memory.claim(await provider.ready()),report=await provider.invoke(dispatch,new AbortController().signal);memory.finish(dispatch.id,report.output,report.usage);
 assert.equal(memory.active(),undefined);assert.equal(first.holder.dispatchId,dispatch.id);await engine.close();first.close();
 const nextEngine=new CodexMemoryProvider(root,{binary,credentialFile}),next=new NativeLabor(root),worker=new MemoryWorker(memory,{provider:next.provider('memory',nextEngine),recover:true});
 t.after(async()=>{next.close();await worker.close();memory.close();rmSync(root,{recursive:true,force:true});});worker.wake();await pause();await worker.running;
 assert.equal(worker.status().state,'ready');assert.equal(next.holder,undefined);assert.equal(memory.read({session}).processedThrough,1);
});
