import {lstatSync} from 'node:fs';
import {fail} from './json.mjs';

const active=new Set();let timer;
function arm(){
 clearTimeout(timer);const selected=[...active].filter(signal=>signal.nextDelay()!==null);if(!selected.length)return;
 timer=setTimeout(()=>{for(const signal of selected)try{signal.poll();}catch(error){signal.lastError={code:error.code??'IO_ERROR',message:error.message};}arm();},Math.min(...selected.map(signal=>signal.nextDelay()),2147483647));timer.unref();
}

/** Filesystem notifications are advisory. Reconcile only declared metadata
 * paths on one shared advisory timer; never enumerate or read payloads. */
export class MetadataSignals {
 constructor({now=()=>Date.now(),intervalMillis=1000,automatic=false}={}){
  if(!Number.isSafeInteger(intervalMillis)||intervalMillis<100||intervalMillis>86400000)fail('INVALID_ARGUMENT','Select a finite metadata reconciliation interval');
  this.now=now;this.intervalMillis=intervalMillis;this.entries=new Map();this.next=this.now()+intervalMillis;this.reads=0;this.automatic=automatic;if(automatic)active.add(this);
 }
 stamp(path){
  this.reads++;try{const s=lstatSync(path,{bigint:true});return [s.dev,s.ino,s.mode,s.uid,s.size,s.mtimeNs,s.ctimeNs].map(String).join(':');}catch(error){return 'unavailable:'+error.code;}
 }
 select(entries,{refresh=false}={}){
  if(entries.length>512)fail('LIMIT_EXCEEDED','Select at most 512 metadata notification paths');
  const next=new Map();for(const {path,notify} of entries){
   if(typeof path!=='string'||!path.startsWith('/')||typeof notify!=='function')fail('INVALID_ARGUMENT','Metadata notifications require explicit paths and handlers');
   const row=next.get(path)??{stamp:refresh?this.stamp(path):this.entries.get(path)?.stamp??this.stamp(path),notify:new Set()};row.notify.add(notify);next.set(path,row);
  }
  this.entries=next;if(this.automatic)arm();
 }
 poll(force=false){
  if(this.closed||!force&&this.now()<this.next)return;
  this.next=this.now()+this.intervalMillis;const pending=new Set();
  for(const [path,row] of this.entries){const stamp=this.stamp(path);if(stamp!==row.stamp){row.stamp=stamp;for(const notify of row.notify)pending.add(notify);}}
  for(const notify of pending)notify();
 }
 nextDelay(){return this.closed||!this.entries.size?null:Math.max(0,this.next-this.now());}
 close(){this.closed=true;this.entries.clear();active.delete(this);if(this.automatic)arm();}
}
