import type {Id,Digest,Ref,Evidence,CatalogIdentity} from './index.js';
import type {CaptureTarget,CaptureCustody,CaptureFileIdentity,CaptureManifest,CaptureNamespacedManifest} from './captures.js';

/** New operator family. Legacy capture schemas and their bounds remain frozen. */
export interface CaptureCohortRoot {
  id:string;
  /** Confined to the explicitly admitted namespace, never an arbitrary host root. */
  path:string;
  kind:'generated'|'task-world';
  guarantee:'meaning'|'exact';
  cutover?:'members'|'scope';
  removeEmptyDirectories?:boolean;
  /** Exact mode uses an independent, non-selected counterpart with matching relative names. */
  sourceRoot?:string;
  role:'candidate'|'released'|'held';
  creator:Evidence;
  terminal:Evidence;
  release:Evidence;
  lossAcknowledged:boolean;
  limitations:string[];
}

export interface CaptureCohortLimits {
  residentMembers:number;
  residentBytes:number;
  chunkFiles:number;
  chunkBytes:number;
  targetChunkMillis:number;
  maximumMillis:number;
  maximumActiveMillis:number;
  maximumRssBytes:number;
  maximumStoreBytes:number;
  recoveryReserveMillis:number;
  maximumMetadataBytes:number;
  maximumLogicalBytes:number;
  maximumReadBytes:number;
  maximumWriteBytes:number;
  minimumFreeBytes:number;
  maximumScratchBytes:number;
  readBytesPerSecond:number;
  writeBytesPerSecond:number;
  cpuMillisPerSecond:number;
  /** Explicit optional operator cutoff; not a representation or lifetime workload limit. */
  maximumFiles?:number;
}

export interface CaptureCohortPolicy {
  formatVersion:1; id:Id; revision:number; enabled:boolean;
  target:CaptureTarget;
  namespace:string;
  /** Native managed output binding, not an arbitrary physical root. */
  namespaceBinding?:{ref:Ref;digest:Digest;review?:{ref:Ref;digest:Digest}};
  roots:CaptureCohortRoot[];
  /** Optional streamed private JSONL of literal {rootId,path} rows. Paths are
   * relative to declared roots; no glob, recursion or whole-world coverage is inferred. */
  membership?:{formatVersion:1; path:string; digest:Digest; rows:number};
  exclusions:string[];
  authority:Evidence;
  findings:Evidence;
  continuation:CaptureManifest['continuation'];
  effects:('retire'|'recover'|'materialize')[];
  /** Explicit operator admission of observed membership; not proof of inspection or comprehension. */
  admittedSnapshotDigest?:Digest;
  /** Explicit current admission of additional cumulative recovery resources.
   * Membership, operation identity, throughput and preservation do not change. */
  recoveryBudget?:{planDigest:Digest; previousLimitsDigest:Digest; evidence:Evidence};
  limits:CaptureCohortLimits;
  /** Concrete continuing originals/inputs; native effects may not alias them. */
  keepers:{path:string; digest:Digest; evidence:Evidence}[];
  /** Required when selected bytes already have a governed legacy disposition. */
  legacy?:{policyFile:string; custodyFile:string; manifestDigest:Digest};
}

/** Same owner/reader contract, separately bound to this new policy's actual bytes. */
export type CaptureCohortCustody = CaptureCustody;

export interface CaptureCohortFile extends Omit<CaptureFileIdentity,'sha256'> {
  sha256?:string;
  digestObservation:'verified'|'not-read';
  attributeEncoding:'raw-v1'|'legacy-hex-v1';
}

export interface CaptureCohortMember {
  position:number; id:string; rootId:string; path:string;
  kind:'cache'|'world'; guarantee:'meaning'|'exact';
  before:CaptureCohortFile;
  source?:{path:string; before:CaptureCohortFile};
  held?:string;
  legacyId?:string;
}

export interface CaptureCohortIndexIdentity {
  dev:string; ino:string; size:number; mtimeNs:string; ctimeNs:string;
}

/** Snapshot identity is independent of disposition revision, admission epoch and cursor. */
export interface CaptureCohortSnapshot {
  formatVersion:1; id:Id; target:CaptureTarget; namespace:string;
  snapshotDigest:Digest;
  selectionDigest:Digest;
  membershipKind:'tree'|'files';
  index:{path:string; digest:Digest; identity:CaptureCohortIndexIdentity};
  files:number; directories:number; logicalBytes:number; allocatedBytes:number; maximumMemberBytes:number;
  coverage:'complete'|'partial'; held:number;
  roots:{id:string; path:string; kind:'generated'|'task-world'; guarantee:'meaning'|'exact'; sourceRoot?:string; cutover:'members'|'scope'; removeEmptyDirectories?:boolean; identity:CaptureCohortIndexIdentity; files:number; directories:number; scopeEligible:boolean}[];
  policyDigest:Digest; custodyDigest:Digest;
  evidence:Evidence;
  limitations:string[];
  metrics:{elapsedMillis:number; readBytes:number; peakRssBytes:number};
}

export interface CaptureCohortInspectRequest {
  formatVersion:6; operation:'inspect'; id:Id; target:CaptureTarget;
  policyFile:string; custodyFile:string;
}

export interface CaptureCohortRequest {
  formatVersion:6; operation:'retire'|'materialize'; id:Id; target:CaptureTarget;
  snapshotFile:string; snapshotDigest:Digest;
  policyFile:string; custodyFile:string;
  /** Materialization selects a completed exact-retirement operation. */
  sourceOperation?:string;
  members?:string[];
}

export interface CaptureCohortAdmission {
  authorityRevision:number; principalId:Id;
  incidentRevision:number; incidentDigest:Digest;
  contextRevision:number;
  evidence:{ref:Ref; digest:Digest; supportDigest:Digest}[];
  managedNamespace?:CaptureManagedNamespace;
}

export interface CaptureCohortPlan {
  formatVersion:6; id:Id; operation:'retire'|'materialize'; target:CaptureTarget;
  catalog:CatalogIdentity;
  request:CaptureCohortRequest;
  snapshot:CaptureCohortSnapshot;
  policyDigest:Digest; custodyDigest:Digest;
  admission:CaptureCohortAdmission;
  limits:CaptureCohortLimits;
  publicationBasis:{namespace:string;authority:Evidence;findings:Evidence;continuation:CaptureManifest['continuation'];managedNamespace?:CaptureManagedNamespace};
  files:number; held:number; logicalBytes:number;
  dispositionBefore?:{generation:number; digest:Digest; record:Ref};
  legacyReview?:{manifestDigest:Digest; policyDigest:Digest; custodyDigest:Digest; intersections:number; intersectionDigest:Digest};
  protections:string[];
  limitations:string[];
}

export type CaptureCohortState = 'planned'|'running'|'yielded'|'needs-recovery'|'effects-complete'|'complete'|'cancelled-partial';

export interface CaptureCohortProgress {
  formatVersion:1; target:CaptureTarget; operationId:Id; planDigest:Digest;
  operation:'retire'|'materialize';
  snapshotDigest:Digest; state:CaptureCohortState;
  cursor:number; files:number; confirmed:number; held:number; uncertain:number; remaining:number;
  observedRetirements:number; reconciledAbsences:number;
  directories:{removed:number; retained:number; uncertain:number};
  resourceProfile:{digest:Digest; limits:CaptureCohortLimits};
  logicalBytesRetired:number; allocatedUpperBound:number;
  publication?:{generation:number; digest:Digest; record:Ref};
  metrics:{elapsedMillis:number; cpuMillis:number; peakRssBytes:number; readBytes:number; writeBytes:number; metadataBytes:number; nativeSpawns:number; admissionChecks:number; evidenceReads:number; chargedReadBytes:number; chargedWriteBytes:number; chargedActiveMillis:number; readerCensuses:number; peakScratchBytes:number;pressure:'normal'|'warning'|'critical'|'unknown';};
  reason?:string;
  nextAction:string;
  limitations:string[];
}

export interface CaptureCohortReadSelection {
  operationId?:Id; snapshotId?:Id; cursor?:number; limit?:number;
}

export interface CaptureCohortAvailability {
 operationId:Id; snapshotDigest:Digest; state:CaptureCohortSummary['state'];
 availability:'present-unverified'|'intentionally-retired'|'materialization-required'|'unexpectedly-present'|'unknown';
 evidence?:Ref;
}

export interface CaptureCohortPacket {
  target:CaptureTarget;
  snapshot:CaptureCohortSnapshot;
  progress?:CaptureCohortProgress;
  service?:{
    observedAt:string;
    controller?:{pid:number; presence:'present-unverified'|'absent'|'unavailable'};
    native?:{pid:number; presence:'present-unverified'|'absent'|'unavailable'; recordedPhase:string};
    recovery:{controllerFile:string; nativeStateFile:string; snapshotFile:string};
    staging?:{unsettledMembers:number; wholeScopes:number; measuredBytes:'unknown'};
    accounting?:{profileDigest:Digest; nativeMillisLeft:number; controllerMillisLeft:number; readBytesLeft:number; writeBytesLeft:number; reserveMillis:number};
    dispatch?:{attempts:number; observedStarts:number; chargedMillis:number};
    limitations:string[];
  };
  members:{member:CaptureCohortMember; currentPath?:string; currentDisposition?:CaptureCohortAvailability; availability:'present-unverified'|'intentionally-retired'|'materialization-required'|'unexpectedly-present'|'unknown'|'historical-declaration'; evidence?:Ref}[];
  nextCursor?:number;
  omissions:string[];
}

/** One bounded public header; membership lives in the immutable indexed snapshot. */
export interface CaptureCohortSummary {
  snapshotId:Id; snapshotDigest:Digest; snapshot:CaptureCohortSnapshot;
  operationId:Id; planDigest:Digest;
  state:'pending'|'effects-complete'|'complete';
  operation:'retire'|'materialize';
  members?:string[];
  receipt?:Ref;
  previous?:Ref;
}

/** Additive indexed disposition. The legacy manifest schemas remain byte frozen. */
export interface CaptureIndexedManifest extends Omit<CaptureNamespacedManifest,'formatVersion'> {
  formatVersion:4;
  cohorts:CaptureCohortSummary[];
  /** Immutable cold/current index. Hot summaries are only a bounded convenience. */
  cohortCatalogue:{id:Id; path:string; digest:Digest; identity:CaptureCohortIndexIdentity; operations:number};
}

/** New representation. Formats1–4 and their snapshot encodings stay frozen. */
export interface CaptureManagedNamespace {
  path:string;
  binding:{ref:Ref;digest:Digest;review?:{ref:Ref;digest:Digest}};
  /** Original observed namespace location, not the current locator or authority. */
  origin:{path:string;device:string;inode:string;birthtimeNs:string};
}
export interface CaptureManagedCohortSummary extends CaptureCohortSummary {
  managedNamespace:CaptureManagedNamespace;
}
export interface CaptureManagedManifest extends Omit<CaptureNamespacedManifest,'formatVersion'|'namespace'> {
  formatVersion:5;
  /** The retained top namespace is the catalogue identity. Each indexed
   * operation independently qualifies its actual native output namespace. */
  namespaceMode?:'per-cohort';
  namespace:CaptureManagedNamespace&{evidence:Evidence};
  cohorts:CaptureManagedCohortSummary[];
  cohortCatalogue:CaptureIndexedManifest['cohortCatalogue'];
}

export interface CaptureCohortRecoveryRequest {
  formatVersion:7; operation:'recover-cohort'; originalPlan:CaptureCohortPlan;
  policyFile:string; custodyFile:string;
}
