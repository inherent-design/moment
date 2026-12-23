import {setTimeout as delay} from 'node:timers/promises';
import {inspectHome} from './home.mjs';

const unavailable=(message,details)=>({ok:false,error:{code:'CAPABILITY_UNAVAILABLE',message,retry:'reconcile',details}});
const systemId=()=>inspectHome().registry?.systemId;
const identified=health=>health?.state==='ready'&&!!health.instanceId&&!!health.home;
function storeIdentity(read){
  try{return read();}catch{return undefined;}
}

// Acknowledgement belongs to one instance. Retirement and readiness are
// separate observations. Never act on a replacement or retry a lost reply.
export async function serviceAction(service,action,{waitMillis=10000,identity=systemId}={}) {
  if(action==='start'){
    const ready=await service.ensure();
    if(ready.ok&&!identified(ready.value))return unavailable('Startup did not confirm a ready instance. Inspect moment status.',ready.value);
    return ready.ok?{ok:true,value:{action,health:ready.value}}:ready;
  }
  if(action!=='stop'&&action!=='restart')throw new Error('Unknown service action');
  const before=await service.inspect();
  if(before.state==='stopped'){
    if(action==='restart')return unavailable('Moment is stopped. Use moment start to start it.',before);
    return {ok:true,value:{accepted:false,retired:true,health:before}};
  }
  if(!identified(before))return unavailable(before.state==='ready'?'The service identity is incomplete. No stop was requested.':before.reason,before);
  const prior=action==='restart'?storeIdentity(identity):undefined;
  if(action==='restart'&&!prior)return unavailable('The selected store could not be identified. No stop was requested.',before);
  const stopped=await service.stop(before.instanceId);
  if(!stopped.ok)return stopped;
  if(!stopped.value.accepted||stopped.value.instanceId!==before.instanceId)
    return unavailable('Stop acknowledgement did not identify the selected instance. Inspect it before retrying.',stopped.value);
  const until=performance.now()+waitMillis;
  let health,retired;
  do {
    health=await service.inspect();
    retired=health.home===before.home&&(health.state==='stopped'||(identified(health)&&health.instanceId!==before.instanceId));
    if(health.home!==before.home)break;
    if(retired||performance.now()>=until)break;
    await delay(50);
  }while(true);
  const stop={accepted:true,instanceId:before.instanceId,retired,health};
  if(action==='stop')return {ok:true,value:stop};
  if(health.state!=='stopped')return unavailable(retired
    ?'Another instance appeared. Restart left it untouched.'
    :'Stop was accepted. Retirement is unconfirmed. No start was attempted.',stop);
  const sameStore=health.home===before.home&&storeIdentity(identity)===prior;
  if(!sameStore)return unavailable('The store identity changed or could not be verified after stop. No start was attempted.',stop);
  const ready=await service.ensure();
  if(!ready.ok)return {ok:false,error:{...ready.error,message:'The previous instance stopped. '+ready.error.message,details:{stop,start:ready.error.details}}};
  if(!identified(ready.value)||ready.value.home!==before.home||ready.value.instanceId===before.instanceId||storeIdentity(identity)!==prior)
    return unavailable('A replacement could not be verified after stop.',{stop,start:ready.value});
  return {ok:true,value:{action,previousInstanceId:before.instanceId,health:ready.value}};
}
