import {argumentsFor,reportFault} from './commands.mjs';
import {readJsonInput} from './input.mjs';
import {inspectHome} from './home.mjs';
import {createManaged} from './managed.mjs';
import {matrixView,branchMatrix,recordedMatrix,retireTracking,restoreTracking} from './matrix.mjs';

export async function runMatrixCommand([action,...args]){
 if(action==='schema'){
  if(args.length)throw Error('Use moment matrix schema without arguments');
  const {default:schema}=await import('../contracts/matrix.schema.json',{with:{type:'json'}});
  console.log(JSON.stringify(schema,null,2));
  return true;
 }
 const draft=['branch','retire','restore'].includes(action),file=draft||action==='check';
 const detail=action==='branch'?'--claim':action==='retire'?'--reason':'--original';
 if(!file&&action!=='show')throw Error('Use moment matrix --help');
 const {options:o,positionals}=argumentsFor(args,file?(draft?['--file','--digest','--cell',detail]:['--file','--around']):['--context','--incident','--record','--digest','--around'],['--json']);
 const required=k=>{if(!o[k])throw Error('Missing '+k);return o[k];};
 const axes=Object.create(null);
 for(const item of positionals){
  const [k,v,...rest]=item.split('=');
  if(draft||!v||rest.length||Object.hasOwn(axes,k))throw Error('Use each axis=value once on check or show');
  axes[k]=v;
 }
 let snapshot;
 if(file)snapshot=await readJsonInput(required('--file'),{maximumBytes:65536});
 else{
  const contextId=required('--context'),incidentId=required('--incident'),id=required('--record'),expected=required('--digest');
  const systemId=inspectHome().registry?.systemId;
  if(!systemId)throw Error('Select an existing Moment home');
  const target={systemId,contextId,incidentId};
  const reply=await createManaged().call('workspace.read',{target,detailRefs:[{systemId,contextId,id}],includeMessages:false,maximumBytes:65536});
  if(!reply.ok){reportFault(reply,o['--json']);return true;}
  snapshot=recordedMatrix(reply.value,target,id,expected);
 }
 if(draft){
  const expected=required('--digest'),id=required('--cell'),value=required(detail);
  const next=action==='branch'?branchMatrix(snapshot,expected,id,value):
   action==='retire'?retireTracking(snapshot,expected,id,value):
   restoreTracking(snapshot,expected,id,await readJsonInput(value,{maximumBytes:65536}));
  console.log(JSON.stringify(next));
 }
 else{
  const view=matrixView(snapshot,{axes,around:o['--around']});
  if(o['--json'])console.log(JSON.stringify(view));
  else{
   console.log('Recorded claims · '+view.digest+' · '+view.cells.length+' of '+view.total+' selected');
   for(const c of view.cells)console.log([c.id,c.claim,c.phase,c.integration,c.complete?'complete':c.lane,c.reason,c.blockedBy.length?'requires '+c.blockedBy.join(', '):''].filter(Boolean).join(' · '));
   if(!view.cells.length)console.log('No recorded match. Coverage unknown.');
  }
 }
 return true;
}
