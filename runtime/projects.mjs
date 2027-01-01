import { realpathSync,lstatSync,openSync,fstatSync,readSync,closeSync,constants } from 'node:fs';
import { resolve, isAbsolute, join, sep,dirname,relative } from 'node:path';
import { execFileSync } from 'node:child_process';
import {readVersioned} from './home.mjs';
import {fail} from './json.mjs';
import {managedAttachment} from './semantic-core.mjs';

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
  // A caller can itself be running under Git, for example in a commit hook.
  // Its repository and injected config say nothing about the requested path.
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.startsWith('GIT_')));
  env.GIT_OPTIONAL_LOCKS='0';
  try { return execFileSync('git', ['-C', cwd, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).replace(/\n$/,''); }
  catch { return undefined; }
}

// A committed checkout can report the three observations in one process.
// Keep the original path for unborn HEADs and filenames containing newlines.
// The independent HEAD and directory-identity checks still run below.
function gitLocation(cwd,withHead=false) {
  const batch=git(cwd,['rev-parse','--show-toplevel','--git-common-dir',...withHead?['--verify','HEAD']:[]]);
  if(!batch&&!withHead)return [];
  const fields=batch?.split('\n');
  if(fields?.length===(withHead?3:2) && fields.every(x=>x && x===x.trim() && !x.includes('\r')) &&
     isAbsolute(fields[0]) && (!withHead || /^[a-f0-9]{40,64}$/.test(fields[2])))return fields;
  const top=git(cwd,['rev-parse','--show-toplevel']);
  if(!top)return [];
  return [top,git(cwd,['rev-parse','--git-common-dir']),withHead?git(cwd,['rev-parse','--verify','HEAD']):undefined];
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

// A guidance lookup needs only registered directory boundaries enclosing
// this checkout. Check the selected path before resolving any real alias.
export function guidanceDirectories(registry,systemId,location,roots,aliases){
 const selected=checkoutPath(location,aliases,path=>inside(roots,path));
 if(registry?.formatVersion!==1||registry.systemId!==systemId||!Array.isArray(registry.projects)||registry.projects.length>256)
  fail('IDENTITY_CONFLICT','Guidance cannot identify the project registry');
 const directories=[];
 for(const project of registry.projects){
  if(!Array.isArray(project?.locations)||project.locations.length>64)fail('LIMIT_EXCEEDED','Guidance project locations exceed the supported bound');
  for(const entry of project.locations){
   if(entry?.kind!=='directory'||typeof entry.path!=='string'||!isAbsolute(entry.path))continue;
   if(!inside([...roots,...aliases],entry.path)||!inside([entry.path],location)&&!inside([entry.path],selected))continue;
   const path=realpathSync(entry.path);
   if(inside(roots,path)&&inside([path],selected))directories.push(path);
  }
 }
 return directories;
}

// Read one small Git pointer without following a final symlink. Callers
// establish the applicable root before selecting the file.
function pointer(path){
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const s=fstatSync(fd,{bigint:true});
  if(!s.isFile()||s.size>4096n)fail('UNSUPPORTED_VERSION','Git location metadata is unsupported');
  const b=Buffer.alloc(4097),n=readSync(fd,b,0,b.length,0);
  if(n>4096)fail('LIMIT_EXCEEDED','Git metadata exceeded its bound');
  const after=fstatSync(fd,{bigint:true});
  if(BigInt(n)!==s.size||s.dev!==after.dev||s.ino!==after.ino||s.size!==after.size||s.mtimeNs!==after.mtimeNs||s.ctimeNs!==after.ctimeNs)
   fail('REVISION_CONFLICT','Git metadata changed while observed','refresh');
  return new TextDecoder('utf8',{fatal:true}).decode(b.subarray(0,n)).replace(/\r?\n$/,'');
 }finally{closeSync(fd);}
}

function pointsBack(gitDir,root,read){
 const back=read(join(gitDir,'gitdir'));
 return !!back&&resolve(gitDir,back)===join(root,'.git');
}

/** Bounded metadata-only observation. Qualify .git/commondir destinations before
 * letting Git follow them; a registered read root is not a global FS grant. */
export function observeCheckoutLocation(location,readRoots,{aliases=readRoots,directories=[],onMarker}={}){
 const fits=path=>inside(readRoots,path);
 const selected=checkoutPath(location,aliases,fits);
 const identity=path=>{const s=lstatSync(path,{bigint:true});if(!s.isDirectory()||s.isSymbolicLink())fail('IDENTITY_CONFLICT','Checkout metadata directory is not a real directory');return {device:String(s.dev),inode:String(s.ino)};};
 const text=path=>{
  if(!fits(path))fail('FORBIDDEN','Git metadata points outside admitted roots');
  return pointer(path);
 };
 let root=selected,gitDir,searchComplete=false;
 for(let count=0;count<64;count++){
  const marker=join(root,'.git');onMarker?.(marker);
  let st;try{st=lstatSync(marker);}catch(error){if(error.code!=='ENOENT')throw error;}
  if(st){
   if(st.isSymbolicLink())fail('IDENTITY_CONFLICT','Git metadata marker is a symlink');
   if(st.isDirectory())gitDir=marker;
   else if(st.isFile()){const value=text(marker);if(!value.startsWith('gitdir: '))fail('UNSUPPORTED_VERSION','Git worktree marker is unsupported');gitDir=resolve(root,value.slice(8));}
   else fail('UNSUPPORTED_VERSION','Git metadata marker has an unsupported type');break;
  }
  // A registered directory beneath another repository is its own root.
  // Look at a nested checkout first. Never adopt the enclosing repository.
  if(directories.includes(root))return {path:root,kind:'directory',rootIdentity:identity(root),origins:[]};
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
 if(gitDir!==commonDir){
  // Git links a worktree in both directions. Reading the forward pointer
  // alone would allow a copied marker to stand in for a different checkout.
  let verified=false;
  try{verified=pointsBack(gitDir,root,text);}catch(error){if(error.code!=='ENOENT')throw error;}
  if(!verified)fail('IDENTITY_CONFLICT','Git worktree does not point back to this checkout');
 }
 const [top,common,head]=gitLocation(root,true);
 if(!top||!common)fail('CAPABILITY_UNAVAILABLE','Git could not qualify this checkout metadata');
 if(realpathSync(top)!==root||realpathSync(isAbsolute(common)?common:resolve(root,common))!==commonDir)fail('IDENTITY_CONFLICT','Git observations disagree with admitted metadata');
 if(head!==undefined&&!/^[a-f0-9]{40,64}$/.test(head))fail('UNSUPPORTED_VERSION','Git HEAD representation is unsupported');
 if(head!==git(root,['rev-parse','--verify','HEAD'])||JSON.stringify(rootIdentity)!==JSON.stringify(identity(root))||JSON.stringify(commonDirIdentity)!==JSON.stringify(identity(commonDir))||JSON.stringify(gitDirIdentity)!==JSON.stringify(identity(gitDir)))fail('REVISION_CONFLICT','Checkout changed during observation','refresh');
 return {path:root,kind:'git-worktree',rootIdentity,commonDir,commonDirIdentity,gitDir,gitDirIdentity,...(head?{head}:{}),origins:[]};
}
function inspectProject(location) {
  const path = canonicalPath(location);
  const [worktree,common] = gitLocation(path);
  if (!worktree || !common) return { path, kind: 'directory', origins: [] };
  const origin = git(worktree, ['config', '--local', '--get', 'remote.origin.url']);
  return { path: canonicalPath(worktree), kind: 'git-worktree', commonDir: canonicalPath(isAbsolute(common) ? common : resolve(path, common)), origins: origin ? [normalizeOrigin(origin)] : [] };
}

function directory(path) {
  try {
    const actual=realpathSync(path);
    if(lstatSync(actual).isDirectory())return actual;
  }catch{ /* A missing registration is not positive routing evidence. */ }
}

function worktrees(actual) {
  const paths=new Set();
  if(!actual.commonDir)return paths;
  const listing=git(actual.path,['worktree','list','--porcelain','-z']);
  for(const block of listing?.split('\0\0')??[]){
    if(!block.startsWith('worktree '))continue;
    const path=block.slice(9).split('\0',1)[0];
    if(isAbsolute(path))paths.add(path);
  }
  return paths;
}

function gitTarget(root){
  const marker=join(root,'.git');
  if(!lstatSync(marker).isFile())return;
  const line=pointer(marker);
  if(line.startsWith('gitdir: '))return resolve(root,line.slice(8));
}

// Worktree lists include paths whose marker has since been replaced.
// Require the common repository and both directions of a linked checkout.
function member(root,common){
  try{
    const marker=join(root,'.git');
    if(marker===common)return lstatSync(marker).isDirectory();
    const target=gitTarget(root);
    if(!target||dirname(target)!==join(common,'worktrees')||directory(target)!==target)return false;
    return pointsBack(target,root,pointer)&&resolve(target,pointer(join(target,'commondir')))===common;
  }catch{return false;}
}

// Some registered containers have a .git file pointing at their own main
// checkout. Only consider a marker at the registered directory itself. Never
// ask Git to search upwards from every registration in the user's home.
export function ownsMain(root,common) {
  if(!common || !inside([root],common) || common!==join(dirname(common),'.git'))return false;
  try{return gitTarget(root)===common&&member(dirname(common),common);}catch{return false;}
}

// A failed Git probe alone cannot tell an ordinary directory from a
// nested checkout whose marker is broken, unreadable or unsupported.
function plainDirectory(path,root) {
  for(let depth=0;depth<64;depth++){
    try {lstatSync(join(path,'.git'));return false;}
    catch(error){if(error.code!=='ENOENT')return false;}
    if(path===root)return true;
    path=dirname(path);
  }
  return false;
}

/** Discovery reports candidates; it never relocates, merges, grants, or edits a project. */
export function identifyProject(registry, location) {
  if(registry.projects.length>256||registry.projects.some(project=>project.locations.length>64))
    fail('LIMIT_EXCEEDED','Project discovery supports up to 256 projects and 64 locations per project. Choose a project by ID.');
  const path=directory(location);
  if(!path)return {status:'unknown',candidateIds:[],basis:'location'};
  const actual=inspectProject(path),trees=worktrees(actual);
  const here=trees.has(actual.path)&&inside([actual.path],path)&&member(actual.path,actual.commonDir);
  const exact=new Set(),shared=new Set();
  for(const project of registry.projects)for(const entry of project.locations){
    if(!isAbsolute(entry.path))continue;
    const root=directory(entry.path);
    if(!root)continue;
    if(inside([root],path) && (here && root===actual.path ||
        entry.kind==='directory' && (actual.commonDir?here&&inside([actual.path],root):plainDirectory(path,root))))exact.add(project.id);
    else if(here&&trees.has(root)){
      // Worktree lists can retain a removed path after it was reused.
      if(member(root,actual.commonDir))shared.add(project.id);
    }else if(entry.kind==='git-worktree'&&actual.commonDir&&trees.has(dirname(actual.commonDir))&&ownsMain(root,actual.commonDir)){
      if(root===path)exact.add(project.id);
      else if(here)shared.add(project.id);
    }
  }
  const hints=registry.projects.filter(project=>project.origins.some(origin=>actual.origins.includes(normalizeOrigin(origin))));
  const choice=managedAttachment({exact:exact.size,shared:shared.size,origin:hints.length>0,current:true});
  if(choice==='matched-location')return {status:'matched',projectId:[...exact][0],basis:'location',actual};
  if(choice==='matched-worktree')return {status:'matched',projectId:[...shared][0],basis:'git-worktree',actual};
  if(choice==='ambiguous-project')return {status:'ambiguous',candidateIds:[...(exact.size?exact:shared)],basis:exact.size?'location':'git-worktree',actual};
  return {status:choice==='origin-hint'?'unresolved':'unknown',candidateIds:hints.map(p=>p.id),basis:'origin-hint',actual};
}
