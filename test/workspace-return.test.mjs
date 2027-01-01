import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,renameSync} from 'node:fs';
import {createManaged} from '../runtime/managed.mjs';
import {selectionFixture,ok,pin} from './selection-fixture.mjs';

test('ordinary read keeps the selected decision and independent holds even when the original is omitted',async t=>{
 const f=await selectionFixture(t);
 const first=await f.amend({body:{markdown:'x'.repeat(18000)}});
 const reply=ok(await f.read());
 assert.deepEqual(reply.omittedRefs,[first.record.ref]);
 assert.equal(reply.records.length,0);
 assert.deepEqual(reply.returnPoint?.point,first.point);
 assert.deepEqual(reply.returnPoint.source,pin(first.record));
 assert.equal(reply.returnPoint.state,'recorded');
 assert.ok(Buffer.byteLength(JSON.stringify(reply))<=16384);
 const {selection}=ok(await f.read({select:{}}));
 const fork=createManaged({root:f.root});
 const select={expected:selection.digest};
 const original=ok(await fork.call('workspace.read',{target:f.target,select,detailRefs:[f.prior.ref]}));
 assert.equal(original.records[0].record.digest,f.prior.digest);
 const detail=ok(await f.read({select,maximumBytes:32768,detailRefs:[first.record.ref]}));
 assert.deepEqual(detail.records[0].record.value.value.returnPoint,first.point);
 const second=await f.amend({previous:first.record,decision:'The new direction supersedes the first'});
 assert.equal((await f.read({select})).error.code,'REVISION_CONFLICT');
 const now=ok(await fork.call('workspace.read',{target:f.target,select:{}}));
 assert.deepEqual(now.returnPoint.point.previous,pin(first.record));
 assert.deepEqual(now.returnPoint.point.holds,second.point.holds);
 assert.notEqual(now.selection.digest,selection.digest);
 const saved=ok(await f.read({select:{expected:now.selection.digest},maximumBytes:32768,detailRefs:[first.record.ref]}));
 assert.equal(saved.records[0].record.digest,first.record.digest);
});

test('the checkout and service instance are part of a portable selection',async t=>{
 const f=await selectionFixture(t),{target,checkout}=await f.register();
 await f.amend();
 const reply=ok(await f.read({target,select:{checkout}}));
 const select={checkout,expected:reply.selection.digest};
 assert.equal(reply.selection.checkout.kind,'directory');
 const second=createManaged({root:f.root});
 assert.deepEqual(ok(await second.call('workspace.read',{target,select})).selection,reply.selection);
 assert.equal((await f.read({target,select:{expected:select.expected}})).error.code,'REVISION_CONFLICT');
 await f.restart();
 assert.equal((await f.read({target,select})).error.code,'REVISION_CONFLICT');
 const again=ok(await f.read({target,select:{checkout}}));
 renameSync(f.location,f.location+'-moved');mkdirSync(f.location);
 assert.equal((await f.read({target,select:{checkout,expected:again.selection.digest}})).error.code,'IDENTITY_CONFLICT');
});
