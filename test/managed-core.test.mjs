import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import * as core from '../runtime/semantic-core.mjs';

test('ordinary managed attachment inherits policy while off and checker exclusion win',()=>{
 const input={kind:'work',authenticated:true,policy:true,off:false,capability:true,budget:true};
 assert.equal(core.managedEnrollment(input),'enabled');
 assert.equal(core.managedEnrollment({...input,off:true,authenticated:false}),'off-explicit');
 for(const kind of ['internal','test','private','unknown'])assert.equal(core.managedEnrollment({...input,kind}),'excluded-kind');
 assert.equal(core.managedEnrollment({...input,authenticated:false}),'awaiting-host');
 assert.equal(core.managedEnrollment({...input,budget:false}),'resource-held');
 assert.throws(()=>core.managedEnrollment({...input,authenticated:'true'}),{code:'INVALID_ARGUMENT'});
 assert.throws(()=>core.managedEnrollment({...input,agentName:'owner'}),{code:'INVALID_ARGUMENT'});
});

test('origins and agent labels do not resolve project or grant participation',()=>{
 assert.equal(core.managedAttachment({exact:0,shared:0,origin:true,current:true}),'origin-hint');
 assert.equal(core.managedAttachment({exact:0,shared:1,origin:true,current:true}),'matched-worktree');
 assert.equal(core.managedAttachment({exact:2,shared:1,origin:true,current:true}),'ambiguous-project');
 assert.equal(core.managedAttachment({exact:1,shared:0,origin:false,current:false}),'stale-checkout');
 assert.equal(core.managedParticipation({authority:false,scope:true,current:true,conflict:false}),'authority-denied');
 assert.equal(core.managedParticipation({authority:true,scope:true,current:true,conflict:true}),'resource-conflict');
 assert.throws(()=>core.managedAttachment({exact:4294967296,shared:0,origin:false,current:true}),{code:'INVALID_ARGUMENT'});
});

test('revision composition preserves source identity and rejects missing or conflicting observations',()=>{
 const basis=[{key:'system/context/source',revision:'9007199254740991'}];
 assert.equal(core.compositionFresh(basis,basis),true);
 assert.equal(core.compositionFresh(basis,[...basis,{key:'other/context/source',revision:'2'}]),true);
 assert.equal(core.compositionFresh(basis,[]),false);
 assert.equal(core.compositionFresh(basis,[{key:'system/context/source',revision:'9007199254740990'}]),false);
 assert.equal(core.compositionFresh(basis,[...basis,{key:'system/context/source',revision:'different'}]),false);
 assert.throws(()=>core.compositionFresh([{...basis[0],revision:1}],basis),{code:'INVALID_ARGUMENT'});
});

test('head admission preserves a newer native file when the captured basis is stale',()=>{
 const root=mkdtempSync(join(tmpdir(),'moment-managed-head-'));
 try{
  const path=join(root,'head.json');writeFileSync(path,'newer accepted head');
  const actual=readFileSync(path,'utf8');
  const decision=core.managedHead({authority:true,current:false,evidence:true,history:true});
  const next=core.compositionPublish(decision==='ready',actual,'stale candidate');
  assert.equal(next,actual);assert.equal(readFileSync(path,'utf8'),'newer accepted head');
  assert.equal(core.managedHead({authority:true,current:true,evidence:true,history:false}),'history-required');
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('review events and historical references cannot authorize native retirement',()=>{
 for(const event of ['turn-completed','context-compacted'])assert.equal(core.managedReview({event,terminal:true,condition:true,budget:true}),'irrelevant-event');
 assert.equal(core.managedReview({event:'run-sealed',terminal:true,condition:true,budget:true}),'review-queued');
 assert.equal(core.managedEdge({use:'mention'}),'historical');assert.equal(core.managedEdge({use:'original'}),'required');
 assert.equal(core.managedEdge({use:'unrecognized'}),'unknown');
 assert.equal(core.managedAdmission({candidate:true,authority:true,current:true,preservation:false,readers:false,capacity:true}),'preservation-held');
 assert.equal(core.managedAdmission({candidate:true,authority:true,current:true,preservation:true,readers:true,capacity:true}),'reader-held');
});

test('a requested UI/session close is not an owned producer terminal receipt',async()=>{
 const root=mkdtempSync(join(tmpdir(),'moment-managed-child-'));const path=join(root,'result');
 let child;
 try{
  child=spawn(process.execPath,['-e',"setTimeout(()=>require('node:fs').writeFileSync(process.argv[1],'native-result'),80)",path],{stdio:'ignore'});
  const exited=once(child,'exit');
  assert.equal(core.managedFinalization({matches:true,terminal:false,known:false,success:false}),'unknown');
  assert.equal(core.managedCollectible({complete:true,saved:false,undo:false,plan:false,active:true,recovery:false}),false);
  const [code]=await exited;assert.equal(code,0);assert.equal(readFileSync(path,'utf8'),'native-result');
  assert.equal(core.managedFinalization({matches:true,terminal:true,known:true,success:true}),'complete');
  assert.equal(core.managedCollectible({complete:true,saved:false,undo:false,plan:false,active:false,recovery:true}),false);
  assert.equal(core.managedCollectible({complete:true,saved:false,undo:false,plan:false,active:false,recovery:false}),true);
 }finally{
  if(child&&child.exitCode===null&&child.signalCode===null){const end=once(child,'exit');child.kill('SIGTERM');await end;}
  rmSync(root,{recursive:true,force:true});
 }
});

test('explicit reopening and handoff retain evidence, history and unsettled custody',()=>{
 const input={terminal:true,authority:true,current:true,evidence:true,criteria:true,history:true};
 assert.equal(core.incidentRevisable('completed','resting'),false);
 assert.equal(core.managedReopen(input),'ready');
 assert.equal(core.managedReopen({...input,criteria:false}),'criteria-change-unadmitted');
 assert.equal(core.managedReopen({...input,history:false}),'history-required');
 assert.equal(core.managedHandoff({authority:true,current:true,released:true,uncertain:true,scope:true}),'custody-held');
 assert.equal(core.managedHandoff({authority:true,current:true,released:true,uncertain:false,scope:true}),'ready');
});
