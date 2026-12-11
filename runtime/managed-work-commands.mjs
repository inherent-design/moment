import {createClient} from './client.mjs';
import {createService} from './service.mjs';
import {inspectHome} from './home.mjs';
import {createManaged} from './managed.mjs';
import {argumentsFor} from './commands.mjs';
import {readJsonInput} from './input.mjs';
import {setupManagedHost} from './managed-setup.mjs';
import {managedHookDefinitions} from './managed-hooks.mjs';
import {DomainError,fail} from './json.mjs';

export async function runManagedWorkCommand(args){
 try{
  const [operation,...rest]=args;
  const {options,positionals}=argumentsFor(rest,['--file','--context','--moment-home'],['--apply','--json']);
  if(positionals.length)fail('INVALID_ARGUMENT','Use explicit managed setup or status selectors');
  if(operation==='hooks'){
   if(!options['--moment-home'])fail('INVALID_ARGUMENT','Select --moment-home for the generated native hooks');
   console.log(JSON.stringify(managedHookDefinitions(options['--moment-home'])));return true;
  }
  const home=inspectHome({override:options['--moment-home']});if(!home.registry)fail('NOT_FOUND','Initialize an owner-selected Moment home before managed setup');
  const client=createManaged({root:home.root,profile:'operator'});
  const domain=async(method,input)=>{const result=await client.call(method,input);if(!result.ok)throw Object.assign(new DomainError(result.error.code,result.error.message,result.error.retry),{details:result.error.details});return result.value;};
  let value;
  if(operation==='produce'){
   if(!options['--file']||options['--context']||options['--apply'])fail('INVALID_ARGUMENT','Use managed produce --file PATH for one already admitted native run; this launches its original command');
   const input=await readJsonInput(options['--file']),ready=await createService({root:home.root}).ensure();if(!ready.ok)throw Object.assign(new DomainError(ready.error.code,ready.error.message,ready.error.retry),{details:ready.error.details});
   const result=await createClient(home.root,{timeoutMillis:86400000}).call('host.produce',input);if(!result.ok)throw Object.assign(new DomainError(result.error.code,result.error.message,result.error.retry),{details:result.error.details});value=result.value;
  }else if(operation==='setup'){
   if(!options['--file']||options['--context'])fail('INVALID_ARGUMENT','Use managed setup --file PATH with a reviewed exact setup selection');
   value=await setupManagedHost(home,domain,await readJsonInput(options['--file']),{apply:!!options['--apply']});
  }else if(operation==='status'){
   if(options['--apply']||!!options['--file']===!!options['--context'])fail('INVALID_ARGUMENT','Use managed status with either --context ID or --file PATH');
   value=await domain('managed.status',options['--file']?await readJsonInput(options['--file']):{contextId:options['--context'],maximumBytes:16384,limit:20});
  }else fail('INVALID_ARGUMENT','Use moment managed setup|hooks|status|produce');
  if(options['--json'])console.log(JSON.stringify({ok:true,value}));
  else if(operation==='produce')console.log(`Native producer ${value.operation.operationId}: ${value.operation.state}; coverage ${value.coverage}. Artifact sealing and review remain separate.`);
  else if(operation==='setup')console.log(`${value.state==='configured'?'Configured':'Planned'} managed host setup for context ${value.contextId}. ${value.coverage}`);
  else{
   console.log(`Managed context ${options['--context']??'selected'} at revision ${value.atRevision}.`);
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
