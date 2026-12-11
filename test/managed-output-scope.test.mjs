import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,realpathSync,renameSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {observeCheckoutLocation} from '../runtime/projects.mjs';
import {observeManagedOutputScope} from '../runtime/managed-output-scope.mjs';

test('linked worktree captures bind their actual separate Git directory and reject other Git administration',t=>{
 const base=realpathSync(mkdtempSync(join(tmpdir(),'moment-native-scope-')));t.after(()=>rmSync(base,{recursive:true,force:true}));const main=join(base,'main'),linked=join(base,'linked');mkdirSync(main);
 const git=(args,cwd=main)=>execFileSync('/usr/bin/git',['-c','user.name=Owned fixture','-c','user.email=fixture@example.invalid',...args],{cwd,env:{...process.env,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'},stdio:'pipe'});
 git(['init','--initial-branch=main']);writeFileSync(join(main,'source.txt'),'Owned source');git(['add','source.txt']);git(['commit','-m','Owned initial source']);git(['worktree','add','--detach',linked]);
 const checkout=observeCheckoutLocation(linked,[base]);assert.equal(checkout.kind,'git-worktree');assert.notEqual(checkout.gitDir,join(linked,'.git'));assert.ok(checkout.gitDirIdentity.inode);
 const path=join(checkout.gitDir,'captures','run');mkdirSync(path,{recursive:true});const input={checkout,path,namespace:'project-generated',work:{incidentId:'unused'},readRoots:[base]};
 const scope=observeManagedOutputScope(input);assert.equal(scope.nativeScope.kind,'git-captures');assert.deepEqual(scope.parts,['run']);
 assert.throws(()=>observeManagedOutputScope({...input,path:join(main,'.git','objects')}),{code:'FORBIDDEN'});
 const outside=join(base,'foreign');mkdirSync(outside);assert.throws(()=>observeManagedOutputScope({...input,path:outside}),{code:'FORBIDDEN'});
 const captures=join(checkout.gitDir,'captures');renameSync(captures,captures+'-old');mkdirSync(path,{recursive:true});const changed=observeManagedOutputScope(input);assert.notEqual(changed.nativeScope.anchor.inode,scope.nativeScope.anchor.inode,'A replacement anchor is a new observation, never the old identity');
});
