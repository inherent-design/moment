import {test} from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv/dist/2020.js';
import legacy from './capture-legacy-schemas.json' with {type:'json'};
import {setup} from './helpers.mjs';

// Frozen from the shipped preview.2 consumer, independently of current generators.
const ajv=new Ajv({strict:true,ownProperties:true}),oldDescribe=ajv.compile(legacy.describe),oldContext=ajv.compile(legacy.context);

test('default discovery, bootstrap and context reads retain the shipped strict response boundaries',t=>{
 const f=setup(t),description=f.call('system.describe',{protocolVersion:'0.1'}),created=f.call('context.create',f.create),context=f.call('context.get',{contextId:f.contextId});
 for(const result of [description,created,context])assert.equal(result.ok,true);
 assert.equal(oldDescribe(description.value),true,JSON.stringify(oldDescribe.errors));assert.equal(Object.hasOwn(description.value,'captureAdmission'),false);
 for(const result of [created,context]){assert.equal(oldContext(result.value),true,JSON.stringify(oldContext.errors));assert.equal(Object.hasOwn(result.value,'authorityRevision'),false);}
 assert.deepEqual(f.call('context.get',{contextId:f.contextId,includeAuthorityRevision:false}),context);
 assert.deepEqual(f.call('system.describe',{protocolVersion:'0.1',includeCapabilities:false}),description);
});

test('explicit capture negotiation reports actual capability and a durable current authority epoch',t=>{
 const f=setup(t),described=f.call('system.describe',{protocolVersion:'0.1',includeCapabilities:true}),initial=f.call('context.get',{contextId:f.contextId,includeAuthorityRevision:true});assert.equal(described.ok,true);assert.equal(initial.ok,true);
 assert.equal(described.value.captureAdmission,'scoped-v1');assert.equal(initial.value.authorityRevision,0);
 const changed=f.write('policy.activate',{policy:initial.value.policy,evidence:{sources:[],method:'Owned authority-epoch qualification',artifactDigests:[]}});assert.equal(changed.ok,true);
 const epoch=f.call('context.get',{contextId:f.contextId,includeAuthorityRevision:true}).value.authorityRevision;assert.equal(epoch,changed.value.revision);
 f.reopen();assert.equal(f.call('context.get',{contextId:f.contextId,includeAuthorityRevision:true}).value.authorityRevision,epoch);
 assert.equal(oldContext(f.call('context.get',{contextId:f.contextId}).value),true);assert.equal(oldContext(f.call('context.create',f.create).value),true);
 assert.equal(f.call('system.describe',{protocolVersion:'0.1',includeCapabilities:'yes'}).error.code,'INVALID_ARGUMENT');
 assert.equal(f.call('context.get',{contextId:f.contextId,includeAuthorityRevision:'yes'}).error.code,'INVALID_ARGUMENT');
});

test('indexed cohorts have a distinct opt-in capability without changing old explicit discovery replies',t=>{
 const f=setup(t),old=f.call('system.describe',{protocolVersion:'0.1',includeCapabilities:true}).value;
 assert.equal(Object.hasOwn(old,'captureCohorts'),false);
 const selected=f.call('system.describe',{protocolVersion:'0.1',includeCapabilities:true,includeCohorts:true});assert.equal(selected.ok,true);assert.equal(selected.value.captureCohorts,'indexed-v1');assert.equal(selected.value.captureAdmission,'scoped-v1');
 assert.equal(f.call('system.describe',{protocolVersion:'0.1',includeCohorts:'yes'}).error.code,'INVALID_ARGUMENT');
});
