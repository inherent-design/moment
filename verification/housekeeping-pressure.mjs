import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtempSync,mkdirSync,openSync,closeSync,writeSync,fsyncSync,unlinkSync,statSync,statfsSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {HousekeepingLedger} from '../runtime/housekeeping-ledger.mjs';
import {capacityObservation,acquireHousekeeping,releaseHousekeeping} from '../runtime/housekeeping-coordination.mjs';
import {materializeScratch,scratchShape} from '../runtime/housekeeping-scratch.mjs';
import {bytesDigest,DomainError} from '../runtime/json.mjs';
import {catalogIdentity} from '../runtime/bindings.mjs';

// Explicit bounded native qualification, never an automatic host pressure job.
if(process.platform!=='darwin'||!process.argv[2]?.startsWith('/'))throw Error('Use an explicit absolute new report path on Darwin');
const output=process.argv[2],base=mkdtempSync(join(tmpdir(),'moment-pressure-')),mount=join(base,'volume'),image=join(base,'bounded.sparseimage'),maximum=64*1048576;
const run=promisify(execFile),command=async args=>{const {stdout}=await run('/usr/bin/hdiutil',args,{timeout:30000,maxBuffer:65536});return stdout;};
const report={kind:'housekeeping-native-pressure-qualification/1',source:catalogIdentity,startedAt:new Date().toISOString(),maximumImageBytes:maximum,commands:[],limitations:['One owned 64MiB HFS+ filesystem, not an APFS private-allocation or power-loss test.','The coordination ledger and qualification report remain outside the full filesystem so refusal evidence can be recorded; this is not a guarantee that a full production database can journal a new event.','The raw scratch primitive receives a test no-op preflight to exercise real ENOSPC; the higher-level native capacity port separately refuses the full volume. No production guard is changed.','Only explicit test filler is removed to restore headroom; no governed artifact or host workload is purged.']};
let attached=false,settled=false,ledger;
try{
 mkdirSync(mount,{mode:0o700});assert.ok(capacityObservation(base).availableBytes>=2147483648,'Retain 2GiB host headroom before bounded image qualification');
 const create=['create','-size','64m','-fs','HFS+','-type','SPARSE','-volname','Moment-owned-pressure',image];report.commands.push(create);await command(create);
 const attach=['attach','-nobrowse','-noverify','-mountpoint',mount,image];report.commands.push(attach);report.attachOutput=(await command(attach)).trim();attached=true;
 assert.notEqual(statSync(mount).dev,statSync(base).dev);assert.ok(statfsSync(mount).blocks*statfsSync(mount).bsize<=maximum);
 const path=join(mount,'working.bin'),seed='sha256:'+'a'.repeat(64),shape=scratchShape(seed,8*1048576);let owned,checks=0;
 await assert.rejects(materializeScratch(path,seed,shape,null,value=>{owned=value;},()=>{if(++checks===3)throw new DomainError('LIMIT_EXCEEDED','Declared pre-fill yield');}),{code:'LIMIT_EXCEEDED'});
 const before=statSync(path,{bigint:true});report.partialBefore={inode:String(before.ino),bytes:Number(before.size),digest:bytesDigest(readFileSync(path))};
 const filler=join(mount,'explicit-test-filler.bin'),fd=openSync(filler,'wx',0o600),block=Buffer.alloc(65536,91);let filled=0;
 try{while(filled<=maximum){try{const n=writeSync(fd,block);assert.ok(n>0,'Filler write must make progress or refuse');filled+=n;}catch(error){if(error.code!=='ENOSPC')throw error;report.fillerRefusal=error.code;break;}}try{fsyncSync(fd);}catch(error){if(error.code!=='ENOSPC')throw error;report.fillerSyncRefusal=error.code;}}finally{closeSync(fd);}
 assert.equal(report.fillerRefusal,'ENOSPC');assert.ok(filled<=maximum);report.fillerWrittenBytes=filled;report.fullCapacity=capacityObservation(mount);
 const systemId=randomUUID();ledger=new HousekeepingLedger(join(base,'coordination.sqlite'),systemId);const request={kind:'capacity',expectedRevision:ledger.revision(),idempotencyKey:randomUUID(),holder:'owned-full-volume-check',bytes:1048576,recoveryBytes:1048576};
 await assert.rejects(acquireHousekeeping(mount,systemId,ledger,request,()=>assert.fail('Capacity refusal must not dispatch a native child')),{code:'LIMIT_EXCEEDED'});assert.equal(ledger.status().reservations.length,0);
 await assert.rejects(materializeScratch(path,seed,shape,owned,()=>assert.fail('Existing inode must not be recreated'),()=>{}),{code:'ENOSPC'});
 const after=statSync(path,{bigint:true}),partial=readFileSync(path);assert.equal(after.ino,before.ino);assert.ok(after.size>=before.size&&after.size<BigInt(shape.bytes));assert.equal(bytesDigest(partial.subarray(0,Number(before.size))),report.partialBefore.digest);assert.equal(bytesDigest(partial),scratchShape(seed,Number(after.size)).digest);report.partialAfter={inode:String(after.ino),bytes:Number(after.size),digest:bytesDigest(partial)};
 unlinkSync(filler);report.restoredCapacity=capacityObservation(mount);
 const acquired=await acquireHousekeeping(mount,systemId,ledger,{...request,expectedRevision:ledger.revision(),idempotencyKey:randomUUID()},()=>assert.fail('No native child needed'));assert.ok(acquired.reservation);
 const result=await materializeScratch(path,seed,shape,owned,()=>assert.fail('Exact resumption must retain its inode'),()=>{});assert.deepEqual(result,shape);assert.equal(statSync(path,{bigint:true}).ino,before.ino);assert.equal(bytesDigest(readFileSync(path)),shape.digest);report.resumed={inode:String(before.ino),...shape};
 releaseHousekeeping(ledger,{kind:'capacity',reservation:acquired.reservation,expectedRevision:ledger.revision(),idempotencyKey:randomUUID()});assert.equal(ledger.status().reservations.length,0);ledger.close();ledger=undefined;settled=true;report.state='passed';
}catch(error){report.state='failed';report.error={code:error.code??'ASSERTION',message:error.message};throw error;}
finally{
 ledger?.close();let detached=!attached;
 if(attached)try{report.commands.push(['detach',mount]);await command(['detach',mount]);detached=true;}catch(error){report.cleanupError={message:error.message};}
 report.detached=detached;report.finishedAt=new Date().toISOString();if(detached&&settled){rmSync(base,{recursive:true});report.ownedTemporaryState='removed-after-settlement';}else report.retainedOwnedPath=base;
 writeFileSync(output,JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify({state:report.state,detached,report:output}));if(!detached)process.exitCode=1;
}
