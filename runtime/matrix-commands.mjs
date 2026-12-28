import {argumentsFor,reportFault} from './commands.mjs';
import {readJsonInput} from './input.mjs';
import {inspectHome} from './home.mjs';
import {createManaged} from './managed.mjs';
import {matrixView,branchMatrix,recordedMatrix,retireTracking,restoreTracking} from './matrix.mjs';
import {matrixReview,reviewText} from './matrix-review.mjs';

export async function runMatrixCommand([action,...args]){
 if(action==='schema'){
  if(args.length===1&&args[0]==='review'){
   console.log(JSON.stringify((await import('./view-schemas.mjs')).reviewSchema,null,2));
   return true;
  }
  if(args.length)throw Error('Use moment matrix schema [review]');
  const {default:schema}=await import('../contracts/matrix.schema.json',{with:{type:'json'}});
  console.log(JSON.stringify(schema,null,2));
  return true;
 }
 const draft=['branch','retire','restore'].includes(action),file=draft||action==='check'||action==='review';
 const detail=action==='branch'?'--claim':action==='retire'?'--reason':'--original';
 if(!file&&action!=='show')throw Error('Use moment matrix --help');
 const values=draft?['--file','--digest','--cell',detail]:action==='review'?['--file','--around','--against']:['--file','--around'];
 const {options:o,positionals}=argumentsFor(args,file?values:['--context','--incident','--record','--digest','--around'],['--json']);
 const required=k=>{if(!o[k])throw Error('Missing '+k);return o[k];};
 const axes=Object.create(null);
 for(const item of positionals){
  const [k,v,...rest]=item.split('=');
  if(draft||!v||rest.length||Object.hasOwn(axes,k))throw Error('Use each axis=value once on check, review or show');
  axes[k]=v;
 }
 if(o['--file']==='-'&&o['--against']==='-')throw Error('Use standard input for only one snapshot.');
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
 if(action==='review'){
  const against=o['--against']?await readJsonInput(o['--against'],{maximumBytes:65536}):undefined;
  const result=matrixReview(snapshot,{against,axes,around:o['--around']});
  console.log(o['--json']?JSON.stringify(result):reviewText(result));
 }
 else if(draft){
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
