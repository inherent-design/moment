import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,existsSync,rmSync,realpathSync,lstatSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {Client} from '@modelcontextprotocol/client';
import {StdioClientTransport} from '@modelcontextprotocol/client/stdio';
import {exposedOperations} from '../runtime/bindings.mjs';
import {openHome} from '../runtime/home.mjs';
import {captureSource,verifySource,verifyPackedSource} from './release-source.mjs';
import {qualifyPackagedHousekeeping,qualifyPackagedProducer} from '../verification/package-housekeeping.mjs';
import {qualifyPackagedCohorts} from '../verification/package-cohorts.mjs';
import {qualifyPackagedManagedWork} from '../verification/package-managed-work.mjs';

const root=fileURLToPath(new URL('../',import.meta.url)),pkg=JSON.parse(readFileSync(join(root,'package.json'))),dist=join(root,'dist');
const hash=(bytes,algorithm='sha256')=>createHash(algorithm).update(bytes).digest(algorithm==='sha512'?'base64':'hex');
const scratch=mkdtempSync(join(tmpdir(),'moment-pkg-')),home=join(scratch,'s'),recipient=join(scratch,'recipient');
const recipientHome=join(scratch,'home');mkdirSync(recipientHome,{mode:0o700});openHome({home:recipientHome,override:join(scratch,'primary')});
const env=Object.fromEntries(Object.entries({PATH:process.env.PATH,HOME:recipientHome,CODEX_HOME:join(scratch,'codex'),USER:process.env.USER,LOGNAME:process.env.LOGNAME,TMPDIR:process.env.TMPDIR,LANG:process.env.LANG,MOMENT_HOME:home}).filter(([,v])=>v!==undefined));
function run(command,args,cwd=root){return execFileSync(command,args,{cwd,env,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:180000,maxBuffer:8*1024*1024});}
mkdirSync(dist,{recursive:true});
const archive=join(dist,pkg.name.replace('@','').replace('/','-')+'-'+pkg.version+'.tgz');
const checks=[];let client,transport,installed,housekeeping,cohort,managedWork,housekeepingSettled=true,cohortSettled=true,managedWorkSettled=true;
try {
 const sourceSnapshot=captureSource(root);
 run('pnpm',['pack','--skip-manifest-obfuscation','--out',archive]);
 const inventory=run('tar',['-tzf',archive]).trim().split('\n');
 assert.ok(inventory.every(p=>p.startsWith('package/')&&!p.split('/').includes('..')),'Non-package archive path');
 assert.ok(inventory.every(p=>!/(^|\/)(node_modules|\.git|\.moment|\.codex|captures|secrets)(\/|$)/.test(p)),'Private/generated archive payload');
 const extracted=join(scratch,'extracted');mkdirSync(extracted);run('tar',['-xzf',archive,'-C',extracted]);
 const packed=join(extracted,'package');
 verifyPackedSource(packed,inventory,sourceSnapshot);
 for(const name of inventory.filter(name=>name.endsWith('.md'))){
  const file=join(extracted,name);
  for(const [,href] of readFileSync(file,'utf8').matchAll(/\[[^\]\n]*\]\(([^)\n]+)\)/g)){
   if(/^(https?:|mailto:|#)/.test(href))continue;
   const target=resolve(dirname(file),decodeURIComponent(href.split('#')[0]));
   assert.ok(target.startsWith(packed+'/')&&lstatSync(target,{throwIfNoEntry:false})?.isFile(),name+' links outside the package: '+href);
  }
 }
 checks.push('Relative documentation links resolve inside the packed recipient');
 assert.deepEqual(readFileSync(join(packed,'package.json')),readFileSync(join(root,'package.json')),'Packing changed integrity-checked manifest');
 const catalog=JSON.parse(readFileSync(join(packed,'runtime/generated/bindings.json')));
 for(const source of catalog.sources){let path=resolve(packed,source.path);if(source.path==='pnpm-lock.yaml'&&!lstatSync(path,{throwIfNoEntry:false}))path=join(packed,'runtime/generated/source-lock.yaml');assert.ok(path.startsWith(packed+'/'));assert.ok(lstatSync(path).isFile()&&!lstatSync(path).isSymbolicLink());assert.equal('sha256:'+hash(readFileSync(path)),source.digest,'Missing or changed packaged source: '+source.path);}
 checks.push('Archive manifest and complete catalog-source closure');
 mkdirSync(recipient);writeFileSync(join(recipient,'package.json'),JSON.stringify({name:'moment-package-recipient',private:true,type:'module',packageManager:pkg.packageManager}));
 writeFileSync(join(recipient,'pnpm-workspace.yaml'),'packages:\n  - .\nignoreScripts: true\n');
 run('pnpm',['add',archive,'--prod','--ignore-scripts'],recipient);
 installed=realpathSync(join(recipient,'node_modules',...pkg.name.split('/')));
 const bin=join(recipient,'node_modules/.bin/moment');
 assert.match(run(bin,['--help'],recipient),/moment agents/);
 assert.equal(run(bin,['version'],recipient).trim(),'Moment '+pkg.version);
 assert.equal(JSON.parse(run(bin,['status','--json'],recipient)).value.health.state,'stopped');
 assert.match(run(bin,['agents','workspace.read'],recipient),/workspace.read/);
 assert.equal(existsSync(home),false,'Offline installed discovery created personal state');
 checks.push('Production-only installation, executable CLI and offline discovery');
 transport=new StdioClientTransport({command:process.execPath,args:[join(installed,'runtime/cli.mjs'),'mcp'],env,stderr:'pipe'});
 let stderr='';transport.stderr?.on('data',b=>{stderr+=b;});
 client=new Client({name:'moment-package-check',version:pkg.version});
 await client.connect(transport);
 const tools=await client.listTools();
 assert.deepEqual(tools.tools.map(t=>t.name).sort(),exposedOperations().map(id=>'moment_'+id.replaceAll('.','_')).sort());
 assert.ok(tools.tools.some(t=>t.name==='moment_context_create'));
 assert.equal(existsSync(home),false,'MCP discovery initialized service state');
 const contextId=randomUUID();
 const created=await client.callTool({name:'moment_context_create',arguments:{id:contextId,label:'Installed package qualification',bootstrapProfile:'owner-local',idempotencyKey:randomUUID(),limits:{concurrentExecutions:1,cpuMillis:10000,memoryBytes:10000,outputBytes:10000,modelTokens:0,apiSpendMicrounits:0,currency:'USD'}}});
 assert.equal(created.structuredContent?.result?.ok,true,JSON.stringify(created));
 const module=await import(pathToFileURL(join(recipient,'node_modules',...pkg.name.split('/'),'runtime/client.mjs')));
 const domain=module.createClient(home);
 const described=await domain.call('system.describe',{protocolVersion:'0.1'});
 assert.equal(described.ok,true,JSON.stringify(described));assert.equal(described.value.catalog.digest,catalog.identity.digest);assert.equal(described.value.implementationVersion,pkg.version,'Installed domain reports the actual qualified package version');
 const baselines=JSON.parse(readFileSync(join(root,'verification/release-compatibility.json')));
 const continuity=tools.tools.map(tool=>catalog.operations.find(operation=>operation.mcpName===tool.name)?.id);
 const operator=await domain.call('bindings.discover',{operationId:'workspace.register'});
 assert.equal(operator.ok,true,JSON.stringify(operator.error));
 assert.deepEqual(operator.value.exposedOperations,exposedOperations('operator'));
 const installedMethods=new Set([...described.value.methods,...operator.value.exposedOperations]);
 for(const [name,baseline] of Object.entries(baselines)){
  assert.deepEqual(baseline.implementedOperations.filter(id=>!installedMethods.has(id)),[],name+' installed native/adapter method compatibility');
  assert.deepEqual((baseline.continuityProfile??[]).filter(id=>!continuity.includes(id)),[],name+' installed continuity profile');
 }
 const status=await domain.call('housekeeping.status',{maximumBytes:65536});assert.equal(status.ok,true,JSON.stringify(status));assert.equal(status.value.execution?.state,'disabled');
 checks.push('Public and installed predecessor methods, default MCP exposure, and disabled background execution');
 const read=await domain.call('context.get',{contextId});assert.equal(read.ok,true,JSON.stringify(read));assert.equal(read.value.id,contextId);
 // Type declarations alone cannot prove that local adapter calls reach the
 // right handler. Follow one new incident from the installed client to the CLI.
 const handoffId=randomUUID(),incidentId=randomUUID();
 const handoff=await domain.call('context.create',{id:handoffId,label:'Handoff',bootstrapProfile:'owner-local',idempotencyKey:randomUUID(),limits:read.value.limits});
 assert.equal(handoff.ok,true,JSON.stringify(handoff));
 const saved=await domain.call('incident.create',{contextId:handoffId,expectedRevision:handoff.value.revision,idempotencyKey:randomUUID(),id:incidentId,
   incident:{purpose:'Review the upgrade\nVerify the selected service.',status:'open',completionCriteria:['Check the running version.'],continuation:[]}});
 assert.equal(saved.ok,true,JSON.stringify(saved));
 const attached=await domain.call('workspace.attach',{contextId:handoffId,incidentId});
 assert.equal(attached.value?.kind,'attached',JSON.stringify(attached));
 const handoffRead={target:{systemId:attached.value.attachment.systemId,contextId:handoffId,incidentId}};
 const packet=await domain.call('workspace.read',handoffRead);
 assert.equal(packet.value?.incident.digest,saved.value.digest);
 const delivered=await client.callTool({name:'moment_workspace_read',arguments:handoffRead});
 assert.deepEqual(delivered.structuredContent.result,packet);
 const preparation=delivered._meta?.['moment/readPreparationMs'];
 assert.ok(Number.isSafeInteger(preparation)&&preparation>=0);
 const list=JSON.parse(run(bin,['list','--context',handoffId,'--json'],recipient));
 assert.equal(list.value.items[0].digest,saved.value.digest);
 assert.equal(list.value.items[0].labelTruncated,true);
 const exact=JSON.parse(run(bin,['show',incidentId,'--context',handoffId,'--json'],recipient));
 assert.deepEqual(exact.value.incident,saved.value);
 checks.push('Installed MCP reports preparation time beside the same handoff the native client reads. CLI list and show recover that incident.');
 await client.close();client=null;
 assert.equal((await domain.call('context.get',{contextId})).ok,true,'Closing bridge stopped shared service');
 cohortSettled=false;cohort=await qualifyPackagedCohorts({installed,home,bin,recipient,description:described.value,contextId,domain,run});cohortSettled=true;
 checks.push('Installed indexed cohort inspection and explicit capability boundary; Darwin81-member retirement, selected exact materialization and resting consumer preservation, or Linux no-effect refusal');
 if(process.platform==='darwin'){
  housekeepingSettled=false;housekeeping=await qualifyPackagedHousekeeping({installed,home,bin,recipient,description:described.value,contextId,domain,run});housekeepingSettled=true;
  checks.push('Exact installed CLI native family enrollment, retirement, original negative, actual daemon restart and useful fresh resumption');
  housekeepingSettled=false;housekeeping.ordinaryProducer=await qualifyPackagedProducer({home,bin,recipient,description:described.value,contextId,domain,run});housekeepingSettled=true;
  checks.push('Exact installed ordinary producer begin/seal, enabled restart, preserved original major negative and admitted transient-log retirement');
 }
 managedWorkSettled=false;managedWork=await qualifyPackagedManagedWork({installed,home,bin,recipient,description:described.value,contextId,domain,run,environment:env});managedWorkSettled=true;
 checks.push('Exact installed managed setup, native producer receipt, indexed seal and current work/use readback; Darwin automatic generated retirement, or explicit unavailable native effect profile');
 const stop=JSON.parse(run(bin,['stop','--json'],recipient));assert.equal(stop.ok,true,JSON.stringify(stop));assert.equal(stop.value.retired,true);
 checks.push('Installed MCP discovery/domain call, authenticated typed client and service retirement');
 const consumer=join(recipient,'consumer.mts');
 writeFileSync(consumer,`import {createClient,request} from '${pkg.name}/client';\nimport type {RpcReply} from '${pkg.name}/client';\nimport type {Input,SurfaceInput,MomentClient,ManagedClient,Method,Output,Result} from '${pkg.name}/contracts';\nconst input:Input<'system.describe'>={protocolVersion:'0.1',includeCohorts:true};\nfunction previousRaw<M extends Method>(method:M,input:Input<M>):Promise<RpcReply<Output<M>>>{return request<M>('/test-owned/example',method,input); }\nfunction previousClient<M extends Method>(method:M,input:Input<M>):Promise<Result<Output<M>>>{return createClient('/test-owned/example').call<M>(method,input); }\nconst client=createClient('/test-owned/example');\nconst kernel:MomentClient=client;\nconst managed:ManagedClient=client;\nconst result=await kernel.call('system.describe',input);\nif(result.ok) result.value.systemId satisfies string;\nconst cohort:SurfaceInput<'captures.read'>={target:{systemId:'system',contextId:'context',incidentId:'incident'},cohort:{}};\nconst indexed=await managed.call('captures.read',cohort);\nif(indexed.ok) indexed.value.cohort?.snapshot.snapshotDigest satisfies string | undefined;\nconst housekeeping:Input<'housekeeping.status'>={maximumBytes:65536};\nconst status=await client.call('housekeeping.status',housekeeping);\nif(status.ok) status.value.state satisfies string;\n`);
 writeFileSync(consumer,readFileSync(consumer,'utf8')+`\nconst managedStatus:Input<'managed.status'>={contextId:'owned',sections:['maintenance'],includeUseIndex:true};\nconst maintenance=await client.call('managed.status',managedStatus);\nif(maintenance.ok) {maintenance.value.maintenance?.[0]?.confirmedCompletedGenerations satisfies number|undefined;maintenance.value.useIndex?.complete satisfies boolean|undefined;}\nconst native=await client.call('host.produce',{contextId:'owned',id:'selected'});\nif(native.ok) native.value.console?.availability satisfies 'response-only'|'not-retained'|undefined;\n`);
 writeFileSync(consumer,readFileSync(consumer,'utf8')+`
import type {Brief,MatrixReview} from '${pkg.name}/contracts';
declare const brief:Brief, review:MatrixReview;
brief.display.recordedAction satisfies string|undefined;
brief.pending satisfies number|null;
review.support satisfies 'unassessed';
review.cells[0].recheck?.path satisfies string[]|undefined;
const summary=await client.call('incident.list',{contextId:'owned',limit:1,view:'summary'});
if(summary.ok) summary.value.items[0].labelTruncated satisfies boolean;
const originals=await client.call('incident.list',{contextId:'owned',limit:1});
if(originals.ok) originals.value.items[0].value.purpose satisfies string;
const packet=await managed.call('workspace.read',{target:cohort.target,timeline:{question:'resume'}});
if(packet.ok) {packet.value.instructions.text satisfies string; packet.value.timeline?.entries[0].digest satisfies string|undefined;}
`);
 run('pnpm',['exec','tsc','--ignoreConfig','--noEmit','--strict','--module','NodeNext','--moduleResolution','NodeNext','--target','ES2022',consumer]);
 checks.push('Independent TypeScript client/contract exports');
 verifySource(root,sourceSnapshot);
 checks.push('Clean immutable source revision and every packed file match');
 const bytes=readFileSync(archive),report={name:pkg.name,version:pkg.version,archive:archive.slice(root.length),sha256:hash(bytes),integrity:'sha512-'+hash(bytes,'sha512'),bytes:bytes.length,catalog:catalog.identity,sourceCount:catalog.sources.length,qualifierDigest:'sha256:'+hash(readFileSync(fileURLToPath(import.meta.url))),platform:process.platform,arch:process.arch,node:process.version,pnpm:run('pnpm',['--version']).trim(),checks,inventory,limitations:['No inference, primary Codex or real personal store exercised','Optional Darwin COW helper not exercised','Qualification applies to this source/catalog, artifact and platform']};
 report.sourceSnapshot=sourceSnapshot;
 if(housekeeping)report.housekeeping=housekeeping;
 if(cohort)report.cohort=cohort;
 if(managedWork)report.managedWork=managedWork;
 writeFileSync(join(dist,'package-verification.json'),JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify({name:report.name,version:report.version,archive:report.archive,sha256:report.sha256,integrity:report.integrity,bytes:report.bytes,sourceCount:report.sourceCount,checks}));
} finally {
 await client?.close().catch(()=>{});
 await transport?.close().catch(()=>{});
 if(installed&&existsSync(home)) {
  try {const stopped=JSON.parse(run(join(recipient,'node_modules/.bin/moment'),['stop','--json'],recipient));assert.equal(stopped.ok,true);assert.equal(stopped.value.retired,true);}
  catch(error) {throw new Error('Test-owned service retirement is unconfirmed; retained recovery at '+scratch,{cause:error});}
 }
 if(housekeepingSettled&&cohortSettled&&managedWorkSettled)rmSync(scratch,{recursive:true,force:true});else console.error('Unsettled owned package qualification retained at '+scratch);
}
