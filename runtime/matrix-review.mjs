import {canonical,fail} from './json.mjs';
import {matrixView,selectCells,revisitPaths} from './matrix.mjs';

// Hard prerequisites are sets. A change to context links alone cannot withdraw
// support. Compare recorded fields even when the two recorded gates agree.
const fields=['claim','axes','needs','phase','integration','lane','proof','join','accepted','reason','snapshot'];
const value=(c,k)=>k==='needs'?[...c.needs].sort():c[k]??null;
const changes=(c,before)=>!before?['added']:fields.filter(k=>canonical(value(c,k))!==canonical(value(before,k)));

function blocker(c,rows){
 if(c.complete)return;
 const path=[];
 while(!path.includes(c.id)){
  path.push(c.id);
  if(c.lane!=='active'||c.phase!=='qualified'||!c.accepted)return {path,reason:'local-gates'};
  c=rows.get([...c.blockedBy].sort()[0]);
 }
 return {path:[...path,c.id],reason:'cycle'};
}

export function matrixReview(snapshot,{against,...options}={}){
 const full=matrixView(snapshot),prior=against===undefined?undefined:matrixView(against);
 if(prior&&canonical(prior.target)!==canonical(full.target))
  fail('INVALID_ARGUMENT','Compare snapshots of the same system, context, and incident.');
 const relation=!prior?'uncompared':full.digest===prior.digest?'identical':
  full.parent===prior.digest?'direct-parent':'other-snapshot';
 const rows=new Map(full.cells.map(c=>[c.id,c])),originals=new Map(prior?.cells.map(c=>[c.id,c]));
 const proofs=new Set(prior?.cells.map(c=>c.proof).filter(Boolean)),deltas=new Map();
 if(prior)for(const c of full.cells){
  const before=originals.get(c.id),changed=changes(c,before);
  if(changed.length)deltas.set(c.id,changed);
 }
 const affected=revisitPaths(full.cells,deltas);
 const cells=selectCells(full,options).cells.map(c=>{
  const before=originals.get(c.id),changed=deltas.get(c.id)??[];
  const reuse=!c.proof?'absent':!prior?'uncompared':before?.proof===c.proof?'retained':proofs.has(c.proof)?'elsewhere':'new';
  const path=affected.get(c.id),blocked=blocker(c,rows);
  const question=path&&['retained','elsewhere'].includes(reuse)?
   'Which observation covers the changed obligation with this same evidence?':
   blocked?'Which prerequisite or local decision still needs independent support?':
   'Does the cited evidence show this exact claim on the intended receiver?';
  const {complete,adjacent,consumers,...record}=c;
  return {...record,recordedComplete:complete,changed,reuse,
   ...(before&&changed.length?{previous:{claim:before.claim,axes:before.axes,needs:before.needs,...(before.proof?{proof:before.proof}:{})}}:{}),
   ...(path?{recheck:{path,fields:deltas.get(path.at(-1))}}:{}),
   ...(blocked?{blocker:blocked}:{}),question};
 });
 return {kind:'moment.matrix-review/1',target:full.target,digest:full.digest,parent:full.parent,total:full.total,
  comparison:{relation,...(prior?{against:prior.digest}:{}),removed:[...originals.keys()].filter(k=>!rows.has(k)).sort()},
  support:'unassessed',activity:'unknown',cells};
}

const inert=s=>String(s).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,' ');
export function reviewText(review){
 const {comparison,cells}=review;
 const out=['Claim review · '+review.digest+' · '+cells.length+' of '+review.total+' selected',
  'Comparison · '+comparison.relation+(comparison.against?' · '+comparison.against:''),
  'Evidence support unassessed. Runtime activity unknown. Check the governing source and receiver.'];
 if(comparison.removed.length)out.push('Only in the comparison file · '+comparison.removed.join(', '));
 if(!cells.length)out.push('No recorded match. Coverage unknown.');
 for(const c of cells){
  out.push('',c.id+' · '+(c.recordedComplete?'Recorded gates satisfied':'Recorded gates open')+' · '+c.lane+' · '+c.phase,
   '    Claim · '+inert(c.claim),'    Evidence · '+(c.proof??'missing')+' · '+c.reuse,
   '    Integration · '+c.integration+(c.join?' · '+inert(c.join):''));
  if(c.reason)out.push('    Tracking · '+inert(c.reason));
  if(c.phase==='empty'&&c.integration==='verified')out.push('    This join is recorded on empty work. Check what actually ran.');
  if(c.accepted)out.push('    Acceptance · '+inert(c.accepted));
  if(c.previous&&c.changed.includes('claim'))out.push('    Compared claim · '+inert(c.previous.claim));
  if(c.recheck)out.push('    Review · '+c.recheck.path.join(' → ')+' · '+c.recheck.fields.join(', '));
  if(c.blocker)out.push('    Blocked · '+c.blocker.path.join(' → ')+' · '+c.blocker.reason);
  out.push('    '+c.question);
 }
 return out.join('\n');
}
