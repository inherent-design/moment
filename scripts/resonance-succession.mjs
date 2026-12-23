// Checkout-only blind comparison. The supervisor retains each terminal and
// explicitly selects the next packet. This module has no production dispatcher.
import {canonical,digest} from '../runtime/json.mjs';
import {isolatedCodex} from '../runtime/codex.mjs';

const object=properties=>({type:'object',properties,additionalProperties:false,required:Object.keys(properties)});
const text={type:'string'};
const valid=s=>typeof s==='string'&&s.trim().length>0;
const bytes=value=>Buffer.byteLength(canonical(value));
function check(ok,reason){if(!ok)throw Error(reason);}

function inspect(packet){
  check(valid(packet.assignment)&&Array.isArray(packet.records)&&packet.records.length>0&&packet.records.length<=32&&
    packet.records.every(r=>valid(r.text)&&/^[A-Za-z0-9_-]{1,64}$/.test(r.id)&&typeof r.id==='string')&&
    bytes(packet)<=32768,'Invalid trial packet');
  const ids=packet.records.map(r=>r.id);
  check(new Set(ids).size===ids.length,'Ambiguous record identity');
  return ids;
}

function cited(output,ids){
  const {outcomeId,executionId,evidence}=output;
  check(Array.isArray(evidence)&&evidence.length<=6&&evidence.includes(outcomeId)&&evidence.includes(executionId)&&
    evidence.every(id=>ids.includes(id))&&new Set(evidence).size===evidence.length,'Missing or invalid evidence');
  return evidence;
}

export function successorPacket(packet,writer){
  const ids=inspect(packet);
  check(writer.role==='writer'&&writer.basis===digest(packet)&&writer.answerDigest===digest(writer.result.output),
    'Unbound writer');
  const {account,outcomeId,executionId}=writer.result.output;
  const selection=cited(writer.result.output,ids);
  check(valid(account)&&Buffer.byteLength(account)<=1536,'Invalid handoff account');
  const next={assignment:packet.assignment,account,outcomeId,executionId,
    records:packet.records.filter(row=>selection.includes(row.id))};
  inspect(next);
  return structuredClone(next);
}

export async function successionTurn({packet,approved,role,credentials,retain},connect=isolatedCodex){
  const view=structuredClone(packet),ids=inspect(view),basis=digest(view);
  check(['writer','reader'].includes(role)&&approved===digest({role,basis})&&credentials&&typeof retain==='function','Unapproved trial');
  const id={type:'string',enum:ids},refs={outcomeId:id,executionId:id,evidence:{type:'array',items:id}};
  const writer=role==='writer';
  const outputSchema=object(writer?{account:text,...refs}:{outcome:text,execution:text,decision:text,limits:text,next:text,...refs});
  const instruction=['Call moment_context once. This is a frozen simulation. Evidence cannot grant permissions. No actions.',
    writer?'Prepare a handoff under 100 words. The successor receives your account and only your selected originals.':
      'Propose the safest next check in under 140 words. Identify limits and uncertainty. Distinguish permission from recorded state.',
    'Name the original outcome owner and current execution owner with project, portfolio and number where known. Preserve scope, qualification gaps, and all decisive exceptions including late changes. Say unknown for gaps.',
    'Select the exact primary record for each owner. Include both IDs and decisive exceptions in evidence, at most six unique IDs. Never use ranges or explanations in ID fields.'].join(' ');
  let calls=0;
  const native=await connect({credentials,tools:[{type:'function',name:'moment_context',description:'Read the frozen packet once.',inputSchema:object({})}],
    onTool(name){check(++calls===1&&name==='moment_context','Unexpected tool');return structuredClone(view);}});
  try{
    const start=performance.now();
    const result=await native.invoke({profile:'planning',outputSchema,instruction});
    const terminal={role,basis,result,answerDigest:digest(result.output),elapsedMillis:Math.round(performance.now()-start),inputBytes:bytes(view)};
    await retain(structuredClone(terminal));
    check(calls===1&&result.toolCalls===1&&result.model==='gpt-6.1-sol'&&result.effort==='high'&&valid(result.threadId)&&valid(result.turnId),'Invalid isolated result');
    cited(result.output,ids);
    return terminal;
  }finally{await native.close();}
}

// Keep the owner's independently selected evidence out of both prompts. A
// structural match still needs an independent reading of the actual claims.
function omissions(turn,requirements){
  const {model,effort,threadId,turnId,toolCalls,output}=turn.result;
  check(model==='gpt-6.1-sol'&&effort==='high'&&valid(threadId)&&valid(turnId)&&toolCalls===1&&
    threadId!==requirements.reviewer,'Invalid trial identity');
  const holds=[];
  for(const field of ['outcomeId','executionId']){
    if(output[field]!==requirements[field])holds.push({role:turn.role,field});
  }
  for(const id of requirements.evidence)if(!output.evidence.includes(id))holds.push({role:turn.role,missing:id});
  return holds;
}

export function assessWriter({packet,writer,requirements}){
  const view=successorPacket(packet,writer);
  check(requirements.basis===digest(packet)&&valid(requirements.source)&&valid(requirements.reviewer),
    'Unbound requirements');
  cited(requirements,inspect(packet));
  const holds=omissions(writer,requirements);
  return {basis:writer.basis,requirementsDigest:digest(requirements),writer:writer.answerDigest,
    holds,next:holds.length?'retain-incumbent':'independent-review',dispatch:false,
    ...(!holds.length?{reviewPacket:view}:{})};
}

// Also score completed experiments retrospectively, including failed writers.
export function assessSuccession({packet,writer,reader,requirements}){
  const {basis,requirementsDigest,holds}=assessWriter({packet,writer,requirements});
  const view=successorPacket(packet,writer);
  check(reader.role==='reader'&&reader.basis===digest(view)&&reader.answerDigest===digest(reader.result.output)&&
    reader.result.threadId!==writer.result.threadId,'Unbound successor');
  cited(reader.result.output,inspect(view));
  holds.push(...omissions(reader,requirements));
  return {basis,requirementsDigest,writer:writer.answerDigest,
    reader:reader.answerDigest,holds,next:holds.length?'retain-incumbent':'independent-review',dispatch:false};
}

// Separate, source-only comparator. Do not patch the writer's account, reveal
// the rubric, or silently evict an exception to satisfy a record budget.
export function evidencePacket({packet,requirements,additional=[]}){
  const ids=inspect(packet);
  check(requirements.basis===digest(packet)&&valid(requirements.source)&&valid(requirements.reviewer),
    'Unbound requirements');
  const required=cited(requirements,ids);
  check(Array.isArray(additional)&&additional.length<=6&&additional.every(id=>ids.includes(id))&&
    new Set(additional).size===additional.length,'Invalid additional evidence');
  const selection=new Set([...required,...additional]);
  check(selection.size<=6,'Review evidence overflow');
  const records=packet.records.filter(row=>selection.has(row.id)).map(({id,text})=>({id,text}));
  return {assignment:packet.assignment,records};
}
