import type {Id,Ref,Digest,Evidence} from './index.js';
import type {CaptureTarget} from './captures.js';

/** A role expresses intended retention; it grants no effect authority. */
export type HousekeepingRole = 'shared-input'|'environment'|'staging'|'intermediate'|'result'|'witness'|'source'|'world'|'state'|'recovery'|'private'|'release'|'unknown';
export interface HousekeepingArtifactRef {target:CaptureTarget; payloadId:string;}
export interface HousekeepingDependency extends HousekeepingArtifactRef {use:'mention'|'support'|'runtime'|'pin';}
export interface HousekeepingResumption {
 question:string; outcome:string; nextAction:string; unresolved:string[];
 inputs:{label:string; identity:string; availability:'present'|'fetch-required'|'rebuild-required'|'unavailable'; effort:string}[];
 witnesses:{artifact:HousekeepingArtifactRef; rationale:string}[];
 dependencies:HousekeepingDependency[]; recipe:string[];
 replayability:'runnable'|'exact-materialization'|'rebuild-with-effort'|'intentionally-unavailable';
 limitations:string[];
}
/** One bounded capture run/child incident; its ongoing parent need not finish. */
export interface HousekeepingExperiment {
 formatVersion:1; id:string; target:CaptureTarget; parent?:CaptureTarget;
 manifestDigest:Digest; artifacts:{id:string; role:HousekeepingRole}[];
 resumption:HousekeepingResumption; evidence:Evidence;
}
/** Rebuildable observations, not an authority or a complete global refcount. */
export interface HousekeepingIndex {
 formatVersion:1; complete:boolean; inputDigest:Digest; digest:Digest;
 frontier:{target:CaptureTarget; manifestDigest:Digest; payloadIds:string[]}[];
 items:{key:string; target:CaptureTarget; id:string; role:HousekeepingRole; path:string; bytes:number; selected:boolean; terminal:boolean; sealed:boolean; protected:boolean; required:boolean; dependencies:string[]; requiredBy:string[]}[];
 gaps:{key?:string; from?:string; target?:CaptureTarget; payloadId?:string; use?:string; reason:string}[];
 mentions:{from:string; to:string; use:string}[]; limitations:string[];
}

export interface HousekeepingPublication {
 contextId:Id; expectedRevision:number; idempotencyKey:string;
 id:Id; experiment:HousekeepingExperiment;
}
export interface HousekeepingPublicationResult {
 target:CaptureTarget; record:Ref; history:Ref; digest:Digest;
 revision:number; replayed:boolean;
}
export interface HousekeepingHistory {
 formatVersion:1; target:CaptureTarget; previousContinuation:Ref[]; evidence:Evidence;
}
export interface HousekeepingReadInput {target:CaptureTarget; record?:Ref; maximumBytes?:number;}
export interface HousekeepingPacket {
 target:CaptureTarget; availability:'unregistered'|'registered';
 record?:Ref; sourceDigest?:Digest; current?:boolean;
 experiment?:HousekeepingExperiment;
 capture?:{state:'matching'|'changed'|'unregistered'|'unavailable'; digest?:Digest; generation?:number; reason?:string};
 omittedFields:string[]; limitations:string[];
}

/** Explicit read-only preparation enrollment; it grants no effect authority. */
export interface HousekeepingPreparationConfiguration {
 formatVersion:1; enabled:boolean; maximumPreparationsPerHour:number; reconciliationMillis:number;
 groups:{id:string; frontier:CaptureTarget[]; reviews:{target:CaptureTarget; policyFile:string; custodyFile:string; payloadIds:string[]}[]}[];
}
export interface HousekeepingPreparationStatus {
 state:'disabled'|'ready'|'preparing'|'budget'|'unavailable'; reason:string;
 coordinationRevision?:number;
 handles?:{id:Id; state:'held'|'absent'|'unavailable'; digest?:Digest}[];
 jobs:{id:string; phase:string; proposalDigest?:Digest}[];
 proposal?:{digest:Digest; value:import('./index.js').Json};
 omittedFields:string[]; limitations:string[];
 execution?:HousekeepingExecutionStatus;
 family?:{state:'disabled'|'ready'|'pending'|'unavailable';reason:string;children:number;retired:number;id?:Id;errorCode?:string;awaitingCompletion:{requestId:Id;journalPath:string}[];};
}

/** Separate explicit execution scope; existing native effect policy/custody is
 * still required. Digest binding prevents reuse of a preparation group name
 * from silently enlarging a standing selection.
 */
export interface HousekeepingExecutionConfiguration {
 formatVersion:1; enabled:boolean;
 groups:{id:string; selectionDigest:Digest}[];
 maximumBatchesPerHour:number; reconciliationMillis:number;
 maximumFiles:number; maximumBytes:number; metadataReserveBytes:number;
 foregroundReserveBytes:number; recoveryBytes:number;
 lowWaterBytes:number; targetWaterBytes:number;
}
export interface HousekeepingExecutionStatus {
 state:'disabled'|'ready'|'applying'|'waiting'|'yielded'|'budget'|'held'|'recovery-required'|'unavailable';
 reason:string; pressure:boolean;
 jobs:{id:string; phase:string; occurrenceId?:Id; journalPath?:string; reason?:string; errorCode?:string}[];
 limitations:string[];
}

/** Standing owner admission for the built-in verifier only; native effect
 * authority, current preservation and actual readers remain separate gates. */
export interface HousekeepingFamilyConfiguration {
 formatVersion:1; enabled:boolean; id:Id; principalId:Id;
 producer:'moment.input-verification/1'; sourceDigest:Digest;
 parent:CaptureTarget; sharedInput:HousekeepingArtifactRef; category:string;
 maximumInputBytes:number; maximumOutputBytes:number; maximumScratchBytes:number;
 maximumPreparationsPerHour:number; maximumBatchesPerHour:number; reconciliationMillis:number;
 maximumFiles:number; maximumBytes:number; metadataReserveBytes:number;
 foregroundReserveBytes:number; recoveryBytes:number; lowWaterBytes:number; targetWaterBytes:number;
 loss:{acknowledged:true; limitations:string[]}; authority:Evidence;
 consumers:{complete:true; dispositionAware:true; externalWriters:false; participants:string[]};
}

/** Explicit owner enrollment for one ordinary producer's sealed capture packages.
 * No command is executed or external path adopted by this declaration. */
export interface HousekeepingProducerConfiguration {
 formatVersion:1; enabled:boolean; id:Id; principalId:Id; sourceDigest:Digest;
 producer:string; parent:CaptureTarget; category:string;
 maximumPreparationsPerHour:number; maximumBatchesPerHour:number; reconciliationMillis:number;
 maximumFiles:number; maximumBytes:number; maximumWitnessBytes:number; metadataReserveBytes:number;
 foregroundReserveBytes:number; recoveryBytes:number; lowWaterBytes:number; targetWaterBytes:number;
 loss:{acknowledged:true; limitations:string[]}; authority:Evidence;
 consumers:{complete:true; dispositionAware:true; externalWriters:false; participants:string[]};
}
/** The original publication and actual terminal producer are bound before
 * joining the standing queue. This never closes or relabels a parent/run. */
export interface HousekeepingEnrollment {
 producer:string; target:CaptureTarget; record:Ref; manifestDigest:Digest;
 completion:{writerReleased:true; wrapperPid:number; nativePids:number[]; major:boolean};
}
export interface HousekeepingEnrollmentResult {
 target:CaptureTarget; record:Ref; enrolled:true; replayed:boolean;
}

export interface HousekeepingLease {id:string; group:string; fence:number; mode:'read'|'write'; token:string; holder:string;}
export interface HousekeepingCapacityReservation {id:string; volume:string; bytes:number; token:string; holder:string;}
export type HousekeepingAcquire = {expectedRevision:number; idempotencyKey:string; holder:string} & (
 {kind:'artifacts'; target:CaptureTarget; manifestDigest:Digest; payloadIds:string[]; mode:'read'|'write'; support?:boolean} |
 {kind:'cohort'; target:CaptureTarget; manifestDigest:Digest; operationId:Id; snapshotDigest:Digest; mode:'read'|'write'} |
 {kind:'capacity'; bytes:number; recoveryBytes:number}
);
export interface HousekeepingAcquireResult {revision:number; leases?:HousekeepingLease[]; reservation?:HousekeepingCapacityReservation; observation?:{availableBytes:number; volume:string};}
export type HousekeepingRelease = {expectedRevision:number; idempotencyKey:string} & (
 {kind:'artifacts'; leases:HousekeepingLease[]} | {kind:'capacity'; reservation:HousekeepingCapacityReservation}
);
export interface HousekeepingReleaseResult {revision:number; released:true;}

/** A bounded native producer; it references an admitted shared input instead of copying it. */
export interface HousekeepingVerifyInput {
 id:Id; contextId:Id; expectedRevision:number; idempotencyKey:string;
 parent:CaptureTarget; sharedInput:HousekeepingArtifactRef; expectedDigest:Digest;
 category:string; order:number; question:string; nextAction:string;
 maximumInputBytes:number; maximumOutputBytes:number; recoveryBytes:number; scratchBytes?:number;
}
export interface HousekeepingVerifyResult {
 target:CaptureTarget; capture:import('./captures.js').CapturePublicationResult;
 package:HousekeepingPublicationResult; matched:boolean; actualDigest:Digest;
 expectedDigest:Digest; inputBytesRead:number; reportPayloadId:string;
 replayed:boolean; limitations:string[]; scratch?:{bytes:number; digest:Digest};
}
