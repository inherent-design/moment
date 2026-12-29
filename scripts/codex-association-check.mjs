// Explicit local fixture. No sign-in, model requests, user threads, or changes
// to a running installation. The harness owns setup. The viewer only reads.
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {openAssociation,associationText} from '../runtime/association.mjs';
import {openCodexTransport} from '../runtime/codex-transport.mjs';
import {withAssociation} from '../test/association-fixture.mjs';
import {nativeEnvironment,qualifyNative} from '../verification/native-session.mjs';

if(process.platform!=='darwin')throw Error('This local reader requires the Darwin guard fixture.');
const report=await withAssociation(async({base,checkout,change,options})=>{
  const env=nativeEnvironment(base);
  writeFileSync(join(env.CODEX_HOME,'config.toml'),[
    'cli_auth_credentials_store="ephemeral"','web_search="disabled"',
    '[features]','shell_tool=false','apps=false','plugins=false','hooks=false',
    '[agents]','enabled=false','',
  ].join('\n'),{mode:0o600});
  const {binary,version}=qualifyNative(base,env,checkout);
  const starts=[],transport=await openCodexTransport({binary,env,workspace:checkout,version,
    onNotification:method=>{if(method==='turn/started')starts.push(method)}});
  const owner=new AbortController();
  const scope={cwd:checkout,approvalPolicy:'never',sandbox:'read-only',
    baseInstructions:'Private test only.',developerInstructions:'No work assigned.'};
  const view=threadId=>openAssociation({...options,threadId,transport,lifetime:owner.signal});
  try{
    const {call}=transport;
    const parent=(await call('thread/start',{...scope,historyMode:'paginated',ephemeral:false})).thread.id;
    await call('thread/inject_items',{threadId:parent,items:[{type:'message',role:'user',
      content:[{type:'input_text',text:'Private fixture only.'}]}]});
    await call('thread/goal/set',{threadId:parent,objective:'Remain paused.',status:'paused',origin:'user'});
    const fork=async deferGoalContinuation=>(await call('thread/fork',{
      ...scope,threadId:parent,excludeTurns:true,deferGoalContinuation,
    })).thread.id;
    const child=await fork(false),deferred=await fork(true);
    assert.equal(new Set([parent,child,deferred]).size,3);
    const first=await view(parent),second=await view(child);
    const initial=await first.read(),other=await second.read();
    assert.equal(initial.status,'associated');
    assert.equal(initial.thread.goal.status,'paused');
    assert.equal(other.status,'selection-only');
    assert.equal(other.thread.origin.parent,parent);
    assert.equal(other.thread.goal,null);
    const paused=await (await view(deferred)).read();
    assert.equal(paused.status,'selection-only');
    assert.equal(paused.thread.goal.status,'paused');
    assert.equal(paused.thread.origin.parent,parent);
    const pending=second.read({after:other.after,waitMillis:5000});
    await change('The recipient rejected this package. Hold release.');
    const corrected=await pending;
    assert.equal(corrected.status,'selection-only');
    assert.equal(corrected.observation,'invalidation');
    assert.ok(corrected.brief.asOf>other.brief.asOf);
    const display=associationText(corrected);
    assert.match(display,/Hold release/);
    assert.ok(display.startsWith('Project selection only. Inherited turns unconfirmed.'));
    assert.match(display.split('\n').slice(0,8).join('\n'),/Hold release/);
    assert.ok(display.includes('Forked from '+parent+'.'));
    assert.equal((await first.read()).brief.asOf,corrected.brief.asOf);
    assert.deepEqual(starts,[]);assert.equal(transport.diagnostics().refusedRequests,0);
    await transport.close();assert.deepEqual(await second.read(),{status:'closed'});
    return {version,host:process.platform,transport:transport.local,started:starts.length,
      ordinary:other.thread.goal,deferred:paused.thread.goal.status,observed:initial.brief.asOf,corrected:corrected.brief.asOf,view:associationText(corrected)};
  }finally{
    owner.abort();
    await transport.close();
  }
});
console.log(JSON.stringify(report));
