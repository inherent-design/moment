import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, renameSync, realpathSync, mkdirSync, symlinkSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { identifyProject, normalizeOrigin, observeCheckoutLocation } from '../runtime/projects.mjs';

test('Git locations stay unambiguous on unborn branches and names spanning lines',t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'moment-projects-')));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  for(const name of ['two words','two\nlines']){
    const repo=join(root,name);
    const git=(...args)=>execFileSync('git',args,{encoding:'utf8',stdio:'pipe',
      env:{...process.env,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'}});
    git('init','--initial-branch=main',repo);
    const before=observeCheckoutLocation(repo,[root]);
    assert.equal(before.head,undefined);
    assert.equal(before.commonDir,join(repo,'.git'));
    git('-C',repo,'-c','user.name=Moment test','-c','user.email=test@example.invalid',
        'commit','--allow-empty','-m','fixture');
    const after=observeCheckoutLocation(repo,[root]);
    assert.equal(after.head,git('-C',repo,'rev-parse','--verify','HEAD').trim());
    assert.deepEqual(after,{...before,head:after.head});
    assert.equal(identifyProject({projects:[]},repo).actual.path,repo);
  }
});

test('real worktrees share a registered identity while clones and moves need explicit association', t => {
  const root = mkdtempSync(join(tmpdir(), 'moment-projects-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repository = join(root, 'repository'), clone = join(root, 'clone'), worktree = join(root, 'worktree');
  const git = args => execFileSync('git', args, { stdio: 'pipe' });
  git(['init', '--initial-branch=main', repository]);
  git(['-C', repository, '-c', 'user.name=Moment test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-m', 'fixture']);
  git(['-C', repository, 'remote', 'add', 'origin', 'git@github.com:example/project.git']);
  git(['clone', repository, clone]);
  git(['-C', clone, 'remote', 'set-url', 'origin', 'https://github.com/example/project.git']);
  git(['-C', repository, 'worktree', 'add', '-b', 'fixture', worktree]);
  const project = { id: randomUUID(), label: 'fixture', locations: [{ path: repository, kind: 'git-worktree' }], origins: ['git@github.com:example/project.git'], contextIds: [] };
  const registry = { formatVersion: 1, systemId: randomUUID(), projects: [project] };
  const before = JSON.stringify(registry);
  assert.equal(identifyProject(registry, repository).projectId, project.id);
  assert.equal(identifyProject(registry, worktree).basis, 'git-worktree');
  const nested=join(worktree,'nested');
  mkdirSync(nested);
  assert.equal(identifyProject(registry,nested).basis,'git-worktree');
  const duplicate = identifyProject(registry, clone);
  assert.equal(duplicate.status, 'unresolved');
  assert.deepEqual(duplicate.candidateIds, [project.id]);
  assert.equal(JSON.stringify(registry), before);
  const moved = join(root, 'moved'); renameSync(clone, moved);
  assert.equal(identifyProject(registry, moved).status, 'unresolved');
  project.locations.push({ path: moved, kind: 'git-worktree' });
  assert.equal(identifyProject(registry, moved).projectId, project.id);
  assert.equal(normalizeOrigin('https://token@example.invalid/owner/project.git'), 'example.invalid/owner/project');
});

test('an enclosing repository, missing checkout and inherited Git environment do not lend project identity', t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'moment-boundaries-')));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const git=(...args)=>execFileSync('git',args,{stdio:'pipe'});
  git('init','--initial-branch=main',root);
  const path=join(root,'work'),other=join(root,'work-next'),nested=join(path,'docs');
  mkdirSync(nested,{recursive:true});mkdirSync(other);
  const project={id:randomUUID(),locations:[{path,kind:'directory'}],origins:[]};
  const lookup=x=>identifyProject({projects:[project]},x);
  assert.equal(lookup(root).status,'unknown');
  assert.equal(lookup(other).status,'unknown');
  assert.equal(lookup(nested).basis,'location');
  const alias=join(root,'alias');
  symlinkSync(path,alias,'dir');
  assert.equal(lookup(alias).projectId,project.id);
  git('init','--initial-branch=main',nested);
  assert.equal(lookup(nested).status,'unknown');
  project.locations=[{path:nested,kind:'git-worktree'}];
  const saved=process.env.GIT_DIR;
  try{
    process.env.GIT_DIR=join(nested,'.git');
    assert.equal(lookup(other).status,'unknown');
  }finally{if(saved===undefined)delete process.env.GIT_DIR;else process.env.GIT_DIR=saved;}
  renameSync(nested,join(root,'moved'));
  assert.equal(lookup(nested).status,'unknown');
});

test('only the registered checkout and verified linked worktrees can use a repository identity',t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'moment-worktrees-')));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const main=join(root,'main'),linked=join(root,'linked'),copy=join(root,'copy');
  const git=(...args)=>execFileSync('git',args,{stdio:'pipe'});
  git('init','--initial-branch=main',main);
  git('-C',main,'-c','user.name=Test','-c','user.email=test@example.invalid','-c','commit.gpgsign=false','commit','--allow-empty','-m','start');
  git('-C',main,'worktree','add','-b','linked',linked);
  const project={id:randomUUID(),locations:[{path:main,kind:'git-worktree'}],origins:[]};
  const lookup=x=>identifyProject({projects:[project]},x);
  mkdirSync(copy);writeFileSync(join(copy,'.git'),'gitdir: ../main/.git\n');
  assert.notEqual(lookup(copy).status,'matched');
  writeFileSync(join(root,'.git'),'gitdir: main/.git\n');
  project.locations[0].path=root;
  assert.equal(lookup(main).projectId,project.id);
  assert.equal(lookup(linked).basis,'git-worktree');
  assert.equal(lookup(root).projectId,project.id);
  const peer={...project,id:randomUUID()};
  assert.equal(identifyProject({projects:[project,peer]},linked).status,'ambiguous');
  // A worktree list can contain a real path with the wrong current marker.
  const second=join(root,'second');
  git('-C',main,'worktree','add','-b','second',second);
  assert.equal(lookup(second).projectId,project.id);
  writeFileSync(join(second,'.git'),readFileSync(join(linked,'.git')));
  assert.notEqual(lookup(second).status,'matched');
  assert.throws(()=>observeCheckoutLocation(second,[root]),{code:'IDENTITY_CONFLICT'});
  project.locations[0].path=second;
  assert.notEqual(lookup(main).status,'matched');
});


test('a broken nested marker and copied pointer cannot fall back to a registered directory',t=>{
  const base=realpathSync(mkdtempSync(join(tmpdir(),'moment-marker-')));
  t.after(()=>rmSync(base,{recursive:true,force:true}));
  const root=join(base,'root'),nested=join(root,'nested'),peer=join(base,'peer');
  mkdirSync(nested,{recursive:true});
  execFileSync('git',['init','--initial-branch=main',peer],{stdio:'pipe'});
  const project={id:randomUUID(),locations:[{path:root,kind:'directory'}],origins:[]};
  const find=path=>identifyProject({projects:[project]},path);
  assert.equal(find(nested).projectId,project.id);
  writeFileSync(join(nested,'.git'),'gitdir: ../absent\n');
  assert.notEqual(find(nested).status,'matched');
  writeFileSync(join(root,'.git'),'gitdir: ../peer/.git\n');
  assert.notEqual(find(root).status,'matched');
});

test('trailing whitespace on disk is part of an identity',t=>{
  const base=realpathSync(mkdtempSync(join(tmpdir(),'moment-space-')));
  t.after(()=>rmSync(base,{recursive:true,force:true}));
  const plain=join(base,'repo'),distinct=plain+' ';
  for(const folder of [plain,distinct])execFileSync('git',['init','--initial-branch=main',folder],{stdio:'pipe'});
  const project={id:randomUUID(),locations:[{path:distinct,kind:'git-worktree'}],origins:[]};
  const owner=identifyProject({projects:[project]},distinct);
  assert.equal(owner.actual.path,distinct);
  assert.equal(owner.projectId,project.id);
  assert.equal(observeCheckoutLocation(distinct,[base]).path,distinct);
});
