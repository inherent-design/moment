import { readFileSync, readdirSync, writeFileSync, realpathSync } from 'node:fs';
import { relative, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileContract, pruneSchema } from './schema-compiler.mjs';
import { inputSchemas, defs } from '../runtime/input-schemas.mjs';
import { kernelMethods, managedMethods, serviceMethods } from '../runtime/operations.mjs';
import { canonical, bytesDigest, digest } from '../runtime/json.mjs';
import { instructions, continuityDirectiveVersion } from '../runtime/directives.mjs';
import { verifySemanticBuild } from '../runtime/semantic-manifest.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
export const outputPath = join(root, 'runtime/generated/bindings.json');
export const lockCopyPath = join(root, 'runtime/generated/source-lock.yaml');
const source = path => ({ path, digest: bytesDigest(readFileSync(join(root, path))) });
const summaries = {
  'artifact.bind':'Bind one dedicated project output namespace to its actual checkout/run and current native root observations. An explicit locator successor preserves the same settled physical object and predecessor. This enumerates no payloads and grants no loss, cleanup or native goal authority.',
  'artifact.resolve':'Resolve an original artifact namespace through its current locator and current native read/produce/retire permission. Replacement, withdrawal or an unsettled/protected scope is held. This is namespace-only admission, not membership, role release, reader/claim closure or an executable effect plan.',
  'managed.configure': 'Adopt or revise an owner-local managed host policy with exact source and resource bounds. This alone installs no trusted native hooks and proves no observed session, producer or retirement coverage.',
  'workspace.register': 'Associate one actual project checkout through current registry CAS and native identity observation. Preserve unrelated rows and reconcile a partial original registration without rewriting immutable history.',
  'checkout.observe': 'Observe one admitted registered checkout and its actual directory/Git identities. Replacement advances its generation; branch names and native agent labels grant no writer or disposal authority.',
  'session.attach': 'Register a stable native session and explicit exclusions under the adopted host policy. Caller registration establishes no native observed coverage, goal activation or shared-work ownership.',
  'session.bind': 'Select current durable work/checkouts and recoverably propagate the original native memory focus. Preserve newer focus and exact partial requests; binding grants no goal activation or filesystem authority.',
  'session.read': 'Read one owner-local session, current feature/operation facts and bounded selected work. Enrollment, observed input, checker results, current applicability and completion remain distinct.',
  'session.close': 'Explicitly close native admission after separately observed operations settle. Unknown runs retain custody, and pre-closure queued events cannot reopen it. No process is killed and no artifact retired.',
  'work.publish': 'Atomically publish one immutable current evidence head with recoverable predecessor/history under the current incident and source basis. Preserve original meaning/criteria and distinguish current, provisional and required support.',
  'participation.claim': 'Claim exact cooperative project/record/stream resources for one current session and work purpose. Native identities and current authority still apply; labels are not isolation or independent principals.',
  'participation.release': 'Release only the original scoped participant after its actual operations settle. Unknown child/run custody remains uncertain; absence, age and a closed UI do not release it.',
  'stream.configure': 'Configure one source-qualified producer stream, observed output-root identities, roles and independent checker/native resource frames. This neither runs a command nor authorizes unclassified output disposal.',
  'stream.begin': 'Admit the original bounded invocation under a current scoped producer participant and preserve its operation identity. This records admission only; it does not launch a process or prove output coverage.',
  'stream.observe': 'Publish only the actual receipt from the qualified native producer port. Caller success assertions cannot supply process completion, erase a known receipt or release another operation.',
  'stream.seal': 'Seal the same original run against actual native terminal evidence and declared artifact coverage. Unsupported/unverified output remains explicit; sealing neither selects a work head nor authorizes retirement.',
  'managed.status': 'Read bounded, authorized current work/session/stream facts and coverage gaps. Pages bind foreign work revisions, project associations and native focus; retained history is not a resident processing population.',
  'incident.reopen': 'Explicitly reopen a terminal purpose while preserving original criteria and historical evidence. Criteria changes require separate current owner evidence; reopening does not activate a native goal.',
  'host.produce':'Privately launch the original command of one already admitted producer run and retain its actual same-child receipt. An uncertain dispatch is never relaunched. Owned-process-group completion does not establish escaped descendants, remote effects, artifact membership, semantic review or retirement. Foreground operator integration only.',
  'housekeeping.enroll': 'Explicitly enroll one already sealed ordinary producer package in its separately configured standing family. Requires exact original roles/capture, released writer and actual terminal processes. Executes no command, closes no work and adopts no external paths. Current native authority/readers/preservation/capacity still gate every effect.',
  'housekeeping.verify': 'Run the explicit bounded input-verification producer under an existing parent. It declares a child environment before materialization, reads an admitted shared input without copying it, preserves the actual outcome/report and resumption, and leaves the parent/native goal unchanged. Local operator only; no arbitrary command, model call or cleanup authority. Preserve the exact request after uncertainty.',
  'housekeeping.acquire': 'Reserve exact declared regular artifacts or measured filesystem capacity for bounded work. Owner-local cooperative handles are not file access or cleanup authority. Preserve the exact expected coordination revision and retry key; inspect current capture availability before relying on a path. Unknown holders never expire from heartbeat or PID guesses.',
  'housekeeping.release': 'Release exact artifact/capacity handles after the actual reader/writer or work has settled. A stale handle refuses without releasing another reservation. This does not kill work, clear native recovery custody, change a goal or retire payloads.',
  'housekeeping.status': 'Inspect owner-local concurrent preparation, exact held/queued jobs and a selected immutable proposal. Proposals and coverage are observations, not effect authority or a global non-use proof. Read this status without enabling housekeeping or invoking a goal; missing detail retains its proposal digest.',
  'housekeeping.record': 'Publish a compact role/resumption package for an existing capture run and preserve the previous continuation. Local operator only. Recording does not authorize retirement, prove useful resumption, enable background work or activate a goal. Preserve exact retry input after uncertainty.',
  'housekeeping.read': 'Recover the current or explicit historical experiment package with bounded detail and separate capture freshness. Inspect selected witnesses and current captures before relying on paths. Missing detail retains recovery references; a served package is not evidence of comprehension or successful resumption.',
  'captures.read': 'Read current incident capture availability before relying on legacy paths. Select a membership page for bounded tree detail; follow needed evidence bodies rather than only forwarding references. includeLifecycle exposes pending effects and exact reconciliation paths. Declared sharing, recovery references and retirement differ from present bytes and hash verification. Reading neither mutates nor invokes a model. Owner-local publication, retirement, materialization and recovery require separate current policy/custody.',
  'system.describe': 'Inspect protocol, implemented methods and service identity.',
  'context.create': 'Create an owner-local governed context when work needs a new policy/resource boundary; preserve existing project conventions.',
  'context.get': 'Read the selected context and its current revision.',
  'context.limits': 'Local operator: revise a context resource ceiling with evidence while preserving usage and reservations. Existing policy and grants remain separately bounded.',
  'context.close': 'Close a context and stop admission of new work.',
  'incident.create': 'Retain purpose and continuation in its actual initial state, including historical or deferred work. Non-open creation requires evidence and current create plus update authority; completed requires accessible source evidence. Admission does not activate a native goal or replay past work.',
  'incident.get': 'Read one admitted incident at a selected revision.',
  'incident.list': 'List admitted incidents, filtering before pagination.',
  'incident.update': 'Revise purpose, state or continuation references with evidence; coordinate updates to a shared continuation with its current writer. Replace superseded checkpoint pointers with the current basis while retaining original scope and historical evidence.',
  'guidance.register': 'Register, revise or withdraw a source association as the local operator. Metadata grants no host access or instruction authority. Canonical content remains with its owner.',
  'guidance.refresh': 'Explicitly capture a registered canonical source through configured read access, retaining whole/selected identities and unavailable states. This write invokes no model.',
  'guidance.review': 'Queue one bounded Luna candidate assessment from ready registered captures for the stated task/location. Requires current execution/profile/grant authority and resource capacity. Native agents retain goal writing, adoption and activation.',
  'guidance.read': 'Read registered candidates, captures or an assessment with current authority, exact quotation ranges, freshness qualifications and explicit omissions. Reading never refreshes sources, invokes a model or adopts instructions. Use location for discovery, then selected IDs/ranges for detail.',
  'graph.query': 'Retrieve selected records with their independent support.',
  'graph.transact': 'Commit schema-valid immutable records or attributable support changes at an observed revision. Changed record content requires a new ID.',
  'transition.propose': 'Retain a checked proposal without applying its changes.',
  'transition.commit': 'Apply an admitted proposal after checking its current basis.',
  'messages.send': 'Persist a durable mailbox summary and detail references for an admitted principal. Prefer native agent communication for brief live coordination; delivery does not wake or create an agent.',
  'messages.read': 'Read the authenticated principal’s accessible durable mailbox. Native agent labels sharing one credential share its mailbox.',
  'messages.ack': 'Acknowledge durable message receipt; acknowledgment does not accept work, activate a goal or grant authority.',
  'events.read': 'Read admitted events, optionally waiting for relevant changes. Event delivery does not dispatch native agents or invoke a model.',
  'prompt.compose': 'Render an existing admitted template with authorized evidence into a bounded prompt. Rendering neither invokes a model nor creates a workflow.',
  'bindings.discover': 'Inspect metadata for a selected operation using operationId. MCP already supplies callable tool schemas; unfiltered discovery returns the full catalog for integration work.',
  'workspace.attach': 'Find existing central work from a project location or explicit selectors. For needs_selection, choose a returned candidate and call workspace.attach again with its contextId and incidentId. An attached result supplies the routing IDs for workspace.read. Attachment creates no work or authority; preserve active goals.',
  'workspace.read': 'Retrieve bounded purpose, evidence and continuation. Build target with only systemId, contextId and optional projectId/incidentId from an attached result; keep principalId, grant and catalog outside target. Complete workspace.attach selection first when only candidates are available. includeMessages is optional and additionally requires messages.read authority. Request selected references instead of whole histories. Explicit details retain caller order, then continuation follows writer order. Whole items fit alongside known omission references; partial results remain recoverable.',
  'service.stop': 'Request graceful retirement of the exact current service instance.',
  'memory.read': 'Read source-attributed session memory, selected working set and processing coverage. Work/guidance bindings are served under current authority with historical/unavailable qualification; they contain references rather than copied source bodies. Reading invokes no checker. Optional metadata/body omissions remain recoverable; latest-session processing is distinct from active retention.',
  'memory.assessments.read': 'Inspect bounded session-local assessment evidence, including incoming source IDs when omitted from the cache. Page summaries, or select an assessment and its exact basis/profile/outcome. Explicit component ranges recover larger evidence with independent digests. Legacy or retired detail stays qualified. Reading invokes no model and does not select focus or change enrollment.',
  'memory.focus': 'At a clear user redirect or canonical goal/handoff change, select or reuse purposeful working memory; preserve a compact return point for the previous purpose. Ordinary asides normally keep current focus. Read memory.read with includeWorkingSets first; bind original redirecting source IDs when intake already targeted the older set. Select, update or release session-local working memory using expectedFocusRevision and an exact retry key. Reuse purposeKey and a compact return point. Optionally bind an existing work target and inspected guidance source/capture selections with exact digests, applicability and material omissions. Binding validates current access/bytes; it proves no inspection, adoption or new authority. A new set starts empty unless explicitly seeded. This changes no enrollment or native goal, invokes no model and cannot retarget a late assessment.',
  'memory.configure': 'Opt this actual native session into or out of automatic memory without project adoption. Requires the local owner credential. Use the subscription revision, independently of cache revision. Configuration invokes no checker; memory.read reports current intake/provider coverage and host-observation state. A reusable trusted host integration is required.',
  'memory.observe': 'Owner-local hook intake: retain exact submitted evidence and queue one bounded checker input. Not a model tool.',
  'memory.rebuild': 'Owner-local bounded reconstruction from explicit source IDs or selected history captures, preserving original session identity and exchange attribution. Not a model tool.',
  'memory.cancel': 'Owner-local cancellation of a selected queued input; possible dispatch remains uncertain until observed.',
  'memory.reconcile': 'Owner-local reconciliation of a retained uncertain checker dispatch using explicit evidence or observed output.',
};

export function generateBindings() {
  const semanticBuild=verifySemanticBuild(root);
  const methods = compileContract(join(root, 'contracts/index.ts'));
  const registered = new Set([...kernelMethods, ...managedMethods, ...serviceMethods]);
  if (registered.size !== kernelMethods.length + managedMethods.length + serviceMethods.length) throw new Error('Duplicate handler registration');
  for (const id of registered) if (!methods.has(id) || !inputSchemas[id]) throw new Error(`Missing contract/refinement for handler ${id}`);
  const kernel = readFileSync(join(root, 'runtime/kernel.mjs'), 'utf8');
  const dispatch = new Set([...kernel.matchAll(/case '([a-z]+\.[a-z]+)'/g)].map(m => m[1]));
  for (const id of ['system.describe', 'context.create']) {
    if (!kernel.includes(`method === '${id}'`)) throw new Error(`Missing bootstrap handler ${id}`);
    dispatch.add(id);
  }
  if (canonical([...dispatch].sort()) !== canonical([...kernelMethods].sort())) throw new Error('Kernel dispatch/registration mismatch');
  const server = readFileSync(join(root,'runtime/server.mjs'),'utf8');
  for (const id of serviceMethods) if (!server.includes(`request.method==='${id}'`)) throw new Error(`Missing service handler ${id}`);
  const adapter = readFileSync(join(root,'runtime/managed.mjs'),'utf8');
  for (const id of managedMethods) if (!adapter.includes(`operation==='${id}'`)) throw new Error(`Missing managed handler ${id}`);
  const paths = ['contracts/index.ts', 'contracts/managed-work.ts', 'contracts/captures.ts', 'contracts/cohorts.ts', 'contracts/housekeeping.ts', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'mise.toml', 'tsconfig.json', 'scripts/schema-compiler.mjs', 'scripts/generate-bindings.mjs'];
  const walk = directory => {
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name, 'en'))) {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory() && entry.name !== 'generated') walk(path);
      else if (entry.isFile() && /\.(mjs|mts|py)$/.test(path)) paths.push(path);
    }
  };
  walk('runtime');
  paths.push(...semanticBuild.sources.map(source=>source.path),'runtime/generated/semantics.mjs','runtime/generated/semantics.json');
  const sources = [...new Set(paths)].sort().map(source);
  const directive = { id: 'moment.continuity', version: continuityDirectiveVersion, digest: bytesDigest(instructions), source: source('runtime/directives.mjs') };
  const names = new Set();
  const operations = [...methods].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([id, schemas]) => {
    const name = `moment_${id.replaceAll('.', '_')}`;
    if (names.has(name)) throw new Error(`Tool name collision: ${name}`);names.add(name);
    const implemented = registered.has(id), memoryWrite=id.startsWith('memory.') && !id.endsWith('.read'), mutation = schemas.input.required?.includes('expectedRevision');
    const mode = id === 'context.create' ? 'bootstrap' : id === 'service.stop' ? 'control' : mutation || memoryWrite || id==='host.produce' || id==='host.observe' ? 'write' : 'read';
    const owner=managedMethods.includes(id)?(id==='bindings.discover'?'runtime/bindings.mjs':'runtime/managed.mjs'):serviceMethods.includes(id)?'runtime/server.mjs':'runtime/kernel.mjs';
    const domain={execution:'runtime/executions.mjs',capability:'runtime/executions.mjs',schedule:'runtime/scheduler.mjs',events:'runtime/events.mjs',messages:'runtime/awareness.mjs',prompt:'runtime/awareness.mjs',graph:'runtime/graph.mjs',captures:'runtime/captures.mjs',housekeeping:id==='housekeeping.verify'?'runtime/housekeeping-verifier.mjs':['housekeeping.enroll','housekeeping.status','housekeeping.acquire','housekeeping.release'].includes(id)?'runtime/housekeeping-runtime.mjs':'runtime/housekeeping-records.mjs',memory:'runtime/session-memory.mjs',guidance:'runtime/guidance.mjs',managed:'runtime/managed-work.mjs',session:'runtime/managed-host.mjs',checkout:'runtime/managed-work.mjs',work:'runtime/managed-work.mjs',participation:'runtime/managed-work.mjs',stream:'runtime/managed-work.mjs',host:id==='host.produce'?'runtime/managed-producer.mjs':'runtime/managed-host.mjs',artifact:['artifact.bind','artifact.resolve'].includes(id)?'runtime/managed-artifacts.mjs':undefined}[id.split('.')[0]];
    // Installed operations share the source-checked semantic boundary, even
    // when a selected handler only reads metadata from that installed build.
    const semanticSources=implemented?[...semanticBuild.sources.filter(s=>s.path.startsWith('core/')||['runtime/semantic-core.mjs','runtime/semantic-manifest.mjs','runtime/json.mjs'].includes(s.path)).map(s=>s.path),'runtime/generated/semantics.mjs','runtime/generated/semantics.json']:[];
    const operationSources=[...new Set(['contracts/index.ts',...(id==='captures.read'?['contracts/captures.ts','contracts/cohorts.ts','runtime/capture-cohorts.mjs']:[]),...(id.startsWith('housekeeping.')?['contracts/housekeeping.ts','contracts/captures.ts','runtime/captures.mjs']:[]),'runtime/operations.mjs','runtime/input-schemas.mjs','runtime/validation.mjs','runtime/directives.mjs',owner,...(['managed.','session.','checkout.','work.','participation.','stream.','host.'].some(prefix=>id.startsWith(prefix))||id==='incident.reopen'||id==='workspace.register'||['artifact.bind','artifact.resolve'].includes(id)?['contracts/managed-work.ts','runtime/managed-work.mjs']:[]),...(domain?[domain]:[]),...semanticSources])].sort().map(source);
    // The checked TS shape and the existing admitted refinements both apply.
    // Keep their local-reference namespaces separate in a self-contained document.
    const input = pruneSchema(implemented ? { ...schemas.input, type: 'object', allOf: [{ $ref: '#/$defs/admitted' }], $defs: { ...schemas.input.$defs, admitted: inputSchemas[id], ...defs } } : schemas.input);
    const named = (kind, document) => ({ ref: { name: `moment.${id}.${kind}`, version: '1', digest: digest(document) }, document });
    return {
      id, version: '1', availability: implemented ? 'implemented' : 'declared', mode,
      inputSchema: named('input', input), outputSchema: named('output', schemas.output),
      effects: mode === 'control' ? ['service-control'] : mode === 'read' ? ['read-store'] : ['write-store', ...(id==='host.produce'?['launch-original-native-command']:[]),...(id==='guidance.refresh'?['read-host-source']:[]), ...(['execution.request','transition.commit','memory.observe','memory.rebuild','guidance.review','execution.reconcile'].includes(id) ? ['queue-effect'] : []), ...(['execution.cancel','memory.cancel'].includes(id) ? ['request-cancel'] : [])],
      retryIdentity: mode === 'control' ? 'service-instance' : mode === 'bootstrap' ? 'bootstrap-key' : ['memory.configure','memory.focus'].includes(id)?'session-revision-key':['memory.observe','memory.rebuild'].includes(id) ? 'session-delivery-key' : mutation ? 'context-revision-key' : 'none',
      summary: summaries[id] ?? `${id}: ${mode === 'read' ? 'read selected admitted state' : 'apply a governed change'} using the exact typed input.`,
      preconditions: implemented ? ['Authenticate with the selected credential; availability grants no authority.', ...(id.startsWith('memory.') ? ['Owner-local session memory; native session IDs grant no access. Retain original source attribution and pending coverage.'] : []), ...(id==='memory.focus'?['Use the observed expectedFocusRevision, independently of subscription, set and cache-content revisions. Preserve exact uncertain requests; replay returns the original receipt without restoring old focus.']:id==='memory.configure'?['Use the observed subscription revision and retain the exact session, key and input on retry. Session locators grant no authority.']:['memory.observe','memory.rebuild'].includes(id) ? ['Retain the exact delivery identity and input on retry; identical text in a distinct submission remains distinct evidence.'] : mutation ? ['Use the observed context revision and retain the same key and input on exact retry.'] : [])] : ['Declared only; no installed handler.'],
      directives: [directive], sources:operationSources,
      // Internal projection data is stripped from public OperationBinding records.
      mcpName: name, envelopeSchema: { ...schemas.envelope, properties: { ...schemas.envelope.properties, operation: { const: id } } },
    };
  });
  const identity = { formatVersion: 1, implementationVersion: JSON.parse(readFileSync(join(root, 'package.json'))).version, sourceDigest: digest(sources), contractDigest: source('contracts/index.ts').digest };
  const content = { identity, instructions, sources, operations, surfaceSchemas: methods.surfaces };
  return { ...content, identity: { ...identity, digest: digest(content) } };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const bytes = canonical(generateBindings()) + '\n';
  if (process.argv.includes('--check')) {
    if (readFileSync(outputPath, 'utf8') !== bytes) throw new Error('Bindings are stale; run pnpm generate:bindings');
    if (!readFileSync(lockCopyPath).equals(readFileSync(join(root,'pnpm-lock.yaml')))) throw new Error('Distribution lock copy is stale; run pnpm generate:bindings');
    console.log('Checked deterministic bindings, schemas and installed handler coverage.');
  } else { writeFileSync(lockCopyPath,readFileSync(join(root,'pnpm-lock.yaml')));writeFileSync(outputPath, bytes);console.log(`Generated ${relative(root, outputPath)} and distribution lock copy`); }
}
