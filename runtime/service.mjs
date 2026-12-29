import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { lstatSync, openSync, closeSync, constants } from 'node:fs';
import { join } from 'node:path';
import { inspectHome, openHome, runtimeSocket } from './home.mjs';
import { credentials } from './server.mjs';
import { request, createClient } from './client.mjs';
import { catalogIdentity } from './bindings.mjs';
import { Store, startupStatus } from './store.mjs';
import {storageVersion} from './snapshot-values.mjs';
import {assertMigrationReady} from './migration-state.mjs';
import {readCredential} from './credentials.mjs';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const optionalStat = path => { try { return lstatSync(path); } catch (error) { if (error.code==='ENOENT') return;throw error; } };
function withStore(root,systemId,action) {
  const store=new Store(join(root,'runtime/store.sqlite'),systemId,{busyTimeoutMillis:0});
  try {return action(store);} finally {store.close();}
}
function startClaim(root,systemId) {
  const claim=withStore(root,systemId,store=>store.claimManagedStartup());
  if(!claim) return;
  const release=()=>withStore(root,systemId,store=>store.releaseManagedStartup(claim));
  release.launched=pid=>withStore(root,systemId,store=>store.recordManagedCandidate(claim,pid));
  return release;
}
function claimAt(root) {
  const path=join(root,'runtime/store.sqlite'),stat=optionalStat(path);
  if (!stat) return;
  if (!stat.isFile() || stat.isSymbolicLink() || stat.uid!==process.getuid() || stat.mode&0o077) throw new Error('Database is not a private owned regular file');
  const db=new DatabaseSync(path,{readOnly:true});
  try {
    db.exec('PRAGMA busy_timeout=1000');
    const version=db.prepare('PRAGMA user_version').get().user_version;
    if(version===0) return; // Empty owned file; Store initializes under BEGIN IMMEDIATE.
    if(version!==storageVersion) throw new Error('Unsupported database version; explicit storage migration may be required');
    const row=db.prepare("SELECT value FROM metadata WHERE key='daemonClaim'").get();
    const starting=db.prepare("SELECT value FROM metadata WHERE key='managedStartup'").get();
    const startup=starting?JSON.parse(starting.value):undefined;
    if (!row) return {startup};
    const claim=JSON.parse(row.value);
    if (!Number.isSafeInteger(claim.pid) || claim.pid<1 || typeof claim.nonce!=='string') throw new Error('Invalid daemon ownership');
    try { process.kill(claim.pid,0);return {...claim,startup,live:true}; } catch(error) { if(error.code==='ESRCH') return {...claim,startup,live:false};throw error; }
  } finally { db.close(); }
}
const minimumEnvironment = (root,localReadGuards) => Object.fromEntries(Object.entries({
  PATH:process.env.PATH,HOME:process.env.HOME,USER:process.env.USER,LOGNAME:process.env.LOGNAME,
  TMPDIR:process.env.TMPDIR,LANG:process.env.LANG,LC_ALL:process.env.LC_ALL,MOMENT_HOME:root,
  MOMENT_LOCAL_READ_GUARDS:process.platform==='darwin' && localReadGuards===true?'1':undefined,
}).filter(([,v])=>v!==undefined));

/** Shared service custody. Process liveness is observation, never authority to kill. */
export function createService({ root, credentialFile=process.env.MOMENT_CREDENTIAL_FILE, startupMillis=10000, expectedCatalog=catalogIdentity, localReadGuards=false, onSpawn=()=>{} }={}) {
  if (!Number.isInteger(startupMillis) || startupMillis<100 || startupMillis>120000) throw new Error('Startup deadline must be 100–120000 ms');
  const homeOptions=root===undefined?{}:{override:root};
  const pendingReadiness=new Map();
  // Keep transport provenance private; the public health shape is unchanged.
  const readinessTimeouts=new WeakSet();
  async function inspectWithin(timeoutMillis,selection=homeOptions) {
    let home;
    try { home=inspectHome(selection); }
    catch { return {state:'incompatible',reason:'Moment home is invalid; inspect the selected registry without resetting it',home:root??''}; }
    const health=(state,reason,extra={})=>({state,reason,home:home.root,...extra});
    try {runtimeSocket(home.root);} catch(error) {return health('incompatible',error.message);}
    if (!home.registry) return health('stopped','Moment is not initialized; a domain operation can initialize and start it');
    try {
      assertMigrationReady(home.root);
      if(optionalStat(join(home.root,'runtime/store.sqlite'))?.size>0 && !optionalStat(join(home.root,'runtime/owner.json'))) return health('unavailable','Original owner credential is missing for retained state; restore its custody without resetting identity');
      const socket=optionalStat(join(home.root,'runtime/moment.sock'));
      if (socket && (!socket.isSocket() || socket.uid!==process.getuid() || socket.mode&0o077)) return health('incompatible','Socket path is not a private owned socket; inspect it explicitly');
      const claim=claimAt(home.root);
      if (socket) {
        try {
          const selectedFile=credentialFile??join(home.root,'runtime/owner.json'),credential=readCredential(selectedFile);
          const reply=await request(home.root,'system.describe',{protocolVersion:'0.1'},{token:credential.token,timeoutMillis});
          const value=reply.result?.ok?reply.result.value:undefined;
          if(readCredential(selectedFile).token!==credential.token)return health('unavailable','Selected credential changed during readiness; inspect using its current identity');
          const currentClaim=claimAt(home.root);
          const sameService=value?.protocolVersion==='0.1' && value.systemId===home.registry.systemId &&
            value.instanceId && currentClaim?.live && currentClaim.nonce===value.instanceId;
          if (!sameService || value.catalog?.digest!==expectedCatalog.digest) {
            // Diagnose a catalog mismatch only for the authenticated live owner.
            const reason=sameService && value.catalog?.digest && expectedCatalog.digest
              ? 'The client and service use different catalogs. Check that the CLI, hooks, and service use the same Moment build'
              : 'Service identity, protocol, or catalog could not be verified. Inspect the selected service with the raw operator interface';
            return health('incompatible',reason,{...(value?.instanceId?{instanceId:value.instanceId}:{}),...(value?.catalog?{catalog:value.catalog}:{})});
          }
          return health('ready','Authenticated service is ready',{instanceId:value.instanceId,catalog:value.catalog});
        } catch(error) {
          if (!['OUTCOME_UNKNOWN','ENOENT'].includes(error.code)) return health('unavailable','Selected credentials are unavailable; repair that credential without falling back to the owner');
          if (claim?.live) {
            // The database claim can precede listening on a replacement socket.
            // Only an observed pre-connect absence/refusal is a startup hint;
            // authenticated/malformed/late replies retain their actual refusal.
            if(error.transport?.connected===false&&['ENOENT','ECONNREFUSED'].includes(error.transport.code))return health('starting','A live owner has not opened its socket yet; wait for authenticated readiness without replacing custody');
            const timedOut=error.transport?.code==='ETIMEDOUT';
            const unavailable=health('unavailable',timedOut?'A live owner did not answer authenticated readiness within the read deadline; preserve its custody and inspect service status':'A live owner did not supply a complete authenticated readiness response; preserve its custody and inspect service status');
            if(timedOut)readinessTimeouts.add(unavailable);return unavailable;
          }
          // A refused stale socket is safe for serve() to recheck. A live socket
          // without a claim cannot be adopted based on failed authentication.
          const { default:net }=await import('node:net');
          const listening=await new Promise(resolve=>{const probe=net.createConnection(join(home.root,'runtime/moment.sock'));probe.once('connect',()=>{probe.destroy();resolve(true);});probe.once('error',e=>{probe.destroy();resolve(!['ENOENT','ECONNREFUSED'].includes(e.code));});probe.setTimeout(500,()=>{probe.destroy();resolve(true);});});
          if(listening) return health('uncertain','Socket is listening without authenticated ownership; inspect before starting');
        }
      }
      if(claim?.live) return health('starting','A live process holds the store; wait without replacing it');
      const startup=startupStatus(claim?.startup);
      if(startup==='stale') return health('stopped','The recorded managed candidate has retired; its exact startup claim can be reclaimed on demand');
      return startup?health(startup,startup==='starting'?'One managed starter owns startup; wait for authenticated readiness':'Interrupted startup has insufficient ownership evidence; preserve its private starting claim for inspection'):health('stopped','No live service owns this store; retained work can resume on startup');
    } catch(error) {
      if([5,6].includes(error.errcode&255)) return health('starting','The store is busy establishing ownership; wait for authenticated readiness');
      return health('incompatible',`Cannot establish database ownership or compatibility (${error.code??'invalid state'}); preserve state and inspect it`);
    }
  }
  const inspect=()=>inspectWithin(Math.min(startupMillis,2500));
  async function ensureOnce(selection=homeOptions) {
    let releaseStartup,startedChild;
    const until=performance.now()+startupMillis;
    // Qualify an explicitly selected delegate before provisioning anything.
    if(credentialFile!==undefined) {
      try { const {readCredential}=await import('./credentials.mjs');readCredential(credentialFile); }
      catch { return {ok:false,error:{code:'UNAUTHENTICATED',message:'Selected credential is unavailable; no owner fallback',retry:'never',details:null}}; }
    }
    let state;
    const inspectRemaining=()=>inspectWithin(Math.max(1,Math.ceil(until-performance.now())),selection);
    const attemptStart=async()=>{
      try {
        const home=openHome(selection);credentials(home.root);
        // Recheck after provisioning: a concurrent starter may already own it.
        state=await inspectRemaining();
        if(state.state==='stopped' && (releaseStartup=startClaim(home.root,home.registry.systemId))) {
          const logPath=join(home.root,'runtime/service.log');
          const logStat=optionalStat(logPath);
          if(logStat && (!logStat.isFile() || logStat.isSymbolicLink() || logStat.uid!==process.getuid() || logStat.mode&0o077)) throw new Error('Service log is not private');
          // Each start gets a bounded diagnostic file. The daemon itself limits
          // repeated maintenance diagnostics; no prompts or credentials enter it.
          const fd=openSync(logPath,constants.O_CREAT|constants.O_WRONLY|constants.O_TRUNC|constants.O_NOFOLLOW,0o600);
          let child;
          try {
            child=spawn(process.execPath,[new URL('./managed-service.mjs',import.meta.url).pathname],{detached:true,env:minimumEnvironment(home.root,localReadGuards),stdio:['ignore',fd,fd]});startedChild=child;
            const release=()=>{try{releaseStartup?.();}catch{/* Preserve uncertain custody; inspection refuses another launch. */}};
            child.on('error',release);child.once('exit',release);child.unref();onSpawn(child);
            releaseStartup.launched(child.pid);
          }
          finally { closeSync(fd); }
        }
      } catch(error) {
        if(!startedChild) try{releaseStartup?.();}catch{/* Retain unresolved custody. */}
        if(![5,6].includes(error.errcode&255)) return {ok:false,error:{code:'CAPABILITY_UNAVAILABLE',message:'Service startup could not be admitted; inspect status and its private log',retry:'reconcile',details:{reasonCode:typeof error.code==='string'?error.code.slice(0,64):null,sqliteCode:Number.isInteger(error.errcode)?error.errcode:null}}};
      }
    };
    do {
      state=await inspectRemaining();
      if(state.state==='ready') {
        // A claimed launch resolves before another managed launcher is admitted.
        if(releaseStartup && startedChild?.exitCode===null && startedChild?.signalCode===null && claimAt(state.home)?.pid!==startedChild.pid) {await delay(20);continue;}
        try {releaseStartup?.();if(claimAt(state.home)?.startup) {const home=inspectHome({override:state.home});withStore(state.home,home.registry.systemId,store=>store.retireManagedStartup(state.instanceId));}} catch(error) {
          if([5,6].includes(error.errcode&255) && performance.now()<until) {await delay(20);continue;}
          return {ok:false,error:{code:'CAPABILITY_UNAVAILABLE',message:'Service is ready but startup custody needs inspection',retry:'reconcile',details:state}};
        }
        return {ok:true,value:state};
      }
      if(state.state==='stopped' && !startedChild && !releaseStartup) {const failed=await attemptStart();if(failed) return failed;}
      if(['incompatible','unavailable','uncertain'].includes(state.state)) break;
      await delay(Math.min(50,Math.max(1,until-performance.now())));
    } while(performance.now()<until);
    const deadline=performance.now()>=until&&['starting','stopped'].includes(state.state);
    const reasonCode=readinessTimeouts.has(state)?'readiness-timeout':deadline?'readiness-deadline':undefined;
    return {ok:false,error:{code:state.state==='incompatible'?'UNSUPPORTED_VERSION':'CAPABILITY_UNAVAILABLE',message:state.reason+(state.state==='starting'||state.state==='stopped'?'; readiness deadline expired without proof of retirement':''),retry:'reconcile',details:{...state,...(reasonCode?{reasonCode}:{})}}};
  }
  async function ensure() {
    // Share only a pending operation with the same selected home and credential.
    // Every later operation probes again; domain calls still authorize at use.
    let selection,selectedHome=homeOptions;
    try {
      const home=inspectHome(homeOptions);let token;
      selectedHome={override:home.root};
      try{token=readCredential(credentialFile??join(home.root,'runtime/owner.json')).token;}
      catch(error){if(credentialFile!==undefined)throw error;token=null;}
      selection=JSON.stringify([home.root,home.registry?.systemId??null,token,expectedCatalog.digest]);
    }catch{/* Preserve original admission errors in ensureOnce; never fall back. */}
    if(selection!==undefined&&pendingReadiness.has(selection))return pendingReadiness.get(selection);
    const operation=ensureOnce(selectedHome);
    if(selection!==undefined)pendingReadiness.set(selection,operation);
    try{return await operation;}
    finally{if(selection!==undefined&&pendingReadiness.get(selection)===operation)pendingReadiness.delete(selection);}
  }
  async function stop(expectedInstanceId) {
    const state=await inspect();
    if(state.state!=='ready') return {ok:false,error:{code:'CAPABILITY_UNAVAILABLE',message:state.reason,retry:'reconcile',details:state}};
    return createClient(state.home,{credentialFile}).call('service.stop',{expectedInstanceId});
  }
  return {inspect,ensure,stop};
}
