import {opendirSync,lstatSync,statfsSync} from 'node:fs';
import {captureDirectory,capturePath} from './captures.mjs';
import {fail} from './json.mjs';

/** Reserve fixed native/SQLite/control overhead and conservative decoded-row
 * working space before another resident window. This is separate from the
 * measured RSS guard and never allocates a payload-sized buffer.
 */
export function cohortMemoryReservation(limits,nativeRssBytes=67108864){
 const controllerRssBytes=process.memoryUsage().rss,reservedBytes=limits.residentBytes*16+8388608;
 if(controllerRssBytes+nativeRssBytes+reservedBytes>limits.maximumRssBytes)fail('LIMIT_EXCEEDED','Controller, native state and the next decoded window cannot fit the selected RSS allowance');
 return {controllerRssBytes,nativeRssBytes,reservedBytes};
}

/** Count actual retained controls, including older UUIDs, refused attempts and
 * predecessor journals. No payload directory is walked and nothing is expired.
 * The extra logical charge accounts conservatively for graph/header copies;
 * it is an admission allowance, not measured SQLite or filesystem allocation.
 */
export function cohortStoreObservation(root,target,limits,{reserveBytes=0}={}){
 const base=captureDirectory(root,target);let bytes=0,allocatedBytes=0,entries=0;
 function scan(path,depth){
  const directory=opendirSync(path);
  try{for(let entry;(entry=directory.readSync());){
   if(++entries>65536)fail('LIMIT_EXCEEDED','Retained capture-control observation reached its bounded entry envelope; retain current metadata and inspect the named target');
   const at=capturePath(path,entry.name),value=lstatSync(at);
   if(value.isSymbolicLink()||value.uid!==process.getuid())fail('IDENTITY_CONFLICT','Capture-control accounting encountered a foreign or symbolic entry');
   if(value.isDirectory()){
    if(depth||entry.name!=='cohorts')fail('CAPABILITY_UNAVAILABLE','Unclassified capture-control directory prevents a complete metadata allowance: '+at);
    scan(at,depth+1);
   }else if(value.isFile()){
    bytes+=value.size;allocatedBytes+=value.blocks*512;
    if(!Number.isSafeInteger(bytes)||!Number.isSafeInteger(allocatedBytes))fail('LIMIT_EXCEEDED','Capture-control accounting exceeds exact integers');
   }else fail('IDENTITY_CONFLICT','Capture controls contain an unsupported special entry');
  }}finally{directory.closeSync();}
 }
 scan(base,0);
 const charge=bytes*2;
 if(!Number.isSafeInteger(charge+reserveBytes)||charge+reserveBytes>limits.maximumStoreBytes)fail('LIMIT_EXCEEDED','Retained capture metadata plus the next reserved work exceeds this target allowance; changing an operation UUID does not reset it');
 const space=statfsSync(base,{bigint:true}),available=space.bavail*space.bsize;
 if(available<BigInt(limits.minimumFreeBytes+reserveBytes))fail('LIMIT_EXCEEDED','Available space cannot reserve the next metadata work and free-space floor; future removals are not credited');
 return {bytes,allocatedBytes,chargedBytes:charge,entries,reservedBytes:reserveBytes,availableBytes:Number(available)};
}
