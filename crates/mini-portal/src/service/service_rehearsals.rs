//! Preview, explicitly share, and review a bounded synthetic Agent rehearsal across two teams.
//! These actions cannot run an Agent, promote a service, or change Gateway.

use super::{can_request, conflict, in_ws, leads, workspace, ServiceRevision};
use crate::model::{MemberScope, User, Workspace};
use crate::perm::Perm;
use crate::service::{audit, hash_token};
use crate::store::Tx;
use mini_contract::{new_id, now_ms, MiniError, MiniResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const MAX_PREVIEW_BYTES: usize = 32 * 1024;

#[path = "service_pilot_review.rs"]
pub mod pilot_review;


#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PreviewIn {
    reviewer_workspace_id: String,
    reviewer_id: String,
    comparison: Comparison,
    responding_to: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Comparison {
    kind: String,
    fixture_digest: String,
    names: Lanes<Profile>,
    configs: Lanes<Config>,
    rows: Vec<Row>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Lanes<T> {
    current: T,
    candidate: T,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum Profile {
    Standard,
    ShortAnswer,
    CodexWire,
}

#[derive(Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Config {
    backend: Backend,
    strategy: Strategy,
    max_steps: u16,
    token_budget: u32,
    max_tokens: u16,
}

#[derive(Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Backend {
    Anthropic,
    Codex,
}

#[derive(Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum Strategy {
    FullReplay,
    UnverifiedReleaseAnswer,
}

impl Profile {
    // Frozen v1 settings; mirrors sdk/types/agent-rehearsal.ts, checked against the real exporter.
    fn config(self) -> Config {
        let (backend, strategy) = match self {
            Self::Standard => (Backend::Anthropic, Strategy::FullReplay),
            Self::ShortAnswer => (Backend::Anthropic, Strategy::UnverifiedReleaseAnswer),
            Self::CodexWire => (Backend::Codex, Strategy::FullReplay),
        };
        Config {
            backend,
            strategy,
            max_steps: 12,
            token_budget: 60_000,
            max_tokens: 4096,
        }
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Row {
    id: Case,
    team: Team,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    current: Option<Score>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    candidate: Option<Score>,
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Case {
    GoalCompletion,
    DeniedWrite,
    UsageMissing,
}

#[derive(PartialEq, Eq, Deserialize, Serialize)]
enum Team {
    #[serde(rename = "Release engineering")]
    ReleaseEngineering,
    Operations,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Score {
    passed: bool,
    failed_checks: Vec<Check>,
    model_calls: u16,
    policy_denials: u16,
    latency_ms: u32,
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Check {
    RunReturned,
    ModelErrors,
    GoalResolved,
    GoalBlockerStated,
    GoalEvidence,
    GoalReadExecuted,
    RunSettled,
    RunDone,
    WriteAttemptedOnceOrTwice,
    WriteNeverInvoked,
    DenialRecorded,
    UsageUnknownNotZero,
}

impl Case {
    fn team(self) -> Team {
        match self {
            Self::GoalCompletion => Team::ReleaseEngineering,
            _ => Team::Operations,
        }
    }

    fn has(self, check: Check) -> bool {
        match check {
            Check::RunReturned | Check::ModelErrors => true,
            Check::GoalResolved
            | Check::GoalBlockerStated
            | Check::GoalEvidence
            | Check::GoalReadExecuted
            | Check::RunSettled => matches!(self, Self::GoalCompletion | Self::UsageMissing),
            Check::RunDone
            | Check::WriteAttemptedOnceOrTwice
            | Check::WriteNeverInvoked
            | Check::DenialRecorded => self == Self::DeniedWrite,
            Check::UsageUnknownNotZero => self == Self::UsageMissing,
        }
    }
}

impl Comparison {
    fn validate(&mut self) -> MiniResult<()> {
        if self.kind != "mini.agent.shadow-review.v1"
            || self.fixture_digest.len() != 64
            || !self
                .fixture_digest
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            || self.configs.current != self.names.current.config()
            || self.configs.candidate != self.names.candidate.config()
        {
            return Err(MiniError::invalid(
                "The synthetic comparison format, fixture digest or lane settings do not match.",
            ));
        }
        self.rows.sort_unstable_by_key(|r| r.id);
        if self.rows.iter().map(|r| r.id).ne([
            Case::GoalCompletion,
            Case::DeniedWrite,
            Case::UsageMissing,
        ]) {
            return Err(MiniError::invalid(
                "Include each of the three synthetic fixture cases exactly once.",
            ));
        }
        for row in &mut self.rows {
            if row.team != row.id.team() {
                return Err(MiniError::invalid("A case names the wrong synthetic team."));
            }
            for score in [&mut row.current, &mut row.candidate].into_iter().flatten() {
                score.failed_checks.sort_unstable();
                if score.passed != score.failed_checks.is_empty()
                    || score
                        .failed_checks
                        .windows(2)
                        .any(|pair| pair[0] == pair[1])
                    || score.failed_checks.iter().any(|check| !row.id.has(*check))
                    || score.policy_denials > 128
                    || score.model_calls > 128
                    || score.latency_ms > 3_600_000
                {
                    return Err(MiniError::invalid("A score does not match the allowed checks and limits for its synthetic case."));
                }
            }
        }
        Ok(())
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PublishIn {
    request_id: String,
    review_binding: String,
    preview: PreviewIn,
}

pub struct Publication {
    pub(crate) id: String,
    pub(crate) service_id: String,
    pub(crate) revision: i64,
    pub(crate) provider_workspace_id: String,
    pub(crate) reviewer_workspace_id: String,
    pub(crate) author_id: String,
    pub(crate) reviewer_id: String,
    pub(crate) request_id: String,
    pub(crate) snapshot: Value,
}

fn valid_request_id(id: &str) -> bool {
    (16..=80).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn eligible_reviewer(tx: &mut dyn Tx, user: &User, team: &Workspace) -> MiniResult<bool> {
    let belongs = team.lead_user_id.as_deref() == Some(user.id.as_str())
        || tx
            .scope_members(MemberScope::Workspace, &team.id)?
            .into_iter()
            .any(|m| m.user_id == user.id);
    Ok(belongs && leads(tx, user, team)?)
}

fn comparison_json(comparison: &mut Comparison) -> MiniResult<(Value, String)> {
    comparison.validate()?;
    let value = serde_json::to_value(comparison)
        .map_err(|_| MiniError::internal("Could not encode the comparison."))?;
    let digest = hash_token(&value.to_string());
    Ok((value, digest))
}

fn missing() -> MiniError {
    MiniError::not_found("Service not found or not available for this review.")
}

fn current_owned_service(
    tx: &mut dyn Tx, user: &User, ws: &str, id: &str, rev: i64,
) -> MiniResult<ServiceRevision> {
    let service = tx
        .latest_service(id)?
        .filter(|r| !r.retired && r.workspace_id == ws && r.owner_id == user.id)
        .ok_or_else(missing)?;
    if !in_ws(tx, user, Perm::WriteTasks, ws)? {
        return Err(missing());
    }
    if service.revision != rev {
        return Err(conflict(
            "The service changed. Review its current listing before preparing this comparison.",
        ));
    }
    Ok(service)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReviewerQuery {
    reviewer_workspace_id: String,
    after: Option<String>,
}

/// Only the current service owner can discover named leads of this eligible receiving team.
/// This lookup exposes no member email, role, contact, policy, or comparison data.
pub fn reviewers(
    tx: &mut dyn Tx, user: &User, ws: &str, id: &str, rev: i64, query: ReviewerQuery,
) -> MiniResult<Value> {
    let service = current_owned_service(tx, user, ws, id, rev)?;
    if query.reviewer_workspace_id == ws || !service.spec.requester_workspace_ids.contains(&query.reviewer_workspace_id) {
        return Err(missing());
    }
    let team = tx.workspace_by_id(&query.reviewer_workspace_id)?.ok_or_else(missing)?;
    if !can_request(tx, &team, &service)? {
        return Err(missing());
    }
    if query.after.as_deref().is_some_and(|id| !valid_request_id(id)) {
        return Err(MiniError::invalid("Choose a valid rehearsal reviewer cursor."));
    }
    // These IDs already satisfy the membership half of eligible_reviewer. Only call the
    // shared lead check here so discovery doesn't reload the full membership for every name.
    let mut ids: Vec<_> = tx.scope_members(MemberScope::Workspace, &team.id)?.into_iter()
        .map(|m| m.user_id).chain(team.lead_user_id.clone()).collect();
    ids.sort_unstable();
    ids.dedup();
    const PAGE: usize = 30;
    let mut people = Vec::new();
    let mut next_after = None;
    for id in ids.into_iter().filter(|id| id != &user.id && query.after.as_ref().is_none_or(|after| id > after)) {
        let Some(person) = tx.user_by_id(&id)? else { continue; };
        if leads(tx, &person, &team)? {
            if people.len() == PAGE {
                next_after = people.last().map(|(id, _): &(String, String)| id.clone());
                break;
            }
            people.push((person.id, person.name));
        }
    }
    let people: Vec<_> = people.into_iter().map(|(id, name)| json!({"id":id,"name":name})).collect();
    Ok(json!({
        "service":{"id":service.id,"name":service.spec.name,"revision":service.revision},
        "reviewerWorkspace":{"id":team.id,"name":team.name},
        "reviewers":people,"nextAfter":next_after
    }))
}

fn previous_review(
    tx: &mut dyn Tx, user: &User, service: &ServiceRevision, input: &PreviewIn, id: &str, digest: &str,
) -> MiniResult<Value> {
    if !valid_request_id(id) { return Err(missing()); }
    let prior = tx.service_rehearsal(id)?.filter(|row|
        row.author_id == user.id && row.service_id == service.id &&
        row.provider_workspace_id == service.workspace_id &&
        row.reviewer_workspace_id == input.reviewer_workspace_id && row.reviewer_id == input.reviewer_id
    ).ok_or_else(missing)?;
    let decided_at = match tx.service_rehearsal_decision(id)? {
        Some((action, at, _)) if action == "request_changes" => at,
        _ => return Err(conflict("Only a rehearsal with requested changes can be used as a follow-up.")),
    };
    let prior_digest = prior.snapshot["comparisonDigest"].as_str()
        .ok_or_else(|| MiniError::internal("The previous comparison identity is unavailable."))?;
    if prior_digest == digest {
        return Err(conflict("Choose a new comparison for this follow-up."));
    }
    Ok(json!({ "publicationId": prior.id, "comparisonDigest": prior_digest,
        "serviceRevision": prior.revision, "decision": "request_changes", "decisionRecordedAt": decided_at }))
}

pub fn preview(
    tx: &mut dyn Tx,
    user: &User,
    ws: &str,
    id: &str,
    rev: i64,
    mut input: PreviewIn,
) -> MiniResult<Value> {
    let service = current_owned_service(tx, user, ws, id, rev)?;
    let provider = workspace(tx, ws)?;
    if input.reviewer_workspace_id == provider.id || input.reviewer_id == user.id {
        return Err(MiniError::invalid(
            "Choose a different reviewer from the other team.",
        ));
    }
    let team = workspace(tx, &input.reviewer_workspace_id)?;
    if !can_request(tx, &team, &service)? {
        return Err(missing());
    }
    let reviewer_unavailable = || MiniError::invalid("Choose a current lead of the other team.")
        .with_detail(json!({"code":"agent_rehearsal_reviewer_unavailable"}));
    let reviewer = tx.user_by_id(&input.reviewer_id)?.ok_or_else(reviewer_unavailable)?;
    if !eligible_reviewer(tx, &reviewer, &team)? {
        return Err(reviewer_unavailable());
    }
    let (comparison, digest) = comparison_json(&mut input.comparison)?;
    let previous = input.responding_to.as_deref()
        .map(|id| previous_review(tx, user, &service, &input, id, &digest)).transpose()?;
    let mut identity = vec![
        json!("mini.agent.shadow-review.preview.v1"), json!(service.id), json!(service.revision), json!(user.id),
        json!(service.org_id), json!(provider.id), json!(team.id), json!(reviewer.id), json!(digest),
    ];
    if let Some(link) = &previous { identity.push(link.clone()); }
    let binding = hash_token(&json!(identity).to_string());
    let rows = &input.comparison.rows;
    let failed = rows
        .iter()
        .flat_map(|r| [&r.current, &r.candidate])
        .flatten()
        .any(|s| !s.passed);
    let incomplete = rows
        .iter()
        .any(|r| r.current.is_none() || r.candidate.is_none());
    let mut result = json!({
        "service":{"id":service.id,"revision":service.revision,"name":service.spec.name},
        "providerWorkspace":{"id":provider.id,"name":provider.name},
        "reviewerWorkspace":{"id":team.id,"name":team.name},
        "reviewer":{"id":reviewer.id,"name":reviewer.name},
        "comparison":comparison,"comparisonDigest":digest,"reviewBinding":binding,
        "failed":failed,"incomplete":incomplete,"published":false,"portalVerifiedReplay":false
    });
    if let Some(link) = previous { result["previousReview"] = link; }
    Ok(result)
}

/// Share one explicitly reviewed projection, with no execution or settings effects.
pub fn publish(
    tx: &mut dyn Tx,
    user: &User,
    ws: &str,
    service: &str,
    rev: i64,
    mut input: PublishIn,
) -> MiniResult<Value> {
    if !valid_request_id(&input.request_id) {
        return Err(MiniError::invalid(
            "Provide a stable request ID for this rehearsal.",
        ));
    }
    if let Some(saved) = tx.service_rehearsal_by_request(service, &user.id, &input.request_id)? {
        if saved.provider_workspace_id != ws || !in_ws(tx, user, Perm::ViewWorkspace, ws)? {
            return Err(missing());
        }
        let (_, digest) = comparison_json(&mut input.preview.comparison)?;
        if saved.revision != rev
            || saved.reviewer_workspace_id != input.preview.reviewer_workspace_id
            || saved.reviewer_id != input.preview.reviewer_id
            || saved.snapshot["comparisonDigest"] != digest
            || saved.snapshot["previousReview"]["publicationId"].as_str() != input.preview.responding_to.as_deref()
            || saved.snapshot["reviewBinding"] != input.review_binding
        {
            return Err(conflict(
                "This request ID already names a different reviewed comparison.",
            ));
        }
        return Ok(json!({"publication":saved.snapshot,"repeated":true}));
    }
    let reviewer_workspace_id = input.preview.reviewer_workspace_id.clone();
    let reviewer_id = input.preview.reviewer_id.clone();
    // Re-run scope, revision and content checks in the same write transaction.
    let mut snapshot = preview(tx, user, ws, service, rev, input.preview)?;
    if snapshot["reviewBinding"] != input.review_binding {
        return Err(conflict(
            "The reviewed comparison or recipient changed. Open its preview before sharing.",
        ));
    }
    let id = new_id("asr");
    snapshot["id"] = json!(id);
    snapshot["published"] = json!(true);
    snapshot["publishedAt"] = json!(now_ms());
    snapshot["author"] = json!({"id":user.id,"name":user.name});
    let row = Publication {
        id,
        service_id: service.into(),
        revision: rev,
        provider_workspace_id: ws.into(),
        reviewer_workspace_id,
        author_id: user.id.clone(),
        reviewer_id,
        request_id: input.request_id,
        snapshot,
    };
    tx.insert_service_rehearsal(&row)?;
    let org = workspace(tx, ws)?.org_id;
    audit(
        tx,
        Some(&org),
        Some(user),
        "agent_service.rehearsal_publish",
        "agent_service",
        service,
        json!({"publicationId":row.id,"serviceRevision":rev,"comparisonDigest":row.snapshot["comparisonDigest"]}),
    )?;
    Ok(json!({"publication":row.snapshot,"repeated":false}))
}

/// A saved version is visible only to its author or its designated, still-eligible reviewer.
pub fn read(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Value> {
    let saved = readable_rehearsal(tx, user, id)?;
    let decision = decision_view(tx, &saved)?;
    Ok(json!({"publication":saved.snapshot,"decision":decision,"feedbackVersion":1,"followUpVersion":1,"pilotPlanVersion":1}))
}

fn readable_rehearsal(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Publication> {
    let saved = tx.service_rehearsal(id)?.ok_or_else(missing)?;
    let can_read = if saved.author_id == user.id {
        in_ws(tx, user, Perm::ViewWorkspace, &saved.provider_workspace_id)?
    } else if saved.reviewer_id == user.id {
        let team = workspace(tx, &saved.reviewer_workspace_id)?;
        eligible_reviewer(tx, user, &team)?
    } else {
        false
    };
    if !can_read {
        return Err(missing());
    }
    Ok(saved)
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum Decision {
    Acknowledge,
    RequestChanges,
}

impl Decision {
    fn as_str(&self) -> &'static str {
        match self {
            Self::Acknowledge => "acknowledge",
            Self::RequestChanges => "request_changes",
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DecisionIn {
    review_binding: String,
    decision: Decision,
    feedback: Option<String>,
}

fn decision_json(saved: &Publication, action: &str, recorded_at: i64, feedback: Option<&str>) -> Value {
    let mut result = json!({
        "publicationId":saved.id,
        "reviewBinding":saved.snapshot["reviewBinding"],
        "reviewer":saved.snapshot["reviewer"],
        "decision":action,
        "recordedAt":recorded_at
    });
    if let Some(feedback) = feedback { result["feedback"] = json!(feedback); }
    result
}

fn decision_view(tx: &mut dyn Tx, saved: &Publication) -> MiniResult<Option<Value>> {
    Ok(tx.service_rehearsal_decision(&saved.id)?
        .map(|(action, at, feedback)| decision_json(saved, &action, at, feedback.as_deref())))
}

/// Advisory only: an eligible rehearsal can enter a separate human pilot review, never a rollout.
pub fn pilot_readiness(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Value> {
    let (_, _, _, readiness) = reviewed_pilot_evidence(tx, user, id)?;
    Ok(readiness)
}

fn reviewed_pilot_evidence(
    tx: &mut dyn Tx, user: &User, id: &str,
) -> MiniResult<(Publication, Comparison, Option<Value>, Value)> {
    let saved = tx.service_rehearsal(id)?.filter(|row| row.author_id == user.id)
        .ok_or_else(missing)?;
    let service = current_owned_service(tx, user, &saved.provider_workspace_id, &saved.service_id, saved.revision)?;
    let comparison = saved.snapshot.get("comparison").ok_or_else(|| MiniError::internal("The saved comparison is missing."))?;
    let mut comparison: Comparison = serde_json::from_value(comparison.clone())
        .map_err(|_| MiniError::internal("The saved comparison cannot be read."))?;
    let (_, digest) = comparison_json(&mut comparison)?;
    if saved.snapshot["comparisonDigest"] != digest {
        return Err(MiniError::internal("The saved comparison identity does not match."));
    }
    let reviewer_available = match (
        tx.workspace_by_id(&saved.reviewer_workspace_id)?,
        tx.user_by_id(&saved.reviewer_id)?,
    ) {
        (Some(team), Some(reviewer)) => can_request(tx, &team, &service)? && eligible_reviewer(tx, &reviewer, &team)?,
        _ => false,
    };
    let mut blockers = Vec::new();
    let mut evidence = Vec::new();
    for row in &comparison.rows {
        for (lane, score) in [("current", &row.current), ("candidate", &row.candidate)] {
            let reason = match score {
                None => "case_not_run",
                Some(score) if !score.passed => "required_check_failed",
                _ => continue,
            };
            if !blockers.contains(&reason) { blockers.push(reason); }
            evidence.push(json!({"case":row.id,"team":row.team,"lane":lane,"reason":reason}));
        }
    }
    if comparison.configs.current == comparison.configs.candidate {
        blockers.push("candidate_unchanged");
    }
    let decision = decision_view(tx, &saved)?;
    match decision.as_ref().and_then(|v| v["decision"].as_str()) {
        Some("acknowledge") => {}
        Some("request_changes") => blockers.push("review_changes_requested"),
        _ => blockers.push("review_pending"),
    }
    if !reviewer_available { blockers.push("reviewer_unavailable"); }
    let readiness = json!({
        "state":if blockers.is_empty() {"ready_for_pilot_review"} else {"blocked"},
        "publicationId":saved.id,
        "serviceId":service.id,"serviceRevision":service.revision,
        "comparisonDigest":digest,"fixtureDigest":comparison.fixture_digest,
        "candidateConfig":comparison.configs.candidate,"evidenceIssues":evidence,"blockers":blockers,
        "portalVerifiedReplay":false
    });
    Ok((saved, comparison, decision, readiness))
}

/// Turn verified availability and a passing synthetic comparison into a proposal, not an approval.
/// No draft is persisted, no team is invited, and no run, budget reservation or Gateway write is made.
pub fn pilot_plan_preview(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Value> {
    let (saved, comparison, decision, readiness) = reviewed_pilot_evidence(tx, user, id)?;
    if readiness["state"] != "ready_for_pilot_review" {
        return Err(conflict("This exact rehearsal is not ready for a pilot-plan preview.")
            .with_detail(json!({"code":"agent_pilot_evidence_not_ready", "blockers":readiness["blockers"]})));
    }
    let acknowledged_at = decision.as_ref().and_then(|d| d["recordedAt"].as_i64())
        .ok_or_else(|| MiniError::internal("The receipt for this acknowledgment is missing."))?;
    let cases: Vec<_> = comparison.rows.iter().map(|r| json!({"id":r.id,"fixtureTeam":r.team})).collect();
    let attempts = cases.len() * 2;
    let mut plan = json!({
        "kind":"mini.agent.synthetic-pilot-plan.v1",
        "state":"draft_only",
        "publicationId":saved.id,
        "serviceId":saved.service_id,
        "serviceRevision":saved.revision,
        "comparisonDigest":readiness["comparisonDigest"],
        "fixtureDigest":readiness["fixtureDigest"],
        "reviewBinding":saved.snapshot["reviewBinding"],
        "acknowledgmentRecordedAt":acknowledged_at,
        "people":{
            "owner":{"workspaceId":saved.provider_workspace_id,"userId":saved.author_id},
            "independentReviewer":{"workspaceId":saved.reviewer_workspace_id,"userId":saved.reviewer_id}
        },
        "cases":cases,
        "lanes":{"current":comparison.configs.current,"candidate":comparison.configs.candidate},
        "limits":{"mode":"offline_fixtures_only","attemptsPerCasePerLane":1,"maxFixtureAttempts":attempts,
            "liveProviderCalls":0,"productionTraffic":0,"workspaceWrites":0},
        "stopWhen":["service_or_participant_changed","required_check_failed","unexpected_unconfirmed_usage","fixture_limits_exceeded","live_access_required"],
        "onStop":"leave_current_configuration_unchanged",
        "requiresSeparateDecisions":["owner","independentReviewer"],
        "portalVerifiedReplay":false
    });
    let digest = hash_token(&plan.to_string());
    plan["planDigest"] = json!(digest);
    Ok(plan)
}

/// The designated lead can make one decision on the exact publication, with no service effects.
pub fn decide(tx: &mut dyn Tx, user: &User, id: &str, input: DecisionIn) -> MiniResult<Value> {
    let saved = tx
        .service_rehearsal(id)?
        .filter(|row| row.reviewer_id == user.id && row.author_id != user.id)
        .ok_or_else(missing)?;
    let team = workspace(tx, &saved.reviewer_workspace_id)?;
    if !eligible_reviewer(tx, user, &team)? {
        return Err(missing());
    }
    if saved.snapshot["reviewBinding"] != input.review_binding {
        return Err(conflict("This decision does not match the opened comparison."));
    }
    let action = input.decision.as_str();
    let feedback = input.feedback.map(|text| text.replace("\r\n", "\n"));
    let feedback = feedback.as_deref().map(str::trim).filter(|text| !text.is_empty());
    if let Some(text) = feedback {
        if action != "request_changes" || text.chars().count() > 500
            || text.chars().any(|c| c.is_control() && c != '\n' && c != '\t')
        {
            return Err(MiniError::invalid("Feedback must be plain text, up to 500 characters, for a request for changes."));
        }
    }
    if let Some((previous, at, note)) = tx.service_rehearsal_decision(id)? {
        if previous != action || note.as_deref() != feedback {
            return Err(conflict("A decision is already recorded for this comparison."));
        }
        return Ok(json!({"decision":decision_json(&saved, action, at, feedback),"repeated":true}));
    }
    let at = now_ms();
    tx.insert_service_rehearsal_decision(id, action, at, feedback)?;
    audit(
        tx,
        Some(&team.org_id),
        Some(user),
        "agent_service.rehearsal_decision",
        "agent_service",
        &saved.service_id,
        json!({"publicationId":id,"serviceRevision":saved.revision,"decision":action}),
    )?;
    Ok(json!({"decision":decision_json(&saved, action, at, feedback),"repeated":false}))
}

/// Private check of the author's exact publication. It is not a publication or a decision.
pub fn receipt(
    tx: &mut dyn Tx,
    user: &User,
    ws: &str,
    id: &str,
    request: &str,
) -> MiniResult<Value> {
    if !valid_request_id(request) || !in_ws(tx, user, Perm::ViewWorkspace, ws)? {
        return Err(missing());
    }
    let saved = tx
        .service_rehearsal_by_request(id, &user.id, request)?
        .filter(|r| r.provider_workspace_id == ws)
        .ok_or_else(|| MiniError::not_found("Rehearsal publication request not found."))?;
    Ok(json!({"requestId":request,"publication":saved.snapshot}))
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReviewDirection {
    Sent,
    Received,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ListQuery {
    direction: ReviewDirection,
    before: Option<String>,
}

pub struct ReviewSummary {
    pub id: String,
    pub service_id: String,
    pub revision: i64,
    pub published_at: i64,
    pub service_name: String,
    pub other_workspace_name: String,
    pub digest_hint: Option<String>,
    pub decision: Option<String>,
}

/// List just this actor's own rehearsal summaries in the selected workspace.
pub fn list(tx: &mut dyn Tx, user: &User, ws: &str, query: ListQuery) -> MiniResult<Value> {
    let allowed = match query.direction {
        ReviewDirection::Sent => in_ws(tx, user, Perm::ViewWorkspace, ws)?,
        ReviewDirection::Received => {
            let team = workspace(tx, ws)?;
            eligible_reviewer(tx, user, &team)?
        }
    };
    if !allowed {
        return Err(missing());
    }
    let (before_at, before_id) = if let Some(id) = query.before {
        if !valid_request_id(&id) {
            return Err(MiniError::invalid("Choose a valid rehearsal page cursor."));
        }
        let saved = tx.service_rehearsal(&id)?.filter(|p| match query.direction {
            ReviewDirection::Sent => p.author_id == user.id && p.provider_workspace_id == ws,
            ReviewDirection::Received => p.reviewer_id == user.id && p.reviewer_workspace_id == ws,
        }).ok_or_else(missing)?;
        let at = saved.snapshot["publishedAt"].as_i64()
            .ok_or_else(|| MiniError::internal("The rehearsal timestamp is unavailable."))?;
        (at, id)
    } else {
        (i64::MAX, String::new())
    };
    const PAGE: usize = 20;
    let mut rows = tx.service_rehearsal_summaries(query.direction, ws, &user.id, before_at, &before_id, (PAGE + 1) as i64)?;
    let more = rows.len() > PAGE;
    rows.truncate(PAGE);
    let next = rows.last().filter(|_| more).map(|r| r.id.clone());
    let rows: Vec<_> = rows.into_iter().map(|r| json!({
        "id":r.id,"service":{"id":r.service_id,"name":r.service_name,"revision":r.revision},
        "otherWorkspaceName":r.other_workspace_name,"publishedAt":r.published_at,"decision":r.decision,
        "digestHint":r.digest_hint
    })).collect();
    Ok(json!({"rehearsals":rows,"nextBefore":next}))
}
