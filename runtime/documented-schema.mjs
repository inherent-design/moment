import {bindingMap} from './bindings.mjs';
import {digest} from './json.mjs';

// Operation IDs and public property paths survive renumbered compiler definitions.
// Annotations belong only to an explicit offline copy. Nothing here admits a call.
const context='Context ID from the selected workspace. An ID alone grants no access.';
const system='System that issued the selection. Reject a different service identity.';
const project='Project ID within the selected context. Check its association with the actual checkout.';
const principal='Identity of the caller. Leave it out of the read target.';
const grant='Reference to the authorization used for this result. Check current access again on the next call.';
const catalog='Identity of the installed catalog. Check the selected operation and version before reusing a schema.';
const cursor='Opaque continuation. Repeat the same selection and filters. Restart if the view has changed.';
const query='One to eight terms on one line. All must match in the purpose, IDs or available routing names.';
const state='Defaults to open, or current (open and resting) with a query. History lists completed and cancelled decisions.';
const limit='Maximum choices, from 1 to 20. Defaults to 8. A byte limit can shorten a page.';
const page={
 systemId:system,projectLabel:'Local label for the selected project. Use the ID for a later selection.',
 counts:'Visible incident counts by status before the state and word filters.',
 total:'Number of visible matches across pages after filtering.',
 metadata:'Local routing can be incomplete or withheld. Restricted readers can still search visible purposes and IDs.',
 snapshotRevision:'Context revision for this page. Refresh if the scope or available decisions change.',
 state,projectId:project,contextId:context,
 nextCursor:cursor,
 'items.ref':'Original record reference. Use the incident ID and context to check the full decision.',
 'items.label':'Short preview. Search can match text beyond this label.',
 'items.labelTruncated':'True when the label omits part of the original.',
 'items.link':'Recorded project relationship for ranking. A shared link does not establish who accepts the change.',
 'items.aliases':'Up to three available local names. These names carry no permission.',
 'items.omittedAliases':'Additional available names beyond the preview.',
 'items.projects':'Up to three recorded project links. Missing links leave ownership unresolved.',
 'items.omittedProjects':'Additional available project links beyond the preview.',
 'items.revision':'Incident revision. Compare it with the recorded action before relying on that action.',
 'items.status':'Status of the incident at this revision. A prior work head can describe an earlier state.',
 'items.digest':'Digest of the selected incident record. Recheck the original after a change.',
 'items.continuationCount':'Number of references on the incident continuation.',
 'items.evidenceCount':'Number of cited evidence sources on the incident.',
 'items.recorded':'One readable work head and dependencies in this context. Absence leaves the recording unknown.',
 'items.recorded.revision':'Revision when this head was saved. A later incident edit needs review.',
 'items.recorded.pending':'Operations recorded as pending at that revision. Verify current effects before retrying.',
};
const nested=(name,notes)=>Object.fromEntries(Object.entries(notes).map(([key,value])=>[name+'.'+key,value]));
const memorySession={
 session:'Native runtime and conversation being inspected. Only the local owner may read it.',
 'session.runtimeId':'Runtime that enrolled the conversation, such as codex.',
 'session.sessionId':'Exact conversation ID. A checkout or display name cannot identify a session.',
};
const memoryInput={
 ...memorySession,
 compareWork:'Compare the visible work binding with this exact target. The comparison never attaches or edits work.',
 includeWorkingSets:'Include available purpose summaries. Check omittedWorkingSetIds before choosing a new purpose.',
 maximumBytes:'Maximum response bytes, from 1 to 262,144. Defaults to 16,384. Raise it to recover omissions.',
 sourceIds:'Up to 100 distinct original source IDs associated with this session. Whole sources can be omitted for space.',
 workingSetId:'Inspect a specific purpose without changing focus. Defaults to the active one.',
};
const memoryOutput={
 ...memorySession,
 workComparison:'Visible target match only. Check the governing decision separately.',
 subscription:'Configured consent and its revision. Enabling alone cannot prove a hook ran.',
 automation:'What the service has observed about automatic intake for the enrollment.',
 'automation.state':'An observed input can still be pending. Check processedThrough, pending and gaps.',
 exists:'Whether this session has retained state.',
 historyCoverage:'Only inputs selected for memory. Other conversation turns may be absent.',
 cacheRevision:'Revision of the session cache, independent of enrollment and focus.',
 processedThrough:'Last contiguous terminal sequence. Failures and cancellations also advance this cursor.',
 observedThrough:'Highest sequence admitted into memory. Compare with processedThrough and pending.',
 entries:'Selected evidence for this purpose. A description is an interpretation of a source.',
 pending:'Accepted inputs still awaiting settlement. Resolve unknown outcomes before retrying.',
 gaps:'Visible failed or cancelled inputs. Check omittedGapCount for additional gaps.',
 gapCount:'Total failed and cancelled inputs, including omitted details.',
 omittedGapCount:'Number of gaps absent from this response.',
 sources:'Whole original sources returned for this selection. Respect their attribution.',
 omittedSourceIds:'Associated originals outside this response. Request fewer IDs or a larger byte limit.',
 omittedFields:'Optional metadata excluded by the response budget. Missing detail cannot establish absence.',
 focus:'Current purpose and selection revision for this session.',
 workingSet:'Purpose selected for this read. It may differ from the active one.',
 workingSets:'Requested summaries of retained purposes. Reuse an existing purpose where it applies.',
 omittedWorkingSetIds:'Requested purpose summaries outside the response budget.',
 lastAssessment:'Latest successful assessment in the session. Check which purpose it used.',
 activeAssessment:'Last successful assessment for the active purpose.',
 selectedAssessment:'Last successful assessment for the purpose inspected by this read.',
 assessmentContext:'Changes since the selected assessment. Reassess applicability against current evidence.',
 bindings:'Visible guidance and work references, including observations about unavailable material.',
 limits:'Current admission and selection counters. A full limit can block additional work.',
 presentation:'Limits for the automatic context shown to this session.',
 worker:'Current checker condition, independent of intake and selected evidence.',
 'worker.reason':'Inspect this explanation before acting on a stalled or uncertain request.',
};
const notes={
 'memory.read':{input:memoryInput,output:memoryOutput},
 'memory.notice.read':{
  input:{session:'Root session whose active working set owns this comparison. The reader needs owner access.'},
  output:{
   kind:'Version of this comparison.',session:'Session under review.',focus:'Current working set and focus revision.',
   enabled:'Automatic hook enrollment. Explicit reads never enable it.',
   state:'Quiet requires a matching comparison. Refresh signals conflicting history. Unknown lacks a baseline. An unavailable reader cannot establish a change.',
   basis:'Prepared means the service rendered a notice. No delivery, use or acknowledgment follows from it.',
   target:'Selected work, when readable. Recheck access with workspace.attach and workspace.read.',
   previous:'Incident identity used as a baseline.',current:'Incident identity and continuation support observed now.',
   'current.returnPoint':'Pin of the supported, recorded continuation. Verify the original and retain its independent duties.',
   guides:'Bound source locators with changed guides first. Read the needed capture through guidance.read.',
   'guides.captureId':'Stored observation of a guide. Check its scope, recency and omissions.',
   changes:'Differences from the last selection or prepared offer. An incident edit alone does not prove a decision changed.',
   check:'Suggested next verification. No authorization is implied.',
  },
 },
 'memory.recovery.read':{input:memoryInput,output:{
  ...memoryOutput,
  recovery:'Owner observations across this service. Reading starts no repair or inference.',
  'recovery.enabledSessions':'Number of enabled sessions, separate from slots occupied by pending work.',
  'recovery.configurationReceipts':'Retained configuration outcomes, including those for later disabled sessions.',
  'recovery.maximumConfigurationReceipts':'Current receipt budget. Preserve uncertain requests if this fills.',
  'recovery.projection':'Comparison of the private hook hint with authoritative enrollment at read time.',
  'recovery.preservedJournals':'Committed copies in the private ledger. A working copy can still exist after interruption.',
  'recovery.lastJournalCheck':'Most recent reservation check in this service, after transfers and before native startup. This is a past observation.',
  'recovery.lastJournalCheck.checkedAt':'Time of that check. A restart clears the observation.',
  'recovery.lastJournalCheck.blockedBy':'Limit preventing reservation at that time. Other faults can still block dispatch.',
  'recovery.lastJournalCheck.files':'Working files present at the check, before a new job.',
  'recovery.lastJournalCheck.maximumFiles':'Working file limit for the checked provider.',
  'recovery.lastJournalCheck.bytes':'Working bytes at the check, excluding the new reservation.',
  'recovery.lastJournalCheck.reservedBytes':'Space required for one new job before startup.',
  'recovery.lastJournalCheck.maximumBytes':'Working byte limit including the requested reservation.',
  'recovery.lastJournalCheck.transferred':'Number of working files safely transferred during that check.',
 }},

 'workspace.attach':{
  input:{
   location:'Path to the receiving checkout. Supply a registered directory or a verified checkout when available.',
   projectId:project,contextId:context,
   incidentId:'Select this exact incident after resolving the context. Omit browse and incidentCursor when selecting.',
   incidentCursor:'Use the preceding nextCursor with the same contextId, project selectors and browse filters.',
   browse:'Search within a checkout location, known project or context. Even one result is only a choice. Omit browse to attach with the exact IDs.',
   'browse.query':query,'browse.state':state,'browse.limit':limit,
   'browse.projectName':'Exact registered name for an owner lookup. Use instead of location and projectId.',
   directory:'Separate local name lookup. Requires the operator profile and owner credential. Use without any other field.',
   'directory.index':'Choose registered projects or groups of visible local filenames. File contents are never searched.',
   'directory.query':'Search terms for local routing names and IDs.',
   'directory.page':'One-based page number. Use the returned digest to pin a later page.',
   'directory.limit':'Maximum directory entries per page, from 1 to 20. Defaults to 8.',
   'directory.expectedDigest':'Reject a changed directory result instead of continuing across versions.',
  },
  output:{
   kind:'Inspect the result type before acting. Only attached supplies an attachment for workspace.read.',
   systemId:system,principalId:principal,grant,catalog,
   attachment:'Copy only systemId, contextId and available projectId and incidentId into the read target.',
   'attachment.systemId':system,'attachment.contextId':context,'attachment.projectId':project,
   'attachment.incidentId':'The exact selected incident. Check it against the intended decision.',
   'attachment.principalId':principal,'attachment.catalog':catalog,'attachment.grant':grant,
   candidates:'Authorized choices. Resolve ambiguity with explicit IDs before relying on a decision.',
   reason:'Why selection is still needed. A missing route can also reflect the selected credential.',
   more:'Additional choices exist beyond this page.',
   nextCursor:'Continue with incidentCursor and the selected contextId.',
   page:'For workspace, check visible choices, metadata and nextCursor. For directory, the one-based page number.',
   'page.view':'Identifies the workspace list of incident choices.',
   'page.items':'Visible matches. Choose an exact incident before requesting its contents.',
   index:'Directory selected for a local name lookup.',
   items:'Local project or filename groups. A suggested name does not establish ownership.',
   total:'Matching directory entries across all pages.',
   snapshotRevision:'Revision of the decision list. Read the selected decision again before acting.',
   basis:'How this checkout, project or context was matched.',
   partial:'Some routing metadata could not be inspected. Missing names are inconclusive.',
   digest:'Use as directory.expectedDigest to check a later directory page.',
   ...nested('page',page),
  },
 },
 'incident.list':{
  input:{
   contextId:context,cursor,
   limit:'Required row bound. Use 1 to 20 for workspace discovery or 1 to 100 for other views.',
   view:'Choose summary for labels or workspace for current search. Omit for incident records. On the continuity MCP profile use workspace.attach with browse instead.',
   atRevision:'Read an earlier revision only on views that support it. Omit for workspace search.',
   statuses:'Select incident states outside the workspace view. For workspace use browse.state.',
   browse:'Use with view set to workspace. Omit statuses and atRevision.',
   'browse.projectId':project,'browse.query':query,'browse.state':state,
  },
  output:{...page,items:'Visible full records, summaries or workspace choices for this view.',
   view:'Identifies summary or workspace results. Full records use the ordinary result shape.'},
 },
 'managed.status':{
  input:{
   contextId:'Context that owns the host policy. This may differ from the work context.',
   work:'Exact project and incident under review. The work context is checked separately.',
   checkoutLocation:'Absolute checkout path. Requires the local operator, a registered work project and policy read roots.',
   sections:'Requested sections. Use [] for an identity check without stream history.',cursor,
   limit:'Limit returned rows within the byte budget.',maximumBytes:'Maximum response size in UTF-8 bytes.',
  },
  output:{
   checkout:'Native identity observed under the selected policy. No attachment or admission is created.',
   'checkout.kind':'Registered directory or Git worktree at observation time.',
   'checkout.head':'Optional commit observation. Working file contents can still differ.',
   'checkout.digest':'Project, policy and native identity digest for comparison.',
   workApplicability:'Applicability of the stored work head to the selected incident.',
   omitted:'Selected records outside this result.',atRevision:'Host context revision used for this read.',
  },
 },
 'matrix.challenge':{
  input:{
   target:'System, context, incident and optional project of the receiving check.',
   select:'Current workspace.read selection. Repeat any checkout request.',
   'select.expected':'Exact current selection digest. Refresh after any change.',
   candidate:'Selected candidate pin in the current return point.',
   witness:'Separate, later observation pin from the same decision. Verify the reviewer independently.',
   receiver:'Consumer observed by the receiving check, even if omitted from the candidate.',
   cell:'One cell of the exact candidate matrix.',
   maximumBytes:'Success budget in UTF-8 bytes, 16384 by default and at most 65536.',
  },
  output:{
   kind:'Version of this advisory result.',target:'Work under review.',selection:'Exact selection at comparison.',
   source:'Current return point pin.',matrix:'Matrix claim source.',candidate:'Candidate pin under review.',
   artifact:'Exact artifact checked.',cell:'Named claim.',receiver:'Observed consumer.',
   state:'Propose highlights a discrepancy. Unresolved lacks comparable evidence. Quiet permits matching failures.',
   declared:'Whether this receiver was declared on this cell.',claim:'Recorded scope. Review against the receiving case.',
   witness:'Later receiving observation and evidence receipt.',observation:'Earlier supported measurement, if available.',
   undeclared:'Observed inputs outside the declared use.',missing:'Coverage or decision gaps.',
   differences:'Known value, interpretation, prior basis or outcome differences.',recheckPath:'Affected prerequisite route.',
   check:'A concrete check for this receiver.',counterexample:'Adverse control supplied for the exercise.',
   holds:'Independent obligations and restrictions retained by the decision.',
   limits:'Scope and limitations of the comparison.',acceptance:'Always unassessed. This operation has no effect on work.',
  },
 },
 'matrix.assess':{
  input:{
   target:'Same system, context, incident and optional project as the guarded workspace read.',
   select:'Reuse the current reader, credential and checkout request, if any.',
   'select.expected':'Exact selection.digest returned by workspace.read with select.',
   'select.checkout':'Repeat both host context and location when checking the same checkout.',
   candidate:'Exact candidate pin listed in the recorded return point’s sources.',
   receiver:'Declared consumer of the observations. Compare another receiver separately.',
   cell:'Ask for one named comparison, including the effect of its prerequisites.',
   maximumBytes:'Maximum UTF-8 bytes for this comparison. Defaults to 16384, maximum 65536.',
  },
  output:{
   kind:'Version of this read-only comparison.',target:'Work selected by the current reader.',
   selection:'Checked selection. Refresh on a change of authority or basis.',
   source:'Record that supplied the current decision.',matrix:'Record that supplied the current matrix.',
   matrixDigest:'Canonical digest of the unmodified v1 snapshot.',candidate:'Compared declaration record.',
   artifact:'Exact declared build under review.',receiver:'Receiving implementation under review.',
   rows:'Compared claims visible in this response.',
   'rows.recordedPhase':'Phase from the unmodified source matrix.',
   'rows.recordedComplete':'Earlier completion gates. This cannot confer current acceptance.',
   'rows.applicability':'Whether to retain a measurement, revisit a rule, or collect evidence again. A failure can match.',
   'rows.inputs':'Paired current and prior values and interpretation digests, when available.',
   'rows.differences':'Changes in inputs, method, claim or decision criterion.',
   'rows.missing':'Comparison, review or deployment gaps. Never count a missing declaration as coverage.',
   'rows.recheckPath':'Shortest reason to review this cell through its hard prerequisites.',
   'rows.observation':'Prior measurement under its recorded rule. Inspect scope and receipt.',
   'rows.readiness':'Review of whether the current exercise can distinguish a partial result.',
   'rows.review':'Attributed review of this exercise, including a counterexample and limits.',
   'rows.runtimes':'Activity reported for each destination at a named time. Unknown is distinct from inactive.',
   'rows.check':'Proposed next exercise. Reading never dispatches it.',
   omitted:'Declared comparisons outside this page. Repeat with cell and the same selection.',
   unexamined:'Source cells with no comparison for this receiver.',
   acceptance:'No new acceptance follows from an assessment.',limits:'Limits of the supplied declarations and reports.',
  },
 },
 'workspace.read':{
  input:{
   select:'Use {} with a selected incident for a checked reading, separate from a historical cutoff.',
   'select.expected':'Repeat selection.digest to require the same reader, decision, revision and checkout.',
   'select.checkout':'Optional native check under the policy of the named host context.',
   'select.checkout.contextId':'Host context ID. Requires operator access and a registered work project.',
   'select.checkout.location':'Absolute checkout path within a configured read root.',
   'select.original':'One exact pin for the selected record, predecessor or listed source. Supply expected.',
   target:'Use only routing IDs from an attached result. Leave the principal, grant and catalog outside the target.',
   'target.systemId':system,
   'target.contextId':context,'target.projectId':project,
   'target.incidentId':'Select the governing decision. Without an incident ID the read is scoped to the context.',
   knownDirectiveDigest:'Reuse only the exact installed instruction text. This never reuses a previous authorization.',
   includeMessages:'Request unacknowledged messages with messages.read access. Omit for timelines. Defaults to false.',
   limit:'Item limit for ordinary reads, from 1 to 100. Defaults to 20.',
   maximumBytes:'UTF-8 bytes for the whole packet including omission references. Defaults to 16384, maximum 65536.',
   detailRefs:'Read up to 100 explicit references in the target context, or 1 to 32 for a timeline. Check omittedRefs before relying on them.',
   timeline:'Ask about selected decisions and their evidence. Supply detailRefs or a bounded incident continuation.',
   'timeline.question':'Choose the reading task. A handoff also needs the receiving implementation.',
   'timeline.receiver':'Name the receiving implementation, its exact revision and the checkout revisions for a handoff.',
   'timeline.expectedRevision':'Require this current context revision. A mismatch calls for a fresh selection.',
   'timeline.throughRevision':'Historical cutoff. A later incident can be absent from the returned packet.',
   'timeline.originalId':'Request one selected original when the compact timeline is insufficient.',
  },
  output:{
   selection:'Optional read identity. It is neither permission nor a reservation.',
   'selection.digest':'Use as select.expected on the next dependent read.',
   'selection.checkout':'Optional native observation. Does not measure dirty file contents.',
   returnPoint:'Compact reading of one selected continuation. Inspect state and omissions.',
   'returnPoint.state':'Only recorded supplies a matching current decision. Check later evidence before acting.',
   'returnPoint.point.decision':'Owner’s recorded choice for this incident revision.',
   'returnPoint.point.holds':'Independent duties and restrictions that still apply.',
   'returnPoint.point.next':'Recorded next check. Further action needs its own authority.',
   'returnPoint.point.previous':'Exact predecessor or null when none was recorded.',
   'returnPoint.point.sources':'Named originals. Use the exact candidate pin for matrix.assess.',
   attachment:'Actual selection and caller for this read. Recheck when the checkout or credential changes.',
   context:'Context at the time of the read. Use its revision when a subsequent operation requires it.',
   incident:'Selected decision and continuation when in scope. Compare the recorded step with any later correction.',
   records:'Returned records. A reference alone does not show that its body was inspected.',
   controls:'Selected control records, including readable work heads and publication history.',
   referencedIncidents:'Other referenced decisions. Keep their obligations separate from the selected incident.',
   messages:'Returned messages within the requested scope. Delivery conveys no new permission.',
   instructions:'Installed instructions or confirmation of reuse of the supplied directive digest.',
   omittedRefs:'References outside this reply. Read a needed original separately before using it.',
   catalog:'Identity of the loaded bindings. Compare against the client before reusing a selection.',
   captureDisposition:'Availability of retained capture metadata. Check the named disposition before using old paths.',
   timeline:'Bounded review of the selected responsibility. Check scope, disputes and omitted sources.',
   'timeline.contextRevision':'Revision of the context used for the comparison.',
   'timeline.guidance':'Limits and next checks for interpreting this selection.',
  },
 },
 'guidance.read':{
  input:{
   contextId:context,
   location:'Absolute location of the receiving worktree. More specific associations appear first in a comparison.',
   compare:'Request metadata only. Supply location. Omit captureIds, executionId, bodyRange and representation.',
   'compare.observedFiles':'Up to 32 current files measured by the caller, each source once. The service does not inspect live paths for this comparison.',
   'compare.observedFiles.sourceId':'ID of the registration whose observation is being checked.',
   'compare.observedFiles.path':'Normalized absolute path of the file actually checked. Preserve a different checkout path.',
   'compare.observedFiles.wholeDigest':'SHA-256 of all original file bytes, including line endings. Use the sha256: prefix.',
   'compare.observedFiles.definitionDigest':'Optional registration digest. A definition change warrants a new comparison.',
   sourceIds:'Limit the request to selected guidance registrations.',
   captureIds:'Select stored captures for detail. Read them separately from a comparison.',
   executionId:'Select an existing review execution without starting one.',
   maximumBytes:'UTF-8 bytes for the response. Defaults to 16384. Check omitted for missing material.',
   limit:'At most 32 registered sources per page. Defaults to 32.',cursor,
   representation:'Read the selected excerpt by default or request the whole stored observation.',
   bodyRange:'Read a byte range within the chosen representation. Respect UTF-8 character boundaries.',
   'bodyRange.offset':'Zero-based starting byte in the selected representation.',
   'bodyRange.byteLength':'Length in bytes, up to 131072. The reply also has an overall budget.',
  },
  output:{
   snapshotRevision:'Context revision used for discovery. It cannot establish the current file contents.',
   sources:'Registered definitions. A ready observation may predate the file you are editing.',
   captures:'Retained observations. Check the selected version, representation and body coverage.',
   comparison:'Metadata comparison with the files you supplied. No refresh or adoption occurs.',
   'comparison.matches.state':'A match concerns the supplied bytes and recorded source only. Check different files, changes and missing observations.',
   'comparison.matches.wholeDigest':'Digest of the stored whole file, distinct from selectedDigest for excerpts.',
   'comparison.unmatchedObservations':'Caller observations without a selected matching source.',
   coverage:'Scope and limits of the registered-source lookup.',
   omitted:'Unavailable details and how to recover them within authorized bounds.',
   staleReasons:'Known limits on reusing the recorded review.',
   freshness:'Status of recorded evidence within this selection.',
   assessment:'Earlier interpretation of the sources. Consult the relevant original.',
   worker:'Status information only. Reading does not dispatch a worker.',
   execution:'Existing review execution, if requested and available.',
   profile:'Available review configuration. A read does not activate it.',nextCursor:cursor,
  },
 },
};

// Walk the compiler's local definitions, unions and arrays. Leave the separate
// allOf admission refinements intact. A renamed public field must be reviewed.
function objects(doc,node){
 if(node.$ref)return objects(doc,doc.$defs[node.$ref.slice(8)]);
 if(node.anyOf)return node.anyOf.flatMap(part=>objects(doc,part));
 if(node.items)return objects(doc,node.items);
 return node.properties?[node.properties]:[];
}
function annotate(doc,path,text){
 let fields=[doc];
 for(const name of path.split('.')){
  fields=[...new Set(fields.flatMap(node=>objects(doc,node))
   .filter(props=>Object.hasOwn(props,name)).map(props=>props[name]))];
 }
 if(!fields.length)throw Error('Unknown documented field '+path);
 for(const field of fields){
  if(field.description&&field.description!==text)throw Error('Conflicting documentation for '+path);
  field.description=text;
 }
}

export function documentedSchema(id,side){
 if(side!=='input'&&side!=='output')throw Error('Select --schema input or --schema output.');
 if(!Object.hasOwn(notes,id))throw Error('Documented schemas are available for '+Object.keys(notes).join(', ')+'. Use moment agents with an operation ID for its original binding.');
 const binding=bindingMap.get(id)[side+'Schema'];
 const doc=structuredClone(binding.document);
 for(const [path,text] of Object.entries(notes[id][side]))annotate(doc,path,text);
 doc.$schema='https://json-schema.org/draft/2020-12/schema';
 doc.title=id+' '+side;
 doc.description=side==='input'?'Arguments for '+id+'. Check access and supported combinations at the recipient.':
  'Success value of '+id+'. Validate result.value separately from the surrounding tool response.';
 doc.$comment='Documentation v1. Source '+binding.ref.name+' v'+binding.ref.version+' '+binding.ref.digest+
  '. Document excluding this comment '+digest(doc)+'.';
 return doc;
}
