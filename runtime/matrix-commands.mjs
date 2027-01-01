import {argumentsFor,reportFault,inert} from './commands.mjs';
import {readJsonInput} from './input.mjs';
import {inspectHome} from './home.mjs';
import {createManaged} from './managed.mjs';
import {matrixView,branchMatrix,recordedMatrix,retireTracking,restoreTracking} from './matrix.mjs';
import {matrixReview,reviewText} from './matrix-review.mjs';
import {changeIntake} from './change-intake.mjs';

export async function runMatrixCommand([action,...args]){
 if(action==='challenge'){
  const {options:o,positionals}=argumentsFor(args,['--file'],['--json']);
  if(positionals.length||!o['--file'])throw Error('Use moment matrix challenge --file REQUEST [--json].');
  const input=await readJsonInput(o['--file'],{maximumBytes:65536});
  const reply=await createManaged().call('matrix.challenge',input);
  if(!reply.ok){reportFault(reply,o['--json']);return true;}
  const r=reply.value;
  if(o['--json'])console.log(JSON.stringify(r));
  else{
   console.log('Advisory · '+r.state+' · '+r.receiver+' · '+r.cell+' · '+r.artifact);
   console.log('Candidate '+r.candidate.id+' · receiving receipt '+r.witness.pin.id+' · '+r.witness.outcome);
   console.log('Observed · '+inert(r.witness.measured)+' · '+inert(r.witness.limits));
   if(r.observation)console.log('Earlier receipt '+r.observation.pin.id+' · '+r.observation.outcome);
   for(const key of ['undeclared','differences','missing','recheckPath'])if(r[key]?.length)console.log(key+' · '+r[key].join(', '));
   console.log('Check · '+inert(r.check));
   if(r.counterexample)console.log('Control · '+inert(r.counterexample));
   for(const duty of r.holds)console.log('Retain · '+inert(duty));
   console.log(r.limits);
  }
  return true;
 }
 if(action==='assess'){
  const fields=['--context','--incident','--at','--candidate','--receiver'];
  const {options:o,positionals}=argumentsFor(args,[...fields,'--cell','--file'],['--json']);
  if(positionals.length||(o['--file']?[...fields,'--cell'].some(k=>o[k]):fields.some(k=>!o[k])))
   throw Error('Use moment matrix assess --file REQUEST or --context ID --incident ID --at DIGEST --candidate ID --receiver NAME [--cell ID].');
  const managed=createManaged();
  let input;
  if(o['--file'])input=await readJsonInput(o['--file'],{maximumBytes:65536});
  else{
   const systemId=inspectHome().registry?.systemId;
   if(!systemId)throw Error('Select an existing Moment home');
   const target={systemId,contextId:o['--context'],incidentId:o['--incident']},select={expected:o['--at']};
   const packet=await managed.call('workspace.read',{target,select});
   if(!packet.ok){reportFault(packet,o['--json']);return true;}
   const point=packet.value.returnPoint;
   const candidate=point?.state==='recorded'&&point.point.sources.find(p=>p.id===o['--candidate']);
   if(!candidate){
    reportFault({ok:false,error:{code:'NOT_FOUND',message:'Choose a candidate from the current decision with show --select.',details:null,retry:'refresh'}},o['--json']);
    return true;
   }
   input={target,select,candidate,receiver:o['--receiver'],...(o['--cell']?{cell:o['--cell']}:{})};
  }
  const reply=await managed.call('matrix.assess',input);
  if(!reply.ok){reportFault(reply,o['--json']);return true;}
  const result=reply.value;
  if(o['--json'])console.log(JSON.stringify(result));
  else{
   console.log('Receiver '+result.receiver+' · '+result.artifact+' · context r'+result.selection.contextRevision);
   for(const row of result.rows){
    console.log(inert(row.cell+' · '+row.claim+' · recorded '+row.recordedPhase+' · '+row.applicability+' · readiness '+row.readiness));
    const receipt=row.observation;
    if(receipt)console.log(inert('  Earlier '+receipt.outcome+' · '+receipt.measured+' · '+receipt.limits+' · '+receipt.pin.id));
    if(row.differences.length)console.log('  Changed · '+row.differences.join(', '));
    if(row.missing.length)console.log('  Gaps · '+row.missing.join(', '));
    if(row.recheckPath)console.log('  Review · '+row.recheckPath.join(' → '));
    if(row.review)console.log(inert('  Expect · '+row.review.expected+' · challenge · '+row.review.counterexample+' · '+row.review.limits));
    for(const r of row.runtimes)console.log('  '+r.name+' · '+r.reported+(r.observedAt?' at '+r.observedAt:''));
    console.log(inert('  Check · '+row.check));
   }
   if(result.omitted.length)console.log('Omitted · '+result.omitted.join(', ')+'. Request one cell with the same selection.');
   if(result.unexamined.length)console.log('Unexamined · '+result.unexamined.join(', '));
   console.log('Acceptance unassessed. '+result.limits);
  }
  return true;
 }
 if(action==='project'){
  const {options:o,positionals}=argumentsFor(args,['--file','--assessment'],['--v1']);
  if(positionals.length||!o['--file']||o['--file']==='-'&&o['--assessment']==='-')
   throw Error('Use moment matrix project --file SNAPSHOT [--assessment VALUE] [--v1] with one standard input at most.');
  const {projectMatrix}=await import('./matrix-projection.mjs');
  const original=await readJsonInput(o['--file'],{maximumBytes:65536});
  const assessment=o['--assessment']?await readJsonInput(o['--assessment'],{maximumBytes:131072}):undefined;
  const view=projectMatrix(original,assessment);
  if(o['--v1']&&view.outsideV1.length)console.error('Only the unchanged v1 snapshot follows. Keep the assessment for '+view.outsideV1.join(', ')+'.');
  console.log(JSON.stringify(o['--v1']?original:view));
  return true;
 }
 if(action==='intake'){
  const {options:o,positionals}=argumentsFor(args,['--system','--context','--incident','--claim']);
  if(positionals.length||Object.keys(o).length!==4)
   throw Error('Use moment matrix intake --system ID --context ID --incident ID --claim TEXT');
  const target={systemId:o['--system'],contextId:o['--context'],incidentId:o['--incident']};
  console.log(JSON.stringify(changeIntake(target,o['--claim']),null,2));
  return true;
 }
 if(action==='schema'){
  if(args.length===1&&args[0]==='review'){
   console.log(JSON.stringify((await import('./view-schemas.mjs')).reviewSchema,null,2));
   return true;
  }
  if(args.length===1){
   const {recordSchema,projectionSchema}=await import('./evidence-records.mjs');
   console.log(JSON.stringify(args[0]==='projection'?projectionSchema():recordSchema(args[0]),null,2));
   return true;
  }
  if(args.length)throw Error('Use moment matrix schema [review|projection|return|candidate|observation|exercise|activity]');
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
