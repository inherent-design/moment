// Offline comparison instrumentation. This module neither starts a worker nor grants a transfer.
import {digest} from '../runtime/json.mjs';
import {reviewTrialTransfer,trialTraffic} from './resonance-trial.mjs';

export const conditions=Object.freeze(['plain','continuous','rotation']);
export const checkpoints=Object.freeze([5,15,...Array.from({length:12},(_,i)=>(i+1)*30)].map(m=>m*60000));
const id=s=>typeof s==='string'&&s.trim().length>0&&s.length<=256;
const hash=s=>typeof s==='string'&&/^sha256:[a-f0-9]{64}$/.test(s);
const count=n=>Number.isSafeInteger(n)&&n>=0;
const check=(ok,reason)=>{if(!ok)throw Error(reason);};
const separate=(xs,n)=>xs.every(id)&&new Set(xs).size===n;

// Preserve the comparison basis across a short pilot and a separately selected
// longer window. Fresh process and store identities are deliberately excluded.
export function comparisonBasis(rows){
  const fields=['condition','assignment','overlay','guidance','cache','products','checks','commonTools',
    'permissions','model','effort','version','moment','hookContract','tools','provider'];
  return digest(conditions.map(condition=>{
    const row=rows.find(x=>x.condition===condition);
    return Object.fromEntries(fields.map(k=>[k,row[k]]));
  }));
}

// Same assignment and opportunity. Distinct credentials/stores are expected.
// A configured hook or a successful read alone does not establish automatic continuity.
export function reviewConditions(rows){
  const issues=[];
  if(!Array.isArray(rows)||rows.length!==3||!conditions.every(k=>rows.some(x=>x?.condition===k)))
    return {issues:['conditions'],ready:false};
  for(const key of ['checkout','codexHome','threadId'])
    if(!separate(rows.map(x=>x[key]),3))issues.push('shared-or-missing-'+key);
  for(const key of ['assignment','overlay','guidance','cache','products','checks','commonTools','permissions'])
    if(!hash(rows[0][key])||!rows.every(x=>x[key]===rows[0][key]))issues.push('unmatched-'+key);
  for(const key of ['model','effort','version'])
    if(!id(rows[0][key])||!rows.every(x=>x[key]===rows[0][key]))issues.push('unmatched-'+key);
  const assisted=rows.filter(x=>x.condition!=='plain');
  if(!separate(assisted.map(x=>x.store),2))issues.push('shared-or-missing-store');
  for(const key of ['moment','hookContract','tools','provider'])
    if(!hash(assisted[0][key])||assisted[0][key]!==assisted[1][key])issues.push('unmatched-'+key);
  for(const x of rows){
    const require=(key,expected)=>{if(x[key]!==expected)issues.push(x.condition+'-'+key);};
    for(const key of ['isolated','build','baseline','account','telemetry','budget'])require(key,true);
    require('priorHistory',false);
    if(x.condition==='plain'){
      for(const key of ['store','moment','hookContract','tools','provider'])require(key,null);
      for(const key of ['trusted','attached','enrolled','delivered','assessed'])require(key,false);
      require('momentHooks',0);require('momentTools',0);
    }else{
      require('momentHooks',9);require('momentTools',5);
      for(const key of ['trusted','attached','enrolled','delivered','assessed'])require(key,true);
    }
  }
  return {issues,ready:!issues.length};
}

// Each accepted observation has a real timestamp. A missed sample stays missing.
// The caller supplies a durable synchronous event sink. Use watchParticipants
// for the independent watchdog. Aborting is not evidence that a child exited.
export function comparisonSeries(rows,{now,append,window='pilot',pilotReview}){
  const review=reviewConditions(rows);
  check(review.ready,'Refused comparison: '+review.issues.join(', '));
  check(typeof append==='function'&&typeof now==='function','Missing observation boundary');
  check(window==='pilot'||window==='long','Invalid comparison window');
  const basis=comparisonBasis(rows);
  if(window==='long')check(pilotReview?.basis===basis&&pilotReview.passed===true&&
    hash(pilotReview.evidence)&&id(pilotReview.reviewer),'Missing matching pilot review');
  const duration=window==='pilot'?checkpoints[1]:checkpoints.at(-1);
  const started=now(),cancel=new AbortController(),seen=new Set(rows.map(x=>x.threadId));
  const lanes=new Map(rows.map(x=>[x.condition,{thread:x.threadId,assignment:x.assignment,overlay:x.overlay,
    generation:0,previous:null,turns:new Set(),readyToTransfer:false,baseline:undefined,terminal:null,
    input:0,cached:0,output:0,compactions:0,failedChecks:0}]));
  let elapsed=0,sequence=0,stopped=null;
  const emit=row=>{
    const entry=structuredClone({sequence:++sequence,elapsedMs:elapsed,...row});
    check(append(entry)===true,'Unconfirmed observation');
  };
  function stop(reason){
    if(stopped)return {...stopped};
    stopped={reason,elapsedMs:elapsed};
    try{emit({type:'stop',reason});}
    finally{cancel.abort({...stopped});}
    return {...stopped};
  }
  function attempt(action){
    if(stopped)return {...stopped};
    try{
      const time=now()-started;
      check(count(time)&&time>=elapsed,'Invalid monotonic clock');
      elapsed=time;
      if(elapsed>=duration)return stop('time-limit');
      return action();
    }catch(error){
      if(!stopped)stop(error.message);
      throw error;
    }
  }
  function turn(lane,row,condition){
    check(row?.threadId===lane.thread&&!lane.turns.has(row.turnId)&&row.baseline===undefined,'Foreign, reused or reset turn');
    const delta=trialTraffic([{...row,baseline:lane.baseline}]);
    const last=row.samples.at(-1);
    check(count(row.compactions)&&count(last.window)&&last.window>0&&count(last.last.inputTokens)&&last.last.inputTokens>0&&
      last.last.inputTokens<=last.window,'Missing pressure or compaction evidence');
    const t=delta.totals;
    lane.input+=delta.uncachedInputTokens;lane.cached+=t.cachedInputTokens;lane.output+=t.outputTokens;
    lane.compactions+=row.compactions;
    check([lane.input,lane.cached,lane.output,lane.compactions].every(count),'Counter overflow');
    lane.turns.add(row.turnId);lane.terminal=row.turnId;lane.baseline=structuredClone(last.total);
    const pressure=last.last.inputTokens/last.window;
    lane.readyToTransfer=condition==='rotation'&&pressure>=0.7&&duration-elapsed>=600000&&row.status==='completed';
    emit({condition,type:'terminal',generation:lane.generation,threadId:lane.thread,turnId:row.turnId,status:row.status,
      usage:delta.totals,uncachedInput:delta.uncachedInputTokens,compactions:row.compactions,contextReports:delta.contextReports,
      lastRequestInput:last.last.inputTokens,contextWindow:last.window,pressure,reviewRotation:lane.readyToTransfer});
    if(row.status!=='completed')return stop('unexpected-terminal');
    return {reviewRotation:lane.readyToTransfer,dispatch:false};
  }
  function observe(condition,event){
    return attempt(()=>{
      const lane=lanes.get(condition);
      check(lane&&event,'Unknown condition or missing observation');
      if(event.type==='fault'){
        check(id(event.reason)&&hash(event.evidence),'Unbound fault');
        emit({condition,type:'fault',reason:event.reason,evidence:event.evidence});
        return stop(condition+': '+event.reason);
      }
      if(event.type==='turn'){
        check(!lane.readyToTransfer,'Another writer turn before the required rotation review');
        return turn(lane,event.row,condition);
      }
      if(event.type==='transfer'){
        check(lane.readyToTransfer&&duration-elapsed>=600000,'Transfer outside reviewed pressure boundary');
        const {close,arrival}=event.review;
        check(close.threadId===lane.thread&&close.turnId===lane.terminal&&close.assignment===lane.assignment&&
          close.before===lane.overlay&&!seen.has(arrival.threadId),'Transfer does not continue this experiment');
        const {receipt}=reviewTrialTransfer({...event.review,previous:lane.previous});
        check(arrival.turnId===event.readback?.turnId&&event.readback.status==='completed','Unattributed readback');
        lane.generation++;lane.previous=structuredClone(receipt);lane.thread=arrival.threadId;
        lane.overlay=close.after;lane.baseline=undefined;lane.readyToTransfer=false;seen.add(lane.thread);
        emit({condition,type:'transfer',generation:lane.generation,proof:receipt.digest,threadId:lane.thread});
        const result=turn(lane,event.readback,condition);
        check(!result.reviewRotation,'Successor arrived under immediate pressure');
        return result;
      }
      if(event.type==='finding'){
        const {question,outcome,evidence,revision}=event;
        check(id(question)&&['pass','fail','blocked','unknown'].includes(outcome)&&hash(evidence)&&hash(revision),'Unbound finding');
        emit({condition,type:'finding',question,outcome,evidence,revision});
        if(outcome==='fail')lane.failedChecks++;
        return;
      }
      check(event.type==='sample'&&hash(event.evidence),'Unbound sample');
      const m=event.metrics;
      const keys=['activeMs','buildMs','waitMs','handoffMs','toolFailures','repeatedReadBytes','memoryInputTokens',
        'memoryCachedTokens','memoryOutputTokens','reviewInputTokens','reviewCachedTokens','reviewOutputTokens'];
      check(m&&Object.keys(m).length===keys.length&&keys.every(k=>Object.hasOwn(m,k)&&(m[k]===null||
        (count(m[k])&&m[k]>=(lane.observed?.[k]??0)&&(!k.endsWith('Ms')||m[k]<=elapsed)))),'Invalid or regressing metrics');
      for(const k of ['memory','review'])check(m[k+'CachedTokens']===null||m[k+'InputTokens']!==null&&
        m[k+'CachedTokens']<=m[k+'InputTokens'],'Invalid cache breakdown');
      if(condition==='plain')check(keys.every(k=>!k.startsWith('memory')||m[k]===0||m[k]===null),
        'Unexpected memory-provider traffic in plain condition');
      lane.observed??={};
      for(const k of keys)if(m[k]!==null)lane.observed[k]=m[k];
      emit({condition,type:'sample',evidence:event.evidence,metrics:m,throughTurn:lane.terminal,
        settledTurns:lane.turns.size,uncachedInput:lane.input,cachedInput:lane.cached,output:lane.output,
        compactions:lane.compactions,rotations:lane.generation,failedChecks:lane.failedChecks});
    });
  }
  emit({type:'baseline',proof:digest(rows),basis,window,duration,pilotReview:window==='long'?pilotReview:null});
  return {signal:cancel.signal,observe,tick:()=>attempt(()=>({elapsedMs:elapsed})),
    halt:reason=>attempt(()=>{check(id(reason),'Missing stop reason');return stop(reason);})};
}

// A stopped writer can leave unsettled work. Keep all original handles through
// settlement and preserve every result, including a failed interrupt or wait.
export async function watchParticipants(series,participants,{pulseMs=1000}={}){
  check(count(pulseMs)&&pulseMs>0&&pulseMs<=5000,'Invalid supervision interval');
  check(Array.isArray(participants)&&participants.length===conditions.length&&
    conditions.every(c=>participants.some(p=>p?.condition===c))&&
    participants.every(p=>p.terminal instanceof Promise&&typeof p.interrupt==='function'&&typeof p.sample==='function')&&
    new Set(participants.map(p=>p.terminal)).size===participants.length,'Invalid participant handles');
  const pending=new Set(participants);
  const interrupts=new Map();
  const interrupt=()=>{
    for(const participant of pending){
      const request=Promise.resolve().then(()=>pending.has(participant)?participant.interrupt(series.signal.reason):null);
      interrupts.set(participant,Promise.allSettled([request]));
    }
  };
  let observerFailure;
  const halt=condition=>{
    try{series.halt('unsettled participant '+condition);}
    catch(e){observerFailure??=e;}
  };
  const waits=participants.map(async p=>{
    try{
      const terminal=await p.terminal;
      pending.delete(p);
      if(terminal?.settled!==true||terminal?.completed!==true||!hash(terminal?.proof))halt(p.condition);
      return terminal;
    }catch(error){
      pending.delete(p);halt(p.condition);throw error;
    }
  });
  if(series.signal.aborted)interrupt();
  else series.signal.addEventListener('abort',interrupt,{once:true});
  let checkpoint=0,elapsed=0;
  // Sampling reads the latest local observations only. A slow or missing
  // observer must not silently replace an earlier checkpoint with today's data.
  const pulse=()=>{
    if(series.signal.aborted)return;
    try{
      const {elapsedMs}=series.tick();
      if(series.signal.aborted)return;
      check(elapsedMs-elapsed<=30000,'supervisor observation gap');
      elapsed=elapsedMs;
      if(elapsed<checkpoints[checkpoint])return;
      checkpoint++;
      for(const p of pending){
        const sample=p.sample();
        check(sample?.type==='sample'||sample?.type==='fault','missing participant sample');
        series.observe(p.condition,sample);
        if(series.signal.aborted)break;
      }
    }catch(error){
      observerFailure??=error;
      try{series.halt('observation failure');}catch{/* The abort signal is delivered even when logging fails. */}
    }
  };
  const timer=setInterval(pulse,pulseMs);
  let results;
  try{results=await Promise.allSettled(waits);}
  finally{clearInterval(timer);series.signal.removeEventListener('abort',interrupt);}
  const outcomes=await Promise.all(participants.map(async(p,i)=>({
    condition:p.condition,terminal:results[i],interrupt:(await interrupts.get(p))?.[0]??null,
  })));
  return {outcomes,stop:series.signal.reason??null,observerFailure:observerFailure??null};
}
