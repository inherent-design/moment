import {lstatSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {canonical,digest,fail,failReadBudget} from './json.mjs';
import {catalog,validateSurface,validateBoundary} from './bindings.mjs';
import {captureTarget,captureDirectory,captureLock,settleCaptureLock,retainedCapture,captureFrontier} from './captures.mjs';
import {readPrivateJson,replacePrivate} from './private-files.mjs';
import {sameValue} from './semantic-core.mjs';

const present=path=>{try{return lstatSync(path);}catch(error){if(error.code==='ENOENT')return;throw error;}};
// Persisted v1 identities do not follow incidental TypeScript union ordering.
// Preview7 emitted a second equivalent experiment encoding; retain its exact
// records/journals and publish new v1 packages with the original encoding.
const experimentOriginal='sha256:1c97f33fa25557618274a1b9f16a8e3c64adb1b5fbb49f0a0ccba8c520f8fffa';
const experimentPreview7='sha256:b0d614424853698f840dde29d9f7726efca660e00d892bc2ed3e72937e50317f';
const historyOriginal='sha256:db1564f673b48bab9707c735a9cc86c733e8aec2741f5e72c36201fe092cbcd0';
function supportedSchema(value,kind){return value?.name==='local.housekeeping-'+kind&&value.version==='1'&&(kind==='experiment'?[experimentOriginal,experimentPreview7]:[historyOriginal]).includes(value.digest);}
function schemaDocument(kind,identity){
 const current=catalog.surfaceSchemas[kind==='experiment'?'HousekeepingExperiment':'HousekeepingHistory'];
 if(digest(current)===identity.digest)return current;
 if(kind==='experiment'&&identity.digest===experimentOriginal&&digest(current)===experimentPreview7){
  const original=structuredClone(current);original.$defs.t7.properties.availability.anyOf=[{const:'present'},{const:'unavailable'},{const:'fetch-required'},{const:'rebuild-required'}];
  if(digest(original)===experimentOriginal)return original;
 }
 fail('UNSUPPORTED_VERSION','Housekeeping schema changed beyond the qualified v1 encodings; preserve its original records');
}
function schema(kind,journal){
 const step=journal?.steps[kind==='experiment'?'experimentSchema':'historySchema']?.request;
 const changes=journal?.steps.graph?.request?.changes;
 if(changes!==undefined&&!Array.isArray(changes))fail('IDENTITY_CONFLICT','Retained housekeeping graph request changed');
 const stored=changes?.filter(change=>change?.kind==='record.put'&&change.record?.schema?.name==='local.housekeeping-'+kind).map(change=>change.record.schema)??[];
 const selected=step?.schema??stored[0]??journal?.schemas?.[kind]??{name:'local.housekeeping-'+kind,version:'1',digest:kind==='experiment'?experimentOriginal:historyOriginal};
 if(!supportedSchema(selected,kind)||stored.some(value=>!sameValue(value,selected))||journal?.schemas?.[kind]&&!sameValue(journal.schemas[kind],selected))fail('IDENTITY_CONFLICT','Retained housekeeping schema identities disagree');
 const document=schemaDocument(kind,selected);
 if(step&&!sameValue(step.document,document))fail('IDENTITY_CONFLICT','Retained housekeeping schema document changed');
 return selected;
}
const ref=(target,id)=>({systemId:target.systemId,contextId:target.contextId,id});
const limits=['Registered role/resumption evidence does not authorize retirement or prove successful resumption.','Current capture availability must be inspected before relying on raw paths; historical publication and current physical availability differ.'];

async function record(domain,reference){
 const packet=await domain('graph.query',{contextId:reference.contextId,selector:{ids:[reference.id],assertionStatus:'asserted'},limit:1});
 const item=packet.items.find(item=>sameValue(item.record.ref,reference));if(!item)fail('NOT_FOUND','Housekeeping source is withdrawn or inaccessible');return item.record;
}
function boundedExperiment(experiment){
 validateSurface('HousekeepingExperiment',experiment);captureTarget(experiment.target);
 if(Buffer.byteLength(canonical(experiment))>65536||experiment.artifacts.length>128||experiment.resumption.dependencies.length>128||experiment.resumption.witnesses.length>64)fail('LIMIT_EXCEEDED','Housekeeping package exceeds its bounded publication frontier');
 for(const field of ['question','outcome','nextAction'])if(!experiment.resumption[field].trim())fail('INVALID_ARGUMENT','Resumption '+field+' must explain useful work');
 if(experiment.resumption.replayability!=='intentionally-unavailable'&&!experiment.resumption.recipe.length)fail('INVALID_ARGUMENT','A resumable package needs an explicit recipe');
 if(['rebuild-with-effort','intentionally-unavailable'].includes(experiment.resumption.replayability)&&!experiment.resumption.limitations.some(value=>value.trim()))fail('INVALID_ARGUMENT','Lost replayability requires an explicit limitation');
 if(experiment.parent){captureTarget(experiment.parent);if(sameValue(experiment.parent,experiment.target)||experiment.parent.systemId!==experiment.target.systemId)fail('INVALID_ARGUMENT','Select an independent parent in the same admitted system');}
 if(new Set(experiment.artifacts.map(a=>a.id)).size!==experiment.artifacts.length)fail('INVALID_ARGUMENT','Artifact roles must have distinct payload identities');
 if(!experiment.evidence.method.trim()||!experiment.evidence.sources.length)fail('INVALID_ARGUMENT','A package requires attributable evidence, not only a summary');
}
async function observedPackage(root,experiment,domain){
 boundedExperiment(experiment);
 const {target}=experiment;
 const incident=await domain('incident.get',{contextId:target.contextId,incidentId:target.incidentId});
 const capture=await retainedCapture(root,target,domain);if(!capture)fail('NOT_FOUND','Register the actual capture disposition before its housekeeping package');
 if(capture.head.digest!==experiment.manifestDigest||capture.manifest.run.id!==experiment.id)fail('REVISION_CONFLICT','Package does not bind the current capture run','refresh');
 const frontier=await captureFrontier(capture.manifest,domain),ids=new Set(frontier.payloads.map(p=>p.id));
 if(experiment.artifacts.some(a=>!ids.has(a.id)))fail('NOT_FOUND','A role names a payload outside the admitted capture frontier');
 if(experiment.parent)await domain('incident.get',{contextId:experiment.parent.contextId,incidentId:experiment.parent.incidentId});
 // Evidence retrieval is scoped and bounded. It establishes accessible source
 // support, not comprehension or the truth of a generated consolidation.
 if(experiment.evidence.sources.length>64)fail('LIMIT_EXCEEDED','Package evidence exceeds64 sources');
 let bytes=0;
 for(const source of experiment.evidence.sources){if(source.systemId!==target.systemId)fail('FORBIDDEN','Package evidence requires admitted source access in this system');bytes+=Buffer.byteLength(canonical(await record(domain,source)));if(bytes>262144)fail('LIMIT_EXCEEDED','Package evidence exceeds262144 observed bytes');}
 return {incident,capture,frontier};
}
function validateJournal(journal,input,identity){
 if(!journal||journal.formatVersion!==1||journal.identity!==identity||!sameValue(journal.input,input)||!Array.isArray(journal.assertionIds)||journal.assertionIds.length!==2||!journal.steps||!journal.before)fail('IDENTITY_CONFLICT','Housekeeping publication journal differs from its exact input');
 if(Object.keys(journal).some(k=>!['formatVersion','identity','input','historyId','assertionIds','before','steps','result','schemas'].includes(k))||Object.keys(journal.steps).some(k=>!['experimentSchema','historySchema','graph','pointer'].includes(k)))fail('UNSUPPORTED_VERSION','Unsupported housekeeping publication state; preserve it');
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
 if(!uuid.test(journal.historyId)||journal.assertionIds.some(id=>!uuid.test(id)))fail('IDENTITY_CONFLICT','Publication support identities are invalid');
 validateBoundary('incident.get','output',journal.before);
 const target=input.experiment.target;
 if(journal.before.digest!==digest(journal.before.value)||!sameValue(journal.before.ref,ref(target,target.incidentId)))fail('IDENTITY_CONFLICT','Retained continuation basis is invalid');
 if(journal.schemas&&(Object.keys(journal.schemas).some(k=>!['experiment','history'].includes(k))||!journal.schemas.experiment||!journal.schemas.history))fail('IDENTITY_CONFLICT','Retained housekeeping schema selection is incomplete');
 const records=publicationRecords(input,journal);
 for(const [name,step]of Object.entries(journal.steps)){
  if(!step||!step.request||Object.keys(step).some(k=>!['request','result'].includes(k))||!Number.isSafeInteger(step.request.expectedRevision)||step.request.expectedRevision<input.expectedRevision)fail('IDENTITY_CONFLICT','Publication step is incomplete or invalid');
  let expected,method;
  const revision=step.request.expectedRevision;
  if(name==='experimentSchema'||name==='historySchema'){
   const kind=name==='experimentSchema'?'experiment':'history';method='schema.publish';
   const selected=schema(kind,journal);expected={contextId:input.contextId,expectedRevision:revision,idempotencyKey:input.idempotencyKey+':'+name,schema:selected,document:schemaDocument(kind,selected)};
  }else if(name==='graph'){
   method='graph.transact';expected={contextId:input.contextId,expectedRevision:revision,idempotencyKey:input.idempotencyKey+':graph',changes:publicationChanges(input,journal,records)};
  }else{
   method='incident.update';expected={contextId:input.contextId,expectedRevision:revision,idempotencyKey:input.idempotencyKey+':pointer',incidentId:target.incidentId,incident:{...journal.before.value,continuation:[ref(target,input.id),ref(target,journal.historyId)]},evidence:input.experiment.evidence};
  }
  if(!sameValue(step.request,expected))fail('IDENTITY_CONFLICT','Retained publication step differs from its exact input');
  if(step.result)validateBoundary(method,'output',step.result);
 }
 if(journal.result){
  validateSurface('HousekeepingPublicationResult',journal.result);
  if(journal.result.replayed!==false||!sameValue(journal.result.target,target)||!sameValue(journal.result.record,ref(target,input.id))||!sameValue(journal.result.history,ref(target,journal.historyId))||journal.result.digest!==digest(input.experiment)||journal.result.revision!==journal.steps.pointer?.result?.revision)fail('IDENTITY_CONFLICT','Retained publication receipt differs');
 }
 return journal;
}
function publicationRecords(input,journal){
 const target=input.experiment.target,history={formatVersion:1,target,previousContinuation:journal.before.value.continuation,evidence:input.experiment.evidence};
 return [{kind:'atom',id:input.id,schema:schema('experiment',journal),value:input.experiment},{kind:'atom',id:journal.historyId,schema:schema('history',journal),value:history}];
}
function publicationChanges(input,journal,records){return records.flatMap((r,i)=>[{kind:'record.put',record:r},{kind:'assertion.put',assertion:{id:journal.assertionIds[i],record:ref(input.experiment.target,r.id),evidence:input.experiment.evidence}}]);}
async function pointerReceipt(domain,input,journal){
 const actual=await domain('incident.get',{contextId:input.contextId,incidentId:input.experiment.target.incidentId,atRevision:journal.steps.pointer.result.revision});
 if(!sameValue(actual,journal.steps.pointer.result)||!sameValue(actual.value,{...journal.before.value,continuation:[ref(input.experiment.target,input.id),ref(input.experiment.target,journal.historyId)]}))fail('IDENTITY_CONFLICT','Native publication receipt has no exact historical continuation');
}

/** Governed immutable source + explicit ordered continuation, with exact retry.
 * No run is closed, payload copied, or parent continuation edited here.
 */
export async function publishHousekeeping(root,input,domain){
 validateSurface('HousekeepingPublication',input);input=structuredClone(input);boundedExperiment(input.experiment);
 const {target}=input.experiment;
 if(input.contextId!==target.contextId||!input.idempotencyKey.length||Buffer.byteLength(input.idempotencyKey)>96||!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0)fail('INVALID_ARGUMENT','Select the package context, safe revision and a retry key within96 UTF-8bytes');
 await domain('incident.get',{contextId:target.contextId,incidentId:target.incidentId});
 const dir=captureDirectory(root,target,{create:true}),identity=digest(input),path=join(dir,'housekeeping-'+digest([input.contextId,input.idempotencyKey]).slice(7)+'.json');
 let journal=present(path)?validateJournal(readPrivateJson(path,524288),input,identity):undefined;
 if(journal?.result){
  validateSurface('HousekeepingPublicationResult',journal.result);
  const admitted=await record(domain,journal.result.record);
  if(!sameValue(admitted.value,{kind:'atom',id:input.id,schema:schema('experiment',journal),value:input.experiment})||journal.result.digest!==digest(input.experiment))fail('IDENTITY_CONFLICT','Published package retry no longer has its exact admitted source');
  await pointerReceipt(domain,input,journal);settleCaptureLock(root,target,identity);return {...journal.result,replayed:true};
 }
 const observed=await observedPackage(root,input.experiment,domain);
 if(!journal){
  const context=await domain('context.get',{contextId:input.contextId});if(context.revision!==input.expectedRevision)fail('REVISION_CONFLICT','Publication admission revision changed','refresh');
  journal={formatVersion:1,identity,input,historyId:randomUUID(),assertionIds:[randomUUID(),randomUUID()],before:observed.incident,steps:{}};
 }
 const release=captureLock(root,target,{operationDigest:identity,reconcile:true});
 try{
  const save=()=>{const body=canonical(journal)+'\n';if(Buffer.byteLength(body)>524288)fail('LIMIT_EXCEEDED','Publication recovery state exceeds524288bytes');replacePrivate(path,body);};
  save();
  const step=async(name,method,build)=>{
   const old=journal.steps[name];if(old?.result)return old.result;
   const request=old?.request??await build();if(!old){journal.steps[name]={request};save();}
   const result=await domain(method,request);journal.steps[name].result=result;save();return result;
  };
  const current=async()=>{
   const item=await domain('incident.get',{contextId:target.contextId,incidentId:target.incidentId});
   if(item.revision!==journal.before.revision||item.digest!==journal.before.digest)fail('REVISION_CONFLICT','Selected continuation changed; preserve its newer work','reconcile');
   const capture=await retainedCapture(root,target,domain);if(capture?.head.digest!==input.experiment.manifestDigest)fail('REVISION_CONFLICT','Selected capture changed during publication','reconcile');
   return domain('context.get',{contextId:input.contextId});
  };
  if(!journal.schemas){
   const chosen={experiment:schema('experiment',journal),history:schema('history',journal)};
   if(!journal.steps.experimentSchema&&!journal.steps.graph){
    try{await domain('schema.get',{contextId:input.contextId,schema:chosen.experiment});}
    catch(error){if(error.code!=='NOT_FOUND')throw error;const alternate={...chosen.experiment,digest:experimentPreview7};try{await domain('schema.get',{contextId:input.contextId,schema:alternate});chosen.experiment=alternate;}catch(other){if(other.code!=='NOT_FOUND')throw other;}}
   }
   journal.schemas=chosen;save();
  }
  for(const [name,kind]of [['experimentSchema','experiment'],['historySchema','history']]){
   if(journal.steps[name])await step(name,'schema.publish',()=>fail('INTERNAL','Missing retained schema request'));
   else{
    const selected=schema(kind,journal);
    try{await domain('schema.get',{contextId:input.contextId,schema:selected});}
    catch(error){if(error.code!=='NOT_FOUND')throw error;await step(name,'schema.publish',async()=>({contextId:input.contextId,expectedRevision:(await current()).revision,idempotencyKey:input.idempotencyKey+':'+name,schema:selected,document:schemaDocument(kind,selected)}));}
   }
  }
  const records=publicationRecords(input,journal);
  await step('graph','graph.transact',async()=>({contextId:input.contextId,expectedRevision:(await current()).revision,idempotencyKey:input.idempotencyKey+':graph',changes:publicationChanges(input,journal,records)}));
  for(const expected of records)if(!sameValue((await record(domain,ref(target,expected.id))).value,expected))fail('IDENTITY_CONFLICT','Housekeeping immutable source readback differs');
  const pointer=await step('pointer','incident.update',async()=>({contextId:input.contextId,expectedRevision:(await current()).revision,idempotencyKey:input.idempotencyKey+':pointer',incidentId:target.incidentId,incident:{...journal.before.value,continuation:[ref(target,input.id),ref(target,journal.historyId)]},evidence:input.experiment.evidence}));
  await pointerReceipt(domain,input,journal);
  journal.result={target,record:ref(target,input.id),history:ref(target,journal.historyId),digest:digest(input.experiment),revision:pointer.revision,replayed:false};validateSurface('HousekeepingPublicationResult',journal.result);save();return journal.result;
 }finally{release();}
}

/** Reads authorize the target and exact source before serving any package. */
export async function readHousekeeping(root,input,domain){
 validateSurface('HousekeepingReadInput',input);const {target}=input;captureTarget(target);
 const budget=input.maximumBytes??16384;if(!Number.isSafeInteger(budget)||budget<1024||budget>65536)fail('INVALID_ARGUMENT','Housekeeping read budget must be1024–65536bytes');
 const incident=await domain('incident.get',{contextId:target.contextId,incidentId:target.incidentId});
 const packet={target,availability:'unregistered',omittedFields:[],limitations:limits};
 const selected=input.record??incident.value.continuation[0];if(!selected)return packet;
 if(selected.systemId!==target.systemId||selected.contextId!==target.contextId){if(input.record)fail('NOT_FOUND','Package source is outside the selected target');return packet;}
 const observed=await record(domain,selected),value=observed.value;
 if(value.kind!=='atom'||!supportedSchema(value.schema,'experiment')){if(input.record||value.schema?.name==='local.housekeeping-experiment')fail('UNSUPPORTED_VERSION','Selected reference is not a supported housekeeping source');return packet;}
 boundedExperiment(value.value);if(!sameValue(value.value.target,target))fail('IDENTITY_CONFLICT','Package source names a different target');
 Object.assign(packet,{availability:'registered',record:selected,sourceDigest:digest(value.value),current:sameValue(incident.value.continuation[0]??null,selected),experiment:value.value});
 try{const capture=await retainedCapture(root,target,domain);packet.capture=capture?{state:capture.head.digest===value.value.manifestDigest?'matching':'changed',digest:capture.head.digest,generation:capture.head.generation}:{state:'unregistered'};}
 catch(error){if(!error.code)throw error;packet.capture={state:'unavailable',reason:error.code};}
 if(Buffer.byteLength(canonical(packet))>budget){delete packet.experiment;packet.omittedFields.push('experiment');}
 const requiredBytes=Buffer.byteLength(canonical(packet));if(requiredBytes>budget)failReadBudget('Housekeeping metadata exceeds its requested budget',{operation:'housekeeping.read',maximumBytes:budget,requiredBytes,maximumAllowedBytes:65536,recovery:{target,record:selected,maximumBytes:65536}});
 validateSurface('HousekeepingPacket',packet);return packet;
}

/** Current, policy-checked immutable inputs for the bounded use index. */
export async function housekeepingFrontier(root,selections,domain){
 if(!Array.isArray(selections)||selections.length>256)fail('LIMIT_EXCEEDED','Select at most256 experiment sources');
 const entries=[],gaps=[];let members=0;
 for(const selected of selections){
  try{
   const packet=await readHousekeeping(root,{...selected,maximumBytes:65536},domain);
   if(packet.availability!=='registered'||!packet.current||packet.capture?.state!=='matching'||!packet.experiment)fail('REVISION_CONFLICT','Select a current package matching its capture');
   const capture=await retainedCapture(root,selected.target,domain),frontier=await captureFrontier(capture.manifest,domain),incident=await domain('incident.get',{contextId:selected.target.contextId,incidentId:selected.target.incidentId});
   if(frontier.payloads.length>4224||members+frontier.payloads.length>8192)fail('LIMIT_EXCEEDED','Selected index exceeds8192 members; partition its explicit frontier without claiming global coverage');
   if(capture.head.digest!==packet.experiment.manifestDigest||!sameValue(incident.value.continuation[0],packet.record))fail('REVISION_CONFLICT','Experiment pointer/capture changed during observation');
   entries.push({experiment:packet.experiment,manifest:capture.manifest,payloads:frontier.payloads,sealed:['completed','cancelled'].includes(incident.value.status)&&capture.manifest.run.state!=='active',source:packet.record,sourceDigest:packet.sourceDigest,incidentRevision:incident.revision,incidentDigest:incident.digest});
   members+=frontier.payloads.length;
  }catch(error){if(!error.code)throw error;gaps.push({target:selected.target,reason:error.code});}
 }
 return {entries,complete:gaps.length===0,gaps};
}
