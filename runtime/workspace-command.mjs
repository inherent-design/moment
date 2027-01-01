import {resolve} from 'node:path';
import {createService} from './service.mjs';
import {createClient} from './client.mjs';
import {argumentsFor,reportFault} from './commands.mjs';

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const print=text=>console.log(text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu,' '));

function parse(args){
  const {options:o,positionals}=argumentsFor(args,
    ['--context','--project','--checkout','--limit','--cursor','--page'],['--json','--resting','--current','--history','--projects','--files']);
  const project=o['--project'],contextId=o['--context'],checkout=o['--checkout'],cursor=o['--cursor'];
  const state=['resting','current','history'].filter(name=>o['--'+name]);
  const directory=['projects','files'].filter(name=>o['--'+name]);
  if(directory.length>1||directory.length&&(project||contextId||checkout||cursor||state.length))
    throw Error('Use --projects or --files with optional words, --limit and --page. Search work with a separate command.');
  if(state.length>1||project&&checkout||o['--page']&&cursor||cursor&&!contextId||
    !/^([1-9]|1[0-9]|20)$/.test(o['--limit']??'8')||!/^[1-9][0-9]{0,3}$/.test(o['--page']??'1')||
    Number(o['--page'])>(directory.length?1024:32))
    throw Error('Choose one scope and one status filter. Use --limit 1..20 and --page 1..32, or --cursor with --context. See moment help workspace.');
  const browse={limit:Number(o['--limit']??8)};
  if(positionals.length)browse.query=positionals.join(' ');
  if(directory.length)return {input:{directory:{index:directory[0],...browse,page:Number(o['--page']??1)}},number:1};
  if(state.length)browse.state=state[0];
  const input={browse};
  if(project){
    if(uuid.test(project))input.projectId=project;
    else browse.projectName=project;
  }else if(checkout||!contextId)input.location=resolve(checkout??'.');
  if(contextId)input.contextId=contextId;
  if(cursor)input.incidentCursor=cursor;
  return {input,number:Number(o['--page']??1)};
}

function render(value,number,input){
  if(value.kind==='directory'){
    print((value.index==='projects'?'Registered projects':'Files under intents/')+' · '+value.total+' matches · page '+value.page+' · no runtime status');
    for(const item of value.items){
      if(item.projectId){
        print(item.label+' · '+item.projectId+' · '+item.locations+' registered locations');
        print('  Contexts · '+(item.contexts.join(', ')||'none')+(item.omittedContexts?' +'+item.omittedContexts:''));
      }else print(item.names.join(' · ')+(item.omittedNames?' +'+item.omittedNames:'')+(item.incidentId?' · '+item.incidentId:''));
    }
    if(value.partial)print('Some names could not be checked within the local limits.');
    if(value.more)print('Repeat the same search with --page '+(value.page+1)+'.');
    if(value.index==='projects')print('Read current work with moment workspace --project ID.');
    return;
  }
  if(value.kind==='needs_selection'){
    const reasons={
      no_context:'No visible context matched. Supply --context ID. A local owner can check moment workspace --projects.',
      ambiguous_project:'The project match is uncertain. Choose --project ID or check the registration.',
      ambiguous_context:'Choose a context with --context ID. Repeat the checkout or project selector.'
    };
    print(reasons[value.reason]??'Choose one work item explicitly.');
    for(const row of value.candidates)print([row.label,row.contextId,row.projectId].filter(Boolean).join('  ·  '));
    if(value.more)print('Additional routes are omitted. Narrow the scope.');
    return;
  }
  const {page,basis}=value,{counts,contextId}=page;
  print([page.projectLabel,page.projectId,basis,'context '+contextId,'r'+page.snapshotRevision].filter(Boolean).join('  ·  '));
  print(counts.open+' open, '+counts.resting+' resting, '+(counts.completed+counts.cancelled)+' ended  ·  '+page.total+' matching '+page.state);
  if(page.metadata!=='local')print(page.metadata==='restricted'?'Local aliases and project links are hidden for this credential.':
    'Some local aliases or project links are unavailable. Try an ID or words from the purpose.');
  for(const row of page.items){
    const extra=row.omittedAliases+row.omittedProjects;
    print(row.status+'  '+row.ref.id+'  r'+row.revision+'  '+row.label);
    print('  '+[...row.aliases,row.link,...row.projects.map(p=>p.label),extra?'+'+extra+' names':'',
      row.continuationCount+' selected refs',row.evidenceCount+' sources'].filter(Boolean).join(' · '));
    if(row.recorded){
      const head=row.recorded;
      print('  '+['Work recorded at r'+head.revision,head.pending+' pending when recorded',
        head.revision!==row.revision||head.state!==row.status?'Compare with the current decision':'',
        head.projectId&&head.projectId!==page.projectId?'Recorded for '+head.projectId:''].filter(Boolean).join(' · '));
    }
  }
  if(!page.items.length){
    print(page.state==='open'&&counts.resting?'No open matches. Use --resting or search by name.':'No visible matches. Check the status filter and search words.');
    return;
  }
  if(page.nextCursor)print(number<32&&!input.incidentCursor?
    'For more, repeat the same search with --page '+(number+1)+'.':
    'Continue with value.page.nextCursor from --json as --cursor, the same filters, chosen scope and --context '+contextId+'.');
  const id=page.total===1?page.items[0].ref.id:'INCIDENT';
  print('Inspect with moment show '+id+' --context '+contextId+' --json');
  if(input.location&&page.projectId){
    const path=input.location===resolve('.')?'"$PWD"':'PATH';
    print('Check pending work with moment show '+id+' --context '+contextId+' --checkout '+path+' --brief');
    if(path==='PATH')print('Use the checkout path from your search in place of PATH.');
  }
}

export async function runWorkspace(args){
  const json=args.includes('--json');
  const refuse=(code,message,retry='never')=>reportFault({ok:false,error:{code,message,retry,details:null}},json);
  let request;
  try{request=parse(args);}catch(error){refuse('INVALID_ARGUMENT',error.message);return true;}
  const health=await createService().inspect();
  if(health.state!=='ready'){
    refuse('CAPABILITY_UNAVAILABLE','Work was not read. '+health.reason,'reconcile');
    return true;
  }
  const client=createClient(health.home);
  const {input,number}=request;
  let result=await client.call('workspace.attach',input);
  for(let i=1;i<number&&result.ok;i++){
    const page=result.value.page;
    if(!page?.nextCursor){refuse('INVALID_ARGUMENT','Page unavailable. Start with the first page.');return true;}
    result=await client.call('workspace.attach',{...input,contextId:page.contextId,incidentCursor:page.nextCursor});
  }
  if(!result.ok)reportFault(result,json);
  else if(json)console.log(JSON.stringify(result));
  else render(result.value,number,input);
  return true;
}
