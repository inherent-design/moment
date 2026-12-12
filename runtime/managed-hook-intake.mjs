import {mkdirSync,lstatSync,opendirSync,rmdirSync,unlinkSync} from 'node:fs';
import {join,basename,dirname} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {canonical,digest,fail,DomainError} from './json.mjs';
import {readPrivateJson,publishPrivate,replacePrivate} from './private-files.mjs';

const managedHookIntakeLimits=Object.freeze({entries:64,recordBytes:131072,totalBytes:8388608});
export const managedHookIntakeDirectory=root=>join(root,'runtime','managed-hook-intake');
const stagedName=/^(?:\.sequence\.json|event-[0-9]{16}-[a-f0-9]{64}\.json)\.[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.publishing$/;
function publicationInProgress(path){
 let s;try{s=lstatSync(join(path,'.writer'));}catch(error){if(error.code==='ENOENT')return false;throw error;}
 if(!s.isDirectory()||s.isSymbolicLink()||s.uid!==process.getuid()||s.mode&0o077)fail('IDENTITY_CONFLICT','Native hook intake writer is not a private owned directory');
 const error=new DomainError('REVISION_CONFLICT','Native hook publication is in progress or uncertain; retain its original private state','refresh');error.details={reasonCode:'native-hook-publication'};throw error;
}
function directory(root){
 const path=managedHookIntakeDirectory(root);mkdirSync(path,{recursive:true,mode:0o700});
 const s=lstatSync(path);if(!s.isDirectory()||s.isSymbolicLink()||s.uid!==process.getuid()||s.mode&0o077)fail('IDENTITY_CONFLICT','Native hook intake requires its private owned directory');return path;
}
function entries(path){
 const rows=[],dir=opendirSync(path);let bytes=0;
 try{let entry;while((entry=dir.readSync())){
  if(entry.name==='.writer'||entry.name==='.sequence.json')continue;
  if(stagedName.test(entry.name)){
   const staged=join(path,entry.name);let s;try{s=lstatSync(staged);}catch(error){if(error.code==='ENOENT')continue;throw error;}
   if(!s.isFile()||s.isSymbolicLink()||s.uid!==process.getuid()||s.mode&0o077||![1,2].includes(s.nlink)||s.size>managedHookIntakeLimits.recordBytes)fail('IDENTITY_CONFLICT','Native hook publication has unsupported private state');
   publicationInProgress(path);
   // The publisher may have removed its alias and released the fence after
   // our stat. An alias still present without that fence is an explicit hold.
   try{lstatSync(staged);}catch(error){if(error.code==='ENOENT')continue;throw error;}
   fail('LIMIT_EXCEEDED','Native hook intake contains unsupported retained publication state; reconcile it before accepting more');
  }
  if(rows.length>=managedHookIntakeLimits.entries||!/^event-[0-9]{16}-[a-f0-9]{64}\.json$/.test(entry.name)||!entry.isFile())fail('LIMIT_EXCEEDED','Native hook intake contains full or unsupported retained state; reconcile it before accepting more');
  const filename=join(path,entry.name);let s;
  // This is an observational directory scan. A cooperating consumer can
  // acknowledge a name after readdir; keep scanning the surviving entries.
  try{s=lstatSync(filename);}catch(error){if(error.code==='ENOENT')continue;throw error;}
  if(!s.isFile()||s.isSymbolicLink()||s.uid!==process.getuid()||s.mode&0o077||s.size>managedHookIntakeLimits.recordBytes)fail('IDENTITY_CONFLICT','Native hook intake has an unsupported retained entry');
  if(s.nlink===2){
   publicationInProgress(path);let current;try{current=lstatSync(filename);}catch(error){if(error.code==='ENOENT')continue;throw error;}
   if(current.dev!==s.dev||current.ino!==s.ino)fail('IDENTITY_CONFLICT','Native hook identity changed after publication');s=current;
  }
  if(!s.isFile()||s.isSymbolicLink()||s.uid!==process.getuid()||s.mode&0o077||s.nlink!==1||s.size>managedHookIntakeLimits.recordBytes)fail('IDENTITY_CONFLICT','Native hook intake has an unsupported retained entry');
  bytes+=s.size;if(bytes>managedHookIntakeLimits.totalBytes)fail('LIMIT_EXCEEDED','Native hook intake byte capacity is full');rows.push({path:filename,size:s.size,ordinal:Number(entry.name.slice(6,22))});
 }}finally{dir.closeSync();}return {rows,bytes};
}
export async function enqueueManagedHook(root,input){
 if(Buffer.byteLength(canonical(input))+256>managedHookIntakeLimits.recordBytes)fail('LIMIT_EXCEEDED','Native hook event exceeds its retained input bound');
 const path=directory(root),lock=join(path,'.writer');
 // Native callbacks are separate processes and routinely overlap. Wait only
 // before admission, within the native hook deadline; never steal a retained
 // lock, replay a mutation or replace an event after a possible publication.
 const deadline=performance.now()+1000;
 for(let attempt=0;;attempt++){
  if(attempt>0&&performance.now()>=deadline)fail('REVISION_CONFLICT','Native hook intake writer stayed busy for one second; this event was not admitted','refresh');
  try{mkdirSync(lock,{mode:0o700});break;}catch(error){if(error.code!=='EEXIST')throw error;}
  try{const s=lstatSync(lock);if(!s.isDirectory()||s.isSymbolicLink()||s.uid!==process.getuid()||s.mode&0o077)fail('IDENTITY_CONFLICT','Native hook intake writer is not a private owned directory');}catch(error){if(error.code==='ENOENT')continue;throw error;}
  const remaining=deadline-performance.now();
  if(remaining>0)await delay(Math.min(10,remaining));
 }
 const held=lstatSync(lock);
 try{
  const suffix='-'+digest([input.configurationDigest,input.id]).slice(7)+'.json',selected=entries(path),existing=selected.rows.find(row=>row.path.endsWith(suffix));
  if(existing){if(canonical(readManagedHook(existing.path))!==canonical(input))fail('IDENTITY_CONFLICT','Native event identity names a different retained event');return existing.path;}
  const sequencePath=join(path,'.sequence.json');let sequence=0;try{sequence=readPrivateJson(sequencePath,512).sequence;}catch(error){if(error.code!=='ENOENT')throw error;if(selected.rows.length)fail('IDENTITY_CONFLICT','Retained native events have no admission sequence; preserve their order before admitting another event');}
  if(!Number.isSafeInteger(sequence)||sequence<0||sequence>=Number.MAX_SAFE_INTEGER)fail('IDENTITY_CONFLICT','Native event admission sequence is unsupported');
  if(selected.rows.some(row=>row.ordinal>sequence)||new Set(selected.rows.map(row=>row.ordinal)).size!==selected.rows.length)fail('IDENTITY_CONFLICT','Retained native event order differs from its admission sequence');
  const filename=join(path,'event-'+String(sequence+1).padStart(16,'0')+suffix);
  const bytes=canonical({formatVersion:1,ordinal:sequence+1,input})+'\n';
  if(selected.rows.length>=managedHookIntakeLimits.entries||selected.bytes+Buffer.byteLength(bytes)>managedHookIntakeLimits.totalBytes)fail('LIMIT_EXCEEDED','Native hook intake is full; retained originals remain available');
  replacePrivate(sequencePath,canonical({sequence:sequence+1})+'\n');
  publishPrivate(filename,bytes);return filename;
 }finally{const current=lstatSync(lock);if(current.dev!==held.dev||current.ino!==held.ino)fail('IDENTITY_CONFLICT','Native hook intake writer identity changed');rmdirSync(lock);}
}
export function pendingManagedHooks(root){
 const path=managedHookIntakeDirectory(root);try{return entries(path).rows.sort((a,b)=>a.ordinal-b.ordinal);}catch(error){if(error.code==='ENOENT')return [];throw error;}
}
function envelope(path){const value=readPrivateJson(path,managedHookIntakeLimits.recordBytes);if(value.formatVersion!==1||!Number.isSafeInteger(value.ordinal)||value.ordinal<1||Object.keys(value).some(key=>!['formatVersion','ordinal','input'].includes(key))||!value.input)fail('IDENTITY_CONFLICT','Native hook envelope is unsupported');return value;}
export function readManagedHook(path){return envelope(path).input;}
export function managedHookDelivery(path,input=readManagedHook(path)){
 const name=basename(path);if(!/^event-[0-9]{16}-[a-f0-9]{64}\.json$/.test(name))fail('IDENTITY_CONFLICT','Native intake delivery has an unsupported path identity');
 return {...input,intakeOrdinal:Number(name.slice(6,22))};
}
export function managedHookSequence(root){try{const value=readPrivateJson(join(managedHookIntakeDirectory(root),'.sequence.json'),512).sequence;if(!Number.isSafeInteger(value)||value<0)fail('IDENTITY_CONFLICT','Native intake sequence is unsupported');return value;}catch(error){if(error.code==='ENOENT')return 0;throw error;}}
export function acknowledgeManagedHook(path,input){
 // Only the same original, private event can be acknowledged. This does not
 // retire native jobs, memory dispatches or any producer artifact.
 const {intakeOrdinal,...original}=input;void intakeOrdinal;
 // A publisher relies on the membership it just enumerated. Share its fence
 // so recovery or a live callback cannot remove that member underneath it.
 // A busy fence defers acknowledgment; the original remains recoverable.
 const lock=join(dirname(path),'.writer');
 try{mkdirSync(lock,{mode:0o700});}catch(error){
  if(error.code!=='EEXIST')throw error;
  let s;try{s=lstatSync(lock);}catch(error){if(error.code==='ENOENT')return false;throw error;}
  if(!s.isDirectory()||s.isSymbolicLink()||s.uid!==process.getuid()||s.mode&0o077)fail('IDENTITY_CONFLICT','Native hook intake writer is not a private owned directory');
  return false;
 }
 const held=lstatSync(lock);
 try{
  try{if(canonical(readManagedHook(path))!==canonical(original))fail('IDENTITY_CONFLICT','Native hook event changed before acknowledgement');unlinkSync(path);return true;}
  catch(error){if(error.code!=='ENOENT')throw error;return false;}
 }finally{const current=lstatSync(lock);if(current.dev!==held.dev||current.ino!==held.ino)fail('IDENTITY_CONFLICT','Native hook intake writer identity changed');rmdirSync(lock);}
}
