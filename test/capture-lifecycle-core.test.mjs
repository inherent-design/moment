import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../runtime/semantic-core.mjs';

// These are independently supplied boundary observations, not model authority.
const ready={guarantee:'exact',protected:false,active:false,policy:true,dependencies:true,evidence:true,coverage:true,released:true,aware:true,recovery:true,loss:false};

test('retention keeps protected, active and original evidence independently of reduction permission',()=>{
  for(const guarantee of ['original','exact','rebuild','meaning','future']){
    assert.equal(core.captureRetention({...ready,guarantee,protected:true,policy:false}), 'CaptureRetentionKeepProtected');
    assert.equal(core.captureRetention({...ready,guarantee,active:true,policy:false}), 'CaptureRetentionKeepActive');
  }
  assert.equal(core.captureRetention({...ready,guarantee:'original',policy:false,coverage:false}), 'CaptureRetentionKeepOriginal');
});

test('retention requires independent policy, dependency, evidence and consumer premises',()=>{
  for(const [field,decision] of [['policy','CaptureRetentionDeferPolicy'],['dependencies','CaptureRetentionDeferDependencies'],['evidence','CaptureRetentionDeferEvidence'],['coverage','CaptureRetentionDeferConsumers'],['released','CaptureRetentionDeferConsumers'],['aware','CaptureRetentionDeferConsumers']]){
    assert.equal(core.captureRetention({...ready,[field]:false}),decision,field);
  }
  assert.equal(core.captureRetention({...ready,guarantee:'future'}),'CaptureRetentionDeferUnsupported');
});

test('retention distinguishes tested exact recovery from explicitly acknowledged reconstruction or meaning loss',()=>{
  assert.equal(core.captureRetention(ready),'CaptureRetentionCandidateExact');
  assert.equal(core.captureRetention({...ready,recovery:false}),'CaptureRetentionDeferRecovery');
  for(const [guarantee,decision] of [['rebuild','CaptureRetentionCandidateRebuild'],['meaning','CaptureRetentionCandidateMeaning']]){
    assert.equal(core.captureRetention({...ready,guarantee,recovery:false}),'CaptureRetentionDeferLoss');
    assert.equal(core.captureRetention({...ready,guarantee,recovery:false,loss:true}),decision);
  }
});

test('retention rejects malformed observations rather than turning arbitrary values into permission',()=>{
  for(const value of [undefined,null,[],{...ready,policy:'yes'},{...ready,recovery:1},{...ready,extra:true}])assert.throws(()=>core.captureRetention(value),{code:'INVALID_ARGUMENT'});
});

test('the shared dependency machine retains transitive and cyclic support and refuses incomplete frontiers',()=>{
  const nodes=[{id:'original-failure',dependencies:['support']},{id:'support',dependencies:['fixture']},{id:'fixture',dependencies:['support']},{id:'unrelated',dependencies:[]}];
  assert.deepEqual(core.captureDependencies(['original-failure'],nodes),['fixture','original-failure','support']);
  assert.deepEqual(core.captureDependencies([],nodes),[]);
  assert.throws(()=>core.captureDependencies(['original-failure'],nodes.filter(node=>node.id!=='fixture')),{code:'NOT_FOUND'});
  assert.throws(()=>core.captureDependencies([],nodes.concat(nodes[0])),{code:'INVALID_ARGUMENT'});
});

test('original-support classification preserves unknown modes and rejects coerced observations',()=>{
 assert.equal(core.captureSupportRequired('future',true,true),true);
 assert.equal(core.captureRequiredRoot(false,'future',false),true);
 assert.equal(core.captureSupportRequired('historical',true,true),false);
 assert.throws(()=>core.captureSupportRequired('historical','false',true),{code:'INVALID_ARGUMENT'});
 assert.throws(()=>core.captureRequiredRoot(false,'meaning','false'),{code:'INVALID_ARGUMENT'});
});
