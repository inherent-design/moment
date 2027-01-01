import {test} from 'node:test';
import assert from 'node:assert/strict';
import {memoryMap,memoryStatus} from '../runtime/memory-presentation.mjs';
import {bytesDigest} from '../runtime/json.mjs';

function packet(count=5){
  const session={runtimeId:'owned-runtime',sessionId:'owned-session'};
  const sources=Array.from({length:count},(_,i)=>{const text=('Distinct original '+i+': 🍃 “only for this task.”\n').repeat(i===0?150:2);return {id:'source-'+i,session,text,digest:bytesDigest(text),authorship:i===1?'assistant':'human',origin:i===1?'referenced-exchange':'submission',observedAt:'2026-11-16T00:00:00Z'};});
  const assessment={dispatchId:'rejected-input-assessment',sequence:19,workingSetId:'current-set',basisAvailability:'retained',incomingSourceIds:['rejected-incoming-original'],explanation:'A checker judgment; not source authority.'};
  return {session,cacheRevision:7,processedThrough:19,observedThrough:22,entries:sources.map(x=>({sourceId:x.id,weight:.7,note:'An attributed description for '+x.id})),sources,omittedSourceIds:['not-delivered-original'],
    pending:[{sequence:20,status:'unknown',dispatchId:'unsettled-job'},{sequence:21,status:'pending'},{sequence:22,status:'pending'}],gaps:[],gapCount:12,
    focus:{workingSetId:'current-set',revision:3},workingSet:{id:'current-set',revision:2,purposeKey:'bounded-task',label:'Current task',purpose:'A conditional local purpose.',returnPoint:'Resume the earlier task when this question is answered.',basisSourceIds:['rejected-incoming-original']},
    lastAssessment:assessment,activeAssessment:assessment,presentation:{maximumBytes:4096},worker:{state:'unknown',reason:'A retained dispatch is unresolved.'}};
}
const decode=text=>JSON.parse(text.slice(text.indexOf('\n')+1));

test('memory status derives enrollment, coverage, current work, unknown freshness and capacity from one packet',()=>{
  const input={...packet(1),subscription:{enabled:true,revision:7},automation:{state:'input-observed',reason:'Observed for this enrollment.'},limits:{workingSets:{retained:8,maximum:8},selectedEntries:{retained:1,maximum:5}},bindings:{work:{target:{systemId:'system',contextId:'context',incidentId:'work'},contextState:'open',incidentStatus:'resting',continuation:{incidentRevision:12,incidentDigest:'digest',selectedRefs:[{systemId:'system',contextId:'context',id:'current'}],omittedRefCount:2,freshness:'unknown'}},guidance:[{freshness:'historical'}],omitted:[]}};
  const before=structuredClone(input),text=memoryStatus(input).join('\n');
  for(const value of ['Automatic memory on','3 pending','12 gaps','8/8','checkpoint comparison','freshness unknown','system/context/current','historical 1'])assert.ok(text.toLowerCase().includes(value.toLowerCase()),value);
  assert.ok(text.includes('trust, and loaded state are not established'));assert.deepEqual(input,before);
  input.subscription.enabled=false;delete input.bindings;assert.ok(memoryStatus(input).some(line=>line.includes('Automatic memory off')));assert.ok(memoryStatus(input).some(line=>line.includes('No durable work')));
  input.omittedFields=['/bindings'];assert.ok(memoryStatus(input).some(line=>line.includes('Work binding omitted')));
  input.omittedFields=[];input.bindings={guidance:[],omitted:[{kind:'work',reason:'unavailable'}]};assert.ok(memoryStatus(input).some(line=>line.includes('unavailable under current')));
});

test('automatic map bounds UTF-8 and omits whole components without changing source identity',()=>{
  const input=packet(10);
  for(const budget of [1024,1536,2048,4096]){
    input.presentation.maximumBytes=budget;
    const text=memoryMap(input),map=decode(text);assert.ok(Buffer.byteLength(text)<=budget);
    assert.equal(map.coverage.pending,3);assert.equal(map.coverage.gaps,12);
    assert.equal(map.omitted.selectedEntries,input.entries.length-map.entries.length);
    assert.equal(map.omitted.entryDescriptions,input.entries.length-map.entries.filter(x=>Object.hasOwn(x,'weight')).length);
    assert.equal(map.omitted.sourceBodies,input.sources.length+input.omittedSourceIds.length-map.sources.length);
    for(const source of map.sources){assert.deepEqual(source,input.sources.find(x=>x.id===source.id));assert.equal(bytesDigest(source.text),source.digest);}
    for(const entry of map.entries)if(entry.note!==undefined)assert.equal(entry.note,input.entries.find(x=>x.sourceId===entry.sourceId).note);
    if(map.workingSet?.purpose===undefined)assert.ok(map.omitted.fields.includes('workingSet.purpose'));
    if(map.lastAssessment?.incomingSourceIds)assert.deepEqual(map.lastAssessment.incomingSourceIds,['rejected-incoming-original']);
    else assert.ok(map.omitted.fields.includes('lastAssessment.incomingSourceIds'));
  }
  assert.ok(decode(memoryMap({...input,presentation:{maximumBytes:4096}})).sources.some(x=>x.authorship==='assistant'),'A delivered exchange body must retain its own attribution');
});

test('automatic map keeps honest recovery omissions under large escaped identities and descriptions',()=>{
  const input=packet(32);input.session={runtimeId:'"\\\n'.repeat(80),sessionId:'\t\r\\'.repeat(80)};
  input.workingSet.purpose='A narrow condition 🍃. '.repeat(150);input.workingSet.returnPoint='Return only when explicitly requested. '.repeat(40);
  for(const entry of input.entries)entry.note='Distinctive description with a qualification “only here” 🍃. '.repeat(25);
  input.presentation.maximumBytes=1024;
  const map=decode(memoryMap(input));
  assert.equal(map.session,undefined);assert.ok(map.omitted.fields.includes('session'));assert.ok(map.omitted.selectedEntries>0);assert.ok(map.omitted.entryDescriptions>0);
  if(!map.activeAssessment)assert.equal(Object.hasOwn(map,'activeAssessment'),false,'An omitted existing assessment must not be represented as absent');
  assert.ok(Buffer.byteLength(memoryMap(input))<=1024);
  assert.throws(()=>memoryMap(input,1),{code:'LIMIT_EXCEEDED'});
});

test('presentation limits remain distinct from explicit evidence and cap a local override',()=>{
  const input=packet(1),original=structuredClone(input);
  const bounded=memoryMap(input,262144);assert.ok(Buffer.byteLength(bounded)<=4096);assert.equal(decode(bounded).sources.length,0);
  input.presentation.maximumBytes=262144;
  const whole=decode(memoryMap(input));assert.deepEqual(whole.sources,input.sources);
  assert.ok(Buffer.byteLength(memoryMap(input,1536))<=1536);
  assert.deepEqual({...input,presentation:original.presentation},original,'Packing must not rewrite original evidence or its packet');
});

test('automatic maps preserve upstream partial-read qualifications rather than calling missing notes complete',()=>{
  const input=packet(5);delete input.entries[0].note;delete input.workingSet.purpose;
  input.omittedFields=['/entries/0/note','/workingSet/purpose'];input.omittedWorkingSetIds=['a-dormant-set'];
  const map=decode(memoryMap(input));assert.equal(map.omitted.readFields,2);assert.equal(map.omitted.workingSets,1);
  assert.deepEqual(map.readOmissions.fields,input.omittedFields);assert.deepEqual(map.readOmissions.workingSetIds,['a-dormant-set']);assert.ok(map.omitted.entryDescriptions>=1);
  input.omittedFields=Array.from({length:32},(_,i)=>'/entries/'+i+'/note');input.presentation.maximumBytes=1024;
  const compact=decode(memoryMap(input));assert.equal(compact.omitted.readFields,32);assert.ok(Buffer.byteLength(memoryMap(input))<=1024);
  if(!compact.readOmissions)assert.ok(compact.omitted.fields.includes('readOmissions'));
});

test('long return text yields to short notes and known binding gaps without enlarging the map',t=>{
 const input=packet();
 input.workingSet.returnPoint='x'.repeat(2048);
 input.workingSet.purpose='y'.repeat(1450);
 input.lastAssessment.explanation='a'.repeat(800);
 input.bindings={guidance:[],omitted:[{kind:'work',reason:'unavailable'}]};
 const rows=[2048,3072,4096,8192].map(limit=>{
  input.presentation.maximumBytes=limit;
  const text=memoryMap(input),map=decode(text);
  assert.ok(Buffer.byteLength(text)<=limit);
  return {limit,bytes:Buffer.byteLength(text),notes:map.entries.filter(e=>e.note).length,
   returnBytes:map.workingSet?.returnPoint?.length??0,gap:map.bindings?.omitted[0]?.reason==='unavailable'};
 });
 t.diagnostic(JSON.stringify(rows));
 assert.ok(rows.slice(1).every(r=>r.notes===5&&r.gap));
 assert.equal(rows.at(-1).returnBytes,2048);
});

test('an omitted assessment qualification cannot leave a contextual note presented alone',()=>{
 const input=packet(1);
 input.assessmentContext={state:'changed',scope:'working-set-purpose',assessmentId:'prior',changedFields:['purpose'],reason:'Prior scope has changed. '.repeat(30)};
 for(const limit of [1024,1536,2048,4096]){
  const map=decode(memoryMap(input,limit));
  if(map.entries.some(e=>e.note))assert.equal(map.assessmentContext?.state,'changed');
 }
 delete input.assessmentContext;
 input.omittedFields=['/assessmentContext'];
 const map=decode(memoryMap(input));
 assert.equal(map.entries[0].sourceId,input.entries[0].sourceId);
 assert.equal(map.entries[0].note,undefined);
 assert.equal(map.omitted.entryDescriptions,1);
 assert.equal(map.lastAssessment?.explanation,undefined);
});

test('a superseded pause stays recoverable without steering the resumed conversation',()=>{
  const input=packet(2);
  input.lastAssessment.explanation='Keep waiting for the host restart.';
  input.workingSet.returnPoint='The user resumed after restart. Verify the current work.';
  input.assessmentContext={state:'changed',scope:'working-set-purpose',assessmentId:input.lastAssessment.dispatchId,
    changedFields:['returnPoint'],reason:'The current return point changed.'};
  const saved=structuredClone(input);
  for(const maximum of [2048,4096]){
    const map=decode(memoryMap(input,maximum));
    assert.equal(map.workingSet.returnPoint,input.workingSet.returnPoint);
    assert.equal(map.lastAssessment.explanation,undefined);
    assert.ok(map.omitted.fields.includes('lastAssessment.explanation'));
    assert.deepEqual(map.lastAssessment.incomingSourceIds,input.lastAssessment.incomingSourceIds);
    assert.deepEqual(map.entries.map(e=>e.sourceId),input.entries.map(e=>e.sourceId));
  }
  assert.deepEqual(input,saved);
  for(const state of ['current','unknown']){
    input.assessmentContext.state=state;input.assessmentContext.changedFields=[];
    assert.equal(decode(memoryMap(input)).lastAssessment.explanation,state==='current'?input.lastAssessment.explanation:undefined);
  }
  input.assessmentContext.state='current';
  input.assessmentContext.assessmentId='a-different-assessment';
  assert.equal(decode(memoryMap(input)).lastAssessment.explanation,undefined);
});

test('a changed focus returns a short next action and its latest input ahead of full capacity counters',()=>{
  const input=packet(5);
  input.workingSet.returnPoint='User resumed after restart. Preserve the incumbent and verify the disposable comparison before dispatch. '.repeat(3);
  input.assessmentContext={state:'changed',scope:'working-set-purpose',assessmentId:input.lastAssessment.dispatchId,
    changedFields:['returnPoint'],reason:'Prior work is historical. Consult the current owner.'};
  input.limits={workingSets:{retained:8,maximum:8},selectedEntries:{retained:5,maximum:5},
    inputMetadata:{retainedBytes:1453594,completionReservedBytes:0,maximum:33554432},processingSessions:{retained:0,maximum:128}};
  for(let i=0;i<5;i++)input.entries[i].sourceId=('evidence-'+i).padEnd(36,'x');
  const text=memoryMap(input,2048),map=decode(text);
  assert.ok(Buffer.byteLength(text)<=2048);
  assert.equal(map.workingSet.returnPoint,input.workingSet.returnPoint);
  assert.deepEqual(map.lastAssessment.incomingSourceIds,input.lastAssessment.incomingSourceIds);
  assert.equal(map.omitted.selectedEntries+map.entries.length,input.entries.length);
  if(!map.limits)assert.ok(map.omitted.fields.includes('limits'));
  assert.deepEqual(decode(memoryMap(input,4096)).limits,input.limits);
});

test('a return after an aside prioritizes the selected working set over the other last assessment',()=>{
  const input=packet(5);
  input.workingSet.returnPoint='Recheck the reviewed source, confirm the latest owner decision, and preserve the unedited originals. '.repeat(3);
  input.assessmentContext={state:'changed',scope:'working-set-purpose',assessmentId:input.activeAssessment.dispatchId,
    changedFields:['returnPoint'],reason:'The selected return point changed.'};
  input.lastAssessment={...input.activeAssessment,workingSetId:'aside',dispatchId:'different-assessment',
    incomingSourceIds:['unrelated-aside'],explanation:'Do something else.'};
  for(const limit of [1792,2048,4096]){
    const text=memoryMap(input,limit),map=decode(text);
    assert.ok(Buffer.byteLength(text)<=limit);
    assert.equal(map.workingSet.returnPoint,input.workingSet.returnPoint);
    assert.deepEqual(map.activeAssessment?.incomingSourceIds,input.activeAssessment.incomingSourceIds);
    assert.equal(map.lastAssessment?.explanation,undefined);
  }
});

test('the discovery hint leaves room for the return point and the previous small map selection',()=>{
  const p=packet();
  p.subscription={enabled:true,revision:1};
  p.automation={state:'input-observed'};
  for(const [limit,minimum] of [[1536,0],[1792,3],[2048,5]]){
    const text=memoryMap(p,limit,'SessionStart'),map=decode(text);
    assert.ok(Buffer.byteLength(text)<=limit);
    assert.equal(map.workingSet.returnPoint,p.workingSet.returnPoint);
    assert.deepEqual(map.entries.map(e=>e.sourceId),p.entries.map(e=>e.sourceId));
    assert.ok(map.entries.filter(e=>e.note).length>=minimum);
    assert.match(text,/location.*without browse/);
  }
});

test('returning and changed scope can suggest discovery without a new read or an unconditional instruction',()=>{
  const p=packet();p.subscription={enabled:true,revision:1};p.automation={state:'input-observed'};
  p.workingSet={...p.workingSet,returnPoint:'Check the revised selection'};
  const render=event=>memoryMap(p,2048,event);
  assert.doesNotMatch(render('UserPromptSubmit'),/browse:\{/);
  assert.match(render('SessionStart'),/workspace\.attach then workspace\.read.*location.*browse:\{query:.*without browse/);
  p.assessmentContext={state:'changed',scope:'working-set-purpose',assessmentId:p.lastAssessment.dispatchId,changedFields:['purpose'],reason:'New focus'};
  const changed=render('UserPromptSubmit');
  assert.match(changed,/location.*browse:\{query:.*without browse/);
  assert.equal(decode(changed).workingSet.returnPoint,p.workingSet.returnPoint);
  assert.ok(Buffer.byteLength(changed)<=2048);
  p.subscription.enabled=false;
  for(const event of ['SessionStart','UserPromptSubmit'])assert.doesNotMatch(render(event),/browse:\{/);
});
