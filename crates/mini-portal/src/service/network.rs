//! `GET /orgs/{o}/network`: the people, the registered bots with their work and score, and the delegation links between
//! bots (docs/superpowers/specs/2026-11-19-people-network-design.md). Read-only, for active non-guest members.
//!
//! Counts and scores cover every task of the org; a task's title (in a link's `latest`, a bot's `recent`, a `worksOn`
//! name) appears only when the caller may read that task — the same `Perm::ReadTasks` check on the task's project, or its
//! workspace when it has none, that task reads use.
//!
//! The org's bot tasks are read once (`bot_tasks_for_org`) and folded in one pass into per-bot tallies and per-link stats; the
//! permission checks and names are then done once per project or workspace, not once per task.

use super::*;
use crate::tasks::TaskRow;
use std::collections::{HashMap, HashSet};

const DAY: i64 = 86_400_000;

/// The plain-words rule behind `score.value`, the same for every bot.
pub const EXPLAIN: &str = "Each finished task counts 1, and a task it handed to another bot that got finished counts ½. \
The last 7 days count double, 31–90 days count half. Each failed task takes 2 off.";

/// The company-like ladder: the score a level starts at, its level number is its place + 1.
const LEVELS: [(f64, &str); 7] = [
    (0.0, "Intern"),
    (5.0, "Associate"),
    (15.0, "Specialist"),
    (30.0, "Senior"),
    (60.0, "Lead"),
    (100.0, "Principal"),
    (160.0, "Distinguished"),
];

/// How many `worksOn` places and `recent` tasks a bot lists.
const WORKS_ON_MAX: usize = 4;
const RECENT_MAX: usize = 5;

/// `GET /orgs/{o}/network`.
pub fn network(tx: &mut Tx<'_>, user: &User, key: &str) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    let target = Target::Org(org.id.clone());
    perm::require(tx, user, Perm::ReadOrg, &target)?;
    let guest = !user.is_operator && tx.org_member(&org.id, &user.id)?.is_none_or(|m| m.role == OrgRole::Guest);
    if guest {
        return Err(MiniError::forbidden("Guests cannot see the people network."));
    }
    let now = now_ms();
    // The check `PATCH /members/{u}` uses for anything but someone's own title, a manager change included.
    let can_manage = perm::can(tx, user, Perm::ManageMembers, &target)?;
    let people = people_json(tx, user, &org.id)?;

    let bots = tx.bot_members(&org.id)?;
    let tasks = tx.bot_tasks_for_org(&org.id)?;
    let net = analyze(&bots, &tasks, now);

    // Readability and a name, once per place any bot's task is in.
    let mut places: HashMap<Place, Option<String>> = HashMap::new();
    for t in net.bots.values().flat_map(|b| b.tasks.iter().map(|&i| &tasks[i])) {
        let place = Place::of(t);
        if places.contains_key(&place) {
            continue;
        }
        let readable = perm::can(tx, user, Perm::ReadTasks, &place.target())?;
        let name = if readable { place.name(tx)? } else { None };
        places.insert(place, readable.then(|| name.unwrap_or_default()));
    }

    // The caller finds the same bots here as in the register; what the others did still counts in the scores of these.
    let sharing = super::bots::shared(tx, &org)?;
    let mut listed = HashSet::new();
    for b in &bots {
        if super::bots::listed_to(tx, b, user, sharing)? {
            listed.insert(&b.address);
        }
    }

    let mut workspace_names: HashMap<String, Option<String>> = HashMap::new();
    let mut bots_out = Vec::with_capacity(listed.len());
    for b in bots.iter().filter(|b| listed.contains(&b.address)) {
        let workspace_name = match &b.workspace_id {
            Some(id) => match workspace_names.get(id) {
                Some(n) => n.clone(),
                None => {
                    let n = tx.workspace_by_id(id)?.map(|w| w.name);
                    workspace_names.insert(id.clone(), n.clone());
                    n
                }
            },
            None => None,
        };
        bots_out.push(bot_json(b, workspace_name, &net, &tasks, &places, now));
    }
    let links: Vec<Value> = net.links.iter().filter(|l| listed.contains(&l.from) && listed.contains(&l.to)).map(|l| link_json(l, &tasks, &places)).collect();
    Ok(json!({
        "generatedAt": now, "canManage": can_manage, "viewerUserId": user.id,
        "people": people, "bots": bots_out, "links": links,
    }))
}

/// The active members as `list_people` gives them, whole (no paging): teams are the workspaces the caller can see.
fn people_json(tx: &mut Tx<'_>, user: &User, org_id: &str) -> MiniResult<Vec<Value>> {
    let mut active: Vec<(OrgMember, User)> =
        tx.org_members(org_id)?.into_iter().filter(|(m, _)| m.status == MemberStatus::Active).collect();
    active.sort_by(|a, b| a.1.id.cmp(&b.1.id));
    let mut teams: HashMap<String, Vec<Value>> = HashMap::new();
    for w in tx.workspaces_for_org(org_id)? {
        if !perm::can(tx, user, Perm::ViewWorkspace, &Target::Workspace(w.id.clone()))? {
            continue;
        }
        for sm in tx.scope_members(MemberScope::Workspace, &w.id)? {
            teams.entry(sm.user_id).or_default().push(json!({"id": w.id, "name": w.name}));
        }
    }
    Ok(active
        .into_iter()
        .map(|(m, u)| {
            json!({
                "userId": u.id, "name": u.name, "email": u.email, "title": m.title, "role": m.role,
                "managerUserId": m.manager_user_id, "teams": teams.remove(&u.id).unwrap_or_default(), "joinedAt": m.joined_at,
            })
        })
        .collect())
}

// ---------------------------------------------------------------- places (what a task's readability follows)

/// A task's project, or its workspace when it has none: the target `Perm::ReadTasks` is checked on.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
enum Place {
    Project(String),
    Workspace(String),
}

impl Place {
    fn of(t: &TaskRow) -> Place {
        match &t.project_id {
            Some(p) => Place::Project(p.clone()),
            None => Place::Workspace(t.workspace_id.clone()),
        }
    }
    fn target(&self) -> Target {
        match self {
            Place::Project(id) => Target::Project(id.clone()),
            Place::Workspace(id) => Target::Workspace(id.clone()),
        }
    }
    fn name(&self, tx: &mut Tx<'_>) -> MiniResult<Option<String>> {
        Ok(match self {
            Place::Project(id) => tx.project_by_id(id)?.map(|p| p.name),
            Place::Workspace(id) => tx.workspace_by_id(id)?.map(|w| w.name),
        })
    }
    fn json_key(&self) -> (&'static str, &str) {
        match self {
            Place::Project(id) => ("project", id),
            Place::Workspace(id) => ("workspace", id),
        }
    }
}

/// `Some(name)` for a place the caller can read, `None` (or absent) for one they cannot.
type Readable = HashMap<Place, Option<String>>;

fn can_read(places: &Readable, t: &TaskRow) -> bool {
    places.get(&Place::of(t)).is_some_and(Option::is_some)
}

// ---------------------------------------------------------------- the one pass over the org's tasks

/// When a task's work reached `done` or `failed`. Tasks keep no separate finish time, so this is `updated_at`, which every
/// work move sets (`task_work_swap`); a later edit of a finished task (its title, a label) moves it too.
fn finished_at(t: &TaskRow) -> i64 {
    t.updated_at
}

/// The latest sign of a bot working: a move of its work, or a renewed claim (which leaves `updated_at` alone).
fn active_at(t: &TaskRow) -> i64 {
    t.work.as_ref().and_then(|w| w.claimed_at).map_or(t.updated_at, |c| c.max(t.updated_at))
}

/// What a bot finished and failed, bucketed by age, plus the days it finished anything on.
#[derive(Debug, Default, Clone, PartialEq)]
pub(crate) struct Tally {
    pub done_ever: u32,
    pub done7: u32,
    pub done30: u32,
    pub done90: u32,
    pub failed7: u32,
    pub failed90: u32,
    /// Tasks it handed to another bot that got finished, in 90 days.
    pub handed90: u32,
    /// UTC day numbers it finished something on.
    pub done_days: HashSet<i64>,
}

impl Tally {
    fn finish(&mut self, state: WorkState, at: i64, now: i64) {
        let age = now - at;
        match state {
            WorkState::Done => {
                self.done_ever += 1;
                self.done_days.insert(at.div_euclid(DAY));
                self.done7 += u32::from(age <= 7 * DAY);
                self.done30 += u32::from(age <= 30 * DAY);
                self.done90 += u32::from(age <= 90 * DAY);
            }
            WorkState::Failed => {
                self.failed7 += u32::from(age <= 7 * DAY);
                self.failed90 += u32::from(age <= 90 * DAY);
            }
            _ => {}
        }
    }
}

#[derive(Debug, Default)]
struct BotStats {
    running: u32,
    queued: u32,
    waiting: u32,
    last_active: Option<i64>,
    tally: Tally,
    /// Indexes into the org's tasks of every task assigned to this bot.
    tasks: Vec<usize>,
    /// In a delegation link either way.
    linked: bool,
}

#[derive(Debug)]
struct LinkStats {
    from: Address,
    to: Address,
    count90: u32,
    last_at: i64,
    live: bool,
    /// The most active state among the link's tasks (see [`activity`]).
    state: u8,
    /// Index of the link's newest task.
    latest: usize,
}

#[derive(Debug, Default)]
struct Analysis {
    bots: HashMap<Address, BotStats>,
    /// Ordered by `from`, then `to`.
    links: Vec<LinkStats>,
}

/// How active a task's work is, for a link's `state`: running (a claim counts) > queued > waiting > idle.
fn activity(t: &TaskRow) -> u8 {
    match t.work.as_ref().map(|w| w.state) {
        Some(WorkState::Claimed | WorkState::Running) => 3,
        Some(WorkState::Queued) => 2,
        Some(WorkState::WaitingOwner) => 1,
        _ => 0,
    }
}

fn activity_str(a: u8) -> &'static str {
    ["idle", "waiting", "queued", "running"][usize::from(a.min(3))]
}

/// A task's work state as the network names it: a claim is already `running`, `waiting_owner` is `waiting`.
fn state_str(s: WorkState) -> &'static str {
    match s {
        WorkState::Queued => "queued",
        WorkState::Claimed | WorkState::Running => "running",
        WorkState::WaitingOwner => "waiting",
        WorkState::Done => "done",
        WorkState::Failed => "failed",
    }
}

/// Folds the org's tasks into per-bot stats and delegation links. Only registered bots count, on either end of a link.
fn analyze(bots: &[BotMember], tasks: &[TaskRow], now: i64) -> Analysis {
    let mut out = Analysis { bots: bots.iter().map(|b| (b.address.clone(), BotStats::default())).collect(), links: Vec::new() };
    let by_id: HashMap<&str, &TaskRow> = tasks.iter().map(|t| (t.id.as_str(), t)).collect();
    let mut links: HashMap<(&Address, &Address), LinkStats> = HashMap::new();
    for (i, t) in tasks.iter().enumerate() {
        let Some(to) = t.assignee.as_ref().filter(|a| out.bots.contains_key(*a)) else {
            continue;
        };
        let stats = out.bots.get_mut(to).expect("registered");
        stats.tasks.push(i);
        if let Some(w) = &t.work {
            match w.state {
                WorkState::Claimed | WorkState::Running => stats.running += 1,
                WorkState::Queued => stats.queued += 1,
                WorkState::WaitingOwner => stats.waiting += 1,
                WorkState::Done | WorkState::Failed => stats.tally.finish(w.state, finished_at(t), now),
            }
            stats.last_active = stats.last_active.max(Some(active_at(t)));
        }
        let from = t
            .parent_id
            .as_deref()
            .and_then(|p| by_id.get(p))
            .and_then(|p| p.assignee.as_ref())
            .filter(|a| *a != to && out.bots.contains_key(*a));
        let Some(from) = from else {
            continue;
        };
        let done = t.work.as_ref().is_some_and(|w| w.state == WorkState::Done);
        if done && now - finished_at(t) <= 90 * DAY {
            out.bots.get_mut(from).expect("registered").tally.handed90 += 1;
        }
        // A link's tasks are dated by when they were handed off: their creation.
        let l = links.entry((from, to)).or_insert_with(|| LinkStats {
            from: from.clone(),
            to: to.clone(),
            count90: 0,
            last_at: t.created_at,
            live: false,
            state: 0,
            latest: i,
        });
        l.count90 += u32::from(now - t.created_at <= 90 * DAY);
        l.live |= activity(t) == 3;
        l.state = l.state.max(activity(t));
        let newest = &tasks[l.latest];
        if (t.created_at, &t.id) > (newest.created_at, &newest.id) {
            l.latest = i;
        }
        l.last_at = l.last_at.max(t.created_at);
    }
    for l in links.values() {
        for end in [&l.from, &l.to] {
            out.bots.get_mut(end).expect("registered").linked = true;
        }
    }
    out.links = links.into_values().collect();
    out.links.sort_by(|a, b| (&a.from, &a.to).cmp(&(&b.from, &b.to)));
    out
}

// ---------------------------------------------------------------- scoring

fn tenths(x: f64) -> f64 {
    (x * 10.0).round() / 10.0
}

/// `score` and `badges` from a bot's tally (docs/superpowers/specs/2026-11-19-people-network-design.md § Scoring).
pub(crate) fn score(t: &Tally, last_active: Option<i64>, linked: bool, now: i64) -> (Value, Value) {
    let (d7, d8_30, d31_90) = (t.done7, t.done30 - t.done7, t.done90 - t.done30);
    let kinds: [(u32, String, f64); 5] = [
        (d7, format!("{d7} tasks done in 7 days"), 2.0),
        (d8_30, format!("{d8_30} tasks done in 8–30 days"), 1.0),
        (d31_90, format!("{d31_90} tasks done in 31–90 days"), 0.5),
        (t.handed90, format!("{} handed off and finished", t.handed90), 0.5),
        (t.failed90, format!("{} failed", t.failed90), -2.0),
    ];
    let mut sum = 0.0;
    let mut parts = Vec::new();
    for (n, label, weight) in kinds {
        if n == 0 {
            continue;
        }
        let points = f64::from(n) * weight;
        sum += points;
        parts.push(json!({"label": label, "points": tenths(points)}));
    }
    let value = tenths(sum.max(0.0));
    let trust = (100.0 * f64::from(t.done90 + 1) / f64::from(t.done90 + t.failed90 + 2)).round() as u32;
    let cold = last_active.is_none_or(|at| now - at > 30 * DAY);
    let tier = if cold {
        "cold"
    } else if trust >= 90 && t.done30 >= 8 {
        "strong"
    } else if trust >= 75 {
        "good"
    } else {
        "weak"
    };
    let at = LEVELS.iter().rposition(|(min, _)| value >= *min).unwrap_or(0);
    let next = LEVELS.get(at + 1).map(|(min, _)| *min);
    let score = json!({
        "value": value, "trust": trust, "tier": tier,
        "level": at + 1, "rank": LEVELS[at].1, "nextLevelAt": next,
        "parts": parts, "explain": EXPLAIN,
    });
    let badges = [
        ("first_task", "First task", t.done_ever >= 1),
        ("ten_done", "Ten done", t.done90 >= 10),
        ("streak_5", "Five-day streak", longest_run(&t.done_days) >= 5),
        ("team_player", "Team player", linked),
        ("clean_week", "Clean week", t.done7 >= 3 && t.failed7 == 0),
    ];
    let badges = badges.iter().map(|(id, label, earned)| json!({"id": id, "label": label, "earned": earned})).collect();
    (score, Value::Array(badges))
}

/// The most consecutive days in `days`.
fn longest_run(days: &HashSet<i64>) -> usize {
    days.iter()
        .filter(|d| !days.contains(&(*d - 1)))
        .map(|&start| (start..).take_while(|d| days.contains(d)).count())
        .max()
        .unwrap_or(0)
}

// ---------------------------------------------------------------- rendering

fn bot_json(b: &BotMember, workspace_name: Option<String>, net: &Analysis, tasks: &[TaskRow], places: &Readable, now: i64) -> Value {
    let empty = BotStats::default();
    let s = net.bots.get(&b.address).unwrap_or(&empty);
    let (score, badges) = score(&s.tally, s.last_active, s.linked, now);
    let mine = || s.tasks.iter().map(|&i| &tasks[i]);

    let mut counts: HashMap<&Place, u32> = HashMap::new();
    let task_places: Vec<Place> = mine().map(Place::of).collect();
    for p in &task_places {
        *counts.entry(p).or_default() += 1;
    }
    let mut works_on: Vec<(&Place, &str, u32)> = counts
        .into_iter()
        .filter_map(|(p, n)| places.get(p).and_then(Option::as_deref).map(|name| (p, name, n)))
        .collect();
    works_on.sort_by(|a, b| b.2.cmp(&a.2).then_with(|| a.1.cmp(b.1)).then_with(|| a.0.json_key().cmp(&b.0.json_key())));
    let works_on: Vec<Value> = works_on
        .into_iter()
        .take(WORKS_ON_MAX)
        .map(|(p, name, n)| {
            let (kind, id) = p.json_key();
            json!({"kind": kind, "id": id, "name": name, "count": n})
        })
        .collect();

    let mut recent: Vec<&TaskRow> = mine().filter(|t| t.work.is_some() && can_read(places, t)).collect();
    recent.sort_by(|a, b| (b.updated_at, &b.id).cmp(&(a.updated_at, &a.id)));
    let recent: Vec<Value> = recent
        .into_iter()
        .take(RECENT_MAX)
        .filter_map(|t| {
            let w = t.work.as_ref()?;
            Some(json!({"taskId": t.id, "title": t.title, "state": state_str(w.state), "at": t.updated_at}))
        })
        .collect();

    json!({
        "address": b.address, "name": b.name, "role": b.role, "ownerUserId": b.owner_user_id,
        "workspaceId": b.workspace_id, "workspaceName": workspace_name,
        "acceptsFrom": b.accepts_from, "createdAt": b.created_at,
        "work": {
            "running": s.running, "queued": s.queued, "waiting": s.waiting,
            "done7": s.tally.done7, "done30": s.tally.done30, "done90": s.tally.done90, "failed90": s.tally.failed90,
            "lastActiveAt": s.last_active,
        },
        "score": score, "worksOn": works_on, "badges": badges, "recent": recent,
    })
}

fn link_json(l: &LinkStats, tasks: &[TaskRow], places: &Readable) -> Value {
    let t = &tasks[l.latest];
    let latest = can_read(places, t).then(|| {
        let state = t.work.as_ref().map_or("idle", |w| state_str(w.state));
        json!({"taskId": t.id, "title": t.title, "state": state, "at": t.created_at})
    });
    json!({
        "id": format!("{}→{}", l.from, l.to), "from": l.from, "to": l.to, "kind": "delegates",
        "count90": l.count90, "lastAt": l.last_at, "live": l.live, "state": activity_str(l.state), "latest": latest,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    const NOW: i64 = 1_000 * DAY;

    fn bot(name: &str) -> BotMember {
        BotMember {
            org_id: "org".into(),
            address: Address::bot("usr_o", name).unwrap(),
            owner_user_id: "usr_o".into(),
            name: name.into(),
            role: String::new(),
            accepts_from: AcceptsFrom::Owner,
            workspace_id: None,
            created_at: 0,
            updated_at: 0,
            colleagues: StartRule::Start,
        }
    }

    fn task(id: &str, assignee: Option<&BotMember>, state: Option<WorkState>, at: i64) -> TaskRow {
        TaskRow {
            id: id.into(),
            board_id: "b".into(),
            org_id: "org".into(),
            workspace_id: "ws_a".into(),
            project_id: None,
            title: format!("title of {id}"),
            notes: String::new(),
            column_id: "c".into(),
            position: 0,
            assignee: assignee.map(|b| b.address.clone()),
            assignee_label: None,
            due: None,
            milestone_id: None,
            labels: vec![],
            created_by: "usr_o".into(),
            via: None,
            created_at: at,
            updated_at: at,
            updated_by: "usr_o".into(),
            fields: Default::default(),
            risk: Risk::Low,
            approval_status: String::new(),
            approved_by: None,
            approved_at: None,
            work: state.map(|state| TaskWork { state, wait: None, host: None, claimed_at: None, error: None, held: None, deferred_until: None }),
            assigned_by: None,
            assigned_via: false,
            assigned_app: None,
            parent_id: None,
            content_by: BTreeSet::new(),
        }
    }

    fn child(id: &str, parent: &str, to: &BotMember, state: WorkState, at: i64) -> TaskRow {
        TaskRow { parent_id: Some(parent.into()), ..task(id, Some(to), Some(state), at) }
    }

    fn tally(done: &[i64], failed: &[i64]) -> Tally {
        let mut t = Tally::default();
        for &age in done {
            t.finish(WorkState::Done, NOW - age, NOW);
        }
        for &age in failed {
            t.finish(WorkState::Failed, NOW - age, NOW);
        }
        t
    }

    fn earned(badges: &Value, id: &str) -> bool {
        badges.as_array().unwrap().iter().find(|b| b["id"] == id).unwrap()["earned"].as_bool().unwrap()
    }

    #[test]
    fn the_score_weights_recent_work_and_failures_and_lists_only_the_parts_that_count() {
        // 2 in 7 days (+4), 3 in 8–30 (+3), 4 in 31–90 (+2), 1 handed off (+0.5), 1 failed (−2); one older than 90 days
        let mut t = tally(&[DAY, 6 * DAY, 8 * DAY, 20 * DAY, 30 * DAY, 31 * DAY, 40 * DAY, 60 * DAY, 90 * DAY, 91 * DAY], &[10 * DAY]);
        t.handed90 = 1;
        assert_eq!((t.done7, t.done30, t.done90, t.done_ever, t.failed90), (2, 5, 9, 10, 1));
        let (s, _) = score(&t, Some(NOW - DAY), false, NOW);
        assert_eq!(s["value"], 7.5);
        let parts: Vec<(String, f64)> =
            s["parts"].as_array().unwrap().iter().map(|p| (p["label"].as_str().unwrap().to_owned(), p["points"].as_f64().unwrap())).collect();
        assert_eq!(
            parts,
            [
                ("2 tasks done in 7 days".to_owned(), 4.0),
                ("3 tasks done in 8–30 days".to_owned(), 3.0),
                ("4 tasks done in 31–90 days".to_owned(), 2.0),
                ("1 handed off and finished".to_owned(), 0.5),
                ("1 failed".to_owned(), -2.0),
            ]
        );
        assert_eq!(s["explain"], EXPLAIN);
        // zero kinds are left out, and the value never goes below 0
        let (s, _) = score(&tally(&[], &[DAY, DAY]), Some(NOW), false, NOW);
        assert_eq!((s["value"].as_f64(), s["parts"].as_array().unwrap().len()), (Some(0.0), 1));
        // one decimal: 3 tasks in 31–90 days are 1.5
        assert_eq!(score(&tally(&[40 * DAY, 50 * DAY, 60 * DAY], &[]), None, false, NOW).0["value"], 1.5);
    }

    #[test]
    fn levels_start_at_their_thresholds_and_name_the_next() {
        let level = |done7: u32| {
            let t = Tally { done7, done30: done7, done90: done7, done_ever: done7, ..Tally::default() };
            let (s, _) = score(&t, Some(NOW), false, NOW);
            (s["level"].as_u64().unwrap(), s["rank"].as_str().unwrap().to_owned(), s["nextLevelAt"].as_f64())
        };
        assert_eq!(level(0), (1, "Intern".into(), Some(5.0)));
        assert_eq!(level(2), (1, "Intern".into(), Some(5.0)), "4 points");
        assert_eq!(level(3), (2, "Associate".into(), Some(15.0)), "6 points");
        assert_eq!(level(15), (4, "Senior".into(), Some(60.0)), "exactly 30");
        assert_eq!(level(30), (5, "Lead".into(), Some(100.0)));
        assert_eq!(level(50), (6, "Principal".into(), Some(160.0)));
        assert_eq!(level(80), (7, "Distinguished".into(), None), "nothing above the top");
    }

    #[test]
    fn trust_is_smoothed_and_the_tier_follows_trust_volume_and_recency() {
        let trust = |done: u32, failed: u32| {
            let t = Tally { done90: done, failed90: failed, ..Tally::default() };
            score(&t, None, false, NOW).0["trust"].as_u64().unwrap()
        };
        assert_eq!((trust(0, 0), trust(8, 0), trust(9, 1), trust(1, 1)), (50, 90, 83, 50));
        let tier = |done30: u32, failed: u32, last: Option<i64>| {
            let t = Tally { done30, done90: done30, failed90: failed, ..Tally::default() };
            score(&t, last, false, NOW).0["tier"].as_str().unwrap().to_owned()
        };
        assert_eq!(tier(8, 0, Some(NOW - DAY)), "strong", "trust 90, 8 done in 30 days");
        assert_eq!(tier(7, 0, Some(NOW - DAY)), "good", "trust 89");
        assert_eq!(tier(20, 0, Some(NOW - 30 * DAY)), "strong", "30 days is still active");
        assert_eq!(tier(20, 0, Some(NOW - 31 * DAY)), "cold");
        assert_eq!(tier(0, 0, None), "cold", "never active");
        assert_eq!(tier(4, 1, Some(NOW)), "weak", "trust 5/7 = 71");
        assert_eq!(tier(5, 1, Some(NOW)), "good", "trust 6/8 = 75");
    }

    #[test]
    fn every_badge_is_listed_with_whether_it_is_earned() {
        let (_, none) = score(&Tally::default(), None, false, NOW);
        let ids: Vec<&str> = none.as_array().unwrap().iter().map(|b| b["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["first_task", "ten_done", "streak_5", "team_player", "clean_week"]);
        assert!(none.as_array().unwrap().iter().all(|b| b["earned"] == false));

        // an old finish still counts for the first task, but not for ten done
        assert!(earned(&score(&tally(&[200 * DAY], &[]), None, false, NOW).1, "first_task"));
        let ten = tally(&[DAY; 10], &[]);
        assert!(earned(&score(&ten, None, false, NOW).1, "ten_done"));
        assert!(!earned(&score(&tally(&[DAY; 9], &[]), None, false, NOW).1, "ten_done"));
        assert!(earned(&score(&Tally::default(), None, true, NOW).1, "team_player"));
        // a clean week: three done and nothing failed in 7 days; a failure 8 days ago does not spoil it
        assert!(earned(&score(&tally(&[DAY; 3], &[8 * DAY]), None, false, NOW).1, "clean_week"));
        assert!(!earned(&score(&tally(&[DAY; 3], &[2 * DAY]), None, false, NOW).1, "clean_week"));
        assert!(!earned(&score(&tally(&[DAY; 2], &[]), None, false, NOW).1, "clean_week"));
    }

    #[test]
    fn a_streak_needs_five_consecutive_days() {
        let five = tally(&[DAY, 2 * DAY, 3 * DAY, 4 * DAY, 5 * DAY, 5 * DAY], &[]);
        assert!(earned(&score(&five, None, false, NOW).1, "streak_5"));
        let gap = tally(&[DAY, 2 * DAY, 3 * DAY, 4 * DAY, 6 * DAY, 7 * DAY], &[]);
        assert!(!earned(&score(&gap, None, false, NOW).1, "streak_5"), "a missed day breaks it");
        // failures are not finishing something
        let mut failed_day = tally(&[DAY, 2 * DAY, 4 * DAY, 5 * DAY], &[3 * DAY]);
        assert!(!earned(&score(&failed_day, None, false, NOW).1, "streak_5"));
        failed_day.finish(WorkState::Done, NOW - 3 * DAY, NOW);
        assert!(earned(&score(&failed_day, None, false, NOW).1, "streak_5"));
        assert_eq!(longest_run(&HashSet::new()), 0);
    }

    #[test]
    fn a_link_runs_from_the_parents_bot_to_the_childs_with_its_most_active_state() {
        let (lead, writer, solo) = (bot("lead"), bot("writer"), bot("solo"));
        let tasks = vec![
            task("p1", Some(&lead), Some(WorkState::Running), NOW - 5 * DAY),
            child("c1", "p1", &writer, WorkState::Done, NOW - 4 * DAY),
            child("c2", "p1", &writer, WorkState::WaitingOwner, NOW - 2 * DAY),
            child("c3", "p1", &writer, WorkState::Queued, NOW - 3 * DAY),
            child("old", "p1", &writer, WorkState::Done, NOW - 100 * DAY),
            // no link: a part the lead kept, a parent nobody registered holds, and a free-text parent
            child("self", "p1", &lead, WorkState::Running, NOW - DAY),
            task("p2", None, None, NOW),
            child("c4", "p2", &solo, WorkState::Running, NOW),
            child("c5", "missing", &solo, WorkState::Running, NOW),
        ];
        let net = analyze(&[lead.clone(), writer.clone(), solo.clone()], &tasks, NOW);
        assert_eq!(net.links.len(), 1);
        let l = &net.links[0];
        assert_eq!((&l.from, &l.to), (&lead.address, &writer.address));
        assert_eq!((l.count90, l.last_at, l.live, activity_str(l.state)), (3, NOW - 2 * DAY, false, "queued"));
        assert_eq!(tasks[l.latest].id, "c2", "the newest hand-off");
        // the lead is credited for the finished hand-off in 90 days, and both ends are team players
        assert_eq!(net.bots[&lead.address].tally.handed90, 1);
        assert!(net.bots[&lead.address].linked && net.bots[&writer.address].linked && !net.bots[&solo.address].linked);
        assert_eq!(net.bots[&writer.address].tally.done_ever, 2);
        assert_eq!((net.bots[&writer.address].queued, net.bots[&writer.address].waiting), (1, 1));
        assert_eq!(net.bots[&lead.address].running, 2, "its own task and the part it kept");

        // a claim makes the link live and running
        let mut tasks = tasks;
        tasks.push(child("c6", "p1", &writer, WorkState::Claimed, NOW - 10 * DAY));
        let net = analyze(&[lead.clone(), writer.clone()], &tasks, NOW);
        let l = &net.links[0];
        assert_eq!((l.live, activity_str(l.state), l.count90), (true, "running", 4));
        // with everything finished the link is idle
        let done: Vec<TaskRow> = vec![task("p", Some(&lead), Some(WorkState::Done), 0), child("c", "p", &writer, WorkState::Failed, NOW)];
        let net = analyze(&[lead, writer], &done, NOW);
        assert_eq!((net.links[0].live, activity_str(net.links[0].state)), (false, "idle"));
        assert_eq!(net.bots.values().map(|b| b.tally.handed90).sum::<u32>(), 0, "a failed hand-off earns nothing");
    }

    #[test]
    fn titles_appear_only_where_the_caller_can_read_and_counts_cover_everything() {
        let (lead, writer) = (bot("lead"), bot("writer"));
        let hidden = |t: TaskRow| TaskRow { workspace_id: "ws_hidden".into(), ..t };
        let tasks = vec![
            task("p1", Some(&lead), Some(WorkState::Running), NOW - DAY),
            hidden(child("secret", "p1", &writer, WorkState::Running, NOW)),
            TaskRow { project_id: Some("prj_x".into()), ..child("open", "p1", &writer, WorkState::Done, NOW - DAY) },
        ];
        let net = analyze(&[lead.clone(), writer.clone()], &tasks, NOW);
        let places: Readable = [
            (Place::Workspace("ws_a".into()), Some("Alpha".to_owned())),
            (Place::Project("prj_x".into()), Some("Launch".to_owned())),
            (Place::Workspace("ws_hidden".into()), None),
        ]
        .into();
        let link = link_json(&net.links[0], &tasks, &places);
        assert_eq!(link["latest"], Value::Null, "the newest hand-off is unreadable");
        assert_eq!((link["count90"].as_u64(), link["live"].as_bool(), link["state"].as_str()), (Some(2), Some(true), Some("running")));
        assert_eq!(link["id"], format!("{}→{}", lead.address, writer.address));

        let w = bot_json(&writer, None, &net, &tasks, &places, NOW);
        assert_eq!((w["work"]["running"].as_u64(), w["work"]["done7"].as_u64()), (Some(1), Some(1)), "the hidden task still counts");
        let recent: Vec<&str> = w["recent"].as_array().unwrap().iter().map(|r| r["taskId"].as_str().unwrap()).collect();
        assert_eq!(recent, ["open"]);
        assert_eq!(w["recent"][0]["state"], "done");
        assert_eq!(w["worksOn"], json!([{"kind": "project", "id": "prj_x", "name": "Launch", "count": 1}]));

        // the latest is shown once readable, with the network's state names
        let places: Readable = [(Place::Workspace("ws_a".into()), Some("A".to_owned())), (Place::Workspace("ws_hidden".into()), Some("H".to_owned()))].into();
        let link = link_json(&net.links[0], &tasks, &places);
        assert_eq!((link["latest"]["taskId"].as_str(), link["latest"]["state"].as_str()), (Some("secret"), Some("running")));
    }

    #[test]
    fn works_on_lists_the_four_busiest_readable_places() {
        let b = bot("b");
        let mut tasks = Vec::new();
        for (ws, n) in [("w1", 1), ("w2", 5), ("w3", 3), ("w4", 3), ("w5", 2), ("w6", 9)] {
            for i in 0..n {
                tasks.push(TaskRow { workspace_id: ws.into(), ..task(&format!("{ws}-{i}"), Some(&b), Some(WorkState::Queued), NOW) });
            }
        }
        let net = analyze(std::slice::from_ref(&b), &tasks, NOW);
        let mut places: Readable = ["w1", "w2", "w3", "w4", "w5"].iter().map(|w| (Place::Workspace((*w).into()), Some(w.to_uppercase()))).collect();
        places.insert(Place::Workspace("w6".into()), None);
        let out = bot_json(&b, None, &net, &tasks, &places, NOW);
        let names: Vec<(&str, u64)> =
            out["worksOn"].as_array().unwrap().iter().map(|w| (w["name"].as_str().unwrap(), w["count"].as_u64().unwrap())).collect();
        assert_eq!(names, [("W2", 5), ("W3", 3), ("W4", 3), ("W5", 2)]);
        assert_eq!(out["work"]["queued"], 23);
        assert_eq!(out["recent"].as_array().unwrap().len(), RECENT_MAX);
    }
}
