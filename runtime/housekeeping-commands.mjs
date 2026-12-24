import {argumentsFor} from './commands.mjs';
import {inspectHome} from './home.mjs';
import {createManaged} from './managed.mjs';
import {readJsonInput} from './input.mjs';
import {parseJson} from './wire.mjs';
import {fail} from './json.mjs';
import {createService} from './service.mjs';
import {createClient} from './client.mjs';
import {beginReformHousekeeping,sealReformHousekeeping,abortReformHousekeeping} from './reform-housekeeping.mjs';

const help=`Housekeeping retains experiment meaning and coordinates bounded work.

Read packages and inspect the matching service:
  moment housekeeping read --context ID --incident ID [--record REF_JSON] [--maximum-bytes N] [--json]
  moment housekeeping intake --directory PATH [--json]
  moment housekeeping status [--job ID] [--proposal DIGEST] [--maximum-bytes N] [--json]

Publish or coordinate an exact declared selection:
  moment housekeeping record --file PUBLICATION [--json]
  moment housekeeping acquire|release --file INPUT [--json]

Run or enroll an explicitly admitted producer:
  moment housekeeping verify|enroll --file INPUT [--json]
  moment housekeeping reform-begin|reform-seal|reform-abort --file INPUT [--json]

These commands may start the matching service. Packages and reservations grant
no retirement authority and activate no goal. Background workers remain disabled
without their separate configuration. Existing enabled maintenance may run after
a producer seals its result. Preserve uncertain requests and reconcile before
retrying; use the exact original seal or abort after inspecting its journal.
See docs/reference/housekeeping.md.`;
const safe=value=>String(value).replace(/[\x00-\x08\x0b-\x1f\x7f]/g,'');
export async function runHousekeepingCommand(args){
 try{
  if(!args.length||args[0]==='--help'){console.log(help);return true;}
  const [operation,...rest]=args,{options,positionals}=argumentsFor(rest,['--directory','--file','--context','--incident','--record','--maximum-bytes','--job','--proposal'],['--json']);
  const allowed={intake:['--directory','--json'],'reform-begin':['--file','--json'],'reform-seal':['--file','--json'],'reform-abort':['--file','--json'],enroll:['--file','--json'],acquire:['--file','--json'],release:['--file','--json'],verify:['--file','--json'],status:['--job','--proposal','--maximum-bytes','--json'],record:['--file','--json'],read:['--context','--incident','--record','--maximum-bytes','--json']};
  if(positionals.length||!allowed[operation]||Object.keys(options).some(k=>!allowed[operation].includes(k)))fail('INVALID_ARGUMENT',help);
  if(operation==='intake'){
   if(!options['--directory'])fail('INVALID_ARGUMENT','Select the private launcher receipt directory with --directory.');
   const {intakeStatus,describeIntake}=await import('./producer-intake.mjs');
   const value=intakeStatus(options['--directory']);
   console.log(options['--json']?JSON.stringify({ok:true,value}):describeIntake(value));return true;
  }
  const home=inspectHome();if(!home.registry)fail('NOT_FOUND','Select the initialized Moment home');
  if(['reform-begin','reform-seal','reform-abort'].includes(operation)){
   if(!options['--file'])fail('INVALID_ARGUMENT','Select the exact native allocation/completion through --file');
   const ready=await createService({root:home.root}).ensure();if(!ready.ok)throw Object.assign(new Error(ready.error.message),ready.error);
   const client=createClient(home.root),domain=async(method,input)=>{const result=await client.call(method,input);if(!result.ok)throw Object.assign(new Error(result.error.message),result.error);return result.value;};
   const input=await readJsonInput(options['--file']),value=await ({'reform-begin':beginReformHousekeeping,'reform-seal':sealReformHousekeeping,'reform-abort':abortReformHousekeeping}[operation])(home.root,input,domain);console.log(JSON.stringify({ok:true,value}));return true;
  }
  let input;
  if(['record','acquire','release','verify','enroll'].includes(operation)){if(!options['--file'])fail('INVALID_ARGUMENT','Select the exact '+operation+' input through --file');input=await readJsonInput(options['--file']);}
  else if(operation==='status')input={...(options['--job']?{job:options['--job']}:{}),...(options['--proposal']?{proposalDigest:options['--proposal']}:{}),...(options['--maximum-bytes']?{maximumBytes:Number(options['--maximum-bytes'])}:{})};
  else{
   if(!options['--context']||!options['--incident'])fail('INVALID_ARGUMENT','Select --context and --incident');
   input={target:{systemId:home.registry.systemId,contextId:options['--context'],incidentId:options['--incident']},...(options['--record']?{record:parseJson(options['--record'])}:{}),...(options['--maximum-bytes']?{maximumBytes:Number(options['--maximum-bytes'])}:{})};
  }
  const result=await createManaged({root:home.root,profile:['verify','enroll'].includes(operation)?'operator':'continuity'}).call('housekeeping.'+operation,input);
  if(options['--json']||!result.ok||['acquire','release','verify','enroll'].includes(operation))console.log(JSON.stringify(result));
  else if(operation==='status'){console.log(safe(result.value.state+': '+result.value.reason));if(result.value.family){console.log(safe('Producer family '+result.value.family.state+': '+result.value.family.children+' working children, '+result.value.family.retired+' consolidated. '+result.value.family.reason));for(const row of result.value.family.awaitingCompletion)console.log(safe('Awaiting admitted completion '+row.requestId+': inspect '+row.journalPath));}if(result.value.execution){console.log(safe('Execution '+result.value.execution.state+': '+result.value.execution.reason));for(const job of result.value.execution.jobs)console.log(safe(job.id+': '+job.phase+(job.reason?' - '+job.reason:'')));}for(const job of result.value.jobs)console.log(safe(job.id+': '+job.phase));if(result.value.omittedFields.includes('retainedJobs'))console.log('Retained coordination is not loaded; inspect the reported configuration or custody fault.');else if(result.value.omittedFields.length)console.log('Proposal detail did not fit; select its job and request a larger --maximum-bytes.');}
  else if(operation==='record')console.log(safe('Registered experiment package: '+result.value.record.id+(result.value.replayed?' (retained receipt)':'')));
  else{
   const packet=result.value;
   if(packet.availability==='unregistered')console.log('No registered experiment package is selected.');
   else{
    console.log(safe((packet.current?'Current':'Historical')+' experiment package: '+packet.record.id));
    if(packet.experiment){console.log(safe('Outcome: '+packet.experiment.resumption.outcome));console.log(safe('Next: '+packet.experiment.resumption.nextAction));console.log(safe('Replayability: '+packet.experiment.resumption.replayability));}
    if(packet.omittedFields.length)console.log('Package detail did not fit; read the retained source with a larger --maximum-bytes.');
    if(packet.capture?.state!=='matching')console.log('Capture availability changed or is unavailable; inspect current captures before relying on payload paths.');
   }
  }
  if(!result.ok)process.exitCode=1;return true;
 }catch(error){console.log(JSON.stringify({ok:false,error:{code:error.code??'INVALID_ARGUMENT',message:error.message,retry:error.retry??'never',details:error.details??null}}));process.exitCode=1;return true;}
}
