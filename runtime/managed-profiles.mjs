import {canonical,digest,fail} from './json.mjs';
import {managedProfile} from './semantic-core.mjs';
import semanticBuild from './generated/semantics.json' with {type:'json'};
import {catalog} from './bindings.mjs';

const same=(a,b)=>canonical(a)===canonical(b);
const contracts=Object.freeze({
 'native-command':['owned-process-terminal','escaped-processes-remain-unknown','explicit-output-declarations'],
 'gradle-java':['selected-task-outputs','build-is-not-client-terminal','authored-world-shared-dependency-protection'],
 'native-review':['fixture-and-observer-identity','independent-positive-negative-witnesses','unreviewed-exports-remain-provisional'],
 'node-web':['declared-build-product','private-versus-issued','browser-is-not-provider-finality'],
 'edge-deployment':['original-provider-request','acceptance-deployment-verification-distinct','unknown-provider-outcome-retained'],
 'cargo-package':['compiler-versus-product','actual-native-lock-protocol','operation-before-after-journal-recovery-protection'],
 'formal-model':['exact-rule-model-toolchain','theorem-model-native-evidence-distinct','independent-counterexample-retention']
});
export function managedProducerProfiles(){
 const port=catalog.sources.find(source=>source.path==='runtime/managed-profiles.mjs')?.digest;
 if(!port)fail('CAPABILITY_UNAVAILABLE','Installed producer profile source has no qualified catalog identity');
 return Object.entries(contracts).map(([name,rules])=>({name,version:'1',semanticDigest:digest({formatVersion:1,name,rules,core:semanticBuild.output.digest,port})}));
}
export function producerOutputRefs(value){
 if(!value)return [];
 const details=value.details,refs=[...value.evidence.sources,...value.roots.flatMap(root=>root.requiredBy),...(details.witnesses??[]),...(details.products??[]),...(details.counterexamples??[]),...(details.receipt?[details.receipt]:[])];
 return [...new Map(refs.map(ref=>[canonical(ref),ref])).values()];
}

/** This port validates attributable producer declarations against actual native
 * run/index identities. It does not certify the producer's semantic judgment,
 * erase a witness, claim remote finality, or create disposal permission. */
export function qualifyProducerOutput(declaration,{run,stream,index,terminal}){
 if(!index||!terminal)fail('FORBIDDEN','A producer output contract needs its actual terminal and complete native declared-membership index');
 if(Buffer.byteLength(canonical(declaration))>65536||declaration.roots.length>128||declaration.tools.length>16)fail('LIMIT_EXCEEDED','Producer output contract exceeds64KiB,128 roots or16 tool identities');
 const profile=managedProducerProfiles().find(value=>value.name===stream.profile.name);
 if(!profile||!same(profile,stream.profile)||!same(declaration.profile,profile)||declaration.details.kind!==profile.name)fail('CAPABILITY_UNAVAILABLE','Producer profile contract is not the installed compatible semantic version; preserve the native outcome without inferred coverage');
 if(!run.profile||!same(run.profile,profile))fail('IDENTITY_CONFLICT','Producer declaration cannot reinterpret the original run under a later stream profile');
 if(declaration.runId!==run.id||declaration.requestDigest!==run.requestDigest||declaration.snapshotDigest!==index.snapshotDigest)fail('IDENTITY_CONFLICT','Output contract names another producer run, request or native index');
 const ids=declaration.roots.map(root=>root.id),observed=index.observedRoots?.map(root=>root.id);
 if(!observed||new Set(ids).size!==ids.length||!same([...ids].sort(),[...observed].sort()))fail('IDENTITY_CONFLICT','Output contract must name exactly the native index root frontier');
 if(!declaration.tools.length||declaration.tools.some(tool=>!tool.name.trim()||!tool.version.trim())||declaration.roots.some(root=>!root.limitations.length||root.limitations.length>16||root.requiredBy.length>64||root.limitations.some(text=>!text.trim())))fail('INVALID_ARGUMENT','Each producer root needs explicit limits; tool identities and dependency frontiers must be bounded');
 const details=declaration.details;
 const facts={
  'native-command':()=>({state:details.escapedProcesses,secondary:'',evidenceCount:0}),
  'gradle-java':()=>({state:details.runtime,secondary:'',evidenceCount:details.tasks.length}),
  'native-review':()=>({state:details.review,secondary:'',evidenceCount:details.witnesses.length}),
  'node-web':()=>({state:details.product,secondary:details.browser,evidenceCount:0}),
  'edge-deployment':()=>({state:details.provider,secondary:'',evidenceCount:details.receipt?1:0}),
  'cargo-package':()=>({state:details.operation,secondary:'',evidenceCount:details.lockProtocol.trim().length}),
  'formal-model':()=>({state:details.result,secondary:'',evidenceCount:details.counterexamples.length})
 }[details.kind]();
 const decisions=declaration.roots.map(root=>managedProfile({profile:profile.name,...facts,role:root.role,required:root.requiredBy.length>0}));
 const explanations={'role-held':'Protected, required or unknown declared roots remain outside routine transient retirement.','dependency-held':'Declared consumer/claim edges require current closure; historical mention is not silently treated as dependency or release.','profile-condition-held':'The declared profile still needs terminal/runtime/provider/review or independent-witness qualification. Preserve the original operations and evidence.'};
 if(decisions.some(value=>value!=='declaration-current'&&!Object.hasOwn(explanations,value)))fail('CAPABILITY_UNAVAILABLE','Installed producer profile decision is unsupported; preserve its native run and index');
 const holds=[...new Set(decisions.filter(value=>value!=='declaration-current'))].map(code=>code+': '+explanations[code]);
 return {contract:'declared-native-v1',profile,nativeProcess:true,nativeMembership:true,semanticRoles:'producer-declaration',roots:declaration.roots.map((root,i)=>({id:root.id,decision:decisions[i]})),holds};
}
