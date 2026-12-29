import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,readFileSync,realpathSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {createClient} from '../runtime/client.mjs';
import {openHome} from '../runtime/home.mjs';
import {bytesDigest,digest} from '../runtime/json.mjs';
import {managedDefaultResources,managedDefaultProducerResources} from '../runtime/managed-work.mjs';
import {registerProject} from '../runtime/project-registration.mjs';
import {start,stop} from './daemon-fixture.mjs';
import {limits,incident} from './helpers.mjs';

// Both consumers own their service, Git worktrees and explicit registration.
export async function withAssociation(run){
  const base=mkdtempSync(join(realpathSync('/tmp'),'association-'));
  const root=join(base,'m'),checkout=join(base,'repo'),peer=join(base,'other');
  let child;
  try{
    const git=(...args)=>execFileSync('git',args,{cwd:base,stdio:'pipe',
      env:{...process.env,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'}});
    git('init','--initial-branch=main',checkout);
    git('-C',checkout,'-c','user.name=Moment test','-c','user.email=test@example.invalid',
        'commit','--allow-empty','-m','fixture');
    git('-C',checkout,'worktree','add','--detach',peer);
    const home=openHome({override:root});
    const old=process.env.MOMENT_LOCAL_READ_GUARDS;
    try{
      process.env.MOMENT_LOCAL_READ_GUARDS='1';
      child=await start(root);
    }finally{
      if(old===undefined)delete process.env.MOMENT_LOCAL_READ_GUARDS;
      else process.env.MOMENT_LOCAL_READ_GUARDS=old;
    }
    const client=createClient(root,{credentialFile:join(root,'runtime','owner.json')});
    const call=async(method,args)=>{
      const r=await client.call(method,args);assert.equal(r.ok,true,JSON.stringify(r.error));return r.value;
    };
    const contextId=randomUUID(),projectId=randomUUID(),incidentId=randomUUID();
    const revision=async()=>(await call('context.get',{contextId})).revision;
    const write=async(method,args)=>call(method,{contextId,expectedRevision:await revision(),idempotencyKey:randomUUID(),...args});
    const evidence={sources:[],method:'Owned local checkout',artifactDigests:[]};
    await call('context.create',{id:contextId,label:'Reader',bootstrapProfile:'owner-local',idempotencyKey:randomUUID(),limits});
    await write('managed.configure',{policy:{formatVersion:1,id:randomUUID(),revision:1,enabled:true,
      runtimes:[{runtimeId:'codex',contractDigest:digest('hook'),kinds:['work']}],
      defaults:{memory:false,guidance:false,preparation:false,production:false,retirement:false},
      roots:[{path:checkout,read:true,produce:false,retire:false}],
      profiles:[{name:'native-command',version:'1',semanticDigest:digest('native-command')}],
      resources:managedDefaultResources,nativeProducer:managedDefaultProducerResources,
      privacy:{captureHistory:false,includeSecrets:false},evidence}});
    const registered=await registerProject(home,call,{contextId,idempotencyKey:randomUUID(),expectedRevision:await revision(),
      expectedRegistryDigest:bytesDigest(readFileSync(join(root,'registry.json'))),
      project:{id:projectId,label:'Reader'},location:checkout,evidence});
    await write('incident.create',{id:incidentId,incident});
    const target={systemId:home.registry.systemId,contextId,projectId,incidentId};
    const change=purpose=>write('incident.update',{incidentId,incident:{...incident,purpose},evidence});
    return await run({base,checkout,peer,change,options:{
      root,checkout,checkoutId:registered.checkout.id,credentialFile:join(root,'runtime','owner.json'),
      target,readRoots:[base],
    }});
  }finally{
    if(child)await stop(child);
    rmSync(base,{recursive:true,force:true});
  }
}
