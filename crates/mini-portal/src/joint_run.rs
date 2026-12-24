//! Prompt 58: who pays for one job shared by two teams, and how its cost reconciles.
//!
//! This module is pure (no store, no clock, no permissions): the rules and the shapes. `service::joint_run` loads and saves a
//! [`JointRun`] and decides who may act; the HTTP routes are under `/orgs/{org}/joint-runs`.
//!
//! **The seam to work orders (Prompts 51/52/55).** Those prompts are not merged, so a joint run names the job by the
//! narrowest reference it needs: [`WorkOrderRef`] (an id, the requesting team and the producing team, each a workspace of one
//! org). When work orders exist, the id becomes theirs and nothing else here changes.
//!
//! **Money.** Integer micro-USD (the unit the gateway meters in), never floats. A price comes from the gateway's table
//! (`gateway_proxy::pricing::known_rate`); a model it does not know or usage nobody reported is a [`Gap`], never zero and never a
//! guess. Nothing here names a fallback payer: the sponsor is fixed at the proposal, and a declined, cancelled or exhausted
//! reservation leaves the run unfunded.
//!
//! **Idempotence.** A proposal is keyed by its request id; an attempt by its attempt id. Repeating either with the same content
//! changes nothing; with different content it is a conflict. A retry is a new attempt that names the failed one (`retryOf`).

use crate::gateway_proxy::{pricing, usage::Usage};
use mini_contract::{ErrorCode, MiniError, MiniResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;

/// Most one reservation or charge may be: the gateway's own cap (1,000,000 USD).
pub const MAX_MICROS: i64 = 1_000_000_000_000;
/// Most tokens one estimate or attempt may report; with the dearest rate it still stays under [`MAX_MICROS`].
pub const MAX_TOKENS: i64 = 10_000_000_000;
const MAX_ATTEMPTS: usize = 200;
const MAX_EVENTS: usize = 600;
/// Names the price table in every estimate and receipt.
pub const PRICE_SOURCE: &str = "gateway-price-table";

// ---------------------------------------------------------------- shapes

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum State {
    /// Waiting for the sponsor.
    Proposed,
    /// The sponsor agreed and the ceiling is reserved.
    Approved,
    /// The sponsor said no. Nobody else pays.
    Declined,
    /// Withdrawn before or after approval; a reservation, if any, stays held until it is reconciled.
    Cancelled,
    /// Closed: the hold is released down to what settled.
    Reconciled,
}

impl State {
    pub fn as_str(self) -> &'static str {
        match self {
            State::Proposed => "proposed",
            State::Approved => "approved",
            State::Declined => "declined",
            State::Cancelled => "cancelled",
            State::Reconciled => "reconciled",
        }
    }
    /// A state that blocks another proposal for the same work order.
    pub fn is_active(self) -> bool {
        matches!(self, State::Proposed | State::Approved)
    }
}

/// The job, by the narrowest reference this feature needs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkOrderRef {
    pub id: String,
    pub requesting_workspace_id: String,
    pub producing_workspace_id: String,
}

/// Why an amount is missing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Gap {
    /// No token counts were given.
    UsageUnavailable,
    /// The model is not in the price table.
    PricingUnavailable,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rates {
    pub input_micros_per_mtok: i64,
    pub output_micros_per_mtok: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Basis {
    pub model: Option<String>,
    pub input_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    pub rates: Option<Rates>,
    pub price_source: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Estimate {
    pub micros: Option<i64>,
    pub basis: Basis,
    pub gap: Option<Gap>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TokenUsage {
    pub input_tokens: i64,
    pub output_tokens: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Completed,
    Failed,
    Cancelled,
}

/// One try at the work: its reported usage and what that cost. Carries amounts and references, never prompts or inputs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Attempt {
    pub attempt_id: String,
    pub retry_of: Option<String>,
    pub outcome: Outcome,
    pub model: String,
    pub usage: Option<TokenUsage>,
    pub reference: Option<String>,
    pub reported_by: String,
    pub reported_at: i64,
    pub cost_micros: Option<i64>,
    pub gap: Option<Gap>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub at: i64,
    pub by: String,
    pub kind: String,
    pub attempt_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JointRun {
    pub id: String,
    pub work_order: WorkOrderRef,
    /// The one workspace named to pay. Never changed, never replaced by another.
    pub sponsor_workspace_id: String,
    pub ceiling_micros: i64,
    pub estimate: Estimate,
    pub state: State,
    pub proposed_by: String,
    pub proposed_at: i64,
    pub decided_by: Option<String>,
    pub decided_at: Option<i64>,
    pub decision_note: Option<String>,
    pub reserved_micros: Option<i64>,
    /// `YYYY-MM` the reservation was taken in; capacity counts it in that month.
    pub reserved_period: Option<String>,
    pub cancelled_by: Option<String>,
    pub cancelled_at: Option<i64>,
    pub reconciled_by: Option<String>,
    pub reconciled_at: Option<i64>,
    pub attempts: Vec<Attempt>,
    pub events: Vec<Event>,
}

/// What a sponsor workspace can still hold. `limit_micros` is `None` when no budget applies.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Capacity {
    pub scope: &'static str,
    pub limit_micros: Option<i64>,
    pub used_micros: i64,
}

impl Capacity {
    pub fn available(&self) -> Option<i64> {
        self.limit_micros.map(|l| (l - self.used_micros).max(0))
    }
    pub fn can_hold(&self, amount: i64) -> bool {
        self.available().is_none_or(|a| amount <= a)
    }
}

/// The settled picture of one run, in micro-USD. `charged + held + released == reserved` always.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Statement {
    pub reserved_micros: i64,
    /// Sum of attempts whose cost is known (gaps are not in it).
    pub settled_micros: i64,
    /// The part of `settled` the reservation covers: what the sponsor pays.
    pub charged_micros: i64,
    /// Settled beyond the reservation. Nobody is billed for it; it needs a new approval.
    pub unfunded_micros: i64,
    pub held_micros: i64,
    pub released_micros: i64,
    pub attempts: usize,
    pub gaps: usize,
    pub complete: bool,
    pub closed: bool,
}

// ---------------------------------------------------------------- input

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EstimateIn {
    pub model: Option<String>,
    pub input_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProposeIn {
    pub request_id: Option<String>,
    pub work_order: WorkOrderRef,
    pub sponsor_workspace_id: String,
    pub ceiling_micros: i64,
    pub estimate: Option<EstimateIn>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DecideIn {
    pub decision: String,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AttemptIn {
    pub attempt_id: String,
    pub retry_of: Option<String>,
    pub outcome: Outcome,
    pub model: String,
    pub usage: Option<TokenUsage>,
    pub reference: Option<String>,
}

/// Parses a request body; a body that names anything else (a prompt, an input) is refused by field name, never echoed.
pub fn parse<T: serde::de::DeserializeOwned>(body: Value) -> MiniResult<T> {
    serde_json::from_value(body).map_err(|e| {
        MiniError::invalid(format!(
            "Joint run request is not valid: {e}. Receipts carry amounts and references only."
        ))
    })
}

fn ident(v: &str, what: &str) -> MiniResult<()> {
    let ok = !v.is_empty()
        && v.len() <= 80
        && v.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':' | '/' | '#'));
    if ok {
        Ok(())
    } else {
        Err(MiniError::invalid(format!(
            "{what} must be 1 to 80 letters, digits or - _ . : / #."
        )))
    }
}

fn tokens(v: i64, what: &str) -> MiniResult<i64> {
    if (0..=MAX_TOKENS).contains(&v) {
        Ok(v)
    } else {
        Err(MiniError::invalid(format!(
            "{what} must be a whole number from 0 to {MAX_TOKENS}."
        )))
    }
}

fn usage_in(u: &TokenUsage) -> MiniResult<()> {
    tokens(u.input_tokens, "inputTokens")?;
    tokens(u.output_tokens, "outputTokens")?;
    Ok(())
}

pub fn conflict(msg: impl Into<String>) -> MiniError {
    MiniError::new(ErrorCode::Conflict, msg)
}

// ---------------------------------------------------------------- prices

/// What `usage` costs on `model`: whole micro-USD rounded up, or the gap that stops anyone naming a number.
pub fn price(model: &str, usage: Option<&TokenUsage>) -> Result<(i64, Rates), Gap> {
    let u = usage.ok_or(Gap::UsageUnavailable)?;
    let (rin, rout) = pricing::known_rate(model).ok_or(Gap::PricingUnavailable)?;
    let cost = pricing::cost_micros(
        model,
        &Usage {
            input: u.input_tokens.max(0) as u64,
            output: u.output_tokens.max(0) as u64,
            ..Default::default()
        },
    );
    let rates = Rates {
        input_micros_per_mtok: rin as i64,
        output_micros_per_mtok: rout as i64,
    };
    Ok((cost, rates))
}

pub fn make_estimate(input: Option<&EstimateIn>) -> MiniResult<Estimate> {
    let empty = EstimateIn {
        model: None,
        input_tokens: None,
        output_tokens: None,
    };
    let e = input.unwrap_or(&empty);
    let model = match e.model.as_deref().map(str::trim).filter(|m| !m.is_empty()) {
        Some(m) => {
            ident(m, "estimate.model")?;
            Some(m.to_string())
        }
        None => None,
    };
    let input_tokens = e
        .input_tokens
        .map(|v| tokens(v, "estimate.inputTokens"))
        .transpose()?;
    let output_tokens = e
        .output_tokens
        .map(|v| tokens(v, "estimate.outputTokens"))
        .transpose()?;
    let mut basis = Basis {
        model: model.clone(),
        input_tokens,
        output_tokens,
        rates: None,
        price_source: PRICE_SOURCE.into(),
    };
    let (Some(m), Some(i), Some(o)) = (model, input_tokens, output_tokens) else {
        return Ok(Estimate {
            micros: None,
            basis,
            gap: Some(Gap::UsageUnavailable),
        });
    };
    match price(
        &m,
        Some(&TokenUsage {
            input_tokens: i,
            output_tokens: o,
        }),
    ) {
        Ok((micros, rates)) => {
            basis.rates = Some(rates);
            Ok(Estimate {
                micros: Some(micros),
                basis,
                gap: None,
            })
        }
        Err(gap) => Ok(Estimate {
            micros: None,
            basis,
            gap: Some(gap),
        }),
    }
}

// ---------------------------------------------------------------- the lifecycle

/// What happened when an attempt was reported.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Recorded {
    New,
    /// The same attempt again: nothing changed.
    Repeat,
    /// An attempt that had a gap now has its amount.
    GapFilled,
}

impl JointRun {
    pub fn propose(
        id: String,
        input: &ProposeIn,
        estimate: Estimate,
        by: &str,
        now: i64,
    ) -> MiniResult<JointRun> {
        ident(&id, "requestId")?;
        ident(&input.work_order.id, "workOrder.id")?;
        if input.work_order.requesting_workspace_id == input.work_order.producing_workspace_id {
            return Err(MiniError::invalid("A joint run is shared by two teams: the requesting and producing workspaces must differ."));
        }
        if !(1..=MAX_MICROS).contains(&input.ceiling_micros) {
            return Err(MiniError::invalid(format!(
                "ceilingMicros must be a whole number of micro-USD from 1 to {MAX_MICROS}."
            )));
        }
        let mut run = JointRun {
            id,
            work_order: input.work_order.clone(),
            sponsor_workspace_id: input.sponsor_workspace_id.clone(),
            ceiling_micros: input.ceiling_micros,
            estimate,
            state: State::Proposed,
            proposed_by: by.into(),
            proposed_at: now,
            decided_by: None,
            decided_at: None,
            decision_note: None,
            reserved_micros: None,
            reserved_period: None,
            cancelled_by: None,
            cancelled_at: None,
            reconciled_by: None,
            reconciled_at: None,
            attempts: vec![],
            events: vec![],
        };
        run.log("proposed", by, now, None);
        Ok(run)
    }

    /// The same proposal again (same request id): same job, sponsor, ceiling and estimate.
    pub fn same_proposal(&self, other: &JointRun) -> bool {
        self.work_order == other.work_order
            && self.sponsor_workspace_id == other.sponsor_workspace_id
            && self.ceiling_micros == other.ceiling_micros
            && self.estimate == other.estimate
    }

    fn log(&mut self, kind: &str, by: &str, at: i64, attempt_id: Option<&str>) {
        if self.events.len() < MAX_EVENTS {
            self.events.push(Event {
                at,
                by: by.into(),
                kind: kind.into(),
                attempt_id: attempt_id.map(String::from),
            });
        }
    }

    /// Reserves the ceiling. `Ok(true)` if it changed, `Ok(false)` if it was already approved (nothing is reserved twice).
    /// `Err` when the sponsor cannot hold the ceiling: the run stays proposed and nobody else is asked.
    pub fn approve(
        &mut self,
        by: &str,
        cap: &Capacity,
        period: &str,
        now: i64,
    ) -> MiniResult<bool> {
        match self.state {
            State::Approved => Ok(false),
            State::Proposed => {
                if !cap.can_hold(self.ceiling_micros) {
                    return Err(MiniError::new(ErrorCode::DeniedByRule, "The sponsor has no capacity for this ceiling.").with_detail(json!({
                        "reason": "sponsor_capacity", "scope": cap.scope, "requiredMicros": self.ceiling_micros, "availableMicros": cap.available(),
                    })));
                }
                self.state = State::Approved;
                self.decided_by = Some(by.into());
                self.decided_at = Some(now);
                self.reserved_micros = Some(self.ceiling_micros);
                self.reserved_period = Some(period.into());
                self.log("approved", by, now, None);
                Ok(true)
            }
            s => Err(conflict(format!(
                "This joint run is {}; it cannot be approved.",
                s.as_str()
            ))),
        }
    }

    /// Notes that an approval was refused for capacity, once (a sponsor pressing again does not flood the log).
    /// Returns whether it added an entry.
    pub fn note_capacity_blocked(&mut self, by: &str, now: i64) -> bool {
        if self.state != State::Proposed || self.events.last().is_some_and(|e| e.kind == "capacity_blocked") {
            return false;
        }
        let before = self.events.len();
        self.log("capacity_blocked", by, now, None);
        self.events.len() > before
    }

    pub fn decline(&mut self, by: &str, note: Option<String>, now: i64) -> MiniResult<bool> {
        match self.state {
            State::Declined => Ok(false),
            State::Proposed => {
                self.state = State::Declined;
                self.decided_by = Some(by.into());
                self.decided_at = Some(now);
                self.decision_note = note;
                self.log("declined", by, now, None);
                Ok(true)
            }
            s => Err(conflict(format!(
                "This joint run is {}; it cannot be declined.",
                s.as_str()
            ))),
        }
    }

    pub fn cancel(&mut self, by: &str, now: i64) -> MiniResult<bool> {
        match self.state {
            State::Cancelled => Ok(false),
            State::Proposed | State::Approved => {
                self.state = State::Cancelled;
                self.cancelled_by = Some(by.into());
                self.cancelled_at = Some(now);
                self.log("cancelled", by, now, None);
                Ok(true)
            }
            s => Err(conflict(format!(
                "This joint run is {}; it cannot be cancelled.",
                s.as_str()
            ))),
        }
    }

    /// Closes the books: the hold drops to what settled. Refused while an attempt still has a gap (the amount is not known).
    pub fn reconcile(&mut self, by: &str, now: i64) -> MiniResult<bool> {
        match self.state {
            State::Reconciled => Ok(false),
            State::Approved | State::Cancelled if self.reserved_micros.is_some() => {
                let gaps = self.attempts.iter().filter(|a| a.gap.is_some()).count();
                if gaps > 0 {
                    return Err(conflict(format!("{gaps} attempt(s) have no known amount yet; report their usage or price before reconciling.")));
                }
                self.state = State::Reconciled;
                self.reconciled_by = Some(by.into());
                self.reconciled_at = Some(now);
                self.log("reconciled", by, now, None);
                Ok(true)
            }
            s => Err(conflict(format!(
                "This joint run is {} with nothing reserved; there is nothing to reconcile.",
                s.as_str()
            ))),
        }
    }

    /// Records one attempt (or a repeat, or the missing amount of an earlier one). Only a funded run takes new attempts, and
    /// never once its reservation is used up: no other payer picks up the rest.
    pub fn record_attempt(
        &mut self,
        input: &AttemptIn,
        by: &str,
        now: i64,
    ) -> MiniResult<Recorded> {
        ident(&input.attempt_id, "attemptId")?;
        ident(&input.model, "model")?;
        if let Some(r) = &input.reference {
            ident(r, "reference")?;
        }
        if let Some(r) = &input.retry_of {
            ident(r, "retryOf")?;
        }
        if let Some(u) = &input.usage {
            usage_in(u)?;
        }
        if let Some(existing) = self
            .attempts
            .iter()
            .position(|a| a.attempt_id == input.attempt_id)
        {
            return self.repeat_attempt(existing, input, by, now);
        }
        if self.state != State::Approved || self.reserved_micros.is_none() {
            return Err(conflict(format!(
                "This joint run is {} and not funded; no usage can be booked to it.",
                self.state.as_str()
            )));
        }
        if self.attempts.len() >= MAX_ATTEMPTS {
            return Err(MiniError::invalid(
                "This joint run has the most attempts it can hold.",
            ));
        }
        if let Some(prev) = &input.retry_of {
            let p = self
                .attempts
                .iter()
                .find(|a| &a.attempt_id == prev)
                .ok_or_else(|| {
                    MiniError::invalid("retryOf names an attempt this joint run does not have.")
                })?;
            if p.outcome == Outcome::Completed {
                return Err(conflict(
                    "A completed attempt is not retried: that would pay for the same work twice.",
                ));
            }
        }
        let st = self.statement();
        if st.charged_micros >= st.reserved_micros {
            return Err(MiniError::new(ErrorCode::DeniedByRule, "The reservation is used up. The sponsor must approve a new request; nobody else is charged.")
                .with_detail(json!({"reason": "reservation_exhausted"})));
        }
        let (cost_micros, gap) = match price(&input.model, input.usage.as_ref()) {
            Ok((c, _)) => (Some(c), None),
            Err(g) => (None, Some(g)),
        };
        self.attempts.push(Attempt {
            attempt_id: input.attempt_id.clone(),
            retry_of: input.retry_of.clone(),
            outcome: input.outcome,
            model: input.model.clone(),
            usage: input.usage,
            reference: input.reference.clone(),
            reported_by: by.into(),
            reported_at: now,
            cost_micros,
            gap,
        });
        self.log("attempt_recorded", by, now, Some(&input.attempt_id));
        Ok(Recorded::New)
    }

    fn repeat_attempt(
        &mut self,
        idx: usize,
        input: &AttemptIn,
        by: &str,
        now: i64,
    ) -> MiniResult<Recorded> {
        let a = &self.attempts[idx];
        if a.retry_of != input.retry_of
            || a.outcome != input.outcome
            || a.model != input.model
            || (input.reference.is_some() && a.reference != input.reference)
        {
            return Err(conflict(
                "This attempt id was already reported with different details.",
            ));
        }
        match (a.gap, &a.usage, &input.usage) {
            (None, Some(old), Some(new)) if old != new => Err(conflict("This attempt already settled with different usage; a settled amount is never changed.")),
            (Some(_), old, new) => {
                let usage = new.or(*old);
                match price(&input.model, usage.as_ref()) {
                    Ok((cost, _)) if self.state != State::Reconciled => {
                        let a = &mut self.attempts[idx];
                        a.usage = usage;
                        a.cost_micros = Some(cost);
                        a.gap = None;
                        self.log("attempt_gap_filled", by, now, Some(&input.attempt_id));
                        Ok(Recorded::GapFilled)
                    }
                    _ => Ok(Recorded::Repeat),
                }
            }
            _ => Ok(Recorded::Repeat),
        }
    }

    /// Same witness before and after settlement; cancellations and attempt changes invalidate old reviews.
    pub fn settlement_review(&self) -> Option<String> {
        let reserved = self.reserved_micros?;
        if !matches!(self.state, State::Approved | State::Cancelled | State::Reconciled)
            || self.attempts.iter().any(|a| a.gap.is_some())
        {
            return None;
        }
        let reviewed = json!([
            "mini-joint-run-settlement-v1", self.id, self.work_order, self.sponsor_workspace_id,
            self.ceiling_micros, reserved, self.reserved_period, self.cancelled_at, self.attempts,
        ]);
        Some(format!("{:x}", Sha256::digest(reviewed.to_string().as_bytes())))
    }

    /// What this run holds against its sponsor's capacity: the whole reservation until it is reconciled, then only what settled.
    pub fn committed_micros(&self) -> i64 {
        match (self.state, self.reserved_micros) {
            (State::Approved | State::Cancelled, Some(r)) => r,
            (State::Reconciled, Some(_)) => self.statement().charged_micros,
            _ => 0,
        }
    }

    pub fn statement(&self) -> Statement {
        let reserved = self.reserved_micros.unwrap_or(0);
        let settled: i64 = self.attempts.iter().filter_map(|a| a.cost_micros).sum();
        let charged = settled.min(reserved);
        let closed = self.state == State::Reconciled;
        let gaps = self.attempts.iter().filter(|a| a.gap.is_some()).count();
        Statement {
            reserved_micros: reserved,
            settled_micros: settled,
            charged_micros: charged,
            unfunded_micros: settled - charged,
            held_micros: if closed { 0 } else { reserved - charged },
            released_micros: if closed { reserved - charged } else { 0 },
            attempts: self.attempts.len(),
            gaps,
            complete: gaps == 0,
            closed,
        }
    }
}

// ---------------------------------------------------------------- who sees what

/// The roles one person holds on one run. A person may hold several (the views are unioned).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Roles {
    pub requester: bool,
    pub sponsor: bool,
    pub producer: bool,
}

impl Roles {
    pub fn any(self) -> bool {
        self.requester || self.sponsor || self.producer
    }
    /// Requester and sponsor see money; the producer sees whether it is funded and what it reported.
    fn money(self) -> bool {
        self.requester || self.sponsor
    }
    fn tokens(self) -> bool {
        self.sponsor || self.producer
    }
}

/// Workspace names for the view; an id with no name shows as itself.
pub type Names = HashMap<String, String>;

fn ws(names: &Names, id: &str) -> Value {
    json!({"id": id, "name": names.get(id).map(String::as_str).unwrap_or(id)})
}

/// The run as `roles` may see it. This is the only place a run becomes JSON for a caller, so what a role may not see
/// is not in the response.
///
/// * sponsor: everything, the capacity it would hold against, token counts, rates and the decision note;
/// * requester: ceiling, estimate with its basis, state, totals and a receipt per attempt (amounts and references), no capacity;
/// * producer: whether the run is funded and up to what, and its own attempts with tokens: no estimate, prices or totals.
pub fn view(run: &JointRun, roles: Roles, names: &Names, capacity: Option<&Capacity>) -> Value {
    let st = run.statement();
    let mut o = Map::new();
    o.insert("id".into(), json!(run.id));
    o.insert("state".into(), json!(run.state.as_str()));
    o.insert("workOrder".into(), json!({"id": run.work_order.id}));
    o.insert(
        "requestingWorkspace".into(),
        ws(names, &run.work_order.requesting_workspace_id),
    );
    o.insert(
        "producingWorkspace".into(),
        ws(names, &run.work_order.producing_workspace_id),
    );
    o.insert(
        "roles".into(),
        json!({"requester": roles.requester, "sponsor": roles.sponsor, "producer": roles.producer}),
    );
    o.insert("proposedAt".into(), json!(run.proposed_at));
    o.insert(
        "funded".into(),
        json!(run.state == State::Approved && st.charged_micros < st.reserved_micros),
    );
    if run.state == State::Approved {
        o.insert("fundedUpToMicros".into(), json!(run.reserved_micros));
    }
    if roles.money() {
        o.insert(
            "sponsorWorkspace".into(),
            ws(names, &run.sponsor_workspace_id),
        );
        o.insert("ceilingMicros".into(), json!(run.ceiling_micros));
        o.insert(
            "estimate".into(),
            json!({
                "micros": run.estimate.micros, "gap": run.estimate.gap, "basis": run.estimate.basis,
                "exceedsCeiling": run.estimate.micros.is_some_and(|m| m > run.ceiling_micros),
            }),
        );
        o.insert("statement".into(), json!(st));
        if let Some(review) = run.settlement_review() {
            if let Some(by) = &run.reconciled_by {
                o.insert("settlementReceipt".into(), json!({"review": review, "by": by}));
            } else {
                o.insert("settlementReview".into(), json!(review));
            }
        }
        if run.state == State::Declined || roles.sponsor {
            o.insert("decisionNote".into(), json!(run.decision_note));
        }
        o.insert("events".into(), json!(run.events));
    }
    if roles.sponsor {
        o.insert("proposedBy".into(), json!(run.proposed_by));
        if let Some(c) = capacity {
            o.insert("capacity".into(), json!({"scope": c.scope, "limitMicros": c.limit_micros, "usedMicros": c.used_micros, "availableMicros": c.available(), "wouldHold": run.ceiling_micros, "fits": c.can_hold(run.ceiling_micros)}));
        }
    }
    let attempts: Vec<Value> = run
        .attempts
        .iter()
        .map(|a| {
            let mut m = Map::new();
            m.insert("attemptId".into(), json!(a.attempt_id));
            m.insert("retryOf".into(), json!(a.retry_of));
            m.insert("outcome".into(), json!(a.outcome));
            m.insert("reference".into(), json!(a.reference));
            if roles.money() {
                m.insert("costMicros".into(), json!(a.cost_micros));
                m.insert("gap".into(), json!(a.gap));
            } else {
                m.insert("usageReported".into(), json!(a.usage.is_some()));
            }
            if roles.tokens() {
                m.insert("model".into(), json!(a.model));
                m.insert("usage".into(), json!(a.usage));
            }
            Value::Object(m)
        })
        .collect();
    o.insert("attempts".into(), Value::Array(attempts));
    Value::Object(o)
}

// ---------------------------------------------------------------- tests

#[cfg(test)]
mod tests {
    use super::*;

    fn wo() -> WorkOrderRef {
        WorkOrderRef {
            id: "wo-1".into(),
            requesting_workspace_id: "w-req".into(),
            producing_workspace_id: "w-prod".into(),
        }
    }
    fn est(model: &str, i: i64, o: i64) -> EstimateIn {
        EstimateIn {
            model: Some(model.into()),
            input_tokens: Some(i),
            output_tokens: Some(o),
        }
    }
    fn run(ceiling: i64) -> JointRun {
        let input = ProposeIn {
            request_id: None,
            work_order: wo(),
            sponsor_workspace_id: "w-sponsor".into(),
            ceiling_micros: ceiling,
            estimate: Some(est("claude-sonnet-4-6", 1000, 500)),
        };
        JointRun::propose(
            "jr-1".into(),
            &input,
            make_estimate(input.estimate.as_ref()).unwrap(),
            "u-req",
            10,
        )
        .unwrap()
    }
    fn open() -> Capacity {
        Capacity {
            scope: "unlimited",
            limit_micros: None,
            used_micros: 0,
        }
    }
    fn approved(ceiling: i64) -> JointRun {
        let mut r = run(ceiling);
        assert!(r.approve("u-spon", &open(), "2026-11", 20).unwrap());
        r
    }
    fn attempt(id: &str, outcome: Outcome, usage: Option<(i64, i64)>) -> AttemptIn {
        AttemptIn {
            attempt_id: id.into(),
            retry_of: None,
            outcome,
            model: "claude-sonnet-4-6".into(),
            usage: usage.map(|(i, o)| TokenUsage {
                input_tokens: i,
                output_tokens: o,
            }),
            reference: Some(format!("run-{id}")),
        }
    }

    #[test]
    fn estimate_is_integer_with_its_basis_and_gaps_are_not_zero() {
        // 1000 in at $3/M + 500 out at $15/M = 3,000 + 7,500 micro-USD.
        let e = make_estimate(Some(&est("claude-sonnet-4-6", 1000, 500))).unwrap();
        assert_eq!(e.micros, Some(10_500));
        assert_eq!(
            e.basis.rates,
            Some(Rates {
                input_micros_per_mtok: 3_000_000,
                output_micros_per_mtok: 15_000_000
            })
        );
        assert_eq!(e.basis.price_source, PRICE_SOURCE);
        let unknown = make_estimate(Some(&est("acme-internal-7b", 1000, 500))).unwrap();
        assert_eq!(
            (unknown.micros, unknown.gap),
            (None, Some(Gap::PricingUnavailable)),
            "an unknown model is a gap, not the gateway's fallback price"
        );
        let none = make_estimate(None).unwrap();
        assert_eq!((none.micros, none.gap), (None, Some(Gap::UsageUnavailable)));
        let partial = make_estimate(Some(&EstimateIn {
            model: Some("claude-sonnet-4-6".into()),
            input_tokens: Some(5),
            output_tokens: None,
        }))
        .unwrap();
        assert_eq!(partial.micros, None);
        assert!(make_estimate(Some(&est("claude-sonnet-4-6", -1, 0))).is_err());
        assert!(make_estimate(Some(&est("claude-sonnet-4-6", MAX_TOKENS + 1, 0))).is_err());
    }

    #[test]
    fn a_proposal_needs_two_teams_and_a_positive_ceiling() {
        let mut input = ProposeIn {
            request_id: None,
            work_order: wo(),
            sponsor_workspace_id: "s".into(),
            ceiling_micros: 0,
            estimate: None,
        };
        let est = make_estimate(None).unwrap();
        assert!(
            JointRun::propose("a".into(), &input, est.clone(), "u", 1).is_err(),
            "zero ceiling"
        );
        input.ceiling_micros = 5;
        input.work_order.producing_workspace_id = input.work_order.requesting_workspace_id.clone();
        assert!(
            JointRun::propose("a".into(), &input, est.clone(), "u", 1).is_err(),
            "one team"
        );
        input.work_order = wo();
        input.ceiling_micros = MAX_MICROS + 1;
        assert!(JointRun::propose("a".into(), &input, est, "u", 1).is_err());
    }

    #[test]
    fn approval_reserves_once_and_a_short_sponsor_reserves_nothing() {
        let mut r = run(50_000);
        let short = Capacity {
            scope: "workspace",
            limit_micros: Some(60_000),
            used_micros: 20_000,
        };
        let err = r.approve("u-spon", &short, "2026-11", 20).unwrap_err();
        assert_eq!(err.code, ErrorCode::DeniedByRule);
        assert_eq!(err.detail.as_ref().unwrap()["availableMicros"], 40_000);
        assert_eq!(
            (r.state, r.reserved_micros),
            (State::Proposed, None),
            "no reservation, no other payer"
        );
        let ok = Capacity {
            scope: "workspace",
            limit_micros: Some(60_000),
            used_micros: 10_000,
        };
        assert!(r.approve("u-spon", &ok, "2026-11", 21).unwrap());
        assert!(
            !r.approve("u-spon", &ok, "2026-11", 22).unwrap(),
            "approving again is a no-op"
        );
        assert_eq!(r.statement().reserved_micros, 50_000);
        assert_eq!(r.events.iter().filter(|e| e.kind == "approved").count(), 1);
    }

    #[test]
    fn declined_and_cancelled_runs_take_no_usage_and_move_nowhere() {
        let mut r = run(50_000);
        assert!(r
            .decline("u-spon", Some("not this quarter".into()), 20)
            .unwrap());
        assert!(!r.decline("u-spon", None, 21).unwrap());
        assert!(
            r.approve("u-spon", &open(), "2026-11", 22).is_err(),
            "a decline is final"
        );
        assert!(r.cancel("u-req", 23).is_err());
        let err = r
            .record_attempt(
                &attempt("a1", Outcome::Completed, Some((1, 1))),
                "u-prod",
                24,
            )
            .unwrap_err();
        assert_eq!(err.code, ErrorCode::Conflict);
        let mut c = run(50_000);
        assert!(c.cancel("u-req", 20).unwrap());
        assert!(!c.cancel("u-req", 21).unwrap());
        assert_eq!(c.statement().reserved_micros, 0);
        assert!(c.reconcile("u-req", 22).is_err(), "nothing was reserved");
    }

    #[test]
    fn retries_cancellations_and_repeats_reconcile_once() {
        let mut r = approved(100_000);
        // attempt 1 fails after using tokens (they were spent), attempt 2 retries it, attempt 3 was cancelled before it started.
        assert_eq!(
            r.record_attempt(
                &attempt("a1", Outcome::Failed, Some((1000, 0))),
                "u-prod",
                30
            )
            .unwrap(),
            Recorded::New
        );
        let mut retry = attempt("a2", Outcome::Completed, Some((1000, 500)));
        retry.retry_of = Some("a1".into());
        assert_eq!(
            r.record_attempt(&retry, "u-prod", 31).unwrap(),
            Recorded::New
        );
        assert_eq!(
            r.record_attempt(
                &attempt("a3", Outcome::Cancelled, Some((0, 0))),
                "u-prod",
                32
            )
            .unwrap(),
            Recorded::New
        );
        // the same reports again change nothing
        assert_eq!(
            r.record_attempt(
                &attempt("a1", Outcome::Failed, Some((1000, 0))),
                "u-prod",
                33
            )
            .unwrap(),
            Recorded::Repeat
        );
        assert_eq!(
            r.record_attempt(&retry, "u-prod", 34).unwrap(),
            Recorded::Repeat
        );
        assert_eq!(
            r.record_attempt(
                &attempt("a3", Outcome::Cancelled, Some((0, 0))),
                "u-prod",
                35
            )
            .unwrap(),
            Recorded::Repeat
        );
        let st = r.statement();
        assert_eq!(
            (
                st.attempts,
                st.settled_micros,
                st.charged_micros,
                st.held_micros
            ),
            (3, 3_000 + 10_500, 13_500, 86_500)
        );
        assert!(st.complete);
        // a completed attempt is never retried; a settled amount never changes
        let mut bad = attempt("a4", Outcome::Completed, Some((1, 1)));
        bad.retry_of = Some("a2".into());
        assert_eq!(
            r.record_attempt(&bad, "u-prod", 36).unwrap_err().code,
            ErrorCode::Conflict
        );
        assert!(r
            .record_attempt(&attempt("a1", Outcome::Failed, Some((9, 9))), "u-prod", 37)
            .is_err());
        assert!(
            r.record_attempt(
                &attempt("a1", Outcome::Completed, Some((1000, 0))),
                "u-prod",
                38
            )
            .is_err(),
            "other details, same id"
        );
        assert!(r.reconcile("u-req", 40).unwrap());
        assert!(!r.reconcile("u-req", 41).unwrap(), "reconciled once");
        let st = r.statement();
        assert_eq!(
            (st.charged_micros, st.held_micros, st.released_micros),
            (13_500, 0, 86_500)
        );
        assert_eq!(
            st.charged_micros + st.held_micros + st.released_micros,
            st.reserved_micros
        );
        assert_eq!(r.committed_micros(), 13_500);
    }

    #[test]
    fn missing_usage_or_price_is_a_gap_that_blocks_closing_until_filled() {
        let mut r = approved(100_000);
        r.record_attempt(&attempt("a1", Outcome::Completed, None), "u-prod", 30)
            .unwrap();
        let mut odd = attempt("a2", Outcome::Completed, Some((10, 10)));
        odd.model = "acme-internal-7b".into();
        r.record_attempt(&odd, "u-prod", 31).unwrap();
        let st = r.statement();
        assert_eq!(
            (st.settled_micros, st.gaps, st.complete),
            (0, 2, false),
            "no invented charge"
        );
        assert_eq!(r.attempts[0].gap, Some(Gap::UsageUnavailable));
        assert_eq!(r.attempts[1].gap, Some(Gap::PricingUnavailable));
        assert!(r.reconcile("u-req", 32).is_err());
        // the usage arrives later: the gap fills once, then repeats are no-ops
        assert_eq!(
            r.record_attempt(
                &attempt("a1", Outcome::Completed, Some((1000, 500))),
                "u-prod",
                33
            )
            .unwrap(),
            Recorded::GapFilled
        );
        assert_eq!(
            r.record_attempt(
                &attempt("a1", Outcome::Completed, Some((1000, 500))),
                "u-prod",
                34
            )
            .unwrap(),
            Recorded::Repeat
        );
        assert_eq!(r.attempts[0].cost_micros, Some(10_500));
        assert_eq!(
            r.record_attempt(&odd, "u-prod", 35).unwrap(),
            Recorded::Repeat,
            "still unpriced"
        );
        assert!(r.reconcile("u-req", 36).is_err());
    }

    #[test]
    fn nothing_beyond_the_reservation_is_billed_to_anyone() {
        let mut r = approved(12_000);
        r.record_attempt(
            &attempt("a1", Outcome::Completed, Some((1000, 500))),
            "u-prod",
            30,
        )
        .unwrap();
        // 10,500 settled of 12,000: the next attempt may start, and its 10,500 overshoots by 9,000
        r.record_attempt(
            &attempt("a2", Outcome::Completed, Some((1000, 500))),
            "u-prod",
            31,
        )
        .unwrap();
        let st = r.statement();
        assert_eq!(
            (
                st.settled_micros,
                st.charged_micros,
                st.unfunded_micros,
                st.held_micros
            ),
            (21_000, 12_000, 9_000, 0)
        );
        let err = r
            .record_attempt(
                &attempt("a3", Outcome::Completed, Some((1, 1))),
                "u-prod",
                32,
            )
            .unwrap_err();
        assert_eq!(
            err.code,
            ErrorCode::DeniedByRule,
            "an exhausted reservation takes no new attempt, and no other payer steps in"
        );
        assert_eq!(
            err.detail.as_ref().unwrap()["reason"],
            "reservation_exhausted"
        );
        assert!(r.reconcile("u-req", 33).unwrap());
        assert_eq!(r.statement().released_micros, 0);
    }

    #[test]
    fn cancelling_after_approval_keeps_the_hold_until_reconciled_and_still_takes_late_amounts() {
        let mut r = approved(100_000);
        r.record_attempt(&attempt("a1", Outcome::Cancelled, None), "u-prod", 30)
            .unwrap();
        assert!(r.cancel("u-spon", 31).unwrap());
        assert_eq!(r.committed_micros(), 100_000);
        assert!(
            r.record_attempt(
                &attempt("a2", Outcome::Completed, Some((1, 1))),
                "u-prod",
                32
            )
            .is_err(),
            "no new attempts once cancelled"
        );
        assert_eq!(
            r.record_attempt(
                &attempt("a1", Outcome::Cancelled, Some((0, 0))),
                "u-prod",
                33
            )
            .unwrap(),
            Recorded::GapFilled
        );
        assert!(r.reconcile("u-spon", 34).unwrap());
        assert_eq!(
            (r.statement().charged_micros, r.statement().released_micros),
            (0, 100_000)
        );
    }

    #[test]
    fn unknown_fields_such_as_prompts_are_refused_and_references_stay_short_ids() {
        let body = json!({"attemptId": "a1", "outcome": "completed", "model": "m", "prompt": "the secret plan"});
        let err = parse::<AttemptIn>(body).unwrap_err();
        assert!(
            err.message.contains("prompt") && !err.message.contains("secret plan"),
            "{}",
            err.message
        );
        let mut r = approved(1000);
        let mut a = attempt("a1", Outcome::Completed, Some((1, 1)));
        a.reference = Some("the customer's confidential brief".into());
        assert!(
            r.record_attempt(&a, "u", 1).is_err(),
            "free text is not a reference"
        );
    }

    #[test]
    fn each_role_sees_only_its_detail() {
        let mut r = approved(100_000);
        r.record_attempt(
            &attempt("a1", Outcome::Completed, Some((1000, 500))),
            "u-prod",
            30,
        )
        .unwrap();
        let names: Names = [("w-sponsor".to_string(), "Finance".to_string())].into();
        let cap = Capacity {
            scope: "workspace",
            limit_micros: Some(500_000),
            used_micros: 5,
        };
        let sponsor = view(
            &r,
            Roles {
                sponsor: true,
                ..Default::default()
            },
            &names,
            Some(&cap),
        );
        let requester = view(
            &r,
            Roles {
                requester: true,
                ..Default::default()
            },
            &names,
            Some(&cap),
        );
        let producer = view(
            &r,
            Roles {
                producer: true,
                ..Default::default()
            },
            &names,
            Some(&cap),
        );
        assert!(sponsor.get("capacity").is_some() && sponsor["attempts"][0]["usage"].is_object());
        assert!(
            requester.get("capacity").is_none(),
            "the sponsor's budget is not the requester's to see"
        );
        assert_eq!(requester["attempts"][0]["costMicros"], 10_500);
        assert!(
            requester["attempts"][0].get("usage").is_none()
                && requester["attempts"][0].get("model").is_none()
        );
        assert_eq!(requester["sponsorWorkspace"]["name"], "Finance");
        for k in [
            "capacity",
            "estimate",
            "statement",
            "ceilingMicros",
            "events",
            "sponsorWorkspace",
            "decisionNote",
            "proposedBy",
        ] {
            assert!(producer.get(k).is_none(), "producer must not see {k}");
        }
        assert_eq!(producer["fundedUpToMicros"], 100_000);
        assert!(producer["attempts"][0].get("costMicros").is_none());
        assert_eq!(producer["attempts"][0]["usage"]["inputTokens"], 1000);
        let text = serde_json::to_string(&producer).unwrap();
        assert!(
            !text.contains("10500") && !text.contains("3000000"),
            "no price or amount in the producer view: {text}"
        );
    }
}
