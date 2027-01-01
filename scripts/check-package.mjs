import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,existsSync,rmSync,realpathSync,lstatSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {Client} from '@modelcontextprotocol/client';
import {StdioClientTransport} from '@modelcontextprotocol/client/stdio';
import Ajv2020 from 'ajv/dist/2020.js';
import {exposedOperations} from '../runtime/bindings.mjs';
import {openHome} from '../runtime/home.mjs';
import {captureSource,verifySource,verifyPackedSource} from './release-source.mjs';
import {qualifyPackagedHousekeeping,qualifyPackagedProducer} from '../verification/package-housekeeping.mjs';
import {qualifyPackagedAssessment} from '../verification/package-assessment.mjs';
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
 // These offline views travel separately from the unmodified MCP schemas.
 const ajv=new Ajv2020({strict:true});
 const validate={};
 for(const id of ['workspace.attach','workspace.read','incident.list','guidance.read','memory.read','memory.recovery.read','memory.notice.read','managed.status','matrix.assess','matrix.challenge']){
  const binding=catalog.operations.find(op=>op.id===id);
  validate[id]={};
  for(const side of ['input','output']){
   const schema=JSON.parse(run(bin,['agents',id,'--schema',side],recipient));
   assert.ok(schema.$comment.includes(binding[side+'Schema'].ref.digest));
   validate[id][side]=ajv.compile(schema);
  }
 }
 const records={};
 for(const kind of ['return','candidate','activity','exercise','observation','projection']){
  const doc=JSON.parse(run(bin,['matrix','schema',kind],recipient));
  assert.ok(doc.title.includes('Moment '));
  records[kind]=ajv.compile(doc);
 }
 const sample={systemId:randomUUID(),contextId:randomUUID(),incidentId:randomUUID()};
 const intake=run(bin,['matrix','intake','--system',sample.systemId,'--context',sample.contextId,'--incident',sample.incidentId,
  '--claim','A returning reader can find a correction.'],recipient);
 const draft=JSON.parse(intake);
 assert.deepEqual(draft.target,sample);
 assert.ok(draft.cells.some(c=>c.id==='recipient'));
 assert.ok(draft.cells.every(c=>c.phase==='empty'&&c.integration==='pending'&&!c.proof));
 const path=join(recipient,'change.moment.matrix.json');
 writeFileSync(path,intake,{flag:'wx'});
 assert.equal(JSON.parse(run(bin,['matrix','check','--file',path,'--json'],recipient)).total,draft.cells.length);
 const projection=JSON.parse(run(bin,['matrix','project','--file',path],recipient));
 assert.ok(records.projection(projection));
 assert.ok(projection.cells.every(c=>c.stage==='unstarted'&&c.readiness==='unknown'));
 assert.equal(existsSync(home),false,'Offline installed discovery created personal state');
 checks.push('Production-only installation, executable CLI and offline discovery');
 transport=new StdioClientTransport({command:process.execPath,args:[join(installed,'runtime/cli.mjs'),'mcp'],env,stderr:'pipe'});
 let stderr='';transport.stderr?.on('data',b=>{stderr+=b;});
 client=new Client({name:'moment-package-check',version:pkg.version});
 await client.connect(transport);
 const tools=await client.listTools();
 assert.match(client.getInstructions().split('\n')[0],/location.*without browse/);
 assert.ok(!tools.tools.some(t=>t.name==='moment_incident_list'));
 assert.deepEqual(tools.tools.map(t=>t.name).sort(),exposedOperations().map(id=>'moment_'+id.replaceAll('.','_')).sort());
 assert.ok(tools.tools.some(t=>t.name==='moment_context_create'));
 assert.equal(existsSync(home),false,'MCP discovery initialized service state');
 const contextId=randomUUID();
 const created=await client.callTool({name:'moment_context_create',arguments:{id:contextId,label:'Installed package qualification',bootstrapProfile:'owner-local',idempotencyKey:randomUUID(),limits:{concurrentExecutions:1,cpuMillis:10000,memoryBytes:10000,outputBytes:10000,modelTokens:0,apiSpendMicrounits:0,currency:'USD'}}});
 assert.equal(created.structuredContent?.result?.ok,true,JSON.stringify(created));
 const module=await import(pathToFileURL(join(recipient,'node_modules',...pkg.name.split('/'),'runtime/client.mjs')));
 const domain=module.createClient(home);
 const session={runtimeId:'codex',sessionId:randomUUID()};
 const inspected=await client.callTool({name:'moment_memory_recovery_read',arguments:{session}});
 const recoveryPacket=inspected.structuredContent?.result?.value;
 assert.equal(inspected.structuredContent?.result?.ok,true);
 assert.equal(validate['memory.recovery.read'].input({session}),true);
 assert.equal(validate['memory.recovery.read'].output(recoveryPacket),true);
 assert.equal(recoveryPacket.recovery.projection,'current');
 assert.equal(recoveryPacket.recovery.enabledSessions,0);
 assert.equal(recoveryPacket.recovery.preservedJournals,0);
 assert.equal(validate['memory.read'].output(recoveryPacket),false);
 const memoryStatus=JSON.parse(run(bin,['memory','status','--session',session.sessionId,'--json'],recipient));
 assert.equal(validate['memory.read'].output(memoryStatus.value),true);
 assert.equal(validate['memory.recovery.read'].output(memoryStatus.value),false);
 const detail=JSON.parse(run(bin,['memory','status','--session',session.sessionId,'--recovery','--json'],recipient));
 assert.deepEqual(detail.value,recoveryPacket);
 checks.push('Owner-only recovery read on the installed CLI and MCP, separate from the original memory schema');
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
 // A returning reader knows words from the second line, before they have an ID.
 const find={contextId:handoffId,browse:{query:'selected upgrade',limit:1}};
 const directory=await domain.call('workspace.attach',find);
 assert.equal(directory.value?.kind,'workspace',JSON.stringify(directory));
 assert.equal(directory.value.page.total,1);
 assert.equal(directory.value.page.items[0].ref.id,incidentId);
 assert.equal(directory.value.page.items[0].digest,saved.value.digest);
 assert.equal(directory.value.page.items[0].labelTruncated,true);
 assert.equal(directory.value.attachment,undefined);
 const search=await client.callTool({name:'moment_workspace_attach',arguments:find});
 assert.deepEqual(search.structuredContent.result,directory);
 assert.deepEqual(JSON.parse(run(bin,['workspace','selected','upgrade','--context',handoffId,'--limit','1','--json'],recipient)),directory);
 assert.match(run(bin,['workspace','--context',handoffId],recipient),/Inspect with moment show/);
 const handoffRead={target:{systemId:attached.value.attachment.systemId,contextId:handoffId,incidentId}};
 const packet=await domain.call('workspace.read',handoffRead);
 assert.equal(packet.value?.incident.digest,saved.value.digest);
 const delivered=await client.callTool({name:'moment_workspace_read',arguments:handoffRead});
 assert.deepEqual(delivered.structuredContent.result,packet);
 assert.ok(validate['workspace.attach'].input(find));
 assert.ok(validate['workspace.attach'].output(directory.value));
 assert.ok(validate['workspace.attach'].output(attached.value));
 assert.ok(validate['incident.list'].output(directory.value.page));
 assert.ok(validate['workspace.read'].input(handoffRead));
 assert.ok(validate['workspace.read'].output(delivered.structuredContent.result.value));
 assert.ok(!validate['workspace.read'].output(delivered.structuredContent));
 assert.ok(!validate['workspace.read'].input({...handoffRead,$schema:'./extra.json'}));
 const guideRequest={contextId:handoffId,location:recipient,compare:{}};
 assert.ok(validate['guidance.read'].input(guideRequest));
 const guide=await client.callTool({name:'moment_guidance_read',arguments:guideRequest});
 assert.equal(guide.structuredContent.result.ok,true);
 assert.ok(validate['guidance.read'].output(guide.structuredContent.result.value));
 assert.deepEqual(guide.structuredContent.result.value.comparison.matches,[]);
 checks.push('Fresh intake, sixteen offline operation schema views and the installed MCP search and read values');
 const preparation=delivered._meta?.['moment/readPreparationMs'];
 assert.ok(Number.isSafeInteger(preparation)&&preparation>=0);
 const list=JSON.parse(run(bin,['list','--context',handoffId,'--json'],recipient));
 assert.equal(list.value.items[0].digest,saved.value.digest);
 assert.equal(list.value.items[0].labelTruncated,true);
 const exact=JSON.parse(run(bin,['show',incidentId,'--context',handoffId,'--json'],recipient));
 assert.deepEqual(exact.value.incident,saved.value);
 const selection=exact.value.attachment;
 const fresh=JSON.parse(run(bin,['matrix','intake','--system',selection.systemId,'--context',selection.contextId,
  '--incident',selection.incidentId,'--claim','Check the selected service.'],recipient));
 assert.deepEqual(fresh.target,handoffRead.target);
 assert.equal(fresh.parent,null);
 assert.deepEqual(readFileSync(path,'utf8'),intake);
 checks.push('Installed MCP reports preparation time beside the same handoff the native client reads. CLI list and show recover that incident.');
 await qualifyPackagedAssessment({recipient,domain,client,command:args=>run(bin,args,recipient),validate,records,snapshot:fresh,initial:saved.value.value});
 checks.push('Compact return, six evidence and projection schemas, installed CLI and MCP match an adverse result, challenge a missing input, find a changed incident and reject a stale selection');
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
declare const compare:SurfaceInput<'matrix.assess'>;
declare const probe:SurfaceInput<'matrix.challenge'>, sessionNotice:SurfaceInput<'memory.notice.read'>;
const challenged=await managed.call('matrix.challenge',probe);
if(challenged.ok)challenged.value.state satisfies 'quiet'|'unresolved'|'propose';
const notice=await managed.call('memory.notice.read',sessionNotice);
if(notice.ok)notice.value.basis satisfies 'none'|'binding'|'prepared';
const inspection=await managed.call('matrix.assess',compare);
if(inspection.ok){
 inspection.value.rows[0].readiness satisfies 'qualifiable'|'held'|'unknown';
 inspection.value.acceptance satisfies 'unassessed';
}
brief.display.recordedAction satisfies string|undefined;
brief.pending satisfies number|null;
review.support satisfies 'unassessed';
review.cells[0].recheck?.path satisfies string[]|undefined;
const summary=await client.call('incident.list',{contextId:'owned',limit:1,view:'summary'});
if(summary.ok) summary.value.items[0].labelTruncated satisfies boolean;
const rows=await client.call('incident.list',{contextId:'owned',view:'workspace',browse:{query:'release'},limit:4});
if(rows.ok) rows.value.items[0].link satisfies string;
const browse=await managed.call('workspace.attach',{location:'/example',browse:{limit:4}});
if(browse.ok && browse.value.kind==='workspace') browse.value.page.items[0].revision satisfies number;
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
