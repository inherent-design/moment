import { isWorkHead,workHeadGuidance } from './workspace-timeline.mjs';
import {returnView,savePosition} from './return-view.mjs';
import { inspectHome } from './home.mjs';
import { createManaged } from './managed.mjs';
import { discoverBindings,validateSurface } from './bindings.mjs';
import { runMcp } from './mcp.mjs';
import { createIntegration } from './integration.mjs';

export const inert=value=>String(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,' ');
export const safe=value=>String(value).replace(/[\x00-\x08\x0b-\x1f\x7f]/g,'');
export function argumentsFor(args,values=[],flags=[]) {
  const options={},positionals=[];
  for(let i=0;i<args.length;i++) {
    const arg=args[i];
    if(arg.startsWith('--')) {
      if(Object.hasOwn(options,arg)) throw new Error(`Repeated option ${arg}`);
      if(flags.includes(arg)) options[arg]=true;
      else if(values.includes(arg) && args[i+1] && !args[i+1].startsWith('--')) options[arg]=args[++i];
      else throw new Error(`Unknown option or missing value: ${arg}; use moment --help`);
    } else positionals.push(arg);
  }
  return {options,positionals};
}
export function reportFault(result,json) {
  if(json) console.log(JSON.stringify(result));
  else console.log(safe(`${result.error.message}\n${result.error.retry==='reconcile'?'Reconcile the retained exact request and inspect moment status before retrying.':result.error.retry==='refresh'?'Read the current context or service identity before retrying.':'Check the selected context, credential and current policy with moment agents or the raw call interface.'}`));
  process.exitCode=1;
}

// Only parsing errors are known to precede dispatch. Keep later failures
// and uncertain writes out of this invalid-argument path.
function selection(command,args) {
  try {
    if(command==='show') {
      const {options,positionals}=argumentsFor(args,['--context','--checkout','--save-position','--ref','--at','--host-context','--original'],['--details','--json','--resume','--position','--snapshot','--brief','--select']);
      const view=options['--position']||options['--snapshot'];
      if(options['--select']||options['--at']||options['--original']||options['--host-context']){
        if(!options['--select']||view||options['--save-position']||options['--ref']||options['--resume']||options['--brief']||
           !!options['--checkout']!==!!options['--host-context']||options['--original']&&!options['--at'])
          throw Error('Use --select [--checkout PATH --host-context ID] [--at DIGEST [--original ID]].');
      }else if(options['--brief']||options['--ref']){
        if(!options['--brief']||!options['--checkout']||view||options['--save-position']||options['--resume']||options['--details'])
          throw Error('Use --checkout PATH --brief [--ref ID] [--json] by itself.');
      }else if(view||Object.hasOwn(options,'--checkout')||Object.hasOwn(options,'--save-position')){
        if(!view||!options['--checkout']||options['--resume']||options['--json']||options['--details']||
           (options['--snapshot']&&(options['--position']||Object.hasOwn(options,'--save-position')))||
           (Object.hasOwn(options,'--save-position')&&!/^sha256:[0-9a-f]{64}$/.test(options['--save-position'])))
          throw Error('Use --checkout PATH with either --snapshot or --position [--save-position sha256:DIGEST].');
      }
      if(positionals.length!==1||!options['--context'])throw new Error('Use moment show INCIDENT --context CONTEXT [--resume] [--details] [--json]');
      return {options,incidentId:positionals[0]};
    }
    const flags=command==='connect'?['--local-read-guards']:[];
    const {options,positionals}=argumentsFor(args,['--codex-home','--moment-home'],['--apply','--json',...flags]);
    if(positionals.length)throw new Error('Use explicit --codex-home and --moment-home options');
    return {options};
  } catch(error) {
    if(!args.includes('--json'))throw error;
    reportFault({ok:false,error:{code:'INVALID_ARGUMENT',message:error.message,retry:'never',details:null}},true);
  }
}

/** Returns false only for legacy operator commands owned by cli.mjs. */
export async function runManagedCommand(args) {
  const [command,...rest]=args;
  if(command==='managed')return (await import('./managed-work-commands.mjs')).runManagedWorkCommand(rest);
  if(command==='memory') return (await import('./memory-commands.mjs')).runMemoryCommand(rest);
  if(command==='captures') return (await import('./capture-commands.mjs')).runCaptureCommand(rest);
  if(command==='workspace')return (await import('./workspace-command.mjs')).runWorkspace(rest);
  if(command==='matrix')return (await import('./matrix-commands.mjs')).runMatrixCommand(rest);
  if(command==='housekeeping') return (await import('./housekeeping-commands.mjs')).runHousekeepingCommand(rest);
  if(command==='storage') return (await import('./storage-commands.mjs')).runStorageCommand(rest);
  if(command==='guidance') return (await import('./guidance-commands.mjs')).runGuidanceCommand(rest);
  if(['connect','disconnect'].includes(command)) {
    const parsed=selection(command,rest);
    if(!parsed)return true;
    const {options}=parsed;
    const port=createIntegration({localReadGuards:!!options['--local-read-guards']});
    const result=await port.reconcile({action:command,codexHome:options['--codex-home'],momentHome:options['--moment-home'],apply:!!options['--apply']});
    validateSurface('IntegrationEnvelope',result);
    if(!result.ok) reportFault(result,options['--json']);
    else if(options['--json']) console.log(JSON.stringify(result));
    else {
      console.log(safe(result.value.reason));console.log(safe('Target: '+result.value.target));
      if(result.value.state==='planned' && result.value.ownedEntry) console.log(safe(result.value.ownedEntry.text));
      if(['conflict','recovery_required'].includes(result.value.state)) process.exitCode=1;
    }
    if(result.ok && ['conflict','recovery_required'].includes(result.value.state)) process.exitCode=1;
    return true;
  }
  if(command==='mcp') {
    const {options,positionals}=argumentsFor(rest,['--profile']);
    if(positionals.length) throw new Error('moment mcp accepts no positional arguments');
    runMcp({profile:options['--profile']??'continuity'});return true;
  }
  if(command==='agents') {
    const {options,positionals}=argumentsFor(rest,['--limit','--cursor','--profile','--schema']);
    if(options['--schema']){
      if(positionals.length!==1||Object.keys(options).length!==1)
        throw Error('Use moment agents operation-id --schema input|output without other options.');
      const {documentedSchema}=await import('./documented-schema.mjs');
      console.log(JSON.stringify(documentedSchema(positionals[0],options['--schema']),null,2));
      return true;
    }
    if(positionals.length>1) throw new Error('Select at most one operation with moment agents');
    const page=discoverBindings({...(positionals.length?{operationId:positionals[0]}:{}),...(options['--limit']?{limit:Number(options['--limit'])}:{}),...(options['--cursor']?{cursor:options['--cursor']}:{})},options['--profile']??'continuity');
    const records=[{formatVersion:1,kind:'manifest',catalog:page.catalog,exposedOperations:page.exposedOperations,...(page.nextCursor?{nextCursor:page.nextCursor}:{})}];
    for(const binding of page.operations) {
      const record=positionals.length?binding:{...binding,inputSchema:{ref:binding.inputSchema.ref},outputSchema:{ref:binding.outputSchema.ref}};
      records.push({formatVersion:1,kind:'operation',...record});
    }
    for(const record of records) validateSurface(record.kind==='manifest'?'AgentManifest':'AgentRecord',record);
    const bytes=records.map(record=>JSON.stringify(record)).join('\n')+'\n';
    if(Buffer.byteLength(bytes)>262144) throw new Error('Discovery exceeds 256 KiB; request fewer operations');
    process.stdout.write(bytes);return true;
  }
  if(['status','list','start','restart','stop','version','--version','tools'].includes(command))
    return (await import('./operational-commands.mjs')).runOperationalCommand(command,rest);
  if(command!=='show')return false;
  if(rest.length===2&&rest.includes('--brief')&&rest.includes('--schema')){
    console.log(JSON.stringify((await import('./view-schemas.mjs')).briefSchema,null,2));
    return true;
  }
  const parsed=selection(command,rest);
  if(!parsed)return true;
  const {options,incidentId}=parsed;
  const json=options['--json'];
  const home=inspectHome();
  if(!home.registry) {reportFault({ok:false,error:{code:'NOT_FOUND',message:'Selected Moment home has no retained context; select the existing MOMENT_HOME',retry:'never',details:null}},json);return true;}
  const managed=createManaged(),target={systemId:home.registry.systemId,contextId:options['--context'],incidentId};
  if(options['--brief']){
    const {readBrief,briefText}=await import('./brief.mjs');
    const result=await readBrief(managed,target,options['--checkout'],options['--ref']);
    if(!result.ok)reportFault(result,json);
    else console.log(json?JSON.stringify(result.value):briefText(result.value));
    return true;
  }
  if(options['--checkout']){
    const attached=await managed.call('workspace.attach',{location:options['--checkout'],contextId:target.contextId,incidentId});
    if(!attached.ok){reportFault(attached,json);return true;}
    if(!attached.value.attachment?.projectId){
      reportFault({ok:false,error:{code:'NOT_FOUND',message:'Choose one registered checkout with workspace.attach.',retry:'refresh',details:null}},json);return true;
    }
    target.projectId=attached.value.attachment.projectId;
  }
  const read=opts=>managed.call('workspace.read',{target,includeMessages:false,...opts});
  const select={...(options['--at']?{expected:options['--at']}:{}),
    ...(options['--checkout']?{checkout:{location:options['--checkout'],contextId:options['--host-context']}}:{})};
  let result=await read(options['--select']?{select}:options['--resume']?{timeline:{question:'resume'}}:{});
  const requested=options['--original'];
  if(result.ok&&requested){
    const current=result.value.returnPoint;
    const original=current?.state==='recorded'&&[current.source,current.point.previous,...current.point.sources].find(p=>p?.id===requested);
    if(!original){reportFault({ok:false,error:{code:'NOT_FOUND',message:'Choose an exact source from the current recorded decision.',retry:'refresh',details:null}},json);return true;}
    result=await read({select:{...select,original},maximumBytes:65536});
  }
  if(!result.ok) reportFault(result,json);
  else if(options['--checkout']&&!options['--select']){
    const packet=result.value;
    const index=await managed.call('workspace.read',{target,includeMessages:false,timeline:{question:'resume',expectedRevision:packet.context.revision}});
    if(!index.ok){reportFault(index,false);return true;}
    const view=returnView(packet,options['--snapshot']);
    if(options['--save-position'])console.log(savePosition(process.cwd(),view,options['--save-position']));
    else process.stdout.write(view.markdown);
  }
  else if(json) console.log(JSON.stringify(result));
  else {
    const packet=result.value,incident=packet.incident.value,status={open:'Active',resting:'Resting',completed:'Completed',cancelled:'Cancelled'}[incident.status];
    console.log(safe(`${status}: ${incident.purpose}`));
    console.log(safe('Incident '+packet.incident.ref.id+' — revision '+packet.incident.revision+' — '+packet.incident.digest));
    if(incident.completionCriteria.length) console.log(safe('Completion requires: '+incident.completionCriteria.join('; ')));
    const {selection,returnPoint}=packet;
    if(selection){
      console.log('Selection '+selection.digest+' · context r'+selection.contextRevision);
      if(selection.checkout)console.log('Checkout '+selection.checkout.kind+' · '+selection.checkout.digest+' · '+(selection.checkout.head??'no Git HEAD'));
    }
    if(returnPoint){
      const {state,source,point}=returnPoint;
      console.log('Return '+source.id+' · '+state);
      if(point){
        console.log('Recorded decision · '+inert(point.decision));
        for(const hold of point.holds)console.log('Still applies · '+inert(hold));
        console.log('Recorded next check · '+inert(point.next));
        if(point.previous)console.log('Previous · '+point.previous.id);
        for(const pin of point.sources)console.log('Source · '+pin.id);
        if(!requested)console.log(selection?'Read one with --select --at '+selection.digest+' --original ID.'+
          (selection.checkout?' Repeat --checkout and --host-context.':''):'Use --select to check an original or compare evidence.');
      }else console.log('Review the current incident and its evidence before reusing this decision.');
    }
    for(const {record} of packet.records){
      if(!requested&&record.ref.id===returnPoint?.source.id)continue;
      console.log(inert(typeof record.value.value==='string'?record.value.value:JSON.stringify(record.value)));
    }
    if(!incident.continuation.length)console.log('No continuation selected for this incident.');
    for(const control of packet.controls??[]) if(isWorkHead(control.value)){
      const {ref,value,revision,digest}=control;
      console.log(safe('Work '+ref.id+' — revision '+revision+' — '+digest+' — '+value.summary));
      console.log(safe(workHeadGuidance(control,packet.incident)));
      if(value.nextAction)console.log(safe('Recorded next action — '+value.nextAction));
      console.log('Check applicability, required evidence, pending operations and history before acting. Inspect the original with --json.');
    }else if(control.value.previousIncident&&Array.isArray(control.value.previous)&&control.value.previousIncidentDigest===control.value.previousIncident.digest){
      console.log(safe('Preserved history '+control.ref.id+' — prior incident revision '+control.value.previousIncident.revision+' — '+control.value.previousIncidentDigest));
      console.log(safe('Previous continuation: '+(control.value.previous.map(ref=>ref.id).join(', ')||'empty')+'. Inspect the original with --json.'));
    }
    if(packet.timeline){
      for(const entry of packet.timeline.entries){
        console.log(safe(entry.ref.id+' ['+entry.facet+'] '+(entry.summary??'')+(entry.needsDetail?' (inspect original)':'')));
        if(entry.nextAction)console.log(safe('Recorded next action — '+entry.nextAction));
      }
      console.log(packet.timeline.guidance);
    }
    if(packet.omittedRefs.length) console.log('Some selected detail did not fit. Use --json to inspect omitted references or request selected detail with workspace.read.');
    if(options['--details']) console.log(JSON.stringify({attachment:packet.attachment,revision:packet.context.revision,catalog:packet.catalog,omittedRefs:packet.omittedRefs},null,2));
  }
  return true;
}
