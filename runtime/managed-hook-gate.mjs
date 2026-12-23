import {lstatSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {fail} from './json.mjs';

// This file has no schema or contents. SQLite supplies its OS-managed
// exclusive writer reservation, including coordination within one process.
// A dead callback cannot strand it. Never unlink or rotate this identity.
export const gateName='.admission.sqlite';

export function intakeStat(path){
 try{return lstatSync(path);}catch(error){if(error.code!=='ENOENT')throw error;}
}

export function legacyWriter(path){
 const marker=intakeStat(join(path,'.writer'));if(!marker)return false;
 if(!marker.isDirectory()||marker.isSymbolicLink()||marker.uid!==process.getuid()||marker.mode&0o077)fail('IDENTITY_CONFLICT','Native hook intake writer is not a private owned directory');
 return true;
}

export function gateIdentity(file,expected){
 const s=intakeStat(file);
 if(!s?.isFile()||s.uid!==process.getuid()||s.mode&0o077||s.nlink!==1||s.size!==0||
    (expected&&(expected.dev!==s.dev||expected.ino!==s.ino)))
  fail('IDENTITY_CONFLICT','Native hook admission requires its unchanged private, empty reservation file');
 return s;
}

export function tryIntakeWriter(path){
 if(legacyWriter(path))return;
 const file=join(path,gateName);
 // Never let SQLite recover or follow an unrelated journal.
 if(['-journal','-wal','-shm'].some(suffix=>intakeStat(file+suffix)))fail('IDENTITY_CONFLICT','Unexpected native hook reservation sidecar. Preserve it for inspection');
 if(!intakeStat(file)){
  try{writeFileSync(file,'',{flag:'wx',mode:0o600});}catch(error){if(error.code!=='EEXIST')throw error;}
 }
 const held=gateIdentity(file);
 const db=new DatabaseSync(file,{timeout:0,defensive:true});
 try{
  db.exec('PRAGMA journal_mode=MEMORY; BEGIN IMMEDIATE');
  gateIdentity(file,held);
  if(legacyWriter(path)){db.close();return;}
  return ()=>{try{gateIdentity(file,held);}finally{db.close();}};
 }catch(error){db.close();if(error.errcode===5)return;throw error;}
}
