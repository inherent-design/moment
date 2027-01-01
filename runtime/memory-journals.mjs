import {join,dirname,basename} from 'node:path';
import {closeSync,constants,fsyncSync,lstatSync,mkdirSync,openSync,readdirSync,realpathSync,unlinkSync} from 'node:fs';
import {bytesDigest,canonical,digest,DomainError,fail} from './json.mjs';
import {readPrivateBytes} from './private-files.mjs';
import {parseJson} from './wire.mjs';
import * as core from './semantic-core.mjs';

// Only compact, fully transferred records are candidates. Raw output, errors,
// unknown fields and older incomplete observations keep their working files.
const compactBytes=4096,inspectionLimit=4096,transferLimit=32;
const fields=new Set(['formatVersion','profileVersion','component','dispatchId','inputDigest','session','sequence','model',
  'nativeVersion','apiContractDigest','instance','pid','state','nativeSchemaDigest','baseInstructionsDigest',
  'developerInstructionsDigest','threadId','nativePromptDigest','turnId','nativeOutputDigest','outputDigest',
  'terminalTurn','usage','cacheRevision','receiptStatus','assessmentId']);
const historyKey=id=>'native-journal:'+id;

function attributed(memory,job,receipt) {
  if(!receipt?.evidenceRetained||receipt.dispatchId!==job.dispatchId||receipt.inputDigest!==job.inputDigest||
    receipt.nativeOutputDigest!==job.nativeOutputDigest||receipt.sequence!==job.sequence||receipt.cacheRevision!==job.cacheRevision||
    receipt.status!==job.receiptStatus||receipt.provider?.id!=='codex-memory/app-server-v2/'+job.profileVersion||
    receipt.provider.model!==job.model||!core.sameValue(receipt.session,job.session)||!core.sameValue(receipt.usage,job.usage))return false;
  const trace=memory.continuity.manifest(job.dispatchId);
  if(!trace?.profile||!trace.nativeProfile||!trace.outcome||!trace.raw||!trace.basis||trace.basisAvailability!=='retained'||
    trace.id!==job.dispatchId||trace.key!==digest(job.session)||trace.sequence!==job.sequence||
    trace.status!==receipt.status||trace.inputDigest!==job.inputDigest||trace.nativeOutputDigest!==job.nativeOutputDigest||
    trace.cacheRevision!==job.cacheRevision||trace.workingSetId!==receipt.workingSetId||
    trace.preparation?.cwd!==join(job.instance,'workspace')||trace.preparation.inputDigest!==job.nativePromptDigest||
    trace.preparation.schemaDigest!==job.nativeSchemaDigest)return false;
  const input=memory.input(trace.key,job.sequence),session=memory.session(job.session);
  if(input?.status!==receipt.status||input.sequence!==job.sequence||input.key!==trace.key||
    !session||session.processedThrough<job.sequence||!core.sameValue(trace.session,job.session)||
    !core.sameValue(input.session,job.session)||!core.sameValue(trace.provider,receipt.provider))return false;
  // Reuse the consumer's reconstruction. A manifest reference alone cannot
  // confirm that the original sources, request and native schema still agree.
  const {basis,nativeSchema,nativeProfile:profile,outcome,rawOutput}=memory.assessmentParts(trace);
  if(!nativeSchema||basis.inputDigest!==job.inputDigest||basis.promptDigest!==trace.promptDigest||
    basis.outputSchemaDigest!==trace.outputSchemaDigest||basis.workingSetId!==trace.workingSetId||
    !core.sameValue(basis.incomingSourceIds,trace.incomingSourceIds)||!core.sameValue(basis.session,job.session)||
    outcome.output===undefined)return false;
  return profile.kind==='codex-memory'&&profile.version===job.profileVersion&&profile.parameters.model===job.model&&
    profile.nativeVersion===job.nativeVersion&&profile.apiContractDigest===job.apiContractDigest&&
    bytesDigest(profile.baseInstructions)===job.baseInstructionsDigest&&bytesDigest(profile.developerInstructions)===job.developerInstructionsDigest&&
    bytesDigest(rawOutput)===job.nativeOutputDigest&&digest(outcome.output)===job.outputDigest&&
    core.sameValue(outcome.receipt,receipt)&&digest({output:outcome.output,usage:job.usage,nativeOutputDigest:job.nativeOutputDigest})===receipt.resultDigest;
}

/** The immutable receipt owns at most one byte-exact private journal. */
export function journalHistory(memory,id) {
  const row=memory.db.prepare('SELECT value FROM metadata WHERE key=?').get(historyKey(id));
  if(!row)return;
  const saved=parseJson(row.value),receipt=memory.receipt(id);
  if(saved.formatVersion!==1||receipt?.dispatchId!==id||saved.receiptDigest!==digest(receipt)||
    typeof saved.journal!=='string'||Buffer.byteLength(saved.journal)>compactBytes||bytesDigest(saved.journal)!==saved.digest)
    fail('IDENTITY_CONFLICT','Preserved native journal differs from its receipt or bytes');
  return Buffer.from(saved.journal);
}

export function preserveJournal(memory,id,bytes,unchanged) {
  let text,job;
  if(bytes.length>compactBytes)return false;
  try{text=new TextDecoder('utf8',{fatal:true}).decode(bytes);job=parseJson(text);}catch{return false;}
  if(!bytes.equals(Buffer.from(text))||job?.formatVersion!==1||job.component!=='memory'||![5,6].includes(job.profileVersion)||
    job.dispatchId!==id||job.assessmentId!==id||typeof job.turnId!=='string'||!job.turnId||job.terminalTurn?.id!==job.turnId||
    typeof job.threadId!=='string'||!job.threadId||!Number.isSafeInteger(job.pid)||job.pid<1||
    !['state','receiptStatus','instance'].every(key=>typeof job[key]==='string')||typeof job.terminalTurn.status!=='string'||Object.keys(job.terminalTurn).length!==2||
    Object.keys(job).length!==fields.size||Object.keys(job).some(key=>!fields.has(key)))return false;
  const decide=(matched,saved,fresh)=>core.memoryJournal(!!memory.active(),job.state,job.terminalTurn.status,job.receiptStatus,matched,saved,fresh);
  const staged=memory.transaction(()=>{
    const receipt=memory.receipt(id);
    if(decide(attributed(memory,job,receipt),false,false)!=='MemoryJournalCopy')return false;
    const existing=memory.journalHistory(id);
    if(existing)return existing.equals(bytes);
    const value=canonical({formatVersion:1,receiptDigest:digest(receipt),digest:bytesDigest(bytes),journal:text});
    memory.db.prepare('INSERT INTO metadata VALUES (?,?)').run(historyKey(id),value);
    return true;
  });
  if(!staged)return false;
  // The SQLite transaction must have committed before this distinct read.
  const saved=memory.journalHistory(id)?.equals(bytes)===true;
  return decide(staged,saved,saved&&unchanged())==='MemoryJournalRelease';
}

const sameFile=(a,b)=>['dev','ino','uid','mode','size','nlink','mtimeNs','ctimeNs'].every(k=>a[k]===b[k]);
function unavailable(code,message){throw Object.assign(new DomainError(code,message),{memoryDiagnostic:message});}
function privateDirectory(path){
  try{mkdirSync(path,{mode:0o700});}catch(error){if(error.code!=='EEXIST')throw error;}
  const s=lstatSync(path);
  if(!s.isDirectory()||s.uid!==process.getuid()||s.mode&0o077||realpathSync(path)!==path)
    unavailable('IDENTITY_CONFLICT','Native journal directory custody needs inspection. Keep pending inputs and all recovery files.');
}
function measure(path){
  const stat=lstatSync(path,{bigint:true});
  if(!stat.isFile()||stat.uid!==BigInt(process.getuid())||stat.mode&0o077n)
    unavailable('IDENTITY_CONFLICT','Native journal custody needs inspection. Keep pending inputs and all recovery files.');
  return stat;
}
function absent(path){
  try{lstatSync(path);return false;}catch(error){if(error.code==='ENOENT')return true;throw error;}
}

/** Synchronous, under the service writer and exclusive native preparation slot.
 * A pressure pass cannot operate on guidance or start another inference. */
export function reserveJournal(directory,profile,reserve,retain,report) {
  const jobs=join(directory,'jobs');
  // Check each parent before creating or opening anything beneath it.
  privateDirectory(dirname(directory));privateDirectory(directory);privateDirectory(jobs);
  if(readdirSync(directory).filter(name=>name.startsWith('instance-')).length>=64)
    unavailable('LIMIT_EXCEEDED','Native instance retention is full (64). Preserve the preparation and recovery markers before new inference.');
  const files=readdirSync(jobs),candidates=[];
  let total=0,count=files.length;
  for(const name of files){
    const path=join(jobs,name),stat=measure(path);
    total=core.counterAdd(total,Number(stat.size),'Native journal bytes');
    if(retain&&stat.nlink===1n&&stat.size<=BigInt(compactBytes)&&/^[0-9a-f-]{36}\.json$/.test(name))
      candidates.push({id:name.slice(0,-5),path,stat});
  }
  const room=()=>core.memoryJournalRoom(count,profile.maximumJournals,core.counterAdd(total,reserve),profile.maximumJournalBytes);
  const finish=()=>{
    const blockedBy={MemoryRoomReady:'none',MemoryRoomCount:'files',MemoryRoomBytes:'bytes',MemoryRoomBoth:'both'}[room()];
    report({checkedAt:new Date().toISOString(),blockedBy,files:count,maximumFiles:profile.maximumJournals,
      bytes:total,reservedBytes:reserve,maximumBytes:profile.maximumJournalBytes,transferred:files.length-count});
  };
  if(room()==='MemoryRoomReady')return finish();
  // A sharply reduced operator budget must not turn a single demand into an
  // unbounded sweep. Do no transfers if even the best possible pass cannot fit.
  if(retain&&reserve<=profile.maximumJournalBytes&&count-profile.maximumJournals<transferLimit&&
    total+reserve-profile.maximumJournalBytes<=transferLimit*compactBytes){
    // Prefer recent records because older assessment details may have retired.
    // Time determines inspection order only. Stop as soon as one slot fits.
    candidates.sort((a,b)=>Number(b.stat.mtimeNs-a.stat.mtimeNs));
    for(const {id,path,stat} of candidates.slice(0,inspectionLimit)){
      const bytes=readPrivateBytes(path,compactBytes);
      let instance;
      try{instance=parseJson(new TextDecoder('utf8',{fatal:true}).decode(bytes))?.instance;}catch{continue;}
      if(typeof instance!=='string'||dirname(instance)!==directory||!/^instance-[a-zA-Z0-9]+$/.test(basename(instance))||!absent(instance))continue;
      const unchanged=()=>absent(instance)&&sameFile(stat,measure(path))&&bytes.equals(readPrivateBytes(path,compactBytes));
      if(retain(id,bytes,unchanged)!==true||!unchanged())continue;
      unlinkSync(path);
      const fd=openSync(jobs,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
      try{fsyncSync(fd);}finally{closeSync(fd);}
      count--;total-=Number(stat.size);
      if(room()==='MemoryRoomReady')return finish();
      if(files.length-count===transferLimit)break;
    }
  }
  finish();
  const limit={MemoryRoomBytes:'bytes',MemoryRoomCount:'files',MemoryRoomBoth:'files and bytes'}[room()];
  unavailable('LIMIT_EXCEEDED',`Native journal limit reached for ${limit} (${count}/${profile.maximumJournals} files, ${total} + ${reserve} reserved / ${profile.maximumJournalBytes} bytes). Pending input is retained. Inspect recovery evidence before changing limits.`);
}
