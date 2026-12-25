import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {digest} from '../runtime/json.mjs';
import {matrixView,branchMatrix,recordedMatrix,retireTracking,restoreTracking} from '../runtime/matrix.mjs';
const target={contextId:randomUUID(),systemId:randomUUID(),incidentId:randomUUID()};
const row=(id,needs=[],related=[])=>({id,claim:'Verify '+id,phase:'qualified',lane:'active',integration:'verified',axes:{area:id},needs,related,accepted:'Reviewed locally',join:'Installed reader',proof:digest(id)});
const fixture=()=>({kind:'moment.matrix/1',target,parent:null,cells:[row('ui',['return']),row('return',['intake']),row('intake',[],['other']),row('other')]});
test('matrix projection resolves prerequisites before filtering and distinguishes unknown',()=>{
 const s=fixture();
 assert.ok(matrixView(s).cells.every(c=>c.complete));
 assert.deepEqual(matrixView(s,{around:'intake'}).cells.map(c=>c.id),['return','intake','other']);
 assert.equal(matrixView(s,{axes:{area:'absent'}}).cells.length,0);
 s.cells[2].needs=['ui'];
 assert.deepEqual(matrixView(s,{axes:{area:'ui'}}).cells[0].blockedBy,['return']);
 assert.deepEqual(matrixView(s).cells.map(c=>c.complete),[false,false,false,true]);
});
test('matrix branch invalidates hard consumers transitively and keeps parent and neighbor',()=>{
 const s=fixture(),parent=digest(s),fork=branchMatrix(s,parent,'intake','Different requirement');
 assert.equal(digest(s),parent);assert.equal(fork.parent,parent);
 assert.deepEqual(fork.cells[3],s.cells[3]);
 assert.deepEqual(fork.cells.map(c=>c.phase),['implemented','implemented','empty','qualified']);
 for(const c of fork.cells.slice(0,3)){
  assert.equal(c.accepted,undefined);assert.equal(c.proof,undefined);assert.equal(c.integration,'pending');
 }
 assert.throws(()=>branchMatrix(fork,parent,'ui','other'));
 assert.throws(()=>branchMatrix(s,parent,'ui',s.cells[0].claim));
});
test('all local qualification gates must hold independently',()=>{
 for(const phase of ['qualified','started','implemented','empty'])for(const integration of ['verified','irrelevant','partial','pending'])for(const lane of ['active','deferred','retired','dropped']){
  const s=fixture(),r=s.cells[2];
  Object.assign(r,{phase,integration,lane});
  const pass=phase==='qualified'&&lane==='active'&&['verified','irrelevant'].includes(integration);
  if(!pass)delete r.accepted;
  if(integration==='pending')delete r.join;
  if(lane!=='active')r.reason='Hold';
  if(lane==='retired')r.snapshot=digest(fixture());
  assert.equal(matrixView(s).cells[0].complete,pass);
  delete r.accepted;assert.equal(matrixView(s).cells[0].complete,false);
 }
});
test('reject malformed, ambiguous, missing or oversized evidence',()=>{
 for(const change of [{needs:['ghost']},{needs:['ui']},{related:['return']},{id:'other'},{proof:undefined},{proof:'missing'},{axes:{}},{axes:{k:'a=b'}},{claim:'a\nspoof'},{join:''},{lane:'retired'},{unexpected:true}]){
  const s=fixture();Object.assign(s.cells[0],change);assert.throws(()=>matrixView(JSON.parse(JSON.stringify(s))));
 }
 const large={...fixture(),cells:Array.from({length:100},(_,i)=>({...row('r'+i),claim:'x'.repeat(500)}))};
 assert.throws(()=>matrixView(large),/32 KiB/);
});
test('record scope, digest and missing detail fail closed',()=>{
 const s=fixture(),id=randomUUID(),ref={...target,id},packet={incident:{ref:{id:target.incidentId}},records:[{record:{ref,value:{kind:'atom',value:s}}}]};
 assert.deepEqual(recordedMatrix(packet,target,id,digest(s)),s);
 for(const t of [target,{...target,contextId:randomUUID()},{...target,incidentId:randomUUID()}]){
  assert.throws(()=>recordedMatrix(packet,t,id,t===target?digest('stale'):digest(s)));
 }
 assert.throws(()=>recordedMatrix({...packet,records:[]},target,id,digest(s)));
});

test('retire only completed leaves and restore only against identical transitive dependencies',()=>{
 const s=fixture(),parent=digest(s);
 assert.throws(()=>retireTracking(s,parent,'return','still required'));
 const retired=retireTracking(s,parent,'ui','scope complete');
 assert.equal(retired.cells[0].proof,undefined);
 assert.equal(matrixView(retired).cells[0].complete,false);
 const restored=restoreTracking(retired,digest(retired),'ui',s);
 assert.deepEqual(restored.cells,s.cells);assert.equal(restored.parent,digest(retired));
 assert.throws(()=>restoreTracking(retired,parent,'ui',s));
 assert.throws(()=>restoreTracking(retired,digest(retired),'ui',retired));
 const independent=branchMatrix(retired,digest(retired),'other','Independent correction');
 assert.equal(matrixView(restoreTracking(independent,digest(independent),'ui',s)).cells[0].complete,true);
 const changed=branchMatrix(retired,digest(retired),'intake','New prerequisite');
 assert.throws(()=>restoreTracking(changed,digest(changed),'ui',s),/Reassess/);
 const swapped=structuredClone(retired);
 swapped.cells[0].claim='Different obligation';
 assert.throws(()=>restoreTracking(swapped,digest(swapped),'ui',s),/differs/);
});

test('matrix CLI checks and branches local input without claiming a saved result',async()=>{
 const {spawnSync}=await import('node:child_process');
 const {fileURLToPath}=await import('node:url');
 const cli=fileURLToPath(new URL('../runtime/cli.mjs',import.meta.url));
 const s=fixture(),run=(...args)=>spawnSync(process.execPath,[cli,'matrix',...args],{input:JSON.stringify(s),encoding:'utf8',timeout:10000});
 const a=run('check','--file','-','area=ui','--json');
 assert.equal(a.status,0,a.stderr);
 assert.deepEqual(JSON.parse(a.stdout),matrixView(s,{axes:{area:'ui'}}));
 const change=run('branch','--file','-','--digest',digest(s),'--cell','intake','--claim','Changed');
 assert.equal(change.status,0,change.stderr);
 assert.deepEqual(JSON.parse(change.stdout),branchMatrix(s,digest(s),'intake','Changed'));
 const bad=run('branch','--file','-','--digest',digest('different'),'--cell','ui','--claim','Changed');
 assert.equal(bad.status,1);assert.equal(bad.stdout,'');assert.match(bad.stderr,/exact parent/);
 const none=run('check','--file','-','area=untested');
 assert.match(none.stdout,/Coverage unknown/);
});
