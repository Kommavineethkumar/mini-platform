//! One external pull request or issue brought into a Mini project as a linked review (Prompt 39).
//!
//! * A project manager connects a **source**: one provider scope (`simulator` + `acme/widgets`) per project. It gets a
//!   signing secret, shown once. Its status is `active`, `no_access` (the provider withdrew access) or `disconnected`
//!   (switched off in Mini). Reconnecting a source reuses its row with a new secret, so its links stay and re-linking an
//!   item never makes a second review.
//! * Linking an item fetches it first; nothing is created unless the fetch succeeds. It then creates **one** task in the
//!   board's `review` column, assigned to the reviewer (whose inbox gets the existing `task_assigned` row), and a link
//!   (`UNIQUE(source_id, item_ref)`). Linking the same item again returns the same link with `created: false`.
//! * The **mirror** is a closed list of fields ([`MIRRORED`]) the provider owns and Mini only shows. Anything else in a
//!   provider payload (body, comments, attachments, reviewers…) is dropped on parse and never stored. The task — its title,
//!   assignee, column, notes, due date and comments ([`MINI_OWNED`]) — belongs to Mini: a sync never changes it.
//! * **Read-only toward the provider**: the provider client only reads ([`ReviewProvider::fetch`]).
//! * **Deliveries** (`POST /portal/v1/review-hooks/{sourceId}`) are signed (`X-Mini-Signature: sha256=<hex hmac>`) and carry
//!   `X-Mini-Delivery`. A delivery id is applied at most once; an update older than the mirror changes nothing; an item that
//!   is not linked is ignored (deliveries never create reviews); `access.revoked` makes the source `no_access`; a
//!   disconnected source answers `410`.
//! * **Unlink** (`DELETE /review-links/{id}`) removes the link and its mirror and keeps the task as an ordinary task. A
//!   project manager may unlink any link; the person who made it may unlink it while they can still add tasks.
//! * **Refresh** reads the item again. When the provider cannot be reached the mirror and the task stay, the failure is
//!   recorded and the link reads `stale` with its last successful update; a `403` makes the source `no_access`. A later
//!   successful read restores `active`.
//!
//! Provider IO never runs inside a store transaction: routes call `*_prepare` (read), fetch, then `*_commit` (write, which
//! checks again). Every function takes the clock as an argument.

use super::audit;
use crate::crypto::hmac_sha256;
use crate::model::{Address, User};
use crate::perm::{self, Perm, Target};
use crate::store::external_review::{ReviewLink, ReviewMirror, ReviewSource};
use crate::store::Tx;
use crate::tasks::{self, AssigneeIn, ScopeRef, TaskIn};
use mini_contract::{new_id, ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Mutex;

/// The one provider this build knows: a local simulator. There is no live connector.
pub const PROVIDER: &str = "simulator";
/// Fields copied from the provider and shown read-only.
pub const MIRRORED: [&str; 7] = ["kind", "number", "title", "url", "state", "author", "updatedAt"];
/// What Mini owns on the review task. A sync never writes these.
pub const MINI_OWNED: [&str; 6] = ["title", "assignee", "column", "notes", "due", "comments"];
pub const KINDS: [&str; 2] = ["pull_request", "issue"];
pub const SIGNATURE_HEADER: &str = "x-mini-signature";
pub const DELIVERY_HEADER: &str = "x-mini-delivery";

// ---------------------------------------------------------------- provider

/// What one read of an external item came to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Fetch {
    Item(ReviewMirror),
    /// The provider does not have it (or it is outside the scope).
    NotFound,
    /// The provider refused: Mini lost access to the scope.
    Forbidden,
    /// The provider could not be reached or answered something unusable. Temporary.
    Unavailable(String),
}

/// Reads one item from the provider. Read-only by construction: there is no write method.
pub trait ReviewProvider: Send + Sync {
    fn fetch(&self, scope: &str, kind: &str, number: i64) -> Fetch;
}

/// The provider's item as Mini reads it: only the mirrored fields. Unknown fields (body, comments, attachments) are ignored
/// by serde and never reach storage.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ItemIn {
    kind: String,
    number: i64,
    title: String,
    url: String,
    state: String,
    #[serde(default)]
    author: String,
    updated_at: i64,
}

fn short(v: &str, max: usize) -> String {
    v.trim().chars().filter(|c| !c.is_control()).take(max).collect()
}

/// The mirror of a provider payload, or why it is unusable.
pub fn parse_item(v: &Value) -> Result<ReviewMirror, String> {
    let i: ItemIn = serde_json::from_value(v.clone()).map_err(|e| format!("The provider sent an item Mini cannot read: {e}"))?;
    if !KINDS.contains(&i.kind.as_str()) {
        return Err(format!("Unknown item kind '{}'.", short(&i.kind, 40)));
    }
    if i.number <= 0 || i.updated_at <= 0 {
        return Err("An item needs a positive number and updatedAt.".into());
    }
    let url = i.url.trim();
    if url.len() > 2048 || !(url.starts_with("https://") || url.starts_with("http://")) || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("The item's url must be an http(s) address of at most 2048 characters.".into());
    }
    let title = short(&i.title, tasks::MAX_TITLE);
    if title.is_empty() {
        return Err("The item has no title.".into());
    }
    Ok(ReviewMirror {
        kind: i.kind,
        number: i.number,
        title,
        url: url.to_string(),
        state: short(&i.state, 32),
        author: short(&i.author, 120),
        updated_at: i.updated_at,
    })
}

/// How the simulator answers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum SimMode {
    #[default]
    Up,
    /// Every read fails as if the provider were unreachable.
    Down,
    /// Every read is refused (`403`).
    Forbidden,
}

/// The in-process provider simulator (tests and local development). Items are whole provider payloads, private fields
/// included, so tests can show what Mini drops.
#[derive(Default)]
pub struct ReviewSimulator {
    items: Mutex<HashMap<(String, String, i64), Value>>,
    mode: Mutex<SimMode>,
    reads: Mutex<u64>,
}

impl ReviewSimulator {
    pub fn new() -> Self {
        Self::default()
    }
    /// Puts (or replaces) an item of `scope`. `payload` must carry `kind` and `number`.
    pub fn put(&self, scope: &str, payload: Value) {
        let kind = payload["kind"].as_str().unwrap_or_default().to_string();
        let number = payload["number"].as_i64().unwrap_or_default();
        self.items.lock().unwrap().insert((scope.to_string(), kind, number), payload);
    }
    pub fn set_mode(&self, mode: SimMode) {
        *self.mode.lock().unwrap() = mode;
    }
    /// How many reads reached the simulator.
    pub fn reads(&self) -> u64 {
        *self.reads.lock().unwrap()
    }
}

impl ReviewProvider for ReviewSimulator {
    fn fetch(&self, scope: &str, kind: &str, number: i64) -> Fetch {
        *self.reads.lock().unwrap() += 1;
        match *self.mode.lock().unwrap() {
            SimMode::Down => return Fetch::Unavailable("The provider did not answer.".into()),
            SimMode::Forbidden => return Fetch::Forbidden,
            SimMode::Up => {}
        }
        match self.items.lock().unwrap().get(&(scope.to_string(), kind.to_string(), number)) {
            Some(v) => parse_item(v).map(Fetch::Item).unwrap_or_else(Fetch::Unavailable),
            None => Fetch::NotFound,
        }
    }
}

/// `localhost`, `127.0.0.1` or `[::1]` only: the simulator client can never become a live connector by accident.
pub fn is_loopback(url: &str) -> bool {
    url.parse::<ureq::http::Uri>()
        .ok()
        .filter(|u| u.scheme_str() == Some("http") || u.scheme_str() == Some("https"))
        .and_then(|u| u.host().map(|h| matches!(h, "localhost" | "127.0.0.1" | "[::1]" | "::1")))
        .unwrap_or(false)
}

/// A simulator served elsewhere on this machine (`MINI_PORTAL_REVIEW_SIMULATOR=<loopback URL>`). It answers
/// `GET {base}/scopes/{scope}/items/{kind}/{number}` with the item, `403` or `404`. GET only, no redirects, short timeouts.
pub struct HttpSimulator {
    base: String,
    agent: ureq::Agent,
}

impl HttpSimulator {
    /// `None` unless `base` is a loopback http(s) URL.
    pub fn new(base: &str) -> Option<Self> {
        if !is_loopback(base) {
            return None;
        }
        let agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .max_redirects(0)
            .timeout_global(Some(std::time::Duration::from_secs(5)))
            .build()
            .new_agent();
        Some(Self { base: base.trim_end_matches('/').to_string(), agent })
    }
}

impl ReviewProvider for HttpSimulator {
    fn fetch(&self, scope: &str, kind: &str, number: i64) -> Fetch {
        let url = format!("{}/scopes/{scope}/items/{kind}/{number}", self.base);
        let res = match self.agent.get(&url).call() {
            Ok(r) => r,
            Err(e) => return Fetch::Unavailable(format!("The provider did not answer: {e}")),
        };
        match res.status().as_u16() {
            200 => match res.into_body().with_config().limit(256 * 1024).read_json::<Value>() {
                Ok(v) => parse_item(&v).map(Fetch::Item).unwrap_or_else(Fetch::Unavailable),
                Err(e) => Fetch::Unavailable(format!("The provider sent something unreadable: {e}")),
            },
            401 | 403 => Fetch::Forbidden,
            404 => Fetch::NotFound,
            s => Fetch::Unavailable(format!("The provider answered {s}.")),
        }
    }
}

// ---------------------------------------------------------------- views

/// What people see: `current` (the last check succeeded), `stale` (the last check failed; the last successful update is
/// shown), `no_access` or `disconnected`.
pub fn state_of(src: &ReviewSource, link: &ReviewLink) -> &'static str {
    match src.status.as_str() {
        "disconnected" => "disconnected",
        "no_access" => "no_access",
        _ if link.check_error.is_some() => "stale",
        _ => "current",
    }
}

fn source_json(s: &ReviewSource) -> Value {
    json!({"id": s.id, "projectId": s.project_id, "provider": s.provider, "scope": s.scope, "status": s.status,
           "createdAt": s.created_at, "updatedAt": s.updated_at})
}

pub fn link_json(src: &ReviewSource, l: &ReviewLink) -> Value {
    let m = &l.mirror;
    json!({
        "id": l.id, "taskId": l.task_id, "projectId": l.project_id,
        "source": {"id": src.id, "provider": src.provider, "scope": src.scope, "status": src.status},
        "item": {"kind": m.kind, "number": m.number, "title": m.title, "url": m.url, "state": m.state, "author": m.author,
                 "updatedAt": m.updated_at},
        "state": state_of(src, l),
        "lastSyncedAt": l.synced_at,
        "lastCheckAt": l.checked_at,
        "lastError": l.check_error,
        "mirrored": MIRRORED,
        "miniOwned": MINI_OWNED,
    })
}

/// The `externalReview` summary of an inbox row about `task`, when the task holds a linked review.
pub fn summary_for_task(tx: &mut dyn Tx, task: &str) -> MiniResult<Option<Value>> {
    let Some(l) = tx.review_link_by_task(task)? else { return Ok(None) };
    let Some(src) = tx.review_source(&l.source_id)? else { return Ok(None) };
    Ok(Some(link_json(&src, &l)))
}

/// Minimal, read-only mirror for a task reviewer. The caller has already checked task access.
pub fn completion_reference(tx: &mut dyn Tx, user: &User, project: Option<&str>, task: &str) -> MiniResult<Option<Value>> {
    let Some(project) = project else { return Ok(None) };
    let Some(link) = tx.review_link_by_task(task)?.filter(|link| link.project_id == project) else { return Ok(None) };
    let Some(source) = tx.review_source(&link.source_id)?.filter(|source| source.project_id == project) else { return Ok(None) };
    let availability = state_of(&source, &link);
    let item = &link.mirror;
    let mut reference = json!({"availability": availability});
    if availability == "current" {
        reference["item"] = json!({
            "provider": source.provider, "kind": item.kind, "number": item.number, "title": item.title,
            "state": item.state, "updatedAt": item.updated_at,
        });
    }
    // A check that changed only the sync timestamp does not change what was shown to the reviewer.
    let revision = super::hash_token(&json!(["task-completion-reference-v1", user.id, task, link.id, link.version, reference]).to_string());
    reference["revision"] = json!(revision);
    Ok(Some(reference))
}

// ---------------------------------------------------------------- helpers

fn typed(code: ErrorCode, tag: &str, message: &str) -> MiniError {
    MiniError::new(code, message).with_detail(json!({"code": tag}))
}

fn must_project(tx: &mut dyn Tx, id: &str) -> MiniResult<crate::model::Project> {
    tx.project_by_id(id)?.ok_or_else(|| MiniError::not_found("Project not found."))
}

fn must_source(tx: &mut dyn Tx, id: &str) -> MiniResult<ReviewSource> {
    tx.review_source(id)?.ok_or_else(|| MiniError::not_found("Review source not found."))
}

fn must_link(tx: &mut dyn Tx, id: &str) -> MiniResult<(ReviewLink, ReviewSource)> {
    let l = tx.review_link(id)?.ok_or_else(|| MiniError::not_found("Linked review not found."))?;
    let s = must_source(tx, &l.source_id)?;
    Ok((l, s))
}

fn clean_scope(v: &str) -> MiniResult<String> {
    let t = v.trim();
    if t.is_empty() || t.len() > 120 || !t.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/')) || t.contains("..") {
        return Err(MiniError::invalid("scope is the provider's repository or project, like acme/widgets (letters, digits, - _ . /)."));
    }
    Ok(t.to_string())
}

fn item_ref(kind: &str, number: i64) -> String {
    format!("{kind}:{number}")
}

/// A live `task.*` event on the project's board (the inbox and the board refresh on `tasks`). Carries no provider payload.
fn announce(tx: &mut dyn Tx, user: Option<&User>, l: &ReviewLink, src: &ReviewSource, what: &str) -> MiniResult<()> {
    let ws = tx.project_by_id(&l.project_id)?.map(|p| p.workspace_id);
    let detail = json!({"workspaceId": ws, "projectId": l.project_id, "linkId": l.id, "sourceId": src.id, "change": what,
                        "state": state_of(src, l)});
    audit(tx, Some(&l.org_id), user, "task.review_link", "task", &l.task_id, detail)
}

/// The same, for every link of a source (its status changed).
fn announce_source(tx: &mut dyn Tx, user: Option<&User>, src: &ReviewSource, what: &str) -> MiniResult<()> {
    for l in tx.review_links(&src.project_id)?.into_iter().filter(|l| l.source_id == src.id) {
        announce(tx, user, &l, src, what)?;
    }
    Ok(())
}

/// A commit that wrote what it learned and still has to answer with an error (the route returns `Err` after the write
/// commits, so a lost permission is kept even though the request failed).
pub enum Committed {
    Ok(Value),
    Failed(MiniError),
}

impl Committed {
    pub fn into_result(self) -> MiniResult<Value> {
        match self {
            Committed::Ok(v) => Ok(v),
            Committed::Failed(e) => Err(e),
        }
    }
}

// ---------------------------------------------------------------- sources

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SourceIn {
    #[serde(default)]
    pub provider: Option<String>,
    pub scope: String,
}

/// `POST /projects/{p}/review-sources`: project managers only. The secret is in the answer only when it was just made.
pub fn connect_source(tx: &mut dyn Tx, user: &User, project: &str, input: SourceIn, now: i64) -> MiniResult<Value> {
    let p = must_project(tx, project)?;
    perm::require(tx, user, Perm::ManageProject, &Target::Project(p.id.clone()))?;
    let provider = input.provider.as_deref().unwrap_or(PROVIDER).trim().to_string();
    if provider != PROVIDER {
        return Err(MiniError::invalid("The only provider is the local simulator ('simulator'): no live service is connected."));
    }
    let scope = clean_scope(&input.scope)?;
    if let Some(s) = tx.review_source_by_scope(&p.id, &provider, &scope)? {
        if s.status == "active" {
            return Ok(json!({"source": source_json(&s), "created": false}));
        }
        // Reconnect: the same row (its links and their reviews stay), a new secret.
        let secret = crate::service::random_token();
        tx.review_source_set(&s.id, "active", Some(&secret), now)?;
        let s = must_source(tx, &s.id)?;
        audit(tx, Some(&p.org_id), Some(user), "review_source.connect", "review_source", &s.id, json!({"projectId": p.id, "scope": scope, "reconnected": true}))?;
        announce_source(tx, Some(user), &s, "reconnected")?;
        return Ok(json!({"source": source_json(&s), "secret": secret, "created": false}));
    }
    let s = ReviewSource {
        id: new_id("rsrc"),
        org_id: p.org_id.clone(),
        project_id: p.id.clone(),
        provider,
        scope: scope.clone(),
        secret: crate::service::random_token(),
        status: "active".into(),
        created_by: user.id.clone(),
        created_at: now,
        updated_at: now,
    };
    tx.review_source_insert(&s)?;
    audit(tx, Some(&p.org_id), Some(user), "review_source.connect", "review_source", &s.id, json!({"projectId": p.id, "scope": scope}))?;
    Ok(json!({"source": source_json(&s), "secret": s.secret, "created": true}))
}

/// `DELETE /review-sources/{id}`: the reviews and their last mirror stay; later deliveries are refused.
pub fn disconnect_source(tx: &mut dyn Tx, user: &User, id: &str, now: i64) -> MiniResult<Value> {
    let s = must_source(tx, id)?;
    perm::require(tx, user, Perm::ManageProject, &Target::Project(s.project_id.clone()))?;
    if s.status != "disconnected" {
        tx.review_source_set(&s.id, "disconnected", None, now)?;
        audit(tx, Some(&s.org_id), Some(user), "review_source.disconnect", "review_source", &s.id, json!({"projectId": s.project_id}))?;
    }
    let s = must_source(tx, id)?;
    announce_source(tx, Some(user), &s, "disconnected")?;
    Ok(json!({"source": source_json(&s)}))
}

/// `GET /projects/{p}/review-links`: the project's sources (never their secrets) and linked reviews, each with whether the
/// caller may unlink it (`canUnlink`, the rule of [`unlink`]).
pub fn list(tx: &mut dyn Tx, user: &User, project: &str) -> MiniResult<Value> {
    let p = must_project(tx, project)?;
    perm::require(tx, user, Perm::ReadTasks, &Target::Project(p.id.clone()))?;
    let sources = tx.review_sources(&p.id)?;
    let links = tx.review_links(&p.id)?;
    let target = Target::Project(p.id.clone());
    let (manager, writer) = (perm::can(tx, user, Perm::ManageProject, &target)?, perm::can(tx, user, Perm::WriteTasks, &target)?);
    let out: Vec<Value> = links
        .iter()
        .filter_map(|l| {
            sources.iter().find(|s| s.id == l.source_id).map(|s| {
                let mut v = link_json(s, l);
                v["canUnlink"] = json!(manager || (writer && l.created_by == user.id));
                v
            })
        })
        .collect();
    Ok(json!({"sources": sources.iter().map(source_json).collect::<Vec<_>>(), "links": out}))
}

// ---------------------------------------------------------------- link

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LinkIn {
    pub source_id: String,
    #[serde(default)]
    pub kind: Option<String>,
    pub number: i64,
    /// The teammate who reviews it (a user id). Required: the review reaches them through their inbox.
    #[serde(default)]
    pub reviewer: Option<String>,
}

/// What a route does next.
pub enum Prepared {
    /// Nothing to fetch: the answer.
    Done(Value),
    /// Read `(scope, kind, number)` from the provider, then commit.
    Fetch { scope: String, kind: String, number: i64 },
}

fn link_kind(input: &LinkIn) -> MiniResult<String> {
    let kind = input.kind.clone().unwrap_or_else(|| "pull_request".into());
    if !KINDS.contains(&kind.as_str()) {
        return Err(MiniError::invalid("kind is pull_request or issue."));
    }
    if input.number <= 0 {
        return Err(MiniError::invalid("number is the item's positive number."));
    }
    Ok(kind)
}

fn link_source(tx: &mut dyn Tx, user: &User, project: &str, input: &LinkIn) -> MiniResult<ReviewSource> {
    let p = must_project(tx, project)?;
    perm::require(tx, user, Perm::WriteTasks, &Target::Project(p.id.clone()))?;
    let s = must_source(tx, &input.source_id)?;
    if s.project_id != p.id {
        return Err(MiniError::not_found("Review source not found."));
    }
    Ok(s)
}

fn source_usable(s: &ReviewSource) -> MiniResult<()> {
    match s.status.as_str() {
        "disconnected" => Err(typed(ErrorCode::Conflict, "source_disconnected", "This source is disconnected. A project manager can reconnect it.")),
        "no_access" => Err(typed(ErrorCode::Forbidden, "source_no_access", "The provider withdrew Mini's access to this source.")),
        _ => Ok(()),
    }
}

/// `POST /projects/{p}/review-links`, before the fetch.
pub fn link_prepare(tx: &mut dyn Tx, user: &User, project: &str, input: &LinkIn) -> MiniResult<Prepared> {
    let kind = link_kind(input)?;
    if input.reviewer.as_deref().map(str::trim).unwrap_or_default().is_empty() {
        return Err(MiniError::invalid("Name the teammate who reviews it (reviewer, a user id)."));
    }
    let s = link_source(tx, user, project, input)?;
    if let Some(l) = tx.review_link_by_item(&s.id, &item_ref(&kind, input.number))? {
        return Ok(Prepared::Done(json!({"link": link_json(&s, &l), "created": false})));
    }
    source_usable(&s)?;
    Ok(Prepared::Fetch { scope: s.scope, kind, number: input.number })
}

/// `POST /projects/{p}/review-links`, after the fetch: one task and one link, or the existing link.
pub fn link_commit(tx: &mut dyn Tx, user: &User, project: &str, input: &LinkIn, fetched: Fetch, now: i64) -> MiniResult<Committed> {
    let kind = link_kind(input)?;
    let s = link_source(tx, user, project, input)?;
    let iref = item_ref(&kind, input.number);
    if let Some(l) = tx.review_link_by_item(&s.id, &iref)? {
        return Ok(Committed::Ok(json!({"link": link_json(&s, &l), "created": false})));
    }
    source_usable(&s)?;
    let m = match fetched {
        Fetch::Item(m) if m.kind == kind && m.number == input.number => m,
        Fetch::Item(_) | Fetch::NotFound => return Err(MiniError::not_found(format!("The provider has no {kind} #{} in {}.", input.number, s.scope))),
        Fetch::Forbidden => {
            tx.review_source_set(&s.id, "no_access", None, now)?;
            let s2 = must_source(tx, &s.id)?;
            announce_source(tx, Some(user), &s2, "no_access")?;
            return Ok(Committed::Failed(typed(ErrorCode::Forbidden, "source_no_access", "The provider withdrew Mini's access to this source.")));
        }
        Fetch::Unavailable(why) => {
            return Err(MiniError::new(ErrorCode::UpstreamError, format!("Could not read the item, so no review was created. {why}"))
                .with_detail(json!({"code": "provider_unavailable"})))
        }
    };
    let reviewer = input.reviewer.clone().unwrap_or_default();
    let assignee = Address::user(reviewer.trim()).ok_or_else(|| MiniError::invalid("reviewer is the user id of the teammate who reviews it."))?;
    let what = if m.kind == "issue" { "issue" } else { "pull request" };
    let title: String = format!("Review {what} #{}: {}", m.number, m.title).chars().take(tasks::MAX_TITLE).collect();
    let make = |column: Option<&str>| TaskIn {
        title: title.clone(),
        notes: Some(format!("Linked {what} from {} ({}). Its title, state and author are mirrored and read-only here; this task is Mini's.", s.scope, m.url)),
        column: column.map(String::from),
        assignee: Some(AssigneeIn::Address(assignee.clone())),
        ..Default::default()
    };
    let created = match tasks::create_task(tx, user, &ScopeRef::Project(s.project_id.clone()), make(Some("review"))) {
        Err(e) if e.code == ErrorCode::InvalidInput && e.message.contains("no column 'review'") => {
            tasks::create_task(tx, user, &ScopeRef::Project(s.project_id.clone()), make(None))?
        }
        r => r?,
    };
    let task_id = created["task"]["id"].as_str().ok_or_else(|| MiniError::internal("created task without id"))?.to_string();
    let l = ReviewLink {
        id: new_id("rlnk"),
        org_id: s.org_id.clone(),
        project_id: s.project_id.clone(),
        source_id: s.id.clone(),
        item_ref: iref,
        task_id,
        version: m.updated_at,
        mirror: m,
        synced_at: now,
        checked_at: None,
        check_error: None,
        created_by: user.id.clone(),
        created_at: now,
    };
    tx.review_link_insert(&l)?;
    announce(tx, Some(user), &l, &s, "linked")?;
    Ok(Committed::Ok(json!({"link": link_json(&s, &l), "task": created["task"], "created": true})))
}

// ---------------------------------------------------------------- refresh

fn readable_link(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<(ReviewLink, ReviewSource)> {
    let (l, s) = must_link(tx, id)?;
    if !perm::can(tx, user, Perm::ReadTasks, &Target::Project(l.project_id.clone()))? {
        return Err(MiniError::not_found("Linked review not found."));
    }
    Ok((l, s))
}

/// `POST /review-links/{id}/refresh`, before the fetch. A disconnected source is never read.
pub fn refresh_prepare(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Prepared> {
    let (l, s) = readable_link(tx, user, id)?;
    if s.status == "disconnected" {
        return Ok(Prepared::Done(json!({"link": link_json(&s, &l)})));
    }
    Ok(Prepared::Fetch { scope: s.scope, kind: l.mirror.kind, number: l.mirror.number })
}

/// `POST /review-links/{id}/refresh`, after the fetch. Never touches the task.
pub fn refresh_commit(tx: &mut dyn Tx, user: &User, id: &str, fetched: Fetch, now: i64) -> MiniResult<Value> {
    let (l, s) = readable_link(tx, user, id)?;
    if s.status == "disconnected" {
        return Ok(json!({"link": link_json(&s, &l)}));
    }
    let change = match fetched {
        Fetch::Item(m) if m.kind == l.mirror.kind && m.number == l.mirror.number => {
            if s.status == "no_access" {
                // A successful read shows access is back.
                tx.review_source_set(&s.id, "active", None, now)?;
            }
            if tx.review_link_apply(&l.id, &m, now)? {
                "updated"
            } else {
                tx.review_link_touch(&l.id, now)?;
                "checked"
            }
        }
        Fetch::Item(_) | Fetch::NotFound => {
            tx.review_link_failed(&l.id, now, "The provider no longer has this item.")?;
            "failed"
        }
        Fetch::Forbidden => {
            tx.review_source_set(&s.id, "no_access", None, now)?;
            tx.review_link_failed(&l.id, now, "The provider refused access.")?;
            "no_access"
        }
        Fetch::Unavailable(why) => {
            tx.review_link_failed(&l.id, now, &why.chars().take(300).collect::<String>())?;
            "failed"
        }
    };
    let (l2, s2) = must_link(tx, id)?;
    if l2 != l || s2 != s {
        if change == "no_access" {
            announce_source(tx, Some(user), &s2, change)?;
        } else {
            announce(tx, Some(user), &l2, &s2, change)?;
        }
    }
    Ok(json!({"link": link_json(&s2, &l2), "change": change}))
}

// ---------------------------------------------------------------- unlink

/// Who may unlink: a project manager, or the person who made the link while they can still add tasks to the project.
fn may_unlink(tx: &mut dyn Tx, user: &User, l: &ReviewLink) -> MiniResult<bool> {
    let target = Target::Project(l.project_id.clone());
    if perm::can(tx, user, Perm::ManageProject, &target)? {
        return Ok(true);
    }
    Ok(l.created_by == user.id && perm::can(tx, user, Perm::WriteTasks, &target)?)
}

/// `DELETE /review-links/{id}`: removes the link and its mirror. The review task stays as an ordinary task (its title,
/// notes, assignee, column and comments are Mini's and unchanged), so no work is lost. Later deliveries for the item are
/// `ignored`; linking the item again makes a new review. Never reads the provider.
pub fn unlink(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Value> {
    let (l, s) = readable_link(tx, user, id)?;
    if !may_unlink(tx, user, &l)? {
        return Err(MiniError::forbidden("Only a project manager or the person who linked this item can unlink it."));
    }
    tx.review_link_delete(&l.id)?;
    let ws = tx.project_by_id(&l.project_id)?.map(|p| p.workspace_id);
    let detail = json!({"workspaceId": ws, "projectId": l.project_id, "linkId": l.id, "sourceId": s.id, "change": "unlinked"});
    audit(tx, Some(&l.org_id), Some(user), "task.review_unlink", "task", &l.task_id, detail)?;
    Ok(json!({"unlinked": {"id": l.id, "taskId": l.task_id, "projectId": l.project_id}}))
}

// ---------------------------------------------------------------- deliveries

/// What a delivery did. `Gone` and `Unauthenticated` become `410` and `401` at the route.
#[derive(Debug, PartialEq, Eq)]
pub enum Delivered {
    Outcome(&'static str),
    Gone,
}

fn unsigned() -> MiniError {
    MiniError::new(ErrorCode::Unauthenticated, "Unknown source or bad signature.")
}

/// `POST /portal/v1/review-hooks/{sourceId}`. Order: find the source, check the signature over the raw body, refuse a
/// disconnected source, record the delivery id (a second copy stops here), then apply.
pub fn deliver(tx: &mut dyn Tx, source_id: &str, signature: Option<&str>, delivery: Option<&str>, body: &[u8], now: i64) -> MiniResult<Delivered> {
    let Some(s) = tx.review_source(source_id)? else { return Err(unsigned()) };
    let want = format!("sha256={}", hmac_sha256(s.secret.as_bytes(), body));
    let given = signature.unwrap_or_default().trim();
    if !crate::setup_code::ct_eq(want.as_bytes(), given.as_bytes()) {
        return Err(unsigned());
    }
    if s.status == "disconnected" {
        return Ok(Delivered::Gone);
    }
    let delivery = delivery.map(str::trim).filter(|d| !d.is_empty() && d.len() <= 200 && !d.chars().any(char::is_control));
    let Some(delivery) = delivery else { return Err(MiniError::invalid("X-Mini-Delivery is the delivery's id (1–200 characters).")) };
    let v: Value = serde_json::from_slice(body).map_err(|_| MiniError::invalid("The delivery is not JSON."))?;
    if !tx.review_delivery_record(&s.id, delivery, "received", now)? {
        return Ok(Delivered::Outcome("duplicate"));
    }
    let outcome = match v["event"].as_str().unwrap_or_default() {
        "access.revoked" => {
            if s.status != "no_access" {
                tx.review_source_set(&s.id, "no_access", None, now)?;
                let s2 = must_source(tx, &s.id)?;
                announce_source(tx, None, &s2, "no_access")?;
            }
            "no_access"
        }
        "item.updated" if s.status == "no_access" => "no_access",
        "item.updated" => {
            let m = parse_item(&v["item"]).map_err(MiniError::invalid)?;
            match tx.review_link_by_item(&s.id, &item_ref(&m.kind, m.number))? {
                None => "ignored",
                Some(l) if tx.review_link_apply(&l.id, &m, now)? => {
                    let l = tx.review_link(&l.id)?.unwrap_or(l);
                    announce(tx, None, &l, &s, "updated")?;
                    "applied"
                }
                Some(_) => "older",
            }
        }
        _ => "ignored",
    };
    tx.review_delivery_outcome(&s.id, delivery, outcome)?;
    Ok(Delivered::Outcome(outcome))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_keeps_only_the_mirrored_fields() {
        let m = parse_item(&json!({"kind": "pull_request", "number": 7, "title": " Fix it ", "url": "https://sim.local/acme/widgets/pull/7",
            "state": "open", "author": "dee", "updatedAt": 5, "body": "secret plan", "comments": [{"body": "private"}],
            "attachments": [{"name": "keys.txt"}]}))
        .unwrap();
        assert_eq!(m, ReviewMirror { kind: "pull_request".into(), number: 7, title: "Fix it".into(), url: "https://sim.local/acme/widgets/pull/7".into(),
            state: "open".into(), author: "dee".into(), updated_at: 5 });
    }

    #[test]
    fn parse_refuses_unsafe_urls_and_kinds() {
        let base = json!({"kind": "issue", "number": 1, "title": "t", "url": "javascript:alert(1)", "state": "open", "updatedAt": 1});
        assert!(parse_item(&base).is_err());
        let mut v = base.clone();
        v["url"] = json!("https://ok.test/1");
        v["kind"] = json!("commit");
        assert!(parse_item(&v).is_err());
    }

    #[test]
    fn only_loopback_simulators() {
        assert!(is_loopback("http://127.0.0.1:9000"));
        assert!(is_loopback("http://localhost:9000/sim"));
        assert!(!is_loopback("https://api.github.com"));
        assert!(!is_loopback("file:///etc/passwd"));
        assert!(HttpSimulator::new("https://example.com").is_none());
    }
}
