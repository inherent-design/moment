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
pnpm test:codex-mcp:protocol
pnpm check:package
pnpm check:release
mise -E security exec -- pnpm check:ci
pnpm check:renovate
mise -E security exec -- pnpm security:scan
```

Formal and optional security tools must be installed explicitly before their checks. Native protocol/installer checks use an installed read-only Codex binary and owned state. Live inference is separate and necessary only for an unqualified affected provider/profile boundary. See [verification](verification.md) for coverage and limitations. New sources and unresolved failures require affected revalidation; a source pin alone is no proof result.

Commit the reviewed source and generated outputs before package qualification. The package checker requires a clean tracked checkout, compares actual bytes and executable modes with immutable Git blobs, and checks every packed file against that frozen revision. Untracked files included by the package whitelist refuse qualification. Unrelated untracked files outside the archive do not enter the receipt.

The checker creates `dist/`, verifies every catalog source, installs the exact archive into a fresh production-only recipient and exercises CLI/offline discovery, shared service, MCP/client calls, retirement and an independent typed consumer. It rechecks the source after those operations and records the source revision/tree/file digests, platform, catalog, inventory and results in `dist/package-verification.json`. Suite and recipient HOME/CODEX_HOME remain isolated from the owner. Offline discovery must create no service state.

The runtime verifies exact source bytes. Use `pnpm pack --skip-manifest-obfuscation` and preserve the manifest's packed formatting, including no final newline. Generation retains the otherwise omitted root lock in `runtime/generated/source-lock.yaml`; fallback is permitted only when the root lock is absent. A changed existing lock still refuses. Never disable integrity checks to make packaging pass.

## CI and publication

`checks.yml` owns fresh Linux/macOS runtime/package/native qualification, Linux formal rebuild/proofs and security/dependency checks. PR jobs have read-only repository permissions and no publication credentials. `security.yml` also runs independently on its schedule. Quick checks are diagnostic subsets; workflow validation does not establish runner success.

The release workflow calls that complete qualification once, then downloads its exact Linux-qualified archive and receipt. `scripts/publish-package.mjs --check` binds package name/version/license, catalog, inventory count, SHA-256, SHA-512, byte length, qualification-script digest and the actual clean source revision. Changed checks, implementation or documentation require requalification even when archive bytes match. It refuses stale or substituted inputs and never rebuilds the artifact. Publication also resolves `v<package-version>` to the qualified commit and checks the workflow commit when supplied. A matching tag name alone is insufficient.

A manual branch dispatch qualifies without publishing. After actual required checks pass and publication is authorized, publish source and create the matching tag. Only the publisher job has OIDC provenance permission; npm authentication is passed only at its publishing step. Fork/ordinary PR jobs never receive publishing credentials. A normal update or green dependency PR grants no publication authority.

Npm can accept an upload before its scanning makes the version installable. The publisher waits up to 15 minutes. On refusal or uncertainty, retain exact version, digest and observed outcome, then reconcile registry state before retrying. Never republish an already accepted version merely because availability is pending. A stage or GitHub prerelease is not a completed public npm release. If actual account policy requires maintainer approval, retain the concrete qualified artifact and required action without implying publication succeeded.

Verify the public version/dist-tag and registry integrity against the qualified artifact, then perform an independent registry installation. Keep provenance and workflow receipts attributable to the actual source/platform. macOS/Linux service checks imply no Windows support; optional Darwin cloning has separate evidence. No credential, personal store, session or large private capture belongs in a public artifact or workflow output.

The same tag workflow publishes the matching GitHub release after npm is publicly readable with the exact qualified integrity. Attach the unchanged npm archive and package qualification receipt; preview versions are GitHub prereleases. A branch dispatch publishes neither. These are two external writes, so a GitHub failure can leave npm successfully published. Reconcile both outcomes: the publisher recognizes an already public exact npm version without uploading it again, and an existing GitHub release must have matching immutable assets. Conflicting bytes or unknown registry state refuse. Backfill a missed GitHub release from its successful tagged workflow artifact, preserving the original tag, source revision, archive, and qualification receipt.

## Local rollout

Inspect current source/catalog and in-flight Moment work. A custom launcher may still select a different branch from the public package. Verify its implemented operations, pending housekeeping journals, fences/reservations and separately enabled source-bound policies before choosing a cutover. Never copy a candidate source digest into an existing producer policy merely to make startup pass. Retain exact preconditions, recovery evidence, credentials and uncertain requests. Preview any actual store-format conversion and rehearse its all-history readback/recovery on an isolated copy. Pure source changes do not require reinitializing data or inventing a new format.

Install the qualified artifact/selected checkout, reconcile only the owned MCP configuration and cut over Moment with matching source/catalog identity. Test work remains in owned processes; production reload is a separately authorized operator action. Preserve peer goals and active work. Never restore an old database over newer admitted writes.

Use the supported configuration/MCP refresh where qualified and verify actual loaded catalogs plus selected domain reads in the intended threads. Reload acknowledgments alone prove no tool availability or hook execution. Hook definitions/trust and enrollment are independent. Restart only the necessary authorized components; do not restart primary Codex/TUIs merely for tests or edit peer goals. Retain the final installation and live-read receipts separately from public publication evidence.

For a version-bound operator script, use `renderUpgradeScript` from `scripts/upgrade-host.mjs` with the qualified name, version, archive SHA-256, registry integrity, catalog digest, and explicitly rehearsed predecessor versions. The resulting standalone Bash file needs the pinned Node26.13.0 and pnpm12.18.0 installations and requires Codex/TUIs and other Moment callers to be closed. It refuses retained native work, capture custody, or managed reservations; installs with lifecycle scripts disabled; previews the owned MCP registration; requires actual old-service retirement; atomically changes only the expected `current` symlink; applies the supported registration; and verifies the new catalog and an existing context. It preserves hooks, maintenance profiles, enrollment, the previous installation, and databases. Source-bound producers can remain held until separately requalified. It never closes clients, forces a service, migrates storage, or restores a database. After a partial cutover, its private receipts identify the actual current link and failed command; inspect those before retrying. Qualify the actual predecessor-to-public-package script path in an owned recipient before offering it for a primary host.

An optional private `producerReconciliation` descriptor selects a separately qualified no-loss rebind of the existing `reform.native-platform/1` profile. It pins the original configuration, enrollment state, and local qualification receipt. Qualification must use the selected build, preserve both retained runs, verify original witnesses, and establish no eligible effect route. The stopped-service operator backs up both originals, disables the profile, changes only its source digest and matching saved configuration digest, then reenables it and verifies readiness. Interruption leaves a disabled profile and exact partial-state receipts; inspect before retrying. Generic public upgrade scripts omit this private selection. They never infer that a matching database format or source digest qualifies a producer migration.
