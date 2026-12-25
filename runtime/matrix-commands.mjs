import {argumentsFor,reportFault} from './commands.mjs';
import {readJsonInput} from './input.mjs';
import {inspectHome} from './home.mjs';
import {createManaged} from './managed.mjs';
import {matrixView,branchMatrix,recordedMatrix} from './matrix.mjs';

export async function runMatrixCommand([action,...args]){
 const file=action==='check'||action==='branch',branch=action==='branch';
 if(!file&&action!=='show')throw Error('Use moment matrix --help');
 const {options:o,positionals}=argumentsFor(args,file?(branch?['--file','--digest','--cell','--claim']:['--file','--around']):['--context','--incident','--record','--digest','--around'],['--json']);
 const required=k=>{if(!o[k])throw Error('Missing '+k);return o[k];};
 const axes=Object.create(null);
 for(const item of positionals){
  const [k,v,...rest]=item.split('=');
  if(branch||!v||rest.length||Object.hasOwn(axes,k))throw Error('Use each axis=value once on check or show');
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
 if(branch)console.log(JSON.stringify(branchMatrix(snapshot,required('--digest'),required('--cell'),required('--claim'))));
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
