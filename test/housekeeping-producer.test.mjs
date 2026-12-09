import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync,existsSync,realpathSync,symlinkSync,linkSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {HousekeepingRuntime} from '../runtime/housekeeping-runtime.mjs';
import {HousekeepingBackground} from '../runtime/housekeeping-background.mjs';
import {housekeepingFixture} from './housekeeping-fixture.mjs';
import {incident} from './helpers.mjs';
import {publishCapture,captureRead,retainedCapture} from '../runtime/captures.mjs';
import {publishHousekeeping} from '../runtime/housekeeping-records.mjs';
import {canonical,bytesDigest,digest,DomainError} from '../runtime/json.mjs';
import {catalogIdentity} from '../runtime/bindings.mjs';
import {beginReformHousekeeping,sealReformHousekeeping} from '../runtime/reform-housekeeping.mjs';
import * as reform from '../runtime/reform-housekeeping.mjs';

function sourceProvenance(){
 const file=(name,text)=>{const bytes=Buffer.from(text);return {name,dataBase64:bytes.toString('base64'),digest:bytesDigest(bytes)};};
 return {secretsExcluded:true,files:[file('controller.py','# Exact ignored normal controller\n'),file('helper.py','# Exact ignored native helper\n')],invocation:{argv:['/qualified/python3','controller.py','@moment-report-root'],environment:{JAVA_HOME:'/qualified/jdk25'}}};
}

async function fixture(t,{crossContext=false}={}){
 const f=await housekeepingFixture(t),domain=async(method,args)=>{const value=await f.domain(method,args);return method==='system.describe'?{...value,principalId:f.ownerId}:value;},root=realpathSync(f.directory);
 let producerParent=f.parent;
 if(crossContext){
  const contextId=randomUUID();await domain('context.create',{...f.create,id:contextId,idempotencyKey:randomUUID()});
  producerParent=await domain('incident.create',{contextId,expectedRevision:(await domain('context.get',{contextId})).revision,idempotencyKey:randomUUID(),id:randomUUID(),incident:{...incident,purpose:'Independent producer context'}});
 }
 mkdirSync(join(root,'runtime'),{recursive:true,mode:0o700});
 const config={formatVersion:1,enabled:true,id:randomUUID(),principalId:f.ownerId,sourceDigest:catalogIdentity.sourceDigest,producer:'reform.native-platform/1',parent:{...f.target,incidentId:f.parent.ref.id},category:'owned-native-platform',maximumPreparationsPerHour:128,maximumBatchesPerHour:128,reconciliationMillis:60000,maximumFiles:2,maximumBytes:1048576,maximumWitnessBytes:1048576,metadataReserveBytes:1048576,foregroundReserveBytes:0,recoveryBytes:0,lowWaterBytes:0,targetWaterBytes:0,loss:{acknowledged:true,limitations:['Superseded successful full logs may retire; keep every result/image and all major negatives.']},authority:{sources:[f.capture.record],method:'Isolated owner selects a real native producer protocol, independent sealed run roles and exact resource/consumer commitments.',artifactDigests:[f.capture.digest]},consumers:{complete:true,dispositionAware:true,externalWriters:false,participants:['Owned native producer wrapper and disposition-aware report reader']}};
 config.parent={systemId:f.systemId,contextId:producerParent.ref.contextId,incidentId:producerParent.ref.id};
 writeFileSync(join(root,'runtime/housekeeping-producer.json'),canonical(config),{mode:0o600});
 const preparation=new HousekeepingRuntime(root,f.systemId,domain,{watchFiles:false}),background=new HousekeepingBackground(root,preparation,domain,{watchFiles:false});preparation.onChange=()=>background.wake();t.after(async()=>{await background.close();await preparation.close();});
 let deadPid;for(const pid of [2147483647,2147483646])try{process.kill(pid,0);}catch(e){if(e.code==='ESRCH'){deadPid=pid;break;}}assert.ok(deadPid);
 const create=async(order,{major=false,active=false,dependencies=[]}={})=>{
  const child=f.write('incident.create',{id:randomUUID(),incident:{...incident,purpose:'Actual producer outcome; no acceptance relabel'}}).value,target={...f.target,incidentId:child.ref.id},dir=join(root,'incidents',target.incidentId,'captures');mkdirSync(dir,{recursive:true,mode:0o700});
  const result=Buffer.from(JSON.stringify({status:major?'FAIL':'PASS',fixtureRemoved:true,boots:[{native:{point:order}}]})),log=Buffer.alloc(65536,order),payload=(id,path,data,kind)=>({id,path,kind,bytes:data.length,digest:bytesDigest(data),pins:[],dependencies:[],requiredBy:id==='result'?['outcome']:[],availability:{kind:'present'}});
  writeFileSync(join(dir,'result.json'),result);writeFileSync(join(dir,'first.log'),log);
  const manifest={formatVersion:1,id:randomUUID(),target,generation:1,run:{id:child.ref.id,category:config.category,state:active?'active':'completed',current:active,order,pins:[],dependencies:[]},provenance:{dirtyInputDigests:[],tools:['Independent native platform probe'],commands:['Qualified normal producer'],environment:[],outcomes:[major?'Observed negative':'Observed pass'],limitations:['Reduced adapter fixture; no graphical qualification']},claims:[{id:'outcome',summary:major?'Original negative':'Original pass',outcome:'observed',sources:[],payloadIds:['result'],limitations:[]}],payloads:[payload('log','captures/first.log',log,'cache'),payload('result','captures/result.json',result,'observation')],continuation:{summary:'Retain result and next discriminator',unresolved:[]},evidence:{sources:[f.capture.record],method:'Owned reduced native producer report and full log',artifactDigests:[]}};
  const captured=await publishCapture(root,{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest},domain),exp={formatVersion:1,id:manifest.run.id,target,parent:config.parent,manifestDigest:captured.digest,artifacts:[{id:'log',role:'intermediate'},{id:'result',role:'witness'}],resumption:{question:'Which point edit was observed?',outcome:manifest.provenance.outcomes[0],nextAction:'Read original report before choosing the next real native check',unresolved:major?['Original negative remains unresolved']:[],inputs:[{label:'Immutable library',identity:'Exact frozen coordinate',availability:'present',effort:'Use independently retained product'}],witnesses:[{artifact:{target,payloadId:'result'},rationale:'Original native outcome'}],dependencies,recipe:['Use current frozen product and native producer; never relabel old outcomes'],replayability:'rebuild-with-effort',limitations:['Historical full logs may be intentionally unavailable; exact timing replay is not promised']},evidence:{sources:[captured.record],method:'Actual bounded producer package',artifactDigests:[captured.digest]}};
  const packaged=await publishHousekeeping(root,{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),id:randomUUID(),experiment:exp},domain);
  if(!active)assert.equal(f.write('incident.update',{incidentId:target.incidentId,incident:{...child.value,status:'completed',continuation:[packaged.record,packaged.history]},evidence:exp.evidence}).ok,true);
  return {target,dir,result,log,input:{producer:config.producer,target,record:packaged.record,manifestDigest:captured.digest,completion:{writerReleased:true,wrapperPid:deadPid,nativePids:[deadPid],major}}};
 };
 const adapterDomain=async(method,args)=>method==='housekeeping.status'?preparation.status(args):method==='housekeeping.acquire'?preparation.acquire(args):method==='housekeeping.release'?preparation.release(args):method==='housekeeping.enroll'?preparation.enroll(args):domain(method,args);
 return {...f,root,config,domain,preparation,background,create,adapterDomain,deadPid};
}

test('ordinary runs require explicit current enrollment, terminal processes and independent sealed roles',async t=>{
 const f=await fixture(t),active=await f.create(1,{active:true});await assert.rejects(f.preparation.enroll(active.input),{code:'FORBIDDEN'});
 const row=await f.create(2),live=structuredClone(row.input);live.completion.wrapperPid=process.pid;await assert.rejects(f.preparation.enroll(live),{code:'CAPABILITY_UNAVAILABLE'});assert.equal(f.preparation.producerFamily.saved,undefined);
 const wrong=structuredClone(row.input);wrong.producer='unrelated-producer';await assert.rejects(f.preparation.enroll(wrong),{code:'FORBIDDEN'});
 assert.equal((await f.preparation.enroll(row.input)).enrolled,true);assert.equal((await f.preparation.enroll(row.input)).replayed,true);await f.background.idle();assert.equal(f.preparation.family,f.preparation.producerFamily);assert.equal(f.background.status().state,'ready');
});

test('normal package completion drives native background retirement, retains latest two and every original result', {skip:process.platform!=='darwin',timeout:30000},async t=>{
 const f=await fixture(t),rows=[];
 for(let order=1;order<=5;order++){const row=await f.create(order);rows.push(row);await f.preparation.enroll(row.input);await f.background.idle();assert.notEqual(f.background.status().state,'unavailable',JSON.stringify(f.background.status()));}
 for(let i=0;i<rows.length;i++){const row=rows[i],packet=await captureRead(f.root,{target:row.target,payloadIds:['log','result'],maximumBytes:65536},f.domain);assert.equal(packet.payloads.find(p=>p.id==='log').declared.kind,i<3?'intentionally-retired':'present',JSON.stringify({background:f.background.status(),family:f.preparation.family.status(),deferrals:Object.values(f.background.saved.jobs).map(j=>j.last?.id).filter(Boolean).map(id=>JSON.parse(readFileSync(join(f.root,'runtime/housekeeping/effect-'+id+'.json'))).plan?.deferred)}));assert.deepEqual(readFileSync(join(row.dir,'result.json')),row.result);assert.equal(existsSync(join(row.dir,'first.log')),i>=3);}
 assert.equal(f.preparation.family.saved.children.length,2);assert.equal(f.preparation.family.saved.retiredCount,3);assert.equal(f.preparation.ledger.status().operations.length,0);assert.equal((await f.preparation.enroll(rows[0].input)).replayed,true);assert.equal(f.preparation.family.saved.children.length,2);assert.equal(existsSync(join(rows[0].dir,'first.log')),false);
});

test('a major negative retains full logs while it rotates out of the independent working frontier',{skip:process.platform!=='darwin',timeout:30000},async t=>{
 const f=await fixture(t),negative=await f.create(1,{major:true});await f.preparation.enroll(negative.input);await f.background.idle();
 for(let order=2;order<=5;order++){const row=await f.create(order);await f.preparation.enroll(row.input);await f.background.idle();}
 assert.deepEqual(readFileSync(join(negative.dir,'first.log')),negative.log);assert.deepEqual(readFileSync(join(negative.dir,'result.json')),negative.result);assert.equal(f.preparation.family.saved.children.length,2);assert.equal(f.preparation.family.saved.retiredCount,2);
});

test('a real run with cross-package requirements is held rather than adopted with incomplete coverage',async t=>{
 const f=await fixture(t),row=await f.create(1,{dependencies:[{target:f.target,payloadId:'input',use:'runtime'}]});await assert.rejects(f.preparation.enroll(row.input),{code:'CAPABILITY_UNAVAILABLE'});assert.equal(existsSync(join(row.dir,'first.log')),true);assert.equal(f.preparation.family.saved,undefined);
});

test('the native producer hook allocates before output, seals normal results and keeps enabled background operation',{skip:process.platform!=='darwin',timeout:30000},async t=>{
 const f=await fixture(t),rows=[];
 for(let order=1;order<=4;order++){
  const input={id:randomUUID(),parent:f.config.parent,category:f.config.category,order,reportDirectory:'neoforge-26_3/minimum/client-time-lane-points',library:{version:'0.5-dev17',sha256:'a'.repeat(64)},sourceRevision:'c'.repeat(40),dirtyInputDigests:order===2?['sha256:'+'e'.repeat(64)]:[],provenance:sourceProvenance(),question:'Observe actual point editing',nextAction:'Read native result before the next edit',maximumOutputBytes:1048576,recoveryBytes:0},allocated=await beginReformHousekeeping(f.root,input,f.adapterDomain);
  assert.equal(f.preparation.ledger.status().reservations.length,1);assert.equal(existsSync(allocated.reportDirectory),false);assert.equal(allocated.roles['result.json'],'witness');assert.deepEqual((await retainedCapture(f.root,allocated.target,f.domain)).manifest.provenance.dirtyInputDigests,input.dirtyInputDigests);
  mkdirSync(allocated.reportDirectory,{recursive:true,mode:0o700});const result=Buffer.from(JSON.stringify({status:order===1?'FAIL':'PASS',fixtureRemoved:true,boots:[{run:{exitCode:0}}],version:input.library.version,sha256:input.library.sha256}));writeFileSync(join(allocated.reportDirectory,'result.json'),result);writeFileSync(join(allocated.reportDirectory,'first.log'),Buffer.alloc(65536,order));writeFileSync(join(allocated.reportDirectory,'first.png'),Buffer.from('Original image bytes'));
  const seal={id:input.id,completion:{wrapperPid:f.deadPid,nativePids:[f.deadPid],writerReleased:true,major:false}},done=await sealReformHousekeeping(f.root,seal,f.adapterDomain);await f.background.idle();assert.equal(done.enrolled,true);assert.equal(done.major,order===1);assert.equal((await sealReformHousekeeping(f.root,seal,f.adapterDomain)).replayed,true);assert.equal(f.preparation.ledger.status().reservations.length,0);rows.push({input,allocated,result});
 }
 for(const [i,row]of rows.entries()){assert.deepEqual(readFileSync(join(row.allocated.reportDirectory,'result.json')),row.result);assert.equal(existsSync(join(row.allocated.reportDirectory,'first.png')),true);assert.equal(existsSync(join(row.allocated.reportDirectory,'first.log')),i!==1);const source=join(f.root,'incidents',row.input.id,'captures/provenance');for(const file of row.input.provenance.files)assert.deepEqual(readFileSync(join(source,file.name)),Buffer.from(file.dataBase64,'base64'));assert.equal(JSON.parse(readFileSync(join(source,'invocation.json'))).argv.at(-1),row.allocated.reportRoot);}
 assert.equal(f.preparation.family.status().state,'ready');assert.equal(f.background.status().state,'ready');assert.equal(f.preparation.family.config.enabled,true);assert.equal(f.preparation.family.saved.children.length,2);
 await assert.rejects(beginReformHousekeeping(f.root,rows[0].input,f.adapterDomain),{code:'FORBIDDEN'});
});

test('an unresolved native fixture stays protected with its exact reservation and seal retry',async t=>{
 const f=await fixture(t),input={id:randomUUID(),parent:f.config.parent,category:f.config.category,order:1,reportDirectory:'neoforge-26_3/minimum/client-points',library:{version:'0.5-dev17',sha256:'b'.repeat(64)},sourceRevision:'c'.repeat(40),dirtyInputDigests:[],provenance:sourceProvenance(),question:'Observe native points',nextAction:'Inspect the original failure',maximumOutputBytes:1048576,recoveryBytes:0},allocated=await beginReformHousekeeping(f.root,input,f.adapterDomain);mkdirSync(allocated.reportDirectory,{recursive:true,mode:0o700});writeFileSync(join(allocated.reportDirectory,'result.json'),JSON.stringify({status:'PASS',fixtureRemoved:false,boots:[{}],version:input.library.version,sha256:input.library.sha256}));
 const seal={id:input.id,completion:{wrapperPid:f.deadPid,nativePids:[f.deadPid],writerReleased:true,major:false}};await assert.rejects(sealReformHousekeeping(f.root,seal,f.adapterDomain),{code:'FORBIDDEN'});assert.equal(f.preparation.ledger.status().reservations.length,1);assert.equal(f.preparation.family.saved,undefined);await assert.rejects(beginReformHousekeeping(f.root,input,f.adapterDomain),{code:'FORBIDDEN'});
});

test('an early controller failure settles the original child without inventing a native boot',async t=>{
 const f=await fixture(t),input={id:randomUUID(),parent:f.config.parent,category:f.config.category,order:1,reportDirectory:'neoforge-26_3/minimum/client-points',library:{version:'0.5-dev23',sha256:'b'.repeat(64)},sourceRevision:'c'.repeat(40),dirtyInputDigests:[],provenance:sourceProvenance(),question:'Observe actual native points',nextAction:'Resolve the early controller failure before selecting another run',maximumOutputBytes:1048576,recoveryBytes:0};
 const allocated=await beginReformHousekeeping(f.root,input,f.adapterDomain);mkdirSync(allocated.reportDirectory,{recursive:true,mode:0o700});
 const original=Buffer.from(JSON.stringify({status:'FAIL',fixtureRemoved:true,boots:[],version:input.library.version,sha256:input.library.sha256}));writeFileSync(join(allocated.reportDirectory,'result.json'),original);writeFileSync(join(allocated.reportDirectory,'first.log'),'Original early failure, not a completed native boot');
 const seal={id:input.id,completion:{writerReleased:true,wrapperPid:f.deadPid,nativePids:[],major:true}};
 await assert.rejects(sealReformHousekeeping(f.root,seal,f.adapterDomain),{code:'FORBIDDEN'});assert.equal(f.preparation.ledger.status().reservations.length,1);
 assert.equal(typeof reform.abortReformHousekeeping,'function','Missing supported adapter settlement after a pre-boot failure');
 const abort={id:input.id,reason:'The original controller failed before recording any completed boot',termination:{kind:'terminal',wrapperPid:f.deadPid,nativePids:[],writerReleased:true,fixtureRemoved:true,desktopReleased:true}};
 const done=await reform.abortReformHousekeeping(f.root,abort,f.adapterDomain);assert.equal(done.cancelled,true);assert.equal(done.enrolled,false);assert.equal(f.preparation.ledger.status().reservations.length,0);assert.equal(f.preparation.producerFamily.saved,undefined);
 assert.deepEqual(readFileSync(join(allocated.reportDirectory,'result.json')),original);assert.equal(JSON.parse(original).boots.length,0);
 assert.equal((await f.domain('incident.get',{contextId:f.contextId,incidentId:input.id})).value.status,'cancelled');
 assert.equal((await reform.abortReformHousekeeping(f.root,abort,f.adapterDomain)).replayed,true);
 await assert.rejects(reform.abortReformHousekeeping(f.root,{...abort,reason:'Changed historical reason'},f.adapterDomain),{code:'IDENTITY_CONFLICT'});
 await assert.rejects(beginReformHousekeeping(f.root,input,f.adapterDomain),{code:'FORBIDDEN'});await assert.rejects(sealReformHousekeeping(f.root,seal,f.adapterDomain),{code:'FORBIDDEN'});
});

test('pre-launch abort needs no invented PID and live producer termination still refuses',async t=>{
 const f=await fixture(t),allocate=order=>beginReformHousekeeping(f.root,{id:randomUUID(),parent:f.config.parent,category:f.config.category,order,reportDirectory:'neoforge-26_3/minimum/client-points',library:{version:'0.5-dev23',sha256:'b'.repeat(64)},sourceRevision:'c'.repeat(40),dirtyInputDigests:[],provenance:sourceProvenance(),question:'Observe actual native points',nextAction:'Resolve launch admission before selecting another run',maximumOutputBytes:1048576,recoveryBytes:0},f.adapterDomain);
 const a=await allocate(1),request={id:a.target.incidentId,reason:'Launch admission refused before a controller was started',termination:{kind:'not-started',writerReleased:true,fixtureRemoved:true,desktopReleased:true}};
 const done=await reform.abortReformHousekeeping(f.root,request,f.adapterDomain);assert.equal(done.cancelled,true);assert.equal(f.preparation.ledger.status().reservations.length,0);assert.equal(existsSync(join(a.reportDirectory,'result.json')),false);assert.equal(JSON.parse(readFileSync(join(f.root,'incidents',request.id,'captures/abort.json'))).termination.kind,'not-started');
 const b=await allocate(2),live={id:b.target.incidentId,reason:'Early controller failed',termination:{kind:'terminal',wrapperPid:process.pid,nativePids:[],writerReleased:true,fixtureRemoved:true,desktopReleased:true}};
 await assert.rejects(reform.abortReformHousekeeping(f.root,live,f.adapterDomain),{code:'CAPABILITY_UNAVAILABLE'});assert.equal(f.preparation.ledger.status().reservations.length,1);assert.equal(JSON.parse(readFileSync(b.journalPath)).abortion,undefined);
 await assert.rejects(reform.abortReformHousekeeping(f.root,{...live,termination:{...live.termination,wrapperPid:f.deadPid,writerReleased:false}},f.adapterDomain),{code:'INVALID_ARGUMENT'});
 await reform.abortReformHousekeeping(f.root,{...live,termination:{...live.termination,wrapperPid:f.deadPid}},f.adapterDomain);assert.equal(f.preparation.ledger.status().reservations.length,0);
});

test('abort rejects unknown output and reconciles a lost exact release acknowledgment',async t=>{
 const f=await fixture(t),input={id:randomUUID(),parent:f.config.parent,category:f.config.category,order:1,reportDirectory:'neoforge-26_3/minimum/client-points',library:{version:'0.5-dev23',sha256:'b'.repeat(64)},sourceRevision:'c'.repeat(40),dirtyInputDigests:[],provenance:sourceProvenance(),question:'Observe actual native points',nextAction:'Inspect original partial output',maximumOutputBytes:1048576,recoveryBytes:0},a=await beginReformHousekeeping(f.root,input,f.adapterDomain),abort={id:input.id,reason:'The actual controller stopped before a complete report',termination:{kind:'terminal',wrapperPid:f.deadPid,nativePids:[],writerReleased:true,fixtureRemoved:true,desktopReleased:true}};
 writeFileSync(join(a.reportRoot,'unexpected.log'),'Keep unknown evidence');await assert.rejects(reform.abortReformHousekeeping(f.root,abort,f.adapterDomain),{code:'FORBIDDEN'});assert.equal(f.preparation.ledger.status().reservations.length,1);assert.equal(JSON.parse(readFileSync(a.journalPath)).abortion,undefined);
 // A separate allocated child exercises recovery; do not erase the held
 // unexpected evidence or pretend that its refusal released anything.
 const b=await beginReformHousekeeping(f.root,{...input,id:randomUUID(),order:2},f.adapterDomain),request={...abort,id:b.target.incidentId};mkdirSync(b.reportDirectory,{recursive:true,mode:0o700});writeFileSync(join(b.reportDirectory,'first.log'),'Original partial native output');
 let lost=false;const domain=async(method,args)=>{const value=await f.adapterDomain(method,args);if(method==='housekeeping.release'&&!lost){lost=true;throw new DomainError('OUTCOME_UNKNOWN','Lost abort release acknowledgment','reconcile');}return value;};
 await assert.rejects(reform.abortReformHousekeeping(f.root,request,domain),{code:'OUTCOME_UNKNOWN'});const original=JSON.parse(readFileSync(b.journalPath)).steps.abortRelease.input;assert.equal(f.preparation.ledger.status().reservations.length,1);
 const done=await reform.abortReformHousekeeping(f.root,request,domain);assert.equal(done.cancelled,true);assert.deepEqual(JSON.parse(readFileSync(b.journalPath)).steps.abortRelease.input,original);assert.equal(f.preparation.ledger.status().reservations.length,1);assert.equal(readFileSync(join(b.reportDirectory,'first.log'),'utf8'),'Original partial native output');assert.equal(existsSync(join(a.reportRoot,'unexpected.log')),true);
});

test('abort witness limits and redirected child meaning retain the exact allocation',async t=>{
 const f=await fixture(t),input={id:randomUUID(),parent:f.config.parent,category:f.config.category,order:1,reportDirectory:'neoforge-26_3/minimum/client-points',library:{version:'0.5-dev23',sha256:'b'.repeat(64)},sourceRevision:'c'.repeat(40),dirtyInputDigests:[],provenance:sourceProvenance(),question:'Observe actual native points',nextAction:'Preserve the interrupted evidence',maximumOutputBytes:1048576,recoveryBytes:0},a=await beginReformHousekeeping(f.root,input,f.adapterDomain),request={id:input.id,reason:'Controller stopped with original partial output',termination:{kind:'terminal',wrapperPid:f.deadPid,nativePids:[],writerReleased:true,fixtureRemoved:true,desktopReleased:true}};
 mkdirSync(a.reportDirectory,{recursive:true,mode:0o700});for(let i=0;i<64;i++)writeFileSync(join(a.reportDirectory,'piece-'+i+'.log'),'Original '+i);
 await assert.rejects(reform.abortReformHousekeeping(f.root,request,f.adapterDomain),{code:'LIMIT_EXCEEDED'});assert.equal(f.preparation.ledger.status().reservations.length,1);assert.equal(JSON.parse(readFileSync(a.journalPath)).abortion,undefined);assert.equal(existsSync(join(a.reportDirectory,'piece-63.log')),true);
 const original=(await f.domain('incident.get',{contextId:f.contextId,incidentId:input.id})).value,changed={...original,purpose:'New owner-selected work on this child'};assert.equal(f.write('incident.update',{incidentId:input.id,incident:changed,evidence:f.config.authority}).ok,true);
 await assert.rejects(reform.abortReformHousekeeping(f.root,request,f.adapterDomain),{code:'REVISION_CONFLICT'});assert.deepEqual((await f.domain('incident.get',{contextId:f.contextId,incidentId:input.id})).value,changed);assert.equal(f.preparation.ledger.status().reservations.length,1);
});

test('out-of-order independent completions retain the newest two runs and reject colliding original orders',{skip:process.platform!=='darwin',timeout:30000},async t=>{
 const f=await fixture(t),rows=[];for(const order of [3,1,2]){const row=await f.create(order);rows.push(row);await f.preparation.enroll(row.input);await f.background.idle();}
 assert.equal(existsSync(join(rows[1].dir,'first.log')),false);assert.equal(existsSync(join(rows[0].dir,'first.log')),true);assert.equal(existsSync(join(rows[2].dir,'first.log')),true);assert.equal(f.preparation.family.saved.lastOrder,3);
 const collision=await f.create(1);await assert.rejects(f.preparation.enroll(collision.input),{code:'IDENTITY_CONFLICT'});assert.equal(existsSync(join(collision.dir,'first.log')),true);
});

test('changed original witnesses and changed enrollment bytes retain all full output',async t=>{
 const f=await fixture(t),row=await f.create(1);writeFileSync(join(row.dir,'result.json'),'Changed original');await assert.rejects(f.preparation.enroll(row.input),{code:'IDENTITY_CONFLICT'});assert.equal(f.preparation.family.saved,undefined);
 const current=await f.create(2);await f.preparation.enroll(current.input);await f.background.idle();const original=readFileSync(join(f.root,'runtime/housekeeping-producer.json'));writeFileSync(join(f.root,'runtime/housekeeping-producer.json'),canonical({...f.config,maximumBytes:123456}),{mode:0o600});f.preparation.reload();assert.equal(f.preparation.status().state,'unavailable');assert.equal(existsSync(join(current.dir,'first.log')),true);writeFileSync(join(f.root,'runtime/housekeeping-producer.json'),original);
});

test('a real coordination revision race preserves the refusal and refreshes only the rejected capacity request',async t=>{
 const f=await fixture(t),input={id:randomUUID(),parent:f.config.parent,category:f.config.category,order:1,reportDirectory:'neoforge-26_3/minimum/client-points',library:{version:'0.5-dev17',sha256:'b'.repeat(64)},sourceRevision:'c'.repeat(40),dirtyInputDigests:[],provenance:sourceProvenance(),question:'Observe native points',nextAction:'Read original result',maximumOutputBytes:1048576,recoveryBytes:0};let raced=false;
 const domain=async(method,args)=>{if(method==='housekeeping.acquire'&&!raced){raced=true;const ledger=f.preparation.ensureLedger(),other=await f.preparation.acquire({kind:'capacity',expectedRevision:ledger.revision(),idempotencyKey:randomUUID(),holder:'Unrelated bounded foreground',bytes:1,recoveryBytes:0});f.preparation.release({kind:'capacity',expectedRevision:ledger.revision(),idempotencyKey:randomUUID(),reservation:other.reservation});}return f.adapterDomain(method,args);};
 const allocated=await beginReformHousekeeping(f.root,input,domain),state=JSON.parse(readFileSync(allocated.journalPath));assert.equal(state.steps.capacity.refusals.length,1);assert.equal(state.steps.capacity.refusals[0].code,'REVISION_CONFLICT');assert.ok(state.steps.capacity.input.expectedRevision>state.steps.capacity.refusals[0].input.expectedRevision);assert.equal(f.preparation.ledger.status().reservations.length,1);
});

test('a lost real capacity acknowledgment retries the original request without another reservation',async t=>{
 const f=await fixture(t),input={id:randomUUID(),parent:f.config.parent,category:f.config.category,order:1,reportDirectory:'neoforge-26_3/minimum/client-points',library:{version:'0.5-dev17',sha256:'b'.repeat(64)},sourceRevision:'c'.repeat(40),dirtyInputDigests:[],provenance:sourceProvenance(),question:'Observe native points',nextAction:'Read original result',maximumOutputBytes:1048576,recoveryBytes:0};let lost=false;
 const domain=async(method,args)=>{const result=await f.adapterDomain(method,args);if(method==='housekeeping.acquire'&&!lost){lost=true;throw new DomainError('OUTCOME_UNKNOWN','Lost actual acquisition acknowledgment','reconcile');}return result;};
 await assert.rejects(beginReformHousekeeping(f.root,input,domain),{code:'OUTCOME_UNKNOWN'});const path=join(f.root,'runtime/housekeeping/reform-'+input.id+'.json'),before=JSON.parse(readFileSync(path)).steps.capacity.input;assert.equal(f.preparation.ledger.status().reservations.length,1);
 await beginReformHousekeeping(f.root,input,domain);const after=JSON.parse(readFileSync(path));assert.deepEqual(after.steps.capacity.input,before);assert.equal(after.steps.capacity.refusals,undefined);assert.equal(f.preparation.ledger.status().reservations.length,1);
});

test('missing dirty-source declaration and ambiguous original reports refuse before enrollment',async t=>{
 const f=await fixture(t),input={id:randomUUID(),parent:f.config.parent,category:f.config.category,order:1,reportDirectory:'neoforge-26_3/minimum/client-points',library:{version:'0.5-dev17',sha256:'b'.repeat(64)},sourceRevision:'c'.repeat(40),provenance:sourceProvenance(),question:'Observe native points',nextAction:'Preserve source and original outcome',maximumOutputBytes:1048576,recoveryBytes:0};
 await assert.rejects(beginReformHousekeeping(f.root,input,f.adapterDomain),{code:'INVALID_ARGUMENT'});assert.equal(f.preparation.ledger?.status().reservations.length??0,0);
 input.dirtyInputDigests=['sha256:'+'d'.repeat(64)];const allocated=await beginReformHousekeeping(f.root,input,f.adapterDomain);mkdirSync(allocated.reportDirectory,{recursive:true,mode:0o700});const original='{"status":"FAIL","status":"PASS","fixtureRemoved":true,"boots":[{}],"version":"0.5-dev17","sha256":"'+input.library.sha256+'"}';writeFileSync(join(allocated.reportDirectory,'result.json'),original);
 await assert.rejects(sealReformHousekeeping(f.root,{id:input.id,completion:{writerReleased:true,wrapperPid:f.deadPid,nativePids:[f.deadPid],major:false}},f.adapterDomain),{code:'INVALID_ARGUMENT'});assert.equal(readFileSync(join(allocated.reportDirectory,'result.json'),'utf8'),original);assert.equal(f.preparation.family.saved,undefined);assert.equal(f.preparation.ledger.status().reservations.length,1);
});

test('source provenance refuses changed bytes and credential-like source before allocating work',async t=>{
 const f=await fixture(t),input={id:randomUUID(),parent:f.config.parent,category:f.config.category,order:1,reportDirectory:'neoforge-26_3/minimum/client-points',library:{version:'0.5-dev17',sha256:'b'.repeat(64)},sourceRevision:'c'.repeat(40),dirtyInputDigests:[],provenance:sourceProvenance(),question:'Observe native points',nextAction:'Read retained exact sources',maximumOutputBytes:1048576,recoveryBytes:0};input.provenance.files[0].digest='sha256:'+'0'.repeat(64);await assert.rejects(beginReformHousekeeping(f.root,input,f.adapterDomain),{code:'IDENTITY_CONFLICT'});assert.equal(f.preparation.ledger?.status().reservations.length??0,0);
 const text=Buffer.from('access_token = "DO_NOT_PERSIST_THIS_TEST_ONLY_VALUE"');input.provenance.files[0]={name:'controller.py',dataBase64:text.toString('base64'),digest:bytesDigest(text)};await assert.rejects(beginReformHousekeeping(f.root,input,f.adapterDomain),{code:'FORBIDDEN'});assert.equal(existsSync(join(f.root,'runtime/housekeeping/reform-'+input.id+'.json')),false);
});


test('native allocation retains cross-context authority without using foreign graph assertion sources',async t=>{
 const f=await fixture(t,{crossContext:true}),input={id:randomUUID(),parent:f.config.parent,category:f.config.category,order:1,reportDirectory:'neoforge-26_3/minimum/client-points',library:{version:'0.5-dev25',sha256:'b'.repeat(64)},sourceRevision:'c'.repeat(40),dirtyInputDigests:[],provenance:sourceProvenance(),question:'Observe native output in its own context',nextAction:'Read the actual original outcome',maximumOutputBytes:1048576,recoveryBytes:0};
 const allocated=await beginReformHousekeeping(f.root,input,f.adapterDomain),capture=await retainedCapture(f.root,allocated.target,f.domain);
 assert.equal(capture.manifest.evidence.sources.every(ref=>ref.contextId===input.parent.contextId),true);
 assert.ok(capture.manifest.provenance.environment.some(row=>row.includes(f.capture.record.id)&&row.includes(f.contextId)));
 const abort={id:input.id,reason:'No native was launched in this isolated allocation control',termination:{kind:'not-started',writerReleased:true,fixtureRemoved:true,desktopReleased:true}};
 assert.equal((await reform.abortReformHousekeeping(f.root,abort,f.adapterDomain)).cancelled,true);
 assert.equal(f.preparation.ledger.status().reservations.length,0);
});


// Construct the persisted d54 protocol, then exercise its actual kernel refusal.
// Only isolated fixture journals are changed; production recovery must retain them.
async function refusedLegacyAllocation(f,input){
 const interrupted=async(method,args)=>{
  if(method==='graph.transact'&&args.changes.some(c=>c.kind==='record.put'&&c.record.schema.name==='local.capture-manifest'))throw new DomainError('OUTCOME_UNKNOWN','Fixture stopped before the original record dispatch','reconcile');
  return f.adapterDomain(method,args);
 };
 await assert.rejects(beginReformHousekeeping(f.root,input,interrupted),{code:'OUTCOME_UNKNOWN'});
 const path=join(f.root,'runtime/housekeeping/reform-'+input.id+'.json'),state=JSON.parse(readFileSync(path)),allocation=state.steps.allocation;
 allocation.input.manifest.evidence=structuredClone(f.config.authority);
 allocation.input.manifest.provenance.environment=allocation.input.manifest.provenance.environment.filter(row=>!row.startsWith('Original standing producer authority observation: '));
 allocation.requestDigest=digest(allocation.input);
 const publicationPath=join(f.root,'incidents',input.id,'captures/retention/publication-'+digest({contextId:input.parent.contextId,idempotencyKey:allocation.input.idempotencyKey}).slice(7)+'.json'),publication=JSON.parse(readFileSync(publicationPath));
 publication.input=structuredClone(allocation.input);publication.identity=digest(publication.input);
 for(const change of publication.steps.record.request.changes){if(change.kind==='record.put')change.record.value=structuredClone(allocation.input.manifest);else change.assertion.evidence=structuredClone(f.config.authority);}
 writeFileSync(path,canonical(state),{mode:0o600});writeFileSync(publicationPath,canonical(publication),{mode:0o600});
 await assert.rejects(publishCapture(f.root,allocation.input,f.adapterDomain),{code:'NOT_FOUND',message:'Reference is not in this context'});
 return {path,original:structuredClone(allocation),publicationPath,publicationBytes:readFileSync(publicationPath)};
}
function crossContextInput(f){return {id:randomUUID(),parent:f.config.parent,category:f.config.category,order:1,reportDirectory:'neoforge-26_3/minimum/client-points',library:{version:'0.5-dev25',sha256:'b'.repeat(64)},sourceRevision:'c'.repeat(40),dirtyInputDigests:[],provenance:sourceProvenance(),question:'Observe the actual independent native outcome',nextAction:'Preserve the original refusal and settle its exact attempt',maximumOutputBytes:1048576,recoveryBytes:0};}

test('legacy cross-context allocation reconciles its exact child and capacity, preserving refused requests and lost acknowledgments',async t=>{
 const f=await fixture(t,{crossContext:true}),input=crossContextInput(f),legacy=await refusedLegacyAllocation(f,input),reservation=structuredClone(f.preparation.ledger.status().reservations);
 await f.domain('incident.create',{contextId:input.parent.contextId,expectedRevision:(await f.domain('context.get',{contextId:input.parent.contextId})).revision,idempotencyKey:randomUUID(),id:randomUUID(),incident:{...incident,purpose:'Unrelated foreground work advanced the shared context'}});
 // An unknown outcome cannot authorize a successor, even when this test knows
 // that its injected dispatch did not commit.
 const unknown=async(method,args)=>{
  if(method==='graph.transact'&&args.idempotencyKey===input.id+':allocation:record')throw new DomainError('OUTCOME_UNKNOWN','Original acknowledgment unavailable','reconcile');
  return f.adapterDomain(method,args);
 };
 await assert.rejects(beginReformHousekeeping(f.root,input,unknown),{code:'OUTCOME_UNKNOWN'});
 assert.equal(JSON.parse(readFileSync(legacy.path)).steps.allocationRepair,undefined);assert.equal(canonical(f.preparation.ledger.status().reservations),canonical(reservation));
 let lost=false,lostLock;
 const lockPath=join(f.root,'incidents',input.id,'captures/retention/scope.lock');
 const domain=async(method,args)=>{
  const result=await f.adapterDomain(method,args);
  if(!lost&&method==='graph.transact'&&args.idempotencyKey===input.id+':allocation-local-evidence:record'){lost=true;lostLock=JSON.parse(readFileSync(lockPath));throw new DomainError('OUTCOME_UNKNOWN','Successor record committed before its acknowledgment was lost','reconcile');}
  return result;
 };
 await assert.rejects(beginReformHousekeeping(f.root,input,domain),{code:'OUTCOME_UNKNOWN'});
 const successor=structuredClone(JSON.parse(readFileSync(legacy.path)).steps.allocationRepair.input);
 assert.equal(lostLock.operationDigest,digest(successor),'A retired repair lock must identify the exact saved successor request');
 writeFileSync(lockPath,canonical({...lostLock,pid:f.deadPid}),{mode:0o600});
 const allocated=await beginReformHousekeeping(f.root,input,domain),state=JSON.parse(readFileSync(legacy.path));
 assert.deepEqual(state.steps.allocation,legacy.original);assert.deepEqual(readFileSync(legacy.publicationPath),legacy.publicationBytes);assert.deepEqual(state.steps.allocationRepair.input,successor);assert.equal(canonical(f.preparation.ledger.status().reservations),canonical(reservation));
 assert.equal(allocated.target.incidentId,input.id);assert.equal((await retainedCapture(f.root,allocated.target,f.domain)).manifest.generation,1);
 const abort={id:input.id,reason:'Original native launch never started; context-scope refusal is retained',termination:{kind:'not-started',writerReleased:true,fixtureRemoved:true,desktopReleased:true}};
 assert.equal((await reform.abortReformHousekeeping(f.root,abort,f.adapterDomain)).cancelled,true);assert.equal(f.preparation.ledger.status().reservations.length,0);
 assert.equal((await f.domain('incident.get',{contextId:input.parent.contextId,incidentId:input.id})).value.status,'cancelled');
 assert.equal(existsSync(join(allocated.reportDirectory,'result.json')),false);assert.deepEqual(JSON.parse(readFileSync(legacy.path)).steps.allocation,legacy.original);
});

test('legacy recovery holds changed child meaning and fresh allocation refuses unavailable cross-context evidence before capacity',async t=>{
 const f=await fixture(t,{crossContext:true}),input=crossContextInput(f),legacy=await refusedLegacyAllocation(f,input),before=JSON.parse(readFileSync(legacy.path));
 const child=await f.domain('incident.get',{contextId:input.parent.contextId,incidentId:input.id});
 await f.domain('incident.update',{contextId:input.parent.contextId,expectedRevision:(await f.domain('context.get',{contextId:input.parent.contextId})).revision,idempotencyKey:randomUUID(),incidentId:input.id,incident:{...child.value,purpose:'New owner meaning must not be overwritten'},evidence:{sources:[],method:'Actual isolated owner changes the child meaning',artifactDigests:[]}});
 await assert.rejects(beginReformHousekeeping(f.root,input,f.adapterDomain),{code:'REVISION_CONFLICT'});assert.deepEqual(JSON.parse(readFileSync(legacy.path)),before);assert.equal(f.preparation.ledger.status().reservations.length,1);
 const g=await fixture(t,{crossContext:true}),other=crossContextInput(g);g.config.authority.sources[0].id=randomUUID();writeFileSync(join(g.root,'runtime/housekeeping-producer.json'),canonical(g.config),{mode:0o600});g.preparation.reload();
 await assert.rejects(beginReformHousekeeping(g.root,other,g.adapterDomain),{code:'NOT_FOUND'});assert.equal(g.preparation.ledger?.status().reservations.length??0,0);
});


test('legacy recovery refuses an existing unasserted allocation record without releasing its reservation',async t=>{
 const f=await fixture(t,{crossContext:true}),input=crossContextInput(f),legacy=await refusedLegacyAllocation(f,input),record={id:legacy.original.input.manifest.id,kind:'atom',schema:(await import('../runtime/captures.mjs')).captureSchema(legacy.original.input.manifest),value:legacy.original.input.manifest};
 await f.domain('graph.transact',{contextId:input.parent.contextId,expectedRevision:(await f.domain('context.get',{contextId:input.parent.contextId})).revision,idempotencyKey:randomUUID(),changes:[{kind:'record.put',record}]});
 const beforeRecords=canonical(f.store.read(input.parent.contextId).records);
 await assert.rejects(beginReformHousekeeping(f.root,input,f.adapterDomain),{code:'CAPABILITY_UNAVAILABLE'});
 assert.equal(JSON.parse(readFileSync(legacy.path)).steps.allocationRepair.result,undefined);assert.equal(canonical(f.store.read(input.parent.contextId).records),beforeRecords);assert.equal(f.preparation.ledger.status().reservations.length,1);
 assert.deepEqual(JSON.parse(readFileSync(legacy.path)).steps.allocation,legacy.original);
});


for(const settlement of ['seal','abort'])test('cold component restart settles an existing native '+settlement+' without a new acquisition',async t=>{
 const f=await fixture(t,{crossContext:true}),input=crossContextInput(f),allocated=await beginReformHousekeeping(f.root,input,f.adapterDomain);
 if(settlement==='seal'){
  mkdirSync(allocated.reportDirectory,{recursive:true,mode:0o700});writeFileSync(join(allocated.reportDirectory,'result.json'),JSON.stringify({status:'PASS',fixtureRemoved:true,boots:[{}],version:input.library.version,sha256:input.library.sha256}));
 }
 await f.background.close();await f.preparation.close();
 const cold=new HousekeepingRuntime(f.root,f.systemId,f.domain,{watchFiles:false});t.after(()=>cold.close());
 const status=cold.status({maximumBytes:16384});assert.equal(status.coordinationRevision,undefined);assert.ok(status.omittedFields.includes('retainedJobs'));
 const domain=async(method,args)=>method==='housekeeping.status'?cold.status(args):method==='housekeeping.acquire'?cold.acquire(args):method==='housekeeping.release'?cold.release(args):method==='housekeeping.enroll'?cold.enroll(args):f.domain(method,args);
 const result=settlement==='seal'?await sealReformHousekeeping(f.root,{id:input.id,completion:{writerReleased:true,wrapperPid:f.deadPid,nativePids:[],major:true}},domain):await reform.abortReformHousekeeping(f.root,{id:input.id,reason:'Launch did not start before the actual component restart',termination:{kind:'not-started',writerReleased:true,fixtureRemoved:true,desktopReleased:true}},domain);
 const state=JSON.parse(readFileSync(allocated.journalPath)),release=state.steps[settlement==='seal'?'release':'abortRelease'];
 assert.ok(release.result);assert.equal(release.refusals.length,1);assert.equal(release.refusals[0].input.expectedRevision,0);assert.equal(release.refusals[0].code,'REVISION_CONFLICT');assert.equal(cold.ledger.status().reservations.length,0);assert.equal(settlement==='seal'?result.enrolled:result.cancelled,true);
});

function branchAbortInput(f){
 return {id:randomUUID(),parent:f.config.parent,category:f.config.category,order:1,reportDirectory:'neoforge-1_21_1/minimum/client-time-transport',library:{version:'0.5-dev34',sha256:'b'.repeat(64)},sourceRevision:'c'.repeat(40),dirtyInputDigests:[],provenance:sourceProvenance(),question:'Retain the actual review feedback attempt',nextAction:'Correct the report branch before another independent run',maximumOutputBytes:1048576,recoveryBytes:0};
}
function branchAbortRequest(f,input){
 return {id:input.id,reason:'The controller wrote its original reports to the wrong sibling branch; native acceptance remains unqualified',reportDirectory:'neoforge-1_21_1/minimum/client-review-feedback',termination:{kind:'terminal',wrapperPid:f.deadPid,nativePids:[],writerReleased:true,fixtureRemoved:true,desktopReleased:true}};
}
function branchOutput(a,request){
 const directory=join(a.reportRoot,request.reportDirectory);mkdirSync(directory,{recursive:true,mode:0o700});
 const result=Buffer.from('{"status":"FAIL","boots":[{"run":{"exitCode":0}}],"fixtureRemoved":true}');
 writeFileSync(join(directory,'result.json'),result);writeFileSync(join(directory,'first.log'),'Original wrong-branch diagnostic');return {directory,result};
}

test('terminal abort explicitly retains a sole sibling report branch without rewriting its allocation',async t=>{
 const f=await fixture(t),input=branchAbortInput(f),a=await beginReformHousekeeping(f.root,input,f.adapterDomain),request=branchAbortRequest(f,input),raw=branchOutput(a,request),original=JSON.parse(readFileSync(a.journalPath));
 const {reportDirectory,...defaultRequest}=request;
 await assert.rejects(reform.abortReformHousekeeping(f.root,defaultRequest,f.adapterDomain),{code:'FORBIDDEN'});
 assert.equal(JSON.parse(readFileSync(a.journalPath)).abortion,undefined);assert.equal(f.preparation.ledger.status().reservations.length,1);
 const done=await reform.abortReformHousekeeping(f.root,request,f.adapterDomain);
 assert.equal(done.cancelled,true);assert.equal(done.enrolled,false);assert.equal(f.preparation.ledger.status().reservations.length,0);assert.equal(f.preparation.producerFamily.saved,undefined);
 const state=JSON.parse(readFileSync(a.journalPath));assert.deepEqual(state.input,original.input);assert.deepEqual(state.steps.allocation,original.steps.allocation);assert.deepEqual(state.abortion,request);
 assert.deepEqual(readFileSync(join(raw.directory,'result.json')),raw.result);assert.equal(existsSync(a.reportDirectory),false);
 const capsule=await retainedCapture(f.root,a.target,f.domain),summary=JSON.parse(readFileSync(join(f.root,'incidents',input.id,'captures/abort.json')));
 assert.equal(summary.originalReportDirectory,input.reportDirectory);assert.equal(summary.reportDirectory,request.reportDirectory);
 assert.equal(capsule.manifest.run.state,'cancelled');assert.ok(capsule.manifest.payloads.some(p=>p.path==='captures/native/'+request.reportDirectory+'/result.json'&&p.digest===bytesDigest(raw.result)));
 assert.equal(capsule.manifest.payloads.some(p=>p.path.startsWith('captures/native/'+input.reportDirectory+'/')),false);
 assert.equal((await reform.abortReformHousekeeping(f.root,request,f.adapterDomain)).replayed,true);
 await assert.rejects(reform.abortReformHousekeeping(f.root,{...request,reportDirectory:'neoforge-1_21_1/minimum/different'},f.adapterDomain),{code:'IDENTITY_CONFLICT'});
});

test('sibling abort selection rejects invalid, foreign and not-started scope before publication',async t=>{
 const f=await fixture(t),input=branchAbortInput(f),a=await beginReformHousekeeping(f.root,input,f.adapterDomain),request=branchAbortRequest(f,input),raw=branchOutput(a,request);
 for(const reportDirectory of ['../escape/minimum','/absolute/minimum/client','neoforge-1_21_1/other/client-review-feedback','fabric-26_3/minimum/client-review-feedback']){
  await assert.rejects(reform.abortReformHousekeeping(f.root,{...request,reportDirectory},f.adapterDomain),e=>['INVALID_ARGUMENT','FORBIDDEN'].includes(e.code));
 }
 await assert.rejects(reform.abortReformHousekeeping(f.root,{...request,termination:{kind:'not-started',writerReleased:true,fixtureRemoved:true,desktopReleased:true}},f.adapterDomain),{code:'INVALID_ARGUMENT'});
 await assert.rejects(reform.abortReformHousekeeping(f.root,{...request,termination:{...request.termination,wrapperPid:process.pid}},f.adapterDomain),{code:'CAPABILITY_UNAVAILABLE'});
 assert.equal(f.preparation.ledger.status().reservations.length,1);assert.equal(JSON.parse(readFileSync(a.journalPath)).abortion,undefined);assert.deepEqual(readFileSync(join(raw.directory,'result.json')),raw.result);
});

test('explicit sibling selection still holds every unselected branch and non-independent witness',async t=>{
 const f=await fixture(t),input=branchAbortInput(f),a=await beginReformHousekeeping(f.root,input,f.adapterDomain),request=branchAbortRequest(f,input),raw=branchOutput(a,request);
 mkdirSync(a.reportDirectory,{recursive:true,mode:0o700});writeFileSync(join(a.reportDirectory,'keep.log'),'Unselected original branch remains protected');
 await assert.rejects(reform.abortReformHousekeeping(f.root,request,f.adapterDomain),{code:'FORBIDDEN'});
 assert.equal(f.preparation.ledger.status().reservations.length,1);assert.deepEqual(readFileSync(join(raw.directory,'result.json')),raw.result);assert.equal(JSON.parse(readFileSync(a.journalPath)).abortion,undefined);
 for(const kind of ['symlink','hardlink']){
  const b=await beginReformHousekeeping(f.root,{...input,id:randomUUID(),order:kind==='symlink'?2:3},f.adapterDomain),r={...request,id:b.target.incidentId},directory=join(b.reportRoot,r.reportDirectory);mkdirSync(directory,{recursive:true,mode:0o700});
  const external=join(f.root,'owned-external-'+kind);writeFileSync(external,'Keep original external data');
  (kind==='symlink'?symlinkSync:linkSync)(external,join(directory,'first.log'));
  await assert.rejects(reform.abortReformHousekeeping(f.root,r,f.adapterDomain));
  assert.equal(JSON.parse(readFileSync(b.journalPath)).abortion,undefined);assert.equal(readFileSync(external,'utf8'),'Keep original external data');
 }
});

test('sibling abort reconciles an unchanged unknown acknowledgment and refuses new unclassified output',async t=>{
 const f=await fixture(t),input=branchAbortInput(f),a=await beginReformHousekeeping(f.root,input,f.adapterDomain),request=branchAbortRequest(f,input);branchOutput(a,request);
 let interrupted=false;const domain=async(method,args)=>{
  if(method==='housekeeping.release'&&!interrupted){interrupted=true;throw new DomainError('OUTCOME_UNKNOWN','Fixture loses transport before release dispatch','reconcile');}
  return f.adapterDomain(method,args);
 };
 await assert.rejects(reform.abortReformHousekeeping(f.root,request,domain),{code:'OUTCOME_UNKNOWN'});
 const state=JSON.parse(readFileSync(a.journalPath)),release=state.steps.abortRelease.input;assert.equal(f.preparation.ledger.status().reservations.length,1);
 const done=await reform.abortReformHousekeeping(f.root,request,domain);assert.equal(done.cancelled,true);assert.deepEqual(JSON.parse(readFileSync(a.journalPath)).steps.abortRelease.input,release);assert.equal(f.preparation.ledger.status().reservations.length,0);
 const b=await beginReformHousekeeping(f.root,{...input,id:randomUUID(),order:2},f.adapterDomain),r={...request,id:b.target.incidentId},raw=branchOutput(b,r);interrupted=false;
 await assert.rejects(reform.abortReformHousekeeping(f.root,r,domain),{code:'OUTCOME_UNKNOWN'});writeFileSync(join(raw.directory,'new.log'),'Unclassified output arriving after snapshot must stay held');
 const before=readFileSync(b.journalPath);await assert.rejects(reform.abortReformHousekeeping(f.root,r,domain),{code:'IDENTITY_CONFLICT'});
 assert.deepEqual(readFileSync(b.journalPath),before);assert.equal(f.preparation.ledger.status().reservations.length,1);assert.equal(readFileSync(join(raw.directory,'new.log'),'utf8'),'Unclassified output arriving after snapshot must stay held');
});
