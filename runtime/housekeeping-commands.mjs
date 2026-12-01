import {argumentsFor} from './commands.mjs';
import {inspectHome} from './home.mjs';
import {createManaged} from './managed.mjs';
import {readJsonInput} from './input.mjs';
import {parseJson} from './wire.mjs';
import {fail} from './json.mjs';

const help='moment housekeeping record --file PUBLICATION [--json]\nmoment housekeeping read --context ID --incident ID [--record REF_JSON] [--maximum-bytes N] [--json]\nRegister and recover a compact experiment package. This does not retire payloads, prove resumption, enable background maintenance, or activate a goal.';
const safe=value=>String(value).replace(/[\x00-\x08\x0b-\x1f\x7f]/g,'');
export async function runHousekeepingCommand(args){
 try{
  if(!args.length||args[0]==='--help'){console.log(help);return true;}
  const [operation,...rest]=args,{options,positionals}=argumentsFor(rest,['--file','--context','--incident','--record','--maximum-bytes'],['--json']);
  const allowed={record:['--file','--json'],read:['--context','--incident','--record','--maximum-bytes','--json']};
  if(positionals.length||!allowed[operation]||Object.keys(options).some(k=>!allowed[operation].includes(k)))fail('INVALID_ARGUMENT',help);
  const home=inspectHome();if(!home.registry)fail('NOT_FOUND','Select the initialized Moment home');
  let input;
  if(operation==='record'){if(!options['--file'])fail('INVALID_ARGUMENT','Select the exact publication through --file');input=await readJsonInput(options['--file']);}
  else{
   if(!options['--context']||!options['--incident'])fail('INVALID_ARGUMENT','Select --context and --incident');
   input={target:{systemId:home.registry.systemId,contextId:options['--context'],incidentId:options['--incident']},...(options['--record']?{record:parseJson(options['--record'])}:{}),...(options['--maximum-bytes']?{maximumBytes:Number(options['--maximum-bytes'])}:{})};
  }
  const result=await createManaged({root:home.root}).call('housekeeping.'+operation,input);
  if(options['--json']||!result.ok)console.log(JSON.stringify(result));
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
