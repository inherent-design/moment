import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {digest,bytesDigest} from '../runtime/json.mjs';
import {projectHead,shadowRotation,supervisedReadback,rehearseRotation} from '../scripts/resonance-head.mjs';

function fixture(thread='successor'){
  const excerpt='Project owner selected a review only.';
  const rule='The release gate permits review only.';
  const fields=['owner','history','requirements','selection','state','limits','next'];
  const findings=fields.map(field=>({field,id:field,source:'intent',version:bytesDigest(excerpt),excerpt,summary:field,replaces:[]}));
  const binding={project:'test',worktree:'fixture',revision:'r1',overlay:'none',decision:'review',asOf:'initial',custody:[]};
  const current=new Map([['intent',excerpt],['restriction',rule]]);
  const projected=projectHead({binding,findings,sources:current});
  const {base}=projected.head();
  const boundary={incumbent:'original',generation:1,base,binding,authorityCurrent:true,effectsSettled:true,
    optedOut:false,returnVerified:true,checks:[{id:'scope',source:'restriction',version:bytesDigest(rule),
      subject:'release gate',predicate:'permits review',disposition:'clear'}]};
  const output={base,findings:fields.map(field=>({field,id:field,meaning:'review only',quote:excerpt})),
    conditions:[{id:'scope',disposition:'clear',quotes:[rule]}]};
  const terminal={boundaryDigest:digest(boundary),result:{model:'gpt-6.1-sol',effort:'high',threadId:thread,turnId:'one',output}};
  const review={base,thread,turn:'one',answerDigest:digest(output),reviewer:'reviewer',source:'test',
    currentCheckout:true,currentAuthority:true,effectsSettled:true,successorVerified:true,
    fields:Object.fromEntries(fields.map(f=>[f,'supported'])),boundaryDigest:digest(boundary)};
  return {projected,current,boundary,terminal,review};
}

test('fresh return requires the same candidate, boundary and complete current evidence',()=>{
  const f=fixture(),first=shadowRotation(f);
  assert.equal(first.next,'record-shadow');
  assert.equal(rehearseRotation(f.projected,f.current,f.terminal,f.review).next,'resolve-holds');
  assert.equal(shadowRotation({...fixture(),prior:first.receipt}).next,'shadow-verified');
  assert.throws(()=>shadowRotation({...fixture('rival'),prior:first.receipt}),/Different/);
  f.boundary.generation++;
  assert.throws(()=>shadowRotation(f),/boundary/);
  f.terminal.boundaryDigest=f.review.boundaryDigest=digest(f.boundary);
  assert.throws(()=>shadowRotation({...f,prior:first.receipt}),/Different/);
  f.current.set('restriction','New owner pause');
  assert.throws(()=>shadowRotation(f),/Stale condition/);
  const stale=fixture();
  stale.boundary.binding.overlay='edited';
  stale.terminal.boundaryDigest=stale.review.boundaryDigest=digest(stale.boundary);
  assert.throws(()=>shadowRotation(stale),/Stale/);
});

test('unknown, omitted, misleading and adverse conditions keep the incumbent even under a positive review',()=>{
  for(const change of [
    f=>f.boundary.effectsSettled=false,f=>f.boundary.authorityCurrent=false,
    f=>f.boundary.optedOut=true,f=>delete f.boundary.returnVerified,
    f=>f.boundary.checks[0].disposition='hold',f=>f.terminal.result.output.conditions=[],
    f=>f.terminal.result.output.conditions[0].quotes=['permits review only.'],
    f=>f.terminal.result.output.conditions[0].disposition='unknown'
  ]){
    const f=fixture();change(f);
    f.terminal.boundaryDigest=f.review.boundaryDigest=digest(f.boundary);f.review.answerDigest=digest(f.terminal.result.output);
    const result=shadowRotation(f);
    assert.equal(result.next,'retain-incumbent');assert.equal(result.dispatch,false);
    assert.equal(result.receipt,undefined);
  }
});

// Only this isolated fixture persists a receipt. Exclusive creation handles a
// race, and a torn write blocks the return instead of selecting a replacement.
test('fresh processes race for one shadow slot, recover after exit and refuse torn input',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'rotation-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'slot');
  const worker=`
    import {readFileSync,writeFileSync} from 'node:fs';
    import {digest,bytesDigest} from './runtime/json.mjs';
    import {projectHead,shadowRotation,supervisedReadback,rehearseRotation} from './scripts/resonance-head.mjs';
    ${fixture.toString()}
    const [file,thread,mode]=process.argv.slice(1);
    if(mode==='prepare'){
      const proposal=shadowRotation(fixture(thread));
      if(proposal.next!=='record-shadow')throw Error('unexpected decision');
      writeFileSync(file,JSON.stringify(proposal.receipt),{mode:0o600,flag:'wx',flush:true});
      process.exit(17);
    }
    const prior=JSON.parse(readFileSync(file,'utf8'));
    const result=shadowRotation({...fixture(thread),prior});
    console.log(JSON.stringify(result));
  `;
  const run=(name,mode)=>promisify(execFile)(process.execPath,['--input-type=module','-e',worker,file,name,mode],{timeout:10000});
  const race=await Promise.allSettled(['a','b'].map(n=>run(n,'prepare')));
  assert.equal(race.filter(r=>r.reason?.code===17).length,1);
  assert.equal(race.filter(r=>r.reason?.stderr.includes('EEXIST')).length,1);
  const saved=readFileSync(file,'utf8'),winner=JSON.parse(saved).thread;
  const result=JSON.parse((await run(winner,'return')).stdout);
  assert.equal(result.next,'shadow-verified');assert.equal(result.dispatch,false);
  await assert.rejects(run(winner==='a'?'b':'a','return'),/Different shadow/);
  assert.equal(readFileSync(file,'utf8'),saved);
  writeFileSync(file,saved.slice(0,20));
  await assert.rejects(run(winner,'return'),/SyntaxError/);
  await assert.rejects(run('rival','prepare'),/EEXIST/);
});

test('supervised readback injects mandatory evidence without the answer key and detects mid-turn drift',async()=>{
  const f=fixture();
  const records=[];
  let drift=false;
  const request={projected:f.projected,current:()=>f.current,approvedDigest:f.boundary.base,
    boundary:f.boundary,approvedBoundary:digest(f.boundary),credentials:{fixture:true},retain:t=>records.push(t)};
  const connect=async({onTool})=>({async invoke({outputSchema}){
    const head=onTool('moment_context',{});
    assert.ok(outputSchema.required.includes('conditions'));
    assert.equal(head.conditions.uses[0].excerpt,f.current.get('restriction'));
    assert.equal('disposition' in head.conditions.uses[0],false);
    assert.equal('subject' in head.conditions.uses[0],false);
    onTool('moment_lookup',{ids:head.data.story.map(row=>row.id)});
    if(drift)f.current.set('restriction','Changed restriction');
    return {...f.terminal.result,toolCalls:2};
  },async close(){}});
  const terminal=await supervisedReadback(request,connect);
  assert.equal(shadowRotation({...f,terminal}).next,'record-shadow');
  assert.equal(records[0].boundaryDigest,request.approvedBoundary);
  await assert.rejects(supervisedReadback({...request,boundary:undefined},connect),/Missing approved/);
  for(const patch of [{optedOut:true},{authorityCurrent:false},{returnVerified:false},{effectsSettled:false}]){
    const boundary={...request.boundary,...patch};
    await assert.rejects(supervisedReadback({...request,boundary,approvedBoundary:digest(boundary)},
      async()=>assert.fail('must reject before starting an isolated worker')),/Ineligible/);
  }
  drift=true;
  await assert.rejects(supervisedReadback(request,connect),/Stale condition/);
  assert.equal(records.length,2);
});

test('the joint head and mandatory passage budget is checked before starting a reader',async()=>{
  const f=fixture();
  const rule='x'.repeat(7750);
  f.boundary.checks=Array.from({length:8},(_,i)=>{
    const source='rule'+i,body=rule+i;
    f.current.set(source,body);
    return {id:source,source,version:bytesDigest(body),subject:'owner',predicate:'wait',disposition:'hold'};
  });
  await assert.rejects(supervisedReadback({projected:f.projected,approvedDigest:f.boundary.base,
    current:()=>f.current,boundary:f.boundary,approvedBoundary:digest(f.boundary),credentials:{fixture:true},retain(){}},
    async()=>assert.fail('oversized request opened a worker')),/byte limit|budget exhausted/);
});
