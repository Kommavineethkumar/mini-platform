//! Native notification delivery (lane P3d; docs/design/app-kinds.md § 7.4, § 7.5, § 9.1a; CONTRACT § 3.11 "Native
//! notifications"; DECISIONS D27).
//!
//! Until now a toast, an activity or a request only showed inside Mini's own window, so with no window (background Mini) or
//! with Mini unfocused nothing reached the person. This module is the host's **delivery channel**: it watches the host
//! events, decides whether the person should be told *now*, builds the text the privacy levels allow, and hands a
//! [`Notification`] to whoever draws native notifications (the desktop app; `mini serve` has no sink and delivers nothing).
//! The drawing itself, the operating system's permission, Do Not Disturb detection and click handling live in
//! `mini-desktop` (`notifications/`); the host never talks to the OS.
//!
//! **Two halves.** [`Engine`] is pure: `decide(candidate, prefs, env)` with an explicit clock, so every rule below has a unit
//! test. [`Delivery`] is the runtime around it: it turns events into candidates, waits a moment (so a thing the person is about
//! to see is not announced), re-checks that it still matters, asks the engine and sends the result to the sink.
//!
//! What is delivered (a candidate), and only when the person turned notifications on (`notifications.enabled`, default off on a
//! desktop, on for a headless host's remote readers):
//!
//! | Source | When | Priority |
//! | --- | --- | --- |
//! | approval | a request is created and still pending | high |
//! | toast | `notify/toast` with `deliver: true` | normal |
//! | activity | `notify/activity` start or update at `high` or `urgent` (not `recording` or `media`: the person started those) and `notify/island` state `needs` | as declared |
//! | task finished | an activity or `@island` that ran 30 s or more ends | normal |
//! | backups failing | automatic backups failed twice in a row, once until one works | normal |
//!
//! What stops one, in this order: notifications off; the app muted (a third-party app is muted until the person allows it;
//! approvals and first-party apps are on); any Mini window focused, or focused in the last 4 s; Do Not Disturb (Mini's own,
//! mirrored when `notifications.dndMirror` is on, and the operating system's where the desktop can read it) for everything but
//! `urgent`; the same thing already announced; rate limits (6 an hour per app, 20 an hour in all, 40 for `urgent`).
//!
//! **Content** follows the presentation levels (`mini_contract::redaction::Level`): `Glance` by default (the app's name and
//! a neutral line such as "1 approval waiting"), `Full` only when the person turned *Show details* on (globally or for the
//! app) and the organisation allows it (`notifications.details`, default `allow`), and `Hidden` ("Mini", "Something needs you")
//! while Mini is locked or the Presenting switch is on. Details are the request summary, the toast text or the activity title,
//! cut to 120 characters; never `expanded` text, rows, final text, chat, terminal text or anything from the vault.
//!
//! **Coalescing.** Things of one kind from one app within ten minutes replace one notification ("3 approvals waiting"), at most
//! once every 10 s; the 4th identical one is a change of text, not a new banner.
//!
//! **Clicks.** The sink calls [`Delivery::clicked`] with the notification id; the host opens Mini at the right place by emitting
//! the ordinary `view.open` event (Requests, the app's view, Settings) and asks the desktop to show a window.
//!
//! HTTP: `GET /api/v1/notifications` (what Settings shows), `POST /api/v1/notifications/test` (a test notification that ignores
//! focus, shell only). The settings are core settings (`PUT /api/v1/settings`): `notifications.enabled`, `notifications.details`,
//! `notifications.dndMirror`, `notifications.apps` (`{appId: {enabled?, details?}}`).

use crate::auth::Caller;
use crate::background::Background;
use crate::error::{err, ApiResult};
use crate::policy;
use crate::state::{HostState, S};
use axum::extract::{Extension, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_contract::redaction::Level;
use mini_contract::{now_ms, ErrorCode, Event, RequestStatus};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use tokio::sync::{broadcast, watch};

// ---------------------------------------------------------------- settings and constants

pub const ENABLED_SETTING: &str = "notifications.enabled";
pub const DETAILS_SETTING: &str = "notifications.details";
pub const DND_MIRROR_SETTING: &str = "notifications.dndMirror";
pub const APPS_SETTING: &str = "notifications.apps";
/// Org policy key (area `notifications`): `allow` (default) or `never` (a boolean `false` also means never).
pub const POLICY_KEY: &str = "notifications.details";
/// Lane P3b's Mini Do Not Disturb. Not final: read these when the lane lands and change the two names here only.
/// `dnd.enabled` (bool) and `dnd.until` (unix ms, optional end). Either one on means Do Not Disturb.
pub const MINI_DND_ENABLED: &str = "dnd.enabled";
pub const MINI_DND_UNTIL: &str = "dnd.until";
/// The apps whose notices still come through Mini's own Do Not Disturb, by the person's choice: a list of app ids.
pub const MINI_DND_THROUGH: &str = "dnd.through";
/// The Presenting switch (screen sharing), a core setting the shell owns.
pub const PRESENTING_SETTING: &str = "privacy.presenting";
/// The event a host emits for each notification its delivery decided to show (see [`Delivery::show`]).
pub const SHOWN_EVENT: &str = "notification.shown";

/// A focused window in the last few seconds still counts as "looking".
pub const FOCUS_GRACE_MS: i64 = 4_000;
/// How long the runtime waits before announcing, so something the person is about to see is not.
pub const SETTLE_MS: i64 = 1_500;
/// Things of one kind from one app inside this window replace one notification.
pub const COALESCE_WINDOW_MS: i64 = 10 * 60_000;
/// A notification is replaced at most this often.
pub const MIN_UPDATE_GAP_MS: i64 = 10_000;
/// New banners an app may raise per hour, all apps per hour, and all apps per hour when the thing is `urgent`.
pub const PER_APP_PER_HOUR: usize = 6;
pub const GLOBAL_PER_HOUR: usize = 20;
pub const GLOBAL_URGENT_PER_HOUR: usize = 40;
const HOUR_MS: i64 = 3_600_000;
/// An activity that ran this long is a "long task": its end is worth a notification.
pub const LONG_TASK_MS: i64 = 30_000;
/// Text cut-offs.
pub const DETAIL_MAX: usize = 120;
pub const TITLE_MAX: usize = 48;
const SEEN_MAX: usize = 512;
const ROUTES_MAX: usize = 64;

// ---------------------------------------------------------------- model

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Source {
    Approval,
    Toast,
    /// A live activity (or `notify/island` `needs`) that needs the person.
    Activity,
    /// A long activity ended.
    TaskDone,
    /// "Send a test notification" in Settings: ignores focus, limits and DND.
    Test,
    /// A newer Mini was found (`app_update.rs`).
    Update,
    /// Automatic backups keep failing (`autobackup.rs`).
    Backup,
    /// Part of what Mini saved is damaged on the disk (`damage.rs`).
    Damage,
}

impl Source {
    fn group(self) -> &'static str {
        match self {
            Source::Approval => "approval",
            Source::Toast => "toast",
            Source::Activity => "activity",
            Source::TaskDone => "done",
            Source::Test => "test",
            Source::Update => "update",
            Source::Backup => "backup",
            Source::Damage => "damage",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Priority {
    Low,
    Normal,
    High,
    Urgent,
}

impl Priority {
    pub fn parse(s: Option<&str>) -> Priority {
        match s {
            Some("low") => Priority::Low,
            Some("high") => Priority::High,
            Some("urgent") => Priority::Urgent,
            _ => Priority::Normal,
        }
    }
}

/// Where a click goes. Becomes the ordinary `view.open` event.
#[derive(Debug, Clone, PartialEq)]
pub enum Route {
    /// The Requests page (approvals).
    Requests,
    /// An app's view (`view_id` absent: its first view), with the params a toast named.
    App { app_id: String, view_id: Option<String>, params: Option<Value> },
    /// Settings > Notifications (the test notification).
    Settings,
}

impl Route {
    /// The `view.open` payload (CONTRACT § 7): core pages use `appId: "core"`.
    pub fn view_open(&self) -> Value {
        match self {
            Route::Requests => json!({ "appId": "core", "viewId": "requests" }),
            Route::Settings => json!({ "appId": "core", "viewId": "settings", "params": { "section": "notifications" } }),
            Route::App { app_id, view_id, params } => {
                let mut v = json!({ "appId": app_id });
                if let Some(id) = view_id {
                    v["viewId"] = json!(id);
                }
                if let Some(p) = params {
                    v["params"] = p.clone();
                }
                v
            }
        }
    }
}

/// Something that may deserve a native notification.
#[derive(Debug, Clone, PartialEq)]
pub struct Candidate {
    pub source: Source,
    pub app_id: Option<String>,
    pub app_name: Option<String>,
    pub priority: Priority,
    /// Identifies the thing, so it is announced once (`req:<id>`, `act:<app>/<id>`).
    pub key: String,
    /// The text `Full` may show (request summary, toast text, activity title). Never shown at `Glance`.
    pub detail: Option<String>,
    /// For approvals: how many are pending now (the store knows; the engine would only count calls).
    pub absolute_count: Option<usize>,
    pub route: Route,
}

/// What the desktop knows about the windows, the person and the computer, at one instant.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Env {
    pub now: i64,
    /// Mini windows that exist (visible). 0 in background Mini.
    pub windows: usize,
    /// One of them has the keyboard focus.
    pub focused: bool,
    /// When a window last had focus (unix ms), 0 if never.
    pub last_focused_at: i64,
    /// Mini is locked (idle lock or the keyring is closed).
    pub locked: bool,
    /// The Presenting switch.
    pub presenting: bool,
    /// Mini's own Do Not Disturb (lane P3b).
    pub mini_dnd: bool,
    /// The operating system's Do Not Disturb: `None` when it cannot be read.
    pub os_dnd: Option<bool>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AppPref {
    pub enabled: Option<bool>,
    pub details: Option<bool>,
}

/// What is in force: the person's choices, minus what the organisation forbids.
#[derive(Debug, Clone, PartialEq)]
pub struct Prefs {
    pub enabled: bool,
    pub details: bool,
    pub dnd_mirror: bool,
    /// `notifications.details` allows details at all.
    pub org_details: bool,
    pub apps: HashMap<String, AppPref>,
    /// Apps that come through Mini's own Do Not Disturb ([`MINI_DND_THROUGH`]); the operating system's still holds them.
    pub through: HashSet<String>,
    /// Installed apps whose id is in Mini's namespace (`dev.mini.*`) but whose install did not come from Mini (a developer-mode link):
    /// the `dev.mini.` prefix alone does not make them first party (apps::is_first_party decides from the recorded source).
    pub not_first_party: HashSet<String>,
}

impl Default for Prefs {
    fn default() -> Self {
        Prefs { enabled: false, details: false, dnd_mirror: true, org_details: true, apps: HashMap::new(), through: HashSet::new(), not_first_party: HashSet::new() }
    }
}

fn first_party(app: &str) -> bool {
    app.starts_with("dev.mini.")
}

impl Prefs {
    /// Is this app allowed to raise notifications? An explicit choice wins. Otherwise approvals and first-party apps are on and any
    /// other app is off until the person turns it on in Settings > Notifications.
    pub fn app_enabled(&self, app: Option<&str>, source: Source) -> bool {
        let Some(app) = app else { return true };
        if let Some(v) = self.apps.get(app).and_then(|p| p.enabled) {
            return v;
        }
        source == Source::Approval || (first_party(app) && !self.not_first_party.contains(app))
    }
    /// May this app's notifications carry details?
    pub fn details_for(&self, app: Option<&str>) -> bool {
        if !self.org_details {
            return false;
        }
        app.and_then(|a| self.apps.get(a)).and_then(|p| p.details).unwrap_or(self.details)
    }
    /// The content level for this app, before the audience (locked, presenting) lowers it.
    pub fn level(&self, app: Option<&str>, env: &Env) -> Level {
        if env.locked || env.presenting {
            Level::Hidden
        } else if self.details_for(app) {
            Level::Full
        } else {
            Level::Glance
        }
    }
    pub fn apps_from_json(v: Option<&Value>) -> HashMap<String, AppPref> {
        let mut out = HashMap::new();
        if let Some(m) = v.and_then(Value::as_object) {
            for (k, p) in m.iter().take(500) {
                out.insert(k.clone(), AppPref { enabled: p.get("enabled").and_then(Value::as_bool), details: p.get("details").and_then(Value::as_bool) });
            }
        }
        out
    }
}

/// What the sink draws.
#[derive(Debug, Clone, PartialEq)]
pub struct Notification {
    /// Ours (`n1`, `n2`, …); the sink hands it back on a click.
    pub id: String,
    pub title: String,
    pub body: String,
    /// The same id as an earlier one: update that banner in place instead of raising another.
    pub replaces: bool,
    pub urgent: bool,
    pub level: Level,
    /// Items behind this banner (1 unless coalesced).
    pub count: usize,
    /// For the sink's own grouping (`approval`, `toast:<app>`).
    pub group: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Skip {
    Off,
    AppMuted,
    Focused,
    Dnd,
    Duplicate,
    RateLimited,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Decision {
    Deliver(Notification),
    /// Folded into a live notification that was updated too recently; [`Engine::flush`] delivers the update.
    Hold,
    Skip(Skip),
}

// ---------------------------------------------------------------- text

pub(crate) fn clean(s: &str, max: usize) -> String {
    let flat: String = s.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    let flat = flat.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= max {
        return flat;
    }
    let mut cut: String = flat.chars().take(max.saturating_sub(1)).collect();
    cut.truncate(cut.trim_end().len());
    cut.push('…');
    cut
}

fn plural(n: usize, one: &str, many: &str) -> String {
    if n == 1 {
        format!("1 {one}")
    } else {
        format!("{n} {many}")
    }
}

/// The title and body of a banner at [`Level::Hidden`]: they name nothing.
pub const HIDDEN_TITLE: &str = "Mini";
pub const HIDDEN_BODY: &str = "Something needs you";

/// Do Not Disturb as the person has it: Mini's own when they mirror it, or the operating system's.
fn dnd(p: &Prefs, env: &Env) -> bool {
    (p.dnd_mirror && env.mini_dnd) || env.os_dnd == Some(true)
}

/// This computer's say over a notification another Mini (one of its environments) already decided to show: `None`
/// when it is not shown here (notifications are off, or Do Not Disturb is on and it is not urgent), else the most it
/// may say: [`Level::Hidden`] while Mini is locked or presenting, else [`Level::Full`] (the server chose its detail).
/// The same rules as a local notification's, less the ones about the server's apps and history. Pure.
pub fn remote_level(p: &Prefs, env: &Env, urgent: bool) -> Option<Level> {
    if !p.enabled || (dnd(p, env) && !urgent) {
        return None;
    }
    Some(if env.locked || env.presenting { Level::Hidden } else { Level::Full })
}

/// The title and body for a candidate at a level. `Hidden` names nothing; `Glance` names the app and a neutral line; `Full`
/// adds the detail text. Pure.
pub fn render(level: Level, c: &Candidate, count: usize) -> (String, String) {
    let count = count.max(1);
    let app = c.app_name.as_deref().map(|n| clean(n, TITLE_MAX)).filter(|n| !n.is_empty());
    if level <= Level::Hidden {
        return (HIDDEN_TITLE.into(), HIDDEN_BODY.into());
    }
    let title = app.clone().unwrap_or_else(|| "Mini".into());
    let neutral = match c.source {
        Source::Approval => format!("{} waiting", plural(count, "approval", "approvals")),
        Source::Toast => plural(count, "new notification", "new notifications"),
        Source::Activity => "Needs your attention".into(),
        Source::TaskDone => {
            if count == 1 {
                "Task finished".into()
            } else {
                format!("{count} tasks finished")
            }
        }
        Source::Test => "This is a test notification".into(),
        Source::Update => "A new version of Mini is available".into(),
        Source::Backup => "Automatic backups are not working".into(),
        Source::Damage => "Part of your data is damaged".into(),
    };
    if level >= Level::Redacted {
        if let Some(d) = c.detail.as_deref().map(|d| clean(d, DETAIL_MAX)).filter(|d| !d.is_empty()) {
            let body = if count > 1 { format!("{d} (+{} more)", count - 1) } else { d };
            return (title, body);
        }
    }
    (title, neutral)
}

// ---------------------------------------------------------------- the engine

type Group = (&'static str, String);

#[derive(Debug, Clone)]
struct Live {
    id: String,
    count: usize,
    last_at: i64,
    last: Candidate,
    /// Something arrived inside the update gap: delivered by `flush`.
    held: bool,
}

/// The pure decision core. State: what is on screen to be replaced, what was announced, how many banners each app raised.
#[derive(Debug, Default)]
pub struct Engine {
    next: u64,
    live: HashMap<Group, Live>,
    seen: VecDeque<String>,
    all_starts: VecDeque<(i64, bool)>,
    app_starts: HashMap<String, VecDeque<i64>>,
    routes: VecDeque<(String, Route)>,
}

impl Engine {
    pub fn new() -> Engine {
        Engine::default()
    }

    fn new_id(&mut self) -> String {
        self.next += 1;
        format!("n{}", self.next)
    }

    fn remember_route(&mut self, id: &str, route: &Route) {
        self.routes.retain(|(i, _)| i != id);
        self.routes.push_back((id.to_string(), route.clone()));
        while self.routes.len() > ROUTES_MAX {
            self.routes.pop_front();
        }
    }

    /// Where a click on notification `id` goes. A notification that is no longer remembered goes nowhere.
    pub fn route_of(&self, id: &str) -> Option<Route> {
        self.routes.iter().find(|(i, _)| i == id).map(|(_, r)| r.clone())
    }

    fn looking(env: &Env) -> bool {
        env.focused || (env.windows > 0 && env.last_focused_at > 0 && env.now - env.last_focused_at < FOCUS_GRACE_MS)
    }

    /// Everything that stops a candidate for reasons about the person and the computer (not about this candidate's history).
    fn blocked(c: &Candidate, p: &Prefs, env: &Env) -> Option<Skip> {
        if !p.enabled {
            return Some(Skip::Off);
        }
        if !p.app_enabled(c.app_id.as_deref(), c.source) {
            return Some(Skip::AppMuted);
        }
        if Self::looking(env) {
            return Some(Skip::Focused);
        }
        let let_through = env.os_dnd != Some(true) && c.app_id.as_ref().is_some_and(|a| p.through.contains(a));
        if dnd(p, env) && c.priority < Priority::Urgent && !let_through {
            return Some(Skip::Dnd);
        }
        None
    }

    fn prune(&mut self, now: i64) {
        while self.all_starts.front().is_some_and(|(t, _)| now - t >= HOUR_MS) {
            self.all_starts.pop_front();
        }
        for q in self.app_starts.values_mut() {
            while q.front().is_some_and(|t| now - t >= HOUR_MS) {
                q.pop_front();
            }
        }
        self.app_starts.retain(|_, q| !q.is_empty());
        self.live.retain(|_, l| now - l.last_at < COALESCE_WINDOW_MS);
    }

    fn rate_limited(&self, c: &Candidate) -> bool {
        let urgent = c.priority == Priority::Urgent;
        let all = self.all_starts.len();
        let all_urgent_ok = all < GLOBAL_URGENT_PER_HOUR;
        let global_ok = if urgent { all_urgent_ok } else { self.all_starts.iter().filter(|(_, u)| !u).count() < GLOBAL_PER_HOUR && all_urgent_ok };
        if !global_ok {
            return true;
        }
        if urgent {
            return false;
        }
        c.app_id.as_ref().and_then(|a| self.app_starts.get(a)).is_some_and(|q| q.len() >= PER_APP_PER_HOUR)
    }

    /// Decide what to do with `c` now.
    pub fn decide(&mut self, c: &Candidate, p: &Prefs, env: &Env) -> Decision {
        let now = env.now;
        self.prune(now);
        if c.source == Source::Test {
            let id = self.new_id();
            self.remember_route(&id, &c.route);
            let (title, body) = render(Level::Glance, c, 1);
            return Decision::Deliver(Notification { id, title, body, replaces: false, urgent: false, level: Level::Glance, count: 1, group: "test".into() });
        }
        if self.seen.iter().any(|k| *k == c.key) {
            return Decision::Skip(Skip::Duplicate);
        }
        if let Some(s) = Self::blocked(c, p, env) {
            return Decision::Skip(s);
        }
        let group: Group = (c.source.group(), if c.source == Source::Approval { String::new() } else { c.app_id.clone().unwrap_or_default() });
        let level = p.level(c.app_id.as_deref(), env);
        // Fold into a notification still on screen: no new banner, no rate-limit charge.
        if let Some(live) = self.live.get_mut(&group) {
            let count = c.absolute_count.unwrap_or(live.count + 1);
            live.count = count;
            live.last = c.clone();
            self.mark_seen(&c.key);
            let live = self.live.get_mut(&group).expect("just borrowed");
            if now - live.last_at < MIN_UPDATE_GAP_MS {
                live.held = true;
                return Decision::Hold;
            }
            live.last_at = now;
            live.held = false;
            let (id, count) = (live.id.clone(), live.count);
            let route = c.route.clone();
            self.remember_route(&id, &route);
            return Decision::Deliver(Self::build(id, true, level, c, count, &group));
        }
        if self.rate_limited(c) {
            return Decision::Skip(Skip::RateLimited);
        }
        self.mark_seen(&c.key);
        self.all_starts.push_back((now, c.priority == Priority::Urgent));
        if let Some(a) = &c.app_id {
            self.app_starts.entry(a.clone()).or_default().push_back(now);
        }
        let id = self.new_id();
        let count = c.absolute_count.unwrap_or(1);
        self.live.insert(group.clone(), Live { id: id.clone(), count, last_at: now, last: c.clone(), held: false });
        self.remember_route(&id, &c.route);
        Decision::Deliver(Self::build(id, false, level, c, count, &group))
    }

    fn mark_seen(&mut self, key: &str) {
        self.seen.push_back(key.to_string());
        while self.seen.len() > SEEN_MAX {
            self.seen.pop_front();
        }
    }

    fn build(id: String, replaces: bool, level: Level, c: &Candidate, count: usize, group: &Group) -> Notification {
        let (title, body) = render(level, c, count);
        Notification { id, title, body, replaces, urgent: c.priority == Priority::Urgent, level, count, group: format!("{}:{}", group.0, group.1) }
    }

    /// Deliver the updates that were held back and are now past the update gap (called every tick). The same checks about the
    /// person apply again: if they came back to Mini in the meantime, nothing is sent.
    pub fn flush(&mut self, p: &Prefs, env: &Env) -> Vec<Notification> {
        let now = env.now;
        let due: Vec<Group> = self.live.iter().filter(|(_, l)| l.held && now - l.last_at >= MIN_UPDATE_GAP_MS).map(|(g, _)| g.clone()).collect();
        let mut out = Vec::new();
        for g in due {
            let Some(l) = self.live.get(&g).cloned() else { continue };
            if Self::blocked(&l.last, p, env).is_some() {
                self.live.remove(&g);
                continue;
            }
            let level = p.level(l.last.app_id.as_deref(), env);
            if let Some(live) = self.live.get_mut(&g) {
                live.held = false;
                live.last_at = now;
            }
            self.remember_route(&l.id, &l.last.route);
            out.push(Self::build(l.id.clone(), true, level, &l.last, l.count, &g));
        }
        out
    }

    /// The thing a notification was about is gone (a request decided, an activity ended): forget the banner so the next one is new.
    /// Returns the ids to close on screen.
    pub fn resolved(&mut self, source: Source, app_id: Option<&str>, remaining: usize) -> Vec<String> {
        let group: Group = (source.group(), if source == Source::Approval { String::new() } else { app_id.unwrap_or_default().to_string() });
        let Some(l) = self.live.get_mut(&group) else { return Vec::new() };
        // Others of the kind are still waiting: the banner stays, with the new count the next time it changes.
        if remaining > 0 {
            l.count = remaining;
            return Vec::new();
        }
        let id = l.id.clone();
        self.live.remove(&group);
        vec![id]
    }
}

// ---------------------------------------------------------------- events to candidates

/// An activity the runtime is following, to know a long one ended.
#[derive(Debug, Clone)]
struct Followed {
    started: i64,
    title: String,
    kind: String,
    priority: Priority,
    notified: bool,
}

/// Turns host events into candidates. Keeps the few facts needed across events (when an activity started). Pure apart from that.
#[derive(Debug, Default)]
pub struct Tracker {
    followed: HashMap<String, Followed>,
}

const NOT_ANNOUNCED_KINDS: &[&str] = &["recording", "media"];

impl Tracker {
    fn name_of(names: &dyn Fn(&str) -> Option<String>, app: &str) -> Option<String> {
        names(app).or_else(|| Some(crate::app_words::name_from_id(app)))
    }

    /// `island.activity` and `island` events. `names` maps an app id to its name.
    pub fn activity(&mut self, ev: &Event, names: &dyn Fn(&str) -> Option<String>) -> Vec<Candidate> {
        let p = &ev.payload;
        let Some(app) = p.get("appId").and_then(Value::as_str) else { return Vec::new() };
        let now = ev.at;
        let (op, id) = match ev.kind.as_str() {
            "island.activity" => (p.get("op").and_then(Value::as_str).unwrap_or(""), p.get("id").and_then(Value::as_str).unwrap_or("")),
            _ => ("", "@island"),
        };
        let key = format!("{app}/{id}");
        let mk = |source: Source, priority: Priority, detail: Option<String>, k: String| Candidate {
            source,
            app_id: Some(app.to_string()),
            app_name: Self::name_of(names, app),
            priority,
            key: k,
            detail,
            absolute_count: None,
            route: Route::App { app_id: app.to_string(), view_id: None, params: None },
        };
        let mut out = Vec::new();
        if ev.kind == "island" {
            // The old call: `needs` is urgent; `working` starts a long task; `done` and `rest` end it.
            let state = p.get("state").and_then(Value::as_str).unwrap_or("");
            let text = p.get("text").and_then(Value::as_str).unwrap_or("").to_string();
            match state {
                "needs" => {
                    let f = self.followed.entry(key.clone()).or_insert(Followed { started: now, title: text.clone(), kind: "generic".into(), priority: Priority::Urgent, notified: false });
                    f.priority = Priority::Urgent;
                    if !f.notified {
                        f.notified = true;
                        out.push(mk(Source::Activity, Priority::Urgent, Some(text), format!("act:{key}:needs:{}", now / 60_000)));
                    }
                }
                "working" | "listening" => {
                    self.followed.entry(key).or_insert(Followed { started: now, title: text, kind: if state == "listening" { "recording".into() } else { "progress".into() }, priority: Priority::Normal, notified: false });
                }
                "done" => {
                    if let Some(f) = self.followed.remove(&key) {
                        if let Some(c) = Self::finished(&f, now, &mk, &key) {
                            out.push(c);
                        }
                    }
                }
                _ => {
                    self.followed.remove(&key);
                }
            }
            return out;
        }
        match op {
            "start" => {
                let a = p.get("activity").cloned().unwrap_or(Value::Null);
                let kind = a.get("kind").and_then(Value::as_str).unwrap_or("generic").to_string();
                let priority = Priority::parse(a.get("priority").and_then(Value::as_str));
                let title = a.get("title").and_then(Value::as_str).unwrap_or("").to_string();
                let subtitle = a.get("subtitle").and_then(Value::as_str).unwrap_or("");
                let mut f = Followed { started: now, title: title.clone(), kind: kind.clone(), priority, notified: false };
                if priority >= Priority::High && !NOT_ANNOUNCED_KINDS.contains(&kind.as_str()) {
                    f.notified = true;
                    let detail = if subtitle.is_empty() { title } else { format!("{title}: {subtitle}") };
                    out.push(mk(Source::Activity, priority, Some(detail), format!("act:{key}")));
                }
                self.followed.insert(key, f);
                if self.followed.len() > 256 {
                    let oldest = self.followed.iter().min_by_key(|(_, f)| f.started).map(|(k, _)| k.clone());
                    if let Some(k) = oldest {
                        self.followed.remove(&k);
                    }
                }
            }
            "update" => {
                if let (Some(f), Some(patch)) = (self.followed.get_mut(&key), p.get("patch")) {
                    if let Some(t) = patch.get("title").and_then(Value::as_str) {
                        f.title = t.to_string();
                    }
                    if let Some(pr) = patch.get("priority").and_then(Value::as_str) {
                        let np = Priority::parse(Some(pr));
                        let raised = np >= Priority::High && f.priority < Priority::High;
                        f.priority = np;
                        if raised && !f.notified && !NOT_ANNOUNCED_KINDS.contains(&f.kind.as_str()) {
                            f.notified = true;
                            out.push(mk(Source::Activity, np, Some(f.title.clone()), format!("act:{key}")));
                        }
                    }
                }
            }
            "end" => {
                if let Some(f) = self.followed.remove(&key) {
                    if let Some(c) = Self::finished(&f, now, &mk, &key) {
                        out.push(c);
                    }
                }
            }
            _ => {}
        }
        out
    }

    fn finished(f: &Followed, now: i64, mk: &dyn Fn(Source, Priority, Option<String>, String) -> Candidate, key: &str) -> Option<Candidate> {
        if now - f.started < LONG_TASK_MS || NOT_ANNOUNCED_KINDS.contains(&f.kind.as_str()) || f.kind == "timer" || f.kind == "call" {
            return None;
        }
        Some(mk(Source::TaskDone, Priority::Normal, Some(f.title.clone()), format!("done:{key}:{}", f.started)))
    }

    /// A `toast` event: only one marked `deliver: true` is a candidate.
    pub fn toast(&self, ev: &Event, names: &dyn Fn(&str) -> Option<String>) -> Option<Candidate> {
        let p = &ev.payload;
        if p.get("deliver").and_then(Value::as_bool) != Some(true) {
            return None;
        }
        let app = p.get("appId").and_then(Value::as_str)?;
        let text = p.get("text").and_then(Value::as_str).unwrap_or("").to_string();
        let route = match p.get("view") {
            Some(v) if v.get("appId").and_then(Value::as_str) == Some(app) => Route::App {
                app_id: app.to_string(),
                view_id: v.get("viewId").and_then(Value::as_str).map(String::from),
                params: v.get("params").cloned().filter(|x| !x.is_null()),
            },
            _ => Route::App { app_id: app.to_string(), view_id: None, params: None },
        };
        Some(Candidate {
            source: Source::Toast,
            app_id: Some(app.to_string()),
            app_name: Self::name_of(names, app),
            priority: Priority::Normal,
            key: format!("toast:{app}:{}:{}", ev.at, text.len()),
            detail: Some(text),
            absolute_count: None,
            route,
        })
    }

    /// An `app.update.available` event: Mini itself has a newer version. Opens Settings > About.
    pub fn app_update(&self, ev: &Event) -> Option<Candidate> {
        let version = ev.payload.get("version").and_then(Value::as_str)?;
        Some(Candidate {
            source: Source::Update,
            app_id: None,
            app_name: Some("Mini".into()),
            priority: Priority::Normal,
            key: format!("update:{version}"),
            detail: Some(format!("Mini {version} is available")),
            absolute_count: None,
            route: Route::App { app_id: "core".into(), view_id: Some("settings".into()), params: Some(json!({ "section": "about" })) },
        })
    }

    /// A `backup.auto.failed` event: sent once until a backup works again. Opens the row in Settings that says what to do.
    pub fn backup_failed(&self, ev: &Event) -> Option<Candidate> {
        let message = ev.payload.get("message").and_then(Value::as_str)?;
        Some(Candidate {
            source: Source::Backup,
            app_id: None,
            app_name: Some("Mini".into()),
            priority: Priority::Normal,
            key: format!("backup:{}", ev.at),
            detail: Some(format!("Automatic backups are not working. {message}")),
            absolute_count: None,
            route: Route::App { app_id: "core".into(), view_id: Some("settings".into()), params: Some(json!({ "section": "privacy", "row": "backup-auto" })) },
        })
    }

    /// `damage::EVENT`: the copy that was kept, and where a backup is brought back.
    pub fn data_damaged(&self, ev: &Event) -> Option<Candidate> {
        let message = ev.payload.get("message").and_then(Value::as_str)?;
        // The vault's own page says what to do about the vault.
        let place = if ev.payload["section"] == "vault" { json!({ "section": "vault" }) } else { json!({ "section": "privacy", "row": "backup-restore" }) };
        Some(Candidate {
            source: Source::Damage,
            app_id: None,
            app_name: Some("Mini".into()),
            priority: Priority::Normal,
            key: format!("damage:{}", ev.at),
            detail: Some(message.into()),
            absolute_count: None,
            route: Route::App { app_id: "core".into(), view_id: Some("settings".into()), params: Some(place) },
        })
    }

    /// A `request.created` event for a pending request. `stain_hint`: Labs Stain's "Carries a value from {site}" for this
    /// request (`card::request_stain_hint`, only with the lab on), kept whole at the end of the detail, so a notification that
    /// may show details says it before the card is opened. Never a value; only where details are shown at all.
    pub fn request(&self, ev: &Event, pending: usize, names: &dyn Fn(&str) -> Option<String>, stain_hint: Option<&str>) -> Option<Candidate> {
        let r = ev.payload.get("request")?;
        if r.get("status").and_then(Value::as_str) != Some("pending") {
            return None;
        }
        let id = r.get("id").and_then(Value::as_str)?;
        let app = r.get("appId").and_then(Value::as_str).map(String::from);
        let summary = r.get("summary").and_then(Value::as_str).map(String::from);
        let detail = match (summary, stain_hint.map(|h| clean(h, DETAIL_MAX)).filter(|h| !h.is_empty())) {
            // The summary gives way, so the hint is never cut: both fit DETAIL_MAX, joined by " · ".
            (Some(sum), Some(hint)) => {
                let room = DETAIL_MAX.saturating_sub(hint.chars().count() + 3);
                let sum = clean(&sum, room);
                Some(if sum.is_empty() { hint } else { format!("{sum} · {hint}") })
            }
            (sum, hint) => sum.or(hint),
        };
        Some(Candidate {
            source: Source::Approval,
            app_name: app.as_deref().and_then(|a| Self::name_of(names, a)),
            app_id: app,
            priority: Priority::High,
            key: format!("req:{id}"),
            detail,
            absolute_count: Some(pending.max(1)),
            route: Route::Requests,
        })
    }
}

// ---------------------------------------------------------------- the runtime

/// What the sink is asked to do.
#[derive(Debug, Clone, PartialEq)]
pub enum Outgoing {
    Show(Notification),
    Close(String),
    /// The person just turned notifications on: ask the operating system for permission now (first use).
    Authorize,
}

type DndProbe = Arc<dyn Fn() -> Option<bool> + Send + Sync>;

struct Inner {
    engine: Engine,
    tracker: Tracker,
    windows: usize,
    focused: bool,
    last_focused_at: i64,
    platform: Value,
    waiting: Vec<(i64, Candidate)>,
    was_enabled: bool,
}

struct Core {
    state: S,
    background: Background,
    inner: Mutex<Inner>,
    out: broadcast::Sender<Outgoing>,
    /// Open [`RemoteReader`]s: event streams of clients that raise this host's `notification.shown` themselves.
    readers: AtomicUsize,
    probe: Mutex<Option<DndProbe>>,
    /// Re-arms the runtime's timer when a sink or reader attaches (its deadline is otherwise recomputed after each event).
    wake: tokio::sync::Notify,
}

/// One client's event stream that receives `notification.shown` (a Relay session; `ws::reads_notices`), held for
/// as long as the stream is open. While one is held the decision runs on a host with no notifier of its own (a
/// headless server), so what it decides reaches that client. Dropped with the stream, so a cut connection is not
/// left counted.
#[must_use = "the reader counts only while this is held"]
pub struct RemoteReader {
    core: Arc<Core>,
}

impl Drop for RemoteReader {
    fn drop(&mut self) {
        self.core.readers.fetch_sub(1, Ordering::Relaxed);
    }
}

/// The handle the desktop (and tests) use. Cheap to clone.
#[derive(Clone)]
pub struct Delivery {
    core: Arc<Core>,
}

fn setting(state: &HostState, key: &str) -> Option<Value> {
    state.setting_cached(key).ok().flatten()
}

/// Is `notifications.details` allowed in `ctx`? A key the org has not published allows it.
pub fn org_details_allowed(eff: &policy::Effective) -> bool {
    policy::notification_details_allowed(eff)
}

pub fn prefs(state: &HostState) -> Prefs {
    let org = state.current_context().map(|c| org_details_allowed(&policy::effective_arc(state, &c))).unwrap_or(true);
    prefs_with(state, org)
}

fn prefs_with(state: &HostState, org_details: bool) -> Prefs {
    let flag = |k: &str, d: bool| setting(state, k).and_then(|v| v.as_bool()).unwrap_or(d);
    // Not set: off on a desktop (the person turns it on in its settings page); on for a headless host, which has no
    // settings page and no native notifier, so its only decision is the one announced to remote readers. An explicit
    // `false` turns it off everywhere, and so does any stored value that is not a boolean (the settings API does not
    // check this key's type).
    let enabled = match setting(state, ENABLED_SETTING) {
        None => state.role != "desktop",
        Some(value) => value.as_bool() == Some(true),
    };
    Prefs {
        enabled,
        details: flag(DETAILS_SETTING, false),
        dnd_mirror: flag(DND_MIRROR_SETTING, true),
        org_details,
        apps: Prefs::apps_from_json(setting(state, APPS_SETTING).as_ref()),
        through: dnd_through(state),
        not_first_party: state
            .cached_apps()
            .ok()
            .map(|apps| {
                apps.iter()
                    .filter(|a| crate::apps::claims_first_party_namespace(&a.manifest) && !crate::apps::is_first_party(a))
                    .map(|a| a.id.clone())
                    .collect()
            })
            .unwrap_or_default(),
    }
}

/// Whether an app's notices show outside Mini's window: notifications are on for this computer and for the app. None without a
/// desktop (`mini serve`), where nothing is drawn. What the operating system allows is not in it.
pub fn shows_outside(state: &HostState, app: &str) -> Option<bool> {
    let p = prefs(state);
    (state.role == "desktop").then(|| p.enabled && p.app_enabled(Some(app), Source::Toast))
}

/// The apps the person lets through Mini's own Do Not Disturb.
pub fn dnd_through(state: &HostState) -> HashSet<String> {
    let list = setting(state, MINI_DND_THROUGH);
    list.as_ref().and_then(|v| v.as_array()).map(|l| l.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default()
}

/// Mini's own Do Not Disturb (lane P3b), read from its settings: on, or on until a time still ahead.
pub fn mini_dnd(state: &HostState, now: i64) -> bool {
    if setting(state, MINI_DND_ENABLED).and_then(|v| v.as_bool()) == Some(true) {
        return true;
    }
    setting(state, MINI_DND_UNTIL).and_then(|v| v.as_i64()).is_some_and(|t| t > now)
}

impl Delivery {
    pub(crate) fn new(state: S, background: Background) -> Delivery {
        let (out, _) = broadcast::channel(64);
        Delivery {
            core: Arc::new(Core {
                state,
                background,
                inner: Mutex::new(Inner {
                    engine: Engine::new(),
                    tracker: Tracker::default(),
                    windows: 0,
                    focused: false,
                    last_focused_at: 0,
                    platform: Value::Null,
                    waiting: Vec::new(),
                    was_enabled: false,
                }),
                out,
                readers: AtomicUsize::new(0),
                probe: Mutex::new(None),
                wake: tokio::sync::Notify::new(),
            }),
        }
    }

    fn inner(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.core.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// The desktop subscribes once. Without a subscriber or a [`RemoteReader`] nothing is decided (no rate limit is
    /// spent, nothing is remembered).
    pub fn subscribe(&self) -> broadcast::Receiver<Outgoing> {
        let rx = self.core.out.subscribe();
        self.core.wake.notify_one();
        rx
    }

    /// Count a client's event stream as a reader of `notification.shown` until the returned guard is dropped.
    pub(crate) fn remote_reader(&self) -> RemoteReader {
        self.core.readers.fetch_add(1, Ordering::Relaxed);
        self.core.wake.notify_one();
        RemoteReader { core: self.core.clone() }
    }

    /// How many [`RemoteReader`]s are held.
    pub fn remote_readers(&self) -> usize {
        self.core.readers.load(Ordering::Relaxed)
    }

    /// Is anyone there to use a decision: this computer's notifier (the desktop's subscription) or a remote reader?
    /// Neither: nothing is tracked or decided.
    fn decides(&self) -> bool {
        self.core.out.receiver_count() > 0 || self.remote_readers() > 0
    }

    /// Host events (for tests and tools: a click shows up as `view.open`).
    pub fn events(&self) -> broadcast::Receiver<Arc<Event>> {
        self.core.state.events.subscribe()
    }

    /// The desktop says how many Mini windows are showing and whether one has the keyboard focus.
    pub fn set_windows(&self, open: usize, focused: bool) {
        let mut i = self.inner();
        if focused || (i.focused && !focused) {
            i.last_focused_at = now_ms();
        }
        i.windows = open;
        i.focused = focused && open > 0;
    }

    /// What this computer can do (`{backend, state: "authorized"|"denied"|"unknown"|"unavailable", reason?, dnd: bool|null}`).
    pub fn report_platform(&self, platform: Value) {
        let changed = {
            let mut i = self.inner();
            let changed = i.platform != platform;
            i.platform = platform;
            changed
        };
        if changed {
            self.core.state.emit(Event::new("settings.changed", json!({ "keys": ["notifications.platform"] })));
        }
    }

    /// The desktop's way to read the operating system's Do Not Disturb (`None`: cannot tell). Called on a blocking thread.
    pub fn set_dnd_probe(&self, f: impl Fn() -> Option<bool> + Send + Sync + 'static) {
        *self.core.probe.lock().unwrap_or_else(|e| e.into_inner()) = Some(Arc::new(f));
    }

    /// The person clicked notification `id`: open Mini there. Returns false for a notification this host does not remember.
    pub fn clicked(&self, id: &str) -> bool {
        let route = self.inner().engine.route_of(id);
        let Some(route) = route else { return false };
        self.core.state.emit(Event::new("view.open", route.view_open()));
        self.core.background.request_open();
        true
    }

    /// [`remote_level`] with this computer's preferences and state now. It reads the operating system's Do Not Disturb,
    /// so call it on a blocking thread.
    pub fn remote_level(&self, urgent: bool) -> Option<Level> {
        remote_level(&prefs(&self.core.state), &self.env(true), urgent)
    }

    fn env(&self, probe: bool) -> Env {
        let now = now_ms();
        let os_dnd = if probe { self.core.probe.lock().unwrap_or_else(|e| e.into_inner()).clone().and_then(|f| f()) } else { None };
        let i = self.inner();
        let s = &self.core.state;
        Env {
            now,
            windows: i.windows,
            focused: i.focused,
            last_focused_at: i.last_focused_at,
            locked: !s.protection.is_unlocked(),
            presenting: setting(s, PRESENTING_SETTING).and_then(|v| v.as_bool()).unwrap_or(false),
            mini_dnd: mini_dnd(s, now),
            os_dnd,
        }
    }

    fn names(&self) -> impl Fn(&str) -> Option<String> + '_ {
        move |app: &str| crate::apps::find_app(&self.core.state, app).ok().flatten().map(|a| a.manifest.name.clone())
    }

    fn pending_count(&self) -> usize {
        self.core.state.store.request_list(Some(RequestStatus::Pending), crate::background::COUNT_CAP + 1).map(|v| v.len()).unwrap_or(0)
    }

    fn still_matters(&self, c: &Candidate) -> bool {
        match c.source {
            Source::Approval => c.key.strip_prefix("req:").is_none_or(|id| self.core.state.store.request_get(id).ok().flatten().is_some_and(|r| r.status == RequestStatus::Pending)),
            _ => true,
        }
    }

    /// One pass: feed in events, settle candidates, flush held updates. Public for tests; the runtime calls it.
    pub fn handle_event(&self, ev: &Event) {
        let names = self.names();
        let mut inner = self.inner();
        // Nobody to use a decision. With only a remote reader, what is sent to `out` below has no receiver and is
        // dropped (`send` errs, ignored): nothing piles up and no native call is made.
        if !self.decides() {
            return;
        }
        let now = now_ms();
        match ev.kind.as_str() {
            "request.created" => {
                let pending = self.pending_count();
                let hint = ev.payload.get("request").and_then(|r| r.get("detail")).and_then(|d| crate::card::request_stain_hint(&self.core.state, d));
                if let Some(c) = inner.tracker.request(ev, pending, &names, hint.as_deref()) {
                    inner.waiting.push((now + SETTLE_MS, c));
                }
            }
            "request.decided" => {
                let id = ev.payload.get("request").and_then(|r| r.get("id")).and_then(Value::as_str).unwrap_or("").to_string();
                inner.waiting.retain(|(_, c)| c.key != format!("req:{id}"));
                let remaining = self.pending_count();
                let closed = inner.engine.resolved(Source::Approval, None, remaining);
                for c in closed {
                    let _ = self.core.out.send(Outgoing::Close(c));
                }
            }
            "toast" => {
                if let Some(c) = inner.tracker.toast(ev, &names) {
                    inner.waiting.push((now + SETTLE_MS, c));
                }
            }
            "island.activity" | "island" => {
                if ev.payload.get("op").and_then(Value::as_str) == Some("end") {
                    let key = format!("act:{}/{}", ev.payload.get("appId").and_then(Value::as_str).unwrap_or(""), ev.payload.get("id").and_then(Value::as_str).unwrap_or(""));
                    inner.waiting.retain(|(_, c)| c.key != key);
                }
                for c in inner.tracker.activity(ev, &names) {
                    // Ending is settled at once (the person was told the work was running); starting waits to see if they look.
                    let due = if c.source == Source::TaskDone { now } else { now + SETTLE_MS };
                    inner.waiting.push((due, c));
                }
            }
            "app.update.available" => {
                if let Some(c) = inner.tracker.app_update(ev) {
                    inner.waiting.push((now + SETTLE_MS, c));
                }
            }
            crate::autobackup::FAILED_EVENT => {
                if let Some(c) = inner.tracker.backup_failed(ev) {
                    inner.waiting.push((now + SETTLE_MS, c));
                }
            }
            crate::damage::EVENT => {
                if let Some(c) = inner.tracker.data_damaged(ev) {
                    inner.waiting.push((now + SETTLE_MS, c));
                }
            }
            "settings.changed" => {
                let on = prefs(&self.core.state).enabled;
                if on && !inner.was_enabled {
                    let _ = self.core.out.send(Outgoing::Authorize);
                }
                inner.was_enabled = on;
            }
            _ => {}
        }
        if inner.waiting.len() > 200 {
            inner.waiting.drain(0..100);
        }
    }

    /// Decide the candidates that have settled and deliver held updates.
    pub fn tick(&self) {
        self.tick_at(now_ms());
    }

    /// [`Delivery::tick`] with what has settled judged at `now` (tests pass the settle time with it).
    fn tick_at(&self, now: i64) {
        let due: Vec<Candidate> = {
            let mut i = self.inner();
            let (due, rest): (Vec<_>, Vec<_>) = std::mem::take(&mut i.waiting).into_iter().partition(|(t, _)| *t <= now);
            i.waiting = rest;
            due.into_iter().map(|(_, c)| c).collect()
        };
        let held = self.inner().engine.live_held();
        if due.is_empty() && !held {
            return;
        }
        let p = prefs(&self.core.state);
        let env = self.env(p.enabled);
        let mut inner = self.inner();
        for c in due {
            if !self.still_matters(&c) {
                continue;
            }
            if let Decision::Deliver(n) = inner.engine.decide(&c, &p, &env) {
                self.show(&inner.engine, n);
            }
        }
        for n in inner.engine.flush(&p, &env) {
            self.show(&inner.engine, n);
        }
    }

    /// Hand a decided notification to the sink and announce it on the events bus as `notification.shown` (`{id, title,
    /// body, urgent, count, group, open}`, `open` the `view.open` payload of its route or `null`), for the clients that have
    /// this host as an environment: this host's preferences, Do Not Disturb, batching and focus rules have already been applied.
    /// User callers only (`ws::visible`); never persisted or replayed; the runtime's own `handle_event` ignores the kind.
    fn show(&self, engine: &Engine, n: Notification) {
        let open = engine.route_of(&n.id).map_or(Value::Null, |r| r.view_open());
        let payload = json!({ "id": n.id, "title": n.title, "body": n.body, "urgent": n.urgent, "count": n.count, "group": n.group, "open": open });
        let _ = self.core.out.send(Outgoing::Show(n));
        self.core.state.emit(Event::new(SHOWN_EVENT, payload));
    }

    /// A test notification: ignores focus, Do Not Disturb and limits, says nothing but that it works. It checks this
    /// computer's sink, so it is not announced as `notification.shown` (no preference of this host decided it). A
    /// [`RemoteReader`] does not make it run: unannounced, it would reach nobody and report a success that is not one.
    pub fn send_test(&self) -> bool {
        if self.core.out.receiver_count() == 0 {
            return false;
        }
        let c = Candidate { source: Source::Test, app_id: None, app_name: Some("Mini".into()), priority: Priority::Normal, key: format!("test:{}", now_ms()), detail: None, absolute_count: None, route: Route::Settings };
        let env = self.env(false);
        if let Decision::Deliver(n) = self.inner().engine.decide(&c, &prefs(&self.core.state), &env) {
            let _ = self.core.out.send(Outgoing::Show(n));
        }
        true
    }

    /// Spawn the runtime: one task that follows host events and ticks twice a second while anything is waiting.
    /// When the runtime must next run [`Delivery::tick`]: the earliest settle time of a waiting candidate or the
    /// earliest held live update's release, and only while something decides (a sink or a remote reader). `None` means
    /// sleep until the next event or attach.
    fn next_wake(&self) -> Option<i64> {
        if !self.decides() {
            return None;
        }
        let i = self.inner();
        let waiting = i.waiting.iter().map(|(t, _)| *t).min();
        [waiting, i.engine.next_flush_at()].into_iter().flatten().min()
    }

    /// Spawn the runtime: one task that follows host events and runs [`Delivery::tick`] exactly when something
    /// settles. Event-driven: no timer at all while nothing is waiting or nothing is attached.
    pub fn spawn(&self, mut stop: watch::Receiver<bool>) {
        let d = self.clone();
        let mut events = self.core.state.events.subscribe();
        tokio::spawn(async move {
            loop {
                let sleep = d.next_wake().map(|at| std::time::Duration::from_millis((at - now_ms()).max(0) as u64));
                tokio::select! {
                    r = events.recv() => match r {
                        Ok(ev) => d.handle_event(&ev),
                        Err(broadcast::error::RecvError::Lagged(_)) => {}
                        Err(broadcast::error::RecvError::Closed) => break,
                    },
                    _ = d.core.wake.notified() => {}
                    _ = async {
                        match sleep {
                            Some(dur) => tokio::time::sleep(dur).await,
                            None => std::future::pending::<()>().await,
                        }
                    } => {
                        let d2 = d.clone();
                        // The probe may run a process (Linux): off the runtime's threads.
                        let _ = tokio::task::spawn_blocking(move || d2.tick()).await;
                    }
                    _ = stop.changed() => break,
                }
            }
        });
    }

    /// Only expose the permission state, without reading preferences or leaking backend errors.
    pub fn platform_state(&self) -> mini_contract::desktop_capabilities::Notifications {
        use mini_contract::desktop_capabilities::Notifications;
        match self.inner().platform["state"].as_str() {
            Some("authorized") => Notifications::Authorized,
            Some("denied") => Notifications::Denied,
            Some("unavailable") => Notifications::Unavailable,
            _ => Notifications::Unknown,
        }
    }

    /// `GET /api/v1/notifications`.
    pub fn status(&self) -> Value {
        let s = &self.core.state;
        let p = prefs(s);
        let i = self.inner();
        let apps: Map<String, Value> = p.apps.iter().map(|(k, v)| (k.clone(), json!({ "enabled": v.enabled, "details": v.details }))).collect();
        json!({
            "supported": s.role == "desktop",
            "enabled": p.enabled,
            "details": p.details && p.org_details,
            "detailsLocked": !p.org_details,
            "dndMirror": p.dnd_mirror,
            "miniDnd": mini_dnd(s, now_ms()),
            "apps": apps,
            "platform": i.platform,
        })
    }
}

impl Engine {
    /// Is any live notification waiting for its update?
    pub fn live_held(&self) -> bool {
        self.live.values().any(|l| l.held)
    }
    /// When the earliest held live update may go out (`flush` releases it then), if any is held.
    pub fn next_flush_at(&self) -> Option<i64> {
        self.live.values().filter(|l| l.held).map(|l| l.last_at + MIN_UPDATE_GAP_MS).min()
    }
}

/// The state a test needs without the HTTP layer.
#[doc(hidden)]
pub fn candidate_for_tests(source: Source, app: &str, key: &str, detail: &str) -> Candidate {
    Candidate { source, app_id: Some(app.into()), app_name: Some(app.into()), priority: Priority::Normal, key: key.into(), detail: Some(detail.into()), absolute_count: None, route: Route::App { app_id: app.into(), view_id: None, params: None } }
}

// ---------------------------------------------------------------- HTTP

pub fn router(state: S, d: Delivery) -> Router {
    Router::new().route("/api/v1/notifications", get(status)).route("/api/v1/notifications/test", post(test)).layer(Extension(d)).with_state(state)
}

async fn status(Extension(d): Extension<Delivery>, State(_s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    let val = tokio::task::spawn_blocking(move || d.status())
        .await
        .map_err(|e| err(ErrorCode::Internal, e.to_string()))?;
    Ok(Json(val))
}

async fn test(Extension(d): Extension<Delivery>, State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    if s.role != "desktop" {
        return Err(err(ErrorCode::UnsupportedRole, "Native notifications belong to the Mini desktop app."));
    }
    if !d.send_test() {
        return Err(err(ErrorCode::UnsupportedRole, "This Mini has no way to show notifications."));
    }
    Ok(Json(json!({ "ok": true })))
}

#[cfg(test)]
mod tests;
