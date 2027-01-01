const overview=`Moment preserves work, evidence, and continuation in a local store.

Check service health
  moment status [--details] [--json]
  moment managed status [--json]
  moment version [--json]
  moment start | restart | stop [--json]

Find work
  moment workspace [WORDS...] [--checkout PATH | --project NAME-OR-ID] [--json]
  moment matrix --help
  moment list --context ID [--limit N] [--cursor CURSOR] [--json]
  moment show INCIDENT --context ID [--resume] [--details] [--json]
  moment show INCIDENT --context ID --checkout PATH --brief [--ref ID] [--json]
  moment show INCIDENT --context ID --checkout PATH --position [--save-position sha256:DIGEST]
  moment show INCIDENT --context ID --checkout PATH --snapshot

Connect an agent
  moment agents [operation-id] [--limit N] [--cursor CURSOR]
  moment agents operation-id --schema input|output
  moment tools plan --without SERVER[,SERVER...] [--toml | --json]
  moment connect | disconnect --codex-home PATH --moment-home PATH [--apply] [--json]
  moment mcp [--profile continuity|operator]

Use moment help COMMAND for details. Use moment help all for memory, guidance,
captures, housekeeping, storage, and operator commands.`;
const topics={
 workspace:`moment workspace [WORDS...] [--checkout PATH | --project NAME-OR-ID] [--context ID]
  [--resting | --current | --history] [--limit 1..20] [--page 1..32 | --cursor CURSOR] [--json]

moment workspace --projects | --files [WORDS...] [--limit 1..20] [--page N] [--json]
List local registrations or group intent filenames by source. These owner
lookups report routing metadata only. They do not check live status.

Find open work from this checkout without starting the service. A search
includes resting work. Match words against names, purposes, and IDs. Use
--current for both open and resting work, or --history for ended decisions.
--context alone selects the wider context. Add --checkout . to keep the
current checkout. A project name needs the local owner credential.
Use --page for a fresh view or --cursor with the same selectors and filters
and --context for a continuation. Inspect a choice with moment show.
Project links help with ordering. Reading a row never activates it.`,
 matrix:`Inspect recorded claims or prepare a changed snapshot
  moment matrix intake --system ID --context ID --incident ID --claim TEXT
  moment matrix schema [review|projection|return|candidate|observation|exercise|activity]
  moment matrix assess --context ID --incident ID --at DIGEST --candidate ID --receiver NAME [--cell ID] [--json]
  moment matrix assess --file REQUEST [--json]
  moment matrix challenge --file REQUEST [--json]
  moment matrix project --file SNAPSHOT [--assessment VALUE] [--v1]
  moment matrix check --file PATH [--around CELL] [axis=value ...] [--json]
  moment matrix review --file PATH [--against PRIOR] [--around CELL] [axis=value ...] [--json]
  moment matrix show --context ID --incident ID --record ID --digest sha256:VALUE [--around CELL] [axis=value ...] [--json]
  moment matrix branch --file PATH --digest sha256:VALUE --cell CELL --claim TEXT

  moment matrix retire --file PATH --digest sha256:VALUE --cell CELL --reason TEXT
  moment matrix restore --file PATH --digest sha256:VALUE --cell CELL --original PATH

Intake prints an empty change review. Use IDs from the selected workspace
and describe the desired outcome in --claim. Save and tailor the draft.
To revise a claim in existing work, use branch instead.
Schema prints an offline JSON Schema for the selected record or view.
Review compares hard prerequisites and reused proof before filtering.
Recorded gates alone cannot establish evidence quality or runtime activity.
Show reads one workspace record. Assess checks a candidate selected by the
current decision. Use moment show --select for the selection and source pins.
Use --file for a checkout selection or a different byte limit.
See moment agents matrix.assess --schema input for the request.
Challenge checks one cell against a later receiving observation. Use both
pins from this decision. Inspect the proposed check and retained duties.
See moment agents matrix.challenge --schema input. No work is updated.
Project displays recorded stages, outcomes, and dated runtime evidence from
a local v1 snapshot and an optional assessment success value. --v1 emits
the unchanged original and lists losses on stderr.
Other operations use local input only.
Drafts print a new JSON snapshot. Save the original separately. None of these
commands publishes evidence or verifies the underlying claims.`,
  managed:`moment managed status [--context ID | --file PATH] [--json]
Without a selector, check the configured host and hook intake without
starting the service. Check the writer and retained event after a warning.
Do not repeat the user operation. An explicit selector can start Moment.
Reading a session with moment memory status can start the service.
Use --recovery there to inspect coverage and the last journal check.
Use moment help all for setup and producer commands.`,
  mcp:`moment mcp [--profile continuity|operator]
Serve an MCP client over standard input and output. Use moment connect
to preview Codex registration. A domain call can start Moment.`,
  status:`moment status [--details] [--json]
Check the selected service without starting it or reading work. Add --details
for the home, installed and loaded catalogs, and observed instance.
Use moment list --context ID for work. The explicit compatibility form
moment status --context ID also reads one page of active and resting work.
Its JSON includes full purposes. A next cursor means more work is available.`,
  list:`moment list --context ID [--limit N] [--cursor CURSOR] [--json]
Read a page of visible active and resting work without starting Moment.
The default is 8 rows. Request 1 to 100. To continue, use value.nextCursor
from --json with the same context. Labels are previews. Read the full purpose
with moment show INCIDENT --context ID.`,
  show:`moment show INCIDENT --context ID [--resume] [--details] [--json]
  moment show INCIDENT --context ID --select [--checkout PATH --host-context ID] [--at DIGEST [--original ID]] [--json]
  moment show INCIDENT --context ID --checkout PATH --brief [--ref ID] [--json]
  moment show --brief --schema
  moment show INCIDENT --context ID --checkout PATH --position [--save-position sha256:DIGEST]
  moment show INCIDENT --context ID --checkout PATH --snapshot
Read one purpose, completion criteria, and available continuation. This
domain read can start Moment. Inspect omittedRefs in --json before relying
on missing details. Use --resume for the selected timeline index, then
omit --resume for the original bodies. Reading work does not activate a goal.
Use --select to bind one incident to the reader and current revision. Use
--at with the resulting selection digest to check a later read. --original
takes a source ID from that selection. Repeat the same checkout options.
Checkout inspection needs an admitted project and local operator access.
Use --brief for a 2 KiB return view. Select a current reference with --ref.
Check omissions and pending operations before acting. --brief --schema
prints the offline JSON Schema for a successful brief without reading a store.
Preview a registered checkout’s recorded position or inspect a snapshot with
evidence links. To save a separate version in the current directory, repeat
--position with --save-position and the digest from the final comment.`,
  start:`moment start [--json]
Ensure the selected service is ready. This can initialize a new Moment home.
Use moment status --details to check the selected home first. If the service
is already ready, it keeps the current instance.`,
  stop:`moment stop [--json]
Request a graceful stop of the observed instance. The owner credential is
required. Acknowledgement and confirmed retirement are separate. Inspect
moment status --details before retrying an uncertain request.`,
  restart:`moment restart [--json]
Stop the current ready instance gracefully and request readiness only after
observing a stopped service. Settle current work and close callers first.
A stopped or uninitialized service requires moment start. This command does
not update Moment, restart Codex, reload MCP clients, or reset the store.`,
  tools:`moment tools plan --without SERVER[,SERVER...] [--toml | --json]
Exclude named MCP servers for a new Codex session. Use configured names.
--toml prints a Codex profile overlay. --json returns value.config for
thread/start, thread/fork, or a cold thread/resume. Reapply on each launch
and verify the thread's tools. This command writes no files, enables no
servers, and cannot switch tools in an already loaded thread.`,
  connect:`moment connect --codex-home PATH --moment-home PATH [--local-read-guards] [--apply] [--json]
Preview the owned Codex registration. Use --apply to save the change.
On macOS, --local-read-guards lets the bridge request a freshness check.
The local service must also start with MOMENT_LOCAL_READ_GUARDS=1.
Connecting again without the flag removes the request from the launcher.
Saving configuration does not reload a client or replace a running service.`,
  disconnect:`moment disconnect --codex-home PATH --moment-home PATH [--apply] [--json]
Preview removal of the unchanged owned registration. Use --apply to save it.`,
  version:`moment version [--json]\nRead the installed catalog offline. Check the running service with moment status --details.`,
  agents:`moment agents [operation-id] [--limit N] [--cursor CURSOR] [--profile continuity|operator]
moment agents operation-id --schema input|output

Read the installed catalog offline as JSON lines. Select an operation for its
exact schemas. Use --schema alone with workspace.attach, workspace.read,
incident.list, guidance.read, memory.read, memory.recovery.read,
memory.notice.read, managed.status, matrix.assess, or matrix.challenge for one documented JSON Schema. Input means
arguments. Output means the success value inside the result envelope.`,
};
const operators=`moment serve runs the service in the foreground. The first domain call can
start the managed service. Bare moment status, version, list, and agents
leave a stopped service alone.

Read, enroll, or maintain session memory:
  moment managed setup --file PATH [--apply] [--json]
  moment managed hooks --moment-home PATH
  moment managed produce --file PATH [--json]  (launch an admitted run)
  moment memory on|off [--runtime ID] [--session ID] [--json]
  moment memory notice [--runtime ID] [--session ID] [--json]
  moment memory read|status [--runtime ID] [--session ID] [--maximum-bytes N] [--sources JSON] [--working-set ID] [--compare-work JSON] [--sets] [--recovery] [--json]
  moment memory assessments [--runtime ID] [--session ID] [--maximum-bytes N] [--json]
  moment memory assessments --file PATH|- [--json]
  moment memory configure|focus|observe|rebuild|cancel|reconcile --file PATH|- [--json]
  moment memory hooks [--runtime ID] [--session ID] [--codex-home PATH] [--moment-home PATH]
  moment memory hook [--runtime ID] [--session ID] [--codex-home PATH]
  moment memory select --file PATH|- [--codex-home PATH] [--runtime ID] [--json]
Check the home with moment status --details first. Reading a session with
moment memory status can start the service and initialize a new store.
Use --recovery to inspect stalled work. Do not repeat a saved operation.

Read or maintain registered guidance:
  moment guidance setup --context ID [--actions-only|--read-only] [--refs FILE] [--json]
  moment guidance read --context ID [--location PATH] [--execution ID] [--maximum-bytes N] [--json]
  moment guidance register|refresh|review --file PATH|- [--json]

Read experiment packages or coordinate bounded work:
  moment housekeeping --help
  moment housekeeping intake --directory PATH [--json]
  moment housekeeping status [--job ID] [--proposal DIGEST] [--maximum-bytes N] [--json]
  moment housekeeping record|enroll|verify|acquire|release --file PATH [--json]
  moment housekeeping read --context ID --incident ID [--record REF_JSON] [--maximum-bytes N] [--json]
  Publishing a package does not enable background preparation or execution.

Inspect or change captures and storage explicitly:
  moment captures read|record|review|assessments|cohort-inspect|world-snapshot|plan|apply|reconcile
  moment captures --help
  moment storage plan [--enroll FILE] [--out FILE] [--json]
  moment storage migrate --file PLAN [--json]
  moment storage resume [--json]

Call the authenticated API:
  moment describe
  moment call <method> <params-json>
  moment call <method> --file <path|->
  moment credential <principal-id> <grant-bindings-json>
  moment verifier <context-id>`;

export function commandHelp(topic){
  if(!topic)return overview;
  if(Object.hasOwn(topics,topic))return topics[topic];
  if(topic==='all')return [overview,...Object.values(topics),operators].join('\n\n');
  const section=operators.split('\n\n').find(text=>text.split('\n').some(line=>{
    const [program,command]=line.trim().split(/\s+/);
    return program==='moment'&&command===topic;
  }));
  if(!section)throw new Error('Unknown help topic. Use moment help all');
  return section;
}
