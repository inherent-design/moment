import {compactReturn,selectRead} from './workspace-return.mjs';
import {samePin} from './evidence-records.mjs';
import {assessMatrix} from './matrix-assessment.mjs';
import {workspaceTimeline,inContinuation,isWorkHead} from './workspace-timeline.mjs';
import {basisReference,supportChanged} from './work-support.mjs';
import {compositionFresh} from './semantic-core.mjs';
import {workspaceDirectory} from './workspace-index.mjs';
import {workLabel} from './work-summary.mjs';
import {captureRead,retainedCapture} from './captures.mjs';
import {publishHousekeeping,readHousekeeping} from './housekeeping-records.mjs';
import { join } from 'node:path';
import { inspectHome } from './home.mjs';
import { identifyProject,associatedProjectIds } from './projects.mjs';
import {registerProject} from './project-registration.mjs';
import { createClient } from './client.mjs';
import { readCredential } from './credentials.mjs';
import { createService } from './service.mjs';
import { catalog, catalogIdentity, bindingMap, discoverBindings, exposedOperations, validateBoundary } from './bindings.mjs';
import { validateInput } from './validation.mjs';
import { managedMethods } from './operations.mjs';
import { canonical, fail, failReadBudget, DomainError, resultError } from './json.mjs';

const notFound=()=>fail('NOT_FOUND','Selected work is not accessible');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Adapter routing is explicit; no connection-global current incident or actor. */
export function createManaged({root,credentialFile=process.env.MOMENT_CREDENTIAL_FILE,profile='continuity',service=createService({root,credentialFile})}={}) {
  async function session() {
    const ready=await service.ensure();if(!ready.ok) throw Object.assign(new DomainError(ready.error.code,ready.error.message,ready.error.retry),{details:ready.error.details});
    let credential;
    try {credential=readCredential(credentialFile??join(ready.value.home,'runtime/owner.json'));}
    catch {fail('UNAUTHENTICATED','Selected credential is unavailable; no owner fallback');}
    return connectedSession(ready.value.home,{token:credential.token});
  }
  return {call:adapter(profile,session),service};
}

async function connectedSession(root,options) {
  const home=inspectHome({override:root});
  if(!home.registry)fail('NOT_FOUND','Select an initialized Moment home');
  const client=createClient(home.root,options);
  const domain=async(method,input,onReadGuard)=>{
    const connection=onReadGuard?createClient(home.root,{...options,onReadGuard}):client;
    const result=await connection.call(method,input);
    if(!result.ok) throw Object.assign(new DomainError(result.error.code,result.error.message,result.error.retry),{details:result.error.details});
    return result.value;
  };
  const description=await domain('system.describe',{protocolVersion:'0.1'});
  if(description.catalog?.digest!==catalogIdentity.digest || !description.principalId) fail('UNSUPPORTED_VERSION','Service cannot supply this catalog and authenticated attribution');
  if(description.systemId!==home.registry.systemId)fail('IDENTITY_CONFLICT','The service and selected Moment home disagree');
  return {home,domain,description};
}

// The public client requires an existing service. Only the managed host
// and bridge above may ask the lifecycle port to start one.
export function callConnected(root,options,operation,input) {
  return adapter('operator',()=>connectedSession(root,options))(operation,input);
}

function adapter(profile,session) {
  const exposed=exposedOperations(profile);
  async function attach(s,input) {
    const {home,domain,description}=s,projects=home.registry.projects;
    if(input.directory){
      if(Object.keys(input).length!==1)fail('INVALID_ARGUMENT','Request local names separately from work selection');
      if(profile!=='operator'||description.grants)fail('FORBIDDEN','Local names require an operator request with the local owner credential');
      const result=workspaceDirectory(home,input.directory);
      const current=await domain('system.describe',{protocolVersion:'0.1'});
      if(current.grants||current.principalId!==description.principalId||current.instanceId!==description.instanceId||
         current.systemId!==description.systemId||current.catalog?.digest!==catalogIdentity.digest)
        fail('REVISION_CONFLICT','Connection changed while reading the directory. Start a fresh search.','refresh');
      return result;
    }
    if(input.incidentCursor!==undefined&&(!input.incidentCursor||!input.contextId||input.incidentId))
      fail('INVALID_ARGUMENT','Continue the work list with its contextId and incidentCursor, without an incidentId');
    const accessible=async id=>{
      try { return await domain('context.get',{contextId:id}); }
      catch(error) { if(['NOT_FOUND','FORBIDDEN','POLICY_INDETERMINATE'].includes(error.code)) return;throw error; }
    };
    const projectById=id=>projects.find(p=>p.id===id);
    if(input.projectId && !projectById(input.projectId)) notFound();
    const name=input.browse?.projectName;
    if(input.browse&&input.incidentId||name&&(input.projectId||input.location))
      fail('INVALID_ARGUMENT','Browse before selecting an incident. Use one project name instead of a checkout or project ID.');
    if(name&&description.grants)notFound();
    let projectIds=name?projects.filter(p=>p.label===name).map(p=>p.id):input.projectId?[input.projectId]:undefined;
    if(name&&!projectIds.length)notFound();
    let unresolvedLocation=!!name&&projectIds.length!==1,basis=projectIds?'project':'context';
    if(input.location) {
      const identified=identifyProject(home.registry,input.location);
      const ids=identified.status==='matched'?[identified.projectId]:identified.candidateIds??[];
      if(projectIds && !projectIds.every(id=>ids.includes(id))) fail('INVALID_ARGUMENT','Project and location selectors disagree');
      projectIds=projectIds??ids;unresolvedLocation=identified.status!=='matched';
      basis=identified.basis;
    }
    if(!input.contextId&&!projectIds&&!input.incidentId) return {kind:'needs_selection',reason:'no_context',candidates:[],more:false};
    let ids;
    if(input.contextId) ids=[input.contextId];
    else if(projectIds) ids=projectIds.flatMap(id=>projectById(id)?.contextIds??[]);
    else ids=description.grants?Object.keys(description.grants):projects.flatMap(p=>p.contextIds??[]);
    ids=[...new Set(ids)].filter(id=>typeof id==='string' && uuid.test(id));
    if(ids.length>256) fail('LIMIT_EXCEEDED','Context selection exceeds its bounded candidate set; select a context explicitly');
    const contexts=[];
    for(const id of ids) {
      const context=await accessible(id);
      if(context) contexts.push(context);
      else if(input.contextId) notFound();
    }

    const options=[];
    for(const context of contexts) {
      const links=projectIds&&new Set(associatedProjectIds(home,context.id));
      const associated=projectIds?.filter(id=>links.has(id)&&projectById(id)?.contextIds?.includes(context.id));
      if(projectIds && !associated.length){
        if(input.contextId)fail('INVALID_ARGUMENT','Context and project associations disagree');
        continue;
      }
      let incident;
      if(input.incidentId) {
        try { incident=await domain('incident.get',{contextId:context.id,incidentId:input.incidentId}); }
        catch(error) { if(['NOT_FOUND','FORBIDDEN','POLICY_INDETERMINATE'].includes(error.code)) continue;throw error; }
      }
      if(input.browse&&unresolvedLocation&&!description.grants&&associated?.length>1){
        // A single shared context cannot disambiguate two registrations.
        for(const id of associated)options.push({contextId:context.id,projectId:id,...workLabel(projectById(id).label)});
        if(options.length>20)break;
        continue;
      }
      const projectId=associated?.length===1?associated[0]:undefined;
      options.push({contextId:context.id,...(incident?{incidentId:incident.ref.id}:{}),...(projectId?{projectId}:{}),...workLabel(incident?.value.purpose??context.label)});
    }
    if(input.incidentId && !options.length) notFound();
    const selection=(reason,candidates)=>({kind:'needs_selection',reason,candidates:candidates.slice(0,20),more:candidates.length>20});
    if(!options.length) return selection('no_context',[]);
    if(unresolvedLocation) return selection('ambiguous_project',options);
    if(options.length>1) return selection(projectIds?.length>1?'ambiguous_project':'ambiguous_context',options);
    const selected=options[0];
    if(input.browse){
      const {contextId,projectId}=selected,{query,state,limit=8}=input.browse;
      const page=await domain('incident.list',{contextId,view:'workspace',limit,
        browse:{...(query?{query}:{}),...(state?{state}:{}),...(projectId?{projectId}:{})},
        ...(input.incidentCursor?{cursor:input.incidentCursor}:{})});
      const grant=description.grants?.[contextId];
      const latest=await domain('context.get',{contextId});
      const current=await domain('system.describe',{protocolVersion:'0.1'});
      if(page.systemId!==description.systemId||page.contextId!==contextId||page.projectId!==projectId||
        latest.revision!==page.snapshotRevision||current.systemId!==description.systemId||
        current.instanceId!==description.instanceId||current.principalId!==description.principalId||
        current.catalog?.digest!==catalogIdentity.digest||canonical(current.grants?.[contextId]??null)!==canonical(grant??null))
        fail('REVISION_CONFLICT','Workspace changed during discovery. Start a fresh search.','refresh');
      if(projectId){
        const after=inspectHome({override:home.root});
        if(canonical(home.registry)!==canonical(after.registry??null)||!associatedProjectIds(after,contextId).includes(projectId))
          fail('REVISION_CONFLICT','Project routing changed during discovery. Start a fresh search.','refresh');
      }
      return {kind:'workspace',basis,principalId:current.principalId,...(grant?{grant}:{}),catalog:catalogIdentity,page};
    }
    if(!selected.incidentId) {
      const incidents=await domain('incident.list',{contextId:selected.contextId,statuses:['open','resting'],view:'summary',limit:20,...(input.incidentCursor?{cursor:input.incidentCursor}:{})});
      if(input.incidentCursor || incidents.items.length>1 || incidents.nextCursor) return {
        kind:'needs_selection',reason:'ambiguous_incident',snapshotRevision:incidents.snapshotRevision,
        candidates:incidents.items.map(({ref,status,label,labelTruncated})=>({...selected,incidentId:ref.id,status,label,labelTruncated})),
        more:!!incidents.nextCursor,...(incidents.nextCursor?{nextCursor:incidents.nextCursor}:{})
      };
      if(incidents.items.length===1) selected.incidentId=incidents.items[0].ref.id;
    }
    const {label,labelTruncated,...target}=selected;
    return {kind:'attached',attachment:{...target,systemId:description.systemId,principalId:description.principalId,...(description.grants?.[target.contextId]?{grant:description.grants[target.contextId]}:{}),catalog:catalogIdentity}};
  }
  async function read(s,input,beforeRecheck,onReadGuard,assessment) {
    const {domain,description,home}=s,{target}=input;
    if(target.systemId!==description.systemId) notFound();
    const context=await domain('context.get',{contextId:target.contextId});
    function checkProject(selected) {
      if(target.projectId && (selected.registry?.systemId!==target.systemId || !selected.registry.projects.some(p=>p.id===target.projectId && p.contextIds?.includes(target.contextId)) ||
          !associatedProjectIds(selected,target.contextId).includes(target.projectId))) notFound();
    }
    checkProject(home);
    const incident=target.incidentId?await domain('incident.get',{contextId:target.contextId,incidentId:target.incidentId}):undefined;
    const attachment={...target,principalId:description.principalId,...(description.grants?.[target.contextId]?{grant:description.grants[target.contextId]}:{}),catalog:catalogIdentity};
    // Each part of this packet takes an independent authenticated socket.
    // Discard the whole selection if its scope or authority moved in between.
    const guard=input.select?await selectRead(domain,description,attachment,context,incident,input.select):undefined;
    async function finish(result=packet) {
      // Only the local bridge supplies this observation. Leave the last
      // context and authority reads inside the receiver's measured interval.
      beforeRecheck?.();
      const observation=await guard?.recheck();
      const latest=await domain('context.get',{contextId:target.contextId},onReadGuard);
      if(latest.revision!==context.revision)
        fail('REVISION_CONFLICT','Context changed during selection. Refresh the context.','refresh');
      const current=await domain('system.describe',{protocolVersion:'0.1'});
      if(current.systemId!==description.systemId || current.instanceId!==description.instanceId ||
         current.catalog?.digest!==catalogIdentity.digest || current.principalId!==description.principalId ||
         canonical(current.grants?.[target.contextId]??null)!==canonical(attachment.grant??null))
        fail('REVISION_CONFLICT','Connection changed during selection. Refresh the attachment.','refresh');
      if(target.projectId) checkProject(inspectHome({override:home.root}));
      guard?.finish(observation,latest,current);
      return result;
    }
    // This recognizes the one immutable server instruction, never a grant,
    // a project guideline, an assessment, or a cached workspace selection.
    const directives=bindingMap.get('workspace.read').directives;
    const reuse=directives.length===1&&input.knownDirectiveDigest===directives[0].digest;
    const instructions=reuse?{reusedDigest:input.knownDirectiveDigest,directives}:{text:catalog.instructions,directives};
    const packet={attachment,context,...(incident?{incident}:{}),records:[],messages:[],omittedRefs:[],instructions,catalog:catalogIdentity};
    if(guard)packet.selection=guard.selection;
    if(target.incidentId&&!assessment){try{const retained=await retainedCapture(home.root,{systemId:target.systemId,contextId:target.contextId,incidentId:target.incidentId},domain);if(retained)packet.captureDisposition={availability:'registered',generation:retained.head.generation,manifestDigest:retained.head.digest,record:retained.head.record};}catch(error){if(!(error instanceof DomainError))throw error;packet.captureDisposition={availability:'unavailable',reason:error.code};}}
    const maximumBytes=input.maximumBytes??16384,limit=input.limit??20;
    const size=()=>Buffer.byteLength(canonical(packet));
    const budgetFailure=message=>{
      failReadBudget(size()>65536?'Selected metadata exceeds 65536 bytes. Request the context alone or narrow the selected references.':message+' (minimum '+size()+' bytes, maximum 65536)',{operation:'workspace.read',maximumBytes,requiredBytes:size(),maximumAllowedBytes:65536,recovery:{operation:'workspace.read',target,contextOnlyTarget:{systemId:target.systemId,contextId:target.contextId,...(target.projectId?{projectId:target.projectId}:{})},select:'Use detailRefs for the required reference. If incident metadata itself exceeds the ceiling, use contextOnlyTarget with known detailRefs, or the authorized native incident.get/graph.query/control.get reader. These routes retain their own authority and transport bounds.'}});
    };
    const local=ref=>{if(ref.systemId!==target.systemId || ref.contextId!==target.contextId) notFound();};
    const query=async refs=>{
      refs.forEach(local);
      return domain('graph.query',{contextId:target.contextId,selector:{ids:refs.map(ref=>ref.id),assertionStatus:'any'},limit:100});
    };
    const checked=new Map();let dependencyChecks=0;
    async function resolveReference(ref) {
      local(ref);
      if(checked.has(ref.id)) {const previous=checked.get(ref.id);if(previous.error)throw previous.error;return previous;}
      if(++dependencyChecks>256) fail('LIMIT_EXCEEDED','Dependency admission exceeds the bounded context packet; request fewer records');
      let found;
      const item=(await query([ref])).items.find(item=>item.record.ref.id===ref.id);
      if(item)found={field:'records',item};
      else {
        // NOT_FOUND permits trying another namespace, never another credential.
        try{found={field:'controls',item:await domain('control.get',{contextId:target.contextId,ref})};}
        catch(error){if(!['NOT_FOUND','FORBIDDEN'].includes(error.code))throw error;}
        if(!found)try{found={field:'referencedIncidents',item:await domain('incident.get',{contextId:target.contextId,incidentId:ref.id})};}
        catch(error){if(['FORBIDDEN','NOT_FOUND'].includes(error.code))notFound();throw error;}
      }
      checked.set(ref.id,found);
      try{if(found.field==='records')await dependencies(found.item);}
      catch(error){checked.set(ref.id,{error});throw error;}
      return found;
    }
    const readable=ref=>resolveReference(ref);
    async function dependencies(item) {
      if(item.record.value.kind==='relation') for(const ref of Object.values(item.record.value.roles).flat()) await readable(ref);
      for(const support of item.support) for(const ref of support.assertion.value.evidence.sources) await readable(ref);
    }
    const original=input.select?.original;
    if(original&&(!input.select.expected||input.detailRefs||input.timeline||input.includeMessages))
      fail('INVALID_ARGUMENT','Use select.original with the same expected selection alone.');
    if(input.select&&input.timeline?.throughRevision!==undefined)
      fail('INVALID_ARGUMENT','Request a historical cutoff separately from a current selection.');
    const sole=incident?.value.continuation.length===1&&incident.value.continuation[0];
    if(assessment||original){
      const resolved=sole&&await resolveReference(sole);
      const current=resolved?.field==='records'&&compactReturn(incident,resolved.item);
      if(current?.state!=='recorded')fail('REVISION_CONFLICT','Read one current, undisputed return point before selecting its evidence.','refresh');
      const pin=original??assessment.candidate;
      const pins=original?[current.source,current.point.previous,...current.point.sources]:current.point.sources;
      if(!pins.some(p=>p&&p.id===pin.id&&p.revision===pin.revision&&p.digest===pin.digest))notFound();
      const lookup=async id=>{
        const {field,item}=await resolveReference({systemId:target.systemId,contextId:target.contextId,id});
        if(field!=='records'||item.record.value.kind!=='atom')notFound();
        return item;
      };
      if(assessment){
        if(assessment.witness&&!pins.some(p=>p&&p.id===assessment.witness.id&&p.revision===assessment.witness.revision&&p.digest===assessment.witness.digest))notFound();
        const result=await assessMatrix(assessment,packet.selection,current,lookup);
        return finish(result);
      }
      if(!samePin(original,(await lookup(original.id)).record))
        fail('IDENTITY_CONFLICT','The selected original differs from its recorded pin.');
      packet.returnPoint=current;
    }
    const explicit=original?[{systemId:target.systemId,contextId:target.contextId,id:original.id}]:input.detailRefs??[];
    if(input.timeline){
      const selection=input.timeline;
      if(input.includeMessages)fail('INVALID_ARGUMENT','Read messages separately from a timeline');
      if(selection.expectedRevision!==undefined&&selection.expectedRevision!==context.revision)fail('REVISION_CONFLICT','Timeline context changed. Refresh the selection.','refresh');
      const refs=explicit.length?explicit:incident?.value.continuation??[];
      if(!refs.length&&incident)fail('INVALID_ARGUMENT','This incident has no continuation. Read the incident without timeline or supply known detailRefs.');
      if(!refs.length||refs.length>32)fail('INVALID_ARGUMENT','Select 1 to 32 timeline detailRefs or a bounded incident continuation');
      const items=[];
      for(const ref of refs){
        const resolved=await resolveReference(ref);
        if(!items.includes(resolved))items.push(resolved);
      }
      // A resume index may quote a recorded action. Recheck the selected
      // head's explicit local basis before pagination, without adding
      // source bodies to the response or consulting a broader credential.
      let contested;
      if(selection.question==='resume' && selection.throughRevision===undefined && incident) {
        const heads=items.filter(({field,item})=>field==='controls' && isWorkHead(item.value) && inContinuation(item,incident));
        if(heads.length===1 && heads[0].item.revision===incident.revision) {
          const head=heads[0].item,actual=[];
          for(const {key} of head.value.basis) {
            const {field,item}=await resolveReference(basisReference(key,head.value.work));
            const stored=field==='records'?item.record:item;
            actual.push({key,revision:stored.digest});
            if(field==='records' && supportChanged(head,item.support))contested=head.ref.id;
          }
          if(!compositionFresh(head.value.basis,actual))contested=head.ref.id;
        }
      }
      const timeline=workspaceTimeline(selection,context.revision,items,incident,contested);
      const entries=timeline.entries;
      timeline.entries=[];packet.timeline=timeline;
      // A recording cutoff is not a reconstruction of a prior incident value.
      if(selection.throughRevision!==undefined&&incident?.revision>selection.throughRevision)delete packet.incident;
      packet.omittedRefs=entries.map(e=>e.ref);
      if(selection.originalId){
        const entry=entries.find(e=>e.ref.id===selection.originalId);
        if(!entry)notFound();
        const {field,item}=checked.get(entry.ref.id);
        packet[field]??=[];packet[field].push(item);
      }
      if(size()>maximumBytes)budgetFailure('Timeline metadata and omission references exceed the byte budget');
      for(const entry of entries){
        if(timeline.entries.length===limit)break;
        const prior=packet.omittedRefs;
        packet.omittedRefs=prior.filter(ref=>ref.id!==entry.ref.id);
        timeline.entries.push(entry);
        if(size()>maximumBytes){
          if(entry.ref.id===selection.originalId)budgetFailure('Requested original and timeline entry exceed the byte budget');
          if(entry.handoff&&(selection.focusId===entry.ref.id||timeline.selectedHeads===1)&&!selection.originalId)
            budgetFailure('The implementation handoff exceeds the byte budget. Select the head alone or request a larger maximumBytes');
          timeline.entries.pop();packet.omittedRefs=prior;
        }
      }
      return finish();
    }
    // Check all explicit access before any byte/record omission, including entries
    // beyond the selected page. Never silently turn denied detail into omission.
    const details=[];
    for(const ref of explicit) {
      const resolved=await resolveReference(ref);
      if(resolved.field==='records') await dependencies(resolved.item);
      details.push({ref,...resolved});
    }
    const continuation=(original?[]:incident?.value.continuation??[]).filter(ref=>!explicit.some(item=>item.id===ref.id));
    const page=continuation.length?await query(continuation.slice(0,100)):explicit.length?{items:[]}:await domain('graph.query',{contextId:target.contextId,selector:{assertionStatus:'any'},limit});
    const byId=new Map(page.items.map(item=>[item.record.ref.id,item])),seen=new Set();
    const automatic=continuation.length?continuation.map(ref=>({ref,field:'records',item:byId.get(ref.id)})):page.items.map(item=>({ref:item.record.ref,field:'records',item}));
    const candidates=[...details,...automatic].filter(({ref})=>{if(seen.has(ref.id))return false;seen.add(ref.id);return true;});
    // Reuse the ordinary page. Admit a compact decision only after checking
    // dependencies, before a large body can displace the decision or its holds.
    if(sole&&!original){
      const candidate=candidates.find(c=>c.ref.id===sole.id);
      const point=candidate?.field==='records'&&compactReturn(incident,candidate.item);
      if(point)try{
        await dependencies(candidate.item);
        packet.returnPoint=point;
      }catch(error){if(error.code!=='NOT_FOUND')throw error;}
    }
    const messages=input.includeMessages?(await domain('messages.read',{contextId:target.contextId,limit,includeAcknowledged:false})).items.filter(message=>!target.incidentId || message.value.incidentId===target.incidentId):[];
    // Reserve every visible omission before selecting bodies. Returning an item
    // replaces its reference; later omissions cannot invalidate an earlier fit.
    const omissionRefs=[...candidates.map(item=>item.ref),...messages.map(message=>message.ref)],included=new Set();
    packet.omittedRefs=omissionRefs;
    if(size()>maximumBytes) budgetFailure('Selected context and omission references exceed the byte budget; reduce detail or request a larger maximumBytes');
    const include=(field,item,index)=>{
      const previous=packet.omittedRefs;
      packet.omittedRefs=omissionRefs.filter((_,i)=>!included.has(i) && i!==index);
      const existing=Object.hasOwn(packet,field);packet[field]??=[];packet[field].push(item);
      if(size()>maximumBytes) {packet[field].pop();if(!existing)delete packet[field];packet.omittedRefs=previous;}
      else included.add(index);
    };
    let includedRecords=0;
    for(const [index,candidate] of candidates.entries()) {
      const {ref}=candidate;let {item,field}=candidate;
      if(!explicit.some(x=>x.id===ref.id)) {
        if(includedRecords>=limit)continue;
        try {
          if(!item)({item,field}=await resolveReference(ref));
          if(field==='records')await dependencies(item);
        } catch(error) { if(error.code==='NOT_FOUND') continue;throw error; }
      }
      if(includedRecords<limit){const before=included.size;include(field,item,index);if(included.size>before)includedRecords++;}
    }
    for(const [index,message] of messages.entries()) include('messages',message,candidates.length+index);
    if(original&&packet.omittedRefs.length){
      packet.records.push(checked.get(original.id).item);
      packet.omittedRefs=[];
      budgetFailure('The selected original exceeds this budget');
    }
    // Keep the final bound explicit if the packet gains fields in the future.
    if(size()>maximumBytes) budgetFailure('Selected context and omission references exceed the byte budget; reduce detail or request a larger maximumBytes');
    return finish();
  }
  async function call(operation,input,beforeRecheck,onReadGuard) {
    try {
      if(!exposed.includes(operation)) fail('FORBIDDEN','Operation is not exposed in this profile; inspect moment agents');
      // Kernel input admission stays in the authenticated native boundary so
      // its exact faults survive every projection. Local adapters share the
      // generated validator rather than inventing a transport-specific shape.
      if(managedMethods.includes(operation)) validateInput(operation,input);
      let value;
      if(operation==='bindings.discover') value=discoverBindings(input,profile);
      else {
        const s=await session();
        if(operation==='captures.read'){if(input.target.systemId!==s.description.systemId)notFound();value=await captureRead(s.home.root,input,s.domain);}
        else if(operation==='housekeeping.read'){if(input.target.systemId!==s.description.systemId)notFound();value=await readHousekeeping(s.home.root,input,s.domain);}
        else if(operation==='housekeeping.record'){
          if(input.experiment.target.systemId!==s.description.systemId)notFound();
          const owner=readCredential(join(s.home.root,'runtime/owner.json'));
          if(s.description.principalId!==owner.principalId||s.description.grants)fail('FORBIDDEN','Housekeeping publication requires the selected local operator; no owner fallback');
          value=await publishHousekeeping(s.home.root,input,s.domain);
        }
        else if(operation==='workspace.attach') value=await attach(s,input);
        else if(operation==='workspace.register'){
          if(s.description.grants)fail('FORBIDDEN','Project association requires the selected local operator');
          const owner=readCredential(join(s.home.root,'runtime/owner.json'));if(s.description.principalId!==owner.principalId)fail('FORBIDDEN','Project association requires the selected local operator');
          value=await registerProject(s.home,s.domain,input);
        }
        else if(operation==='workspace.read') value=await read(s,input,beforeRecheck,onReadGuard);
        else if(operation==='matrix.assess'||operation==='matrix.challenge') value=await read(s,{target:input.target,select:input.select},beforeRecheck,onReadGuard,input);
        else value=await s.domain(operation,input);
      }
      validateBoundary(operation,'output',value);
      return {ok:true,value};
    } catch(error) {
      if(error instanceof DomainError) {const result=resultError(error);if(error.details!==undefined) result.error.details=error.details;return result;}
      return {ok:false,error:{code:'INTERNAL',message:'Managed operation failed; inspect the selected service without resetting state',retry:'never',details:null}};
    }
  }
  return call;
}
