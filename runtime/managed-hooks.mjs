import {fileURLToPath} from 'node:url';
import {isAbsolute} from 'node:path';
import {digest,fail} from './json.mjs';
import {readPrivateJson} from './private-files.mjs';

export function readManagedHostConfig(path){
 let value;
 try{value=readPrivateJson(path,65536);}catch(error){if(error.code==='ENOENT')return;throw error;}
 if(value?.formatVersion!==1||Object.keys(value).some(k=>!['formatVersion','hostId','contextId','runtimeId','contractDigest','codexHome','enabled','policyDigest'].includes(k))||
    typeof value.enabled!=='boolean'||typeof value.codexHome!=='string'||typeof value.contextId!=='string'||!value.contextId)
  fail('UNSUPPORTED_VERSION','Managed host configuration is unsupported. Preserve its original bytes.');
 return value;
}

export const managedHookEvents=Object.freeze(['SessionStart','UserPromptSubmit','SessionEnd','SubagentStart','SubagentStop','PreToolUse','PostToolUse','Stop','Interrupt']);
export const managedHookContractDigest=digest({formatVersion:1,maximumHookSeconds:10,terminalHookSeconds:3,events:managedHookEvents,childIdentity:'host/parent/native-agent',input:'new attributable hook input; no raw tool body',terminal:'qualified actual native operation receipts only'});
const quote=value=>"'"+String(value).replaceAll("'","'\\''")+"'";

/** Configuration proves neither trust, loading nor an actual captured event. */
export function managedHookDefinitions(momentRoot){
 if(typeof momentRoot!=='string'||!isAbsolute(momentRoot)||/[\0\r\n]/.test(momentRoot))fail('INVALID_ARGUMENT','Select an absolute Moment root for native hooks');
 const command='MOMENT_HOME='+quote(momentRoot)+' '+[process.execPath,fileURLToPath(new URL('./managed-hook.mjs',import.meta.url))].map(quote).join(' ');
 return {description:'Moment managed continuity. Native events establish observed coverage; work and effect admission remain separate.',hooks:Object.fromEntries(managedHookEvents.map(event=>[event,[{hooks:[{type:'command',command,timeout:['SessionEnd','Interrupt'].includes(event)?3:10,statusMessage:'Moment: update managed continuity',...(!['SessionEnd','SubagentStop','Stop','Interrupt'].includes(event)?{additionalContextLimit:5000}:{})}]}]]))};
}
