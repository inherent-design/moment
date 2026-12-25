import test from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv';
import {readFileSync} from 'node:fs';
import schema from '../contracts/matrix.schema.json' with {type:'json'};
import {matrixView} from '../runtime/matrix.mjs';

const validate=new Ajv({strict:true}).compile(schema);
const example=JSON.parse(readFileSync(new URL('../docs/reference/matrices.md',import.meta.url),'utf8').split('```json\n')[1].split('```')[0]);
test('matrix editor contract documents strict drafts and rejects invalid local states',()=>{
 const cell=example.cells[0],hash='sha256:'+'a'.repeat(64);
 for(const group of [schema,schema.properties.target,schema.properties.cells.items]){
  for(const field of Object.values(group.properties))assert.ok(field.description?.trim());
 }
 const compare=(value,ok)=>{
  assert.equal(validate(value),ok,JSON.stringify(validate.errors));
  if(ok)matrixView(value);else assert.throws(()=>matrixView(value));
 };
 compare(example,true);
 const {join,...pending}=cell;
 compare({...example,cells:[{...pending,integration:'pending'}]},true);
 compare({...example,$schema:'local'},false);
 for(const patch of [{integration:'pending'},{reason:'active'},{join:undefined},{axes:{}},{id:'Bad'},{claim:' '},{claim:'a\nb'},{phase:'qualified'},{lane:'deferred'},{needs:['other','other']},{accepted:'Premature'},{proof:'bad'},{snapshot:hash},{lane:'retired',reason:'gone'}]){
  compare(JSON.parse(JSON.stringify({...example,cells:[{...cell,...patch}]})),false);
 }
 for(const patch of [{phase:'qualified',integration:'verified',proof:hash,accepted:'Checked'},{phase:'qualified',lane:'retired',reason:'Archived',snapshot:hash}]){
  compare({...example,cells:[{...cell,...patch}]},true);
 }
 const unresolved={...example,cells:[{...cell,needs:['missing']}]};
 assert(validate(unresolved));assert.throws(()=>matrixView(unresolved),/missing/);
});
