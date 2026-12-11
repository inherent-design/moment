import type {Id,Revision,Digest,Instant,Ref,Evidence,Json} from './index.js';
import type {CaptureIndexedManifest,CaptureManagedManifest,CaptureCohortReadSelection,CaptureCohortPacket,CaptureCohortAvailability} from './cohorts.js';

/** Legacy capture custody; a manifest is evidence and never grants host authority. */
export interface CaptureTarget { systemId:Id; contextId:Id; incidentId:Id; }
/** The preservation obligation is separate from current physical availability. */
export type CapturePreservationKind = 'original'|'exact'|'rebuild'|'meaning';
/** Qualified boundary observations; neither an assessment nor a permit to mutate. */
export interface CaptureRetentionFacts {
  guarantee:CapturePreservationKind;
  protected:boolean; active:boolean; policy:boolean;
  dependencies:boolean; evidence:boolean;
  coverage:boolean; released:boolean; aware:boolean;
  recovery:boolean; loss:boolean;
}
export type CaptureRetentionDecision =
  | 'CaptureRetentionKeepProtected'|'CaptureRetentionKeepActive'|'CaptureRetentionKeepOriginal'
  | 'CaptureRetentionDeferUnsupported'|'CaptureRetentionDeferPolicy'|'CaptureRetentionDeferDependencies'
  | 'CaptureRetentionDeferEvidence'|'CaptureRetentionDeferConsumers'|'CaptureRetentionDeferRecovery'|'CaptureRetentionDeferLoss'
  | 'CaptureRetentionCandidateExact'|'CaptureRetentionCandidateRebuild'|'CaptureRetentionCandidateMeaning';
export type CaptureAvailability =
  | {kind:'present'}
  | {kind:'exact-shared'; operationDigest:Digest}
  | {kind:'packed'; path:string; digest:Digest; restoration:string[]; verifiedEvidence:Ref[]}
  | {kind:'rebuild-only'; recipe:string[]; limitations:string[]}
  | {kind:'intentionally-retired'; reason:string; dispositionEvidence:Ref[]};
export interface CapturePayload {
  id:string; path:string; bytes:number; digest:Digest;
  kind:'binary'|'archive'|'cache'|'observation'|'authored'|'world'|'state'|'recovery'|'private';
  availability:CaptureAvailability; pins:string[];
  dependencies:string[]; requiredBy:string[];
}
export interface CaptureClaim {id:string; summary:string; outcome:'observed'|'unverified'|'superseded'; sources:Ref[]; payloadIds:string[]; limitations:string[];}
export interface CaptureManifest {
  formatVersion:1; id:Id; target:CaptureTarget; generation:Revision; previousDigest?:Digest;
  run:{id:string; category:string; projectId?:Id; worktree?:string; state:'active'|'completed'|'cancelled'; current:boolean; order:Revision; pins:string[]; dependencies:string[]};
  provenance:{revision?:string; dirtyInputDigests:Digest[]; tools:string[]; commands:string[]; environment:string[]; outcomes:string[]; limitations:string[]};
  claims:CaptureClaim[]; payloads:CapturePayload[];
  continuation:{summary:string; nextAction?:string; unresolved:string[]};
  evidence:Evidence;
}
/** Version 1 stays frozen so existing admitted schema identities remain readable. */
export interface CaptureTreePayload {
  id:string; path:string; bytes:number; digest:Digest; kind:'tree';
  availability:{kind:'members'}; pins:string[]; dependencies:string[]; requiredBy:string[];
  membership:{files:number; pages:{index:number; digest:Digest; record:Ref}[]};
}
/** V2 references an independently retained file; evidence is not a current byte check. */
export interface CaptureReferencedAvailability {
  kind:'referenced'; sourceId:string; path:string; operationDigest:Digest;
  verifiedEvidence:Ref[]; before:CaptureFileIdentity;
}
export interface CaptureFilePayload extends Omit<CapturePayload,'availability'> {
  availability:CaptureAvailability|CaptureReferencedAvailability;
}
export interface CaptureTreeManifest extends Omit<CaptureManifest,'formatVersion'|'payloads'> {
  formatVersion:2; payloads:(CaptureFilePayload|CaptureTreePayload)[];
}
/** Original coordination paths remain explicit; publication grants no effects. */
export interface CaptureNamespacedManifest {
  formatVersion:3; id:Id; target:CaptureTarget; generation:Revision; previousDigest?:Digest;
  run:CaptureManifest['run']; provenance:CaptureManifest['provenance'];
  claims:CaptureClaim[]; payloads:(CaptureFilePayload|CaptureTreePayload)[];
  continuation:CaptureManifest['continuation']; evidence:Evidence;
  namespace:{path:string; evidence:Evidence};
  history?:CaptureHistoryLink;
  /** Explicit task-created environment, never inferred from a directory name. */
  taskWorlds?:{id:string; root:string; creator:Evidence; terminal:Evidence; limitations:string[]}[];
}
export interface CaptureHistoryLink {record:Ref; digest:Digest; generation:Revision; limitations:string[];}
export type CaptureDisposition = CaptureManifest|CaptureTreeManifest|CaptureNamespacedManifest|CaptureIndexedManifest|CaptureManagedManifest;
/** Each immutable page contains at most64 regular-file declarations, never nested trees. */
export interface CaptureMembershipPage {
  formatVersion:1; target:CaptureTarget; treeId:string; root:string; index:number;
  members:CaptureFilePayload[];
}
export interface CapturePublication {
  contextId:Id; expectedRevision:Revision; idempotencyKey:string; manifest:CaptureDisposition;
  membershipPages?:{id:Id; page:CaptureMembershipPage}[];
}
export interface CapturePublicationResult {target:CaptureTarget; generation:Revision; digest:Digest; record:Ref; replayed:boolean;}
export interface CaptureReadSelection {target:CaptureTarget; payloadIds?:string[]; maximumBytes?:number; membership?:{payloadId:string; page:number}; includeHistory?:boolean; cohort?:CaptureCohortReadSelection;}
export type CaptureReadInput = CaptureReadSelection & (
  {historical?:never; includeLifecycle?:boolean} |
  {historical:{record:Ref; digest:Digest}; includeLifecycle?:false}
);
export interface CapturePacket {
  target:CaptureTarget; availability:'unregistered'|'registered';
  generation?:Revision; manifestDigest?:Digest; record?:Ref; manifest?:CaptureDisposition;
  history?:CaptureHistoryLink; historical?:{currentManifestDigest:Digest};
  payloads:{id:string; path:string; declared:CaptureAvailability|CaptureReferencedAvailability|{kind:'members'}; observation:'present-unverified'|'absent'|'unexpectedly-present'|'materialization-required'|'membership-required'|'historical-declaration';cohort?:CaptureCohortAvailability;}[];
  membership?:{payloadId:string; page:number; pageDigest:Digest; record:Ref; totalPages:number; totalFiles:number; members:{payload:CaptureFilePayload; observation:'present-unverified'|'absent'|'unexpectedly-present'|'materialization-required'|'historical-declaration';cohort?:CaptureCohortAvailability}[]; omittedMemberIds:string[]};
  /** Opt-in projection keeps older strict readers' default response shape intact. */
  lifecycle?:{planDigest:Digest; state:'pending'|'effects-complete'|'complete'|'unknown'; controllerPath:string; journalPath:string; completedItems:number; files:number; limitations:string[]};
  cohort?:CaptureCohortPacket;
  omittedPayloadIds:string[]; omittedFields:string[];
}

/** Owner-local configuration, not supplied by an MCP model call. */
export interface CaptureMaintenancePolicy {
  formatVersion:1; id:Id; revision:Revision; enabled:boolean;
  scope:CaptureTarget[]; kinds:('binary'|'archive'|'cache')[]; maximumFiles:number; maximumBytes:number;
  authority:Evidence;
  /** Omission permits only legacy exact sharing. Other effects need explicit admission. */
  effects?:('exact-share'|'retire'|'materialize'|'recover')[];
  /** Optional operator-authored preservation rules, bound to one exact disposition. */
  retention?:CaptureRetentionRule[];
}
/** Explicit work roles do not change the historical version1 operator contract. */
export interface CaptureWorkPolicy {
  formatVersion:2; id:Id; revision:Revision; enabled:boolean;
  scope:CaptureTarget[]; kinds:('binary'|'archive'|'cache'|'observation'|'world')[]; maximumFiles:number; maximumBytes:number;
  authority:Evidence; effects?:('exact-share'|'retire'|'materialize'|'recover'|'compact')[];
  retention?:CaptureRetentionRule[];
  work:{target:CaptureTarget; manifestDigest:Digest; runId:string;
    role:'current'|'fallback'|'recovery'|'released'; reason:string; releaseWhen:string; evidence:Evidence}[];
  /** A separate exact namespace admission is required for version3 dispositions. */
  namespaces?:{target:CaptureTarget; manifestDigest:Digest; path:string; evidence:Evidence}[];
  /** Per-operation reserve, not a host quota or permission to reclaim held bytes. */
  capacity?:{minimumFreeBytes:number; maximumScratchBytes:number};
  /** Finite owned-adapter watchdog, 30000–120000ms; not a retry grant. */
  nativeTimeoutMillis?:number;
  /** Frozen metadata inventory is private and bound to the exact disposition. */
  worlds?:{target:CaptureTarget; manifestDigest:Digest; id:string; role:'current'|'fallback'|'recovery'|'released'|'unknown';
    lossAcknowledged:boolean; snapshot?:{file:string; digest:Digest}; evidence:Evidence}[];
}
/** Metadata-only foreground reduction; raw availability must already be retired. */
export interface CaptureCompactionRequest {
  formatVersion:4; id:Id; target:CaptureTarget; manifestDigest:Digest;
  policyFile:string; custodyFile:string; payloadIds:string[];
  canonical:Evidence; continuation:CaptureManifest['continuation'];
}
export interface CaptureCompactionPlan {
  formatVersion:4; operation:'compact'; target:CaptureTarget; request:CaptureCompactionRequest;
  manifestDigest:Digest; policyDigest:Digest; custodyDigest:Digest; admission:CaptureAdmission;
  basis:{ref:Ref; digest:Digest}[]; compactedIds:string[];
  foregroundBefore:number; foregroundAfter:number; publication:CapturePublication;
  limitations:string[];
}
export interface CaptureCompactionReceipt {
  formatVersion:4; state:'complete'; publication:CapturePublicationResult;
  foregroundDeclarationsRemoved:number; payloadIds:string[];
  logicalPathsRemoved:0; logicalBytesRemoved:0; limitations:string[];
}
export type CaptureOperatorPolicy = CaptureMaintenancePolicy|CaptureWorkPolicy;
/** Read-only metadata census of one explicitly declared task-created world. */
export interface CaptureWorldSnapshotRequest {
  formatVersion:5; target:CaptureTarget; manifestDigest:Digest; worldId:string; policyFile:string; custodyFile:string;
}
export interface CaptureRetentionRule {
  target:CaptureTarget; manifestDigest:Digest;
  payloads:{id:string; guarantee:CapturePreservationKind; lossAcknowledged:boolean; limitations:string[]; evidence:Evidence}[];
  /** Unlisted claims continue to require their original payload support. */
  claims:{id:string; support:'original'|'historical'; limitations:string[]; evidence:Evidence}[];
}
export interface CaptureCustody {
  formatVersion:1; id:Id; revision:Revision; policyDigest:Digest; scope:CaptureTarget[];
  ownerPid:number; participants:string[]; confirmed:boolean; unknownWriters:string[];
  exclusions:string[]; evidence:Evidence;
  /** Cooperative reader frontier; this declaration is not OS isolation. */
  consumers?:{complete:boolean; readers:{id:string; payloadIds:string[]; representation:'raw'|'disposition'; released:boolean; evidence:Evidence}[]};
}
export interface CaptureRetentionReviewInput {
  target:CaptureTarget; manifestDigest:Digest; policyFile:string; custodyFile:string;
  payloadIds?:string[]; maximumBytes?:number;
}
/** Local operator opt-in. The daemon assesses only these exact selections. */
export interface CaptureAssessmentConfiguration {
  formatVersion:1; enabled:boolean; maximumAssessmentsPerHour:number;
  selections:{target:CaptureTarget; policyFile:string; custodyFile:string; payloadIds:string[]; maximumBytes:number}[];
}
/** Mutable latest observation, not immutable evidence or effect authority. */
export interface CaptureAssessmentReport {
  formatVersion:1; target:CaptureTarget; inputDigest:Digest; observedAt:Instant;
  state:'pending'|'assessed'|'held'|'unavailable'|'budget';
  review?:CaptureRetentionReview; error?:{code:string; message:string};
  limitations:string[];
}
export interface CaptureRetentionReview {
  target:CaptureTarget; contextRevision:Revision; generation:Revision; manifestDigest:Digest;
  policyDigest:Digest; custodyDigest:Digest;
  basis:{ref:Ref; digest:Digest}[];
  items:{id:string; path:string; bytes:number; guarantee:CapturePreservationKind; decision:CaptureRetentionDecision; dependencies:string[]; requiredBy:string[]; limitations:string[]}[];
  omittedPayloadIds:string[]; omittedFields:string[]; limitations:string[];
}
export interface CaptureMaintenanceRequest {
  formatVersion:1; id:Id; policyFile:string; custodyFile:string;
  target:CaptureTarget; manifestDigest:Digest;
  pairs:{sourceId:string; targetId:string}[];
  admission?:'scoped';
}
export interface CaptureAdmission {
  kind:'scoped'; authorityRevision:Revision; principalId:Id;
  incidentRevision:Revision; incidentDigest:Digest; supportDigest:Digest;
}
export interface CaptureFileIdentity {
  dev:string; ino:string; size:number; sha256:string; mode:number; uid:number; gid:number; flags:number;
  attrs:{[name:string]:string}; birth:number[]; mtime_ns:string; atime_ns:string; ctime_ns:string; allocated:number;
}
export interface CaptureMaintenancePlan {
  formatVersion:1; id:Id; operation:'exact-share'; target:CaptureTarget; contextRevision:Revision;
  admission?:CaptureAdmission;
  manifestDigest:Digest; policyFile:string; policyDigest:Digest; custodyFile:string; custodyDigest:Digest;
  roots:string[]; items:{source:string; target:string; sourceId:string; targetId:string; source_before:CaptureFileIdentity; before:CaptureFileIdentity}[];
  protectedPaths:string[]; deferred:{id:string; reason:string}[]; retainedRunIds:string[];
  duplicateAllocatedUpperBound:number; limitations:string[];
}
export interface CaptureMaintenanceReceipt {
  formatVersion:1; planDigest:Digest; target:CaptureTarget; state:'complete'|'incomplete'|'refused';
  completedItems:number; files:number; logicalPathsRemoved:0; logicalBytesRemoved:0;
  observedFreeBytesBefore:number; observedFreeBytesAfter:number; finishedAt:Instant; limitations:string[];
  journalPath:string; details?:Json;
}

/** Explicit operator lifecycle request. The model cannot supply a recovery proof. */
export interface CaptureLifecycleRequest {
  formatVersion:2; id:Id; operation:'retire'|'materialize'; target:CaptureTarget;
  manifestDigest:Digest; policyFile:string; custodyFile:string;
  selections:{targetId:string; sourceId?:string}[];
}
export interface CaptureLifecycleItem {
  target:string; targetId:string; before:CaptureFileIdentity; guarantee:'exact'|'meaning';
  source?:string; sourceId?:string; source_before?:CaptureFileIdentity;
}
export interface CaptureLifecyclePlan extends Omit<CaptureMaintenancePlan,'formatVersion'|'operation'|'items'|'duplicateAllocatedUpperBound'|'admission'> {
  formatVersion:2; operation:'retire'|'materialize'; admission:CaptureAdmission;
  items:CaptureLifecycleItem[]; allocatedUpperBound:number;
  /** Exact current input retained for authority/meaning revalidation, not a new permission. */
  request:CaptureLifecycleRequest;
}
export interface CaptureRestorationProof {source:CaptureFileIdentity; restored:CaptureFileIdentity;}
export interface CaptureLifecycleReceipt {
  formatVersion:2; planDigest:Digest; target:CaptureTarget; state:'effects-complete'|'complete';
  effects:{id:string; guarantee:'exact'|'meaning'; proof:CaptureRestorationProof|null; rawAbsenceObserved?:true; after?:CaptureFileIdentity}[];
  journalPath:string; publication?:CapturePublicationResult;
  logicalPathsRemoved:number; logicalBytesRemoved:number; allocatedUpperBound:number;
  observedFreeBytesBefore:number; observedFreeBytesAfter:number; finishedAt:Instant; limitations:string[];
  recoveryAdmissions?:CaptureRecoveryAdmission[];
}
/** Re-admission never edits the original physical plan or journal. */
export interface CaptureRecoveryRequest {
  formatVersion:3; id:Id; originalPlan:CaptureLifecyclePlan; policyFile:string; custodyFile:string;
}
export interface CaptureRecoveryAdmission {
  formatVersion:1; id:Id; planDigest:Digest; target:CaptureTarget; manifestDigest:Digest;
  admission:CaptureAdmission; policyFile:string; policyDigest:Digest; custodyFile:string; custodyDigest:Digest;
  nativeJournalDigest?:Digest;
}
export interface CaptureRecoveryPlan {formatVersion:3; originalPlan:CaptureLifecyclePlan; recovery:CaptureRecoveryAdmission;}
