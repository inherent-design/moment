import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {buildHousekeepingIndex,artifactKey} from '../runtime/housekeeping-index.mjs';
import {housekeepingDecision,housekeepingCapacity,housekeepingAcquire,housekeepingPressure} from '../runtime/semantic-core.mjs';
import {digest} from '../runtime/json.mjs';

test('executed pressure hysteresis retains its middle state with exact large counters and rejects malformed observations',()=>{
 for(const active of [false,true]){
  assert.equal(housekeepingPressure({active,available:10,low:10,target:20}),true);
  assert.equal(housekeepingPressure({active,available:20,low:10,target:20}),false);
  assert.equal(housekeepingPressure({active,available:15,low:10,target:20}),active);
  assert.equal(housekeepingPressure({active,available:4294967297,low:4294967296,target:4294967298}),active);
  assert.equal(housekeepingPressure({active,available:Number.MAX_SAFE_INTEGER,low:Number.MAX_SAFE_INTEGER-1,target:Number.MAX_SAFE_INTEGER}),false);
 }
 for(const changed of [{active:1},{available:-1},{low:21},{target:Number.MAX_SAFE_INTEGER+1},{extra:true}])assert.throws(()=>housekeepingPressure({active:false,available:15,low:10,target:20,...changed}),error=>error.code==='INVALID_ARGUMENT');
});

const systemId=randomUUID(),contextId=randomUUID(),projectId=randomUUID();
const fixture=(order,{current=false,state='completed',role='environment',dependencies=[],parent}={})=>{
  const target={systemId,contextId,incidentId:randomUUID()},id=randomUUID();
  const payload={id:'input',path:'captures/input.jar',kind:'cache',bytes:7,digest:'sha256:'+'1'.repeat(64),pins:[],dependencies:[],requiredBy:[],availability:{kind:'present'}};
  const manifest={formatVersion:1,id:randomUUID(),target,generation:1,run:{id,category:'qualification',projectId,state,current,order,pins:[],dependencies:[]},provenance:{dirtyInputDigests:[],tools:[],commands:[],environment:[],outcomes:[],limitations:[]},claims:[],payloads:[payload],continuation:{summary:'Useful result',unresolved:[]},evidence:{sources:[],method:'Owned fixture',artifactDigests:[]}};
  const experiment={formatVersion:1,id,target,manifestDigest:digest(manifest),...(parent?{parent}:{}),artifacts:[{id:'input',role}],resumption:{question:'Does the candidate work?',outcome:'Observed fixture result; not a production claim',nextAction:'Run the next discriminator',unresolved:[],inputs:[],witnesses:[],dependencies,recipe:['Run owned fixture'],replayability:'rebuild-with-effort',limitations:['Exact retired environment replay will not be retained.']},evidence:manifest.evidence};
  return {experiment,manifest,payloads:[payload],sealed:true};
};
const facts={role:'environment',protected:false,selected:false,terminal:true,sealed:true,coverage:true,required:false,readers:false,policy:true,evidence:true,loss:true};

test('superseded terminal experiment is reducible while its parent remains open',()=>{
  const parent={systemId,contextId,incidentId:randomUUID()};
  const old=fixture(1,{parent}),newer=fixture(2,{parent}),latest=fixture(3,{parent});
  const index=buildHousekeepingIndex([old,newer,latest],{complete:true});
  assert.equal(index.complete,true);
  assert.equal(index.items.find(x=>x.key===artifactKey(old.experiment.target,'input')).selected,false);
  assert.equal(index.items.find(x=>x.key===artifactKey(latest.experiment.target,'input')).selected,true);
  assert.equal(housekeepingDecision(facts),'HousekeepingCandidate');
  assert.equal(parent.incidentId,old.experiment.parent.incidentId);
});

test('current package needs its environment but not every terminal staging file',()=>{
  const current=fixture(1,{current:true,role:'staging'});
  const index=buildHousekeepingIndex([current],{complete:true});
  assert.equal(index.items[0].selected,true);
  assert.equal(index.items[0].required,false);
  assert.equal(housekeepingDecision({...facts,selected:true,role:'staging'}),'HousekeepingCandidate');
  assert.equal(housekeepingDecision({...facts,selected:true}),'HousekeepingKeepSelected');
  assert.equal(housekeepingDecision({...facts,terminal:false}),'HousekeepingKeepActive');
});

test('runtime dependency retains an old input transitively while historical mention does not',()=>{
  const old=fixture(1),next=fixture(2),current=fixture(3,{current:true});
  next.experiment.resumption.dependencies=[{target:old.experiment.target,payloadId:'input',use:'runtime'}];
  current.experiment.resumption.dependencies=[{target:next.experiment.target,payloadId:'input',use:'runtime'}];
  const index=buildHousekeepingIndex([old,next,current],{complete:true});
  assert.ok(index.items.every(x=>x.required));
  current.experiment.resumption.dependencies[0].use='mention';
  const mentioned=buildHousekeepingIndex([old,next,current],{complete:true});
  assert.equal(mentioned.items.find(x=>x.key===artifactKey(old.experiment.target,'input')).required,false);
  assert.equal(mentioned.items.find(x=>x.key===artifactKey(next.experiment.target,'input')).required,false);
  assert.ok(mentioned.mentions.length>0);
});

test('original claims, witnesses and protected legacy payloads remain required despite a misleading role',()=>{
  const old=fixture(1,{role:'staging'}),next=fixture(2),latest=fixture(3);
  old.payloads[0].path='captures/client/saves/World/level.dat';
  old.experiment.manifestDigest=digest(old.manifest);
  const index=buildHousekeepingIndex([old,next,latest],{complete:true});
  assert.equal(index.items.find(x=>x.key===artifactKey(old.experiment.target,'input')).protected,true);
  assert.equal(housekeepingDecision({...facts,role:'world'}),'HousekeepingKeepProtected');
  old.payloads[0].path='captures/input.jar';
  old.manifest.claims=[{id:'negative',summary:'Unique observed negative',outcome:'observed',sources:[],payloadIds:['input'],limitations:[]}];
  old.experiment.manifestDigest=digest(old.manifest);
  assert.equal(buildHousekeepingIndex([old,next,latest],{complete:true}).items[0].required,true);
  old.manifest.claims=[];old.experiment.artifacts[0].role='witness';
  old.experiment.manifestDigest=digest(old.manifest);
  assert.equal(buildHousekeepingIndex([old,next,latest],{complete:true}).items[0].required,true);
});

test('changed capture basis refuses stale indexing and missing run dependencies remain explicit gaps',()=>{
  const a=fixture(1,{current:true});a.manifest.run.dependencies=['unavailable-run'];
  assert.throws(()=>buildHousekeepingIndex([a],{complete:true}),error=>error.code==='REVISION_CONFLICT');
  a.experiment.manifestDigest=digest(a.manifest);
  const index=buildHousekeepingIndex([a],{complete:true});
  assert.equal(index.complete,false);assert.match(index.gaps[0].reason,/Required run/);
});

test('an explicit original witness remains required even from an otherwise unselected package',()=>{
  const a=fixture(1),b=fixture(2),c=fixture(3);
  a.experiment.resumption.witnesses=[{artifact:{target:a.experiment.target,payloadId:'input'},rationale:'Only original failing transformation remains here'}];
  const index=buildHousekeepingIndex([a,b,c],{complete:true});
  assert.equal(index.items.find(x=>x.key===artifactKey(a.experiment.target,'input')).required,true);
});

test('protected and required containers retain selected descendants without relying on leaf role names',()=>{
  const a=fixture(1,{role:'world'}),b=fixture(2),c=fixture(3),member={...a.payloads[0],id:'member',path:'captures/group/generated.jar',parentTree:'input'};
  const tree={...a.payloads[0],path:'captures/group',kind:'tree',availability:{kind:'members'},membership:{files:1,pages:[{index:0,digest:'sha256:'+'3'.repeat(64),record:{systemId,contextId,id:randomUUID()}}]}};
  a.payloads=[tree,member];a.manifest={...a.manifest,formatVersion:2,payloads:[tree]};a.experiment.artifacts.push({id:'member',role:'staging'});a.experiment.manifestDigest=digest(a.manifest);
  let index=buildHousekeepingIndex([a,b,c],{complete:true});
  assert.equal(index.items.find(x=>x.id==='member').protected,true);
  a.experiment.artifacts[0].role='witness';
  index=buildHousekeepingIndex([a,b,c],{complete:true});
  assert.equal(index.items.find(x=>x.id==='member').required,true);
});

test('operator exclusions are explicit private inputs rather than project identities embedded in the product',()=>{
  const a=fixture(1,{role:'staging'});
  const index=buildHousekeepingIndex([a],{complete:true,excludedTargets:[a.experiment.target]});
  assert.equal(index.items[0].protected,true);assert.equal(index.items[0].required,true);
});

test('missing or inaccessible dependencies and incomplete scope cannot prove non-use',()=>{
  const a=fixture(1,{current:true});
  a.experiment.resumption.dependencies=[{target:{systemId,contextId:randomUUID(),incidentId:randomUUID()},payloadId:'missing',use:'runtime'}];
  const index=buildHousekeepingIndex([a],{complete:true});
  assert.equal(index.complete,false);assert.equal(index.gaps.length,1);
  assert.equal(housekeepingDecision({...facts,coverage:index.complete}),'HousekeepingDeferCoverage');
  assert.equal(buildHousekeepingIndex([fixture(1)],{complete:false}).complete,false);
});

test('cycles terminate, duplicate artifact identities refuse, and withdrawn/unknown evidence is not inferred',()=>{
  const a=fixture(1),b=fixture(2,{current:true});
  a.experiment.resumption.dependencies=[{target:b.experiment.target,payloadId:'input',use:'runtime'}];
  b.experiment.resumption.dependencies=[{target:a.experiment.target,payloadId:'input',use:'runtime'}];
  const index=buildHousekeepingIndex([a,b],{complete:true});assert.equal(index.items.filter(x=>x.required).length,2);
  assert.throws(()=>buildHousekeepingIndex([a,a],{complete:true}),error=>error.code==='INVALID_ARGUMENT'||error.code==='IDENTITY_CONFLICT');
  assert.equal(housekeepingDecision({...facts,evidence:false}),'HousekeepingDeferEvidence');
  assert.equal(housekeepingDecision({...facts,role:'unknown'}),'HousekeepingDeferClassification');
  assert.equal(housekeepingDecision({...facts,loss:false}),'HousekeepingDeferLoss');
  assert.equal(housekeepingDecision({...facts,readers:true}),'HousekeepingDeferReaders');
});

test('space reservation uses checked arithmetic and acquisition excludes writers and retiring groups',()=>{
  assert.equal(housekeepingCapacity(100,[30,20,40]),true);
  assert.equal(housekeepingCapacity(100,[30,20,51]),false);
  assert.equal(housekeepingCapacity(Number.MAX_SAFE_INTEGER,[Number.MAX_SAFE_INTEGER,1]),false);
  assert.throws(()=>housekeepingCapacity(100,[-1]),/nonnegative/);
  assert.equal(housekeepingAcquire({held:true,writer:false,retiring:false,write:false}),true);
  for(const write of [true,false])assert.equal(housekeepingAcquire({held:false,writer:false,retiring:true,write}),false);
  assert.equal(housekeepingAcquire({held:true,writer:false,retiring:false,write:true}),false);
  assert.equal(housekeepingAcquire({held:false,writer:false,retiring:false,write:true}),true);
});

test('a paged cohort inherits its root role while member witnesses and protected paths retain their obligations',()=>{
 const a=fixture(1,{role:'staging'}),b=fixture(2),c=fixture(3),leaf=a.payloads[0];
 const members=Array.from({length:400},(_,i)=>({...leaf,id:'member-'+i,path:'captures/group/'+i+'.jar',parentTree:'input'}));
 members[2].path='captures/group/saves/level.dat';
 const tree={...leaf,path:'captures/group',kind:'tree',bytes:2800,availability:{kind:'members'},membership:{files:400,pages:Array.from({length:7},(_,index)=>({index,digest:'sha256:'+'3'.repeat(64),record:{systemId,contextId,id:randomUUID()}}))}};
 a.payloads=[tree,...members];a.manifest={...a.manifest,formatVersion:2,payloads:[tree]};a.experiment.artifacts.push({id:'member-1',role:'witness'});a.experiment.manifestDigest=digest(a.manifest);
 const index=buildHousekeepingIndex([a,b,c],{complete:true});
 assert.equal(index.complete,true);assert.equal(index.frontier[0].payloadIds.length,401);
 assert.equal(index.items.find(x=>x.id==='member-0').role,'staging');assert.equal(index.items.find(x=>x.id==='member-0').required,false);
 assert.equal(index.items.find(x=>x.id==='member-1').required,true);assert.equal(index.items.find(x=>x.id==='member-2').protected,true);
 assert.throws(()=>buildHousekeepingIndex([{...a,payloads:Array(4225).fill(leaf)}],{complete:true}),error=>error.code==='LIMIT_EXCEEDED');
});

test('explicit support and pin obligations remain roots when their declaring experiment is no longer selected',()=>{
 for(const use of ['support','pin']){
  const a=fixture(1,{role:'staging'}),b=fixture(2,{role:'staging'}),c=fixture(3,{role:'staging'});
  a.experiment.resumption.dependencies=[{target:b.experiment.target,payloadId:'input',use}];
  const index=buildHousekeepingIndex([a,b,c],{complete:true});
  assert.equal(index.items.find(x=>x.key===artifactKey(a.experiment.target,'input')).selected,false);
  assert.equal(index.items.find(x=>x.key===artifactKey(b.experiment.target,'input')).required,true,use);
 }
});
