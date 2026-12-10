import Base
import ./accounting.bend as Budget
import ./collections.bend as Text

# Immutable membership identity, current admission and position are independent.
# A window never creates new membership or renews a budget by moving its cursor.
def cohort_window(snapshot: Bool, current: Bool, budget: Bool, +cursor: Budget.Count, +total: Budget.Count) -> String:
  Bool.pick(String, snapshot,
    Bool.pick(String, Budget.le(cursor, total),
      Bool.pick(String, Budget.equal(cursor, total), "membership-exhausted",
        Bool.pick(String, current, Bool.pick(String, budget, "ready", "yielded"), "needs-recovery")), "invalid-cursor"), "different-snapshot")

# Bounded additive increase and multiplicative backoff. Measurements belong to
# the port; this executed definition owns the adjustment and hard ceiling.
def cohort_tune(+current: U32, +ceiling: U32, slow: Bool, fast: Bool) -> U32:
  +bounded = Bool.pick(U32, U32.is_lt(ceiling, current), ceiling, current)
  +halved = U32.div(bounded, 2)
  Bool.pick(U32, slow, Bool.pick(U32, U32.is_zero(halved), 1, halved),
    Bool.pick(U32, Bool.and(fast, U32.is_lt(bounded, ceiling)), U32.add(bounded, 1), bounded))

# Assessment is read-only. Unchanged holds and exhausted budgets rest.
def assessment(enabled: Bool, changed: Bool, budget: Bool) -> Bool:
  Bool.and(enabled, Bool.and(changed, budget))

# Domain policy. Native path codecs supply normalized components; both native
# controller and physical adapter consume this one component projection.
def protected_parts() -> +List<String>:
  Con{"state", Con{"recipient-state", Con{"recovery", Con{"runtime", Con{"retention", Con{"storage-minimization", Con{"world", Con{"worlds", Con{"saves", Con{"backups", Con{"lods", Nil{}}}}}}}}}}}}

def protected_kind(kind: String) -> Bool:
  Text.contains(Con{"authored", Con{"world", Con{"state", Con{"recovery", Con{"private", Nil{}}}}}}, kind)

def protection(kind: String, pins: Budget.Count) -> Bool:
  Bool.or(protected_kind(kind), Bool.not(Budget.equal(pins, Budget.zero())))

# A creator declaration is not a loss permit. All observations are required.
def world_released(declared: Bool, evidence: Bool, released: Bool, loss: Bool, capacity: Bool) -> Bool:
  Bool.and(declared, Bool.and(evidence, Bool.and(released, Bool.and(loss, capacity))))

def lifecycle_protection(+kind: String, pins: Budget.Count, path: Bool, world: Bool) -> Bool:
  Bool.or(Bool.not(Budget.equal(pins, Budget.zero())), Bool.and(Bool.or(protected_kind(kind), path), Bool.not(Bool.and(String.eq(kind, "world"), world))))

def protected_path(parts: +List<String>) -> Bool:
  Bool.not(List.is_empty(&2, String, Text.intersection(parts, protected_parts())))

# A metadata container is not a recursive deletion request. Its excluded child
# remains protected without implicitly retaining every unrelated member.
def excluded(container: Bool, under: Bool, contains: Bool) -> Bool:
  Bool.or(under, Bool.and(Bool.not(container), contains))

def local_representation(kind: String) -> Bool:
  Text.contains(Con{"present", Con{"exact-shared", Nil{}}}, kind)

def protected_availability(kind: String, availability: String) -> Bool:
  Bool.or(Bool.not(protected_kind(kind)), String.eq(availability, "present"))

def observation(+kind: String, present: Bool, archive: Bool) -> String:
  Bool.pick(String, present, Bool.pick(String, Bool.or(String.eq(kind, "intentionally-retired"), String.eq(kind, "referenced")), "unexpectedly-present", "present-unverified"),
    Bool.pick(String, Bool.and(Bool.or(String.eq(kind, "packed"), String.eq(kind, "referenced")), archive), "materialization-required", "absent"))

type Payload is Data:
  CapturePayload{id: String, kind: String, availability: String, digest: String, bytes: Budget.Count, pins: Budget.Count, parts: +List<String>}

type Candidate is Data:
  CaptureCandidateReady{}
  CaptureCandidateProtected{}
  CaptureCandidateAbsent{}
  CaptureCandidateDifferent{}
  CaptureCandidateBudget{}

def protected_payload(+kind: String, pins: Budget.Count, parts: +List<String>, allowed: +List<String>) -> Bool:
  Bool.or(Bool.not(Text.contains(allowed, kind)), Bool.or(protection(kind, pins), protected_path(parts)))

def candidate(source: Payload, target: Payload, +allowed: +List<String>, used: Budget.Amount, maximum: Budget.Count) -> Candidate:
  CapturePayload{a, ak, av, ad, ab, ap, ax} = source
  CapturePayload{b, bk, bv, bd, +bb, bp, bx} = target
  Bool.pick(Candidate, Bool.or(String.eq(a, b), Bool.or(protected_payload(ak, ap, ax, allowed), protected_payload(bk, bp, bx, allowed))), CaptureCandidateProtected{},
    Bool.pick(Candidate, Bool.not(Bool.and(local_representation(av), local_representation(bv))), CaptureCandidateAbsent{},
      Bool.pick(Candidate, Bool.not(Bool.and(String.eq(ad, bd), Budget.equal(ab, bb))), CaptureCandidateDifferent{},
        Bool.pick(Candidate, Budget.fits(Budget.accumulate(used, bb), maximum), CaptureCandidateReady{}, CaptureCandidateBudget{}))))

type ObservedFile is Data:
  CaptureFile{digest: String, bytes: Budget.Count, mode: U32, uid: Budget.Count, gid: Budget.Count, flags: U32, attrs: String}

type ObservedPair is Data:
  CapturePairReady{}
  CapturePairBytes{}
  CapturePairMetadata{}
  CapturePairExecutable{}

def observed_pair(source: Payload, target: Payload, a: ObservedFile, b: ObservedFile) -> ObservedPair:
  CapturePayload{_, _, _, sd, sb, _, _} = source
  CapturePayload{_, _, _, td, tb, _, _} = target
  CaptureFile{ad, ab, +am, au, ag, af, ax} = a
  CaptureFile{bd, bb, +bm, bu, bg, bf, bx} = b
  Bool.pick(ObservedPair, Bool.not(Bool.and(String.eq(sd, ad), Bool.and(String.eq(td, bd), Bool.and(Budget.equal(sb, ab), Budget.equal(tb, bb))))), CapturePairBytes{},
    Bool.pick(ObservedPair, Bool.not(Bool.and(U32.is_eq(am, bm), Bool.and(Budget.equal(au, bu), Bool.and(Budget.equal(ag, bg), Bool.and(U32.is_eq(af, bf), String.eq(ax, bx)))))), CapturePairMetadata{},
      Bool.pick(ObservedPair, U32.is_zero(U32.and(U32.or(am, bm), 73)), CapturePairReady{}, CapturePairExecutable{})))

def distinct_fold(values: +List<String>, +seen: +List<String>, accepted: Bool) -> Bool:
  match values:
    case Nil{}:
      accepted
    case Con{+head, tail}:
      distinct_fold(tail, Con{head, seen}, Bool.and(accepted, Bool.not(Text.contains(seen, head))))

def targets(+count: Budget.Count, maximum: Budget.Count, ids: +List<String>) -> Bool:
  Bool.and(Bool.not(Budget.equal(count, Budget.zero())), Bool.and(Budget.le(count, maximum), distinct_fold(ids, Nil{}, True{})))

def survivors(sources: +List<String>, targets: +List<String>) -> Bool:
  List.is_empty(&2, String, Text.intersection(sources, targets))

def capacity(count: Budget.Count, maximum_count: Budget.Count, bytes: Budget.Amount, maximum_bytes: Budget.Count) -> Bool:
  Bool.and(Budget.le(count, maximum_count), Budget.fits(bytes, maximum_bytes))

# Full system identity and scope sort precede grouping. Native grouping is an
# index over this structured key, never another project/context policy.
type Group is Data:
  CaptureRunGroup{system: String, project: Bool, scope: String, tree_present: Bool, tree: String, category: String}

def group(system: String, context: String, +project_present: Bool, project: String, tree_present: Bool, tree: String, category: String) -> Group:
  CaptureRunGroup{system, project_present, Bool.pick(String, project_present, project, context), tree_present, tree, category}

def run_compare(+a: Budget.Count, ai: String, +b: Budget.Count, bi: String) -> Cmp:
  Bool.pick(Cmp, Budget.equal(a, b), String.order(ai, bi), Bool.pick(Cmp, Budget.le(a, b), GT{}, LT{}))

def id_compare(a: String, b: String) -> Cmp:
  String.order(a, b)

type Inputs is Data:
  CaptureInputsReady{}
  CaptureInputsDuplicate{}
  CaptureInputsUnknown{}

def inputs(count: Budget.Count, unique: Budget.Count, states: +List<String>) -> Inputs:
  Bool.pick(Inputs, Budget.equal(count, unique),
    Bool.pick(Inputs, Text.subset(states, Con{"active", Con{"completed", Con{"cancelled", Nil{}}}}), CaptureInputsReady{}, CaptureInputsUnknown{}), CaptureInputsDuplicate{})

type Run is Data:
  CaptureRun{id: String, state: String, current: Bool, pins: Budget.Count}

def active(state: String, current: Bool) -> Bool:
  Bool.or(current, String.eq(state, "active"))

# Releasing a terminal child does not complete its parent or release other work.
# Unknown run states remain active even when the operator proposes a release.
def work_active(state: String, current: Bool, parent_terminal: Bool, released: Bool, retained: Bool) -> Bool:
  Bool.or(retained, Bool.or(current, Bool.or(Bool.not(Text.contains(Con{"completed", Con{"cancelled", Nil{}}}, state)), Bool.and(Bool.not(parent_terminal), Bool.not(released)))))

def active_fold(runs: +List<Run>, found: Bool) -> Bool:
  match runs:
    case Nil{}:
      found
    case Con{CaptureRun{_, state, current, _}, tail}:
      active_fold(tail, Bool.or(found, active(state, current)))

def group_fold(runs: +List<Run>, +has_active: Bool, +seen: U32, +selected: +List<String>) -> +List<String>:
  match runs:
    case Nil{}:
      List.reverse(&2, String, selected)
    case Con{CaptureRun{id, +state, current, pins}, tail}:
      +completed = String.eq(state, "completed")
      +room = U32.is_lt(seen, 2)
      +keep = Bool.or(Bool.not(Budget.equal(pins, Budget.zero())), Bool.pick(Bool, has_active, active(state, current), Bool.and(completed, room)))
      group_fold(tail, has_active, Bool.pick(U32, Bool.and(completed, room), U32.add(seen, 1), seen), Bool.pick(+List<String>, keep, Con{id, selected}, selected))

def select_group(+runs: +List<Run>) -> +List<String>:
  group_fold(runs, active_fold(runs, False{}), 0, Nil{})

# The core requests each dependency observation and admits each identity once.
# The caller supplies a complete immutable finite frontier and its exact size.
type DependencyState is Data:
  CaptureDepsWalking{todo: +List<String>, selected: +List<String>, fuel: Budget.Count}
  CaptureDepsMissingState{id: String}
  CaptureDepsExhaustedState{}

type DependencyDemand is Data:
  CaptureDepsReady{ids: +List<String>}
  CaptureDepsRequest{id: String, tail: +List<String>, selected: +List<String>, fuel: Budget.Count}
  CaptureDepsFailure{reason: String, id: String}

def dependency_start(+ids: +List<String>, size: Budget.Count) -> DependencyState:
  CaptureDepsWalking{ids, ids, size}

def dependency_walk(todo: +List<String>, selected: +List<String>, +fuel: Budget.Count) -> DependencyDemand:
  match todo:
    case Nil{}:
      CaptureDepsReady{selected}
    case Con{+head, tail}:
      Bool.pick(DependencyDemand, Budget.equal(fuel, Budget.zero()), CaptureDepsFailure{"exhausted", head}, CaptureDepsRequest{head, tail, selected, fuel})

def dependency_demand(state: DependencyState) -> DependencyDemand:
  match state:
    case CaptureDepsWalking{todo, selected, fuel}:
      dependency_walk(todo, selected, fuel)
    case CaptureDepsMissingState{id}:
      CaptureDepsFailure{"missing", id}
    case CaptureDepsExhaustedState{}:
      CaptureDepsFailure{"exhausted", ""}

def dependency_join(added: +List<String>, tail: +List<String>, selected: +List<String>, fuel: Budget.Count) -> DependencyState:
  match added:
    case Nil{}:
      CaptureDepsWalking{tail, selected, fuel}
    case Con{head, rest}:
      +values: +List<String> = Con{head, rest}
      CaptureDepsWalking{List.append(&2, String, tail, values), List.append(&2, String, selected, values), fuel}

def dependency_advance(tail: +List<String>, +selected: +List<String>, dependencies: +List<String>, remaining: Budget.Amount) -> DependencyState:
  match remaining:
    case Budget.BudgetOverflow{}:
      CaptureDepsExhaustedState{}
    case Budget.BudgetFinite{fuel}:
      +unique = Text.union(Nil{}, dependencies)
      +added = List.reverse(&2, String, Text.unseen_fold(unique, selected, Nil{}))
      dependency_join(added, tail, selected, fuel)

def dependency_observe(request: DependencyDemand, present: Bool, dependencies: +List<String>) -> DependencyState:
  match request:
    case CaptureDepsRequest{+id, tail, selected, fuel}:
      Bool.pick(DependencyState, present, dependency_advance(tail, selected, dependencies, Budget.subtract(fuel, Budget.one())), CaptureDepsMissingState{id})
    case CaptureDepsReady{ids}:
      CaptureDepsWalking{Nil{}, ids, Budget.zero()}
    case CaptureDepsFailure{reason, id}:
      CaptureDepsMissingState{id}

type Generation is Data:
  CaptureGenerationReady{}
  CaptureGenerationStale{}
  CaptureGenerationExhausted{}

def generation_finish(next: Budget.Amount, generation: Budget.Count, previous_present: Bool, previous: String, head_present: Bool, head_digest: String) -> Generation:
  match next:
    case Budget.BudgetOverflow{}:
      CaptureGenerationExhausted{}
    case Budget.BudgetFinite{count}:
      Bool.pick(Generation, Bool.and(Budget.equal(count, generation), Bool.and(Bool.not(Bool.xor(previous_present, head_present)), String.eq(previous, head_digest))), CaptureGenerationReady{}, CaptureGenerationStale{})

def generation(generation: Budget.Count, previous_present: Bool, previous: String, head_present: Bool, head: Budget.Count, head_digest: String) -> Generation:
  generation_finish(Budget.add(head, Budget.one()), generation, previous_present, previous, head_present, head_digest)

def pointer(current: String, before: String, digest: String, published: String) -> Bool:
  Bool.or(String.eq(current, before), String.eq(digest, published))

type Receipt is Data:
  CaptureReceiptReplay{}
  CaptureReceiptUnknown{}
  CaptureReceiptRefused{}
  CaptureReceiptUnsupported{}
  CaptureReceiptConflict{}

def receipt(+state: String, completed: Budget.Count, files: Budget.Count, +expected: Budget.Count) -> Receipt:
  Bool.pick(Receipt, String.eq(state, "complete"), Bool.pick(Receipt, Bool.and(Budget.equal(completed, expected), Budget.equal(files, expected)), CaptureReceiptReplay{}, CaptureReceiptConflict{}),
    Bool.pick(Receipt, String.eq(state, "incomplete"), CaptureReceiptUnknown{}, Bool.pick(Receipt, String.eq(state, "refused"), CaptureReceiptRefused{}, CaptureReceiptUnsupported{})))


def manifest_header(+generation: Budget.Count, previous: Bool) -> Bool:
  Bool.and(Budget.le(Budget.one(), generation), Bool.not(Bool.xor(previous, Bool.not(Budget.equal(generation, Budget.one())))))

def declaration(+availability: String, restoration: Budget.Count, +evidence: Budget.Count, disposition: Budget.Count, +same_path: Bool) -> Bool:
  Bool.pick(Bool, String.eq(availability, "packed"), Bool.and(Bool.not(Budget.equal(restoration, Budget.zero())), Bool.and(Bool.not(Budget.equal(evidence, Budget.zero())), Bool.not(same_path))),
    Bool.pick(Bool, String.eq(availability, "intentionally-retired"), Bool.not(Budget.equal(disposition, Budget.zero())),
      Bool.pick(Bool, String.eq(availability, "referenced"), Bool.and(Bool.not(Budget.equal(evidence, Budget.zero())), Bool.not(same_path)), True{})))


def custody(enabled: Bool, confirmed: Bool, owner_alive: Bool, participants: Budget.Count, unknown_writers: Budget.Count) -> Bool:
  Bool.and(enabled, Bool.and(confirmed, Bool.and(owner_alive, Bool.and(Bool.not(Budget.equal(participants, Budget.zero())), Budget.equal(unknown_writers, Budget.zero())))))

# Relevant authority changes retain an epoch even when a policy is reactivated.
# Unrelated graph/incident writes do not acquire authority by changing revision.
def authority_change(method: String) -> Bool:
  Text.contains(Con{"policy.activate", Con{"grant.issue", Con{"grant.revoke", Con{"context.close", Con{"context.limits", Nil{}}}}}}, method)

def admission(scoped: Bool, revision: Bool, authority: Bool, incident: Bool, support: Bool, principal: Bool, open: Bool) -> Bool:
  Bool.and(open, Bool.pick(Bool, scoped, Bool.and(authority, Bool.and(incident, Bool.and(support, principal))), revision))


def lock_reclaim(actual_operation: String, +expected_operation: String, actual_scope: String, expected_scope: String, retired: Bool) -> Bool:
  Bool.and(retired, Bool.and(Bool.not(String.eq(expected_operation, "")), Bool.and(String.eq(actual_operation, expected_operation), String.eq(actual_scope, expected_scope))))


def sum_fold(values: +List<Budget.Count>, total: Budget.Amount) -> Budget.Amount:
  match values:
    case Nil{}:
      total
    case Con{head, tail}:
      sum_fold(tail, Budget.accumulate(total, head))

def sum(values: +List<Budget.Count>) -> Budget.Amount:
  sum_fold(values, Budget.BudgetFinite{Budget.zero()})

# Eligibility for a representation reduction, not authority for an effect.
# Original support and active/protected bytes remain before all loss decisions.
def support_required(mode: String, evidence: Bool, limitations: Bool) -> Bool:
  Bool.or(Bool.not(String.eq(mode, "historical")), Bool.not(Bool.and(evidence, limitations)))

def required_root(protected: Bool, guarantee: String, support: Bool) -> Bool:
  Bool.or(protected, Bool.or(support, Bool.not(Text.contains(Con{"exact", Con{"rebuild", Con{"meaning", Nil{}}}}, guarantee))))

type Retention is Data:
  CaptureRetentionKeepProtected{}
  CaptureRetentionKeepActive{}
  CaptureRetentionKeepOriginal{}
  CaptureRetentionDeferUnsupported{}
  CaptureRetentionDeferPolicy{}
  CaptureRetentionDeferDependencies{}
  CaptureRetentionDeferEvidence{}
  CaptureRetentionDeferConsumers{}
  CaptureRetentionDeferRecovery{}
  CaptureRetentionDeferLoss{}
  CaptureRetentionCandidateExact{}
  CaptureRetentionCandidateRebuild{}
  CaptureRetentionCandidateMeaning{}

def dependency_root(+required: Bool, +container: Bool, +selected: Bool, decision: Retention) -> Bool:
  match decision:
    case CaptureRetentionKeepProtected{}:
      True{}
    case CaptureRetentionKeepActive{}:
      True{}
    case CaptureRetentionKeepOriginal{}:
      True{}
    case CaptureRetentionDeferUnsupported{}:
      True{}
    case CaptureRetentionDeferPolicy{}:
      Bool.or(required, Bool.not(container))
    case CaptureRetentionDeferDependencies{}:
      Bool.or(required, Bool.not(container))
    case CaptureRetentionDeferEvidence{}:
      Bool.or(required, Bool.not(container))
    case CaptureRetentionDeferConsumers{}:
      Bool.or(required, Bool.not(container))
    case CaptureRetentionDeferRecovery{}:
      Bool.or(required, Bool.not(container))
    case CaptureRetentionDeferLoss{}:
      Bool.or(required, Bool.not(container))
    case CaptureRetentionCandidateExact{}:
      Bool.or(required, Bool.and(Bool.not(container), Bool.not(selected)))
    case CaptureRetentionCandidateRebuild{}:
      Bool.or(required, Bool.and(Bool.not(container), Bool.not(selected)))
    case CaptureRetentionCandidateMeaning{}:
      Bool.or(required, Bool.and(Bool.not(container), Bool.not(selected)))

def retention_dependencies(decision: Retention, +required: Bool) -> Retention:
  match decision:
    case CaptureRetentionCandidateExact{}:
      Bool.pick(Retention, required, CaptureRetentionDeferDependencies{}, CaptureRetentionCandidateExact{})
    case CaptureRetentionCandidateRebuild{}:
      Bool.pick(Retention, required, CaptureRetentionDeferDependencies{}, CaptureRetentionCandidateRebuild{})
    case CaptureRetentionCandidateMeaning{}:
      Bool.pick(Retention, required, CaptureRetentionDeferDependencies{}, CaptureRetentionCandidateMeaning{})
    case CaptureRetentionKeepProtected{}:
      CaptureRetentionKeepProtected{}
    case CaptureRetentionKeepActive{}:
      CaptureRetentionKeepActive{}
    case CaptureRetentionKeepOriginal{}:
      CaptureRetentionKeepOriginal{}
    case CaptureRetentionDeferUnsupported{}:
      CaptureRetentionDeferUnsupported{}
    case CaptureRetentionDeferPolicy{}:
      CaptureRetentionDeferPolicy{}
    case CaptureRetentionDeferDependencies{}:
      CaptureRetentionDeferDependencies{}
    case CaptureRetentionDeferEvidence{}:
      CaptureRetentionDeferEvidence{}
    case CaptureRetentionDeferConsumers{}:
      CaptureRetentionDeferConsumers{}
    case CaptureRetentionDeferRecovery{}:
      CaptureRetentionDeferRecovery{}
    case CaptureRetentionDeferLoss{}:
      CaptureRetentionDeferLoss{}

# Foreground compaction cannot silently stand in for physical retirement.
def compactable(availability: String, decision: String) -> Bool:
  Bool.and(String.eq(availability, "intentionally-retired"), String.eq(decision, "CaptureRetentionCandidateMeaning"))

def retention_admission(+guarantee: String, policy: Bool, dependencies: Bool, evidence: Bool, coverage: Bool, released: Bool, aware: Bool, recovery: Bool, loss: Bool) -> Retention:
  Bool.pick(Retention, policy,
    Bool.pick(Retention, dependencies,
      Bool.pick(Retention, evidence,
        Bool.pick(Retention, Bool.and(coverage, Bool.and(released, aware)),
          Bool.pick(Retention, String.eq(guarantee, "exact"), Bool.pick(Retention, recovery, CaptureRetentionCandidateExact{}, CaptureRetentionDeferRecovery{}),
            Bool.pick(Retention, loss, Bool.pick(Retention, String.eq(guarantee, "rebuild"), CaptureRetentionCandidateRebuild{}, CaptureRetentionCandidateMeaning{}), CaptureRetentionDeferLoss{})),
          CaptureRetentionDeferConsumers{}), CaptureRetentionDeferEvidence{}), CaptureRetentionDeferDependencies{}), CaptureRetentionDeferPolicy{})

def retention(+guarantee: String, protected: Bool, active: Bool, policy: Bool, dependencies: Bool, evidence: Bool, coverage: Bool, released: Bool, aware: Bool, recovery: Bool, loss: Bool) -> Retention:
  Bool.pick(Retention, protected, CaptureRetentionKeepProtected{},
    Bool.pick(Retention, active, CaptureRetentionKeepActive{},
      Bool.pick(Retention, String.eq(guarantee, "original"), CaptureRetentionKeepOriginal{},
        Bool.pick(Retention, Text.contains(Con{"exact", Con{"rebuild", Con{"meaning", Nil{}}}}, guarantee),
          retention_admission(guarantee, policy, dependencies, evidence, coverage, released, aware, recovery, loss), CaptureRetentionDeferUnsupported{}))))
