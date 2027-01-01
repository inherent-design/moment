import {canonical,digest,DomainError} from './json.mjs';
import {noticeAction} from './semantic-core.mjs';

// Called synchronously in the session transaction. Never persist guidance,
// return text, a public read token or a claim that a reader received a map.
const slot=(key,id)=>'return:'+key+':'+id;
const scope=set=>digest(set.work);
const identity=({revision,digest})=>({revision,digest});
const fingerprint=current=>digest([current.support,current.status]);
const guideKeys=guides=>guides.map(guide=>digest(guide));
const boundKeys=set=>guideKeys((set.guidance??[]).map(({source,capture})=>({
 contextId:source.contextId,sourceId:source.id,captureId:capture.id,state:'current'
})));
const record=(set,current,guides,basis)=>({scope:scope(set),basis,...identity(current),
 support:fingerprint(current),guides,bindings:digest(boundKeys(set))});
function store(memory,set,value){
 memory.db.prepare('INSERT OR REPLACE INTO metadata VALUES (?,?)').run(slot(set.key,set.id),canonical(value));
}
export function forgetNotice(memory,key,id){
 memory.db.prepare('DELETE FROM metadata WHERE key=?').run(slot(key,id));
}
function baseline(memory,set){
 const row=memory.db.prepare('SELECT value FROM metadata WHERE key=?').get(slot(set.key,set.id));
 if(!row)return;
 let value;
 try{value=JSON.parse(row.value);}
 catch{throw new DomainError('IDENTITY_CONFLICT','Unreadable notice baseline. Check the selected incident directly.');}
 if(value?.scope!==scope(set)||!['binding','prepared'].includes(value.basis)||
   !Number.isSafeInteger(value.revision)||value.revision<0||!Array.isArray(value.guides)||value.guides.length>8||
   ![value.digest,value.support,value.bindings,...value.guides].every(x=>typeof x==='string'&&/^sha256:[0-9a-f]{64}$/.test(x)))
  throw new DomainError('IDENTITY_CONFLICT','The stored notice baseline needs inspection. Read the selected incident directly.');
 return value;
}

// Updating the label or selecting this same set again must not move the
// baseline over a missed incident. Release removes only this set's marker.
export function bindNotice(memory,set,changedWork){
 if(changedWork)forgetNotice(memory,set.key,set.id);
 if(!set.work?.incidentId||!memory.bindingPort?.notice)return;
 const saved=baseline(memory,set);
 if(saved){
  if(saved.bindings!==digest(boundKeys(set)))store(memory,set,{...saved,guides:boundKeys(set),bindings:digest(boundKeys(set))});
  return;
 }
 if(!changedWork)return; // An upgraded session has no trustworthy earlier read.
 try{
  const {current}=memory.bindingPort.notice(set);
  store(memory,set,record(set,current,boundKeys(set),'binding'));
 }catch(error){if(!(error instanceof DomainError))throw error;}
}

const check={
 unbound:'No incident is bound to the current purpose. Select work only when needed.',
 quiet:'No new difference in the checked scope. Preparation does not confirm delivery. Recover the current decision with workspace.read.',
 unavailable:'Comparison unavailable. Recheck the receiving location and current access with workspace.attach and workspace.read.',
 refresh:'The recorded revision conflicts with the current read. Verify the original before proceeding.',
 unknown:'No earlier comparison. Check the current decision with workspace.attach and workspace.read.',
 withdrawn:'Prior support or active work was withdrawn. Verify the current decision and retained duties before reuse.',
 changed:'Check the current decision and surviving duties with workspace.attach then workspace.read. Follow the relevant bound guide with guidance.read.',
};

export function compareNotice(memory,session,location,automatic=false){
 const {focus,subscription}=memory.focusState(session);
 const base={kind:'moment.notice/1',session,...(focus?{focus}:{}),enabled:subscription.enabled,basis:'none',changes:[],guides:[]};
 const stop=state=>({report:{...base,state,check:check[state]}});
 const state=memory.session(session);
 const set=focus&&memory.continuity.workingSet(state.key,focus.workingSetId);
 if(!set?.work?.incidentId)return stop('unbound');
 if(!memory.bindingPort?.notice)return stop('unavailable');
 let saved,current,guides;
 try{
  saved=baseline(memory,set);
  ({current,guides}=memory.bindingPort.notice(set,location,automatic));
 }catch(error){
  if(!(error instanceof DomainError))throw error;
  return stop('unavailable');
 }
 const ordered=!saved||saved.revision<current.revision||
  saved.revision===current.revision&&saved.digest===current.digest;
 const changes=[],keys=guideKeys(guides);
 if(saved){
  if(saved.revision!==current.revision||saved.digest!==current.digest)changes.push('incident');
  if(saved.support!==fingerprint(current))changes.push('support');
  if(canonical(saved.guides)!==canonical(keys))changes.push('guidance');
 }
 const withdrawn=current.status!=='open'||current.support==='disputed'||current.support==='closed'||
  current.support==='none'&&saved?.support===fingerprint({support:'recorded',status:'open'})||
  guides.some(g=>g.state==='withdrawn');
 const available=guides.every(g=>g.state!=='unavailable');
 const action=noticeAction(available,ordered,!!saved,!changes.length,withdrawn);
 // Order only the presentation. Comparing a reordered marker would make
 // the same change appear again on every subsequent prompt.
 const first=guides.filter((_,i)=>keys[i]!==saved?.guides[i]);
 const rest=guides.filter((_,i)=>keys[i]===saved?.guides[i]);
 const report={...base,state:action,target:set.work,current,guides:[...first,...rest],changes,check:check[action],
  ...(saved?{basis:saved.basis,previous:identity(saved)}:{})};
 // Known gaps and rollbacks must not be consumed as a new baseline.
 const prepare=()=>{if(['unknown','changed','withdrawn'].includes(action))
  store(memory,set,record(set,current,keys,'prepared'));};
 return {report,prepare};
}

// Fixed advice and identifiers only. Long guide lists have an explicit route
// back to the same session. The full read remains independent of this budget.
export function noticeCue(report){
 if(['unbound','quiet'].includes(report.state))return;
 const {session,focus,basis,enabled,kind,guides,...cue}=report;
 return {...cue,basis,workingSetId:focus?.workingSetId,...(guides.length?{guides:guides.slice(0,2),
  ...(guides.length>2?{remainingGuides:guides.length-2,recover:'memory.notice.read'}:{})}:{})};
}
