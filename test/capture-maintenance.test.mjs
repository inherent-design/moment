import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync,realpathSync,statSync,existsSync,symlinkSync,linkSync,chmodSync,utimesSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {setup,incident} from './helpers.mjs';
import {publishCapture,captureDirectory} from '../runtime/captures.mjs';
import {nativeCapture,planCaptureMaintenance,applyCaptureMaintenance} from '../runtime/capture-maintenance.mjs';
import {canonical,digest,bytesDigest,DomainError} from '../runtime/json.mjs';

async function fixture(t){
  const f=setup(t),root=realpathSync(f.directory),created=f.write('incident.create',{id:randomUUID(),incident}),target={systemId:f.systemId,contextId:f.contextId,incidentId:created.value.ref.id},dir=join(root,'incidents',target.incidentId,'captures');mkdirSync(dir,{recursive:true,mode:0o700});
  const bytes=Buffer.alloc(32768,65),source=join(dir,'survivor.jar'),replacement=join(dir,'duplicate.jar'),world=join(dir,'world-save/level.dat');mkdirSync(join(dir,'world-save'));writeFileSync(world,'KEEP_WORLD');writeFileSync(source,bytes);writeFileSync(replacement,bytes);
  // Model the real transport's authenticated system.describe augmentation.
  const domain=async(m,a)=>{const r=f.call(m,a);if(!r.ok)throw new DomainError(r.error.code,r.error.message,r.error.retry);return m==='system.describe'?{...r.value,principalId:f.ownerId}:r.value;};
  const payload=(id,path,kind='archive')=>({id,path:'captures/'+path,bytes:bytes.length,digest:bytesDigest(bytes),kind,availability:{kind:'present'},pins:[],dependencies:[],requiredBy:[]});
  const manifest={formatVersion:1,id:randomUUID(),target,generation:1,run:{id:'owned-run',category:'release-archives',state:'completed',current:false,order:1,pins:[],dependencies:[]},provenance:{dirtyInputDigests:[],tools:[],commands:['owned fixture'],environment:[],outcomes:[],limitations:[]},claims:[],payloads:[payload('survivor','survivor.jar'),payload('duplicate','duplicate.jar'),{...payload('world','world-save/level.dat','world'),bytes:10,digest:bytesDigest('KEEP_WORLD')}],continuation:{summary:'Owned test',unresolved:[]},evidence:{sources:[],method:'Owned fixture',artifactDigests:[]}};
  await publishCapture(root,{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest},domain);
  const policyFile=join(root,'policy.json'),custodyFile=join(root,'custody.json'),policy={formatVersion:1,id:randomUUID(),revision:1,enabled:true,scope:[target],kinds:['archive'],maximumFiles:8,maximumBytes:1048576,authority:{sources:[],method:'Explicit authority for owned fixtures only',artifactDigests:[]}};
  writeFileSync(policyFile,canonical(policy)+'\n',{mode:0o600});
  const custody={formatVersion:1,id:randomUUID(),revision:1,policyDigest:bytesDigest(readFileSync(policyFile)),scope:[target],ownerPid:process.pid,participants:['owned test writer'],confirmed:true,unknownWriters:[],exclusions:['captures/world-save'],evidence:{sources:[],method:'Single owned fixture writer',artifactDigests:[]}};writeFileSync(custodyFile,canonical(custody)+'\n',{mode:0o600});
  const request={formatVersion:1,id:randomUUID(),policyFile,custodyFile,target,manifestDigest:digest(manifest),pairs:[{sourceId:'survivor',targetId:'duplicate'}]};
  return {...f,root,target,dir,source,replacement,world,manifest,domain,request,policy,custody,policyFile,custodyFile};
}
const nativeOptions={skip:process.platform!=='darwin'};

test('scoped admission permits an independent same-context writer while preserving its accepted incident',nativeOptions,async t=>{
 const f=await fixture(t),plan=await planCaptureMaintenance(f.root,{...f.request,admission:'scoped'},f.domain),other=randomUUID(),storeModule=new URL('../runtime/store.mjs',import.meta.url).href,kernelModule=new URL('../runtime/kernel.mjs',import.meta.url).href;
 const source=`import {Store} from ${JSON.stringify(storeModule)};import {Kernel} from ${JSON.stringify(kernelModule)};const store=new Store(${JSON.stringify(join(f.root,'store.sqlite'))},${JSON.stringify(f.systemId)});const kernel=new Kernel(store,{ownerId:${JSON.stringify(f.ownerId)},cursorKey:'test-only-secret-key-at-least-32-bytes'});const result=kernel.call('incident.create',{contextId:${JSON.stringify(f.contextId)},expectedRevision:store.read(${JSON.stringify(f.contextId)}).context.revision,idempotencyKey:${JSON.stringify(randomUUID())},id:${JSON.stringify(other)},incident:${JSON.stringify(incident)}},${JSON.stringify(f.ownerId)});store.close();console.log(JSON.stringify(result));`;
 const writer=spawnSync(process.execPath,['--input-type=module','-e',source],{encoding:'utf8',timeout:15000});assert.equal(writer.status,0,writer.stderr);assert.equal(JSON.parse(writer.stdout).ok,true);
 const revision=f.store.read(f.contextId).context.revision;assert.ok(revision>plan.contextRevision);
 const receipt=await applyCaptureMaintenance(f.root,plan,f.domain);assert.equal(receipt.state,'complete');assert.equal(f.store.read(f.contextId).context.revision,revision);assert.equal((await f.domain('incident.get',{contextId:f.contextId,incidentId:other})).value.purpose,incident.purpose);
});

test('scoped admission detects same-value incident edits, support changes and policy reactivation epochs',nativeOptions,async t=>{
 for(const kind of ['incident','support','authority']){
  const f=await fixture(t),plan=await planCaptureMaintenance(f.root,{...f.request,admission:'scoped'},f.domain),before=statSync(f.replacement,{bigint:true});let changed;
  if(kind==='incident')changed=f.write('incident.update',{incidentId:f.target.incidentId,incident,evidence:{sources:[],method:'Same-value edit retains its new revision',artifactDigests:[]}});
  if(kind==='support')changed=f.write('graph.transact',{changes:[{kind:'assertion.put',assertion:{id:randomUUID(),record:{systemId:f.systemId,contextId:f.contextId,id:f.manifest.id},evidence:{sources:[],method:'Independent new support',artifactDigests:[]}}}]});
  if(kind==='authority')changed=f.write('policy.activate',{policy:(await f.domain('context.get',{contextId:f.contextId})).policy,evidence:{sources:[],method:'Reactivation is still an authority event',artifactDigests:[]}});
  assert.equal(changed.ok,true,JSON.stringify(changed));await assert.rejects(applyCaptureMaintenance(f.root,plan,f.domain),{code:'REVISION_CONFLICT'});assert.equal(statSync(f.replacement,{bigint:true}).ino,before.ino);
 }
});

test('scoped admission requires an epoch-aware reader and still binds the exact consumer/custody bytes',nativeOptions,async t=>{
 const f=await fixture(t),older=async(method,input)=>{const value=await f.domain(method,input);if(method==='context.get'){const {authorityRevision,...legacy}=value;return legacy;}return value;};
 await assert.rejects(planCaptureMaintenance(f.root,{...f.request,admission:'scoped'},older),{code:'CAPABILITY_UNAVAILABLE'});
 const plan=await planCaptureMaintenance(f.root,{...f.request,admission:'scoped'},f.domain),before=statSync(f.replacement,{bigint:true});
 writeFileSync(f.custodyFile,canonical({...f.custody,consumers:{complete:true,readers:[{id:'new-consumer',payloadIds:['duplicate'],representation:'raw',released:false,evidence:f.custody.evidence}]}})+'\n');
 await assert.rejects(applyCaptureMaintenance(f.root,plan,f.domain),{code:'REVISION_CONFLICT'});assert.equal(statSync(f.replacement,{bigint:true}).ino,before.ino);
});

test('a retained epoch cannot impersonate a running host that maintains scoped admission',nativeOptions,async t=>{
 const f=await fixture(t),older=async(method,input)=>{const value=await f.domain(method,input);if(method==='system.describe'){const {captureAdmission,...legacy}=value;return legacy;}return value;};
 assert.equal((await older('context.get',{contextId:f.contextId,includeAuthorityRevision:true})).authorityRevision,0);
 await assert.rejects(planCaptureMaintenance(f.root,{...f.request,admission:'scoped'},older),{code:'CAPABILITY_UNAVAILABLE'});
 const plan=await planCaptureMaintenance(f.root,{...f.request,admission:'scoped'},f.domain),before=statSync(f.replacement,{bigint:true});
 await assert.rejects(applyCaptureMaintenance(f.root,plan,older),{code:'CAPABILITY_UNAVAILABLE'});assert.equal(statSync(f.replacement,{bigint:true}).ino,before.ino);
});

test('a host rejecting new negotiation declines only scoped admission without a silent fence downgrade',nativeOptions,async t=>{
 const f=await fixture(t);let inspected=0;
 const older=async(method,input)=>{if(input.includeCapabilities||input.includeAuthorityRevision)throw new DomainError('INVALID_ARGUMENT','Old host input boundary');return f.domain(method,input);};
 const backend=async(operation,input,options)=>{inspected++;return nativeCapture(operation,input,options);};
 await assert.rejects(planCaptureMaintenance(f.root,{...f.request,admission:'scoped'},older,backend),{code:'CAPABILITY_UNAVAILABLE'});assert.equal(inspected,0);
 assert.equal((await planCaptureMaintenance(f.root,f.request,older,backend)).items.length,1);
});

test('the native boundary rechecks scoped authority after staging and preserves the original on revocation',nativeOptions,async t=>{
 const f=await fixture(t),plan=await planCaptureMaintenance(f.root,{...f.request,admission:'scoped'},f.domain),before=statSync(f.replacement,{bigint:true});let boundaries=0;
 const backend=(operation,input,options)=>nativeCapture(operation,input,{...options,authorize:async()=>{
  boundaries++;
  if(boundaries===2){const context=await f.domain('context.get',{contextId:f.contextId});const result=f.write('policy.activate',{policy:context.policy,evidence:{sources:[],method:'Owned revocation timing at the actual native admission boundary',artifactDigests:[]}});assert.equal(result.ok,true);}
  return options.authorize();
 }});
 await assert.rejects(applyCaptureMaintenance(f.root,plan,f.domain,{backend}),{code:'REVISION_CONFLICT'});assert.equal(boundaries,2);assert.equal(statSync(f.replacement,{bigint:true}).ino,before.ino);assert.deepEqual(readFileSync(f.source),readFileSync(f.replacement));
 const journal=JSON.parse(readFileSync(join(captureDirectory(f.root,f.target),'maintenance-'+digest(plan).slice(7)+'.journal.json')));assert.equal(journal.items['0'].phase,'prepared');assert.equal(existsSync(journal.items['0'].stage),true);
 await assert.rejects(applyCaptureMaintenance(f.root,plan,f.domain,{reconcile:true}),{code:'REVISION_CONFLICT'});
});

test('a scoped native operation cannot silently fall back to a controller without boundary admission',nativeOptions,async t=>{
 const f=await fixture(t),plan=await planCaptureMaintenance(f.root,{...f.request,admission:'scoped'},f.domain);
 await assert.rejects(applyCaptureMaintenance(f.root,plan,f.domain,{backend:(operation,input)=>nativeCapture(operation,input)}),{code:'CAPABILITY_UNAVAILABLE'});
 assert.deepEqual(readFileSync(f.source),readFileSync(f.replacement));
});

test('frontier observation cannot authorize staging across an authority change during its own reads',nativeOptions,async t=>{
 const f=await fixture(t),plan=await planCaptureMaintenance(f.root,{...f.request,admission:'scoped'},f.domain);let reads=0;
 const changing=async(method,input)=>{const value=await f.domain(method,input);if(method==='graph.query'&&input.selector.ids.includes(f.manifest.id)&&++reads===2){const context=await f.domain('context.get',{contextId:f.contextId});assert.equal(f.write('policy.activate',{policy:context.policy,evidence:{sources:[],method:'Owned mid-observation authority change',artifactDigests:[]}}).ok,true);}return value;};
 await assert.rejects(applyCaptureMaintenance(f.root,plan,changing),{code:'REVISION_CONFLICT'});
 assert.equal(existsSync(join(captureDirectory(f.root,f.target),'maintenance-'+digest(plan).slice(7)+'.journal.json')),false,'Revoked admission must stop before staging, not at a later boundary');
});

test('an admission response cannot conceal private custody changed while the controller was checking',nativeOptions,async t=>{
 const f=await fixture(t),plan=await planCaptureMaintenance(f.root,{...f.request,admission:'scoped'},f.domain);let boundaries=0;
 const backend=(operation,input,options)=>nativeCapture(operation,input,{...options,authorize:async()=>{await options.authorize();if(++boundaries===1)writeFileSync(f.custodyFile,canonical({...f.custody,confirmed:false})+'\n');}});
 await assert.rejects(applyCaptureMaintenance(f.root,plan,f.domain,{backend}));
 assert.equal(existsSync(join(captureDirectory(f.root,f.target),'maintenance-'+digest(plan).slice(7)+'.journal.json')),false,'Native custody must be checked after the controller response too');
});

test('a bounded admission recollection preserves unrelated work arriving during native observation',nativeOptions,async t=>{
 const f=await fixture(t),plan=await planCaptureMaintenance(f.root,{...f.request,admission:'scoped'},f.domain),other=randomUUID();let reads=0;
 const changing=async(method,input)=>{const value=await f.domain(method,input);if(method==='graph.query'&&input.selector.ids.includes(f.manifest.id)&&++reads===2)assert.equal(f.write('incident.create',{id:other,incident}).ok,true);return value;};
 const receipt=await applyCaptureMaintenance(f.root,plan,changing);assert.equal(receipt.state,'complete');assert.equal((await f.domain('incident.get',{contextId:f.contextId,incidentId:other})).value.purpose,incident.purpose);assert.deepEqual(readFileSync(f.source),readFileSync(f.replacement));
});

test('native preview/apply preserves byte paths and metadata; completion replay does not touch later replacement',nativeOptions,async t=>{
  const f=await fixture(t),plan=await planCaptureMaintenance(f.root,f.request,f.domain),before=statSync(f.replacement,{bigint:true});assert.equal(plan.items.length,1);assert.deepEqual(plan.deferred,[]);assert.equal(typeof plan.items[0].before.mtime_ns,'string');assert.equal(BigInt(plan.items[0].before.mtime_ns),before.mtimeNs);
  const result=await applyCaptureMaintenance(f.root,plan,f.domain);assert.equal(result.state,'complete');assert.equal(result.logicalPathsRemoved,0);assert.equal(result.files,1);assert.deepEqual(readFileSync(f.source),readFileSync(f.replacement));assert.notEqual(statSync(f.replacement,{bigint:true}).ino,before.ino);assert.equal(statSync(f.replacement,{bigint:true}).mtimeNs,before.mtimeNs);assert.equal(readFileSync(f.world,'utf8'),'KEEP_WORLD');
  writeFileSync(f.replacement,'LATER_OWNER_CONTENT');const receipt=await applyCaptureMaintenance(f.root,plan,f.domain);assert.deepEqual(receipt,result);assert.equal(readFileSync(f.replacement,'utf8'),'LATER_OWNER_CONTENT');
});

test('stale context, revoked custody and forged exclusion frontier refuse before clone effects',nativeOptions,async t=>{
  const f=await fixture(t),plan=await planCaptureMaintenance(f.root,f.request,f.domain),before=statSync(f.replacement,{bigint:true});
  await assert.rejects(applyCaptureMaintenance(f.root,{...plan,protectedPaths:[]},f.domain),{code:'FORBIDDEN'});assert.equal(statSync(f.replacement,{bigint:true}).ino,before.ino);
  writeFileSync(f.custodyFile,canonical({...f.custody,confirmed:false})+'\n');await assert.rejects(applyCaptureMaintenance(f.root,plan,f.domain),{code:'FORBIDDEN'});writeFileSync(f.custodyFile,canonical(f.custody)+'\n');
  f.write('incident.update',{incidentId:f.target.incidentId,incident:{...incident,purpose:'Concurrent owner change'},evidence:{sources:[],method:'Owned concurrent writer',artifactDigests:[]}});
  await assert.rejects(applyCaptureMaintenance(f.root,plan,f.domain),{code:'REVISION_CONFLICT'});assert.equal(statSync(f.replacement,{bigint:true}).ino,before.ino);
});

test('a hand-edited plan cannot apply a representation that preview would defer',nativeOptions,async t=>{
 const f=await fixture(t),plan=await planCaptureMaintenance(f.root,f.request,f.domain),next=structuredClone(f.manifest),before=statSync(f.replacement,{bigint:true});
 next.id=randomUUID();next.generation=2;next.previousDigest=digest(f.manifest);next.payloads[1].availability={kind:'packed',path:'captures/recovery.zip',digest:next.payloads[1].digest,restoration:['Test-owned restoration recipe'],verifiedEvidence:[{systemId:f.systemId,contextId:f.contextId,id:f.target.incidentId}]};
 await publishCapture(f.root,{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest:next},f.domain);
 const forged={...plan,contextRevision:f.store.read(f.contextId).context.revision,manifestDigest:digest(next)};
 await assert.rejects(applyCaptureMaintenance(f.root,forged,f.domain),{code:'FORBIDDEN'});assert.equal(statSync(f.replacement,{bigint:true}).ino,before.ino);
});

test('hand-edited executable observations cannot bypass the qualified adapter restriction',nativeOptions,async t=>{
 const f=await fixture(t),plan=await planCaptureMaintenance(f.root,f.request,f.domain);chmodSync(f.source,0o755);chmodSync(f.replacement,0o755);
 const [sourceBefore,before]=await nativeCapture('inspect',{paths:[f.source,f.replacement],roots:plan.roots,protectedPaths:plan.protectedPaths,maximumBytes:f.policy.maximumBytes}),inode=statSync(f.replacement,{bigint:true}).ino;
 const forged={...plan,items:[{...plan.items[0],source_before:sourceBefore,before}]};
 await assert.rejects(applyCaptureMaintenance(f.root,forged,f.domain),{code:'FORBIDDEN'});assert.equal(statSync(f.replacement,{bigint:true}).ino,inode);
});

test('an incomplete receipt cannot settle cooperative custody or claim a finished replay',nativeOptions,async t=>{
 const f=await fixture(t),plan=await planCaptureMaintenance(f.root,f.request,f.domain),receipt=await applyCaptureMaintenance(f.root,plan,f.domain),path=join(captureDirectory(f.root,f.target),'maintenance-'+digest(plan).slice(7)+'.receipt.json');
 writeFileSync(path,canonical({...receipt,state:'incomplete',completedItems:0})+'\n',{mode:0o600});
 await assert.rejects(applyCaptureMaintenance(f.root,plan,f.domain,{reconcile:true}),{code:'OUTCOME_UNKNOWN'});assert.equal(JSON.parse(readFileSync(path,'utf8')).state,'incomplete');
});

test('world/state/pin classes, metadata differences, symlinks and hardlinks are concrete deferrals',nativeOptions,async t=>{
  const f=await fixture(t);let plan=await planCaptureMaintenance(f.root,{...f.request,pairs:[{sourceId:'world',targetId:'duplicate'}]},f.domain);assert.equal(plan.items.length,0);assert.match(plan.deferred[0].reason,/Protected/);
  // Specify the comparison mode even when the caller creates both fixtures private.
  chmodSync(f.replacement,0o644);
  chmodSync(f.source,0o600);plan=await planCaptureMaintenance(f.root,f.request,f.domain);assert.equal(plan.items.length,0);assert.match(plan.deferred[0].reason,/metadata/);chmodSync(f.source,0o644);
  linkSync(f.replacement,join(f.dir,'same-inode.jar'));plan=await planCaptureMaintenance(f.root,f.request,f.domain);assert.equal(plan.items.length,0);assert.match(plan.deferred[0].reason,/independent regular/);
  const linked=join(f.dir,'link.jar');symlinkSync(f.source,linked);await assert.rejects(nativeCapture('inspect',{paths:[linked],roots:[f.dir],protectedPaths:[],maximumBytes:1048576}),{code:'CAPABILITY_UNAVAILABLE'});
});

test('native protection observes the admitted root rather than unrelated host ancestors',nativeOptions,async t=>{
 const f=await fixture(t),root=join(f.root,'state/unrelated/captures'),path=join(root,'archive.jar');mkdirSync(root,{recursive:true});writeFileSync(path,'Owned independent archive.');
 const observed=await nativeCapture('inspect',{paths:[path],roots:[root],protectedPaths:[],maximumBytes:4096});assert.equal(observed[0].sha256,bytesDigest('Owned independent archive.').slice(7));
 const protectedPath=join(root,'recipient-state/payload.jar');mkdirSync(join(root,'recipient-state'));writeFileSync(protectedPath,'Preserve operation state.');await assert.rejects(nativeCapture('inspect',{paths:[protectedPath],roots:[root],protectedPaths:[],maximumBytes:4096}),{code:'CAPABILITY_UNAVAILABLE'});
});

test('failed native-child custody persistence dispatches no frame and waits for actual child closure',nativeOptions,async t=>{
 const f=await fixture(t);let child;
 t.after(async()=>{if(child&&child.exitCode===null&&child.signalCode===null){await new Promise(resolve=>{child.once('close',resolve);child.kill('SIGKILL');});}});
 await assert.rejects(nativeCapture('inspect',{paths:[f.source],roots:[f.dir],protectedPaths:[],maximumBytes:1048576},{onSpawn:owned=>{child=owned;throw Object.assign(new Error('Owned custody journal could not be persisted'),{code:'ENOSPC'});}}),error=>error.code==='CAPABILITY_UNAVAILABLE');
 assert.ok(child.exitCode!==null||child.signalCode!==null,'A rejected observation is not proof that its child stopped');assert.ok(existsSync(f.source));
});

test('owned process interruption at durable native phases reconciles the exact plan without losing either original',nativeOptions,async t=>{
  for(const phase of ['staging','prepared','swapped','deleted']){
    const f=await fixture(t),plan=await planCaptureMaintenance(f.root,f.request,f.domain),driver=join(f.root,'driver.py'),implementation=fileURLToPath(new URL('../runtime/capture-native.py',import.meta.url));
    // Only the owned test driver changes scheduling. Production guards/effects run unchanged.
    const script=`import os,sys,signal\nns={'__name__':'capture_test_driver'}\nexec(compile(open(${JSON.stringify(implementation)}).read(),${JSON.stringify(implementation)},'exec'),ns)\noriginal=ns['save']\ndef pause():\n os.write(2,b'OWNED_CHECKPOINT\\n');os.kill(os.getpid(),signal.SIGSTOP)\ndef saved(path,value):\n original(path,value)\n if ${JSON.stringify(phase)}!='deleted' and any(x.get('phase')==${JSON.stringify(phase)} for x in value.get('items',{}).values()):pause()\nns['save']=saved\nreal_unlink=os.unlink\ndef unlink(path,*a,**kw):\n result=real_unlink(path,*a,**kw)\n if ${JSON.stringify(phase)}=='deleted' and str(path).startswith('.moment-share-'):pause()\n return result\nos.unlink=unlink\nns['main']()\n`;
    writeFileSync(driver,script);let observed=false;
    const backend=(operation,input)=>nativeCapture(operation,input,{adapter:driver,onSpawn:child=>child.stderr.on('data',data=>{if(data.toString().includes('OWNED_CHECKPOINT')){observed=true;child.kill('SIGKILL');}})});
    await assert.rejects(applyCaptureMaintenance(f.root,plan,f.domain,{backend}),{code:'OUTCOME_UNKNOWN'});assert.equal(observed,true,'The exact owned durable checkpoint was observed');
    if(phase==='prepared'){
      const journalPath=join(captureDirectory(f.root,f.target),'maintenance-'+digest(plan).slice(7)+'.journal.json'),saved=readFileSync(journalPath),unknown=JSON.parse(saved),inode=statSync(f.replacement,{bigint:true}).ino;
      unknown.items['0'].phase='future-phase';writeFileSync(journalPath,canonical(unknown)+'\n');
      await assert.rejects(applyCaptureMaintenance(f.root,plan,f.domain,{reconcile:true}),{code:'CAPABILITY_UNAVAILABLE'});assert.equal(statSync(f.replacement,{bigint:true}).ino,inode);assert.equal(JSON.parse(readFileSync(journalPath,'utf8')).items['0'].phase,'future-phase');
      writeFileSync(journalPath,saved);
    }
    const receipt=await applyCaptureMaintenance(f.root,plan,f.domain,{reconcile:true});assert.equal(receipt.state,'complete');assert.deepEqual(readFileSync(f.source),readFileSync(f.replacement));assert.equal(readFileSync(f.world,'utf8'),'KEEP_WORLD');
    assert.equal(existsSync(join(captureDirectory(f.root,f.target),'scope.lock')),false);
  }
});

test('retired controller custody requires exact reconciliation and a completed replay clears only its own lock',nativeOptions,async t=>{
 const f=await fixture(t),plan=await planCaptureMaintenance(f.root,f.request,f.domain),module=new URL('../runtime/captures.mjs',import.meta.url).href,identity=digest(plan),abandon=()=>{const child=spawnSync(process.execPath,['--input-type=module','-e',`import {captureLock} from ${JSON.stringify(module)};captureLock(${JSON.stringify(f.root)},${JSON.stringify(f.target)},{operationDigest:${JSON.stringify(identity)}});`],{encoding:'utf8'});assert.equal(child.status,0,child.stderr);},lock=join(captureDirectory(f.root,f.target),'scope.lock');
 abandon();await assert.rejects(applyCaptureMaintenance(f.root,plan,f.domain),{code:'IDENTITY_CONFLICT'});assert.equal(existsSync(lock),true);
 const receipt=await applyCaptureMaintenance(f.root,plan,f.domain,{reconcile:true});assert.equal(receipt.state,'complete');assert.equal(existsSync(lock),false);
 abandon();writeFileSync(f.replacement,'LATER OWNER CONTENT');assert.deepEqual(await applyCaptureMaintenance(f.root,plan,f.domain,{reconcile:true}),receipt);assert.equal(existsSync(lock),false);assert.equal(readFileSync(f.replacement,'utf8'),'LATER OWNER CONTENT');
});
