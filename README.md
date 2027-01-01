# Moment

Moment lets an agent pick up work where another session left it. What changed? Which test showed it? What still needs a decision? An incident keeps the purpose, evidence, and next useful action together in a local SQLite store.

Use Moment from the command line, a [typed client](docs/reference/protocol.md#use-the-javascript-client), or an agent over MCP. Agents choose what to read and which work to pursue. Moment checks permissions and keeps the evidence behind each handoff.

## Install

Moment is a preview for macOS and Linux. Use Node.js 26.13.0 and pnpm 12.18.0, the versions in [mise.toml](mise.toml). The service hasn't been qualified on Windows. Some capture operations require macOS.

```sh
pnpm add --global @inherent.design/moment@0.2.0-preview.21
moment version
moment status
moment --help
```

Look for `Moment 0.2.0-preview.21`. Soon after publication, pnpm can select an older version for `@preview` under its [minimum release age](https://pnpm.io/settings/dependency-resolution#minimumreleaseage) policy. If your policy requires a wait, install after that interval. If the command reports another version, check `command -v moment` before connecting a client.

On a fresh installation, expect **Moment is stopped**. These checks leave an empty home alone. You can [connect Codex](#connect-codex) now or run `moment start` to initialize the store and start the service yourself. Installing the package leaves existing launchers, client settings, and session memory preferences alone.

The default store is `~/.local/share/moment/`, with `~/.moment/` as its user-facing alias. Both refer to the same data. Use an explicit absolute `MOMENT_HOME` only when selecting a different store; see [storage](docs/reference/storage.md).

## Review a handoff

The library passed. Did the app that uses it pass too? Try the [matrix example](docs/reference/matrices.md#check-a-draft) before starting the service. Save it as `work.json`, then run `moment matrix review --file work.json`. You'll see what the author recorded, what still blocks the claim, and a question to take back to the evidence.

For your own decision, [start a change](docs/reference/matrices.md#start-a-change) with fresh claims. If the requirement changed halfway through, keep the evidence for the parts that still hold and branch the claim that changed.

Lost the incident ID? Run `moment workspace` from the checkout. A few words from the decision, such as `moment workspace shader fallback`, also search resting work. [Find a decision](docs/reference/managed-integration.md#find-a-decision) explains the project links and what to do if nothing matches. On preview.20, use `moment list --context ID`.

Once you've chosen a decision, use a [brief](docs/reference/managed-integration.md#read-a-brief) to see whether the saved next step still belongs to the current decision. If a reviewer withdrew approval, the original record can look unchanged. The brief checks the cited evidence and can withhold the next step.

If the app changed, [compare the receiving build](docs/reference/matrices.md#compare-a-receiving-build). Look for `assess` in `moment help matrix` first. You can keep a measurement while revisiting the rule that made it a pass.

## Check a running installation

| To check | Run |
| --- | --- |
| Service health without starting it | `moment status` |
| Selected home, instance, and installed and loaded catalogs | `moment status --details` |
| Hook intake on the configured host | `moment managed status` |
| Session backlog and last journal check (can start Moment) | `moment memory status --recovery` |
| Active and resting work on a running service | `moment list --context ID` |
| Recorded next step for this checkout | `moment show INCIDENT --context ID --checkout . --brief` |
| One full purpose and its continuation | `moment show INCIDENT --context ID` |
| Review the selected timeline before resuming | `moment show INCIDENT --context ID --resume` |

A hook can save a message even when the agent receives no context. If a hook reports a problem, continue your conversation and check the [intake diagnostics](docs/reference/managed-integration.md#diagnosing-incomplete-continuity). Repeating a user operation can duplicate its effects. A fresh, unmanaged installation has no hook intake to report.

**Upgrading a script?** `moment status --json` now reports service health. For the previous work details, select `moment status --context ID --json`. For short, paged summaries, use `moment list --context ID --json`. See [the command reference](docs/reference/managed-integration.md#human-commands-and-installer) for the response fields.

Use `moment start` to request readiness, `moment stop` for a graceful stop, or `moment restart` to replace a ready instance. These affect other callers using the same service. Use `moment help COMMAND` to check the conditions first.

## Connect Codex

With Codex available on `PATH`, preview the MCP registration for your actual configuration and Moment store:

```sh
moment connect --codex-home "$HOME/.codex" --moment-home "$HOME/.local/share/moment"
```

The preview leaves your configuration untouched. Check the launcher and store, then repeat the command with `--apply` to save the entry. The installer requires the pinned Node.js runtime and preserves unrelated Codex configuration. Reconnect the Moment MCP server in the client, or reopen the TUI. The first domain call starts or connects to the matching shared service. Closing the bridge leaves that service running.

For an existing installation, follow [updating Moment](docs/reference/managed-integration.md#updating-moment). Installing a package leaves your running service and pinned MCP launcher in place. Check the loaded catalog, then read a known decision. Clients that need to check a read immediately before sharing it can opt into the macOS [local read guard](docs/reference/protocol.md#local-read-guard).

Standalone [session memory](docs/reference/integration.md#session-conversational-memory) starts off. A managed host can enable it when an eligible session attaches, subject to its policy and session opt-outs. Install, trust, and load the appropriate hooks. After an ordinary message, check `moment memory status --json` in that session for observed intake. If input is missing or processing falls behind, use `moment memory status --recovery` and [check where continuity stopped](docs/reference/managed-integration.md#diagnosing-incomplete-continuity).

## Inspect and continue work

From the checkout you want to work on, try asking the agent for a read-only handoff.

> Use Moment to find the work associated with this checkout. If there's a choice, show me the options. Tell me what was verified, what's still uncertain, and where to resume. Include the context and incident IDs. Don't start the work.

An empty store or an unassociated checkout can have no match. For a first handoff, choose a real task and ask the agent to save its purpose, completion criteria, and next check in a new context and incident. Keep the returned IDs. Creating a record and associating a directory are separate operations. See [attachment and selection](docs/reference/managed-integration.md#attachment-and-selected-context).

When ownership or requirements change, ask for a [project timeline](docs/reference/managed-integration.md#read-a-project-timeline). Check that the loaded `workspace.read` schema offers `timeline`. Use `resume` for a handoff or `explain` to inspect the sequence of decisions. Check disputed originals before relying on a summary.

If you're bringing a fix across branches, ask the agent to [check the implementation handoff](docs/reference/managed-integration.md#compare-implementation-evidence) against your checkout. A test that passed on the source branch can still be pending on yours. To find the local rules for that change, start with [guidance for this worktree](docs/reference/guidance.md#check-guidance-for-a-worktree). Both reads use records the project has chosen to keep.

To inspect an incident directly, supply its actual IDs.

```sh
moment show INCIDENT --context CONTEXT --json
```

`INCIDENT` and `CONTEXT` are placeholders for existing UUIDs. The command can start the service. It reads retained work without resuming an agent. Omit `--json` for a human-readable answer. For programmatic use, `moment agents workspace.read` prints the binding as newline-delimited JSON. To explore fields or validate a saved result, [use a schema in your editor](docs/reference/managed-integration.md#use-a-schema-in-an-editor).

To run a service explicitly in the foreground, use `moment serve`. In another terminal, `moment describe` reports that running service's methods. `moment call <method> --file request.json` submits strict JSON through the authenticated socket; `--file -` reads stdin. Keep the exact request when a response is uncertain and reconcile it before retrying. See [protocol and retry handling](docs/reference/protocol.md).

## Captures and storage

Moment records findings, independent claims, and whether supporting bytes remain available. A retained finding need not promise that every historical environment can be launched again. Capture retirement requires an explicit scope, current authority, consumer and keeper checks, acknowledged loss or tested recovery, and a settled operation receipt.

The indexed foreground cohort operator streams a fixed selection through bounded chunks. A chunk limit does not cap the whole selection. Large operations can yield or stop when authority changes. Preserve the original operation and follow the documented recovery path. There is no general orphan purge or host-wide free-space guarantee. Separately enrolled [housekeeping](docs/reference/housekeeping.md) can prepare and execute bounded maintenance; absent configuration remains disabled. See [capture preservation and limits](docs/reference/captures.md).

## Coordinate experiments

Use `moment housekeeping record` to retain a compact outcome and resumption package, and `moment housekeeping read` to recover it. `acquire` and `release` coordinate declared readers/writers or capacity; they do not grant file access or cleanup permission. `moment housekeeping status --json` reports current component state and recovery obligations and may start the matching service.

If a test appears to be missing, [inspect its launcher receipts](docs/reference/housekeeping.md#review-a-local-producer-window) with `moment housekeeping intake --directory PATH`. This works offline for launchers that recorded a window. An empty window leaves the outcome unknown.

The operator profile also exposes explicit verification and sealed-producer enrollment. Background preparation, execution, and producer families each need their own configuration and current admission. Package updates do not enable them or rebind a source-qualified enrollment. See [housekeeping and experiment continuity](docs/reference/housekeeping.md).

## Develop and verify

From this checkout, install the pinned toolchain and run the ordinary checks:

```sh
mise install
mise run setup
mise run check
```

The suite uses test-owned homes, stores, and processes and invokes no inference. Selected admission decisions execute from the Bend core. Core changes additionally require the separate build, proof, and binding-generation gates; installed users need neither compiler. Follow [contributing](CONTRIBUTING.md), [verification](docs/development/verification.md), and [release qualification](docs/development/releasing.md).

## Documentation and support

The [documentation map](docs/README.md) links the owners of each contract. The [semantic model](docs/reference/model.md) explains incidents and relationships. The broader [purpose and guidance design](docs/reference/purpose.md) and [evolution declarations](contracts/evolution.ts) include proposals; the installed catalog identifies callable behavior.

Report ordinary defects through [GitHub issues](https://github.com/inherent-design/moment/issues) with sanitized versions, commands, and outcomes. Follow [security reporting](SECURITY.md) for sensitive findings. Do not attach credentials, personal stores, or raw conversations.

Moment is developed by inherent.design contributors and licensed under [Apache-2.0](LICENSE). [NOTICE](NOTICE) records attribution.
