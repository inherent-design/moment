import {lstatSync,realpathSync} from 'node:fs';
import {relative,join,isAbsolute,sep} from 'node:path';
import {fail} from './json.mjs';
import {capturePath} from './captures.mjs';
import {observeCheckoutLocation} from './projects.mjs';

const inside=(base,path)=>{const p=relative(base,path);return p!==''&&p!=='..'&&!p.startsWith('..'+sep)&&!isAbsolute(p);};

/** Qualify only program-owned namespace classes. The native store root comes
 * from the actual host port, never a caller-provided path or project label. */
export function observeManagedOutputScope({storeRoot,checkout,path,namespace,work,readRoots}){
 let anchor,kind;
 if(namespace==='project-generated'&&inside(checkout.path,path)){
  anchor=checkout.path;kind='checkout';const parts=relative(anchor,path).split(sep);
  if(parts[0].normalize('NFD').toLowerCase()==='.git'&&parts[1]?.normalize('NFD').toLowerCase()!=='captures')fail('FORBIDDEN','Git administration is not generated output; only its exact captures branch can be bound');
 }else if(namespace==='project-generated'&&checkout.kind==='git-worktree'){
  const actual=observeCheckoutLocation(checkout.path,readRoots);
  if(actual.gitDir!==checkout.gitDir||actual.gitDirIdentity?.device!==checkout.gitDirIdentity?.device||actual.gitDirIdentity?.inode!==checkout.gitDirIdentity?.inode)fail('IDENTITY_CONFLICT','Current worktree Git directory differs from its admitted native observation');
  anchor=actual.gitDir&&join(actual.gitDir,'captures');kind='git-captures';
 }else if(namespace==='coordination'&&storeRoot){anchor=join(storeRoot,'coordination');kind='coordination';}
 else if(namespace==='incident-captures'&&storeRoot){anchor=join(storeRoot,'incidents',work.incidentId,'captures');kind='incident-captures';}
 if(!anchor||!inside(anchor,path))fail('FORBIDDEN','Select a dedicated output below the actual checkout, worktree Git captures, or qualified canonical coordination/capture namespace');
 if(realpathSync(anchor)!==anchor)fail('IDENTITY_CONFLICT','Output namespace anchor resolves through an unexpected alias');
 const before=lstatSync(anchor,{bigint:true}),parts=relative(anchor,path).split(sep);
 if(!before.isDirectory()||before.isSymbolicLink()||before.birthtimeNs<=0n)fail('CAPABILITY_UNAVAILABLE','Output namespace anchor has no attributable native directory identity');
 if(parts.some(part=>!part||part==='.'||part==='..')||parts.length>64)fail('FORBIDDEN','Output namespace must use bounded confined native components');
 capturePath(anchor,parts.join('/'));
 const after=lstatSync(anchor,{bigint:true});if(before.dev!==after.dev||before.ino!==after.ino||before.birthtimeNs!==after.birthtimeNs)fail('REVISION_CONFLICT','Output namespace anchor changed during its metadata observation','refresh');
 return {parts,...(kind!=='checkout'?{nativeScope:{kind,anchor:{path:anchor,device:String(before.dev),inode:String(before.ino),birthtimeNs:String(before.birthtimeNs)}}}:{})};
}
