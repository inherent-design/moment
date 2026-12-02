import {open} from 'node:fs/promises';
import {constants,lstatSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {dirname} from 'node:path';
import {fail,canonical} from './json.mjs';

const yieldTurn=()=>new Promise(resolve=>setImmediate(resolve));
const identity=stat=>({dev:String(stat.dev),ino:String(stat.ino)});
function pattern(seed){const value=createHash('sha256').update('moment.scratch-roundtrip/1:'+seed).digest(),buffer=Buffer.alloc(65536);for(let i=0;i<buffer.length;i+=value.length)value.copy(buffer,i);return buffer;}
/** Explicit bounded byte-roundtrip experiment, not copied producer inputs. */
export function scratchShape(seed,bytes){
 if(!/^sha256:[0-9a-f]{64}$/.test(seed)||!Number.isSafeInteger(bytes)||bytes<0||bytes>16711680)fail('LIMIT_EXCEEDED','Scratch requires a bounded exact input digest and byte count');
 const block=pattern(seed),hash=createHash('sha256');for(let offset=0;offset<bytes;offset+=block.length)hash.update(block.subarray(0,Math.min(block.length,bytes-offset)));
 return {bytes,digest:'sha256:'+hash.digest('hex')};
}
/** Append only to the durably recorded independent inode and a verified exact
 * deterministic prefix. Unknown creation, replacements and altered prefixes hold.
 * The caller retains its actual artifact writer/capacity reservations throughout.
 */
export async function materializeScratch(path,seed,shape,owned,checkpoint,capacity){
 const block=pattern(seed);let file;
 if(existsSync(path)){
  if(!owned)fail('OUTCOME_UNKNOWN','Scratch path exists without durable creation identity; preserve it and the producer journal','reconcile');
  file=await open(path,constants.O_RDWR|constants.O_NOFOLLOW);
 }else{
  if(owned)fail('IDENTITY_CONFLICT','The recorded scratch inode is absent; preserve the unfinished experiment');
  file=await open(path,constants.O_RDWR|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
  try{const stat=await file.stat({bigint:true});owned=identity(stat);await file.sync();const directory=await open(dirname(path),constants.O_RDONLY);try{await directory.sync();}finally{await directory.close();}await checkpoint(owned);}catch(error){await file.close();throw error;}
 }
 try{
  const before=await file.stat({bigint:true});
  if(!before.isFile()||before.uid!==BigInt(process.getuid())||before.nlink!==1n||(before.mode&0o077n)!==0n||canonical(identity(before))!==canonical(owned)||before.size>BigInt(shape.bytes))fail('IDENTITY_CONFLICT','Scratch identity or bounded prefix changed; preserve its bytes');
  const originalSize=Number(before.size),buffer=Buffer.alloc(65536);let position=0;
  while(position<originalSize){const length=Math.min(buffer.length,originalSize-position),read=await file.read(buffer,0,length,position);if(read.bytesRead!==length||!buffer.subarray(0,length).equals(block.subarray(position%block.length,position%block.length+length)))fail('IDENTITY_CONFLICT','Scratch prefix differs from the declared byte experiment; do not overwrite it');position+=length;await yieldTurn();}
  const checked=await file.stat({bigint:true}),pathStat=lstatSync(path,{bigint:true});
  if(checked.size!==before.size||checked.mtimeNs!==before.mtimeNs||checked.ctimeNs!==before.ctimeNs||canonical(identity(pathStat))!==canonical(owned))fail('IDENTITY_CONFLICT','Scratch changed while its prefix was inspected');
  while(position<shape.bytes){
   capacity();const length=Math.min(block.length-position%block.length,shape.bytes-position),bytes=block.subarray(position%block.length,position%block.length+length);let written=0;
   while(written<bytes.length){const result=await file.write(bytes,written,bytes.length-written,position+written);if(!result.bytesWritten)fail('OUTCOME_UNKNOWN','Scratch write made no progress; retain its exact inode','reconcile');written+=result.bytesWritten;}
   position+=length;await yieldTurn();
  }
  await file.sync();const hash=createHash('sha256');position=0;
  while(position<shape.bytes){const length=Math.min(buffer.length,shape.bytes-position),read=await file.read(buffer,0,length,position);if(read.bytesRead!==length)fail('IDENTITY_CONFLICT','Scratch roundtrip is incomplete');hash.update(buffer.subarray(0,length));position+=length;await yieldTurn();}
  const after=await file.stat({bigint:true}),current=lstatSync(path,{bigint:true});
  if(after.size!==BigInt(shape.bytes)||current.size!==after.size||current.mtimeNs!==after.mtimeNs||current.ctimeNs!==after.ctimeNs||canonical(identity(current))!==canonical(owned)||'sha256:'+hash.digest('hex')!==shape.digest)fail('IDENTITY_CONFLICT','Scratch roundtrip or current path differs; retain the original observation');
  return shape;
 }finally{await file.close();}
}
