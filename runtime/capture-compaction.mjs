import {lstatSync} from 'node:fs';
import {resolve,isAbsolute} from 'node:path';
import * as core from './semantic-core.mjs';
import {canonical,digest,fail} from './json.mjs';
import {validateSurface} from './bindings.mjs';
import {retainedCapture,captureFrontier,payloadPath,captureTreeDigest,validateCaptureManifest,publishCapture,completedCapturePublication,readCaptureHead} from './captures.mjs';
import {currentCaptureFiles,scopedCaptureDescription,captureContext} from './capture-maintenance.mjs';
import {reviewCaptureRetention} from './capture-retention.mjs';

const same=(a,b)=>canonical(a)===canonical(b);
const inScope=(scope,target)=>scope.some(value=>same(value,target));
const idFor=value=>{const h=digest(value).slice(7,39);return h.slice(0,8)+'-'+h.slice(8,12)+'-5'+h.slice(13,16)+'-8'+h.slice(17,20)+'-'+h.slice(20);};

async function canonicalBasis(request,domain){
 const evidence=request.canonical;
 if(!evidence.method.trim()||!evidence.sources.length||evidence.sources.length>64)fail('FORBIDDEN','Compaction requires bounded canonical findings evidence');
 const basis=[],seen=new Set();let bytes=0;
 for(const ref of evidence.sources){
  const key=canonical(ref);if(seen.has(key))continue;seen.add(key);
  if(ref.systemId!==request.target.systemId)fail('FORBIDDEN','Canonical findings must be accessible in the selected system');
  const result=await domain('graph.query',{contextId:ref.contextId,selector:{ids:[ref.id],assertionStatus:'asserted'},limit:1}),item=result.items.find(item=>same(item.record.ref,ref));
  if(!item)fail('NOT_FOUND','Canonical findings evidence is unavailable');
  bytes+=Buffer.byteLength(canonical(item));if(bytes>262144)fail('LIMIT_EXCEEDED','Canonical findings evidence exceeds256KiB');
  basis.push({ref,digest:item.record.digest});
 }
 return basis;
}

function successor(retained,frontier,request){
 const manifest=structuredClone(retained.manifest),selected=new Set(request.payloadIds),removed=new Set(selected),membershipPages=[];
 const affectedClaims=new Set(frontier.payloads.filter(payload=>selected.has(payload.id)).flatMap(payload=>payload.requiredBy));
 manifest.payloads=manifest.payloads.flatMap(payload=>{
  if(selected.has(payload.id))return [];
  if(payload.kind!=='tree')return [payload];
  const old=frontier.pages.filter(page=>page.treeId===payload.id),pages=[];let bytes=0,files=0;
  for(const entry of old){
   const members=entry.page.members.filter(member=>!selected.has(member.id));if(!members.length)continue;
   bytes=core.captureSum([bytes,...members.map(member=>member.bytes)]);files+=members.length;
   const index=pages.length,page={...entry.page,index,members};
   if(same(page,entry.page))pages.push(entry.descriptor);
   else {
    const id=idFor({operation:request.id,tree:payload.id,page:index,digest:digest(page)});
    membershipPages.push({id,page});pages.push({index,digest:digest(page),record:{...entry.descriptor.record,id}});
   }
  }
  if(!files){removed.add(payload.id);return [];}
  const updated={...payload,bytes,membership:{files,pages}};updated.digest=captureTreeDigest(updated);return [updated];
 });
 for(const claim of manifest.claims){
  if(!affectedClaims.has(claim.id)&&!claim.payloadIds.some(id=>removed.has(id)))continue;
  claim.payloadIds=claim.payloadIds.filter(id=>!removed.has(id));
  claim.sources=[...new Map([...claim.sources,retained.head.record].map(ref=>[canonical(ref),ref])).values()];
  claim.limitations=[...new Set([...claim.limitations,'Compacted retired support remains in immutable disposition history; raw replay is not restored.'])];
 }
 manifest.formatVersion=3;manifest.id=request.id;manifest.generation=core.counterNext(manifest.generation);manifest.previousDigest=retained.head.digest;
 manifest.namespace??={path:'captures',evidence:request.canonical};
 manifest.history={record:retained.head.record,digest:retained.head.digest,generation:retained.head.generation,limitations:['Historical declarations and independent claims remain retrievable; removed raw replay stays retired.']};
 manifest.continuation=structuredClone(request.continuation);
 manifest.evidence={sources:[...new Map([...request.canonical.sources,retained.head.record].map(ref=>[canonical(ref),ref])).values()],method:'Operator-selected canonical findings and prior retired disposition; foreground metadata compaction, no payload effects.',artifactDigests:[retained.head.digest,digest(request)]};
 return {manifest,...(membershipPages.length?{membershipPages}:{})};
}

/** Plan metadata reduction only after physical retirement and semantic release. */
export async function planCaptureCompaction(root,request,domain){
 validateSurface('CaptureCompactionRequest',request);request=structuredClone(request);
 if(!isAbsolute(request.policyFile)||!isAbsolute(request.custodyFile))fail('INVALID_ARGUMENT','Compaction selects absolute private policy/custody paths');
 request.policyFile=resolve(request.policyFile);request.custodyFile=resolve(request.custodyFile);
 const files=currentCaptureFiles(request.policyFile,request.custodyFile),{policy,custody}=files;
 if(policy.formatVersion!==2||!policy.effects?.includes('compact')||!inScope(policy.scope,request.target)||!inScope(custody.scope,request.target))fail('FORBIDDEN','Compaction requires its own exact operator policy and custody');
 if(!core.captureTargets(request.payloadIds,policy.maximumFiles))fail('LIMIT_EXCEEDED','Select bounded distinct retired declarations');
 const description=await scopedCaptureDescription(domain,request.target),context=await captureContext(domain,request.target,true),incident=await domain('incident.get',{contextId:request.target.contextId,incidentId:request.target.incidentId}),retained=await retainedCapture(root,request.target,domain);
 if(!Number.isSafeInteger(context.authorityRevision)||context.authorityRevision<0||context.authorityRevision>context.revision)fail('CAPABILITY_UNAVAILABLE','Compaction requires a current authenticated authority epoch');
 if(!retained||retained.head.digest!==request.manifestDigest)fail('REVISION_CONFLICT','Compaction disposition changed','refresh');
 const frontier=await captureFrontier(retained.manifest,domain),review=await reviewCaptureRetention(root,{target:request.target,manifestDigest:request.manifestDigest,policyFile:request.policyFile,custodyFile:request.custodyFile,payloadIds:request.payloadIds,maximumBytes:65536},domain);
 if(review.omittedPayloadIds.length)fail('LIMIT_EXCEEDED','Compaction preservation review is partial');
 for(const id of request.payloadIds){
  const payload=frontier.payloads.find(payload=>payload.id===id),decision=review.items.find(item=>item.id===id)?.decision;
  if(!payload||payload.kind==='tree'||!core.captureCompactable(payload.availability.kind,decision))fail('FORBIDDEN','Only already-retired, released meaning declarations may leave the foreground: '+id);
  const world=retained.manifest.taskWorlds?.find(world=>payload.path.startsWith(world.root+'/'));
  if(world&&frontier.payloads.some(member=>member.kind!=='tree'&&member.path.startsWith(world.root+'/')&&member.availability.kind!=='intentionally-retired'))fail('FORBIDDEN','Keep the world inventory foreground until all declared world files are retired');
  try{lstatSync(payloadPath(root,request.target,payload.path,retained.manifest));fail('IDENTITY_CONFLICT','A retired path is present again; reconcile it before compaction');}catch(error){if(error.code!=='ENOENT')throw error;}
 }
 const canonicalEvidence=await canonicalBasis(request,domain),next=successor(retained,frontier,request);validateCaptureManifest(next.manifest);
 const afterFrontier=await captureFrontier(next.manifest,domain,next.membershipPages??[]);
 const currentFiles=currentCaptureFiles(request.policyFile,request.custodyFile),after=await captureContext(domain,request.target,true),currentIncident=await domain('incident.get',{contextId:request.target.contextId,incidentId:request.target.incidentId});
 if(currentFiles.policyDigest!==files.policyDigest||currentFiles.custodyDigest!==files.custodyDigest||readCaptureHead(root,request.target)?.digest!==retained.head.digest||after.authorityRevision!==context.authorityRevision||currentIncident.digest!==incident.digest)fail('REVISION_CONFLICT','Compaction authority, support or operator inputs changed during review','refresh');
 const publication={contextId:request.target.contextId,expectedRevision:after.revision,idempotencyKey:request.id+':compact',...next};
 const plan={formatVersion:4,operation:'compact',target:request.target,request:{...request,policyFile:resolve(request.policyFile),custodyFile:resolve(request.custodyFile)},manifestDigest:retained.head.digest,policyDigest:files.policyDigest,custodyDigest:files.custodyDigest,admission:{kind:'scoped',authorityRevision:context.authorityRevision,principalId:description.principalId,incidentRevision:incident.revision,incidentDigest:incident.digest,supportDigest:digest({manifest:retained.support,pages:frontier.basis})},basis:[...new Map([...review.basis,...canonicalEvidence].map(item=>[canonical(item.ref),item])).values()],compactedIds:[...request.payloadIds],foregroundBefore:frontier.payloads.length,foregroundAfter:afterFrontier.payloads.length,limitations:['Metadata-only foreground reduction; logical paths/bytes removed and physical savings are zero.','Prior immutable declarations and independent claims remain accessible under current authority.','Historical availability is not a current byte observation or a restored runtime.','Canonical findings and consumer completeness remain explicit owner judgments, not inferred comprehension.']};
 publication.manifest.evidence.artifactDigests.push(digest(plan));plan.publication=publication;
 validateSurface('CaptureCompactionPlan',plan);if(Buffer.byteLength(canonical(plan))>450000)fail('LIMIT_EXCEEDED','Compaction plan exceeds its bounded representation');return plan;
}

const comparable=plan=>{const copy=structuredClone(plan);copy.publication.expectedRevision=0;return copy;};
export async function applyCaptureCompaction(root,plan,domain){
 validateSurface('CaptureCompactionPlan',plan);plan=structuredClone(plan);
 const {publication:publicationInput,...basis}=plan;
 if(!same(plan.target,plan.request.target)||plan.request.id!==publicationInput.manifest.id||!same(publicationInput.manifest.target,plan.target)||plan.manifestDigest!==plan.request.manifestDigest||publicationInput.manifest.previousDigest!==plan.manifestDigest||!publicationInput.manifest.evidence.artifactDigests.includes(digest(basis)))fail('IDENTITY_CONFLICT','Compaction plan differs from its published basis identity');
 await domain('incident.get',{contextId:plan.target.contextId,incidentId:plan.target.incidentId});
 let publication=completedCapturePublication(root,plan.publication);
 if(publication||readCaptureHead(root,plan.target)?.digest===digest(plan.publication.manifest))publication=await publishCapture(root,plan.publication,domain);
 else {
  const checked=await planCaptureCompaction(root,plan.request,domain);
  if(!same(comparable(checked),comparable(plan)))fail('REVISION_CONFLICT','Compaction differs from its current exact admitted selection','refresh');
  publication=await publishCapture(root,plan.publication,async(method,input)=>{
   if(['schema.publish','graph.transact'].includes(method)){
    const fresh=await planCaptureCompaction(root,plan.request,domain);
    if(!same(comparable(fresh),comparable(plan)))fail('REVISION_CONFLICT','Compaction release changed before publication','refresh');
   }
   return domain(method,input);
  });
 }
 const receipt={formatVersion:4,state:'complete',publication,foregroundDeclarationsRemoved:plan.foregroundBefore-plan.foregroundAfter,payloadIds:plan.compactedIds,logicalPathsRemoved:0,logicalBytesRemoved:0,limitations:plan.limitations};validateSurface('CaptureCompactionReceipt',receipt);return receipt;
}
