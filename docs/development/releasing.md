# Public package releases

Moment publishes `@inherent.design/moment` under Apache-2.0 from `inherent-design/moment`. Preview releases use the `preview` dist-tag. Publication does not install MCP, enroll sessions, activate goals or migrate a personal store. Apply current user authorization at publication and rollout boundaries.

## Qualify source and exact bytes

Use the pinned Node/pnpm toolchain and frozen graph. Review the complete source diff, package inventory, private-data boundary and applicable migration/recovery evidence. Compare the candidate against both the preceding public catalog and every supported installed branch: a clean main checkout or equal database format does not establish API compatibility. The release compatibility baseline and installed-recipient checks must preserve their implemented method/profile union; an intentional removal requires an explicit migration decision. Review overlapping native ports and source-bound producer configuration even when Git merges them cleanly. Covered semantic changes require a rebuilt core, separate proof verdict/audit/correspondence and refreshed bindings. Ordinary checks perform no inference.

```sh
pnpm install --frozen-lockfile
pnpm build:core
pnpm test:proof
pnpm generate:bindings
pnpm check
pnpm test:integration
pnpm test:codex-protocol
pnpm test:codex-fork
pnpm test:codex-mcp:protocol
pnpm test:codex-mcp:scope
pnpm test:hook-intake:burst
mise -E security exec -- pnpm check:ci
pnpm check:renovate
mise -E security exec -- pnpm security:scan
```

On macOS, run `pnpm test:codex-association` with a compatible Codex on `PATH`. This [isolated check](../reference/integration.md#inspect-a-selected-conversation-locally) covers a paused goal, two forks, a corrected decision, and viewer retirement. Record the actual Codex build. Test the stock client separately from any private extensions.

When the release changes the public journey, save a short note in `.github/releases/<package-version>.md`. Lead with what changed for callers. Include migration steps and link to the matching tag for details. The GitHub publisher places this note above the qualified source and archive digests. A version without its own note keeps the publication details alone.

Match the versions in the [install](../../README.md#install), [upgrade](../reference/managed-integration.md#updating-moment), and [client](../reference/protocol.md#use-the-javascript-client) examples to the release. After publication, try both the tag and the exact version in fresh homes. Compare the installed versions with the registry and test the documented commands. A package manager can select an earlier preview while a new version is inside its release age window.

Review the final diff, commit the release inputs, and qualify that exact revision.

```sh
pnpm check:package
pnpm check:release
```

Formal and optional security tools must be installed explicitly before their checks. Native protocol/installer checks use an installed read-only Codex binary and owned state. Live inference is separate and necessary only for an unqualified affected provider/profile boundary. See [verification](verification.md) for coverage and limitations. New sources and unresolved failures require affected revalidation; a source pin alone is no proof result.

The package checker requires a clean tracked checkout, compares actual bytes and executable modes with immutable Git blobs, and checks every packed file against that frozen revision. Untracked files included by the package whitelist refuse qualification. Unrelated untracked files outside the archive do not enter the receipt.

The checker creates `dist/`, verifies every catalog source, installs the exact archive into a fresh production-only recipient and exercises CLI/offline discovery, shared service, MCP/client calls, retirement and an independent typed consumer. It rechecks the source after those operations and records the source revision/tree/file digests, platform, catalog, inventory and results in `dist/package-verification.json`. Suite and recipient HOME/CODEX_HOME remain isolated from the owner. Offline discovery must create no service state.

The runtime verifies exact source bytes. Use `pnpm pack --skip-manifest-obfuscation` and preserve the manifest's packed formatting, including no final newline. Generation retains the otherwise omitted root lock in `runtime/generated/source-lock.yaml`; fallback is permitted only when the root lock is absent. A changed existing lock still refuses. Never disable integrity checks to make packaging pass.

## CI and publication

`checks.yml` owns fresh Linux/macOS runtime/package/native qualification, Linux formal rebuild/proofs and security/dependency checks. PR jobs have read-only repository permissions and no publication credentials. `security.yml` also runs independently on its schedule. Quick checks are diagnostic subsets; workflow validation does not establish runner success.

The release workflow calls that complete qualification once, then downloads its exact Linux-qualified archive and receipt. `scripts/publish-package.mjs --check` binds package name/version/license, catalog, inventory count, SHA-256, SHA-512, byte length, qualification-script digest and the actual clean source revision. Changed checks, implementation or documentation require requalification even when archive bytes match. It refuses stale or substituted inputs and never rebuilds the artifact. Publication also resolves `v<package-version>` to the qualified commit and checks the workflow commit when supplied. A matching tag name alone is insufficient.

A manual branch dispatch qualifies without publishing. After actual required checks pass and publication is authorized, publish source and create the matching tag. Only the publisher job has OIDC provenance permission; npm authentication is passed only at its publishing step. Fork/ordinary PR jobs never receive publishing credentials. A normal update or green dependency PR grants no publication authority.

Npm can accept an upload before its scanning makes the version installable. The publisher waits up to 15 minutes. After it returns successfully, the GitHub step reads the exact public npm version. Only a 404 triggers another read, up to six more at ten-second intervals. These reads cannot upload the package. On refusal or uncertainty, retain exact version, digest and observed outcome, then reconcile registry state before retrying. Never republish an already accepted version merely because availability is pending. A stage or GitHub prerelease is not a completed public npm release. If actual account policy requires maintainer approval, retain the concrete qualified artifact and required action without implying publication succeeded.

Verify the public version/dist-tag and registry integrity against the qualified artifact, then perform an independent registry installation. Keep provenance and workflow receipts attributable to the actual source/platform. macOS/Linux service checks imply no Windows support; optional Darwin cloning has separate evidence. No credential, personal store, session or large private capture belongs in a public artifact or workflow output.

The same tag workflow publishes the matching GitHub release after npm is publicly readable with the exact qualified integrity. Attach the unchanged npm archive and package qualification receipt; preview versions are GitHub prereleases. A branch dispatch publishes neither. These are two external writes, so a GitHub failure can leave npm successfully published. Reconcile both outcomes: the publisher recognizes an already public exact npm version without uploading it again, and an existing GitHub release must have matching immutable assets. Conflicting bytes or unknown registry state refuse. Backfill a missed GitHub release from its successful tagged workflow artifact, preserving the original tag, source revision, archive, and qualification receipt.

## Local rollout

Inspect current source/catalog and in-flight Moment work. A custom launcher may still select a different branch from the public package. Verify its implemented operations, pending housekeeping journals, fences/reservations and separately enabled source-bound policies before choosing a cutover. Never copy a candidate source digest into an existing producer policy merely to make startup pass. Retain exact preconditions, recovery evidence, credentials and uncertain requests. Preview any actual store-format conversion and rehearse its all-history readback/recovery on an isolated copy. Pure source changes do not require reinitializing data or inventing a new format.

Exercise interrupted checker recovery under an ordinary parent file-creation mask. A fixture that always writes private files can hide a worker that inherits broader permissions. Keep a separate refusal case for an existing nonprivate rollout.

Install the qualified artifact/selected checkout, reconcile only the owned MCP configuration and cut over Moment with matching source/catalog identity. Test work remains in owned processes; production reload is a separately authorized operator action. Preserve peer goals and active work. Never restore an old database over newer admitted writes.

Use the supported configuration/MCP refresh where qualified and verify actual loaded catalogs plus selected domain reads in the intended threads. Reload acknowledgments alone prove no tool availability or hook execution. Hook definitions/trust and enrollment are independent. Restart only the necessary authorized components; do not restart primary Codex/TUIs merely for tests or edit peer goals. Retain the final installation and live-read receipts separately from public publication evidence.

### Prepare an operator script

Use `renderUpgradeScript` from `scripts/upgrade-host.mjs` with the qualified name, version, archive SHA-256, SHA-512 integrity, catalog digest, and explicitly rehearsed predecessor versions. Qualify the actual path in an owned recipient before offering it for a primary host. The existing options select different sources.

- `renderUpgradeScript(release)` verifies npm metadata and uses the corresponding public archive.
- `renderUpgradeScript(release, {localArchive: true})` reads an owned regular `moment.tgz` beside the script, verifies both digests, and installs with pnpm in offline mode. The local stage includes the digest in its name so it cannot occupy the public version’s directory. A missing archive or unavailable dependency stops the upgrade. Record this as local qualification only.

Close Codex, TUIs, and Moment callers first. Use Bash and the pinned Node 26.13.0 and pnpm 12.18.0 installations. The script checks for native work, capture custody, and managed reservations. It disables install scripts and previews registration before stopping the old service. If an accepted stop outlasts the CLI check, the script observes that same service for up to one more minute without resending the request. A replacement service or unresolved retirement prevents switching.

Process checks collect executable names and command lines separately so a truncated column cannot hide a long path. The receipt retains only caller identifiers and roles. A process list is a snapshot. Keep callers closed throughout the upgrade.

After confirmed retirement, the script atomically switches the expected `current` link, applies registration, and verifies the new catalog and an existing context. It preserves the old installation and databases. After a partial cutover, check the private receipt, current link, and original requests before any further write. No forced shutdown, storage migration, or database rollback runs here.

When switching installations with a managed hook refresh, the installer reserves native startup before the new service starts. The new memory and guidance workers wait for this reservation before preparing a provider. The private, empty `runtime/.native-startup.sqlite` file stays in place. SQLite releases the reservation when the installer closes it or exits, including after an interrupted refresh. Already enabled work may then run. Check the receipt, hook trust, worker and retained dispatch before any repair. A reservation cannot retire or override an existing dispatch.

The installer checks the hook intake before it stops the old service and again before switching. Keep complete queued events and their counter for the service. An empty private admission database is normal. An unresolved writer, unfinished publication, linked entry, unknown file, or inconsistent sequence blocks the switch. The installer reads names, metadata, and the counter only. It cannot certify an event body or rule out a future caller. Keep other callers closed until verification finishes. Preserve the original controls and receipts if a check fails, including after a confirmed stop.

### Optional private selections

By default the script preserves hook definitions, maintenance profiles, and enrollment. Keep any operator-specific selections and generated scripts containing them private.

- `localReadGuards: true` selects the [macOS read guard](../reference/protocol.md#local-read-guard). The installer checks the launcher in preview and again after apply, starts the selected service with the guard enabled before any on-demand read, and verifies a private socket for an authenticated context read. A successful check records `localReadGuards: "observed"`. A running instance keeps its existing settings. A later cold start still needs explicit opt-in. Check the reader separately before sharing anything.
- `managedRefresh` pins the enabled host configuration, setup receipt, hooks, policy, and a fresh setup ID. It refreshes the nine existing owned entries through the supported setup preview and apply. A changed setup stops the refresh. Recover an uncertain result from its single dispatch record and original request. Verify native hook trust and ordinary use after reopening.
- `producerReconciliation` selects a separately qualified rebind of the existing `reform.native-platform/1` profile. Pin the original configuration, enrollment state, and qualification receipt. Verify the selected build, both retained children, and an empty effect frontier. An optional pinned `epochBaseline` allows only the idle epoch digest and owner PID to change after a restart. The script checks the basis before retirement and again before writing. It disables the profile, updates only the source digest and corresponding saved configuration digest, reenables it, and checks readiness. Inspect the exact receipts after an interruption, including any disabled profile. Without this selection a source-bound producer may stay on hold.

Native memory or guidance work blocks the initial upgrade checks immediately. The new service can also begin work during startup. Before a selected hook refresh, the installer waits up to one minute for an occupied slot to report idle, then rechecks callers, writers, reservations, the installation, the registry, and the original setup. It never clears a slot. If the slot disappears, becomes unreadable, or stays busy, the installer stops before sending setup. Check `hostCutover`, `observedCurrent`, and `startupLabor` in the private `status.json` before proceeding. The new version can already be running with the previous hook paths.
