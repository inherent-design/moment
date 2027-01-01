import Ajv from 'ajv/dist/2020.js';
import {supportChanged} from './work-support.mjs';
import {catalog} from './bindings.mjs';
import {canonical,digest,fail} from './json.mjs';

// The same closed document drives the graph reader and offline editor. Runtime
// identity, chronology, membership, support and semantic adequacy need other checks.
const surfaces={return:'ReturnPoint',candidate:'EvidenceCandidate',observation:'EvidenceObservation',exercise:'ExerciseReview',activity:'RuntimeActivity'};
const descriptions={
 kind:'Exact record version. Keep this document separate from a v1 matrix.',
 target:'Owner of the claim. All record pins resolve within this system and context.',
 systemId:'System that issued this selection.', contextId:'Context in the selected system.', incidentId:'Incident that owns the decision.',
 incidentRevision:'Revision at which this incident selected the return record.',
 incidentDigest:'Digest of the selected incident value, including its ordered continuation.',
 decision:'Current direction and its scope.',holds:'Independent duties or restrictions that survive this change. Use an empty list only after checking.',
 next:'Recorded next check. This text grants no permission.',previous:'Exact predecessor, or null for the first recorded decision.',
 sources:'Selected original records, including candidate records available for comparison.',
 id:'Local graph record ID.',digest:'Stored graph digest including the record identity and schema.',revision:'Revision of this immutable record.',
 matrix:'Exact graph record of the matrix at the time of the observation or decision.',
 artifact:'Digest of the exact build, configuration bundle or input being exercised.',
 inputs:'Effective observations. Keep unknown facts absent and list their required names in dimensions.',
 name:'Stable name within this comparison.',value:'Digest of the observed value.',meaning:'Digest of its units, interpretation and representation.',
 uses:'One comparison per cell and receiving reader. Missing cells have no inferred coverage.',
 cell:'Cell in the selected matrix.',receiver:'Consumer whose behavior is under review.',
 dimensions:'All observation inputs required for reuse at this reader. The owner must check completeness.',
 recipe:'Digest of the measurement procedure, including reader semantics.',criterion:'Digest of the decision rule applied to the measurements.',
 check:'Smallest receiving exercise that could distinguish this claim from a plausible partial result.',
 observation:'Pinned earlier measurement, including adverse results.',review:'Pinned readiness review of the selected exercise.',
 runtimes:'Separate destinations. Listing a destination does not establish activity.',
 activity:'Pinned observation of this exact runtime.',runtime:'Destination observed independently of quality and acceptance.',
 evidence:'Artifact digest included in a current assertion on this record.',
 outcome:'Outcome observed under the earlier decision rule.',measured:'Recorded behavior or measurement, including its scope.',
 limits:'Material omissions or conditions on transfer.',expected:'Observable behavior that would support the claim.',
 counterexample:'A distinguishable partial result that must fail the receiving check.',verdict:'Review of readiness for the exercise. This grants no acceptance.',
 state:'Activity at observation time. This is not a live probe.',observedAt:'UTC instant when the receiver observed this deployment.'
};
export function projectionSchema(){
 const doc=structuredClone(catalog.surfaceSchemas.MatrixProjection);
 doc.$schema='https://json-schema.org/draft/2020-12/schema';
 doc.title='Moment matrix projection v1';
 doc.description='Offline display from an exact v1 snapshot. Keep the source and any assessment. This projection cannot authorize an action.';
 const fields={
  kind:'Exact display format.',matrixDigest:'Canonical v1 snapshot digest.',receiver:descriptions.receiver,
  candidate:'Recorded candidate pin in the supplied assessment.',cells:'All source cells, including omitted and unexamined comparisons.',
  recordedPhase:'Unmodified v1 phase.',stage:'Recorded stage with a separate readiness review. Check applicability before reusing any result.',
  selection:'Selection digest at comparison time. Repeat the guarded read before relying on this result.',
  applicability:'Local comparison of the declared inputs. A matching observation may have failed.',
  recheckPath:'Follow this path to the claim requiring review, even if the local observation matches.',
  observation:'Exact pin of the runtime observation. Check the assessment for its provenance.',
  readiness:'Review of the exercise, separate from passing it.',comparison:'Whether this row was present in the supplied assessment.',
  outsideV1:'Information that a strict v1 snapshot cannot carry. Keep the separate evidence.',
  acceptance:'No new owner decision is established.',reported:'Activity as reported at the observation time. Consult the assessment for the receipt.',
  id:'Source identifier.',name:'Receiving runtime.',runtimes:'Reported destinations. An empty list means unknown.',
 };
 for(const def of [doc,...Object.values(doc.$defs??{})])
  for(const [name,field] of Object.entries(def.properties??{}))field.description=fields[name]??descriptions[name];
 doc.$comment='Projection v1. Document excluding this comment '+digest(doc)+'.';
 return doc;
}
const cache=new Map(),ajv=new Ajv({strict:true,ownProperties:true});
const keys=['cell','name','receiver','runtime'];
const concise=['decision','next','check','measured','limits','expected','counterexample'];
const keyPattern='^[a-z][a-z0-9-]{0,47}$';
const prose={type:'string',minLength:1,maxLength:512,pattern:'^(?!.*[\\x00-\\x1f\\x7f-\\x9f\\u2028\\u2029])(?=.*\\S).+$'};
const max={holds:4,sources:8,inputs:32,dimensions:12,uses:16,runtimes:4};

function compiled(family){
 if(!Object.hasOwn(surfaces,family))fail('INVALID_ARGUMENT','Select return, candidate, observation, exercise, or activity.');
 if(cache.has(family))return cache.get(family);
 const doc=structuredClone(catalog.surfaceSchemas[surfaces[family]]);
 doc.$schema='https://json-schema.org/draft/2020-12/schema';
 doc.title='Moment '+family+' v1';
 doc.description='Read with the owning incident and exact authorized source records. Use an external filename association.';
 for(const node of [doc,...Object.values(doc.$defs??{})]){
  for(const [name,field] of Object.entries(node.properties??{})){
   if(!Object.hasOwn(descriptions,name))throw Error('Undocumented evidence field '+name);
   field.description=descriptions[name];
   if(keys.includes(name))Object.assign(field,{type:'string',pattern:keyPattern});
   if(concise.includes(name))Object.assign(field,prose);
   if(['systemId','contextId','incidentId','id'].includes(name))
    Object.assign(field,{type:'string',pattern:'^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$'});
   if(Object.hasOwn(max,name)){
    const array=doc.$defs[field.$ref.slice(8)];
    array.maxItems=max[name];
    if(['dimensions','uses'].includes(name))array.minItems=1;
    if(name==='holds')array.items=prose;
    if(name==='dimensions')array.items={type:'string',pattern:keyPattern};
    array.uniqueItems=true;
   }
  }
 }
 doc.$comment='Record v1. Document excluding this comment '+digest(doc)+'.';
 const result={doc,valid:ajv.compile(doc)};
 cache.set(family,result);
 return result;
}
export const recordSchema=family=>structuredClone(compiled(family).doc);
const unique=(rows,key)=>new Set(rows.map(key)).size===rows.length;
export function validRecord(family,value){
 if(!compiled(family).valid(value)||Buffer.byteLength(canonical(value))>32768)return false;
 if(family==='return')return unique(value.sources,x=>x.id)&&value.sources.every(x=>x.id!==value.previous?.id);
 if(value.inputs&&!unique(value.inputs,x=>x.name))return false;
 if(family==='candidate')return unique(value.uses,x=>x.cell+'/'+x.receiver)&&value.uses.every(x=>unique(x.runtimes,r=>r.name));
 if(family==='activity'){
  const t=Date.parse(value.observedAt);
  const normalized=value.observedAt.replace(/(?:\.(\d{1,3}))?Z$/,(_match,ms='')=>'.'+ms.padEnd(3,'0')+'Z');
  return Number.isFinite(t)&&new Date(t).toISOString()===normalized;
 }
 return true;
}

// A later assertion cannot retroactively supply the support for an earlier
// decision. When a receipt is required the assertion must name that receipt.
export function supported(row,at,evidence){
 return !supportChanged(at,row.support)&&row.support.some(s=>s.status==='asserted'&&
  s.assertion.revision<=at.revision&&(!evidence||s.assertion.value.evidence.artifactDigests.includes(evidence)));
}
export const recordPin=({ref,revision,digest})=>({id:ref.id,revision,digest});
export const same=(a,b)=>canonical(a)===canonical(b);
export const scope=({systemId,contextId,incidentId})=>({systemId,contextId,incidentId});
export const samePin=(pin,record)=>same(pin,recordPin(record));
