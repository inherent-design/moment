import {mkdtempSync,mkdirSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {openHome} from '../runtime/home.mjs';

const selected=process.argv.slice(2),script=selected[0]==='--script';
if(script&&!selected[1])throw Error('Use test.mjs [test files], or test.mjs --script <Node script> [arguments]');
const root=fileURLToPath(new URL('../',import.meta.url));
async function execute(){
 const scratch=mkdtempSync(join(tmpdir(),'moment-tests-')),suiteHome=join(scratch,'home');
mkdirSync(suiteHome,{mode:0o700});
// Keep the suite's primary alias valid while individual fixture stores come and
// go. Tests and subprocesses must never establish an alias in the owner's home.
openHome({home:suiteHome,override:join(scratch,'primary')});
const env=Object.fromEntries(Object.entries({PATH:process.env.PATH,HOME:suiteHome,CODEX_HOME:join(scratch,'codex'),USER:process.env.USER,LOGNAME:process.env.LOGNAME,TMPDIR:process.env.TMPDIR,LANG:process.env.LANG,LC_ALL:process.env.LC_ALL}).filter(([,v])=>v!==undefined));
const files=script?[]:selected.length?selected:readdirSync(join(root,'test')).filter(f=>f.endsWith('.test.mjs')).sort().map(f=>join('test',f));
// Each file can own daemons, native adapters and SQLite stores. Bound the
// number of concurrent files instead of scaling those resources to every CPU.
const child=spawn(process.execPath,script?selected.slice(1):['--test','--test-concurrency=2',...files],{cwd:root,env,stdio:'inherit'});
let interrupted=false;
const forward=signal=>{interrupted=true;child.kill(signal);};
const int=()=>forward('SIGINT'),term=()=>forward('SIGTERM');process.once('SIGINT',int);process.once('SIGTERM',term);
try {
 const {code,signal}=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>resolve({code,signal}));});
 if(interrupted||signal||code!==0){console.error('Failed or interrupted verification; owned recovery retained at '+scratch);process.exitCode=code||1;}
 else {rmSync(scratch,{recursive:true,force:true});process.exitCode=code??1;}
 return {code,signal,interrupted};
}catch(error){console.error('Test runner failed; owned recovery retained at '+scratch);throw error;}
finally{process.removeListener('SIGINT',int);process.removeListener('SIGTERM',term);}

}

const directory=process.env.MOMENT_TEST_WINDOW;
if(directory===undefined&&process.env.MOMENT_TEST_ATTEMPT===undefined)await execute();
else{
 const {observeCheck,checkoutGeneration}=await import('../verification/producer-window.mjs');
 const {digest}=await import('../runtime/json.mjs');
 const id=process.env.MOMENT_TEST_ATTEMPT;
 if(!directory||!id)throw Error('Choose a private test window and a unique MOMENT_TEST_ATTEMPT UUID.');
 const argv=[process.execPath,'scripts/test.mjs',...selected];
 const result=await observeCheck(directory,{id,project:'moment',profile:'native-command',checkout:root,
  generation:checkoutGeneration(root),argv,task:script?'verification':'tests'},async()=>{
  const {code,signal,interrupted}=await execute();
  return {exit:code,retired:true,verdict:interrupted||signal?'unknown':code===0?'pass':'fail',
   receipt:digest({id,code,signal,interrupted}),outputs:[]};
 });
 console.error('Moment test observation '+id+' · '+result.state);
 if(result.state!=='reported')process.exitCode=process.exitCode||1;
}
