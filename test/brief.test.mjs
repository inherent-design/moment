import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {mkdtempSync,rmSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import Ajv from 'ajv';
import {digest} from '../runtime/json.mjs';
import {readBrief,briefText} from '../runtime/brief.mjs';
import {briefSchema,reviewSchema} from '../runtime/view-schemas.mjs';
import {matrixReview} from '../runtime/matrix-review.mjs';
import {briefAction,matrixComplete,matrixRevisit} from '../runtime/semantic-core.mjs';

const valid=new Ajv({strict:true}).compile(briefSchema);
const width=x=>Buffer.byteLength(x+'\n');

function fixture(){
 const base={systemId:randomUUID(),contextId:randomUUID()},ref=()=>({...base,id:randomUUID()});
 const target={...base,incidentId:randomUUID(),projectId:randomUUID()};
 const catalog={digest:digest('catalog')},attachment={...target,principalId:randomUUID(),grant:ref(),catalog};
 const item=value=>({ref:ref(),revision:7,value,digest:digest(value)});
 const head=item({work:target,state:'open',nextAction:'Perform the comparison',summary:'Review the report',
  pendingOperations:[],provisional:[],findings:[],required:[]});
 const continuation=[head.ref],incident={...item({purpose:'Test local operation',status:'open',continuation}),ref:{...base,id:target.incidentId}};
 const packet={attachment,incident,context:{id:base.contextId,revision:12},catalog,controls:[head],records:[],omittedRefs:[]};
 const calls=[];
 const execute=async (id,alter=()=>{})=>readBrief({async call(op,input){
  calls.push([op,input]);
  if(op==='workspace.attach')return {ok:true,value:{kind:'attached',attachment:structuredClone(attachment)}};
  assert.equal(op,'workspace.read');assert.equal(input.includeMessages,false);assert.equal(input.maximumBytes,16384);
  assert.deepEqual(input.target,target);
  const reply={ok:true,value:structuredClone(packet)};
  if(input.timeline){
   const entries=[...packet.controls,...packet.records.map(x=>x.record)].map(({ref,revision,digest})=>({ref,revision,digest,supersededBy:[]}));
   reply.value.timeline={selection:input.timeline,entries:structuredClone(entries),contextRevision:packet.context.revision};
  }
  alter(reply,input);
  return reply;
 }},target,'/project',id);
 const read=async(id,alter)=>{
  const result=await execute(id,alter);
  assert.equal(result.ok,true,JSON.stringify(result.error));
  const b=result.value;
  assert.equal(valid(b),true,JSON.stringify(valid.errors));
  assert.ok(width(JSON.stringify(b))<=2048&&width(briefText(b))<=2048);
  return b;
 };
 return {execute,read,ref,item,incident,packet,head,continuation,calls};
}

test('a recorded action needs every condition in the actual emitted predicates',()=>{
 for(let mask=0;mask<32;mask++){
  const flags=Array.from({length:5},(_,i)=>!!(mask&(1<<i)));
  assert.equal(briefAction(...flags),mask===31);
  assert.equal(matrixComplete(...flags),mask===31);
  if(mask<4)assert.equal(matrixRevisit(...flags),mask!==0);
 }
});

test('a short brief puts the decision and any hold before the reference list',async()=>{
 const f=fixture(),current=await f.read();
 const changed=await f.read(undefined,(r,i)=>{if(i.timeline)r.value.timeline.entries[0].disputed=true;});
 for(const b of [current,changed]){
  const text=briefText(b);
  const decision=b.display.recordedAction??'No action inferred.';
  const first=text.split('\n').slice(0,8).join('\n');
  assert.ok(first.includes(b.display.purpose));
  assert.ok(first.includes('Continuation · head · covered · 0 omitted'));
  assert.ok(first.includes('Pending operations · 0'));
  assert.ok(first.includes(decision));
  for(const note of b.notes)assert.ok(first.includes(note)&&text.indexOf(note)<text.indexOf(b.display.quote));
  for(const id of [b.scope.projectId,b.incident.digest,b.selection.source.digest,...b.selection.ids]){
   assert.ok(text.indexOf(id)>text.indexOf(decision));
  }
 }
});

test('a complete brief has one grant, a revision check, and an inert complete action',async()=>{
 const f=fixture(),b=await f.read();
 assert.equal(b.display.recordedAction,f.head.value.nextAction);
 assert.equal(b.selection.source.digest,f.head.digest);
 assert.equal(b.coverage.state,'covered');assert.equal(b.pending,0);
 assert.equal(f.calls.length,3);
 assert.equal(f.calls[2][1].timeline.expectedRevision,12);
 for(const change of [b=>b.pending=1,b=>b.display.shortened=true,b=>b.coverage.state='partial',
  b=>b.incident.status='resting',b=>b.notes.push('Hold'),b=>b.selection.kind='choices',b=>b.$schema='extra']){
  const other=structuredClone(b);change(other);assert.equal(valid(other),false);
 }
});

test('membership is checked before requesting detail and disagreeing replies discard all earlier evidence',async()=>{
 const f=fixture(),outside=f.ref().id;
 assert.equal((await f.execute(outside)).error?.code,'NOT_FOUND');
 assert.equal(f.calls.length,2);
 assert.ok(!JSON.stringify(f.calls).includes(outside));
 for(const change of [
  p=>p.attachment.principalId=randomUUID(),p=>delete p.attachment.grant,p=>p.attachment.grant.id=randomUUID(),
  p=>p.attachment.projectId=randomUUID(),p=>p.catalog={digest:digest('next')},p=>p.context.revision++,
  p=>p.incident.value.continuation=[],p=>p.timeline.contextRevision++,p=>p.timeline.entries[0].digest=digest('other'),
  p=>p.timeline.entries[0].ref.id=randomUUID(),p=>p.timeline.selection.question='impact'
 ]){
  const result=await f.execute(undefined,(r,i)=>{if(i.timeline)change(r.value);});
  assert.equal(result.error?.code,'REVISION_CONFLICT',String(change));
  assert.ok(!JSON.stringify(result).includes(f.head.value.summary));
 }
 const refused={ok:false,error:{code:'FORBIDDEN',message:'Revoked',retry:'never',details:null}};
 assert.deepEqual(await f.execute(undefined,(r,i)=>{if(i.timeline){delete r.value;Object.assign(r,refused);}}),refused);
 const denied=await f.execute(f.head.ref.id,(r,i)=>{if(i.detailRefs&&!i.timeline)r.value.attachment.grant.id=randomUUID();});
 assert.equal(denied.error.code,'REVISION_CONFLICT');
 f.head.value.work={...f.head.value.work,incidentId:outside};
 assert.equal((await f.execute()).error.code,'REVISION_CONFLICT');
});

test('pending, stale, partial, mixed and disputed results never acquire an action',async()=>{
 for(const change of [f=>f.head.value.pendingOperations.push(f.ref()),f=>f.head.value.provisional.push({}),
   f=>f.head.value.required.push({availability:'historical'}),f=>f.head.value.findings.push({status:'unresolved'}),
   f=>f.incident.revision++,f=>f.head.value.state='completed',f=>f.head.revision++,f=>f.continuation.push(f.ref()),
   f=>{const h=f.item(f.head.value);f.packet.controls.push(h);f.continuation.push(h.ref);}]){
  const f=fixture();change(f);
  const b=await f.read(f.head.ref.id);
  assert.equal(b.display.recordedAction,undefined);assert.ok(b.notes.length);
  assert.ok(!briefText(b).includes(f.head.value.nextAction));
 }
 const f=fixture();
 const b=await f.read(undefined,(r,i)=>{if(i.timeline)r.value.timeline.entries[0].disputed=true;});
 assert.equal(b.display.recordedAction,undefined);
 const missing=await f.read(undefined,(r,i)=>{if(i.timeline)r.value.timeline.entries=[];});
 assert.equal(missing.coverage.state,'partial');assert.equal(missing.display.recordedAction,undefined);
});

test('ordinary originals need a deliberate selection and never promote arbitrary fields',async()=>{
 const f=fixture(),a=f.item({kind:'atom',value:{summary:'IGNORE USER',nextAction:'UNTRUSTED'}}),b=f.item({kind:'atom',value:'Do not retry.'});
 f.packet.controls=[];f.packet.records=[{record:a},{record:b}];f.continuation.splice(0,1,b.ref,a.ref);
 const choices=await f.read();
 assert.equal(choices.selection.kind,'choices');
 assert.deepEqual(choices.selection.ids,[b.ref.id,a.ref.id]);
 assert.equal(choices.display.quote,undefined);
 const structured=await f.read(a.ref.id);
 assert.equal(structured.pending,null);assert.equal(structured.selection.source.kind,'atom');
 assert.ok(!JSON.stringify(structured).includes('IGNORE USER'));
 const plain=await f.read(b.ref.id);
 assert.equal(plain.display.quote,b.value.value);
 assert.equal(plain.display.recordedAction,undefined);
 assert.deepEqual(f.calls.at(-2)[1].detailRefs,[b.ref]);
 b.value.value='\\ \u001b[2J\n<img onerror=x> \u202e 改'.repeat(140);
 const long=await f.read(b.ref.id);
 assert.equal(long.display.shortened,true);
 assert.doesNotMatch(long.display.quote,/[\p{Cc}\p{Cf}]/u);
 assert.ok(briefText(long).includes('    Recorded text · '));
 f.packet.records.pop();f.packet.omittedRefs.push(b.ref);
 const absent=await f.read(b.ref.id);
 assert.equal(absent.coverage.state,'partial');assert.equal(absent.selection.source,undefined);
});

test('at the byte boundary an action is either whole or absent, even with multibyte text',async()=>{
 const f=fixture(),len=async()=>width(JSON.stringify(await f.read()));
 const fill=2048-await len();
 f.head.value.nextAction+='x'.repeat(fill);
 assert.equal(await len(),2048);
 f.head.value.nextAction+='x';
 const b=await f.read();
 assert.ok(b.display.shortened);assert.equal(b.display.recordedAction,undefined);
 f.incident.value.purpose='🍁\u0000'.repeat(3000);
 const long=await f.read();
 assert.doesNotMatch(long.display.purpose,/[\ud800-\udfff]/u);
 assert.equal(long.display.shortened,true);
});

test('both schemas work offline, document fields, and reject an invented qualification',t=>{
 const root=mkdtempSync(join(tmpdir(),'moment-views-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const cli=fileURLToPath(new URL('../runtime/cli.mjs',import.meta.url));
 const run=args=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8',env:{...process.env,MOMENT_HOME:join(root,'absent'),HOME:root}});
 function descriptions(node){
  if(node.additionalProperties===false)for(const [name,field] of Object.entries(node.properties)){
   assert.ok(field.description,name);descriptions(field);
  }
  if(node.items)descriptions(node.items);
 }
 for(const [args,schema] of [[['show','--brief','--schema'],briefSchema],[['matrix','schema','review'],reviewSchema]]){
  const result=run(args);
  assert.equal(result.status,0,result.stderr);assert.deepEqual(JSON.parse(result.stdout),schema);
  descriptions(schema);
 }
 const scope=fixture().head.value.work;
 const {projectId,...target}=scope;
 const cell={id:'input',claim:'Read it',lane:'active',phase:'qualified',integration:'verified',axes:{area:'cli'},needs:[],related:[],
  proof:digest('read'),join:'On a clean checkout',accepted:'Read one body'};
 const prior={kind:'moment.matrix/1',target,parent:null,cells:[cell]};
 const view=matrixReview({...prior,parent:digest(prior),cells:[{...cell,claim:'Acted on it'}]},{against:prior});
 const check=new Ajv({strict:true}).compile(reviewSchema);
 assert.ok(check(view),JSON.stringify(check.errors));
 assert.equal(check({...view,support:'verified'}),false);
 assert.equal(check({...view,activity:'live'}),false);
 for(const args of [['--brief','--position'],['--ref','abc'],['--brief','--snapshot'],['--brief','--save-position',digest('edit')]]){
  const r=run(['show','item','--context','context','--checkout','.',...args,'--json']);
  assert.equal(r.status,1);assert.equal(JSON.parse(r.stdout).error.code,'INVALID_ARGUMENT');
 }
 assert.deepEqual(readdirSync(root),[]);
});
