import {join,resolve} from 'node:path';
import {existsSync} from 'node:fs';
import {argumentsFor} from './commands.mjs';
import {inspectHome} from './home.mjs';
import {createService} from './service.mjs';
import {createClient} from './client.mjs';
import {createManaged} from './managed.mjs';
import {readJsonInput} from './input.mjs';
import {readPrivateJson,publishPrivate} from './private-files.mjs';
import {canonical,DomainError,fail} from './json.mjs';
import {publishCapture,captureRead} from './captures.mjs';
import {planCaptureMaintenance,applyCaptureMaintenance} from './capture-maintenance.mjs';
import {reviewCaptureRetention} from './capture-retention.mjs';
import {planCaptureLifecycle,applyCaptureLifecycle,planCaptureRecovery} from './capture-lifecycle.mjs';
import {planCaptureCompaction,applyCaptureCompaction} from './capture-compaction.mjs';
import {snapshotCaptureWorld} from './capture-worlds.mjs';
import {parseJson} from './wire.mjs';
import {validateSurface} from './bindings.mjs';
import {readCaptureAssessment} from './capture-assessment.mjs';
import {inspectCaptureCohort,planCaptureCohort} from './capture-cohorts.mjs';
import {applyCaptureCohort} from './capture-cohort-controller.mjs';

const help="moment captures read --context ID --incident ID [--payloads JSON] [--membership JSON | --cohort JSON] [--include-lifecycle] [--include-history] [--historical JSON] [--maximum-bytes N] [--json]\nmoment captures cohort-inspect --file REQUEST [--out OBSERVATION] [--json]\nmoment captures world-snapshot --file REQUEST --out INVENTORY [--json]\nmoment captures assessments --context ID --incident ID [--json]\nmoment captures record --file PUBLICATION [--json]\nmoment captures review --file REVIEW [--json]\nmoment captures plan --file REQUEST [--out PLAN] [--json]\nmoment captures apply|reconcile --file PLAN [--json]\nCohort format6 inspects/plans one immutable indexed selection and streams bounded native work. Read --cohort \"{}\" for its latest operation, or select operationId/cursor/limit. Older strict readers receive explicit indexed-capability refusal, with exact recovery references.\nCtrl-C requests bounded cohort cancellation and waits for the child; retain partial staging and reconcile the original plan. Format7 supplies its unchanged originalPlan plus fresh policy/custody. No automatic retry or budget reset.\nLegacy world-snapshot format5 remains read-only. Compaction format4 removes already-retired declarations, never payload bytes. Legacy batch limits stay unchanged.\n--host-catalog JSON selects an existing qualified host without starting/changing it; actual capabilities and current authority remain mandatory. Effects require selected operator policy and custody. No generic orphan prune, recurrence, or goal activation.";
export async function runCaptureCommand(args){
  try{
    if(!args.length||args[0]==='--help'){console.log(help);return true;}
    const [operation,...rest]=args,{options,positionals}=argumentsFor(rest,['--file','--out','--context','--incident','--payloads','--membership','--cohort','--historical','--maximum-bytes','--host-catalog'],['--json','--include-lifecycle','--include-history']);
    const allowed={'cohort-inspect':['--file','--out','--json'],'world-snapshot':['--file','--out','--json'],assessments:['--context','--incident','--json'],read:['--context','--incident','--payloads','--membership','--cohort','--historical','--maximum-bytes','--include-lifecycle','--include-history','--json'],record:['--file','--json'],review:['--file','--json'],plan:['--file','--out','--json'],apply:['--file','--json'],reconcile:['--file','--json']};
    if(positionals.length||!allowed[operation]||Object.keys(options).some(k=>k!=='--host-catalog'&&!allowed[operation].includes(k)))fail('INVALID_ARGUMENT',help);
    const home=inspectHome();if(!home.registry)fail('NOT_FOUND','Select the initialized existing Moment home');
    const host=options['--host-catalog']?parseJson(options['--host-catalog']):undefined;
    if(host)validateSurface('CatalogIdentity',host);
    const selectedService=createService({root:home.root,...(host?{expectedCatalog:host}:{})}),service=host?{ensure:async()=>{
      const state=await selectedService.inspect();
      return state.state==='ready'&&canonical(state.catalog)===canonical(host)?{ok:true,value:state}:{ok:false,error:{code:'CAPABILITY_UNAVAILABLE',message:'Selected existing host catalog is unavailable or differs; no service was started or changed',retry:'reconcile',details:state}};
    }}:selectedService;
    if(operation==='read'){
      if(!options['--context']||!options['--incident'])fail('INVALID_ARGUMENT','Select --context and --incident');
      const input={target:{systemId:home.registry.systemId,contextId:options['--context'],incidentId:options['--incident']},...(options['--payloads']?{payloadIds:parseJson(options['--payloads'])}:{}),...(options['--membership']?{membership:parseJson(options['--membership'])}:{}),...(options['--cohort']?{cohort:parseJson(options['--cohort'])}:{}),...(options['--include-lifecycle']?{includeLifecycle:true}:{}),...(options['--include-history']?{includeHistory:true}:{}),...(options['--historical']?{historical:parseJson(options['--historical'])}:{}),...(options['--maximum-bytes']?{maximumBytes:Number(options['--maximum-bytes'])}:{})};
      let result;
      if(host){
        const ready=await service.ensure();if(!ready.ok)throw Object.assign(new DomainError(ready.error.code,ready.error.message,ready.error.retry),{details:ready.error.details});
        const client=createClient(home.root),domain=async(method,args)=>{const reply=await client.call(method,args);if(!reply.ok)throw Object.assign(new DomainError(reply.error.code,reply.error.message,reply.error.retry),{details:reply.error.details});return reply.value;};
        const description=await domain('system.describe',{protocolVersion:'0.1'});
        if(!description.principalId||canonical(description.catalog)!==canonical(host))fail('UNSUPPORTED_VERSION','Selected existing host cannot supply authenticated catalog attribution');
        result={ok:true,value:await captureRead(home.root,input,domain)};
      }else result=await createManaged({root:home.root,service}).call('captures.read',input);
      console.log(JSON.stringify(result));if(!result.ok)process.exitCode=1;return true;
    }
    if(operation!=='assessments'&&!options['--file'])fail('INVALID_ARGUMENT','Select the exact reviewed JSON input through --file');
    const ready=await service.ensure();if(!ready.ok)throw Object.assign(new DomainError(ready.error.code,ready.error.message,ready.error.retry),{details:ready.error.details});
    const client=createClient(home.root),domain=async(method,input)=>{const r=await client.call(method,input);if(!r.ok)throw Object.assign(new DomainError(r.error.code,r.error.message,r.error.retry),{details:r.error.details});return r.value;};
    const description=await domain('system.describe',{protocolVersion:'0.1'}),owner=readPrivateJson(join(home.root,'runtime/owner.json'));
    if(description.principalId!==owner.principalId)fail('FORBIDDEN','Capture publication/maintenance requires the selected local operator; no owner fallback');
    if(operation==='assessments'){
      if(!options['--context']||!options['--incident'])fail('INVALID_ARGUMENT','Select --context and --incident');
      const target={systemId:home.registry.systemId,contextId:options['--context'],incidentId:options['--incident']};
      await domain('incident.get',{contextId:target.contextId,incidentId:target.incidentId});
      const report=readCaptureAssessment(home.root,target);console.log(JSON.stringify({ok:true,value:{target,availability:report?'retained':'unavailable',...(report?{report}:{}),notice:'Latest retained observation; review current inputs before relying on it. No assessment or effect was triggered.'}}));return true;
    }
    const input=await readJsonInput(options['--file']),target=operation==='record'?input.manifest?.target:[3,7].includes(input.formatVersion)?input.originalPlan?.target:input.target;
    if(['plan','apply','reconcile'].includes(operation)&&![1,2,3,4,6,7].includes(input.formatVersion))fail('UNSUPPORTED_VERSION','Unsupported capture operation version; preserve the exact request and state');
    if(target?.systemId!==home.registry.systemId)fail('IDENTITY_CONFLICT','Capture input belongs to another Moment system');
    let value;
    if(operation==='cohort-inspect'){
      value=await inspectCaptureCohort(home.root,input,domain);
      if(options['--out'])publishPrivate(resolve(options['--out']),canonical(value)+'\n');
    }
    else if(operation==='record')value=await publishCapture(home.root,input,domain);
    else if(operation==='world-snapshot'){
      value=await snapshotCaptureWorld(home.root,input,domain);
      if(options['--out'])publishPrivate(resolve(options['--out']),canonical(value)+'\n');
    }
    else if(operation==='review')value=await reviewCaptureRetention(home.root,input,domain);
    else if(operation==='plan'){
      if(input.formatVersion===7)fail('INVALID_ARGUMENT','Cohort recovery uses reconcile with its original plan and fresh admission');
      value=input.formatVersion===6?await planCaptureCohort(home.root,input,domain):input.formatVersion===4?await planCaptureCompaction(home.root,input,domain):input.formatVersion===3?await planCaptureRecovery(home.root,input,domain):input.formatVersion===2?await planCaptureLifecycle(home.root,input,domain):await planCaptureMaintenance(home.root,input,domain);
      if(options['--out']){const path=resolve(options['--out']);if(existsSync(path)){if(canonical(readPrivateJson(path,524288))!==canonical(value))fail('IDEMPOTENCY_CONFLICT','Output plan already names different observations');}else publishPrivate(path,canonical(value)+'\n');}
    }else if(input.formatVersion===7){validateSurface('CaptureCohortRecoveryRequest',input);if(operation!=='reconcile')fail('INVALID_ARGUMENT','Cohort recovery requires reconcile');value=await cancellableCohort(signal=>applyCaptureCohort(home.root,input.originalPlan,domain,{reconcile:true,policyFile:input.policyFile,custodyFile:input.custodyFile,signal}));}
    else if(input.formatVersion===6)value=await cancellableCohort(signal=>applyCaptureCohort(home.root,input,domain,{reconcile:operation==='reconcile',signal}));
    else if(input.formatVersion===4)value=await applyCaptureCompaction(home.root,input,domain);
    else if(input.formatVersion===3){validateSurface('CaptureRecoveryPlan',input);if(operation!=='reconcile')fail('INVALID_ARGUMENT','Fresh recovery uses reconcile, not a new apply');value=await applyCaptureLifecycle(home.root,input.originalPlan,domain,{reconcile:true,recovery:input.recovery});}
    else value=input.formatVersion===2?await applyCaptureLifecycle(home.root,input,domain,{reconcile:operation==='reconcile'}):await applyCaptureMaintenance(home.root,input,domain,{reconcile:operation==='reconcile'});
    console.log(JSON.stringify({ok:true,value}));return true;
  }catch(error){console.log(JSON.stringify({ok:false,error:{code:error.code??'INVALID_ARGUMENT',message:error.message,retry:error.retry??'never',details:error.details??null}}));process.exitCode=1;return true;}
}

async function cancellableCohort(run){
 const controller=new AbortController(),cancel=()=>controller.abort();
 process.on('SIGINT',cancel);process.on('SIGTERM',cancel);
 try{const value=await run(controller.signal);if(controller.signal.aborted)process.exitCode=130;return value;}
 finally{process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);}
}
