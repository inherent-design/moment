import {mkdirSync,rmdirSync,lstatSync,realpathSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {projectLocation} from './projects.mjs';
import {canonical,digest,bytesDigest,fail,DomainError} from './json.mjs';
import {readPrivateBytes,readPrivateJson,replacePrivate,publishPrivate} from './private-files.mjs';

const uid=value=>{const d=digest(value).slice(7,39);return `${d.slice(0,8)}-${d.slice(8,12)}-${d.slice(12,16)}-${d.slice(16,20)}-${d.slice(20)}`;};
/** The registry and context manifest are routing files, not new authority.
 * Routing is prepared under exact file CAS before native checkout publication. A partial selection
 * retains the original private journal and can only finish its original bytes. */
export async function registerProject(home,domain,input){
 const registryPath=join(home.root,'registry.json'),lock=join(home.root,'.project-association.lock');
 const journalDir=join(home.root,'runtime','managed-registrations');mkdirSync(journalDir,{recursive:true,mode:0o700});
 const path=join(journalDir,uid([input.contextId,input.idempotencyKey])+'.json'),requestDigest=digest(input);
 let journal;
 try{journal=readPrivateJson(path,1048576);if(journal.requestDigest!==requestDigest)fail('IDEMPOTENCY_CONFLICT','Project association retry key has different input');}
 catch(error){if(error.code!=='ENOENT')throw error;}
 const ready=await domain('context.get',{contextId:input.contextId}),associationContextId=input.associationContextId??input.contextId;
 const associated=associationContextId===input.contextId?ready:await domain('context.get',{contextId:associationContextId});
 if(!journal&&ready.revision!==input.expectedRevision)fail('REVISION_CONFLICT','Context changed before association','refresh');
 if(journal?.phase==='complete')return journal.result;
 try{mkdirSync(lock,{mode:0o700});}catch(error){if(error.code==='EEXIST')fail('REVISION_CONFLICT','Project association has an active or uncertain writer; retain the request','refresh');throw error;}
 const identity=lstatSync(lock);
 try{
  const raw=readPrivateBytes(registryPath,1048576),current=JSON.parse(raw.toString('utf8'));
  if(!journal){
   if(current.systemId!==home.registry.systemId||current.formatVersion!==1||!Array.isArray(current.projects))fail('IDENTITY_CONFLICT','Registry identity changed; preserve the selected project request');
   if(bytesDigest(raw)!==input.expectedRegistryDigest)fail('REVISION_CONFLICT','Project registry changed','refresh');
   const status=await domain('managed.status',{contextId:input.contextId,maximumBytes:16384,limit:1,sections:[]});
   if(status.atRevision!==input.expectedRevision)fail('REVISION_CONFLICT','Context changed before association','refresh');
   const policy=status.policy&&(await domain('control.get',{contextId:input.contextId,ref:status.policy.ref})).value;
   if(status.policy&&digest(policy)!==status.policy.digest)fail('REVISION_CONFLICT','Managed policy changed before association','refresh');
   const canonicalLocation=projectLocation(input.location,policy);
   if(current.projects.some(p=>p.id!==input.project.id&&p.locations.some(l=>{try{return realpathSync(l.path)===canonicalLocation;}catch{return resolve(l.path)===canonicalLocation;}})))fail('IDENTITY_CONFLICT','Location is already associated with another project');
   const next=structuredClone(current);let project=next.projects.find(p=>p.id===input.project.id);
   if(!project){project={id:input.project.id,label:input.project.label,locations:[],origins:[],contextIds:[]};next.projects.push(project);}
   if(!project.locations.some(l=>resolve(l.path)===canonicalLocation))project.locations.push({path:canonicalLocation,kind:'directory'});
   project.contextIds??=[];if(!project.contextIds.includes(associationContextId))project.contextIds.push(associationContextId);
   const contextDir=join(home.root,'contexts',associationContextId);mkdirSync(contextDir,{recursive:true,mode:0o700});const manifestPath=join(contextDir,'manifest.json');
   let beforeManifest=null,manifest;
   try{beforeManifest=readPrivateBytes(manifestPath,65536);manifest=JSON.parse(beforeManifest.toString('utf8'));}catch(error){if(error.code!=='ENOENT')throw error;manifest={formatVersion:1,id:associationContextId,label:associated.label,projectIds:[],bootstrapProfile:'owner-local',limits:associated.limits};}
   if(manifest.id!==associationContextId||!Array.isArray(manifest.projectIds))fail('IDENTITY_CONFLICT','Context association manifest has an unsupported identity');
   if(!manifest.projectIds.includes(input.project.id))manifest.projectIds.push(input.project.id);
   const registryBytes=canonical(next)+'\n',manifestBytes=canonical(manifest)+'\n';
   journal={formatVersion:1,requestDigest,phase:'prepared',beforeRegistry:bytesDigest(raw),afterRegistry:bytesDigest(registryBytes),registryBytes,manifestPath,beforeManifest:beforeManifest===null?null:bytesDigest(beforeManifest),afterManifest:bytesDigest(manifestBytes),manifestBytes,checkoutRequest:{contextId:input.contextId,expectedRevision:input.expectedRevision,idempotencyKey:input.idempotencyKey+'.checkout',checkoutId:uid([input.project.id,resolve(input.location)]),projectId:input.project.id,location:input.location,evidence:input.evidence}};publishPrivate(path,canonical(journal)+'\n');
  }
  const now=bytesDigest(readPrivateBytes(registryPath,1048576));
  if(now!==journal.beforeRegistry&&now!==journal.afterRegistry)fail('REVISION_CONFLICT','Registry changed after association preparation; preserve the original journal','reconcile');
  if(now!==journal.afterRegistry)replacePrivate(registryPath,journal.registryBytes);
  journal.phase='registry-selected';replacePrivate(path,canonical(journal)+'\n');
  let actual=null;try{actual=bytesDigest(readPrivateBytes(journal.manifestPath,65536));}catch(error){if(error.code!=='ENOENT')throw error;}
  if(actual!==journal.beforeManifest&&actual!==journal.afterManifest)fail('OUTCOME_UNKNOWN','Registry selected but context association changed; inspect original project journal','reconcile');
  if(actual!==journal.afterManifest){if(actual===null)publishPrivate(journal.manifestPath,journal.manifestBytes);else replacePrivate(journal.manifestPath,journal.manifestBytes);}
  const checkout=await domain('checkout.observe',journal.checkoutRequest);journal.checkout=checkout;
  journal.phase='complete';journal.result={projectId:input.project.id,checkout:journal.checkout,registryDigest:journal.afterRegistry};replacePrivate(path,canonical(journal)+'\n');return journal.result;
 }catch(error){
  if(journal&&journal.phase!=='complete'){const e=new DomainError('OUTCOME_UNKNOWN','Project association may be partially selected; reconcile the retained original journal','reconcile');e.details={journal:path,reason:error.code??'IO_ERROR'};throw e;}throw error;
 }finally{const last=lstatSync(lock);if(last.dev!==identity.dev||last.ino!==identity.ino)fail('IDENTITY_CONFLICT','Association lock identity changed; preserve its current owner');rmdirSync(lock);}
}
