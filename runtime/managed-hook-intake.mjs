import {mkdirSync,lstatSync,opendirSync,unlinkSync,writeFileSync,linkSync,renameSync,openSync,fsyncSync,closeSync,constants} from 'node:fs';
import {join,basename,dirname} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {canonical,digest,bytesDigest,fail,DomainError} from './json.mjs';
import {readPrivateBytes,readPrivateJson} from './private-files.mjs';
import {tryIntakeWriter,gateName,gateIdentity,intakeStat,legacyWriter} from './managed-hook-gate.mjs';

const limits=Object.freeze({entries:64,recordBytes:131072,totalBytes:8388608});
export const managedHookIntakeDirectory=root=>join(root,'runtime','managed-hook-intake');
const legacyStage=/^(?:\.sequence\.json|event-[0-9]{16}-[a-f0-9]{64}\.json)\.[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.publishing$/;
const eventName=/^event-[0-9]{16}-[a-f0-9]{64}\.json$/;
const stageName=/^\.(event|counter)-v2-([a-f0-9]{64})$/;
const suffix=input=>'-'+digest([input.configurationDigest,input.id]).slice(7)+'.json';
const destination=(path,value)=>join(path,'event-'+String(value.ordinal).padStart(16,'0')+suffix(value.input));
const sameFile=(a,b)=>a&&b&&a.dev===b.dev&&a.ino===b.ino;
function busy(recoverable=false){
 const error=new DomainError('REVISION_CONFLICT','Native hook publication is in progress or uncertain; retain its original private state','refresh');
 error.details={reasonCode:'native-hook-publication',recoverable};throw error;
}
function directory(root,create=false){
 const path=managedHookIntakeDirectory(root);if(create)mkdirSync(path,{recursive:true,mode:0o700});
 const s=intakeStat(path);if(!s&&!create)return;
 if(!s?.isDirectory()||s.uid!==process.getuid()||s.mode&0o077)fail('IDENTITY_CONFLICT','Native hook intake requires its private owned directory');return path;
}
function checkFile(s,links=1,maximum=limits.recordBytes){
 if(!s?.isFile()||s.uid!==process.getuid()||s.mode&0o077||s.nlink<1||s.nlink>links||s.size>maximum)
  fail('IDENTITY_CONFLICT','Native hook intake has an unsupported retained entry');
}
function entries(path,writer=false){
 const rows=[],dir=opendirSync(path),stages={};let bytes=0;
 try{let entry;while((entry=dir.readSync())){
  const name=entry.name,filename=join(path,name);
  if(name==='.writer'||name==='.sequence.json')continue;
  if(name===gateName){gateIdentity(filename);continue;}
  // An acknowledgment can remove a name after readdir. Only skip that name.
  const s=intakeStat(filename);if(!s)continue;
  if(legacyStage.test(name)){
   checkFile(s,2);
   if(writer||legacyWriter(path))busy();
   if(!intakeStat(filename))continue;
   fail('LIMIT_EXCEEDED','Native hook intake contains unsupported retained publication state; reconcile it before accepting more');
  }
  const stage=stageName.exec(name);
  if(stage){
   checkFile(s,stage[1]==='event'?2:1);
   if(!writer)busy(true);
   if(stages[stage[1]])fail('IDENTITY_CONFLICT','Overlapping hook publications need inspection');
   stages[stage[1]]={path:filename,hash:stage[2],stat:s};continue;
  }
  if(rows.length>=limits.entries||!eventName.test(name)||!entry.isFile())fail('LIMIT_EXCEEDED','Native hook intake contains full or unsupported retained state; reconcile it before accepting more');
  checkFile(s,2);
  if(s.nlink===2&&!writer){if(legacyWriter(path))busy();busy(true);}
  bytes+=s.size;if(bytes>limits.totalBytes)fail('LIMIT_EXCEEDED','Native hook intake byte capacity is full');
  rows.push({path:filename,size:s.size,ordinal:Number(name.slice(6,22)),stat:s});
 }}finally{dir.closeSync();}
 return {rows,bytes,stages};
}
function sequence(path,rows){
 const file=join(path,'.sequence.json'),s=intakeStat(file);let counter={sequence:0};
 if(s){checkFile(s,1,512);counter=readPrivateJson(file,512);}
 else if(rows.length)fail('IDENTITY_CONFLICT','Retained native events have no admission sequence; preserve their order before admitting another event');
 const n=counter?.sequence;
 if(!Number.isSafeInteger(n)||n<0||Object.keys(counter).some(k=>!['sequence','eventDigest'].includes(k))||
    (counter.eventDigest!==undefined&&(typeof counter.eventDigest!=='string'||!/^sha256:[a-f0-9]{64}$/.test(counter.eventDigest)))||
    rows.some(row=>row.ordinal<1||row.ordinal>n)||new Set(rows.map(row=>row.ordinal)).size!==rows.length)
  fail('IDENTITY_CONFLICT','Retained native event order differs from its admission sequence');
 return counter;
}
function syncDirectory(path){
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_DIRECTORY);
 try{fsyncSync(fd);}finally{closeSync(fd);}
}
function prepare(file,bytes){
 writeFileSync(file,bytes,{flag:'wx',mode:0o600,flush:true});
}
function capacity(selected,bytes){
 if(selected.rows.length>=limits.entries||selected.bytes+bytes>limits.totalBytes)
  fail('LIMIT_EXCEEDED','Native hook intake is full; retained originals remain available');
}

// Publish the complete content-addressed original BEFORE advancing its counter.
// Every retryable boundary is an exact prefix of this sequence, under the OS
// reservation. Keep the version 1 envelope and bind new counters to its bytes.
function publish(path,event,value,committed,counter,linked){
 const filename=destination(path,value),eventDigest='sha256:'+event.hash;
 const next=canonical({sequence:value.ordinal,eventDigest})+'\n';
 if(value.ordinal===committed.sequence+1){
  const temporary=join(path,'.counter-v2-'+event.hash);
  if(counter){
   if(counter.path!==temporary||!readPrivateBytes(temporary,512).equals(Buffer.from(next)))fail('IDENTITY_CONFLICT','Interrupted hook counter differs from its exact successor');
  }else prepare(temporary,next);
  renameSync(temporary,join(path,'.sequence.json'));syncDirectory(path);
 }else if(value.ordinal!==committed.sequence||committed.eventDigest!==eventDigest||counter)fail('IDENTITY_CONFLICT','Interrupted hook identity does not match its counter');
 if(!linked){linkSync(event.path,filename);syncDirectory(path);}
 const before=lstatSync(event.path),after=lstatSync(filename);checkFile(before,2);
 if(before.nlink!==2||!sameFile(before,after)||!sameFile(before,event.stat))fail('IDENTITY_CONFLICT','The hook publication alias changed. Preserve both names');
 unlinkSync(event.path);syncDirectory(path);return filename;
}
function settle(path){
 const selected=entries(path,true),{event,counter}=selected.stages;
 const committed=sequence(path,selected.rows);
 if(!event){
  if(counter||selected.rows.some(row=>row.stat.nlink!==1))fail('IDENTITY_CONFLICT','Unpaired native hook publication. Preserve the original files');
  return {...selected,committed};
 }
 const raw=readPrivateBytes(event.path,limits.recordBytes),value=envelope(event.path);
 if(bytesDigest(raw).slice(7)!==event.hash||!raw.equals(Buffer.from(canonical(value)+'\n')))fail('IDENTITY_CONFLICT','Interrupted native hook bytes differ from their publication identity');
 const filename=destination(path,value),linked=selected.rows.find(row=>row.path===filename);
 if(selected.rows.some(row=>row!==linked&&(row.stat.nlink!==1||row.path.endsWith(suffix(value.input))||row.ordinal===value.ordinal))||
  (linked?(!sameFile(linked.stat,event.stat)||event.stat.nlink!==2||value.ordinal!==committed.sequence):event.stat.nlink!==1))
  fail('IDENTITY_CONFLICT','Interrupted native hook conflicts with an existing event or link');
 if(!linked)capacity(selected,raw.length);
 publish(path,event,value,committed,counter,linked);
 return {...entries(path,true),committed:{sequence:value.ordinal,eventDigest:'sha256:'+event.hash}};
}
function admit(path,input){
  const selected=settle(path),ending=suffix(input),existing=selected.rows.find(row=>row.path.endsWith(ending));
  if(existing){if(canonical(readManagedHook(existing.path))!==canonical(input))fail('IDENTITY_CONFLICT','Native event identity names a different retained event');return existing.path;}
  if(selected.committed.sequence>=Number.MAX_SAFE_INTEGER)fail('IDENTITY_CONFLICT','Native event admission sequence is exhausted');
  const value={formatVersion:1,ordinal:selected.committed.sequence+1,input},raw=canonical(value)+'\n';
  if(selected.rows.length>=limits.entries||selected.bytes+Buffer.byteLength(raw)>limits.totalBytes)return;
  const hash=bytesDigest(raw).slice(7),stage=join(path,'.event-v2-'+hash);
  prepare(stage,raw);syncDirectory(path);
  return publish(path,{hash,path:stage,stat:lstatSync(stage)},value,selected.committed);
}
export async function enqueueManagedHook(root,input){
 if(Buffer.byteLength(canonical(input))+256>limits.recordBytes)fail('LIMIT_EXCEEDED','Native hook event exceeds its retained input bound');
 const path=directory(root,true),deadline=performance.now()+1000;
 // Share a single wait budget between the writer and the capacity check.
 // Always release before waiting. Never retry after staging the new event.
 let full=false,previous,turns=0,lastChange=0;
 for(;;){
  const remaining=deadline-performance.now();
  // A delayed timer can wake after the holder has left. Observe the
  // nonblocking reservation on that wake, without scheduling extra waits.
  const release=tryIntakeWriter(path);
  if(release){
   try{const accepted=admit(path,input);if(accepted)return accepted;full=true;}
   finally{release();}
  }
  if(remaining<=0){
   if(full)fail('LIMIT_EXCEEDED','Native hook intake was full during admission. This event was not saved. Retained originals remain available');
   fail('REVISION_CONFLICT','Native hook intake writer stayed busy for one second; this event was not admitted','refresh');
  }
  // Fixed polling can miss every gap between a stream of publishers. Give
  // older waiters more chances only while other admissions are progressing.
  // A counter replacement is a scheduling hint, never a grant or a receipt.
  let wait=50;
  if(!full){
   const current=intakeStat(join(path,'.sequence.json')),now=performance.now();
   if(current&&!sameFile(previous,current)){
    if(previous){turns=Math.min(3,turns+1);lastChange=now;}
    previous=current;
   }
   if(now-lastChange>100)turns=0;
   wait=[10,7,4,3][turns];
  }
  await delay(Math.min(wait,remaining));
 }
}
function ordered(rows){return rows.map(({path,size,ordinal})=>({path,size,ordinal})).sort((a,b)=>a.ordinal-b.ordinal);}
export function pendingManagedHooks(root){
 const path=directory(root);if(!path)return [];
 return ordered(entries(path).rows);
}
export function recoverableManagedHooks(root){
 try{return pendingManagedHooks(root);}catch(error){
  if(!error.details?.recoverable)throw error;
  const path=directory(root);if(!path)return [];
  gateIdentity(join(path,gateName));
  const release=tryIntakeWriter(path);
  if(!release)throw error;
  try{return ordered(settle(path).rows);}finally{release();}
 }
}
function envelope(path){
 const value=readPrivateJson(path,limits.recordBytes);
 if(value?.formatVersion!==1||!Number.isSafeInteger(value.ordinal)||value.ordinal<1||
    Object.keys(value).some(key=>!['formatVersion','ordinal','input'].includes(key))||
    typeof value.input?.id!=='string'||typeof value.input.configurationDigest!=='string')
  fail('IDENTITY_CONFLICT','Native hook envelope is unsupported');
 return value;
}
export function readManagedHook(path){
 const value=envelope(path);
 if(destination(dirname(path),value)!==path)fail('IDENTITY_CONFLICT','Retained hook order or identity differs from its published name. Preserve the event.');
 return value.input;
}
export function managedHookDelivery(path,input=readManagedHook(path)){
 const name=basename(path);if(!eventName.test(name)||!name.endsWith(suffix(input)))fail('IDENTITY_CONFLICT','Native intake delivery has an unsupported path identity');
 return {...input,intakeOrdinal:Number(name.slice(6,22))};
}
export function managedHookSequence(root){try{const value=readPrivateJson(join(managedHookIntakeDirectory(root),'.sequence.json'),512).sequence;if(!Number.isSafeInteger(value)||value<0)fail('IDENTITY_CONFLICT','Native intake sequence is unsupported');return value;}catch(error){if(error.code==='ENOENT')return 0;throw error;}}
function removeObserved(path,before,matches){
 const current=intakeStat(path);if(!current)return false;checkFile(current);
 if(!sameFile(before,current)||!matches(readManagedHook(path)))fail('IDENTITY_CONFLICT','Native hook event changed before acknowledgement');
 unlinkSync(path);return true;
}
export function acknowledgeManagedHook(path,input){
 const {intakeOrdinal,...original}=input;void intakeOrdinal;
 const current=intakeStat(path);if(!current)return false;
 const release=tryIntakeWriter(dirname(path));if(!release)return false;
 try{return removeObserved(path,current,value=>canonical(value)===canonical(original));}
 finally{release();}
}

// Only the recovery worker batches. Never wait for a domain call or another
// writer under the reservation. Each event retains its own outcome.
export const acknowledgmentLimit=8;
export function acknowledgeObservedHooks(root,batch){
 const directory=managedHookIntakeDirectory(root);
 if(!batch.length||batch.length>acknowledgmentLimit||batch.some(row=>dirname(row.path)!==directory))
  fail('INVALID_ARGUMENT','Select one bounded group of observed hooks in this intake');
 const release=tryIntakeWriter(directory);if(!release)return;
 try{
  return batch.map(({path,before,fingerprint})=>{
   try{return {path,removed:removeObserved(path,before,value=>digest(value)===fingerprint)};}
   catch(error){return {path,error};}
  });
 }finally{release();}
}
