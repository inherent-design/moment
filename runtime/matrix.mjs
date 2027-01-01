import {canonical,digest,fail} from './json.mjs';
import {matrixComplete,matrixRevisit} from './semantic-core.mjs';

const check=(condition,why)=>{if(!condition)fail('INVALID_ARGUMENT','Matrix '+why);};
const object=o=>o!==null&&typeof o==='object'&&!Array.isArray(o);
const string=s=>typeof s==='string'&&s.trim()&&s.length<=512&&!/[\x00-\x1f\x7f-\x9f]/u.test(s);
const key=s=>typeof s==='string'&&/^[a-z][a-z0-9-]{0,47}$/.test(s);
const hash=s=>typeof s==='string'&&/^sha256:[0-9a-f]{64}$/.test(s);
const uuid=s=>typeof s==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(s);
const edges=a=>Array.isArray(a)&&a.length<=32&&a.every(key)&&new Set(a).size===a.length;
const keys=(o,list)=>object(o)&&Object.keys(o).every(k=>list.split(' ').includes(k));
const note=(s,required)=>required?string(s):s===undefined;

function validate(s){
 check(keys(s,'kind target parent cells')&&s.kind==='moment.matrix/1'&&
  keys(s.target,'systemId contextId incidentId')&&Object.keys(s.target).length===3&&Object.values(s.target).every(uuid)&&
  (s.parent===null||hash(s.parent))&&Array.isArray(s.cells)&&s.cells.length>0&&s.cells.length<=128,'requires a scoped snapshot with 1–128 cells');
 check(Buffer.byteLength(canonical(s))<=32768,'exceeds 32 KiB. Split independent claims.');
 const rows=new Map();
 for(const c of s.cells){
  check(keys(c,'id claim axes phase integration lane needs related proof join accepted reason snapshot')&&key(c.id)&&!rows.has(c.id),'has an invalid cell or duplicate ID');
  check(string(c.claim),c.id+' needs a nonblank claim of at most 512 UTF-16 units without control characters');
  check(object(c.axes)&&Object.keys(c.axes).length>0&&Object.keys(c.axes).length<=12&&Object.entries(c.axes).every(([k,v])=>key(k)&&key(v)),c.id+' requires named coordinates');
  check(['empty','started','implemented','qualified'].includes(c.phase)&&['pending','partial','verified','irrelevant'].includes(c.integration)&&['active','deferred','dropped','retired'].includes(c.lane),c.id+' has an unknown state');
  check(edges(c.needs)&&edges(c.related)&&!c.needs.includes(c.id)&&!c.related.includes(c.id)&&!c.related.some(k=>c.needs.includes(k)),c.id+' has invalid dependencies');
  check(note(c.reason,c.lane!=='active')&&note(c.join,c.integration!=='pending'),c.id+' must explain its lane and integration');
  check(c.lane==='retired'?hash(c.snapshot):c.snapshot===undefined,c.id+' needs the original snapshot digest only for retirement');
  check(c.proof===undefined?c.phase!=='qualified'||c.lane==='retired':hash(c.proof),c.id+' requires a qualification digest');
  check(c.accepted===undefined||(string(c.accepted)&&c.phase==='qualified'&&c.lane==='active'&&['irrelevant','verified'].includes(c.integration)),c.id+' cannot carry this acceptance');
  rows.set(c.id,c);
 }
 for(const c of rows.values())check([...c.needs,...c.related].every(k=>rows.has(k)),c.id+' references a missing cell');
 return rows;
}

export function matrixView(s,options){
 return selectCells(resolveMatrix(s),options);
}

export function selectCells(view,{axes={},around}={}){
 check(object(axes)&&Object.entries(axes).every(([k,v])=>key(k)&&key(v)),'requires axis=value labels');
 check(around===undefined||view.cells.some(c=>c.id===around),'has no such neighborhood');
 const cells=view.cells.filter(c=>Object.entries(axes).every(([k,v])=>Object.hasOwn(c.axes,k)&&c.axes[k]===v)&&
  (!around||[c.id,...c.needs,...c.consumers,...c.adjacent].includes(around)));
 return {...view,cells};
}

// Completion is the least fixed point. A cycle cannot vouch for itself.
function resolveMatrix(s){
 const rows=validate(s),done=new Set();
 for(let size=-1;size!==done.size;){
  size=done.size;
  for(const c of rows.values())if(!done.has(c.id)&&matrixComplete(c.lane==='active',c.phase==='qualified',
   ['verified','irrelevant'].includes(c.integration),!!c.accepted,c.needs.every(k=>done.has(k))))done.add(c.id);
 }
 const cells=[];
 for(const c of rows.values()){
  const consumers=[],adjacent=new Set(c.related);
  for(const d of rows.values()){
   if(d.needs.includes(c.id))consumers.push(d.id);
   if(d.related.includes(c.id))adjacent.add(d.id);
  }
  cells.push({...c,complete:done.has(c.id),blockedBy:c.needs.filter(k=>!done.has(k)),consumers,adjacent:[...adjacent]});
 }
 return {target:s.target,digest:digest(s),parent:s.parent,total:rows.size,cells};
}

// Advance one hard edge per round. The shortest witness survives filtering.
export function revisitPaths(cells,changed){
 const paths=new Map();
 for(;;){
  const next=[];
  for(const c of cells){
   if(paths.has(c.id))continue;
   const from=c.needs.filter(id=>paths.has(id)).sort()[0];
   if(matrixRevisit(changed.has(c.id),from!==undefined))next.push([c.id,[c.id,...(paths.get(from)??[])]]);
  }
  if(!next.length)return paths;
  for(const [id,path] of next)paths.set(id,path);
 }
}

// Changed obligations withdraw downstream proof and integration decisions.
// Earlier answers remain addressable through the caller's original snapshot.
export function branchMatrix(s,expected,id,claim){
 const rows=validate(s);
 check(digest(s)===expected&&rows.has(id)&&string(claim)&&claim!==rows.get(id).claim,'requires the exact parent and a changed claim');
 const child=structuredClone(s),affected=revisitPaths(s.cells,new Set([id]));
 child.parent=expected;
 for(const c of child.cells){
  if(!affected.has(c.id))continue;
  delete c.accepted;delete c.proof;delete c.join;
  c.integration='pending';
  if(c.phase==='qualified')c.phase='implemented';
  if(c.id===id){
   c.claim=claim;c.phase='empty';c.lane='active';
   delete c.snapshot;delete c.reason;
  }
 }
 validate(child);
 return child;
}

export function recordedMatrix(packet,target,id,expected){
 const row=packet.records.find(x=>x.record.ref.id===id)?.record;
 check(packet.incident?.ref.id===target.incidentId&&row&&row.ref.contextId===target.contextId&&row.ref.systemId===target.systemId&&
  row.value.kind==='atom','is unavailable in this workspace response. Check selection, policy and omissions.');
 const s=row.value.value;
 validate(s);
 check(canonical(s.target)===canonical(target)&&digest(s)===expected,'target or snapshot digest differs');
 return s;
}

// These operations change tracking only. They never release stored evidence.
export function retireTracking(s,expected,id,reason){
 const row=matrixView(s).cells.find(c=>c.id===id);
 check(digest(s)===expected&&row?.complete&&!row.consumers.length&&string(reason),
  'retirement requires an exact, completed leaf and a reason');
 const next=structuredClone(s),c=next.cells.find(r=>r.id===id);
 next.parent=expected;
 Object.assign(c,{lane:'retired',reason,snapshot:expected,needs:[],integration:'pending'});
 delete c.accepted;delete c.proof;delete c.join;
 validate(next);
 return next;
}

export function restoreTracking(s,expected,id,original){
 const rows=validate(s),c=rows.get(id);
 check(digest(s)===expected&&c?.lane==='retired'&&canonical(original?.target??null)===canonical(s.target),
  'restore requires the exact retired snapshot and target');
 const old=validate(original),prior=retireTracking(original,c.snapshot,id,c.reason);
 check(canonical(prior.cells.find(r=>r.id===id))===canonical(c),'retired claim differs from the original');
 const todo=new Set(old.get(id).needs);
 for(const key of todo){
  check(rows.has(key)&&canonical(old.get(key))===canonical(rows.get(key)),
   'prerequisite changed. Reassess '+key+' before restoring.');
  for(const dependency of old.get(key).needs)todo.add(dependency);
 }
 const next=structuredClone(s);
 next.parent=expected;
 next.cells[next.cells.findIndex(r=>r.id===id)]=structuredClone(old.get(id));
 validate(next);
 return next;
}
