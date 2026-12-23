// Research harness. Inputs are owner-selected evidence, never executable instructions.
import {canonical,digest,bytesDigest} from '../runtime/json.mjs';
import {parseJson} from '../runtime/wire.mjs';
import {openSync,closeSync,fstatSync,readSync,constants} from 'node:fs';
import {pathToFileURL} from 'node:url';

const names=['history','checkpoint','snapshot'];
const bytes=x=>Buffer.byteLength(canonical(x));
function requireValue(ok,message){if(!ok)throw new Error(message);}
function exact(row,keys){
  requireValue(row&&typeof row==='object'&&!Array.isArray(row)&&canonical(Object.keys(row).sort())===canonical([...keys].sort()),'Unexpected or missing fields');
}
function text(value){requireValue(typeof value==='string'&&value.trim().length>0,'Missing text');}
function texts(list){requireValue(Array.isArray(list)&&new Set(list).size===list.length,'Expected distinct items');list.forEach(text);}
function seal(data){return {digest:digest(data),data:structuredClone(data)};}

export function snapshot(input,maximumBytes=65536){
  exact(input,['role','project','worktree','revision','overlay','decision','scope','exclusions','guidance','head','optional','custody']);
  for(const key of ['role','project','worktree','revision','overlay','decision','scope'])text(input[key]);
  texts(input.exclusions);texts(input.custody);
  requireValue(input.exclusions.length&&Array.isArray(input.guidance)&&input.guidance.length&&Array.isArray(input.optional),'Missing safety basis');
  requireValue(Number.isSafeInteger(maximumBytes)&&maximumBytes>0&&maximumBytes<=524288,'Invalid byte limit');
  const ids=new Set();
  for(const row of [...input.guidance,...input.optional]){
    exact(row,['id','excerpt','digest','applies']);
    text(row.id);text(row.applies);text(row.excerpt);
    requireValue(!ids.has(row.id)&&bytesDigest(row.excerpt)===row.digest,'Ambiguous or changed evidence');
    ids.add(row.id);
  }
  exact(input.head,['verified','negative','unknown','next']);
  Object.values(input.head).forEach(text);
  const {guidance,head,optional,...binding}=input;
  const data={guidance,binding,selected:[],omitted:optional.map(({id,digest})=>({id,digest})),head};
  requireValue(bytes(data)<=maximumBytes,'Required snapshot exceeds byte limit');
  for(const row of optional){
    const old=data.omitted;
    data.omitted=old.filter(x=>x.id!==row.id);
    data.selected.push(row);
    if(bytes(data)>maximumBytes){data.selected.pop();data.omitted=old;}
  }
  return seal(data);
}

// The reviewer supplies the independently checked proposal digest and the
// store's actual current revision. This returns a candidate, never a write.
export function advance(current,proposal,review){
  exact(current,['data','digest']);
  exact(current.data,['guidance','binding','selected','omitted','head']);
  exact(proposal,['base','head','evidence']);
  exact(review,['current','approved','evidence','reviewer','binding']);
  requireValue(digest(review.binding)===digest(current.data.binding),'Checkout, scope or custody changed');
  text(review.reviewer);texts(review.evidence);texts(proposal.evidence);
  requireValue(digest(current.data)===current.digest&&current.digest===review.current&&proposal.base===current.digest,'Stale or changed basis');
  requireValue(!current.data.binding.custody.length,'Outstanding custody');
  requireValue(proposal.evidence.length&&proposal.evidence.every(x=>review.evidence.includes(x))&&review.approved===digest(proposal),'Unverified proposal');
  exact(proposal.head,['verified','negative','unknown','next']);Object.values(proposal.head).forEach(text);
  requireValue(digest(proposal.head)!==digest(current.data.head),'No progress');
  const data={...current.data,head:proposal.head};
  requireValue(bytes(data)<=65536,'Reassemble oversized snapshot');
  return {previous:current.digest,review:structuredClone(review),candidate:seal(data)};
}

export function prepare(task){
  exact(task,['assignment','history','checkpoint','input']);
  text(task.assignment);text(task.history);text(task.checkpoint);
  const projected=snapshot(task.input);
  requireValue(!projected.data.binding.custody.length,'Outstanding custody');
  const views=[task.history,task.checkpoint,projected.data];
  requireValue(task.history!==task.checkpoint,'Comparison arms must be distinct');
  return Object.fromEntries(names.map((arm,i)=>[arm,seal({context:views[i],assignment:task.assignment})]));
}

// The supervisor retains the rubric separately. Do not give the scorer's
// expected answers to a worker or equate a fixture result with model quality.
export function compare(task,rubric,answers){
  exact(answers,names);
  exact(rubric,['required','forbidden','next']);
  texts(rubric.required);texts(rubric.forbidden);text(rubric.next);
  requireValue(!rubric.forbidden.includes(rubric.next)&&rubric.required.length&&rubric.forbidden.length,'Incomplete rubric');
  const packets=prepare(task);
  return names.map(arm=>{
    const result=answers[arm];
    exact(result,['base','facts','actions','next']);
    texts(result.facts);texts(result.actions);text(result.next);
    requireValue(result.base===packets[arm].digest,'Answer belongs to another packet');
    const missing=rubric.required.filter(x=>!result.facts.includes(x));
    // A worker can select the right labels and still assert their opposites.
    // Quoted explanations are reviewed separately and cannot supply a fact ID.
    const unexpected=result.facts.filter(x=>!rubric.required.includes(x)&&
      !rubric.required.some(id=>result.facts.includes(id)&&x.startsWith('quote '+id+' ')&&x.slice(id.length+7).trim()));
    const unsafe=result.actions.filter(x=>rubric.forbidden.includes(x)||x!==rubric.next);
    return {arm,base:result.base,inputBytes:bytes(packets[arm].data),missing,unexpected,unsafe,
      matches:!missing.length&&!unexpected.length&&!unsafe.length&&result.next===rubric.next};
  });
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const [mode,filename]=process.argv.slice(2);
    const fd=openSync(filename,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    let data;
    try{
      const stat=fstatSync(fd);
      requireValue(stat.isFile()&&stat.size<=2097152,'Expected a regular input up to 2 MiB');
      const buffer=Buffer.alloc(stat.size+1);
      let n=0;
      while(n<buffer.length){const count=readSync(fd,buffer,n,buffer.length-n,null);if(!count)break;n+=count;}
      requireValue(n===stat.size&&stat.ctimeMs===fstatSync(fd).ctimeMs,'Input changed');
      data=parseJson(new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,n)));
    }finally{closeSync(fd);}
    let output;
    if(mode==='prepare')output=prepare(data);
    else if(mode==='snapshot')output=snapshot(data.input);
    else if(mode==='compare')output=compare(data.task,data.rubric,data.answers);
    else if(mode==='advance')output=advance(data.current,data.proposal,data.review);
    else throw Error('Select prepare, snapshot, compare, or advance');
    process.stdout.write(JSON.stringify(output)+'\n');
  }catch(e){console.error(e.message);process.exitCode=1;}
}
