import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempSync,rmSync,writeFileSync,readFileSync,symlinkSync,unlinkSync} from 'node:fs';
import {returnView,savePosition} from '../runtime/return-view.mjs';
import {workspaceTimeline} from '../runtime/workspace-timeline.mjs';

function fixture(){
 const scope={systemId:'s',contextId:'c'},ref={...scope,id:'h'};
 const incident={ref:{...scope,id:'i'},digest:'incident',revision:3,value:{purpose:'Review',status:'open',continuation:[ref],completionCriteria:['Keep the exception']}};
 const attachment={...scope,incidentId:'i',projectId:'p'};
 const head={ref,digest:'decision',revision:3,value:{summary:'Use current rule\n<script>',state:'open',work:attachment,nextAction:'Inspect failure',basis:[],findings:[{status:'historical',text:'Discarded',support:[]}],provisional:[],pendingOperations:[{...scope,id:'pending'}],history:[],required:[{ref,use:'support',availability:'unavailable',qualification:'Missing'}]}};
 return {incident,attachment,controls:[head],omittedRefs:[]};
}

test('resume prioritizes the selected head while explicit focus, original and cutoff survive',()=>{
 const {incident,controls:[head]}=fixture();
 const older={...head,ref:{...head.ref,id:'other'},revision:5};
 const first=selection=>workspaceTimeline({question:'resume',...selection},6,[older,head].map(item=>({field:'controls',item})),incident).entries[0]?.ref.id;
 assert.equal(first({}),'h');
 assert.equal(first({focusId:'other'}),'other');
 assert.equal(first({originalId:'other'}),'other');
 assert.equal(first({throughRevision:2}),undefined);
 incident.value.continuation.push(older.ref);
 assert.equal(first({}),'other');
});

test('snapshots expose contrary evidence and missing sources without silently truncating',()=>{
 const packet=fixture(),before=structuredClone(packet);
 const {markdown}=returnView(packet,true);
 for(const expected of ['historical','Discarded','Keep the exception','unavailable','pending'])assert.ok(markdown.includes(expected));
 assert.ok(!markdown.includes('\n<script>'));
 assert.deepEqual(packet,before);
 for(const mutate of [p=>p.omittedRefs.push({}),p=>p.controls.push(p.controls[0]),p=>p.controls.length=0,p=>p.incident.value.continuation=[],p=>p.attachment={...p.attachment,projectId:'other'},p=>p.controls[0].value.summary='界'.repeat(3000)]){
  const copy=fixture();mutate(copy);assert.throws(()=>returnView(copy,true));
 }
});

test('position survives a lost acknowledgement, refuses edited or linked files and stale previews',t=>{
 const dir=mkdtempSync(join(tmpdir(),'moment-position-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const packet=fixture(),view=returnView(packet);
 const name=savePosition(dir,view,view.digest).slice(6);
 assert.equal(savePosition(dir,view,view.digest),'Already saved '+name);
 const path=join(dir,name);
 assert.equal(readFileSync(path,'utf8'),view.markdown);
 packet.incident.revision++;
 assert.throws(()=>savePosition(dir,returnView(packet),view.digest),/differs/);
 writeFileSync(path,'human');
 assert.throws(()=>savePosition(dir,view,view.digest),/local edits/);
 assert.equal(readFileSync(path,'utf8'),'human');
 unlinkSync(path);
 writeFileSync(join(dir,'other'),view.markdown);
 symlinkSync('other',path);
 assert.throws(()=>savePosition(dir,view,view.digest),/local edits/);
});
