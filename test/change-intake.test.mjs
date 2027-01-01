import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import Ajv from 'ajv';
import Ajv2020 from 'ajv/dist/2020.js';
import matrixSchema from '../contracts/matrix.schema.json' with {type:'json'};
import {matrixView,branchMatrix} from '../runtime/matrix.mjs';
import {bindingMap} from '../runtime/bindings.mjs';
import {digest} from '../runtime/json.mjs';

const cli=fileURLToPath(new URL('../runtime/cli.mjs',import.meta.url));
function run(args,error) {
 const home=join(tmpdir(),randomUUID());
 const result=spawnSync(process.execPath,[cli,...args],{encoding:'utf8',timeout:15000,
  env:{...process.env,MOMENT_HOME:home,MOMENT_CREDENTIAL_FILE:join(home,'absent')}});
 assert.equal(existsSync(home),false);
 assert.equal(result.status,error?1:0,result.stderr||result.stdout.slice(0,300));
 if(error){
  assert.equal(result.stdout,'');
  assert.match(result.stderr,error);
 }else{
  assert.equal(result.stderr,'');
  return JSON.parse(result.stdout);
 }
}

test('a fresh intake binds one scoped promise and cannot inherit completed work',()=>{
 const args=['matrix','intake','--system',randomUUID(),'--context',randomUUID()];
 const one=randomUUID(),two=randomUUID();
 const create=(id,claim)=>run([...args,'--incident',id,'--claim',claim]);
 const first=create(one,'A reader can find an earlier decision.');
 const validate=new Ajv({strict:true}).compile(matrixSchema);
 assert.ok(validate(first));
 assert.deepEqual(first.target,{systemId:args[3],contextId:args[5],incidentId:one});
 assert.equal(first.cells.find(c=>c.id==='promise').claim,'A reader can find an earlier decision.');
 const start=matrixView(first);
 assert.equal(start.total,first.cells.length);
 for(const id of ['sources','schemas','mcp','guidance','hooks','recipient','consistency','field']){
  assert.ok(start.cells.some(c=>c.id===id),id);
 }
 for(const c of first.cells)Object.assign(c,{phase:'qualified',proof:digest('old'),accepted:'Old receipt',integration:'verified',join:'Earlier release'});
 const accepted=matrixView(first);
 assert.ok(accepted.cells.every(c=>c.complete),'intake has no hard cycle');
 const revision=branchMatrix(first,accepted.digest,'implementation','New candidate.');
 assert.ok(revision.cells.find(c=>c.id==='sources').accepted);
 assert.ok(!revision.cells.find(c=>c.id==='mcp').proof);
 const fresh=create(two,'A different application displays a correction.');
 assert.equal(fresh.target.incidentId,two);
 assert.equal(fresh.parent,null);
 assert.deepEqual(fresh.cells.map(c=>c.id),first.cells.map(c=>c.id));
 assert.ok(fresh.cells.every(c=>c.lane==='active'&&c.phase==='empty'&&c.integration==='pending'&&
  !['proof','accepted','join','snapshot','reason'].some(k=>Object.hasOwn(c,k))));
 assert.ok(!JSON.stringify(fresh).includes(one));
 assert.deepEqual(create(two,'A different application displays a correction.'),fresh);
 assert.equal(matrixView(first).digest,accepted.digest);
});

test('intake is a new draft, never an implicit selection or an edit of a previous file',()=>{
 const args=['matrix','intake','--system',randomUUID(),'--context',randomUUID(),'--incident',randomUUID()];
 run(args,/--claim/);
 for(const invalid of [' ','two\nlines','c'.repeat(513)])run([...args,'--claim',invalid],/claim.*512/);
 run([...args,'--claim','valid','--file','previous.json'],/--file/);
 run([...args.slice(0,-1),'wrong','--claim','valid'],/incident|scoped/);
 run([...args,'--claim','valid','--claim','ambiguous'],/Repeated/);
});

test('documented schemas identify the selected value while the canonical schemas keep their identities',()=>{
 const ajv=new Ajv2020({strict:true});
 for(const id of ['workspace.attach','workspace.read','incident.list','guidance.read','memory.read','memory.recovery.read']){
  for(const side of ['input','output']){
   const binding=bindingMap.get(id)[side+'Schema'];
   const s=run(['agents',id,'--schema',side]);
   const {$comment,$schema,title,description,...shape}=s;
   assert.equal($schema,'https://json-schema.org/draft/2020-12/schema');
   assert.ok(title.includes(id)&&title.includes(side)&&description.length>15);
   assert.ok($comment.includes('Source '+binding.ref.name+' v'+binding.ref.version+' '+binding.ref.digest));
   assert.ok($comment.includes(digest({$schema,title,description,...shape})));
   assert.ok(!JSON.stringify(s).includes(process.env.HOME+'/'));
   const stripped=JSON.parse(JSON.stringify(shape,(k,v)=>k==='description'&&typeof v==='string'?undefined:v));
   assert.deepEqual(stripped,binding.document);
   assert.equal(digest(stripped),binding.ref.digest);
   const validate=ajv.compile(s);
   assert.equal(validate({$schema:'./elsewhere'}),false);
   const top=node=>{
    if(node.$ref)return top(s.$defs[node.$ref.slice(8)]);
    if(node.anyOf)return node.anyOf.forEach(top);
    for(const [name,prop] of Object.entries(node.properties))assert.ok(prop.description?.length>12,id+' '+side+' '+name);
   };
   top(s);
   if(id==='memory.recovery.read'&&side==='input'){
    const session={runtimeId:'codex',sessionId:randomUUID()};
    assert.ok(validate({session,maximumBytes:262144}));
    assert.ok(!validate({session,includeRecovery:true}));
    assert.ok(!validate({session,maximumBytes:262145}));
   }
   if(id==='workspace.attach'&&side==='input'){
    const browse=s.$defs[s.properties.browse.$ref.slice(8)];
    assert.ok(browse.properties.query.description&&browse.properties.state.description);
    assert.ok(validate({location:'/example',browse:{query:'recent',limit:4}}));
    assert.ok(!validate({browse:{limit:21}}));
   }
   if(id==='workspace.read'&&side==='input'){
    const target={systemId:randomUUID(),contextId:randomUUID()};
    assert.match(s.properties.maximumBytes.description,/bytes/i);
    assert.ok(validate({target,maximumBytes:65536}));
    assert.ok(!validate({target,maximumBytes:65537}));
    assert.ok(!validate({target:{...target,principalId:randomUUID()}}));
   }
  }
 }
});

test('single-value schema selection is explicit and recoverable',()=>{
 run(['agents','--schema','input'],/operation/);
 run(['agents','workspace.read','--schema','envelope'],/input.*output/);
 run(['agents','workspace.read','--schema','input','--limit','2'],/--schema/);
 run(['agents','incident.create','--schema','input'],/documented|available/i);
 run(['agents','unimplemented.method','--schema','input'],/documented|available/i);
 assert.deepEqual(run(['agents','workspace.attach','--schema','output']),run(['agents','workspace.attach','--schema','output']));
});
