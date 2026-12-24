import test from 'node:test';
import assert from 'node:assert/strict';
import {workspaceTimeline} from '../runtime/workspace-timeline.mjs';

function finding(id,revision,links=[],overrides={}){
 const value={kind:'project-timeline/1',subject:'mod/profile',facet:'state',summary:id,links,...overrides};
 const record={ref:{id,contextId:'local',systemId:'fixture'},revision,digest:'version-'+id,value:{kind:'atom',value}};
 return {field:'records',item:{record,support:[]}};
}
const project=(items,selection={})=>workspaceTimeline({question:'resume',...selection},9,items).entries;

test('reciprocal references mark cycles, strict precedence rejects equal and later revisions and other scopes',()=>{
 const old=finding('old',2,[{kind:'serves',id:'new'}]);
 const newer=finding('new',4,[{kind:'supersedes',id:'old'},{kind:'supersedes',id:'same'},{kind:'supersedes',id:'future'},{kind:'supersedes',id:'pack'}]);
 const items=[old,newer,finding('same',4),finding('future',5),finding('pack',1,[],{subject:'pack/profile'})];
 const entries=project(items);
 assert.deepEqual(entries.filter(e=>e.cyclic).map(e=>e.ref.id),['new','old']);
 assert.deepEqual(entries.filter(e=>e.supersededBy.length).map(e=>e.ref.id),['old']);
 assert.equal(entries.find(e=>e.ref.id==='new').needsDetail,true);
 const earlier=project(items,{throughRevision:3,question:'explain'});
 assert.deepEqual(earlier.map(e=>e.ref.id),['pack','old']);
 assert.deepEqual(earlier[1].links,[]);assert.deepEqual(earlier[1].supersededBy,[]);
});

test('only selected, matching versions show adoption and contradictions remain visible',()=>{
 const items=[finding('blocked',1),finding('active',2,[{kind:'contradicts',id:'blocked'}]),finding('example',3,[],{facet:'example'}),
  finding('attempt',4,[{kind:'adopts',id:'active'},{kind:'adopts',id:'blocked',digest:'stale'},{kind:'cites',id:'hidden'}]),
  finding('use',5,[{kind:'adopts',id:'example',digest:'version-example'}])];
 const entries=project(items,{question:'learn'});
 assert.deepEqual(entries.map(e=>e.ref.id),['example','active','blocked','use','attempt']);
 assert.ok(entries[1].disputed&&entries[2].disputed);
 assert.equal(entries[3].links[0].digest,'version-example');
 assert.deepEqual(entries[4].links,[]);assert.equal(entries[4].needsDetail,true);
 assert.doesNotMatch(JSON.stringify(entries),/hidden|stale/);
});

test('malformed and oversized summaries stay opaque, stable ties use identity',()=>{
 const items=[finding('b',1,[],{summary:'🌍'.repeat(257)}),finding('a',1,[null]),finding('c',1,[],{summary:'🌍'.repeat(256)})];
 const entries=project(items);
 assert.deepEqual(entries,project(items.reverse()));
 assert.deepEqual(entries.map(e=>e.needsDetail),[true,true,false]);
 assert.equal(entries[0].summary,undefined);assert.equal(entries[1].summary,undefined);
});

test('portfolio moves preserve surviving obligations and never imply supersession',()=>{
 const from={project:'pack',portfolio:'pack',slot:'20'},to={project:'mod',portfolio:'mod',slot:'1'};
 const edge={kind:'moved-from',id:'prep',digest:'version-prep',from,to,survives:['worldgen']};
 const view=(changes={},revision=4)=>project([finding('worldgen',1),finding('prep',2),
   finding('measured',revision,[{...edge,...changes}])],{focusId:'worldgen',question:'impact'});
 const full=view();
 assert.equal(full[0].ref.id,'measured');assert.deepEqual(full[0].links,[edge]);
 assert.ok(full.every(e=>!e.supersededBy.length));
 for(const data of [{digest:'stale'},{survives:['hidden']},{survives:[]},{survives:['prep']},{from:to},{to:{slot:'1'}}]){
  const r=view(data).find(e=>e.ref.id==='measured');
  assert.ok(r.needsDetail);assert.deepEqual(r.links,[]);
 }
 assert.ok(view({},2).find(e=>e.ref.id==='measured').needsDetail);
});

function transferFixture(){
 const revision=n=>n.toString().repeat(40);
 const pin=n=>({id:'00000000-0000-0000-0000-'+String(n).padStart(12,'0'),digest:'sha256:'+String(n).repeat(64)});
 const receiver={name:'target',revision:revision(3),checkouts:[{location:'/project',revision:revision(1)},{location:'/pack',revision:revision(2)}]};
 const atom=(n,value)=>{
  const row=finding(pin(n).id,n);row.item.record.digest=pin(n).digest;
  row.item.record.value.value=value;row.item.support=[{status:'asserted',assertion:{value:{evidence:{artifactDigests:[pin(6).digest]}}}}];return row;
 };
 const source={kind:'implementation-finding/1',implementation:{name:'donor',revision:revision(1)},summary:'Release other reservations when one fails.'};
 const check={kind:'implementation-check/1',receiver,finding:pin(1),outcome:'pass',resultDigest:pin(6).digest,test:'Fail one release and count the rest.'};
 const transfer={finding:pin(1),decision:'test-only',reason:'Current implementation uses a different pool.',check:pin(2)};
 const head={kind:'implementation-handoff/1',receiver,objective:'All reservations settle.',constraints:[],decisions:[],failed:[],unverified:[],nextTest:'Kill the first worker.',guidance:[],transfers:[transfer]};
 const entries=(extras=[],selection={})=>project([atom(1,source),atom(2,check),atom(3,head),...extras],{question:'handoff',receiver,...selection});
 const item=(...args)=>entries(...args).find(e=>e.ref.id===pin(3).id)?.handoff?.transfers[0];
 return {atom,pin,receiver,source,check,head,transfer,entries,item};
}

test('implementation evidence is about the pinned finding, actual version and all receiving checkouts',()=>{
 const {check,receiver,pin,item,entries,head,transfer}=transferFixture();
 assert.equal(item().state,'passed');
 assert.equal(item([],{receiver:{...receiver,checkouts:receiver.checkouts.toReversed()}}).state,'passed');
 assert.equal(item([],{receiver:undefined}).state,'unresolved');
 assert.equal(item([],{receiver:{...receiver,checkouts:receiver.checkouts.slice(0,1)}}).state,'unresolved');
 assert.equal(item([],{receiver:{...receiver,revision:pin(4).digest}}).state,'unresolved');
 assert.equal(item([],{throughRevision:2}),undefined);
 assert.throws(()=>entries([],{receiver:{...receiver,checkouts:[receiver.checkouts[0],receiver.checkouts[0]]}}),/distinct normalized/);
 check.resultDigest=pin(8).digest;assert.equal(item().state,'unresolved');assert.equal(item().check.supported,false);
 check.resultDigest=pin(6).digest;assert.equal(item().check.supported,true);
 check.receiver={...receiver,name:'donor'};assert.equal(item().state,'mismatch');
 check.receiver=receiver;check.finding=pin(7);assert.equal(item().state,'mismatch');
 check.finding=pin(1);check.outcome='inconclusive';assert.equal(item().state,'inconclusive');
 check.outcome='fail';assert.equal(item().state,'failed');
 transfer.check={...pin(2),digest:pin(6).digest};assert.equal(item().state,'unresolved');assert.equal(item().check,undefined);
 delete transfer.check;assert.equal(item().state,'contested','an omitted failing check is still visible in the selection');
 check.outcome='pass';assert.equal(item().state,'pending','a passing result needs an explicit link');
 transfer.decision='decline';assert.equal(item().state,'declined');
 transfer.finding=pin(7);assert.equal(item().state,'unresolved');assert.equal(item().finding,undefined);
 head.objective='é'.repeat(257);assert.equal(item(),undefined,'malformed or oversize atoms remain opaque');
});

test('selection order cannot hide a contrary result, a withdrawal or a competing implementation head',()=>{
 const {head,receiver,atom,pin,item,entries,check,source}=transferFixture();
 const fail=atom(4,{...check,outcome:'fail'});
 assert.equal(item([fail]).state,'contested');
 assert.equal(item([fail],{throughRevision:3}).state,'passed');
 fail.item.support[0].status='withdrawn';assert.equal(item([fail]).state,'passed');
 const other=atom(5,{...head,objective:'Alternate objective.'});
 assert.equal(item([other]).state,'unresolved');
 assert.equal(item([other],{focusId:pin(3).id}).state,'passed');
 assert.equal(entries([other],{focusId:pin(3).id})[0].ref.id,pin(3).id);
 const dispute=finding('challenge',4,[{kind:'contradicts',id:pin(2).id}]);
 assert.equal(item([dispute]).state,'unresolved');
 const cases=[atom(1,source),atom(2,check),atom(3,head)];
 const state=()=>project(cases.toReversed(),{question:'handoff',receiver})[0].handoff.transfers[0].state;
 for(const row of cases){
  row.item.support[0].status='withdrawn';assert.equal(state(),'unresolved');row.item.support[0].status='asserted';
 }
 cases[1].item.record.revision=1;assert.equal(state(),'mismatch');
 cases[1].item.record.revision=3;assert.equal(state(),'mismatch');
});

test('return guidance distinguishes scope, cutoff, handoff mismatch and long work controls',()=>{
 const {atom,head,receiver}=transferFixture();
 const row=atom(3,head);
 const read=(selection,rows=[row])=>workspaceTimeline(selection,9,rows);
 assert.match(read({question:'handoff',receiver:{...receiver,revision:'a'.repeat(40)}}).guidance,/Receiver differs/);
 assert.match(read({question:'resume',throughRevision:2}).guidance,/cutoff/);
 const work=id=>({field:'controls',item:{ref:{id},revision:2,value:{work:{},findings:[],summary:'long'.repeat(300),nextAction:'Verify the changed build',state:'open'}}});
 assert.match(read({question:'handoff'},[work('one')]).guidance,/No implementation handoff/);
 const index=read({question:'resume'},[work('one'),work('two')]);
 assert.match(index.guidance,/Several work heads/);
 assert.equal(index.entries[0].summary,undefined);
 assert.equal(index.entries[0].needsDetail,true);
 assert.equal(index.entries[0].nextAction,'Verify the changed build');
});


test('work recording guidance compares exact incident identity without asserting applicability',()=>{
 const ref={systemId:'local',contextId:'context',id:'head'};
 const item={ref,revision:4,digest:'head-digest',value:{work:{systemId:'local',contextId:'context',incidentId:'incident'},findings:[],summary:'Recorded decision',state:'open'}};
 const incident={ref:{...ref,id:'incident'},revision:4,value:{continuation:[ref],status:'open'}};
 const details=[{field:'controls',item}];
 const before=structuredClone({details,incident});
 const read=(selected=incident,selection={})=>workspaceTimeline({question:'resume',...selection},9,details,selected);
 assert.match(read().guidance,/Work head is selected in the incident continuation/);
 assert.doesNotMatch(read().guidance,/recorded again/);
 assert.match(read({...incident,revision:5,value:{...incident.value,status:'resting'}}).guidance,/Recorded work state open differs from incident state resting/);
 assert.match(read({...incident,ref:{...incident.ref,contextId:'other'}}).guidance,/different incident/);
 assert.match(read({...incident,value:{...incident.value,continuation:[{...ref,systemId:'other'}]}}).guidance,/outside the selected incident continuation/);
 assert.match(read({...incident,revision:3}).guidance,/newer than the selected incident/);
 assert.match(read({...incident,revision:5},{throughRevision:4}).guidance,/No incident selected for comparison/);
 assert.deepEqual({details,incident},before,'Projection preserves signed bodies');
});


test('multi-head recovery guidance stays bounded independently of repeated recording warnings',()=>{
 const ref={systemId:'local',contextId:'context',id:'incident'};
 const details=Array.from({length:32},(_,i)=>({field:'controls',item:{ref:{...ref,id:'head-'+i},revision:i+1,digest:'version-'+i,value:{work:{...ref,incidentId:ref.id},findings:[],summary:'Decision '+i,state:'open'}}}));
 const incident={ref,revision:40,value:{continuation:details.map(({item})=>item.ref),status:'resting'}};
 const read=()=>workspaceTimeline({question:'resume'},40,details,incident);
 assert.ok(Buffer.byteLength(read().guidance)<1500);
 assert.match(read().guidance,/Several work heads selected/);
 incident.value.continuation=[details[31].item.ref];
 assert.match(read().guidance,/head-31:.*recorded again/);
 assert.ok(Buffer.byteLength(read().guidance)<1500);
});
