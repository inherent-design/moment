import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {checkoutGeneration,observeCheck} from '../verification/producer-window.mjs';
import {intakeStatus} from '../runtime/producer-intake.mjs';
import {digest} from '../runtime/json.mjs';

test('project checks refuse stale selections and preserve changed outputs for review',async t=>{
 const dir=realpathSync(mkdtempSync(join(tmpdir(),'selection-')));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const checkout=join(dir,'source'),window=join(dir,'window');
 mkdirSync(checkout);mkdirSync(window,{mode:0o700});
 const git=(...args)=>execFileSync('git',args,{cwd:checkout});
 git('init','-q');
 git('-c','user.name=Fixture','-c','user.email=test@example.invalid','-c','commit.gpgsign=false','commit','--allow-empty','-qm','seed');
 const selected={project:'moment',profile:'native-command',task:'tests',checkout,generation:checkoutGeneration(checkout),argv:['test']};
 let calls=0;
 const run=()=>{calls++;return {exit:0,verdict:'pass',receipt:digest(1),retired:true,outputs:[]};};
 for(const delta of [{profile:'node-web'},{project:'unknown'},{generation:digest(0)},{mode:'managed'},{checkout:join(dir,'missing')}]){
  assert.equal((await observeCheck(window,{...selected,...delta,id:randomUUID()},run)).state,'refused');
 }
 assert.equal(calls,0);
 const input={...selected,id:randomUUID()};
 await observeCheck(window,input,run);
 assert.equal((await observeCheck(window,input,run)).state,'reconcile');
 await observeCheck(window,{...selected,id:randomUUID(),predecessor:input.id},()=>{
  writeFileSync(join(checkout,'changed'),'new');return run();
 });
 assert.equal(calls,2);
 const rows=intakeStatus(window).attempts;
 assert.equal(rows.filter(a=>a.state==='reported').length,1);
 assert.equal(rows.find(a=>a.predecessor===input.id).state,'unresolved');
});
