import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {housekeepingFixture} from './housekeeping-fixture.mjs';
import {canonical,digest,DomainError} from '../runtime/json.mjs';
import originalSchemas from '../runtime/capture-preview5-schemas.mjs';
import {publishCapture,retainedCapture,captureDirectory,historicalCapture} from '../runtime/captures.mjs';

// Frozen public preview5 publisher/reader, with only imports resolved to the
// tested runtime and its catalog replaced by the exact persisted documents.
const source=readFileSync(new URL('./fixtures/captures-preview5.txt',import.meta.url),'utf8');
assert.equal(createHash('sha256').update(source).digest('hex'),'47c92c78b3dba84b59937c33e1f532da8be443d3110da947be0e6db9dbae6f19');
const scoped=source.replace('import {catalog,validateSurface,validateBoundary}','import {catalog as currentCatalog,validateSurface,validateBoundary}').replace('const uuid=', 'const catalog=structuredClone(currentCatalog);Object.assign(catalog.surfaceSchemas,'+JSON.stringify(originalSchemas)+');\nconst uuid=');
const original=await import('data:text/javascript;base64,'+Buffer.from(scoped.replace(/from '(\.\/[^']+)'/g,(_match,path)=>'from '+JSON.stringify(new URL('../runtime/'+path.slice(2),import.meta.url).href))).toString('base64'));
const preview7=await import('data:text/javascript;base64,'+Buffer.from(source.replace(/from '(\.\/[^']+)'/g,(_match,path)=>'from '+JSON.stringify(new URL('../runtime/'+path.slice(2),import.meta.url).href))).toString('base64'));

test('original preview5 capture records and current records coexist without changing either schema or history',async t=>{
 const f=await housekeepingFixture(t),current=await retainedCapture(f.directory,f.target,f.domain),manifest={...current.manifest,id:randomUUID(),generation:2,previousDigest:current.head.digest};
 const input={contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest};
 const old=await original.publishCapture(f.directory,input,f.domain),oldPacket=await retainedCapture(f.directory,f.target,f.domain);assert.deepEqual(oldPacket.manifest,manifest);
 const next={...manifest,id:randomUUID(),generation:3,previousDigest:old.digest};await publishCapture(f.directory,{...input,manifest:next,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID()},f.domain);
 assert.deepEqual((await historicalCapture(f.target,{record:old.record,digest:old.digest},f.domain)).manifest,manifest);assert.equal((await retainedCapture(f.directory,f.target,f.domain)).manifest.generation,3);
 assert.equal((await publishCapture(f.directory,input,f.domain)).replayed,true);assert.equal((await retainedCapture(f.directory,f.target,f.domain)).manifest.generation,3);
});
test('original capture publication recovers lost schema/record acknowledgments with exact saved requests',async t=>{
 for(const lost of ['schema.publish','graph.transact']){
  const f=await housekeepingFixture(t),current=await retainedCapture(f.directory,f.target,f.domain),manifest={...current.manifest,formatVersion:2,id:randomUUID(),generation:2,previousDigest:current.head.digest};
  const input={contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest};let dropped=false;
  await assert.rejects(original.publishCapture(f.directory,input,async(method,args)=>{const value=await f.domain(method,args);if(method===lost&&!dropped){dropped=true;throw new DomainError('OUTCOME_UNKNOWN','Owned predecessor acknowledgment loss','reconcile');}return value;}),{code:'OUTCOME_UNKNOWN'});
  const dir=captureDirectory(f.directory,f.target),path=join(dir,'publication-'+digest({contextId:f.contextId,idempotencyKey:input.idempotencyKey}).slice(7)+'.json'),before=JSON.parse(readFileSync(path));
  await publishCapture(f.directory,input,f.domain);const after=JSON.parse(readFileSync(path));for(const [name,step]of Object.entries(before.steps))assert.equal(canonical(after.steps[name].request),canonical(step.request));
  assert.deepEqual((await retainedCapture(f.directory,f.target,f.domain)).manifest,manifest);
 }
});
test('new publications reuse the existing preview7 context schema instead of redefining its version',async t=>{
 const f=await housekeepingFixture(t,{capturePublisher:preview7.publishCapture}),current=await retainedCapture(f.directory,f.target,f.domain),manifest={...current.manifest,id:randomUUID(),generation:2,previousDigest:current.head.digest};
 await publishCapture(f.directory,{contextId:f.contextId,expectedRevision:f.store.read(f.contextId).context.revision,idempotencyKey:randomUUID(),manifest},f.domain);
 assert.deepEqual((await retainedCapture(f.directory,f.target,f.domain)).manifest,manifest);
});
test('a historical schema exception does not admit an unknown capture identity',async t=>{
 const f=await housekeepingFixture(t),domain=async(method,input)=>{const value=await f.domain(method,input);if(method==='graph.query')for(const item of value.items)item.record.value.schema.digest='sha256:'+'0'.repeat(64);return value;};
 await assert.rejects(retainedCapture(f.directory,f.target,domain),{code:'UNSUPPORTED_VERSION'});
});
