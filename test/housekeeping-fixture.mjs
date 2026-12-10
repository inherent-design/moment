import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {setup,incident} from './helpers.mjs';
import {publishCapture} from '../runtime/captures.mjs';
import {bytesDigest,DomainError,canonical,digest} from '../runtime/json.mjs';
import {HousekeepingRuntime} from '../runtime/housekeeping-runtime.mjs';
import {HousekeepingEffects} from '../runtime/housekeeping-effects.mjs';
import {HousekeepingBackground} from '../runtime/housekeeping-background.mjs';
import {catalogIdentity} from '../runtime/bindings.mjs';
import {verifyHousekeeping} from '../runtime/housekeeping-verifier.mjs';
import {publishHousekeeping} from '../runtime/housekeeping-records.mjs';

export async function housekeepingFixture(t,{data=Buffer.from('fixture'),capturePublisher=publishCapture}={}){
 const f=setup(t),parent=f.write('incident.create',{id:randomUUID(),incident:{...incident,purpose:'Ongoing developer work; not finished by the child run'}}).value;
 const child=f.write('incident.create',{id:randomUUID(),incident:{...incident,purpose:'Record a bounded experiment outcome'}}).value;
 const target={systemId:f.systemId,contextId:f.contextId,incidentId:child.ref.id},parentTarget={...target,incidentId:parent.ref.id};
 const dir=join(f.directory,'incidents',target.incidentId,'captures');mkdirSync(dir,{recursive:true,mode:0o700});
 const report=Buffer.from('Observed negative; retain the native witness, no success claim.');
 writeFileSync(join(dir,'input.jar'),data);writeFileSync(join(dir,'report.txt'),report);
 const domain=async(method,input)=>{const r=f.call(method,input);if(!r.ok)throw Object.assign(new DomainError(r.error.code,r.error.message,r.error.retry),{details:r.error.details});return r.value;};
 const manifest={formatVersion:1,id:randomUUID(),target,generation:1,run:{id:'owned-qualified-run',category:'housekeeping-records',state:'completed',current:false,order:1,pins:[],dependencies:[]},provenance:{dirtyInputDigests:[],tools:['Owned reduced fixture'],commands:['Observe a negative'],environment:[],outcomes:['negative'],limitations:['Not a production claim']},claims:[{id:'negative',summary:'Actual fixture negative remains attributed',outcome:'observed',sources:[],payloadIds:['report'],limitations:[]}],payloads:[{id:'input',path:'captures/input.jar',kind:'cache',bytes:data.length,digest:bytesDigest(data),pins:[],dependencies:[],requiredBy:[],availability:{kind:'present'}},{id:'report',path:'captures/report.txt',kind:'observation',bytes:report.length,digest:bytesDigest(report),pins:[],dependencies:[],requiredBy:['negative'],availability:{kind:'present'}}],continuation:{summary:'Keep the actual negative and next discriminator',unresolved:[]},evidence:{sources:[],method:'Owned recorded experiment',artifactDigests:[]}};
 const capture=await capturePublisher(f.directory,{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest},domain);
 const evidence={sources:[capture.record],method:'Actual capture result; full replay is not promised',artifactDigests:[capture.digest]};
 assert.equal(f.write('incident.update',{incidentId:target.incidentId,incident:{...child.value,status:'completed'},evidence}).ok,true);
 const experiment={formatVersion:1,id:manifest.run.id,target,parent:parentTarget,manifestDigest:capture.digest,artifacts:[{id:'input',role:'staging'},{id:'report',role:'witness'}],resumption:{question:'Which fixture behavior was observed?',outcome:'Negative as recorded in report',nextAction:'Read the witness and prepare a new control',unresolved:['Root cause remains unproven'],inputs:[{label:'Input',identity:manifest.payloads[0].digest,availability:'present',effort:'Small fixture'}],witnesses:[{artifact:{target,payloadId:'report'},rationale:'Original negative attribution'}],dependencies:[],recipe:['Read the retained report; rebuild a fresh fixture if needed'],replayability:'rebuild-with-effort',limitations:['Exact historical input staging may be retired after separate admission.']},evidence};
 const input=()=>({contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),id:randomUUID(),experiment:structuredClone(experiment)});
 return {...f,domain,parent,target,dir,experiment,capture,input};
}


export async function housekeepingExecutionFixture(t){
 const f=await housekeepingFixture(t),root=realpathSync(f.directory),domain=async(method,args)=>{const value=await f.domain(method,args);return method==='system.describe'?{...value,principalId:f.ownerId}:value;},preparation=new HousekeepingRuntime(root,f.systemId,domain,{watchFiles:false});t.after(()=>preparation.close());
 const experiment=structuredClone(f.experiment);experiment.artifacts.find(row=>row.id==='input').role='shared-input';await publishHousekeeping(root,{...f.input(),experiment},domain);
 const producerInput=order=>({id:randomUUID(),contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),parent:{...f.target,incidentId:f.parent.ref.id},sharedInput:{target:f.target,payloadId:'input'},expectedDigest:experiment.resumption.inputs[0].identity,category:'native-background-environments',order,question:'Observe the original bounded experiment, including its negative expectation.',nextAction:'Inspect the retained original report and prepare the next useful control.',maximumInputBytes:1048576,maximumOutputBytes:2097152,recoveryBytes:0,scratchBytes:65539});
 const children=[];for(let order=1;order<=3;order++){const input=producerInput(order);if(order===1)input.expectedDigest='sha256:'+'0'.repeat(64);children.push(await verifyHousekeeping(root,input,domain,preparation));}
 const target=children[0].target,evidence={sources:[children[0].package.record],method:'Owned isolated disposable environment classification; keep all original reports/shared input and the latest two working packages.',artifactDigests:[children[0].capture.digest]},policyFile=join(root,'execution-policy.json'),custodyFile=join(root,'execution-custody.json');
 const policy={formatVersion:1,id:randomUUID(),revision:1,enabled:true,effects:['retire','recover'],scope:[target],kinds:['cache'],maximumFiles:2,maximumBytes:1048576,authority:evidence,retention:[{target,manifestDigest:children[0].capture.digest,payloads:['environment','scratch'].map(id=>({id,guarantee:'meaning',lossAcknowledged:true,limitations:['Old exact environment replay is intentionally unavailable; original negative/report/source and shared-input resumption remain.'],evidence})),claims:[]}]},custody={formatVersion:1,id:randomUUID(),revision:1,policyDigest:'',scope:[target],ownerPid:process.pid,participants:['Actual isolated writer and disposition-aware consumer'],confirmed:true,unknownWriters:[],exclusions:[],evidence,consumers:{complete:true,readers:[]}};
 const save=()=>{writeFileSync(policyFile,canonical(policy),{mode:0o600});custody.policyDigest=bytesDigest(readFileSync(policyFile));writeFileSync(custodyFile,canonical(custody),{mode:0o600});};save();
 const group={id:'qualified-owned-environments',frontier:[f.target,...children.map(row=>row.target)],reviews:[{target,policyFile,custodyFile,payloadIds:['environment','scratch']}]};
 writeFileSync(preparation.configPath,canonical({formatVersion:1,enabled:true,maximumPreparationsPerHour:16,reconciliationMillis:60000,groups:[group]}),{mode:0o600});preparation.reload();await preparation.idle();
 const status=preparation.status({job:group.id,maximumBytes:65536});assert.equal(status.jobs[0].phase,'prepared',JSON.stringify(status));
 const input={id:randomUUID(),job:group.id,proposalDigest:status.proposal.digest,selectionDigest:digest(group),maximumFiles:2,maximumBytes:1048576,metadataReserveBytes:1048576,foregroundReserveBytes:0,recoveryBytes:0};
 return {...f,root,domain,preparation,children,target,group,input,policy,custody,policyFile,custodyFile,save,producerInput,effects:new HousekeepingEffects(root,preparation,domain)};
}


export async function housekeepingFamilyFixture(t,{backend,changes={},data}={}){
 const f=await housekeepingFixture(t,{data}),root=realpathSync(f.directory),domain=async(method,input)=>{const value=await f.domain(method,input);return method==='system.describe'?{...value,principalId:f.ownerId}:value;};
 const experiment=structuredClone(f.experiment);experiment.artifacts.find(row=>row.id==='input').role='shared-input';const source=await publishHousekeeping(root,{...f.input(),experiment},domain);
 const parent={...f.target,incidentId:f.parent.ref.id},config={formatVersion:1,enabled:true,id:randomUUID(),principalId:f.ownerId,producer:'moment.input-verification/1',sourceDigest:catalogIdentity.sourceDigest,parent,sharedInput:{target:f.target,payloadId:'input'},category:'owned-standing-verifier',maximumInputBytes:1048576,maximumOutputBytes:2097152,maximumScratchBytes:1048576,maximumPreparationsPerHour:128,maximumBatchesPerHour:128,reconciliationMillis:60000,maximumFiles:2,maximumBytes:2097152,metadataReserveBytes:1048576,foregroundReserveBytes:0,recoveryBytes:0,lowWaterBytes:0,targetWaterBytes:0,loss:{acknowledged:true,limitations:['Retire superseded scratch only; retain all reports/negative meaning and the shared source. Exact old workspace replay is lost.']},authority:{sources:[source.record],method:'Actual isolated owner selects this one native verifier family and its exact loss/consumer/resource commitments.',artifactDigests:[source.digest]},consumers:{complete:true,dispositionAware:true,externalWriters:false,participants:['Owned native verifier and disposition-aware isolated consumer']}};
 mkdirSync(join(root,'runtime'),{recursive:true,mode:0o700});
 Object.assign(config,changes);
 const file=join(root,'runtime/housekeeping-family.json');writeFileSync(file,canonical(config),{mode:0o600});
 const preparation=new HousekeepingRuntime(root,f.systemId,domain,{watchFiles:false}),background=new HousekeepingBackground(root,preparation,domain,{watchFiles:false,...(backend?{backend}:{})});preparation.onChange=()=>background.wake();
 t.after(async()=>{await background.close();await preparation.close();});
 const input=order=>({id:randomUUID(),contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),parent,sharedInput:structuredClone(config.sharedInput),expectedDigest:experiment.resumption.inputs[0].identity,category:config.category,order,question:'Preserve the original result while replacing superseded generated workspaces.',nextAction:'Inspect the report and current disposition, then run one useful new bounded verification.',maximumInputBytes:1048576,maximumOutputBytes:2097152,recoveryBytes:0,scratchBytes:65539});
 const run=input=>preparation.runProducer(()=>verifyHousekeeping(root,input,domain,preparation));
 return {...f,root,domain,source,parentTarget:parent,config,file,preparation,background,input,run};
}
