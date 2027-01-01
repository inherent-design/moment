/** Optional records read under the current incident. A stored statement is evidence, never permission. */
import type {AttachmentTarget,CheckoutRead,Digest,Id,Instant,MatrixCell,MatrixSnapshot,Revision} from './index.js';

export interface RecordPin {id:Id; revision:Revision; digest:Digest}
export interface CheckoutRequest {contextId:Id; location:string}
export interface ReadSelection {
 digest:Digest; contextRevision:Revision; incident:RecordPin; checkout?:CheckoutRead;
}
export interface SelectRead {expected?:Digest; checkout?:CheckoutRequest; original?:RecordPin}

export interface ReturnPoint {
 kind:'moment.return/1';
 target:MatrixSnapshot['target'];
 incidentRevision:Revision;
 incidentDigest:Digest;
 decision:string;
 holds:string[];
 next:string;
 previous:RecordPin|null;
 sources:RecordPin[];
}
export type CurrentReturn =
 | {state:'recorded';source:RecordPin;point:ReturnPoint}
 | {state:'changed'|'disputed'|'invalid';source:RecordPin};

export interface EvidenceInput {name:string; value:Digest; meaning:Digest}
export interface EvidenceUse {
 cell:string; receiver:string; dimensions:string[]; recipe:Digest; criterion:Digest; check:string;
 observation?:RecordPin; review?:RecordPin; runtimes:{name:string;activity?:RecordPin}[];
}
export interface EvidenceCandidate {
 kind:'moment.candidate/1'; target:MatrixSnapshot['target']; matrix:RecordPin;
 artifact:Digest; inputs:EvidenceInput[]; uses:EvidenceUse[];
}
interface AttributedEvidence {
 target:MatrixSnapshot['target']; cell:string; receiver:string; artifact:Digest; evidence:Digest;
}
interface ExerciseBasis extends AttributedEvidence {
 matrix:RecordPin; inputs:EvidenceInput[]; recipe:Digest; criterion:Digest;
}
type MeasuredOutcome='pass'|'fail'|'inconclusive';
export interface EvidenceObservation extends ExerciseBasis {
 kind:'moment.observation/1'; outcome:MeasuredOutcome;
 measured:string; limits:string;
}
export interface ExerciseReview extends ExerciseBasis {
 kind:'moment.exercise/1'; check:string; expected:string; counterexample:string;
 limits:string; verdict:'ready'|'hold';
}
export interface RuntimeActivity extends AttributedEvidence {
 kind:'moment.activity/1'; runtime:string; state:'active'|'inactive'; observedAt:Instant;
}

export interface AssessmentInput {
 target:AttachmentTarget & {incidentId:Id};
 select:{expected:Digest;checkout?:CheckoutRequest};
 candidate:RecordPin; receiver:string; cell?:string; maximumBytes?:number;
}
export interface EvidenceSource {pin:RecordPin; recordedBy:Id; recordedAt:Instant; evidence:Digest}
export interface AssessmentRow {
 cell:string; claim:string; recordedPhase:MatrixCell['phase']; recordedComplete:boolean;
 applicability:'disputed'|'unknown'|'recheck'|'reconsider'|'matches';
 inputs:{name:string; prior?:EvidenceInput; current?:EvidenceInput}[];
 differences:string[]; missing:string[]; recheckPath?:string[];
 observation?:EvidenceSource & {artifact:Digest;outcome:MeasuredOutcome;measured:string;limits:string;recipe:Digest;criterion:Digest;matrix:RecordPin};
 recipe:Digest; criterion:Digest; check:string;
 readiness:'qualifiable'|'held'|'unknown';
 review?:EvidenceSource & {verdict:ExerciseReview['verdict'];expected:string;counterexample:string;limits:string};
 runtimes:{name:string;reported:'active'|'inactive'|'unknown';source?:EvidenceSource;observedAt?:Instant}[];
}
/** Offline projection. Retain the exact source when sharing with a strict reader. */
export interface MatrixProjection {
 kind:'moment.projection/1'; matrixDigest:Digest; receiver?:string; candidate?:RecordPin; artifact?:Digest; selection?:Digest;
 cells:{id:string; recordedPhase:MatrixCell['phase']; stage:'unstarted'|'started'|'implemented'|'qualifiable'|'qualified';
  comparison:'absent'|'included'|'omitted'|'unexamined'; readiness:AssessmentRow['readiness'];
  applicability?:AssessmentRow['applicability']; outcome?:MeasuredOutcome; recheckPath?:string[];
  runtimes:{name:string;reported:'active'|'inactive'|'unknown';observedAt?:Instant;observation?:RecordPin}[]}[];
 outsideV1:string[]; acceptance:'unassessed';
}

/** Read-only challenge by a second, selected observation made after the candidate. */
export interface ChallengeInput extends AssessmentInput {cell:string; witness:RecordPin}
export interface ChallengeResult {
 kind:'moment.challenge/1'; target:AssessmentInput['target']; selection:ReadSelection;
 source:RecordPin; matrix:RecordPin; candidate:RecordPin; artifact:Digest; cell:string; receiver:string;
 state:'quiet'|'unresolved'|'propose'; declared:boolean; claim:string;
 witness:EvidenceSource & {outcome:MeasuredOutcome;measured:string;limits:string};
 observation?:EvidenceSource & {outcome:MeasuredOutcome};
 undeclared:string[]; missing:string[]; differences:string[]; recheckPath?:string[];
 check:string; counterexample?:string; holds:string[]; limits:string; acceptance:'unassessed';
}

export interface AssessmentResult {
 kind:'moment.assessment/1'; target:AssessmentInput['target']; selection:ReadSelection; source:RecordPin;
 matrix:RecordPin; matrixDigest:Digest; candidate:RecordPin; artifact:Digest; receiver:string;
 rows:AssessmentRow[]; omitted:string[]; unexamined:string[];
 acceptance:'unassessed'; limits:string;
}
