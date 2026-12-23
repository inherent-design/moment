import {join} from 'node:path';
import {createClient} from './client.mjs';
import {createService} from './service.mjs';
import {inspectHome} from './home.mjs';
import {createManaged} from './managed.mjs';
import {argumentsFor,safe} from './commands.mjs';
import {readJsonInput} from './input.mjs';
import {setupManagedHost} from './managed-setup.mjs';
import {managedHookDefinitions,readManagedHostConfig} from './managed-hooks.mjs';
import {DomainError,fail,digest} from './json.mjs';

export async function runManagedWorkCommand(args){
 try{
  const [operation,...rest]=args;
  const {options,positionals}=argumentsFor(rest,['--file','--context','--moment-home'],['--apply','--json']);
  if(positionals.length)fail('INVALID_ARGUMENT','Use explicit managed setup or status selectors');
  if(operation==='hooks'){
   if(!options['--moment-home'])fail('INVALID_ARGUMENT','Select --moment-home for the generated native hooks');
   console.log(JSON.stringify(managedHookDefinitions(options['--moment-home'])));return true;
  }
  const home=inspectHome({override:options['--moment-home']});
  if(!home.registry)fail('NOT_FOUND','No Moment store was found. Check moment status --details before using moment start to initialize the selected home.');
  const adopted=operation==='status'&&!options['--file']&&!options['--context'];
  const client=adopted?createClient(home.root):createManaged({root:home.root,profile:'operator'});
  const domain=async(method,input)=>{const result=await client.call(method,input);if(!result.ok)throw Object.assign(new DomainError(result.error.code,result.error.message,result.error.retry),{details:result.error.details});return result.value;};
  let value,selectedContext;
  if(operation==='produce'){
   if(!options['--file']||options['--context']||options['--apply'])fail('INVALID_ARGUMENT','Use managed produce --file PATH for one already admitted native run; this launches its original command');
   const input=await readJsonInput(options['--file']),ready=await createService({root:home.root}).ensure();if(!ready.ok)throw Object.assign(new DomainError(ready.error.code,ready.error.message,ready.error.retry),{details:ready.error.details});
   const result=await createClient(home.root,{timeoutMillis:86400000}).call('host.produce',input);if(!result.ok)throw Object.assign(new DomainError(result.error.code,result.error.message,result.error.retry),{details:result.error.details});value=result.value;
  }else if(operation==='setup'){
   if(!options['--file']||options['--context'])fail('INVALID_ARGUMENT','Use managed setup --file PATH with a reviewed exact setup selection');
   value=await setupManagedHost(home,domain,await readJsonInput(options['--file']),{apply:!!options['--apply']});
  }else if(operation==='status'){
   if(options['--apply']||options['--file']&&options['--context'])fail('INVALID_ARGUMENT','Use moment managed status with at most one selector, --context ID or --file PATH.');
   if(adopted){
    const path=join(home.root,'runtime','managed-host.json'),config=readManagedHostConfig(path);
    if(!config)fail('NOT_FOUND','No managed host is configured here. Check moment status --details or supply --context ID.');
    const health=await createService({root:home.root}).inspect();
    if(health.state!=='ready')fail('CAPABILITY_UNAVAILABLE','The managed service is not ready. Check moment status --details before starting it.');
    selectedContext=config.contextId;
    value=await domain('managed.status',{contextId:selectedContext,sections:[],maximumBytes:16384,limit:1});
    const after=readManagedHostConfig(path);
    if(!after||digest(after)!==digest(config))fail('REVISION_CONFLICT','The managed host selection changed. Check moment managed status again.','refresh');
   }else{
    const input=options['--file']?await readJsonInput(options['--file']):{contextId:options['--context'],maximumBytes:16384,limit:20};
    selectedContext=input.contextId;
    value=await domain('managed.status',input);
   }
  }else fail('INVALID_ARGUMENT','Use moment managed setup|hooks|status|produce');
  if(options['--json'])console.log(JSON.stringify({ok:true,value}));
  else if(operation==='produce')console.log(`Native producer ${value.operation.operationId}: ${value.operation.state}; coverage ${value.coverage}. Artifact sealing and review remain separate.`);
  else if(operation==='setup')console.log(`${value.state==='configured'?'Configured':'Planned'} managed host setup for context ${value.contextId}. ${value.coverage}`);
  else{
   console.log(safe(`Managed context ${selectedContext} at revision ${value.atRevision}.`));
   if(value.host){
    const {pendingEvents,heldEvents,maximumPendingEvents,diagnostics}=value.host;
    const pending=pendingEvents===null?'Pending count unavailable':`${pendingEvents} of ${maximumPendingEvents} events pending`;
    console.log(`Hook intake  ${pending}. ${heldEvents} held.`);
    for(const diagnostic of diagnostics)console.log(safe(`  ${diagnostic.code}  ${diagnostic.message}. ${diagnostic.recovery}.`));
   }else console.log('Hook intake was not reported. Check the selected host and response limits.');
   for(const feature of value.features)console.log(`${feature.feature}: ${feature.state}; observed ${feature.observed}. ${feature.reason}`);
   if(!value.session)console.log('No native session selected. Policy configuration does not establish observed feature coverage.');
   if(value.omitted.length)console.log(`Omitted ${value.omitted.length} selected fields or pages; use the returned recovery selection.`);
  }
  return true;
 }catch(error){
  if(!args.includes('--json'))throw error;
  console.log(JSON.stringify({ok:false,error:{code:error.code??'INVALID_ARGUMENT',message:error.message,retry:error.retry??'never',details:error.details??null}}));process.exitCode=1;return true;
 }
}
