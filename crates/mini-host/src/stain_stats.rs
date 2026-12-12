//! Stain's own health check (moonshots.html#stain, TRUST-HOST.md "## Stain"): rolling counts of the stained cards the
//! person was asked, how they ended, and how fast a vouch came, kept only on this device in kv `core:stain-stats`, one key
//! per UTC day (`YYYY-MM-DD`), the last 30 days. Counts and durations only: never a value, a site, a recipient or anything
//! else from a call's input. `GET /api/v1/trust/stain-stats` sums them up against the spec's kill criterion: "If more than
//! three in ten stained cards end in a vouch, or the median vouch takes under two seconds, it is theatre and the gate
//! should go."

use crate::state::HostState;
use crate::trust_model::DAY_MS;
use mini_contract::{Actor, ApprovalRequest, Decision, MiniResult};
use serde_json::{json, Value};
use std::sync::Mutex;

/// kv namespace of the per-day counts: `<YYYY-MM-DD>` → `{ stained, allowed, denied, vouched, vouchMs: [ms…] }`.
pub const NS: &str = "core:stain-stats";
/// How many UTC days are kept (today and the 29 before it).
pub const KEEP_DAYS: i64 = 30;
/// The most vouch-speed samples kept for one day.
pub const MAX_SAMPLES: usize = 200;
/// The share of decided stained cards that end in a vouch above which the gate is theatre.
pub const THEATRE_SHARE: f64 = 0.3;
/// The median vouch speed under which the gate is theatre.
pub const THEATRE_MEDIAN_MS: i64 = 2_000;
/// The fewest decided cards before the share is judged.
pub const MIN_DECIDED: u64 = 10;
/// The fewest vouch-speed samples before the median is judged.
pub const MIN_SAMPLES: usize = 5;

/// The detail key that marks a request whose first vouch was already timed (only the first vouch per request counts).
pub const VOUCH_MS_KEY: &str = "stainVouchMs";

/// One day's read-modify-write is serialized here, so two counts at once both land.
static LOCK: Mutex<()> = Mutex::new(());

/// What moved.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Count {
    /// A stained request was created and asks the person.
    Stained,
    /// The person allowed a stained request (Allow once).
    Allowed,
    /// The person did not allow a stained request.
    Denied,
    /// The person allowed a stained request that carried a vouch.
    Vouched,
}

impl Count {
    fn key(self) -> &'static str {
        match self {
            Count::Stained => "stained",
            Count::Allowed => "allowed",
            Count::Denied => "denied",
            Count::Vouched => "vouched",
        }
    }
}

/// The UTC day of a unix-ms instant, `YYYY-MM-DD`.
pub fn day_key(ms: i64) -> String {
    let d = time::OffsetDateTime::from_unix_timestamp(ms.div_euclid(1000)).unwrap_or(time::OffsetDateTime::UNIX_EPOCH).date();
    format!("{:04}-{:02}-{:02}", d.year(), u8::from(d.month()), d.day())
}

/// The oldest day still kept at `now`.
fn oldest_kept(now: i64) -> String {
    day_key(now - (KEEP_DAYS - 1) * DAY_MS)
}

/// A stained card the person sees: a stained call by anyone but the person (or Mini itself), asked of the person on this
/// device. One routed to an org's admins is not counted, and neither are their decisions.
pub fn counts(r: &ApprovalRequest) -> bool {
    r.detail.get("stain").is_some_and(|v| !v.is_null()) && !matches!(r.actor, Actor::User | Actor::System) && r.routed_to == "user"
}

/// The days kept, oldest first, deleting any older than [`KEEP_DAYS`] (and any key that is not a day).
fn days(state: &HostState, now: i64) -> MiniResult<Vec<(String, Value)>> {
    let oldest = oldest_kept(now);
    let mut out = Vec::new();
    for (k, v) in state.store.kv_get_prefix(NS, "")? {
        let is_day = k.len() == 10 && k.as_bytes()[4] == b'-' && k.as_bytes()[7] == b'-';
        if !is_day || k < oldest {
            state.store.kv_delete(NS, &k)?;
            continue;
        }
        out.push((k, v));
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(out)
}

fn update(state: &HostState, now: i64, f: impl FnOnce(&mut Value)) -> MiniResult<()> {
    let _guard = LOCK.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let key = day_key(now);
    let kept = days(state, now)?;
    let mut day = kept.into_iter().find(|(k, _)| *k == key).map_or_else(|| json!({}), |(_, v)| v);
    if !day.is_object() {
        day = json!({});
    }
    f(&mut day);
    state.store.kv_set(NS, &key, &day)
}

/// Count one stained card event today. Best effort: a count that cannot be written is dropped, never the decision.
pub fn note(state: &HostState, what: Count, now: i64) {
    let res = update(state, now, |day| {
        let n = day[what.key()].as_u64().unwrap_or(0) + 1;
        day[what.key()] = json!(n);
    });
    if let Err(e) = res {
        tracing::debug!("stain stats: {e}");
    }
}

/// Keep how long the first vouch on a stained card took after the card was made (at most [`MAX_SAMPLES`] a day).
pub fn note_vouch_ms(state: &HostState, ms: i64, now: i64) {
    let res = update(state, now, |day| {
        let mut list: Vec<Value> = day["vouchMs"].as_array().cloned().unwrap_or_default();
        if list.len() < MAX_SAMPLES {
            list.push(json!(ms.max(0)));
        }
        day["vouchMs"] = Value::Array(list);
    });
    if let Err(e) = res {
        tracing::debug!("stain stats: {e}");
    }
}

/// The person decided a stained card: count Allow once (and a vouch it carried) or Don't allow. Only the person's own
/// decision on Mini (`by == "user"`) counts.
pub fn decided(state: &HostState, r: &ApprovalRequest, by: &str, now: i64) {
    if by != "user" || !counts(r) {
        return;
    }
    match r.decision {
        Some(Decision::Deny) => note(state, Count::Denied, now),
        Some(_) => {
            note(state, Count::Allowed, now);
            if r.detail["stain"].get("vouched").is_some_and(|v| !v.is_null()) {
                note(state, Count::Vouched, now);
            }
        }
        None => {}
    }
}

fn median(mut v: Vec<i64>) -> Option<i64> {
    if v.is_empty() {
        return None;
    }
    v.sort_unstable();
    let n = v.len();
    Some(if n % 2 == 1 { v[n / 2] } else { (v[n / 2 - 1] + v[n / 2]) / 2 })
}

/// `GET /api/v1/trust/stain-stats`: `{ days, stained, allowed, denied, vouched, vouchShare, medianVouchMs, theatre }` over
/// the last [`KEEP_DAYS`] days.
pub fn summary(state: &HostState, now: i64) -> MiniResult<Value> {
    let kept = {
        let _guard = LOCK.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        days(state, now)?
    };
    let (mut stained, mut allowed, mut denied, mut vouched) = (0u64, 0u64, 0u64, 0u64);
    let mut samples: Vec<i64> = Vec::new();
    for (_, d) in &kept {
        let n = |k: &str| d[k].as_u64().unwrap_or(0);
        stained += n("stained");
        allowed += n("allowed");
        denied += n("denied");
        vouched += n("vouched");
        samples.extend(d["vouchMs"].as_array().into_iter().flatten().filter_map(Value::as_i64));
    }
    let decided = allowed + denied;
    #[allow(clippy::cast_precision_loss)]
    let share = (decided > 0).then(|| vouched as f64 / decided as f64);
    let n_samples = samples.len();
    let median_ms = median(samples);
    let theatre = (decided >= MIN_DECIDED && share.is_some_and(|s| s > THEATRE_SHARE))
        || (n_samples >= MIN_SAMPLES && median_ms.is_some_and(|m| m < THEATRE_MEDIAN_MS));
    Ok(json!({
        "days": KEEP_DAYS,
        "stained": stained,
        "allowed": allowed,
        "denied": denied,
        "vouched": vouched,
        "vouchShare": share,
        "medianVouchMs": median_ms,
        "theatre": theatre,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn host() -> (tempfile::TempDir, crate::Host) {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("p")).memory_keystore().port(0).ui_dir(None).build().unwrap();
        (dir, host)
    }

    #[test]
    fn days_are_utc_and_only_the_last_thirty_are_kept() {
        assert_eq!(day_key(0), "1970-01-01");
        assert_eq!(day_key(1_796_256_000_000 - 1), "2026-12-02");
        let (_d, h) = host();
        let st = &h.state;
        let now = 1_796_256_000_000 + 3_600_000; // 2026-12-03, 01:00 UTC
        note(st, Count::Stained, now - 40 * DAY_MS);
        note(st, Count::Stained, now - 29 * DAY_MS);
        note(st, Count::Stained, now);
        note(st, Count::Allowed, now);
        note(st, Count::Vouched, now);
        note_vouch_ms(st, 1_500, now);
        let s = summary(st, now).unwrap();
        assert_eq!((s["stained"].as_u64(), s["allowed"].as_u64(), s["vouched"].as_u64()), (Some(2), Some(1), Some(1)), "{s}");
        assert_eq!(s["medianVouchMs"], 1_500);
        assert_eq!(s["vouchShare"], 1.0);
        assert_eq!(s["theatre"], false, "too few to judge: {s}");
        // the 40-day-old day is gone from the store
        assert_eq!(st.store.kv_get_prefix(NS, "").unwrap().len(), 2);
    }

    #[test]
    fn samples_are_bounded_per_day_and_the_median_judges_theatre() {
        let (_d, h) = host();
        let st = &h.state;
        let now = 1_796_256_000_000;
        for i in 0..(MAX_SAMPLES as i64 + 10) {
            note_vouch_ms(st, 1_000 + i, now);
        }
        let day = st.store.kv_get(NS, &day_key(now)).unwrap().unwrap();
        assert_eq!(day["vouchMs"].as_array().unwrap().len(), MAX_SAMPLES);
        let s = summary(st, now).unwrap();
        assert_eq!(s["medianVouchMs"], 1_099, "{s}");
        assert_eq!(s["theatre"], true, "{s}");
        assert_eq!(s["vouchShare"], Value::Null);
        assert_eq!(median(vec![3, 1, 2]), Some(2));
        assert_eq!(median(vec![]), None);
    }

    #[test]
    fn only_the_persons_own_decision_on_a_stained_card_is_counted() {
        let (_d, h) = host();
        let st = &h.state;
        let agent = Actor::Agent { app_id: "dev.test.agent".into(), run_id: "run_1".into() };
        let stain = json!({ "stain": { "from": ["mail.example"], "vouched": { "count": 1, "of": 1 } } });
        let req = |actor: &Actor, detail: Value, decision: Decision, routed: &str| {
            let mut r = crate::dispatch::new_request(mini_contract::RequestKind::Action, actor, Some("dev.test.work"), Some("work.send.v1"), None, "Send".into(), detail, mini_contract::Risk::Low, None);
            r.decision = Some(decision);
            r.routed_to = routed.into();
            r
        };
        let now = 1_796_256_000_000;
        // an org admin's decision, a request routed to the org, a call with no stain and the person's own call: none counts
        decided(st, &req(&agent, stain.clone(), Decision::AllowOnce, "org:acme"), "org:acme", now);
        decided(st, &req(&agent, stain.clone(), Decision::AllowOnce, "org:acme"), "user", now);
        decided(st, &req(&agent, json!({}), Decision::Deny, "user"), "user", now);
        decided(st, &req(&Actor::User, stain.clone(), Decision::Deny, "user"), "user", now);
        let s = summary(st, now).unwrap();
        assert_eq!((s["allowed"].as_u64(), s["denied"].as_u64(), s["vouched"].as_u64()), (Some(0), Some(0), Some(0)), "{s}");
        // the person's Allow once on the agent's vouched card counts as allowed and vouched
        decided(st, &req(&agent, stain, Decision::AllowOnce, "user"), "user", now);
        let s = summary(st, now).unwrap();
        assert_eq!((s["allowed"].as_u64(), s["denied"].as_u64(), s["vouched"].as_u64()), (Some(1), Some(0), Some(1)), "{s}");
    }
}
