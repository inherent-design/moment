import type {ManagedWorkMethods,ManagedResource,ManagedFeatureStatus} from './managed-work.js';

const attach:ManagedWorkMethods['session.attach']['input']={
 contextId:'context',expectedRevision:0,idempotencyKey:'request',observation:{kind:'explicit-registration',hostId:'host',contractDigest:'contract',eventId:'event',session:{runtimeId:'codex',sessionId:'native-thread'},sessionKind:'work',location:'/workspace/project',observedAt:'2026-12-11T00:00:00Z'},overrides:{memory:'inherit'},
};
const clear:ManagedWorkMethods['session.bind']['input']={contextId:'context',expectedRevision:1,idempotencyKey:'clear',session:attach.observation.session,expectedFocusRevision:0,work:null,guidance:[],checkouts:[],purpose:'Return to discussion'};
const source:ManagedResource={kind:'checkout',checkoutId:'tree',generation:2,components:['src'],recursive:true};
const state:ManagedFeatureStatus={feature:'production',requested:true,configured:true,admitted:true,loaded:true,observed:false,state:'partial',reasonCode:'PRODUCER_HOOK_UNOBSERVED',reason:'No actual producer event has been observed.',basis:[],omitted:[]};
// @ts-expect-error A branch/agent label cannot replace a qualified checkout generation.
const invalid:ManagedResource={kind:'checkout',branch:'main',agent:'usual-owner',components:[],recursive:true};
// @ts-expect-error Reopening cannot silently change a terminal incident to another completed claim.
const reopen:ManagedWorkMethods['incident.reopen']['input']={contextId:'context',expectedRevision:1,idempotencyKey:'reopen',incidentId:'work',expectedIncidentDigest:'digest',state:'completed',reason:'Resume',evidence:{sources:[],method:'not admitted',artifactDigests:[]}};
void [attach,clear,source,state,invalid,reopen];
