import {join} from 'node:path';
import {replacePrivate,readPrivateBytes} from './private-files.mjs';
import {canonical,digest,fail} from './json.mjs';
import {parseJson} from './wire.mjs';
import * as core from './semantic-core.mjs';

const filename=root=>join(root,'runtime/session-memory-enrollment.json');
const validSession=session=>session && typeof session==='object' && Object.keys(session).length===2 && ['runtimeId','sessionId'].every(key=>typeof session[key]==='string' && session[key].length>0 && Buffer.byteLength(session[key])<=256);
const validRevision=n=>Number.isSafeInteger(n)&&n>=1;
// 4,096 fixed-width session digests, safe integer revisions and the envelope.
const maximumBytes=524288;
const invalid=()=>fail('INVALID_ARGUMENT','Invalid session enrollment hint');

/** A hint only. The service rechecks the full session and revision at intake. */
function projection(systemId,subscriptions) {
  const enabled=subscriptions.filter(item=>item.enabled).map(({session,revision})=>({session,revision}));
  const plan=core.memoryProjection(enabled.length,0);
  if(plan==='MemoryHintFull')fail('LIMIT_EXCEEDED','Native enrollment exceeds the projection limit');
  const index=Object.create(null);
  for(const {session,revision} of enabled){
    if(!validSession(session)||!validRevision(revision))invalid();
    const key=digest(session);
    if(Object.hasOwn(index,key))fail('IDENTITY_CONFLICT','Duplicate session enrollment hint');
    index[key]=revision;
  }
  let text;
  if(plan==='MemoryHintDirect')text=canonical({formatVersion:1,systemId,enabled})+'\n';
  if(!text||core.memoryProjection(enabled.length,Buffer.byteLength(text))==='MemoryHintIndexed')
    text=canonical({formatVersion:2,systemId,enabled:index})+'\n';
  if(!core.resourceLessOrEqual(Buffer.byteLength(text),maximumBytes))fail('LIMIT_EXCEEDED','Native enrollment exceeds its byte limit');
  return text;
}

export function publishEnrollment(root,systemId,subscriptions) {
  replacePrivate(filename(root),projection(systemId,subscriptions));
}

/** Compare complete bytes only on an explicit owner request. No hook or service changes. */
export function inspectEnrollment(root,systemId,subscriptions) {
  try {
    const expected=projection(systemId,subscriptions);
    return readPrivateBytes(filename(root),maximumBytes).equals(Buffer.from(expected))?'current':'different';
  }catch(error){return error.code==='ENOENT'?'missing':'unavailable';}
}

export function enrollmentHint(root,systemId,session) {
  let bytes,value;
  try{bytes=readPrivateBytes(filename(root),maximumBytes);}
  catch(error){if(error.code==='ENOENT')return undefined;throw error;}
  try{value=parseJson(new TextDecoder('utf8',{fatal:true}).decode(bytes));}catch{invalid();}
  if(![1,2].includes(value?.formatVersion)||typeof value.systemId!=='string'||!core.sameText(value.systemId,systemId)||
    Object.keys(value).some(key=>!['formatVersion','systemId','enabled'].includes(key)))fail('UNSUPPORTED_VERSION','Session enrollment projection needs inspection');
  if(!validSession(session))invalid();
  const {enabled}=value;
  if(value.formatVersion===2){
    if(!enabled||typeof enabled!=='object'||Array.isArray(enabled)||core.memoryProjection(Object.keys(enabled).length,0)==='MemoryHintFull')invalid();
    for(const [key,revision] of Object.entries(enabled))if(!/^sha256:[0-9a-f]{64}$/.test(key)||!validRevision(revision))invalid();
    const revision=enabled[digest(session)];
    return revision===undefined?undefined:{session,revision};
  }
  if(!Array.isArray(enabled)||core.memoryProjection(enabled.length,bytes.length)!=='MemoryHintDirect')invalid();
  const seen=new Set();
  for(const item of enabled) {
    if(!validSession(item?.session)||Object.keys(item).some(key=>!['session','revision'].includes(key))||!validRevision(item.revision))invalid();
    const key=canonical(item.session);if(seen.has(key))fail('IDENTITY_CONFLICT','Duplicate session enrollment hint');seen.add(key);
  }
  return enabled.find(item=>core.sameValue(item.session,session));
}
