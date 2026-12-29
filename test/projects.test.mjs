import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, renameSync, realpathSync, mkdirSync } from 'node:fs';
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
