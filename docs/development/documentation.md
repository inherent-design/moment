# Documentation maintenance

Keep documentation concise, attributable, and useful to the next implementation decision. The [map](../README.md) identifies the canonical owner of each contract. API shapes live in [contracts/index.ts](../../contracts/index.ts); references describe semantics instead of copying declarations.

Direction owns purpose. Decisions own rationale and alternatives. Implementation owns bounded work and dependencies. Verification owns actual checks and limitations. Research owns upstream precedents and their applicability. Active task narration and selected captures belong in the central personal store.

Update types, reference semantics, examples, navigation, and acceptance cases together when a boundary changes. A draft contract is not implemented behavior. An implemented feature is not verified until the relevant execution checks exist. Keep these statuses explicit without repeating disclaimers in every paragraph.

Fold completed review findings into their owners. Remove redundant review summaries, migration diaries, and copied before/after snapshots after preserving necessary evidence and recovery inputs. Do not erase a failure still needed to understand a risk or reproduce a bug. Keep significant superseded decisions attributable through Git or an explicit replacement decision rather than contradictory active instructions.

Use descriptive headings, unwrapped Markdown paragraphs, complete sentences, and tables for actual comparisons. Explain the subject before implementation details. Avoid marketing language, arbitrary review counts, confidence theater, and mandatory planning rituals. Add a document only when it owns a distinct useful concern. Run `pnpm check` after changes and inspect the resulting diff.

The organization follows the relevant practices reviewed in the local Skyweave and inherent.design repositories. Their project-specific permissions, approval counts, release commands, branding, and gameplay or business requirements are not inherited by Moment. Fresh clones must be usable without those sibling repositories or the author's personal store.

## Check a change through its readers

For changes with several recipients, [start a change](../reference/matrices.md#start-a-change) from the owning decision. Choose the affected surfaces. If a field changes, check the argument or success value, generated binding, actual tool advertisement, [editor copy](../reference/managed-integration.md#use-a-schema-in-an-editor) where provided, and an older caller. Try a returning session with a relevant correction and an unrelated request. Keep help supplied by the reviewer separate from what the reader could discover.

Before committing, name the decision that changes for the caller. Follow it from the contract through the runtime to the exposed tool, examples, and affected tests. Check a failure as well as a successful result. If the CLI reports that a hook event was saved, for example, a reader should be able to tell separately whether live delivery succeeded and whether repeating the action is safe.

For a handoff, select the project and checkout receiving the work. Follow the [guidance source](../reference/guidance.md#source-backed-candidate-service) and check its version before relying on it. The [project timeline](../reference/managed-integration.md#read-a-project-timeline) can identify recorded uses. Check actual callers for dependencies missing from that history. If a remembered example and current behavior disagree, identify which release each describes and keep the unresolved difference visible.

Before release, start from the README and try a documented task using the candidate package. Compare the human result with the machine response, verify recovery advice, and check generated bindings and package contents through [release verification](verification.md). Record which steps used a checkout, an installed package, or a live host. Keep an untested claim out of the release instructions.
