import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {digest} from '../runtime/json.mjs';
import {selectionFixture,pin,ok} from './selection-fixture.mjs';
import {assessmentFixture,fact} from './assessment-fixture.mjs';
import {matrixReview} from '../runtime/matrix-review.mjs';
import {matrixView} from '../runtime/matrix.mjs';
import {exerciseReady,observationUse,runtimeReport,selectionCurrent} from '../runtime/semantic-core.mjs';

test('independent truth table rejects the tempting incomplete comparisons',()=>{
 let broken=0;
 for(let m=0;m<32;m++){
  const flags=[1,2,4,8,16].map(bit=>!!(m&bit));
  const expected=m===31?'matches':!(m&1)?'disputed':!(m&2)?'unknown':(m&12)!==12?'recheck':'reconsider';
  assert.equal(observationUse(...flags),expected);
  assert.equal(selectionCurrent(...flags),m===31);
  assert.equal(exerciseReady(...flags),m===31);
  assert.equal(runtimeReport(...flags),(m&15)===15?(m&16?'active':'inactive'):'unknown');
  if((m&23)===23&&expected!=='matches')broken++;
 }
 assert.equal(broken,1,'an implementation ignoring the recipe would misclassify one combination');
 for(const gate of [selectionCurrent,exerciseReady,runtimeReport,observationUse])
  assert.throws(()=>gate(true,true,1,true,true),{code:'INVALID_ARGUMENT'});
});

test('a changed program, a changed threshold, and a changed reader have different effects',async t=>{
 const f=await selectionFixture(t),d=await assessmentFixture(f);
 const first=await d.assess();
 assert.equal(first.acceptance,'unassessed');
 assert.equal(first.matrixDigest,digest(d.matrixValue));
 assert.deepEqual(first.unexamined,['unseen']);
 assert.deepEqual(first.omitted,[]);
 const initial=first.rows[0];
 assert.equal(initial.applicability,'matches');
 assert.equal(initial.readiness,'qualifiable');
 assert.equal(initial.recordedPhase,'implemented');
 assert.equal(initial.recordedComplete,false);
 assert.deepEqual(initial.runtimes.map(r=>r.reported),['active','unknown','unknown']);
 assert.equal(first.rows.at(-1).observation.outcome,'fail');
 assert.equal(first.rows.at(-1).applicability,'matches','negative evidence remains usable');
 const [b,c,reader]=d.candidate.inputs;
 const cases=[
  [[b,c,reader,fact('heading')],{},['matches','matches','matches','matches','matches']],
  [[b,fact('c','changed'),reader],{},['recheck','matches','matches','matches','matches']],
  [[b,c,reader],{criterion:digest('stricter')},['reconsider','matches','matches','matches','matches']],
  [[b,c,fact('decoder','decoder','different units')],{},['matches','matches','recheck','recheck','recheck']],
  [[b,c,reader],{recipe:digest('different stride')},['recheck','matches','matches','matches','matches']],
  [[b,reader],{},['unknown','matches','matches','matches','matches']],
  [[b,c,reader],{dimensions:['b']},['unknown','matches','matches','matches','matches']]
 ];
 for(const [inputs,edits,expected] of cases){
  const result=await d.assess(d.change(edits,{inputs}));
  assert.deepEqual(result.rows.map(r=>r.applicability),expected);
  if(expected[0]!=='matches'){
   assert.deepEqual(result.rows[3].recheckPath,['delivery','display','pair']);
   assert.equal(result.rows[0].readiness,'held');
   assert.equal(result.rows[4].recheckPath,undefined);
  }
  if(expected[2]==='recheck')assert.deepEqual(result.rows[2].differences,['meaning/decoder']);
 }
 const rebuilt=await d.assess({...d.candidate,artifact:digest('new build')});
 assert.equal(rebuilt.rows[0].applicability,'matches','only the declared consumed values transfer');
 assert.equal(rebuilt.rows[0].readiness,'held');
 assert.equal(rebuilt.rows[0].runtimes[0].reported,'unknown');
 assert.equal(matrixReview(d.matrixValue).support,'unassessed');
 assert.deepEqual(ok(await f.read({detailRefs:[d.stored.ref]})).records[0].record.value.value,d.matrixValue);
});

test('a withdrawn or mismatched witness cannot establish support, readiness, or a deployment',async t=>{
 const f=await selectionFixture(t),d=await assessmentFixture(f);
 const request=await d.prepare();
 const before=await f.revision();
 const result=ok(await f.reader.call('matrix.assess',request));
 assert.equal(await f.revision(),before,'read had no writes');
 assert.equal(result.rows[0].readiness,'qualifiable');
 for(const change of [{verdict:'hold'},{counterexample:'TBD'},{counterexample:'???'},{counterexample:'\u200b'},{expected:'T.B.D.'},
  {expected:d.exercise.counterexample},{artifact:digest('wrong')},
  {inputs:d.exercise.inputs.slice(1)},{receiver:'someone-else'},{cell:'control'}]){
  const review=pin(await f.put({...d.exercise,...change}));
  const step=await d.assess(d.change({review}));
  assert.equal(step.rows[0].readiness,'held');
 }
 const bad=await f.put(d.observation,{attest:digest('some other result')});
 for(const pinValue of [pin(bad),{...pin(d.measured),revision:d.measured.revision-1},{...pin(d.measured),digest:digest('different')}]){
  const step=await d.assess(d.change({observation:pinValue}));
  assert.equal(step.rows[0].applicability,'disputed');
  assert.equal(step.rows[0].observation,undefined);
 }
 const fresh=await d.prepare();
 await f.write('graph.transact',{changes:[d.measured,d.reviewed,d.active].map(r=>({kind:'assertion.withdraw',assertionId:r.assertionId,reason:'Receipt corrected'}))});
 assert.equal((await f.reader.call('matrix.assess',fresh)).error.code,'REVISION_CONFLICT');
 const update=ok(await f.read({select:{}}));
 const step=ok(await f.reader.call('matrix.assess',{...fresh,select:{expected:update.selection.digest}}));
 assert.equal(step.rows[0].applicability,'disputed');
 assert.equal(step.rows[0].readiness,'held');
 assert.equal(step.rows[0].runtimes[0].reported,'unknown');
 assert.equal(step.rows[1].applicability,'matches');
});

test('unchanged declared pins cannot reveal an omitted receiving manifest on both sides',async t=>{
 const f=await selectionFixture(t),d=await assessmentFixture(f);
 const [pins,,decoder]=d.candidate.inputs;
 const inputs=[pins,fact('c','clean manifest'),decoder];
 const partial=pin(await f.put({...d.observation,inputs:[pins]}));
 const incomplete=await d.assess(d.change({observation:partial,dimensions:['b']},{inputs}));
 assert.equal(incomplete.rows[0].applicability,'matches','only the declared pins were compared');
 assert.equal(incomplete.rows[0].readiness,'held','the original two-input review does not cover this shortcut');
 assert.equal(incomplete.acceptance,'unassessed');
 const corrected=await d.assess(d.change({},{inputs}));
 assert.equal(corrected.rows[0].applicability,'recheck');
 assert.deepEqual(corrected.rows[0].differences,['value/c']);
 assert.equal(corrected.rows[1].applicability,'matches');
 assert.deepEqual(corrected.rows[2].recheckPath,['display','pair']);
});

test('activity is a dated assertion for one runtime, including during partial implementation',async t=>{
 const f=await selectionFixture(t),d=await assessmentFixture(f);
 for(const [phase,state]of [['empty','unknown'],['started','inactive'],['implemented','inactive']]){
  const matrix=structuredClone(d.matrixValue);
  matrix.cells[1].phase=phase;
  const inactive=pin(await f.put({...d.activity,state:'inactive'}));
  const future=pin(await f.put({...d.activity,runtime:'dev',observedAt:'2999-01-01T00:00:00Z'}));
  const result=await d.assess(d.change({runtimes:[{name:'local',activity:inactive},{name:'dev',activity:future}]},{matrix:pin(await f.put(matrix))}));
  assert.deepEqual(result.rows[0].runtimes.map(x=>x.reported),[state,'unknown']);
  assert.equal(result.rows[0].recordedPhase,phase);
 }
});

test('bound selection, input scope and independent rows survive pagination',async t=>{
 const f=await selectionFixture(t),d=await assessmentFixture(f),request=await d.prepare();
 const run=input=>f.reader.call('matrix.assess',{...request,...input});
 const full=ok(await run({maximumBytes:65536}));
 const part=ok(await run({maximumBytes:6000}));
 assert.ok(part.rows.length&&part.omitted.length);
 assert.ok(Buffer.byteLength(JSON.stringify(part))<=6000);
 for(const cell of part.omitted){
  const page=ok(await run({cell}));
  assert.deepEqual(page.rows,[full.rows.find(row=>row.cell===cell)]);
  assert.equal(page.omitted.length,full.rows.length-1);
 }
 assert.equal((await run({cell:'pair',maximumBytes:1024})).error.code,'LIMIT_EXCEEDED');
 for(const edits of [{target:{...request.target,systemId:randomUUID()}},{candidate:pin(d.stored)},{receiver:'server'},{cell:'unseen'}])
  assert.equal((await run(edits)).error.code,'NOT_FOUND');
 const other=await d.prepare();
 assert.equal((await run({})).error.code,'REVISION_CONFLICT');
 assert.equal((await run({select:other.select})).error.code,'NOT_FOUND');
 const next=structuredClone(d.matrixValue);next.parent=digest(d.matrixValue);next.cells[1].claim='Require a third result';
 const changed=await d.assess({...d.candidate,matrix:pin(await f.put(next))});
 assert.equal(changed.rows[0].applicability,'reconsider');
 assert.equal(changed.rows[0].readiness,'held');
 assert.equal(matrixView(next).cells[1].phase,'implemented');
});
