import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {join} from 'node:path';
import {catalog} from '../runtime/bindings.mjs';
import {digest,canonical,DomainError} from '../runtime/json.mjs';
import {publishHousekeeping,readHousekeeping,housekeepingFrontier} from '../runtime/housekeeping-records.mjs';
import {captureDirectory} from '../runtime/captures.mjs';
import {housekeepingFixture as fixture} from './housekeeping-fixture.mjs';

// Actual published preview5 schema and unchanged preview5/7 implementation.
// Resolve only its imports to the tested runtime; keep its old schema choice,
// journal construction and validation implementation unchanged.
const originalSchema=JSON.parse(readFileSync(new URL('./fixtures/housekeeping-preview5-experiment-schema.json',import.meta.url)));
const originalDigest='sha256:1c97f33fa25557618274a1b9f16a8e3c64adb1b5fbb49f0a0ccba8c520f8fffa',preview7Digest='sha256:b0d614424853698f840dde29d9f7726efca660e00d892bc2ed3e72937e50317f';
const source=readFileSync(new URL('./fixtures/housekeeping-preview7-records.txt',import.meta.url),'utf8');
assert.equal(createHash('sha256').update(source).digest('hex'),'96e46a23ee60c64d669278773f79ddde96183192fae37c052e2997a50e4080c1');
assert.equal(digest(originalSchema),originalDigest);assert.equal(digest(catalog.surfaceSchemas.HousekeepingExperiment),preview7Digest);
const ports=new Map();
for(const version of [5,7]){
 const scoped=source.replace('import {catalog,validateSurface,validateBoundary}', 'import {catalog as currentCatalog,validateSurface,validateBoundary}').replace("const present=",'const catalog=structuredClone(currentCatalog);'+(version===5?'catalog.surfaceSchemas.HousekeepingExperiment='+JSON.stringify(originalSchema)+';':'')+'\nconst present=');
 ports.set(version,await import('data:text/javascript;base64,'+Buffer.from(scoped.replace(/from '(\.\/[^']+)'/g,(_match,path)=>'from '+JSON.stringify(new URL('../runtime/'+path.slice(2),import.meta.url).href))).toString('base64')));
}
const asVersion=(version,run)=>run(ports.get(version));

test('preview5 and preview7 actual encoded packages remain readable without rewriting records',async t=>{
 for(const version of [5,7]){
  const f=await fixture(t),input=f.input();await asVersion(version,port=>port.publishHousekeeping(f.directory,input,f.domain));
  const before=f.store.read(f.contextId),packet=await readHousekeeping(f.directory,{target:f.target},f.domain);
  assert.deepEqual(packet.experiment,input.experiment);assert.equal(packet.current,true);assert.equal((await housekeepingFrontier(f.directory,[{target:f.target}],f.domain)).complete,true);
  assert.equal(f.store.read(f.contextId).context.revision,before.context.revision);
 }
});

test('new v1 publications use the original preview5 encoding and remain readable by that exact reader',async t=>{
 const f=await fixture(t),input=f.input(),result=await publishHousekeeping(f.directory,input,f.domain);
 const raw=await f.domain('graph.query',{contextId:f.contextId,selector:{ids:[result.record.id],assertionStatus:'asserted'},limit:1});assert.equal(raw.items[0].record.value.schema.digest,originalDigest);
 const packet=await asVersion(5,port=>port.readHousekeeping(f.directory,{target:f.target},f.domain));assert.deepEqual(packet.experiment,input.experiment);
});
test('new packages reuse the existing preview7 schema without redefining its immutable name/version',async t=>{
 const f=await fixture(t);await ports.get(7).publishHousekeeping(f.directory,f.input(),f.domain);
 const result=await publishHousekeeping(f.directory,f.input(),f.domain),raw=await f.domain('graph.query',{contextId:f.contextId,selector:{ids:[result.record.id],assertionStatus:'asserted'},limit:1});
 assert.equal(raw.items[0].record.value.schema.digest,preview7Digest);assert.equal((await readHousekeeping(f.directory,{target:f.target},f.domain)).current,true);
});

test('actual old schema/graph acknowledgment losses replay unchanged requests, including when schema already existed',async t=>{
 for(const version of [5,7])for(const lost of ['schema.publish','graph.transact','existing-schema-graph']){
  const f=await fixture(t);
  if(lost==='existing-schema-graph'){
   const document=version===5?originalSchema:catalog.surfaceSchemas.HousekeepingExperiment;
   const r=f.write('schema.publish',{schema:{name:'local.housekeeping-experiment',version:'1',digest:digest(document)},document});assert.equal(r.ok,true);
  }
  const input=f.input();let dropped=false;
  await assert.rejects(asVersion(version,port=>port.publishHousekeeping(f.directory,input,async(method,args)=>{const result=await f.domain(method,args);if(method===(lost==='existing-schema-graph'?'graph.transact':lost)&&!dropped){dropped=true;throw new DomainError('OUTCOME_UNKNOWN','Actual predecessor acknowledgment lost','reconcile');}return result;})),error=>error.code==='OUTCOME_UNKNOWN');
  const dir=captureDirectory(f.directory,f.target),path=join(dir,readdirSync(dir).find(name=>name.startsWith('housekeeping-'))),before=JSON.parse(readFileSync(path));
  const result=await publishHousekeeping(f.directory,input,f.domain);assert.equal(result.replayed,false);
  const after=JSON.parse(readFileSync(path));for(const [name,step]of Object.entries(before.steps))assert.deepEqual(after.steps[name].request,step.request);
  const replay=await publishHousekeeping(f.directory,input,f.domain);assert.equal(replay.replayed,true);
  assert.deepEqual((await readHousekeeping(f.directory,{target:f.target},f.domain)).experiment,input.experiment);
 }
});

test('known encodings cannot conceal a changed journal schema/document or unknown record version',async t=>{
 const f=await fixture(t),input=f.input();let lost=false;
 await assert.rejects(asVersion(5,port=>port.publishHousekeeping(f.directory,input,async(method,args)=>{const result=await f.domain(method,args);if(method==='graph.transact'&&!lost){lost=true;throw new DomainError('OUTCOME_UNKNOWN','Retain original request','reconcile');}return result;})));
 const dir=captureDirectory(f.directory,f.target),path=join(dir,readdirSync(dir).find(name=>name.startsWith('housekeeping-'))),journal=JSON.parse(readFileSync(path));
 journal.steps.experimentSchema.request.document.$defs.t7.properties.availability.anyOf.push({const:'invented'});writeFileSync(path,canonical(journal)+'\n');let mutations=0;
 await assert.rejects(publishHousekeeping(f.directory,input,async(method,args)=>{if(['schema.publish','graph.transact','incident.update'].includes(method))mutations++;return f.domain(method,args);}),error=>error.code==='IDENTITY_CONFLICT');assert.equal(mutations,0);
 const g=await fixture(t),document=catalog.surfaceSchemas.HousekeepingExperiment,schema={name:'local.housekeeping-experiment',version:'99',digest:digest(document)};assert.equal(g.write('schema.publish',{schema,document}).ok,true);
 const id=randomUUID(),ref={systemId:g.systemId,contextId:g.contextId,id};assert.equal(g.write('graph.transact',{changes:[{kind:'record.put',record:{kind:'atom',id,schema,value:g.experiment}},{kind:'assertion.put',assertion:{id:randomUUID(),record:ref,evidence:g.experiment.evidence}}]}).ok,true);
 await assert.rejects(readHousekeeping(g.directory,{target:g.target,record:ref},g.domain),error=>error.code==='UNSUPPORTED_VERSION');
});
