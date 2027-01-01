import type { NativeConnection } from '../runtime/codex.mjs';
import type {CaptureMaintenancePolicy,CaptureWorkPolicy,CaptureCompactionRequest,CaptureReadInput} from './captures.js';
export type NativeInvocation = NativeConnection['invoke'];
/** The adapter reports its consumed API contract independently of schema export. */
export function nativeApiBasis(connection: NativeConnection, result: Awaited<ReturnType<NativeInvocation>>): [string, string] {
  // @ts-expect-error The runtime has no generated-schema digest property.
  connection.schemaDigest;
  // @ts-expect-error Invocation results use the consumed API contract identity.
  result.schemaDigest;
  return [connection.apiContractDigest, result.apiContractDigest];
}
/** Compile-only usage examples; these do not execute the proposed runtime. */
import type {
  Atom, Change, Condition, ExecutionIntent, Input, Limits, MomentClient,
  Outcome, Policy, Ref, Request, Result, Schedule, HostPort,
  AdvertisedBinding, AttachmentResult, ManagedMethods, OperationBinding,
  ImplementationReceiver, ImplementationCheck, ImplementationHandoff, ImplementationPin, Digest,
} from "./index.js";

// A guarded return can supply a comparison. Use one named reader at a time.
export function selectedComparison(packet: ManagedMethods['workspace.read']['output'], receiver: string,
  candidateId: string): ManagedMethods['matrix.assess']['input'] | undefined {
  const {selection,returnPoint,attachment:{systemId,contextId,projectId,incidentId}}=packet;
  if (!selection || selection.checkout || !incidentId || returnPoint?.state!=='recorded') return;
  const candidate=returnPoint.point.sources.find(pin=>pin.id===candidateId);
  if (!candidate) return;
  return {target:{systemId,contextId,incidentId,...(projectId?{projectId}:{})},
    select:{expected:selection.digest},candidate,receiver};
}
export function selectedContext(result: AttachmentResult): string | undefined {
  return result.kind === "attached" ? result.attachment.contextId : undefined;
}
const workspaceSelection: ManagedMethods["workspace.attach"]["input"] = { location: "/explicit/project" };
export const discoveryExample: ManagedMethods["bindings.discover"]["input"] = { operationId: "incident.get", limit: 1 };
export async function managedClientExample() {
  const { createManaged } = await import('../runtime/managed.mjs');
  const client = createManaged({ root: '/explicit/central/moment' });
  const selected = await client.call('workspace.attach', { contextId: '22222222-2222-4222-8222-222222222222' });
  if (selected.ok && selected.value.kind === 'attached') {
    const { systemId, contextId, incidentId } = selected.value.attachment;
    await client.call('workspace.read', { target: { systemId, contextId, ...(incidentId ? { incidentId } : {}) } });
  }
  // @ts-expect-error Transport authority cannot be supplied as managed routing input.
  await client.call('workspace.read', { target: { systemId: 'system', contextId: 'context', principalId: 'forged' } });
}
export const futureIncidentList: Input<"incident.list"> = { contextId: "22222222-2222-4222-8222-222222222222", statuses: ["open", "resting"], limit: 10 };
export function bindingForAdvertisement(binding: AdvertisedBinding): string { return binding.mcpName; }
export function checkManagedNarrowing(result: AttachmentResult, declared: OperationBinding & { availability: "declared" }): void {
  // @ts-expect-error An unresolved selection has no attached context until discriminated.
  result.attachment.contextId;
  // @ts-expect-error A declaration alone cannot be advertised as implemented.
  bindingForAdvertisement(declared);
}
export const forgedSelection: ManagedMethods["workspace.attach"]["input"] = {
  ...workspaceSelection,
  // @ts-expect-error Transport principal identity cannot be supplied by attachment input.
  principalId: "caller-claim",
};

const contextId = "22222222-2222-4222-8222-222222222222";
const incidentId = "33333333-3333-4333-8333-333333333333";
const ref: Ref = {
  systemId: "11111111-1111-4111-8111-111111111111",
  contextId,
  id: incidentId,
};
const evidence = { sources: [ref], method: "fixture-observation", artifactDigests: [] };
export const historicalIncidentCreation: Input<"incident.create"> = {
  contextId, expectedRevision: 1, idempotencyKey: "historical-admission", id: incidentId,
  incident: { purpose: "Retain completed prior work", completionCriteria: ["Inspect its admitted sources"], status: "completed", continuation: [ref] },
  evidence,
};
// @ts-expect-error Non-open creation must supply its admission evidence.
export const missingInitialStateEvidence: Input<"incident.create"> = {
  contextId, expectedRevision: 1, idempotencyKey: "missing-evidence", id: incidentId,
  incident: { purpose: "Deferred work", completionCriteria: [], status: "resting", continuation: [] },
};
const limits: Limits = {
  concurrentExecutions: 1,
  cpuMillis: 1000,
  memoryBytes: 16777216,
  outputBytes: 4096,
  modelTokens: 0,
  apiSpendMicrounits: 0,
  currency: "USD",
};

export const observation: Atom = {
  kind: "atom",
  id: "44444444-4444-4444-8444-444444444444",
  schema: { name: "example.observation", version: "1", digest: `sha256:${"0".repeat(64)}` },
  value: { observed: "fixture is present", sourceRevision: "example-only" },
};

export const graphRequest = {
  jsonrpc: "2.0",
  id: "request-1",
  method: "graph.transact",
  params: {
    contextId,
    expectedRevision: 4,
    idempotencyKey: "record-observation-1",
    changes: [{ kind: "record.put", record: observation }],
  },
} satisfies Request;

export const scopedCondition: Condition = {
  kind: "equal",
  left: { kind: "binding", name: "incidentId" },
  right: { kind: "literal", value: incidentId },
};

export const candidatePolicy: Policy = {
  id: "55555555-5555-4555-8555-555555555555",
  rules: [{ id: "allow-fixture-observation", effect: "permit", actions: ["graph.transact"], when: scopedCondition }],
  limits,
  evidence,
};

export const execution: ExecutionIntent = {
  id: "66666666-6666-4666-8666-666666666666",
  incidentId,
  capability: { ...ref, id: "77777777-7777-4777-8777-777777777777" },
  grant: { ...ref, id: "88888888-8888-4888-8888-888888888888" },
  input: { fixture: "selected-input" },
  limits,
};

export const wakeOnEvidence: Schedule = {
  id: "99999999-9999-4999-8999-999999999999",
  incidentId,
  rule: { ...ref, id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
  wake: {
    kind: "event",
    eventTypes: ["graph.transact.committed"],
    selector: { schemaNames: ["example.observation"], assertionStatus: "asserted" },
    mode: "each",
  },
  recurrence: "rearmAfterCompletion",
  coalesce: true,
};

export const uncertain: Outcome = { kind: "unknown", detail: "Receipt unavailable after dispatch", evidence };

export const retryAfterObservation: Input<"execution.reconcile"> = {
  contextId,
  expectedRevision: 10,
  idempotencyKey: "reconcile-1",
  executionId: execution.id,
  attempt: 1,
  resolution: { kind: "retry", basis: "not_started", evidence },
  usage: { cpuMillis: 0, memoryBytes: 0, outputBytes: 0, modelTokens: 0, apiSpendMicrounits: 0 },
};

export async function readIncident(client: MomentClient): Promise<Result<string>> {
  const result = await client.call("incident.get", { contextId, incidentId });
  return result.ok ? { ok: true, value: result.value.value.purpose } : result;
}

// A mutation must carry a revision guard and retry identity.
// @ts-expect-error Missing mutation guards.
export const unguarded: Input<"graph.transact"> = { contextId, changes: [] };

// Protected control state is not a generic graph operation.
// @ts-expect-error Unknown graph change discriminant.
export const bypass: Change = { kind: "policy.activate", policy: ref };

// An uncertain effect cannot be represented as success without an output.
// @ts-expect-error Success requires an output and evidence.
export const inventedSuccess: Outcome = { kind: "succeeded" };

// Authentication comes from the transport, not caller-selected fields.
export const forgedCaller: Input<"incident.get"> = {
  contextId,
  incidentId,
  // @ts-expect-error Caller identity is not an input parameter.
  principalId: "another-principal",
};

// Arbitrary code is not a condition variant.
// @ts-expect-error Policy conditions do not execute JavaScript.
export const executablePolicy: Condition = { kind: "javascript", source: "return true" };

// A retry requires an explicit, supported reconciliation basis.
export const unsupportedRetry: Input<"execution.reconcile"> = {
  ...retryAfterObservation,
  // @ts-expect-error A timeout alone does not justify repeating an effect.
  resolution: { kind: "retry", basis: "timeout", evidence },
};

// Method and parameter shapes must remain paired.
// @ts-expect-error A graph transaction cannot use read-only parameters.
export const mismatched: Request = { jsonrpc: "2.0", id: "bad", method: "graph.transact", params: { contextId } };

// The implemented client exposes the same generic operation contract.
import { createClient } from '../runtime/client.mjs';
const connection = createClient('/compile-only-example');
export const described = connection.call('system.describe', { protocolVersion: '0.1' });
// @ts-expect-error The runtime client cannot accept a caller-selected identity.
export const clientForgery = connection.call('incident.get', { contextId, incidentId, principalId: 'forged' });

import type { ProjectedRecord } from './index.js';
declare const projected: ProjectedRecord;
// @ts-expect-error A projection exposes selected fields, not an implicitly complete record.
export const hiddenProjectionPayload = projected.value;

import type { BytesVerifier } from '../runtime/providers/bytes-host.mjs';
export const nativeVerifierPort = (adapter: BytesVerifier): HostPort => adapter;


export const registerGuidance: Input<"guidance.register"> = {
  contextId, expectedRevision: 11, idempotencyKey: "register-guide", id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", active: true,
  definition: { label: "Canonical project guidance", locator: { kind: "file", path: "/canonical/project/AGENTS.md" },
    selection: { kind: "whole" }, locations: ["/canonical/project"], classification: "private", evidence },
};
export const discoverGuidance: Input<"guidance.read"> = { contextId, location: "/canonical/project", maximumBytes: 16384 };
// The observation comes from an authorized local read, independently of Moment.
export function compareGuide(path: string, sourceId: string, wholeDigest: Digest, definitionDigest: Digest): Input<"guidance.read"> {
  return { ...discoverGuidance, compare: { observedFiles: [{ sourceId, path, wholeDigest, definitionDigest }] } };
}

export function receivingCheck(receiver: ImplementationReceiver, finding: ImplementationPin, resultDigest: Digest): ImplementationCheck {
  return { kind: "implementation-check/1", receiver, finding, test: "Restart with a populated cache and reopen the export.", outcome: "pass", resultDigest };
}

// Use the returned graph pin for the receiving check, never a source-branch result.
export function exporterHandoff(receiver: ImplementationReceiver, finding: ImplementationPin, check?: ImplementationPin): ImplementationHandoff {
  return {
    kind: "implementation-handoff/1", receiver, objective: "Reopen an export after restart.",
    constraints: ["Keep the existing file format."], decisions: ["Keep the local cache implementation."],
    failed: ["Clearing the cache hid the failure."], unverified: ["Two concurrent exports."],
    nextTest: "Restart while a second export is running.", guidance: [],
    transfers: [{ finding, decision: "test-only", reason: "Only the regression case applies here.", ...(check ? { check } : {}) }],
  };
}

export function readHandoff(receiver: ImplementationReceiver, detailRefs: Ref[]): ManagedMethods["workspace.read"]["input"] {
  return { target: { systemId: ref.systemId, contextId, incidentId }, detailRefs, timeline: { question: "handoff", receiver } };
}

export const selectedGuidance: Input<"guidance.read"> = { contextId, captureIds: [ref.id], representation: "whole", bodyRange: { offset: 0, byteLength: 4096 } };
export const resourceRevision: Input<"context.limits"> = { contextId, expectedRevision: 12, idempotencyKey: "resource-revision", limits, evidence };
// @ts-expect-error Reading neither invokes assessment nor changes execution policy.
export const readCannotAssess: Input<"guidance.read"> = { contextId, invokeModel: true };
// @ts-expect-error A ceiling revision cannot replace the context identity or policy.
export const resourceCannotReparent: Input<"context.limits"> = { ...resourceRevision, policy: ref };

const captureTarget={systemId:ref.systemId,contextId,incidentId:ref.id};
const captureDigest='sha256:0000000000000000000000000000000000000000000000000000000000000000';
export const legacyCapturePolicy:CaptureMaintenancePolicy={formatVersion:1,id:ref.id,revision:1,enabled:false,scope:[captureTarget],kinds:['archive'],maximumFiles:64,maximumBytes:1073741824,authority:evidence};
export const releasedCaptureWork:CaptureWorkPolicy={...legacyCapturePolicy,formatVersion:2,effects:['compact'],work:[{target:captureTarget,manifestDigest:captureDigest,runId:'terminal-fixture',role:'released',reason:'Selected findings replace obsolete staging.',releaseWhen:'No selected current, fallback, recovery, or raw consumer remains.',evidence}]};
export const compactRetiredEvidence:CaptureCompactionRequest={formatVersion:4,id:ref.id,target:captureTarget,manifestDigest:captureDigest,policyFile:'/explicit/private/policy.json',custodyFile:'/explicit/private/custody.json',payloadIds:['retired-frame-0001'],canonical:evidence,continuation:{summary:'Use the retained findings and explicit disposition history.',unresolved:[]}};
export const historicalCaptureRead:CaptureReadInput={target:captureTarget,historical:{record:ref,digest:captureDigest},includeHistory:true};
// @ts-expect-error Version1 policy cannot authorize the new compaction operation.
export const legacyCannotCompact:CaptureMaintenancePolicy={...legacyCapturePolicy,effects:['compact']};
// @ts-expect-error Observation retirement requires the version2 work policy and explicit support reconciliation.
export const legacyCannotRetireObservation:CaptureMaintenancePolicy={...legacyCapturePolicy,kinds:['observation']};
// @ts-expect-error A historical declaration cannot also select current lifecycle observations.
export const historicalCannotInspectLiveLifecycle:CaptureReadInput={...historicalCaptureRead,includeLifecycle:true};
