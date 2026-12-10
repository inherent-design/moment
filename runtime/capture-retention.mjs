import {readPrivateBytes} from './private-files.mjs';
import {parseJson} from './wire.mjs';
import {canonical,bytesDigest,fail} from './json.mjs';
import {validateSurface} from './bindings.mjs';
import {retainedCapture,captureFrontier,captureNamespaceRule} from './captures.mjs';
import * as core from './semantic-core.mjs';
import {taskWorldFor} from './capture-worlds.mjs';

const within=(path,parent)=>path===parent||path.startsWith(parent+'/');
const live=pid=>{if(!Number.isSafeInteger(pid)||pid<1||pid>0x7fffffff)return false;try{process.kill(pid,0);return true;}catch{return false;}};
function distinct(values,label){if(new Set(values).size!==values.length)fail('INVALID_ARGUMENT','Duplicate capture '+label);}

/** Read-only review of the selected operator policy, not an effect plan or a recovery proof. */
export async function reviewCaptureRetention(root,input,domain,{qualifiedRecoveryIds=new Set(),onAnalysis,retainedBasis,currentDispositionDigest=input.manifestDigest}={}){
  validateSurface('CaptureRetentionReviewInput',input);
  const budget=input.maximumBytes??16384;
  if(!Number.isSafeInteger(budget)||budget<1024||budget>65536)fail('LIMIT_EXCEEDED','Capture review budget must be1024–65536bytes');
  const policyBytes=readPrivateBytes(input.policyFile),custodyBytes=readPrivateBytes(input.custodyFile),policy=parseJson(policyBytes.toString('utf8')),custody=parseJson(custodyBytes.toString('utf8'));
  validateSurface('CaptureOperatorPolicy',policy);validateSurface('CaptureCustody',custody);
  const policyDigest=bytesDigest(policyBytes),custodyDigest=bytesDigest(custodyBytes),selectedScope=canonical(input.target);
  if(!policy.scope.some(target=>canonical(target)===selectedScope)||!custody.scope.some(target=>canonical(target)===selectedScope))fail('FORBIDDEN','Capture review is outside its operator policy/custody scope');
  if(custody.policyDigest!==policyDigest)fail('REVISION_CONFLICT','Capture custody names different policy bytes','refresh');
  const context=await domain('context.get',{contextId:input.target.contextId}),incident=await domain('incident.get',{contextId:input.target.contextId,incidentId:input.target.incidentId});
  const currentAtStart=await retainedCapture(root,input.target,domain),retained=retainedBasis??currentAtStart;
  if(!currentAtStart||currentAtStart.head.digest!==currentDispositionDigest||!retained||retained.head.digest!==input.manifestDigest)fail('REVISION_CONFLICT','Capture review disposition changed or is unavailable','refresh');
  const {head,manifest}=retained,rules=policy.retention??[],frontier=await captureFrontier(manifest,domain),entries=frontier.payloads;
  if(rules.length>64)fail('LIMIT_EXCEEDED','Capture policy exceeds64 retention scopes');
  distinct(rules.map(rule=>canonical(rule.target)),'retention scope');
  const rule=rules.find(value=>canonical(value.target)===selectedScope);
  if(rule&&rule.manifestDigest!==head.digest)fail('REVISION_CONFLICT','Capture preservation rules name a different disposition','refresh');
  const payloads=rule?.payloads??[],claims=rule?.claims??[],readers=custody.consumers?.readers??[];
  if(payloads.length>128||claims.length>128||readers.length>64)fail('LIMIT_EXCEEDED','Capture review exceeds its bounded preservation/consumer frontier');
  distinct(payloads.map(p=>p.id),'preservation payload');distinct(claims.map(c=>c.id),'preservation claim');distinct(readers.map(r=>r.id),'consumer');
  const preservationFor=p=>payloads.find(value=>value.id===p.id)??payloads.find(value=>value.id===p.parentTree);
  if(payloads.some(p=>!entries.some(value=>value.id===p.id))||claims.some(c=>!manifest.claims.some(value=>value.id===c.id)))fail('NOT_FOUND','Capture preservation rule names unknown support');
  if(readers.some(reader=>reader.payloadIds.length>128||reader.payloadIds.some(id=>!entries.some(p=>p.id===id))))fail('INVALID_ARGUMENT','Capture reader frontier names unknown or excessive payloads');
  const ids=input.payloadIds??manifest.payloads.map(p=>p.id);distinct(ids,'review selection');
  if(ids.length>128)fail('LIMIT_EXCEEDED','Select at most128 capture payloads');
  if(ids.some(id=>!entries.some(p=>p.id===id)))fail('NOT_FOUND','Selected capture payload is unavailable');

  const basis=[{ref:head.record,digest:retained.recordDigest},...frontier.basis.map(item=>({ref:item.ref,digest:item.digest}))],observed=new Map();let evidenceBytes=0;
  // Fetch the actual currently asserted bodies. Presence is not comprehension,
  // and retrieval does not make an operator's preservation judgment true.
  async function evidenceAvailable(evidence){
    if(!evidence||!evidence.method.trim()||!evidence.sources.length)return false;
    if(evidence.sources.length>64)fail('LIMIT_EXCEEDED','Capture evidence exceeds64 references');
    let available=true;
    for(const ref of evidence.sources){
      const key=canonical(ref);
      if(!observed.has(key)){
        if(observed.size>=64)fail('LIMIT_EXCEEDED','Capture review exceeds64 distinct evidence references');
        let found;
        if(ref.systemId===input.target.systemId){
          try{
            const result=await domain('graph.query',{contextId:ref.contextId,selector:{ids:[ref.id],assertionStatus:'asserted'},limit:1});
            found=result.items.find(item=>canonical(item.record.ref)===key);
            if(found){evidenceBytes+=Buffer.byteLength(canonical(found));if(evidenceBytes>262144)fail('LIMIT_EXCEEDED','Capture review evidence exceeds262144bytes');}
          }catch(error){if(!['NOT_FOUND','FORBIDDEN','UNAUTHENTICATED'].includes(error.code))throw error;}
        }
        observed.set(key,!!found);
        if(found&&!basis.some(item=>canonical(item.ref)===key))basis.push({ref,digest:found.record.digest});
      }
      if(!observed.get(key))available=false;
    }
    return available;
  }
  const policyEvidence=await evidenceAvailable(policy.authority),custodyEvidence=await evidenceAvailable(custody.evidence);
  const namespaceRule=captureNamespaceRule(policy,manifest,head.digest);
  const namespaceAdmitted=manifest.formatVersion<3||!!namespaceRule&&await evidenceAvailable(namespaceRule.evidence)&&await evidenceAvailable(manifest.namespace.evidence);
  const originalClaims=new Set(),claimEvidence=new Map();
  for(const claim of manifest.claims){
    const preservation=claims.find(value=>value.id===claim.id);
    const evidence=preservation?await evidenceAvailable(preservation.evidence):false;
    claimEvidence.set(claim.id,evidence);
    if(core.captureSupportRequired(preservation?.support??'original',evidence,preservation?.limitations.some(value=>value.trim())??false))originalClaims.add(claim.id);
  }
  const work=policy.formatVersion===2?policy.work:[];
  if(work.length>64)fail('LIMIT_EXCEEDED','Capture policy exceeds64 work scopes');
  distinct(work.map(value=>canonical(value.target)),'work scope');
  const role=work.find(value=>canonical(value.target)===selectedScope);
  if(role&&(role.manifestDigest!==head.digest||role.runId!==manifest.run.id))fail('REVISION_CONFLICT','Capture work role names a different run or disposition','refresh');
  const roleEvidence=role&&role.reason.trim()&&role.releaseWhen.trim()?await evidenceAvailable(role.evidence):false;
  const active=core.captureWorkActive(manifest.run.state,manifest.run.current,['completed','cancelled'].includes(incident.value.status),role?.role==='released'&&roleEvidence===true,manifest.run.pins.length>0||!!role&&role.role!=='released'),states=new Map(),roots=[],originalRoots=[];
  const worldGrants=policy.formatVersion===2?policy.worlds??[]:[],worldRelease=new Map();
  if(worldGrants.length>16)fail('LIMIT_EXCEEDED','Task-world grants exceed16');
  distinct(worldGrants.map(value=>canonical([value.target,value.id])),'task-world grant');
  for(const world of manifest.taskWorlds??[]){
    const grant=worldGrants.find(value=>canonical(value.target)===selectedScope&&value.id===world.id);
    if(grant&&grant.manifestDigest!==head.digest)fail('REVISION_CONFLICT','Task-world role names a different disposition','refresh');
    const evidence=!!grant&&await evidenceAvailable(world.creator)&&await evidenceAvailable(world.terminal)&&await evidenceAvailable(grant.evidence);
    worldRelease.set(world.id,core.captureWorldReleased(true,evidence,grant?.role==='released',grant?.lossAcknowledged===true,!!policy.capacity));
  }
  for(const payload of entries){
    const preservation=preservationFor(payload),guarantee=preservation?.guarantee??'original',selected=ids.includes(payload.id)||ids.includes(payload.parentTree);
    const supportIds=[...new Set([...payload.requiredBy,...manifest.claims.filter(claim=>claim.payloadIds.includes(payload.id)).map(claim=>claim.id)])],related=readers.filter(reader=>reader.payloadIds.includes(payload.id)||reader.payloadIds.includes(payload.parentTree));
    const support=selected&&preservation?await evidenceAvailable(preservation.evidence):false;
    let readerEvidence=true;if(selected)for(const reader of related)if(!await evidenceAvailable(reader.evidence))readerEvidence=false;
    const world=taskWorldFor(manifest,payload),protectedValue=core.captureLifecycleProtection(payload,worldRelease.get(world?.id)===true)||custody.exclusions.some(path=>core.captureExcluded(payload.kind==='tree',within(payload.path,path),within(path,payload.path)));
    const facts={guarantee,protected:protectedValue,active,policy:selected&&policy.enabled&&!!rule&&policyEvidence&&namespaceAdmitted&&core.textContains(policy.kinds,payload.kind),dependencies:true,evidence:support&&supportIds.every(claim=>originalClaims.has(claim)||claimEvidence.get(claim)===true),coverage:custody.consumers?.complete===true,released:core.captureCustody(policy,custody,live(custody.ownerPid))&&custodyEvidence&&related.every(reader=>reader.released)&&readerEvidence,aware:related.every(reader=>reader.representation==='disposition'),recovery:qualifiedRecoveryIds.has(payload.id),loss:preservation?.lossAcknowledged===true&&preservation.limitations.some(value=>value.trim())};
    const preliminary=core.captureRetention(facts);states.set(payload.id,{facts,supportIds,preservation,preliminary});
    const intrinsic=core.captureRequiredRoot(protectedValue,guarantee,supportIds.some(id=>originalClaims.has(id)));
    if(intrinsic)originalRoots.push(payload.id);
    if(core.captureDependencyRoot(intrinsic,payload.kind==='tree',selected,preliminary))roots.push(payload.id);
  }
  const required=new Set(core.captureDependencies(roots,entries));
  // Native planning may inspect this same observed semantic basis without
  // pretending that restoration has already been proved.
  onAnalysis?.({originalRequired:new Set(core.captureDependencies(originalRoots,entries)),states,required,entries});
  const packet={target:input.target,contextRevision:context.revision,generation:head.generation,manifestDigest:head.digest,policyDigest,custodyDigest,basis,items:[],omittedPayloadIds:[...ids],omittedFields:[],limitations:['Read-only semantic candidates; no native effect is admitted or performed.','Evidence bodies were retrieved under current access; retrieval proves no semantic inspection, supersession, or recoverability.','Consumer completeness is an operator declaration, not OS isolation or universal reverse-reference discovery.','Original manifests and their schema identities are unchanged.','Exact recovery and reconstruction protocols are not qualified by this review.']};
  const fits=()=>Buffer.byteLength(canonical(packet))<=budget;
  for(const id of ids){
    const payload=entries.find(p=>p.id===id),state=states.get(id),{supportIds,preservation}=state,guarantee=state.facts.guarantee;
    const item={id,path:payload.path,bytes:payload.bytes,guarantee,decision:core.captureRetentionDependencies(state.preliminary,required.has(id)),dependencies:payload.dependencies,requiredBy:supportIds,limitations:preservation?.limitations??['No operator preservation rule; retain original support.']};
    packet.items.push(item);packet.omittedPayloadIds=packet.omittedPayloadIds.filter(value=>value!==id);
    if(!fits()){packet.items.pop();packet.omittedPayloadIds.push(id);}
  }
  // Late evidence discoveries can enlarge the basis; preserve recoverable item
  // identities instead of returning an oversized or deceptively complete read.
  if(!fits()){packet.limitations=[];packet.omittedFields.push('/limitations');}
  while(!fits()&&packet.items.length){const item=packet.items.pop();packet.omittedPayloadIds.push(item.id);}
  packet.omittedPayloadIds=ids.filter(id=>packet.omittedPayloadIds.includes(id));
  if(!fits())fail('LIMIT_EXCEEDED','Capture review basis and omissions exceed its response budget');
  if(bytesDigest(readPrivateBytes(input.policyFile))!==policyDigest||bytesDigest(readPrivateBytes(input.custodyFile))!==custodyDigest)fail('REVISION_CONFLICT','Capture review policy/custody changed during retrieval','refresh');
  const current=await retainedCapture(root,input.target,domain);if(current?.head.digest!==currentDispositionDigest)fail('REVISION_CONFLICT','Capture review disposition changed during retrieval','refresh');
  validateSurface('CaptureRetentionReview',packet);return packet;
}
