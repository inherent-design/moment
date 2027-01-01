import Base
import ./semantics.bend as Core
import ./accounting.bend as Budget
import ./LAWS.bend as Laws

def Laws.cohort_snapshot_mismatch(current, budget, cursor, total):
  {==}

def Laws.cohort_exhaustion_is_yielded():
  {==}

def Laws.cohort_authority_change_needs_recovery():
  {==}

def Laws.cohort_progress_is_useful():
  {==}

def Laws.cohort_backoff_is_bounded():
  {==}

def Laws.deny_precedence(permits):
  {==}

def Laws.unknown_deny_blocks_permit():
  {==}

def Laws.positive_permit():
  {==}

def Laws.withdrawn_final(same_digest):
  {==}

def Laws.missing_support_refused(same_digest, support):
  {==}

def Laws.supported_withdrawal():
  {==}

def Laws.withdrawal_idempotent():
  {==}

def Laws.revoked_grant_unavailable(expiry_present, expiry, now):
  {==}

def Laws.unexpired_grant_available(expiry, now):
  {==}

def Laws.uncertain_claim_refused():
  {==}

def Laws.claim_requires_current_authority():
  {==}

def Laws.retry_requires_current_authority():
  {==}

def Laws.leased_effect_needs_dispatch():
  {==}

def Laws.cancelling_accepts_real_success():
  {==}

def Laws.queued_cancel_needs_no_effect():
  {==}

def Laws.unsupported_relation_is_absent(context):
  {==}

def Laws.missing_temporal_frame_is_context(context):
  {==}

def Laws.single_edge_is_usable():
  {==}

def Laws.bound_identity_not_operator():
  {==}

def Laws.delegated_schema_remains_operator_only():
  {==}

def Laws.open_without_evidence_is_usable():
  {==}

def Laws.terminal_incident_cannot_reopen():
  {==}

def Laws.closed_context_can_reconcile():
  {==}

def Laws.word_carry_is_exact():
  {==}

def Laws.unsafe_sum_is_overflow():
  {==}

def Laws.overflow_never_fits():
  {==}

def Laws.empty_balance_is_usable():
  {==}

def Laws.word_borrow_is_exact():
  {==}

def Laws.negative_difference_refused():
  {==}

def Laws.live_lease_is_usable():
  {==}

def Laws.missing_clock_frame_expires(wall, wall_end, mono, mono_end):
  {==}

def Laws.terminal_clock_is_inert():
  {==}

def Laws.exhausted_fence_refused():
  {==}

def Laws.cancellation_blocks_retry():
  {==}

def Laws.zero_calendar_gap_is_usable():
  {==}

def Laws.calendar_overflow_refused():
  {==}

def Laws.unknown_usage_advertises_no_capacity():
  {==}

def Laws.completed_schedule_cannot_cancel():
  {==}

def Laws.word_self_compare(n, value):
  match n:
    case 0n:
      {==}
    case 1n+p:
      match value:
        case WCon{False{}, tail}:
          Equal.cong(Cmp, Cmp, value => Word.cmp.fin(False{}, False{}, value), Word.cmp(p, tail, tail), EQ{}, Laws.word_self_compare(p, tail))
        case WCon{True{}, tail}:
          Equal.cong(Cmp, Cmp, value => Word.cmp.fin(True{}, True{}, value), Word.cmp(p, tail, tail), EQ{}, Laws.word_self_compare(p, tail))

def Laws.count_self_equal(value):
  match value:
    case Budget.BudgetCount{U32{high}, U32{low}}:
      Equal.trans(Bool,
        Bool.and(Cmp.is_eq(Word.cmp(32n, high, high)), Cmp.is_eq(Word.cmp(32n, low, low))),
        Cmp.is_eq(Word.cmp(32n, low, low)), True{},
        Equal.cong(Cmp, Bool, value => Bool.and(Cmp.is_eq(value), Cmp.is_eq(Word.cmp(32n, low, low))), Word.cmp(32n, high, high), EQ{}, Laws.word_self_compare(32n, high)),
        Equal.cong(Cmp, Bool, Cmp.is_eq, Word.cmp(32n, low, low), EQ{}, Laws.word_self_compare(32n, low)))

def Laws.cancelled_schedule_never_ready(activity):
  {==}

def Laws.blocked_schedule_rests(activity):
  Equal.cong(Bool, Bool, value => Bool.and(Bool.not(value), Bool.or(Bool.and(Bool.not(Budget.le(activity, Budget.zero())), True{}), True{})), Budget.equal(activity, activity), True{}, Laws.count_self_equal(activity))

def Laws.full_queue_keeps_cursor(previous, sequence, activity, old_edge):
  {==}

def Laws.repeated_edge_does_not_fire():
  {==}

def Laws.failed_capacity_retains_rise():
  {==}

def Laws.missing_ancestry_is_unknown(id, context, schedule):
  {==}

def Laws.empty_ancestry_is_independent():
  {==}

def Laws.observed_policy_permits_compatible_match():
  {==}

def Laws.missing_policy_remains_unknown():
  {==}

def Laws.unresolved_policy_remains_unknown():
  {==}

def Laws.denied_policy_is_ineligible():
  {==}

def Laws.policy_cannot_erase_incompatibility(unmet, policy):
  {==}

def Laws.required_evidence_needs_source():
  {==}

def Laws.optional_evidence_is_usable():
  {==}

def Laws.unreadable_advertisement_is_absent(advertised, requested):
  {==}

def Laws.capability_retention_is_bounded():
  {==}

def Laws.live_provider_can_publish(input, output, features):
  {==}

def Laws.missing_origin_hides_execution(principal, chain):
  {==}

def Laws.absent_deadline_is_usable(expiry, now):
  {==}

def Laws.exhausted_query_budget_is_final(cost):
  {==}

def Laws.empty_query_budget_refuses_an_observation():
  {==}

def Laws.exact_last_observation_is_usable():
  {==}

def Laws.oversized_query_snapshot_is_unknown():
  {==}

def Laws.bounded_query_snapshot_is_usable():
  {==}

def Laws.withdrawn_authorization_support_is_inactive(visible):
  {==}

def Laws.restricted_missing_proof_is_unknown():
  {==}

def Laws.visible_positive_proof_is_usable(operator):
  {==}

def Laws.exhausted_relationship_query_is_unknown(edges, source, destination, hops, operator):
  {==}

def Laws.endpoint_identity_is_not_a_path(source):
  {==}

def Laws.observed_relationship_is_usable():
  {==}

def Laws.oversized_role_count_is_above_bound():
  {==}

def Laws.oversized_role_count_cannot_wrap():
  {==}

def Laws.root_projection_is_usable():
  {==}

def Laws.schema_grouping_needs_visible_schema():
  {==}

def Laws.support_children_are_not_projection_fields():
  {==}

def Laws.projection_limit_cannot_expand(paths, grouped):
  {==}

def Laws.empty_proposal_is_not_work():
  {==}

def Laws.stale_proposal_cannot_admit(changes, executions):
  {==}

def Laws.fresh_proposal_is_usable():
  {==}

def Laws.proposal_cannot_alias_its_change():
  {==}

def Laws.terminal_proposal_cannot_commit(revision, policy):
  {==}

def Laws.stale_commit_cannot_rebase():
  {==}

def Laws.current_proposal_can_commit():
  {==}

def Laws.repeated_plan_identity_is_refused():
  {==}

def Laws.plan_cannot_cross_incidents():
  {==}

def Laws.missing_bound_grant_is_not_selection(submitted, bound):
  {==}

def Laws.matching_bound_grant_is_usable():
  {==}

def Laws.unsupported_transition_branch_is_hidden():
  {==}

def Laws.reserved_schema_needs_installed_definition(submitted, actual):
  {==}

def Laws.matching_user_schema_is_usable():
  {==}

def Laws.unknown_rule_binding_is_refused():
  {==}

def Laws.future_reaction_source_is_unavailable():
  {==}

def Laws.invisible_reaction_event_is_not_a_trigger(kind, types):
  {==}

def Laws.eventless_reaction_is_usable():
  {==}

def Laws.missing_named_event_is_not_eventless():
  {==}

def Laws.matched_reaction_preserves_its_result(value):
  {==}

def Laws.false_does_not_resolve_unknown_reaction():
  {==}

def Laws.positive_reaction_can_resolve_unknown():
  {==}

def Laws.empty_reaction_has_no_candidate():
  {==}

def Laws.high_sequence_order_stays_exact():
  {==}

def Laws.mailbox_body_is_not_generic_detail(kind, roles, incident, scope, dependencies):
  {==}

def Laws.absent_incident_hides_message(recipient, principal):
  {==}

def Laws.summary_last_byte_is_usable():
  {==}

def Laws.full_mailbox_refuses_new_message(bytes, incident, scope, live):
  {==}

def Laws.response_requires_named_request(incident, principal, recipient):
  {==}

def Laws.matching_reply_still_needs_visibility():
  {==}

def Laws.acknowledged_mail_is_not_implicitly_selected():
  {==}

def Laws.unacknowledged_mail_is_selected(include_acknowledged):
  match include_acknowledged:
    case False{}:
      {==}
    case True{}:
      {==}

def Laws.empty_template_support_is_not_authority(record, issuers):
  {==}

def Laws.withdrawn_template_is_not_instruction(visible):
  {==}

def Laws.current_template_support_is_usable():
  {==}

def Laws.malformed_template_slots_refuse(count, expected, declared, optional, markers):
  {==}

def Laws.fitting_prompt_keeps_required_evidence(candidates):
  {==}

def Laws.prompt_omits_last_declared_optional_first():
  {==}

def Laws.mailbox_reference_keeps_recipient_boundary(readable):
  {==}

def Laws.event_scan_stops_at_its_budget(items, ceiling):
  {==}

def Laws.empty_visibility_group_is_not_authority(next):
  {==}

def Laws.exhausted_visibility_pop_refuses(seen):
  {==}

def Laws.complete_visibility_walk_is_useful(seen):
  {==}

def Laws.missing_visibility_event_refuses(context):
  {==}

def Laws.refused_reference_does_not_complete_group(next):
  {==}

def Laws.accepted_reference_keeps_causal_continuation(next):
  {==}

def Laws.recipient_capacity_does_not_expand(indices):
  {==}


def Laws.guidance_root_matches_descendants(selected):
  {==}


def Laws.guidance_component_is_not_text_prefix():
  {==}


def Laws.guidance_invalid_registration_refuses(present, count, same):
  {==}


def Laws.guidance_existing_registration_survives_capacity(count):
  {==}


def Laws.guidance_full_new_registry_refuses():
  {==}


def Laws.guidance_withdrawn_source_cannot_refresh(storage):
  {==}


def Laws.guidance_ready_source_can_refresh():
  {==}


def Laws.guidance_retention_accepts_last_available_slot():
  {==}


def Laws.guidance_full_capture_registry_refuses():
  {==}


def Laws.guidance_unknown_domain_error_is_not_missing():
  {==}


def Laws.guidance_implicit_withdrawn_source_is_absent(located, matches):
  {==}


def Laws.guidance_explicit_history_remains_selectable():
  {==}


def Laws.guidance_empty_assessment_refuses():
  {==}


def Laws.guidance_32_source_assessment_is_useful():
  {==}


def Laws.guidance_evidence_byte_boundary_is_useful():
  {==}


def Laws.guidance_evidence_word_overflow_refuses():
  {==}


def Laws.guidance_withdrawn_capture_is_historical(definition, captured, observation, latest, capture):
  {==}


def Laws.guidance_exact_capture_is_current():
  {==}


def Laws.guidance_unobserved_cannot_match(actual, expected):
  {==}


def Laws.guidance_other_file_cannot_match():
  {==}


def Laws.transfer_wrong_receiver_refuses_pass():
  {==}


def Laws.transfer_without_evidence_is_pending(outcome):
  {==}


def Laws.transfer_contrary_evidence_survives():
  {==}


def Laws.guidance_missing_basis_is_not_current(actual, expected):
  {==}


def Laws.guidance_changed_policy_refuses_current():
  {==}


def Laws.guidance_wrong_principal_cannot_supply_profile(actions, resources, operator, candidate, bound):
  {==}


def Laws.guidance_valid_profile_grant_is_useful():
  {==}


def Laws.guidance_blocked_candidate_rests(settlement):
  {==}


def Laws.guidance_uncertain_receipt_keeps_priority(a, b):
  {==}


def Laws.guidance_actual_failure_is_not_projection(raw):
  {==}


def Laws.guidance_missing_output_is_uncertain():
  {==}


def Laws.guidance_ambiguous_quotation_stays_ambiguous(editorial):
  {==}


def Laws.guidance_editorial_quotation_is_explicit():
  {==}


def Laws.memory_unknown_is_not_terminal():
  {==}


def Laws.memory_unknown_keeps_pending_custody():
  {==}


def Laws.memory_exchange_cannot_become_focus_source(authorship):
  {==}


def Laws.memory_human_submission_is_useful():
  {==}


def Laws.memory_union_keeps_source_order():
  {==}


def Laws.memory_exchange_remains_context():
  {==}


def Laws.memory_focus_header_preserves_high_revision():
  {==}


def Laws.memory_equal_focus_still_needs_projection():
  {==}


def Laws.memory_full_existing_set_is_reusable(count, maximum):
  {==}


def Laws.memory_existing_set_cannot_be_reseeded(count, maximum):
  {==}


def Laws.memory_pending_set_cannot_be_released(released, current, present, replacement):
  {==}


def Laws.memory_initial_opt_out_is_an_observation():
  {==}


def Laws.memory_indexed_after_direct_bound():
  {==}


def Laws.memory_large_hint_uses_index():
  {==}


def Laws.memory_hint_overflow_refused():
  {==}


def Laws.memory_journal_reserves_next_slot():
  {==}


def Laws.memory_journal_active_is_protected(state, terminal, receipt, matched, saved, unchanged):
  {==}


def Laws.memory_journal_disagreement_is_protected():
  {==}


def Laws.memory_journal_before_copy():
  {==}


def Laws.memory_journal_changed_is_protected():
  {==}


def Laws.memory_journal_handoff():
  {==}


def Laws.memory_capacity_local():
  {==}


def Laws.memory_capacity_unrelated():
  {==}


def Laws.memory_capacity_shared():
  {==}


def Laws.memory_capacity_other_limit():
  {==}


def Laws.memory_opt_out_keeps_unknown_execution():
  {==}


def Laws.memory_disabled_enrollment_cannot_admit(revision, expected):
  {==}


def Laws.memory_explicit_target_survives_focus_change(focus):
  {==}


def Laws.memory_ambiguous_operator_input_refuses(sequence, inputs, pending, maximum):
  {==}


def Laws.memory_busy_dispatch_blocks_new_work(pending):
  {==}


def Laws.memory_ready_input_can_progress():
  {==}


def Laws.memory_dormant_result_does_not_restore_focus():
  {==}


def Laws.memory_changed_destination_refuses_late_result():
  {==}


def Laws.memory_observed_failure_is_not_selection(bounded, schema, replace):
  {==}


def Laws.memory_context_only_entry_is_refused():
  {==}


def Laws.memory_duplicate_source_cannot_split_cache_unit():
  {==}


def Laws.memory_supplied_unique_selection_is_useful():
  {==}


def Laws.memory_not_started_can_release_unknown_custody():
  {==}


def Laws.memory_uncertain_cancel_is_not_termination():
  {==}


def Laws.memory_disabled_automation_does_not_claim_coverage(issue, observed, revision, observed_revision):
  {==}


def Laws.memory_assistant_is_not_submitted_user_evidence():
  {==}


def Laws.memory_rebuild_uses_selected_epoch():
  {==}


def Laws.memory_unknown_dispatch_cannot_prepare():
  {==}


def Laws.memory_exhausted_sequence_has_no_successor():
  {==}


def Laws.memory_unknown_head_does_not_run(sequence, processed):
  {==}


def Laws.memory_empty_heads_do_not_invent_work():
  {==}


def Laws.memory_full_signed_row_order_is_preserved():
  {==}


def Laws.adapter_reasoning_is_not_visible():
  {==}


def Laws.adapter_absent_phase_remains_visible():
  {==}


def Laws.adapter_user_is_not_assistant():
  {==}


def Laws.adapter_latest_visible_exchange_is_selected():
  {==}


def Laws.adapter_empty_exchange_is_absent():
  {==}


def Laws.adapter_harness_keeps_authorship(bytes, maximum):
  {==}


def Laws.adapter_unknown_history_stays_unknown():
  {==}


def Laws.adapter_oversize_history_is_explicit():
  {==}


def Laws.adapter_part_count_is_bounded():
  {==}


def Laws.adapter_foreign_project_is_not_bound():
  {==}


def Laws.adapter_dual_project_association_is_useful():
  {==}


def Laws.adapter_identity_error_is_not_an_omission():
  {==}


def Laws.adapter_active_worker_keeps_uncertainty(provider, unavailable):
  {==}


def Laws.adapter_restarted_running_worker_needs_reconciliation():
  {==}


def Laws.adapter_closed_worker_does_not_wake(provider, unavailable):
  {==}


def Laws.adapter_busy_wake_is_not_a_second_dispatch():
  {==}


def Laws.adapter_active_demand_recovers_before_queue(pending):
  {==}


def Laws.adapter_uncertain_fault_keeps_custody():
  {==}


def Laws.adapter_settled_fault_cannot_become_unknown():
  {==}


def Laws.adapter_closed_worker_cannot_continue(continuing, requested, state, reconciled):
  {==}


def Laws.retention_unknown_kind_refuses_collection():
  {==}


def Laws.retention_pin_preserves_known_value():
  {==}


def Laws.retention_unreferenced_known_value_can_collect():
  {==}


def Laws.retention_unknown_state_refuses_collection():
  {==}


def Laws.retention_uncertain_assessment_is_protected():
  {==}


def Laws.retention_unknown_state_is_not_completed():
  {==}


def Laws.retention_protected_assessment_keeps_details():
  {==}


def Laws.retention_completed_unprotected_details_can_retire():
  {==}


def Laws.retention_actual_raw_output_is_retained():
  {==}


def Laws.retention_working_capacity_cannot_evict_working_sets():
  {==}


def Laws.retention_working_metadata_is_charged():
  {==}


def Laws.retention_pool_overflow_does_not_fit():
  {==}


def Laws.capture_equal_archive_pair_is_useful():
  {==}


def Laws.capture_packed_representation_is_not_an_exact_local_target():
  {==}

def Laws.capture_reference_needs_evidence():
  {==}

def Laws.capture_reference_presence_is_explicit():
  {==}

def Laws.capture_excluded_child_does_not_pin_container():
  {==}

def Laws.capture_assessment_unchanged_holds_rest(budget):
  {==}

def Laws.capture_released_terminal_child_is_not_active():
  {==}

def Laws.capture_release_does_not_release_active_child():
  {==}

def Laws.capture_release_does_not_release_current_child():
  {==}

def Laws.capture_retained_role_is_active():
  {==}

def Laws.capture_unknown_work_state_is_active():
  {==}

def Laws.capture_compaction_requires_prior_retirement():
  {==}

def Laws.capture_compaction_requires_meaning_admission():
  {==}

def Laws.capture_compaction_preserves_exact_recovery():
  {==}

def Laws.capture_compaction_of_retired_meaning_is_useful():
  {==}

def Laws.capture_assessment_budget_is_required(changed):
  match changed:
    case False{}:
      {==}
    case True{}:
      {==}

def Laws.capture_excluded_ancestor_protects_member():
  {==}


def Laws.capture_pinned_payload_is_not_a_replacement():
  {==}


def Laws.capture_world_cannot_declare_packed_availability():
  {==}


def Laws.capture_operation_state_components_are_protected():
  {==}


def Laws.capture_regular_archive_metadata_is_useful():
  {==}


def Laws.capture_executable_requires_a_different_qualification():
  {==}


def Laws.capture_project_key_preserves_system_and_sort(system, project, context, category):
  {==}


def Laws.capture_context_key_is_not_a_project_key(system, context):
  {==}


def Laws.capture_latest_two_uses_the_ordered_group():
  {==}


def Laws.capture_current_run_survives_completed_history():
  {==}


def Laws.capture_explicit_pin_survives_active_selection():
  {==}


def Laws.capture_empty_dependency_frontier_is_complete(size):
  {==}


def Laws.capture_unknown_dependency_is_not_completed(id, tail, selected, fuel, dependencies):
  {==}


def Laws.capture_dependency_budget_does_not_drop_pending_identity():
  {==}


def Laws.capture_dependency_cycle_can_finish():
  {==}


def Laws.capture_initial_generation_is_useful():
  {==}


def Laws.capture_last_exact_generation_is_useful():
  {==}


def Laws.capture_exhausted_generation_cannot_wrap(generation):
  {==}


def Laws.capture_matching_published_pointer_can_reconcile():
  {==}


def Laws.capture_other_pointer_cannot_be_rewound():
  {==}


def Laws.capture_live_lock_cannot_be_reclaimed(actual, expected, scope, target):
  {==}


def Laws.capture_unbound_lock_cannot_be_reclaimed():
  {==}


def Laws.capture_complete_receipt_requires_exact_coverage():
  {==}


def Laws.capture_incomplete_receipt_remains_uncertain(completed, files, expected):
  {==}


def Laws.capture_complete_receipt_can_replay():
  {==}


def Laws.capture_confirmed_live_custody_is_useful():
  {==}


def Laws.capture_unknown_writer_prevents_custody():
  {==}


def Laws.capture_initial_header_has_no_previous_identity():
  {==}


def Laws.capture_cost_overflow_remains_explicit():
  {==}


def Laws.storage_current_kernel_is_recognized():
  {==}


def Laws.storage_legacy_memory_requires_conversion():
  {==}


def Laws.storage_unknown_format_does_not_initialize():
  {==}


def Laws.storage_missing_journal_is_not_a_migration_hold(version, stage):
  {==}


def Laws.storage_verified_is_not_service_completion():
  {==}


def Laws.storage_supported_plan_can_convert():
  {==}


def Laws.storage_historical_target_requires_its_reader():
  {==}


def Laws.storage_changed_source_needs_recorded_conversion():
  {==}


def Laws.storage_recorded_target_supports_forward_recovery():
  {==}


def Laws.storage_cancellation_request_keeps_effect_custody():
  {==}


def Laws.storage_uncertain_execution_keeps_effect_custody():
  {==}


def Laws.storage_pending_same_plan_can_resume():
  {==}


def Laws.storage_pending_other_plan_cannot_replace_custody():
  {==}


def Laws.storage_complete_old_plan_can_be_archived():
  {==}


def Laws.storage_complete_same_plan_can_replay():
  {==}


def Laws.storage_unknown_journal_version_never_becomes_complete(actual, expected):
  {==}


def Laws.storage_legacy_receipt_does_not_invent_cancellation():
  {==}


def Laws.storage_legacy_dispatch_preserves_unknown():
  {==}


def Laws.storage_enrollment_remains_bound_to_its_session():
  {==}


def Laws.storage_enrollment_exact_binding_is_useful():
  {==}


def Laws.storage_unknown_memory_custody_is_preservable_only_when_selected():
  {==}


def Laws.storage_other_labor_is_not_memory_custody():
  {==}


def Laws.storage_initialization_has_a_useful_forward_path():
  {==}


def Laws.storage_initialization_cannot_replace_an_existing_source():
  {==}


def Laws.storage_initialization_requires_its_own_plan():
  {==}


def Laws.storage_initialization_waits_for_verified_conversion():
  {==}

def Laws.capture_retention_protected_is_kept(guarantee, policy):
  {==}

def Laws.capture_retention_active_is_kept(guarantee, policy):
  {==}

def Laws.capture_retention_original_is_kept(policy, coverage):
  {==}

def Laws.capture_retention_unknown_mode_is_deferred():
  {==}

def Laws.capture_retention_requires_policy():
  {==}

def Laws.capture_retention_incomplete_consumers_are_deferred():
  {==}

def Laws.capture_retention_exact_requires_recovery():
  {==}

def Laws.capture_retention_meaning_requires_loss_acknowledgment():
  {==}

def Laws.capture_retention_exact_candidate_is_useful():
  {==}

def Laws.capture_retention_rebuild_candidate_is_useful():
  {==}

def Laws.capture_retention_meaning_candidate_is_useful():
  {==}

def Laws.capture_scoped_admission_allows_unrelated_revision():
  {==}

def Laws.capture_scoped_admission_refuses_revocation(revision):
  {==}

def Laws.capture_legacy_admission_keeps_revision_fence():
  {==}

def Laws.capture_closed_admission_refuses(scoped):
  {==}

def Laws.capture_policy_activation_advances_authority():
  {==}

def Laws.capture_unrelated_graph_preserves_authority():
  {==}

def Laws.capture_original_support_is_required(evidence, limitations):
  {==}

def Laws.capture_historical_support_needs_evidence():
  {==}

def Laws.capture_historical_support_needs_limitations():
  {==}

def Laws.capture_historical_support_can_be_qualified():
  {==}

def Laws.capture_protected_is_a_required_root(guarantee, support):
  {==}

def Laws.capture_original_is_a_required_root(support):
  match support:
    case True{}:
      {==}
    case False{}:
      {==}

def Laws.capture_required_support_is_a_root(guarantee):
  {==}

def Laws.capture_unknown_preservation_is_a_root():
  {==}

def Laws.capture_unselected_file_is_a_root():
  {==}

def Laws.capture_deferred_file_is_a_root():
  {==}

def Laws.capture_selected_reducible_file_is_not_a_root():
  {==}

def Laws.capture_required_container_is_a_root(selected):
  {==}

def Laws.capture_active_container_is_a_root():
  {==}

def Laws.capture_dependency_admission_preserves_deferral(required):
  {==}

def Laws.capture_dependency_admission_blocks_needed_candidate():
  {==}

def Laws.capture_dependency_admission_preserves_useful_candidate():
  {==}

def Laws.capture_world_unknown_role_held():
  {==}

def Laws.capture_world_released_is_useful():
  {==}

def Laws.capture_world_pins_preserved():
  {==}

def Laws.capture_authored_inside_world_preserved():
  {==}

def Laws.housekeeping_protection_precedes_policy(policy):
  {==}

def Laws.housekeeping_selected_environment_is_kept():
  {==}

def Laws.housekeeping_terminal_staging_can_be_reduced():
  {==}

def Laws.housekeeping_incomplete_frontier_defers():
  {==}

def Laws.housekeeping_unknown_loss_defers():
  {==}

def Laws.housekeeping_readers_defer_cutover():
  {==}

def Laws.housekeeping_retiring_blocks_new_reader(held):
  {==}

def Laws.housekeeping_independent_reader_is_useful():
  {==}

def Laws.housekeeping_original_obligation_is_a_root(role, selected, terminal):
  {==}

def Laws.housekeeping_terminal_staging_is_not_an_implicit_root(selected):
  match selected:
    case True{}:
      {==}
    case False{}:
      {==}

def Laws.housekeeping_support_is_an_independent_root():
  {==}

def Laws.housekeeping_pin_is_an_independent_root():
  {==}

def Laws.housekeeping_mention_is_not_a_root():
  {==}

def Laws.housekeeping_pressure_enters_at_low(active):
  {==}

def Laws.housekeeping_pressure_clears_at_target(active):
  {==}

def Laws.housekeeping_pressure_middle_preserves_state(active):
  {==}

# Managed work executable proofs.

def Laws.composition_refusal_preserves(old, candidate):
  {==}

def Laws.composition_missing_basis_refuses(key, revision):
  {==}

def Laws.composition_conflicting_observations_refuse():
  {==}

def Laws.managed_explicit_off_wins(kind, authenticated, policy, capability, budget):
  {==}

def Laws.managed_internal_is_excluded(authenticated, policy, capability, budget):
  {==}

def Laws.managed_ordinary_session_is_useful():
  {==}

def Laws.managed_origin_is_not_identity():
  {==}

def Laws.managed_writer_conflict_is_scoped():
  {==}

def Laws.managed_stale_head_preserves_basis(evidence, history):
  {==}

def Laws.managed_head_needs_history():
  {==}

def Laws.managed_profile_source_is_not_transient(profile, state, secondary, count, required):
  {==}

def Laws.managed_profile_client_is_not_build_terminal():
  {==}

def Laws.managed_profile_accepted_is_not_verified():
  {==}

def Laws.managed_profile_known_command_is_useful():
  {==}

def Laws.managed_compaction_does_not_seal(terminal, condition, budget):
  {==}

def Laws.managed_real_review_is_useful():
  {==}

def Laws.managed_mention_is_historical():
  {==}

def Laws.managed_support_remains_required():
  {==}

def Laws.managed_unknown_edge_is_not_free():
  {==}

def Laws.managed_incomplete_roots_cannot_collect(saved, undo, plan, active, recovery):
  {==}

def Laws.managed_plan_is_a_root():
  {==}

def Laws.managed_settled_collection_is_useful():
  {==}

def Laws.managed_missing_receipt_is_unknown():
  {==}

def Laws.managed_known_success_is_useful():
  {==}

def Laws.managed_explicit_reopen_is_useful():
  {==}

def Laws.managed_criteria_change_needs_admission(history):
  {==}

def Laws.managed_unknown_handoff_keeps_custody():
  {==}

def Laws.managed_released_handoff_is_useful():
  {==}

def Laws.managed_preservation_is_not_waived(readers, capacity):
  {==}

def Laws.managed_native_candidate_is_useful():
  {==}

def Laws.matrix_missing_prerequisite():
  {==}

def Laws.matrix_all_gates():
  {==}

def Laws.matrix_context_alone():
  {==}

def Laws.matrix_downstream():
  {==}

def Laws.selection_late():
  {==}

def Laws.selection_complete():
  {==}

def Laws.notice_denied():
  {==}

def Laws.notice_regressed():
  {==}

def Laws.notice_untracked():
  {==}

def Laws.notice_repeat():
  {==}

def Laws.notice_lost():
  {==}

def Laws.notice_amended():
  {==}

def Laws.challenge_missing_receiver():
  {==}

def Laws.challenge_extra():
  {==}

def Laws.challenge_gap():
  {==}

def Laws.challenge_conflict():
  {==}

def Laws.challenge_agree():
  {==}

def Laws.observation_disputed():
  {==}

def Laws.observation_missing():
  {==}

def Laws.observation_criterion():
  {==}

def Laws.observation_recipe():
  {==}

def Laws.observation_same():
  {==}

def Laws.exercise_without_control():
  {==}

def Laws.exercise_reviewed():
  {==}

def Laws.runtime_different_receiver():
  {==}

def Laws.runtime_known():
  {==}

def Laws.runtime_off():
  {==}

def Laws.brief_requires_membership():
  {==}

def Laws.brief_holds_pending():
  {==}

def Laws.support_after_recording():
  {==}

def Laws.support_without_survivor():
  {==}

def Laws.support_reviewed_again():
  {==}

def Laws.support_no_assertions():
  {==}

def Laws.brief_current():
  {==}

def Laws.guard_current():
  {==}

def Laws.guard_historical():
  {==}

def Laws.guard_context_deadline():
  {==}

def Laws.guard_policy_deadline():
  {==}

def Laws.guard_grant_expiry():
  {==}

def Laws.guard_observes_clock():
  {==}

def Laws.association_retired():
  {==}

def Laws.association_blind():
  {==}

def Laws.association_changed():
  {==}

def Laws.association_expired():
  {==}

def Laws.association_gap():
  {==}

def Laws.association_witness():
  {==}

def Laws.workspace_restricted():
  {==}

def Laws.workspace_unassigned():
  {==}

def Laws.workspace_linked():
  {==}

def Laws.workspace_related():
  {==}

def Laws.workspace_shared():
  {==}

def Laws.workspace_direct():
  {==}
