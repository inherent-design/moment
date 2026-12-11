import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir,homedir} from 'node:os';
import {join,basename,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomUUID,createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {qualifyPackagedManagedWork} from './package-managed-work.mjs';
import {managedProfileFixtures} from './managed-profile-fixtures.mjs';

// This is a focused development-archive journey, not the clean committed-source
// release gate. Invoke through scripts/test.mjs so even discovery has owned HOME.
if(!/^moment-tests-/.test(basename(dirname(realpathSync(homedir())))))throw Error('Use pnpm test --script verification/managed-package-smoke.mjs; an isolated test HOME is required');
const root=fileURLToPath(new URL('../',import.meta.url)),scratch=mkdtempSync(join(process.platform==='darwin'?'/tmp':tmpdir(),'moment-managed-pkg-')),recipient=join(scratch,'recipient'),archive=join(scratch,'candidate.tgz');mkdirSync(recipient);
const metadata=JSON.parse(readFileSync(join(root,'package.json'))),env={...process.env,CODEX_HOME:join(scratch,'codex'),MOMENT_SESSION_KIND:'test'};
const run=(command,args,cwd=root)=>execFileSync(command,args,{cwd,env:{...env,...(home?{MOMENT_HOME:home}:{})},encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:180000,maxBuffer:8*1024*1024});
let service,home,settled=false,primaryError;
async function retire(){let health=await service.inspect();if(health.state==='stopped')return;assert.equal(health.state,'ready',JSON.stringify(health));const stopped=await service.stop(health.instanceId);assert.equal(stopped.ok,true,JSON.stringify(stopped));assert.equal(stopped.value.accepted,true);const deadline=Date.now()+10000;do{health=await service.inspect();if(health.state==='stopped')return;await new Promise(resolve=>setTimeout(resolve,50));}while(Date.now()<deadline);assert.fail('Owned service retirement remains unconfirmed: '+JSON.stringify(health));}
try{
 if(process.argv[3])writeFileSync(archive,readFileSync(process.argv[3]),{mode:0o600});else run('pnpm',['pack','--skip-manifest-obfuscation','--out',archive]);writeFileSync(join(recipient,'package.json'),JSON.stringify({name:'owned-managed-development-recipient',private:true,type:'module',packageManager:metadata.packageManager}));writeFileSync(join(recipient,'pnpm-workspace.yaml'),'packages:\n  - .\nignoreScripts: true\n');run('pnpm',['add',archive,'--prod','--ignore-scripts'],recipient);
 const installed=realpathSync(join(recipient,'node_modules',...metadata.name.split('/'))),bin=join(recipient,'node_modules/.bin/moment'),load=path=>import(pathToFileURL(join(installed,path))),{createManaged}=await load('runtime/managed.mjs'),{createClient}=await load('runtime/client.mjs'),{createService}=await load('runtime/service.mjs');
 const fixtures=process.argv[2]?managedProfileFixtures(JSON.parse(readFileSync(process.argv[2],'utf8'))):[{profile:'native-command'}],results=[];
 for(const fixture of fixtures){
 home=join(scratch,fixture.profile);const managed=createManaged({root:home,profile:'operator'});service=createService({root:home});
 const contextId=randomUUID(),created=await managed.call('context.create',{id:contextId,label:'Owned development package journey',bootstrapProfile:'owner-local',limits:{concurrentExecutions:1,cpuMillis:10000,memoryBytes:10000,outputBytes:10000,modelTokens:0,apiSpendMicrounits:0,currency:'USD'},idempotencyKey:randomUUID()});assert.equal(created.ok,true,JSON.stringify(created));
 const domain=createClient(home),described=await domain.call('system.describe',{protocolVersion:'0.1'});assert.equal(described.ok,true,JSON.stringify(described));
 const result=await qualifyPackagedManagedWork({installed,home,bin,recipient,description:described.value,contextId,domain,run,environment:{...env,MOMENT_HOME:home},journey:fixture.journey});
 await retire();service=undefined;results.push(result);console.log(JSON.stringify({profile:fixture.profile,state:result.state}));
 }
 settled=true;
 console.log(JSON.stringify({qualification:process.argv[3]?'Explicit selected archive; clean source/release receipt must independently match':'Development archive only; committed source/release gates remain separate',sha256:createHash('sha256').update(readFileSync(archive)).digest('hex'),results}));
}catch(error){primaryError=error;throw error;}finally{
 if(service&&!settled)try{await retire();}catch(error){console.error('Owned service retirement is unconfirmed: '+home+'; '+error.message);if(!primaryError)throw error;}
 if(settled)rmSync(scratch,{recursive:true,force:true});else console.error('Owned development package evidence retained at '+scratch);
}
