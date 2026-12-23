import {isAbsolute,resolve} from 'node:path';
import {fail} from './json.mjs';
import {implementationTransfer} from './semantic-core.mjs';

const exact=(value,keys)=>value!==null&&typeof value==='object'&&!Array.isArray(value)
  &&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
const short=(s,limit=512)=>typeof s==='string'&&s.trim()!==''&&Buffer.byteLength(s)<=limit;
const path=s=>short(s,1024)&&!s.includes('\0')&&isAbsolute(s)&&resolve(s)===s;
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s);
const hash=s=>typeof s==='string'&&/^sha256:[0-9a-f]{64}$/.test(s);
const revision=s=>hash(s)||(typeof s==='string'&&/^[0-9a-f]{40}$/.test(s));
const many=(xs,max,p)=>Array.isArray(xs)&&xs.length<=max&&xs.every(x=>p(x));
const unique=(xs,key)=>new Set(xs.map(x=>x[key])).size===xs.length;
const pin=value=>exact(value,['id','digest'])&&uuid(value.id)&&hash(value.digest);
const identity=value=>exact(value,['name','revision'])&&short(value.name,128)&&revision(value.revision);
const checkout=value=>exact(value,['location','revision'])&&path(value.location)&&revision(value.revision);
const receiver=value=>exact(value,['name','revision','checkouts'])&&short(value.name,128)&&revision(value.revision)
  &&many(value.checkouts,4,checkout)&&value.checkouts.length>0&&unique(value.checkouts,'location');
const same=(a,b)=>a.name===b.name&&a.revision===b.revision&&a.checkouts.length===b.checkouts.length
  &&a.checkouts.every(x=>b.checkouts.some(y=>x.location===y.location&&x.revision===y.revision));
const samePin=(a,b)=>a.id===b.id&&a.digest===b.digest;
const guidance=g=>exact(g,['sourceId','definitionDigest','wholeDigest'])&&uuid(g.sourceId)&&hash(g.definitionDigest)&&hash(g.wholeDigest);
const transfer=t=>t&&exact(t,t.check===undefined?['finding','decision','reason']:['finding','decision','reason','check'])
  &&pin(t.finding)&&short(t.reason)&&['consider','adapt','port','test-only','decline'].includes(t.decision)
  &&(t.check===undefined||(!['decline','consider'].includes(t.decision)&&pin(t.check)));
const finding=v=>exact(v,['kind','implementation','summary'])&&v.kind==='implementation-finding/1'&&identity(v.implementation)&&short(v.summary);
const check=v=>exact(v,['kind','receiver','finding','test','outcome','resultDigest'])&&v.kind==='implementation-check/1'&&receiver(v.receiver)
  &&pin(v.finding)&&hash(v.resultDigest)&&short(v.test)&&['pass','fail','inconclusive'].includes(v.outcome);
const lists=['constraints','decisions','failed','unverified'];
const handoff=v=>exact(v,['kind','receiver','objective',...lists,'nextTest','guidance','transfers'])
  &&v.kind==='implementation-handoff/1'&&receiver(v.receiver)&&short(v.objective)&&short(v.nextTest)
  &&lists.every(k=>many(v[k],6,s=>short(s)))&&many(v.guidance,8,guidance)&&unique(v.guidance,'sourceId')
  &&many(v.transfers,8,transfer)&&new Set(v.transfers.map(t=>t.finding.id)).size===v.transfers.length;

// Only selected, authorized atoms enter this projection. Never fetch a pin or
// inspect a checkout here. Conflicting observations remain visible even when
// the caller requested one output entry.
export function projectHandoffs(selection,entries,atoms){
  if(selection.receiver!==undefined&&(selection.question!=='handoff'||!receiver(selection.receiver)))
    fail('INVALID_ARGUMENT','Use handoff with a named receiver, exact revisions and distinct normalized checkout paths');
  if(selection.question!=='handoff')return;
  const heads=[],findings=new Map(),checks=new Map();
  for(const entry of entries){
    const atom=atoms.get(entry.ref.id);
    if(!atom)continue;
    const {body:v,support}=atom;
    if(handoff(v))heads.push({entry,v});
    if(finding(v))findings.set(entry.ref.id,{entry,v});
    if(check(v)){
      const supported=support.some(s=>s.status==='asserted'&&s.assertion.value.evidence.artifactDigests.includes(v.resultDigest));
      checks.set(entry.ref.id,{entry,v,supported});
    }
  }
  const usable=e=>e.currentSupport.asserted>0&&!e.disputed&&!e.cyclic&&!e.supersededBy.length;
  const pinned=(map,p)=>{
    const hit=p&&map.get(p.id);
    return hit?.entry.digest===p?.digest?hit:undefined;
  };
  for(const {entry,v} of heads){
    const {kind,transfers,...fields}=v;
    const match=!selection.receiver?'uncompared':same(v.receiver,selection.receiver)?'matches':'different';
    const ambiguous=heads.length>1&&selection.focusId!==entry.ref.id;
    const eligible=usable(entry)&&match==='matches'&&!ambiguous;
    const projected=transfers.map(t=>{
      const donor=pinned(findings,t.finding),result=pinned(checks,t.check);
      const relevant=c=>samePin(c.v.finding,t.finding)&&same(c.v.receiver,v.receiver);
      const available=eligible&&donor&&usable(donor.entry)&&donor.entry.revision<entry.revision
        &&(!t.check||(result?.supported&&usable(result.entry)));
      const applicable=result&&donor&&relevant(result)&&donor.entry.revision<result.entry.revision&&result.entry.revision<entry.revision;
      const contrary=[...checks.values()].some(c=>c!==result&&c.entry.currentSupport.asserted>0&&relevant(c)
        &&(c.entry.disputed||c.v.outcome==='fail'||(result&&c.v.outcome!==result.v.outcome)));
      const state=implementationTransfer(!!available,t.decision==='decline',!!t.check,!!applicable,contrary,result?.v.outcome??'');
      const item={decision:t.decision,reason:t.reason,state};
      if(donor)item.finding={...t.finding,implementation:donor.v.implementation,summary:donor.v.summary};
      if(result)item.check={...t.check,receiver:result.v.receiver,test:result.v.test,outcome:result.v.outcome,resultDigest:result.v.resultDigest,supported:result.supported};
      return item;
    });
    entry.facet='implementation-handoff';
    entry.handoff={...fields,match,ambiguous,transfers:projected};
    entry.needsDetail=!eligible||projected.some(t=>!['passed','declined'].includes(t.state));
  }
  return {selectedHeads:heads.length};
}
