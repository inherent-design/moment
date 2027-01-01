import proof.Composition

set_option autoImplicit false

namespace Moment.Managed

def enrollment (kind : String) (authenticated policy off capability budget : Bool) : String :=
  if off then "off-explicit" else if !(kind == "work" || kind == "helper") then "excluded-kind"
  else if !authenticated then "awaiting-host" else if !policy then "policy-required"
  else if !capability then "capability-unavailable" else if budget then "enabled" else "resource-held"

def attachment (exact shared : Nat) (origin current : Bool) : String :=
  if !current then "stale-checkout" else if exact > 1 then "ambiguous-project"
  else if exact == 1 then "matched-location" else if shared > 1 then "ambiguous-project"
  else if shared == 1 then "matched-worktree" else if origin then "origin-hint" else "unbound"

def participation (authority scope current conflict : Bool) : String :=
  if !authority then "authority-denied" else if !scope then "scope-unresolved"
  else if !current then "stale-basis" else if conflict then "resource-conflict" else "ready"

def head (authority current evidence history : Bool) : String :=
  if !authority then "authority-denied" else if !current then "stale-basis"
  else if !evidence then "evidence-required" else if history then "ready" else "history-required"

def review (event : String) (terminal condition budget : Bool) : String :=
  if !(["run-sealed","successor-accepted","reference-released","review-due","pressure"].contains event) then "irrelevant-event"
  else if !terminal then "active-run" else if !condition then "condition-pending"
  else if budget then "review-queued" else "resource-held"

def profileCondition (name state secondary : String) (count : Nat) : Bool :=
  if name == "native-command" then state == "none"
  else if name == "gradle-java" then state == "build-only" && count > 0
  else if name == "native-review" then state == "reviewed" && count > 0
  else if name == "node-web" then ["test","private-preview"].contains state && ["none","closed"].contains secondary
  else if name == "edge-deployment" then state == "not-started" || (state == "verified" && count > 0)
  else if name == "cargo-package" then state == "settled" && count > 0
  else if name == "formal-model" then state == "proved" || (state == "counterexample" && count > 0)
  else false

def profile (name state secondary : String) (count : Nat) (role : String) (required : Bool) : String :=
  if !(["environment","staging","intermediate"].contains role) then "role-held"
  else if required then "dependency-held"
  else if profileCondition name state secondary count then "declaration-current" else "profile-condition-held"

def edge (use : String) : String :=
  if ["original","support","runtime","pin","recovery","current","witness"].contains use then "required"
  else if ["mention","historical"].contains use then "historical" else "unknown"

def collectible (complete saved undo plan active recovery : Bool) : Bool :=
  complete && !(saved || undo || plan || active || recovery)

def finalization (matched terminal known success : Bool) : String :=
  if matched && terminal && known then if success then "complete" else "known-failure" else "unknown"

def reopen (terminal authority current evidence criteria history : Bool) : String :=
  if !terminal then "not-terminal" else if !authority then "authority-denied"
  else if !current then "stale-basis" else if !evidence then "evidence-required"
  else if !criteria then "criteria-change-unadmitted" else if history then "ready" else "history-required"

def handoff (authority current released uncertain scope : Bool) : String :=
  if !authority then "authority-denied" else if !current then "stale-basis"
  else if uncertain || !released then "custody-held" else if scope then "ready" else "scope-unresolved"

def admission (candidate authority current preservation readers capacity : Bool) : String :=
  if !candidate then "not-selected" else if !authority then "authority-denied"
  else if !current then "stale-basis" else if !preservation then "preservation-held"
  else if readers then "reader-held" else if capacity then "native-candidate" else "resource-held"

theorem explicit_off_wins (kind : String) (a p c b : Bool) : enrollment kind a p true c b = "off-explicit" := rfl
theorem internal_is_not_recursively_enrolled (a p c b : Bool) : enrollment "internal" a p false c b = "excluded-kind" := rfl
theorem new_managed_work_is_useful : enrollment "work" true true false true true = "enabled" := rfl
theorem untrusted_session_waits (p c b : Bool) : enrollment "work" false p false c b = "awaiting-host" := rfl
theorem origin_is_only_a_hint : attachment 0 0 true true = "origin-hint" := rfl
theorem conflict_cannot_claim : participation true true true true = "resource-conflict" := rfl
theorem scope_is_not_authority (s c x : Bool) : participation false s c x = "authority-denied" := rfl
theorem stale_head_cannot_publish (e h : Bool) : head true false e h = "stale-basis" := rfl
theorem head_needs_history : head true true true false = "history-required" := rfl
theorem turn_completion_is_not_producer_review (t c b : Bool) : review "turn-completed" t c b = "irrelevant-event" := rfl
theorem context_compaction_is_not_review (t c b : Bool) : review "context-compacted" t c b = "irrelevant-event" := rfl
theorem real_sealed_review_is_useful : review "run-sealed" true true true = "review-queued" := rfl
theorem source_role_is_not_transient (name state secondary : String) (n : Nat) (required : Bool) : profile name state secondary n "source" required = "role-held" := rfl
theorem client_is_not_build_terminal : profile "gradle-java" "client" "" 1 "staging" false = "profile-condition-held" := rfl
theorem provider_acceptance_is_not_verification : profile "edge-deployment" "accepted" "" 1 "staging" false = "profile-condition-held" := rfl
theorem known_command_declaration_is_useful : profile "native-command" "none" "" 0 "staging" false = "declaration-current" := rfl
theorem mention_does_not_hold_raw : edge "mention" = "historical" := rfl
theorem original_support_is_a_root : edge "original" = "required" := rfl
theorem unknown_edge_is_explicit : edge "unrecognized" = "unknown" := rfl
theorem incomplete_roots_cannot_collect (s u p a r : Bool) : collectible false s u p a r = false := rfl
theorem plan_is_a_retained_root (c s u a r : Bool) : collectible c s u true a r = false := by simp [collectible]
theorem recovery_is_a_retained_root (c s u p a : Bool) : collectible c s u p a true = false := by simp [collectible]
theorem settled_unneeded_artifact_can_be_nominated : collectible true false false false false false = true := rfl
theorem cancellation_is_not_receipt (m k s : Bool) : finalization m false k s = "unknown" := by cases m <;> rfl
theorem missing_ack_is_unknown (m t s : Bool) : finalization m t false s = "unknown" := by cases m <;> cases t <;> rfl
theorem original_success_is_useful : finalization true true true true = "complete" := rfl
theorem changed_criteria_need_admission (h : Bool) : reopen true true true true false h = "criteria-change-unadmitted" := rfl
theorem authorized_reopen_is_useful : reopen true true true true true true = "ready" := rfl
theorem uncertain_handoff_keeps_custody (r s : Bool) : handoff true true r true s = "custody-held" := by cases r <;> rfl
theorem released_handoff_is_useful : handoff true true true false true = "ready" := rfl
theorem pressure_cannot_waive_preservation (r b : Bool) : admission true true true false r b = "preservation-held" := rfl
theorem reader_blocks_native_candidate (b : Bool) : admission true true true true true b = "reader-held" := rfl
theorem fully_admitted_candidate_is_useful : admission true true true true false true = "native-candidate" := rfl

structure Version where
  key : String
  revision : String
  deriving DecidableEq, Repr

def fresh (required actual : List Version) : Bool :=
  required.all fun item => actual.any (fun row => row.key == item.key) &&
    actual.all (fun row => row.key != item.key || row.revision == item.revision)

theorem joined_dependencies_are_both_required (a b actual : List Version) :
    fresh (a ++ b) actual = (fresh a actual && fresh b actual) := by simp [fresh, List.all_append]
theorem missing_version_refuses (k r : String) : fresh [⟨k,r⟩] [] = false := rfl

/-- Independent truth conditions. The native port supplies the observations. -/
def matrixComplete (active qualified joined accepted ready : Bool) : Bool :=
  decide (active = true ∧ qualified = true ∧ joined = true ∧ accepted = true ∧ ready = true)

def matrixRevisit (changed hard : Bool) : Bool := decide (changed = true ∨ hard = true)

def supportContested (asserted withdrawn : Bool) (recorded latest : Nat) : Bool :=
  decide (withdrawn = true ∧ (recorded < latest ∨ asserted = false))

theorem support_contested_iff (a w : Bool) (r l : Nat) :
    supportContested a w r l = true ↔ w = true ∧ ¬(a = true ∧ l ≤ r) := by
  cases a <;> cases w <;> simp [supportContested]

/-- Projection completeness and current authorization are port obligations. -/
def selectionCurrent (target actor context decision checkout : Bool) : Bool :=
  decide (target = true ∧ actor = true ∧ context = true ∧ decision = true ∧ checkout = true)

/-- Current authorization and the completeness of the projected facts remain port obligations. -/
def noticeAction (available ordered known same withdrawn : Bool) : String :=
  if !available then "unavailable"
  else if !ordered then "refresh"
  else if !known then "unknown"
  else if same then "quiet"
  else if withdrawn then "withdrawn"
  else "changed"

def challengeResult (declared extra different covered agrees : Bool) : String :=
  if !declared || extra || different then "propose"
  else if !covered then "unresolved"
  else if !agrees then "propose"
  else "quiet"

theorem notice_quiet_iff (a o k s w : Bool) :
    noticeAction a o k s w = "quiet" ↔
      a = true ∧ o = true ∧ k = true ∧ s = true := by
  cases a <;> cases o <;> cases k <;> cases s <;> cases w <;> decide

theorem challenge_quiet_iff (d x m c a : Bool) :
    challengeResult d x m c a = "quiet" ↔
      d = true ∧ x = false ∧ m = false ∧ c = true ∧ a = true := by
  cases d <;> cases x <;> cases m <;> cases c <;> cases a <;> decide

def observationUse (trusted covered inputs recipe criterion : Bool) : String :=
  if !trusted then "disputed"
  else if !covered then "unknown"
  else if !inputs || !recipe then "recheck"
  else if !criterion then "reconsider"
  else "matches"

def exerciseReady (implemented bound covered distinct reviewed : Bool) : Bool :=
  ![implemented, bound, covered, distinct, reviewed].contains false

def runtimeReport (started supported build receiver active : Bool) : String :=
  if !started || !supported || !build || !receiver then "unknown"
  else if active then "active" else "inactive"

theorem selection_current_iff (t a c d x : Bool) :
    selectionCurrent t a c d x = true ↔
      t = true ∧ a = true ∧ c = true ∧ d = true ∧ x = true := by
  simp [selectionCurrent]

theorem observation_match_iff (t c i r k : Bool) :
    observationUse t c i r k = "matches" ↔
      t = true ∧ c = true ∧ i = true ∧ r = true ∧ k = true := by
  cases t <;> cases c <;> cases i <;> cases r <;> cases k <;> decide

theorem new_criterion_keeps_measurement :
    observationUse true true true true false = "reconsider" := rfl

/-- Adding an observation outside the declared input keys cannot change this join. -/
theorem separate_key_preserves (required actual : List Version) (extra : Version)
    (outside : ∀ v ∈ required, extra.key ≠ v.key) :
    fresh required (extra :: actual) = fresh required actual := by
  induction required with
  | nil => rfl
  | cons head tail ih =>
    have ne := outside head (by simp)
    have step := ih (fun v h => outside v (by simp [h]))
    change (_ && fresh tail (extra :: actual)) = (_ && fresh tail actual)
    rw [step]
    have diff : (extra.key == head.key) = false := beq_eq_false_iff_ne.mpr ne
    have distinct : (extra.key != head.key) = true := bne_iff_ne.mpr ne
    simp [diff, distinct]

theorem exercise_ready_iff (i b c d r : Bool) :
    exerciseReady i b c d r = true ↔
      i = true ∧ b = true ∧ c = true ∧ d = true ∧ r = true := by
  cases i <;> cases b <;> cases c <;> cases d <;> cases r <;> decide

theorem runtime_needs_receiver (s a b active : Bool) :
    runtimeReport s a b false active = "unknown" := by
  cases s <;> cases a <;> cases b <;> rfl

def briefAction (member aligned covered settled unique : Bool) : Bool :=
  ![member, aligned, covered, settled, unique].contains false

theorem completion_iff (a q j x r : Bool) :
    matrixComplete a q j x r = true ↔ a = true ∧ q = true ∧ j = true ∧ x = true ∧ r = true := by
  simp [matrixComplete]

theorem revisit_iff (c h : Bool) : matrixRevisit c h = true ↔ c = true ∨ h = true := by
  simp [matrixRevisit]

theorem brief_action_iff (m a c s u : Bool) :
    briefAction m a c s u = true ↔ m = true ∧ a = true ∧ c = true ∧ s = true ∧ u = true := by
  cases m <;> cases a <;> cases c <;> cases s <;> cases u <;> decide

/-- The guard expires on writer events. Decline it if a clock can
    invalidate the observed admission without any such event. -/
def guardBasis (latest context policy grants clockFree : Bool) : Bool :=
  latest && context && policy && grants && clockFree

theorem guard_basis (a b c d e : Bool) :
    guardBasis a b c d e = true ↔
    a = true ∧ b = true ∧ c = true ∧ d = true ∧ e = true := by
  cases a <;> cases b <;> cases c <;> cases d <;> cases e <;> decide

/-- A visible decision is not evidence of inheritance. The native port supplies
    identity, live demand, source observations, and the final local guard. -/
def associationView (wanted scope current guarded history : Bool) : String :=
  if !wanted then "closed"
  else if !scope then "unavailable"
  else if !(current && guarded) then "refresh"
  else if !history then "selection-only"
  else "associated"

theorem association_disclosure (w s c g h : Bool) :
    (associationView w s c g h = "associated" ∨ associationView w s c g h = "selection-only") ↔
    w = true ∧ s = true ∧ c = true ∧ g = true := by
  cases w <;> cases s <;> cases c <;> cases g <;> cases h <;> decide

theorem association_history (w s c g : Bool) :
    associationView w s c g false ≠ "associated" := by
  cases w <;> cases s <;> cases c <;> cases g <;> decide

/-- At most one independently verified route can win at a given precedence. -/
theorem attachment_worktree (e s : Nat) (o c : Bool) :
    attachment e s o c = "matched-worktree" → e = 0 ∧ s = 1 ∧ c = true := by
  intro h
  unfold attachment at h
  repeat' first | split at h | contradiction
  all_goals simp_all <;> omega

def workspaceLink (op listed selected member multiple : Bool) : String :=
  if !op then "restricted" else if !listed then "unassigned"
  else if !selected then "linked" else if !member then "related"
  else if multiple then "shared" else "direct"

theorem workspace_membership (o l s m n : Bool) :
    (workspaceLink o l s m n = "direct" ∨ workspaceLink o l s m n = "shared") ↔
    o = true ∧ l = true ∧ s = true ∧ m = true := by
  cases o <;> cases l <;> cases s <;> cases m <;> cases n <;> decide

theorem workspace_restricted (l s m n : Bool) :
    workspaceLink false l s m n = "restricted" := by rfl

section Closure

variable {n : Nat} {gates : Fin n → Prop} {needs : Fin n → Fin n → Prop}

/-- A finite derivation must bottom out, even for a cyclic graph. -/
inductive Supported (gates : Fin n → Prop) (needs : Fin n → Fin n → Prop) : Fin n → Prop
  | intro {i} : gates i → (∀ j, needs i j → Supported gates needs j) → Supported gates needs i

/-- Each newly admitted row extends the earlier set in any scan order. -/
inductive Admissions (gates : Fin n → Prop) (needs : Fin n → Fin n → Prop) : List (Fin n) → Prop
  | start : Admissions gates needs []
  | add {i seen} : Admissions gates needs seen → i ∉ seen → gates i →
      (∀ j, needs i j → j ∈ seen) → Admissions gates needs (i :: seen)

theorem admissions_sound {seen : List (Fin n)} (run : Admissions gates needs seen) :
    ∀ i ∈ seen, Supported gates needs i := by
  induction run with
  | start => simp
  | add _ _ localGates prior ih =>
    intro i hi
    rcases List.mem_cons.mp hi with rfl | old
    · exact .intro localGates (fun j edge => ih j (prior j edge))
    · exact ih i old

theorem stabilized_iff {seen : List (Fin n)} (run : Admissions gates needs seen)
    (stable : ∀ i, gates i → (∀ j, needs i j → j ∈ seen) → i ∈ seen) (i : Fin n) :
    i ∈ seen ↔ Supported gates needs i := by
  refine ⟨admissions_sound run i, ?_⟩
  intro h
  induction h with
  | intro localGates _ ih => exact stable _ localGates ih

/-- Every growing pass adds at least one distinct row. Count the additions. -/
theorem admissions_bounded {seen : List (Fin n)} (run : Admissions gates needs seen) :
    seen.length ≤ n := by
  suffices h : ∀ pool : List (Fin n), (∀ i ∈ seen, i ∈ pool) → seen.length ≤ pool.length by
    simpa using h (List.finRange n) (fun i _ => List.mem_finRange i)
  induction run with
  | start => simp
  | @add i seen _ fresh _ _ ih =>
    intro pool included
    have found := included i (by simp)
    have smaller := ih (pool.erase i) (by
      intro j hj
      have diff : j ≠ i := by intro eq; subst j; exact fresh hj
      exact (List.mem_erase_of_ne diff).mpr (included j (List.mem_cons_of_mem _ hj)))
    have nonempty := List.length_pos_of_mem found
    rw [List.length_erase_of_mem found] at smaller
    rw [List.length_cons]
    omega

end Closure

def versionSets : List (List Version) := [[],[⟨"a","1"⟩],[⟨"a","2"⟩],[⟨"b","1"⟩],
  [⟨"a","1"⟩,⟨"b","1"⟩],[⟨"a","1"⟩,⟨"a","2"⟩]]

def flag (mask index : Nat) : Bool := mask.testBit index

def modelCases : IO Unit := do
  let scenarios : List (String × String × String × Nat) := [
    ("native-command","none","",0),("native-command","unknown","",0),
    ("gradle-java","build-only","",0),("gradle-java","build-only","",1),("gradle-java","client","",1),("gradle-java","server","",1),("gradle-java","unknown","",1),
    ("native-review","pending","",0),("native-review","reviewed","",0),("native-review","reviewed","",1),
    ("node-web","test","none",0),("node-web","private-preview","closed",0),("node-web","issued","closed",0),("node-web","unknown","none",0),("node-web","test","unknown",0),
    ("edge-deployment","not-started","",0),("edge-deployment","accepted","",1),("edge-deployment","deployed","",1),("edge-deployment","verified","",0),("edge-deployment","verified","",1),("edge-deployment","unknown","",1),
    ("cargo-package","settled","",0),("cargo-package","settled","",1),("cargo-package","unknown","",1),
    ("formal-model","proved","",0),("formal-model","counterexample","",0),("formal-model","counterexample","",1),("formal-model","inconclusive","",1),("unknown","none","",0)]
  for (name,state,secondary,n) in scenarios do
    for role in ["environment","staging","intermediate","source","world","witness","unknown"] do
      for required in [false,true] do
        IO.println s!"case|managedProfile|{name}|{state}|{secondary}|{n}|{role}|{required}|{profile name state secondary n role required}"
  for (required,ri) in versionSets.zipIdx do
    for (actual,ai) in versionSets.zipIdx do
      IO.println s!"case|compositionFresh|{ri}|{ai}|{fresh required actual}"
  for kind in ["work","helper","internal","test","private","unknown"] do
    for m in List.range 32 do
      IO.println s!"case|managedEnrollment|{kind}|{m}|{enrollment kind (flag m 0) (flag m 1) (flag m 2) (flag m 3) (flag m 4)}"
  for e in [0,1,2] do
    for s in [0,1,2] do
      for m in List.range 4 do
        IO.println s!"case|managedAttachment|{e}|{s}|{m}|{attachment e s (flag m 0) (flag m 1)}"
  for m in List.range 16 do
    IO.println s!"case|managedParticipation|{m}|{participation (flag m 0) (flag m 1) (flag m 2) (flag m 3)}"
    IO.println s!"case|managedHead|{m}|{head (flag m 0) (flag m 1) (flag m 2) (flag m 3)}"
    IO.println s!"case|managedFinalization|{m}|{finalization (flag m 0) (flag m 1) (flag m 2) (flag m 3)}"
  for event in ["run-sealed","successor-accepted","reference-released","review-due","pressure","turn-completed","context-compacted"] do
    for m in List.range 8 do
      IO.println s!"case|managedReview|{event}|{m}|{review event (flag m 0) (flag m 1) (flag m 2)}"
  for use in ["original","support","runtime","pin","recovery","current","witness","mention","historical","unrecognized"] do
    IO.println s!"case|managedEdge|{use}|{edge use}"
  for m in List.range 64 do
    IO.println s!"case|managedCollectible|{m}|{collectible (flag m 0) (flag m 1) (flag m 2) (flag m 3) (flag m 4) (flag m 5)}"
    IO.println s!"case|managedReopen|{m}|{reopen (flag m 0) (flag m 1) (flag m 2) (flag m 3) (flag m 4) (flag m 5)}"
    IO.println s!"case|managedAdmission|{m}|{admission (flag m 0) (flag m 1) (flag m 2) (flag m 3) (flag m 4) (flag m 5)}"
  for m in List.range 4 do
    for recorded in [1, 4294967296, 9007199254740991] do
      for latest in [0, 1, 2, 4294967295, 4294967296, 9007199254740991] do
        IO.println s!"case|supportContested|{m}|{recorded}|{latest}|{supportContested (flag m 0) (flag m 1) recorded latest}"
    IO.println s!"case|matrixRevisit|{m}|{matrixRevisit (flag m 0) (flag m 1)}"
  for m in List.range 32 do
    IO.println s!"case|noticeAction|{m}|{noticeAction (flag m 0) (flag m 1) (flag m 2) (flag m 3) (flag m 4)}"
    IO.println s!"case|challengeResult|{m}|{challengeResult (flag m 0) (flag m 1) (flag m 2) (flag m 3) (flag m 4)}"
    IO.println s!"case|selectionCurrent|{m}|{selectionCurrent (flag m 0) (flag m 1) (flag m 2) (flag m 3) (flag m 4)}"
    IO.println s!"case|observationUse|{m}|{observationUse (flag m 0) (flag m 1) (flag m 2) (flag m 3) (flag m 4)}"
    IO.println s!"case|exerciseReady|{m}|{exerciseReady (flag m 0) (flag m 1) (flag m 2) (flag m 3) (flag m 4)}"
    IO.println s!"case|runtimeReport|{m}|{runtimeReport (flag m 0) (flag m 1) (flag m 2) (flag m 3) (flag m 4)}"
    IO.println s!"case|matrixComplete|{m}|{matrixComplete (flag m 0) (flag m 1) (flag m 2) (flag m 3) (flag m 4)}"
    IO.println s!"case|guardBasis|{m}|{guardBasis (flag m 0) (flag m 1) (flag m 2) (flag m 3) (flag m 4)}"
    IO.println s!"case|workspaceLink|{m}|{workspaceLink (flag m 0) (flag m 1) (flag m 2) (flag m 3) (flag m 4)}"
    IO.println s!"case|associationView|{m}|{associationView (flag m 0) (flag m 1) (flag m 2) (flag m 3) (flag m 4)}"
    IO.println s!"case|briefAction|{m}|{briefAction (flag m 0) (flag m 1) (flag m 2) (flag m 3) (flag m 4)}"
    IO.println s!"case|managedHandoff|{m}|{handoff (flag m 0) (flag m 1) (flag m 2) (flag m 3) (flag m 4)}"

end Moment.Managed

#print axioms Moment.Managed.notice_quiet_iff
#print axioms Moment.Managed.challenge_quiet_iff
#print axioms Moment.Managed.selection_current_iff
#print axioms Moment.Managed.observation_match_iff
#print axioms Moment.Managed.new_criterion_keeps_measurement
#print axioms Moment.Managed.separate_key_preserves
#print axioms Moment.Managed.exercise_ready_iff
#print axioms Moment.Managed.runtime_needs_receiver
#print axioms Moment.Managed.explicit_off_wins
#print axioms Moment.Managed.internal_is_not_recursively_enrolled
#print axioms Moment.Managed.new_managed_work_is_useful
#print axioms Moment.Managed.untrusted_session_waits
#print axioms Moment.Managed.origin_is_only_a_hint
#print axioms Moment.Managed.conflict_cannot_claim
#print axioms Moment.Managed.scope_is_not_authority
#print axioms Moment.Managed.stale_head_cannot_publish
#print axioms Moment.Managed.head_needs_history
#print axioms Moment.Managed.turn_completion_is_not_producer_review
#print axioms Moment.Managed.context_compaction_is_not_review
#print axioms Moment.Managed.real_sealed_review_is_useful
#print axioms Moment.Managed.source_role_is_not_transient
#print axioms Moment.Managed.client_is_not_build_terminal
#print axioms Moment.Managed.provider_acceptance_is_not_verification
#print axioms Moment.Managed.known_command_declaration_is_useful
#print axioms Moment.Managed.mention_does_not_hold_raw
#print axioms Moment.Managed.original_support_is_a_root
#print axioms Moment.Managed.unknown_edge_is_explicit
#print axioms Moment.Managed.incomplete_roots_cannot_collect
#print axioms Moment.Managed.plan_is_a_retained_root
#print axioms Moment.Managed.recovery_is_a_retained_root
#print axioms Moment.Managed.settled_unneeded_artifact_can_be_nominated
#print axioms Moment.Managed.cancellation_is_not_receipt
#print axioms Moment.Managed.missing_ack_is_unknown
#print axioms Moment.Managed.original_success_is_useful
#print axioms Moment.Managed.changed_criteria_need_admission
#print axioms Moment.Managed.authorized_reopen_is_useful
#print axioms Moment.Managed.uncertain_handoff_keeps_custody
#print axioms Moment.Managed.released_handoff_is_useful
#print axioms Moment.Managed.pressure_cannot_waive_preservation
#print axioms Moment.Managed.reader_blocks_native_candidate
#print axioms Moment.Managed.fully_admitted_candidate_is_useful

#print axioms Moment.Managed.joined_dependencies_are_both_required
#print axioms Moment.Managed.missing_version_refuses
#print axioms Moment.Managed.completion_iff
#print axioms Moment.Managed.revisit_iff
#print axioms Moment.Managed.support_contested_iff
#print axioms Moment.Managed.brief_action_iff
#print axioms Moment.Managed.guard_basis
#print axioms Moment.Managed.association_disclosure
#print axioms Moment.Managed.association_history
#print axioms Moment.Managed.attachment_worktree
#print axioms Moment.Managed.workspace_membership
#print axioms Moment.Managed.workspace_restricted
#print axioms Moment.Managed.admissions_sound
#print axioms Moment.Managed.stabilized_iff
#print axioms Moment.Managed.admissions_bounded
