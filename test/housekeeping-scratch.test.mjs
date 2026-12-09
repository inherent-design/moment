import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,statSync,renameSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {scratchShape,materializeScratch} from '../runtime/housekeeping-scratch.mjs';
import {bytesDigest,DomainError} from '../runtime/json.mjs';

function fixture(t){const directory=mkdtempSync(join(tmpdir(),'moment-scratch-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));return join(directory,'working.bin');}
const seed='sha256:'+'a'.repeat(64);

test('actual bounded scratch roundtrip resumes its exact recorded inode after a capacity yield',async t=>{
 const path=fixture(t),shape=scratchShape(seed,196613);let owned,checks=0;
 await assert.rejects(materializeScratch(path,seed,shape,null,value=>{owned=value;},()=>{if(++checks===3)throw new DomainError('LIMIT_EXCEEDED','Recovery floor reached');}),error=>error.code==='LIMIT_EXCEEDED');
 const before=statSync(path,{bigint:true});assert.equal(before.size,131072n);
 const result=await materializeScratch(path,seed,shape,owned,()=>assert.fail('Creation must not be replayed'),()=>{});
 assert.deepEqual(result,shape);assert.equal(statSync(path,{bigint:true}).ino,before.ino);assert.equal(bytesDigest(readFileSync(path)),shape.digest);
});

test('unknown creation and altered scratch prefixes stay held without truncation or replacement',async t=>{
 const path=fixture(t),shape=scratchShape(seed,100000);let owned;
 await assert.rejects(materializeScratch(path,seed,shape,null,value=>{owned=value;},()=>{throw new DomainError('LIMIT_EXCEEDED','Yield');}),error=>error.code==='LIMIT_EXCEEDED');
 await assert.rejects(materializeScratch(path,seed,shape,null,()=>{},()=>{}),error=>error.code==='OUTCOME_UNKNOWN');
 writeFileSync(path,'foreign-data');const before=statSync(path,{bigint:true});
 await assert.rejects(materializeScratch(path,seed,shape,owned,()=>{},()=>{}),error=>error.code==='IDENTITY_CONFLICT');
 assert.equal(readFileSync(path,'utf8'),'foreign-data');assert.equal(statSync(path,{bigint:true}).ino,before.ino);
});

test('a replaced scratch path cannot reuse the original writer identity',async t=>{
 const path=fixture(t),shape=scratchShape(seed,100000);let owned;
 await assert.rejects(materializeScratch(path,seed,shape,null,value=>{owned=value;},()=>{throw new DomainError('LIMIT_EXCEEDED','Yield');}),error=>error.code==='LIMIT_EXCEEDED');
 renameSync(path,path+'.retained');writeFileSync(path,'newer-work',{mode:0o600});
 await assert.rejects(materializeScratch(path,seed,shape,owned,()=>{},()=>{}),error=>error.code==='IDENTITY_CONFLICT');assert.equal(readFileSync(path,'utf8'),'newer-work');
});
