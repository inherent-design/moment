# Programmatic and transport contract

[The API declarations](../../contracts/index.ts) define the `0.1` programmatic interface. Native methods use JSON-RPC 2.0 over a local, user-owned Unix socket. The JavaScript client also implements local adapters for discovery, workspaces, captures, and housekeeping. Domain calls from the client, MCP, and the CLI follow the same authorization rules.

## Requests and results

Indexed foreground cohort commands additionally negotiate `includeCohorts: true` in `system.describe` and require `captureCohorts: "indexed-v1"` alongside scoped capture admission. This optional shape leaves earlier default descriptions unchanged. [Capture preservation](captures.md) owns the operator formats, bounded current reads, and recovery semantics.

Capture controllers request `system.describe` with `includeCapabilities: true` to negotiate `captureAdmission: "scoped-v1"`, then request `context.get` with `includeAuthorityRevision: true`. Default responses preserve the earlier shape for existing strict clients; bootstrap responses also omit this opt-in metadata. The epoch advances on admitted policy activation, grant changes, context closure, and resource-ceiling changes, independently of unrelated graph/incident revisions. An explicit zero is the host's initial observed epoch. Scoped capture plans require both the running-host capability and the requested epoch: a stored field echoed by an older host is insufficient. Unsupported negotiation refuses the scoped operation; it does not silently weaken the fence. These observations do not relax ordinary mutation `expectedRevision` checks or grant effect authority.

`MomentClient.call(method, input)` resolves to `Result<Output<typeof method>>`. On the wire, successful JSON-RPC calls return that `Result` as `result`, including domain failures with `ok: false`. JSON-RPC parse, invalid-request, unknown-method, and invalid-params failures use standard JSON-RPC error responses. Every request requires a string ID of 1 to 128 UTF-8 bytes; batches and notifications are unsupported in `0.1`. The client maps disconnected or indeterminate writes to `OUTCOME_UNKNOWN` and retains the exact request for reconciliation.

Malformed method inputs return the JSON-RPC invalid-params error. A shape-valid request refused by domain admission retains its `Result` error, including `INVALID_ARGUMENT`, a useful message, and any structured details. For incident evidence refusals, `details.reason` identifies `IncidentEvidenceMissing` or `IncidentCompletionMissing`, and `details.path` identifies `/evidence` or `/evidence/sources`; neither echoes submitted evidence or inaccessible record contents. A confirmed invalid request can be corrected using the current revision and a new idempotency key. An uncertain write must first be reconciled using its original exact request.

Use newline-delimited UTF-8 JSON frames, with a maximum of 1 MiB per frame before parsing. Duplicate object keys, non-finite numbers, unknown fields at declared boundary objects, and invalid UTF-8 are invalid input. `Json` payloads may carry additional data only within their registered schema. A parser that cannot reject duplicate keys is not sufficient for the admitted runtime boundary. Connections authenticate the operating-system peer or an explicitly configured principal credential; possession of a caller-supplied `principalId` is never authentication.

The initial socket is user-only. Agents needing distinct authority require separate authenticated credentials issued by the local host owner. Credentials and session bindings remain outside request JSON and prompts. A full-access host process can bypass a user-space daemon, so agent isolation is an adapter and OS enforcement concern as well as an API policy concern.

The implemented transport accepts one RPC per connection. Send `Authorization: Bearer <token>` and a newline before the JSON-RPC frame. The native client reads this token from the user-only `runtime/owner.json` file or an explicitly selected private credential; it never places it in RPC parameters or command arguments. Incorrect authentication closes the connection without admitting a request.

The `owner-local` bootstrap profile binds the context to the authenticated operator and records an initial policy and installed relation schemas atomically with context creation. Policy publication, activation, evaluation, grants, semantic transitions, deterministic rules, views, capability negotiation, execution control, durable events, wake scheduling, recipient mailboxes, and prompt composition are implemented. Check `system.describe` for the running service’s kernel and service methods. The list describes capabilities. Current credentials and policy determine which calls succeed. The exact installed local byte-verifier profile dispatches to a fixed guarded process; generic shell, model, VM, and peer providers are not implemented. Completion requires attributable accessible source references and current admission; it does not independently judge textual completion criteria.

Previously created contexts keep their saved policy. Newly installed methods require an explicit admitted policy update if that policy lacks the corresponding action; a daemon upgrade does not silently expand authority.

The [managed integration contract](managed-integration.md) supplies implemented catalog/instance metadata, `incident.list`, and owner-only `service.stop`. The authenticated socket description additionally reports the actual principal and its selected grant bindings; client labels cannot supply this attribution. Post-dispatch internal, oversize and invalid responses are `OUTCOME_UNKNOWN` with the retained exact request; readback or the original receipt establishes what happened.

`pnpm moment credential <principal-id> '<bindings-json>'` is a local owner operation that creates a private file under `runtime/credentials/`. Bindings map each context ID to its exact grant reference. The registry admits at most 256 files, each no larger than 16 KiB and containing at most 100 context bindings. The selected principal must differ from the bootstrap operator. Only private, user-owned regular files are accepted; symlinks are refused. The service authenticates the token, binds its principal and context grant outside request parameters, and rechecks the actual grant chain on every call. A transport credential alone cannot create authority. `MOMENT_CREDENTIAL_FILE` or the typed client's `credentialFile` option selects a credential without putting its token in command arguments.

Daemon ownership is claimed in SQLite under `BEGIN IMMEDIATE`. A second live owner is refused. A dead process claim can be replaced after process-liveness inspection; a stale owned socket is removed only after a connection probe establishes that it is not serving. Ambiguous liveness leaves it intact. This supports process restart on the local host, not independent copies of the database on multiple hosts.

The CLI accepts inline JSON or `call <method> --file <path|->`; `-` selects stdin. File/stdin reads stop above 1 MiB, reject invalid UTF-8, and use the same strict JSON parser before opening a store or sending a request. The file is command input, with no shell expansion, interpolation, implicit environment loading, or retry-key replacement. Local parsing errors and unavailable files exit nonzero without admission.

Owner-local `memory.*` operations use a separate session store. `memory.configure` uses its own subscription revision and `(session, idempotencyKey)` identity; its exact retry retains the original outcome while the enrollment projection always reflects current authoritative state. `memory.focus` instead guards `expectedFocusRevision`, independently of enrollment, set manifests and cache content. Exact focus replay returns its original receipt without restoring an older selection. `memory.read` reports configured and observed automation state separately from cache revision and the selected/active working sets. Intake/reconstruction retry identity is `(runtimeId, sessionId, deliveryId)`; retain exact input on replay. Native session IDs do not authorize access. Cancellation and uncertain-dispatch reconciliation act on their explicit input/dispatch identity; they do not advance a semantic context revision. [Session memory](integration.md#session-conversational-memory) owns the connected behavior.

### Use the JavaScript client

Add `@inherent.design/moment` to the project at the same version as the [installed CLI](../../README.md#install). For this release, run `pnpm add --save-exact @inherent.design/moment@0.2.0-preview.21`. Import `createClient` from `@inherent.design/moment/client`. Use the absolute home shown by `moment status --details`. Start the matching service first. This client never starts a service.

```js
import { createClient } from '@inherent.design/moment/client';

export async function readHandoff(home, contextId, incidentId) {
  const client = createClient(home);
  const selected = await client.call('workspace.attach', { contextId, incidentId });
  if (!selected.ok || selected.value.kind !== 'attached') return selected;
  const { systemId } = selected.value.attachment;
  return client.call('workspace.read', {
    target: { systemId, contextId, incidentId },
  });
}
```

Inspect `ok` before reading `value`. A selection can require a choice. A successful read can omit details. Start with an ordinary read even if the incident has no continuation. For a [timeline](managed-integration.md#read-a-project-timeline), select 1–32 references or an incident with that many continuation references. TypeScript callers can import types from `@inherent.design/moment/contracts`.

`createClient(home).call` handles socket methods and the local adapters in `ManagedMethods`. Only `bindings.discover` works offline. The other adapters verify the running catalog and use the selected credential for their domain calls. Pass `{ credentialFile }` as the second argument for a delegated credential. Each RPC uses its own timeout. Keep the original input for a write that might have succeeded.

`request`, `moment call`, and the socket itself accept native methods. Sending an adapter name such as `workspace.read` directly to the socket yields “Method not found.” Use the client’s `call` method, or the [configured MCP profile](managed-integration.md#mcp-projection-and-results) when it exposes the operation.

### Local read guard

An opt-in macOS reader can check whether a context changed while a reply was in transit. Use a short, private store path. When the service is stopped, run `MOMENT_LOCAL_READ_GUARDS=1 moment start` with the matching launcher before reconnecting clients. For the owned MCP bridge, add `--local-read-guards` to both the [connect preview and apply](managed-integration.md#updating-moment). Review the launcher's `MOMENT_LOCAL_READ_GUARDS` value in the preview. The flag is macOS only and requires a socket path shorter than 104 bytes, including the runtime directory, a separator, and the 34-byte name.

A bridge that starts the service on demand leaves guards off. Starting an already running instance leaves its settings unchanged. Omit the variable at the next service launch to disable guards.

The reader requests `_meta["moment/readGuard"] = 1` on `workspace.read`. The bridge requests the same transport metadata on the final authenticated `context.get`. A successful guarded response includes the short socket name in that metadata. It leaves the catalog value, operation schemas, and tool text unchanged. Use matching builds. An older service can refuse the extension.

The reader must already know the canonical, owner-only runtime directory. Accept only `r-` followed by 32 lowercase hexadecimal digits. A nonblocking connection to this local socket is the final observation. Send no data. A missing guard, connection failure, or untrusted path cannot authorize sharing. Ordinary inspection remains available without the extension.

The service can share a listener only for the same context revision, principal, and grant. It holds at most 64 listeners for up to 30 seconds each and closes affected listeners before committing a context change. A rollback can require a fresh read. A historical read, a deadline or expiry in the checked authority, or a policy that consults the clock cannot receive a guard. The service can decline when the socket path is too long or capacity is exhausted.

This check relies on the single writer and a trusted private directory. It covers changes in the service up to the connection observation. It cannot recall a request, validate an external credential-file edit, or cover changes after that observation. An earlier display, cache age, or elapsed-time estimate alone cannot substitute for a current check.

## Scalar and content rules

Object and principal IDs are lowercase UUIDs. A policy clause’s local `rules[].id` is a string label, matching the installed `owner-local` clause. Revisions, sequences, counters, sizes, and limits are nonnegative JavaScript-safe integers; fencing tokens and committed revisions start at one. Instants use RFC 3339 UTC with `Z` and up to three fractional digits for the initial runtime's millisecond clock. Digests are `sha256:` followed by 64 lowercase hexadecimal digits. Canonical JSON hashing follows RFC 8785; artifact digests hash decoded bytes. Binary artifacts use strict RFC 4648 base64 without whitespace. The maximum decoded artifact size through this API is 512 KiB; larger storage transport is deferred.

`SchemaRef` binds an exact name, version, and digest. Schema documents use JSON Schema 2020-12 and local references only. The registry rejects a name/version reused with different bytes. Unknown schema references are invalid. Shape validation does not replace domain invariants in the reference documents. TypeScript declarations alone do not validate untrusted JSON.

## Consistency and retry

Read the installed operation’s `mode`, `effects`, and `retryIdentity` before building a retry. For example, `incident.create` uses the context revision. For `housekeeping.acquire` and `housekeeping.release`, `coordination-revision-key` refers to the coordination ledger’s revision. Retain the exact input and key. An ambiguous result with no retry identity needs an operation-specific check before another write.

Every kernel mutation except context bootstrap includes `expectedRevision` and `idempotencyKey`. The kernel authenticates the principal, checks visibility of an existing receipt, then checks the idempotency record before performing new admission. The key scope is `(principal, context, method, key)`. An identical request digest returns the recorded response without repeating effects. Reusing a key with different input returns `IDEMPOTENCY_CONFLICT`. A revoked principal cannot use receipts to read data it can no longer access.

First-time writes require the exact current context revision, current permission, and all domain checks. Commit increments revision once and stores response, events, and outbox together. An expired or lost response is resolved by retrying the exact original request; a new key creates a new requested action. Receipts remain for the lifetime of the context in the initial implementation. Context bootstrap scopes its key to principal and system because no context exists yet.

Read methods can pin `atRevision`. Omission selects the current snapshot. Pagination cursors are opaque, scoped to principal, active grant chain, context, query, and snapshot, and recheck current access on every page. The initial page limit is 1 to 100; `waitMillis` is 0 to 30000. Missing and inaccessible IDs return `NOT_FOUND` for object lookups. Retention invalidation returns `CURSOR_EXPIRED`, requiring a new authorized snapshot, never silently skipping events.

Graph and view cursors use separate scopes, authenticated encryption, random nonces, and fixed-size envelopes. A cursor from one view cannot request raw graph data or another view. Earlier cursor formats require a fresh query and return `CURSOR_EXPIRED`. View results expose a visible-content digest rather than the global snapshot revision; see [perspectives](model.md#perspectives). Raw graph reads explicitly include their snapshot revision and require separate method admission.

`events.read` with a nonzero wait requires no `atRevision`; it waits for the next authorized event after the cursor, up to the bound. A fixed-revision read requires `waitMillis: 0`. Event delivery is at least once. Persist the consumer cursor only after processing; deduplicate by event ID. Current policy still governs historical reads.

Event pages always return a resumption `nextCursor`, including empty pages and the current end of the stream. Each read scans at most 4,096 retained events; continue from the cursor to drain a larger backlog. Cursors bind the principal, grant chain, context, and optional historical ceiling. A long poll listens before its read, rescans on commit notifications, and rechecks current authority before returning. It retains no model process. Disconnect aborts its listener. The client timeout covers the requested wait; the service admits at most 256 simultaneous connections.

Events disclose notices for authorized affected subjects. One transaction can emit separate notices for different subjects; a notice requires visibility of at least one of that subject's admitted changes, and hidden provenance is not serialized. Private visibility requirements remain inside the store. Causal references are disclosed only when their events remain accessible, within a 64-event visibility bound. Raw event sequences and snapshot revisions expose context activity to principals explicitly granted `events.read`; use views when that metadata should stay hidden. Scoped event permission does not grant record payload or evidence access.

## Operation boundaries

Inputs and outputs are defined once in `Methods`. This table identifies the semantic owner and each operation's consequence.

| Method | Contract |
| --- | --- |
| `system.describe` | Negotiates exact protocol version and reports implemented methods. It does not advertise unimplemented declarations. |
| `host.produce` | Internal owner-local foreground launcher for one admitted run. Executes the original command, records actual same-child/group observations, and refuses to relaunch an uncertain dispatch. No artifact retirement or remote-outcome proof. |
| `host.observe` | Internal owner-local managed hook intake. Validates the adopted host contract and native event identity, propagates recoverable enrollment, and reports actual selected coverage. Never a model tool. |
| `service.stop` | Owner-only graceful stop request for an exact service instance; acknowledgment does not prove retirement. |
| `housekeeping.verify` | Runs the explicit bounded verification producer over an admitted shared input, preserving creation-time roles, original outcome and resumption; owner-only operator utility with no parent or native-goal activation. |
| `housekeeping.enroll` | Explicitly admits one sealed ordinary producer package to its separately configured standing scope after terminal/writer, original-role, witness, and dependency checks; operator-only, with no command execution, path discovery, or parent/goal change. |
| `housekeeping.acquire` | Reserves exact declared regular artifacts or measured local-volume capacity under owner-local coordination; it grants no file access or effect authority. |
| `housekeeping.release` | Releases exact retained coordination handles after actual work settles; stale handles preserve all other reservations. |
| `housekeeping.status` | Reads actual owner-local preparation, selected proposals, and separately enrolled bounded execution/holds/recovery under a response budget; grants no effect authority, enrollment, or goal activation. |
| `memory.configure` | Changes future automatic memory enrollment for an explicit actual native session using the observed subscription revision; owner-local, inference-free, with exact retry and queued-automatic cancellation disposition. |
| `memory.read` | Reads owner-local session memory, exact selected sources, pending/gap coverage, the latest successful checker assessment and explicit whole-source omissions. Reading invokes no checker. |
| `memory.notice.read` | Compares the active purpose’s bound incident and guide observations under current owner access. An explicit read preserves the comparison baseline. |
| `memory.hook` | Internal owner callback for an enrolled root session. Prepares one bounded [return notice](integration.md#check-a-return-notice) in the memory map and records its comparison marker. It cannot attest to delivery. |
| `memory.recovery.read` | Takes the same selection as `memory.read`. Adds an owner-only enrollment comparison and [capacity observations](managed-integration.md#diagnosing-incomplete-continuity). It never starts a retry or repairs the hint. |
| `memory.assessments.read` | Pages source-attributed assessment summaries or recovers one bounded basis/profile/outcome, with explicit retired/legacy qualification, component omissions and independently identified UTF-8 ranges. No inference or focus change. |
| `memory.focus` | Selects, revises or releases a session-local working set using its focus revision and exact retry key. Optional work/guidance bindings verify current access and exact selected bytes. Retained selection values can be shared by explicit seeding; pending/unknown work retains its target. No inference, enrollment, authority or goal change. |
| `memory.observe` | Owner-local lifecycle intake retains submitted evidence under its delivery identity and queues evaluation. Never a model tool. |
| `memory.rebuild` | Queues bounded reconstruction from explicit earlier sources, using either the legacy default cache revision or an explicit working-set identity/revision. Original provenance and exact older intake targets remain preserved. |
| `memory.cancel` | Cancels pending input; possible native dispatch remains unknown until observed or reconciled. |
| `memory.reconcile` | Resolves the current unknown checker dispatch with observed output, observed cancellation, or evidence that dispatch did not start. |
| `context.create` | Creates an open context from an installed bootstrap profile, subject to system authorization. |
| `context.get` | Reads the context at the authorized snapshot. |
| `context.limits` | Operator-only revision of an existing local resource ceiling with nonempty accessible evidence; preserves usage, reservations, identity, policy and grants. |
| `guidance.register` | Operator registers/revises/withdraws a canonical source association. |
| `guidance.refresh` | Explicit authorized capture/observation; no inference. |
| `guidance.review` | Admit a bounded candidate assessment through the existing execution lifecycle. |
| `guidance.read` | Read source/candidate/result detail and coverage without capture, inference or adoption. |
| `control.get` | Reads an authorized policy, grant, rule, capability, schedule, or view snapshot by exact reference. |
| `context.close` | Closes admission, requests cancellation, and retains recovery paths; see [reactions](reactions.md). |
| `schema.publish` | Admits an immutable schema document after digest and bounded-schema checks. |
| `schema.get` | Retrieves an admitted schema by exact name, version, and digest. |
| `incident.create` | Creates an incident in its stated initial status. Non-open admission requires evidence and both create/update authority; completion requires accessible source evidence. |
| `incident.get` | Reads its current or historical snapshot. |
| `incident.list` | Pages full incidents by default. Set `view` to `summary` for a reference, original digest, status, and short routing label with a truncation flag. Use the [workspace view](managed-integration.md#search-through-an-agent) to search the current context in pages of 1–20. Each view applies current incident permissions before pagination. Keep the view and filters unchanged when following a cursor. |
| `incident.update` | Revises its intent or state with evidence under [model](model.md) lifecycle rules. |
| `graph.query` | Returns selected semantic records and separately attributable support. |
| `graph.transact` | Atomically admits graph changes, preserving structural invariants and protected control boundaries. |
| `policy.publish` | Stores a candidate policy; publication does not activate it. |
| `policy.activate` | Activates the candidate under current authority and its verification criteria. |
| `policy.evaluate` | Explains an authorization decision for this principal and snapshot; see [authority](authority.md). |
| `grant.issue` | Issues an attenuated grant under existing delegation. |
| `grant.revoke` | Revokes the grant and its descendant authority. |
| `rule.publish` | Admits an immutable deterministic reaction rule. |
| `reaction.evaluate` | Evaluates a rule without mutation or external effects. |
| `transition.propose` | Stores a candidate semantic change and effect plan without executing it. |
| `transition.commit` | Rechecks and commits the candidate, with effects queued atomically. |
| `transition.get` | Reads proposal, commit, or rejection state. |
| `capability.advertise` | Stores a provider-bound, expiring capability advertisement. |
| `capability.match` | Reports exact contract compatibility and current eligibility; see [integration](integration.md). |
| `execution.request` | Queues one admitted execution and reserves its resources. |
| `execution.get` | Reads execution state, attempt, lease, and known outcome. |
| `execution.claim` | Acquires a fenced lease for the authenticated provider. |
| `execution.heartbeat` | Records dispatch readiness or extends the current lease. |
| `execution.finish` | Records the current attempt's observed outcome. |
| `execution.reconcile` | Resolves an uncertain outcome using attributable provider evidence. |
| `execution.cancel` | Requests cancellation or cancels an undispatched execution. |
| `schedule.put` | Installs a bounded wake condition and its immutable rule. |
| `schedule.cancel` | Stops future trigger admission; already admitted executions need separate cancellation. |
| `schedule.get` | Reads authorized schedule status, pending occurrence identities, and current active executions. |
| `events.read` | Reads or long-polls authorized events after a scoped cursor. |
| `messages.send` | Persists a bounded, attributed message in the recipient mailbox. |
| `messages.read` | Reads the authenticated recipient's mailbox. |
| `messages.ack` | Records delivery acknowledgment for that recipient; it does not accept the requested work. |
| `view.publish` | Admits an immutable projection definition. |
| `view.read` | Returns a permission-filtered projection of one snapshot. |
| `prompt.compose` | Renders a digest-bound prompt from a template and authorized evidence. It invokes no model. |
| `exchange.export` | Produces an explicit authorized evidence bundle. |
| `exchange.import` | Admits a peer bundle as attributed evidence with foreign identities retained. |
| `artifact.put` | Stores small immutable bytes after digest, size, and permission checks. |
| `artifact.get` | Retrieves bytes only through an authorized context reference; knowledge of a digest is insufficient. |

Generic selector fields intersect. Omitted `ids` or `schemaNames` mean no restriction for that field; explicitly empty arrays match nothing. `relatedTo` selects records incident to a visible relation, filtered by `relationRole` when supplied. `relationRole` without `relatedTo` is invalid. Queries with `assertionStatus: any` may include unsupported records; `asserted` requires current applicable support. Current visibility always applies.

## Errors

`Fault.code` is stable machine-readable classification; `message` is a concise explanation without hidden data or credentials. `details` is bounded JSON containing authorized diagnostic references. `retry` directs recovery: `same_request` retains bytes and key, `refresh` obtains a fresh snapshot and new proposal, `reconcile` investigates an uncertain outcome, and `never` requires a changed condition or request.

Revision conflicts and stale leases are not transient success. Policy evaluation errors yield `POLICY_INDETERMINATE`. Expired advertisements yield `CAPABILITY_UNAVAILABLE`. Resource admission failures yield `LIMIT_EXCEEDED`. A timeout around an external effect yields `OUTCOME_UNKNOWN` unless the provider supplies stronger evidence. Internal exceptions cannot become permissive policy decisions or successful execution receipts.

## Store boundary

`StorePort` is a trusted in-process interface. `Snapshot.controlState` and `DurableBatch.controlChanges` carry kernel-private versioned records; they are never accepted from untrusted wire requests. The initial implementation uses a single local writer and SQLite transactions. A commit stores state, revision, events, idempotency response, and outbox together. Blob staging precedes commit; committed artifact references remain recoverable after restart. Schema migrations, backup, and storage retention follow [storage](storage.md).

Private event visibility alternatives can accompany trusted batch drafts. Public event serialization removes them. In-process commit notifications are advisory wake signals; durable event rows and scoped cursors own delivery and recovery. Losing a notification does not remove a retained event.

## Complete proposed evolution boundary

[Evolution declarations](../../contracts/evolution.ts) define seven additional proposed methods and their source, purpose, guidance, assessment, work, and handoff payloads. [Guidance](guidance.md#public-operation-contract) owns that method table; [purpose](purpose.md) and [work](work.md) own interpretation and effects. These types are deliberately outside the installed `Methods`/`ManagedMethods` and catalog until implementation. Existing request validation, authenticated admission, context revision/retry semantics, bounded output, and uncertainty handling continue to apply. Type checking or source publication cannot advertise callable availability.
