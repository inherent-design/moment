import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {openHome} from '../runtime/home.mjs';
import {serve} from '../runtime/server.mjs';
import {createClient} from '../runtime/client.mjs';
import {issueCredential} from '../runtime/credentials.mjs';
import {createManaged} from '../runtime/managed.mjs';
import {bytesDigest,digest} from '../runtime/json.mjs';
import {managedDefaultResources,managedDefaultProducerResources} from '../runtime/managed-work.mjs';
import {limits,incident} from './helpers.mjs';

export const pin=({ref,revision,digest})=>({id:ref.id,revision,digest});
export const evidence={method:'Disposable receiving check',sources:[],artifactDigests:[]};
export const ok=result=>{assert.equal(result.ok,true,JSON.stringify(result.error));return result.value;};

export async function selectionFixture(t){
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'sel-')));
 const {root,registry:{systemId}}=openHome({home:directory,override:join(directory,'s')});
 let server=await serve(root,systemId);
 t.after(async()=>{await server.close();rmSync(directory,{recursive:true,force:true});});
 const restart=async()=>{await server.close();server=await serve(root,systemId);};
 return selectionData(root,systemId,directory,restart);
}
export async function selectionData(root,systemId,directory,restart){
 const contextId=randomUUID(),projectId=randomUUID(),incidentId=randomUUID();
 const client=createClient(root),reader=createManaged({root}),call=async(method,input)=>ok(await client.call(method,input));
 await call('context.create',{id:contextId,label:'Selected project',bootstrapProfile:'owner-local',limits,idempotencyKey:randomUUID()});
 const revision=async()=>(await call('context.get',{contextId})).revision;
 const write=async(method,input)=>call(method,{contextId,expectedRevision:await revision(),idempotencyKey:randomUUID(),...input});
 const document={type:'object',additionalProperties:true},schema={name:'fixture.selection',version:'1',digest:digest(document)};
 await write('schema.publish',{schema,document});
 const target={systemId,contextId,incidentId},ref=id=>({systemId,contextId,id});
 const sources=new Map();
 async function put(value,{id=randomUUID(),asserted=true,attest=value.evidence}={}){
  const assertionId=randomUUID();
  const changes=[{kind:'record.put',record:{kind:'atom',id,schema,value}}];
  if(asserted)changes.push({kind:'assertion.put',assertion:{id:assertionId,record:ref(id),evidence:{...evidence,artifactDigests:attest?[attest]:[]}}});
  await write('graph.transact',{changes});
  const {items}=await call('graph.query',{contextId,selector:{ids:[id],assertionStatus:'any'},limit:1});
  sources.set(id,[ref(id),...(asserted?[ref(assertionId)]:[])]);
  return {...items[0].record,assertionId};
 }
 const prior=await put({decision:'Try the old route'}),location=join(directory,'project');
 await write('incident.create',{id:incidentId,incident:{...incident,continuation:[prior.ref]}});
 const update=async next=>write('incident.update',{incidentId,incident:next,evidence});
 async function amend({previous=prior,decision='Review the new route',holds=['Do not release','Retain the wet control'],sources=[],body={},other=[],change={},asserted}={}){
  const id=randomUUID(),value={...incident,continuation:[ref(id),...other]};
  const point={kind:'moment.return/1',target,incidentRevision:await revision()+2,incidentDigest:digest(value),decision,holds,
   next:'Compare both receivers',previous:pin(previous),sources:sources.map(pin),...change};
  const record=await put({...body,returnPoint:point},{id,asserted});
  const current=await update(value);
  return {point,record,current};
 }
 async function register(){
  mkdirSync(location);
  const policy={formatVersion:1,id:randomUUID(),revision:1,enabled:true,runtimes:[{runtimeId:'codex',contractDigest:digest('test'),kinds:['work']}],
   defaults:{memory:false,guidance:false,preparation:false,production:false,retirement:false},roots:[{path:location,read:true,produce:false,retire:false}],
   profiles:[],resources:managedDefaultResources,nativeProducer:managedDefaultProducerResources,privacy:{captureHistory:false,includeSecrets:false},
   evidence:{...evidence,sources:[prior.ref]}};
  await write('managed.configure',{policy});
  ok(await createManaged({root,profile:'operator'}).call('workspace.register',{contextId,expectedRevision:await revision(),idempotencyKey:randomUUID(),
    expectedRegistryDigest:bytesDigest(readFileSync(join(root,'registry.json'))),project:{id:projectId,label:'Reviewed checkout'},location,evidence:policy.evidence}));
  return {target:{...target,projectId},checkout:{contextId,location},policy};
 }
 async function delegate(resourceRefs){
  const context=await call('context.get',{contextId}),old=await call('control.get',{contextId,ref:context.policy});
  const actions=['context.get','incident.get','graph.query','control.get'];
  const policy=await write('policy.publish',{policy:{...old.value,id:randomUUID(),parent:context.policy,rules:[...old.value.rules,
   {id:'admitted-delegates',effect:'permit',actions,when:{kind:'equal',left:{kind:'literal',value:true},right:{kind:'literal',value:true}}}]}});
  await write('policy.activate',{policy:policy.ref,evidence});
  const principalId=randomUUID();
  const grant=await write('grant.issue',{grant:{id:randomUUID(),principalId,actions,incidentIds:[incidentId],resourceRefs,delegable:false,limits}});
  const credentialFile=issueCredential(root,principalId,{[contextId]:grant.ref});
  return {grant,credentialFile,reader:createManaged({root,credentialFile})};
 }
 const read=(opts={})=>reader.call('workspace.read',{target,includeMessages:false,...opts});
 return {reader,client,root,location,call,write,revision,read,ref,target,projectId,prior,put,update,amend,register,restart,delegate,sources};
}
