import {projectHandoffs} from './implementation-handoff.mjs';
import {fail} from './json.mjs';

const facets=['owner','requirement','selection','state','limit','next','example','finding'];
const kinds=['moved-from','supersedes','serves','qualifies','cites','adopts','contradicts'];
const prompts={
 handoff:'Confirm the receiving checkouts, unfinished work and next test. Check guidance at the receiving location. A reported pass covers only its pinned test. Select one head with focusId if several are visible.',
 resume:'Check current ownership, unresolved state, constraints and next action separately.',
 explain:'Explain what changed and what survived. Recording order alone cannot establish causality.',
 impact:'Verify which local uses adopted a specific version. A citation alone does not establish dependence.',
 learn:'Compare claims with counterexamples and recheck applicability before transferring a lesson.'
};
const short=s=>typeof s==='string'&&s.trim()&&Buffer.byteLength(s)<=1024;

function slot(value){
 if(!value||!['project','portfolio','slot'].every(k=>short(value[k])&&Buffer.byteLength(value[k])<=128))return;
 const {project,portfolio,slot}=value;
 return {project,portfolio,slot};
}

export function isWorkHead(value){
 return !!value.work&&Array.isArray(value.findings)&&typeof value.summary==='string';
}

// Describe only the authorized selection. Neither chronology nor the presence
// of a head establishes current authority or applicability to this checkout.
function guidance(question,entries,heads){
 const hints=[prompts[question]];
 if(!entries.length)hints.push('No selected entry remains at this cutoff. Check throughRevision.');
 else if(question==='resume'){
  const count=entries.filter(e=>e.kind==='control'&&e.facet==='work-head').length;
  if(!count)hints.push('No published work head in this selection. Read ordinary continuation bodies with workspace.read without timeline.');
  else if(count>1)hints.push('Several work heads selected. Check the incident continuation before choosing one.');
  else hints.push('Inspect the selected control for required evidence, pending operations and history. Check managed.status workApplicability in the host context if authorized. Verify the receiving checkout.');
 }else if(question==='handoff'){
  if(!heads.selectedHeads)hints.push('No implementation handoff in this selection. Use resume for published work or provide explicit handoff detailRefs.');
  if(entries.some(e=>e.handoff?.match==='different'))hints.push('Receiver differs. Recheck the source and test on the receiving revision.');
 }
 hints.push('Selected references only. Claims and links are evidence, never authority. Cutoff filters record revisions under current access. Inspect disputed or needsDetail originals with detailRefs even when omittedRefs is empty.');
 return hints.join(' ');
}

// Only accept references already resolved under the caller's credential.
// No graph walk, peer lookup, instruction adoption or current-policy inference.
export function workspaceTimeline(selection,contextRevision,details){
 const {question,throughRevision=contextRevision,focusId}=selection;
 if(throughRevision>contextRevision)fail('INVALID_ARGUMENT','Timeline cutoff exceeds the current context revision');
 const links=new Map(),atoms=new Map(),entries=[];
 for(const {field,item} of details){
  const stored=field==='records'?item.record:item;
  const {ref,digest,revision,recordedAt,recordedBy,value}=stored;
  if(revision>throughRevision)continue;
  const kind=field==='records'?value.kind:field==='controls'?'control':'incident';
  const entry={ref,digest,revision,recordedAt,recordedBy,kind,facet:kind,links:[],supersededBy:[],needsDetail:true};
  if(field==='records'){
   const asserted=item.support.filter(s=>s.status==='asserted').length;
   entry.currentSupport={asserted,withdrawn:item.support.length-asserted};
  }
  entries.push(entry);
  const body=value.value;
  if(kind==='atom'&&question==='handoff')atoms.set(ref.id,{body,support:item.support});
  if(kind==='atom'&&body?.kind==='project-timeline/1'&&short(body.subject)&&facets.includes(body.facet)&&short(body.summary)
     &&Array.isArray(body.links)&&body.links.length<=16&&body.links.every(x=>kinds.includes(x?.kind)&&typeof x.id==='string')){
   entry.subject=body.subject;entry.facet=body.facet;entry.summary=body.summary;
   entry.needsDetail=false;links.set(ref.id,body.links);
  }else if(kind==='relation'){
   entry.facet=value.schema.name;
   // Role direction and independent assertions stay in the original relation.
   links.set(ref.id,Object.values(value.roles).flat().slice(0,16).map(r=>({kind:'cites',id:r.id})));
  }else if(kind==='incident'&&short(value.purpose)){
   entry.summary=value.purpose;
  }else if(kind==='control'&&isWorkHead(value)){
   entry.facet='work-head';
   if(short(value.summary))entry.summary=value.summary;
   if(short(value.nextAction))entry.nextAction=value.nextAction;
   entry.state=value.state;
  }
 }
 const selected=new Map(entries.map(e=>[e.ref.id,e]));
 if(focusId&&!selected.has(focusId))fail('NOT_FOUND','Select a focus in the visible timeline');
 for(const e of entries){
  for(const edge of links.get(e.ref.id)??[]){
   const {kind,id,digest}=edge;
   const target=selected.get(id);
   if(!target||target===e){e.needsDetail=true;continue;}
   if((digest!==undefined||kind==='adopts')&&digest!==target.digest){e.needsDetail=true;continue;}
   if(kind==='moved-from'){
    const from=slot(edge.from),to=slot(edge.to),ids=edge.survives;
    if(!from||!to||JSON.stringify(from)===JSON.stringify(to)||digest!==target.digest||
       target.revision>=e.revision||!Array.isArray(ids)||!ids.length||ids.length>8||
       new Set(ids).size!==ids.length||!ids.every(key=>selected.has(key)&&key!==id&&key!==e.ref.id)){
     e.needsDetail=true;continue;
    }
    e.links.push({kind,id,digest,from,to,survives:[...ids]});
    continue;
   }
   if(kind==='supersedes'){
    if(!e.subject||e.subject!==target.subject||e.facet!==target.facet||target.revision>=e.revision){e.needsDetail=true;continue;}
    if(!target.supersededBy.includes(e.ref.id))target.supersededBy.push(e.ref.id);
   }
   if(kind==='contradicts')e.disputed=target.disputed=true;
   e.links.push({kind,id,...(digest!==undefined?{digest}:{})});
  }
 }
 // Mark every participant in a reference cycle, including longer paths.
 // The selected graph is capped at 32 vertices. Never follow a remote edge.
 for(const entry of entries){
  const visited=new Set();
  const reachesStart=e=>{
   if(visited.has(e))return false;
   visited.add(e);
   return e.links.some(link=>link.id===entry.ref.id||reachesStart(selected.get(link.id)));
  };
  if(reachesStart(entry))entry.cyclic=true;
 }
 const heads=projectHandoffs(selection,entries,atoms);
 const priority=e=>{
  if(e.ref.id===selection.originalId)return -1;
  if(question==='handoff')return e.ref.id===focusId?0:e.handoff?1:2;
  if(focusId&&e.links.some(link=>link.id===focusId||link.survives?.includes(focusId)))return 0;
  if(e.ref.id===focusId)return 1;
  if(question==='learn'&&(e.facet==='example'||e.disputed))return 2;
  return 3;
 };
 entries.sort((a,b)=>priority(a)-priority(b)||(question==='explain'?a.revision-b.revision:b.revision-a.revision)||(a.ref.id<b.ref.id?-1:a.ref.id>b.ref.id?1:0));
 for(const entry of entries)entry.supersededBy.sort();
 return {selection,contextRevision,entries,...heads,guidance:guidance(question,entries,heads)};
}
