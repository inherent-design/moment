/** Managed-work domain contracts; native coverage is qualified separately. */
import type {Id,Digest,Ref,Evidence,Limits,Mutation,AttachmentTarget,MemorySession,Incident,Stored,StoredIncident} from './index.js';
import type {HousekeepingRole} from './housekeeping.js';
import type {CaptureCohortLimits} from './cohorts.js';

export type ManagedFeature='memory'|'guidance'|'preparation'|'production'|'retirement';
export type ManagedSessionKind='work'|'helper'|'internal'|'test'|'private'|'unknown';
export type ManagedOverride='inherit'|'enabled'|'disabled';
export interface ManagedMutation extends Mutation {}
export interface ManagedBasis {key:string;revision:string}
export interface ManagedResourceProfile {
 maximumResidentSessions:number;maximumResidentStreams:number;maximumPendingEvents:number;
 maximumPreparationsPerHour:number;maximumControlBytes:number;maximumSourceBytes:number;
 maximumOutputBytes:number;maximumScratchBytes:number;minimumAvailableBytes:number;
 maximumActiveMillis:number;maximumInvocationMillis:number;inference:Limits;
}
export interface NativeProducerResources {
 maximumMillis:number;maximumConsoleBytes:number;maximumForecastBytes:number;
 minimumAvailableBytes:number;recoveryBytes:number;
}
export interface ManagedHostPolicy {
 formatVersion:1;id:Id;revision:number;enabled:boolean;
 runtimes:{runtimeId:string;contractDigest:Digest;kinds:ManagedSessionKind[]}[];
 defaults:Record<ManagedFeature,boolean>;
 roots:{path:string;projectId?:Id;read:boolean;produce:boolean;retire:boolean}[];
 profiles:{name:string;version:string;semanticDigest:Digest}[];
 resources:ManagedResourceProfile;nativeProducer?:NativeProducerResources;nativeRetirement?:NativeRetirementResources;privacy:{captureHistory:false;includeSecrets:false};evidence:Evidence;
}
/** Explicitly adopted native maintenance frame. Its windows are not model
 * budgets or a lifetime limit on the number of producer artifacts. */
export interface NativeRetirementResources {
 limits:CaptureCohortLimits;maximumGenerationFiles:number;maximumCalls:number;maximumCampaignMillis:number;
}
export interface ManagedFeatureStatus {
 feature:ManagedFeature;requested:boolean;configured:boolean;admitted:boolean;loaded:boolean;
 observed:boolean;state:'off'|'awaiting-host'|'awaiting-scope'|'ready'|'held'|'partial'|'unavailable';
 reasonCode:string;reason:string;basis:ManagedBasis[];omitted:string[];
}
export interface CheckoutObservation {
 id:Id;systemId:Id;projectId:Id;generation:number;path:string;
 kind:'git-worktree'|'directory';commonDir?:string;head?:string;
 gitDir?:string;gitDirIdentity?:{device:string;inode:string};
 rootIdentity:{device:string;inode:string};commonDirIdentity?:{device:string;inode:string};
 status:'current'|'stale'|'unavailable'|'replaced';evidence:Evidence;
}
export interface ManagedWorkTarget extends AttachmentTarget {incidentId:Id}
export type ParticipationRole='read'|'edit'|'review'|'publish'|'produce'|'retire';
export type ManagedResource=
 | {kind:'checkout';checkoutId:Id;generation:number;components:string[];recursive:boolean}
 | {kind:'record';ref:Ref}
 | {kind:'stream';streamId:Id;revision:number}
 | {kind:'artifact';target:ManagedWorkTarget;manifestDigest:Digest;payloadIds:string[]};
export interface Participation {
 id:Id;session:MemorySession;work:ManagedWorkTarget;role:ParticipationRole;resources:ManagedResource[];
 revision:number;fence:number;state:'admitted'|'released'|'uncertain';cooperativeOnly:true;
 operations:Ref[];basis:ManagedBasis[];evidence:Evidence;
 /** Immutable native scopes observed at admission. Missing legacy scopes are unknown, not empty. */
 resourceScopes?:{resource:ManagedResource;basis:ManagedBasis[];paths:ParticipationPath[]}[];
}
export interface ParticipationPath {
 path:string;recursive:boolean;
 anchor:{path:string;device:string;inode:string;birthtimeNs:string};components:string[];
}
export interface EvidenceLink {
 ref:Ref;use:'original'|'support'|'runtime'|'pin'|'recovery'|'current'|'witness'|'mention'|'historical';
 qualification:string;availability:'present'|'historical'|'intentionally-retired'|'unavailable'|'unknown';
}
export interface WorkHead {
 formatVersion:1;work:ManagedWorkTarget;summary:string;state:Incident['status'];basis:ManagedBasis[];
 findings:{id:string;text:string;status:'observed'|'proposed'|'accepted'|'historical'|'unresolved';support:EvidenceLink[]}[];
 provisional:{id:string;why:string;reviewCondition:string;support:EvidenceLink[]}[];
 required:EvidenceLink[];history:Ref[];pendingOperations:Ref[];nextAction:string;evidence:Evidence;
 /** Explicit current semantic dispositions for identified producer membership.
  * Not a global non-use assertion or a native effect plan. */
 artifactFrontier?:ManagedArtifactFrontier[];
 /** Positive current consumers. A report citation alone does not promise an
  * entire environment or a permanent physical identity. Empty rootIds selects
  * the original run's complete indexed frontier, never unrelated output. */
 artifactUses?:{run:Ref;rootIds:string[];use:'support'|'runtime'|'pin'|'recovery'|'mention';requires:('bytes'|'path'|'inode'|'ctime'|'security')[];reason:string;evidence:Evidence}[];
}
export interface ManagedArtifactFrontier {
 run:Ref;snapshotDigest:Digest;coverage:'declared-roots';
 roots:{id:string;disposition:'transient'|'keep'|'unknown';releaseOf:Ref[];reason:string;evidence:Evidence}[];
 keepers:{path:string;digest:Digest;evidence:Evidence}[];
 limitations:string[];
}
export interface ManagedSession {
 session:MemorySession;revision:number;kind:ManagedSessionKind;hostId:Id;parentSession?:MemorySession;nativeAgentId?:string;
 overrides:Partial<Record<ManagedFeature,ManagedOverride>>;policyDigest:Digest;focusRevision:number;
 work?:ManagedWorkTarget;binding?:{state:'pending'|'current'|'superseded'|'uncertain';requestDigest:Digest;focusRevision:number;reason:string};checkouts:Id[];participations:Id[];features:ManagedFeatureStatus[];
 lifecycle:'active'|'detached'|'settling'|'closed';pendingOperations:Ref[];closedAtEventOrdinal?:number;
 endSignal?:{eventId:Id;kind:'SessionEnd'|'SubagentStop';qualification:'incarnation-unavailable';reason:string};
}
export interface NativeSessionObservation {
 kind:'native-hook'|'explicit-registration';hostId:Id;contractDigest:Digest;eventId:Id;
 session:MemorySession;sessionKind:ManagedSessionKind;parentSession?:MemorySession;nativeAgentId?:string;
 location?:string;transcriptPath?:string;observedAt:string;
}
export type ProducerProfileName='native-command'|'gradle-java'|'native-review'|'node-web'|'edge-deployment'|'cargo-package'|'formal-model';
export interface ProducerStream {
 formatVersion:1;id:Id;revision:number;work:ManagedWorkTarget;checkoutId:Id;checkoutGeneration:number;
 profile:{name:ProducerProfileName;version:string;semanticDigest:Digest};sourceBasis:ManagedBasis[];
 outputRoots:{id:string;path:string;namespace:'incident-captures'|'coordination'|'project-generated'}[];
 outputIdentities?:{id:string;realPath:string;device:string;inode:string;birthtimeNs?:string}[];
 retention:{meaningLossAcknowledged:boolean;minimumGraceMillis:number;reviewAfterMillis:number;
  maximumRecentRuns:number;maximumRecentBytes:number;allowLegacy:false;evidence:Evidence};
 resources:ManagedResourceProfile;nativeProducer?:NativeProducerResources;nativeRetirement?:NativeRetirementResources;consumers:{id:string;representation:'disposition';required:boolean}[];
 enabled:boolean;evidence:Evidence;
}
export interface ProducerArtifactObservation {
 id:string;rootId:string;path:string;role:HousekeepingRole;
 review:'pending'|'selected'|'released'|'unknown';bytes:number;
 digest?:Digest;requiredBy:string[];limitations:string[];evidence:Evidence;
}
export interface NativeOperationReceipt {
 operationId:Id;source:'native-process'|'native-provider';requestDigest:Digest;
 state:'not-started'|'running'|'succeeded'|'failed'|'cancelled'|'unknown';
 process?:{pid:number;startIdentity:string};childrenRetired:boolean;
 effect:'none'|'partial'|'complete'|'unknown';evidence:Evidence;
}
/** Console bodies are returned only to the actual waiting foreground caller.
 * The durable journal retains byte counts and full-stream digests, not logs. */
export interface NativeProducerResult {
 operation:NativeOperationReceipt;coverage:'owned-process-group-terminal'|'incomplete';replayed:boolean;
 console?:{availability:'response-only'|'not-retained';stdout?:{text:string;observedBytes:number;omittedBytes:number;encoding:'utf8-replacement'};stderr?:{text:string;observedBytes:number;omittedBytes:number;encoding:'utf8-replacement'}};
}
export interface ProducerRun {
 id:Id;streamId:Id;revision:number;requestDigest:Digest;sourceBasis:ManagedBasis[];session:MemorySession;participationId:Id;
 state:'admitted'|'started'|'terminal'|'sealed'|'reviewed'|'settled'|'uncertain';
 operation:NativeOperationReceipt;artifacts:ProducerArtifactObservation[];pendingOperations:Ref[];
 artifactIndex?:ProducerArtifactIndex;
 outputContract?:ProducerOutputContract;outputQualification?:ProducerOutputQualification;
 invocation?:{argv:string[];environment:Record<string,string>;secretsExcluded:true};
 streamRevision?:number;expectedOutputBytes?:number;
 /** Original semantic profile, not a reference to a mutable stream revision. */
 profile?:ProducerStream['profile'];
 streamBasis?:{ref:Ref;digest:Digest;revision:number};
 policyBasis?:{ref:Ref;digest:Digest};
 /** Native metadata before dispatch, not proof of exclusive filesystem writes. */
 outputOrigins?:{id:string;path:string;device:string;inode:string;birthtimeNs:string;state:'empty'|'pre-existing'|'unknown';reason?:string}[];
}
/** Complete native observation of the declared roots, not a generated-role,
 * whole-environment coverage, freshness, or retirement assertion. */
export interface ProducerArtifactIndex {
 target:ManagedWorkTarget;binding:{ref:Ref;digest:Digest};snapshotId:Id;snapshotDigest:Digest;memberCount:number;
 scope:'declared-membership';
 observedRoots?:{id:string;path:string;files:number;logicalBytes:number}[];
}
/** A producer's attributable semantic declaration. Native terminal/membership
 * observations remain separate; validation itself permits no retirement. */
export interface ProducerOutputContract {
 formatVersion:1;runId:Id;requestDigest:Digest;snapshotDigest:Digest;profile:ProducerStream['profile'];
 roots:{id:string;role:HousekeepingRole;requiredBy:Ref[];limitations:string[]}[];
 tools:{name:string;version:string;digest:Digest}[];
 details:
  | {kind:'native-command';escapedProcesses:'none'|'unknown'}
  | {kind:'gradle-java';tasks:string[];runtime:'build-only'|'client'|'server'|'unknown'}
  | {kind:'native-review';fixtureId:string;observerDigest:Digest;review:'pending'|'reviewed';witnesses:Ref[]}
  | {kind:'node-web';product:'test'|'private-preview'|'issued'|'unknown';browser:'none'|'closed'|'unknown'}
  | {kind:'edge-deployment';requestDigest:Digest;provider:'not-started'|'accepted'|'deployed'|'verified'|'unknown';receipt?:Ref}
  | {kind:'cargo-package';products:Ref[];lockProtocol:string;operation:'settled'|'unknown'}
  | {kind:'formal-model';ruleDigest:Digest;modelDigest:Digest;toolchainDigest:Digest;result:'proved'|'counterexample'|'inconclusive';counterexamples:Ref[]};
 evidence:Evidence;
}
export interface ProducerOutputQualification {
 contract:'declared-native-v1';profile:ProducerStream['profile'];nativeProcess:boolean;nativeMembership:boolean;
 semanticRoles:'producer-declaration';roots:{id:string;decision:'declaration-current'|'role-held'|'dependency-held'|'profile-condition-held'}[];holds:string[];
}
export interface CheckoutRead {kind:'directory'|'git-worktree'; digest:Digest; head?:string}
export interface ManagedStatus {
 profiles?:ProducerStream['profile'][];
 residency?:{retainedSessions:number;processingSessions:number;maximumProcessingSessions:number};
 host?:{pendingEvents:number|null;heldEvents:number;maximumPendingEvents:number;diagnostics:{code:string;message:string;recovery:string}[];
  lifecycle?:{preparation:{loaded:boolean;pending:boolean;diagnostic:{code:string;message:string;recovery:string}|null};production:{loaded:boolean;reason:string};retirement:{loaded:boolean;reason:string;pending?:boolean;diagnostic?:{code:string;message:string;recovery:string}|null;limitations?:string[]}}};
 policy?:{ref:Ref;digest:Digest;revision:number;enabled:boolean};session?:ManagedSession;work?:WorkHead;workApplicability?:{state:'current'|'historical';head:Ref;headDigest:Digest;incidentDigest:Digest;reasons:string[]};streams:ProducerStream[];runs:ProducerRun[];
 participations:Participation[];features:ManagedFeatureStatus[];
 maintenance?:{runId:Id;record:Ref;digest:Digest;state:string;operationId?:Id;confirmedCompletedGenerations:number;confirmedMembers:number;observedConfirmed:number;calls:number;controlDirectory?:string;error?:{code:string;message:string;recovery?:string};limitations:string[]}[];
 useIndex?:{digest:Digest;complete:boolean;contexts:Id[];sources:{ref:Ref;digest:Digest}[];required:{head:Ref;run:Ref;rootIds:string[];use:string;requires:string[]}[];gaps:{ref:Ref;reason:string}[];omitted:{sources:number;required:number;gaps:number;mentions:number};controlBytes:number;limitations:string[]};
 coverage:'selected';omitted:{kind:string;id?:Id;reason:string;recovery:string}[];
 limits:ManagedResourceProfile;nextCursor?:string;atRevision:number;
}
export interface ManagedArtifactRoot {
 formatVersion:1;id:Id;namespaceId:Id;namespace:string;target:ManagedWorkTarget;work:ManagedWorkTarget;
 runId:Id;runRequestDigest:Digest;streamId:Id;streamRevision:number;checkoutId:Id;checkoutGeneration:number;
 outputId:string;relativePath:string[];location:{path:string;device:string;inode:string;birthtimeNs?:string};
 nativeScope?:{kind:'coordination'|'incident-captures'|'git-captures';anchor:{path:string;device:string;inode:string;birthtimeNs:string}};
 policy:{ref:Ref;digest:Digest};roots:{ref:Ref;digest:Digest};previous?:Ref;evidence:Evidence;
}
export interface ManagedArtifactResolution {
 scope:'namespace-only';
 binding:Stored<ManagedArtifactRoot>;currentBinding:Stored<ManagedArtifactRoot>;
 state:'current'|'historical'|'held';admitted:boolean;effect:'read'|'produce'|'retire';
 location?:ManagedArtifactRoot['location'];reasons:string[];limitations:string[];
}

/** Public managed values recoverable by the authorized control reader. Private
 * host controls retain their independent owner-only access checks. */
export interface ManagedStreamVersion {id:Id;kind:'stream-version';streamId:Id;stream:Stored<ProducerStream>;checkout?:Stored<CheckoutObservation>;stage:'recorded';evidence:Evidence}
export interface ManagedWorkHistory {id:Id;work:ManagedWorkTarget;previous:Ref[];previousIncident:StoredIncident;previousIncidentDigest:Digest;selectedHistory:Ref[];evidence:Evidence}
export type ManagedControl=ManagedHostPolicy|ManagedSession|CheckoutObservation|Participation|ProducerStream|ProducerRun|WorkHead|ManagedArtifactRoot|ManagedStreamVersion|ManagedWorkHistory;

/** Domain handlers must independently validate native observations and authority. */
export interface ManagedHostSetup {formatVersion:1;id:Id;hostId:Id;contextId:Id;codexHome:string;enabled:boolean;policyDigest:Digest;expectedConfigurationDigest:Digest|null;expectedHooksDigest:Digest|null;retireHooks:{event:string;digest:Digest}[]}
export interface ManagedWorkMethods {
  'artifact.bind':{input:ManagedMutation&{id:Id;runId:Id;target:ManagedWorkTarget;outputId:string;previous?:Ref;evidence:Evidence};output:Stored<ManagedArtifactRoot>};
  'artifact.resolve':{input:{contextId:Id;id:Id;effect:'read'|'produce'|'retire';review?:{ref:Ref;digest:Digest};roots?:{id:string;path:string}[]};output:ManagedArtifactResolution};
  'managed.configure':{input:ManagedMutation&{policy:ManagedHostPolicy};output:{revision:number;policyDigest:Digest;applied:boolean;requiresReload:boolean}};
  'workspace.register':{input:ManagedMutation&{expectedRegistryDigest:Digest;associationContextId?:Id;project:{id:Id;label:string};location:string;evidence:Evidence};output:{projectId:Id;checkout:CheckoutObservation;registryDigest:Digest}};
  'checkout.observe':{input:ManagedMutation&{checkoutId:Id;projectId:Id;location:string;evidence:Evidence};output:CheckoutObservation};
  'session.attach':{input:ManagedMutation&{observation:NativeSessionObservation;work?:ManagedWorkTarget;overrides?:Partial<Record<ManagedFeature,ManagedOverride>>};output:ManagedSession};
  'session.bind':{input:ManagedMutation&{session:MemorySession;expectedFocusRevision:number;work?:ManagedWorkTarget|null;checkouts?:Id[];guidance?:Ref[];purpose:string};output:ManagedSession};
  'session.read':{input:{contextId:Id;session:MemorySession;maximumBytes?:number;cursor?:string;limit?:number};output:ManagedStatus};
  'session.close':{input:ManagedMutation&{session:MemorySession;reason:string;operations:NativeOperationReceipt[]};output:ManagedSession};
  'work.publish':{input:Mutation&{id:Id;historyId:Id;incidentId:Id;expectedIncidentDigest:Digest;head:WorkHead};output:{current:Ref;history:Ref;revision:number;incidentDigest:Digest}};
  'participation.claim':{input:ManagedMutation&{id:Id;session:MemorySession;work:ManagedWorkTarget;role:ParticipationRole;resources:ManagedResource[];evidence:Evidence};output:Participation};
  'participation.release':{input:ManagedMutation&{id:Id;session:MemorySession;operations:NativeOperationReceipt[];evidence:Evidence};output:Participation};
  'stream.configure':{input:ManagedMutation&{stream:ProducerStream};output:ProducerStream};
  'stream.begin':{input:ManagedMutation&{id:Id;streamId:Id;session:MemorySession;participationId:Id;sourceBasis:ManagedBasis[];invocation:{argv:string[];environment:Record<string,string>;secretsExcluded:true};expectedOutputBytes:number;evidence:Evidence};output:ProducerRun};
  'stream.observe':{input:ManagedMutation&{id:Id};output:ProducerRun};
  'stream.seal':{input:ManagedMutation&{id:Id;streamId:Id;operation:NativeOperationReceipt;artifacts:ProducerArtifactObservation[];artifactIndex?:Omit<ProducerArtifactIndex,'observedRoots'>;outputContract?:ProducerOutputContract;outcome:string;head?:WorkHead;evidence:Evidence};output:ProducerRun};
  'managed.status':{input:{contextId:Id;checkoutLocation?:string;session?:MemorySession;work?:ManagedWorkTarget;sections?:('streams'|'runs'|'participations'|'maintenance')[];streamIds?:Id[];includeProfiles?:boolean;includeUseIndex?:boolean;maximumBytes?:number;cursor?:string;limit?:number};output:ManagedStatus & {checkout?:CheckoutRead}};
  'incident.reopen':{input:Mutation&{incidentId:Id;expectedIncidentDigest:Digest;state:'open'|'resting';reason:string;criteria?:string[];criteriaChangeEvidence?:Evidence;evidence:Evidence};output:{incident:Ref;revision:number;previousDigest:Digest}};
}
