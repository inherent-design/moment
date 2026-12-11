import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {isolatedCodex} from '../runtime/codex.mjs';
import {managedHookDefinitions,managedHookEvents,managedHookContractDigest} from '../runtime/managed-hooks.mjs';

const root=mkdtempSync(join(tmpdir(),'moment-managed-hook-probe-'));let native;
try{
 const definition=managedHookDefinitions(root);native=await isolatedCodex({hooksDefinition:definition});
 const account=await native.account();assert.equal(account.authenticated,false);assert.equal(account.persistedAuth,false);
 const packet=await native.hooks();assert.equal(packet.data.length,1);const entry=packet.data[0];
 assert.deepEqual(entry.errors,[]);assert.deepEqual(entry.warnings,[]);assert.equal(entry.hooks.length,managedHookEvents.length,JSON.stringify({errors:entry.errors,warnings:entry.warnings,count:entry.hooks.length}));
 console.log(JSON.stringify({nativeHookConfiguration:{version:native.version,warnings:entry.warnings,hooks:entry.hooks.map(hook=>({event:hook.eventName,timeoutSec:hook.timeoutSec,statusMessage:hook.statusMessage,additionalContextLimit:hook.additionalContextLimit}))}}));
 const expected=new Set(managedHookEvents.map(name=>name[0].toLowerCase()+name.slice(1)));
 for(const hook of entry.hooks){assert.ok(expected.delete(hook.eventName));assert.equal(hook.handlerType,'command');assert.equal(hook.enabled,true);assert.equal(hook.timeoutSec,['sessionEnd','interrupt'].includes(hook.eventName)?3:10);assert.equal(hook.additionalContextLimit,['sessionEnd','subagentStop','stop','interrupt'].includes(hook.eventName)?null:5000);assert.ok(hook.command.includes(root));}
 assert.equal(expected.size,0);
 console.log(JSON.stringify({version:native.version,contractDigest:managedHookContractDigest,configuredEvents:entry.hooks.map(hook=>hook.eventName),trust:entry.hooks.map(hook=>({event:hook.eventName,trustStatus:hook.trustStatus})),consumedConfiguration:true,observedEvent:false,inferenceInvoked:false,inheritedAccount:false,primaryDaemonContacted:false}));
}finally{await native?.close();rmSync(root,{recursive:true,force:true});}
