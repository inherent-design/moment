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

const help='moment captures read --context ID --incident ID [--payloads JSON] [--membership JSON] [--include-lifecycle] [--include-history] [--historical JSON] [--maximum-bytes N] [--json]\nmoment captures assessments --context ID --incident ID [--json]\nmoment captures record --file PUBLICATION [--json]\nmoment captures review --file REVIEW [--json]\nmoment captures plan --file REQUEST [--out PLAN] [--json]\nmoment captures apply|reconcile --file PLAN [--json]\nworld-snapshot --file REQUEST --out INVENTORY reads one declared task world; it performs no payload effect. --host-catalog JSON selects an existing qualified host without starting or changing it; admission still requires actual capabilities. Compaction (version4) removes already-retired foreground declarations, never payload bytes. Review is read-only. Plan accepts exact sharing, classified retirement/materialization, or fresh recovery. Effects require explicit operator policy and current custody. Recovery uses reconcile with the original plan and fresh admission. No generic orphan prune.';
export async function runCaptureCommand(args){
  try{
    if(!args.length||args[0]==='--help'){console.log(help);return true;}
    const [operation,...rest]=args,{options,positionals}=argumentsFor(rest,['--file','--out','--context','--incident','--payloads','--membership','--historical','--maximum-bytes','--host-catalog'],['--json','--include-lifecycle','--include-history']);
    const allowed={'world-snapshot':['--file','--out','--json'],assessments:['--context','--incident','--json'],read:['--context','--incident','--payloads','--membership','--historical','--maximum-bytes','--include-lifecycle','--include-history','--json'],record:['--file','--json'],review:['--file','--json'],plan:['--file','--out','--json'],apply:['--file','--json'],reconcile:['--file','--json']};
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
      const input={target:{systemId:home.registry.systemId,contextId:options['--context'],incidentId:options['--incident']},...(options['--payloads']?{payloadIds:parseJson(options['--payloads'])}:{}),...(options['--membership']?{membership:parseJson(options['--membership'])}:{}),...(options['--include-lifecycle']?{includeLifecycle:true}:{}),...(options['--include-history']?{includeHistory:true}:{}),...(options['--historical']?{historical:parseJson(options['--historical'])}:{}),...(options['--maximum-bytes']?{maximumBytes:Number(options['--maximum-bytes'])}:{})};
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
    const input=await readJsonInput(options['--file']),target=operation==='record'?input.manifest?.target:input.formatVersion===3?input.originalPlan?.target:input.target;
    if(['plan','apply','reconcile'].includes(operation)&&![1,2,3,4].includes(input.formatVersion))fail('UNSUPPORTED_VERSION','Unsupported capture operation version; preserve the exact request and state');
    if(target?.systemId!==home.registry.systemId)fail('IDENTITY_CONFLICT','Capture input belongs to another Moment system');
    let value;
    if(operation==='record')value=await publishCapture(home.root,input,domain);
    else if(operation==='world-snapshot'){
      value=await snapshotCaptureWorld(home.root,input,domain);
      if(options['--out'])publishPrivate(resolve(options['--out']),canonical(value)+'\n');
    }
    else if(operation==='review')value=await reviewCaptureRetention(home.root,input,domain);
    else if(operation==='plan'){
      value=input.formatVersion===4?await planCaptureCompaction(home.root,input,domain):input.formatVersion===3?await planCaptureRecovery(home.root,input,domain):input.formatVersion===2?await planCaptureLifecycle(home.root,input,domain):await planCaptureMaintenance(home.root,input,domain);
      if(options['--out']){const path=resolve(options['--out']);if(existsSync(path)){if(canonical(readPrivateJson(path,524288))!==canonical(value))fail('IDEMPOTENCY_CONFLICT','Output plan already names different observations');}else publishPrivate(path,canonical(value)+'\n');}
    }else if(input.formatVersion===4)value=await applyCaptureCompaction(home.root,input,domain);
    else if(input.formatVersion===3){validateSurface('CaptureRecoveryPlan',input);if(operation!=='reconcile')fail('INVALID_ARGUMENT','Fresh recovery uses reconcile, not a new apply');value=await applyCaptureLifecycle(home.root,input.originalPlan,domain,{reconcile:true,recovery:input.recovery});}
    else value=input.formatVersion===2?await applyCaptureLifecycle(home.root,input,domain,{reconcile:operation==='reconcile'}):await applyCaptureMaintenance(home.root,input,domain,{reconcile:operation==='reconcile'});
    console.log(JSON.stringify({ok:true,value}));return true;
  }catch(error){console.log(JSON.stringify({ok:false,error:{code:error.code??'INVALID_ARGUMENT',message:error.message,retry:error.retry??'never',details:error.details??null}}));process.exitCode=1;return true;}
}
