//! Invoke receipts: a caller that repeats an `idempotencyKey` never runs a side-effecting action twice.
//!
//! One kv row per `(caller, key)` in `core:invoke-receipt`, written `pending` immediately before the action runs and
//! completed immediately after. The row records that the call ran, never what it returned: outputs are not stored.

use crate::state::HostState;
use mini_contract::{Actor, Context, ErrorCode, MiniError, MiniResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const NS: &str = "core:invoke-receipt";
/// A receipt answers retries for this long, then the sweep removes it.
pub const RECEIPT_MAX_AGE_MS: i64 = 7 * 24 * 60 * 60 * 1000;
/// The sweep keeps at most this many receipts per caller, newest first. The cap is each caller's own: a caller that
/// floods its keys loses its own oldest receipts, never another caller's.
pub const RECEIPT_MAX_ROWS: usize = 5_000;
/// Longest key a caller may send, in bytes.
pub const KEY_MAX_BYTES: usize = 200;

/// Hex characters of the caller tag that starts a row key.
const TAG_LEN: usize = 16;

const PENDING: &str = "pending";
const DONE: &str = "done";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Receipt {
    pub action: String,
    pub input_hash: String,
    /// The resolved workspace and project of the call.
    pub context: Value,
    pub state: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outcome: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error_code: Option<String>,
    pub invocation: String,
    pub started_at: i64,
}

impl Receipt {
    pub fn pending(action: &str, input_hash: String, ctx: &Context, invocation: &str, started_at: i64) -> Self {
        Receipt {
            action: action.to_string(),
            input_hash,
            context: json!({ "workspace": ctx.workspace, "project": ctx.project }),
            state: PENDING.into(),
            outcome: None,
            error_code: None,
            invocation: invocation.to_string(),
            started_at,
        }
    }

    /// Is `other` the same call: the same action, input and place?
    fn same_call(&self, other: &Receipt) -> bool {
        self.action == other.action && self.input_hash == other.input_hash && self.context == other.context
    }
}

pub enum Begin {
    Started,
    Existing(Receipt),
}

/// A key is 1 to 200 bytes with no control characters.
pub fn validate_key(key: &str) -> MiniResult<()> {
    if key.is_empty() || key.len() > KEY_MAX_BYTES || key.chars().any(char::is_control) {
        return Err(MiniError::invalid("idempotencyKey must be 1 to 200 printable characters"));
    }
    Ok(())
}

/// Who a key belongs to. Two callers never share a key; an agent's runs do, because its keys carry the run id.
/// Every `mini ... --as-agent NAME` arrives under the one agent id the host gives the command line, so there the name
/// is part of who is calling: two different agent programs that both pick `--key step-1` keep separate receipts.
pub fn caller(actor: &Actor) -> String {
    match actor {
        Actor::User => "user".into(),
        Actor::App { app_id } => format!("app:{app_id}"),
        Actor::Agent { app_id, .. } => format!("agent:{app_id}"),
        Actor::External { agent_id, name } if agent_id == crate::auth::CLI_AGENT_ID => format!("ext:{agent_id}:{name}"),
        Actor::External { agent_id, .. } => format!("ext:{agent_id}"),
        Actor::System => "system".into(),
    }
}

/// The kv key of a caller's receipt: `<caller tag>.<hash of caller and key>`. kv keys are stored in the clear even on
/// a protected profile, so the caller's own text is never the row key; the tag only says which rows share a caller,
/// which is what lets the sweep cap each caller on its own without unsealing a row.
pub fn row(caller: &str, key: &str) -> String {
    format!("{}.{}", caller_tag(caller), crate::dispatch::input_hash(&json!([caller, key])))
}

fn caller_tag(caller: &str) -> String {
    let mut tag = crate::dispatch::input_hash(&json!({ "invokeReceiptCaller": caller }));
    tag.truncate(TAG_LEN);
    tag
}

/// Which caller a row key belongs to. A key without a tag is its own group.
fn tag_of(row: &str) -> &str {
    row.split_once('.').map_or("", |(tag, _)| tag)
}

fn parse(v: Value) -> MiniResult<Receipt> {
    serde_json::from_value(v).map_err(|e| MiniError::internal(format!("unreadable invoke receipt: {e}")))
}

pub fn find(state: &HostState, caller: &str, key: &str) -> MiniResult<Option<Receipt>> {
    state.store.kv_get(NS, &row(caller, key))?.map(parse).transpose()
}

/// Claim the key for this call. Of two concurrent calls with one key exactly one gets `Started`.
pub fn begin(state: &HostState, caller: &str, key: &str, new: &Receipt) -> MiniResult<Begin> {
    let row = row(caller, key);
    loop {
        if state.store.kv_compare_exchange(NS, &row, None, Some(&json!(new)))? {
            return Ok(Begin::Started);
        }
        // Another call won the insert. If the sweep removed its row in between, claim again.
        if let Some(v) = state.store.kv_get(NS, &row)? {
            return Ok(Begin::Existing(parse(v)?));
        }
    }
}

/// Complete the receipt `begin` wrote. If that fails the row stays pending and answers `outcome_unknown`, which is true.
pub fn finish(state: &HostState, caller: &str, key: &str, pending: &Receipt, outcome: &str, error_code: Option<&str>) {
    let done = Receipt { state: DONE.into(), outcome: Some(outcome.into()), error_code: error_code.map(String::from), ..pending.clone() };
    match state.store.kv_compare_exchange(NS, &row(caller, key), Some(&json!(pending)), Some(&json!(done))) {
        Ok(true) => {}
        Ok(false) => tracing::warn!(invocation = %pending.invocation, "invoke receipt changed while its action ran; left as it is"),
        Err(e) => tracing::warn!(error = %e, invocation = %pending.invocation, "could not complete an invoke receipt"),
    }
}

/// Claim the key and mark it as running here in one step, so a retry that sees the pending row also sees that it is
/// in flight. `Err` carries the receipt of the call that already holds the key.
pub fn claim<'a>(state: &'a HostState, caller: &str, key: &str, new: &Receipt) -> MiniResult<Result<InFlight<'a>, Receipt>> {
    let entry = (caller.to_string(), key.to_string());
    let mut running = state.caches.invokes_in_flight.lock().unwrap_or_else(|p| p.into_inner());
    Ok(match begin(state, caller, key, new)? {
        Begin::Started => {
            running.insert(entry.clone());
            Ok(InFlight { state, entry })
        }
        Begin::Existing(found) => Err(found),
    })
}

/// The answer to a call whose key already has the receipt `found`. A pending receipt whose call is not running here
/// is read once more: its call may have finished between the read and the look at what is running. Returns the
/// error and the invocation id of the call that holds the key.
pub fn replay(state: &HostState, caller: &str, key: &str, found: Receipt, new: &Receipt) -> (MiniError, String) {
    let in_flight = is_in_flight(state, caller, key);
    let found = if found.state == PENDING && !in_flight { find(state, caller, key).ok().flatten().unwrap_or(found) } else { found };
    (answer(&found, new, in_flight), found.invocation)
}

/// Always `conflict`, with the reason in `detail`. `new` is the call being answered; `in_flight` says whether the
/// original is still running in this host process.
pub fn answer(found: &Receipt, new: &Receipt, in_flight: bool) -> MiniError {
    let (message, detail) = if !found.same_call(new) {
        ("That idempotency key was already used for a different call. Nothing was run.", json!({ "reason": "idempotency_key_reused" }))
    } else if found.state == DONE {
        let mut detail = json!({ "reason": "already_ran", "outcome": found.outcome.as_deref().unwrap_or("ok") });
        if let Some(code) = &found.error_code {
            detail["errorCode"] = json!(code);
        }
        if found.outcome.as_deref() == Some("error") {
            ("This call already ran once and failed. It was not run again.", detail)
        } else {
            ("This call already ran once and finished. It was not run again.", detail)
        }
    } else if in_flight {
        ("This call is still running. It was not started again.", json!({ "reason": "in_progress", "startedAt": found.started_at }))
    } else {
        (
            "This call was started, and Mini cannot tell whether it finished. It was not run again.",
            json!({ "reason": "outcome_unknown", "startedAt": found.started_at }),
        )
    };
    MiniError::new(ErrorCode::Conflict, message).with_detail(detail)
}

/// How a keyed call went, for its own caller, without sending it again (`actions.invoke/outcome`): `not_started` when it
/// never ran here, `running`, `done` with its `outcome` (and `errorCode`), or `unknown` when it was started and nothing
/// says how it ended. `not_started` is certain only within [`RECEIPT_MAX_AGE_MS`] of the call.
pub fn outcome(state: &HostState, caller: &str, key: &str) -> MiniResult<Value> {
    let in_flight = is_in_flight(state, caller, key);
    // Read after the look at what is running: a call that ends in between has completed its receipt by now.
    let Some(found) = find(state, caller, key)? else {
        return Ok(json!({ "state": if in_flight { "running" } else { "not_started" } }));
    };
    let mut out = json!({ "action": found.action, "startedAt": found.started_at });
    if found.state == DONE {
        out["state"] = json!("done");
        out["outcome"] = json!(found.outcome.as_deref().unwrap_or("ok"));
        if let Some(code) = &found.error_code {
            out["errorCode"] = json!(code);
        }
    } else {
        out["state"] = json!(if in_flight { "running" } else { "unknown" });
    }
    Ok(out)
}

/// Remove receipts older than [`RECEIPT_MAX_AGE_MS`], then each caller's oldest beyond [`RECEIPT_MAX_ROWS`]. Rows are
/// read as stored (never unsealed): only their age and the caller tag of their key matter here.
pub fn prune(state: &HostState, now: i64) -> MiniResult<usize> {
    let rows = state.store.kv_export_namespace_prefix(NS)?.into_iter().filter(|r| r.namespace == NS).map(|r| (r.updated_at, r.key)).collect();
    state.store.kv_delete_many(NS, &stale(rows, now))
}

/// The keys of the `(updated_at, key)` rows a sweep at `now` removes.
fn stale(mut rows: Vec<(i64, String)>, now: i64) -> Vec<String> {
    // Newest first, so within a caller everything past the cap is its oldest.
    rows.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    let cutoff = now - RECEIPT_MAX_AGE_MS;
    let mut kept: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    let mut gone = Vec::new();
    for (at, key) in rows {
        let held = kept.entry(tag_of(&key).to_string()).or_default();
        if at >= cutoff && *held < RECEIPT_MAX_ROWS {
            *held += 1;
        } else {
            gone.push(key);
        }
    }
    gone
}

/// Marks `(caller, key)` as running in this host process until dropped. Dropping is what clears it, because the HTTP
/// handler's future is dropped when a client disconnects mid-call.
pub struct InFlight<'a> {
    state: &'a HostState,
    entry: (String, String),
}

impl Drop for InFlight<'_> {
    fn drop(&mut self) {
        self.state.caches.invokes_in_flight.lock().unwrap_or_else(|p| p.into_inner()).remove(&self.entry);
    }
}

pub fn is_in_flight(state: &HostState, caller: &str, key: &str) -> bool {
    state.caches.invokes_in_flight.lock().unwrap_or_else(|p| p.into_inner()).contains(&(caller.to_string(), key.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn receipt(state: &str, outcome: Option<&str>) -> Receipt {
        Receipt {
            action: "notes.send.v1".into(),
            input_hash: "h1".into(),
            context: json!({ "workspace": "local:ws_1", "project": null }),
            state: state.into(),
            outcome: outcome.map(String::from),
            error_code: (outcome == Some("error")).then(|| "upstream_error".to_string()),
            invocation: "inv_1".into(),
            started_at: 42,
        }
    }

    #[test]
    fn keys_are_1_to_200_bytes_without_control_characters() {
        for ok in ["k", "run_1:3:toolu_9", "a b", &"k".repeat(KEY_MAX_BYTES)] {
            assert!(validate_key(ok).is_ok(), "{ok}");
        }
        for bad in ["", "a\nb", "a\u{0}b", "a\u{7f}b", &"k".repeat(KEY_MAX_BYTES + 1), &"\u{e9}".repeat(101)] {
            let e = validate_key(bad).unwrap_err();
            assert_eq!(e.code, ErrorCode::InvalidInput);
            assert_eq!(e.message, "idempotencyKey must be 1 to 200 printable characters");
        }
    }

    #[test]
    fn callers_do_not_share_keys_and_an_agents_runs_do() {
        let agent = |run: &str| Actor::Agent { run_id: run.into(), app_id: "dev.mini.agent".into() };
        assert_eq!(caller(&agent("run_1")), caller(&agent("run_2")));
        let all = [
            caller(&Actor::User),
            caller(&Actor::System),
            caller(&Actor::App { app_id: "dev.mini.agent".into() }),
            caller(&agent("run_1")),
            caller(&Actor::External { agent_id: "ag_1".into(), name: "Claude Code".into() }),
        ];
        assert_eq!(all, ["user", "system", "app:dev.mini.agent", "agent:dev.mini.agent", "ext:ag_1"]);
        // Two programs behind the command line are two callers: the same `--key` is not the same call.
        let cli = |name: &str| caller(&Actor::External { agent_id: crate::auth::CLI_AGENT_ID.into(), name: name.into() });
        assert_eq!((cli("claude"), cli("codex")), ("ext:cli:claude".to_string(), "ext:cli:codex".to_string()));
        assert_ne!(row(&cli("claude"), "step-1"), row(&cli("codex"), "step-1"));
        assert_eq!(row(&cli("claude"), "step-1"), row(&cli("claude"), "step-1"));
        // The row key gives away neither the caller nor the key, and differs for each pair.
        let r = row("ext:ag_1", "secret-key");
        assert!(!r.contains("ag_1") && !r.contains("secret"));
        assert_ne!(r, row("ext:ag_2", "secret-key"));
        assert_ne!(r, row("ext:ag_1", "secret-key2"));
        assert_ne!(row("a", "b:c"), row("a:b", "c"));
        // A caller's rows share a tag and no other caller has it.
        assert_eq!(tag_of(&r), tag_of(&row("ext:ag_1", "another-key")));
        assert_eq!(tag_of(&r).len(), TAG_LEN);
        assert_ne!(tag_of(&r), tag_of(&row("ext:ag_2", "secret-key")));
        assert_eq!(tag_of("untagged"), "");
    }

    #[test]
    fn the_answer_follows_the_receipt() {
        let new = receipt(PENDING, None);
        let detail = |found: &Receipt, new: &Receipt, in_flight: bool| {
            let e = answer(found, new, in_flight);
            assert_eq!(e.code, ErrorCode::Conflict);
            e.detail.unwrap()
        };
        assert_eq!(detail(&receipt(DONE, Some("ok")), &new, false), json!({ "reason": "already_ran", "outcome": "ok" }));
        assert_eq!(
            detail(&receipt(DONE, Some("error")), &new, false),
            json!({ "reason": "already_ran", "outcome": "error", "errorCode": "upstream_error" })
        );
        assert_eq!(detail(&receipt(PENDING, None), &new, true), json!({ "reason": "in_progress", "startedAt": 42 }));
        assert_eq!(detail(&receipt(PENDING, None), &new, false), json!({ "reason": "outcome_unknown", "startedAt": 42 }));
        // A different action, input or place is a reused key, whatever state the receipt is in.
        let other = [
            Receipt { action: "notes.delete.v1".into(), ..new.clone() },
            Receipt { input_hash: "h2".into(), ..new.clone() },
            Receipt { context: json!({ "workspace": "local:ws_2", "project": null }), ..new.clone() },
            Receipt { context: json!({ "workspace": "local:ws_1", "project": "p1" }), ..new.clone() },
        ];
        for new in &other {
            for found in [receipt(DONE, Some("ok")), receipt(PENDING, None)] {
                assert_eq!(detail(&found, new, true), json!({ "reason": "idempotency_key_reused" }));
            }
        }
        // The invocation and the time of the retry are not part of what makes it the same call.
        let retry = Receipt { invocation: "inv_2".into(), started_at: 99, ..new.clone() };
        assert_eq!(detail(&receipt(DONE, Some("ok")), &retry, false)["reason"], "already_ran");
    }

    #[test]
    fn the_sweep_drops_old_receipts_then_the_oldest_past_the_cap() {
        let now = 10 * RECEIPT_MAX_AGE_MS;
        let rows = vec![
            (now - RECEIPT_MAX_AGE_MS - 1, "old".to_string()),
            (now - RECEIPT_MAX_AGE_MS, "edge".to_string()),
            (now - 1, "new".to_string()),
        ];
        assert_eq!(stale(rows, now), ["old"]);
        assert!(stale(Vec::new(), now).is_empty());

        // All recent, two over the cap: the two oldest go.
        let rows: Vec<(i64, String)> = (0..RECEIPT_MAX_ROWS as i64 + 2).map(|i| (now - i, format!("a.k{i}"))).collect();
        let mut gone = stale(rows, now);
        gone.sort();
        assert_eq!(gone, [format!("a.k{}", RECEIPT_MAX_ROWS), format!("a.k{}", RECEIPT_MAX_ROWS + 1)]);
    }

    #[test]
    fn a_caller_that_floods_its_keys_never_evicts_another_callers_receipt() {
        let now = 10 * RECEIPT_MAX_AGE_MS;
        // One receipt from a quiet caller six days ago, then a flood of newer ones from another caller.
        let quiet = row("agent:dev.mini.agent", "run_1:3:toolu_9");
        let mut rows = vec![(now - 6 * 24 * 60 * 60 * 1000, quiet.clone())];
        rows.extend((0..RECEIPT_MAX_ROWS as i64 + 3).map(|i| (now - i, row("app:test.flood", &format!("k{i}")))));
        let gone = stale(rows, now);
        assert!(!gone.contains(&quiet), "the quiet caller's receipt was evicted");
        // The flood only cost the flooder its own three oldest.
        let mut expected: Vec<String> = (RECEIPT_MAX_ROWS..RECEIPT_MAX_ROWS + 3).map(|i| row("app:test.flood", &format!("k{i}"))).collect();
        let mut gone = gone;
        gone.sort();
        expected.sort();
        assert_eq!(gone, expected);
    }
}
