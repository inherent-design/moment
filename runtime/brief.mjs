import {canonical,fail,resultError} from './json.mjs';
import {briefAction} from './semantic-core.mjs';
import {inContinuation,isWorkHead} from './workspace-timeline.mjs';

const bytes=s=>Buffer.byteLength(s,'utf8'),same=(a,b)=>canonical(a)===canonical(b);
const inert=s=>s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,' ');
const pin=({ref,revision,digest})=>({id:ref.id,revision,digest});
const identify=p=>p.id+' r'+p.revision+' '+p.digest;
const refresh=()=>fail('REVISION_CONFLICT','Selection changed during the read. Refresh the checkout and incident.','refresh');
const local=(r,t)=>r.systemId===t.systemId&&r.contextId===t.contextId;

function checkPacket(packet,attached,first){
 const {attachment,incident,context,catalog}=packet;
 if(!same(attachment,attached)||!same(catalog,attached.catalog)||context.id!==attached.contextId||
    !incident||!local(incident.ref,attached)||incident.ref.id!==attached.incidentId||
    incident.revision>context.revision||incident.value.continuation.some(r=>!local(r,attached)))refresh();
 if(first&&(context.revision!==first.context.revision||!same(incident,first.incident)))refresh();
}

// Errors, including a lost grant on the final read, discard all earlier bodies.
// Never ask for managed.status, a broader credential, or another incident.
export async function readBrief(managed,{systemId,contextId,incidentId},checkout,refId){
 try{
  const attach=await managed.call('workspace.attach',{contextId,incidentId,location:checkout});
  if(!attach.ok)return attach;
  const a=attach.value.attachment;
  if(attach.value.kind!=='attached'||!a?.projectId)
   fail('INVALID_ARGUMENT','Choose one registered checkout with workspace.attach, then repeat the brief.');
  if(a.systemId!==systemId||a.contextId!==contextId||a.incidentId!==incidentId||!a.principalId||!a.catalog)refresh();
  const target={systemId,contextId,incidentId,projectId:a.projectId};
  const read=more=>managed.call('workspace.read',{target,includeMessages:false,maximumBytes:16384,limit:32,...more});
  const first=await read({});
  if(!first.ok)return first;
  const packet=first.value;
  checkPacket(packet,a);
  const refs=packet.incident.value.continuation;
  const explicit=refs.find(r=>r.id===refId);
  if(refId&&!explicit)fail('NOT_FOUND','Reference is outside this incident’s current continuation. Inspect its history separately.');
  let selected=packet;
  if(explicit){
   const detail=await read({detailRefs:[explicit]});
   if(!detail.ok)return detail;
   checkPacket(detail.value,a,packet);
   selected=detail.value;
  }
  const revision=packet.context.revision;
  // With no references the ordinary reader can return context neighbors.
  // For an oversized selection use a bounded index and preserve the gap.
  const selection={question:'resume',expectedRevision:revision};
  const indexRefs=explicit?[explicit,...refs.filter(r=>r.id!==refId)]:refs;
  const fence=await read(refs.length?{timeline:{...selection},detailRefs:indexRefs.slice(0,32)}:{});
  if(!fence.ok)return fence;
  checkPacket(fence.value,a,packet);
  const timeline=fence.value.timeline;
  if(refs.length&&(!timeline||!same(timeline.selection,selection)||timeline.contextRevision!==revision))refresh();
  return {ok:true,value:briefView(target,selected,fence.value,explicit)};
 }catch(error){return resultError(error);}
}

function briefView(scope,packet,index,explicit){
 const {incident,context}=packet,refs=incident.value.continuation,ids=refs.map(r=>r.id);
 const controls=packet.controls??[];
 const originals=[...controls,...packet.records.map(x=>x.record),...(packet.referencedIncidents??[])];
 const heads=controls.filter(x=>ids.includes(x.ref.id)&&isWorkHead(x.value));
 const selected=explicit?originals.find(x=>x.ref.id===explicit.id):heads.length===1?heads[0]:undefined;
 const head=selected&&heads.includes(selected)?selected:undefined;
 if(head&&(!inContinuation(head,incident)||head.value.work.projectId&&head.value.work.projectId!==scope.projectId))refresh();
 const entries=index.timeline?.entries??[];
 // An omitted entry leaves a gap. A replacement outside the selection is a
 // different observation and must invalidate even the earlier quotation.
 if(refs.length){
  const selectedRef=r=>local(r,scope)&&ids.includes(r.id);
  for(const rows of [originals,entries]){
   if(rows.some(row=>!selectedRef(row.ref))||new Set(rows.map(x=>x.ref.id)).size!==rows.length)refresh();
  }
  if([...packet.omittedRefs,...index.omittedRefs].some(r=>!selectedRef(r)))refresh();
 }
 const omissions=new Set([...packet.omittedRefs,...index.omittedRefs].map(r=>r.id));
 for(const ref of refs){
  const record=originals.find(x=>x.ref.id===ref.id),entry=entries.find(x=>x.ref.id===ref.id);
  if(!record||!entry)omissions.add(ref.id);
  if(record&&entry&&!same(pin(record),pin(entry)))refresh();
 }
 const missing=ids.filter(id=>omissions.has(id)).length;
 const coverage={state:!ids.length?'unknown':missing?'partial':'covered',omitted:missing};
 const kind=head?'work-head':controls.includes(selected)?'control':selected?.value.kind??'incident';
 const selection={kind:head?'head':explicit?'record':ids.length?'choices':'empty',
  ...(explicit?{requested:explicit.id}:{}),...(selected?{source:{...pin(selected),kind}}:{}),ids:ids.slice(0,8),total:ids.length};
 const status=incident.value.status;
 const display={purpose:inert(incident.value.purpose),shortened:false};
 const pending=head?head.value.pendingOperations.length:null;
 const notes=[];
 const current=packet.returnPoint;
 if(current&&(!explicit||explicit.id===current.source.id)){
  const source=entries.find(e=>e.ref.id===current.source.id);
  if(source&&!same(pin(source),current.source))refresh();
  if(current.state==='recorded'&&source&&!source.disputed){
   const {decision,holds}=current.point;
   display.quote=inert([decision,...holds.map(h=>'Still applies · '+h)].join(' / '));
   notes.push('Use show --select for the complete decision, duties and original references.');
  }else notes.push('Confirm the decision and its sources with show --select.');
 }
 if(missing)notes.push('Some references lack a body or index entry.');
 if(!ids.length)notes.push('No continuation is selected.');
 if(heads.length>1)notes.push('Several work heads are selected.');
 if(entries.some(e=>e.disputed && e.facet==='work-head'))notes.push('The recorded action is disputed. Check the work head’s sources for a change or withdrawal.');
 else if(entries.some(e=>e.disputed||e.supersededBy.length))notes.push('Compare conflicting or superseding records.');
 if(head){
  const h=head.value;
  const aligned=head.revision===incident.revision&&status===h.state&&status==='open'&&h.work.projectId===scope.projectId;
  const covered=coverage.state==='covered'&&h.required.every(x=>x.availability==='present');
  const settled=pending===0&&!h.provisional.length&&!h.findings.some(x=>x.status==='unresolved');
  const unique=heads.length===1&&refs.every(r=>r.id===head.ref.id||controls.some(x=>x.ref.id===r.id&&
   x.revision===head.revision&&x.value.previousIncident?.ref.id===scope.incidentId&&
   x.value.previousIncidentDigest===x.value.previousIncident.digest));
  if(head.revision!==incident.revision)notes.push('Incident and head were recorded at different revisions. Compare the current decision.');
  if(h.state!==status||status!=='open')notes.push('Check the recorded state before continuing.');
  if(!h.work.projectId)notes.push('No project recorded on this head.');
  if(!covered&&!missing)notes.push('Required evidence is unavailable or historical.');
  if(!settled)notes.push('Resolve pending operations or provisional findings before acting.');
  if(!unique&&heads.length===1)notes.push('Inspect the other records before choosing a direction.');
  if(briefAction(inContinuation(head,incident),aligned,covered,settled,unique)&&!notes.length&&h.nextAction)
   display.recordedAction=inert(h.nextAction);
  display.quote=inert(h.summary);
 }else if(selected?.value.kind==='atom'&&typeof selected.value.value==='string')display.quote=inert(selected.value.value);
 const inspect=selection.kind==='choices'?'Repeat --brief --ref ID for one current original. Use show --json for the full reference list.':
  !ids.length?'Check the incident purpose and criteria with show --json.':
  'Inspect the original with workspace.read and detailRefs. Verify the checkout, evidence, and permission before acting.';
 const brief={kind:'moment.brief/1',scope,asOf:context.revision,incident:{...pin(incident),status},selection,coverage,display,pending,notes,inspect};
 return fit(brief);
}

// Budget both renderings from one value. Never abbreviate an action. Reserve
// identity, omissions, pending work and recovery before any retrieved prose.
function fit(b){
 const fits=()=>bytes(JSON.stringify(b)+'\n')<=2048&&bytes(briefText(b)+'\n')<=2048;
 if(fits())return b;
 b.display.shortened=true;
 delete b.display.recordedAction;
 const raw=b.display.quote;
 delete b.display.quote;
 const shorten=key=>{
  const points=Array.from(b.display[key]);
  let lo=0,hi=points.length;
  do{
   const mid=Math.ceil((lo+hi)/2);
   b.display[key]=points.slice(0,mid).join('')+'…';
   if(fits())lo=mid;else hi=mid-1;
  }while(lo<hi);
  b.display[key]=points.slice(0,lo).join('')+'…';
 };
 while(b.selection.ids.length>1&&!fits())b.selection.ids.pop();
 if(!fits())shorten('purpose');
 else if(raw){b.display.quote=raw;if(!fits())shorten('quote');}
 if(!fits())fail('LIMIT_EXCEEDED','Brief metadata exceeds 2048 bytes. Inspect the selection with show --json.');
 return b;
}

export function briefText(b){
 const {scope,incident,selection,display,coverage}=b;
 const lines=[incident.status+' · context r'+b.asOf,'    Purpose · '+display.purpose,
  'Continuation · '+selection.kind+' · '+coverage.state+' · '+coverage.omitted+' omitted',
  'Pending operations · '+(b.pending??'unknown'),...b.notes];
 if(display.shortened)lines.push('Shortened for display. Inspect the original.');
 lines.push(display.recordedAction?'    Recorded next action · '+display.recordedAction:'No action inferred.',b.inspect);
 if(display.quote)lines.push('    Recorded text · '+display.quote);
 lines.push('Project '+scope.projectId+' · system '+scope.systemId,'Context '+scope.contextId,
  'Incident '+identify(incident));
 if(selection.source)lines.push('Source '+selection.source.kind+' · '+identify(selection.source));
 else if(selection.requested)lines.push('Requested '+selection.requested);
 if(selection.ids.length)lines.push('References · '+selection.ids.join(', ')+
  (selection.ids.length<selection.total?' · '+(selection.total-selection.ids.length)+' more':''));
 return lines.join('\n');
}
