import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setImmediate as drain,setTimeout as wait} from 'node:timers/promises';
import {openAssociation,associationText} from '../runtime/association.mjs';
import {withAssociation} from './association-fixture.mjs';

// The Git checkout, registration, service, event subscription and guards
// are real. Only the issuer of thread metadata is a controlled fixture.
test('association fences a correction, denies a sibling and abandons an owned wait',{skip:process.platform!=='darwin'},()=>withAssociation(async({checkout,peer,options,change:correct})=>{
  const session=new AbortController(),owner=new AbortController(),threadId=randomUUID();
  const connection={local:'local-unix',lifetime:session.signal};
  let change;
  function viewer(path){
    const replies={'account/read':{account:null},'thread/read':{thread:{id:threadId,sessionId:threadId,cwd:path,
      status:{type:'idle'},modelProvider:'offline',forkedFromId:null,parentThreadId:null,attachedToThreadId:null,ephemeral:false}},
      'thread/turns/list':{data:[],nextCursor:null},'thread/goal/get':{goal:null}};
    const transport={...connection,async call(method){
      if(method==='thread/goal/get' && change)await change();
      return replies[method];
    }};
    return openAssociation({...options,checkout:path,transport,threadId,lifetime:owner.signal});
  }
  const first=await viewer(checkout),second=await viewer(peer);
  const original=await first.read();
  assert.equal(original.status,'associated');
  const screen=associationText(original);
  assert.match(screen,/Keep an attributable result/);
  const firstLines=text=>text.split('\n').slice(0,8).join('\n');
  assert.equal(original.brief.pending,null);
  assert.match(firstLines(screen),/Pending operations · unknown/);
  assert.match(firstLines(screen),/No action inferred\./);
  assert.ok(screen.includes('Thread '+threadId));
  assert.ok(screen.includes('Git HEAD '+original.checkout.head));
  assert.deepEqual(await second.read(),{status:'unavailable'});
  let remaining=2;
  change=async()=>{if(!--remaining)await correct('Revisit the result')};
  assert.deepEqual(await first.read(),{status:'refresh'});
  const latest=await first.read({after:original.after});
  assert.equal(latest.brief.display.purpose,'Revisit the result');
  assert.equal(latest.observation,'invalidation');
  const pending=first.read({after:latest.after,waitMillis:5000});
  await drain();session.abort();
  assert.deepEqual(await pending,{status:'closed'});
  for(let i=0;i<100&&first.stats().running;i++)await wait(10);
  assert.equal(first.stats().running,0);
  assert.deepEqual(await second.read(),{status:'closed'});
}));

// A later explicit read can be internally stable and still belong to a
// different native backend. Only a fresh viewer can adopt that generation.
test('a native provider or session change ends the old viewer even if the next two observations agree',
  {skip:process.platform!=='darwin'},()=>withAssociation(async({checkout,options})=>{
  for(const key of ['modelProvider','sessionId']){
    const id=randomUUID(),owner=new AbortController();
    const thread={id,sessionId:id,cwd:checkout,status:{type:'idle'},modelProvider:'offline',
      forkedFromId:null,parentThreadId:null,attachedToThreadId:null,ephemeral:false};
    const transport={local:'local-unix',lifetime:owner.signal,async call(method){
      return {'account/read':{account:null},'thread/read':{thread:{...thread}},
        'thread/turns/list':{data:[],nextCursor:null},'thread/goal/get':{goal:null}}[method];
    }};
    const view=()=>openAssociation({...options,transport,threadId:id,lifetime:owner.signal});
    const first=await view();
    const initial=await first.read();
    assert.equal(initial.status,'associated');
    const prior=thread[key];thread[key]=randomUUID();
    const changed=await first.read();
    assert.equal(changed.status,'closed',key);
    assert.deepEqual(changed,{status:'closed'});
    const fresh=await view();
    assert.equal((await fresh.read({after:initial.after})).observation,'new-baseline');
    thread[key]=prior;
    assert.deepEqual(await first.read(),{status:'closed'});
    assert.deepEqual(await fresh.read(),{status:'closed'});
    owner.abort();
  }
}));
