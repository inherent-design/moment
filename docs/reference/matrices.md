# Review coupled work

Use a matrix when several claims can change independently. One claim can be as small as “a cancelled request cannot commit.” Keep a single obvious next step in the work head when that is enough.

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

## Get help in an editor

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
