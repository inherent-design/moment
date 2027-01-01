# Review coupled work

Use a matrix when several claims can change independently. One claim can be as small as “a cancelled request cannot commit.” Keep a single obvious next step in the work head when that is enough.

## Start a change

First [find the decision](managed-integration.md#find-a-decision) that owns the outcome. If the same promise has changed, [branch that claim](#preserve-a-decision). If the recipient or the build changed, check which evidence still applies. Keep the earlier snapshot for comparison.

For new work, check `moment help matrix` for `intake`. Take `systemId`, `contextId` and `incidentId` from the selected [attachment](managed-integration.md#attachment-and-selected-context). For a known incident, `moment show INCIDENT --context CONTEXT --json` reads the running service. Look in `value.attachment` for the IDs. Assign them to the shell variables `system`, `context` and `incident`. In a private working directory, choose an unused filename.

```sh
(
  set -C
  moment matrix intake --system "$system" --context "$context" --incident "$incident" \
    --claim "A returning reader can find a correction before acting." > change.moment.matrix.json
) &&
moment matrix check --file change.moment.matrix.json
```

`intake` writes a v1 draft to standard output. The shell guards the existing file against replacement. Check for empty output after an error. The command checks the ID format offline. It cannot verify the target or publish a record. The new draft has no parent, proof or acceptance. Every claim starts empty with integration pending. On an older build, adapt the [example below](#check-a-draft). Replace its target and claims, set `parent` to `null`, and reset each cell to `phase: empty`, `lane: active` and `integration: pending`. Remove `proof`, `accepted`, `join`, `snapshot` and `reason`.

Keep just the claims that could fail independently. Replace general prompts with observable outcomes. Remove unused cells and their links before the first review. For example, a command that returns saved evidence can work even when a hook fails to present it. Check each recipient, a likely failure and the way back. Use `needs` for a prerequisite and `related` for context. The file order imposes no sequence.

When an implementation is ready to test, keep its phase at `implemented` and name the candidate, sources, check and outstanding questions in the work record. V1 has no `qualifiable` phase. Record integration separately for the named runtime. Once the checks support the claim, [review the evidence](#review-the-evidence) before accepting it. Start the next independent change with `intake` again.

## Check a draft

Save this as `work.json`. The IDs illustrate a single owning incident. For real work, use the IDs from your admitted workspace.

```json
{
  "kind": "moment.matrix/1",
  "target": {
    "systemId": "71cb8a4d-356e-4556-84d7-33ac6ba11a27",
    "contextId": "aadd8877-3869-446b-a8ee-1648d7e2ae3d",
    "incidentId": "77475819-87f7-4214-8178-8ff824ae31c5"
  },
  "parent": null,
  "cells": [{
    "id": "cancel",
    "claim": "A cancelled request cannot commit",
    "axes": {"area": "recovery", "scope": "local"},
    "phase": "implemented",
    "integration": "partial",
    "join": "The receiving worker handles cancellation before dispatch",
    "lane": "active",
    "needs": [],
    "related": []
  }]
}
```

```sh
moment matrix check --file work.json area=recovery
moment matrix check --file work.json --around cancel --json
```

A missing match means coverage is unknown. Record a known unstarted requirement as empty. Give cells stable IDs. Choose coordinates that affect the decision. Several cells can share coordinates. An exact axis filter intersects its terms. A neighborhood includes direct requirements, consumers, and related cells in either direction. Completion uses the entire selected snapshot before filtering.

## Review the evidence

```sh
moment matrix review --file work.json
moment matrix review --file work.json --around cancel --json
moment matrix schema review > review-v1.schema.json
```

The example worker catches a cancellation before dispatch. Could the request still commit if cancellation arrives during dispatch? Look for a test that delays the response until after cancellation, then inspect the receiving side. Call the work *qualifiable* once the implementation covers the claim and you can run a test that would expose a failure. In v1, keep `phase` at `implemented` until you verify the result against that claim. Record the actual environment in `join`.

To compare a changed claim, make a second copy called `next.json`. Edit only the claim to cover cancellation during dispatch. Run the comparison in this order.

```sh
moment matrix review --file next.json --against work.json area=recovery
```

Follow the review path from the displayed claim to a changed prerequisite. Paths can cross a filter boundary. A path to a blocker ends at an open local decision or repeats a cell in a cycle. The comparison covers snapshots for the same incident. It distinguishes a direct parent by digest from an independent comparison. Cells present only in the comparison file appear separately. Changes to contextual links alone leave hard requirements intact.

A familiar digest deserves a second look when the promise has grown. `retained` means the same cell still cites it. `elsewhere` means a different cell cited it in the comparison file. Even a new digest can describe the wrong build. Check the cited run against the claim and the intended recipient before accepting it.

The `moment.matrix-review/1` response reports the author's gates in `recordedComplete`. Support remains `unassessed` and live activity stays `unknown`. Review reads files offline and leaves them intact. Use `check` to validate a draft, `show` to read one stored snapshot by identity, and `branch` to produce a new draft that withdraws affected decisions.

## Compare a receiving build

A library opens the file. A viewer using an older decoder drops a required field. Keep the library measurement and check the viewer independently. A different acceptance threshold may need only a new decision on the same values.

On a build with `matrix assess`, [check the current decision](managed-integration.md#check-a-return-before-relying-on-it). Choose a candidate ID from the recorded sources. Set `at` to the selection digest and `receiver` to the declared consumer name. To inspect the candidate first, read that ID with `--original`. An ordinary project without these records can still use `matrix review`.

```sh
moment matrix assess --context "$context" --incident "$incident" --at "$at" \
  --candidate "$candidate" --receiver "$receiver"
```

Add `--cell ID` for a single comparison and its hard prerequisites. A contextual neighbor needs no extra grant. The selected measurement still needs access to its own sources. `omitted` lists other declared comparisons. `unexamined` lists cells without a declaration for this receiver. For an explicit checkout or a larger reply, use `moment matrix assess --file request.json` with the same arguments as MCP `matrix.assess`. Inspect `moment agents matrix.assess --schema input`. Include the exact candidate pin, receiver, work target and `select.expected`. Repeat any checkout input. Add `--json` for the success value.

| Result | What to do |
|---|---|
| `matches` | Inspect the recorded outcome and its limits. An earlier failure can still match. |
| `reconsider` | Reapply the changed claim or criterion to the matching observation. Check for newly required inputs. |
| `recheck` | Rerun the affected receiver check for the changed value, meaning or method. |
| `unknown` | Establish the missing input, declaration or observation. |
| `disputed` | Resolve conflicting, withdrawn or incorrectly attributed evidence. |

Follow `recheckPath` through `needs` even when this cell’s local observation matches. An input match assumes the declaration includes every consumed input. Challenge it by changing one plausible omitted dependency at the real receiver.

For example, a client can load extra files alongside three correctly pinned libraries. If both observations name only those libraries, the comparison reports a match. Compare the actual client manifests as well. A changed manifest calls for another client check. A separately pinned server observation keeps its original scope. Neither result settles acceptance.

### Challenge a missing input

A second reader notices that the client loaded another file. The declared check still passes. Keep that result and [record a separate observation](#record-a-comparison) on the actual client. Name the complete input set, including the extra file. Give the result its own receipt and limitations.

Use a candidate followed by this observation, both pinned by the current return point. Check that the same matrix, cell, receiving artifact, and consumer were observed. A declared use also needs the same recipe and criterion. For a changed criterion, start with `matrix assess`.

```sh
moment agents matrix.challenge --schema input
moment matrix challenge --file request.json
```

For an exact request, start with the `matrix.assess` input. Supply one `cell` and add `witness` with the observation’s `id`, `revision` and `digest`. Include the same checkout selection. Read the pinned originals from `workspace.read` in `records[].record`. A later edit invalidates the selection. Reopen the current decision before trying again.

The response names the compared sources, discrepancy, proposed check and surviving duties. It includes a control only when the exercise is qualifiable on the current basis. It skips unrelated runtime reports. A missing receiver, an input outside its declaration or a conflicting measurement can produce `propose`. Check the receiving behavior before revising the claim. For `unresolved`, first resolve the missing coverage or prerequisite. A `quiet` result can mean that two checks reproduced the same failure. Distinct receipts cannot establish that the observations were independent, representative or sufficient. The comparison cannot grant permission, change a record or accept work.

### Record a comparison

Keep the v1 matrix intact. Use an authorized graph writer and a compatible published schema. These are separately versioned atoms. Inspect the exact fields offline with `moment matrix schema` and one of the names below.

1. Save the matrix. Pin the stored record by ID, revision and digest. The canonical snapshot digest describes the inner value.
2. For each `observation`, identify the earlier matrix, receiver, cell, measured artifact, method (`recipe`), decision rule (`criterion`), effective inputs, outcome, measurement, limits and receipt. Name every consumed input and digest both its value and meaning. Include the decoder, data format or native runtime when it can affect the observation.
3. Record a separate `exercise` for readiness. Bind the exact candidate artifact, matrix, cell, receiver, method, criterion, inputs, check, expected behavior, contrary case and limits. A supported ready verdict can establish that the exercise is worth running. The reader cannot establish reviewer independence or whether the test is good enough. Keep that judgment attributable. Use `activity` for each runtime observed from Started onward. Report the exact build and observation time. Missing activity means unknown.
4. Store a `candidate` with current inputs and one use per cell and receiver. List the required input names even when a value is unavailable. Include the smallest decisive check, named destinations and relevant earlier pins. Keep the supporting assertions visible. The assertion for an observation, exercise or activity must include its evidence digest. A later withdrawal can invalidate reuse.
5. To select a decision, prepare the next incident value with the new sole continuation ID. Store its atom with a `returnPoint` field following the `return` schema. Include the digest and expected recording revision of the **next incident**, surviving holds, exact previous pin or null, and selected sources including the candidate. Check and assert the record, then update the incident at the checked revision. A concurrent writer can invalidate the prepared value. Reconcile the original requests and reread before preparing another. Never replace an existing multi-record continuation just to enable this view.

The reader resolves pins within one authorized context. Keep evidence records at or below 32 KiB each. A candidate has up to 32 inputs and 16 uses. Each use names 1–12 dimensions and at most four runtimes. A decision has up to four holds and eight source pins. Leave larger or unresolved work in the existing records and use the ordinary reader when it cannot be represented faithfully.

### Use a v1 snapshot with a newer reader

`moment matrix project --file work.json` displays every source cell. Empty becomes unstarted. Other phases keep their recorded meaning. Readiness and runtime evidence start unknown. Save a matching assessment success value separately. Add `--assessment result.json` to display reviewed readiness beside the recorded phase. Only implemented work with a ready exercise displays as qualifiable. Read the recorded stage alongside applicability, the earlier outcome, and any prerequisite path. A qualified historical claim can still need a new check. Each known runtime report carries its observation time and source pin. Use the artifact and selection digests to locate the corresponding assessment. The local command checks the supplied shape, snapshot identity, claims, and coverage partition. It cannot authenticate an edited report or refresh a stale read.

To feed an older reader, repeat the projection with `--v1`. It prints the original snapshot and lists the lost context on standard error. Keep the original bytes and assessment for recovery. Strict v1 rejects new phases and extra fields. Do not substitute a display stage for a qualification decision.

## Get help in an editor

For comparison records, use distinct filename associations. For example, `moment matrix schema observation > observation.schema.json` describes the observation value in `*.moment.observation.json`. Use `moment matrix schema projection` for `*.moment.projection.json`. Use `moment agents matrix.assess --schema output` for the assessment value in `*.moment.assessment.json`. Keep `$schema` outside these closed values. Follow the [editor setup](managed-integration.md#use-a-schema-in-an-editor) and refresh each schema when its documented digest changes. The service also checks uniqueness by name, record sizes, chronology, support and permissions.

Run `moment matrix schema > matrix-v1.schema.json` to save the [draft schema](../../contracts/matrix.schema.json) from the installed package. This works offline without opening a store. Associate the file externally. For example, put the schema in your workspace root and add this to VS Code workspace settings.

```json
{
  "json.schemas": [
    {
      "fileMatch": ["*.moment.matrix.json"],
      "url": "./matrix-v1.schema.json"
    }
  ]
}
```

Save the example as `work.moment.matrix.json` to use the association. Keep the draft free of extra properties, including `$schema`. The editor can explain fields and flag many structural errors. Run `moment matrix check --file work.moment.matrix.json` to check the actual snapshot. The CLI also verifies byte limits, unique cell IDs, links, and text lengths in UTF-16 code units. Use the draft schema only for drafts. For saved JSON from `review`, associate `review-v1.schema.json` with a distinct filename pattern. The output includes computed fields.

## Separate delivery from acceptance

Suppose a library passes its tests and two applications use it. Keep a claim for the library and one for each application that can change independently. Put the library ID in each application's `needs`. Describe the version and observed behavior in `join`. When one application changes its contract, branch its claim. The other application's evidence still applies to its original inputs. A change to the library claim reopens both dependent judgments. For a single stable recipient, the integration field on one claim can be enough.

## Read the answer

The [snapshot contract](../../contracts/index.ts) separates phase (empty, started, implemented, qualified) from integration (pending, partial, verified, irrelevant). Explain any nonpending integration in `join`, including why an exemption applies. Qualification requires a SHA-256 `proof` digest. Retain its source in the accompanying evidence. Record the scope of reviewed acceptance in `accepted`. A claim completes only while active, qualified, verified or exempt, accepted, and with every hard requirement in `needs` complete. Hard cycles stay blocked. References in `related` carry context.

The deferred and dropped lanes require a reason. A retired cell also needs the digest of a preserved snapshot. Use the tracking commands below for a completed claim with no hard consumers. Keep the original file. Supply the canonical digest printed by check for each input. Restore checks the original and its full prerequisite chain. A changed dependency needs fresh review.

```sh
moment matrix retire --file complete.json --digest "$complete" --cell cancel --reason "Reviewed and closed" > retired.json
moment matrix restore --file retired.json --digest "$retired" --cell cancel --original complete.json > restored.json
```

These lanes cannot satisfy a dependency or release data.

## Preserve a decision

An admitted writer can use `graph.transact` to put the checked value in a new atom under a compatible published object schema. Use the expected context revision and retain the idempotency key, record reference, and canonical value digest. Keep that reference in the work evidence. Inspect the original transaction on an uncertain result. The value digest differs from the enclosing record digest.

```sh
moment matrix show --context "$context" --incident "$incident" --record "$record" --digest "$digest" --around cancel
moment matrix branch --file work.json --digest "$digest" --cell cancel --claim "Cancellation during dispatch also prevents commit" > changed.json
```

Agents can select the same atom with `workspace.read` and its exact `detailRefs`. Missing or denied detail leaves the decision open. Show checks the supplied target and snapshot identity. The author supplies the acceptance and evidence claims. Readers must check authority and decisive evidence when relying on them. Selection alone makes no freshness claim.

Branch prints a draft with a parent digest. It clears the changed claim and withdraws acceptance, proof, and integration judgments transitively from hard consumers. Implementations remain available for review. Preserve the original, validate new evidence, and publish a fresh record when authorized. No command here changes a goal, writes the store, or starts an agent.

Use 1–128 cells, up to 12 axes and 32 links per relation per cell, and 32 KiB of canonical JSON per snapshot. IDs and coordinate labels start with a lowercase letter followed by lowercase letters, digits, or hyphens, up to 48 characters. Notes allow 512 UTF-16 code units. Split a crowded view by intent and retain cross-intent references in the owning work head.
