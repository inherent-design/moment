import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdirSync,writeFileSync,readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {setup,incident,grant} from './helpers.mjs';
import {publishCapture,captureDirectory,captureTreeDigest} from '../runtime/captures.mjs';
import {publishHousekeeping,readHousekeeping,housekeepingFrontier} from '../runtime/housekeeping-records.mjs';
import {buildHousekeepingIndex} from '../runtime/housekeeping-index.mjs';
import {bytesDigest,DomainError,canonical,digest} from '../runtime/json.mjs';

async function fixture(t){
 const f=setup(t),parent=f.write('incident.create',{id:randomUUID(),incident:{...incident,purpose:'Ongoing developer work; not finished by the child run'}}).value;
 const child=f.write('incident.create',{id:randomUUID(),incident:{...incident,purpose:'Record a bounded experiment outcome'}}).value;
 const target={systemId:f.systemId,contextId:f.contextId,incidentId:child.ref.id},parentTarget={...target,incidentId:parent.ref.id};
 const dir=join(f.directory,'incidents',target.incidentId,'captures');mkdirSync(dir,{recursive:true,mode:0o700});
 const data=Buffer.from('fixture'),report=Buffer.from('Observed negative; retain the native witness, no success claim.');
 writeFileSync(join(dir,'input.jar'),data);writeFileSync(join(dir,'report.txt'),report);
 const domain=async(method,input)=>{const r=f.call(method,input);if(!r.ok)throw Object.assign(new DomainError(r.error.code,r.error.message,r.error.retry),{details:r.error.details});return r.value;};
 const manifest={formatVersion:1,id:randomUUID(),target,generation:1,run:{id:'owned-qualified-run',category:'housekeeping-records',state:'completed',current:false,order:1,pins:[],dependencies:[]},provenance:{dirtyInputDigests:[],tools:['Owned reduced fixture'],commands:['Observe a negative'],environment:[],outcomes:['negative'],limitations:['Not a production claim']},claims:[{id:'negative',summary:'Actual fixture negative remains attributed',outcome:'observed',sources:[],payloadIds:['report'],limitations:[]}],payloads:[{id:'input',path:'captures/input.jar',kind:'cache',bytes:data.length,digest:bytesDigest(data),pins:[],dependencies:[],requiredBy:[],availability:{kind:'present'}},{id:'report',path:'captures/report.txt',kind:'observation',bytes:report.length,digest:bytesDigest(report),pins:[],dependencies:[],requiredBy:['negative'],availability:{kind:'present'}}],continuation:{summary:'Keep the actual negative and next discriminator',unresolved:[]},evidence:{sources:[],method:'Owned recorded experiment',artifactDigests:[]}};
 const capture=await publishCapture(f.directory,{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest},domain);
 const evidence={sources:[capture.record],method:'Actual capture result; full replay is not promised',artifactDigests:[capture.digest]};
 assert.equal(f.write('incident.update',{incidentId:target.incidentId,incident:{...child.value,status:'completed'},evidence}).ok,true);
 const experiment={formatVersion:1,id:manifest.run.id,target,parent:parentTarget,manifestDigest:capture.digest,artifacts:[{id:'input',role:'staging'},{id:'report',role:'witness'}],resumption:{question:'Which fixture behavior was observed?',outcome:'Negative as recorded in report',nextAction:'Read the witness and prepare a new control',unresolved:['Root cause remains unproven'],inputs:[{label:'Input',identity:manifest.payloads[0].digest,availability:'present',effort:'Small fixture'}],witnesses:[{artifact:{target,payloadId:'report'},rationale:'Original negative attribution'}],dependencies:[],recipe:['Read the retained report; rebuild a fresh fixture if needed'],replayability:'rebuild-with-effort',limitations:['Exact historical input staging may be retired after separate admission.']},evidence};
 const input=()=>({contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),id:randomUUID(),experiment:structuredClone(experiment)});
 return {...f,domain,parent,target,dir,experiment,capture,input};
}

test('governed package publication preserves the ongoing parent and selected original witness',async t=>{
 const f=await fixture(t),parentBefore=f.call('incident.get',{contextId:f.contextId,incidentId:f.parent.ref.id}).value;
 const published=await publishHousekeeping(f.directory,f.input(),f.domain);
 const packet=await readHousekeeping(f.directory,{target:f.target},f.domain);
 assert.equal(packet.current,true);assert.equal(packet.capture.state,'matching');assert.deepEqual(packet.experiment,f.experiment);
 assert.equal(packet.record.id,published.record.id);assert.equal(readFileSync(join(f.dir,'report.txt'),'utf8'),'Observed negative; retain the native witness, no success claim.');
 const frontier=await housekeepingFrontier(f.directory,[{target:f.target}],f.domain);assert.equal(frontier.complete,true);assert.equal(frontier.entries[0].sealed,true);
 const index=buildHousekeepingIndex(frontier.entries,{complete:frontier.complete});assert.equal(index.frontier[0].payloadIds.length,2);assert.equal(index.items.find(x=>x.id==='report').required,true);
 assert.deepEqual(f.call('incident.get',{contextId:f.contextId,incidentId:f.parent.ref.id}).value,parentBefore);
 assert.equal(f.call('incident.get',{contextId:f.contextId,incidentId:f.target.incidentId}).value.value.status,'completed');
});

test('lost graph acknowledgment replays its exact request without duplicate history or pointer rewind',async t=>{
 const f=await fixture(t),input=f.input();let dropped=false;
 const uncertain=async(method,args)=>{const result=await f.domain(method,args);if(method==='graph.transact'&&!dropped){dropped=true;throw new DomainError('OUTCOME_UNKNOWN','Owned lost acknowledgment','reconcile');}return result;};
 await assert.rejects(publishHousekeeping(f.directory,input,uncertain),error=>error.code==='OUTCOME_UNKNOWN');
 const recordsBefore=f.store.read(f.contextId).records.length;
 const recovered=await publishHousekeeping(f.directory,input,f.domain);assert.equal(recovered.replayed,false);assert.equal(f.store.read(f.contextId).records.length,recordsBefore);
 const next=f.input();next.experiment.resumption.nextAction='Use the newer actual discriminator';const newer=await publishHousekeeping(f.directory,next,f.domain);
 const replay=await publishHousekeeping(f.directory,input,f.domain);assert.equal(replay.replayed,true);assert.equal(replay.record.id,recovered.record.id);
 assert.equal((await readHousekeeping(f.directory,{target:f.target},f.domain)).record.id,newer.record.id);
 assert.equal((await readHousekeeping(f.directory,{target:f.target,record:recovered.record},f.domain)).current,false);
});

test('a new selected continuation is not overwritten after a partial publication',async t=>{
 const f=await fixture(t),input=f.input();let dropped=false;
 await assert.rejects(publishHousekeeping(f.directory,input,async(method,args)=>{const result=await f.domain(method,args);if(method==='graph.transact'&&!dropped){dropped=true;throw new DomainError('OUTCOME_UNKNOWN','After record admission','reconcile');}return result;}));
 const old=f.call('incident.get',{contextId:f.contextId,incidentId:f.target.incidentId}).value;
 const changed=f.write('incident.update',{incidentId:f.target.incidentId,incident:{...old.value,purpose:'New owner-selected checkpoint; do not overwrite it'},evidence:f.experiment.evidence});assert.equal(changed.ok,true);
 await assert.rejects(publishHousekeeping(f.directory,input,f.domain),error=>error.code==='REVISION_CONFLICT');
 assert.equal(f.call('incident.get',{contextId:f.contextId,incidentId:f.target.incidentId}).value.value.purpose,'New owner-selected checkpoint; do not overwrite it');
});

test('retained step tampering refuses before dispatching a substituted native request',async t=>{
 const f=await fixture(t),input=f.input();
 await assert.rejects(publishHousekeeping(f.directory,input,async(method,args)=>{if(method==='graph.transact')throw new DomainError('OUTCOME_UNKNOWN','Before graph dispatch','reconcile');return f.domain(method,args);}));
 const dir=captureDirectory(f.directory,f.target),path=join(dir,readdirSync(dir).find(name=>name.startsWith('housekeeping-'))),journal=JSON.parse(readFileSync(path));
 journal.steps.graph.request.changes[0].record.value.resumption.outcome='A false substituted success';writeFileSync(path,canonical(journal)+'\n',{mode:0o600});
 let mutations=0;
 await assert.rejects(publishHousekeeping(f.directory,input,async(method,args)=>{if(['schema.publish','graph.transact','incident.update'].includes(method))mutations++;return f.domain(method,args);}),error=>error.code==='IDENTITY_CONFLICT');
 assert.equal(mutations,0);
});

test('bounded reads preserve recovery references and frontier gaps rather than pretending source completeness',async t=>{
 const f=await fixture(t),input=f.input();input.experiment.resumption.outcome='Meaningful selected outcome '.repeat(150);await publishHousekeeping(f.directory,input,f.domain);
 const small=await readHousekeeping(f.directory,{target:f.target,maximumBytes:1024},f.domain);assert.deepEqual(small.omittedFields,['experiment']);assert.ok(small.record);assert.equal(small.availability,'registered');
 const denied=async(method,args)=>{if(method==='graph.query')throw new DomainError('FORBIDDEN','Owned source read denied');return f.domain(method,args);};
 const frontier=await housekeepingFrontier(f.directory,[{target:f.target}],denied);assert.equal(frontier.complete,false);assert.equal(frontier.entries.length,0);assert.equal(frontier.gaps[0].reason,'FORBIDDEN');
});

test('changed input, missing loss disclosure and stale capture basis cannot become a new package',async t=>{
 const f=await fixture(t),input=f.input();await publishHousekeeping(f.directory,input,f.domain);
 await assert.rejects(publishHousekeeping(f.directory,{...input,experiment:{...input.experiment,id:'different'}},f.domain),error=>error.code==='IDENTITY_CONFLICT');
 const loss=f.input();loss.experiment.resumption.limitations=[];await assert.rejects(publishHousekeeping(f.directory,loss,f.domain),error=>error.code==='INVALID_ARGUMENT');
 const stale=f.input();stale.experiment.manifestDigest='sha256:'+'0'.repeat(64);await assert.rejects(publishHousekeeping(f.directory,stale,f.domain),error=>error.code==='REVISION_CONFLICT');
});

test('a read-only delegate cannot publish package metadata through an owner fallback',async t=>{
 const f=await fixture(t),actor=randomUUID(),bound=grant(f,actor,{actions:['context.get','incident.get','graph.query','schema.get'],delegable:false});
 const before=f.store.read(f.contextId).context.revision,input=f.input();
 const limited=async(method,args)=>{const r=f.call(method,args,actor,bound.ref);if(!r.ok)throw new DomainError(r.error.code,r.error.message,r.error.retry);return r.value;};
 await assert.rejects(publishHousekeeping(f.directory,input,limited),error=>error.code==='FORBIDDEN'||error.code==='NOT_FOUND');
 assert.equal(f.store.read(f.contextId).context.revision,before);
});

test('a real paged disposition indexes400 declared inputs without inflating its compact package or concealing denied pages',async t=>{
 const f=await fixture(t),members=Array.from({length:400},(_,index)=>({id:'m'+index,path:'captures/dependencies/'+index+'.jar',kind:'cache',bytes:1,digest:bytesDigest('x'),pins:[],dependencies:[],requiredBy:[],availability:{kind:'present'}}));
 const tree={id:'dependencies',path:'captures/dependencies',bytes:400,digest:'',kind:'tree',pins:[],dependencies:[],requiredBy:[],availability:{kind:'members'},membership:{files:400,pages:[]}},pages=[];
 for(let index=0;index<7;index++){
  const id=randomUUID(),page={formatVersion:1,target:f.target,treeId:tree.id,root:tree.path,index,members:members.slice(index*64,index*64+64)};
  pages.push({id,page});tree.membership.pages.push({index,digest:digest(page),record:{systemId:f.systemId,contextId:f.contextId,id}});
 }
 tree.digest=captureTreeDigest(tree);
 const prior=JSON.parse(readFileSync(join(captureDirectory(f.directory,f.target),'1-'+f.capture.digest.slice(7)+'.json'))).manifest;
 const manifest={...prior,formatVersion:2,id:randomUUID(),generation:2,previousDigest:f.capture.digest,payloads:[...prior.payloads,tree]};
 const capture=await publishCapture(f.directory,{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest,membershipPages:pages},f.domain);
 const input=f.input();input.expectedRevision=f.store.read(f.contextId).context.revision;input.experiment.manifestDigest=capture.digest;input.experiment.artifacts.push({id:tree.id,role:'staging'});input.experiment.evidence.sources=[capture.record];
 await publishHousekeeping(f.directory,input,f.domain);
 const frontier=await housekeepingFrontier(f.directory,[{target:f.target}],f.domain),index=buildHousekeepingIndex(frontier.entries,{complete:frontier.complete});
 assert.equal(index.complete,true);assert.equal(index.items.length,403);assert.equal(index.items.find(x=>x.id==='m399').role,'staging');assert.equal(index.frontier[0].payloadIds.length,403);
 assert.equal((await readHousekeeping(f.directory,{target:f.target},f.domain)).experiment.artifacts.length,3);
 const denied=await housekeepingFrontier(f.directory,[{target:f.target}],async(method,args)=>{if(method==='graph.query'&&args.selector.ids.includes(pages[6].id))throw new DomainError('FORBIDDEN','Last page withdrawn');return f.domain(method,args);});
 assert.equal(denied.complete,false);assert.equal(denied.entries.length,0);assert.equal(denied.gaps[0].reason,'FORBIDDEN');
});
