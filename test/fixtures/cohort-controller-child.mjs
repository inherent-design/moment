import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {Store} from '../../runtime/store.mjs';
import {Kernel} from '../../runtime/kernel.mjs';
import {HousekeepingLedger} from '../../runtime/housekeeping-ledger.mjs';
import {acquireHousekeeping,releaseHousekeeping} from '../../runtime/housekeeping-coordination.mjs';
import {nativeCohort} from '../../runtime/capture-cohorts.mjs';
import {DomainError} from '../../runtime/json.mjs';

// Test-owned stores, principal and processes only. No primary service or credentials.
const input=JSON.parse(readFileSync(0,'utf8')),store=new Store(join(input.root,'store.sqlite'),input.systemId),kernel=new Kernel(store,{ownerId:input.ownerId,cursorKey:'test-only-secret-key-at-least-32-bytes'}),ledger=new HousekeepingLedger(join(input.root,'runtime/housekeeping/coordination.sqlite'),input.systemId);
const domain=async(method,value)=>{
 if(method==='housekeeping.status')return {coordinationRevision:ledger.revision(),omittedFields:[],...(value.handleIds?{handles:ledger.observeHandles(value.handleIds)}:{})};
 if(method==='housekeeping.acquire')return acquireHousekeeping(input.root,input.systemId,ledger,value,domain);
 if(method==='housekeeping.release')return releaseHousekeeping(ledger,value);
 const result=kernel.call(method,value,input.ownerId);if(!result.ok)throw new DomainError(result.error.code,result.error.message,result.error.retry);return method==='system.describe'?{...result.value,principalId:input.ownerId}:result.value;
};
let url=new URL('../../runtime/capture-cohort-controller.mjs',import.meta.url).href;
if(input.fault==='after-publication'){
 const original=readFileSync(new URL(url),'utf8'),anchor='state.steps.complete.result=await publishCapture(root,structuredClone(state.steps.complete.request),domain,{lease:release.lease});save();';
 if(!original.includes(anchor))throw new Error('Owned controller fault boundary changed');
 const code=original.replace(anchor,anchor.replace('save();','process.exit(77);')).replace(/from '(\.\/[^']+)'/g,(_match,path)=>'from '+JSON.stringify(new URL(path,url).href));
 url='data:text/javascript;base64,'+Buffer.from(code).toString('base64');
}
const {applyCaptureCohort}=await import(url);
const backend=(request,options)=>nativeCohort(request,{...options,authorize:async message=>{if(input.fault==='during-native'&&message.phase==='purge')process.exit(77);return options.authorize(message);}});
try{console.log(JSON.stringify(await applyCaptureCohort(input.root,input.plan,domain,{backend})));}
finally{ledger.close();store.close();}
