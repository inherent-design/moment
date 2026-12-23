// Opt-in admission/load check. Real hook processes, queue, scheduler and
// acknowledgments. No Codex, service, project, or domain mutations.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {digest} from '../runtime/json.mjs';
import {managedHookContractDigest} from '../runtime/managed-hooks.mjs';
import {ManagedHost} from '../runtime/managed-host.mjs';
import {managedHookSequence} from '../runtime/managed-hook-intake.mjs';
import {publishPrivate} from '../runtime/private-files.mjs';

const root=mkdtempSync(join(tmpdir(),'moment-burst-'));
const command=fileURLToPath(new URL('../runtime/managed-hook.mjs',import.meta.url));
const lanes=4,pairs=72,callbacks=lanes*pairs*2;
mkdirSync(join(root,'runtime'),{mode:0o700});
const config={formatVersion:1,hostId:randomUUID(),runtimeId:'codex',contextId:randomUUID(),
  contractDigest:managedHookContractDigest,enabled:true,policyDigest:digest('fixture'),codexHome:join(root,'codex')};
publishPrivate(join(root,'registry.json'),JSON.stringify({formatVersion:1,systemId:randomUUID(),projects:[]}));
publishPrivate(join(root,'runtime','managed-host.json'),JSON.stringify(config));
const status=new Map(),seen=new Map(),originals=new Set(),failed=[],times=[];
const host=new ManagedHost(root,{kernel:{managed:{}}});
let observations=0,highWater=0;
host.observeCurrent=async ({id,intakeOrdinal,event,configurationDigest})=>{
  observations++;
  const value=event.hook_event_id;
  assert.ok(originals.has(value));
  assert.equal(configurationDigest,digest(config));
  assert.equal(seen.get(value)??intakeOrdinal,intakeOrdinal);
  assert.equal(status.get(intakeOrdinal)??id,id);
  seen.set(value,intakeOrdinal);status.set(intakeOrdinal,id);
  return {accepted:true,hookOutput:{}};
};
const start=performance.now();
async function producer(lane){
  for(let index=0;index<pairs;index++)for(const type of ['PreToolUse','PostToolUse']){
    const key=lane+'-'+index+'-'+type;
    originals.add(key);
    const event={hook_event_name:type,session_id:'test-'+lane,hook_event_id:key,
      tool_name:'fixture',tool_use_id:lane+'-'+index,tool_input:{index},tool_response:{test:true}};
    const before=performance.now();
    const child=spawn(process.execPath,[command],{
      env:{HOME:root,MOMENT_HOME:root,MOMENT_SESSION_KIND:'work'},stdio:['pipe','pipe','pipe'],timeout:9000});
    let out='',err='';child.stdout.on('data',buf=>out+=buf);child.stderr.on('data',buf=>err+=buf);
    child.stdin.on('error',e=>{if(e.code!=='EPIPE')failed.push(e.code);});
    child.stdin.end(JSON.stringify(event));
    const [code,signal]=await once(child,'close');
    times.push(performance.now()-before);
    if(signal||code!==0||out.trim()!=='{}')failed.push({key,code,signal,message:(out||err).slice(0,240)});
    if(index%5===0)highWater=Math.max(highWater,host.status().pendingEvents??0);
  }
}
let success=false;
try{
  const producers=await Promise.allSettled(Array.from({length:lanes},(_,i)=>producer(i)));
  const elapsed=performance.now()-start;
  for(let i=0;i<80&&host.status().pendingEvents!==0;i++)await delay(100);
  times.sort((a,b)=>a-b);
  const last=host.status(),sequence=managedHookSequence(root);
  const report={lanes,callbacks,producerMillis:Math.round(elapsed),elapsedMillis:Math.round(performance.now()-start),
    p95Millis:Math.round(times[Math.floor(times.length*.95)]),maximumMillis:Math.round(times.at(-1)),
    sampledPeak:highWater,refused:failed.length,firstRefusal:failed[0]??null,terminalChildren:times.length,sequence,
    observedOriginals:seen.size,observations,uniqueOrdinals:status.size,pending:last.pendingEvents,held:last.heldEvents,
    diagnostics:last.diagnostics};
  console.log(JSON.stringify(report));
  for(const item of producers)if(item.status==='rejected')throw item.reason;
  assert.equal(failed.length,0);assert.equal(times.length,callbacks);
  assert.equal(last.pendingEvents,0);assert.equal(last.heldEvents,0);assert.deepEqual(last.diagnostics,[]);
  assert.equal(observations,callbacks);assert.equal(seen.size,callbacks);assert.equal(status.size,callbacks);assert.equal(sequence,callbacks);
  assert.equal(new Set(status.values()).size,callbacks);
  for(let i=1;i<=callbacks;i++)assert.ok(status.has(i));
  success=true;
}finally{
  await host.close();
  if(success)rmSync(root,{recursive:true,force:true});
  else console.error('Retained failed test fixture at '+root);
}
