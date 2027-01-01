import {lstatSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

// This same function ships in the standalone upgrade script. The empty file
// has a stable identity. Only the current SQLite writer holds a reservation.
// The operator takes it while the old service is stopped. It neither stops
// an existing provider nor grants permission to invoke a new one.
export function nativeStartupReservation(root,{create=false,expected}={}){
  const directory=join(root,'runtime'),path=join(directory,'.native-startup.sqlite');
  const unsafe=()=>{throw Error('Native startup reservation changed or is unsafe. Keep the file and inspect the upgrade.');};
  const stat=file=>lstatSync(file,{throwIfNoEntry:false,bigint:true});
  const check=identity=>{
    const file=stat(path),parent=stat(directory);
    if(!parent?.isDirectory()||parent.uid!==BigInt(process.getuid())||(parent.mode&0o022n)||
       !file?.isFile()||file.uid!==parent.uid||(file.mode&0o077n)||file.nlink!==1n||file.size!==0n||
       (identity&&(file.dev!==identity.dev||file.ino!==identity.ino))||
       ['-journal','-wal','-shm'].some(suffix=>stat(path+suffix)))unsafe();
    return file;
  };
  if(!stat(path)){
    if(expected)unsafe();
    if(!create)return;
    const parent=stat(directory);
    if(!parent?.isDirectory()||parent.uid!==BigInt(process.getuid())||(parent.mode&0o022n))unsafe();
    writeFileSync(path,'',{flag:'wx',mode:0o600});
  }
  const identity=check(expected),db=new DatabaseSync(path,{timeout:0,defensive:true});
  try{
    db.exec('PRAGMA journal_mode=MEMORY; BEGIN IMMEDIATE');
    check(identity);
    return {identity,release(){try{check(identity);}finally{db.close();}}};
  }catch(error){
    db.close();
    if(error.errcode!==5)throw error;
    check(identity);
    return {identity};
  }
}
