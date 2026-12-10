import {DatabaseSync} from 'node:sqlite';
import {openSync,closeSync,lstatSync,mkdirSync,constants} from 'node:fs';
import {dirname,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import {canonical,digest,fail} from './json.mjs';
import {counterNext,housekeepingAcquire,housekeepingCapacity,scheduleChoose} from './semantic-core.mjs';
import {parseJson} from './wire.mjs';

const tables={
 metadata:'CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL)',
 groups:'CREATE TABLE groups(id TEXT PRIMARY KEY,basis TEXT NOT NULL,fence INTEGER NOT NULL,retiring TEXT)',
 holders:'CREATE TABLE holders(id TEXT PRIMARY KEY,group_id TEXT NOT NULL REFERENCES groups(id),fence INTEGER NOT NULL,mode TEXT NOT NULL,token TEXT NOT NULL,holder TEXT NOT NULL)',
 operations:'CREATE TABLE operations(id TEXT PRIMARY KEY,phase TEXT NOT NULL,basis TEXT NOT NULL,receipt TEXT)',
 reservations:'CREATE TABLE reservations(id TEXT PRIMARY KEY,volume TEXT NOT NULL,bytes INTEGER NOT NULL,token TEXT NOT NULL,holder TEXT NOT NULL)',
 receipts:'CREATE TABLE receipts(revision INTEGER PRIMARY KEY,key TEXT UNIQUE NOT NULL,digest TEXT NOT NULL,value TEXT NOT NULL)',
 preparations:'CREATE TABLE preparations(id TEXT PRIMARY KEY,selection TEXT NOT NULL,signal TEXT NOT NULL,pending INTEGER NOT NULL,active TEXT,phase TEXT NOT NULL,proposal TEXT,previous TEXT)'
};
const text=(value,label)=>{if(typeof value!=='string'||!value.length||Buffer.byteLength(value)>4096)fail('INVALID_ARGUMENT',label+' requires bounded nonempty text');return value;};
const count=(value,label)=>{if(!Number.isSafeInteger(value)||value<0)fail('INVALID_ARGUMENT',label+' requires a safe nonnegative integer');return value;};

/** Private cooperative coordination. This ledger cannot authorize an FS effect.
 * Only a controller that separately validates current native receipts may settle
 * an effect. Unmanaged readers and OS/path races remain native obligations.
 */
export class HousekeepingLedger{
 constructor(filename,systemId,{maximumGroups=256,maximumHolders=256,maximumReceipts=64,maximumBytes=8*1024*1024}={}){
  if(!isAbsolute(filename))fail('INVALID_ARGUMENT','Housekeeping ledger path must be absolute');
  for(const [name,value]of Object.entries({maximumGroups,maximumHolders,maximumReceipts}))if(!Number.isSafeInteger(value)||value<1||value>4096)fail('INVALID_ARGUMENT','Invalid '+name);
  if(!Number.isSafeInteger(maximumBytes)||maximumBytes<1024||maximumBytes>64*1024*1024)fail('INVALID_ARGUMENT','Invalid housekeeping byte budget');
  this.bounds={maximumGroups,maximumHolders,maximumReceipts,maximumBytes};
  mkdirSync(dirname(filename),{recursive:true,mode:0o700});
  const dir=lstatSync(dirname(filename));if(!dir.isDirectory()||dir.isSymbolicLink()||dir.uid!==process.getuid()||dir.mode&0o077)fail('IDENTITY_CONFLICT','Housekeeping directory must be private and owned');
  const fd=openSync(filename,constants.O_RDWR|constants.O_CREAT|constants.O_NOFOLLOW,0o600);closeSync(fd);
  const stat=lstatSync(filename);if(!stat.isFile()||stat.isSymbolicLink()||stat.uid!==process.getuid()||stat.mode&0o077||stat.nlink!==1)fail('IDENTITY_CONFLICT','Housekeeping ledger must be a private independent regular file');
  this.db=new DatabaseSync(filename);
  try{
   this.db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF;');
   let version=this.db.prepare('PRAGMA user_version').get().user_version;
   const objects=this.db.prepare("SELECT name,type,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all();
   if(version===0&&objects.length===0){
    this.db.exec('BEGIN IMMEDIATE');
    try{
     // Another initializer may have committed while BEGIN was waiting.
     const currentVersion=this.db.prepare('PRAGMA user_version').get().user_version,currentObjects=this.db.prepare("SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").all();
     if(currentVersion===0&&currentObjects.length===0){for(const sql of Object.values(tables))this.db.exec(sql);this.db.exec('PRAGMA user_version=2');for(const [key,value]of Object.entries({systemId,revision:'0',fence:'0'}))this.db.prepare('INSERT INTO metadata VALUES (?,?)').run(key,value);}
     this.db.exec('COMMIT');
    }
    catch(error){this.db.exec('ROLLBACK');throw error;}
    version=this.db.prepare('PRAGMA user_version').get().user_version;
   }
   if(version===1){
    this.db.exec('BEGIN IMMEDIATE');
    try{
     if(this.db.prepare('PRAGMA user_version').get().user_version===1){
      const old=this.db.prepare("SELECT name,type,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all();
      if(old.length!==Object.keys(tables).length-1||old.some(row=>row.type!=='table'||row.name==='preparations'||tables[row.name]!==row.sql))fail('UNSUPPORTED_VERSION','Unknown original coordination layout; preserve it without migration');
      if(this.meta('systemId')!==systemId)fail('IDENTITY_CONFLICT','Cannot migrate another system\'s coordination');
      if(canonical(this.db.prepare('SELECT key FROM metadata ORDER BY key').all().map(row=>row.key))!==canonical(['fence','revision','systemId']))fail('UNSUPPORTED_VERSION','Unknown original coordination metadata; preserve it without migration');
      this.revision();this.fence();
      this.db.exec(tables.preparations);this.db.exec('PRAGMA user_version=2');
     }
     this.db.exec('COMMIT');
    }catch(error){this.db.exec('ROLLBACK');throw error;}
    version=this.db.prepare('PRAGMA user_version').get().user_version;
   }
   if(version!==2)fail('UNSUPPORTED_VERSION','Unsupported housekeeping ledger version; preserve it for inspection');
   const actual=this.db.prepare("SELECT name,type,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all();
   if(actual.length!==Object.keys(tables).length||actual.some(row=>row.type!=='table'||tables[row.name]!==row.sql))fail('UNSUPPORTED_VERSION','Unsupported housekeeping ledger layout; preserve its state');
   const keys=this.db.prepare('SELECT key FROM metadata ORDER BY key').all().map(row=>row.key);
   if(canonical(keys)!==canonical(['fence','revision','systemId']))fail('UNSUPPORTED_VERSION','Unsupported housekeeping metadata; preserve its state');
   if(this.meta('systemId')!==systemId)fail('IDENTITY_CONFLICT','Housekeeping ledger belongs to another system');
   this.revision();this.fence();
   for(const row of this.db.prepare('SELECT id FROM preparations').all())this.readPreparation(row.id);
   this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA wal_autocheckpoint=64; PRAGMA journal_size_limit=1048576;');
  }catch(error){this.db.close();throw error;}
 }
 close(){this.db.close();}
 meta(key){return this.db.prepare('SELECT value FROM metadata WHERE key=?').get(key)?.value;}
 metadataCount(key){const raw=this.meta(key);if(typeof raw!=='string'||!/^(0|[1-9][0-9]*)$/.test(raw))fail('UNSUPPORTED_VERSION','Invalid housekeeping counter; preserve its state');return count(Number(raw),'Housekeeping '+key);}
 revision(){return this.metadataCount('revision');}
 fence(){return this.metadataCount('fence');}
 nextFence(){const next=counterNext(this.fence(),'Housekeeping fence');this.db.prepare("UPDATE metadata SET value=? WHERE key='fence'").run(String(next));return next;}
 change(method,input,fn){
  text(input.idempotencyKey,'Retry key');count(input.expectedRevision,'Expected revision');
  const fingerprint=digest({method,input});
  this.db.exec('BEGIN IMMEDIATE');
  try{
   const receipt=this.db.prepare('SELECT digest,value FROM receipts WHERE key=?').get(input.idempotencyKey);
   if(receipt){if(receipt.digest!==fingerprint)fail('IDEMPOTENCY_CONFLICT','Housekeeping retry key has different input');this.db.exec('COMMIT');return JSON.parse(receipt.value);}
   if(input.expectedRevision!==this.revision())fail('REVISION_CONFLICT','Housekeeping revision changed; inspect current state','refresh');
   const value=fn(),revision=counterNext(this.revision(),'Housekeeping revision'),result={revision,...value};
   this.db.prepare("UPDATE metadata SET value=? WHERE key='revision'").run(String(revision));
   this.db.prepare('INSERT INTO receipts VALUES (?,?,?,?)').run(revision,input.idempotencyKey,fingerprint,canonical(result));
   // Preserve acquisition acknowledgments until every returned handle settles.
   // Once collected, an old request meets a stale revision, never a new acquire.
   const held=new Set(this.db.prepare('SELECT id FROM holders UNION SELECT id FROM reservations').all().map(row=>row.id));
   const receipts=this.db.prepare('SELECT revision,value FROM receipts ORDER BY revision DESC').all();
   for(const [index,row]of receipts.entries())if(index>=this.bounds.maximumReceipts){
    const value=parseJson(row.value),handles=[value.lease?.id,value.reservation?.id,...(value.leases??[]).map(lease=>lease.id)].filter(Boolean);
    if(!handles.some(id=>held.has(id)))this.db.prepare('DELETE FROM receipts WHERE revision=?').run(row.revision);
   }
   if(!housekeepingCapacity(this.bounds.maximumBytes,this.charges()))fail('LIMIT_EXCEEDED','Housekeeping metadata budget is full; preserve active coordination and reconcile settled records');
   this.db.exec('COMMIT');return result;
  }catch(error){try{this.db.exec('ROLLBACK');}catch{}throw error;}
 }
 charges(){
  // Conservative logical charges, not SQLite allocation or a physical quota.
  return Object.keys(tables).map(table=>{
   const columns=this.db.prepare('PRAGMA table_info('+table+')').all().map(row=>row.name);
   const expression=columns.map(name=>'coalesce(length(CAST('+name+' AS BLOB)),0)').join('+');
   return this.db.prepare('SELECT coalesce(sum('+expression+'+192),0) AS bytes FROM '+table).get().bytes;
  });
 }
 group(id){const row=this.db.prepare('SELECT * FROM groups WHERE id=?').get(id);if(!row)fail('NOT_FOUND','Artifact group is not registered');return row;}
 define(input){
  text(input.group,'Group');text(input.basis,'Basis');
  return this.change('define',input,()=>{
   const old=this.db.prepare('SELECT * FROM groups WHERE id=?').get(input.group);
   if(old?.basis===input.basis)return {group:old};
   if(old&&(old.retiring||this.db.prepare('SELECT 1 FROM holders WHERE group_id=?').get(input.group)))fail('REVISION_CONFLICT','Artifact group is in use; preserve its bound generation');
   if(!old&&this.db.prepare('SELECT count(*) AS n FROM groups').get().n>=this.bounds.maximumGroups)fail('LIMIT_EXCEEDED','Housekeeping group capacity is full; reconcile settled groups');
   const fence=this.nextFence();this.db.prepare('INSERT INTO groups VALUES (?,?,?,NULL) ON CONFLICT(id) DO UPDATE SET basis=excluded.basis,fence=excluded.fence').run(input.group,input.basis,fence);
   return {group:this.group(input.group)};
  });
 }
 acquire(input){
  text(input.group,'Group');text(input.basis,'Basis');text(input.holder,'Holder');if(!['read','write'].includes(input.mode))fail('INVALID_ARGUMENT','Select read or write');
  return this.change('acquire',input,()=>{
   const group=this.group(input.group);if(group.basis!==input.basis)fail('REVISION_CONFLICT','Artifact group basis changed','refresh');
   const held=this.db.prepare('SELECT mode FROM holders WHERE group_id=?').all(input.group);
   if(!housekeepingAcquire({held:held.length>0,writer:held.some(row=>row.mode==='write'),retiring:group.retiring!==null,write:input.mode==='write'}))fail('CAPABILITY_UNAVAILABLE','Artifact group has a conflicting writer or pending retirement','refresh');
   if(this.db.prepare('SELECT count(*) AS n FROM holders').get().n>=this.bounds.maximumHolders)fail('LIMIT_EXCEEDED','Housekeeping holder capacity is full');
   const lease={id:randomUUID(),group:input.group,fence:group.fence,mode:input.mode,token:randomUUID(),holder:input.holder};
   this.db.prepare('INSERT INTO holders VALUES (?,?,?,?,?,?)').run(lease.id,lease.group,lease.fence,lease.mode,lease.token,lease.holder);return {lease};
  });
 }
 release(input){
  return this.change('release',input,()=>{
   const held=this.db.prepare('SELECT * FROM holders WHERE id=?').get(input.lease?.id);
   if(!held||held.token!==input.lease.token||held.fence!==input.lease.fence||held.group_id!==input.lease.group)fail('LEASE_STALE','The exact artifact reservation is unavailable; preserve current holders');
   this.db.prepare('DELETE FROM holders WHERE id=?').run(held.id);return {released:true};
  });
 }
 acquireObserved(input,observe){
  text(input.holder,'Holder');
  return this.change('acquire-observed',input,()=>{
   const selected=observe();if(!Array.isArray(selected)||!selected.length||selected.length>64||new Set(selected.map(row=>row.group)).size!==selected.length)fail('LIMIT_EXCEEDED','Select1–64 distinct artifact groups');
   if(this.db.prepare('SELECT count(*) AS n FROM holders').get().n+selected.length>this.bounds.maximumHolders)fail('LIMIT_EXCEEDED','Artifact reservation capacity is full');
   const leases=[];
   for(const item of selected){
    text(item.group,'Group');text(item.basis,'Basis');if(!['read','write'].includes(item.mode))fail('INVALID_ARGUMENT','Select read or write');
    let row=this.db.prepare('SELECT * FROM groups WHERE id=?').get(item.group);
    const holders=this.db.prepare('SELECT mode FROM holders WHERE group_id=?').all(item.group);
    if(row&&row.basis!==item.basis){if(row.retiring||holders.length)fail('REVISION_CONFLICT','Artifact changed while its prior generation is held','refresh');this.db.prepare('UPDATE groups SET basis=?,fence=? WHERE id=?').run(item.basis,this.nextFence(),item.group);row=this.group(item.group);}
    if(!row){if(this.db.prepare('SELECT count(*) AS n FROM groups').get().n>=this.bounds.maximumGroups)fail('LIMIT_EXCEEDED','Artifact group capacity requires settled collection');this.db.prepare('INSERT INTO groups VALUES (?,?,?,NULL)').run(item.group,item.basis,this.nextFence());row=this.group(item.group);}
    if(!housekeepingAcquire({held:holders.length>0,writer:holders.some(value=>value.mode==='write'),retiring:!!row.retiring,write:item.mode==='write'}))fail('CAPABILITY_UNAVAILABLE','Selected artifact has a conflicting writer or pending cutover','refresh');
    const lease={id:randomUUID(),group:item.group,fence:row.fence,mode:item.mode,token:randomUUID(),holder:input.holder};this.db.prepare('INSERT INTO holders VALUES (?,?,?,?,?,?)').run(lease.id,lease.group,lease.fence,lease.mode,lease.token,lease.holder);leases.push(lease);
   }
   return {leases};
  });
 }
 releaseObserved(input){
  if(!Array.isArray(input.leases)||!input.leases.length||input.leases.length>64||new Set(input.leases.map(lease=>lease.id)).size!==input.leases.length)fail('INVALID_ARGUMENT','Release1–64 distinct exact artifact reservations');
  return this.change('release-observed',input,()=>{
   for(const lease of input.leases){const row=this.db.prepare('SELECT * FROM holders WHERE id=?').get(lease.id);if(!row||row.token!==lease.token||row.fence!==lease.fence||row.group_id!==lease.group||row.mode!==lease.mode||row.holder!==lease.holder)fail('LEASE_STALE','One selected artifact reservation differs; none were released');}
   for(const lease of input.leases)this.db.prepare('DELETE FROM holders WHERE id=?').run(lease.id);
   // Cohort history lives in the immutable disposition/catalogue. Its released
   // rebuildable group has no lifetime slot, retry or expiry semantics of its own.
   const referenced=new Set(this.db.prepare('SELECT basis FROM operations').all().flatMap(row=>JSON.parse(row.basis).map(group=>group.group)));
   for(const lease of input.leases)if(lease.group.startsWith('cohort:')&&!referenced.has(lease.group)&&!this.db.prepare('SELECT 1 FROM holders WHERE group_id=?').get(lease.group))this.db.prepare('DELETE FROM groups WHERE id=? AND retiring IS NULL').run(lease.group);
   return {released:true};
  });
 }
 observeHandles(ids){
  if(!Array.isArray(ids)||ids.length<1||ids.length>64||new Set(ids).size!==ids.length)fail('INVALID_ARGUMENT','Observe1–64 distinct exact handle IDs');
  return ids.map(id=>{const row=this.db.prepare('SELECT * FROM holders WHERE id=?').get(id);return row?{id,state:'held',digest:digest({id:row.id,group:row.group_id,fence:row.fence,mode:row.mode,token:row.token,holder:row.holder})}:{id,state:'absent'};});
 }
 begin(input){
  text(input.operationDigest,'Operation');if(!Array.isArray(input.groups)||!input.groups.length||input.groups.length>64||new Set(input.groups.map(x=>x.group)).size!==input.groups.length)fail('INVALID_ARGUMENT','Select1–64 distinct artifact groups');
  return this.change('begin',input,()=>{
   if(this.db.prepare('SELECT 1 FROM operations WHERE id=?').get(input.operationDigest))fail('OUTCOME_UNKNOWN','Operation already has retained coordination; inspect it before retrying','reconcile');
   const groups=input.groups.map(selected=>{
    const group=this.group(selected.group);if(group.basis!==selected.basis||group.retiring)fail('REVISION_CONFLICT','Selected group basis or custody changed','refresh');
    return {group:group.id,basis:group.basis,fence:group.fence};
   });
   if(this.db.prepare('SELECT count(*) AS n FROM operations').get().n>=256)fail('LIMIT_EXCEEDED','Housekeeping operation capacity requires settled-record reconciliation');
   this.db.prepare('INSERT INTO operations VALUES (?,?,?,NULL)').run(input.operationDigest,'prepared',canonical(groups));
   for(const group of groups)this.db.prepare('UPDATE groups SET retiring=? WHERE id=?').run(input.operationDigest,group.group);
   return this.readOperation(input.operationDigest);
  });
 }
 readOperation(id){
  const op=this.db.prepare('SELECT * FROM operations WHERE id=?').get(id);if(!op)fail('NOT_FOUND','Housekeeping operation is unavailable');
  const groups=JSON.parse(op.basis),waiting=[];let unchanged=true;
  for(const selected of groups){
   const current=this.group(selected.group);if(current.basis!==selected.basis||current.fence!==selected.fence||current.retiring!==id)unchanged=false;
   waiting.push(...this.db.prepare('SELECT id,holder,mode FROM holders WHERE group_id=?').all(selected.group));
  }
  return {operationDigest:id,phase:op.phase,groups,waiting,ready:op.phase==='prepared'&&unchanged&&waiting.length===0,receipt:op.receipt};
 }
 enter(input){
  return this.change('enter',input,()=>{
   const observed=this.readOperation(input.operationDigest);if(!observed.ready)fail('CAPABILITY_UNAVAILABLE','Selected artifact readers or operation state still prevent cutover','reconcile');
   this.db.prepare("UPDATE operations SET phase='effects' WHERE id=?").run(input.operationDigest);return {operationDigest:input.operationDigest,phase:'effects'};
  });
 }
 cancel(input){
  return this.change('cancel',input,()=>{
   const op=this.readOperation(input.operationDigest);if(op.phase!=='prepared')fail('OUTCOME_UNKNOWN','An entered operation requires native outcome reconciliation','reconcile');
   this.db.prepare("UPDATE operations SET phase='cancelled' WHERE id=?").run(input.operationDigest);
   this.db.prepare('UPDATE groups SET retiring=NULL WHERE retiring=?').run(input.operationDigest);return {cancelled:true};
  });
 }
 /** Internal controller port: the caller separately verifies the actual native
  * receipt and publication. This is not a public mark-complete permission.
  */
 recordOutcome(input){
  text(input.receiptDigest,'Native receipt');if(!['complete','refused','unknown'].includes(input.outcome))fail('INVALID_ARGUMENT','Unknown native outcome');
  return this.change('outcome',input,()=>{
   const op=this.readOperation(input.operationDigest);if(!['effects','unknown'].includes(op.phase))fail('REVISION_CONFLICT','Operation did not enter native custody');
   this.db.prepare('UPDATE operations SET phase=?,receipt=? WHERE id=?').run(input.outcome,input.receiptDigest,input.operationDigest);
   if(input.outcome!=='unknown')this.db.prepare('UPDATE groups SET retiring=NULL WHERE retiring=?').run(input.operationDigest);
   return {operationDigest:input.operationDigest,phase:input.outcome};
  });
 }
 reserve(input,observation){
  const actual={...input,...observation};
  text(actual.volume,'Volume');text(input.holder,'Holder');count(input.bytes,'Reservation');count(actual.availableBytes,'Available bytes');count(input.recoveryBytes,'Recovery reserve');
  return this.change('reserve',input,()=>{
   const existing=this.db.prepare('SELECT bytes FROM reservations WHERE volume=?').all(actual.volume);
   if(existing.length>=this.bounds.maximumHolders)fail('LIMIT_EXCEEDED','Volume reservation capacity is full');
   if(!housekeepingCapacity(actual.availableBytes,[input.bytes,input.recoveryBytes,...existing.map(row=>row.bytes)]))fail('LIMIT_EXCEEDED','Available capacity cannot cover work, existing reservations and recovery');
   const reservation={id:randomUUID(),volume:actual.volume,bytes:input.bytes,token:randomUUID(),holder:input.holder};
   this.db.prepare('INSERT INTO reservations VALUES (?,?,?,?,?)').run(reservation.id,reservation.volume,reservation.bytes,reservation.token,reservation.holder);return {reservation,...(observation?{observation:{availableBytes:actual.availableBytes,volume:actual.volume}}:{})};
  });
 }
 releaseCapacity(input){
  return this.change('release-capacity',input,()=>{
   const row=this.db.prepare('SELECT token FROM reservations WHERE id=?').get(input.reservation?.id);
   if(!row||row.token!==input.reservation.token)fail('LEASE_STALE','Capacity reservation identity changed; inspect current work');
   this.db.prepare('DELETE FROM reservations WHERE id=?').run(input.reservation.id);return {released:true};
  });
 }
 /** Internal producer settlement. Live handles require their actual acquisition
  * receipt. Once all exact handles are absent, report that current observation,
  * not a reconstructed historical release acknowledgment.
  */
 settleAcquisition(input){
  const {acquisition,handles}=input;
  if(!acquisition||!['reserve','acquire-observed'].includes(acquisition.method)||!Array.isArray(handles)||!handles.length||handles.length>64||new Set(handles.map(row=>row.id)).size!==handles.length)fail('INVALID_ARGUMENT','Select one original acquisition and its exact handles');
  return this.change('settle-acquisition',input,()=>{
   const capacity=acquisition.method==='reserve',receipt=this.db.prepare('SELECT digest,value FROM receipts WHERE key=?').get(acquisition.input.idempotencyKey);
   if(receipt){
    if(receipt.digest!==digest(acquisition))fail('IDENTITY_CONFLICT','Original acquisition receipt differs from this producer');
    const value=parseJson(receipt.value),actual=capacity?[value.reservation]:value.leases;
    if(canonical(actual)!==canonical(handles))fail('IDENTITY_CONFLICT','Producer handles differ from the original acquisition');
   }
   const table=capacity?'reservations':'holders',live=handles.map(handle=>this.db.prepare('SELECT * FROM '+table+' WHERE id=?').get(handle.id));
   if(live.every(row=>!row))return {settled:true,observation:'exact-handles-absent'};
   if(!receipt||live.some(row=>!row))fail('OUTCOME_UNKNOWN','Live or partly absent handles lack an unchanged complete acquisition; preserve them','reconcile');
   for(const [index,row]of live.entries()){
    const handle=handles[index],actual=capacity?{id:row.id,volume:row.volume,bytes:row.bytes,token:row.token,holder:row.holder}:{id:row.id,group:row.group_id,fence:row.fence,mode:row.mode,token:row.token,holder:row.holder};
    if(canonical(actual)!==canonical(handle))fail('LEASE_STALE','Current handle differs from the admitted producer acquisition');
   }
   for(const handle of handles)this.db.prepare('DELETE FROM '+table+' WHERE id=?').run(handle.id);
   return {settled:true,observation:'admitted-handles-released'};
  });
 }
 /** Collect only explicitly observed settled coordination. Native receipts and
  * governed history remain outside this rebuildable ledger. No holder, unknown
  * outcome, reservation, or retry fence is expired by age or missing heartbeat.
  */
 collect(input){
  if(!Array.isArray(input.operations)||!Array.isArray(input.groups)||input.operations.length+input.groups.length<1||input.operations.length>64||input.groups.length>64||new Set(input.operations.map(row=>row.operationDigest)).size!==input.operations.length||new Set(input.groups.map(row=>row.group)).size!==input.groups.length)fail('INVALID_ARGUMENT','Select1–64 distinct settled operations and groups per class');
  return this.change('collect',input,()=>{
   for(const selected of input.operations){
    text(selected.operationDigest,'Operation');
    const row=this.db.prepare('SELECT * FROM operations WHERE id=?').get(selected.operationDigest);
    if(!row||!['complete','refused','cancelled'].includes(row.phase)||row.phase!==selected.phase||row.receipt!==(selected.receiptDigest??null))fail('OUTCOME_UNKNOWN','Only the exact observed settled operation can be collected; retain its recovery custody','reconcile');
    if(this.db.prepare('SELECT 1 FROM groups WHERE retiring=?').get(row.id))fail('OUTCOME_UNKNOWN','A settled operation still owns a retirement fence; preserve it','reconcile');
    this.db.prepare('DELETE FROM operations WHERE id=?').run(row.id);
   }
   const references=new Set(this.db.prepare('SELECT basis FROM operations').all().flatMap(row=>JSON.parse(row.basis).map(group=>group.group)));
   for(const selected of input.groups){
    text(selected.group,'Group');const row=this.group(selected.group);
    if(row.basis!==selected.basis||row.fence!==selected.fence)fail('REVISION_CONFLICT','Collection group generation changed; preserve current work','refresh');
    if(row.retiring||references.has(row.id)||this.db.prepare('SELECT 1 FROM holders WHERE group_id=?').get(row.id))fail('CAPABILITY_UNAVAILABLE','Group is held or referenced; release only through its actual operation');
    this.db.prepare('DELETE FROM groups WHERE id=?').run(row.id);
   }
   return {collectedOperations:input.operations.map(row=>row.operationDigest),collectedGroups:input.groups.map(row=>row.group)};
  });
 }
 /** Durable coalescing is only for no-effect preparation. Filesystem operations
  * remain in operations/groups and cannot be recovered through these methods.
  */
 notice(input){
  text(input.job,'Preparation job');text(input.signal,'Preparation signal');
  const selection=canonical(input.selection);if(Buffer.byteLength(selection)>32768)fail('LIMIT_EXCEEDED','Preparation selection exceeds32KiB');
  return this.change('notice',input,()=>{
   const row=this.db.prepare('SELECT * FROM preparations WHERE id=?').get(input.job);
   if(row)this.readPreparation(row.id);
   if(row?.selection===selection&&row.signal===input.signal)return {queued:false,phase:row.phase};
   if(!row&&this.db.prepare('SELECT count(*) AS n FROM preparations').get().n>=8)fail('LIMIT_EXCEEDED','Preparation backlog is full; preserve existing work and reconcile removed selections');
   const pending=counterNext(this.revision(),'Preparation signal order');
   if(row)this.db.prepare("UPDATE preparations SET selection=?,signal=?,pending=?,phase=CASE WHEN active IS NULL THEN 'queued' ELSE phase END WHERE id=?").run(selection,input.signal,pending,input.job);
   else this.db.prepare("INSERT INTO preparations VALUES (?,?,?,?,NULL,'queued',NULL,NULL)").run(input.job,selection,input.signal,pending);
   return {queued:true,phase:row?.active?'preparing':'queued'};
  });
 }
 claimPreparation(input){
  text(input.holder,'Preparation holder');
  if(!Array.isArray(input.allowedJobs)||input.allowedJobs.length>8||input.allowedJobs.some(id=>typeof id!=='string'))fail('INVALID_ARGUMENT','Select the currently configured preparation jobs');
  return this.change('claim-preparation',input,()=>{
   for(const row of this.db.prepare('SELECT id FROM preparations').all())this.readPreparation(row.id);
   if(this.db.prepare('SELECT 1 FROM preparations WHERE active IS NOT NULL').get())return {claim:null};
   const rows=this.db.prepare("SELECT * FROM preparations WHERE phase='queued' ORDER BY id").all().filter(row=>input.allowedJobs.includes(row.id)),states={};
   for(const row of rows)states[row.id]={state:'active',lastSeq:0,blockedActivity:-1,pending:[{order:row.pending}],activeExecutionIds:[]};
   const selected=scheduleChoose(rows.map(row=>[row.id,{value:{incidentId:row.id}}]),states,this.revision());
   if(!selected)return {claim:null};
   const row=rows.find(row=>row.id===selected[0]),claim={job:row.id,order:row.pending,selection:JSON.parse(row.selection),signal:row.signal,holder:input.holder,pid:process.pid,token:randomUUID()};
   this.db.prepare("UPDATE preparations SET active=?,phase='preparing' WHERE id=?").run(canonical(claim),row.id);return {claim};
  });
 }
 finishPreparation(input){
  if(!['held','prepared'].includes(input.state))fail('INVALID_ARGUMENT','Select a held or prepared no-effect outcome');
  if(!input.proposal||typeof input.proposal!=='object'||Array.isArray(input.proposal))fail('INVALID_ARGUMENT','Prepare a structured observation');
  const body=canonical(input.proposal);if(Buffer.byteLength(body)>65536)fail('LIMIT_EXCEEDED','Prepared proposal exceeds64KiB');
  return this.change('finish-preparation',input,()=>{
   const row=this.db.prepare('SELECT * FROM preparations WHERE id=?').get(input.claim?.job);
   if(row)this.readPreparation(row.id);
   if(!row?.active||canonical(input.claim)!==row.active)fail('LEASE_STALE','Exact preparation claim changed; inspect its retained work');
   const proposal={digest:digest(input.proposal),value:input.proposal};
   const previous=row.proposal&&JSON.parse(row.proposal).digest!==proposal.digest?row.proposal:row.previous;
   this.db.prepare('UPDATE preparations SET active=NULL,phase=?,proposal=?,previous=? WHERE id=?').run(row.pending===input.claim.order?input.state:'queued',canonical(proposal),previous,row.id);
   return {job:row.id,phase:row.pending===input.claim.order?input.state:'queued',proposalDigest:proposal.digest};
  });
 }
 recoverPreparation(input){
  return this.change('recover-preparation',input,()=>{
   const row=this.db.prepare('SELECT active FROM preparations WHERE id=?').get(input.job);
   if(row)this.readPreparation(input.job);
   if(!row?.active||row.active!==canonical(input.claim))fail('LEASE_STALE','Retained preparation claim differs');
   // A preparation has no filesystem effects or native mutation dispatch.
   // Recomputing it after observed process retirement cannot repeat an apply.
   try{process.kill(input.claim.pid,0);fail('CAPABILITY_UNAVAILABLE','Preparation owner is still live; let it settle naturally');}
   catch(error){if(error.code!=='ESRCH')throw error;}
   this.db.prepare("UPDATE preparations SET active=NULL,phase='queued' WHERE id=?").run(input.job);return {recovered:true};
  });
 }
 returnPreparation(input){
  return this.change('return-preparation',input,()=>{
   const row=this.db.prepare('SELECT active FROM preparations WHERE id=?').get(input.claim?.job);
   if(row)this.readPreparation(input.claim.job);
   if(!row?.active||row.active!==canonical(input.claim)||input.claim.pid!==process.pid)fail('LEASE_STALE','Only the exact current no-effect preparer may yield its claim');
   this.db.prepare("UPDATE preparations SET active=NULL,phase='queued' WHERE id=?").run(input.claim.job);return {returned:true};
  });
 }
 readPreparation(job,proposalDigest){
  const row=this.db.prepare('SELECT * FROM preparations WHERE id=?').get(job);if(!row)fail('NOT_FOUND','Preparation is not retained');
  if(!['queued','preparing','held','prepared'].includes(row.phase))fail('UNSUPPORTED_VERSION','Unknown preparation phase; preserve its coordination');
  if(!Number.isSafeInteger(row.pending)||row.pending<1||row.pending>this.revision()||!!row.active!==(row.phase==='preparing')||['held','prepared'].includes(row.phase)&&!row.proposal)fail('IDENTITY_CONFLICT','Preparation phase/order is inconsistent; preserve it');
  text(row.signal,'Retained signal');if(Buffer.byteLength(row.selection)>32768)fail('LIMIT_EXCEEDED','Retained preparation selection exceeds32KiB');
  const selection=parseJson(row.selection),claim=row.active?parseJson(row.active):null;
  if(claim&&(canonical(Object.keys(claim).sort())!==canonical(['holder','job','order','pid','selection','signal','token'])||claim.job!==row.id||!Number.isSafeInteger(claim.order)||claim.order<1||claim.order>row.pending||!Number.isInteger(claim.pid)||claim.pid<1||claim.pid>2147483647||!/^[-0-9a-f]{36}$/.test(claim.token)||typeof claim.holder!=='string'||typeof claim.signal!=='string'))fail('IDENTITY_CONFLICT','Retained preparation claim is unsupported');
  const decode=value=>{
   if(value===null)return null;if(Buffer.byteLength(value)>69632)fail('LIMIT_EXCEEDED','Retained proposal exceeds its bound');
   const parsed=parseJson(value);if(!parsed||canonical(Object.keys(parsed).sort())!==canonical(['digest','value'])||digest(parsed.value)!==parsed.digest)fail('IDENTITY_CONFLICT','Retained proposal body differs from its immutable digest');return parsed;
  };
  const proposal=decode(row.proposal),previous=decode(row.previous);
  if(proposalDigest){const found=[proposal,previous].filter(Boolean).find(value=>value.digest===proposalDigest);if(!found)fail('NOT_FOUND','Proposal is outside the two retained observations; obtain a current preparation');return found;}
  return {job,phase:row.phase,pending:row.pending,selection,signal:row.signal,claim,proposal,previous};
 }
 status(){return {revision:this.revision(),groups:this.db.prepare('SELECT * FROM groups ORDER BY id').all(),holders:this.db.prepare('SELECT id,group_id,fence,mode,holder FROM holders ORDER BY id').all(),reservations:this.db.prepare('SELECT id,volume,bytes,holder FROM reservations ORDER BY id').all(),operations:this.db.prepare('SELECT id,phase,receipt FROM operations ORDER BY id').all(),receiptCount:this.db.prepare('SELECT count(*) AS n FROM receipts').get().n,logicalBytes:this.charges().reduce((a,b)=>a+b,0),maximumBytes:this.bounds.maximumBytes,cooperativeOnly:true};}
}
