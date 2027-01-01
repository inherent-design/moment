import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,rmSync,existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createClient } from '../runtime/client.mjs';
import { catalogIdentity,validateSurface } from '../runtime/bindings.mjs';
import { limits,incident } from './helpers.mjs';
import { start,stop,cli } from './daemon-fixture.mjs';

const run=(root,args,env={})=>spawnSync(process.execPath,[cli.pathname,...args],{env:{...process.env,MOMENT_HOME:root,...env},encoding:'utf8',timeout:15000,maxBuffer:1048576});
function machine(root,args,expected=0) {
  const result=run(root,[...args,'--json']);
  assert.equal(result.status,expected,result.stderr || result.stdout.slice(0,450));
  assert.equal(result.stderr,'');
  return JSON.parse(result.stdout);
}

test('service questions are independent of work and do not start an uninitialized home',t=>{
  const parent=mkdtempSync(join(tmpdir(),'moment-service-'));t.after(()=>rmSync(parent,{recursive:true,force:true}));
  const root=join(parent,'uninitialized');
  assert.equal(machine(root,['version']).value.digest,catalogIdentity.digest);
  assert.match(run(root,['--version']).stdout,new RegExp(catalogIdentity.implementationVersion));
  assert.equal(machine(root,['status']).value.scope,'service');
  const details=run(root,['status','--details']);
  assert.match(details.stdout,/moment start/);assert.match(details.stdout,/Installed/);
  assert.match(run(root,['status','--help']).stdout,/moment list/);
  assert.match(run(root,['help','restart']).stdout,/moment start/);
  assert.equal(machine(root,['restart'],1).error.code,'CAPABILITY_UNAVAILABLE');
  assert.equal(machine(root,['list','--context',randomUUID()],1).error.code,'CAPABILITY_UNAVAILABLE');
  assert.equal(existsSync(root),false);
});

test('recovery help distinguishes a stopped host check from reading session memory',t=>{
  // Leave room for /runtime/moment.sock under the macOS temporary directory.
  const parent=mkdtempSync(join(tmpdir(),'mrc-')),root=join(parent,'new');
  t.after(()=>{if(!existsSync(root)||run(root,['stop']).status===0)rmSync(parent,{recursive:true,force:true});});
  for(const topic of ['memory','managed'])assert.match(run(root,['help',topic]).stdout,/memory status can start the service/);
  assert.equal(machine(root,['managed','status'],1).error.code,'NOT_FOUND');
  assert.equal(existsSync(root),false);
  const status=machine(root,['memory','status','--recovery','--session','private-qualification']);
  assert.equal(status.value.observedThrough,0);
  assert.equal(status.value.subscription.enabled,false);
  assert.equal(machine(root,['status']).value.health.state,'ready');
  assert.equal(machine(root,['stop']).value.retired,true);
});

test('managed start, start again, restart and stop report observed instance boundaries',t=>{
  const root=mkdtempSync(join(tmpdir(),'moment-managed-ops-'));
  t.after(()=>{if(run(root,['stop']).status===0)rmSync(root,{recursive:true,force:true});});
  const started=machine(root,['start']).value;
  assert.equal(started.health.state,'ready');assert.ok(started.health.instanceId);
  assert.equal(machine(root,['start']).value.health.instanceId,started.health.instanceId);
  const restarted=machine(root,['restart']).value;
  assert.equal(restarted.previousInstanceId,started.health.instanceId);
  assert.notEqual(restarted.health.instanceId,started.health.instanceId);
  assert.equal(machine(root,['status']).value.health.instanceId,restarted.health.instanceId);
  assert.equal(machine(root,['stop']).value.retired,true);
  assert.equal(machine(root,['status']).value.health.state,'stopped');
});

test('list and status keep Markdown out of summaries, page explicitly, and recover exact work on demand',async t=>{
  const root=mkdtempSync(join(tmpdir(),'moment-page-')),child=await start(root);
  t.after(async()=>{await stop(child);rmSync(root,{recursive:true,force:true});});
  const client=createClient(root),contextId=randomUUID();
  assert.ok((await client.call('context.create',{id:contextId,label:'Test',bootstrapProfile:'owner-local',idempotencyKey:'create',limits})).ok);
  const purpose='First line \u001b[2K\u202e\t💡\n\n'+('Full private report. '.repeat(350))+'LASTPARAGRAPH';
  for(let i=0;i<21;i++){
    const row=await client.call('incident.create',{contextId,expectedRevision:i+1,idempotencyKey:String(i),id:randomUUID(),incident:{...incident,purpose}});
    assert.ok(row.ok,JSON.stringify(row.error));
  }
  const status=machine(root,['status']);
  assert.equal(status.value.scope,'service');assert.equal(status.value.incidents,undefined);
  const human=run(root,['status','--context',contextId]);
  assert.equal(human.status,0);assert.doesNotMatch(human.stdout,/LASTPARAGRAPH|[\u001b\u202e]|could not be inspected/);
  assert.match(human.stdout,/more/i);assert.ok(human.stdout.length<5000);
  const selected=machine(root,['status','--context',contextId]).value;
  assert.equal(selected.contexts[0].id,contextId);assert.equal(selected.incidents.length,20);
  assert.equal(selected.incidents[0].value.purpose,purpose);assert.deepEqual(selected.issues,[]);
  assert.ok(selected.page.nextCursor);
  const args=['list','--context',contextId,'--limit','2'];
  const first=machine(root,args).value;
  assert.equal(first.items.length,2);assert.ok(first.nextCursor);assert.equal(first.snapshotRevision,22);
  assert.ok(first.items.every(x=>x.labelTruncated&&x.label.includes('💡')&&x.status==='open'));
  assert.doesNotMatch(JSON.stringify(first),/LASTPARAGRAPH|\\u001b|\u202e/);
  const second=machine(root,[...args,'--cursor',first.nextCursor]).value;
  assert.equal(second.snapshotRevision,first.snapshotRevision);
  assert.equal(new Set([...first.items,...second.items].map(i=>i.ref.id)).size,4);
  assert.equal(machine(root,['show',first.items[0].ref.id,'--context',contextId]).value.incident.value.purpose,purpose);
  assert.equal(machine(root,[...args,'--cursor','invalid'],1).error.code,'CURSOR_EXPIRED');
  for(const extra of [[],['--limit','0'],['--limit','101'],['--limit','1.5']]){
    const bad=run(root,extra.length?['list','--context',contextId,...extra]:['list']);
    assert.equal(bad.status,1);assert.equal(bad.stdout,'');
  }
});

test('offline agents/status/stop/help are bounded and observational with clean machine stdout',t=>{
  const parent=mkdtempSync(join(tmpdir(),'moment-co-'));t.after(()=>rmSync(parent,{recursive:true,force:true}));const root=join(parent,'s');
  const summary=run(root,['agents','--limit','2']);assert.equal(summary.status,0,summary.stderr);
  const records=summary.stdout.trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(records.length,3);assert.equal(records[0].catalog.digest,catalogIdentity.digest);
  for(const record of records) validateSurface(record.kind==='manifest'?'AgentManifest':'AgentRecord',record);
  assert.equal(records[1].inputSchema.document,undefined);
  const exact=run(root,['agents','workspace.read']);assert.equal(exact.status,0,exact.stderr);assert.equal(exact.stderr,'');
  assert.ok(JSON.parse(exact.stdout.trim().split('\n')[1]).inputSchema.document.properties.target);
  const status=run(root,['status','--json']);assert.equal(status.status,0,status.stderr);validateSurface('StatusEnvelope',JSON.parse(status.stdout));
  assert.equal(JSON.parse(status.stdout).value.health.state,'stopped');assert.equal(status.stderr,'');
  const stopped=run(root,['stop','--json']);assert.equal(stopped.status,0,stopped.stderr);assert.equal(JSON.parse(stopped.stdout).value.accepted,false);
  assert.match(run(root,['stop']).stdout,/already stopped/);
  assert.match(run(root,['--help']).stdout,/show INCIDENT --context ID/);
  for(const topic of ['mcp','describe','serve','call','verifier','credential']){
    const help=run(root,['help',topic]);
    assert.equal(help.status,0,help.stderr);
    assert.match(help.stdout,new RegExp('moment '+topic+'\\b'));
  }
  for(const args of [['show'],['show','--context'],['show','--extra'],['connect','--typo'],['disconnect','path']])
    assert.equal(machine(root,args,1).error.code,'INVALID_ARGUMENT');
  assert.match(run(root,['managed','status']).stderr,/moment start/);
  for(const args of [['show'],['agents','--limit','0'],['status','--unknown'],['stop','--context','x']]) {
    const result=run(root,args);assert.equal(result.status,1);assert.equal(result.stdout,'');assert.ok(result.stderr.length>0);
  }
  assert.equal(existsSync(root),false);
  assert.equal(summary.stdout.includes('\x1b'),false);
  for(const command of ['connect','disconnect']) {
    const missing=run(root,[command,'--json']);assert.equal(missing.status,1);assert.equal(JSON.parse(missing.stdout).error.code,'INVALID_ARGUMENT');assert.equal(missing.stderr,'');
  }
});

test('human status/show report actual selected work and explicit instance stop confirms retirement',async t=>{
  const root=mkdtempSync(join(tmpdir(),'moment-human-')),child=await start(root);
  t.after(async()=>{if(child.exitCode===null && child.signalCode===null) await stop(child);rmSync(root,{recursive:true,force:true});});
  const client=createClient(root),contextId=randomUUID(),id=randomUUID();
  assert.equal((await client.call('context.create',{id:contextId,label:'Human status',bootstrapProfile:'owner-local',idempotencyKey:'create',limits})).ok,true);
  assert.equal((await client.call('incident.create',{contextId,expectedRevision:1,idempotencyKey:'incident',id,incident})).ok,true);
  const status=run(root,['status','--context',contextId]);assert.equal(status.status,0,status.stderr);assert.match(status.stdout,/Moment is ready/);assert.match(status.stdout,/Keep an attributable result/);
  const show=run(root,['show',id,'--context',contextId]);assert.equal(show.status,0,show.stderr);assert.match(show.stdout,/Completion requires: One real observation/);
  const structured=run(root,['show',id,'--context',contextId,'--json']);assert.equal(structured.status,0,structured.stderr);assert.equal(JSON.parse(structured.stdout).value.incident.ref.id,id);
  const denied=run(root,['show',randomUUID(),'--context',contextId,'--json']);assert.equal(denied.status,1);assert.equal(JSON.parse(denied.stdout).error.code,'NOT_FOUND');assert.equal(denied.stderr,'');
  const invalid=run(root,['status','--context','invalid','--json']);assert.equal(invalid.status,1);assert.equal(JSON.parse(invalid.stdout).value.issues[0].code,'INVALID_ARGUMENT');
  const partial=run(root,['status','--context','invalid']);assert.equal(partial.status,1);assert.match(partial.stdout,/Some work could not be inspected:/);assert.equal(partial.stderr,'');
  const stopped=run(root,['stop','--json']);assert.equal(stopped.status,0,stopped.stderr);const result=JSON.parse(stopped.stdout);validateSurface('StopEnvelope',result);assert.equal(result.value.retired,true);
  const database=join(root,'runtime/store.sqlite'),claim={pid:process.pid,childPid:0,nonce:randomUUID()},db=new DatabaseSync(database);
  try{db.prepare("INSERT OR REPLACE INTO metadata VALUES ('managedStartup',?)").run(JSON.stringify(claim));}finally{db.close();}
  const uncertain=run(root,['status']);assert.equal(uncertain.status,1);assert.match(uncertain.stdout,/Moment is uncertain/);assert.equal(uncertain.stderr,'');
  const refused=run(root,['stop']);assert.equal(refused.status,1);assert.match(refused.stdout,/Reconcile.*moment status/);assert.equal(refused.stderr,'');
  const retained=new DatabaseSync(database,{readOnly:true});try{assert.deepEqual(JSON.parse(retained.prepare("SELECT value FROM metadata WHERE key='managedStartup'").get().value),claim);}finally{retained.close();}
});

import {serviceAction} from '../runtime/service-actions.mjs';
import {toolPlan} from '../runtime/operational-commands.mjs';

test('session plans only disable explicitly named servers, with private profiles left untouched',t=>{
  const parent=mkdtempSync(join(tmpdir(),'moment-tool-plan-'));t.after(()=>rmSync(parent,{recursive:true,force:true}));
  const root=join(parent,'uninitialized');
  const args=['tools','plan','--without','game,design-2'];
  assert.deepEqual(machine(root,args).value,{applied:false,config:{mcp_servers:{game:{enabled:false},'design-2':{enabled:false}}}});
  assert.equal(run(root,[...args,'--toml']).stdout,'[mcp_servers.game]\nenabled = false\n[mcp_servers.design-2]\nenabled = false\n');
  assert.match(run(root,args).stdout,/No settings changed/);
  for(const name of [undefined,'','a,a','a,','a.b','__proto__','constructor','toString','prototype','x]\n[bad','a'.repeat(65),Array.from({length:65},(_,i)=>'x'+i).join(',')])
    assert.throws(()=>toolPlan(name));
  for(const extra of [['--toml'],['--without','game'],['--apply']]){
    const result=machine(root,[...args,...extra],1);
    assert.equal(result.ok,false);assert.equal(result.error.code,'INVALID_ARGUMENT');
  }
  assert.equal(existsSync(root),false);
});

test('restart never retries an uncertain stop, targets a replacement or claims an unverified store',async()=>{
  const before={state:'ready',instanceId:randomUUID(),home:'/fixture'};
  const stopped={state:'stopped',home:before.home};
  const after={...before,instanceId:randomUUID()},store=randomUUID();
  const accepted={ok:true,value:{accepted:true,instanceId:before.instanceId}};
  async function probe({first=before,stop=accepted,health=stopped,start={ok:true,value:after},ids=[store,store,store],action='restart'}={}){
    const effects=[];let reads=0;
    const service={inspect:async()=>reads++?health:first,stop:async id=>{assert.equal(id,before.instanceId);effects.push('stop');return stop;},ensure:async()=>{effects.push('ensure');return start;}};
    const result=await serviceAction(service,action,{waitMillis:0,identity:()=>ids.shift()});
    return {result,effects};
  }
  const lost={ok:false,error:{code:'OUTCOME_UNKNOWN',message:'Reply lost',retry:'reconcile'}};
  assert.deepEqual(await probe({stop:lost}),{result:lost,effects:['stop']});
  for(const change of [{first:stopped},{first:{...before,state:'unavailable'}},{first:{...before,instanceId:undefined}},{ids:[]}]){
    const {result,effects}=await probe(change);assert.equal(result.ok,false);assert.deepEqual(effects,[]);
  }
  for(const change of [{health:after},{health:before},{health:{...stopped,home:'/elsewhere'}},{ids:[store,'other']},{stop:{ok:true,value:{accepted:true,instanceId:after.instanceId}}}]){
    const {result,effects}=await probe(change);assert.equal(result.ok,false);assert.deepEqual(effects,['stop']);
  }
  for(const change of [{start:lost},{ids:[store,store,'other']},{start:{ok:true,value:before}},{start:{ok:true,value:stopped}}]){
    const {result,effects}=await probe(change);assert.equal(result.ok,false);assert.deepEqual(effects,['stop','ensure']);
    assert.equal(result.error.details.stop.retired,true);
  }
  const pending=await probe({health:before,action:'stop'});
  assert.equal(pending.result.value.retired,false);assert.deepEqual(pending.effects,['stop']);
  const ok=await probe();assert.equal(ok.result.value.health.instanceId,after.instanceId);
  assert.equal(ok.result.value.previousInstanceId,before.instanceId);
});

test('managed status selects the adopted host without waking it and reports blocked intake honestly',async t=>{
  const root=mkdtempSync(join(tmpdir(),'moment-intake-')),child=await start(root);
  t.after(async()=>{await stop(child);rmSync(root,{recursive:true,force:true});});
  const client=createClient(root),contextId=randomUUID();
  assert.ok((await client.call('context.create',{id:contextId,label:'Selected',bootstrapProfile:'owner-local',idempotencyKey:'create',limits})).ok);
  assert.equal(machine(root,['managed','status'],1).error.code,'NOT_FOUND');
  const {mkdirSync,writeFileSync}=await import('node:fs');
  const {digest}=await import('../runtime/json.mjs');
  const {managedHookContractDigest}=await import('../runtime/managed-hooks.mjs');
  const config={formatVersion:1,hostId:randomUUID(),runtimeId:'codex',contextId,codexHome:join(root,'owned-home'),
    enabled:true,contractDigest:managedHookContractDigest,policyDigest:digest('isolated status test')};
  const control=join(root,'runtime/managed-host.json');
  writeFileSync(control,JSON.stringify(config),{mode:0o600});
  const q=join(root,'runtime/managed-hook-intake');
  mkdirSync(join(q,'.writer'),{recursive:true,mode:0o700});
  writeFileSync(join(q,'.sequence.json.'+randomUUID()+'.publishing'),'{"sequence":2}',{mode:0o600});
  const report=machine(root,['managed','status']).value;
  assert.equal(report.host.pendingEvents,null);assert.equal(report.host.diagnostics[0].code,'REVISION_CONFLICT');
  const human=run(root,['managed','status']);
  assert.match(human.stdout,/Pending count unavailable/);assert.match(human.stdout,/REVISION_CONFLICT/);
  assert.match(human.stdout,/do not repeat the user operation/);assert.match(human.stdout,new RegExp(contextId));
  assert.equal(machine(root,['managed','status','--context',contextId]).value.host.pendingEvents,null);
  await stop(child);assert.equal(machine(root,['managed','status'],1).error.code,'CAPABILITY_UNAVAILABLE');
  assert.equal(machine(root,['status']).value.health.state,'stopped');
});
