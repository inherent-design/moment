import * as core from './semantic-core.mjs';
import {mkdirSync,lstatSync,openSync,closeSync,unlinkSync,constants} from 'node:fs';
import {join,resolve,dirname,relative} from 'node:path';
import {randomUUID} from 'node:crypto';
import {canonical,digest,fail,DomainError} from './json.mjs';
import {readPrivateJson,publishPrivate,replacePrivate} from './private-files.mjs';
import {catalog,validateSurface,validateBoundary} from './bindings.mjs';
import preview5Schemas from './capture-preview5-schemas.mjs';
import {managedNamespacePath,admitManagedNamespace,managedCaptureLocation} from './capture-managed-namespace.mjs';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hash=/^sha256:[0-9a-f]{64}$/;
const maximumManifestBytes=262144;
const maximumPublicationBytes=524288,maximumJournalBytes=2097152;
const manifestSurface=manifest=>manifest?.formatVersion===5?'CaptureManagedManifest':manifest?.formatVersion===4?'CaptureIndexedManifest':manifest?.formatVersion===3?'CaptureNamespacedManifest':manifest?.formatVersion===2?'CaptureTreeManifest':'CaptureManifest';
export const captureSchema=manifest=>({name:'local.capture-manifest',version:String(manifest?.formatVersion??1),digest:digest(preview5Schemas[manifestSurface(manifest)]??catalog.surfaceSchemas[manifestSurface(manifest)])});
export const captureMembershipSchema=()=>({name:'local.capture-membership',version:'1',digest:digest(preview5Schemas.CaptureMembershipPage)});
// Closed historical schema identities: enum/intersection traversal order changed
// in preview7, without changing these persisted JSON meanings.
const preview5Digests={CaptureManifest:'63745acdf66f358badd2e719bb12fc6f0402326237f3a2fec7d0613a4d565612',CaptureTreeManifest:'3f95cd7d6ea0b6f554ed9f14ea8c32a5dedcbbec30bf89739244df2ab23517c4',CaptureNamespacedManifest:'1f17400fee0d1475ac08f34f1d4ea6dfb11e40713768e567140a74fed6c6de3a',CaptureMembershipPage:'8171b6d8c704cf1855b02ecf5a2afa28ea0fcc8031562191ca4a9689cabab4d1'};
function schemaDocument(surface,identity){
 const current=catalog.surfaceSchemas[surface];if(identity.digest===digest(current))return current;
 const original=preview5Schemas[surface];if(original&&identity.digest==='sha256:'+preview5Digests[surface]&&digest(original)===identity.digest)return original;
 fail('UNSUPPORTED_VERSION','Capture schema is outside its supported stored encodings; preserve its original record');
}
function selectedSchema(manifest,journal,membership=false){
 const standard=membership?captureMembershipSchema():captureSchema(manifest),name=membership?'membershipSchema':'schema',surface=membership?'CaptureMembershipPage':manifestSurface(manifest);
 const request=journal?.steps[name]?.request,recordId=membership?undefined:manifest.id;
 const stored=(journal?.steps.record?.request?.changes??[]).filter(c=>c?.kind==='record.put'&&c.record?.schema?.name===standard.name&&(membership||c.record.id===recordId)).map(c=>c.record.schema);
 const selected=request?.schema??stored[0]??journal?.schemas?.[name]??standard;
 if(selected.name!==standard.name||selected.version!==standard.version||stored.some(s=>!core.sameValue(s,selected))||journal?.schemas?.[name]&&!core.sameValue(journal.schemas[name],selected))fail('IDENTITY_CONFLICT','Retained capture schema identities disagree');
 const document=schemaDocument(surface,selected);if(request&&!core.sameValue(request.document,document))fail('IDENTITY_CONFLICT','Retained capture schema document changed');return selected;
}
function supportedCaptureSchema(manifest,schema,membership=false){
 const standard=membership?captureMembershipSchema():captureSchema(manifest);
 if(schema?.name!==standard.name||schema?.version!==standard.version)return false;
 try{schemaDocument(membership?'CaptureMembershipPage':manifestSurface(manifest),schema);return true;}catch(error){if(error.code==='UNSUPPORTED_VERSION')return false;throw error;}
}
export const captureTreeDigest=tree=>digest({formatVersion:1,id:tree.id,path:tree.path,bytes:tree.bytes,membership:tree.membership});
const optionalStat=p=>{try{return lstatSync(p);}catch(e){if(e.code==='ENOENT')return;throw e;}};
const within=(path,root)=>path.startsWith(root+'/');
function referenceDeclaration(payload,manifest){
  const value=payload.availability;if(value.kind!=='referenced')return;
  if(value.sourceId===payload.id||!value.sourceId||value.path===payload.path||!logicalPayloadPath(manifest,value.path)||core.captureProtectedPath(value.path)||value.before.size!==payload.bytes||'sha256:'+value.before.sha256!==payload.digest||!hash.test(value.operationDigest))fail('IDENTITY_CONFLICT','Capture recovery reference differs from its retained payload identity');
}

function publicationRecords(input,journal){
  return [{id:input.manifest.id,kind:'atom',schema:selectedSchema(input.manifest,journal),value:input.manifest},...(input.membershipPages??[]).map(item=>({id:item.id,kind:'atom',schema:selectedSchema(input.manifest,journal,true),value:item.page}))];
}
function publicationChanges(input,ids,journal){
  return publicationRecords(input,journal).flatMap((record,index)=>[{kind:'record.put',record},{kind:'assertion.put',assertion:{id:ids[index],record:{systemId:input.manifest.target.systemId,contextId:input.contextId,id:record.id},evidence:input.manifest.evidence}}]);
}
const publicationRevision=(input,journal)=>['schema','membershipSchema'].reduce((revision,name)=>journal.steps[name]?.result?core.counterNext(revision):revision,input.expectedRevision);

const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
function privateRecord(value,required,optional,label){
  if(!plain(value)||required.some(key=>!Object.hasOwn(value,key)))fail('IDENTITY_CONFLICT','Incomplete capture '+label);
  if(Object.keys(value).some(key=>![...required,...optional].includes(key)))fail('UNSUPPORTED_VERSION','Unsupported capture '+label+' fields; preserve its exact state');
}
function storedVersion(value,label){if(!core.storageVersionOne(value?.formatVersion))fail('UNSUPPORTED_VERSION','Unsupported capture '+label+' version; preserve its exact state');}
function captureHead(head,target){
  storedVersion(head,'pointer');privateRecord(head,['formatVersion','target','generation','digest','record'],[],'pointer');captureTarget(head.target);
  if(!core.sameValue(head.target,target)||!Number.isSafeInteger(head.generation)||head.generation<1||!hash.test(head.digest)||!plain(head.record)||Object.keys(head.record).sort().join(',')!=='contextId,id,systemId'||!uuid.test(head.record.id)||head.record.systemId!==target.systemId||head.record.contextId!==target.contextId)fail('IDENTITY_CONFLICT','Capture disposition pointer is invalid');
  return head;
}
function storedLock(value){
  storedVersion(value,'scope lock');privateRecord(value,['formatVersion','id','pid','target'],['operationDigest'],'scope lock');captureTarget(value.target);
  if(!uuid.test(value.id)||!Number.isSafeInteger(value.pid)||value.pid<1||value.pid>0x7fffffff||value.operationDigest!==undefined&&!hash.test(value.operationDigest))fail('IDENTITY_CONFLICT','Capture scope custody format is invalid');
  return value;
}
const retired=pid=>{try{process.kill(pid,0);return false;}catch(error){return error.code==='ESRCH';}};
// Borrowing covers one owned nested publication, not a same-PID lock bypass.
const leases=new WeakMap();
function borrowedLock(root,target,lease){
  const held=leases.get(lease),path=join(captureDirectory(root,target),'scope.lock');
  if(!held||held.root!==resolve(root)||canonical(held.value.target)!==canonical(target)||canonical(storedLock(readPrivateJson(path,8192)))!==canonical(held.value))fail('IDENTITY_CONFLICT','Capture publication has no current matching parent scope lease');
  return()=>{};
}
function publicationJournal(value,input,identity){
  storedVersion(value,'publication journal');privateRecord(value,['formatVersion','input','identity','steps','initialized','before'],['schemaPresent','membershipSchemaPresent','result','schemas'],'publication journal');
  if(value.identity!==identity||!core.sameValue(value.input,input))fail('IDEMPOTENCY_CONFLICT','Capture retry key names different content');
  if(value.initialized!==true||['schemaPresent','membershipSchemaPresent'].some(key=>value[key]!==undefined&&value[key]!==true))fail('IDENTITY_CONFLICT','Capture publication preparation is invalid');
  if(value.before!==null)captureHead(value.before,input.manifest.target);
  privateRecord(value.steps,[],['schema','record',...(input.membershipPages?.length?['membershipSchema']:[])],'publication steps');
  if(value.schemas){privateRecord(value.schemas,['schema'],input.membershipPages?.length?['membershipSchema']:[],'publication schemas');selectedSchema(input.manifest,value);if(value.schemas.membershipSchema)selectedSchema(input.manifest,value,true);}
  const schema=selectedSchema(input.manifest,value),manifest=input.manifest,ref={systemId:manifest.target.systemId,contextId:input.contextId,id:manifest.id};
  for(const [name,step] of Object.entries(value.steps)){
    privateRecord(step,['request'],['result'],'publication step');let expected;
    if(name==='schema')expected={contextId:input.contextId,expectedRevision:input.expectedRevision,idempotencyKey:input.idempotencyKey+':schema',schema,document:schemaDocument(manifestSurface(manifest),schema)};
    else if(name==='membershipSchema')expected={contextId:input.contextId,expectedRevision:value.steps.schema?.result?core.counterNext(input.expectedRevision):input.expectedRevision,idempotencyKey:input.idempotencyKey+':membershipSchema',schema:selectedSchema(manifest,value,true),document:schemaDocument('CaptureMembershipPage',selectedSchema(manifest,value,true))};
    else{
      const ids=publicationRecords(input,value).map((_record,index)=>step.request?.changes?.[index*2+1]?.assertion?.id);if(ids.some(id=>typeof id!=='string'||!uuid.test(id)))fail('IDENTITY_CONFLICT','Capture publication support identity is invalid');
      expected={contextId:input.contextId,expectedRevision:publicationRevision(input,value),idempotencyKey:input.idempotencyKey+':record',changes:publicationChanges(input,ids,value)};
    }
    if(!core.sameValue(step.request,expected))fail('IDENTITY_CONFLICT','Retained capture publication request differs from its exact input');
  }
  if(value.result){validateSurface('CapturePublicationResult',value.result);if(value.result.replayed!==false||value.result.generation!==manifest.generation||value.result.digest!==digest(manifest)||!core.sameValue(value.result.target,manifest.target)||!core.sameValue(value.result.record,ref))fail('IDENTITY_CONFLICT','Retained capture publication result differs');}
  return value;
}
function integer(n,name,min=0){if(!Number.isSafeInteger(n)||n<min)fail('INVALID_ARGUMENT','Invalid capture '+name);}
function string(s,name,max=4096){if(typeof s!=='string'||!s.length||Buffer.byteLength(s)>max)fail('INVALID_ARGUMENT','Invalid capture '+name);}
export function captureTarget(value){
  if(!value||Object.keys(value).sort().join(',')!=='contextId,incidentId,systemId'||!Object.values(value).every(x=>typeof x==='string'&&uuid.test(x)))fail('INVALID_ARGUMENT','Select exact capture system/context/incident IDs');
  return value;
}
/** Never traverse a source symlink, including an ancestor. Missing paths stay missing. */
export function capturePath(root,relativePath,{create=false}={}){
  if(typeof relativePath!=='string'||relativePath.startsWith('/')||relativePath.includes('\\')||relativePath.includes(String.fromCharCode(0))||relativePath.split('/').some(x=>!x||x==='.'||x==='..'))fail('INVALID_ARGUMENT','Capture paths must be confined relative names');
  let at=resolve(root);const base=optionalStat(at);if(!base?.isDirectory()||base.isSymbolicLink()||base.uid!==process.getuid())fail('IDENTITY_CONFLICT','Capture root is not an owned directory');
  for(const [i,part] of relativePath.split('/').entries()){
    at=join(at,part);let stat=optionalStat(at);
    if(!stat&&create){mkdirSync(at,{mode:0o700});stat=lstatSync(at);}
    if(stat?.isSymbolicLink()||stat&&i<relativePath.split('/').length-1&&!stat.isDirectory())fail('IDENTITY_CONFLICT','Capture path has a symbolic or non-directory ancestor');
  }
  return at;
}
function incidentRoot(root,target,{create=false}={}){
  captureTarget(target);return capturePath(root,'incidents/'+target.incidentId,{create});
}
export function captureDirectory(root,target,{create=false}={}){
  captureTarget(target);return capturePath(root,'incidents/'+target.incidentId+'/captures/retention',{create});
}
function namespacePath(manifest){
  const path=manifest?.formatVersion>=3?manifest.namespace.path:'captures';
  if(manifest?.formatVersion===5){if(!managedNamespacePath(path))fail('INVALID_ARGUMENT','Managed captures require a stable native artifact namespace');return path;}
  if(path!=='captures'&&(!path.startsWith('coordination/')||path.length>1024||path.split('/').length>12||path.includes('\\')||path.includes(String.fromCharCode(0))||path.split('/').some(part=>!part||part==='.'||part==='..')||core.captureProtectedPath(path)))fail('INVALID_ARGUMENT','Capture namespace must name one bounded coordination cohort or incident captures');
  return path;
}
function logicalPayloadPath(manifest,name){
  return typeof name==='string'&&name.startsWith(namespacePath(manifest)+'/')&&name!=='captures/retention'&&!name.startsWith('captures/retention/')&&!name.includes('\\')&&!name.includes(String.fromCharCode(0))&&!name.split('/').some(part=>!part||part==='.'||part==='..');
}
export function captureRoots(root,target,manifest){
  captureTarget(target);const path=namespacePath(manifest);
  if(manifest?.formatVersion===5)return [managedCaptureLocation(manifest)];
  return [capturePath(root,path==='captures'?'incidents/'+target.incidentId+'/captures':path)];
}
/** Private operator admission is separate from the public path declaration. */
export function captureNamespaceRule(policy,manifest,manifestDigest){
  if(manifest.formatVersion<3)return;
  const rules=policy.formatVersion===2?policy.namespaces??[]:[];
  if(rules.length>64)fail('LIMIT_EXCEEDED','Capture policy exceeds64 namespace scopes');
  if(new Set(rules.map(rule=>canonical(rule.target))).size!==rules.length)fail('INVALID_ARGUMENT','Duplicate capture namespace scope');
  const rule=rules.find(rule=>canonical(rule.target)===canonical(manifest.target));
  if(rule&&(rule.manifestDigest!==manifestDigest||rule.path!==namespacePath(manifest)))fail('REVISION_CONFLICT','Capture namespace admission names another disposition or root','refresh');
  return rule;
}
export function payloadPath(root,target,name,manifest){
  if(!logicalPayloadPath(manifest,name))fail('INVALID_ARGUMENT','Payload is outside its declared capture namespace');
  captureTarget(target);if(manifest?.formatVersion===5)return capturePath(managedCaptureLocation(manifest),name.slice(manifest.namespace.path.length+1));return capturePath(root,name.startsWith('captures/')?'incidents/'+target.incidentId+'/'+name:name);
}
export function validateCaptureManifest(manifest){
  if(![1,2,3,4,5].includes(manifest?.formatVersion))fail('UNSUPPORTED_VERSION','Unsupported capture manifest version; preserve its exact state');
  validateSurface(manifestSurface(manifest),manifest);captureTarget(manifest.target);
  if(manifest.formatVersion>=4){
    if(manifest.cohorts.length>8||new Set(manifest.cohorts.map(row=>row.operationId)).size!==manifest.cohorts.length)fail('LIMIT_EXCEEDED','Indexed disposition retains at most8 distinct hot operations; preserve older exact history links');
    for(const cohort of manifest.cohorts)if(!core.sameValue(cohort.snapshot.target,manifest.target)||cohort.snapshot.namespace!==(manifest.formatVersion===5&&manifest.namespaceMode==='per-cohort'?cohort.managedNamespace?.path:manifest.namespace.path)||cohort.snapshot.id!==cohort.snapshotId||cohort.snapshot.snapshotDigest!==cohort.snapshotDigest||cohort.snapshot.coverage!=='complete'||!hash.test(cohort.planDigest))fail('IDENTITY_CONFLICT','Cohort summary differs from its complete same-scope membership snapshot');
  }
  if(manifest.formatVersion===5){
    if(manifest.payloads.length||manifest.taskWorlds?.length)fail('CAPABILITY_UNAVAILABLE','Managed manifests use indexed regular-file declarations; legacy payload/tree/world representations require separate qualification');
    for(const row of manifest.cohorts)if(!managedNamespacePath(row.managedNamespace?.path)||manifest.namespaceMode!=='per-cohort'&&row.managedNamespace.path!==manifest.namespace.path)fail('IDENTITY_CONFLICT','Managed cohort and artifact namespace differ');
  }
  if(manifest.formatVersion>=3){
    namespacePath(manifest);
    const worlds=manifest.taskWorlds??[];
    if(worlds.length>16||new Set(worlds.map(world=>world.id)).size!==worlds.length)fail('LIMIT_EXCEEDED','Select at most16 distinct task worlds');
    for(const world of worlds){
      string(world.id,'task-world ID',128);string(world.root,'task-world root',1024);
      if(!logicalPayloadPath(manifest,world.root)||worlds.some(other=>other!==world&&(other.root===world.root||other.root.startsWith(world.root+'/')))||!world.creator.sources.length||!world.terminal.sources.length||!world.limitations.some(value=>value.trim()))fail('INVALID_ARGUMENT','Task worlds need confined disjoint roots, creator and terminal evidence, and explicit limitations');
    }
    if(manifest.history){
      const h=manifest.history;
      if(!hash.test(h.digest)||!uuid.test(h.record.id)||h.record.systemId!==manifest.target.systemId||h.record.contextId!==manifest.target.contextId||!Number.isSafeInteger(h.generation)||h.generation<1||h.generation>=manifest.generation||!h.limitations.length||h.limitations.length>16)fail('IDENTITY_CONFLICT','Capture history must name an older same-scope disposition with explicit limitations');
      for(const limitation of h.limitations)string(limitation,'history limitation',2048);
    }
  }
  if(!uuid.test(manifest.id)||Buffer.byteLength(canonical(manifest))>maximumManifestBytes)fail('LIMIT_EXCEEDED','Invalid or oversized capture manifest');
  integer(manifest.generation,'generation',1);integer(manifest.run.order,'run order');
  if(!core.captureManifestHeader(manifest)||manifest.previousDigest!==undefined&&!hash.test(manifest.previousDigest))fail('INVALID_ARGUMENT','Capture generation and previous digest disagree');
  if(manifest.payloads.length>128||manifest.claims.length>128)fail('LIMIT_EXCEEDED','Capture manifest exceeds128 payload/claim entries');
  string(manifest.run.id,'run ID',128);string(manifest.run.category,'category',256);
  const ids=new Set(),paths=new Set(),claims=new Set(manifest.claims.map(c=>c.id));
  if(claims.size!==manifest.claims.length)fail('INVALID_ARGUMENT','Duplicate capture claim ID');
  for(const p of manifest.payloads){
    string(p.id,'payload ID',128);string(p.path,'payload path');integer(p.bytes,'payload bytes');
    if(ids.has(p.id)||paths.has(p.path)||!hash.test(p.digest))fail('INVALID_ARGUMENT','Duplicate or invalid capture payload identity');
    ids.add(p.id);paths.add(p.path);
    if(!logicalPayloadPath(manifest,p.path))fail('INVALID_ARGUMENT','Unsafe capture payload path');
    if(p.kind==='tree'){
      integer(p.membership.files,'membership count');
      if(p.membership.pages.length>16||p.membership.files>1024||p.membership.files<p.membership.pages.length||p.membership.files>p.membership.pages.length*64)fail('LIMIT_EXCEEDED','Capture tree exceeds 16 pages of 64 members or declares inconsistent coverage');
      for(const [index,page] of p.membership.pages.entries())if(page.index!==index||!hash.test(page.digest)||page.record.systemId!==manifest.target.systemId||page.record.contextId!==manifest.target.contextId)fail('IDENTITY_CONFLICT','Capture membership page order or scope differs');
      if(p.digest!==captureTreeDigest(p))fail('IDENTITY_CONFLICT','Capture tree digest differs from its exact membership declaration');
    }else {if(!core.captureDeclaration(p))fail('INVALID_ARGUMENT','Capture representation needs distinct recovery and attributable evidence');referenceDeclaration(p,manifest);}
  }
  for(const p of manifest.payloads){
    if(!core.textSubset(p.dependencies,[...ids])||!core.textSubset(p.requiredBy,[...claims]))fail('INVALID_ARGUMENT','Capture dependency/claim identity is unavailable');
  }
  for(const claim of manifest.claims){string(claim.id,'claim ID',128);if(!core.textSubset(claim.payloadIds,[...ids]))fail('INVALID_ARGUMENT','Claim references an unknown payload');}
  // A claim may preserve a historical observation with an explicit limitation,
  // but retirement must never masquerade as directly accessible evidence.
  for(const p of manifest.payloads)if(!core.captureProtectedAvailability(p.kind,p.availability.kind)&&!(p.kind==='world'&&manifest.formatVersion>=3&&manifest.taskWorlds?.some(world=>p.path.startsWith(world.root+'/'))&&p.availability.kind==='intentionally-retired'))fail('FORBIDDEN','Protected capture payloads cannot be minimized by this protocol');
  if(manifest.formatVersion>=2){
    if(core.captureSum(manifest.payloads.map(p=>p.kind==='tree'?p.membership.files:1))>4096)fail('LIMIT_EXCEEDED','Capture disposition exceeds 4096 total member files');
    for(const p of manifest.payloads)if(manifest.payloads.some(other=>other!==p&&(within(p.path,other.path)||within(other.path,p.path))))fail('IDENTITY_CONFLICT','Capture root payload paths overlap');
  }
  return manifest;
}

function validateMembershipPage(page,manifest,tree,descriptor){
  if(page?.formatVersion!==1)fail('UNSUPPORTED_VERSION','Unsupported capture membership page version; preserve its exact state');
  validateSurface('CaptureMembershipPage',page);
  if(Buffer.byteLength(canonical(page))>65536)fail('LIMIT_EXCEEDED','Capture membership page exceeds 65536 bytes');
  if(page.formatVersion!==1||!core.sameValue(page.target,manifest.target)||page.treeId!==tree.id||page.root!==tree.path||page.index!==descriptor.index||digest(page)!==descriptor.digest)fail('IDENTITY_CONFLICT','Capture membership page identity differs');
  if(!page.members.length||page.members.length>64)fail('LIMIT_EXCEEDED','Capture membership pages contain 1–64 regular-file declarations');
  const ids=new Set(),paths=new Set(),claims=manifest.claims.map(claim=>claim.id);
  for(const p of page.members){
    string(p.id,'member ID',128);string(p.path,'member path');integer(p.bytes,'member bytes');
    if(ids.has(p.id)||paths.has(p.path)||!hash.test(p.digest)||!within(p.path,tree.path)||p.path.includes('\\')||p.path.includes(String.fromCharCode(0))||p.path.split('/').some(part=>!part||part==='.'||part==='..'))fail('IDENTITY_CONFLICT','Capture member identity/path is invalid or outside its tree');
    if(!core.captureDeclaration(p)||!core.captureProtectedAvailability(p.kind,p.availability.kind)&&!(p.kind==='world'&&manifest.formatVersion>=3&&manifest.taskWorlds?.some(world=>p.path.startsWith(world.root+'/'))&&p.availability.kind==='intentionally-retired')||!core.textSubset(p.requiredBy,claims))fail('FORBIDDEN','Capture member declaration loses protected or unknown support');
    referenceDeclaration(p,manifest);
    ids.add(p.id);paths.add(p.path);
  }
  return page;
}
/** Read only one referenced page under current graph authority. Never list a filesystem tree. */
async function membershipPage(manifest,tree,descriptor,domain,supplied=new Map()){
  let page=supplied.get(descriptor.record.id)?.page,basis;
  if(!page){
    const item=await graphRecord(domain,manifest.target.contextId,descriptor.record.id);
    if(item.record.value.kind!=='atom'||!supportedCaptureSchema(manifest,item.record.value.schema,true))fail('UNSUPPORTED_VERSION','Capture membership schema is unavailable');
    page=item.record.value.value;
    basis={ref:item.record.ref,digest:item.record.digest,supportDigest:digest(item.support)};
  }
  return {page:validateMembershipPage(page,manifest,tree,descriptor),basis};
}
/** Complete bounded metadata frontier for admission; these declarations grant no host effects. */
export async function captureFrontier(manifest,domain,suppliedPages=[]){
  validateCaptureManifest(manifest);
  if(suppliedPages.length>16)fail('LIMIT_EXCEEDED','One publication supplies at most 16 new membership pages');
  const supplied=new Map(suppliedPages.map(item=>[item.id,item]));if(supplied.size!==suppliedPages.length||supplied.has(manifest.id))fail('IDENTITY_CONFLICT','Capture publication record identities overlap');
  const referenced=new Set(manifest.payloads.flatMap(p=>p.kind==='tree'?p.membership.pages.map(page=>page.record.id):[]));
  if(suppliedPages.some(item=>!uuid.test(item.id)||!referenced.has(item.id)))fail('INVALID_ARGUMENT','Publication supplies an unreferenced membership page');
  const flat=[],basis=[],pages=[],ids=new Set(manifest.payloads.map(p=>p.id)),paths=new Set(manifest.payloads.map(p=>p.path));
  for(const payload of manifest.payloads){
    if(payload.kind!=='tree'){flat.push(payload.availability.kind==='referenced'?{...payload,dependencies:[...new Set([...payload.dependencies,payload.availability.sourceId])]}:payload);continue;}
    const members=[];
    for(const descriptor of payload.membership.pages){
      const observed=await membershipPage(manifest,payload,descriptor,domain,supplied),page=observed.page;
      pages.push({treeId:payload.id,descriptor,page});
      if(observed.basis)basis.push(observed.basis);
      for(const member of page.members){
        if(ids.has(member.id)||paths.has(member.path))fail('IDENTITY_CONFLICT','Capture membership repeats an identity or path');
        ids.add(member.id);paths.add(member.path);members.push({...member,parentTree:payload.id,dependencies:[...new Set([...member.dependencies,...payload.dependencies,...(member.availability.kind==='referenced'?[member.availability.sourceId]:[])])],requiredBy:[...new Set([...member.requiredBy,...payload.requiredBy,...manifest.claims.filter(claim=>claim.payloadIds.includes(payload.id)).map(claim=>claim.id)])]});
      }
    }
    if(members.length!==payload.membership.files||core.captureSum(members.map(member=>member.bytes))!==payload.bytes)fail('IDENTITY_CONFLICT','Capture membership count or byte coverage differs');
    flat.push({...payload,dependencies:[...new Set([...payload.dependencies,...members.map(member=>member.id)])]},...members);
  }
  for(const member of flat){
    if(!core.textSubset(member.dependencies,[...ids]))fail('NOT_FOUND','Required member dependency is outside the complete capture frontier');
    if(member.availability.kind==='referenced'){
      const reference=member.availability,source=flat.find(value=>value.id===reference.sourceId);
      if(!source||source.path!==reference.path||source.digest!==member.digest||source.bytes!==member.bytes||!['present','exact-shared'].includes(source.availability.kind)||!member.dependencies.includes(source.id))fail('IDENTITY_CONFLICT','Capture recovery reference has no matching independent retained source');
    }
  }
  return {payloads:flat,basis,pages};
}
export function readCaptureHead(root,target){
  const dir=captureDirectory(root,target),path=join(dir,'current.json');if(!optionalStat(path))return;
  return captureHead(readPrivateJson(path,8192),target);
}
/** Cooperative scope exclusion. A local lock is never an assertion about external writers. */
export function captureLock(root,target,{operationDigest,reconcile=false}={}){
  const dir=captureDirectory(root,target,{create:true}),path=join(dir,'scope.lock'),value={formatVersion:1,pid:process.pid,id:randomUUID(),target,...(operationDigest?{operationDigest}:{})};
  if(optionalStat(path)&&reconcile&&operationDigest){const old=storedLock(readPrivateJson(path,8192));if(core.captureLockReclaim(old,target,operationDigest,retired(old.pid)))unlinkSync(path);}
  try{publishPrivate(path,canonical(value)+'\n');}
  catch(e){if(e.code!=='EEXIST')throw e;fail('IDENTITY_CONFLICT','Another or interrupted capture operation owns this scope; reconcile only its exact bound request after observed owner retirement');}
  const lease=Object.freeze({});leases.set(lease,{root:resolve(root),value});
  const release=()=>{const actual=storedLock(readPrivateJson(path,8192));if(canonical(actual)!==canonical(value))fail('IDENTITY_CONFLICT','Capture scope lock changed; preserve it');unlinkSync(path);leases.delete(lease);};
  Object.defineProperty(release,'lease',{value:lease});return release;
}
/** Settle only this completed operation's retired cooperative controller lock.
 * Reconciliation still requires serialized operator custody; this is no OS lease. */
export function settleCaptureLock(root,target,operationDigest){
  const path=join(captureDirectory(root,target),'scope.lock');if(!optionalStat(path))return;
  const old=storedLock(readPrivateJson(path,8192));if(core.captureLockReclaim(old,target,operationDigest,retired(old.pid)))captureLock(root,target,{operationDigest,reconcile:true})();
}
async function graphRecord(domain,contextId,id){
  const q=await domain('graph.query',{contextId,selector:{ids:[id],assertionStatus:'asserted'},limit:1});
  const item=q.items.find(x=>x.record.ref.id===id);if(!item)fail('NOT_FOUND','Capture manifest is not currently accessible');return item;
}
export async function historicalCapture(target,selection,domain){
  if(!selection?.record||Object.keys(selection.record).sort().join(',')!=='contextId,id,systemId'||!uuid.test(selection.record.id)||!hash.test(selection.digest))fail('INVALID_ARGUMENT','Select an exact historical capture record and digest');
  if(selection.record.systemId!==target.systemId||selection.record.contextId!==target.contextId)fail('FORBIDDEN','Historical capture selection is outside its current target authority');
  const item=await graphRecord(domain,target.contextId,selection.record.id),record=item.record.value;
  if(record.kind!=='atom'||!supportedCaptureSchema(record.value,record.schema))fail('UNSUPPORTED_VERSION','Historical capture schema is not supported');
  const manifest=validateCaptureManifest(record.value);
  if(digest(manifest)!==selection.digest||canonical(manifest.target)!==canonical(target))fail('IDENTITY_CONFLICT','Historical capture identity differs');
  return {manifest,head:{digest:selection.digest,record:selection.record,generation:manifest.generation},recordDigest:item.record.digest,support:item.support};
}
export async function retainedCapture(root,target,domain){
  const head=readCaptureHead(root,target);if(!head)return;
  const item=await graphRecord(domain,target.contextId,head.record.id),record=item.record.value;
  if(record.kind!=='atom'||!supportedCaptureSchema(record.value,record.schema))fail('UNSUPPORTED_VERSION','Capture manifest schema is not supported by this installed build');
  const manifest=validateCaptureManifest(record.value);
  if(digest(manifest)!==head.digest||manifest.generation!==head.generation||canonical(manifest.target)!==canonical(target))fail('IDENTITY_CONFLICT','Capture pointer and admitted immutable manifest differ');
  const snapshot=readPrivateJson(join(captureDirectory(root,target),head.generation+'-'+head.digest.slice(7)+'.json'),maximumManifestBytes+4096);
  if(canonical(snapshot)!==canonical({manifest,digest:head.digest,record:head.record}))fail('IDENTITY_CONFLICT','Retained capture representation differs');
  return {head,manifest,support:item.support,recordDigest:item.record.digest};
}
function lifecycleRead(root,target){
  const dir=captureDirectory(root,target),path=join(dir,'lifecycle-pending.json');if(!optionalStat(path))return;
  const pending=readPrivateJson(path,8192);storedVersion(pending,'pending lifecycle');privateRecord(pending,['formatVersion','planDigest'],[],'pending lifecycle');
  if(!hash.test(pending.planDigest))fail('IDENTITY_CONFLICT','Pending lifecycle identity is invalid');
  const stem='lifecycle-'+pending.planDigest.slice(7),controllerPath=join(dir,stem+'.controller.json'),journalPath=join(dir,stem+'.journal.json'),packet={planDigest:pending.planDigest,state:'pending',controllerPath,journalPath,completedItems:0,files:0,limitations:['Pending maintenance is not a completed availability publication. Reconcile the exact retained controller plan; preserve its guard, journal and any original quarantine.']};
  try{
    const controller=readPrivateJson(controllerPath,2097152);validateSurface('CaptureLifecyclePlan',controller.plan);
    if(controller.formatVersion!==2||digest(controller.plan)!==pending.planDigest||!sameTarget(controller.plan.target,target))fail('IDENTITY_CONFLICT','Pending lifecycle controller differs');
    packet.files=controller.plan.items.length;
    if(optionalStat(journalPath)){
      const journal=readPrivateJson(journalPath,524288);
      if(journal.formatVersion!==2||journal.planDigest!==pending.planDigest||!plain(journal.items)||Object.entries(journal.items).some(([key,item])=>!/^\d+$/.test(key)||String(Number(key))!==key||Number(key)>=packet.files||!['preparing','prepared','quarantined','purging','complete'].includes(item.phase)))fail('UNSUPPORTED_VERSION','Pending lifecycle journal needs an explicit compatible reader');
      packet.completedItems=Object.values(journal.items).filter(item=>item.phase==='complete').length;
    }
    if(controller.result?.state==='complete')packet.state='complete';else if(controller.effects)packet.state='effects-complete';
  }catch(error){packet.state='unknown';packet.limitations.push(error.code??'Unavailable controller or journal');}
  return packet;
}
const sameTarget=(a,b)=>canonical(a)===canonical(b);
export async function captureRead(root,input,domain){
  validateBoundary('captures.read','input',input);
  const {target}=input;captureTarget(target);integer(input.maximumBytes??16384,'read budget',1024);if((input.maximumBytes??16384)>65536)fail('LIMIT_EXCEEDED','Capture read budget exceeds65536bytes');await domain('incident.get',{contextId:target.contextId,incidentId:target.incidentId});
  const current=await retainedCapture(root,target,domain);let selected=current;
  const packet={target,availability:current?'registered':'unregistered',payloads:[],omittedPayloadIds:[],omittedFields:[]};
  if(input.historical){
    if(!current)fail('NOT_FOUND','Historical capture selection requires a current registered target');
    if(input.includeLifecycle)fail('INVALID_ARGUMENT','Historical declarations and current lifecycle observations require separate reads');
    selected=await historicalCapture(target,input.historical,domain);packet.historical={currentManifestDigest:current.head.digest};
  }
  if(input.includeLifecycle)packet.lifecycle=lifecycleRead(root,target);
  if(packet.lifecycle===undefined)delete packet.lifecycle;
  if(!selected)return packet;
  const {head,manifest}=selected,budget=input.maximumBytes??16384;
  if(manifest.formatVersion>=4&&!input.cohort){
    const error=new DomainError('CAPABILITY_UNAVAILABLE','This disposition uses indexed cohorts. Select cohort:{} (CLI --cohort "{}") with a qualified current reader, or select an exact earlier disposition; older strict response shapes are not silently widened.');
    error.details={reason:'INDEXED_COHORT_READER_REQUIRED',path:'cohort',target,record:head.record,manifestDigest:head.digest,nextRead:{cohort:{}}};throw error;
  }
  let managedCohortScope;
  if(manifest.formatVersion===5&&!input.historical){
    if(manifest.namespaceMode!=='per-cohort')await admitManagedNamespace(manifest,target,domain);
    const {readCatalogueOperation}=await import('./capture-cohort-catalogue.mjs'),selectedOperation=readCatalogueOperation(root,target,manifest,input.cohort);
    if(selectedOperation){managedCohortScope={namespace:selectedOperation.managedNamespace};await admitManagedNamespace(managedCohortScope,target,domain);}
  }
  const cohortOverlay=!input.historical&&manifest.formatVersion>=4?(await import('./capture-cohorts.mjs')).cohortAvailability:undefined;
  const cohortObservations=new Map(),overlay=path=>cohortOverlay?.(root,target,manifest,payloadPath(root,target,path,manifest),cohortObservations);
  const indexedObservation=(value,fallback)=>!value?fallback:value.availability==='intentionally-retired'?'absent':value.availability==='unknown'?'absent':value.availability;
  Object.assign(packet,{generation:head.generation,manifestDigest:head.digest,record:head.record});
  if(input.includeHistory&&manifest.history)packet.history=manifest.history;
  if(input.cohort&&input.membership)fail('INVALID_ARGUMENT','Select a legacy membership page or an indexed cohort window');
  const ids=input.payloadIds??(input.cohort?[]:input.membership?[input.membership.payloadId]:manifest.payloads.map(x=>x.id)),payloads=ids.flatMap(id=>{const p=manifest.payloads.find(x=>x.id===id);if(!p&&!packet.history)fail('NOT_FOUND','Selected capture payload ID is unavailable');return p?[p]:[];});
  let members=[];
  if(input.membership){
    const tree=manifest.payloads.find(p=>p.id===input.membership.payloadId);integer(input.membership.page,'member page');
    if(tree?.kind!=='tree')fail('NOT_FOUND','Selected capture tree is unavailable');
    const descriptor=tree.membership.pages[input.membership.page];if(!descriptor)fail('NOT_FOUND','Selected membership page is unavailable');
    members=(await membershipPage(manifest,tree,descriptor,domain)).page.members;
    packet.membership={payloadId:tree.id,page:descriptor.index,pageDigest:descriptor.digest,record:descriptor.record,totalPages:tree.membership.pages.length,totalFiles:tree.membership.files,members:[],omittedMemberIds:members.map(p=>p.id)};
  }
  packet.omittedPayloadIds=[...ids];packet.omittedFields=['/manifest'];
  const fits=()=>core.resourceLessOrEqual(Buffer.byteLength(canonical(packet)),budget);
  if(!fits())fail('LIMIT_EXCEEDED','Capture metadata and omitted identities exceed the response budget');
  packet.manifest=manifest;packet.omittedFields=[];
  if(!fits()){delete packet.manifest;packet.omittedFields=['/manifest'];}
  for(const p of payloads){
    const actual=input.historical?undefined:optionalStat(payloadPath(root,target,p.path,manifest));
    if(actual&&(p.kind==='tree'?!actual.isDirectory():!actual.isFile()))fail('IDENTITY_CONFLICT','Capture payload filesystem kind differs from its declaration');
    const archive=!input.historical&&['packed','referenced'].includes(p.availability.kind)&&!actual?optionalStat(payloadPath(root,target,p.availability.path,manifest)):undefined,observation=input.historical?'historical-declaration':p.kind==='tree'?'membership-required':core.captureObservation(p.availability.kind,!!actual,!!archive?.isFile());
    const cohort=p.kind==='tree'?undefined:overlay(p.path);
    const prior=packet.omittedPayloadIds;packet.omittedPayloadIds=prior.filter(x=>x!==p.id);packet.payloads.push({id:p.id,path:p.path,declared:p.availability,observation:indexedObservation(cohort,observation),...(cohort?{cohort}:{})});
    if(!fits()){packet.payloads.pop();packet.omittedPayloadIds=prior;}
  }
  for(const member of members){
    const actual=input.historical?undefined:optionalStat(payloadPath(root,target,member.path,manifest));if(actual&&!actual.isFile())fail('IDENTITY_CONFLICT','Capture member is not a regular file');
    const archive=!input.historical&&['packed','referenced'].includes(member.availability.kind)&&!actual?optionalStat(payloadPath(root,target,member.availability.path,manifest)):undefined;
    const cohort=overlay(member.path);
    const previous=packet.membership.omittedMemberIds;packet.membership.omittedMemberIds=previous.filter(id=>id!==member.id);packet.membership.members.push({payload:member,observation:indexedObservation(cohort,input.historical?'historical-declaration':core.captureObservation(member.availability.kind,!!actual,!!archive?.isFile())),...(cohort?{cohort}:{})});
    if(!fits()){packet.membership.members.pop();packet.membership.omittedMemberIds=previous;}
  }
  if(input.cohort){
    const {readCaptureCohort}=await import('./capture-cohorts.mjs');
    const available=budget-Buffer.byteLength(canonical(packet))-16;
    packet.cohort=readCaptureCohort(root,target,input.cohort,selected,{maximumBytes:available,historical:!!input.historical,managedScope:managedCohortScope});
    if(!fits())fail('LIMIT_EXCEEDED','Indexed cohort response exceeds the selected total read budget');
  }
  return packet;
}
/** Existing kernel admission plus explicit private publication journal. No payload effects. */
export function completedCapturePublication(root,input){
  validateSurface('CapturePublication',input);
  const key=digest({contextId:input.contextId,idempotencyKey:input.idempotencyKey}),path=join(captureDirectory(root,input.manifest.target),'publication-'+key.slice(7)+'.json');
  if(!optionalStat(path))return;
  const journal=publicationJournal(readPrivateJson(path,maximumJournalBytes),input,digest(input));
  return journal.result?{...journal.result,replayed:true}:undefined;
}
export async function publishCapture(root,input,domain,{lease}={}){
  validateSurface('CapturePublication',input);const manifest=validateCaptureManifest(input.manifest),target=manifest.target;
  if(Buffer.byteLength(canonical(input))>maximumPublicationBytes)fail('LIMIT_EXCEEDED','Capture publication exceeds 524288 bytes; publish reusable pages in bounded graph batches first');
  if(input.contextId!==target.contextId)fail('INVALID_ARGUMENT','Capture publication context differs');
  await domain('incident.get',{contextId:target.contextId,incidentId:target.incidentId});
  let previous;
  if(manifest.history){const historical=await historicalCapture(target,manifest.history,domain);if(historical.manifest.generation!==manifest.history.generation)fail('IDENTITY_CONFLICT','Capture history generation differs from its admitted body');previous=historical.manifest;}
  if(manifest.formatVersion===5){
    if(manifest.namespaceMode!=='per-cohort')await admitManagedNamespace(manifest,target,domain);
    for(const summary of manifest.cohorts)if(!previous?.cohorts?.some(old=>canonical(old)===canonical(summary)))await admitManagedNamespace({namespace:summary.managedNamespace},target,domain);
  }
  string(input.idempotencyKey,'publication retry key',input.membershipPages?.length?111:121);integer(input.expectedRevision,'expected revision');
  const dir=captureDirectory(root,target,{create:true}),key=digest({contextId:input.contextId,idempotencyKey:input.idempotencyKey}),journalPath=join(dir,'publication-'+key.slice(7)+'.json'),identity=digest(input);
  const journal=optionalStat(journalPath)?publicationJournal(readPrivateJson(journalPath,maximumJournalBytes),input,identity):{formatVersion:1,input,identity,steps:{}};
  if(journal.identity!==identity)fail('IDEMPOTENCY_CONFLICT','Capture retry key names different content');
  if(journal.result){if(lease)borrowedLock(root,target,lease);else settleCaptureLock(root,target,identity);return {...journal.result,replayed:true};}
  await captureFrontier(manifest,domain,input.membershipPages??[]);
  const release=lease?borrowedLock(root,target,lease):captureLock(root,target,{operationDigest:identity,reconcile:true});
  try{
    const save=()=>{if(lease)borrowedLock(root,target,lease);const bytes=canonical(journal)+'\n';if(Buffer.byteLength(bytes)>maximumJournalBytes)fail('LIMIT_EXCEEDED','Capture publication journal exceeds its bounded recovery representation');replacePrivate(journalPath,bytes);};
    const before=readCaptureHead(root,target);
    if(!journal.initialized){
      const context=await domain('context.get',{contextId:input.contextId});if(context.revision!==input.expectedRevision)fail('REVISION_CONFLICT','Capture publication basis changed','refresh');
      const next=core.captureGeneration(manifest,before);if(next==='CaptureGenerationExhausted')fail('LIMIT_EXCEEDED','Capture generation is exhausted');if(next!=='CaptureGenerationReady')fail('REVISION_CONFLICT','Capture generation does not extend its current disposition','refresh');
      journal.before=before??null;journal.initialized=true;save();
    }
    async function step(name,method,build){
      const old=journal.steps[name];if(old?.result)return old.result;
      const request=old?.request??await build();if(!old){journal.steps[name]={request};save();}
      const result=await domain(method,request);journal.steps[name].result=result;save();return result;
    }
    if(!journal.schemas){
      journal.schemas={};
      for(const [name,membership]of [['schema',false],...(input.membershipPages?.length?[['membershipSchema',true]]:[])]){
        const selected=selectedSchema(manifest,journal,membership),surface=membership?'CaptureMembershipPage':manifestSurface(manifest),alternate={...selected,digest:digest(catalog.surfaceSchemas[surface])};
        let chosen=selected;
        // Existing context schemas have one immutable name/version binding.
        // Reuse its exact known encoding instead of redefining the version.
        if(!journal.steps[name]&&!journal.steps.record&&alternate.digest!==selected.digest){
          try{await domain('schema.get',{contextId:input.contextId,schema:selected});}
          catch(error){if(error.code!=='NOT_FOUND')throw error;try{await domain('schema.get',{contextId:input.contextId,schema:alternate});chosen=alternate;}catch(other){if(other.code!=='NOT_FOUND')throw other;}}
        }
        journal.schemas[name]=chosen;
      }
      save();
    }
    for(const [name,schema,document] of [['schema',selectedSchema(manifest,journal),schemaDocument(manifestSurface(manifest),selectedSchema(manifest,journal))],...(input.membershipPages?.length?[['membershipSchema',selectedSchema(manifest,journal,true),schemaDocument('CaptureMembershipPage',selectedSchema(manifest,journal,true))]]:[])]){
      const flag=name+'Present';
      if(journal.steps[name]){
        // Existence is not our receipt. An uncertain schema write must replay
        // its retained request before its accepted revision can be counted.
        await step(name,'schema.publish',async()=>{fail('INTERNAL','Retained capture schema request is missing');});
      }else if(!journal[flag]){
        try{await domain('schema.get',{contextId:input.contextId,schema});journal[flag]=true;save();}
        catch(e){if(e.code!=='NOT_FOUND')throw e;await step(name,'schema.publish',async()=>({contextId:input.contextId,expectedRevision:publicationRevision(input,journal),idempotencyKey:input.idempotencyKey+':'+name,schema,document}));}
      }
    }
    const ref={systemId:target.systemId,contextId:target.contextId,id:manifest.id};
    await step('record','graph.transact',async()=>{
      const request={contextId:input.contextId,expectedRevision:publicationRevision(input,journal),idempotencyKey:input.idempotencyKey+':record',changes:publicationChanges(input,publicationRecords(input,journal).map(()=>randomUUID()),journal)};
      if(Buffer.byteLength(canonical(request))>1048576)fail('LIMIT_EXCEEDED','Capture record batch exceeds the native 1 MiB frame');return request;
    });
    for(const record of publicationRecords(input,journal)){const item=await graphRecord(domain,target.contextId,record.id);if(canonical(item.record.value)!==canonical(record))fail('IDENTITY_CONFLICT','Capture immutable admission readback differs');}
    const current=readCaptureHead(root,target),value={manifest,digest:digest(manifest),record:ref};
    if(!core.capturePointer(current,journal.before,value.digest))fail('REVISION_CONFLICT','Capture pointer advanced; preserve the admitted earlier operation','reconcile');
    const generationPath=join(dir,manifest.generation+'-'+value.digest.slice(7)+'.json');
    if(optionalStat(generationPath)){if(canonical(readPrivateJson(generationPath,maximumManifestBytes+4096))!==canonical(value))fail('IDENTITY_CONFLICT','Capture generation publication differs');}
    else publishPrivate(generationPath,canonical(value)+'\n');
    replacePrivate(join(dir,'current.json'),canonical({formatVersion:1,target,generation:manifest.generation,digest:value.digest,record:ref})+'\n');
    journal.result={target,generation:manifest.generation,digest:value.digest,record:ref,replayed:false};save();return journal.result;
  }finally{release();}
}

/** Selection is about runnable generations, never deletion or a complete dependency proof. */
export function selectCaptureRuns(manifests){
  for(const manifest of manifests)validateCaptureManifest(manifest);return core.captureRuns(manifests);
}
