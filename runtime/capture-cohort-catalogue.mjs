import {DatabaseSync} from 'node:sqlite';
import {openSync,closeSync,readSync,fstatSync,lstatSync,fsyncSync,chmodSync,constants} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {canonical,fail} from './json.mjs';
import {parseJson} from './wire.mjs';
import {validateSurface} from './bindings.mjs';
import {captureDirectory,capturePath} from './captures.mjs';
import {withCohortIndex} from './capture-cohorts.mjs';
import {managedMemberKey,managedCurrentPath} from './capture-managed-namespace.mjs';

const identity=value=>({dev:String(value.dev),ino:String(value.ino),size:Number(value.size),mtimeNs:String(value.mtimeNs),ctimeNs:String(value.ctimeNs)});
const same=(a,b)=>canonical(a)===canonical(b),verified=new Map();
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const summarySurface=value=>value.managedNamespace?'CaptureManagedCohortSummary':'CaptureCohortSummary';
function physicalKey(summary,key){
 if(!summary.managedNamespace)return key;
 const {path,origin}=summary.managedNamespace;
 if(!key.startsWith(path+'/')||key.slice(path.length+1).split('/').some(part=>!part||part==='.'||part==='..'))fail('IDENTITY_CONFLICT','Managed catalogue key is outside its original namespace');
 return join(origin.path,key.slice(path.length+1));
}
function location(root,target,id,{create=false}={}){
 if(!uuid.test(id))fail('IDENTITY_CONFLICT','Cohort catalogue identity is not a UUID');
 return capturePath(capturePath(captureDirectory(root,target,{create}),'cohorts',{create}),'catalogue-'+id+'.sqlite');
}
function hashFd(fd){
 const hash=createHash('sha256'),buffer=Buffer.alloc(1048576);let at=0,n;
 while((n=readSync(fd,buffer,0,buffer.length,at))){hash.update(buffer.subarray(0,n));at+=n;}
 return 'sha256:'+hash.digest('hex');
}
/** A cold index is verified once per unchanged immutable physical identity.
 * Pages and queries never decode all completed operations into a hot array.
 */
function withCohortCatalogue(root,target,description,read){
 if(description.path!==location(root,target,description.id))fail('IDENTITY_CONFLICT','Cohort catalogue is outside its same-target control directory');
 const fd=openSync(description.path,constants.O_RDONLY|constants.O_NOFOLLOW);let db;
 try{
  const stat=fstatSync(fd,{bigint:true});
  if(!same(identity(stat),description.identity)||!stat.isFile()||stat.uid!==BigInt(process.getuid())||stat.nlink!==1n||(stat.mode&0o222n)!==0n||stat.size>1073741824n)fail('IDENTITY_CONFLICT','Immutable cohort catalogue identity, ownership or bound differs');
  const key=canonical(description);
  if(!verified.has(key)){if(hashFd(fd)!==description.digest)fail('IDENTITY_CONFLICT','Cohort catalogue bytes differ');if(verified.size>=8)verified.delete(verified.keys().next().value);verified.set(key,true);}
  db=new DatabaseSync(description.path,{readOnly:true,allowExtension:false});db.exec('PRAGMA trusted_schema=OFF');
  const header=parseJson(db.prepare('SELECT value FROM info WHERE key=?').get('header')?.value??'null');
  if(!same(header,{formatVersion:1,id:description.id,target})||db.prepare('SELECT count(*) AS n FROM operations').get().n!==description.operations)fail('IDENTITY_CONFLICT','Cohort catalogue target, format or operation count differs');
  const result=read(db);if(result&&typeof result.then==='function')fail('INVALID_ARGUMENT','Catalogue projection must finish synchronously');
  if(!same(identity(fstatSync(fd,{bigint:true})),description.identity)||!same(identity(lstatSync(description.path,{bigint:true})),description.identity))fail('IDENTITY_CONFLICT','Cohort catalogue changed during read');
  return result;
 }finally{db?.close();closeSync(fd);}
}

export function readCatalogueOperation(root,target,manifest,selection={}){
 let row;
 if(manifest.cohortCatalogue)row=withCohortCatalogue(root,target,manifest.cohortCatalogue,db=>selection.operationId?
  db.prepare('SELECT body FROM operations WHERE id=?').get(selection.operationId):selection.snapshotId?
   db.prepare('SELECT body FROM operations WHERE snapshot=? ORDER BY sequence DESC LIMIT 1').get(selection.snapshotId):
   db.prepare('SELECT body FROM operations ORDER BY sequence DESC LIMIT 1').get());
 const result=row?parseJson(row.body):manifest.cohorts?.find(value=>selection.operationId?value.operationId===selection.operationId:selection.snapshotId?value.snapshotId===selection.snapshotId:true);
 if(result){validateSurface(manifest.formatVersion===5?'CaptureManagedCohortSummary':'CaptureCohortSummary',result);if(!same(result.snapshot.target,target))fail('IDENTITY_CONFLICT','Indexed operation names another target');}
 return result;
}

export function readCatalogueMember(root,target,manifest,path){
 if(!manifest.cohortCatalogue)return;
 return withCohortCatalogue(root,target,manifest.cohortCatalogue,db=>{
  const row=db.prepare('SELECT paths.position,operations.body FROM paths JOIN operations ON paths.operation=operations.id WHERE paths.path=?').get(path);
  if(!row)return;
  const summary=parseJson(row.body);validateSurface(manifest.formatVersion===5?'CaptureManagedCohortSummary':'CaptureCohortSummary',summary);return {summary,position:row.position};
 });
}

/** A completed exact retirement pins its independent source while its member
 * remains the current retired disposition. Inspect immutable indices once at
 * planning, then fence the original head; do not rescan the union per file.
 */
export function protectCohortSources(root,target,manifest,snapshot){
 if(!manifest?.cohortCatalogue)return;
 withCohortCatalogue(root,target,manifest.cohortCatalogue,current=>withCohortIndex(snapshot,selected=>{
  const pathAt=selected.prepare('SELECT id FROM members WHERE path=?'),physicalAt=selected.prepare('SELECT id FROM members WHERE dev=? AND ino=?'),mapping=current.prepare('SELECT operation,position FROM paths WHERE path=?');
  for(const entry of current.prepare('SELECT body FROM operations').iterate()){
   const summary=parseJson(entry.body);if(summary.operation!=='retire')continue;
   withCohortIndex(summary.snapshot,prior=>{
    for(const row of prior.prepare("SELECT position,path,body FROM members WHERE json_extract(body,'$.source.path') IS NOT NULL").iterate()){
     const mapped=mapping.get(managedMemberKey(summary,row.path));if(mapped?.operation!==summary.operationId||mapped.position!==row.position)continue;
     const member=parseJson(row.body),source=member.source;
     const sourcePath=manifest.formatVersion===5?managedCurrentPath(manifest,managedMemberKey(summary,source.path)):source.path;
     if(pathAt.get(sourcePath)||physicalAt.get(source.before.dev,source.before.ino))fail('FORBIDDEN','Selected cohort would retire the independent source of current exact member '+member.id+' from operation '+summary.operationId+'; materialize or explicitly settle that original obligation first');
    }
   });
  }
 }));
}

/** Check a saved publication against both immutable inputs, not an editable
 * journal's claim that older operations or recovery paths were copied. */
export function validateCatalogueSuccessor(root,target,before,after,summary){
 const description=after.cohortCatalogue;
 if(!description||description.id!==after.id)fail('IDENTITY_CONFLICT','Saved catalogue does not belong to its exact publication');
 return withCohortCatalogue(root,target,description,current=>{
  let oldOperations=0,oldPaths=0,replaced=false,newPaths=0;
  const existing=current.prepare('SELECT body FROM operations WHERE id=?'),mapped=current.prepare('SELECT operation,position FROM paths WHERE path=?');
  const checkOperation=row=>{oldOperations++;if(row.id===summary.operationId){replaced=true;return;}if(existing.get(row.id)?.body!==row.body)fail('IDENTITY_CONFLICT','Saved catalogue would discard or rewrite an earlier operation');};
  withCohortIndex(summary.snapshot,membership=>{
   const selected=summary.members?new Set(summary.members):undefined,memberAt=membership.prepare('SELECT id FROM members WHERE path=?');
   const checkPath=row=>{oldPaths++;const sameNamespace=!summary.managedNamespace||row.path.startsWith(summary.managedNamespace.path+'/'),member=sameNamespace?memberAt.get(physicalKey(summary,row.path)):undefined;if(member&&(!selected||selected.has(member.id)))return;if(!same(mapped.get(row.path),{operation:row.operation,position:row.position}))fail('IDENTITY_CONFLICT','Saved catalogue would change an unrelated current member disposition');};
   if(before?.cohortCatalogue)withCohortCatalogue(root,target,before.cohortCatalogue,prior=>{for(const row of prior.prepare('SELECT id,body FROM operations').iterate())checkOperation(row);for(const row of prior.prepare('SELECT path,operation,position FROM paths').iterate())checkPath(row);});
   else for(const value of before?.cohorts??[])checkOperation({id:value.operationId,body:canonical(value)});
   if(description.operations!==oldOperations+(replaced?0:1)||existing.get(summary.operationId)?.body!==canonical(summary))fail('IDENTITY_CONFLICT','Saved catalogue has missing, additional or changed operation identities');
   const query=summary.members?'SELECT path,position FROM members WHERE id IN ('+summary.members.map(()=>'?').join(',')+')':'SELECT path,position FROM members';
   const checkSelected=prior=>{const present=prior?.prepare('SELECT 1 FROM paths WHERE path=?');for(const row of membership.prepare(query).iterate(...(summary.members??[]))){const key=managedMemberKey(summary,row.path);if(!same(mapped.get(key),{operation:summary.operationId,position:row.position}))fail('IDENTITY_CONFLICT','Saved catalogue selection differs from its original immutable members');if(!present?.get(key))newPaths++;}};
   if(before?.cohortCatalogue)withCohortCatalogue(root,target,before.cohortCatalogue,checkSelected);else checkSelected();
   if(current.prepare('SELECT count(*) AS n FROM paths').get().n!==oldPaths+newPaths)fail('IDENTITY_CONFLICT','Saved catalogue adds or drops unselected member availability');
  });
  return true;
 });
}

/** Append/update one operation into a new immutable catalogue, retaining every
 * prior operation and its original membership. Existing files are never edited.
 */
export function appendCohortCatalogue(root,target,manifest,summary,id,{maximumBytes=1073741824}={}){
 validateSurface(summarySurface(summary),summary);
 if(manifest&&!!summary.managedNamespace!==(manifest.formatVersion===5))fail('IDENTITY_CONFLICT','A managed cohort cannot change the namespace representation of an existing disposition');
 const path=location(root,target,id,{create:true}),fd=openSync(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);closeSync(fd);
 const db=new DatabaseSync(path);let count=0;
 try{
  if(!Number.isSafeInteger(maximumBytes)||maximumBytes<65536||maximumBytes>1073741824)fail('LIMIT_EXCEEDED','Catalogue metadata allowance is outside its qualified bounds');
  db.exec('PRAGMA max_page_count='+Math.floor(maximumBytes/db.prepare('PRAGMA page_size').get().page_size)+'; PRAGMA cache_size=-2048');
  db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; CREATE TABLE info(key TEXT PRIMARY KEY,value TEXT NOT NULL); CREATE TABLE operations(id TEXT PRIMARY KEY,snapshot TEXT NOT NULL,sequence INTEGER UNIQUE NOT NULL,body TEXT NOT NULL); CREATE INDEX operation_snapshots ON operations(snapshot,sequence DESC); CREATE TABLE paths(path TEXT PRIMARY KEY,operation TEXT NOT NULL,position INTEGER NOT NULL); BEGIN IMMEDIATE');
  db.prepare('INSERT INTO info VALUES(?,?)').run('header',canonical({formatVersion:1,id,target}));
  const insert=db.prepare('INSERT INTO operations VALUES(?,?,?,?)');
  const copy=row=>{if(row.id===summary.operationId)return;const value=parseJson(row.body);if(value.state!=='complete')fail('REVISION_CONFLICT','An earlier indexed operation remains unsettled; reconcile its original operation');insert.run(row.id,row.snapshot,++count,row.body);};
  if(manifest?.cohortCatalogue)withCohortCatalogue(root,target,manifest.cohortCatalogue,prior=>{for(const row of prior.prepare('SELECT id,snapshot,body FROM operations ORDER BY sequence').iterate())copy(row);const save=db.prepare('INSERT INTO paths VALUES(?,?,?)');for(const row of prior.prepare('SELECT path,operation,position FROM paths WHERE operation<>?').iterate(summary.operationId))save.run(row.path,row.operation,row.position);});
  else for(const value of [...(manifest?.cohorts??[])].reverse())copy({id:value.operationId,snapshot:value.snapshotId,body:canonical(value)});
  insert.run(summary.operationId,summary.snapshotId,++count,canonical(summary));db.exec('COMMIT');
  db.exec('BEGIN IMMEDIATE');
  const put=db.prepare('INSERT OR REPLACE INTO paths VALUES(?,?,?)');
  withCohortIndex(summary.snapshot,membership=>{const query=summary.members?'SELECT path,position FROM members WHERE id IN ('+summary.members.map(()=>'?').join(',')+') ORDER BY position':'SELECT path,position FROM members ORDER BY position';let n=0;for(const row of membership.prepare(query).iterate(...(summary.members??[]))){put.run(managedMemberKey(summary,row.path),summary.operationId,row.position);n++;}if(summary.members&&n!==summary.members.length)fail('IDENTITY_CONFLICT','Catalogue selection differs from its original immutable member IDs');});
  db.exec('COMMIT');
  const bytes=db.prepare('PRAGMA page_count').get().page_count*db.prepare('PRAGMA page_size').get().page_size;
  if(bytes>maximumBytes)fail('LIMIT_EXCEEDED','Cohort catalogue capacity reached; all previous history remains retained');
 }finally{db.close();}
 chmodSync(path,0o400);const synced=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{fsyncSync(synced);return {id,path,digest:hashFd(synced),identity:identity(fstatSync(synced,{bigint:true})),operations:count};}
 finally{closeSync(synced);const parent=openSync(join(path,'..'),constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);try{fsyncSync(parent);}finally{closeSync(parent);}}
}
