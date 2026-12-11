# Rule provenance and adaptation

Moment carries its rule implementations and proofs; building or checking it requires no sibling checkout. The following Apache-2.0 Rules sources were inspected and selected from an owner-local reference repository. Source identities record the actual observed files, independently of their broader incomplete project status.

Reference revision: `8e923d7672d100008d535f9b6d64b54925af8656`.

| Source | Observed SHA-256 | Use |
| --- | --- | --- |
| `rules/common/Core.lean` | `99b81ad3999215d7944aa835cc4d80c05fac7dfbf30f429ca9b9f9efba538509` | Ported into proof/Composition.lean with a qualified namespace and explicit type parameters (`autoImplicit false`); generic composition/freshness/projection/capacity theorems and original premises retained. |
| `rules/common/Proof.bend` | `acd207ece46892022dc4ce653cdadca11424585cd2427d65301d29adcafe433a` | Adapted Boolean publication/intersection behavior into core/composition.bend; text identities replace illustrative naturals. |
| `rules/common/Host.bend` | `24bdd406995a7dbef5b8f6eab5dc7390ce3c226262464f2804f2bed77131eb88` | Adapted receipt/process-completion distinctions into managed-work rules and actual native child tests. |
| `rules/common/Lifecycle.bend` | `90c445ef218cb4a7a5d7465b59a6649d9dabc88333a6ae23423dd747425544b1` | Adapted typed retention/custody and finalization distinctions; existing capture-native admission remains separate. |
| `rules/common/FilesystemGuard.bend` | `a317f9fcf1c2f588d36a44a21b40f1c0b266e8b2a5773dc314bea6c1c989e64c` | Reference for candidate versus effect, complete scope, current observations and actual native boundary; not a copied alternate filesystem executor. |
| `rules/LICENSE` | `dc27f9ff9a3079d5ad6c6d74a0ce2c293769bfd5fbaac5345d5f9b79ac81c47d` | Apache-2.0; Moment retains its own license and notices. |

The private task evidence also records exact working-tree blobs. A matching revision/blob or successful compilation does not establish source truth or completed native behavior. The port does not import incomplete cross-project research as production guarantees.

The generic Lean laws prove composition and replay under their declared frame, identity, dependency, capacity and commuting-square premises. The executable Bend/current native comparisons separately exercise selected finite inputs. Authentication, coverage, compiler/codec correspondence, durable transactions, process retirement, filesystem confinement and external effects retain their named native proof and test obligations.

New managed-work rules are defined in core/managed-work.bend, compiled through core/semantics.bend, encoded by runtime/semantic-core.mjs, and exercised by test/managed-core.test.mjs plus the independently emitted Lean comparison. They supply the rule foundation for the accepted managed-work specification; domain operations become installed features only after their implementation and exact-package qualification.
