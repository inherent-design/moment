import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,renameSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {MetadataSignals} from '../runtime/metadata-signals.mjs';

test('declared metadata changes coalesce without reading contents or enumerating new files',t=>{
 const root=mkdtempSync(join(tmpdir(),'moment-signals-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 let now=1000,calls=0;const signal=new MetadataSignals({now:()=>now});t.after(()=>signal.close());
 const a=join(root,'a'),b=join(root,'b'),notify=()=>calls++;
 signal.select([{path:a,notify},{path:b,notify}]);const before=signal.reads;
 writeFileSync(a,'first');writeFileSync(b,'second');writeFileSync(join(root,'unselected'),'never selected');
 signal.poll();assert.equal(calls,0);assert.equal(signal.reads,before);
 now+=1000;signal.poll();assert.equal(calls,1);assert.equal(signal.reads,before+2);
 now+=1000;signal.poll();assert.equal(calls,1);assert.equal(signal.reads,before+4);
 const pending=join(root,'replacement');writeFileSync(pending,'changed');renameSync(pending,a);now+=1000;signal.poll();assert.equal(calls,2);
 signal.select([]);assert.equal(signal.nextDelay(),null);now+=1000;const after=signal.reads;signal.poll();assert.equal(signal.reads,after);
});

test('changed configuration remains detectable across selection updates and excluded inputs cannot wake work',t=>{
 const root=mkdtempSync(join(tmpdir(),'moment-signals-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const config=join(root,'config'),input=join(root,'input');writeFileSync(config,'enabled');
 let reloads=0,work=0;const signal=new MetadataSignals();t.after(()=>signal.close());const reload=()=>reloads++;
 signal.select([{path:config,notify:reload}],{refresh:true});
 writeFileSync(config,'disabled');signal.select([{path:config,notify:reload},{path:input,notify:()=>work++}]);
 signal.poll(true);assert.equal(reloads,1);assert.equal(work,0);
 signal.select([{path:config,notify:reload}]);writeFileSync(input,'not admitted after disable');signal.poll(true);assert.equal(work,0);
 assert.throws(()=>signal.select(Array.from({length:513},()=>({path:input,notify:reload}))),{code:'LIMIT_EXCEEDED'});
});
