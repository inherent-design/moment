import { realpathSync,lstatSync,openSync,fstatSync,readSync,closeSync,constants } from 'node:fs';
import { resolve, isAbsolute, join, sep,dirname,relative } from 'node:path';
import { execFileSync } from 'node:child_process';
import {readVersioned} from './home.mjs';
import {fail} from './json.mjs';

/** Central association metadata is routing evidence, independently of domain authority. */
export function associatedProjectIds(home,contextId) {
  try {
    const base=realpathSync(join(home.root,'contexts')),path=realpathSync(join(base,contextId,'manifest.json'));
    if(!path.startsWith(base+sep))fail('INVALID_ARGUMENT','Context manifest escapes central storage');
    const manifest=readVersioned(path);
    if(manifest.id!==contextId || !Array.isArray(manifest.projectIds))fail('INVALID_ARGUMENT','Invalid context association');
    return manifest.projectIds;
  }catch(error){if(error.code==='ENOENT')return [];throw error;}
}

const canonicalPath = value => { try { return realpathSync(value); } catch { return resolve(value); } };
export function normalizeOrigin(value) {
  const scp = value.match(/^(?:[^@/:]+@)?([^/:]+):(.+)$/);
  if (scp && !value.includes('://')) return `${scp[1].toLowerCase()}/${scp[2].replace(/\.git\/?$/, '').replace(/\/$/, '')}`;
  try {
    const url = new URL(value);
    return `${url.host.toLowerCase()}${url.pathname.replace(/\.git\/?$/, '').replace(/\/$/, '')}`;
  } catch { return value; }
}

function git(cwd, args) {
  try { return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim(); }
  catch { return undefined; }
}

const inside=(roots,path)=>roots.some(root=>{
 const part=relative(root,path);
 return !isAbsolute(part)&&part!=='..'&&!part.startsWith('..'+sep);
});
function checkoutPath(location,aliases,fits){
 if(!isAbsolute(location)||!inside(aliases,location)&&!fits(location))fail('FORBIDDEN','Checkout location is outside admitted roots');
 const selected=realpathSync(location);
 if(!fits(selected))fail('FORBIDDEN','Checkout alias resolves outside admitted roots');
 if(!lstatSync(selected).isDirectory())fail('IDENTITY_CONFLICT','Checkout location must be a directory');
 return selected;
}

// A new association must fit the selected policy before publishing routing
// metadata. The native observer still checks the stored root identities.
export function projectLocation(location,policy){
 if(!policy?.enabled)fail('FORBIDDEN','Project association requires an enabled managed policy with a read root for this checkout');
 const aliases=policy.roots.filter(root=>root.read).map(root=>root.path);
 if(!inside(aliases,location))fail('FORBIDDEN','Checkout observation is outside the admitted read roots');
 const roots=aliases.map(root=>realpathSync(root));
 return checkoutPath(location,aliases,path=>inside(roots,path));
}

/** Bounded metadata-only observation. Qualify .git/commondir destinations before
 * letting Git follow them; a registered read root is not a global FS grant. */
export function observeCheckoutLocation(location,readRoots,{aliases=readRoots}={}){
 const fits=path=>inside(readRoots,path);
 const selected=checkoutPath(location,aliases,fits);
 const identity=path=>{const s=lstatSync(path,{bigint:true});if(!s.isDirectory()||s.isSymbolicLink())fail('IDENTITY_CONFLICT','Checkout metadata directory is not a real directory');return {device:String(s.dev),inode:String(s.ino)};};
 const text=path=>{
  if(!fits(path))fail('FORBIDDEN','Git metadata points outside admitted roots');
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try{const s=fstatSync(fd,{bigint:true});if(!s.isFile()||s.size>4096n)fail('UNSUPPORTED_VERSION','Git location metadata is unsupported');const b=Buffer.alloc(4097);const n=readSync(fd,b,0,b.length,0);if(n>4096)fail('LIMIT_EXCEEDED','Git metadata exceeded its bound');const after=fstatSync(fd,{bigint:true});if(s.dev!==after.dev||s.ino!==after.ino||s.size!==after.size||s.mtimeNs!==after.mtimeNs||s.ctimeNs!==after.ctimeNs)fail('REVISION_CONFLICT','Git metadata changed while observed','refresh');return new TextDecoder('utf8',{fatal:true}).decode(b.subarray(0,n)).trim();}finally{closeSync(fd);}
 };
 let root=selected,gitDir,searchComplete=false;
 for(let count=0;count<64;count++){
  const marker=join(root,'.git');let st;try{st=lstatSync(marker);}catch(error){if(error.code!=='ENOENT')throw error;}
  if(st){
   if(st.isSymbolicLink())fail('IDENTITY_CONFLICT','Git metadata marker is a symlink');
   if(st.isDirectory())gitDir=marker;
   else if(st.isFile()){const value=text(marker);if(!value.startsWith('gitdir: '))fail('UNSUPPORTED_VERSION','Git worktree marker is unsupported');gitDir=resolve(root,value.slice(8));}
   else fail('UNSUPPORTED_VERSION','Git metadata marker has an unsupported type');break;
  }
  const parent=dirname(root);if(parent===root||!fits(parent)){searchComplete=true;break;}root=parent;
 }
 if(!gitDir&&!searchComplete)fail('LIMIT_EXCEEDED','Checkout ancestor search reached its 64-directory bound; select a shallower admitted root');
 if(!gitDir)return {path:selected,kind:'directory',rootIdentity:identity(selected),origins:[]};
 if(!fits(gitDir))fail('FORBIDDEN','Git directory lies outside admitted read roots');
 identity(gitDir);if(realpathSync(gitDir)!==gitDir)fail('IDENTITY_CONFLICT','Git directory resolves through an unexpected alias');
 let commonDir=gitDir;
 try{const common=text(join(gitDir,'commondir'));commonDir=resolve(gitDir,common);}catch(error){if(error.code!=='ENOENT')throw error;}
 if(!fits(commonDir))fail('FORBIDDEN','Git common directory lies outside admitted read roots');
 const rootIdentity=identity(root),commonDirIdentity=identity(commonDir),gitDirIdentity=identity(gitDir);
 if(realpathSync(commonDir)!==commonDir)fail('IDENTITY_CONFLICT','Common Git directory resolves differently');
 const top=git(root,['rev-parse','--show-toplevel']),common=git(root,['rev-parse','--git-common-dir']);
 if(!top||!common)fail('CAPABILITY_UNAVAILABLE','Git could not qualify this checkout metadata');
 if(realpathSync(top)!==root||realpathSync(isAbsolute(common)?common:resolve(root,common))!==commonDir)fail('IDENTITY_CONFLICT','Git observations disagree with admitted metadata');
 const head=git(root,['rev-parse','--verify','HEAD']);
 if(head!==undefined&&!/^[a-f0-9]{40,64}$/.test(head))fail('UNSUPPORTED_VERSION','Git HEAD representation is unsupported');
 if(head!==git(root,['rev-parse','--verify','HEAD'])||JSON.stringify(rootIdentity)!==JSON.stringify(identity(root))||JSON.stringify(commonDirIdentity)!==JSON.stringify(identity(commonDir))||JSON.stringify(gitDirIdentity)!==JSON.stringify(identity(gitDir)))fail('REVISION_CONFLICT','Checkout changed during observation','refresh');
 return {path:root,kind:'git-worktree',rootIdentity,commonDir,commonDirIdentity,gitDir,gitDirIdentity,...(head?{head}:{}),origins:[]};
}
function inspectProject(location) {
  const path = canonicalPath(location);
  const worktree = git(path, ['rev-parse', '--show-toplevel']);
  if (!worktree) return { path, kind: 'directory', origins: [] };
  const common = git(worktree, ['rev-parse', '--git-common-dir']);
  const origin = git(worktree, ['config', '--get', 'remote.origin.url']);
  return { path: canonicalPath(worktree), kind: 'git-worktree', commonDir: canonicalPath(isAbsolute(common) ? common : resolve(worktree, common)), origins: origin ? [normalizeOrigin(origin)] : [] };
}

/** Discovery reports candidates; it never relocates, merges, grants, or edits a project. */
export function identifyProject(registry, location) {
  const actual = inspectProject(location);
  const exact = registry.projects.filter(project => project.locations.some(entry => canonicalPath(entry.path) === actual.path));
  if (exact.length === 1) return { status: 'matched', projectId: exact[0].id, basis: 'location', actual };
  if (exact.length > 1) return { status: 'ambiguous', candidateIds: exact.map(project => project.id), basis: 'location', actual };
  const shared = actual.commonDir ? registry.projects.filter(project => project.locations.some(entry => {
    const inspected = inspectProject(entry.path);
    return inspected.commonDir === actual.commonDir;
  })) : [];
  if (shared.length === 1) return { status: 'matched', projectId: shared[0].id, basis: 'git-worktree', actual };
  if (shared.length > 1) return { status: 'ambiguous', candidateIds: shared.map(project => project.id), basis: 'git-worktree', actual };
  const candidates = registry.projects.filter(project => project.origins.some(origin => actual.origins.includes(normalizeOrigin(origin))));
  return { status: candidates.length ? 'unresolved' : 'unknown', candidateIds: candidates.map(project => project.id), basis: 'origin-hint', actual };
}
