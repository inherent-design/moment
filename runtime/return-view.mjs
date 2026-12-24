import {linkSync,mkdtempSync,readFileSync,rmSync,lstatSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {bytesDigest} from './json.mjs';
import {isWorkHead,inContinuation,workHeadGuidance} from './workspace-timeline.mjs';

// Indented Markdown keeps recorded text inert, even when it contains HTML or fences.
export function returnView(packet,snapshot=false){
 const {incident,attachment,controls=[],omittedRefs}=packet;
 const heads=controls.filter(h=>isWorkHead(h.value)&&inContinuation(h,incident));
 if(!attachment.projectId||heads.length!==1||omittedRefs.length)
  throw Error('Cannot isolate one complete work selection. Inspect moment show --json and the checkout association.');
 const [head]=heads,w=head.value;
 if(w.work.projectId&&w.work.projectId!==attachment.projectId)throw Error('The recorded project differs from this checkout. Verify workspace.attach.');
 const rows=[snapshot?'# Return snapshot':'# Recorded position',''];
 const line=(label,value)=>rows.push('    '+label+' '+String(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,' '));
 const identity=x=>x.ref.id+' r'+x.revision+' '+x.digest;
 line('System',attachment.systemId);
 line('Project',attachment.projectId);
 line('Context',attachment.contextId);
 line('Incident',identity(incident));
 line('Purpose',incident.value.purpose);
 line('State',incident.value.status);
 line('Head',identity(head));
 line('Selection',workHeadGuidance(head,incident));
 line('Summary',w.summary);
 line('Recorded next action',w.nextAction);
 line('Pending operations',w.pendingOperations.length);
 for(const op of w.pendingOperations)line('Check before retrying',op.id);
 line('Evidence links',w.required.length);
 line('Provisional items',w.provisional.length);
 if(snapshot){
  const ref=r=>[r.systemId,r.contextId,r.id].join('/');
  for(const constraint of incident.value.completionCriteria)line('Requires',constraint);
  for(const basis of w.basis)line('Basis',basis.key+' '+basis.revision);
  for(const f of w.findings)line('Finding ['+f.status+']',f.text);
  for(const p of w.provisional)line('Revisit',p.why+' — '+p.reviewCondition);
  for(const x of [...w.required,...w.findings.flatMap(f=>f.support),...w.provisional.flatMap(p=>p.support)])
   line(x.use+' ['+x.availability+']',ref(x.ref)+' — '+x.qualification);
  for(const r of w.history)line('History',ref(r));
 }
 for(const r of incident.value.continuation)line('Continuation',r.id);
 rows.push('','Check the checkout, current selection, evidence, and unresolved operations before acting. This view cannot establish source freshness or grant permission.','');
 const body=rows.join('\n'),digest=bytesDigest(body);
 const markdown=body+'<!-- '+digest+' -->\n';
 if(Buffer.byteLength(markdown)>8192)throw Error('The view exceeds 8192 bytes. Use moment show --json and inspect selected originals.');
 return {markdown,digest};
}

// Publish a complete version or leave an existing file untouched, even on a race.
export function savePosition(directory,view,expected){
 if(expected!==view.digest)throw Error('The selected position differs from the preview. Review --position again.');
 const name='moment-position-'+expected.slice(7)+'.md',path=join(directory,name);
 const stage=mkdtempSync(join(directory,'.moment-position-'));
 try{
  const file=join(stage,name);
  writeFileSync(file,view.markdown,{flag:'wx',mode:0o600,flush:true});
  try{linkSync(file,path);}
  catch(error){
   if(error.code!=='EEXIST')throw error;
   const info=lstatSync(path);
   if(!info.isFile()||info.size!==Buffer.byteLength(view.markdown)||!readFileSync(path).equals(Buffer.from(view.markdown)))
    throw Error('Position file differs from the preview. Preserve local edits and inspect '+name);
   return 'Already saved '+name;
  }
  return 'Saved '+name;
 }finally{rmSync(stage,{recursive:true,force:true});}
}
