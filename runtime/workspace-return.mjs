import {digest,fail} from './json.mjs';
import {selectionCurrent} from './semantic-core.mjs';
import {recordPin,same,scope,supported,validRecord} from './evidence-records.mjs';

const refresh=()=>fail('REVISION_CONFLICT','Selected work, reader or checkout changed. Attach again and read the current decision.','refresh');

export function compactReturn(incident,row){
 if(row?.record.value.kind!=='atom'||!Object.hasOwn(row.record.value.value??{},'returnPoint'))return;
 const point=row.record.value.value.returnPoint,source=recordPin(row.record);
 if(typeof point?.kind!=='string'||!point.kind.startsWith('moment.return/'))return;
 if(!validRecord('return',point))return {source,state:'invalid'};
 const {ref,revision,digest}=incident;
 if(!same(point.target,{systemId:ref.systemId,contextId:ref.contextId,incidentId:ref.id})||
    point.incidentRevision!==revision||point.incidentDigest!==digest||source.revision>revision)
  return {source,state:'changed'};
 if([point.previous,...point.sources].some(p=>p&&(p.id===source.id||p.revision>source.revision)))return {source,state:'invalid'};
 if(!supported(row,incident))return {source,state:'disputed'};
 return {source,state:'recorded',point};
}

// Recompute from authenticated reads. The digest is an optimistic comparison
// over a named interval. It carries no authority, reservation or cached body.
export async function selectRead(domain,description,attachment,context,incident,select){
 if(!incident)fail('INVALID_ARGUMENT','Select a current incident for a guarded read.');
 const {projectId}=attachment,work={...scope(attachment),...(projectId?{projectId}:{})};
 const check=async()=>{
  if(!select.checkout)return null;
  if(!projectId)fail('INVALID_ARGUMENT','Attach the registered receiving project before requesting a checkout.');
  const {contextId,location}=select.checkout;
  const status=await domain('managed.status',{contextId,sections:[],work,checkoutLocation:location,maximumBytes:65536});
  if(!status.checkout)fail('CAPABILITY_UNAVAILABLE','No native checkout observation is available.');
  return status.checkout;
 };
 const checkout=await check(),decision=recordPin(incident);
 const stamp=digest({attachment,instance:description.instanceId,revision:context.revision,decision,checkout});
 if(select.expected&&select.expected!==stamp)refresh();
 return {
  selection:{digest:stamp,contextRevision:context.revision,incident:decision,...(checkout?{checkout}:{})},
  async recheck(){
   const after=await check();
   const current=await domain('incident.get',{contextId:work.contextId,incidentId:work.incidentId});
   return {after,current};
  },
  finish({after,current},latest,actor){
   if(!selectionCurrent(
    actor.systemId===attachment.systemId&&actor.instanceId===description.instanceId&&actor.catalog?.digest===attachment.catalog.digest,
    actor.principalId===attachment.principalId&&same(actor.grants?.[work.contextId]??null,attachment.grant??null),
    latest.id===context.id&&latest.revision===context.revision,
    same(recordPin(current),decision)&&same(current.ref,incident.ref),same(after,checkout)))refresh();
  }
 };
}
