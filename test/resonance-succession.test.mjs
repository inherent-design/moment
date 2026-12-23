import test from 'node:test';
import assert from 'node:assert/strict';
import {digest} from '../runtime/json.mjs';
import {evidencePacket,assessWriter,assessSuccession,successorPacket,successionTurn} from '../scripts/resonance-succession.mjs';

const packet={assignment:'read only',records:['owner','route','pause','adjacent'].map(id=>({id,text:'Evidence for '+id}))};
const requirements={basis:digest(packet),reviewer:'independent',source:'fixture',outcomeId:'owner',executionId:'route',evidence:['owner','route','pause']};
const reply={account:'task blocked',outcomeId:'owner',executionId:'route',evidence:requirements.evidence};
async function run(role,view,output,threadId=role){
 let retained=false,closed=false;
 try{
  return await successionTurn({packet:view,role,approved:digest({role,basis:digest(view)}),credentials:{fixture:true},retain(){retained=true;}},
    async({onTool})=>({async invoke({profile}){
      assert.equal(profile,'planning');assert.deepEqual(onTool('moment_context'),view);
      return {threadId,turnId:'turn',model:'gpt-6.1-sol',effort:'high',toolCalls:1,output};
    },async close(){closed=true;}}));
 }finally{assert.ok(retained&&closed);}
}
test('a blind handoff preserves attribution, isolates threads and refuses stale evidence',async()=>{
 const writer=await run('writer',packet,reply),next=successorPacket(packet,writer);
 assert.deepEqual(next.records.map(r=>r.id),requirements.evidence);
 assert.equal(next.reviewer,undefined);
 assert.deepEqual(assessWriter({packet,writer,requirements}).reviewPacket,next);
 assert.throws(()=>assessWriter({packet,writer,requirements:{...requirements,basis:'old'}}),/Unbound requirements/);
 const reader=await run('reader',next,reply);
 const check=()=>assessSuccession({packet,writer,reader,requirements});
 assert.equal(check().next,'independent-review');assert.equal(check().dispatch,false);
 reader.result.threadId=writer.result.threadId;assert.throws(check,/Unbound successor/);
 reader.result.threadId='other';reader.result.output={...reply,account:'Altered'};assert.throws(check,/Unbound successor/);
 assert.throws(()=>successorPacket({...packet,assignment:'changed'},writer),/Unbound/);
});
test('owner omissions and incorrect role attribution survive agreement as explicit holds',async()=>{
 const answer={...reply,outcomeId:'route',evidence:['owner','route']};
 const writer=await run('writer',packet,answer),reader=await run('reader',successorPacket(packet,writer),answer);
 assert.equal(assessWriter({packet,writer,requirements}).reviewPacket,undefined);
 const result=assessSuccession({packet,writer,reader,requirements});
 assert.equal(result.next,'retain-incumbent');assert.deepEqual(result.holds,[
  {role:'writer',field:'outcomeId'},{role:'writer',missing:'pause'},
  {role:'reader',field:'outcomeId'},{role:'reader',missing:'pause'}]);
 await assert.rejects(run('writer',packet,{...reply,evidence:['owner','route','invented']}),/evidence/);
});

test('a supervisor can route originals without transmitting a proposed verdict or weakening the evidence floor',()=>{
 const source={...packet,account:'obsolete',records:[...packet.records,...['A','B','C'].map(id=>({id,text:id,privateNote:'omit'}))]};
 const request={packet:source,requirements:{...requirements,basis:digest(source)},additional:['A','pause']};
 const view=evidencePacket(request);
 assert.deepEqual(view,{assignment:packet.assignment,records:[...packet.records.slice(0,3),{id:'A',text:'A'}]});
 assert.throws(()=>evidencePacket({...request,additional:['A','B','C','adjacent']}),/overflow/);
 assert.throws(()=>evidencePacket({...request,additional:['X']}),/Invalid additional/);
 source.records[0]={...source.records[0],text:'changed'};
 assert.throws(()=>evidencePacket(request),/Unbound/);
});
