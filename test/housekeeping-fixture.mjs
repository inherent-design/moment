import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setup,incident} from './helpers.mjs';
import {publishCapture} from '../runtime/captures.mjs';
import {bytesDigest,DomainError} from '../runtime/json.mjs';

export async function housekeepingFixture(t){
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

