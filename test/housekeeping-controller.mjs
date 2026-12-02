import {join} from 'node:path';
import {Store} from '../runtime/store.mjs';
import {Kernel} from '../runtime/kernel.mjs';
import {HousekeepingRuntime} from '../runtime/housekeeping-runtime.mjs';
import {HousekeepingEffects} from '../runtime/housekeeping-effects.mjs';
import {nativeCapture} from '../runtime/capture-maintenance.mjs';
import {DomainError} from '../runtime/json.mjs';

// Test-owned controller process. Only the parent test supplies its isolated
// store/principal; no host credentials, daemon or effect hook is installed.
process.once('message',async({root,systemId,ownerId,input})=>{
 const store=new Store(join(root,'store.sqlite'),systemId),kernel=new Kernel(store,{ownerId,cursorKey:'test-only-secret-key-at-least-32-bytes'});
 const domain=async(method,args)=>{const result=kernel.call(method,args,ownerId);if(!result.ok)throw new DomainError(result.error.code,result.error.message,result.error.retry);return method==='system.describe'?{...result.value,principalId:ownerId}:result.value;};
 const preparation=new HousekeepingRuntime(root,systemId,domain,{watchFiles:false});
 const backend=(operation,args,options)=>nativeCapture(operation,args,{...options,onSpawn:child=>{options.onSpawn?.(child);process.send({event:'native-spawn',operation,pid:child.pid});},...(operation==='lifecycle-one'?{authorize:async message=>{await options.authorize(message);if(message.phase==='quarantined'){process.send({event:'quarantined',index:args.index});await new Promise(()=>{});}}}:{})});
 try{const result=await new HousekeepingEffects(root,preparation,domain,{backend}).execute(input);process.send({event:'result',result});}
 catch(error){process.send({event:'error',code:error.code,message:error.message});process.exitCode=1;}
 finally{await preparation.close();store.close();process.disconnect();}
});
