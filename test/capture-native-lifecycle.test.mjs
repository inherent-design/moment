import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,realpathSync,rmSync,existsSync,statSync,linkSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {nativeCapture} from '../runtime/capture-maintenance.mjs';
import {captureLock,captureDirectory} from '../runtime/captures.mjs';
import {canonical,digest,bytesDigest} from '../runtime/json.mjs';

const native={skip:process.platform!=='darwin'};
async function fixture(t,{guarantee='exact'}={}){
 const root=realpathSync(mkdtempSync(join(tmpdir(),'moment-life-')));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const target={systemId:randomUUID(),contextId:randomUUID(),incidentId:randomUUID()},dir=join(root,'incidents',target.incidentId,'captures');mkdirSync(dir,{recursive:true,mode:0o700});
 const source=join(dir,'survivor.jar'),path=join(dir,'duplicate.jar'),bytes=Buffer.alloc(16384,73);writeFileSync(source,bytes);writeFileSync(path,bytes);
 const [source_before,before]=await nativeCapture('inspect',{paths:[source,path],roots:[dir],protectedPaths:[],maximumBytes:65536});
 const policyFile=join(root,'policy.json'),custodyFile=join(root,'custody.json'),policy={effects:['retire','materialize']},custody={owner:'This isolated fixture only'};
 writeFileSync(policyFile,canonical(policy),{mode:0o600});writeFileSync(custodyFile,canonical(custody),{mode:0o600});
 const plan={formatVersion:2,id:randomUUID(),operation:'retire',target,admission:{kind:'scoped'},policyFile,policyDigest:bytesDigest(readFileSync(policyFile)),custodyFile,custodyDigest:bytesDigest(readFileSync(custodyFile)),roots:[dir],protectedPaths:[],items:[{target:path,targetId:'duplicate',guarantee,before,...(guarantee==='exact'?{source,sourceId:'survivor',source_before}:{})}]};
 const checks=[];
 const run=async(selected=plan,options={})=>{const identity=digest(selected),release=captureLock(root,target,{operationDigest:identity}),journalPath=join(captureDirectory(root,target),'lifecycle-'+identity.slice(7)+'.json');
  try{return await nativeCapture('lifecycle-one',{plan:selected,planDigest:identity,index:0,journalPath,scopeLock:join(captureDirectory(root,target),'scope.lock'),controllerPid:process.pid,maximumBytes:65536,reconcile:options.reconcile===true},{...options,authorize:async message=>{checks.push(message);if(message.phase==='prepared'&&selected.items[0].guarantee==='exact'){assert.equal(message.proof.restored.sha256,before.sha256);assert.notEqual(message.proof.restored.ino,source_before.ino);}await options.authorize?.(message);}});}finally{release();}};
 return {root,target,dir,source,path,bytes,before,source_before,plan,policy,policyFile,custodyFile,checks,run};
}

test('native exact retirement proves independent restoration before loss and later materializes qualified metadata',native,async t=>{
 const f=await fixture(t),retired=await f.run();assert.equal(retired.phase,'complete');assert.equal(retired.rawAbsenceObserved,true);assert.equal(existsSync(f.path),false);assert.equal(existsSync(retired.stage),false);assert.equal(existsSync(retired.quarantine),false);assert.deepEqual(readFileSync(f.source),f.bytes);
 assert.ok(f.checks.some(x=>x.phase==='prepared'&&x.proof.restored.birth.join(',')===f.before.birth.join(',')));
 const restoration={...f.plan,id:randomUUID(),operation:'materialize'},restored=await f.run(restoration);assert.equal(restored.phase,'complete');assert.deepEqual(readFileSync(f.path),f.bytes);assert.equal(restored.after.mtime_ns,f.before.mtime_ns);assert.deepEqual(restored.after.birth,f.before.birth);assert.notEqual(restored.after.ino,f.before.ino);assert.notEqual(restored.after.ino,f.source_before.ino);
 writeFileSync(f.path,'Later independent owner bytes');assert.deepEqual(await f.run(),retired);assert.deepEqual(await f.run(restoration),restored);assert.equal(readFileSync(f.path,'utf8'),'Later independent owner bytes');
});

test('native meaning retirement needs an explicit operator effect and does not invent exact recovery',native,async t=>{
 const f=await fixture(t,{guarantee:'meaning'});writeFileSync(f.policyFile,canonical({effects:['exact-share']}));const denied={...f.plan,policyDigest:bytesDigest(readFileSync(f.policyFile))};await assert.rejects(f.run(denied),/Operator policy does not admit/);assert.deepEqual(readFileSync(f.path),f.bytes);
 writeFileSync(f.policyFile,canonical(f.policy));const receipt=await f.run();assert.equal(receipt.proof,null);assert.equal(receipt.rawAbsenceObserved,true);assert.equal(existsSync(f.path),false);
});

test('native retirement retains raw bytes when current boundary authority or custody changes',native,async t=>{
 const f=await fixture(t);await assert.rejects(f.run(f.plan,{authorize:async message=>{if(message.phase==='prepared')throw Object.assign(Error('Current authority revoked'),{code:'REVISION_CONFLICT'});}}),/Current authority revoked/);
 assert.deepEqual(readFileSync(f.path),f.bytes);const state=await f.run(f.plan,{reconcile:true});assert.equal(state.phase,'complete');
 const changed=await fixture(t);await assert.rejects(changed.run(changed.plan,{authorize:async message=>{if(message.phase==='prepared')writeFileSync(changed.custodyFile,canonical({owner:'replacement'}));}}),/custody changed/);assert.deepEqual(readFileSync(changed.path),changed.bytes);
});

test('native retirement and materialization preserve protected worlds, links and newer destinations',native,async t=>{
 const linked=await fixture(t);linkSync(linked.path,join(linked.dir,'other-link'));await assert.rejects(linked.run(),/independent regular/);
 const world=await fixture(t);writeFileSync(join(world.dir,'level.dat'),'Protected world marker');await assert.rejects(world.run(),/Saved world boundary/);
 const f=await fixture(t);await f.run();writeFileSync(f.path,'Newer destination');await assert.rejects(f.run({...f.plan,id:randomUUID(),operation:'materialize'}),/destination exists/);assert.equal(readFileSync(f.path,'utf8'),'Newer destination');
});

test('native lifecycle reconciles process loss at preparation, move and unlink boundaries',native,async t=>{
 const original=readFileSync(new URL('../runtime/capture-native.py',import.meta.url),'utf8');
 for(const phase of ['preparing','prepared','quarantined','purging','complete']){
  const f=await fixture(t),adapter=join(f.root,'interrupted.py');
  // Instrument only this owned copy; production has no interruption switch.
  const stop="\n    if value.get('formatVersion') == 2 and any(item.get('phase') == "+JSON.stringify(phase)+" for item in value.get('items', {}).values()):\n        os._exit(77)\n";
  writeFileSync(adapter,original.replace('\ndef guarded_path(',stop+'\ndef guarded_path('));
  await assert.rejects(f.run(f.plan,{adapter}),{code:'OUTCOME_UNKNOWN'});
  const receipt=await f.run(f.plan,{reconcile:true});assert.equal(receipt.phase,'complete');assert.equal(existsSync(f.path),false);assert.equal(existsSync(receipt.stage),false);assert.equal(existsSync(receipt.quarantine),false);assert.deepEqual(readFileSync(f.source),f.bytes);
 }
});

test('native lifecycle reconciles the gaps between physical cutover and its next journal acknowledgment',native,async t=>{
 const original=readFileSync(new URL('../runtime/capture-native.py',import.meta.url),'utf8');
 for(const [name,anchor,indent]of [['proof-stage',"                remove_exact(stage, item['proof']['restored'], maximum)",'                '],['move',"            move_exclusive(target, quarantine)",'            '],['unlink',"        remove_exact(quarantine, item['quarantined'], maximum)",'        ']]){
  const f=await fixture(t),adapter=join(f.root,'gap-'+name+'.py');assert.ok(original.includes(anchor));writeFileSync(adapter,original.replace(anchor,anchor+'\n'+indent+'os._exit(77)'));
  await assert.rejects(f.run(f.plan,{adapter}),{code:'OUTCOME_UNKNOWN'});const result=await f.run(f.plan,{reconcile:true});assert.equal(result.phase,'complete');assert.equal(existsSync(f.path),false);assert.deepEqual(readFileSync(f.source),f.bytes);assert.equal(existsSync(result.quarantine),false);
 }
});

test('a replacement during quarantined retirement is never overwritten or removed on recovery',native,async t=>{
 const f=await fixture(t);let changed=false;
 await assert.rejects(f.run(f.plan,{authorize:async message=>{if(message.phase==='quarantined'&&!changed){changed=true;writeFileSync(f.path,'Newer independent destination');}}}),/newer destination/);
 assert.equal(readFileSync(f.path,'utf8'),'Newer independent destination');await assert.rejects(f.run(f.plan,{reconcile:true}),/newer destination/);assert.equal(readFileSync(f.path,'utf8'),'Newer independent destination');
});

test('filesystem aliases cannot masquerade as an independent retained recovery source',native,async t=>{
 const f=await fixture(t),alias=f.path.slice(0,-'duplicate.jar'.length)+'DUPLICATE.jar';
 if(!existsSync(alias)||statSync(alias).ino!==statSync(f.path).ino){t.skip('This filesystem has no case alias for the owned fixture');return;}
 const plan={...f.plan,items:[{...f.plan.items[0],source:alias,source_before:f.before}]};await assert.rejects(f.run(plan),/independent.*same.volume|same.volume.*independent/i);assert.deepEqual(readFileSync(f.path),f.bytes);
});

test('a new protected world boundary observed during admission prevents raw cutover',native,async t=>{
 const f=await fixture(t);let protectedNow=false;
 await assert.rejects(f.run(f.plan,{authorize:async message=>{if(message.phase==='prepared'&&!protectedNow){protectedNow=true;writeFileSync(join(f.dir,'level.dat'),'New owned world boundary');}}}),/Saved world boundary/);
 assert.deepEqual(readFileSync(f.path),f.bytes);assert.deepEqual(readFileSync(f.source),f.bytes);
});
