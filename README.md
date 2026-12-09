# Moment

Moment preserves work across agent sessions: the goal, current findings, supporting evidence, and the next useful action. Its local service provides a CLI, typed client, and MCP integration backed by SQLite.

Agents choose what to read and which work to pursue. Moment checks current permissions, records durable changes, and makes continuation and recovery evidence available. It does not automatically start model work, enable memory, or delete obsolete captures.

## Install

Moment is a preview for macOS and Linux. Use the Node.js and pnpm versions pinned in [mise.toml](mise.toml). Windows service operation is not qualified; capture cloning and file effects have additional Darwin requirements.

```sh
pnpm add --global @inherent.design/moment@preview
moment --help
moment agents workspace.read
moment status
```

`agents` lists installed operations and their input schemas. `status` inspects service health without starting it. Package installation alone does not connect Codex, enable session memory, or replace a separately installed checkout launcher.

The default store is `~/.local/share/moment/`, with `~/.moment/` as its user-facing alias. Both refer to the same data. Use an explicit absolute `MOMENT_HOME` only when selecting a different store; see [storage](docs/reference/storage.md).

## Connect Codex

With Codex available on `PATH`, preview the MCP registration for your actual configuration and Moment store:

```sh
moment connect --codex-home "$HOME/.codex" --moment-home "$HOME/.local/share/moment"
```

Preview changes no files. After reviewing the proposed entry, repeat the command with `--apply` to save it. The installer requires the pinned Node.js runtime and preserves unrelated Codex configuration. Reconnect the Moment MCP server in the client, or reopen the TUI, to create a bridge using the saved configuration. The first domain call starts or connects to the matching shared service; closing the bridge leaves that service running.

A saved configuration, a loaded tool catalog, and a successful domain read are separate checks. For an existing installation, follow [updating Moment](docs/reference/managed-integration.md#updating-moment): installing a package does not replace an older running service or an MCP entry pinned to another path.

Session memory is optional and new sessions default off. Its shared native hooks must be installed, trusted, and loaded separately; enabling a subscription does not establish that capture works. See [session memory](docs/reference/integration.md#session-conversational-memory).

## Inspect and continue work

Ask the agent to attach to the selected workspace, read its current incident and continuation, and retain a useful return point when handing work off. Reading a record does not activate its goal. The [managed integration](docs/reference/managed-integration.md#running-the-implemented-surfaces) explains attachment, credentials, and selective recovery.

For operator use, inspect an incident with its actual IDs:

```sh
moment show INCIDENT --context CONTEXT --json
```

`INCIDENT` and `CONTEXT` are placeholders for existing UUIDs. The command reads retained work; it does not resume an agent. `moment agents workspace.read` exposes the structured read schema for programmatic use. The typed client is exported from `@inherent.design/moment/client`, with types from `@inherent.design/moment/contracts`.

To run a service explicitly in the foreground, use `moment serve`. In another terminal, `moment describe` reports that running service's methods. `moment call <method> --file request.json` submits strict JSON through the authenticated socket; `--file -` reads stdin. Keep the exact request when a response is uncertain and reconcile it before retrying. See [protocol and retry handling](docs/reference/protocol.md).

## Captures and storage

Moment records findings, independent claims, and whether supporting bytes remain available. A retained finding need not promise that every historical environment can be launched again. Capture retirement requires an explicit scope, current authority, consumer and keeper checks, acknowledged loss or tested recovery, and a settled operation receipt.

The foreground retirement route selects at most 64 files per operation. That is a safety limit, not a bulk-throughput promise. Large operations can be slow or stop for changed authority; use the supported same-plan recovery path when required. There is no general orphan purge or host-wide free-space guarantee. Separately enrolled [housekeeping](docs/reference/housekeeping.md) can prepare and execute bounded maintenance; absent configuration remains disabled. See [capture preservation and limits](docs/reference/captures.md).

## Coordinate experiments

Use `moment housekeeping record` to retain a compact outcome and resumption package, and `moment housekeeping read` to recover it. `acquire` and `release` coordinate declared readers/writers or capacity; they do not grant file access or cleanup permission. `moment housekeeping status --json` reports current component state and recovery obligations and may start the matching service.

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
