import Base
import ./collections.bend as Text
import ./composition.bend as Compose
import ./housekeeping.bend as Housekeeping

# Observations are supplied by authenticated native ports. These decisions
# create no grant, filesystem isolation, process receipt or disposal authority.
def enrollment(+kind: String, authenticated: Bool, policy: Bool, off: Bool, capability: Bool, budget: Bool) -> String:
  Bool.pick(String, off, "off-explicit",
    Bool.pick(String, Bool.not(Text.contains(Con{"work", Con{"helper", Nil{}}}, kind)), "excluded-kind",
      Bool.pick(String, Bool.not(authenticated), "awaiting-host",
        Bool.pick(String, Bool.not(policy), "policy-required",
          Bool.pick(String, Bool.not(capability), "capability-unavailable",
            Bool.pick(String, budget, "enabled", "resource-held"))))))

def attachment(+exact: U32, +shared: U32, origin: Bool, current: Bool) -> String:
  Bool.pick(String, Bool.not(current), "stale-checkout",
    Bool.pick(String, U32.is_lt(1, exact), "ambiguous-project",
      Bool.pick(String, U32.is_eq(exact, 1), "matched-location",
        Bool.pick(String, U32.is_lt(1, shared), "ambiguous-project",
          Bool.pick(String, U32.is_eq(shared, 1), "matched-worktree",
            Bool.pick(String, origin, "origin-hint", "unbound"))))))

def participation(authority: Bool, scope: Bool, current: Bool, conflict: Bool) -> String:
  Bool.pick(String, Bool.not(authority), "authority-denied",
    Bool.pick(String, Bool.not(scope), "scope-unresolved",
      Bool.pick(String, Bool.not(current), "stale-basis",
        Bool.pick(String, conflict, "resource-conflict", "ready"))))

def head(authority: Bool, current: Bool, evidence: Bool, history: Bool) -> String:
  Bool.pick(String, Bool.not(authority), "authority-denied",
    Bool.pick(String, Bool.not(current), "stale-basis",
      Bool.pick(String, Bool.not(evidence), "evidence-required",
        Bool.pick(String, history, "ready", "history-required"))))

def review(+event: String, terminal: Bool, condition: Bool, budget: Bool) -> String:
  Bool.pick(String, Bool.not(Text.contains(Con{"run-sealed", Con{"successor-accepted", Con{"reference-released", Con{"review-due", Con{"pressure", Nil{}}}}}}, event)), "irrelevant-event",
    Bool.pick(String, Bool.not(terminal), "active-run",
      Bool.pick(String, Bool.not(condition), "condition-pending",
        Bool.pick(String, budget, "review-queued", "resource-held"))))

# These are qualifications of a producer declaration, not disposal authority
# or evidence that a remote provider actually performed its claimed effect.
def profile_condition(+profile: String, +state: String, +secondary: String, +count: U32) -> Bool:
  Bool.pick(Bool, String.eq(profile, "native-command"), String.eq(state, "none"),
    Bool.pick(Bool, String.eq(profile, "gradle-java"), Bool.and(String.eq(state, "build-only"), U32.is_lt(0, count)),
      Bool.pick(Bool, String.eq(profile, "native-review"), Bool.and(String.eq(state, "reviewed"), U32.is_lt(0, count)),
        Bool.pick(Bool, String.eq(profile, "node-web"), Bool.and(Text.contains(Con{"test", Con{"private-preview", Nil{}}}, state), Text.contains(Con{"none", Con{"closed", Nil{}}}, secondary)),
          Bool.pick(Bool, String.eq(profile, "edge-deployment"), Bool.or(String.eq(state, "not-started"), Bool.and(String.eq(state, "verified"), U32.is_lt(0, count))),
            Bool.pick(Bool, String.eq(profile, "cargo-package"), Bool.and(String.eq(state, "settled"), U32.is_lt(0, count)),
              Bool.pick(Bool, String.eq(profile, "formal-model"), Bool.or(String.eq(state, "proved"), Bool.and(String.eq(state, "counterexample"), U32.is_lt(0, count))), False{})))))))

def profile(profile: String, state: String, secondary: String, count: U32, role: String, required: Bool) -> String:
  Bool.pick(String, Bool.not(Housekeeping.reducible_role(role)), "role-held",
    Bool.pick(String, required, "dependency-held",
      Bool.pick(String, profile_condition(profile, state, secondary, count), "declaration-current", "profile-condition-held")))

def edge(+use: String) -> String:
  Bool.pick(String, Text.contains(Con{"original", Con{"support", Con{"runtime", Con{"pin", Con{"recovery", Con{"current", Con{"witness", Nil{}}}}}}}}, use), "required",
    Bool.pick(String, Text.contains(Con{"mention", Con{"historical", Nil{}}}, use), "historical", "unknown"))

# A complete typed-root observation may nominate collection. Mention edges
# alone do not retain raw bytes; current/undo/plan/native/recovery roots do.
def collectible(complete: Bool, saved: Bool, undo: Bool, plan: Bool, active: Bool, recovery: Bool) -> Bool:
  Bool.and(complete, Bool.not(Bool.or(saved, Bool.or(undo, Bool.or(plan, Bool.or(active, recovery))))))

def finalization(matches: Bool, terminal: Bool, known: Bool, success: Bool) -> String:
  Bool.pick(String, Bool.and(matches, Bool.and(terminal, known)), Bool.pick(String, success, "complete", "known-failure"), "unknown")

def reopen(terminal: Bool, authority: Bool, current: Bool, evidence: Bool, criteria: Bool, history: Bool) -> String:
  Bool.pick(String, Bool.not(terminal), "not-terminal",
    Bool.pick(String, Bool.not(authority), "authority-denied",
      Bool.pick(String, Bool.not(current), "stale-basis",
        Bool.pick(String, Bool.not(evidence), "evidence-required",
          Bool.pick(String, Bool.not(criteria), "criteria-change-unadmitted",
            Bool.pick(String, history, "ready", "history-required"))))))

def handoff(authority: Bool, current: Bool, released: Bool, uncertain: Bool, scope: Bool) -> String:
  Bool.pick(String, Bool.not(authority), "authority-denied",
    Bool.pick(String, Bool.not(current), "stale-basis",
      Bool.pick(String, Bool.or(uncertain, Bool.not(released)), "custody-held",
        Bool.pick(String, scope, "ready", "scope-unresolved"))))

# Review and eligibility are not the native effect. Every effect still uses
# current preservation, source/reader, security and recovery admission.
def admission(candidate: Bool, authority: Bool, current: Bool, preservation: Bool, readers: Bool, capacity: Bool) -> String:
  Bool.pick(String, Bool.not(candidate), "not-selected",
    Bool.pick(String, Bool.not(authority), "authority-denied",
      Bool.pick(String, Bool.not(current), "stale-basis",
        Bool.pick(String, Bool.not(preservation), "preservation-held",
          Bool.pick(String, readers, "reader-held", Bool.pick(String, capacity, "native-candidate", "resource-held"))))))
