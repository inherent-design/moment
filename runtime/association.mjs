// Private pilot. The caller owns one dedicated local Codex transport,
// ends lifetime on replacement or account change, and supplies an explicit
// credential, admitted read roots and selection. No service startup here.
import {randomUUID} from 'node:crypto';
import {lstatSync, realpathSync} from 'node:fs';
import {createConnection} from 'node:net';
import {isAbsolute,join} from 'node:path';
import {briefText,readBrief} from './brief.mjs';
import {createClient} from './client.mjs';
import {readCredential} from './credentials.mjs';
import {digest} from './json.mjs';
import {observeCheckoutLocation} from './projects.mjs';
import {associationView} from './semantic-core.mjs';
import {observeThread} from './association-codex.mjs';
import {shareReads} from './association-readers.mjs';

const connections=new WeakMap();
const unavailable=()=>({status:'unavailable'});
const same=(a,b)=>digest(a)===digest(b);
function requireValue(ok) {
  if(!ok)throw Error('Association unavailable');
}

async function guarded(root,name,signal) {
  if(!name || signal.aborted)return false;
  const dir=join(root,'runtime'),path=join(dir,name);
  const privateDir=lstatSync(dir);
  if(!privateDir.isDirectory()||privateDir.mode&0o077||privateDir.uid!==process.getuid()||
     realpathSync(dir)!==dir||Buffer.byteLength(path)>=104)return false;
  const socket=lstatSync(path);
  if(!socket.isSocket()||socket.uid!==process.getuid())return false;
  return new Promise(resolve=>{
    const stream=createConnection({path,signal});
    const end=ok=>{clearTimeout(deadline);stream.destroy();resolve(ok)};
    const deadline=setTimeout(()=>end(false),300);
    stream.once('error',()=>end(false));
    stream.once('close',()=>end(false));
    stream.once('connect',()=>end(!signal.aborted));
  });
}

async function describe(client,principalId,{systemId,contextId}) {
  const r=await client.call('system.describe',{protocolVersion:'0.1'});
  const d=r.value;
  requireValue(r.ok && d.instanceId && d.catalog?.digest && d.systemId===systemId && d.principalId===principalId);
  return {principalId,instanceId:d.instanceId,catalog:d.catalog.digest,grant:d.grants?.[contextId]??null};
}

const gitIdentity=o=>digest([o.rootIdentity,o.gitDirIdentity,o.commonDirIdentity]);

// Verified worktree membership can route a read. Bind the exact checkout separately.
// The caller names the registered checkout. A missing or unreadable
// registration and a different worktree give the same empty answer.
async function registered(client,scope,checkoutId,path) {
  const {systemId,contextId,projectId}=scope;
  const ref={systemId,contextId,id:checkoutId};
  const result=await client.call('control.get',{contextId,ref});
  const entry=result.value,o=entry?.value;
  requireValue(result.ok && same(entry.ref,ref) && o?.kind==='git-worktree' && o.status==='current' &&
    o.projectId===projectId && o.systemId===systemId && o.id===checkoutId && o.path===path &&
    Number.isSafeInteger(o.generation) && o.generation>0);
  return {id:checkoutId,generation:o.generation,digest:entry.digest,head:o.head??null,identity:gitIdentity(o)};
}

function observeGit(checkout,roots) {
  const o=observeCheckoutLocation(checkout,roots);
  requireValue(o.kind==='git-worktree' && o.head && o.path===checkout);
  return {path:checkout,head:o.head,identity:gitIdentity(o)};
}

export async function openAssociation({root,credentialFile,checkout,checkoutId,readRoots,threadId,transport,target,cut,lifetime}) {
  requireValue([root,credentialFile,checkout].every(isAbsolute) && typeof threadId==='string' &&
    typeof transport?.call==='function' && lifetime instanceof AbortSignal &&
    transport.lifetime instanceof AbortSignal && ['local-unix','owned-stdio'].includes(transport.local));
  lifetime=AbortSignal.any([lifetime,transport.lifetime]);
  lifetime.throwIfAborted();
  if(!connections.has(transport))connections.set(transport,randomUUID());
  const connection=Object.freeze({id:connections.get(transport),kind:transport.local,host:process.platform});
  const {systemId,contextId,incidentId,projectId}=target;
  const scope={systemId,contextId,incidentId,projectId},roots=[...readRoots];
  const credential=readCredential(credentialFile),{principalId,token}=credential;
  const client=createClient(root,{token});
  const binding=await describe(client,principalId,scope);
  lifetime.throwIfAborted();
  const unchanged=()=>same(credential,readCredential(credentialFile));
  const cursors=new Map();
  let nativeBinding;
  async function native(signal){
    const observation=await observeThread(transport,threadId,cut,signal);
    signal.throwIfAborted();
    // Two equal answers from a replacement can pass a per-read comparison.
    // Pin this viewer separately. A late withdrawn load cannot rebind it.
    const observed=digest([observation.sessionId,observation.provider]);
    nativeBinding??=observed;
    if(nativeBinding!==observed){
      close();
      signal.throwIfAborted();
    }
    return observation;
  }

  // Cursors are opaque per-reader handles. Eviction costs one new baseline.
  function remember(cursor,signal) {
    signal.throwIfAborted();
    const key=randomUUID();
    cursors.set(key,cursor);
    if(cursors.size>8)cursors.delete(cursors.keys().next().value);
    return key;
  }

  async function load(key,signal) {
    const [after,waitMillis]=JSON.parse(key);
    const cursor=cursors.get(after);
    if(!unchanged())return unavailable();
    // Observe the watermark first. An event between here and the brief may
    // be seen again. It cannot slip behind a cursor issued after the brief.
    const port=createClient(root,{token,waitSignal:signal});
    const page=await port.call('events.read',{contextId,limit:64,
      waitMillis:cursor?waitMillis:0,...(cursor?{after:cursor}:{})});
    signal.throwIfAborted();
    if(!page.ok || !page.value.nextCursor || !unchanged())return unavailable();
    const {nextCursor,snapshotRevision,items}=page.value;
    if(!same(binding,await describe(client,principalId,scope)))return unavailable();
    if(cursor&&!items.length)return {status:'idle',after:remember(nextCursor,signal)};

    const registration=await registered(client,scope,checkoutId,checkout);
    const git=observeGit(checkout,roots);
    if(git.identity!==registration.identity)return unavailable();
    const before=await native(signal);
    if(before.cwd!==checkout)return unavailable();
    const brief=await readBrief(client,scope,checkout);
    if(!brief.ok)return brief.error.code==='REVISION_CONFLICT'?{status:'refresh'}:unavailable();
    const b=brief.value;
    signal.throwIfAborted();
    const thread=await native(signal);
    if(!same(binding,await describe(client,principalId,scope)) || !unchanged())return unavailable();
    let name;
    const fence=createClient(root,{token,onReadGuard:value=>{name=value}});
    const latest=await fence.call('context.get',{contextId});
    if(!latest.ok)return unavailable();
    const matches=same(b.scope,scope) && thread.cwd===checkout && latest.value.id===contextId;
    const current=snapshotRevision<=b.asOf && latest.value.revision===b.asOf &&
      same(registration,await registered(client,scope,checkoutId,checkout)) &&
      same(before,thread) && same(git,observeGit(checkout,roots));
    const live=await guarded(root,name,signal);
    const {origin}=thread;
    const history=origin.cutoff==='none'||origin.matchingPrefix>0;
    const status=associationView(!signal.aborted,matches&&unchanged(),current,live,history);
    if(status!=='associated'&&status!=='selection-only')return {status};
    return {status,after:remember(nextCursor,signal),observation:cursor?'invalidation':after?'new-baseline':'baseline',
      principalId,instanceId:binding.instanceId,connection,checkout:git,registration,thread,brief:b};
  }

  const reads=shareReads(load);
  function close(){
    lifetime.removeEventListener('abort',close);
    reads.close();
    cursors.clear();
  }
  lifetime.addEventListener('abort',close,{once:true});
  return Object.freeze({
    read({signal,after=null,waitMillis=0}={}) {
      if((after!==null&&(typeof after!=='string'||after.length>64))||
        !Number.isInteger(waitMillis)||waitMillis<0||waitMillis>30000)return Promise.resolve(unavailable());
      return reads.request(JSON.stringify([after,waitMillis]),signal);
    },
    stats:reads.stats,close,
  });
}

export function associationText(answer) {
  if(!answer.brief)return ({
    closed:'This viewer closed.',busy:'Too many pending reads. Try again later.',
    idle:'No visible Moment event in this interval. Read again before using a decision.',
    refresh:'The observations could not be confirmed together. Refresh the selection.',
  })[answer.status]??'Selection unavailable. Check the connection and selection.';
  const {thread,checkout}=answer,{origin,visible}=thread;
  const relations=[];
  if(origin.attachedTo)relations.push('Attached to '+origin.attachedTo+'. Attachment alone does not establish inherited turns.');
  if(origin.spawnedBy)relations.push('Spawned by '+origin.spawnedBy+'.');
  const firstTurnRelation=relations.length;
  for(const turn of visible){
    if(turn.status==='interrupted')relations.push('Interrupted turn '+turn.id);
    if(turn.rootTurnId && turn.rootTurnId!==turn.id)
      relations.push('Related turn '+turn.id+' · '+turn.status+' · root '+turn.rootTurnId);
  }
  if(relations.length>firstTurnRelation)relations.push('Check native execution and receipts. A turn link does not establish why work continued or which effects settled.');
  if(origin.presentation==='partial')relations.push('Only the first '+visible.length+' turn IDs are shown. Later activity is unknown.');
  // Keep the ordinary brief together. Even a long recovery history must
  // leave the hold and the next check ahead of the diagnostic identities.
  const selectionOnly=answer.status==='selection-only';
  return [selectionOnly?'Project selection only. Inherited turns unconfirmed.':'Project decision · read only',
    ...(answer.observation==='new-baseline'?['Previous cursor unavailable. Read a new baseline.']:[]),
    briefText(answer.brief),'',
    'Thread '+thread.threadId+' · '+thread.status+' · goal '+(thread.goal?.status??'absent'),
    'Viewer '+answer.principalId+' · '+answer.connection.kind+' · '+answer.connection.host,
    'Codex session '+thread.sessionId+' · Moment instance '+answer.instanceId,
    'Registered checkout '+answer.registration.id+' · generation '+answer.registration.generation,
    ...relations,
    'Git HEAD '+checkout.head+' · working changes unexamined',
    ...(answer.registration.head!==checkout.head?['HEAD differs from the registration. Verify the current source separately.']:[]),
    origin.cutoff==='none'?'No parent reported.':selectionOnly?
      (origin.parent?'Forked from '+origin.parent+'. ':'')+'Checked the project selection independently.':
      'Parent '+origin.parent+' · '+origin.cutoff+' '+origin.boundary+' · '+origin.matchingPrefix+' matching turn IDs',
    'Model context unobserved. Viewing this selection does not resume work or grant permission.'].join('\n');
}
