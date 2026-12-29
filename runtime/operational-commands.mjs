import {catalogIdentity,validateSurface} from './bindings.mjs';
import {createClient} from './client.mjs';
import {argumentsFor,reportFault,safe} from './commands.mjs';
import {createService} from './service.mjs';
import {serviceAction} from './service-actions.mjs';

const statuses=['open','resting'];
const print=value=>console.log(safe(value));

function printHealth(health,details) {
  print('Moment is '+health.state+'.'+(health.state==='ready'?'':' '+health.reason+'.'));
  if(health.state==='stopped')print('Run moment start when you need the service.');
  else if(health.state==='starting')print('Check moment status again before starting another instance.');
  else if(health.state!=='ready'&&!details)print('Review moment status --details before changing the service.');
  if(details){
    print('Home       '+health.home);
    print('Installed  '+catalogIdentity.implementationVersion+'  '+catalogIdentity.digest);
    if(health.catalog)print('Loaded     '+health.catalog.implementationVersion+'  '+health.catalog.digest);
    if(health.instanceId)print('Instance   '+health.instanceId);
  }
}

function printItems(items,contextId,nextCursor,summary) {
  for(const row of items)print((row.status==='open'?'Active ':'Resting')+'  '+row.ref.id+'  '+row.label);
  if(!items.length)print('No visible active or resting work on this page.');
  else print('Read a full purpose with moment show INCIDENT --context '+contextId+'.');
  if(nextCursor)print('More work is available. '+(summary
    ?'Use value.nextCursor from list --json with moment list --context '+contextId+' --cursor CURSOR.'
    :'Browse from the first page with moment list --context '+contextId+'.'));
}

async function status(health,contextId,summary) {
  if(!contextId)return {scope:'service',health};
  // The installer reads contexts even when there is no visible work. Keep
  // explicit context JSON compatible and separate from the health probe.
  const value={scope:'context',health,contexts:[],incidents:[],issues:[]};
  if(health.state!=='ready')return value;
  const client=createClient(health.home);
  const context=await client.call('context.get',{contextId});
  if(!context.ok){value.issues.push(context.error);return value;}
  value.contexts.push(context.value);
  const page=await client.call('incident.list',{contextId,statuses,limit:20,...(summary?{view:'summary'}:{})});
  if(!page.ok)value.issues.push(page.error);
  else {
    const {items,...metadata}=page.value;
    value.incidents=items;
    value.page=metadata;
  }
  return value;
}

function printServiceAction(action,value) {
  if(action!=='stop'){
    print(action==='restart'?'Moment restarted.':'Moment is ready.');
    print('Instance   '+value.health.instanceId);
  }else if(!value.accepted)print('Moment is already stopped. Retained work is unchanged.');
  else if(!value.retired)print('Stop was accepted. Retirement is unconfirmed. Run moment status to inspect it.');
  else if(value.health.state!=='stopped')print('The requested instance retired. Another instance appeared. Run moment status to inspect it.');
  else print('Moment stopped. Pending work and recovery evidence remain retained.');
}

export function toolPlan(selection) {
  const names=selection?.split(',')??[];
  if(!names.length||names.length>64||new Set(names).size!==names.length||
      names.some(name=>!/^[a-zA-Z0-9_-]{1,64}$/.test(name)||Object.hasOwn(Object.prototype,name)||name==='prototype'))
    throw new Error('Use moment tools plan --without SERVER[,SERVER...] with distinct server names');
  return {applied:false,config:{mcp_servers:Object.fromEntries(names.map(name=>[name,{enabled:false}]))}};
}

function parse(command,args) {
  const values={status:['--context'],list:['--context','--limit','--cursor'],tools:['--without']};
  const flags={status:['--details'],tools:['--toml']};
  const {options,positionals}=argumentsFor(args,values[command]??[],['--json',...flags[command]??[]]);
  if(command==='tools'?positionals.length!==1||positionals[0]!=='plan':positionals.length)
    throw new Error('Invalid arguments. Use moment --help');
  const json=options['--json'],contextId=options['--context'];
  if(json&&options['--toml'])throw new Error('Choose either --json or --toml');
  const limit=options['--limit']??'8',cursor=options['--cursor'];
  if(command==='list'&&(!contextId||!/^(?:[1-9][0-9]?|100)$/.test(limit)))throw new Error('Use moment list --context ID [--limit 1..100] [--cursor CURSOR]');
  return {options,json,contextId,limit:Number(limit),cursor,plan:command==='tools'?toolPlan(options['--without']):undefined};
}

export async function runOperationalCommand(command,args) {
  let parsed;
  try{parsed=parse(command,args);}
  catch(error){
    if(!args.includes('--json'))throw error;
    reportFault({ok:false,error:{code:'INVALID_ARGUMENT',message:error.message,retry:'never',details:null}},true);
    return true;
  }
  const {options,json,contextId,limit,cursor,plan}=parsed;
  function emit(surface,result,human) {
    if(surface)validateSurface(surface,result);
    if(!result.ok)reportFault(result,json);
    else if(json)console.log(JSON.stringify(result));
    else human(result.value);
    return true;
  }
  if(command==='tools')return emit('ToolPlanEnvelope',{ok:true,value:plan},plan=>{
    if(options['--toml']){
      for(const key of Object.keys(plan.config.mcp_servers))print('[mcp_servers.'+key+']\nenabled = false');
      return;
    }
    print('Proposed Codex thread config. No settings changed.');
    print(JSON.stringify(plan.config,null,2));
  });
  if(command==='version'||command==='--version')
    return emit('VersionEnvelope',{ok:true,value:catalogIdentity},v=>print('Moment '+v.implementationVersion));
  // A bridge or hook asking for a read must not opt a shared service in on demand.
  const localReadGuards=(command==='start'||command==='restart') && process.env.MOMENT_LOCAL_READ_GUARDS==='1';
  const service=createService({localReadGuards});
  if(command==='status'){
    const summary=!!contextId&&!json;
    const value=await status(await service.inspect(),contextId,summary);
    if(value.issues?.length||!['ready','stopped'].includes(value.health.state))process.exitCode=1;
    return emit(summary?null:'StatusEnvelope',{ok:true,value},v=>{
      printHealth(v.health,options['--details']);
      if(v.scope==='service')return;
      if(v.health.state!=='ready')print('Work was not read.');
      if(v.page)printItems(v.incidents,contextId,v.page.nextCursor);
      for(const issue of v.issues)print('Some work could not be inspected: '+issue.message);
    });
  }
  if(command==='list'){
    const health=await service.inspect();
    if(health.state!=='ready'){
      reportFault({ok:false,error:{code:'CAPABILITY_UNAVAILABLE',message:'Work was not read. '+health.reason,retry:'reconcile',details:health}},json);
      return true;
    }
    const page=await createClient(health.home).call('incident.list',{contextId,statuses,view:'summary',limit,...(cursor?{cursor}:{})});
    return emit(null,page,v=>printItems(v.items,contextId,v.nextCursor,true));
  }
  const result=await serviceAction(service,command);
  if(command==='stop'&&result.ok&&!result.value.retired)process.exitCode=1;
  return emit(command==='stop'?'StopEnvelope':'ServiceActionEnvelope',result,v=>printServiceAction(command,v));
}
