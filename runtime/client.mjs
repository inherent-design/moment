import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { isAbsolute, join } from 'node:path';
import { readCredential } from './credentials.mjs';
import { parseJson } from './wire.mjs';
import { canonical } from './json.mjs';
import { validateBoundary, catalogIdentity } from './bindings.mjs';
import { managedMethods } from './operations.mjs';

function unknown(original,transport) {
  const error=new Error('RPC outcome unknown; reconcile using the retained exact request before retrying');
  error.code='OUTCOME_UNKNOWN';error.request=original;if(transport)error.transport=transport;return error;
}

/** One authenticated RPC per socket; ambiguous failures preserve the original request. */
export function request(root,method,params,{ token,credentialFile=process.env.MOMENT_CREDENTIAL_FILE,timeoutMillis,id=randomUUID(),onReadGuard,waitSignal }={}) {
  if (token===undefined) token=readCredential(credentialFile ?? join(root,'runtime','owner.json')).token;
  // Snapshot before yielding: caller mutation must not change dispatched bytes or
  // the request retained for receipt reconciliation. Credentials are separate.
  let original,encoded;
  try {
    original=parseJson(canonical({ jsonrpc:'2.0',id,method,params }));
    encoded=JSON.stringify(method==='context.get' && onReadGuard?{...original,_meta:{'moment/readGuard':1}}:original);
    if (typeof id!=='string' || !id.length || Buffer.byteLength(id)>128 || Buffer.byteLength(encoded)>1048576) throw new Error('Request exceeds frame bound');
  } catch { const error=new Error('Invalid or oversized RPC input');error.code='INVALID_ARGUMENT';throw error; }
  return new Promise((resolve,reject)=>{
    // Only an optional event wait can be abandoned this way. Never treat
    // cancellation of a transport as cancellation of a dispatched effect.
    const path=join(root,'runtime','moment.sock');
    const socket=method==='events.read' && waitSignal?net.createConnection({path,signal:waitSignal}):net.createConnection(path);
    let buffer=Buffer.alloc(0),finished=false,connected=false;
    const fail=cause=>{ if (finished) return;finished=true;socket.destroy();reject(unknown(original,{connected,...(['ECONNREFUSED','ENOENT','ETIMEDOUT'].includes(cause?.code)?{code:cause.code}:{})})); };
    const timeout=timeoutMillis ?? (method==='host.produce'?86430000:method==='events.read' && Number.isInteger(params?.waitMillis)?Math.max(10000,Math.min(31000,params.waitMillis+1000)):10000);
    socket.setTimeout(timeout,()=>fail({code:'ETIMEDOUT'}));socket.on('error',fail);socket.on('end',()=>{ if (!finished) fail(); });
    socket.on('connect',()=>{connected=true;socket.write(`Authorization: Bearer ${token}\n${encoded}\n`);});
    socket.on('data',bytes=>{
      buffer=Buffer.concat([buffer,bytes]);if (buffer.length>2097152) { fail();return; }
      const end=buffer.indexOf(10);if (end<0) return;
      try {
        const reply=parseJson(new TextDecoder('utf-8',{ fatal:true }).decode(buffer.subarray(0,end)));
        if (reply?.jsonrpc!=='2.0' || reply.id!==id || Object.hasOwn(reply,'result')===Object.hasOwn(reply,'error')) { fail();return; }
        const validResult=reply.result?.ok===true && Object.hasOwn(reply.result,'value') || reply.result?.ok===false && typeof reply.result.error?.code==='string' && typeof reply.result.error?.message==='string' && ['same_request','refresh','reconcile','never'].includes(reply.result.error?.retry) && Object.hasOwn(reply.result.error,'details');
        // Only these protocol faults establish that dispatch was refused. Server
        // internal faults and malformed results can follow a durable commit.
        if (!validResult && ![-32601,-32602].includes(reply.error?.code) || reply.result?.error?.code==='INTERNAL') { fail();return; }
        if(reply.result) {
          try { validateBoundary(method,'envelope',{operation:method,catalog:catalogIdentity,result:reply.result}); } catch { fail();return; }
        }
        const name=reply._meta?.['moment/readGuard'];
        if(method==='context.get' && reply.result?.ok && typeof name==='string' && /^r-[0-9a-f]{32}$/.test(name))
          onReadGuard?.(name);
        finished=true;socket.destroy();resolve(reply);
      } catch { fail(); }
    });
  });
}

async function adapterCall(root,method,input,{token,credentialFile=process.env.MOMENT_CREDENTIAL_FILE,timeoutMillis,id}) {
  // Capture input and credential selection before the asynchronous import.
  // Local adapter operations can span multiple authenticated socket reads.
  let snapshot;
  try {
    const encoded=canonical(input);
    if(Buffer.byteLength(encoded)>1048576)throw new Error();
    snapshot=parseJson(encoded);
  } catch {
    return {ok:false,error:{code:'INVALID_ARGUMENT',message:'Invalid or oversized adapter input',retry:'never',details:null}};
  }
  if(method!=='bindings.discover') {
    if(typeof root!=='string'||!isAbsolute(root))
      return {ok:false,error:{code:'INVALID_ARGUMENT',message:'Select an absolute Moment home for this adapter call',retry:'never',details:null}};
    try {
      if(token===undefined)token=readCredential(credentialFile??join(root,'runtime','owner.json')).token;
      if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))throw new Error();
    } catch {
      return {ok:false,error:{code:'UNAUTHENTICATED',message:'Selected credential is unavailable',retry:'never',details:null}};
    }
  }
  const {callConnected}=await import('./managed.mjs');
  return callConnected(root,{token,timeoutMillis,id},method,snapshot);
}

/** Result client for native RPCs and local adapter operations. */
export function createClient(root,options={}) {
  return { async call(method,input) {
    if(managedMethods.includes(method))return adapterCall(root,method,input,options);
    try {
      const reply=await request(root,method,input,options);
      if (reply.result?.ok===true && Object.hasOwn(reply.result,'value')) return reply.result;
      if (reply.result?.ok===false && typeof reply.result.error?.code==='string' && typeof reply.result.error?.message==='string' && ['same_request','refresh','reconcile','never'].includes(reply.result.error?.retry) && Object.hasOwn(reply.result.error,'details')) return reply.result;
      const code=reply.error?.code===-32602 || reply.error?.code===-32601 ? 'INVALID_ARGUMENT' : 'INTERNAL';
      return { ok:false,error:{ code,message:reply.error?.message ?? 'Invalid RPC response',retry:'never',details:null } };
    } catch(error) {
      return { ok:false,error:{ code:error.code==='OUTCOME_UNKNOWN'?'OUTCOME_UNKNOWN':error.code==='INVALID_ARGUMENT'?'INVALID_ARGUMENT':'UNAUTHENTICATED',message:['OUTCOME_UNKNOWN','INVALID_ARGUMENT'].includes(error.code)?error.message:'Client credentials unavailable',retry:error.code==='OUTCOME_UNKNOWN'?'reconcile':'never',details:error.request ?? null } };
    }
  } };
}
