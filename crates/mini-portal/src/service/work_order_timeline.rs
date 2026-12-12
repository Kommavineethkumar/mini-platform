//! Shared order history from durable business records. Never copy a transcript, free-text audit detail,
//! grant contents, or a deliverable artifact into this view.
use super::{load, person};
use crate::model::User;
use crate::service::{agent_services, boundary_release, deliverable, evidence_grant};
use crate::store::Tx;
use mini_contract::MiniResult;
use serde_json::{json, Value};

const LIMIT: usize = 80;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Source {
    WorkOrder,
    EvidenceGrant,
    Deliverable,
    BoundaryRelease,
    VerificationCheckpoint,
    FixtureResult,
    RecommendationSummary,
}

impl Source {
    fn name(self) -> &'static str {
        match self {
            Self::WorkOrder => "workOrder",
            Self::EvidenceGrant => "evidenceGrant",
            Self::Deliverable => "deliverable",
            Self::BoundaryRelease => "boundaryRelease",
            Self::VerificationCheckpoint => "verificationCheckpoint",
            Self::FixtureResult => "fixtureResult",
            Self::RecommendationSummary => "recommendationSummary",
        }
    }
}

pub(crate) struct Event {
    pub(crate) at: i64,
    pub(crate) source: Source,
    pub(crate) record: String,
    pub(crate) actor: Option<String>,
    pub(crate) step: &'static str,
    /// An append-only index or an immutable revision number, not a rank in the timeline.
    pub(crate) sequence: usize,
    pub(crate) revision: Option<u32>,
    pub(crate) phase: u8,
    pub(crate) certainty: &'static str,
    pub(crate) state: Option<&'static str>,
}

impl Event {
    fn id(&self) -> String {
        format!("{}:{}:{}:{}", self.source.name(), self.record, self.sequence, self.step)
    }

    fn view(&self, tx: &mut dyn Tx) -> MiniResult<Value> {
        let actor = self.actor.as_deref().map(|id| person(tx, id)).transpose()?;
        Ok(json!({
            "id":self.id(), "at":self.at, "source":self.source.name(), "recordId":self.record,
            "actor":actor, "step":self.step, "revision":self.revision, "certainty":self.certainty, "state":self.state,
        }))
    }
}

fn sort(events: &mut [Event]) {
    // A delivery verdict and the resulting order closure may have the exact same timestamp.
    let lane = |e: &Event| if e.step == "order_delivered" { 4 }
        else if e.source == Source::VerificationCheckpoint { 5 }
        else if e.source == Source::FixtureResult { 6 }
        else if e.source == Source::RecommendationSummary { 7 } else { e.source as u8 };
    events.sort_by(|a, b| (a.at, lane(a), &a.record, a.sequence, a.phase)
        .cmp(&(b.at, lane(b), &b.record, b.sequence, b.phase)));
}

/// Both teams can inspect what was actually recorded without needing organization audit access.
pub fn get(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Value> {
    let (order, sides) = load(tx, user, id)?;
    let mut events = Vec::new();
    for (i, event) in order.history.iter().enumerate() {
        let step = match event.action.as_str() {
            "submit" => "order_requested",
            "clarify" => "clarification_requested",
            "answer" => "clarification_answered",
            "accept" => "order_accepted",
            "decline" => "order_declined",
            "withdraw" => "order_withdrawn",
            "deliver" => "order_delivered",
            "assignment_transferred" => "assignment_transferred",
            _ => "order_status_recorded",
        };
        events.push(Event { at: event.at, source: Source::WorkOrder, record: order.id.clone(),
            actor: Some(event.by.clone()), step, sequence: i, revision: None, phase: 0, certainty: "recorded", state: None });
    }
    let has_grants = evidence_grant::append_timeline(tx, user, id, &mut events)? > 0;
    let has_delivery = deliverable::append_timeline(tx, user, id, &mut events)?;
    let (release_count, expired_history) = boundary_release::append_timeline(tx, user, id, &mut events)?;
    crate::service::p107_fixture_dispatch::result::append_timeline(tx, &order.id, &mut events)?;
    sort(&mut events);
    let omitted = events.len().saturating_sub(LIMIT);
    let output: Vec<Value> = events[omitted..].iter().map(|e| e.view(tx)).collect::<MiniResult<_>>()?;
    let mut out = json!({
        "workOrderId":order.id, "events":output, "earlierEventsOmitted":omitted.saturating_add(expired_history),
        "coverage":{
            "workOrder": "retained_history",
            "evidenceGrants": if has_grants { "retained_milestones" } else { "none_recorded" },
            "deliverable": if has_delivery { "current_terms_and_retained_revisions" } else { "none_recorded" },
            "approvalReleases": if release_count > 0 { "retained_history" } else { "none_recorded" },
            "agentPlan": "not_included",
            "agentExecution": "not_observed_by_portal",
        },
    });
    if let Some(status) = crate::service::p107_fixture_dispatch::shared_status(tx, &order, mini_contract::now_ms())? {
        out["fixtureDispatch"] = status;
    }
    if let Some(listing) = agent_services::work_order_listing_status(tx, user, &order)? {
        out["serviceListing"] = listing;
    }
    if sides.receiving { super::assignment::add_timeline_status(tx,user,&order,&mut out)?; }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sorts_late_records_by_observed_time_and_retained_order_not_arrival_order() {
        let row = |at, sequence| Event { at, sequence, source: Source::WorkOrder, record: "one".into(),
            actor: None, step: "order_requested", revision: None, phase: 0, certainty: "recorded", state: None };
        let mut rows = [row(8, 0), row(3, 2), row(3, 1)];
        let latest = rows[0].id();
        sort(&mut rows);
        assert_eq!(rows.iter().map(|r| (r.at, r.sequence)).collect::<Vec<_>>(), vec![(3, 1), (3, 2), (8, 0)]);
        assert_eq!(rows[2].id(), latest);
    }
}
