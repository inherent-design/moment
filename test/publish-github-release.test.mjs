import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {releaseSpecification,verifyExistingRelease,waitForPublicVersion} from '../scripts/publish-github-release.mjs';

const report={name:'@inherent.design/moment',version:'0.2.0-preview.7',sourceRevision:'1'.repeat(40),archive:'dist/inherent.design-moment-0.2.0-preview.7.tgz',sha256:'a'.repeat(64),integrity:'sha512-fixture'};
test('GitHub publication waits only for the exact public version to appear',async()=>{
 const exact={name:report.name,version:report.version,dist:{integrity:report.integrity}};
 const calls=[];
 const registry=async(url,options)=>{
  assert.equal(url,'https://registry.npmjs.org/%40inherent.design%2Fmoment/'+report.version);
  assert.equal(options.redirect,'error');
  assert.ok(options.signal instanceof AbortSignal);
  calls.push(options.method);
  return calls.length===1?new Response(null,{status:404}):Response.json(exact);
 };
 const waits=[];
 assert.deepEqual(await waitForPublicVersion(report,registry,ms=>waits.push(ms)),exact);
 assert.deepEqual(calls,['GET','GET']);
 assert.deepEqual(waits,[10000]);
});
test('a missing npm version has a finite read limit and an uncertain or conflicting version stops immediately',async()=>{
 for(const [status,value,expected,error] of [
  [404,null,7,/still absent/],[503,null,1,/unavailable/],
  [200,{name:'other',version:report.version,dist:{integrity:report.integrity}},1,/differs/],
  [200,{name:report.name,version:report.version,dist:{integrity:'other'}},1,/differs/]
 ]) {
  let calls=0,waits=0;
  await assert.rejects(waitForPublicVersion(report,async()=>{calls++;return Response.json(value,{status});},()=>{waits++;}),error);
  assert.equal(calls,expected);
  assert.equal(waits,expected-1);
 }
});
test('GitHub release requires the public npm exact integrity and preserves preview identity',()=>{
 const spec=releaseSpecification(report,{version:report.version,dist:{integrity:report.integrity}});
 assert.ok(spec.notes.startsWith('Published npm package:'));
 assert.equal(spec.tag,'v'+report.version);assert.equal(spec.prerelease,true);assert.equal(spec.assets[0],report.archive);
 assert.throws(()=>releaseSpecification(report,{version:report.version,dist:{integrity:'other'}}),/integrity/);
 assert.throws(()=>releaseSpecification(report,{version:'other',dist:{integrity:report.integrity}}),/integrity/);
 const stable=releaseSpecification({...report,version:'1.0.0'},{version:'1.0.0',dist:{integrity:report.integrity}});assert.equal(stable.prerelease,false);
});
test('the versioned reader notes precede the exact release evidence and stay out of backfills',()=>{
 const version='0.2.0-preview.18',notes=readFileSync(new URL('../.github/releases/'+version+'.md',import.meta.url),'utf8').trim();
 const make=version=>releaseSpecification({...report,version},{version,dist:{integrity:report.integrity}});
 const spec=make(version);
 assert.ok(spec.notes.startsWith(notes+'\n\n## Publication details\n'));
 for(const field of ['sourceRevision','sha256','integrity'])assert.ok(spec.notes.includes(report[field]));
 assert.ok(!make(report.version).notes.includes(notes));
 assert.throws(()=>make('../'+version),/Invalid release version/);
});
test('an existing release must have matching assets and is never silently overwritten',()=>{
 const spec=releaseSpecification(report,{version:report.version,dist:{integrity:report.integrity}});
 const release={tagName:spec.tag,isDraft:false,isPrerelease:true,assets:[{name:report.archive.split('/').at(-1),digest:'sha256:'+report.sha256},{name:'package-verification.json'}]};
 verifyExistingRelease(release,spec,report);
 for(const patch of [{isDraft:true},{tagName:'v-other'},{isPrerelease:false},{assets:[]},{assets:release.assets.map(row=>({...row,digest:'sha256:wrong'}))}])assert.throws(()=>verifyExistingRelease({...release,...patch},spec,report));
});
