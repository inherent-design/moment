// Local launcher observations. Never grant permission, infer deletion, or execute a receipt.
import {closeSync,constants,fstatSync,linkSync,lstatSync,openSync,opendirSync,readFileSync,realpathSync,unlinkSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {canonical,digest,fail} from './json.mjs';
import {parseJson} from './wire.mjs';

const id=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const hash=/^sha256:[a-f0-9]{64}$/;
const label=/^[a-z][a-z0-9-]{0,47}$/;
const routes=['direct','observed','managed','legacy'];
const valid=(re,v)=>typeof v==='string'&&re.test(v);
const demand=ok=>{if(!ok)fail('INVALID_ARGUMENT','Invalid producer intake evidence. Check the selected directory and original attempt.');};
const exact=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.split(' ').length&&keys.split(' ').every(k=>Object.hasOwn(obj,k));
function directory(root){
 const dir=resolve(root),s=lstatSync(dir);
 demand(s.isDirectory()&&s.uid===process.getuid()&&!(s.mode&0o077)&&realpathSync(dir)===dir);
 return dir;
}

function validate(phase,v){
 if(phase==='attempt'){
  demand(exact(v,'id stream project generation profile invocation mode observer predecessor')&&valid(id,v.id)&&valid(hash,v.stream)&&valid(hash,v.generation)&&valid(hash,v.invocation)&&valid(label,v.project)&&valid(label,v.profile)&&routes.includes(v.mode)&&valid(label,v.observer)&&(v.predecessor===null||valid(id,v.predecessor)&&v.id!==v.predecessor));
 }else if(phase==='route'){
  demand(exact(v,'outcome run request')&&['direct','observed','managed','legacy','refused'].includes(v.outcome));
  demand(['managed','legacy'].includes(v.outcome)?valid(id,v.run)&&valid(hash,v.request):v.run===null&&v.request===null);
 }else{
  demand(phase==='terminal'&&exact(v,'exit retired verdict receipt outputs')&&(v.exit===null||Number.isSafeInteger(v.exit)&&v.exit>=0&&v.exit<=255)&&typeof v.retired==='boolean'&&['pass','fail','blocked','unknown'].includes(v.verdict)&&valid(hash,v.receipt)&&Array.isArray(v.outputs)&&v.outputs.length<=32);
  for(const o of v.outputs){
   demand(exact(o,'identity role readers bytes')&&valid(hash,o.identity)&&['original','intermediate','recovery','unknown'].includes(o.role)&&Number.isSafeInteger(o.bytes)&&o.bytes>=0&&Array.isArray(o.readers)&&o.readers.length<=16&&o.readers.every(x=>valid(hash,x)));
  }
  demand(new Set(v.outputs.map(o=>o.identity)).size===v.outputs.length);
 }
}

function read(path,key,phase){
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const s=fstatSync(fd);
  demand(s.isFile()&&s.uid===process.getuid()&&!(s.mode&0o077)&&s.size<=16384);
  const event=parseJson(readFileSync(fd,'utf8'));
  demand(exact(event,'version key phase at prior value')&&event.version===1&&event.key===key&&event.phase===phase&&Number.isSafeInteger(event.at)&&event.at>=0);
  validate(phase,event.value);return event;
 }finally{closeSync(fd);}
}

function publish(dir,key,phase,value,prior){
 validate(phase,value);
 const path=join(dir,key+'.'+phase),tmp=join(dir,'.stage-'+randomUUID());
 const event={version:1,key,phase,at:Date.now(),prior,value},body=canonical(event);
 demand(Buffer.byteLength(body)<=16384);
 writeFileSync(tmp,body,{flag:'wx',mode:0o600,flush:true});
 try{
  try{linkSync(tmp,path);return {event,created:true};}
  catch(e){
   if(e.code!=='EEXIST')throw e;
   const existing=read(path,key,phase);
   if(canonical({...event,at:existing.at})!==canonical(existing))fail('IDENTITY_CONFLICT','Conflicting producer receipt. Inspect the original attempt before continuing.');
   return {event:existing,created:false};
  }
 }finally{unlinkSync(tmp);}
}

// Only a newly created attempt can enter a launcher. Reopening permits receipt
// reconciliation only, never repetition of a process after a lost acknowledgement.
export function openAttempt(root,input){
 const dir=directory(root);
 validate('attempt',input);
 const key=input.id,{event,created}=publish(dir,key,'attempt',input,null);
 return {created,route(value){
  demand(value.outcome==='refused'||value.outcome===event.value.mode);
  const route=publish(dir,key,'route',value,digest(event));
  return {created:route.created,finish(terminal){
   demand(value.outcome!=='refused');
   return publish(dir,key,'terminal',terminal,digest(route.event)).created;
  }};
 }};
}

export function intakeStatus(root){
 const dir=directory(root),events=new Map(),d=opendirSync(dir);
 let count=0,staging=0;
 try{
  for(let f;(f=d.readSync());){
   if(++count>768)fail('LIMIT_EXCEEDED','Select a smaller producer window of at most 768 entries.');
   if(f.name.startsWith('.stage-')){staging++;continue;}
   const [key,phase,...extra]=f.name.split('.');
   demand(f.isFile()&&valid(id,key)&&['attempt','route','terminal'].includes(phase)&&!extra.length);
   const row=events.get(key)??{};
   row[phase]=read(join(dir,f.name),key,phase);events.set(key,row);
  }
 }finally{d.closeSync();}
 const attempts=[],runs=new Set(),outputs=new Map();
 for(const [key,{attempt,route,terminal}] of events){
  demand(attempt?.value.id===key&&attempt.prior===null);
  const a=attempt.value,r=route?.value,t=terminal?.value;
  if(route)demand(route.prior===digest(attempt)&&(r.outcome==='refused'||r.outcome===a.mode));
  if(terminal)demand(route&&terminal.prior===digest(route)&&r.outcome!=='refused');
  if(r?.run){demand(!runs.has(r.run));runs.add(r.run);}
  for(const o of t?.outputs??[]){
   const prior=outputs.get(o.identity);
   demand(!prior||prior.bytes===o.bytes);
   outputs.set(o.identity,{identity:o.identity,bytes:o.bytes,roles:[...new Set([...(prior?.roles??[]),o.role])],readers:[...new Set([...(prior?.readers??[]),...o.readers])],held:true});
  }
  const state=r?.outcome==='refused'?'refused':!r?'unresolved':!t?'pending':!t.retired||t.exit===null||t.verdict==='unknown'?'unresolved':'reported';
  const next={refused:'Inspect admission. No fallback launch.',pending:'Reconcile the original run before retrying.',unresolved:'Check original process, membership and receipt. Do not relaunch.',reported:'Verify the workload verdict and current consumers separately.'}[state];
  attempts.push({...a,started:attempt.at,lastObservation:(terminal??route??attempt).at,route:r??null,terminal:t??null,state,next});
 }
 return {coverage:'Selected launcher receipts only. Outside attempts and physical savings are unknown.',staging,attempts:attempts.sort((a,b)=>a.started-b.started||a.id.localeCompare(b.id)),runs:runs.size,outputs:[...outputs.values()].sort((a,b)=>a.identity.localeCompare(b.identity)),effectsAuthorized:false};
}

// The project owns the actual runner, its resource guards and its oracle. A
// second caller can reconcile evidence but cannot enter either callback again.
export async function observeProducer(root,input,admit,run){
 const attempt=openAttempt(root,input);
 if(!attempt.created)return {state:'reconcile',id:input.id};
 const decision=await admit();
 const route=attempt.route(decision);
 if(!route.created)return {state:'reconcile',id:input.id};
 if(decision.outcome==='refused')return {state:'refused',id:input.id};
 const terminal=await run(decision);
 try{route.finish(terminal);}
 catch{return {state:'receipt-missing',id:input.id,exit:terminal?.exit??null};}
 return {state:'reported',id:input.id,exit:terminal.exit};
}

export function describeIntake(report){
 const count=(n,label)=>n+' '+label+(n===1?'':'s');
 const lines=[report.coverage,count(report.attempts.length,'attempt')+', '+count(report.runs,'linked run')+', '+count(report.outputs.length,'distinct held output')+'. No disposition authorized.'];
 if(report.staging)lines.push('Incomplete staging entries: '+report.staging+'. Inspect the original launcher.');
 for(const a of report.attempts){
  lines.push([a.project,a.id,a.mode,a.state,a.terminal?'exit '+(a.terminal.exit??'unknown')+', '+a.terminal.verdict:'',a.next].filter(Boolean).join(' · '));
 }
 for(const o of report.outputs)lines.push(o.identity+' held · '+o.roles.join(', ')+' · '+count(o.readers.length,'named reader')+'. Check current roles and reader releases before review.');
 return lines.join('\n');
}
