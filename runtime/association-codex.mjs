import { codexApiError } from './codex-api.mjs';
import { digest } from './json.mjs';

// A capability for one observed fork RPC on this connection. Neither the
// request nor the argument that identifies its cutoff is inferred on reload.
const forks=new WeakMap();
const maximumTurns=16;
const id=x=>typeof x==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(x);
function requireField(ok,method) {
  if(!ok)throw codexApiError(method,'private read-only thread metadata');
}

export function observedFork(transport,request,result) {
  const t=result.thread, before=request.beforeTurnId, last=request.lastTurnId;
  requireField(id(request.threadId)&&id(t?.id)&&t.id!==request.threadId&&
    t.forkedFromId===request.threadId&&
    ((id(before)&&last==null)||(id(last)&&before==null))&&
    (t.attachedToThreadId??null)===(request.attachToSource?request.threadId:null),'thread/fork');
  const receipt=Object.freeze({});
  forks.set(receipt,{transport,child:t.id,parent:t.forkedFromId,attached:!!request.attachToSource,
    mode:last?'through':'before',boundary:last??before,turns:t.turns?.length<=maximumTurns?t.turns.map(v=>v.id):undefined});
  return receipt;
}

function lineage(transport,t,cut,page) {
  const receipt=forks.get(cut);
  const result={parent:t.forkedFromId,attachedTo:t.attachedToThreadId,spawnedBy:t.parentThreadId,
    modelContext:'unobserved',presentation:page.nextCursor?'partial':'returned-page'};
  if(!t.forkedFromId)return {...result,cutoff:t.parentThreadId||t.attachedToThreadId?'unobserved':'none'};
  if(!receipt||receipt.transport!==transport||receipt.child!==t.id||receipt.parent!==t.forkedFromId)
    return {...result,cutoff:'unobserved'};
  const {mode,boundary,turns,attached}=receipt;
  const matched=turns?.length>0 && turns.every((v,i)=>id(v)&&page.data[i]?.id===v);
  const covered=mode==='through'?turns?.at(-1)===boundary:!turns?.includes(boundary);
  // Report only an ordered ID comparison. Compaction and rollback can
  // change what the model actually has without changing those identifiers.
  const visible=!attached&&!t.attachedToThreadId&&matched&&covered;
  return {...result,cutoff:mode,boundary,matchingPrefix:visible?turns.length:0};
}

// Never call a method that joins a thread, resumes work or changes a goal.
// The owner supplies a single local connection and ends its lifetime on
// replacement. Account-backed and remote transports are outside this pilot.
export async function observeThread(transport,threadId,cut,signal) {
  const call=async(method,params)=>{
    signal.throwIfAborted();
    const response=await transport.call(method,params,5000);
    signal.throwIfAborted();
    return response;
  };
  const account=await call('account/read',{refreshToken:false});
  requireField(account?.account===null,'account/read');
  const {thread:t}=await call('thread/read',{threadId,includeTurns:false});
  requireField(t?.id===threadId && id(t.id) && id(t.sessionId) && t.ephemeral===false &&
    [t.forkedFromId,t.attachedToThreadId,t.parentThreadId].every(v=>v===null||(id(v)&&v!==threadId)) &&
    (t.turns==null||(Array.isArray(t.turns)&&!t.turns.length)) &&
    typeof t.cwd==='string' && typeof t.modelProvider==='string' && !!t.modelProvider.trim() &&
    ['notLoaded','idle','systemError','active'].includes(t.status?.type),
    'thread/read');
  const page=await call('thread/turns/list',{threadId,itemsView:'notLoaded',sortDirection:'asc',limit:maximumTurns});
  requireField(Array.isArray(page?.data)&&page.data.length<=maximumTurns &&
    page.data.every(turn=>id(turn?.id)&&(turn.rootTurnId==null||id(turn.rootTurnId)) &&
      turn.itemsView==='notLoaded'&&Array.isArray(turn.items)&&!turn.items.length &&
      ['completed','interrupted','failed','inProgress'].includes(turn.status)) &&
    new Set(page.data.map(r=>r.id)).size===page.data.length &&
    (page.nextCursor===null||(typeof page.nextCursor==='string'&&page.nextCursor.length>0)) &&
    (page.itemsRevision==null||typeof page.itemsRevision==='string'),'thread/turns/list');
  const {goal}=await call('thread/goal/get',{threadId});
  requireField(goal===null || (goal?.threadId===threadId &&
    ['active','paused','blocked','usageLimited','budgetLimited','complete'].includes(goal.status) &&
    Number.isSafeInteger(goal.updatedAt)),'thread/goal/get');
  const origin=lineage(transport,t,cut,page);
  return {
    threadId,sessionId:t.sessionId,provider:t.modelProvider,cwd:t.cwd,origin,status:t.status.type,
    // Clients can supply a root ID. Link the turns, never infer the
    // initiating actor, recovery cause or a settled effect from it.
    visible:page.data.map(({id,status,rootTurnId=null})=>({id,status,rootTurnId})),
    itemsRevision:typeof page.itemsRevision==='string'?digest(page.itemsRevision):null,
    goal:goal && {status:goal.status,updatedAt:goal.updatedAt},
  };
}
