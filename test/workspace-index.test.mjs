import assert from 'node:assert/strict';
import {chmodSync,lstatSync,mkdirSync,mkdtempSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {readWorkspaceIndex,workspaceDirectory} from '../runtime/workspace-index.mjs';
import {readPrivateJson} from '../runtime/private-files.mjs';
import {workLabel} from '../runtime/work-summary.mjs';

function files(t){
  const root=mkdtempSync(join(tmpdir(),'moment-routes-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const path=join(root,'intents');
  mkdirSync(path);
  const registry={systemId:'bcacbb0d-12be-4ce8-9288-a60e5fe26bd8',projects:[]};
  return {path,list:(query,limit)=>workspaceDirectory({root,registry},{index:'files',query,limit})};
}

test('one broken name cannot hide unrelated files or route a read outside intents',t=>{
  const {path,list}=files(t);
  for(let i=0;i<6;i++){
    symlinkSync('missing.md',join(path,'broken'+i+'.md'));
    writeFileSync(join(path,'note'+i+'.md'),'hidden');
  }
  writeFileSync(join(path,'..','other.md'),'hidden');
  symlinkSync('..',join(path,'indirect'));
  symlinkSync('indirect/other.md',join(path,'outside.md'));
  symlinkSync('../other.md',join(path,'direct.md'));
  const result=list();
  assert.equal(result.partial,true);
  assert.equal(result.total,6);
  assert.ok(result.items.every(item=>item.names.length===1&&item.names[0].startsWith('note')));
  assert.equal(list('hidden').total,0);
});

test('when aliases exceed the preview, put matching names in view',t=>{
  const {path,list}=files(t);
  writeFileSync(join(path,'a.md'),'hidden');
  for(const alias of ['b','c','d','find-this'])symlinkSync('a.md',join(path,alias+'.md'));
  assert.equal(list().total,1);
  const item=list('this').items[0];
  assert.equal(item.omittedNames,2);
  assert.equal(item.names[0],'find-this.md');
  assert.deepEqual(workLabel('right\u200bnow\u2063here'),{label:'right now here',labelTruncated:false});
});

test('the directory stops at its fixed visit limit and discloses partial coverage',t=>{
  const {path,list}=files(t);
  for(let n=0;n<1025;n++)writeFileSync(join(path,'some-'+n+'.md'),'');
  const result=list('some',20);
  assert.equal(result.items.length,20);
  assert.equal(result.partial,true);
  assert.equal(result.total,1024);
  assert.equal(result.more,true);
});

test('an absolute home alias is local only while it selects this store, and chains stay in bounds',t=>{
  const {path}=files(t),root=join(path,'..'),alias=join(root,'.moment');
  const registry={systemId:'bcacbb0d-12be-4ce8-9288-a60e5fe26bd8',projects:[]};
  const incidentId='729e2084-38a6-474b-a816-94e0fdd448fe';
  mkdirSync(join(root,'incidents',incidentId),{recursive:true});
  writeFileSync(join(root,'incidents',incidentId,'intent.md'),'private');
  symlinkSync(root,alias,'dir');
  symlinkSync(join(alias,'incidents',incidentId,'intent.md'),join(path,'first.md'));
  symlinkSync('first.md',join(path,'second.md'));
  symlinkSync('second.md',join(path,'third.md'));
  const list=()=>workspaceDirectory({root,alias,registry},{index:'files'});
  const good=list();
  assert.equal(good.partial,false);
  assert.deepEqual(good.items,[{names:['first.md','second.md','third.md'],omittedNames:0,incidentId}]);
  symlinkSync('second-cycle.md',join(path,'first-cycle.md'));
  symlinkSync('first-cycle.md',join(path,'second-cycle.md'));
  symlinkSync('first.md/../third.md',join(path,'unresolvable.md'));
  symlinkSync('third.md/',join(path,'file-as-directory.md'));
  symlinkSync('third.md/.',join(path,'file-as-parent.md'));
  symlinkSync('outside',join(path,'hop'),'dir');
  symlinkSync('hop/../first.md',join(path,'escaping.md'));
  assert.equal(list().partial,true);
  assert.deepEqual(list().items,good.items);
  rmSync(alias);
  symlinkSync(path,alias,'dir');
  assert.equal(list().total,0);
});


test('only routing can read a legacy readable manifest inside a private store',t=>{
  const root=join(files(t).path,'..');
  const systemId='bcacbb0d-12be-4ce8-9288-a60e5fe26bd8',contextId='a0000000-0000-4000-8000-000000000001';
  const incidentId='729e2084-38a6-474b-a816-94e0fdd448fe',id='10000000-0000-4000-8000-000000000001';
  const registry={formatVersion:1,systemId,projects:[{id,label:'Pack',contextIds:[contextId]}]};
  writeFileSync(join(root,'registry.json'),JSON.stringify(registry),{mode:0o600});
  function manifest(group,key){
    const dir=join(root,group,key);
    mkdirSync(dir,{recursive:true,mode:0o700});
    const path=join(dir,'manifest.json');
    writeFileSync(path,JSON.stringify({formatVersion:1,contextId,id:key,projectIds:[id]}));
    chmodSync(path,0o644);
    return path;
  }
  manifest('contexts',contextId);
  const path=manifest('incidents',incidentId);
  const view=()=>{
    const row={aliases:new Set(),projects:[]};
    const {metadata}=readWorkspaceIndex(root,systemId,contextId,new Map([[incidentId,row]]));
    return [metadata,row.projects.map(p=>p.id)];
  };
  assert.deepEqual(view(),['local',[id]]);
  assert.equal(lstatSync(path).mode&0o777,0o644);
  assert.throws(()=>readPrivateJson(path),{code:'UNAUTHENTICATED'});
  for(const mode of [0o664,0o646,0o777]){
    chmodSync(path,mode);
    assert.deepEqual(view(),['partial',[]]);
  }
  chmodSync(path,0o644);
  chmodSync(root,0o755);
  assert.deepEqual(view(),['partial',[]]);
  chmodSync(root,0o700);
  chmodSync(join(root,'incidents'),0o770);
  assert.deepEqual(view(),['partial',[]]);
});
