import {mkdirSync,lstatSync,rmdirSync,realpathSync} from 'node:fs';
import {join,isAbsolute} from 'node:path';
import {canonical,digest,bytesDigest,fail,DomainError} from './json.mjs';
import {readPrivateBytes,readPrivateJson,publishPrivate,replacePrivate} from './private-files.mjs';
import {validateSurface} from './bindings.mjs';
import {managedHookDefinitions,managedHookContractDigest} from './managed-hooks.mjs';

const optional=path=>{try{return readPrivateBytes(path,1048576);}catch(error){if(error.code==='ENOENT')return null;throw error;}};
const identity=bytes=>bytes===null?null:bytesDigest(bytes);
const same=(a,b)=>canonical(a)===canonical(b);
function hooks(bytes){
 const value=bytes===null?{hooks:{}}:JSON.parse(bytes.toString('utf8'));
 if(!value||Array.isArray(value)||typeof value!=='object'||!value.hooks||Array.isArray(value.hooks)||typeof value.hooks!=='object')fail('UNSUPPORTED_VERSION','Existing hook configuration is unsupported; preserve its original bytes');
 for(const rows of Object.values(value.hooks))if(!Array.isArray(rows))fail('UNSUPPORTED_VERSION','Existing hook event entries are unsupported');return value;
}

/** An explicit owner-local setup operation. Defaults become automatic only
 * after this selection, native trust/loading and actual matching events. */
export async function setupManagedHost(home,domain,input,{apply=false,afterHooksSelected=()=>{}}={}){
 validateSurface('ManagedHostSetup',input);if(input.retireHooks.length>64)fail('LIMIT_EXCEEDED','Select at most64 exact old hook entries for replacement');
 const description=await domain('system.describe',{protocolVersion:'0.1'});
 if(description.grants)fail('FORBIDDEN','Managed host setup requires the selected local operator');
 const owner=readPrivateJson(join(home.root,'runtime/owner.json'),16384);
 if(description.principalId!==owner.principalId)fail('FORBIDDEN','Managed host setup requires the selected local operator');
 if(!isAbsolute(input.codexHome)||realpathSync(input.codexHome)!==input.codexHome)fail('INVALID_ARGUMENT','Select the canonical existing Codex home explicitly');
 const selected=lstatSync(input.codexHome);if(!selected.isDirectory()||selected.isSymbolicLink()||selected.uid!==process.getuid())fail('IDENTITY_CONFLICT','Codex home must be an owned directory');
 const status=await domain('managed.status',{contextId:input.contextId,maximumBytes:16384,limit:1,sections:[]});
 if(!status.policy||status.policy.digest!==input.policyDigest)fail('REVISION_CONFLICT','Managed policy changed; review current setup','refresh');
 const policy=(await domain('control.get',{contextId:input.contextId,ref:status.policy.ref})).value;
 if(digest(policy)!==input.policyDigest||input.enabled&&!policy.enabled||!policy.runtimes.some(runtime=>runtime.runtimeId==='codex'&&runtime.contractDigest===managedHookContractDigest))fail('FORBIDDEN','Select an adopted policy with the current managed Codex hook contract');
 const configuration={formatVersion:1,hostId:input.hostId,contextId:input.contextId,runtimeId:'codex',contractDigest:managedHookContractDigest,codexHome:input.codexHome,enabled:input.enabled,policyDigest:input.policyDigest};
 const configPath=join(home.root,'runtime/managed-host.json'),hooksPath=join(input.codexHome,'hooks.json'),currentPath=join(home.root,'runtime/managed-setup.json'),journalPath=join(home.root,'runtime','managed-setup-'+input.id+'.json'),requestDigest=digest(input);
 let journal;try{journal=readPrivateJson(journalPath,4194304);if(journal.requestDigest!==requestDigest)fail('IDEMPOTENCY_CONFLICT','Managed setup identity has different original input');}catch(error){if(error.code!=='ENOENT')throw error;}
 const hadJournal=!!journal;
 if(journal?.phase==='complete'){if(identity(optional(configPath))!==journal.afterConfig||identity(optional(hooksPath))!==journal.afterHooks)fail('REVISION_CONFLICT','This completed setup is no longer selected; preserve current configuration and inspect its newer receipt','refresh');return journal.result;}
 if(!journal){
  const beforeConfig=optional(configPath),beforeHooks=optional(hooksPath);
  if(identity(beforeConfig)!==input.expectedConfigurationDigest||identity(beforeHooks)!==input.expectedHooksDigest)fail('REVISION_CONFLICT','Managed setup files changed; preserve them and review a fresh selection','refresh');
  let previous;try{previous=readPrivateJson(currentPath,1048576);}catch(error){if(error.code!=='ENOENT')throw error;}
  if(previous&&(previous.formatVersion!==1||!Array.isArray(previous.owned)||previous.owned.length>32))fail('UNSUPPORTED_VERSION','Previous managed setup receipt is unsupported; preserve it');
  const next=hooks(beforeHooks),owned=previous?.owned??[],retire=[...owned,...input.retireHooks];
  for(const item of retire){
   const rows=next.hooks[item.event]??[],matches=rows.map((row,index)=>digest(row)===item.digest?index:-1).filter(index=>index!==-1);
   if(matches.length!==1)fail('REVISION_CONFLICT','An explicitly selected old hook is absent, ambiguous or changed; preserve it','refresh');rows.splice(matches[0],1);
  }
  const definition=managedHookDefinitions(home.root),newOwned=[];
  if(input.enabled)for(const [event,rows] of Object.entries(definition.hooks)){
   for(const row of rows){next.hooks[event]??=[];next.hooks[event].push(row);newOwned.push({event,digest:digest(row)});}
  }
  const configBytes=canonical(configuration)+'\n',hooksBytes=canonical(next)+'\n';
  if(Buffer.byteLength(hooksBytes)>1048576)fail('LIMIT_EXCEEDED','Combined hooks exceed the one-MiB setup bound');
  journal={formatVersion:1,requestDigest,phase:'prepared',input,beforeConfig:identity(beforeConfig),beforeHooks:identity(beforeHooks),beforeConfigBytes:beforeConfig?.toString('utf8')??null,beforeHooksBytes:beforeHooks?.toString('utf8')??null,configBytes,hooksBytes,afterConfig:bytesDigest(configBytes),afterHooks:bytesDigest(hooksBytes),owned:newOwned};
 }
 const result={state:apply?'configured':'planned',configurationDigest:journal.afterConfig,hooksDigest:journal.afterHooks,contractDigest:managedHookContractDigest,contextId:input.contextId,hostId:input.hostId,enabled:input.enabled,paths:{configuration:configPath,hooks:hooksPath},coverage:'Configuration only; native trust, loading and actual feature observations remain separate'};
 if(!apply)return result;
 const lock=join(home.root,'runtime/.managed-setup.lock');try{mkdirSync(lock,{mode:0o700});}catch(error){if(error.code==='EEXIST')fail('REVISION_CONFLICT','Managed setup has an active or uncertain writer; preserve the original request','reconcile');throw error;}
 const held=lstatSync(lock);
 try{
  if(!hadJournal)publishPrivate(journalPath,canonical(journal)+'\n');
  for(const [path,before,after,bytes] of [[hooksPath,journal.beforeHooks,journal.afterHooks,journal.hooksBytes],[configPath,journal.beforeConfig,journal.afterConfig,journal.configBytes]]){
   const actual=identity(optional(path));if(actual!==before&&actual!==after)fail('REVISION_CONFLICT','An admitted setup file changed after preparation','reconcile');
   if(actual!==after){if(actual===null)publishPrivate(path,bytes);else replacePrivate(path,bytes,{beforePublish:()=>{if(identity(optional(path))!==actual)fail('REVISION_CONFLICT','Selected setup file changed before atomic publication','reconcile');}});}
   journal.phase=path===hooksPath?'hooks-selected':'configuration-selected';replacePrivate(journalPath,canonical(journal)+'\n');if(path===hooksPath)afterHooksSelected();
  }
  const current={formatVersion:1,requestDigest,configurationDigest:journal.afterConfig,hooksDigest:journal.afterHooks,owned:journal.owned,receipt:journalPath};replacePrivate(currentPath,canonical(current)+'\n');
  journal.phase='complete';journal.result=result;replacePrivate(journalPath,canonical(journal)+'\n');
  if(identity(optional(configPath))!==journal.afterConfig||identity(optional(hooksPath))!==journal.afterHooks)fail('OUTCOME_UNKNOWN','Managed setup changed during readback; inspect its retained original journal','reconcile');return result;
 }catch(error){const fault=new DomainError('OUTCOME_UNKNOWN','Managed setup may be partially selected; reconcile this exact original request','reconcile');fault.details={journal:journalPath,phase:journal.phase,reason:error.code??'IO_ERROR'};throw fault;}
 finally{const actual=lstatSync(lock);if(actual.dev!==held.dev||actual.ino!==held.ino)fail('IDENTITY_CONFLICT','Managed setup lock identity changed; retain its current writer');rmdirSync(lock);}
}
