import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,unlinkSync,mkdtempSync,writeFileSync,renameSync,rmSync} from 'node:fs';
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

test('Darwin checks five runtime configuration paths without watching the entire runtime tree',{skip:process.platform!=='darwin'},async t=>{
 const {CaptureAssessmentRuntime}=await import('../runtime/capture-assessment.mjs');
 const {HousekeepingRuntime}=await import('../runtime/housekeeping-runtime.mjs');
 const {HousekeepingBackground}=await import('../runtime/housekeeping-background.mjs');
 const root=mkdtempSync(join(tmpdir(),'moment-config-signals-'));
 mkdirSync(join(root,'runtime'));
 let calls=0;
 const domain=async()=>{calls++;throw Error('No effect or project query expected');};
 const capture=new CaptureAssessmentRuntime(root,domain);
 const prep=new HousekeepingRuntime(root,'fixture',domain);
 const execution=new HousekeepingBackground(root,prep,domain);
 const components=[capture,prep,execution];
 t.after(async()=>{await execution.close();await prep.close();await capture.close();rmSync(root,{recursive:true,force:true});});
 assert.deepEqual(components.map(c=>Boolean(c.configWatcher||c.watcher)),[false,false,false]);
 assert.deepEqual(components.map(c=>c.signals.entries.size),[1,3,1]);
 const changes=[0,0,0];
 components.forEach((c,i)=>{const reload=c.reload.bind(c);c.reload=()=>{changes[i]++;reload();};});
 const waitFor=async expected=>{
  const until=Date.now()+5000;
  while(Date.now()<until&&changes.some(n=>n<expected))await new Promise(resolve=>setTimeout(resolve,50));
  assert.deepEqual(changes,[expected,expected,expected]);
 };
 for(const c of components)writeFileSync(c.configPath,'invalid',{mode:0o600});
 await waitFor(1);
 for(const c of components)assert.equal(c.state.state,'unavailable');
 for(const c of components)unlinkSync(c.configPath);
 await waitFor(2);
 for(const c of components)assert.equal(c.state.state,'disabled');
 assert.equal(calls,0);
});
