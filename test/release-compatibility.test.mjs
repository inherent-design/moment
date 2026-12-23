import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {catalog,exposedOperations} from '../runtime/bindings.mjs';

// Immutable predecessor observations, independent of the candidate's method list.
// Removing a supported operation requires an explicit compatibility decision.
const predecessors=JSON.parse(readFileSync(new URL('../verification/release-compatibility.json',import.meta.url)));
function missingMethods(methods,baseline){return baseline.implementedOperations.filter(id=>!methods.includes(id));}

test('the release preserves supported predecessor methods and default MCP exposure',()=>{
 const implemented=catalog.operations.filter(row=>row.availability==='implemented').map(row=>row.id);
 for(const [name,baseline] of Object.entries(predecessors))assert.deepEqual(missingMethods(implemented,baseline),[],name+' lost an implemented method');
 assert.equal(missingMethods(predecessors.publicM2.implementedOperations,predecessors.installedHousekeeping).length,7,'The original M2-only release must fail the installed-housekeeping baseline');
 assert.deepEqual(missingMethods(implemented.filter(id=>id!=='captures.read'),predecessors.publicM2),['captures.read']);
 const continuity=exposedOperations('continuity'),operator=exposedOperations('operator');
 assert.deepEqual(missingMethods(continuity,{implementedOperations:predecessors.publicPreview15.continuityProfile}),[]);
 assert.ok(operator.includes('workspace.register')&&!continuity.includes('workspace.register'));
 for(const name of ['record','read','status','acquire','release'])assert.ok(continuity.includes('housekeeping.'+name));
 for(const name of ['verify','enroll']){assert.ok(operator.includes('housekeeping.'+name));assert.equal(continuity.includes('housekeeping.'+name),false);}
 for(const name of ['CaptureNamespacedManifest','CaptureCompactionRequest','HousekeepingExperiment','HousekeepingAcquire','HousekeepingEnrollment'])assert.ok(catalog.surfaceSchemas[name],name+' must be available to the public validator');
});
