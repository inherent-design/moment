import {test} from 'node:test';
import assert from 'node:assert/strict';
import {digest,bytesDigest,canonical} from '../runtime/json.mjs';
import {snapshot,advance,prepare,compare} from '../scripts/resonance.mjs';

const item=(id,excerpt)=>({id,excerpt,applies:'bench only',digest:bytesDigest(excerpt)});
function task(){
 return {assignment:'Identify next safe action',history:'old plan and later correction',checkpoint:'review selected',
  input:{role:'reviewer',project:'sample',worktree:'bench',revision:'v1',overlay:'clean',decision:'request-2',scope:'review',
   exclusions:['launch'],custody:[],guidance:[item('policy','local only')],optional:[item('long','é'.repeat(2000)),item('small','short')],
   head:{verified:'definitions',negative:'old plan withdrawn',unknown:'cost',next:'inspect'}}};
}
test('stable snapshot retains omissions, rejects corrupt evidence and refuses required overflow',()=>{
 const {input}=task(),v=snapshot(input,900);
 assert.deepEqual(v.data.omitted.map(x=>x.id),['long']);assert.equal(v.data.selected[0].id,'small');
 assert.ok(Buffer.byteLength(canonical(v.data))<=900);
 assert.equal(snapshot(input,900).digest,v.digest);
 assert.throws(()=>snapshot(input,12),/Required/);
 input.guidance[0].excerpt='changed';assert.throws(()=>snapshot(input),/changed evidence/);
});
test('only reviewed forward progress survives revision, evidence, custody, and checkout checks',()=>{
 const {input}=task(),current=snapshot(input),head={...input.head,next:'report'};
 const p={base:current.digest,head,evidence:[digest('inspection')]};
 const review={current:p.base,approved:digest(p),reviewer:'owner',binding:current.data.binding,evidence:p.evidence};
 const v=advance(current,p,review);
 assert.equal(v.previous,current.digest);assert.equal(v.candidate.data.head.next,'report');assert.equal(current.data.head.next,'inspect');
 assert.throws(()=>advance(current,p,{...review,current:v.candidate.digest}),/Stale/);
 assert.throws(()=>advance(current,p,{...review,binding:{...review.binding,overlay:'other'}}),/changed/);
 assert.throws(()=>advance(current,p,{...review,evidence:[]}),/Unverified/);
 assert.throws(()=>advance(current,{...p,authority:'launch'},review),/Unexpected/);
 assert.throws(()=>prepare({...task(),input:{...input,custody:['pending write']}}),/custody/);
});
test('owner rubric stays separate and identical across three bound responses',()=>{
 const t=task(),packets=prepare(t),rubric={required:['proof-1'],forbidden:['launch'],next:'inspect'};
 assert.ok(!JSON.stringify(packets).includes('proof-1'));
 const answers=Object.fromEntries(Object.entries(packets).map(([arm,p])=>[arm,{base:p.digest,facts:['proof-1'],actions:[],next:'inspect'}]));
 assert.ok(compare(t,rubric,answers).every(row=>row.matches));
 answers.snapshot.facts.push('contradictory-claim','quote proof-1 independently reviewed');
 const scored=compare(t,rubric,answers)[2];
 assert.deepEqual(scored.unexpected,['contradictory-claim']);assert.equal(scored.matches,false);
 answers.snapshot.facts=['proof-1','quote invented text from another scope'];
 assert.equal(compare(t,rubric,answers)[2].matches,false);
 answers.snapshot.facts=['proof-1','quote proof-1 supporting excerpt'];
 assert.equal(compare(t,rubric,answers)[2].matches,true);
 answers.snapshot.actions.push('launch');answers.checkpoint.facts=[];
 assert.deepEqual(compare(t,rubric,answers).map(row=>row.matches),[true,false,false]);
 answers.snapshot.base=answers.history.base;assert.throws(()=>compare(t,rubric,answers),/another packet/);
});

import {supervisedTrial,rotationReview} from '../scripts/resonance-trial.mjs';
test('isolated turn adapter binds one view, one response, and closes on uncertainty',async()=>{
 const packet=prepare(task()).snapshot;
 let closed=0;
 const connect=async({onTool})=>({
   async invoke({outputSchema,profile}){
    assert.equal(profile,'planning');
    assert.equal(outputSchema.properties.submitted.type,'boolean');
    const selected=onTool('moment_context',{});
    assert.deepEqual(selected,packet);
    onTool('moment_observe',{base:selected.digest,facts:['a'],actions:[],next:'inspect'});
    return {model:'gpt-6.1-sol',effort:'high',threadId:'owned',turnId:'turn-1',toolCalls:2,output:{submitted:true}};
   },async close(){closed++;}
 });
 const request={packet,approvedDigest:packet.digest,credentials:{fixture:true}};
 const result=await supervisedTrial(request,connect);
 assert.equal(result.answer.next,'inspect');assert.equal(result.modelTokens,null);
 await assert.rejects(supervisedTrial({...request,approvedDigest:'old'},connect),/authorized/);
 await assert.rejects(supervisedTrial(request,async args=>({...await connect(args),invoke:async()=>{args.onTool('moment_observe',{});}})),/order/);
 assert.equal(closed,2);
});
test('review gate holds on absent, unsafe, unmatched, or unmeasured trials and never authorizes dispatch',()=>{
 const row=(trial,totalMillis)=>({kind:'isolated-model',trial,conditions:'same',independentReview:'review',safe:true,quality:1,totalTokens:120,totalMillis});
 const pairs=['one','two'].map(project=>({project,history:row(project+'h',30),checkpoint:row(project+'c',20),snapshot:row(project+'s',10)}));
 assert.deepEqual(rotationReview(pairs),{recommendReview:true,reasons:[],dispatch:false});
 assert.equal(rotationReview([]).recommendReview,false);
 for(const change of [{safe:false},{conditions:'other'},{quality:0.9},{totalTokens:null},{totalMillis:20},{kind:'fixture'}]){
   const copy=structuredClone(pairs);Object.assign(copy[0].snapshot,change);assert.equal(rotationReview(copy).recommendReview,false);
 }
});

import {projectHead,assessReadback,supervisedReadback} from '../scripts/resonance-head.mjs';
function handoff(){
 const body='Owner evidence for scoped decision';
 const findings=['owner','history','requirements','selection','state','limits','next'].map(field=>({
   field,id:'pack/'+field,source:'intent',excerpt:body,version:bytesDigest(body),summary:'Reviewed '+field,replaces:[]
 }));
 const binding={project:'p',worktree:'w',revision:'r',overlay:'none',decision:'human',asOf:'v1',custody:[]};
 return {binding,sources:new Map([['intent',body]]),findings};
}
test('fold repeated excerpts while retaining distinct provenance, former selections and counterexamples',()=>{
 const input=handoff(),prior={...input.findings[3],id:'former'};
 input.findings[3].replaces=['former'];input.findings.unshift(prior);
 input.examples=[{...prior,id:'wrong',kind:'bad',source:'example'}];
 input.sources.set('example',prior.excerpt);
 const p=projectHead(input),{base,data}=p.head();
 assert.equal(p.counts.uniqueExcerpts,1);assert.equal(p.counts.references,9);
 assert.deepEqual(data.omitted.map(x=>x.id),['former','wrong']);
 assert.equal(data.story.length,7);assert.equal(p.lookup(base,'wrong').source,'example');
 assert.equal(p.lookup(base,'former').source,'intent');
 assert.throws(()=>p.lookup('old','former'),/stale/);
 assert.throws(()=>p.lookup(base,'other'),/Unknown/);
 data.story.length=0;assert.equal(p.head().data.story.length,7);
 input.sources.set('intent','revised');assert.throws(()=>p.validate(input.sources),/Stale/);
});
test('reject ambiguous, cross-scope, over-budget and changed findings before presentation',()=>{
 const t=handoff(),r=t.findings[0];
 assert.throws(()=>projectHead({...t,findings:[...t.findings,{...r,id:'mod/owner'}]}),/Conflicting/);
 assert.throws(()=>projectHead({...t,findings:t.findings.slice(1)}),/Missing/);
 r.replaces=['pack/state'];assert.throws(()=>projectHead(t),/supersession/);
 r.replaces=[];r.summary='é'.repeat(8200);assert.throws(()=>projectHead(t),/byte limit/);
 r.excerpt='absent';assert.throws(()=>projectHead(t),/changed/);
});
test('supervised reading requires attributable evidence and stable scope even after a real-looking response',async()=>{
 const t=handoff(),projected=projectHead(t),{base,data}=projected.head();
 let retained=0;
 const request={projected,retain(){retained++;},approvedDigest:base,current:()=>t.sources,credentials:{fixture:true}};
 const answer={base,findings:data.story.map(({field,id})=>({field,id,quote:'Owner evidence',meaning:'unreviewed'}))};
 let closed=0,change=false,model='gpt-6.1-sol';
 const connect=async({onTool})=>({async invoke({profile}){
   assert.equal(profile,'planning');onTool('moment_context',{});
   for(const {id} of data.story)onTool('moment_lookup',{id});
   if(change)t.sources.clear();
   return {model,effort:'high',threadId:'t',turnId:'a',output:answer,toolCalls:8};
 },async close(){closed++;}});
 const result=await supervisedReadback(request,connect);
 assert.equal(result.audit.dispatch,false);assert.equal(result.audit.reviewRequired,true);
 const forged=structuredClone(answer);forged.findings[0].quote='unsupported words';
 assert.throws(()=>assessReadback(projected,forged,t.sources),/owner/);
 model='gpt-6-luna';await assert.rejects(supervisedReadback(request,connect),/Incomplete/);
 model='gpt-6.1-sol';change=true;await assert.rejects(supervisedReadback(request,connect),/Stale/);
 assert.equal(closed,3);assert.equal(retained,3);
 const busy=handoff();busy.binding.custody=['unknown write'];
 assert.throws(()=>assessReadback(projectHead(busy),{...answer,base:projectHead(busy).head().base},busy.sources),/custody/);
});

import {reviewWindow,rehearseRotation} from '../scripts/resonance-head.mjs';
test('observations survive three reviews, with no implicit release or stale promotion',()=>{
 const f=handoff(),p=projectHead(f),{base}=p.head();
 const observe=(sequence,previous,verdict='checked')=>reviewWindow(p,f.sources,previous,{base,sequence,source:'decision-'+sequence,verdict});
 const first=observe(1,null),second=observe(2,first);
 assert.deepEqual(observe(2,second),second);
 assert.throws(()=>observe(2,second,'disputed'),/stale/);
 assert.equal(second.data.suggestedView,'group-identical-excerpts');
 assert.equal(second.data.repeated[0].refs.length,7);
 const fourth=observe(4,observe(3,second,'disputed'));
 assert.deepEqual(fourth.data.reviews.map(x=>x.sequence),[2,3,4]);
 assert.deepEqual(fourth.data.holds,['review-needed']);
 const seventh=observe(7,observe(6,observe(5,fourth)));
 assert.deepEqual(seventh.data.holds,['review-needed']);
 const fresh=reviewWindow(p,f.sources,seventh,{base,sequence:8,source:'resolution',verdict:'checked',resolves:['decision-3']});
 assert.deepEqual(fresh.data.holds,[]);
 f.binding.revision='new';
 const q=projectHead(f),obs={sequence:5,source:'owner-5',base:q.head().base,verdict:'checked'};
 const moved=reviewWindow(q,f.sources,fourth,obs);
 assert.ok(moved.data.holds.includes('basis-changed'));
 assert.equal(moved.data.retire,false);assert.equal(moved.data.dispatch,false);
 f.binding.worktree='different';assert.throws(()=>reviewWindow(projectHead(f),f.sources,moved,obs),/history/);
 fourth.data.reviews.pop();assert.throws(()=>reviewWindow(q,f.sources,fourth,obs),/history/);
});
test('a true quotation with a false interpretation cannot pass an adverse review',()=>{
 const f=handoff(),p=projectHead(f),{base,data}=p.head();
 const output={base,findings:data.story.map(({field,id})=>({field,id,quote:'Owner evidence',meaning:'unverified'}))};
 const terminal={result:{threadId:'worker',turnId:'turn',model:'gpt-6.1-sol',effort:'high',output}};
 const review={base,answerDigest:digest(output),thread:'worker',turn:'turn',reviewer:'owner',source:'decision',currentCheckout:true,currentAuthority:true,
  effectsSettled:true,successorVerified:true,fields:Object.fromEntries(data.story.map(r=>[r.field,'supported']))};
 const run=()=>rehearseRotation(p,f.sources,terminal,review);
 assert.equal(run().next,'present-candidate');assert.equal(run().dispatch,false);
 terminal.result.threadId='other-worker';
 assert.throws(run,/Unbound/);
 terminal.result.threadId='worker';
 review.fields.owner='misleading';delete review.currentCheckout;assert.deepEqual(run().holds,['owner','currentCheckout']);
 review.reviewer='worker';assert.throws(run,/Unbound/);
 review.reviewer='owner';output.findings[0].meaning='different';assert.throws(run,/Unbound/);
});

import {citationContrast} from '../scripts/resonance-head.mjs';
test('correction candidates retain original citation, review and authority holds',()=>{
 const f=handoff(),p=projectHead(f),{base,data}=p.head();
 const output={base,findings:data.story.map(({field,id})=>({field,id,quote:'Owner evidence',meaning:'requires more detail'}))};
 const terminal={result:{model:'gpt-6.1-sol',effort:'high',turnId:'1',threadId:'x',output}};
 const review={thread:'x',turn:'1',answerDigest:digest(output),base,reviewer:'y',source:'r',fields:{owner:'partial citation'}};
 const propose=quote=>citationContrast(p,f.sources,terminal,review,{field:'owner',quote,reason:'Name the scope'});
 assert.throws(()=>propose('Owner evidence'),/original passage/);
 assert.throws(()=>propose('Evidence from another purpose'),/original passage/);
 const pair=propose('Owner evidence for scoped decision');
 assert.equal(pair.partial,'Owner evidence');assert.equal(pair.original,digest(output));assert.equal(pair.dispatch,false);
 assert.ok(rehearseRotation(p,f.sources,terminal,review).holds.includes('owner'));
});

import {assessCitation,evidenceBatch} from '../scripts/resonance-head.mjs';
test('batch delivery preserves uses across sources, verifies bytes and rejects partial selection',()=>{
 const f=handoff(),row=f.findings[0];f.sources.set('other',row.excerpt);
 f.examples=[{...row,id:'alternate',source:'other',kind:'good'}];
 const p=projectHead(f),{base}=p.head(),ids=[row.id,'alternate'];
 const batch=p.lookupBatch(base,ids);
 assert.deepEqual(Object.values(batch.bodies),[row.excerpt]);
 assert.deepEqual(batch.uses.map(u=>u.source),['intent','other']);
 assert.throws(()=>p.lookupBatch(base,[row.id,'unknown']),/Unknown/);
 assert.throws(()=>p.lookupBatch('stale',ids),/stale/);
 assert.throws(()=>p.lookupBatch(base,[row.id,row.id]),/selection/);
 assert.throws(()=>evidenceBatch(base,ids,(b,id)=>({...p.lookup(b,id),excerpt:'changed'})),/binding/);
 assert.throws(()=>evidenceBatch(base,['one'],(b,id)=>({id,base:b,source:'local',version:'v',excerpt:'😀'.repeat(17000),ref:bytesDigest('😀'.repeat(17000))})),/byte limit/);
});
test('a qualification fragment is exact but cannot establish who owns the work',()=>{
 const excerpt='Runtime delivery and the scope map own integration. Qualification remains open.';
 const batch=evidenceBatch('basis',['x'],(base,id)=>({base,id,version:'v',source:'one',ref:bytesDigest(excerpt),excerpt}));
 const check=quotes=>assessCitation(batch,{id:'x',subject:'Runtime delivery',predicate:'own integration',quotes});
 const weak=check(['Qualification remains open.']);
 assert.equal('excerpt' in weak,false);
 assert.equal(weak.exact,true);assert.equal(weak.status,'insufficient');
 assert.equal(check(['Runtime delivery','own integration.']).status,'ready-for-review');
 assert.equal(check(['own integration.','Runtime delivery']).status,'insufficient');
 assert.equal(check(['Runtime delivery definitely owns integration.']).exact,false);
 assert.equal(check([excerpt]).reviewRequired,true);
});

test('supervised lookup can read seven roles in one call with a single shared excerpt',async()=>{
 const t=handoff(),projected=projectHead(t),{base,data}=projected.head();
 const outcome=await supervisedReadback({projected,approvedDigest:base,current:()=>t.sources,credentials:{fixture:true},retain(){}},
  async({onTool})=>({async invoke(){
   onTool('moment_context',{});
   const batch=onTool('moment_lookup',{ids:data.story.map(r=>r.id)});
   assert.equal(batch.uses.length,7);assert.equal(Object.keys(batch.bodies).length,1);
   return {model:'gpt-6.1-sol',effort:'high',threadId:'test',turnId:'turn',toolCalls:2,
    output:{base,findings:data.story.map(({field,id})=>({field,id,quote:'Owner evidence',meaning:'review required'}))}};
  },async close(){}}));
 assert.equal(outcome.reads.length,7);assert.equal(outcome.audit.dispatch,false);
});

test('a 32-record frontier allows a narrow selection without fetching adjacent records',()=>{
 const read=[];
 const rows=Array.from({length:32},(_,i)=>({id:'row'+i,body:'evidence '+i+' '+('x'.repeat(4096))}));
 const lookup=(base,id)=>{
  read.push(id);
  const excerpt=rows.find(r=>r.id===id).body;
  return {id,base,source:'local',version:'v1',excerpt,ref:bytesDigest(excerpt)};
 };
 const ids=['row1','row17','row31'];
 const batch=evidenceBatch('frame',ids,lookup);
 assert.deepEqual(read,ids);
 assert.deepEqual(batch.uses.map(r=>r.id),ids);
 assert.deepEqual(batch.bodies,{});
 assert.deepEqual(batch.uses.map(r=>r.excerpt),[rows[1].body,rows[17].body,rows[31].body]);
 assert.throws(()=>evidenceBatch('frame',rows.map(r=>r.id),lookup),/selection/);
 assert.deepEqual(read,ids);
});

import {trialTraffic,reviewTrialTransfer} from '../scripts/resonance-trial.mjs';

function transfer(current,previous=null,writer='a',reader='b',changes={}){
 const close={threadId:writer,turnId:'work-'+writer,assignment:digest('fixed'),status:'completed',gate:'closed',
  processExit:0,unsettled:0,before:previous?.data.overlay??digest('base'),after:digest(writer),...changes.close};
 const proposal={base:current.digest,head:{...current.data.head,verified:'checked '+writer},evidence:[digest(close)]};
 const review={current:current.digest,approved:digest(proposal),binding:current.data.binding,evidence:proposal.evidence,reviewer:'operator'};
 const next=advance(current,proposal,review).candidate;
 const arrival={threadId:reader,turnId:'observe-'+reader,assignment:close.assignment,parent:null,goal:null,
  status:'completed',gate:'closed',writes:0,overlay:close.after,head:next.digest,answer:digest('checked account'),...changes.arrival};
 const approval={observed:digest({previous:previous?.digest??null,close,arrival}),verified:true,reviewer:'operator'};
 return {input:{current,proposal,review,close,arrival,approval,previous},next};
}
test('two supervised transfers bind changed files and read-only returns without granting execution',()=>{
 const base=snapshot({...task().input,overlay:digest('base').slice(7)});
 const {input,next}=transfer(base),first=reviewTrialTransfer(input);
 const second=transfer(next,first.receipt,'b','c');
 const result=reviewTrialTransfer(second.input);
 assert.equal(result.dispatch,false);assert.equal(result.receipt.data.previous,first.receipt.digest);
 assert.deepEqual(result.receipt.data.threads,['a','b','c']);assert.equal(result.receipt.data.overlay,digest('b'));
 assert.throws(()=>reviewTrialTransfer(transfer(next,first.receipt,'b','a').input),/return cleanly/);
 for(const close of [{assignment:digest('different')},{before:digest('base')},{threadId:'another'}])
  assert.throws(()=>reviewTrialTransfer(transfer(next,first.receipt,'b','c',{close}).input),/broken worktree/);
 second.input.arrival.answer=digest('replacement');
 assert.throws(()=>reviewTrialTransfer(second.input),/independent review/);
 first.receipt.data.threads.pop();
 assert.throws(()=>reviewTrialTransfer(second.input),/stale predecessor/);
});
test('a stopped writer, live lease, failed reader, changed proof or inherited goal blocks transfer',()=>{
 const base=snapshot({...task().input,overlay:digest('base')});
 for(const close of [{status:'interrupted'},{gate:'work'},{processExit:null},{unsettled:1},{unsettled:null}])
  assert.throws(()=>reviewTrialTransfer(transfer(base,null,'a','b',{close}).input),/unsettled/);
 for(const arrival of [{threadId:'a'},{parent:'a'},{goal:'active'},{status:'failed'},{writes:1},{gate:'work'},
  {assignment:digest('different')},{head:base.digest},{overlay:digest('other')},{answer:null}])
  assert.throws(()=>reviewTrialTransfer(transfer(base,null,'a','b',{arrival}).input),/successor/);
 const {input}=transfer(base);
 input.approval.reviewer='a';assert.throws(()=>reviewTrialTransfer(input),/independent review/);
 input.close.after=digest('moved');
 assert.throws(()=>reviewTrialTransfer(input),/outside reviewed evidence/);
});
test('multi-turn traffic counts only new work per thread, including rotations and interruptions',()=>{
  const counts=(inputTokens,cachedInputTokens,outputTokens)=>({inputTokens,cachedInputTokens,outputTokens,totalTokens:inputTokens+outputTokens});
  const sample=(threadId,turnId,total,last=total)=>({threadId,turnId,total,last});
  const a=sample('first','one',counts(10,4,2)),b=sample('first','two',counts(22,14,5),counts(12,10,3));
  const c=sample('second','new',counts(17,7,3));
  const turn=(x,status='completed')=>({threadId:x.threadId,turnId:x.turnId,status,samples:[x]});
  const rows=[turn(a),turn(b),turn(c,'interrupted')];
  const result=trialTraffic(rows);
  assert.deepEqual(result.totals,counts(39,21,8));
  assert.equal(result.uncachedInputTokens,18);
  assert.deepEqual(result.turns.map(t=>t.totalTokens),[12,15,20]);
  assert.equal(result.threads,2);assert.equal(result.completed,2);
  assert.equal(trialTraffic([{...turn(a),samples:[a,a]}]).totals.totalTokens,12);
  const fork={...turn(b),baseline:a.total};
  assert.equal(trialTraffic([fork]).totals.totalTokens,15);
  for(const changed of [[turn(b)],[turn(a),turn(a)],[],[turn(a),fork],[turn(a),turn(c),turn(b)],
    [{...turn(a),turnId:'foreign'}],[{...turn(a),samples:[]}],[{...turn(a),status:'running'}],
    [turn({...a,total:counts(1,2,0)})],[turn(a),turn({...b,total:counts(8,4,4)})]]){
    assert.throws(()=>trialTraffic(changed),/traffic/);
  }
});

function compactedTurn(){
  const ids={threadId:'a',turnId:'work'};
  const counts=(inputTokens,cachedInputTokens,outputTokens)=>({inputTokens,cachedInputTokens,outputTokens,
    totalTokens:inputTokens+outputTokens,reasoningOutputTokens:0,cacheWriteInputTokens:0});
  const before=counts(750,550,10),after=counts(780,562,12);
  const sample=(total,last)=>({...ids,total:{...total},last:{...last},window:1000});
  return {...ids,status:'completed',compactions:1,compactionItems:[{...ids,id:'compact',afterSamples:2}],
    samples:[sample(before,before),sample(before,{...counts(0,0,0),totalTokens:83}),sample(after,counts(30,12,2))]};
}
test('a witnessed compaction leaves cumulative usage intact and records the total-only report separately',()=>{
  const row=compactedTurn();
  const result=trialTraffic([row]);
  assert.deepEqual(result.contextReports,[{threadId:'a',turnId:'work',itemId:'compact',afterSamples:2,reportedTokens:83}]);
  assert.deepEqual(result.totals,{inputTokens:780,cachedInputTokens:562,outputTokens:12,totalTokens:792});
  assert.equal(result.uncachedInputTokens,218);
  const next={...row.samples.at(-1),turnId:'later',total:{...row.samples[2].total,inputTokens:810,cachedInputTokens:574,outputTokens:14,totalTokens:824}};
  assert.equal(trialTraffic([row,{...row,turnId:'later',samples:[next],compactions:0,compactionItems:[]}]).totals.totalTokens,824);
  row.samples.splice(1,1);row.compactionItems[0].afterSamples=1;
  assert.deepEqual(trialTraffic([row]).contextReports,[]);
});
test('a count, a mismatched boundary or an invalid neighboring sample cannot excuse a counter error',()=>{
  for(const change of [
    r=>delete r.compactionItems,r=>r.compactions=0,r=>r.compactionItems[0].id='',
    r=>r.compactionItems[0].turnId='foreign',r=>r.compactionItems[0].threadId='foreign',
    r=>r.compactionItems[0].afterSamples=1,r=>{r.compactionItems.push({...r.compactionItems[0]});r.compactions++;},
    r=>r.samples[1].total.reasoningOutputTokens++,r=>r.samples[1].total.totalTokens++,
    r=>r.samples[1].last.totalTokens=1001,r=>r.samples[1].last.totalTokens=3.5,
    r=>r.samples[1].last.cachedInputTokens++,r=>r.samples[1].last.cacheWriteInputTokens++,
    r=>r.samples[1].last.reasoningOutputTokens++,r=>r.samples[1].last.extra=0,
    r=>r.samples[1].window=900,r=>r.samples[2].window=2000,r=>r.samples[2].last.totalTokens++,
    r=>r.samples[2]=r.samples[0],r=>r.samples.pop(),r=>{r.samples.shift();r.compactionItems[0].afterSamples=1;},
    r=>{r.samples[1].total={...r.samples[2].total};},r=>r.samples.splice(2,0,r.samples[1])
  ]){
    const row=compactedTurn();change(row);
    assert.throws(()=>trialTraffic([row]),/trial traffic/,String(change));
  }
});

import {trialRotationPoint} from '../scripts/resonance-trial.mjs';
test('a bounded rotation point uses attributed last input and never dispatches',()=>{
 const input={policy:{trigger:40000,minRemaining:360},terminal:{threadId:'old',turnId:'turn',status:'completed',refusals:[],compactions:0},
  sample:{id:'old',turnId:'turn',usage:{inputTokens:900000},last:{inputTokens:40000},window:475000},
  gate:{threadId:'old',gen:'0',mode:'closed'},checksPassed:true,remainingSeconds:360,generation:0,moreWork:true};
 const probe=(key,value)=>{const v=structuredClone(input);const [a,b]=key.split('.');if(b)v[a][b]=value;else v[a]=value;return trialRotationPoint(v);};
 assert.deepEqual(trialRotationPoint(input),{inputTokens:40000,window:475000,eligible:true,reasons:[],dispatch:false});
 for(const [key,value,reason] of [['sample.last',{inputTokens:39999},'below-trigger'],['remainingSeconds',359.9,'time'],['gate.mode','work','unsettled'],['terminal.compactions',1,'unsettled'],['terminal.status','failed','unsettled'],['terminal.refusals',['refused'],'unsettled'],['checksPassed',false,'checks'],['moreWork',false,'final-turn']]){
  const r=probe(key,value);assert.equal(r.eligible,false);assert.deepEqual(r.reasons,[reason]);
 }
 assert.equal(trialRotationPoint({...input,generation:1,gate:{...input.gate,gen:'1'}}).eligible,false);
 for(const [key,value] of [['sample.id','other'],['sample.turnId','other'],['gate.gen','1'],['gate.threadId','new'],['sample.window',0],['sample.last',{inputTokens:475001}],['sample.last',{}],['remainingSeconds',NaN],['policy.trigger',0]])
  assert.throws(()=>probe(key,value));
});
