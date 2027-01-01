import {validateBoundary,validateSurface} from './bindings.mjs';
import {fail} from './json.mjs';
import {same,scope} from './evidence-records.mjs';
import {matrixView} from './matrix.mjs';

const requireMatch=test=>{if(!test)fail('INVALID_ARGUMENT','Use the assessment of this exact matrix and receiver. Check its scope, claims and omissions.');};

// Local conversion is deliberately one way. Reuse the unchanged original for
// an older reader. Never reconstruct its proof, integration or owner decisions.
export function projectMatrix(snapshot,assessment){
 const view=matrixView(snapshot),rows=new Map(),outsideV1=[];
 if(assessment!==undefined){
  validateBoundary('matrix.assess','output',assessment);
  requireMatch(assessment.matrixDigest===view.digest&&same(scope(assessment.target),view.target));
  const ids=[...assessment.rows.map(r=>r.cell),...assessment.omitted,...assessment.unexamined];
  requireMatch(ids.length===view.total&&new Set(ids).size===ids.length&&view.cells.every(c=>ids.includes(c.id)));
  for(const row of assessment.rows)rows.set(row.cell,row);
  outsideV1.push('Receiver, candidate and selection pins','Measurement, rule changes and evidence scope',
   'Readiness review and counterexample','Runtime observations','Omissions and unexamined claims');
 }
 const cells=view.cells.map(({id,phase,complete,claim,lane})=>{
  const row=rows.get(id),readiness=row?.readiness??'unknown';
  if(row){
   requireMatch(row.recordedPhase===phase&&row.recordedComplete===complete&&row.claim===claim);
   if(readiness==='qualifiable')requireMatch(row.review?.verdict==='ready'&&['implemented','qualified'].includes(phase)&&lane==='active');
   for(const r of row.runtimes){
    if(r.reported==='unknown')requireMatch(!r.source&&!r.observedAt);
    else requireMatch(r.source&&r.observedAt&&Date.parse(r.observedAt)<=Date.parse(r.source.recordedAt)&&phase!=='empty'&&lane==='active');
   }
  }
  return {id,recordedPhase:phase,stage:phase==='empty'?'unstarted':phase==='implemented'&&readiness==='qualifiable'?'qualifiable':phase,
   readiness,comparison:!assessment?'absent':row?'included':assessment.omitted.includes(id)?'omitted':'unexamined',
   ...(row?{applicability:row.applicability}:{}),...(row?.observation?{outcome:row.observation.outcome}:{}),
   ...(row?.recheckPath?{recheckPath:row.recheckPath}:{}),
   runtimes:(row?.runtimes??[]).map(({name,reported,observedAt,source})=>({
    name,reported,...(source?{observedAt,observation:source.pin}:{})
   }))};
 });
 const result={kind:'moment.projection/1',matrixDigest:view.digest,
  ...(assessment?{receiver:assessment.receiver,candidate:assessment.candidate,artifact:assessment.artifact,
   selection:assessment.selection.digest}:{}),cells,outsideV1,acceptance:'unassessed'};
 validateSurface('MatrixProjection',result);
 return result;
}
