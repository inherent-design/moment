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
 jobs:{id:string; phase:string; proposalDigest?:Digest}[];
 proposal?:{digest:Digest; value:import('./index.js').Json};
 omittedFields:string[]; limitations:string[];
}
