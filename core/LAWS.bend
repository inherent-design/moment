import Base
import ./semantics.bend as Core
import ./composition.bend as Compose
import ./execution.bend as Run
import ./topology.bend as Top
import ./accounting.bend as Budget
import ./scheduler.bend as Sched
import ./capability.bend as Cap
import ./policy-query.bend as PQ
import ./control.bend as Control
import ./awareness.bend as Aware
import ./guidance.bend as Guide
import ./memory.bend as Mem
import ./memory-adapters.bend as MA
import ./memory-retention.bend as MR
import ./captures.bend as Caps
import ./storage.bend as Storage
import ./housekeeping.bend as HK

law cohort_snapshot_mismatch:
  for current: Bool
  for budget: Bool
  for cursor: Budget.Count
  for total: Budget.Count
  {Core.capture_cohort_window(False{}, current, budget, cursor, total) == "different-snapshot" : String}

law cohort_exhaustion_is_yielded:
  {Core.capture_cohort_window(True{}, True{}, False{}, Budget.zero(), Budget.one()) == "yielded" : String}

law cohort_authority_change_needs_recovery:
  {Core.capture_cohort_window(True{}, False{}, True{}, Budget.zero(), Budget.one()) == "needs-recovery" : String}

law cohort_progress_is_useful:
  {Core.capture_cohort_window(True{}, True{}, True{}, Budget.zero(), Budget.one()) == "ready" : String}

law cohort_backoff_is_bounded:
  {Core.capture_cohort_tune(64, 64, True{}, True{}) == 32 : U32}

law deny_precedence:
  for permits: Core.Truth
  {Core.policy.combine(Core.Yes{}, permits) == Core.Deny{} : Core.Decision}

law unknown_deny_blocks_permit:
  {Core.policy.combine(Core.Unknown{}, Core.Yes{}) == Core.Indeterminate{} : Core.Decision}

law positive_permit:
  {Core.policy.combine(Core.No{}, Core.Yes{}) == Core.Permit{} : Core.Decision}

law withdrawn_final:
  for same_digest: Bool
  {Core.assertion_edit(True{}, same_digest, Core.Withdrawn{}) == Core.Conflict{} : Core.Edit}

law missing_support_refused:
  for same_digest: Bool
  for support: Core.Support
  {Core.assertion_edit(False{}, same_digest, support) == Core.Missing{} : Core.Edit}

law supported_withdrawal:
  {Core.assertion_withdraw(Core.Asserted{}) == Core.Withdraw{} : Core.Edit}

law withdrawal_idempotent:
  {Core.assertion_withdraw(Core.Withdrawn{}) == Core.Keep{} : Core.Edit}

law revoked_grant_unavailable:
  for expiry_present: Bool
  for expiry: Core.Rank
  for now: Core.Rank
  {Core.grant_available(True{}, True{}, expiry_present, expiry, now) == False{} : Bool}

law unexpired_grant_available:
  for expiry: Core.Rank
  for now: Core.Rank
  {Core.grant_available(True{}, False{}, False{}, expiry, now) == True{} : Bool}

law uncertain_claim_refused:
  {Run.step(Run.RunUncertain{}, Run.RunClaim{}) == Run.RunNotClaimable{} : Run.Step}

law claim_requires_current_authority:
  {Run.step(Run.RunQueued{}, Run.RunClaim{}) == Run.RunNext{Run.RunLeased{}, False{}, True{}, False{}} : Run.Step}

law retry_requires_current_authority:
  {Run.step(Run.RunUncertain{}, Run.RunRetry{}) == Run.RunNext{Run.RunQueued{}, False{}, True{}, False{}} : Run.Step}

law leased_effect_needs_dispatch:
  {Run.step(Run.RunLeased{}, Run.RunFinish{Run.RunSuccess{}}) == Run.RunDispatchRequired{} : Run.Step}

law cancelling_accepts_real_success:
  {Run.step(Run.RunCancelling{}, Run.RunFinish{Run.RunSuccess{}}) == Run.RunNext{Run.RunSucceeded{}, False{}, False{}, False{}} : Run.Step}

law queued_cancel_needs_no_effect:
  {Run.step(Run.RunQueued{}, Run.RunCancel{}) == Run.RunNext{Run.RunCancelled{}, True{}, False{}, True{}} : Run.Step}

law unsupported_relation_is_absent:
  for context: String
  {Core.topology_record("relation", "moment.within", Nil{}, context, "perspective", False{}, "frame", "child", "parent", "earlier", "later") == Top.TopSkip{} : Top.Projection}

law missing_temporal_frame_is_context:
  for context: String
  {Core.topology_record("relation", "moment.precedes", Con{"asserted", Nil{}}, context, "perspective", False{}, "frame", "child", "parent", "earlier", "later") == Top.TopBefore{context, "earlier", "later"} : Top.Projection}

law single_edge_is_usable:
  {Core.topology_check(True{}, 2, Con{Top.TopEdge{0, 1}, Nil{}}, [0:U32 * 2n], [Nil{}:List<&2, U32> * 2n], [0:U32 * 2n], [0:U32 * 2n]) == Top.TopGood{} : Top.Verdict}

law bound_identity_not_operator:
  {Core.access_operator("owner", "owner", "owner", True{}) == False{} : Bool}

law delegated_schema_remains_operator_only:
  {Core.access_method(False{}, Con{Core.AccessScope{Con{"schema.publish", Nil{}}, True{}, Nil{}, Con{"context", Nil{}}}, Nil{}}, "schema.publish", "context") == Core.MethodSchemaOperator{} : Core.MethodAdmission}

law open_without_evidence_is_usable:
  {Core.incident_evidence(Core.IncidentOpen{}, False{}, Nil{}) == Core.IncidentEvidenceAllowed{} : Core.IncidentEvidence}

law terminal_incident_cannot_reopen:
  {Core.incident_revisable(Core.IncidentCompleted{}, Core.IncidentOpen{}) == False{} : Bool}

law closed_context_can_reconcile:
  {Core.mutation_basis("1", "1", "closed", "execution.reconcile") == Core.MutationAllowed{} : Core.MutationAdmission}

law word_carry_is_exact:
  {Budget.add(Budget.BudgetCount{0, 4294967295}, Budget.one()) == Budget.BudgetFinite{Budget.BudgetCount{1, 0}} : Budget.Amount}

law unsafe_sum_is_overflow:
  {Budget.add(Budget.BudgetCount{2097151, 4294967295}, Budget.one()) == Budget.BudgetOverflow{} : Budget.Amount}

law overflow_never_fits:
  {Budget.fits(Budget.BudgetOverflow{}, Budget.BudgetCount{2097151, 4294967295}) == False{} : Bool}

law empty_balance_is_usable:
  {Budget.within(Budget.empty(), Budget.BudgetQuantities{Budget.zero(), Budget.zero(), Budget.zero(), Budget.zero(), Budget.zero(), Budget.zero()}) == True{} : Bool}

law word_borrow_is_exact:
  {Budget.subtract(Budget.BudgetCount{1, 0}, Budget.one()) == Budget.BudgetFinite{Budget.BudgetCount{0, 4294967295}} : Budget.Amount}

law negative_difference_refused:
  {Budget.subtract(Budget.zero(), Budget.one()) == Budget.BudgetOverflow{} : Budget.Amount}

law live_lease_is_usable:
  {Core.lease_window(Budget.BudgetCount{0, 100}, Budget.one(), Con{Budget.BudgetCount{0, 200}, Nil{}}) == Core.ClockWindow{Budget.BudgetCount{0, 101}, Budget.one()} : Core.LeaseWindow}

law missing_clock_frame_expires:
  for wall: Core.Rank
  for wall_end: Core.Rank
  for mono: Core.Rank
  for mono_end: Core.Rank
  {Core.lease_expired(True{}, False{}, "", "boot", wall, wall_end, mono, mono_end) == True{} : Bool}

law terminal_clock_is_inert:
  {Core.execution_maintenance(Run.RunSucceeded{}, True{}, False{}, Core.Rank{0, 0}, Core.Rank{0, 0}, Core.Rank{0, 0}, Nil{}) == Core.ClockKeep{} : Core.Maintenance}

law exhausted_fence_refused:
  {Core.fence_next(Budget.BudgetCount{2097151, 4294967295}) == Budget.BudgetOverflow{} : Budget.Amount}

law cancellation_blocks_retry:
  {Core.retry_admission(True{}, "idempotent", "idempotent") == Core.RetryCancelled{} : Core.RetryAdmission}

law zero_calendar_gap_is_usable:
  {Core.calendar_after(Budget.zero(), Budget.zero(), Budget.one()) == Budget.BudgetFinite{Budget.zero()} : Budget.Amount}

law calendar_overflow_refused:
  {Core.calendar_after(Budget.one(), Budget.one(), Budget.one()) == Budget.BudgetOverflow{} : Budget.Amount}

law unknown_usage_advertises_no_capacity:
  {Budget.available(Con{Budget.CapacityEnvelope{Budget.BudgetOverflow{}, Budget.one()}, Nil{}}) == Budget.zero() : Budget.Count}

law completed_schedule_cannot_cancel:
  {Core.schedule_cancellable(Sched.SchCompleted{}) == False{} : Bool}

law word_self_compare:
  for n: Nat
  for value: Word(n)
  {Word.cmp(n, value, value) == EQ{} : Cmp}

law count_self_equal:
  for value: Budget.Count
  {Budget.equal(value, value) == True{} : Bool}

law cancelled_schedule_never_ready:
  for activity: Budget.Count
  {Core.schedule_ready(Sched.SchFacts{Sched.SchCancelled{}, Budget.zero(), Sched.SchNoBlock{}, 1, 0, False{}, False{}, Sched.SchNoBlock{}}, activity, False{}, 0) == False{} : Bool}

law blocked_schedule_rests:
  for activity: Budget.Count
  {Core.schedule_ready(Sched.SchFacts{Sched.SchActive{}, Budget.zero(), Sched.SchBlocked{activity}, 1, 0, False{}, False{}, Sched.SchNoBlock{}}, activity, False{}, 0) == False{} : Bool}

law full_queue_keeps_cursor:
  for previous: Budget.Count
  for sequence: Budget.Count
  for activity: Budget.Count
  for old_edge: Bool
  {Core.schedule_advance(previous, sequence, activity, old_edge, False{}, True{}, False{}, True{}, False{}) == Sched.SchAdvance{previous, old_edge, True{}, True{}} : Sched.Advance}

law repeated_edge_does_not_fire:
  {Core.schedule_observation(False{}, True{}, True{}) == Sched.SchObservation{False{}, True{}} : Sched.Observation}

law failed_capacity_retains_rise:
  {Core.schedule_capacity_edge(False{}, True{}, False{}) == False{} : Bool}

law missing_ancestry_is_unknown:
  for id: String
  for context: String
  for schedule: String
  {Core.schedule_causal_step(Core.schedule_causality(id), Sched.SchMissingCause{}, context, schedule) == Sched.SchUnknownCause{} : Sched.CausalStep}

law empty_ancestry_is_independent:
  {Core.schedule_causal_demand(Sched.SchCausality{Nil{}, Nil{}, 0}) == Sched.SchIndependent{} : Sched.Demand}

law observed_policy_permits_compatible_match:
  {Core.capability_finish(Cap.CapNeedsPolicy{}, Cap.CapPolicyAllowed{}) == Cap.CapAssessment{Nil{}, Cap.CapEligible{}} : Cap.Assessment}

law missing_policy_remains_unknown:
  {Core.capability_finish(Cap.CapNeedsPolicy{}, Cap.CapPolicyMissing{}) == Cap.CapAssessment{Con{"policy_unknown", Nil{}}, Cap.CapUnknown{}} : Cap.Assessment}

law unresolved_policy_remains_unknown:
  {Core.capability_finish(Cap.CapNeedsPolicy{}, Cap.CapPolicyUnknown{}) == Cap.CapAssessment{Con{"policy_unknown", Nil{}}, Cap.CapUnknown{}} : Cap.Assessment}

law denied_policy_is_ineligible:
  {Core.capability_finish(Cap.CapNeedsPolicy{}, Cap.CapPolicyDenied{}) == Cap.CapAssessment{Con{"policy", Nil{}}, Cap.CapIneligible{}} : Cap.Assessment}

law policy_cannot_erase_incompatibility:
  for unmet: +List<String>
  for policy: Cap.PolicyObservation
  {Core.capability_finish(Cap.CapAssessment{unmet, Cap.CapIneligible{}}, policy) == Cap.CapAssessment{unmet, Cap.CapIneligible{}} : Cap.Assessment}

law required_evidence_needs_source:
  {Core.execution_evidence(True{}, Nil{}) == False{} : Bool}

law optional_evidence_is_usable:
  {Core.execution_evidence(False{}, Nil{}) == True{} : Bool}

law unreadable_advertisement_is_absent:
  for advertised: String
  for requested: String
  {Core.capability_selected(advertised, requested, False{}) == False{} : Bool}

law capability_retention_is_bounded:
  {Core.execution_room(4096) == False{} : Bool}

law live_provider_can_publish:
  for input: Cap.Schema
  for output: Cap.Schema
  for features: +List<String>
  {Cap.publish(Cap.CapAdvertisement{"cap", "provider", "verify", "1", input, output, features, "process"}, "provider", Nil{}, 0, False{}) == Cap.CapPublishAllowed{} : Cap.Publication}

law missing_origin_hides_execution:
  for principal: String
  for chain: +List<String>
  {Core.execution_visible(True{}, False{}, True{}, True{}, principal, "", "", "", chain, True{}, True{}) == False{} : Bool}

law absent_deadline_is_usable:
  for expiry: Core.Rank
  for now: Core.Rank
  {Core.execution_deadline(False{}, expiry, now) == True{} : Bool}

law exhausted_query_budget_is_final:
  for cost: U32
  {PQ.charge(PQ.PQExhausted{}, cost) == PQ.PQExhausted{} : PQ.Budget}

law empty_query_budget_refuses_an_observation:
  {PQ.charge(PQ.PQBudget{0}, 1) == PQ.PQExhausted{} : PQ.Budget}

law exact_last_observation_is_usable:
  {PQ.charge(PQ.PQBudget{1}, 1) == PQ.PQBudget{0} : PQ.Budget}

law oversized_query_snapshot_is_unknown:
  {Core.policy_query_initial(4097, 0) == PQ.PQExhausted{} : PQ.Budget}

law bounded_query_snapshot_is_usable:
  {Core.policy_query_initial(4096, 16384) == PQ.PQBudget{12288} : PQ.Budget}

law withdrawn_authorization_support_is_inactive:
  for visible: +List<Bool>
  {Core.policy_query_supported("withdrawn", visible) == False{} : Bool}

law restricted_missing_proof_is_unknown:
  {Core.policy_query_observed(False{}, False{}) == PQ.PQUnknown{} : PQ.Verdict}

law visible_positive_proof_is_usable:
  for operator: Bool
  {Core.policy_query_observed(True{}, operator) == PQ.PQYes{} : PQ.Verdict}

law exhausted_relationship_query_is_unknown:
  for edges: +List<PQ.Edge>
  for source: String
  for destination: String
  for hops: Nat
  for operator: Bool
  {Core.policy_query_related(edges, source, destination, hops, operator, PQ.PQExhausted{}) == PQ.PQDone{PQ.PQUnknown{}, PQ.PQExhausted{}} : PQ.Search}

law endpoint_identity_is_not_a_path:
  for source: String
  {Core.policy_query_related(Nil{}, source, source, 1n, True{}, PQ.PQBudget{1}) == PQ.PQDone{PQ.PQNo{}, PQ.PQBudget{1}} : PQ.Search}

law observed_relationship_is_usable:
  {Core.policy_query_related(Con{PQ.PQEdge{Budget.one(), Budget.one(), Con{"from", Nil{}}, Con{PQ.PQTarget{"to", True{}}, Nil{}}}, Nil{}}, "from", "to", 1n, False{}, PQ.PQBudget{3}) == PQ.PQDone{PQ.PQYes{}, PQ.PQBudget{0}} : PQ.Search}

law oversized_role_count_is_above_bound:
  {Budget.le(Budget.BudgetCount{1, 0}, Budget.BudgetCount{0, 32768}) == False{} : Bool}

law oversized_role_count_cannot_wrap:
  {PQ.role_budget(Budget.BudgetCount{1, 0}, Budget.zero(), PQ.PQBudget{32768}) == PQ.PQExhausted{} : PQ.Budget}

law root_projection_is_usable:
  {Core.control_projection(1, Con{Control.ProjectionPath{Nil{}}, Nil{}}, True{}) == Control.ProjectionAllowed{} : Control.Projection}

law schema_grouping_needs_visible_schema:
  {Core.control_projection(1, Con{Control.ProjectionPath{Con{"digest", Nil{}}}, Nil{}}, True{}) == Control.ProjectionSchemaHidden{} : Control.Projection}

law support_children_are_not_projection_fields:
  {Core.control_projection(1, Con{Control.ProjectionPath{Con{"support", Con{"value", Nil{}}}}, Nil{}}, False{}) == Control.ProjectionUnknown{} : Control.Projection}

law projection_limit_cannot_expand:
  for paths: +List<Control.Path>
  for grouped: Bool
  {Core.control_projection(65, paths, grouped) == Control.ProjectionTooMany{} : Control.Projection}

law empty_proposal_is_not_work:
  {Core.control_proposal("p", "1", "1", "policy", "policy", Nil{}, 0) == Control.ProposalEmpty{} : Control.Proposal}

law stale_proposal_cannot_admit:
  for changes: +List<Control.Change>
  for executions: U32
  {Core.control_proposal("p", "1", "2", "policy", "policy", changes, executions) == Control.ProposalStale{} : Control.Proposal}

law fresh_proposal_is_usable:
  {Core.control_proposal("p", "1", "1", "policy", "policy", Con{Control.DeclaredChange{"a"}, Nil{}}, 0) == Control.ProposalAllowed{} : Control.Proposal}

law proposal_cannot_alias_its_change:
  {Core.control_proposal("p", "1", "1", "policy", "policy", Con{Control.DeclaredChange{"p"}, Nil{}}, 0) == Control.ProposalAlias{} : Control.Proposal}

law terminal_proposal_cannot_commit:
  for revision: String
  for policy: String
  {Core.control_commit("committed", revision, revision, policy, policy) == Control.CommitTerminal{} : Control.Commit}

law stale_commit_cannot_rebase:
  {Core.control_commit("proposed", "1", "2", "policy", "policy") == Control.CommitStale{} : Control.Commit}

law current_proposal_can_commit:
  {Core.control_commit("proposed", "1", "1", "policy", "policy") == Control.CommitAllowed{} : Control.Commit}

law repeated_plan_identity_is_refused:
  {Core.control_plan("p", "i", Nil{}, Con{Control.PlanExecution{"a", "i"}, Con{Control.PlanExecution{"a", "i"}, Nil{}}}) == Control.PlanAlias{} : Control.Plan}

law plan_cannot_cross_incidents:
  {Core.control_plan("p", "i", Nil{}, Con{Control.PlanExecution{"a", "other"}, Nil{}}) == Control.PlanIncident{} : Control.Plan}

law missing_bound_grant_is_not_selection:
  for submitted: String
  for bound: String
  {Core.control_bound(False{}, True{}, False{}, submitted, bound) == False{} : Bool}

law matching_bound_grant_is_usable:
  {Core.control_bound(False{}, True{}, True{}, "g", "g") == True{} : Bool}

law unsupported_transition_branch_is_hidden:
  {Core.control_visible(True{}, True{}, False{}, "author", "reader", "g", Con{"g", Nil{}}, False{}) == False{} : Bool}

law reserved_schema_needs_installed_definition:
  for submitted: String
  for actual: String
  {Core.control_schema("moment.test", False{}, submitted, actual, False{}, "") == Control.SchemaReserved{} : Control.SchemaAdmission}

law matching_user_schema_is_usable:
  {Core.control_schema("user.test", False{}, "digest", "digest", False{}, "") == Control.SchemaAllowed{} : Control.SchemaAdmission}

law unknown_rule_binding_is_refused:
  {Core.control_bindings(Con{"arbitrary", Nil{}}) == False{} : Bool}

law future_reaction_source_is_unavailable:
  {Core.reaction_source(True{}, Budget.BudgetCount{0, 2}, Budget.BudgetCount{0, 1}) == Core.ReactionSourceMissing{} : Core.ReactionSource}

law invisible_reaction_event_is_not_a_trigger:
  for kind: String
  for types: +List<String>
  {Core.reaction_event(False{}, kind, types) == Core.ReactionEventHidden{} : Core.ReactionEvent}

law eventless_reaction_is_usable:
  {Core.reaction_mode(0, 0, 0) == Core.ReactionOnce{} : Core.ReactionMode}

law missing_named_event_is_not_eventless:
  {Core.reaction_mode(0, 1, 0) == Core.ReactionNone{} : Core.ReactionMode}

law matched_reaction_preserves_its_result:
  for value: Core.Truth
  {Core.reaction_observe(Core.ReactionMatched{}, value) == Core.ReactionMatched{} : Core.ReactionProgress}

law false_does_not_resolve_unknown_reaction:
  {Core.reaction_observe(Core.ReactionPending{True{}}, Core.No{}) == Core.ReactionPending{True{}} : Core.ReactionProgress}

law positive_reaction_can_resolve_unknown:
  {Core.reaction_observe(Core.ReactionPending{True{}}, Core.Yes{}) == Core.ReactionMatched{} : Core.ReactionProgress}

law empty_reaction_has_no_candidate:
  {Core.reaction_finish(Core.reaction_begin()) == Core.ReactionIneligible{} : Core.ReactionEnd}

law high_sequence_order_stays_exact:
  {Core.resource_compare(Budget.BudgetCount{1, 0}, Budget.BudgetCount{0, 4294967295}) == GT{} : Cmp}

law mailbox_body_is_not_generic_detail:
  for kind: String
  for roles: +List<Bool>
  for incident: Bool
  for scope: Bool
  for dependencies: +List<Bool>
  {Core.awareness_detail(True{}, kind, roles, incident, scope, dependencies) == Aware.DetailMailbox{} : Aware.Detail}

law absent_incident_hides_message:
  for recipient: String
  for principal: String
  {Core.awareness_message_visible(True{}, recipient, principal, False{}) == False{} : Bool}

law summary_last_byte_is_usable:
  {Core.awareness_message(0, Budget.BudgetCount{0, 8192}, True{}, True{}, True{}) == Aware.MessageAllowed{} : Aware.MessageAdmission}

law full_mailbox_refuses_new_message:
  for bytes: Budget.Count
  for incident: Bool
  for scope: Bool
  for live: Bool
  {Core.awareness_message(4096, bytes, incident, scope, live) == Aware.MessageRetention{} : Aware.MessageAdmission}

law response_requires_named_request:
  for incident: String
  for principal: String
  for recipient: String
  {Core.awareness_reply("response", incident, principal, recipient, Aware.NoParent{}) == Aware.ReplyRequired{} : Aware.Reply}

law matching_reply_still_needs_visibility:
  {Core.awareness_reply("response", "i", "b", "a", Aware.ReplyParent{"request", "i", "b", "a"}) == Aware.ReplyNeedsVisibility{} : Aware.Reply}

law acknowledged_mail_is_not_implicitly_selected:
  {Core.awareness_selected(False{}, True{}) == False{} : Bool}

law unacknowledged_mail_is_selected:
  for include_acknowledged: Bool
  {Core.awareness_selected(include_acknowledged, False{}) == True{} : Bool}

law empty_template_support_is_not_authority:
  for record: String
  for issuers: +List<String>
  {Core.awareness_supported(Nil{}, record, issuers) == False{} : Bool}

law withdrawn_template_is_not_instruction:
  for visible: +List<Bool>
  {Core.awareness_supported(Con{Aware.TemplateSupport{"t", "owner", "withdrawn", visible}, Nil{}}, "t", Con{"owner", Nil{}}) == False{} : Bool}

law current_template_support_is_usable:
  {Core.awareness_supported(Con{Aware.TemplateSupport{"t", "owner", "asserted", Nil{}}, Nil{}}, "t", Con{"owner", Nil{}}) == True{} : Bool}

law malformed_template_slots_refuse:
  for count: U32
  for expected: U32
  for declared: +List<String>
  for optional: +List<String>
  for markers: +List<String>
  {Core.awareness_slots(count, expected, declared, optional, markers, True{}) == False{} : Bool}

law fitting_prompt_keeps_required_evidence:
  for candidates: +List<String>
  {Core.awareness_prompt_step(candidates, Budget.BudgetCount{0, 0}, Budget.BudgetCount{0, 0}) == Aware.PromptFits{} : Aware.PromptStep}

law prompt_omits_last_declared_optional_first:
  {Core.awareness_prompt_candidates(Con{"a", Con{"b", Con{"c", Nil{}}}}, Con{"a", Con{"c", Nil{}}}) == Con{"c", Con{"a", Nil{}}} : +List<String>}

law mailbox_reference_keeps_recipient_boundary:
  for readable: Bool
  {Core.awareness_ref_route(True{}, True{}, readable, False{}, False{}, False{}) == Aware.RefMailbox{} : Aware.RefRoute}

law event_scan_stops_at_its_budget:
  for items: U32
  for ceiling: U32
  {Core.awareness_scan_request(items, ceiling, 4096) == 0 : U32}

law empty_visibility_group_is_not_authority:
  for next: Aware.Walk
  {Aware.groups(Con{Aware.VisibilityGroup{Nil{}}, Nil{}}, next) == Aware.VisibilityDenied{} : Aware.Visibility}

law exhausted_visibility_pop_refuses:
  for seen: +List<String>
  {Core.visibility_demand(Aware.VisibilityWalking{Aware.VisibilityWalk{Con{"root", Nil{}}, seen, 0}}) == Aware.VisibilityComplete{False{}} : Aware.Demand}

law complete_visibility_walk_is_useful:
  for seen: +List<String>
  {Core.visibility_demand(Aware.VisibilityWalking{Aware.VisibilityWalk{Nil{}, seen, 0}}) == Aware.VisibilityComplete{True{}} : Aware.Demand}

law missing_visibility_event_refuses:
  for context: String
  {Core.visibility_event(Aware.VisibilityWalking{Aware.VisibilityWalk{Con{"root", Nil{}}, Nil{}, 64}}, Aware.VisibilityMissingEvent{}, context) == Aware.VisibilityDenied{} : Aware.Visibility}

law refused_reference_does_not_complete_group:
  for next: Aware.Walk
  {Core.visibility_ref(Aware.VisibilityChecking{Con{"ref", Nil{}}, Nil{}, next}, False{}) == Aware.VisibilityDenied{} : Aware.Visibility}

law accepted_reference_keeps_causal_continuation:
  for next: Aware.Walk
  {Core.visibility_ref(Aware.VisibilityChecking{Con{"ref", Nil{}}, Nil{}, next}, True{}) == Aware.VisibilityChecking{Nil{}, Nil{}, next} : Aware.Visibility}

law recipient_capacity_does_not_expand:
  for indices: +List<U32>
  {Aware.recipient_step("actor", Aware.RecipientGrant{0, "actor"}, Aware.RecipientCollect{4096, indices}) == Aware.RecipientExhausted{} : Aware.RecipientBag}


law guidance_root_matches_descendants:
  for selected: +List<String>
  {Core.guidance_path("/", Nil{}, "/", selected) == True{} : Bool}


law guidance_component_is_not_text_prefix:
  {Core.guidance_path("/", Con{"a", Nil{}}, "/", Con{"ab", Nil{}}) == False{} : Bool}


law guidance_invalid_registration_refuses:
  for present: Bool
  for count: U32
  for same: Bool
  {Core.guidance_registration(False{}, present, count, same) == Guide.GuidanceInvalidPaths{} : Guide.Registration}


law guidance_existing_registration_survives_capacity:
  for count: U32
  {Core.guidance_registration(True{}, True{}, count, True{}) == Guide.GuidanceSameSource{} : Guide.Registration}


law guidance_full_new_registry_refuses:
  {Core.guidance_registration(True{}, False{}, 256, False{}) == Guide.GuidanceRegistryFull{} : Guide.Registration}


law guidance_withdrawn_source_cannot_refresh:
  for storage: Bool
  {Core.guidance_refresh(False{}, storage) == Guide.GuidanceWithdrawn{} : Guide.Refresh}


law guidance_ready_source_can_refresh:
  {Core.guidance_refresh(True{}, True{}) == Guide.GuidanceObserve{} : Guide.Refresh}


law guidance_retention_accepts_last_available_slot:
  {Core.guidance_retained(Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 2}, Budget.BudgetCount{0, 2}, Budget.BudgetCount{0, 3}, Budget.BudgetCount{0, 5}) == True{} : Bool}


law guidance_full_capture_registry_refuses:
  {Core.guidance_capture_room(2048) == False{} : Bool}


law guidance_unknown_domain_error_is_not_missing:
  {Core.guidance_observation_error("NOT_FOUND", True{}) == Guide.GuidanceRethrow{} : Guide.ObservationError}


law guidance_implicit_withdrawn_source_is_absent:
  for located: Bool
  for matches: +List<Bool>
  {Core.guidance_selected(False{}, False{}, located, matches) == False{} : Bool}


law guidance_explicit_history_remains_selectable:
  {Core.guidance_selected(True{}, False{}, False{}, Nil{}) == True{} : Bool}


law guidance_empty_assessment_refuses:
  {Core.guidance_review_size(0) == Guide.GuidanceNoSources{} : Guide.ReviewSize}


law guidance_32_source_assessment_is_useful:
  {Core.guidance_review_size(32) == Guide.GuidanceSourcesReady{} : Guide.ReviewSize}


law guidance_evidence_byte_boundary_is_useful:
  {Core.guidance_review_bytes(Con{Budget.BudgetCount{0, 131072}, Nil{}}) == True{} : Bool}


law guidance_evidence_word_overflow_refuses:
  {Core.guidance_review_bytes(Con{Budget.BudgetCount{1, 0}, Nil{}}) == False{} : Bool}


law guidance_withdrawn_capture_is_historical:
  for definition: String
  for captured: String
  for observation: String
  for latest: String
  for capture: String
  {Core.guidance_current(True{}, False{}, definition, captured, observation, latest, capture) == False{} : Bool}


law guidance_exact_capture_is_current:
  {Core.guidance_current(True{}, True{}, "d", "d", "ready", "r", "r") == True{} : Bool}


law guidance_unobserved_cannot_match:
  for actual: String
  for expected: String
  {Core.guidance_compare(True{}, True{}, False{}, True{}, True{}, actual, expected) == "uncompared" : String}


law guidance_other_file_cannot_match:
  {Core.guidance_compare(True{}, True{}, True{}, False{}, True{}, "d", "d") == "different-file" : String}


law transfer_wrong_receiver_refuses_pass:
  {Core.implementation_transfer(True{}, False{}, True{}, False{}, False{}, "pass") == "mismatch" : String}


law transfer_without_evidence_is_pending:
  for outcome: String
  {Core.implementation_transfer(True{}, False{}, False{}, True{}, False{}, outcome) == "pending" : String}


law transfer_contrary_evidence_survives:
  {Core.implementation_transfer(True{}, False{}, True{}, True{}, True{}, "pass") == "contested" : String}


law guidance_missing_basis_is_not_current:
  for actual: String
  for expected: String
  {Core.guidance_basis(False{}, actual, expected) == Guide.GuidanceBasisUnavailable{} : Guide.Basis}


law guidance_changed_policy_refuses_current:
  {Core.guidance_policy("new", "old", "d", "d") == False{} : Bool}


law guidance_wrong_principal_cannot_supply_profile:
  for actions: +List<String>
  for resources: +List<String>
  for operator: Bool
  for candidate: String
  for bound: String
  {Core.guidance_grant("owner", "other", actions, resources, "cap", operator, candidate, bound) == False{} : Bool}


law guidance_valid_profile_grant_is_useful:
  {Core.guidance_grant("owner", "owner", Con{"local.moment.guidance", Con{"guidance.review", Nil{}}}, Con{"cap", Nil{}}, "cap", True{}, "g", "") == True{} : Bool}


law guidance_blocked_candidate_rests:
  for settlement: Bool
  {Core.guidance_candidate(Run.RunQueued{}, True{}, settlement) == False{} : Bool}


law guidance_uncertain_receipt_keeps_priority:
  for a: String
  for b: String
  {Core.guidance_candidate_compare(Run.RunUncertain{}, a, Run.RunQueued{}, b) == LT{} : Cmp}


law guidance_actual_failure_is_not_projection:
  for raw: Bool
  {Core.guidance_result("observed", True{}, raw) == Guide.GuidanceFailed{} : Guide.ReportDecision}


law guidance_missing_output_is_uncertain:
  {Core.guidance_result("observed", False{}, False{}) == Guide.GuidanceUnknownOutput{} : Guide.ReportDecision}


law guidance_ambiguous_quotation_stays_ambiguous:
  for editorial: Bool
  {Core.guidance_quote(2, editorial) == Guide.GuidanceQuoteAmbiguous{} : Guide.Quote}


law guidance_editorial_quotation_is_explicit:
  {Core.guidance_quote(1, True{}) == Guide.GuidanceQuoteEditorial{} : Guide.Quote}


law memory_unknown_is_not_terminal:
  {Core.memory_terminal("unknown") == False{} : Bool}


law memory_unknown_keeps_pending_custody:
  {Core.memory_pending("unknown") == True{} : Bool}


law memory_exchange_cannot_become_focus_source:
  for authorship: String
  {Core.memory_focus_source(authorship, "referenced-exchange") == False{} : Bool}


law memory_human_submission_is_useful:
  {Core.memory_focus_source("human", "submission") == True{} : Bool}


law memory_union_keeps_source_order:
  {Core.memory_selectable(Con{"a", Nil{}}, Con{"b", Con{"a", Nil{}}}, Con{"c", Nil{}}) == Con{"a", Con{"b", Con{"c", Nil{}}}} : +List<String>}


law memory_exchange_remains_context:
  {Core.memory_context(Con{"a", Con{"exchange", Nil{}}}, Con{"a", Nil{}}) == Con{"exchange", Nil{}} : +List<String>}


law memory_focus_header_preserves_high_revision:
  {Core.memory_focus_header(Budget.BudgetCount{1, 0}, Budget.BudgetCount{0, 0}) == Mem.MemoryFocusStale{} : Mem.FocusHeader}


law memory_equal_focus_still_needs_projection:
  {Core.memory_focus_header(Budget.BudgetCount{1, 0}, Budget.BudgetCount{1, 0}) == Mem.MemoryFocusNeedsProjection{} : Mem.FocusHeader}


law memory_full_existing_set_is_reusable:
  for count: Budget.Count
  for maximum: Budget.Count
  {Core.memory_focus_select(True{}, False{}, count, maximum) == Mem.MemoryReuseSet{} : Mem.FocusSelect}


law memory_existing_set_cannot_be_reseeded:
  for count: Budget.Count
  for maximum: Budget.Count
  {Core.memory_focus_select(True{}, True{}, count, maximum) == Mem.MemorySeedForExisting{} : Mem.FocusSelect}


law memory_pending_set_cannot_be_released:
  for released: String
  for current: String
  for present: Bool
  for replacement: String
  {Core.memory_focus_release(True{}, True{}, released, current, present, replacement) == Mem.MemoryReleasePending{} : Mem.FocusRelease}


law memory_initial_opt_out_is_an_observation:
  {Core.memory_configure(Budget.BudgetCount{0, 0}, Budget.BudgetCount{0, 0}, Budget.BudgetCount{0, 0}, Budget.BudgetCount{0, 1}, False{}, False{}) == Mem.MemoryConfigurationChange{} : Mem.Configuration}


law memory_indexed_after_direct_bound:
  {Core.memory_projection(Budget.BudgetCount{0, 129}, Budget.BudgetCount{0, 1}) == Mem.MemoryHintIndexed{} : Mem.Projection}


law memory_large_hint_uses_index:
  {Core.memory_projection(Budget.BudgetCount{0, 128}, Budget.BudgetCount{0, 131073}) == Mem.MemoryHintIndexed{} : Mem.Projection}


law memory_hint_overflow_refused:
  {Core.memory_projection(Budget.BudgetCount{0, 4097}, Budget.BudgetCount{0, 1}) == Mem.MemoryHintFull{} : Mem.Projection}


law memory_journal_reserves_next_slot:
  {Core.memory_journal_room(Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 7}, Budget.BudgetCount{0, 7}) == Mem.MemoryRoomCount{} : Mem.JournalRoom}


law memory_journal_active_is_protected:
  for state: String
  for terminal: String
  for receipt: String
  for matched: Bool
  for saved: Bool
  for unchanged: Bool
  {Core.memory_journal(True{}, state, terminal, receipt, matched, saved, unchanged) == Mem.MemoryJournalKeep{} : Mem.Journal}


law memory_journal_disagreement_is_protected:
  {Core.memory_journal(False{}, "committed", "completed", "succeeded", False{}, True{}, True{}) == Mem.MemoryJournalKeep{} : Mem.Journal}


law memory_journal_before_copy:
  {Core.memory_journal(False{}, "committed", "completed", "succeeded", True{}, False{}, True{}) == Mem.MemoryJournalCopy{} : Mem.Journal}


law memory_journal_changed_is_protected:
  {Core.memory_journal(False{}, "committed", "completed", "succeeded", True{}, True{}, False{}) == Mem.MemoryJournalKeep{} : Mem.Journal}


law memory_journal_handoff:
  {Core.memory_journal(False{}, "committed", "completed", "succeeded", True{}, True{}, True{}) == Mem.MemoryJournalRelease{} : Mem.Journal}


law memory_capacity_local:
  {Core.memory_capacity_wake("session", True{}, False{}) == True{} : Bool}


law memory_capacity_unrelated:
  {Core.memory_capacity_wake("session", False{}, True{}) == False{} : Bool}


law memory_capacity_shared:
  {Core.memory_capacity_wake("processing", False{}, True{}) == True{} : Bool}


law memory_capacity_other_limit:
  {Core.memory_capacity_wake("storage", True{}, True{}) == False{} : Bool}


law memory_opt_out_keeps_unknown_execution:
  {Core.memory_disable_input(False{}, True{}, "unknown") == False{} : Bool}


law memory_disabled_enrollment_cannot_admit:
  for revision: Budget.Count
  for expected: Budget.Count
  {Core.memory_enrollment(False{}, revision, expected) == Mem.MemoryEnrollmentDisabled{} : Mem.Enrollment}


law memory_explicit_target_survives_focus_change:
  for focus: Budget.Count
  {Core.memory_admission(True{}, True{}, False{}, focus, Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 0}, Budget.BudgetCount{0, 1}) == Mem.MemoryInputReady{} : Mem.Admission}


law memory_ambiguous_operator_input_refuses:
  for sequence: Budget.Count
  for inputs: Budget.Count
  for pending: Budget.Count
  for maximum: Budget.Count
  {Core.memory_admission(True{}, False{}, False{}, Budget.BudgetCount{0, 1}, sequence, inputs, pending, maximum) == Mem.MemoryTargetAmbiguous{} : Mem.Admission}


law memory_busy_dispatch_blocks_new_work:
  for pending: Bool
  {Core.memory_claim(True{}, pending) == Mem.MemoryBusy{} : Mem.Claim}


law memory_ready_input_can_progress:
  {Core.memory_claim(False{}, True{}) == Mem.MemoryLoadInput{} : Mem.Claim}


law memory_dormant_result_does_not_restore_focus:
  {Core.memory_basis(True{}, "set", True{}, "set", Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 2}, Budget.BudgetCount{0, 1}, "other", Budget.BudgetCount{0, 99}, Budget.BudgetCount{0, 1}) == Mem.MemoryBasisDormant{} : Mem.CompletionBasis}


law memory_changed_destination_refuses_late_result:
  {Core.memory_basis(True{}, "set", True{}, "set", Budget.BudgetCount{0, 2}, Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 2}, Budget.BudgetCount{0, 1}, "other", Budget.BudgetCount{0, 99}, Budget.BudgetCount{0, 1}) == Mem.MemoryBasisStale{} : Mem.CompletionBasis}


law memory_observed_failure_is_not_selection:
  for bounded: Bool
  for schema: Bool
  for replace: Bool
  {Core.memory_output(True{}, bounded, schema, replace) == Mem.MemoryObservedFailure{} : Mem.Output}


law memory_context_only_entry_is_refused:
  {Core.memory_selection(Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 5}, Con{"exchange", Nil{}}, Con{"a", Nil{}}) == Mem.MemorySelectionUnknown{} : Mem.Selection}


law memory_duplicate_source_cannot_split_cache_unit:
  {Core.memory_selection(Budget.BudgetCount{0, 2}, Budget.BudgetCount{0, 5}, Con{"a", Con{"a", Nil{}}}, Con{"a", Nil{}}) == Mem.MemorySelectionBound{} : Mem.Selection}


law memory_supplied_unique_selection_is_useful:
  {Core.memory_selection(Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 5}, Con{"a", Nil{}}, Con{"a", Nil{}}) == Mem.MemorySelectionReady{} : Mem.Selection}


law memory_not_started_can_release_unknown_custody:
  {Core.memory_reconcile(True{}, "d", "d", "unknown", "not_started") == Mem.MemoryReconcileRetry{} : Mem.Reconciliation}


law memory_uncertain_cancel_is_not_termination:
  {Core.memory_cancel_status("unknown") == "unknown" : String}


law memory_disabled_automation_does_not_claim_coverage:
  for issue: Bool
  for observed: Bool
  for revision: Budget.Count
  for observed_revision: Budget.Count
  {Core.memory_automation(False{}, issue, observed, revision, observed_revision) == Mem.MemoryAutomationOff{} : Mem.Automation}


law memory_assistant_is_not_submitted_user_evidence:
  {Core.memory_observation("assistant") == Mem.MemoryObservationReject{} : Mem.Observation}


law memory_rebuild_uses_selected_epoch:
  {Core.memory_rebuild_basis(True{}, Budget.BudgetCount{0, 99}, Budget.BudgetCount{0, 0}, Budget.BudgetCount{1, 0}, Budget.BudgetCount{1, 0}) == True{} : Bool}


law memory_unknown_dispatch_cannot_prepare:
  {Core.memory_dispatch(True{}, "d", "d", "unknown", True{}) == False{} : Bool}


law memory_exhausted_sequence_has_no_successor:
  {Core.memory_head_due("pending", Budget.BudgetCount{0, 0}, Budget.BudgetCount{2097151, 4294967295}) == False{} : Bool}


law memory_unknown_head_does_not_run:
  for sequence: Budget.Count
  for processed: Budget.Count
  {Core.memory_head_due("unknown", sequence, processed) == False{} : Bool}


law memory_empty_heads_do_not_invent_work:
  {Core.memory_next_head(Nil{}) == Mem.MemoryNoHead{} : Mem.NextHead}


law memory_full_signed_row_order_is_preserved:
  {Core.memory_next_head(Con{Mem.MemoryHead{0, Mem.MemoryOrdinal{4294967295, 4294967295}, "pending", Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 0}}, Con{Mem.MemoryHead{1, Mem.MemoryOrdinal{0, 0}, "pending", Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 0}}, Nil{}}}) == Mem.MemoryNextHead{1, Mem.MemoryOrdinal{0, 0}} : Mem.NextHead}


law adapter_reasoning_is_not_visible:
  {Core.memory_adapter_visible_assistant("assistant", True{}, "analysis") == False{} : Bool}


law adapter_absent_phase_remains_visible:
  {Core.memory_adapter_visible_assistant("assistant", False{}, "") == True{} : Bool}


law adapter_user_is_not_assistant:
  {Core.memory_adapter_frame("user", False{}, "") == MA.MemoryUserFrame{} : MA.FrameAction}


law adapter_latest_visible_exchange_is_selected:
  {Core.memory_adapter_exchange(Con{MA.MemoryFrame{0, "assistant", True{}, "final", Budget.BudgetCount{0, 1}}, Con{MA.MemoryFrame{1, "assistant", True{}, "analysis", Budget.BudgetCount{0, 1}}, Con{MA.MemoryFrame{2, "assistant", True{}, "commentary", Budget.BudgetCount{0, 1}}, Nil{}}}}) == MA.MemoryLatestExchange{2} : MA.Exchange}


law adapter_empty_exchange_is_absent:
  {Core.memory_adapter_exchange(Nil{}) == MA.MemoryNoExchange{} : MA.Exchange}


law adapter_harness_keeps_authorship:
  for bytes: Budget.Count
  for maximum: Budget.Count
  {Core.memory_adapter_history_part("harness", bytes, maximum) == MA.MemoryHarnessPart{} : MA.HistoryPart}


law adapter_unknown_history_stays_unknown:
  {Core.memory_adapter_history_part("human", Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 1}) == MA.MemoryUnknownUserPart{} : MA.HistoryPart}


law adapter_oversize_history_is_explicit:
  {Core.memory_adapter_history_part("unknown", Budget.BudgetCount{0, 2}, Budget.BudgetCount{0, 1}) == MA.MemoryOversizePart{} : MA.HistoryPart}


law adapter_part_count_is_bounded:
  {Core.memory_adapter_parts(Budget.BudgetCount{0, 17}, Nil{}, Budget.BudgetCount{0, 99}) == False{} : Bool}


law adapter_foreign_project_is_not_bound:
  {Core.memory_adapter_project("foreign", "system", "p", "c", Con{MA.MemoryProject{"p", Con{"c", Nil{}}}, Nil{}}, Con{"p", Nil{}}) == False{} : Bool}


law adapter_dual_project_association_is_useful:
  {Core.memory_adapter_project("system", "system", "p", "c", Con{MA.MemoryProject{"p", Con{"c", Nil{}}}, Nil{}}, Con{"p", Nil{}}) == True{} : Bool}


law adapter_identity_error_is_not_an_omission:
  {Core.memory_adapter_binding_error("IDENTITY_CONFLICT") == MA.MemoryBindingIntegrity{} : MA.BindingError}


law adapter_active_worker_keeps_uncertainty:
  for provider: Bool
  for unavailable: Bool
  {Core.memory_adapter_worker_mode(provider, unavailable, True{}) == "unknown" : String}


law adapter_restarted_running_worker_needs_reconciliation:
  {Core.memory_adapter_worker_bootstrap(True{}, False{}, True{}, True{}, "running") == MA.MemoryWorkerBootstrap{"unknown", True{}} : MA.WorkerBootstrap}


law adapter_closed_worker_does_not_wake:
  for provider: Bool
  for unavailable: Bool
  {Core.memory_adapter_worker_enabled(True{}, provider, unavailable) == False{} : Bool}


law adapter_busy_wake_is_not_a_second_dispatch:
  {Core.memory_adapter_worker_wake("ready", False{}, True{}, True{}, False{}) == MA.MemoryWorkerWake{True{}, MA.MemoryWakeBusy{}} : MA.WorkerWake}


law adapter_active_demand_recovers_before_queue:
  for pending: Bool
  {Core.memory_adapter_worker_demand(True{}, pending) == MA.MemoryWorkerRecover{} : MA.WorkerDemand}


law adapter_uncertain_fault_keeps_custody:
  {Core.memory_adapter_worker_fault(True{}, True{}, False{}) == MA.MemoryWorkerUnknown{} : MA.WorkerFault}


law adapter_settled_fault_cannot_become_unknown:
  {Core.memory_adapter_worker_fault(True{}, False{}, False{}) == MA.MemoryWorkerCleanup{} : MA.WorkerFault}


law adapter_closed_worker_cannot_continue:
  for continuing: Bool
  for requested: Bool
  for state: String
  for reconciled: Bool
  {Core.memory_adapter_worker_again(continuing, requested, state, reconciled, True{}) == False{} : Bool}


law retention_unknown_kind_refuses_collection:
  {Core.memory_retention_collect(Con{MR.RetentionIdentity{0, "future", "k"}, Nil{}}, Nil{}, Nil{}) == MR.RetentionCollectionKind{} : MR.Collection}


law retention_pin_preserves_known_value:
  {Core.memory_retention_collect(Con{MR.RetentionIdentity{0, "raw", "k"}, Nil{}}, Con{"k", Nil{}}, Con{"succeeded", Nil{}}) == MR.RetentionCollection{Nil{}} : MR.Collection}


law retention_unreferenced_known_value_can_collect:
  {Core.memory_retention_collect(Con{MR.RetentionIdentity{0, "raw", "k"}, Nil{}}, Nil{}, Con{"succeeded", Nil{}}) == MR.RetentionCollection{Con{0, Nil{}}} : MR.Collection}


law retention_unknown_state_refuses_collection:
  {Core.memory_retention_collect(Nil{}, Nil{}, Con{"future", Nil{}}) == MR.RetentionCollectionState{} : MR.Collection}


law retention_uncertain_assessment_is_protected:
  {Core.memory_retention_retire(Con{MR.RetentionAssessmentRow{0, Mem.MemoryOrdinal{0, 0}, "a", True{}, "unknown"}, Nil{}}, Nil{}) == MR.RetentionNoCandidate{} : MR.Retirement}


law retention_unknown_state_is_not_completed:
  {Core.memory_retention_retire(Con{MR.RetentionAssessmentRow{0, Mem.MemoryOrdinal{0, 0}, "a", True{}, "future"}, Nil{}}, Nil{}) == MR.RetentionUnknownState{} : MR.Retirement}


law retention_protected_assessment_keeps_details:
  {Core.memory_retention_retire(Con{MR.RetentionAssessmentRow{0, Mem.MemoryOrdinal{0, 0}, "a", True{}, "succeeded"}, Nil{}}, Con{"a", Nil{}}) == MR.RetentionNoCandidate{} : MR.Retirement}


law retention_completed_unprotected_details_can_retire:
  {Core.memory_retention_retire(Con{MR.RetentionAssessmentRow{0, Mem.MemoryOrdinal{0, 0}, "a", True{}, "succeeded"}, Nil{}}, Nil{}) == MR.RetentionCandidate{0, Mem.MemoryOrdinal{0, 0}} : MR.Retirement}


law retention_actual_raw_output_is_retained:
  {Core.memory_retention_availability(True{}, "retained", True{}, "not-supplied", "succeeded") == MR.RetentionNativeAvailable{"retained"} : MR.Availability}


law retention_working_capacity_cannot_evict_working_sets:
  {Core.memory_retention_pressure(MR.RetentionWorking{}, Budget.BudgetFinite{Budget.BudgetCount{0, 1}}, Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 1}) == MR.RetentionFull{} : MR.Pressure}


law retention_working_metadata_is_charged:
  {Core.memory_retention_usage(MR.RetentionWorking{}, Nil{}, Nil{}, Con{Budget.BudgetCount{0, 1}, Nil{}}, Con{Budget.BudgetCount{0, 2}, Nil{}}, Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 0}) == MR.RetentionUsage{Budget.BudgetFinite{Budget.BudgetCount{0, 515}}} : MR.Usage}


law retention_pool_overflow_does_not_fit:
  {Core.memory_retention_usage(MR.RetentionProfile{}, Con{MR.RetentionValue{"profile", Budget.BudgetCount{2097151, 4294967295}}, Nil{}}, Nil{}, Nil{}, Nil{}, Budget.zero(), Budget.zero()) == MR.RetentionUsage{Budget.BudgetOverflow{}} : MR.Usage}


law capture_equal_archive_pair_is_useful:
  {Core.capture_candidate(Caps.CapturePayload{"s", "archive", "present", "d", Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 0}, Nil{}}, Caps.CapturePayload{"t", "archive", "present", "d", Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 0}, Nil{}}, Con{"archive", Nil{}}, Budget.BudgetFinite{Budget.zero()}, Budget.BudgetCount{0, 1}) == Caps.CaptureCandidateReady{} : Caps.Candidate}


law capture_packed_representation_is_not_an_exact_local_target:
  {Core.capture_candidate(Caps.CapturePayload{"s", "archive", "present", "d", Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 0}, Nil{}}, Caps.CapturePayload{"t", "archive", "packed", "d", Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 0}, Nil{}}, Con{"archive", Nil{}}, Budget.BudgetFinite{Budget.zero()}, Budget.BudgetCount{0, 1}) == Caps.CaptureCandidateAbsent{} : Caps.Candidate}

law capture_reference_needs_evidence:
  {Core.capture_declaration("referenced", Budget.one(), Budget.zero(), Budget.one(), False{}) == False{} : Bool}

law capture_reference_presence_is_explicit:
  {Core.capture_observation("referenced", True{}, False{}) == "unexpectedly-present" : String}

law capture_excluded_child_does_not_pin_container:
  {Core.capture_excluded(True{}, False{}, True{}) == False{} : Bool}

law capture_assessment_unchanged_holds_rest:
  for budget: Bool
  {Core.capture_assessment(True{}, False{}, budget) == False{} : Bool}

law capture_assessment_budget_is_required:
  for changed: Bool
  {Core.capture_assessment(True{}, changed, False{}) == False{} : Bool}

law capture_released_terminal_child_is_not_active:
  {Core.capture_work_active("completed", False{}, False{}, True{}, False{}) == False{} : Bool}

law capture_release_does_not_release_active_child:
  {Core.capture_work_active("active", False{}, False{}, True{}, False{}) == True{} : Bool}

law capture_release_does_not_release_current_child:
  {Core.capture_work_active("completed", True{}, True{}, True{}, False{}) == True{} : Bool}

law capture_retained_role_is_active:
  {Core.capture_work_active("completed", False{}, True{}, True{}, True{}) == True{} : Bool}

law capture_unknown_work_state_is_active:
  {Core.capture_work_active("unknown", False{}, True{}, True{}, False{}) == True{} : Bool}

law capture_compaction_requires_prior_retirement:
  {Core.capture_compactable("present", "CaptureRetentionCandidateMeaning") == False{} : Bool}

law capture_compaction_requires_meaning_admission:
  {Core.capture_compactable("intentionally-retired", "CaptureRetentionKeepOriginal") == False{} : Bool}

law capture_compaction_preserves_exact_recovery:
  {Core.capture_compactable("referenced", "CaptureRetentionCandidateExact") == False{} : Bool}

law capture_compaction_of_retired_meaning_is_useful:
  {Core.capture_compactable("intentionally-retired", "CaptureRetentionCandidateMeaning") == True{} : Bool}

law capture_world_unknown_role_held:
  {Core.capture_world_released(True{}, True{}, False{}, True{}, True{}) == False{} : Bool}

law capture_world_released_is_useful:
  {Core.capture_world_released(True{}, True{}, True{}, True{}, True{}) == True{} : Bool}

law capture_world_pins_preserved:
  {Core.capture_lifecycle_protection("world", Budget.one(), True{}, True{}) == True{} : Bool}

law capture_authored_inside_world_preserved:
  {Core.capture_lifecycle_protection("authored", Budget.zero(), True{}, True{}) == True{} : Bool}

law capture_excluded_ancestor_protects_member:
  {Core.capture_excluded(False{}, True{}, False{}) == True{} : Bool}


law capture_pinned_payload_is_not_a_replacement:
  {Core.capture_candidate(Caps.CapturePayload{"s", "archive", "present", "d", Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 0}, Nil{}}, Caps.CapturePayload{"t", "archive", "present", "d", Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 1}, Nil{}}, Con{"archive", Nil{}}, Budget.BudgetFinite{Budget.zero()}, Budget.BudgetCount{0, 1}) == Caps.CaptureCandidateProtected{} : Caps.Candidate}


law capture_world_cannot_declare_packed_availability:
  {Core.capture_protected_availability("world", "packed") == False{} : Bool}


law capture_operation_state_components_are_protected:
  {Core.capture_protected_path(Con{"recipient-state", Nil{}}) == True{} : Bool}


law capture_regular_archive_metadata_is_useful:
  {Core.capture_observed_pair(Caps.CapturePayload{"s", "archive", "present", "d", Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 0}, Nil{}}, Caps.CapturePayload{"t", "archive", "present", "d", Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 0}, Nil{}}, Caps.CaptureFile{"d", Budget.BudgetCount{0, 1}, 420, Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 1}, 0, "{}"}, Caps.CaptureFile{"d", Budget.BudgetCount{0, 1}, 420, Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 1}, 0, "{}"}) == Caps.CapturePairReady{} : Caps.ObservedPair}


law capture_executable_requires_a_different_qualification:
  {Core.capture_observed_pair(Caps.CapturePayload{"s", "archive", "present", "d", Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 0}, Nil{}}, Caps.CapturePayload{"t", "archive", "present", "d", Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 0}, Nil{}}, Caps.CaptureFile{"d", Budget.BudgetCount{0, 1}, 493, Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 1}, 0, "{}"}, Caps.CaptureFile{"d", Budget.BudgetCount{0, 1}, 493, Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 1}, 0, "{}"}) == Caps.CapturePairExecutable{} : Caps.ObservedPair}


law capture_project_key_preserves_system_and_sort:
  for system: String
  for project: String
  for context: String
  for category: String
  {Core.capture_group(system, context, True{}, project, False{}, "", category) == Caps.CaptureRunGroup{system, True{}, project, False{}, "", category} : Caps.Group}


law capture_context_key_is_not_a_project_key:
  for system: String
  for context: String
  {Core.capture_group(system, context, False{}, "", False{}, "", "archive") == Caps.CaptureRunGroup{system, False{}, context, False{}, "", "archive"} : Caps.Group}


law capture_latest_two_uses_the_ordered_group:
  {Core.capture_select_group(Con{Caps.CaptureRun{"a", "completed", False{}, Budget.BudgetCount{0, 0}}, Con{Caps.CaptureRun{"b", "completed", False{}, Budget.BudgetCount{0, 0}}, Con{Caps.CaptureRun{"c", "completed", False{}, Budget.BudgetCount{0, 0}}, Nil{}}}}) == Con{"a", Con{"b", Nil{}}} : +List<String>}


law capture_current_run_survives_completed_history:
  {Core.capture_select_group(Con{Caps.CaptureRun{"completed", "completed", False{}, Budget.BudgetCount{0, 0}}, Con{Caps.CaptureRun{"current", "completed", True{}, Budget.BudgetCount{0, 0}}, Con{Caps.CaptureRun{"old", "completed", False{}, Budget.BudgetCount{0, 0}}, Nil{}}}}) == Con{"current", Nil{}} : +List<String>}


law capture_explicit_pin_survives_active_selection:
  {Core.capture_select_group(Con{Caps.CaptureRun{"active", "active", False{}, Budget.BudgetCount{0, 0}}, Con{Caps.CaptureRun{"old", "cancelled", False{}, Budget.BudgetCount{0, 1}}, Nil{}}}) == Con{"active", Con{"old", Nil{}}} : +List<String>}


law capture_empty_dependency_frontier_is_complete:
  for size: Budget.Count
  {Core.capture_dependency_demand(Core.capture_dependency_start(Nil{}, size)) == Caps.CaptureDepsReady{Nil{}} : Caps.DependencyDemand}


law capture_unknown_dependency_is_not_completed:
  for id: String
  for tail: +List<String>
  for selected: +List<String>
  for fuel: Budget.Count
  for dependencies: +List<String>
  {Core.capture_dependency_observe(Caps.CaptureDepsRequest{id, tail, selected, fuel}, False{}, dependencies) == Caps.CaptureDepsMissingState{id} : Caps.DependencyState}


law capture_dependency_budget_does_not_drop_pending_identity:
  {Core.capture_dependency_demand(Core.capture_dependency_start(Con{"a", Nil{}}, Budget.zero())) == Caps.CaptureDepsFailure{"exhausted", "a"} : Caps.DependencyDemand}


law capture_dependency_cycle_can_finish:
  {Core.capture_dependency_demand(Core.capture_dependency_observe(Caps.CaptureDepsRequest{"a", Nil{}, Con{"a", Nil{}}, Budget.BudgetCount{0, 1}}, True{}, Con{"a", Nil{}})) == Caps.CaptureDepsReady{Con{"a", Nil{}}} : Caps.DependencyDemand}


law capture_initial_generation_is_useful:
  {Core.capture_generation(Budget.BudgetCount{0, 1}, False{}, "", False{}, Budget.zero(), "") == Caps.CaptureGenerationReady{} : Caps.Generation}


law capture_last_exact_generation_is_useful:
  {Core.capture_generation(Budget.BudgetCount{2097151, 4294967295}, True{}, "d", True{}, Budget.BudgetCount{2097151, 4294967294}, "d") == Caps.CaptureGenerationReady{} : Caps.Generation}


law capture_exhausted_generation_cannot_wrap:
  for generation: Budget.Count
  {Core.capture_generation(generation, True{}, "d", True{}, Budget.BudgetCount{2097151, 4294967295}, "d") == Caps.CaptureGenerationExhausted{} : Caps.Generation}


law capture_matching_published_pointer_can_reconcile:
  {Core.capture_pointer("current", "before", "digest", "digest") == True{} : Bool}


law capture_other_pointer_cannot_be_rewound:
  {Core.capture_pointer("current", "before", "digest", "other") == False{} : Bool}


law capture_live_lock_cannot_be_reclaimed:
  for actual: String
  for expected: String
  for scope: String
  for target: String
  {Core.capture_lock_reclaim(actual, expected, scope, target, False{}) == False{} : Bool}


law capture_unbound_lock_cannot_be_reclaimed:
  {Core.capture_lock_reclaim("", "", "scope", "scope", True{}) == False{} : Bool}


law capture_complete_receipt_requires_exact_coverage:
  {Core.capture_receipt("complete", Budget.zero(), Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 1}) == Caps.CaptureReceiptConflict{} : Caps.Receipt}


law capture_incomplete_receipt_remains_uncertain:
  for completed: Budget.Count
  for files: Budget.Count
  for expected: Budget.Count
  {Core.capture_receipt("incomplete", completed, files, expected) == Caps.CaptureReceiptUnknown{} : Caps.Receipt}


law capture_complete_receipt_can_replay:
  {Core.capture_receipt("complete", Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 1}) == Caps.CaptureReceiptReplay{} : Caps.Receipt}


law capture_confirmed_live_custody_is_useful:
  {Core.capture_custody(True{}, True{}, True{}, Budget.BudgetCount{0, 1}, Budget.zero()) == True{} : Bool}


law capture_unknown_writer_prevents_custody:
  {Core.capture_custody(True{}, True{}, True{}, Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 1}) == False{} : Bool}


law capture_initial_header_has_no_previous_identity:
  {Core.capture_manifest_header(Budget.BudgetCount{0, 1}, True{}) == False{} : Bool}


law capture_cost_overflow_remains_explicit:
  {Core.capture_sum(Con{Budget.BudgetCount{2097151, 4294967295}, Con{Budget.BudgetCount{0, 1}, Nil{}}}) == Budget.BudgetOverflow{} : Budget.Amount}


law storage_current_kernel_is_recognized:
  {Core.storage_format("kernel", Budget.BudgetCount{0, 2}) == Storage.StorageCurrent{} : Storage.Format}


law storage_legacy_memory_requires_conversion:
  {Core.storage_format("memory", Budget.BudgetCount{0, 2}) == Storage.StorageLegacy{} : Storage.Format}


law storage_unknown_format_does_not_initialize:
  {Core.storage_format("kernel", Budget.BudgetCount{0, 99}) == Storage.StorageUnsupported{} : Storage.Format}


law storage_missing_journal_is_not_a_migration_hold:
  for version: Budget.Count
  for stage: String
  {Core.storage_ready(False{}, version, stage) == True{} : Bool}


law storage_verified_is_not_service_completion:
  {Core.storage_ready(True{}, Budget.BudgetCount{0, 1}, "verified") == False{} : Bool}


law storage_supported_plan_can_convert:
  {Core.storage_plan_formats(Budget.BudgetCount{0, 1}, True{}, Budget.BudgetCount{0, 2}, Budget.BudgetCount{0, 2}, Budget.BudgetCount{0, 3}) == Storage.StoragePlanReady{} : Storage.PlanFormats}


law storage_historical_target_requires_its_reader:
  {Core.storage_plan_formats(Budget.BudgetCount{0, 1}, True{}, Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 2}, Budget.BudgetCount{0, 2}) == Storage.StoragePlanHistorical{} : Storage.PlanFormats}


law storage_changed_source_needs_recorded_conversion:
  {Core.storage_source_format(True{}, Budget.BudgetCount{0, 2}, True{}, Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 2}, False{}) == False{} : Bool}


law storage_recorded_target_supports_forward_recovery:
  {Core.storage_source_format(True{}, Budget.BudgetCount{0, 2}, True{}, Budget.BudgetCount{0, 1}, Budget.BudgetCount{0, 2}, True{}) == True{} : Bool}


law storage_cancellation_request_keeps_effect_custody:
  {Core.storage_execution_hold(Run.RunCancelling{}) == True{} : Bool}


law storage_uncertain_execution_keeps_effect_custody:
  {Core.storage_execution_hold(Run.RunUncertain{}) == True{} : Bool}


law storage_pending_same_plan_can_resume:
  {Core.storage_journal(True{}, Budget.BudgetCount{0, 1}, "plan", "plan", "backed-up") == Storage.StorageJournalResume{} : Storage.Journal}


law storage_pending_other_plan_cannot_replace_custody:
  {Core.storage_journal(True{}, Budget.BudgetCount{0, 1}, "old", "new", "verified") == Storage.StorageJournalConflict{} : Storage.Journal}


law storage_complete_old_plan_can_be_archived:
  {Core.storage_journal(True{}, Budget.BudgetCount{0, 1}, "old", "new", "complete") == Storage.StorageJournalArchive{} : Storage.Journal}


law storage_complete_same_plan_can_replay:
  {Core.storage_journal(True{}, Budget.BudgetCount{0, 1}, "plan", "plan", "complete") == Storage.StorageJournalReplay{} : Storage.Journal}


law storage_unknown_journal_version_never_becomes_complete:
  for actual: String
  for expected: String
  {Core.storage_journal(True{}, Budget.BudgetCount{0, 99}, actual, expected, "complete") == Storage.StorageJournalUnsupported{} : Storage.Journal}


law storage_legacy_receipt_does_not_invent_cancellation:
  {Core.storage_memory_receipt("cancelled") == False{} : Bool}


law storage_legacy_dispatch_preserves_unknown:
  {Core.storage_memory_dispatch("unknown") == True{} : Bool}


law storage_enrollment_remains_bound_to_its_session:
  {Core.storage_enrollment("other", "planned", "key", "key", True{}) == False{} : Bool}


law storage_enrollment_exact_binding_is_useful:
  {Core.storage_enrollment("planned", "planned", "key", "key", True{}) == True{} : Bool}


law storage_unknown_memory_custody_is_preservable_only_when_selected:
  {Core.storage_labor(True{}, Budget.BudgetCount{0, 1}, True{}, True{}, "memory") == True{} : Bool}


law storage_other_labor_is_not_memory_custody:
  {Core.storage_labor(True{}, Budget.BudgetCount{0, 1}, True{}, True{}, "guidance") == False{} : Bool}


law storage_initialization_has_a_useful_forward_path:
  {Core.storage_initialization(True{}, True{}, Budget.one(), "memory", "verified", "system", "system", "plan", "plan") == True{} : Bool}


law storage_initialization_cannot_replace_an_existing_source:
  {Core.storage_initialization(False{}, True{}, Budget.one(), "memory", "verified", "system", "system", "plan", "plan") == False{} : Bool}


law storage_initialization_requires_its_own_plan:
  {Core.storage_initialization(True{}, True{}, Budget.one(), "memory", "verified", "system", "system", "other", "plan") == False{} : Bool}


law storage_initialization_waits_for_verified_conversion:
  {Core.storage_initialization(True{}, True{}, Budget.one(), "memory", "converted", "system", "system", "plan", "plan") == False{} : Bool}

law capture_retention_protected_is_kept:
  for guarantee: String
  for policy: Bool
  {Core.capture_retention(guarantee, True{}, False{}, policy, True{}, True{}, True{}, True{}, True{}, True{}, True{}) == Caps.CaptureRetentionKeepProtected{} : Caps.Retention}

law capture_retention_active_is_kept:
  for guarantee: String
  for policy: Bool
  {Core.capture_retention(guarantee, False{}, True{}, policy, True{}, True{}, True{}, True{}, True{}, True{}, True{}) == Caps.CaptureRetentionKeepActive{} : Caps.Retention}

law capture_retention_original_is_kept:
  for policy: Bool
  for coverage: Bool
  {Core.capture_retention("original", False{}, False{}, policy, True{}, True{}, coverage, True{}, True{}, True{}, True{}) == Caps.CaptureRetentionKeepOriginal{} : Caps.Retention}

law capture_retention_unknown_mode_is_deferred:
  {Core.capture_retention("future", False{}, False{}, True{}, True{}, True{}, True{}, True{}, True{}, True{}, True{}) == Caps.CaptureRetentionDeferUnsupported{} : Caps.Retention}

law capture_retention_requires_policy:
  {Core.capture_retention("exact", False{}, False{}, False{}, True{}, True{}, True{}, True{}, True{}, True{}, True{}) == Caps.CaptureRetentionDeferPolicy{} : Caps.Retention}

law capture_retention_incomplete_consumers_are_deferred:
  {Core.capture_retention("exact", False{}, False{}, True{}, True{}, True{}, False{}, True{}, True{}, True{}, True{}) == Caps.CaptureRetentionDeferConsumers{} : Caps.Retention}

law capture_retention_exact_requires_recovery:
  {Core.capture_retention("exact", False{}, False{}, True{}, True{}, True{}, True{}, True{}, True{}, False{}, True{}) == Caps.CaptureRetentionDeferRecovery{} : Caps.Retention}

law capture_retention_meaning_requires_loss_acknowledgment:
  {Core.capture_retention("meaning", False{}, False{}, True{}, True{}, True{}, True{}, True{}, True{}, False{}, False{}) == Caps.CaptureRetentionDeferLoss{} : Caps.Retention}

law capture_retention_exact_candidate_is_useful:
  {Core.capture_retention("exact", False{}, False{}, True{}, True{}, True{}, True{}, True{}, True{}, True{}, False{}) == Caps.CaptureRetentionCandidateExact{} : Caps.Retention}

law capture_retention_rebuild_candidate_is_useful:
  {Core.capture_retention("rebuild", False{}, False{}, True{}, True{}, True{}, True{}, True{}, True{}, False{}, True{}) == Caps.CaptureRetentionCandidateRebuild{} : Caps.Retention}

law capture_retention_meaning_candidate_is_useful:
  {Core.capture_retention("meaning", False{}, False{}, True{}, True{}, True{}, True{}, True{}, True{}, False{}, True{}) == Caps.CaptureRetentionCandidateMeaning{} : Caps.Retention}

law capture_scoped_admission_allows_unrelated_revision:
  {Core.capture_admission(True{}, False{}, True{}, True{}, True{}, True{}, True{}) == True{} : Bool}

law capture_scoped_admission_refuses_revocation:
  for revision: Bool
  {Core.capture_admission(True{}, revision, False{}, True{}, True{}, True{}, True{}) == False{} : Bool}

law capture_legacy_admission_keeps_revision_fence:
  {Core.capture_admission(False{}, False{}, True{}, True{}, True{}, True{}, True{}) == False{} : Bool}

law capture_closed_admission_refuses:
  for scoped: Bool
  {Core.capture_admission(scoped, True{}, True{}, True{}, True{}, True{}, False{}) == False{} : Bool}

law capture_policy_activation_advances_authority:
  {Core.capture_authority_change("policy.activate") == True{} : Bool}

law capture_unrelated_graph_preserves_authority:
  {Core.capture_authority_change("graph.transact") == False{} : Bool}

law capture_original_support_is_required:
  for evidence: Bool
  for limitations: Bool
  {Core.capture_support_required("original", evidence, limitations) == True{} : Bool}

law capture_historical_support_needs_evidence:
  {Core.capture_support_required("historical", False{}, True{}) == True{} : Bool}

law capture_historical_support_needs_limitations:
  {Core.capture_support_required("historical", True{}, False{}) == True{} : Bool}

law capture_historical_support_can_be_qualified:
  {Core.capture_support_required("historical", True{}, True{}) == False{} : Bool}

law capture_protected_is_a_required_root:
  for guarantee: String
  for support: Bool
  {Core.capture_required_root(True{}, guarantee, support) == True{} : Bool}

law capture_original_is_a_required_root:
  for support: Bool
  {Core.capture_required_root(False{}, "original", support) == True{} : Bool}

law capture_required_support_is_a_root:
  for guarantee: String
  {Core.capture_required_root(False{}, guarantee, True{}) == True{} : Bool}

law capture_unknown_preservation_is_a_root:
  {Core.capture_required_root(False{}, "future", False{}) == True{} : Bool}

law capture_unselected_file_is_a_root:
  {Core.capture_dependency_root(False{}, False{}, False{}, Caps.CaptureRetentionCandidateMeaning{}) == True{} : Bool}

law capture_deferred_file_is_a_root:
  {Core.capture_dependency_root(False{}, False{}, True{}, Caps.CaptureRetentionDeferEvidence{}) == True{} : Bool}

law capture_selected_reducible_file_is_not_a_root:
  {Core.capture_dependency_root(False{}, False{}, True{}, Caps.CaptureRetentionCandidateMeaning{}) == False{} : Bool}

law capture_required_container_is_a_root:
  for selected: Bool
  {Core.capture_dependency_root(True{}, True{}, selected, Caps.CaptureRetentionCandidateMeaning{}) == True{} : Bool}

law capture_active_container_is_a_root:
  {Core.capture_dependency_root(False{}, True{}, False{}, Caps.CaptureRetentionKeepActive{}) == True{} : Bool}

law capture_dependency_admission_preserves_deferral:
  for required: Bool
  {Core.capture_retention_dependencies(Caps.CaptureRetentionDeferEvidence{}, required) == Caps.CaptureRetentionDeferEvidence{} : Caps.Retention}

law capture_dependency_admission_blocks_needed_candidate:
  {Core.capture_retention_dependencies(Caps.CaptureRetentionCandidateMeaning{}, True{}) == Caps.CaptureRetentionDeferDependencies{} : Caps.Retention}

law capture_dependency_admission_preserves_useful_candidate:
  {Core.capture_retention_dependencies(Caps.CaptureRetentionCandidateMeaning{}, False{}) == Caps.CaptureRetentionCandidateMeaning{} : Caps.Retention}


law housekeeping_protection_precedes_policy:
  for policy: Bool
  {Core.housekeeping_decision("staging", True{}, False{}, True{}, True{}, True{}, False{}, False{}, policy, True{}, True{}) == HK.HousekeepingKeepProtected{} : HK.Decision}

law housekeeping_selected_environment_is_kept:
  {Core.housekeeping_decision("environment", False{}, True{}, True{}, True{}, True{}, False{}, False{}, True{}, True{}, True{}) == HK.HousekeepingKeepSelected{} : HK.Decision}

law housekeeping_terminal_staging_can_be_reduced:
  {Core.housekeeping_decision("staging", False{}, True{}, True{}, True{}, True{}, False{}, False{}, True{}, True{}, True{}) == HK.HousekeepingCandidate{} : HK.Decision}

law housekeeping_incomplete_frontier_defers:
  {Core.housekeeping_decision("staging", False{}, False{}, True{}, True{}, False{}, False{}, False{}, True{}, True{}, True{}) == HK.HousekeepingDeferCoverage{} : HK.Decision}

law housekeeping_unknown_loss_defers:
  {Core.housekeeping_decision("staging", False{}, False{}, True{}, True{}, True{}, False{}, False{}, True{}, True{}, False{}) == HK.HousekeepingDeferLoss{} : HK.Decision}

law housekeeping_readers_defer_cutover:
  {Core.housekeeping_decision("staging", False{}, False{}, True{}, True{}, True{}, False{}, True{}, True{}, True{}, True{}) == HK.HousekeepingDeferReaders{} : HK.Decision}

law housekeeping_retiring_blocks_new_reader:
  for held: Bool
  {Core.housekeeping_acquire(held, False{}, True{}, False{}) == False{} : Bool}

law housekeeping_independent_reader_is_useful:
  {Core.housekeeping_acquire(True{}, False{}, False{}, False{}) == True{} : Bool}

law housekeeping_original_obligation_is_a_root:
  for role: String
  for selected: Bool
  for terminal: Bool
  {Core.housekeeping_index_root(role, selected, terminal, True{}) == True{} : Bool}

law housekeeping_terminal_staging_is_not_an_implicit_root:
  for selected: Bool
  {Core.housekeeping_index_root("staging", selected, True{}, False{}) == False{} : Bool}

law housekeeping_support_is_an_independent_root:
  {Core.housekeeping_use_root("support") == True{} : Bool}

law housekeeping_pin_is_an_independent_root:
  {Core.housekeeping_use_root("pin") == True{} : Bool}

law housekeeping_mention_is_not_a_root:
  {Core.housekeeping_use_root("mention") == False{} : Bool}

law housekeeping_pressure_enters_at_low:
  for active: Bool
  {Core.housekeeping_pressure(active, Budget.BudgetCount{0, 10}, Budget.BudgetCount{0, 10}, Budget.BudgetCount{0, 20}) == True{} : Bool}

law housekeeping_pressure_clears_at_target:
  for active: Bool
  {Core.housekeeping_pressure(active, Budget.BudgetCount{0, 20}, Budget.BudgetCount{0, 10}, Budget.BudgetCount{0, 20}) == False{} : Bool}

law housekeeping_pressure_middle_preserves_state:
  for active: Bool
  {Core.housekeeping_pressure(active, Budget.BudgetCount{0, 15}, Budget.BudgetCount{0, 10}, Budget.BudgetCount{0, 20}) == active : Bool}

# Managed work: current rules supplement frozen historical interfaces.

law composition_refusal_preserves:
  for old: String
  for candidate: String
  {Core.composition_publish(False{}, old, candidate) == old : String}

law composition_missing_basis_refuses:
  for key: String
  for revision: String
  {Core.composition_fresh(Con{Compose.Version{key, revision}, Nil{}}, Nil{}) == False{} : Bool}

law composition_conflicting_observations_refuse:
  {Core.composition_fresh(Con{Compose.Version{"source", "one"}, Nil{}}, Con{Compose.Version{"source", "one"}, Con{Compose.Version{"source", "two"}, Nil{}}}) == False{} : Bool}

law managed_explicit_off_wins:
  for kind: String
  for authenticated: Bool
  for policy: Bool
  for capability: Bool
  for budget: Bool
  {Core.managed_enrollment(kind, authenticated, policy, True{}, capability, budget) == "off-explicit" : String}

law managed_internal_is_excluded:
  for authenticated: Bool
  for policy: Bool
  for capability: Bool
  for budget: Bool
  {Core.managed_enrollment("internal", authenticated, policy, False{}, capability, budget) == "excluded-kind" : String}

law managed_ordinary_session_is_useful:
  {Core.managed_enrollment("work", True{}, True{}, False{}, True{}, True{}) == "enabled" : String}

law managed_origin_is_not_identity:
  {Core.managed_attachment(0, 0, True{}, True{}) == "origin-hint" : String}

law managed_writer_conflict_is_scoped:
  {Core.managed_participation(True{}, True{}, True{}, True{}) == "resource-conflict" : String}

law managed_stale_head_preserves_basis:
  for evidence: Bool
  for history: Bool
  {Core.managed_head(True{}, False{}, evidence, history) == "stale-basis" : String}

law managed_head_needs_history:
  {Core.managed_head(True{}, True{}, True{}, False{}) == "history-required" : String}

law managed_compaction_does_not_seal:
  for terminal: Bool
  for condition: Bool
  for budget: Bool
  {Core.managed_review("context-compacted", terminal, condition, budget) == "irrelevant-event" : String}

law managed_real_review_is_useful:
  {Core.managed_review("run-sealed", True{}, True{}, True{}) == "review-queued" : String}

law managed_profile_source_is_not_transient:
  for profile: String
  for state: String
  for secondary: String
  for count: U32
  for required: Bool
  {Core.managed_profile(profile, state, secondary, count, "source", required) == "role-held" : String}

law managed_profile_client_is_not_build_terminal:
  {Core.managed_profile("gradle-java", "client", "", 1, "staging", False{}) == "profile-condition-held" : String}

law managed_profile_accepted_is_not_verified:
  {Core.managed_profile("edge-deployment", "accepted", "", 1, "staging", False{}) == "profile-condition-held" : String}

law managed_profile_known_command_is_useful:
  {Core.managed_profile("native-command", "none", "", 0, "staging", False{}) == "declaration-current" : String}

law managed_mention_is_historical:
  {Core.managed_edge("mention") == "historical" : String}

law managed_support_remains_required:
  {Core.managed_edge("original") == "required" : String}

law managed_unknown_edge_is_not_free:
  {Core.managed_edge("unrecognized") == "unknown" : String}

law managed_incomplete_roots_cannot_collect:
  for saved: Bool
  for undo: Bool
  for plan: Bool
  for active: Bool
  for recovery: Bool
  {Core.managed_collectible(False{}, saved, undo, plan, active, recovery) == False{} : Bool}

law managed_plan_is_a_root:
  {Core.managed_collectible(True{}, False{}, False{}, True{}, False{}, False{}) == False{} : Bool}

law managed_settled_collection_is_useful:
  {Core.managed_collectible(True{}, False{}, False{}, False{}, False{}, False{}) == True{} : Bool}

law managed_missing_receipt_is_unknown:
  {Core.managed_finalization(True{}, True{}, False{}, True{}) == "unknown" : String}

law managed_known_success_is_useful:
  {Core.managed_finalization(True{}, True{}, True{}, True{}) == "complete" : String}

law managed_explicit_reopen_is_useful:
  {Core.managed_reopen(True{}, True{}, True{}, True{}, True{}, True{}) == "ready" : String}

law managed_criteria_change_needs_admission:
  for history: Bool
  {Core.managed_reopen(True{}, True{}, True{}, True{}, False{}, history) == "criteria-change-unadmitted" : String}

law managed_unknown_handoff_keeps_custody:
  {Core.managed_handoff(True{}, True{}, True{}, True{}, True{}) == "custody-held" : String}

law managed_released_handoff_is_useful:
  {Core.managed_handoff(True{}, True{}, True{}, False{}, True{}) == "ready" : String}

law managed_preservation_is_not_waived:
  for readers: Bool
  for capacity: Bool
  {Core.managed_admission(True{}, True{}, True{}, False{}, readers, capacity) == "preservation-held" : String}

law managed_native_candidate_is_useful:
  {Core.managed_admission(True{}, True{}, True{}, True{}, False{}, True{}) == "native-candidate" : String}

law matrix_missing_prerequisite:
  {Core.matrix_complete(True{}, True{}, True{}, True{}, False{}) == False{} : Bool}

law matrix_all_gates:
  {Core.matrix_complete(True{}, True{}, True{}, True{}, True{}) == True{} : Bool}

law matrix_context_alone:
  {Core.matrix_revisit(False{}, False{}) == False{} : Bool}

law matrix_downstream:
  {Core.matrix_revisit(False{}, True{}) == True{} : Bool}

law selection_late:
  {Core.selection_current(True{}, True{}, True{}, False{}, True{}) == False{} : Bool}

law selection_complete:
  {Core.selection_current(True{}, True{}, True{}, True{}, True{}) == True{} : Bool}

law notice_denied:
  {Core.notice_action(False{}, True{}, True{}, False{}, True{}) == "unavailable" : String}

law notice_regressed:
  {Core.notice_action(True{}, False{}, True{}, True{}, True{}) == "refresh" : String}

law notice_untracked:
  {Core.notice_action(True{}, True{}, False{}, True{}, False{}) == "unknown" : String}

law notice_repeat:
  {Core.notice_action(True{}, True{}, True{}, True{}, True{}) == "quiet" : String}

law notice_lost:
  {Core.notice_action(True{}, True{}, True{}, False{}, True{}) == "withdrawn" : String}

law notice_amended:
  {Core.notice_action(True{}, True{}, True{}, False{}, False{}) == "changed" : String}

law challenge_missing_receiver:
  {Core.challenge_result(False{}, False{}, False{}, True{}, True{}) == "propose" : String}

law challenge_extra:
  {Core.challenge_result(True{}, True{}, False{}, False{}, True{}) == "propose" : String}

law challenge_gap:
  {Core.challenge_result(True{}, False{}, False{}, False{}, True{}) == "unresolved" : String}

law challenge_conflict:
  {Core.challenge_result(True{}, False{}, False{}, True{}, False{}) == "propose" : String}

law challenge_agree:
  {Core.challenge_result(True{}, False{}, False{}, True{}, True{}) == "quiet" : String}

law observation_disputed:
  {Core.observation_use(False{}, True{}, True{}, True{}, True{}) == "disputed" : String}

law observation_missing:
  {Core.observation_use(True{}, False{}, True{}, True{}, True{}) == "unknown" : String}

law observation_criterion:
  {Core.observation_use(True{}, True{}, True{}, True{}, False{}) == "reconsider" : String}

law observation_recipe:
  {Core.observation_use(True{}, True{}, True{}, False{}, True{}) == "recheck" : String}

law observation_same:
  {Core.observation_use(True{}, True{}, True{}, True{}, True{}) == "matches" : String}

law exercise_without_control:
  {Core.exercise_ready(True{}, True{}, True{}, False{}, True{}) == False{} : Bool}

law exercise_reviewed:
  {Core.exercise_ready(True{}, True{}, True{}, True{}, True{}) == True{} : Bool}

law runtime_different_receiver:
  {Core.runtime_report(True{}, True{}, True{}, False{}, True{}) == "unknown" : String}

law runtime_known:
  {Core.runtime_report(True{}, True{}, True{}, True{}, True{}) == "active" : String}

law runtime_off:
  {Core.runtime_report(True{}, True{}, True{}, True{}, False{}) == "inactive" : String}

law brief_requires_membership:
  {Core.brief_action(False{}, True{}, True{}, True{}, True{}) == False{} : Bool}

law brief_holds_pending:
  {Core.brief_action(True{}, True{}, True{}, False{}, True{}) == False{} : Bool}

law support_after_recording:
  {Core.support_contested(True{}, True{}, Core.Rank{0, 1}, Core.Rank{0, 2}) == True{} : Bool}

law support_without_survivor:
  {Core.support_contested(False{}, True{}, Core.Rank{0, 2}, Core.Rank{0, 1}) == True{} : Bool}

law support_reviewed_again:
  {Core.support_contested(True{}, True{}, Core.Rank{0, 2}, Core.Rank{0, 1}) == False{} : Bool}

law support_no_assertions:
  {Core.support_contested(False{}, False{}, Core.Rank{0, 2}, Core.Rank{0, 0}) == False{} : Bool}

law brief_current:
  {Core.brief_action(True{}, True{}, True{}, True{}, True{}) == True{} : Bool}

law guard_current:
  {Core.guard_basis(True{}, True{}, True{}, True{}, True{}) == True{} : Bool}

law guard_historical:
  {Core.guard_basis(False{}, True{}, True{}, True{}, True{}) == False{} : Bool}

law guard_context_deadline:
  {Core.guard_basis(True{}, False{}, True{}, True{}, True{}) == False{} : Bool}

law guard_policy_deadline:
  {Core.guard_basis(True{}, True{}, False{}, True{}, True{}) == False{} : Bool}

law guard_grant_expiry:
  {Core.guard_basis(True{}, True{}, True{}, False{}, True{}) == False{} : Bool}

law guard_observes_clock:
  {Core.guard_basis(True{}, True{}, True{}, True{}, False{}) == False{} : Bool}

law association_retired:
  {Core.association_view(False{}, True{}, True{}, True{}, True{}) == "closed" : String}

law association_blind:
  {Core.association_view(True{}, False{}, True{}, True{}, True{}) == "unavailable" : String}

law association_changed:
  {Core.association_view(True{}, True{}, False{}, True{}, True{}) == "refresh" : String}

law association_expired:
  {Core.association_view(True{}, True{}, True{}, False{}, True{}) == "refresh" : String}

law association_gap:
  {Core.association_view(True{}, True{}, True{}, True{}, False{}) == "selection-only" : String}

law association_witness:
  {Core.association_view(True{}, True{}, True{}, True{}, True{}) == "associated" : String}

law workspace_restricted:
  {Core.workspace_link(False{}, True{}, True{}, True{}, True{}) == "restricted" : String}

law workspace_unassigned:
  {Core.workspace_link(True{}, False{}, True{}, True{}, False{}) == "unassigned" : String}

law workspace_linked:
  {Core.workspace_link(True{}, True{}, False{}, True{}, False{}) == "linked" : String}

law workspace_related:
  {Core.workspace_link(True{}, True{}, True{}, False{}, True{}) == "related" : String}

law workspace_shared:
  {Core.workspace_link(True{}, True{}, True{}, True{}, True{}) == "shared" : String}

law workspace_direct:
  {Core.workspace_link(True{}, True{}, True{}, True{}, False{}) == "direct" : String}
