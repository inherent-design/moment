import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {readJsonInput} from './input.mjs';
import {inspectHome} from './home.mjs';
import {digest} from './json.mjs';
import {managedHookContractDigest} from './managed-hooks.mjs';
import {readPrivateJson} from './private-files.mjs';
import {enqueueManagedHook,acknowledgeManagedHook,managedHookDelivery} from './managed-hook-intake.mjs';

let stage='configuration';
async function run(){
 // Exclusion can only reduce capture. Internal providers also disable hooks in
 // their actual private native configuration; this is additional protection.
 if(['internal','test','private','unknown'].includes(process.env.MOMENT_SESSION_KIND))return {};
 const home=inspectHome();if(!home.registry)return {};
 let config;try{config=readPrivateJson(join(home.root,'runtime/managed-host.json'),65536);}catch(error){if(error.code==='ENOENT')return {};throw error;}
 if(!config.enabled||config.contractDigest!==managedHookContractDigest)return {};
 // Native callbacks can wrap a bounded tool reply more than once. This
 // transient envelope is separate from the unchanged retained/RPC bounds.
 stage='input';const raw=await readJsonInput('-',{maximumBytes:8388608});
 // Keep routine tool output and environment values out of the intake journal.
 const fields=['hook_event_name','hook_event_id','session_id','agent_id','transcript_path','cwd','turn_id','prompt','tool_name','tool_use_id'];
 const event=Object.fromEntries(fields.filter(k=>raw[k]!==undefined).map(k=>[k,raw[k]]));
 if(typeof event.session_id!=='string')return {};
 if(raw.tool_input!==undefined)event.toolInputDigest=digest(raw.tool_input);
 if(raw.tool_response!==undefined)event.toolResultDigest=digest(raw.tool_response);
 const identity=typeof event.hook_event_id==='string'?digest([config.hostId,event.session_id,event.agent_id??null,event.hook_event_name,event.hook_event_id]).slice(7,39):undefined;
 const input={id:identity?`${identity.slice(0,8)}-${identity.slice(8,12)}-${identity.slice(12,16)}-${identity.slice(16,20)}-${identity.slice(20)}`:randomUUID(),configurationDigest:digest(config),event};
 stage='intake';const path=await enqueueManagedHook(home.root,input);stage='delivery';
 // Only conversation-start/input hooks can return a memory map. All other
 // callbacks promise journal durability, not synchronous service work.
 if(!['SessionStart','UserPromptSubmit'].includes(event.hook_event_name))return {};
 const [{createService},{createClient},{readCredential}]=await Promise.all([import('./service.mjs'),import('./client.mjs'),import('./credentials.mjs')]);
 const service=createService({root:home.root,startupMillis:1000}),ready=await service.ensure();
 if(!ready.ok){
  // A proved readiness deadline is an optional-context deferral, like a late
  // host.observe reply. Keep the one durable event for the existing worker.
  // Malformed, credential, ownership and admission failures remain visible.
  if(ready.error.code==='CAPABILITY_UNAVAILABLE'&&['readiness-timeout','readiness-deadline'].includes(ready.error.details?.reasonCode))return {};
  throw Object.assign(Error(ready.error.message),ready.error);
 }
 const credential=readCredential(join(home.root,'runtime/owner.json')),client=createClient(home.root,{token:credential.token,timeoutMillis:1000});
 const result=await client.call('host.observe',managedHookDelivery(path,input));
 // A late context reply does not erase the already-published event or justify
 // a second dispatch. The existing recovery worker retains its exact identity.
 if(!result.ok&&result.error.code==='OUTCOME_UNKNOWN')return {};
 if(!result.ok)throw Object.assign(Error(result.error.message),result.error);
 acknowledgeManagedHook(path,input);return result.value.hookOutput;
}
try{console.log(JSON.stringify(await run()));}
catch(error){
 const code=error.code??'INPUT_ERROR';
 const reason=String(error.message??'No diagnostic reason was supplied').replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,256);
 const systemMessage=stage==='intake'&&code==='REVISION_CONFLICT'&&error.message==='Native hook intake writer stayed busy for one second; this event was not admitted'?'Moment could not save this hook event: its intake writer stayed busy for one second (REVISION_CONFLICT). Continue the conversation; inspect the intake writer before retrying continuity. Do not repeat the user operation.':stage==='input'&&code==='LIMIT_EXCEEDED'&&error.message==='JSON input exceeds the 8 MiB byte limit'?'Moment native hook input exceeded its 8 MiB envelope; this event was not saved (LIMIT_EXCEEDED). Continue the conversation; do not repeat the user operation.':stage==='delivery'?'Moment saved this hook event, but live context delivery is unavailable ('+code+'). Reason: '+reason+'. Continue the conversation; inspect managed status without repeating the user operation.':'Moment automatic continuity is unavailable during '+stage+' ('+code+'). Reason: '+reason+'. Continue the conversation and inspect managed status without repeating the user operation.';
 console.log(JSON.stringify({systemMessage}));
}
