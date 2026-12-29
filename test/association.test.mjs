import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as drain} from 'node:timers/promises';
import {shareReads} from '../runtime/association-readers.mjs';
import {observedFork,observeThread} from '../runtime/association-codex.mjs';
import {associationText} from '../runtime/association.mjs';
import {associationView} from '../runtime/semantic-core.mjs';

function delayed() {
  const jobs=[];
  const pool=shareReads((key,signal)=>new Promise((resolve,reject)=>{
    jobs.push({key,signal,resolve,reject});
  }));
  return {jobs,pool};
}

test('only simultaneous readers within one selection share an answer',async()=>{
  const a=delayed(),b=delayed();
  const c=new AbortController();
  const left=a.pool.request('selection',c.signal),one=a.pool.request('selection'),
    two=a.pool.request('selection'),other=b.pool.request('selection');
  await drain();
  assert.equal(a.jobs.length,1);
  assert.equal(b.jobs.length,1);
  c.abort();
  assert.deepEqual(await left,{status:'closed'});
  assert.equal(a.jobs[0].signal.aborted,false);
  b.jobs[0].resolve({answer:'sibling'});
  a.jobs[0].resolve({answer:'work'});
  assert.equal((await other).answer,'sibling');
  (await one).answer='local edit';
  assert.equal((await two).answer,'work');
  assert.deepEqual(a.pool.stats(),{started:1,joined:2,running:0,consumers:0,peak:1});
});

test('release and reacquire a key while a withdrawn reply or error is in flight',async()=>{
  for(const fail of [false,true]){
    const {pool,jobs}=delayed();
    const c=new AbortController(),first=pool.request('same',c.signal);
    await drain();c.abort();
    const second=pool.request('same');
    await drain();
    assert.equal(jobs[0].signal.aborted,true);
    assert.equal(pool.stats().running,2);
    if(fail)jobs[0].reject(Error('old'));else jobs[0].resolve({answer:'old'});
    await drain();
    assert.equal(pool.stats().running,1);
    assert.equal(pool.stats().consumers,1);
    assert.equal(jobs[1].signal.aborted,false);
    jobs[1].resolve({answer:'new'});
    assert.deepEqual(await first,{status:'closed'});
    assert.deepEqual(await second,{answer:'new'});
    const late=pool.request('same');await drain();pool.close();
    assert.equal((await late).status,'closed');
    assert.equal(jobs[2].signal.aborted,true);
    assert.equal(pool.stats().running,1);
    jobs[2].resolve({answer:'retired'});await drain();
    assert.deepEqual(pool.stats(),{started:3,joined:0,running:0,consumers:0,peak:2});
    assert.deepEqual(await pool.request('same'),{status:'closed'});
  }
});

test('detached loads count toward the worker cap and canceled queued work never starts',async()=>{
  const {pool,jobs}=delayed();
  const canceled=new AbortController();
  const empty=pool.request('k',canceled.signal);
  canceled.abort();
  await drain();
  assert.deepEqual(await empty,{status:'closed'});
  assert.equal(jobs.length,0);
  for(let i=0;i<4;i++){
    const c=new AbortController(),task=pool.request('k',c.signal);
    await drain();c.abort();await task;
  }
  assert.deepEqual(await pool.request('k'),{status:'busy'});
  assert.equal(jobs.length,4);
  for(const job of jobs)job.resolve({});await drain();
  const waiting=Array.from({length:16},()=>pool.request('k'));
  assert.deepEqual(await pool.request('k'),{status:'busy'});
  jobs.at(-1).reject(Error('sensitive details'));
  assert.deepEqual(await Promise.all(waiting),Array(16).fill({status:'unavailable'}));
  assert.equal(pool.stats().running,0);
});

function backend(){
  const turn=id=>({id,status:'completed',itemsView:'notLoaded',items:[]});
  const thread={id:'child',sessionId:'self',modelProvider:'local',cwd:'/a',status:{type:'idle'},
    ephemeral:false,forkedFromId:'parent',attachedToThreadId:null,parentThreadId:null};
  const page={data:[turn('first'),turn('second')],nextCursor:null};
  const replies={'account/read':{account:null},'thread/read':{thread},
    'thread/turns/list':page,'thread/goal/get':{goal:null}};
  const methods=[];
  const service={async call(method,params){
    methods.push([method,params]);return replies[method];
  }};
  const signal=new AbortController().signal;
  return {thread,methods,page,replies,service,read:receipt=>observeThread(service,'child',receipt,signal)};
}

test('a fork receipt describes only the returned prefix on the observing connection',async()=>{
  const a=backend(),b=backend();
  const req={threadId:'parent',lastTurnId:'first'};
  const receipt=observedFork(a.service,req,{thread:{...a.thread,turns:[{id:'first'}]}});
  const current=await a.read(receipt);
  assert.equal(current.origin.matchingPrefix,1);
  assert.equal(current.origin.modelContext,'unobserved');
  assert.equal((await b.read(receipt)).origin.cutoff,'unobserved');
  assert.equal((await a.read({...receipt})).origin.cutoff,'unobserved');
  assert.deepEqual(a.methods.slice(0,4),[
    ['account/read',{refreshToken:false}],['thread/read',{threadId:'child',includeTurns:false}],
    ['thread/turns/list',{threadId:'child',itemsView:'notLoaded',sortDirection:'asc',limit:16}],
    ['thread/goal/get',{threadId:'child'}],
  ]);
  a.page.data.shift();
  assert.equal((await a.read(receipt)).origin.matchingPrefix,0);
  a.page.nextCursor='next';
  assert.equal((await a.read(receipt)).origin.presentation,'partial');
  assert.throws(()=>observedFork(a.service,{...req,beforeTurnId:'last'},{thread:a.thread}));
});

test('an attachment is a relationship even without reported fork or spawn lineage',async()=>{
  const a=backend();
  a.thread.forkedFromId=null;
  a.thread.attachedToThreadId='owner';
  const {origin}=await a.read();
  assert.equal(origin.attachedTo,'owner');
  assert.equal(origin.cutoff,'unobserved');
});

test('unknown lifecycle states and incomplete native metadata cannot support a current selection',async()=>{
  for(const edit of [
    a=>a.thread.modelProvider='',
    a=>a.thread.status={type:'newStatus'},
    a=>a.thread.forkedFromId=a.thread.id,
    a=>a.thread.turns=[{id:'unexpected'}],
    a=>a.page.nextCursor='',
    a=>a.page.data[0].status='retry',
    a=>a.replies['thread/goal/get'].goal={threadId:'child',status:'changed',updatedAt:1},
  ]){
    const a=backend();edit(a);await assert.rejects(a.read(),{code:'CAPABILITY_UNAVAILABLE'});
  }
});

test('an unsupported account, wrong thread, repeated turn or hydrated page cannot supply the observation',async()=>{
  for(const edit of [
    a=>a.replies['account/read'].account={type:'external'},
    a=>a.thread.id='other',
    a=>a.thread.ephemeral=true,
    a=>a.page.data.push(a.page.data[0]),
    a=>a.page.data[0].items.push({body:'private'}),
    a=>a.replies['thread/goal/get'].goal={threadId:'other',status:'paused',updatedAt:1},
  ]){
    const a=backend();edit(a);await assert.rejects(a.read(),{code:'CAPABILITY_UNAVAILABLE'});
  }
});

test('selection, inheritance, freshness and the viewer lifetime are independent',()=>{
  assert.equal(associationView(true,true,true,true,false),'selection-only');
  assert.equal(associationView(true,true,true,true,true),'associated');
  assert.equal(associationView(true,true,true,false,true),'refresh');
  assert.equal(associationView(true,true,false,true,true),'refresh');
  assert.equal(associationView(true,false,true,true,true),'unavailable');
  assert.equal(associationView(false,true,true,true,true),'closed');
  assert.throws(()=>associationView(true,true,true,true,1),{code:'INVALID_ARGUMENT'});
  assert.match(associationText({status:'idle'}),/Read again/);
});
