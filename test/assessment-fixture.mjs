import {digest} from '../runtime/json.mjs';
import {pin,ok} from './selection-fixture.mjs';

export const fact=(name,value=name,meaning='bytes')=>({name,value:digest(value),meaning:digest(meaning)});
const demoCell=(id,needs=[],change={})=>({id,needs,claim:'Check '+id+' in the viewer',axes:{path:'local'},
 phase:'implemented',lane:'active',integration:'pending',related:[],...change});
export async function assessmentFixture(f){
 const {put,target}=f;
 const matrixValue={kind:'moment.matrix/1',target,parent:null,cells:[demoCell('control'),demoCell('pair'),demoCell('display',['pair']),
  demoCell('delivery',['display']),demoCell('reader',[],{related:['pair']}),demoCell('unseen')]};
 const stored=await put(matrixValue),matrix=pin(stored),receiver='viewer';
 const inputs=[fact('b'),fact('c'),fact('decoder')],artifact=digest('build');
 const cell='pair',recipe=digest('method'),criterion=digest('threshold');
 const basis={target,cell,receiver,artifact,matrix,recipe,criterion,inputs:inputs.slice(0,2)};
 const check='Load the two archived surfaces and compare the named cells';
 const observation={...basis,kind:'moment.observation/1',outcome:'pass',measured:'Two openings',limits:'No player path',evidence:digest('measure receipt')};
 const exercise={...basis,kind:'moment.exercise/1',check,expected:'Both sections have their own comparison',
  counterexample:'Replacing C with an old section is rejected',limits:'Synthetic receiver only',verdict:'ready',evidence:digest('review receipt')};
 const activity={target,cell,receiver,artifact,kind:'moment.activity/1',state:'active',runtime:'local',observedAt:'2026-01-01T00:00:00Z',evidence:digest('deployment')};
 const measured=await put(observation),reviewed=await put(exercise),active=await put(activity);
 const use={cell,receiver,dimensions:['b','c'],recipe,criterion,observation:pin(measured),review:pin(reviewed),check,
  runtimes:[{name:'local',activity:pin(active)},{name:'dev'},{name:'server',activity:pin(active)}]};
 const uses=[use];
 for(const [id,names] of [['control',['b']],['display',['decoder']],['delivery',['decoder']],['reader',['decoder']]]){
  const selected=inputs.filter(x=>names.includes(x.name));
  const witness=await put({...observation,cell:id,inputs:selected,...(id==='reader'?{outcome:'fail',measured:'Rejected object'}:{})});
  uses.push({cell:id,receiver,dimensions:names,recipe,criterion,observation:pin(witness),check,runtimes:[]});
 }
 const candidate={kind:'moment.candidate/1',target,artifact,matrix,inputs,uses};
 let previous=f.prior;
 const prepare=async(value=candidate,amend={})=>{
  const selected=await put(value);
  const current=await f.amend({previous,sources:[selected],...amend});
  previous=current.record;
  const read=ok(await f.read({select:{}}));
  return {target,select:{expected:read.selection.digest},receiver,candidate:pin(selected)};
 };
 const assess=async(value=candidate,options={})=>ok(await f.reader.call('matrix.assess',{...await prepare(value),...options}));
 const change=(edits={},base={})=>({...candidate,...base,uses:[{...use,...edits},...uses.slice(1)]});
 return {candidate,change,assess,prepare,matrixValue,stored,measured,observation,reviewed,exercise,active,activity,use};
}
