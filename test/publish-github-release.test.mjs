import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {releaseSpecification,verifyExistingRelease} from '../scripts/publish-github-release.mjs';

const report={name:'@inherent.design/moment',version:'0.2.0-preview.7',sourceRevision:'1'.repeat(40),archive:'dist/inherent.design-moment-0.2.0-preview.7.tgz',sha256:'a'.repeat(64),integrity:'sha512-fixture'};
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
