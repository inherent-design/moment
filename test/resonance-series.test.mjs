import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {digest,bytesDigest} from '../runtime/json.mjs';
import {advance,snapshot} from '../scripts/resonance.mjs';
import {reviewTrialTransfer} from '../scripts/resonance-trial.mjs';
import {comparisonSeries,comparisonBasis,reviewConditions,watchParticipants,checkpoints,conditions} from '../scripts/resonance-series.mjs';

const assignment=digest('same brief'),overlay=digest('same dirty checkout');
const rows=()=>conditions.map(condition=>{
  const aided=condition!=='plain';
  return {condition,checkout:condition,codexHome:'home-'+condition,threadId:condition,assignment,overlay,
    guidance:digest('guidance'),cache:digest('seed'),products:digest('same products'),checks:digest('same cases'),
    commonTools:digest('same tools'),permissions:digest('same permissions'),model:'fixture',effort:'high',version:'same',
    isolated:true,build:true,baseline:true,account:true,telemetry:true,budget:true,priorHistory:false,
    store:aided?'store-'+condition:null,moment:aided?digest('installed'):null,tools:aided?digest('tools'):null,
    hookContract:aided?digest('hooks'):null,provider:aided?digest('provider'):null,momentHooks:aided?9:0,
    momentTools:aided?5:0,trusted:aided,attached:aided,enrolled:aided,delivered:aided,assessed:aided};
});
function bench(window='long'){
  let time=0;
  const journal=[];
  const pilotReview={basis:comparisonBasis(rows()),passed:true,reviewer:'fixture',evidence:digest('pilot')};
  const run=comparisonSeries(rows(),{window,pilotReview,now:()=>time,append:x=>{journal.push(x);return true;}});
  return {...run,journal,at:t=>{time=t;}};
}
const sample=(n=1)=>({type:'sample',evidence:digest(n),metrics:{activeMs:n,buildMs:null,waitMs:0,handoffMs:0,
  toolFailures:0,repeatedReadBytes:null,memoryInputTokens:null,memoryCachedTokens:null,memoryOutputTokens:null,
  reviewInputTokens:null,reviewCachedTokens:null,reviewOutputTokens:null}});
const usage=(n,c=0,o=2)=>({inputTokens:n,cachedInputTokens:c,outputTokens:o,totalTokens:n+o});
function turn(threadId,turnId,last,total=last){
  return {type:'turn',row:{threadId,turnId,status:'completed',compactions:0,samples:[{threadId,turnId,total,last,window:1000}]}};
}

test('no baseline substitution, unsupported hooks, unmetered work, or paid run by implication',()=>{
  assert.deepEqual(reviewConditions(rows()),{issues:[],ready:true});
  for(const [i,key,value] of [[0,'momentHooks',1],[0,'momentTools',1],[0,'store','unexpected'],[2,'store','store-continuous'],
    ...['trusted','attached','enrolled','delivered','assessed'].map(key=>[0,key,true]),[0,'assessed',undefined],
    [1,'enrolled',false],[1,'trusted',false],[2,'delivered',false],[2,'assessed',false],[0,'priorHistory',true],
    [0,'isolated',false],[1,'account',false],[2,'budget',false],[2,'baseline',false],[1,'telemetry',false],
    [1,'overlay',digest('drift')],[2,'checks',digest('substitute')],[1,'provider',null],[0,'cache',null],
    [0,'checkout','continuous'],[1,'threadId','plain'],[2,'model','fallback'],[0,'condition','rotation']]){
    const r=rows();r[i][key]=value;
    assert.equal(reviewConditions(r).ready,false,key);
    assert.throws(()=>comparisonSeries(r,{}),/Refused comparison/);
  }
});
test('unexpected memory usage in the plain condition invalidates further comparison',()=>{
  const b=bench();b.at(1000);
  const first=sample();first.metrics.memoryInputTokens=0;
  b.observe('plain',first);
  const bad=sample();bad.metrics.memoryInputTokens=1;
  assert.throws(()=>b.observe('plain',bad),/Unexpected memory-provider/);
  assert.equal(b.signal.aborted,true);
  assert.equal(b.journal.filter(r=>r.type==='sample').length,1);
});
test('a pilot stops after fifteen minutes and cannot promote itself to a long run',()=>{
  let time=0;
  const config={now:()=>time,append:()=>true},pilot=comparisonSeries(rows(),config);
  time=900000;pilot.tick();
  assert.deepEqual(pilot.signal.reason,{reason:'time-limit',elapsedMs:900000});
  const options={...config,window:'long'};
  assert.throws(()=>comparisonSeries(rows(),options),/pilot review/);
  const pilotReview={basis:comparisonBasis(rows()),passed:true,reviewer:'fixture',evidence:digest('result')};
  const changed=rows().map(x=>({...x,assignment:digest('new brief')}));
  assert.throws(()=>comparisonSeries(changed,{...options,pilotReview}),/pilot review/);
  assert.throws(()=>comparisonSeries(rows(),{...options,pilotReview:{...pilotReview,passed:false}}),/pilot review/);
  assert.equal(comparisonSeries(rows(),{...options,pilotReview}).signal.aborted,false);
});
test('separate findings preserve a regression, a recovery and actual late observation times',()=>{
  const b=bench();
  b.at(5);b.observe('continuous',turn('continuous','a',usage(770,100)));
  b.at(7);const t=turn('continuous','b',usage(400,200),usage(1170,300,4));
  t.row.compactions=1;b.observe('continuous',t);
  const finding={type:'finding',question:'Does the consumer work?',revision:digest('bad'),outcome:'fail',evidence:digest('failure')};
  b.observe('continuous',finding);b.at(10);b.observe('continuous',{...finding,revision:digest('good'),outcome:'pass',evidence:digest('result')});
  b.at(312345);b.observe('continuous',sample(3));b.observe('plain',sample());
  const [a,c]=b.journal.filter(x=>x.type==='sample');
  assert.equal(a.uncachedInput,870);assert.equal(a.cachedInput,300);assert.equal(a.output,4);
  assert.equal(a.compactions,1);assert.equal(a.failedChecks,1);assert.equal(a.rotations,0);
  assert.equal(a.metrics.repeatedReadBytes,null);assert.equal(a.elapsedMs,312345);assert.equal(c.throughTurn,null);
  assert.deepEqual(b.journal.filter(x=>x.type==='finding').map(x=>x.outcome),['fail','pass']);
  assert.ok(b.journal.every(x=>!('score' in x)&&!('rank' in x)&&!('weight' in x)));
  assert.equal(b.signal.aborted,false);
});
test('post-compaction input determines rotation pressure and a missing witness stops the comparison',()=>{
  const b=bench(),event=turn('rotation','work',usage(910,800));
  const {row}=event,first=row.samples[0];
  row.compactions=1;
  row.compactionItems=[{threadId:'rotation',turnId:'work',id:'compact',afterSamples:2}];
  row.samples.push({...first,last:{...usage(0,0,0),totalTokens:810}},
    {...first,total:usage(995,820,4),last:usage(85,20)});
  assert.equal(b.observe('rotation',event).reviewRotation,false);
  const terminal=b.journal.at(-1);
  assert.equal(terminal.pressure,0.085);assert.equal(terminal.usage.totalTokens,999);
  assert.equal(terminal.contextReports[0].reportedTokens,810);
  assert.equal(b.observe('rotation',turn('rotation','next',usage(710),usage(1705,820,6))).reviewRotation,true);
  const bad=bench();delete row.compactionItems;
  assert.throws(()=>bad.observe('rotation',event),/compaction/);
  assert.equal(bad.signal.aborted,true);
});
test('one early baseline fault interrupts the group once and latches without a retry',()=>{
  const b=bench(),stops=[];
  for(const c of conditions)b.signal.addEventListener('abort',()=>stops.push(c));
  b.at(8600);b.observe('plain',sample());
  b.at(9050);b.observe('rotation',{type:'fault',reason:'assignment drift',evidence:digest('original')});
  b.at(15000);b.observe('plain',sample(10));b.halt('do not replace');b.tick();
  assert.deepEqual(stops,conditions);assert.equal(b.journal.filter(x=>x.type==='stop').length,1);
  assert.deepEqual(b.signal.reason,{reason:'rotation: assignment drift',elapsedMs:9050});
  assert.equal(b.journal.at(-1).type,'stop');assert.equal(b.journal.filter(x=>x.type==='sample').length,1);
});
test('failures during observation abort even if the journal cannot record the stop',()=>{
  let available=true;
  const run=comparisonSeries(rows(),{now:()=>0,append:()=>available});available=false;
  assert.throws(()=>run.observe('plain',sample(0)),/Unconfirmed observation/);
  assert.equal(run.signal.aborted,true);
  for(const mutate of [b=>b.observe('plain',turn('rotation','x',usage(3))),
    b=>b.observe('plain',turn('plain','b',usage(12),usage(13))),
    b=>b.observe('plain',sample(0)),b=>{b.at(0);b.tick();},
    b=>b.observe('plain',{...sample(),metrics:{}})]){
    const b=bench();b.at(8);b.observe('plain',sample(2));
    assert.throws(()=>mutate(b));assert.equal(b.signal.aborted,true);
  }
});
test('scheduled observations and a six-hour wall limit need no worker cooperation',()=>{
  const b=bench();
  for(const ms of checkpoints){b.at(ms);b.tick();}
  assert.equal(checkpoints.length,14);
  assert.deepEqual(checkpoints.slice(0,3),[300000,900000,1800000]);
  assert.deepEqual(b.signal.reason,{reason:'time-limit',elapsedMs:21600000});
});
function base(){
  return snapshot({role:'writer',project:'sample',worktree:'bench',revision:'v1',overlay,decision:'choice',scope:'bench',
    exclusions:['launch'],custody:[],guidance:[{id:'rule',excerpt:'local',digest:bytesDigest('local'),applies:'here'}],
    optional:[],head:{verified:'reviewed',negative:'incomplete',unknown:'native',next:'inspect'}});
}
function move(current,previous,writer,reader){
  const close={threadId:writer,turnId:'work-'+writer,assignment,status:'completed',gate:'closed',processExit:0,
    unsettled:0,before:previous?.data.overlay??overlay,after:digest(writer)};
  const proposal={base:current.digest,head:{...current.data.head,verified:writer},evidence:[digest(close)]};
  const review={current:current.digest,approved:digest(proposal),binding:current.data.binding,evidence:proposal.evidence,reviewer:'observer'};
  const next=advance(current,proposal,review).candidate;
  const arrival={threadId:reader,turnId:'boot-'+reader,assignment,parent:null,goal:null,status:'completed',gate:'closed',
    writes:0,overlay:close.after,head:next.digest,answer:digest('readback')};
  const approval={observed:digest({previous:previous?.digest??null,close,arrival}),verified:true,reviewer:'observer'};
  const input={current,proposal,review,close,arrival,approval,previous};
  return {event:{type:'transfer',review:input,readback:turn(reader,arrival.turnId,usage(50)).row},
    next,previous:reviewTrialTransfer(input).receipt};
}
test('two reviewed rotations charge both arrivals, preserve the clock and refuse writer reuse',()=>{
  const b=bench(),arm='rotation';b.at(1000);
  assert.equal(b.observe(arm,turn(arm,'work-rotation',usage(700))).reviewRotation,true);
  const first=move(base(),null,arm,'b');b.at(3000);b.observe(arm,first.event);
  b.at(7000);assert.equal(b.observe(arm,turn('b','work-b',usage(705),usage(755,0,4))).reviewRotation,true);
  const second=move(first.next,first.previous,'b','c');b.at(9000);b.observe(arm,second.event);
  b.observe(arm,sample());const row=b.journal.at(-1);
  assert.equal(row.settledTurns,4);assert.equal(row.rotations,2);assert.equal(row.elapsedMs,9000);
  assert.equal(row.uncachedInput,1505);assert.equal(row.output,8);
  assert.throws(()=>b.observe(arm,turn('b','bad',usage(7))),/Foreign/);
});
test('a pressured writer cannot silently continue or suppress review at a later checkpoint',()=>{
  const b=bench(),arm='rotation';
  b.at(4000);
  assert.equal(b.observe(arm,turn(arm,'work-rotation',usage(700))).reviewRotation,true);
  b.at(5000);b.observe(arm,sample());
  assert.throws(()=>b.observe(arm,turn(arm,'extra',usage(25),usage(725,0,4))),/required rotation review/);
  assert.equal(b.signal.aborted,true);
  assert.equal(b.journal.filter(row=>row.type==='terminal').length,1);
  assert.equal(b.journal.filter(row=>row.type==='transfer').length,0);
});
test('turn pressure uses the last actual input, never total traffic or a timer',()=>{
  const b=bench();b.at(100);
  assert.equal(b.observe('plain',turn('plain','p',usage(900))).reviewRotation,false);
  assert.equal(b.observe('rotation',turn('rotation','s',usage(600))).reviewRotation,false);
  assert.equal(b.observe('rotation',turn('rotation','t',usage(699),usage(1299,0,4))).reviewRotation,false);
  b.at(21599999);
  assert.equal(b.observe('rotation',turn('rotation','v',usage(800),usage(2099,0,6))).reviewRotation,false);
  assert.throws(()=>b.observe('rotation',move(base(),null,'rotation','z').event),/outside reviewed/);
});

test('abort the three original processes once and wait through an interrupt logging failure',async t=>{
  const b=bench(),children=[];
  const fixture=`
    let stops=0;
    process.on('SIGINT',()=>{
      stops++;
      setTimeout(()=>process.exit(stops===1?42:43),50);
    });
    setTimeout(()=>process.exit(44),10000);
    process.stdout.write('ready');
  `;
  t.after(async()=>{
    for(const child of children)if(child.exitCode===null&&child.signalCode===null)child.kill('SIGTERM');
    await Promise.allSettled(children.map(c=>c.done));
  });
  const participants=conditions.map(condition=>{
    const child=spawn(process.execPath,['-e',fixture],{stdio:['ignore','pipe','ignore']});
    children.push(child);child.ready=once(child.stdout,'data');child.done=once(child,'close');
    return {condition,sample,terminal:child.done.then(([exit,signal])=>({exit,signal,completed:false,settled:true,
      pid:child.pid,proof:digest([child.pid,exit,signal])})),interrupt:()=>{
      assert.ok(child.kill('SIGINT'));
      if(condition==='plain')throw Error('injected after signal');
      return child.pid;
    }};
  });
  const finished=watchParticipants(b,participants);
  await Promise.all(children.map(c=>c.ready));
  b.at(2500);b.observe('continuous',{type:'fault',reason:'pilot lost memory',evidence:digest('failure')});
  b.halt('late second stop');
  const result=await finished;
  assert.equal(result.stop.elapsedMs,2500);
  assert.equal(result.observerFailure,null);
  assert.equal(result.outcomes[0].interrupt.status,'rejected');
  assert.deepEqual(result.outcomes.map(x=>x.terminal.value.pid),children.map(c=>c.pid));
  for(const outcome of result.outcomes){
    assert.equal(outcome.terminal.value.exit,42);assert.equal(outcome.terminal.value.signal,null);
    assert.equal(outcome.terminal.value.settled,true);
  }
});
test('unexpected terminal stops its peers, retains a failed wait and never substitutes a child',async()=>{
  const b=bench(),ends=conditions.map(()=>Promise.withResolvers());
  const fired=[];
  const participants=conditions.map((condition,i)=>({condition,sample,terminal:ends[i].promise,interrupt:()=>{
    fired.push(condition);ends[i].resolve({completed:false,settled:true,proof:digest('partial')});
  }}));
  const watched=watchParticipants(b,participants);
  ends[1].reject(Error('lost terminal'));
  const result=await watched;
  assert.deepEqual(fired,['plain','rotation']);
  assert.equal(result.stop.reason,'unsettled participant continuous');
  assert.equal(result.outcomes[1].terminal.status,'rejected');assert.equal(result.outcomes[1].interrupt,null);
});
test('watchdog samples at 5, 15, and every 30 minutes through final settlement without worker events',async t=>{
  t.mock.timers.enable({apis:['setInterval']});
  const b=bench(),ends=conditions.map(()=>Promise.withResolvers());
  const watched=watchParticipants(b,conditions.map((condition,i)=>({condition,sample,terminal:ends[i].promise,
    interrupt:()=>ends[i].resolve({completed:false,settled:true,proof:digest('final'),sample:sample()})})));
  for(let ms=10000;ms<=21600000;ms+=10000){b.at(ms);t.mock.timers.tick(1000);}
  assert.equal(b.signal.aborted,true);
  const result=await watched;
  assert.equal(result.stop.reason,'time-limit');assert.equal(result.observerFailure,null);
  for(const outcome of result.outcomes){
    assert.deepEqual(b.journal.filter(x=>x.type==='sample'&&x.condition===outcome.condition).map(x=>x.elapsedMs),checkpoints.slice(0,-1));
    assert.equal(outcome.terminal.value.sample.type,'sample');
  }
});
test('a reported baseline fault at the first five-minute sample stops all three arms immediately',async t=>{
  t.mock.timers.enable({apis:['setInterval']});
  const b=bench('pilot'),ends=conditions.map(()=>Promise.withResolvers()),sampled=[],interrupted=[];
  const waits=watchParticipants(b,conditions.map((condition,i)=>({condition,terminal:ends[i].promise,
    sample:()=>{
      sampled.push(condition);
      return i===1?{type:'fault',reason:'continuity lost',evidence:digest('loss')}:sample();
    },
    interrupt:()=>{interrupted.push(condition);ends[i].resolve({completed:false,settled:true,proof:digest('ended')});}})));
  for(let ms=10000;ms<=300000;ms+=10000){b.at(ms);t.mock.timers.tick(1000);}
  assert.equal(b.signal.aborted,true);
  const result=await waits;
  assert.deepEqual(result.stop,{reason:'continuous: continuity lost',elapsedMs:300000});
  assert.deepEqual(sampled,conditions.slice(0,2));
  assert.deepEqual(interrupted,conditions);
  assert.equal(result.observerFailure,null);
});
test('a missed supervision window cancels all arms instead of inventing samples',async t=>{
  t.mock.timers.enable({apis:['setInterval']});
  const b=bench(),ends=conditions.map(()=>Promise.withResolvers());
  const waits=watchParticipants(b,conditions.map((condition,i)=>({condition,terminal:ends[i].promise,
    sample,interrupt:()=>ends[i].resolve({completed:false,settled:true,proof:digest('interrupted')})})));
  b.at(301000);t.mock.timers.tick(1000);assert.equal(b.signal.aborted,true);
  const result=await waits;
  assert.match(result.observerFailure.message,/gap/);
  assert.equal(b.journal.filter(x=>x.type==='sample').length,0);
});
