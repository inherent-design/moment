import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync, cpSync, symlinkSync, renameSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {randomUUID} from 'node:crypto';
import Ajv from 'ajv/dist/2020.js';
import { generateBindings, outputPath } from '../scripts/generate-bindings.mjs';
import { compileContract } from '../scripts/schema-compiler.mjs';
import { canonical } from '../runtime/json.mjs';
import { catalog, discoverBindings, exposedOperations, validateBoundary, validateSurface } from '../runtime/bindings.mjs';
import { kernelMethods, serviceMethods, managedMethods } from '../runtime/operations.mjs';

test('catalog generation is deterministic and accounts for exact installed handler availability', () => {
  const first = canonical(generateBindings()) + '\n';
  assert.equal(first, canonical(generateBindings()) + '\n');
  assert.equal(first, readFileSync(outputPath, 'utf8'));
  const implemented = catalog.operations.filter(o => o.availability === 'implemented');
  for(const binding of implemented)for(const path of ['core/semantics.bend','runtime/semantic-core.mjs','runtime/generated/semantics.mjs'])assert.equal(binding.sources.find(s=>s.path===path)?.digest,catalog.sources.find(s=>s.path===path)?.digest,'Discovered operations retain their actual executable semantic provenance');
  assert.deepEqual(implemented.map(o => o.id).sort(), [...kernelMethods, ...serviceMethods, ...managedMethods].sort());
  assert.equal(new Set(catalog.operations.map(o => o.mcpName)).size, catalog.operations.length);
  assert.equal(discoverBindings({ operationId: 'artifact.put' }).operations[0].availability, 'declared');
  assert.equal(exposedOperations('operator').includes('artifact.put'), false);
  assert.equal(exposedOperations('operator').includes('service.stop'), false);
  assert.throws(() => discoverBindings({ operationId: 'not.present' }), { code: 'NOT_FOUND' });
});

test('every binding survives CLI and adapter discovery, including host effects and union inputs', () => {
  for (const {id} of catalog.operations) {
    const page = discoverBindings({operationId:id});
    const binding = page.operations[0];
    validateSurface('AgentRecord',{formatVersion:1,kind:'operation',...binding});
    validateBoundary('bindings.discover','output',page);
    if (['incident.create','housekeeping.acquire','housekeeping.release','housekeeping.enroll'].includes(id)) {
      assert.equal(binding.mode,'write',id);
      assert.ok(binding.effects.includes('write-store'),id);
    }
    if (id === 'bindings.discover') assert.deepEqual(binding.effects,[]);
    if (id === 'incident.create') assert.equal(binding.retryIdentity,'context-revision-key');
    if (['housekeeping.acquire','housekeeping.release'].includes(id))
      assert.equal(binding.retryIdentity,'coordination-revision-key');
  }
});

for(const id of ['workspace.read','matrix.assess'])test('preparing '+id+' compiles the two checks once and still validates each value',async t=>{
  // Use a cold cache regardless of which other catalog tests ran first.
  const cold=await import('../runtime/bindings.mjs?cold='+id);
  const binding=cold.bindingMap.get(id);
  const compiler=t.mock.method(Ajv.prototype,'compile');
  cold.prepareReadResponse(id);
  const calls=compiler.mock.calls;
  assert.equal(calls.length,2);
  assert.equal(calls[0].arguments[0],binding.outputSchema.document);
  assert.equal(calls[1].arguments[0],binding.envelopeSchema);
  cold.prepareReadResponse(id);
  for(const kind of ['output','envelope']) {
    assert.throws(()=>cold.validateBoundary(id,kind,{}),{code:'INVALID_ARGUMENT'});
  }
  assert.equal(compiler.mock.callCount(),2);
});

test('generated shape schemas and admitted refinements reject incompatible data', () => {
  validateBoundary('system.describe', 'input', { protocolVersion: '0.1' });
  assert.throws(() => validateBoundary('system.describe', 'input', { protocolVersion: '0.2' }), { code: 'INVALID_ARGUMENT' });
  assert.throws(() => validateBoundary('context.get', 'input', { contextId: 'not-a-uuid' }), { code: 'INVALID_ARGUMENT' });
  assert.throws(() => validateBoundary('context.get', 'output', { id: 'wrong', revision: 1 }), { code: 'INVALID_ARGUMENT' });
  const capture={target:{systemId:randomUUID(),contextId:randomUUID(),incidentId:randomUUID()},availability:'unregistered',payloads:[],omittedPayloadIds:[],omittedFields:[]};
  validateBoundary('captures.read','output',capture);
  for(const key of ['systemId','contextId','incidentId'])assert.throws(()=>validateBoundary('captures.read','output',{...capture,target:{...capture.target,[key]:'invalid'}}),{code:'INVALID_ARGUMENT'});
  for (const operation of catalog.operations) {
    // Compiling all documents catches dangling/foreign refs and invalid schemas.
    assert.throws(() => validateBoundary(operation.id, 'output', undefined), { code: 'INVALID_ARGUMENT' });
  }
});

test('unsupported and unresolved contract types fail generation rather than widening schemas', t => {
  const root = mkdtempSync(join(tmpdir(), 'moment-schema-'));t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'index.ts'), source = readFileSync(new URL('../contracts/index.ts', import.meta.url), 'utf8');
  writeFileSync(join(root,'captures.ts'),readFileSync(new URL('../contracts/captures.ts',import.meta.url)));
  writeFileSync(join(root,'housekeeping.ts'),readFileSync(new URL('../contracts/housekeeping.ts',import.meta.url)));
  writeFileSync(join(root,'cohorts.ts'),readFileSync(new URL('../contracts/cohorts.ts',import.meta.url)));
  writeFileSync(join(root,'assessment.ts'),readFileSync(new URL('../contracts/assessment.ts',import.meta.url)));
  writeFileSync(join(root,'managed-work.ts'),readFileSync(new URL('../contracts/managed-work.ts',import.meta.url)));
  writeFileSync(path, source.replace('label: string;', 'label: unknown;'));
  assert.throws(() => compileContract(path), /Unsupported boundary type/);
  writeFileSync(path, source.replace('label: string;', 'label: MissingType;'));
  assert.throws(() => compileContract(path), /MissingType/);
});

test('offline discovery pages are bounded and tied to catalog, profile and selection', () => {
  const first = discoverBindings({ limit: 1 });assert.equal(first.operations.length, 1);
  const next = discoverBindings({ limit: 1, cursor: first.nextCursor });
  assert.notEqual(next.operations[0].id, first.operations[0].id);
  assert.throws(() => discoverBindings({ cursor: first.nextCursor }, 'operator'), { code: 'CURSOR_EXPIRED' });
  assert.throws(() => discoverBindings({ cursor: first.nextCursor, operationId: 'context.get' }), { code: 'CURSOR_EXPIRED' });
  assert.ok(Buffer.byteLength(JSON.stringify(discoverBindings({ limit: 100 }))) <= 262144);
});

test('the actual generator refuses stale sources, missing dispatch coverage and tool collisions',t=>{
  const directory=mkdtempSync(join(tmpdir(),'moment-generation-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const root=fileURLToPath(new URL('../',import.meta.url));
  for(const path of ['contracts','runtime','scripts','core','proof','toolchain.json','package.json','pnpm-lock.yaml','pnpm-workspace.yaml','mise.toml','tsconfig.json']) cpSync(join(root,path),join(directory,path),{recursive:true});
  symlinkSync(join(root,'node_modules'),join(directory,'node_modules'),'dir');
  const run=()=>execFileSync(process.execPath,[join(directory,'scripts/generate-bindings.mjs'),'--check'],{encoding:'utf8',stdio:'pipe',timeout:10000});
  assert.match(run(),/Checked deterministic/);
  const lock=join(directory,'pnpm-lock.yaml'),copy=join(directory,'runtime/generated/source-lock.yaml'),lockBytes=readFileSync(lock);
  const discover=()=>spawnSync(process.execPath,[join(directory,'runtime/cli.mjs'),'agents','workspace.read'],{env:{...process.env,MOMENT_HOME:join(directory,'absent-state')},encoding:'utf8',timeout:10000});
  for(const source of ['core/semantics.bend','core/execution.bend','core/topology.bend','core/accounting.bend','core/scheduler.bend','core/collections.bend','core/capability.bend','core/policy-query.bend','proof/Moment.lean','runtime/semantic-core.mjs','runtime/generated/semantics.mjs']) {
    const path=join(directory,source),bytes=readFileSync(path);writeFileSync(path,Buffer.concat([bytes,Buffer.from('\n')]));
    assert.throws(run,/Executable core is stale/);assert.notEqual(discover().status,0,'Cold runtime refuses mismatched semantic source/output');writeFileSync(path,bytes);
  }
  assert.deepEqual(readFileSync(copy),lockBytes);
  writeFileSync(lock,Buffer.concat([lockBytes,Buffer.from('\n')]));
  assert.notEqual(discover().status,0,'A checkout cannot bypass its changed root lockfile');
  writeFileSync(lock,lockBytes);renameSync(lock,lock+'.retained');
  assert.equal(discover().status,0,'A distribution verifies the exact generated lock copy');
  writeFileSync(copy,Buffer.concat([lockBytes,Buffer.from('\n')]));assert.notEqual(discover().status,0);
  rmSync(copy);symlinkSync(lock+'.retained',copy);assert.notEqual(discover().status,0,'A symlink is not an admitted distribution source');
  rmSync(copy);assert.notEqual(discover().status,0,'Missing root and distribution locks refuse');
  writeFileSync(copy,lockBytes);renameSync(lock+'.retained',lock);
  const directive=join(directory,'runtime/directives.mjs'),before=readFileSync(directive,'utf8');writeFileSync(directive,before+'\n');
  assert.throws(run,/Bindings are stale/);
  const refused=spawnSync(process.execPath,[join(directory,'runtime/cli.mjs'),'agents'],{env:{...process.env,MOMENT_HOME:join(directory,'absent-state')},encoding:'utf8',timeout:10000});
  assert.equal(refused.status,1);assert.equal(refused.stdout,'');assert.match(refused.stderr,/Bindings are stale/);
  writeFileSync(directive,before);
  const captureContract=join(directory,'contracts/captures.ts'),captureBefore=readFileSync(captureContract,'utf8');writeFileSync(captureContract,captureBefore+'\n');assert.throws(run,/Bindings are stale/);writeFileSync(captureContract,captureBefore);
  const kernel=join(directory,'runtime/kernel.mjs'),dispatch=readFileSync(kernel,'utf8');writeFileSync(kernel,dispatch.replace("case 'graph.query'","case 'graph.missing'"));
  assert.throws(run,/dispatch\/registration mismatch/);writeFileSync(kernel,dispatch);
  const contract=join(directory,'contracts/index.ts'),source=readFileSync(contract,'utf8');
  writeFileSync(contract,source.replace(/export interface ManagedMethods(?: extends [^{]+)? \{/,value=>value+'\n  "workspace_attach": { input: {}; output: {} };'));
  assert.throws(run,/Tool name collision/);
});

test('matrix additions preserve preview.18 memory output identities and bind the editor schema',()=>{
  const expected={
    'memory.read':'1e76a6673b0b59e382593b2fc4e78de61705a42819a2cbae336408fc00b92e80',
    'memory.recovery.read':'8e930e02a611a15aa9d46f5fb9784cb7bd522ad2b15092c712ebb3f74f20b50b',
    'memory.assessments.read':'947b5d5956ca9dc74d93683064910094eeecd441837e170a934d3eba5867bf4c'
  };
  for(const [id,hash] of Object.entries(expected))
    assert.equal(catalog.operations.find(op=>op.id===id).outputSchema.ref.digest,'sha256:'+hash);
  const recovery=catalog.operations.find(op=>op.id==='memory.recovery.read');
  const ordinary=catalog.operations.find(op=>op.id==='memory.read');
  assert.deepEqual(recovery.inputSchema.document,ordinary.inputSchema.document);
  assert(recovery.outputSchema.document.required.includes('recovery'));
  assert(catalog.sources.some(source=>source.path==='contracts/matrix.schema.json'));
});
