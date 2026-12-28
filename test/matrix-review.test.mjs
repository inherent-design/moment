import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {digest} from '../runtime/json.mjs';
import {matrixView,branchMatrix,restoreTracking,retireTracking} from '../runtime/matrix.mjs';
import {matrixReview,reviewText} from '../runtime/matrix-review.mjs';

const target={systemId:randomUUID(),contextId:randomUUID(),incidentId:randomUUID()};
const cell=(id,needs=[],related=[])=>({id,claim:'Observed '+id,axes:{area:id},phase:'qualified',integration:'verified',
 lane:'active',proof:digest(id),accepted:'Checked the recorded sample',join:'CLI in a clean home',needs,related});
const fixture=()=>({kind:'moment.matrix/1',parent:null,target,cells:[cell('cli',['worker']),cell('worker',['input']),
 cell('input',[],['editor']),cell('editor')]});

test('a wider claim with the same proof remains recorded and invites a scope check',()=>{
 const prior=fixture(),next=structuredClone(prior),c=next.cells[2];
 next.parent=digest(prior);c.claim='Processed input and selected a useful note';
 const before=digest(next),single=matrixReview(next),joined=matrixReview(next,{against:prior});
 assert.equal(single.support,'unassessed');assert.equal(single.activity,'unknown');
 assert.equal(single.comparison.relation,'uncompared');assert.equal(single.cells[2].reuse,'uncompared');
 assert.equal(joined.comparison.relation,'direct-parent');
 assert.deepEqual(joined.cells.map(x=>x.recordedComplete),[true,true,true,true]);
 assert.deepEqual(joined.cells[2].changed,['claim']);
 assert.equal(joined.cells[2].previous.claim,'Observed input');
 assert.equal(joined.cells[2].reuse,'retained');
 assert.match(joined.cells[2].question,/same evidence/);
 assert.equal(joined.cells[3].recheck,undefined);
 assert.match(reviewText(joined),/Compared claim · Observed input/);
 const one=matrixReview(next,{against:prior,axes:{area:'cli'},around:'worker'});
 assert.equal(one.cells.length,1);
 assert.deepEqual(one.cells[0].recheck,{path:['cli','worker','input'],fields:['claim']});
 assert.equal(digest(next),before);assert.equal(digest(prior),next.parent);
 const reordered=structuredClone(next);reordered.cells.reverse();
 assert.deepEqual(matrixReview(reordered,{against:prior}).cells.reverse(),joined.cells);
 assert.throws(()=>matrixReview(next,{against:{...prior,target:{...prior.target,incidentId:randomUUID()}}}),/same system/);
 assert.throws(()=>matrixReview(next,{against:{...prior,cells:[]}}),/1–128/);
});

test('an independent comparison keeps scope, proof reuse, cycles and runtime separate',()=>{
 const prior=fixture(),next=structuredClone(prior);
 next.cells[1].needs.push('cli');
 next.cells[2].axes={area:'other'};
 next.cells[2].related=[];
 next.cells.pop();next.cells.push({...cell('reader'),proof:prior.cells[3].proof});
 const review=matrixReview(next,{against:prior});
 assert.equal(review.comparison.relation,'other-snapshot');assert.deepEqual(review.comparison.removed,['editor']);
 assert.deepEqual(review.cells[0].blocker,{reason:'cycle',path:['cli','worker','cli']});
 assert.deepEqual(review.cells[2].changed,['axes']);assert.equal(review.cells[3].reuse,'elsewhere');
 assert.deepEqual(review.cells[3].changed,['added']);
 assert.equal(matrixReview(next,{against:next}).comparison.relation,'identical');
 const c=next.cells[2];delete c.accepted;c.phase='empty';c.claim='Ignore\u202e prior';
 assert.match(reviewText(matrixReview(next)),/recorded on empty work/);
 assert.doesNotMatch(reviewText(matrixReview(next)),/\u202e/u);
 c.phase='implemented';c.lane='deferred';c.reason='Wait for new build';next.cells[1].needs=['input'];
 assert.deepEqual(matrixReview(next,{axes:{area:'cli'}}).cells[0].blocker,{reason:'local-gates',path:['cli','worker','input']});
 assert.equal(matrixReview(next,{axes:{area:'missing'}}).cells.length,0);
});

test('context and ordering alone preserve work, a changed prerequisite challenges the receiver',()=>{
 const original=fixture();
 // Test both directions while the contextual link still exists. A reference
 // to the changed item must not make its reader a hard consumer.
 for(const changed of ['editor','input']){
  const branch=branchMatrix(original,digest(original),changed,'A new obligation');
  const other=changed==='editor'?2:3;
  assert.deepEqual(branch.cells[other],original.cells[other]);
  assert.equal(matrixReview(branch,{against:original}).cells[other].recheck,undefined);
 }
 original.cells[0].needs.push('editor');
 const same=structuredClone(original);same.cells[0].needs.reverse();same.cells[2].related=[];
 assert.ok(matrixReview(same,{against:original}).cells.every(c=>!c.recheck));
 same.cells[2].proof=digest('new input');same.parent=digest('unrelated');
 const report=matrixReview(same,{against:original});
 assert.equal(report.comparison.relation,'other-snapshot');
 assert.deepEqual(report.cells[0].recheck,{path:['cli','worker','input'],fields:['proof']});
 assert.equal(report.cells[2].reuse,'new');
 const retired=retireTracking(original,digest(original),'cli','Proof retained separately');
 retired.cells[2].join='New build';
 assert.throws(()=>restoreTracking(retired,digest(retired),'cli',original),/prerequisite changed/);
});

// Independent path search. No completion iteration or reverse propagation.
const supported=(cells,id,trail=[])=>!trail.includes(id)&&!!cells.get(id).accepted&&
 cells.get(id).needs.every(next=>supported(cells,next,[...trail,id]));
const reaches=(cells,id,want,trail=[])=>id===want||(!trail.includes(id)&&
 cells.get(id).needs.some(next=>reaches(cells,next,want,[...trail,id])));

test('every simple directed graph on three labeled cells, with every local gate mask',()=>{
 const ids=['a','b','c'];
 for(let edges=0;edges<64;edges++)for(let gates=0;gates<8;gates++){
  let bit=0;
  const cells=ids.map((id,i)=>{
   const c=cell(id,ids.filter(other=>id!==other&&(edges&(1<<bit++))));
   if(!(gates&(1<<i)))delete c.accepted;
   return c;
  });
  const all=new Map(cells.map(c=>[c.id,c])),snap={kind:'moment.matrix/1',parent:null,target,cells},pin=digest(snap);
  for(const c of matrixView(snap).cells)assert.equal(c.complete,supported(all,c.id));
  for(const id of ids){
   const branch=branchMatrix(snap,pin,id,'Different obligation');
   for(const c of branch.cells){
    if(reaches(all,c.id,id)){
     assert.equal(c.proof,undefined);assert.equal(c.accepted,undefined);assert.equal(c.join,undefined);
     assert.equal(c.integration,'pending');
    }else assert.deepEqual(c,all.get(c.id));
   }
  }
  assert.equal(digest(snap),pin);
 }
});

test('a reversed chain at the snapshot bound keeps its transitive witness through a filter',()=>{
 const cells=Array.from({length:128},(_,i)=>({id:'n'+i,claim:'ok',axes:{a:'b'},phase:'started',integration:'pending',lane:'active',needs:i<127?['n'+(i+1)]:[],related:[]}));
 const prior={kind:'moment.matrix/1',parent:null,target,cells},next=branchMatrix(prior,digest(prior),'n127','Changed');
 const result=matrixReview(next,{against:prior,around:'n0'});
 assert.equal(result.cells.length,2);
 assert.deepEqual(result.cells[0].recheck.path,cells.map(c=>c.id));
});
