import {relative,resolve,isAbsolute,sep} from 'node:path';
import {canonical,fail} from './json.mjs';

// Per-object and per-admission only: no cross-actor/context permission cache.
const observed=new WeakMap(),same=(a,b)=>canonical(a)===canonical(b);
export const managedNamespacePath=path=>typeof path==='string'&&/^managed\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(path);
const scope=value=>typeof value.namespace==='string'?value.namespace:value.namespace?.path;
const targetKey=value=>[value.systemId,value.contextId,value.incidentId];

/** Native owner authorization precedes even namespace metadata. No payload
 * access, automatic admission, claim closure or loss authority is inferred. */
export async function admitManagedNamespace(value,target,domain,effect='read'){
 const path=scope(value),binding=value.namespaceBinding??value.namespace?.binding;
 if(!managedNamespacePath(path)){
  if(binding)fail('INVALID_ARGUMENT','Managed artifact binding requires its stable managed namespace');
  return;
 }
 observed.delete(value);
 if(!binding)fail('FORBIDDEN','Managed capture namespace needs its original native artifact binding');
 let description;
 try{description=await domain('system.describe',{protocolVersion:'0.1',includeManagedNamespaces:true});}catch(error){if(['INVALID_ARGUMENT','UNSUPPORTED_VERSION'].includes(error.code))fail('CAPABILITY_UNAVAILABLE','Running host cannot negotiate bound artifact namespaces; preserve the current physical plan and use the qualified matching host');throw error;}
 if(description.systemId!==target.systemId||description.captureManagedNamespaces!=='bound-v1')fail('CAPABILITY_UNAVAILABLE','Running host lacks current bound artifact namespace support');
 const result=await domain('artifact.resolve',{contextId:binding.ref.contextId,id:binding.ref.id,effect,...(binding.review?{review:binding.review,...(Array.isArray(value.roots)?{roots:value.roots.map(({id,path})=>({id,path}))}:{})}:{})});
 const original=result.binding,current=result.currentBinding;
 if(result.scope!=='namespace-only'||result.effect!==effect||!same(original?.ref,binding.ref)||original?.digest!==binding.digest||original?.value.namespace!==path||current?.value.namespace!==path||!same(targetKey(original?.value.target??{}),targetKey(target))||!same(targetKey(current?.value.target??{}),targetKey(target)))fail('IDENTITY_CONFLICT','Capture namespace differs from its native artifact binding or work target');
 if(!result.admitted||!result.location)fail('FORBIDDEN','Managed capture namespace remains held: '+result.reasons.join('; '));
 if(typeof value.namespace==='string'&&!same(original.ref,current.ref)&&!same(original.value.location,result.location))fail('REVISION_CONFLICT','A new physical snapshot must bind the current artifact locator; old bindings remain historical read references','refresh');
 const origin=original.value.location;
 if(value.namespace?.origin&&!same(value.namespace.origin,origin))fail('IDENTITY_CONFLICT','Capture namespace origin differs from its original native binding');
 const selected={path,binding,origin},observation={selected,location:result.location};
 observed.set(value,observation);return selected;
}

export function managedCaptureLocation(value){
 const result=observed.get(value);if(!result)fail('FORBIDDEN','Managed namespace requires current native artifact resolution before physical access');return result.location.path;
}

export function managedLogicalPath(namespace,base,path){
 const name=relative(base,path);
 if(!name||name==='..'||name.startsWith('..'+sep)||isAbsolute(name))fail('IDENTITY_CONFLICT','Indexed member is outside its original managed namespace');
 return namespace+'/'+name.split(sep).join('/');
}
export function managedCurrentPath(manifest,logical){
 const namespace=manifest.namespace.path;
 if(!logical.startsWith(namespace+'/'))fail('IDENTITY_CONFLICT','Managed member is outside the declared namespace');
 const part=logical.slice(namespace.length+1);
 if(part.split('/').some(value=>!value||value==='.'||value==='..')||part.includes('\\'))fail('IDENTITY_CONFLICT','Invalid managed member location');
 return resolve(managedCaptureLocation(manifest),part);
}
export const managedMemberKey=(summary,path)=>summary.managedNamespace?managedLogicalPath(summary.managedNamespace.path,summary.managedNamespace.origin.path,path):path;
