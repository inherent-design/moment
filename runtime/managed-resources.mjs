import {lstatSync} from 'node:fs';
import {resolve,relative,isAbsolute,sep} from 'node:path';
import {fail,canonical} from './json.mjs';

const inside=(root,path)=>{const r=relative(root,path);return !isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+sep);};

/** A claim retains its admission coordinates. Mutable stream/checkouts do not
 * redirect it. Native anchor coordinates additionally detect same-object aliases. */
export function observeParticipationPath(root,components,recursive){
 const before=lstatSync(root,{bigint:true});
 if(!before.isDirectory()||before.isSymbolicLink()||before.birthtimeNs<=0n)fail('CAPABILITY_UNAVAILABLE','Participation needs an attributable real native directory');
 if(components.length>64||components.some(p=>!p||['.','..'].includes(p)||p.includes('/')||p.includes('\\')))fail('INVALID_ARGUMENT','Select at most64 exact normalized path components');
 let path=root;
 for(const component of components){
  path=resolve(path,component);let s;try{s=lstatSync(path);}catch(error){if(error.code==='ENOENT')break;throw error;}
  if(s.isSymbolicLink())fail('FORBIDDEN','A participation scope crosses a symlink; qualify its real namespace first');
 }
 const after=lstatSync(root,{bigint:true});
 if(before.dev!==after.dev||before.ino!==after.ino||before.birthtimeNs!==after.birthtimeNs)fail('REVISION_CONFLICT','Participation root changed during observation','refresh');
 return {path:resolve(root,...components),recursive,anchor:{path:root,device:String(before.dev),inode:String(before.ino),birthtimeNs:String(before.birthtimeNs)},components};
}

export function participationPaths(participation){
 if(!participation.resourceScopes||participation.resourceScopes.length!==participation.resources.length||participation.resourceScopes.some((scope,i)=>canonical(scope.resource)!==canonical(participation.resources[i])))return undefined;
 return participation.resourceScopes.flatMap(scope=>scope.paths);
}

export function participationPathsOverlap(a,b){
 const overlaps=(x,y)=>x===y||a.recursive&&inside(x,y)||b.recursive&&inside(y,x);
 if(overlaps(a.path,b.path))return true;
 if(a.anchor.device!==b.anchor.device||a.anchor.inode!==b.anchor.inode||a.anchor.birthtimeNs!==b.anchor.birthtimeNs)return false;
 // Compare normalized coordinates within the same original object, even if its
 // checkout ID or spelling changed. Never authorize following a later pathname.
 return overlaps(resolve('/',...a.components),resolve('/',...b.components));
}
