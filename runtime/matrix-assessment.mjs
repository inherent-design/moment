import {canonical,fail,failReadBudget} from './json.mjs';
import {challengeResult,compositionFresh,exerciseReady,observationUse,runtimeReport} from './semantic-core.mjs';
import {matrixView,revisitPaths} from './matrix.mjs';
import {recordPin,same,samePin,scope,supported,validRecord} from './evidence-records.mjs';

const check=(condition,message)=>{if(!condition)fail('INVALID_ARGUMENT',message);};
const bytes=value=>Buffer.byteLength(canonical(value));
const version=x=>({key:x.name,revision:x.meaning+'/'+x.value});
const index=inputs=>new Map(inputs.map(x=>[x.name,x]));
const present=xs=>xs.filter(Boolean);
const normalized=s=>s.normalize('NFKC').replace(/\p{Cf}/gu,'').trim().replace(/\s+/gu,' ').toLowerCase();
// Reject empty and conventional placeholder labels. A reviewer must still
// establish whether the two described behaviors actually differ.
function identifies(s){
 const words=normalized(s).replace(/[^\p{L}\p{N}]/gu,'');
 return !['','na','none','tbd','todo','unknown','placeholder'].includes(words);
}
const claim=c=>({claim:c.claim,axes:c.axes,needs:[...c.needs].sort()});

function attribution(record){
 const {recordedBy,recordedAt,value}=record;
 return {pin:recordPin(record),recordedBy,recordedAt,evidence:value.value.evidence};
}

function comparison(use,inputs,prior){
 const before=index(prior?.inputs??[]),after=index(inputs),missing=[],differences=[];
 // Losing a required name from the newer contract is a coverage question.
 // Extra project inputs outside both declarations do not affect this claim.
 const dimensions=new Set(use.dimensions);
 const pairs=[...new Set([...dimensions,...before.keys()])].sort().map(name=>{
  const old=before.get(name),current=after.get(name);
  if(!dimensions.has(name))missing.push('declaration/'+name);
  if(!current)missing.push('current/'+name);
  if(!old)missing.push('prior/'+name);
  if(old&&current)for(const key of ['value','meaning'])if(old[key]!==current[key])differences.push(key+'/'+name);
  return {name,...(old?{prior:old}:{}),...(current?{current}:{})};
 });
 const equal=compositionFresh(present(pairs.map(p=>p.prior)).map(version),inputs.map(version));
 return {pairs,missing,differences,equal};
}

async function compareUse(at,candidate,cell,use,lookup,previousCell,purpose){
 const {artifact,matrix,inputs}=candidate;
 const {receiver,recipe,criterion}=use;
 const bound=v=>v.cell===cell.id&&v.receiver===receiver&&same(v.target,candidate.target);
 async function read(pin,family){
  if(!pin)return;
  const row=await lookup(pin.id),record=row.record,v=record.value.value;
  if(!samePin(pin,record)||record.revision>=at.revision||!validRecord(family,v)||!bound(v)||
     !supported(row,at,v.evidence))return;
  return {value:v,source:attribution(record)};
 }
 const observation=await read(use.observation,'observation'),prior=observation?.value;
 const {pairs,missing,differences,equal}=comparison(use,inputs,prior);
 const before=prior&&await previousCell(prior.matrix,cell.id,observation.source.pin.revision);
 const trusted=!use.observation||!!before;
 if(!prior)missing.push(use.observation?'disputed-observation':'observation');
 if(prior&&!before)missing.push('prior-claim');
 if(prior&&prior.recipe!==recipe)differences.push('recipe');
 if(prior&&prior.criterion!==criterion)differences.push('criterion');
 const sameClaim=!!before&&same(claim(before),claim(cell));
 if(before&&!sameClaim)differences.push('claim');
 const applicability=observationUse(trusted,missing.length===0,equal,prior?.recipe===recipe,sameClaim&&prior?.criterion===criterion);
 const row={cell:cell.id,claim:cell.claim,recordedPhase:cell.phase,recordedComplete:cell.complete,applicability,inputs:pairs,
  differences,missing,recipe,criterion,check:use.check,readiness:'unknown',runtimes:[]};
 if(prior&&before)row.observation={...observation.source,artifact:prior.artifact,outcome:prior.outcome,
  measured:prior.measured,limits:prior.limits,recipe:prior.recipe,criterion:prior.criterion,matrix:prior.matrix};

 // A dependency supplies the local comparison only. A narrower page must not
 // assume access to the other cell’s reviews or runtime reports.
 if(purpose==='prerequisite')return row;
 const exercise=await read(use.review,'exercise'),r=exercise?.value;
 if(use.review){
  const active=cell.lane==='active'&&['implemented','qualified'].includes(cell.phase);
  const exact=!!r&&same(r.matrix,matrix)&&r.artifact===artifact&&r.check===use.check&&r.recipe===recipe&&r.criterion===criterion;
  const coverage=!!r&&r.inputs.length===use.dimensions.length&&use.dimensions.every(name=>r.inputs.some(i=>i.name===name))&&
    compositionFresh(r.inputs.map(version),inputs.map(version));
  const distinct=!!r&&[r.expected,r.counterexample,r.check].every(identifies)&&
    new Set([r.expected,r.counterexample,r.check].map(normalized)).size===3;
  row.readiness=exerciseReady(active,exact,coverage,distinct,r?.verdict==='ready')?'qualifiable':'held';
  if(purpose==='assessment'&&(!active||!exact||!coverage||!distinct))
   missing.push(!active?'active-implementation':!r?'review':!exact?'review-basis':!coverage?'review-inputs':'counterexample');
  if(r)row.review={...exercise.source,verdict:r.verdict,expected:r.expected,counterexample:r.counterexample,limits:r.limits};
 }
 // A receiving challenge compares observations. It cannot inherit a
 // counterexample from a different basis or borrow a runtime approval.
 if(purpose==='challenge')return row;
 for(const {name,activity} of use.runtimes){
  const report=await read(activity,'activity'),v=report?.value;
  const observed=!!report&&Date.parse(v.observedAt)<=Date.parse(report.source.recordedAt);
  const reported=runtimeReport(cell.phase!=='empty'&&cell.lane==='active',observed,v?.artifact===artifact,v?.runtime===name,v?.state==='active');
  row.runtimes.push({name,reported,...(reported==='unknown'?{}:{source:report.source,observedAt:v.observedAt})});
  if(reported==='unknown')missing.push('runtime/'+name);
 }
 return row;
}

// A receiver may supply a later counterexample that neither declaration knew
// about. Pin membership is checked by the caller before either lookup.
async function challenge(input,selection,current,lookup,at,candidate,cell,use,row,recheckPath){
 const item=await lookup(input.witness.id),record=item.record,v=record.value.value;
 check(samePin(input.witness,record)&&validRecord('observation',v)&&
  at.revision<record.revision&&record.revision<current.source.revision&&
  same(v.target,candidate.target)&&same(v.matrix,candidate.matrix)&&
  v.cell===cell.id&&v.receiver===input.receiver&&v.artifact===candidate.artifact,
  'Choose a later observation of the same matrix, cell, receiver and artifact before the current decision.');
 if(!supported(item,current.source,v.evidence))
  fail('REVISION_CONFLICT','Receiving evidence is missing or disputed. Check the selected receipt.','refresh');
 const observed=index(v.inputs),inputs=index(candidate.inputs),declared=new Set(use?.dimensions);
 const undeclared=[...observed.keys()].filter(name=>!declared.has(name)).sort();
 const missing=[],differences=[];
 if(!use)missing.push('receiver');
 else{
  if(v.recipe!==use.recipe||v.criterion!==use.criterion)
   fail('INVALID_ARGUMENT','Compare results under the same recipe and criterion. Review a changed rule with matrix.assess.');
  for(const name of declared)if(!observed.has(name))missing.push('witness/'+name);
  missing.push(...row.missing);
  differences.push(...row.differences.map(key=>'prior/'+key));
 }
 for(const [name,value] of observed){
  const cover=inputs.get(name);
  if(!cover){if(!declared.has(name))missing.push('current/'+name);continue;}
  for(const key of ['meaning','value'])if(cover[key]!==value[key])differences.push('witness/'+key+'/'+name);
 }
 const old=row?.observation;
 if(!v.inputs.length)missing.push('witness-inputs');
 if(old?.evidence===v.evidence)fail('INVALID_ARGUMENT','Select a separate receipt for the receiving check.');
 if(old?.outcome==='inconclusive'||v.outcome==='inconclusive')missing.push('decisive-outcome');
 if(recheckPath)missing.push('prerequisite');
 const covered=missing.length===0&&row?.applicability==='matches';
 const agrees=!!old&&old.outcome===v.outcome;
 const state=challengeResult(!!use,undeclared.length>0,differences.length>0,covered,agrees);
 if(old&&!agrees)differences.push('outcome');
 const result={kind:'moment.challenge/1',target:input.target,selection,source:current.source,
  matrix:candidate.matrix,candidate:input.candidate,artifact:v.artifact,cell:cell.id,receiver:v.receiver,
  state,declared:!!use,claim:cell.claim,witness:{...attribution(record),outcome:v.outcome,measured:v.measured,limits:v.limits},
  ...(old?{observation:{pin:old.pin,evidence:old.evidence,recordedAt:old.recordedAt,recordedBy:old.recordedBy,outcome:old.outcome}}:{}),
  undeclared,missing,differences,...(recheckPath?{recheckPath}:{}),
  check:use?.check??'Reproduce the observation on this artifact and verify that this receiver consumes the named inputs.',
  ...(row?.readiness==='qualifiable'?{counterexample:row.review.counterexample}:{}),holds:current.point.holds,
  acceptance:'unassessed',limits:'Advisory comparison of selected receipts. Verify independence, disputed inputs and actual receiver behavior. Agreement includes failures. No decision or permission changed.'};
 const requiredBytes=bytes(result),maximumBytes=input.maximumBytes??16384;
 if(requiredBytes>maximumBytes)failReadBudget('Repeat this challenge with a larger maximumBytes and the same selection.',
  {operation:'matrix.challenge',maximumBytes,requiredBytes,maximumAllowedBytes:65536});
 return result;
}

// Only the authorized resolver may supply bodies. Follow a bounded list of
// local pins, never a path, ambient latest record, remote graph or new grant.
export async function assessMatrix(input,selection,current,lookup){
 const {target,receiver,cell,maximumBytes=16384}=input;
 const local=scope(target),row=await lookup(input.candidate.id),at=row.record,candidate=at.value.value;
 check(samePin(input.candidate,at)&&at.revision<=current.source.revision&&validRecord('candidate',candidate)&&same(candidate.target,local),
  'Select the exact candidate from this incident and verify its record format.');
 if(!supported(row,current.source))fail('REVISION_CONFLICT','Candidate support is missing or disputed. Review the owner’s current selection.','refresh');
 const matrices=new Map();
 async function load(pin,through){
  if(pin.revision>=through)return;
  if(matrices.has(pin.id)){
   const saved=matrices.get(pin.id);
   return same(pin,saved.pin)?saved.view:undefined;
  }
  const item=await lookup(pin.id),snapshot=item.record.value.value;
  if(!samePin(pin,item.record)||snapshot?.kind!=='moment.matrix/1'||!same(snapshot.target??null,local)||!supported(item,at))return;
  const view=matrixView(snapshot);matrices.set(pin.id,{view,pin});return view;
 }
 const view=await load(candidate.matrix,at.revision);
 if(!view)fail('REVISION_CONFLICT','Current matrix identity, scope or support changed. Check its pinned original.','refresh');
 const cells=new Map(view.cells.map(c=>[c.id,c]));
 check(candidate.uses.every(u=>cells.has(u.cell)),'Every declared use must name a cell in this matrix.');
 const uses=candidate.uses.filter(u=>u.receiver===receiver);
 if(input.witness&&!cells.has(cell))fail('NOT_FOUND','Choose one current matrix cell.');
 if(input.witness&&!uses.some(u=>u.cell===cell))return challenge(input,selection,current,lookup,at,candidate,cells.get(cell));
 if(!uses.length||cell&&!uses.some(u=>u.cell===cell))fail('NOT_FOUND','No comparison selected for this cell and receiver.');
 const previousCell=async(pin,id,through)=>(await load(pin,through))?.cells.find(c=>c.id===id);
 const rows=[],declared=uses.map(u=>u.cell);
 // Walk only the selected hard dependency closure. Iteration over the growing
 // set terminates even for cycles. A related cell is never a prerequisite.
 const needed=new Set(cell?[cell]:declared);
 for(const id of needed)for(const required of cells.get(id).needs)needed.add(required);
 for(const u of uses)if(needed.has(u.cell)){
  const purpose=cell&&u.cell!==cell?'prerequisite':input.witness?'challenge':'assessment';
  rows.push(await compareUse(at,candidate,cells.get(u.cell),u,lookup,previousCell,purpose));
 }
 const unexamined=view.cells.map(c=>c.id).filter(id=>!declared.includes(id));
 const changed=new Set([...unexamined,...rows.filter(r=>r.applicability!=='matches').map(r=>r.cell)]);
 const paths=revisitPaths(view.cells,changed);
 if(input.witness)return challenge(input,selection,current,lookup,at,candidate,cells.get(cell),uses.find(u=>u.cell===cell),rows.find(r=>r.cell===cell),paths.get(cell)?.length>1?paths.get(cell):undefined);
 const result={kind:'moment.assessment/1',target,selection,source:current.source,matrix:candidate.matrix,matrixDigest:view.digest,
  candidate:input.candidate,artifact:candidate.artifact,receiver,rows:[],omitted:declared,unexamined,
  acceptance:'unassessed',limits:'Selected declarations only. A match includes adverse results. Readiness covers the exercise only. Check prerequisites, actual receiving behavior and permission separately. Runtime reports describe their observation times.'};
 const budget=()=>failReadBudget('Increase maximumBytes or select one cell with the same selection.',{
  operation:'matrix.assess',maximumBytes,requiredBytes:bytes(result),maximumAllowedBytes:65536});
 if(bytes(result)>maximumBytes)budget();
 for(const r of rows){
  if(cell&&r.cell!==cell)continue;
  if(paths.has(r.cell))r.recheckPath=paths.get(r.cell);
  const pending=result.omitted;
  result.omitted=pending.filter(id=>id!==r.cell);result.rows.push(r);
  if(bytes(result)>maximumBytes){
   if(cell)budget();
   result.rows.pop();result.omitted=pending;
  }
 }
 return result;
}
