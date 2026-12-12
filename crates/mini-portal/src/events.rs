//! Real-time team events (`GET /portal/v1/orgs/{org}/events`, docs/design/portal-realtime-and-gateway.md).
//!
//! Every mutating service call already writes an audit row. The [`crate::store::Store`] hands the rows a
//! transaction wrote to the [`EventHub`] *after* the commit, so an event is never announced for a change
//! that was rolled back. The hub turns a row into an [`Event`] (or drops it when no push event is defined
//! for that action), stamps it with a per-org monotonic `seq`, keeps the last [`REPLAY_CAPACITY`] events of
//! each org for resumption and fans it out over a `tokio::sync::broadcast` channel.
//!
//! The hub never decides who may see an event. Each event carries an [`Audience`]; delivery (live, replay
//! and poll) re-resolves the caller's roles through [`crate::perm`] for every event, so a member removed
//! from a private project stops receiving its task events immediately and nobody can read activity of a
//! workspace or project they cannot see.

use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::service;
use crate::store::{Store, Tx};
use axum::body::Bytes;
use mini_contract::{now_ms, MiniError, MiniResult};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;
use tokio::sync::{broadcast, watch};

/// Events kept per org for `Last-Event-ID` / `?since=` resumption.
pub const REPLAY_CAPACITY: usize = 1024;
/// Slots of each org's broadcast channel; a slower reader is re-synchronised from the replay buffer.
const CHANNEL_CAPACITY: usize = 1024;
/// Default pause between SSE keepalive comments (also the interval of the token / membership re-check).
pub const DEFAULT_KEEPALIVE: Duration = Duration::from_secs(15);
/// Most events one poll returns.
pub const MAX_POLL_LIMIT: usize = 500;
pub const DEFAULT_POLL_LIMIT: usize = 100;
/// An org's log with no open stream and no new event for this long is dropped ([`EventHub::prune_idle`]).
pub const IDLE_LOG_TTL_MS: i64 = 3600 * 1000;

/// Who may receive an event. Evaluated per recipient and per event.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum Audience {
    /// Any active member of the org.
    Org,
    /// Anyone who can see the workspace.
    Workspace(String),
    /// Anyone who can see the project.
    Project(String),
    /// Org owners and admins (device approval queue, invite list).
    OrgAdmin,
    /// The people who may decide the request (by the role it was routed to) and its requester.
    AgentRequest {
        routed_to: String,
        requester: String,
    },
    /// Whoever can read the conversation at delivery time: membership and scope are read again for every reader, so the
    /// event never carries a member list that could go stale.
    Conversation(String),
    /// One message of a conversation: its members who joined before it (`seq`).
    Message(String, i64),
    /// `scope`'s readers, but only the one who owns the bot the event is about (its full event, while bots are not shared).
    Owner { scope: Box<Audience>, owner: String },
    /// `scope`'s readers but that bot's owner (the event with the bot as "A bot", while bots are not shared).
    NotOwner { scope: Box<Audience>, owner: String },
}

/// One real-time event.
#[derive(Debug, Clone)]
pub struct Event {
    /// Monotonic within an org, starting at 1 for each server run (see `epoch`).
    pub seq: u64,
    pub org_id: String,
    pub kind: String,
    pub at: i64,
    pub actor_id: Option<String>,
    pub target_kind: String,
    pub target_id: String,
    pub workspace_id: Option<String>,
    pub project_id: Option<String>,
    pub data: Value,
    pub audience: Audience,
    /// Broadcast to live streams only: no sequence number of its own (`seq` is the head when it was sent), not kept
    /// for replay and never returned by the poll (`collab.presence`).
    pub ephemeral: bool,
    /// Lazily pre-encoded complete SSE wire frame (`Bytes` is Arc-backed: 0-copy clone across 100k+ streams).
    sse_frame: std::sync::OnceLock<Bytes>,
    /// A message event's readers, read once by the first stream that delivers it and shared by the rest; tagged with
    /// the permission version it was read at (see [`MessageReaders`]).
    readers: tokio::sync::OnceCell<(u64, Option<Arc<MessageReaders>>)>,
}

/// Who may read one message, as the database said at one permission version: the conversation's scope, and for each
/// person who answers for one of its members the earliest seq they joined at (`floor`). A person reads message `seq`
/// when they have a floor below it and see the scope — exactly `service::messages::can_read_seq`, but read once per
/// message instead of once per stream. Every membership change bumps the permission version, so a stream that finds a
/// different version than the snapshot's asks the database itself.
#[derive(Debug)]
pub struct MessageReaders {
    scope: Audience,
    floors: HashMap<String, i64>,
}

/// A collab room event (docs/design/collaborative-sdk-and-accessibility.md § 4.2). Its audience is whoever can see
/// the room's workspace or project.
#[derive(Debug, Clone)]
pub struct CollabDraft {
    pub org_id: String,
    pub actor_id: String,
    pub workspace_id: String,
    /// Set for a project room.
    pub project_id: Option<String>,
    /// `<appId>/<room>`.
    pub target_id: String,
    pub data: Value,
}

impl CollabDraft {
    fn into_draft(self, kind: &'static str) -> Draft {
        Draft {
            org_id: self.org_id,
            kind,
            audience: match &self.project_id {
                Some(p) => Audience::Project(p.clone()),
                None => Audience::Workspace(self.workspace_id.clone()),
            },
            at: now_ms(),
            actor_id: Some(self.actor_id),
            target_kind: "collab".into(),
            target_id: self.target_id,
            workspace_id: Some(self.workspace_id),
            project_id: self.project_id,
            data: self.data,
        }
    }
}

/// A new message (docs/design/collaboration-framework.md). Its audience is the conversation's readers.
#[derive(Debug, Clone)]
pub struct MessageDraft {
    pub org_id: String,
    pub actor_id: String,
    pub conversation_id: String,
    /// The message's `seq`: a member added after it does not get it, live or replayed.
    pub seq: i64,
    pub workspace_id: Option<String>,
    pub project_id: Option<String>,
    pub data: Value,
}

impl Event {
    pub fn to_json(&self) -> Value {
        let scope = match (&self.project_id, &self.workspace_id) {
            (Some(p), w) => json!({"kind": "project", "projectId": p, "workspaceId": w}),
            (None, Some(w)) => json!({"kind": "workspace", "workspaceId": w}),
            _ => json!({"kind": "org"}),
        };
        json!({
            "seq": self.seq,
            "type": self.kind,
            "orgId": self.org_id,
            "at": self.at,
            "actorId": self.actor_id,
            "scope": scope,
            "target": {"kind": self.target_kind, "id": self.target_id},
            "data": self.data,
        })
    }

    fn to_sse_bytes(&self) -> Bytes {
        self.sse_frame
            .get_or_init(|| {
                let data = self.to_json().to_string();
                let mut frame = String::with_capacity(self.kind.len() + data.len() + 36);
                frame.push_str("event: ");
                frame.push_str(&self.kind);
                frame.push('\n');
                // An ephemeral event has no place in the sequence, so it must not move the reader's `Last-Event-ID`.
                if !self.ephemeral {
                    frame.push_str("id: ");
                    frame.push_str(&self.seq.to_string());
                    frame.push('\n');
                }
                frame.push_str("data: ");
                frame.push_str(&data);
                frame.push_str("\n\n");
                Bytes::from(frame)
            })
            .clone()
    }
}

/// An event before it has a sequence number.
#[derive(Clone)]
struct Draft {
    org_id: String,
    kind: &'static str,
    audience: Audience,
    at: i64,
    actor_id: Option<String>,
    target_kind: String,
    target_id: String,
    workspace_id: Option<String>,
    project_id: Option<String>,
    data: Value,
}

/// Per-org event log and broadcast channel. Sequence assignment, replay buffering, broadcast send,
/// and subscribe/replay snapshots share this per-org mutex so:
/// - live subscribers always receive events in strict `seq` order (no concurrent publish inversion),
/// - `subscribe` captures `head`, `replay`, and the broadcast receiver at one atomic boundary, and
/// - the global `EventHub.logs` map lock is never held during per-org updates or fan-out.
struct OrgLog {
    next: u64,
    buf: VecDeque<Arc<Event>>,
    // A poll-only org needs replay history but no 1,024-slot broadcast ring.
    tx: Option<broadcast::Sender<Arc<Event>>>,
    /// When the log was made or last got an event (`now_ms`), for [`EventHub::prune_idle`].
    last_active: i64,
}

impl OrgLog {
    /// A log whose `seq` carries on after `head` (0 for an org with nothing yet).
    fn resuming(head: u64) -> Self {
        Self {
            next: head + 1,
            buf: VecDeque::new(),
            tx: None,
            last_active: now_ms(),
        }
    }

    fn head(&self) -> u64 {
        self.next - 1
    }
}

/// An org's place in the hub: its live log or, once pruned, only the head that log reached. Keeping the head means
/// `seq` never restarts within a run, so a cursor from before the prune is still told to resync and never mistaken
/// for one in the new log.
#[derive(Clone)]
enum OrgSlot {
    Live(Arc<Mutex<OrgLog>>),
    Pruned(u64),
}

/// What the hub holds at one moment ([`EventHub::stats`]).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct HubStats {
    /// Orgs with a live log, including those with no stream subscribers.
    pub live_orgs: usize,
    /// Orgs pruned down to their head.
    pub pruned_orgs: usize,
    /// Events kept in replay buffers, over every live org.
    pub buffered_events: usize,
}

/// What a new subscriber starts with.
pub struct Subscription {
    /// Buffered events after the cursor, oldest first. Not yet filtered by visibility.
    pub replay: Vec<Arc<Event>>,
    pub rx: broadcast::Receiver<Arc<Event>>,
    pub head: u64,
    /// The cursor cannot be honoured (events were dropped, or it is from before a restart): the client
    /// must refetch the state it keeps (board, policies, …).
    pub resync: bool,
}

/// The per-org event bus. Cheap to share: one lives in each [`Store`].
pub struct EventHub {
    logs: RwLock<HashMap<String, OrgSlot>>,
    epoch: i64,
    capacity: usize,
    keepalive_ms: AtomicU64,
    closed: watch::Sender<bool>,
}

impl Default for EventHub {
    fn default() -> Self {
        Self::new()
    }
}

impl EventHub {
    pub fn new() -> Self {
        Self::with_capacity(REPLAY_CAPACITY)
    }

    pub fn with_capacity(capacity: usize) -> Self {
        Self {
            logs: RwLock::new(HashMap::new()),
            epoch: now_ms(),
            capacity: capacity.max(1),
            keepalive_ms: AtomicU64::new(DEFAULT_KEEPALIVE.as_millis() as u64),
            closed: watch::channel(false).0,
        }
    }

    /// The org's live log, made (or remade after a prune, carrying on from its head) when it has none.
    fn org_log(&self, org_id: &str) -> Arc<Mutex<OrgLog>> {
        if let Ok(logs) = self.logs.read() {
            if let Some(OrgSlot::Live(log)) = logs.get(org_id) {
                return log.clone();
            }
        }
        let mut logs = self.logs.write().unwrap_or_else(|e| e.into_inner());
        let slot = logs.entry(org_id.to_string()).or_insert(OrgSlot::Pruned(0));
        match slot {
            OrgSlot::Live(log) => log.clone(),
            OrgSlot::Pruned(head) => {
                let log = Arc::new(Mutex::new(OrgLog::resuming(*head)));
                *slot = OrgSlot::Live(log.clone());
                log
            }
        }
    }

    /// The org's slot without making a log: `Pruned(0)` for an org with nothing yet.
    fn slot(&self, org_id: &str) -> OrgSlot {
        let logs = self.logs.read().unwrap_or_else(|e| e.into_inner());
        logs.get(org_id).cloned().unwrap_or(OrgSlot::Pruned(0))
    }

    /// Drops the log of every org with no open stream and no new event in the [`IDLE_LOG_TTL_MS`] before `now`,
    /// freeing its broadcast channel and replay buffer but keeping its head: the next event continues the sequence, a
    /// cursor at the head misses nothing, and an older one resyncs. Returns how many logs went.
    pub fn prune_idle(&self, now: i64) -> usize {
        // the logs are freed after the map lock is released, so publishers wait only for the scan
        let mut dropped = Vec::new();
        let mut logs = self.logs.write().unwrap_or_else(|e| e.into_inner());
        logs.retain(|_, slot| {
            let OrgSlot::Live(log) = slot else {
                return true;
            };
            // someone holds it: a publish or subscribe is under way (the map lock keeps new ones from starting)
            if Arc::strong_count(log) > 1 {
                return true;
            }
            let Ok(l) = log.try_lock() else {
                return true;
            };
            if l.tx.as_ref().is_some_and(|tx| tx.receiver_count() > 0) || now - l.last_active < IDLE_LOG_TTL_MS {
                return true;
            }
            let head = l.head();
            drop(l);
            dropped.push(std::mem::replace(slot, OrgSlot::Pruned(head)));
            // an org that never had an event has no head to keep
            head > 0
        });
        drop(logs);
        dropped.len()
    }

    /// Orgs and events held right now.
    pub fn stats(&self) -> HubStats {
        let logs = self.logs.read().unwrap_or_else(|e| e.into_inner());
        let mut s = HubStats::default();
        for slot in logs.values() {
            match slot {
                OrgSlot::Live(log) => {
                    s.live_orgs += 1;
                    s.buffered_events += log.lock().unwrap_or_else(|e| e.into_inner()).buf.len();
                }
                OrgSlot::Pruned(_) => s.pruned_orgs += 1,
            }
        }
        s
    }

    /// Identifies this server run: `seq` restarts from 1 with every new epoch.
    pub fn epoch(&self) -> i64 {
        self.epoch
    }

    pub fn keepalive(&self) -> Duration {
        Duration::from_millis(self.keepalive_ms.load(Ordering::Relaxed))
    }

    /// Changes the SSE keepalive / re-check interval (streams opened afterwards use it).
    pub fn set_keepalive(&self, every: Duration) {
        self.keepalive_ms
            .store((every.as_millis() as u64).max(10), Ordering::Relaxed);
    }

    /// Ends every open stream and refuses new ones. Called on server shutdown.
    pub fn shutdown(&self) {
        self.closed.send_replace(true);
    }

    pub fn is_closed(&self) -> bool {
        *self.closed.borrow()
    }

    pub fn closed_signal(&self) -> watch::Receiver<bool> {
        self.closed.subscribe()
    }

    /// Latest `seq` of the org (0 when nothing happened yet in this run).
    pub fn head(&self, org_id: &str) -> u64 {
        match self.slot(org_id) {
            OrgSlot::Live(log) => log.lock().unwrap_or_else(|e| e.into_inner()).head(),
            OrgSlot::Pruned(head) => head,
        }
    }

    /// Turns committed audit rows into events and publishes them.
    pub fn publish_audit(&self, rows: &[AuditRow]) {
        for row in rows {
            for draft in translate(row) {
                self.publish(draft);
            }
        }
    }

    /// `collab.ops`: a numbered event like any other (replayed, polled), published by the route after its
    /// transaction committed. Room changes are not audited, so they do not come through [`Self::publish_audit`].
    pub fn publish_collab_ops(&self, d: CollabDraft) {
        self.publish(d.into_draft("collab.ops"));
    }

    /// Tell only the two participants to reread their inbox after a committed review change.
    pub(crate) fn publish_assigned_plan_inbox_change(&self, org: &str, project: &str, author: &str, reviewer: &str) {
        for owner in [author, reviewer] {
            self.publish(Draft {
                org_id: org.to_owned(),
                kind: "inbox.assigned_plan.changed",
                audience: Audience::Owner { scope: Box::new(Audience::Project(project.to_owned())), owner: owner.to_owned() },
                at: now_ms(),
                actor_id: None,
                target_kind: "org".into(),
                target_id: org.to_owned(),
                workspace_id: None,
                project_id: None,
                data: json!({}),
            });
        }
    }

    /// `message.created`: numbered, published by the route after its transaction committed (messages are not audited).
    pub fn publish_message_created(&self, d: MessageDraft) {
        self.publish(Draft {
            org_id: d.org_id,
            kind: "message.created",
            audience: Audience::Message(d.conversation_id.clone(), d.seq),
            at: now_ms(),
            actor_id: Some(d.actor_id),
            target_kind: "conversation".into(),
            target_id: d.conversation_id,
            workspace_id: d.workspace_id,
            project_id: d.project_id,
            data: d.data,
        });
    }

    /// `collab.presence`: sent to the open streams only. It gets no sequence number and is not kept, so
    /// heartbeats cannot flush the replay buffer.
    pub fn publish_collab_presence(&self, d: CollabDraft) {
        let OrgSlot::Live(bus) = self.slot(&d.org_id) else { return };
        let log = bus.lock().unwrap_or_else(|e| e.into_inner());
        let Some(tx) = &log.tx else { return };
        let d = d.into_draft("collab.presence");
        let head = log.head();
        let _ = tx.send(Arc::new(Event {
            seq: head,
            org_id: d.org_id,
            kind: d.kind.to_string(),
            at: d.at,
            actor_id: d.actor_id,
            target_kind: d.target_kind,
            target_id: d.target_id,
            workspace_id: d.workspace_id,
            project_id: d.project_id,
            data: d.data,
            audience: d.audience,
            ephemeral: true,
            sse_frame: std::sync::OnceLock::new(),
            readers: tokio::sync::OnceCell::new(),
        }));
    }

    fn publish(&self, d: Draft) {
        let bus = self.org_log(&d.org_id);
        let mut log = bus.lock().unwrap_or_else(|e| e.into_inner());
        let ev = Arc::new(Event {
            ephemeral: false,
            seq: log.next,
            org_id: d.org_id,
            kind: d.kind.to_string(),
            at: d.at,
            actor_id: d.actor_id,
            target_kind: d.target_kind,
            target_id: d.target_id,
            workspace_id: d.workspace_id,
            project_id: d.project_id,
            data: d.data,
            audience: d.audience,
            sse_frame: std::sync::OnceLock::new(),
            readers: tokio::sync::OnceCell::new(),
        });
        log.next += 1;
        log.last_active = now_ms();
        log.buf.push_back(ev.clone());
        while log.buf.len() > self.capacity {
            log.buf.pop_front();
        }
        // Broadcast under the per-org lock (never the global `EventHub.logs` lock) so live order
        // matches `seq` and `subscribe()` observes an atomic replay/live boundary.
        if let Some(tx) = &log.tx {
            if tx.send(ev).is_err() {
                // The last reader left. Future subscribers start from the replay log.
                log.tx = None;
            }
        }
    }

    /// Subscribes to the org. With `since`, also returns the buffered events after that cursor; replay and
    /// receiver are taken under one lock, so nothing is missed or delivered twice.
    pub fn subscribe(&self, org_id: &str, since: Option<u64>) -> Subscription {
        let bus = self.org_log(org_id);
        let mut log = bus.lock().unwrap_or_else(|e| e.into_inner());
        let head = log.head();
        let rx = log.tx.get_or_insert_with(|| broadcast::channel(CHANNEL_CAPACITY).0).subscribe();
        let Some(since) = since else {
            return Subscription {
                replay: Vec::new(),
                rx,
                head,
                resync: false,
            };
        };
        let oldest = log.buf.front().map(|e| e.seq).unwrap_or(head + 1);
        // A cursor ahead of the head comes from before a restart; one behind the oldest kept event lost some.
        let resync = since > head || since + 1 < oldest;
        let replay = if resync {
            Vec::new()
        } else {
            log.buf.iter().filter(|e| e.seq > since).cloned().collect()
        };
        Subscription {
            replay,
            rx,
            head,
            resync,
        }
    }

    /// Buffered events after `since` for the poll fallback: `(page, head, resync, more)` with at most
    /// `limit` events (visible or not). With `resync` the page is empty.
    pub fn after(
        &self,
        org_id: &str,
        since: u64,
        limit: usize,
    ) -> (Vec<Arc<Event>>, u64, bool, bool) {
        let bus = match self.slot(org_id) {
            OrgSlot::Live(log) => log,
            // nothing is kept: only a cursor at the head (0 for an org with nothing yet) is still whole
            OrgSlot::Pruned(head) => return (Vec::new(), head, since != head, false),
        };
        let log = bus.lock().unwrap_or_else(|e| e.into_inner());
        let head = log.head();
        let oldest = log.buf.front().map(|e| e.seq).unwrap_or(head + 1);
        let resync = since > head || since + 1 < oldest;
        if resync {
            return (Vec::new(), head, true, false);
        }
        let mut it = log.buf.iter().filter(|e| e.seq > since);
        let page: Vec<Arc<Event>> = it.by_ref().take(limit).cloned().collect();
        let more = it.next().is_some();
        (page, head, resync, more)
    }
}

// ---------------------------------------------------------------- audit row → event

fn str_of<'a>(v: &'a Value, key: &str) -> Option<&'a str> {
    v.get(key).and_then(Value::as_str).filter(|s| !s.is_empty())
}

fn translate(a: &AuditRow) -> Vec<Draft> {
    let detail = &a.detail;
    let ws = str_of(detail, "workspaceId").map(String::from);
    let project = str_of(detail, "projectId").map(String::from);
    let scoped_audience = |ws: &Option<String>, project: &Option<String>| match (project, ws) {
        (Some(p), _) => Some(Audience::Project(p.clone())),
        (None, Some(w)) => Some(Audience::Workspace(w.clone())),
        _ => None,
    };
    let one = |org: &str,
               kind: &'static str,
               audience: Audience,
               ws: Option<String>,
               project: Option<String>,
               data: Value| Draft {
        org_id: org.to_string(),
        kind,
        audience,
        at: a.at,
        actor_id: a.actor_user_id.clone(),
        target_kind: a.target_kind.clone(),
        target_id: a.target_id.clone(),
        workspace_id: ws,
        project_id: project,
        data,
    };
    let Some(org) = a.org_id.as_deref() else {
        // The only org-less row that matters: a device that now waits for approval in some orgs.
        if a.action == "device.register" && str_of(detail, "status") == Some("pending") {
            let orgs: Vec<&str> = detail
                .get("orgIds")
                .and_then(Value::as_array)
                .map(|l| l.iter().filter_map(Value::as_str).collect())
                .unwrap_or_default();
            return orgs
                .into_iter()
                .map(|org| {
                    one(org, "device.pending", Audience::OrgAdmin, None, None, json!({
                        "deviceId": a.target_id, "userId": a.actor_user_id, "name": detail["name"], "os": detail["os"],
                    }))
                })
                .collect();
        }
        return Vec::new();
    };
    let kind: &'static str = match a.action.as_str() {
        "task.create" => "task.created",
        "task.update" => "task.updated",
        "task.move" => "task.moved",
        "task.assign" => "task.assigned",
        "task.work" => "task.work",
        "task.delete" => "task.deleted",
        "task.comment" => "task.commented",
        "task.reaction" => "task.reacted",
        "task.dependency.add" => "task.dependency.added",
        "task.dependency.remove" => "task.dependency.removed",
        "task.approval.request" => "task.approval.requested",
        "task.approval.decide" => "task.approval.decided",
        "task.review_link" => "task.review_link",
        "workspace.create" => "workspace.created",
        "workspace.update" => "workspace.updated",
        "project.create" => "project.created",
        "project.update" => "project.updated",
        "project.import" => "project.imported",
        "workspace.delete" | "project.delete" => "org.tree_changed",
        "milestone.create" => "milestone.created",
        "milestone.update" => "milestone.updated",
        "milestone.delete" => "milestone.deleted",
        "project_update.create" => "project_update.created",
        "project_update.delete" => "project_update.deleted",
        "board.columns" => "board.updated",
        "board.template.apply" => "board.template.applied",
        "appconfig.update" => "appconfig.updated",
        "policy.publish" => "policy.published",
        "skill.publish" => "skill.published",
        "skill.retract" => "skill.retracted",
        "gateway.update" => "gateway.updated",
        "bot.publish" => "bot.published",
        "bot.update" => "bot.updated",
        "bot.delete" => "bot.deleted",
        "device.approve" | "device.revoke" => "device.decided",
        "agent_request.create" => "agent_request.created",
        "agent_request.decide" => "agent_request.decided",
        "listing.approve" | "listing.reject" | "listing.block" | "listing.withdraw" => {
            "listing.decided"
        }
        "snapshot.create" => "snapshot.created",
        "snapshot.revoke" => "snapshot.revoked",
        "snapshot.pin" | "snapshot.unpin" => "snapshot.pinned",
        "knowledge.update" => "knowledge.updated",
        // Member and invite events keep their audit names: the host's `effects_of` already reads them that way.
        "member.role" => "member.role",
        "member.remove" => "member.remove",
        "member.offboard" => "member.offboard",
        "member.restore" => "member.restore",
        // No event for a title or reporting-line change (`member.update`, `member.reports`, ruling 21a): a guest reads the
        // people list without them (`people::member_json`), and no audience means "who gets the full view", so the kind
        // and its person would tell a guest what a reload does not. Titles and reporting lines refresh on navigation.
        "member.auto_join" => "member.auto_join",
        "invite.create" => "invite.create",
        "invite.revoke" => "invite.revoke",
        "invite.accept" => "invite.accept",
        "workspace.members" => "workspace.members",
        "project.members" | "project.access_change" => "project.members",
        "escalation.owners_set" => "escalation.owners_set",
        "escalation.primary_away" => "escalation.primary_away",
        "escalation.created" => "escalation.created",
        "escalation.rerouted" => "escalation.rerouted",
        "escalation.acknowledged" => "escalation.acknowledged",
        "decision.registered" => "decision.registered",
        "decision.resolved" => "decision.resolved",
        "partner_share.create" => "partner_share.created",
        "partner_share.revoke" => "partner_share.revoked",
        "partner_share.open" => "partner_share.opened",
        "partner_share.pilot" => "partner_share.pilot",
        "federation.policy" => "federation.policy",
        _ => return Vec::new(),
    };
    let draft = match kind {
        "workspace.created" | "workspace.updated" => one(
            org, kind, Audience::Workspace(a.target_id.clone()), Some(a.target_id.clone()), None, json!({}),
        ),
        "project.created" | "project.imported" => one(
            org, kind, Audience::Project(a.target_id.clone()), ws, Some(a.target_id.clone()), json!({}),
        ),
        // A former reader cannot pass a scope check after deletion or removal. Ask org members to
        // re-read their own tree without revealing which scope, person, or operation changed it.
        "org.tree_changed" => Draft {
            org_id: org.to_owned(), kind, audience: Audience::Org, at: a.at, actor_id: None,
            target_kind: "org".into(), target_id: org.to_owned(), workspace_id: None, project_id: None,
            data: json!({}),
        },
        "task.created"
        | "task.updated"
        | "task.moved"
        | "task.assigned"
        | "task.work"
        | "task.deleted"
        | "task.commented"
        | "task.reacted"
        | "task.dependency.added"
        | "task.dependency.removed"
        | "task.approval.requested"
        | "task.approval.decided"
        | "task.review_link"
        | "project.updated"
        | "milestone.created"
        | "milestone.updated"
        | "milestone.deleted"
        | "project_update.created"
        | "project_update.deleted"
        | "board.updated"
        | "board.template.applied"
        | "appconfig.updated" => {
            let Some(audience) = scoped_audience(&ws, &project) else {
                // A task event without a scope cannot be routed safely; org-level app settings are org-wide.
                if kind == "appconfig.updated" {
                    return vec![one(org, kind, Audience::Org, None, None, detail.clone())];
                }
                return Vec::new();
            };
            one(org, kind, audience, ws, project, detail.clone())
        }
        "skill.published" | "skill.retracted" => {
            let audience = scoped_audience(&ws, &project).unwrap_or(Audience::Org);
            one(org, kind, audience, ws, project, detail.clone())
        }
        "bot.published" | "bot.updated" | "bot.deleted" => {
            // a bot scoped to a workspace is announced to the people who can see that workspace
            let audience = scoped_audience(&ws, &None).unwrap_or(Audience::Org);
            one(org, kind, audience, ws, None, detail.clone())
        }
        "gateway.updated" | "policy.published" | "snapshot.created" | "snapshot.revoked" => {
            one(org, kind, Audience::Org, None, None, detail.clone())
        }
        "snapshot.pinned" => {
            // a pin only ever lands on a project-scoped snapshot, so only that project's people hear about it
            let Some(audience) = scoped_audience(&ws, &project) else {
                return Vec::new();
            };
            one(org, kind, audience, ws, project, json!({"pinned": a.action == "snapshot.pin", "title": detail["title"], "kind": detail["kind"]}))
        }
        // members hear that the repository moved, and to which commit; what changed they read from the index
        "knowledge.updated" => one(org, kind, Audience::Org, None, None, json!({"commit": detail["commit"]})),
        "device.decided" => one(
            org,
            kind,
            Audience::OrgAdmin,
            None,
            None,
            json!({"deviceId": a.target_id, "userId": detail["userId"], "decision": if a.action == "device.approve" { "approved" } else { "revoked" }}),
        ),
        "agent_request.created" | "agent_request.decided" => {
            let (Some(routed), Some(requester)) =
                (str_of(detail, "routedTo"), str_of(detail, "requesterId"))
            else {
                return Vec::new();
            };
            let mut data = Map::new();
            data.insert("requestId".into(), json!(a.target_id));
            for k in ["risk", "decision", "status", "summary"] {
                if let Some(v) = detail.get(k) {
                    data.insert(k.into(), v.clone());
                }
            }
            one(
                org,
                kind,
                Audience::AgentRequest {
                    routed_to: routed.into(),
                    requester: requester.into(),
                },
                None,
                None,
                Value::Object(data),
            )
        }
        "listing.decided" => {
            let audience = match (str_of(detail, "scopeKind"), str_of(detail, "scopeId")) {
                (Some("org"), _) => Audience::Org,
                (Some("workspace"), Some(id)) => Audience::Workspace(id.into()),
                (Some("project"), Some(id)) => Audience::Project(id.into()),
                // user / public listings are not part of an org's collaboration stream
                _ => return Vec::new(),
            };
            let (w, p) = match &audience {
                Audience::Workspace(id) => (Some(id.clone()), None),
                Audience::Project(id) => (None, Some(id.clone())),
                _ => (None, None),
            };
            let decision = a.action.strip_prefix("listing.").unwrap_or("");
            one(
                org,
                kind,
                audience,
                w,
                p,
                json!({"listingId": a.target_id, "decision": decision, "packageId": detail["packageId"], "version": detail["version"]}),
            )
        }
        // Membership, invites, blocked decisions and partner shares (ruling 20): each goes to whoever may read the changed
        // list by reloading it, through the same permission its read endpoint checks, and says only what kind of change
        // it was and where (`data` is empty: no names, emails, roles, titles or decision text). A reader refetches.
        "member.role" | "member.remove" | "member.offboard" | "member.restore" | "member.auto_join" => {
            // the org's people list (`GET /orgs/{org}/members`: `ReadOrg`), which shows a guest too each person's role,
            // status and leaving date. A removed member is no longer in it, so the removal itself does not reach them;
            // their open stream ends at its next re-check.
            one(org, kind, Audience::Org, None, None, json!({}))
        }
        "invite.accept" => {
            // the joiner (the actor) is new in the org's people list; the invite itself is in the invite list, which only
            // `ManageMembers` reads, so its id is left out of an event every member gets (ruling 21b)
            let mut d = one(org, kind, Audience::Org, None, None, json!({}));
            d.target_id = String::new();
            d
        }
        "invite.create" | "invite.revoke" => {
            // the invite list (`GET /orgs/{org}/invites`: `ManageMembers`, which grants exactly the roles `OrgAdmin` names)
            one(org, kind, Audience::OrgAdmin, None, None, json!({}))
        }
        "workspace.members" => {
            let w = a.target_id.clone();
            one(org, kind, Audience::Workspace(w.clone()), Some(w), None, json!({}))
        }
        "project.members" => {
            let p = a.target_id.clone();
            one(org, kind, Audience::Project(p.clone()), ws, Some(p), json!({}))
        }
        "escalation.owners_set"
        | "escalation.primary_away"
        | "escalation.created"
        | "escalation.rerouted"
        | "escalation.acknowledged"
        | "decision.registered"
        | "decision.resolved" => {
            // A blocked decision is read by whoever can see the requesting or the deciding team
            // (`blocked_escalation::can_see`): one event per team, so each reader hears of it through a team they see.
            let mut teams: Vec<&str> =
                [str_of(detail, "requesterWorkspaceId"), str_of(detail, "deciderWorkspaceId")].into_iter().flatten().collect();
            teams.dedup();
            return teams
                .into_iter()
                .map(|w| one(org, kind, Audience::Workspace(w.into()), Some(w.into()), None, json!({})))
                .collect();
        }
        "partner_share.created" | "partner_share.revoked" | "partner_share.opened" => {
            // the sharing org's project only: `federation::share::list` shows a share to who can see its project (and to
            // its sharer and org admins, who may hear nothing live). The recipient's org is never told through this feed.
            let Some(p) = project else {
                return Vec::new();
            };
            one(org, kind, Audience::Project(p.clone()), None, Some(p), json!({}))
        }
        "partner_share.pilot" | "federation.policy" => {
            // the pilot switch and the federation policy are read by every member (`ReadOrg`)
            one(org, kind, Audience::Org, None, None, json!({}))
        }
        _ => return Vec::new(),
    };
    let mut drafts = hide_bot(draft);
    // A staffing change also tells every org member to re-read their own tree, content-free (as a deletion does): the
    // person removed is no longer a reader of the scoped `*.members` event above, yet their tree just changed.
    if matches!(a.action.as_str(), "workspace.members" | "project.members") {
        drafts.push(Draft {
            org_id: org.to_owned(), kind: "org.tree_changed", audience: Audience::Org, at: a.at, actor_id: None,
            target_kind: "org".into(), target_id: org.to_owned(), workspace_id: None, project_id: None,
            data: json!({}),
        });
    }
    drafts
}

/// A task event about someone else's bot while the org does not share bots (`botHidden` in the audit row): its owner gets it in
/// full; every other reader of the board gets it with the bot as an opaque handle, no owner, host or acting person.
fn hide_bot(draft: Draft) -> Vec<Draft> {
    let hidden = draft.data.get("botHidden").and_then(Value::as_bool) == Some(true);
    let owner = draft.data.get("owner").and_then(Value::as_str).map(String::from);
    let (true, Some(owner)) = (hidden, owner) else { return vec![draft] };
    let mut full = draft.clone();
    if let Some(o) = full.data.as_object_mut() {
        o.remove("botHidden");
    }
    let mut public = draft;
    if let Some(o) = public.data.as_object_mut() {
        for k in ["botHidden", "owner", "byHost", "host"] {
            o.remove(k);
        }
        for k in ["assignee", "from"] {
            if let Some(a) = o.get(k).cloned().and_then(|v| serde_json::from_value::<Address>(v).ok()).filter(|a| a.is_bot() && a.owner() == owner) {
                o.insert(k.into(), json!(crate::service::bots::hidden_handle(&public.org_id, &a)));
            }
        }
        if o.contains_key("assigneeLabel") {
            o.insert("assigneeLabel".into(), json!(crate::service::bots::HIDDEN_BOT));
        }
        if o.contains_key("via") {
            o.insert("via".into(), json!(crate::service::bots::HIDDEN_BOT));
        }
    }
    // the person who answers for the bot is not named to the others: its moves and comments are theirs
    if public.actor_id.as_deref() == Some(owner.as_str()) {
        public.actor_id = None;
    }
    full.audience = Audience::Owner { scope: Box::new(full.audience.clone()), owner: owner.clone() };
    public.audience = Audience::NotOwner { scope: Box::new(public.audience.clone()), owner };
    vec![full, public]
}

// ---------------------------------------------------------------- visibility

/// May `user` see `ev` right now? A check the database could not answer counts as "no" for this one call; callers
/// that remember the answer use [`try_visible_to`], so a failed read is never stored as "not visible".
pub fn visible_to(tx: &mut dyn Tx, user: &User, ev: &Event) -> bool {
    try_visible_to(tx, user, ev).unwrap_or(false)
}

/// [`visible_to`], with a failed read reported as an error instead of as "no".
pub fn try_visible_to(tx: &mut dyn Tx, user: &User, ev: &Event) -> MiniResult<bool> {
    let org = Target::Org(ev.org_id.clone());
    match &ev.audience {
        Audience::Org => perm::can(tx, user, Perm::ReadOrg, &org),
        Audience::Workspace(w) => {
            perm::can(tx, user, Perm::ViewWorkspace, &Target::Workspace(w.clone()))
        }
        Audience::Project(p) => perm::can(tx, user, Perm::ViewProject, &Target::Project(p.clone())),
        Audience::OrgAdmin => perm::can(tx, user, Perm::ManageDevices, &org),
        Audience::AgentRequest {
            routed_to,
            requester,
        } => {
            if requester == &user.id {
                perm::can(tx, user, Perm::ReadOrg, &org)
            } else {
                let p = if routed_to == "approver" {
                    Perm::DecideAgentApprover
                } else {
                    Perm::DecideAgentAdmin
                };
                perm::can(tx, user, p, &org)
            }
        }
        Audience::Conversation(id) => service::messages::can_read(tx, user, id),
        Audience::Message(id, seq) => service::messages::can_read_seq(tx, user, id, Some(*seq)),
        Audience::Owner { scope, owner } => {
            if user.id == *owner {
                visible_in(tx, user, ev, scope)
            } else {
                Ok(false)
            }
        }
        Audience::NotOwner { scope, owner } => {
            if user.id != *owner {
                visible_in(tx, user, ev, scope)
            } else {
                Ok(false)
            }
        }
    }
}

/// [`try_visible_to`] for the event as if its audience were `scope`.
fn visible_in(tx: &mut dyn Tx, user: &User, ev: &Event, scope: &Audience) -> MiniResult<bool> {
    let mut inner = ev.clone();
    inner.audience = scope.clone();
    try_visible_to(tx, user, &inner)
}

/// The answer for `(org_id, user_id, audience)`: from the store's visibility cache when `cacheable` and it holds one
/// for the current permission version, else from `check`.
///
/// Only an answer the database gave is remembered. A read that fails (a busy database, a pool that could not hand out
/// a connection) is returned as the error it is and leaves the cache untouched: stored as `false`, it would hide the
/// audience's events from someone allowed to see them until the next permission change anywhere on the portal.
async fn cached_visibility<F>(
    store: &Store,
    org_id: &str,
    user_id: &str,
    audience: &Audience,
    cacheable: bool,
    check: F,
) -> MiniResult<bool>
where
    F: FnOnce(&mut dyn Tx) -> MiniResult<bool> + Send + Clone + 'static,
{
    if cacheable {
        if let Some(vis) = store.get_vis_cached(org_id, user_id, audience) {
            return Ok(vis);
        }
    }
    let ver = store.perm_version();
    let vis = read_patiently(store, check).await?;
    if cacheable {
        store.put_vis_cached(org_id, user_id, audience.clone(), ver, vis);
    }
    Ok(vis)
}

/// [`Store::read`], waiting out a full read queue: a moment of overload delays a live event rather than closing every
/// stream at once (each would reconnect and replay, adding to the load). Other errors return at once.
async fn read_patiently<T, F>(store: &Store, f: F) -> MiniResult<T>
where
    T: Send + 'static,
    F: FnOnce(&mut dyn Tx) -> MiniResult<T> + Send + Clone + 'static,
{
    retry_busy_read(|| store.read(f.clone())).await
}

// A logout invalidates the shared authentication cache. Spread simultaneous
// session rechecks over the retry window without ever serving unchecked data.
async fn retry_busy_read<T, F: std::future::Future<Output = MiniResult<T>>>(read: impl Fn() -> F) -> MiniResult<T> {
    let mut wait_ms = 50;
    loop {
        match read().await {
            Err(e) if e.code == mini_contract::ErrorCode::RateLimited && wait_ms <= 800 => {
                let delay = wait_ms / 2 + rand::random::<u64>() % (wait_ms / 2);
                tokio::time::sleep(Duration::from_millis(delay)).await;
                wait_ms *= 2;
            }
            other => return other,
        }
    }
}

/// The readers of message `seq` of `conversation`: `None` when the conversation is gone.
fn message_readers(tx: &mut dyn Tx, conversation: &str) -> MiniResult<Option<Arc<MessageReaders>>> {
    let Some(c) = tx.conversation_by_id(conversation)? else {
        return Ok(None);
    };
    let mut floors: HashMap<String, i64> = HashMap::new();
    for m in tx.conversation_members(&c.id)? {
        let f = floors.entry(m.address.owner().into_owned()).or_insert(m.from_seq);
        *f = (*f).min(m.from_seq);
    }
    let scope = match c.scope {
        ConversationScope::Org => Audience::Org,
        ConversationScope::Workspace(w) => Audience::Workspace(w),
        ConversationScope::Project { project, .. } => Audience::Project(project),
    };
    Ok(Some(Arc::new(MessageReaders { scope, floors })))
}

/// A `message.created` event for `seq` of `conversation` in org `o` (tests).
#[cfg(test)]
pub(crate) fn message_event_for_test(conversation: &str, seq: i64) -> Event {
    Event {
        seq: 1,
        org_id: "o".into(),
        kind: "message.created".into(),
        at: 0,
        actor_id: None,
        target_kind: "conversation".into(),
        target_id: conversation.into(),
        workspace_id: None,
        project_id: None,
        data: Value::Null,
        audience: Audience::Message(conversation.into(), seq),
        ephemeral: false,
        sse_frame: std::sync::OnceLock::new(),
        readers: tokio::sync::OnceCell::new(),
    }
}

/// What the stream's snapshot path answers for `ev` (a message event), all reads in `tx` (tests).
#[cfg(test)]
pub(crate) fn snapshot_visible_for_test(tx: &mut dyn Tx, user: &User, ev: &Event) -> MiniResult<bool> {
    let Audience::Message(conversation, seq) = &ev.audience else { unreachable!() };
    let Some(r) = message_readers(tx, conversation)? else {
        return Ok(false);
    };
    Ok(r.floors.get(&user.id).is_some_and(|f| seq > f) && visible_in(tx, user, ev, &r.scope)?)
}

/// Keeps the events `user` may see. A failed check must not advance the caller's cursor.
pub fn filter_visible(tx: &mut dyn Tx, user: &User, events: &[Arc<Event>]) -> MiniResult<Vec<Arc<Event>>> {
    let mut cache: HashMap<(&str, &Audience), bool> = HashMap::new();
    let mut out = Vec::new();
    for e in events {
        let key = (e.org_id.as_str(), &e.audience);
        let ok = if let Some(&cached) = cache.get(&key) {
            cached
        } else {
            let v = try_visible_to(tx, user, e)?;
            cache.insert(key, v);
            v
        };
        if ok {
            out.push(e.clone());
        }
    }
    Ok(out)
}

// ---------------------------------------------------------------- poll

/// The JSON poll fallback: events after `since` that `user` may see.
///
/// `cursor` is where to continue: past every event examined, including the ones this caller may not see, so
/// a quiet stream is not refetched forever. `resync` means the cursor could not be honoured (events were
/// dropped from the buffer, or it predates a restart): no events are returned, refetch your state and
/// continue from `cursor` (the current head).
pub async fn poll(
    store: &Store,
    user: User,
    org_id: String,
    since: u64,
    limit: usize,
) -> MiniResult<Value> {
    let hub = store.events().clone();
    let limit = limit.clamp(1, MAX_POLL_LIMIT);
    let (page, head, resync, more) = hub.after(&org_id, since, limit);
    let cursor = if resync {
        head
    } else {
        page.last().map(|e| e.seq).unwrap_or(since.min(head))
    };
    let events = store
        .read(move |tx| filter_visible(tx, &user, &page))
        .await?;
    Ok(json!({
        "events": events.iter().map(|e| e.to_json()).collect::<Vec<_>>(),
        "cursor": cursor,
        "head": head,
        "epoch": hub.epoch(),
        "resync": resync,
        "hasMore": more,
    }))
}

// ---------------------------------------------------------------- server-sent events

const KEEPALIVE_FRAME: Bytes = Bytes::from_static(b": keepalive\n\n");

/// Slim per-connection stream state sized for 100k+ concurrent SSE clients:
/// - No plaintext bearer token in memory (stores SHA-256 hex digest only)
/// - No per-connection visibility HashMap (uses `Store`'s shared sharded `perm_version`-gated cache)
/// - Zero-copy pre-encoded `Bytes` SSE frames
struct StreamState {
    store: Store,
    hub: Arc<EventHub>,
    user_id: Arc<str>,
    org_id: Arc<str>,
    token_hash: Arc<str>,
    rx: broadcast::Receiver<Arc<Event>>,
    out: VecDeque<Bytes>,
    // Retain events until delivery so a mid-replay permission change can be checked.
    replay: std::vec::IntoIter<Arc<Event>>,
    replay_perm_version: u64,
    last: u64,
    tick: tokio::time::Interval,
    closed: watch::Receiver<bool>,
    /// Tells the health board when this stream ends, however it ends (including the client just leaving).
    _live: LiveStream,
}

/// Counts one open event stream on the health board for as long as it lives.
struct LiveStream(Arc<crate::health::HealthBoard>);

impl LiveStream {
    fn open(board: Arc<crate::health::HealthBoard>) -> Self {
        board.stream_opened(mini_contract::now_ms());
        Self(board)
    }
}

impl Drop for LiveStream {
    fn drop(&mut self) {
        self.0.stream_closed(mini_contract::now_ms());
    }
}

impl StreamState {
    async fn session_user(&self) -> Option<User> {
        let (caller, _, _) = retry_busy_read(|| self.store.authenticate_hash_cached(&self.token_hash)).await.ok()?;
        (!caller.device_pending() && caller.user.id.as_str() == &*self.user_id).then_some(caller.user)
    }

    /// Is the token still good and the user still in the org?
    /// Fast-path hits `Store`'s sharded `auth_version` + `perm_version` caches (0 SQLite queries, 0ms revocation lag).
    async fn still_authorized(&self) -> bool {
        let Some(user) = self.session_user().await else {
            return false;
        };
        let org = self.org_id.to_string();
        // A read that fails ends this stream (the client reconnects from its cursor) and is not remembered.
        cached_visibility(&self.store, &self.org_id, &self.user_id, &Audience::Org, true, move |tx| {
            perm::can(tx, &user, Perm::ReadOrg, &Target::Org(org))
        })
        .await
        .unwrap_or(false)
    }

    /// Replay was filtered in one read. Reuse that decision only while access is unchanged.
    async fn deliverable(&self, ev: &Arc<Event>, checked_at: Option<u64>) -> Option<bool> {
        let user = self.session_user().await?;
        if checked_at.is_some_and(|version| version == self.store.perm_version()) {
            return Some(true);
        }
        if let Audience::Message(conversation, seq) = &ev.audience {
            return self.message_deliverable(ev, conversation, *seq, user).await;
        }
        let ev_clone = ev.clone();
        // `None` (the stream ends, the client resumes from its cursor) rather than `Some(false)`, which would step
        // past an event this person may be allowed to see.
        cached_visibility(&self.store, &ev.org_id, &self.user_id, &ev.audience, true, move |tx| {
            try_visible_to(tx, &user, &ev_clone)
        })
        .await
        .ok()
    }

    /// [`Self::deliverable`] for a message: the readers are read once for all streams, and the scope check is the
    /// cached answer for the conversation's scope, so a message costs one database read however many streams are open.
    async fn message_deliverable(&self, ev: &Arc<Event>, conversation: &str, seq: i64, user: User) -> Option<bool> {
        let (ver, readers) = ev
            .readers
            .get_or_try_init(|| {
                let id = conversation.to_string();
                let ver = self.store.perm_version();
                async move { Ok::<_, MiniError>((ver, read_patiently(&self.store, move |tx| message_readers(tx, &id)).await?)) }
            })
            .await
            .ok()?;
        if *ver != self.store.perm_version() {
            // Memberships or permissions changed since the readers were read: ask the database, as before.
            let ev = ev.clone();
            return read_patiently(&self.store, move |tx| try_visible_to(tx, &user, &ev)).await.ok();
        }
        let Some(r) = readers else {
            return Some(false);
        };
        if !r.floors.get(&*self.user_id).is_some_and(|floor| seq > *floor) {
            return Some(false);
        }
        let (event, scope) = (ev.clone(), r.scope.clone());
        cached_visibility(&self.store, &ev.org_id, &self.user_id, &r.scope, true, move |tx| visible_in(tx, &user, &event, &scope))
            .await
            .ok()
    }

    /// Re-attaches after the receiver fell behind: whatever is still buffered after `last` is replayed.
    async fn catch_up(&mut self) -> Option<()> {
        let sub = self.hub.subscribe(&self.org_id, Some(self.last));
        self.rx = sub.rx;
        self.replay_perm_version = self.store.perm_version();
        let user = self.session_user().await?;
        if sub.resync {
            self.out.push_back(resync_frame(sub.head, "lagged", self.hub.epoch()));
        } else {
            // End the stream on a failed read so the client can resume from its last delivered id.
            let replay = Arc::new(sub.replay);
            let visible = read_patiently(&self.store, move |tx| filter_visible(tx, &user, &replay)).await.ok()?;
            self.replay = visible.into_iter();
        }
        self.last = self.last.max(sub.head);
        Some(())
    }
}

/// Carries the epoch so a host that reconnects after a restore sees it changed (and re-sends what the backup lost).
fn resync_frame(head: u64, reason: &str, epoch: i64) -> Bytes {
    let data = json!({"head": head, "reason": reason, "epoch": epoch}).to_string();
    Bytes::from(format!("event: resync\nid: {head}\ndata: {data}\n\n"))
}

/// The SSE body for `GET /orgs/{org}/events`. Ends when the portal shuts down, the token stops working or the
/// user leaves the org; sends a `: keepalive` comment every [`EventHub::keepalive`].
///
/// `since` is the resume cursor (`Last-Event-ID` or `?since=`): the events after it that the caller may see
/// are replayed first; `None` starts at "now".
pub async fn stream(
    store: Store,
    user: User,
    org_id: String,
    token: String,
    since: Option<u64>,
) -> impl futures_util::Stream<Item = Result<Bytes, std::convert::Infallible>> {
    let hub = store.events().clone();
    let sub = hub.subscribe(&org_id, since);
    let mut out = VecDeque::new();
    let last = sub.head;
    let replay_perm_version = store.perm_version();
    let visible = if sub.replay.is_empty() {
        Ok(Vec::new())
    } else {
        let (u, replay) = (user.clone(), Arc::new(sub.replay));
        read_patiently(&store, move |tx| filter_visible(tx, &u, &replay)).await
    };
    let resync = sub.resync || visible.is_err();
    let ready_data = json!({"orgId": org_id, "epoch": hub.epoch(), "head": sub.head, "resync": resync}).to_string();
    out.push_back(Bytes::from(format!(
        "event: ready\nretry: 3000\ndata: {ready_data}\n\n"
    )));
    if resync {
        let reason = if sub.resync { "cursor" } else { "replay" };
        out.push_back(resync_frame(sub.head, reason, hub.epoch()));
    }
    let keepalive = hub.keepalive();
    // Spread initial keepalive phase slightly (up to 25% of interval for >=1s intervals) so 100k
    // simultaneously connected clients don't flush heartbeats in lockstep, while short test intervals stay prompt.
    let jitter_ms = if keepalive >= Duration::from_secs(1) {
        let max_j = (keepalive.as_millis() as u64 / 4).max(1);
        rand::random::<u64>() % max_j
    } else {
        0
    };
    let mut tick = tokio::time::interval_at(
        tokio::time::Instant::now() + keepalive + Duration::from_millis(jitter_ms),
        keepalive,
    );
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let live = LiveStream::open(store.health().clone());
    let token_hash: Arc<str> = Arc::from(service::hash_token(&token));
    let st = StreamState {
        closed: hub.closed_signal(),
        store,
        hub,
        user_id: Arc::from(user.id),
        org_id: Arc::from(org_id),
        token_hash,
        rx: sub.rx,
        replay: visible.unwrap_or_default().into_iter(),
        replay_perm_version,
        out,
        last,
        tick,
        _live: live,
    };
    futures_util::stream::unfold(st, |mut st| async move {
        loop {
            if let Some(e) = st.out.pop_front() {
                if st.out.is_empty() && st.out.capacity() > 8 {
                    st.out.shrink_to_fit();
                }
                return Some((Ok(e), st));
            }
            if *st.closed.borrow() {
                return None;
            }
            if let Some(ev) = st.replay.next() {
                if st.replay.len() == 0 {
                    st.replay = Default::default();
                }
                if st.deliverable(&ev, Some(st.replay_perm_version)).await? {
                    return Some((Ok(ev.to_sse_bytes()), st));
                }
                continue;
            }
            tokio::select! {
                _ = st.closed.changed() => return None,
                _ = st.tick.tick() => {
                    if !st.still_authorized().await {
                        return None;
                    }
                    st.out.push_back(KEEPALIVE_FRAME.clone());
                    st._live.0.stream_alive(mini_contract::now_ms());
                }
                got = st.rx.recv() => match got {
                    Ok(ev) => {
                        if ev.ephemeral {
                            match st.deliverable(&ev, None).await {
                                None => return None,
                                Some(true) => {
                                    st.out.push_back(ev.to_sse_bytes());
                                    st._live.0.stream_alive(mini_contract::now_ms());
                                }
                                Some(false) => {}
                            }
                            continue;
                        }
                        if ev.seq <= st.last {
                            continue;
                        }
                        match st.deliverable(&ev, None).await {
                            None => return None,
                            Some(visible) => {
                                st.last = ev.seq;
                                if visible {
                                    st.out.push_back(ev.to_sse_bytes());
                                    st._live.0.stream_alive(mini_contract::now_ms());
                                }
                            }
                        }
                    }
                    Err(broadcast::error::RecvError::Lagged(_)) => {
                        st._live.0.stream_lagged(mini_contract::now_ms());
                        st.catch_up().await?;
                    }
                    Err(broadcast::error::RecvError::Closed) => return None,
                }
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(org: Option<&str>, action: &str, detail: Value) -> AuditRow {
        AuditRow {
            id: "aud_1".into(),
            org_id: org.map(String::from),
            actor_user_id: Some("usr_1".into()),
            actor_kind: "user".into(),
            action: action.into(),
            target_kind: "task".into(),
            target_id: "tsk_1".into(),
            detail,
            at: 1,
        }
    }

    fn task_row(org: &str, n: u32) -> AuditRow {
        row(
            Some(org),
            "task.create",
            json!({"title": format!("t{n}"), "workspaceId": "ws_1", "projectId": null}),
        )
    }

    #[test]
    fn sequences_are_per_org_and_start_at_one() {
        let hub = EventHub::new();
        hub.publish_audit(&[task_row("a", 1), task_row("a", 2), task_row("b", 1)]);
        assert_eq!((hub.head("a"), hub.head("b"), hub.head("c")), (2, 1, 0));
        let sub = hub.subscribe("a", Some(0));
        assert_eq!(sub.replay.iter().map(|e| e.seq).collect::<Vec<_>>(), [1, 2]);
        assert!(!sub.resync);
    }

    #[test]
    fn broadcast_storage_follows_live_readers_without_losing_history() {
        let hub = EventHub::new();
        hub.publish_audit(&[task_row("a", 1)]);
        let bus = hub.org_log("a");
        assert!(bus.lock().unwrap().tx.is_none());
        let mut sub = hub.subscribe("a", Some(0));
        assert_eq!(sub.replay[0].seq, 1);
        hub.publish_audit(&[task_row("a", 2)]);
        assert_eq!(sub.rx.try_recv().unwrap().seq, 2);
        drop(sub);
        hub.publish_audit(&[task_row("a", 3)]);
        assert!(bus.lock().unwrap().tx.is_none());
        let mut resumed = hub.subscribe("a", Some(2));
        assert_eq!(resumed.replay[0].seq, 3);
        hub.publish_audit(&[task_row("a", 4)]);
        assert_eq!(resumed.rx.try_recv().unwrap().seq, 4);
    }

    #[test]
    fn the_replay_buffer_is_bounded_and_old_cursors_resync() {
        let hub = EventHub::with_capacity(3);
        for n in 1..=5 {
            hub.publish_audit(&[task_row("a", n)]);
        }
        // seq 1 and 2 fell off; a cursor at 2 is still contiguous (3, 4, 5), a cursor at 1 lost event 2
        let ok = hub.subscribe("a", Some(2));
        assert_eq!(
            (
                ok.replay.iter().map(|e| e.seq).collect::<Vec<_>>(),
                ok.resync
            ),
            (vec![3, 4, 5], false)
        );
        let lost = hub.subscribe("a", Some(1));
        assert!(lost.resync && lost.replay.is_empty());
        let (page, head, resync, more) = hub.after("a", 0, 10);
        assert!(resync && page.is_empty() && head == 5 && !more);
        // a cursor from another run (ahead of the head) is a resync as well
        assert!(hub.subscribe("a", Some(77)).resync);
        // an org nobody has touched: any positive cursor is stale, zero is fine
        assert!(hub.after("zzz", 3, 10).2);
        assert!(!hub.after("zzz", 0, 10).2);
    }

    #[test]
    fn live_subscribers_get_events_after_the_head_exactly_once() {
        let hub = EventHub::new();
        hub.publish_audit(&[task_row("a", 1)]);
        let mut sub = hub.subscribe("a", Some(0));
        hub.publish_audit(&[task_row("a", 2)]);
        assert_eq!(sub.replay.len(), 1);
        assert_eq!(sub.rx.try_recv().unwrap().seq, 2);
        assert!(sub.rx.try_recv().is_err());
    }

    #[test]
    fn only_defined_actions_become_events_and_unscoped_task_events_are_dropped() {
        let hub = EventHub::new();
        hub.publish_audit(&[
            row(Some("a"), "auth.logout", json!({})),
            row(Some("a"), "auth.login", json!({})),
            row(None, "task.create", json!({"workspaceId": "ws_1"})),
            row(Some("a"), "task.update", json!({"title": "no scope"})),
            row(Some("a"), "listing.approve", json!({"scopeKind": "public"})),
            row(
                Some("a"),
                "agent_request.create",
                json!({"summary": "no routing"}),
            ),
            row(Some("a"), "task.update", json!({"workspaceId": "ws_1"})),
        ]);
        assert_eq!(hub.head("a"), 1, "only the scoped task.update is announced");
    }

    #[test]
    fn collab_ops_are_numbered_and_presence_is_only_broadcast() {
        let hub = EventHub::new();
        let draft = |project: Option<&str>, data: Value| CollabDraft {
            org_id: "o".into(),
            actor_id: "usr_1".into(),
            workspace_id: "ws_1".into(),
            project_id: project.map(String::from),
            target_id: "dev.app/board".into(),
            data,
        };
        let mut sub = hub.subscribe("o", None);
        hub.publish_collab_ops(draft(Some("prj_1"), json!({"head": 1})));
        hub.publish_collab_presence(draft(None, json!({"peer": {"session": "s_1"}})));
        hub.publish_collab_ops(draft(None, json!({"head": 2})));
        let ops = sub.rx.try_recv().unwrap();
        assert_eq!((ops.seq, ops.kind.as_str(), ops.ephemeral), (1, "collab.ops", false));
        assert_eq!(ops.audience, Audience::Project("prj_1".into()));
        let j = ops.to_json();
        assert_eq!(j["scope"], json!({"kind": "project", "projectId": "prj_1", "workspaceId": "ws_1"}));
        assert_eq!(j["target"], json!({"kind": "collab", "id": "dev.app/board"}));
        assert_eq!((j["actorId"].as_str(), j["data"]["head"].as_i64()), (Some("usr_1"), Some(1)));
        let presence = sub.rx.try_recv().unwrap();
        assert_eq!((presence.seq, presence.kind.as_str(), presence.ephemeral), (1, "collab.presence", true));
        assert_eq!(presence.audience, Audience::Workspace("ws_1".into()));
        assert_eq!(presence.to_json()["scope"], json!({"kind": "workspace", "workspaceId": "ws_1"}));
        assert_eq!(sub.rx.try_recv().unwrap().seq, 2);
        // presence took no sequence number and is neither replayed nor polled
        assert_eq!(hub.head("o"), 2);
        let (page, head, resync, more) = hub.after("o", 0, 10);
        assert_eq!(page.iter().map(|e| e.kind.as_str()).collect::<Vec<_>>(), vec!["collab.ops", "collab.ops"]);
        assert_eq!((head, resync, more), (2, false, false));
        assert_eq!(hub.subscribe("o", Some(0)).replay.len(), 2);
    }

    #[test]
    fn audiences_follow_the_scope_in_the_row() {
        let a = |row: AuditRow| translate(&row).pop().unwrap().audience;
        assert_eq!(
            a(row(
                Some("o"),
                "task.move",
                json!({"workspaceId": "ws_1", "projectId": "prj_1"})
            )),
            Audience::Project("prj_1".into())
        );
        assert_eq!(
            a(row(
                Some("o"),
                "task.move",
                json!({"workspaceId": "ws_1", "projectId": null})
            )),
            Audience::Workspace("ws_1".into())
        );
        assert_eq!(
            a(row(Some("o"), "appconfig.update", json!({"level": "org"}))),
            Audience::Org
        );
        assert_eq!(
            a(row(Some("o"), "policy.publish", json!({}))),
            Audience::Org
        );
        assert_eq!(
            a(row(Some("o"), "device.revoke", json!({"userId": "u"}))),
            Audience::OrgAdmin
        );
        assert_eq!(
            a(row(
                Some("o"),
                "listing.block",
                json!({"scopeKind": "project", "scopeId": "prj_9"})
            )),
            Audience::Project("prj_9".into())
        );
        // a pin on a project home is only announced to that project, and says which way it went
        let pinned = translate(&row(
            Some("o"),
            "snapshot.unpin",
            json!({"workspaceId": "ws_1", "projectId": "prj_1", "title": "Notes", "kind": "report"}),
        ))
        .pop()
        .unwrap();
        assert_eq!((pinned.kind, pinned.audience), ("snapshot.pinned", Audience::Project("prj_1".into())));
        assert_eq!(pinned.data["pinned"], false);
        assert!(translate(&row(Some("o"), "snapshot.pin", json!({"title": "No scope"}))).is_empty());
        let pending = translate(&row(
            None,
            "device.register",
            json!({"status": "pending", "orgIds": ["o1", "o2"], "name": "n", "os": "x"}),
        ));
        assert_eq!(
            pending
                .iter()
                .map(|d| d.org_id.as_str())
                .collect::<Vec<_>>(),
            ["o1", "o2"]
        );
        assert!(translate(&row(
            None,
            "device.register",
            json!({"status": "approved", "orgIds": []})
        ))
        .is_empty());
    }

    #[test]
    fn knowledge_update_goes_to_the_whole_org_with_only_the_commit() {
        let drafts = translate(&row(
            Some("o"),
            "knowledge.update",
            json!({"commit": "abc123", "changed": 4, "path": "org/a.md", "paths": ["org/a.md"]}),
        ));
        assert_eq!(drafts.len(), 1);
        let d = &drafts[0];
        assert_eq!((d.kind, &d.audience), ("knowledge.updated", &Audience::Org));
        assert_eq!(d.data, json!({"commit": "abc123"}));
    }

    #[test]
    fn concurrent_publishes_broadcast_in_strict_sequence_order() {
        let hub = Arc::new(EventHub::with_capacity(1024));
        const THREADS: usize = 4;
        const PER_THREAD: u32 = 200;
        const TOTAL: u64 = (THREADS as u64) * (PER_THREAD as u64);

        for round in 0..8 {
            let org = format!("org_order_{round}");
            let mut sub = hub.subscribe(&org, None);
            let barrier = Arc::new(std::sync::Barrier::new(THREADS));
            let mut handles = Vec::with_capacity(THREADS);
            for t in 0..THREADS {
                let hub = hub.clone();
                let org = org.clone();
                let barrier = barrier.clone();
                handles.push(std::thread::spawn(move || {
                    barrier.wait();
                    for n in 0..PER_THREAD {
                        hub.publish_audit(&[task_row(&org, (t as u32) * PER_THREAD + n)]);
                    }
                }));
            }
            for h in handles {
                h.join().unwrap();
            }

            let mut received = Vec::with_capacity(TOTAL as usize);
            while let Ok(ev) = sub.rx.try_recv() {
                received.push(ev.seq);
            }
            let expected: Vec<u64> = (1..=TOTAL).collect();
            assert_eq!(
                received, expected,
                "round {round}: broadcast order diverged from seq order"
            );
        }
    }

    #[test]
    fn concurrent_subscribe_replay_and_live_boundary_is_exact() {
        let hub = Arc::new(EventHub::with_capacity(1024));
        const THREADS: usize = 4;
        const PER_THREAD: u32 = 200;
        const TOTAL: u64 = (THREADS as u64) * (PER_THREAD as u64);

        for round in 0..5 {
            let org = format!("org_boundary_{round}");
            let barrier = Arc::new(std::sync::Barrier::new(THREADS + 1));
            let mut handles = Vec::with_capacity(THREADS);
            for t in 0..THREADS {
                let hub = hub.clone();
                let org = org.clone();
                let barrier = barrier.clone();
                handles.push(std::thread::spawn(move || {
                    barrier.wait();
                    for n in 0..PER_THREAD {
                        hub.publish_audit(&[task_row(&org, (t as u32) * PER_THREAD + n)]);
                    }
                }));
            }
            let mut subs = Vec::with_capacity(64);
            barrier.wait();
            while hub.head(&org) < TOTAL {
                subs.push(hub.subscribe(&org, Some(0)));
                std::thread::yield_now();
            }
            for h in handles {
                h.join().unwrap();
            }
            subs.push(hub.subscribe(&org, Some(0)));

            let expected: Vec<u64> = (1..=TOTAL).collect();
            for (idx, mut sub) in subs.into_iter().enumerate() {
                assert!(!sub.resync, "round {round} sub {idx}: unexpected resync");
                let replay_seqs: Vec<u64> = sub.replay.iter().map(|e| e.seq).collect();
                let expected_replay: Vec<u64> = (1..=sub.head).collect();
                assert_eq!(
                    replay_seqs, expected_replay,
                    "round {round} sub {idx}: replay did not match 1..=head"
                );
                let mut combined = replay_seqs;
                while let Ok(ev) = sub.rx.try_recv() {
                    combined.push(ev.seq);
                }
                assert_eq!(
                    combined, expected,
                    "round {round} sub {idx} (head={}): replay + live boundary had gap, duplicate, or inversion",
                    sub.head
                );
            }
        }
    }

    /// Ruling 20: each member, invite, escalation, decision, share and federation event goes to the readers of the list it
    /// changes, through an existing audience, and carries only its kind and the scope's ids (every other field of the
    /// audit row, names and text included, stays behind).
    #[test]
    fn people_escalation_and_share_events_route_by_scope_and_carry_only_ids() {
        let secret = json!({"email": "carol@acme.test", "title": "Analyst", "summary": "private text", "recipient": "user:bob@b"});
        let with = |extra: Value| {
            let mut d = secret.clone();
            d.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            d
        };
        let routed = |action: &str, target: &str, detail: Value| {
            let mut r = row(Some("o"), action, detail);
            r.target_id = target.into();
            translate(&r).into_iter().map(|d| (d.kind, d.audience, d.workspace_id, d.project_id, d.data)).collect::<Vec<_>>()
        };
        let nothing = json!({});
        for action in ["member.role", "member.remove", "member.offboard", "member.restore", "member.auto_join", "invite.accept"] {
            assert_eq!(routed(action, "usr_2", secret.clone()), [(action, Audience::Org, None, None, nothing.clone())], "{action}");
        }
        // a title or reporting line is no event (ruling 21a); a join keeps the invite's id to itself (ruling 21b)
        for action in ["member.update", "member.reports"] {
            assert_eq!(routed(action, "usr_2", secret.clone()), [], "{action}");
        }
        let mut accept = row(Some("o"), "invite.accept", secret.clone());
        (accept.target_kind, accept.target_id) = ("invite".into(), "inv_1".into());
        let accept = translate(&accept);
        assert_eq!(accept.iter().map(|d| (d.target_kind.as_str(), d.target_id.as_str())).collect::<Vec<_>>(), [("invite", "")]);
        for action in ["invite.create", "invite.revoke"] {
            assert_eq!(routed(action, "inv_1", secret.clone()), [(action, Audience::OrgAdmin, None, None, nothing.clone())], "{action}");
        }
        assert_eq!(
            routed("workspace.members", "ws_1", with(json!({"workspaceId": "ws_1"}))),
            [
                ("workspace.members", Audience::Workspace("ws_1".into()), Some("ws_1".into()), None, nothing.clone()),
                // a staffing change also asks every org member to re-read their tree, content-free
                ("org.tree_changed", Audience::Org, None, None, nothing.clone()),
            ]
        );
        assert_eq!(
            routed("project.members", "prj_1", with(json!({"workspaceId": "ws_1"}))),
            [
                ("project.members", Audience::Project("prj_1".into()), Some("ws_1".into()), Some("prj_1".into()), nothing.clone()),
                ("org.tree_changed", Audience::Org, None, None, nothing.clone()),
            ]
        );
        // an access change is not staffing: only the scoped event
        assert_eq!(
            routed("project.access_change", "prj_1", with(json!({"workspaceId": "ws_1"}))),
            [("project.members", Audience::Project("prj_1".into()), Some("ws_1".into()), Some("prj_1".into()), nothing.clone())]
        );
        let teams = with(json!({"requesterWorkspaceId": "ws_req", "deciderWorkspaceId": "ws_dec"}));
        for action in [
            "escalation.owners_set",
            "escalation.primary_away",
            "escalation.created",
            "escalation.rerouted",
            "escalation.acknowledged",
            "decision.registered",
            "decision.resolved",
        ] {
            let team = |w: &str| (action, Audience::Workspace(w.into()), Some(w.to_string()), None, nothing.clone());
            assert_eq!(routed(action, "bd_1", teams.clone()), [team("ws_req"), team("ws_dec")], "{action}");
            // a row from before the teams were recorded cannot be routed, so it is not announced
            assert!(routed(action, "bd_1", secret.clone()).is_empty(), "{action}");
        }
        for (action, kind) in [
            ("partner_share.create", "partner_share.created"),
            ("partner_share.revoke", "partner_share.revoked"),
            ("partner_share.open", "partner_share.opened"),
        ] {
            assert_eq!(
                routed(action, "psh_1", with(json!({"projectId": "prj_1"}))),
                [(kind, Audience::Project("prj_1".into()), None, Some("prj_1".into()), nothing.clone())],
                "{action}"
            );
            assert!(routed(action, "psh_1", secret.clone()).is_empty(), "no project, no event: {action}");
        }
        for action in ["partner_share.pilot", "federation.policy"] {
            assert_eq!(routed(action, "o", secret.clone()), [(action, Audience::Org, None, None, nothing.clone())], "{action}");
        }
        // a refused open changes nothing anyone reads
        assert!(routed("partner_share.open_refused", "psh_1", with(json!({"projectId": "prj_1"}))).is_empty());
    }
    /// A visibility check the database could not answer used to be stored as "not visible": the member then stopped
    /// receiving the audience's events until some permission changed, long after the database had recovered.
    #[test]
    fn a_visibility_read_that_fails_is_not_remembered_as_not_visible() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("portal.db");
        let store = Store::new(Arc::new(crate::store::sqlite::SqliteBackend::open(&path, 1).unwrap()));
        let user = User { id: "u".into(), email: "u@acme.test".into(), name: "U".into(), is_operator: false, created_at: 1 };
        let hub = EventHub::new();
        hub.publish_audit(&[task_row("o", 1)]);
        let mut ev = (*hub.subscribe("o", Some(0)).replay[0]).clone();
        ev.audience = Audience::Org;
        let ev = Arc::new(ev);
        // What `StreamState::deliverable` and `StreamState::still_authorized` each run.
        let event_check = |user: &User, ev: &Arc<Event>| {
            let (user, ev) = (user.clone(), ev.clone());
            move |tx: &mut dyn Tx| try_visible_to(tx, &user, &ev)
        };
        let org_check = |user: &User| {
            let user = user.clone();
            move |tx: &mut dyn Tx| perm::can(tx, &user, Perm::ReadOrg, &Target::Org("o".into()))
        };
        let rename = |from: &str, to: &str| {
            let c = rusqlite::Connection::open(&path).unwrap();
            c.busy_timeout(Duration::from_secs(5)).unwrap();
            c.execute_batch(&format!("ALTER TABLE {from} RENAME TO {to}")).unwrap();
        };
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let u = user.clone();
            store
                .write(move |tx| {
                    tx.insert_user(&u, "x")?;
                    tx.insert_org(&Org { id: "o".into(), slug: "acme".into(), name: "Acme".into(), logo_svg: None, color: None, created_at: 1, created_by: "u".into(), shared_bots: None })?;
                    tx.upsert_org_member(&OrgMember {
                        org_id: "o".into(),
                        user_id: "u".into(),
                        role: OrgRole::Member,
                        status: MemberStatus::Active,
                        joined_at: 1,
                        offboard_at: None,
                        transfer_to: None,
                        title: None,
                        manager_user_id: None,
                    })
                })
                .await
                .unwrap();
            // The membership lookup fails while the table is away: an error from inside the read, as a busy or
            // briefly unreadable database gives.
            rename("org_members", "org_members_away");
            assert!(cached_visibility(&store, "o", "u", &Audience::Org, true, event_check(&user, &ev)).await.is_err());
            assert!(cached_visibility(&store, "o", "u", &Audience::Org, true, org_check(&user)).await.is_err());
            assert_eq!(store.get_vis_cached("o", "u", &Audience::Org), None, "a failed read leaves the cache alone");
            // The one-off answer for callers that keep nothing is still "no".
            let (u, e) = (user.clone(), ev.clone());
            assert!(!store.read(move |tx| Ok(visible_to(tx, &u, &e))).await.unwrap());
            // The same permission version, the database readable again: the member sees the event.
            rename("org_members_away", "org_members");
            assert!(cached_visibility(&store, "o", "u", &Audience::Org, true, event_check(&user, &ev)).await.unwrap());
            assert_eq!(store.get_vis_cached("o", "u", &Audience::Org), Some(true), "an answer is remembered");
            assert!(cached_visibility(&store, "o", "u", &Audience::Org, true, org_check(&user)).await.unwrap());
        });
    }
}
