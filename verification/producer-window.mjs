// Opt-in local qualification adapter. The calling project owns command
// selection, resource admission, the workload oracle and child supervision.
import {execFileSync} from 'node:child_process';
import {realpathSync,statSync} from 'node:fs';
import {digest} from '../runtime/json.mjs';
import {observeProducer} from '../runtime/producer-intake.mjs';

const profiles=new Map([
 ['moment','native-command'],['empack','native-command'],['reform','native-command'],
 ['cooking-the-book','gradle-java'],['skyweave-compat','native-command'],
 ['create-skyweave','native-command'],['cfgate','native-command'],
 ['inherent-design','node-web'],['rules','formal-model'],
]);

export function checkoutGeneration(path){
 const cwd=realpathSync(path),git=(...args)=>execFileSync('git',args,{cwd,encoding:'utf8',maxBuffer:65536}).trim();
 if(realpathSync(git('rev-parse','--show-toplevel'))!==cwd||git('status','--porcelain','--untracked-files=normal'))throw Error('Use a clean pinned checkout root.');
 const {dev,ino}=statSync(cwd,{bigint:true});
 return digest([cwd,String(dev),String(ino),git('rev-parse','HEAD')]);
}

export function observeCheck(directory,selection,execute){
 const {id,project,profile,checkout,generation,argv,predecessor=null,mode='observed'}=selection;
 const input={id,project,profile,generation,mode,predecessor,observer:'project-check',
  invocation:digest(argv),stream:digest([project,generation,profile,selection.task])};
 return observeProducer(directory,input,()=>{
  let matched=false;
  try{matched=checkoutGeneration(checkout)===generation;}catch{/* Record refusal even when the checkout disappeared. */}
  return {outcome:matched&&profiles.get(project)===profile&&['direct','observed'].includes(mode)?mode:'refused',run:null,request:null};
 },async()=>{
  const terminal=await execute();
  let stable=false;
  try{stable=checkoutGeneration(checkout)===generation;}catch{/* Missing after execution means unresolved attribution. */}
  return stable?terminal:{...terminal,verdict:'unknown'};
 });
}
