import {readFileSync} from 'node:fs';
import {resolve,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {verifyPackage,readRegistryVersion} from './publish-package.mjs';
import {verifyPublicationTag} from './release-source.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
function command(program,args) {
 const result=spawnSync(program,args,{cwd:root,encoding:'utf8',maxBuffer:1048576});
 if(result.error||result.status!==0)throw Error(`${program} failed; inspect publication state before retrying: ${result.stderr??result.error?.message}`);
 return result.stdout;
}
function highlights(version) {
 if(!/^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?$/.test(version))throw Error('Invalid release version');
 // A backfill without a matching note still gets the original provenance.
 try{return readFileSync(resolve(root,'.github','releases',version+'.md'),'utf8').trim();}
 catch(error){if(error.code==='ENOENT')return '';throw error;}
}
// The upload has already returned. Only an absent public version warrants another read.
export async function waitForPublicVersion(report,request=fetch,wait=delay) {
 for(let attempt=0;attempt<7;attempt++){
  if(attempt)await wait(10000);
  const value=await readRegistryVersion(report,request);
  if(value)return value;
 }
 throw Error(report.name+'@'+report.version+' is still absent after seven public npm reads. Reconcile the upload before retrying.');
}
export function releaseSpecification(report,registry) {
 if(registry.version!==report.version||registry.dist?.integrity!==report.integrity)throw Error('Public npm version/integrity does not match the qualified release');
 const tag='v'+report.version,changes=highlights(report.version);
 return {tag,name:'Moment '+report.version,prerelease:report.version.includes('-'),assets:[report.archive,'dist/package-verification.json'],notes:[
  ...(changes?[changes,'## Publication details']:[]),
  `Published npm package: \`${report.name}@${report.version}\`.`,
  `Qualified source: \`${report.sourceRevision}\`.`,
  `Archive SHA-256: \`${report.sha256}\`.`,
  `Registry integrity: \`${report.integrity}\`.`,
  'The attached archive and qualification receipt are the exact npm publication inputs. Installation and service/client reload remain separate operator actions.'
 ].join('\n\n')};
}
export function verifyExistingRelease(release,spec,report) {
 if(release.tagName!==spec.tag||release.isDraft||release.isPrerelease!==spec.prerelease)throw Error('Existing GitHub release has conflicting publication metadata');
 for(const path of spec.assets) {
  const asset=release.assets.find(row=>row.name===basename(path)),expected=path===report.archive?report.sha256:null;
  if(!asset||expected&&asset.digest!=='sha256:'+expected)throw Error('Existing GitHub release assets are absent or differ; inspect without replacing them');
 }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
 if(process.argv.length!==2)throw Error('Run inside the authorized release workflow without arguments');
 const report=verifyPackage(root);verifyPublicationTag(root,report);
 const registry=await waitForPublicVersion(report);
 const spec=releaseSpecification(report,registry),repository='inherent-design/moment';
 const listed=JSON.parse(command('gh',['release','list','--repo',repository,'--limit','100','--json','tagName']));
 if(listed.some(row=>row.tagName===spec.tag)) {
  const release=JSON.parse(command('gh',['release','view',spec.tag,'--repo',repository,'--json','tagName,isDraft,isPrerelease,assets']));
  verifyExistingRelease(release,spec,report);
  // Verify the receipt too; GitHub asset metadata alone does not establish its bytes.
  const receipt=command('gh',['release','download',spec.tag,'--repo',repository,'--pattern','package-verification.json','--output','-']);
  if(receipt!==readFileSync(resolve(root,'dist/package-verification.json'),'utf8'))throw Error('Existing release receipt differs; preserve it for review');
 } else command('gh',['release','create',spec.tag,...spec.assets,'--repo',repository,'--verify-tag','--title',spec.name,'--notes',spec.notes,'--latest=false',...(spec.prerelease?['--prerelease']:[])]);
 console.log(JSON.stringify({status:'GITHUB_RELEASE_PUBLISHED',tag:spec.tag,version:report.version,sha256:report.sha256}));
}
