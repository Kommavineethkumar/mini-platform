//! The portal's periodic sweep: bounded clean-up jobs that only have work once something has come due.
//!
//! Each tick first asks, in one read transaction, which jobs have anything to do ([`due`]), and opens a write
//! transaction only for those. An idle portal therefore never takes the writer lock from here. A job that does run
//! keeps a transaction of its own, so one failing leaves the others' work committed and is the only one logged, and
//! its audit rows reach the event hub when that job commits.

use crate::store::{Store, Tx};
use crate::{compute_pool, service, tasks};
use mini_contract::MiniResult;
use std::time::Duration;

/// How often the sweep looks.
pub const INTERVAL: Duration = Duration::from_secs(30);

/// Expired tokens deleted per write transaction, and transactions per tick: a backlog (a portal that was down for
/// weeks) drains over a few ticks without holding the writer for long.
pub const TOKEN_BATCH: usize = 500;
pub const TOKEN_BATCHES_PER_TICK: usize = 20;

/// A snapshot stays (as "expired") for this long after its link stopped working, then goes.
pub const SNAPSHOT_RETENTION_MS: i64 = 7 * 24 * 3600 * 1000;

/// Webhook deliveries past their age removed per tick: each can be megabytes, so a backlog goes over a few ticks.
pub const WEBHOOK_DELIVERY_BATCH: usize = 500;

#[cfg(feature = "agent-progress-checkpoints")]
const PROGRESS_BATCH: usize = 128;

/// Which jobs have work at one moment.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Due {
    /// A member's offboarding time has come.
    pub offboarding: bool,
    /// A snapshot expired more than [`SNAPSHOT_RETENTION_MS`] ago.
    pub snapshots: bool,
    /// A compute lease lapsed without being renewed.
    pub leases: bool,
    /// A held report waited longer than [`tasks::work::HELD_REPORT_TTL_MS`] for its owner.
    pub held_reports: bool,
    /// A pending decision is past its deadline and a wake would create or move its escalation.
    pub escalations: bool,
    /// A session or device token is past its expiry (it already fails to authenticate; this removes the row).
    pub tokens: bool,
    /// A webhook delivery waited longer than [`service::webhook_inbox::MAX_AGE_MS`] for its owner's host.
    pub webhook_deliveries: bool,
    /// A deleted task is past the 30 days it can be brought back in.
    pub deleted_tasks: bool,
    /// The time of a planned announcement has come.
    pub announcements: bool,
    /// Somebody's time away ended long enough ago to be deleted.
    pub time_away: bool,
    /// A week of app use is over and its marks are still kept.
    pub app_use: bool,
    /// What a shared record was before is older than it is kept for.
    pub collab_past: bool,
    #[cfg(feature = "agent-progress-checkpoints")]
    pub agent_progress: bool,
}

impl Due {
    /// Every job, for when the check itself could not be made.
    const ALL: Due = Due {
        offboarding: true, snapshots: true, leases: true, held_reports: true, escalations: true, tokens: true,
        webhook_deliveries: true, deleted_tasks: true, announcements: true, time_away: true, app_use: true, collab_past: true,
        #[cfg(feature = "agent-progress-checkpoints")]
        agent_progress: true,
    };

    pub fn any(self) -> bool {
        #[cfg(feature = "agent-progress-checkpoints")]
        if self.agent_progress { return true; }
        self.offboarding || self.snapshots || self.leases || self.held_reports || self.escalations || self.tokens || self.webhook_deliveries || self.deleted_tasks || self.announcements || self.time_away || self.app_use || self.collab_past
    }
}

/// What one tick did, per job: how many rows it handled, or `None` when it committed nothing (nothing was due, or it
/// failed and said so in the log).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Swept {
    pub offboarded: Option<usize>,
    pub snapshots: Option<u64>,
    pub leases: Option<usize>,
    pub held_reports: Option<usize>,
    pub escalations: Option<usize>,
    pub tokens: Option<u64>,
    pub webhook_deliveries: Option<u64>,
    pub deleted_tasks: Option<u64>,
    pub announcements: Option<usize>,
    pub time_away: Option<usize>,
    pub app_use: Option<usize>,
    pub collab_past: Option<u64>,
    #[cfg(feature = "agent-progress-checkpoints")]
    pub agent_progress: Option<u64>,
}

/// Which jobs have work at `now`. Reads only; every question is answered from an index.
pub fn due(tx: &mut Tx<'_>, now: i64) -> MiniResult<Due> {
    Ok(Due {
        offboarding: !tx.offboarding_due(now)?.is_empty(),
        snapshots: tx.snapshots_expired_before(now - SNAPSHOT_RETENTION_MS)?,
        leases: !tx.pool().jobs_with_expired_lease(now)?.is_empty(),
        held_reports: !tx.held_reports_before(now - tasks::work::HELD_REPORT_TTL_MS, 1)?.is_empty(),
        escalations: service::blocked_escalation::wake_due(tx, now)?,
        tokens: tx.any_token_expired(now)?,
        webhook_deliveries: tx.webhook_delivery_expired(now - service::webhook_inbox::MAX_AGE_MS)?,
        deleted_tasks: tx.any_deleted_task_before(now - tasks::deleted::KEEP_MS)?,
        announcements: !tx.announcements_due(now)?.is_empty(),
        time_away: service::time_away::any_over(tx, now)?,
        app_use: service::app_use::week_over(tx, now)?,
        collab_past: service::collab::collab_past::any_old(tx, now)?,
        #[cfg(feature = "agent-progress-checkpoints")]
        agent_progress: tx.any_agent_progress_expired(now - service::agent_progress::RETENTION_MS)?,
    })
}

fn done<T>(what: &str, r: MiniResult<T>) -> Option<T> {
    match r {
        Ok(n) => Some(n),
        Err(e) => {
            tracing::warn!(error = %e.message, "{what} sweep failed");
            None
        }
    }
}

/// One tick at `now`: the jobs that have work, each in its own write transaction.
pub async fn run_once(store: &Store, now: i64) -> Swept {
    let due = match store.read(move |tx| due(tx, now)).await {
        Ok(d) => d,
        Err(e) => {
            // not knowing is no reason to stop sweeping: run them all, as each job checks for itself what is due
            tracing::warn!(error = %e.message, "sweep check failed; running every job");
            Due::ALL
        }
    };
    let mut out = Swept::default();
    if due.offboarding {
        out.offboarded = done("offboarding", store.write(move |tx| service::orgs::process_due_offboarding(tx, now)).await);
    }
    if due.snapshots {
        out.snapshots = done("snapshot", store.write(move |tx| tx.delete_expired_snapshots(now - SNAPSHOT_RETENTION_MS)).await);
    }
    // a lease nobody renewed lapses: the job goes back to its team's queue, or fails after its last attempt
    if due.leases {
        out.leases = done("compute lease", store.write(move |tx| compute_pool::service::expire_leases(tx, now)).await);
    }
    // a report that waited a week for its owner goes, and its task's work fails as `report_expired`
    if due.held_reports {
        out.held_reports = done("held report", store.write(move |tx| tasks::work::expire_held_reports(tx, now)).await);
    }
    // a pending decision past its deadline gets its one escalation (never resolved by time)
    if due.escalations {
        out.escalations = done("blocked escalation", store.write(move |tx| service::blocked_escalation::wake_all(tx, now)).await);
    }
    // expired tokens go in batches, each its own short write
    if due.tokens {
        let mut total = 0;
        for _ in 0..TOKEN_BATCHES_PER_TICK {
            match done("expired token", store.write(move |tx| tx.delete_expired_tokens(now, TOKEN_BATCH)).await) {
                Some(n) => {
                    total += n;
                    if n < TOKEN_BATCH as u64 {
                        break;
                    }
                }
                None => break,
            }
        }
        out.tokens = Some(total);
    }
    // a webhook delivery its owner's host never drained goes after a week; the inbox stays
    if due.webhook_deliveries {
        let cutoff = now - service::webhook_inbox::MAX_AGE_MS;
        out.webhook_deliveries =
            done("webhook delivery", store.write(move |tx| tx.webhook_deliveries_expire(None, cutoff, WEBHOOK_DELIVERY_BATCH)).await);
    }
    if due.deleted_tasks {
        out.deleted_tasks = done("deleted task", store.write(move |tx| tasks::deleted::expire(tx, now)).await);
    }
    if due.announcements {
        out.announcements = done("planned announcement", store.write(move |tx| service::announcements::publish_due(tx, now)).await);
    }
    if due.time_away {
        out.time_away = done("time away", store.write(move |tx| service::time_away::forget(tx, now)).await);
    }
    if due.app_use {
        out.app_use = done("app use", store.write(move |tx| service::app_use::close_weeks(tx, now)).await);
    }
    if due.collab_past {
        out.collab_past = done("shared record history", store.write(move |tx| service::collab::collab_past::expire(tx, now)).await);
    }
    #[cfg(feature = "agent-progress-checkpoints")]
    if due.agent_progress {
        let cutoff = now - service::agent_progress::RETENTION_MS;
        out.agent_progress = done("expired progress checkpoints",
            store.write(move |tx| tx.delete_expired_agent_progress(cutoff, PROGRESS_BATCH)).await);
    }
    out
}

/// Sweeps every [`INTERVAL`] until `stop` changes (or its sender is gone). Each tick also drops the in-memory event
/// logs of orgs nobody has listened to or published to for an hour ([`crate::events::EventHub::prune_idle`]); that
/// runs on the real clock, outside [`run_once`], whose `now` tests move freely. So do the remote sessions of people who are
/// signed in no more. Then memory that a burst left free goes
/// back to the system ([`crate::give_back`]).
pub async fn run(store: Store, relay: crate::relay::RelayHub, mut stop: tokio::sync::watch::Receiver<bool>) {
    let mut memory = crate::give_back::GiveBack::new(std::time::Instant::now());
    loop {
        tokio::select! {
            _ = tokio::time::sleep(INTERVAL) => {}
            _ = stop.changed() => break,
        }
        run_once(&store, mini_contract::now_ms()).await;
        done("remote session", relay.end_signed_out(&store, mini_contract::now_ms()).await);
        store.events().prune_idle(mini_contract::now_ms());
        memory.tick();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Expired tokens are their own job: found by the check, removed in batches, live sessions untouched, and nothing
    /// else (no offboarding was due) runs.
    #[test]
    fn expired_tokens_are_swept_in_batches_on_their_own() {
        let rt = crate::perf_bench::rt();
        let w = rt.block_on(crate::perf_bench::world(3, 1));
        let now = mini_contract::now_ms();
        let n = 2 * TOKEN_BATCH + 7;
        let c = rusqlite::Connection::open(&w.path).unwrap();
        c.execute(
            "WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM k WHERE i < ?1)
             INSERT INTO tokens(id, user_id, token_hash, device_id, kind, created_at, expires_at, last_used_at)
             SELECT 'old' || i, 'u1', 'hash' || i, NULL, 'session', 1, ?2 - i, 1 FROM k",
            rusqlite::params![n as i64, now],
        )
        .unwrap();
        let store = w.store.clone();
        let due = |at: i64| rt.block_on(store.read(move |tx| due(tx, at))).unwrap();
        assert_eq!(due(now), Due { tokens: true, ..Default::default() });
        assert_eq!(rt.block_on(run_once(&w.store, now)), Swept { tokens: Some(n as u64), ..Default::default() });
        assert!(!due(now).any());
        let left: i64 = c.query_row("SELECT COUNT(*) FROM tokens", [], |r| r.get(0)).unwrap();
        assert_eq!(left, 3, "each person's live session stays");
        assert!(rt.block_on(w.store.authenticate_hash_cached(&service::hash_token(&w.tokens[1]))).is_ok());
    }
}
