//! `--seed-demo`: builds the Acme demo through the same service functions the API uses
//! (register, invites, workspaces, publish, templates). Running it twice changes nothing.

use crate::http::{hash_password, publish_bytes, PortalState};
use crate::model::*;
use crate::service::{self, admin, orgs, packages};
use crate::appconfig::{self, Level};
use crate::boardcfg::TEAMBOARD_ID;
use crate::boardtpl::{self, ApplyIn};
use crate::tasks::{self, AssigneeIn, Board, CommentIn, ScopeRef, TaskIn, TaskPatch, TaskRow};
use crate::scan;
use mini_contract::{MiniError, MiniResult, ScopeKind};
use serde::Serialize;
use serde_json::json;

pub const DEMO_DOMAIN: &str = "acme.test";
pub const FIXED_DEV_PASSWORD: &str = "mini-demo-pass";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DemoAccount {
    pub email: String,
    pub name: String,
    /// `operator` or the org role.
    pub role: String,
    /// `None` when the account already existed (its password was not changed).
    pub password: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DemoCredentials {
    pub org_id: String,
    pub accounts: Vec<DemoAccount>,
}

impl std::fmt::Display for DemoCredentials {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        writeln!(f, "Mini portal demo accounts (passwords are shown once):")?;
        for a in &self.accounts {
            let pw = a.password.as_deref().unwrap_or("(unchanged: account already existed)");
            writeln!(f, "  {:<22} {:<10} {}", a.email, a.role, pw)?;
        }
        Ok(())
    }
}

struct Person {
    key: &'static str,
    name: &'static str,
    role: OrgRole,
    workspaces: &'static [&'static str],
}

const PEOPLE: &[Person] = &[
    Person { key: "priya", name: "Priya Raman", role: OrgRole::Admin, workspaces: &["engineering", "support"] },
    Person { key: "sara", name: "Sara Lindqvist", role: OrgRole::Approver, workspaces: &["engineering", "support"] },
    Person { key: "rahul", name: "Rahul Mehta", role: OrgRole::Member, workspaces: &["engineering", "support"] },
    Person { key: "lena", name: "Lena Fischer", role: OrgRole::Member, workspaces: &["support", "engineering"] },
    Person { key: "vinny", name: "Vinny", role: OrgRole::Developer, workspaces: &["engineering"] },
];

fn demo_password() -> Option<String> {
    std::env::var("MINI_DEMO_PASSWORD").ok().map(|v| if v.chars().count() >= 8 { v } else { FIXED_DEV_PASSWORD.into() })
}

fn new_password() -> String {
    demo_password().unwrap_or_else(|| service::random_token()[..16].to_string())
}

async fn ensure_user(s: &PortalState, email: &str, name: &str, invite: Option<String>) -> MiniResult<(User, Option<String>)> {
    let e = email.to_string();
    if let Some((u, _)) = s.store.read(move |tx| tx.user_by_email(&e)).await? {
        return Ok((u, demo_password()));
    }
    let pw = new_password();
    let hash = hash_password(pw.clone()).await?;
    let (e, n) = (email.to_string(), name.to_string());
    let (u, _token, _accepted) =
        s.store.write(move |tx| service::register(tx, &e, &n, &hash, invite.as_deref(), false)).await?;
    Ok((u, Some(pw)))
}

fn find_by_key<'a>(manifests: &'a [(String, String)], key: &str) -> Option<&'a String> {
    let norm = |s: &str| s.to_lowercase().chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>();
    manifests
        .iter()
        .find(|(id, name)| {
            let last = id.rsplit('.').next().unwrap_or(id);
            norm(last) == key || norm(name) == key
        })
        .map(|(id, _)| id)
}

pub async fn seed(s: &PortalState, seed_packages: &[Vec<u8>]) -> MiniResult<DemoCredentials> {
    let mut accounts = Vec::new();

    // operator
    let (op, pw) = ensure_user(s, &format!("admin@{DEMO_DOMAIN}"), "Acme Admin", None).await?;
    if !op.is_operator {
        let id = op.id.clone();
        s.store
            .write(move |tx| {
                tx.set_operator(&id, true)?;
                service::audit(tx, None, None, "user.operator", "user", &id, json!({"by": "seed"}))
            })
            .await?;
    }
    let op = s.store.read({ let id = op.id.clone(); move |tx| service::find_user(tx, &id) }).await?;
    accounts.push(DemoAccount { email: op.email.clone(), name: op.name.clone(), role: "operator".into(), password: pw });

    // first-party packages → public
    let mut manifests: Vec<(String, String)> = Vec::new();
    for bytes in seed_packages {
        let r = scan::scan(bytes);
        let Some(m) = r.manifest.clone().filter(|_| r.ok()) else {
            tracing::warn!("seed: skipping a package that does not pass the scan");
            continue;
        };
        manifests.push((m.id.clone(), m.name.clone()));
        let (id, v) = (m.id.clone(), m.version.clone());
        if s.store.read(move |tx| tx.version(&id, &v)).await?.is_some() {
            continue;
        }
        let input = packages::PublishIn { scope_kind: ScopeKind::Public, scope_id: None, availability: Availability::Available, people: None, vibe: None };
        if let Err(e) = publish_bytes(s, &op, bytes.clone(), input).await {
            tracing::warn!(package = %m.id, error = %e.message, "seed: could not publish");
        }
    }

    // org, workspaces, projects
    let opc = op.clone();
    let (org, eng, support) = s
        .store
        .write(move |tx| {
            let op = &opc;
            let org = match tx.org_by_slug("acme")? {
                Some(o) => o,
                None => orgs::create_org(tx, op, "Acme", Some("acme"), true)?,
            };
            let ws = |tx: &mut crate::store::Tx<'_>, slug: &str, name: &str| -> MiniResult<Workspace> {
                match tx.workspaces_for_org(&org.id)?.into_iter().find(|w| w.slug == slug) {
                    Some(w) => Ok(w),
                    None => orgs::create_workspace(tx, op, &org.id, name, Some(slug)),
                }
            };
            let eng = ws(tx, "engineering", "Engineering")?;
            let support = ws(tx, "support", "Support")?;
            for (slug, name) in [("mini-1-4", "Mini 1.4"), ("parity", "Parity")] {
                if !tx.projects_for_workspace(&eng.id)?.iter().any(|p| p.slug == slug) {
                    orgs::create_project(tx, op, &eng.id, name, Some(slug))?;
                }
            }
            Ok((org, eng, support))
        })
        .await?;

    // people, joined through invites
    let mut users = std::collections::HashMap::new();
    for p in PEOPLE {
        let email = format!("{}@{DEMO_DOMAIN}", p.key);
        let e = email.clone();
        let existing = s.store.read(move |tx| tx.user_by_email(&e)).await?;
        let invite = if existing.is_none() {
            let ws_ids: Vec<String> = p
                .workspaces
                .iter()
                .map(|w| if *w == "engineering" { eng.id.clone() } else { support.id.clone() })
                .collect();
            let (opc, org_id, e, role) = (op.clone(), org.id.clone(), email.clone(), p.role);
            let v = s
                .store
                .write(move |tx| {
                    orgs::create_invite(
                        tx,
                        &opc,
                        &org_id,
                        orgs::InviteIn {
                            email: e,
                            role: role.as_str().into(),
                            workspace_ids: ws_ids,
                            project_ids: Vec::new(),
                            message: Some("Welcome to Acme on Mini.".into()),
                            expires_in_days: None,
                            operation_id: None,
                        },
                        None,
                    )
                })
                .await?;
            v["token"].as_str().map(String::from)
        } else {
            None
        };
        let (u, pw) = ensure_user(s, &email, p.name, invite).await?;
        accounts.push(DemoAccount { email, name: u.name.clone(), role: p.role.as_str().into(), password: pw });
        users.insert(p.key, u);
    }

    // scope roles, templates, a pending submission
    let opc = op.clone();
    let uid = |k: &str| users.get(k).map(|u| u.id.clone()).unwrap_or_default();
    let (priya, sara, rahul, vinny_id) = (uid("priya"), uid("sara"), uid("rahul"), uid("vinny"));
    let (org_id, eng_id, support_id) = (org.id.clone(), eng.id.clone(), support.id.clone());
    let manifests2 = manifests.clone();
    s.store
        .write(move |tx| {
            let op = &opc;
            let set = |tx: &mut crate::store::Tx<'_>, scope: MemberScope, id: &str, user: &str, role: &str| -> MiniResult<()> {
                let mut members: Vec<orgs::MemberIn> = tx
                    .scope_members(scope, id)?
                    .into_iter()
                    .filter(|m| m.user_id != user)
                    .map(|m| orgs::MemberIn { user_id: m.user_id, role: m.role, from: None })
                    .collect();
                if tx.scope_member_role(scope, id, user)?.as_deref() == Some(role) {
                    return Ok(());
                }
                members.push(orgs::MemberIn { user_id: user.into(), role: role.into(), from: None });
                orgs::put_scope_members(tx, op, scope, id, orgs::MembersIn { members }).map(|_| ())
            };
            set(tx, MemberScope::Workspace, &eng_id, &priya, "admin")?;
            set(tx, MemberScope::Workspace, &support_id, &priya, "admin")?;
            let projects = tx.projects_for_workspace(&eng_id)?;
            let pid = |slug: &str| projects.iter().find(|p| p.slug == slug).map(|p| p.id.clone());
            if let Some(m14) = pid("mini-1-4") {
                set(tx, MemberScope::Project, &m14, &sara, "manager")?;
                set(tx, MemberScope::Project, &m14, &vinny_id, "member")?;
            }
            if let Some(parity) = pid("parity") {
                set(tx, MemberScope::Project, &parity, &rahul, "manager")?;
                set(tx, MemberScope::Project, &parity, &vinny_id, "member")?;
            }

            // org template: Team board and Agent required on join, the other core apps suggested
            let mut items = Vec::new();
            for (key, required) in
                [("teamboard", true), ("agent", true), ("notes", false), ("terminal", false), ("editor", false), ("browser", false)]
            {
                if let Some(id) = find_by_key(&manifests2, key) {
                    if tx.package_by_id(id)?.is_some() {
                        items.push(TemplateItem { package_id: id.clone(), version: None, required });
                    }
                }
            }
            items.retain(|i| tx.package_by_id(&i.package_id).ok().flatten().is_some());
            let existing = tx.templates_for_org(&org_id)?.into_iter().find(|t| t.scope_kind == ScopeKind::Org);
            match existing {
                Some(t) if t.items != items => {
                    admin::update_template(tx, op, &t.id, admin::TemplatePatch { name: Some("Acme defaults".into()), items: Some(items) })?;
                }
                Some(_) => {}
                None => {
                    admin::create_template(tx, op, &org_id, ScopeKind::Org, None, "Acme defaults", items)?;
                }
            }
            Ok(())
        })
        .await?;

    // Engineering works in sprints: its boards (and its projects') get the Software team template. Support keeps the
    // default (Simple), so the demo shows a board with rich fields next to one a template has not been chosen for.
    let applied_now = seed_board_setup(s, &op, &org.id, &eng.id).await?;
    seed_team_board(s, &op, &eng.id, &users, applied_now).await?;

    // People → Network: titles, reporting lines, the bots people own and the work those bots did together.
    seed_network(s, &op, &org.id, &eng.id, &support.id, &users).await?;

    // vinny submits a small app for the Mini 1.4 project → pending for the project manager
    if let Some(vinny) = users.get("vinny") {
        let exists = s.store.read(|tx| tx.version("dev.vinny.standup", "0.1.0")).await?.is_some();
        let eng_id = eng.id.clone();
        let project = s
            .store
            .read(move |tx| Ok(tx.projects_for_workspace(&eng_id)?.into_iter().find(|p| p.slug == "mini-1-4")))
            .await?;
        if let (false, Some(project)) = (exists, project) {
            let bytes = standup_package().map_err(|e| MiniError::internal(e.to_string()))?;
            let input = packages::PublishIn {
                scope_kind: ScopeKind::Project,
                scope_id: Some(project.id),
                availability: Availability::Available,
                people: None,
                vibe: None,
            };
            publish_bytes(s, vinny, bytes, input).await?;
        }
    }

    Ok(DemoCredentials { org_id: org.id, accounts })
}

/// Applies the Software team template to the Engineering workspace unless an admin has set it up already.
/// Returns whether it did, so the tasks seeded before the template existed can be filled in once.
async fn seed_board_setup(s: &PortalState, op: &User, org_id: &str, eng_id: &str) -> MiniResult<bool> {
    let (op, org_id, eng_id) = (op.clone(), org_id.to_string(), eng_id.to_string());
    s.store
        .write(move |tx| {
            let row = appconfig::load_layer(tx, &org_id, TEAMBOARD_ID, Level::Workspace, &eng_id)?;
            if row.map(|r| r.contains_key("template")).unwrap_or(false) {
                return Ok(false);
            }
            boardtpl::apply_template(
                tx,
                &op,
                &org_id,
                "software",
                ApplyIn { level: "workspace".into(), workspace_id: Some(eng_id.clone()), move_tasks: false, ..Default::default() },
            )?;
            Ok(true)
        })
        .await
}

/// Software team field values of the seeded tasks, by task title.
fn seed_fields(title: &str) -> Option<serde_json::Map<String, serde_json::Value>> {
    let v = match title {
        "Port reader mode to the new host" => json!({"Type": "Feature", "Priority": "Medium", "Story points": 5, "Sprint": "Sprint 42", "Component": ["Backend"]}),
        "Release notes for 1.4" => json!({"Type": "Chore", "Priority": "High", "Story points": 2, "Sprint": "Sprint 42", "Component": ["Docs"]}),
        "Migration guide for portal accounts" => json!({"Type": "Chore", "Priority": "Medium", "Story points": 3, "Sprint": "Sprint 43", "Component": ["Docs", "Backend"]}),
        "Triage parity rows 40–60" => json!({"Type": "Chore", "Priority": "Medium", "Story points": 8, "Sprint": "Sprint 42", "Component": ["Backend"]}),
        "Vault import from 1Password" => json!({"Type": "Feature", "Priority": "High", "Story points": 8, "Sprint": "Sprint 42", "Component": ["Backend", "Frontend"]}),
        "Fix focus ring in the context switcher" => json!({"Type": "Bug", "Priority": "High", "Story points": 1, "Sprint": "Sprint 42", "Component": ["Frontend", "Design"]}),
        "Push release branch" => json!({"Type": "Chore", "Priority": "Urgent", "Story points": 2, "Sprint": "Sprint 42", "Component": ["Infra"]}),
        "Tab sleeping" => json!({"Type": "Feature", "Priority": "Low", "Story points": 5, "Sprint": "Sprint 41", "Component": ["Frontend"]}),
        "Require Board in the Acme template" => json!({"Type": "Feature", "Priority": "Medium", "Story points": 2, "Sprint": "Sprint 41", "Component": ["Backend"]}),
        _ => return None,
    };
    v.as_object().cloned()
}

/// A few realistic Team board tasks for Engineering / Mini 1.4, created through the service layer as
/// the people who would create them, with the Software team fields filled in. Runs only while that project
/// has no board: once anyone has used the board (even to delete every task) a second seed leaves it alone.
/// When the Software team template was applied by this very run to a board that already exists (a portal seeded
/// before fields existed), tasks that still have no field values at all get theirs, once.
async fn seed_team_board(s: &PortalState, op: &User, eng_id: &str, users: &std::collections::HashMap<&'static str, User>, backfill: bool) -> MiniResult<()> {
    let (eng_id, users, op) = (eng_id.to_string(), users.clone(), op.clone());
    s.store
        .write(move |tx| {
            let Some(project) = tx.projects_for_workspace(&eng_id)?.into_iter().find(|p| p.slug == "mini-1-4") else {
                return Ok(());
            };
            let scope = ScopeRef::Project(project.id.clone());
            if tx.board_by_key(&project.id)?.is_some() {
                if backfill {
                    let board = tasks::get_board(tx, &op, &scope, &Default::default())?;
                    for t in board["tasks"].as_array().cloned().unwrap_or_default() {
                        let empty = t["fields"].as_object().map(|m| m.is_empty()).unwrap_or(true);
                        if let (true, Some(f), Some(id)) = (empty, seed_fields(t["title"].as_str().unwrap_or("")), t["id"].as_str()) {
                            tasks::update_task(tx, &op, id, TaskPatch { fields: Some(f), ..Default::default() })?;
                        }
                    }
                }
                return Ok(());
            }
            let now = mini_contract::now_ms();
            let who = |k: &str| users.get(k).cloned().ok_or_else(|| MiniError::internal(format!("seed user {k} missing")));
            let person = |k: &str| -> MiniResult<Option<AssigneeIn>> { Ok(Address::user(&who(k)?.id).map(AssigneeIn::Address)) };
            let agent = |n: &str| Some(AssigneeIn::Legacy(n.into()));
            let labels = |l: &[&str]| Some(l.iter().map(|x| x.to_string()).collect::<Vec<_>>());
            let due = |d: i64| Some(tasks::date_after(now, d));
            // (creator, task, comments as (author, text))
            let mut add = |creator: &str, mut t: TaskIn, comments: &[(&str, &str)]| -> MiniResult<()> {
                t.fields = seed_fields(&t.title);
                let made = tasks::create_task(tx, &who(creator)?, &scope, t)?;
                let id = made["task"]["id"].as_str().unwrap_or_default().to_string();
                for (author, body) in comments {
                    tasks::add_comment(tx, &who(author)?, &id, CommentIn { body: (*body).into(), via: None, from: None })?;
                }
                Ok(())
            };
            add("rahul", TaskIn {
                title: "Port reader mode to the new host".into(),
                notes: Some("Reader view still lives in the old WebKit shell. Move the extraction into the host so every tab can use it.".into()),
                column: Some("todo".into()), assignee: person("rahul")?, due: due(6), labels: labels(&["Browser"]), ..Default::default()
            }, &[])?;
            add("sara", TaskIn {
                title: "Release notes for 1.4".into(),
                notes: Some("Highlights, upgrade steps and the known issues list. Ask Rahul for the browser section.".into()),
                column: Some("todo".into()), assignee: person("priya")?, due: due(2), labels: labels(&["Docs"]), ..Default::default()
            }, &[])?;
            add("priya", TaskIn {
                title: "Migration guide for portal accounts".into(),
                column: Some("todo".into()), due: due(9), labels: labels(&["Docs", "Portal"]), ..Default::default()
            }, &[])?;
            add("vinny", TaskIn {
                title: "Triage parity rows 40–60".into(),
                notes: Some("Work through the parity sheet: reproduce each row in Mini and file a one-line note. 12 of 20 done.".into()),
                column: Some("doing".into()), assignee: agent("Parity agent"), due: due(1), labels: labels(&["Parity", "Agent"]), ..Default::default()
            }, &[("vinny", "Rows 40–51 are done; 52 needs a Windows machine.")])?;
            add("vinny", TaskIn {
                title: "Vault import from 1Password".into(),
                column: Some("doing".into()), assignee: person("vinny")?, due: due(4), labels: labels(&["Vault"]), ..Default::default()
            }, &[])?;
            add("sara", TaskIn {
                title: "Fix focus ring in the context switcher".into(),
                column: Some("doing".into()), assignee: person("sara")?, due: due(0), labels: labels(&["Shell", "Bug"]), ..Default::default()
            }, &[])?;
            add("vinny", TaskIn {
                title: "Push release branch".into(),
                notes: Some("Build release/1.4, run the tests and push the branch. Pushes from agents go to Acme admins for approval.".into()),
                column: Some("review".into()), assignee: agent("Release agent"), due: due(0), labels: labels(&["High risk", "Waiting"]), ..Default::default()
            }, &[("priya", "I'll check the tag first."), ("vinny", "The agent will wait for the approval before it pushes.")])?;
            add("rahul", TaskIn {
                title: "Tab sleeping".into(),
                column: Some("done".into()), assignee: person("rahul")?, labels: labels(&["Verified"]), ..Default::default()
            }, &[])?;
            add("sara", TaskIn {
                title: "Require Board in the Acme template".into(),
                column: Some("done".into()), assignee: person("priya")?, labels: labels(&["Portal"]), ..Default::default()
            }, &[])?;
            Ok(())
        })
        .await
}

/// A tiny real package used for the demo approval queue.
pub fn standup_package() -> std::io::Result<Vec<u8>> {
    let manifest = json!({
        "schema": "mini.app/v1", "id": "dev.vinny.standup", "name": "Standup", "version": "0.1.0",
        "publisher": {"id": "vinny", "name": "Vinny"},
        "description": "Daily standup notes for a project, shared with the team.",
        "icon": "icon.svg", "category": "productivity",
        "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Standup", "slots": ["pane", "sidebar-panel"], "default": "pane"}],
        "capabilities": [{"id": "storage.kv", "reason": "Keep standup notes"}],
    });
    let manifest = serde_json::to_vec_pretty(&manifest).map_err(std::io::Error::other)?;
    let html = br#"<!doctype html><html><head><meta charset="utf-8"><title>Standup</title></head>
<body><main><h1>Standup</h1><label>Yesterday <textarea></textarea></label>
<label>Today <textarea></textarea></label><label>Blockers <textarea></textarea></label></main></body></html>"#;
    let icon = br#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="currentColor"><rect x="2.5" y="2.5" width="11" height="11" rx="2"/><path d="M5 6h6M5 8.5h6M5 11h3"/></svg>"#;
    scan::build_package(&[("manifest.json", &manifest), ("ui/index.html", html), ("icon.svg", icon)])
}

// ---------------------------------------------------------------- People → Network

/// The demo company chart: who, their title, who they report to.
const CHART: &[(&str, &str, Option<&str>)] = &[
    ("admin", "Founder", None),
    ("lena", "Head of Engineering", Some("admin")),
    ("priya", "Head of Support", Some("admin")),
    ("rahul", "Staff engineer", Some("lena")),
    ("sara", "Support lead", Some("priya")),
    ("vinny", "Engineer", Some("lena")),
];

const TRIAGE: usize = 0;
const NOTES: usize = 1;
const DIGEST: usize = 2;
const INVOICE: usize = 3;
const TESTS: usize = 4;

struct DemoBot {
    owner: &'static str,
    id: &'static str,
    name: &'static str,
    role: &'static str,
    accepts: AcceptsFrom,
    /// Works for Engineering (else for Support).
    engineering: bool,
}

const BOTS: [DemoBot; 5] = [
    DemoBot { owner: "lena", id: "triage", name: "Triage", role: "Sorts new support requests and routes them", accepts: AcceptsFrom::Org, engineering: false },
    DemoBot { owner: "rahul", id: "release-notes", name: "Release notes", role: "Writes what shipped in each release", accepts: AcceptsFrom::Org, engineering: true },
    DemoBot { owner: "priya", id: "standup-digest", name: "Standup digest", role: "Sums up each team's day", accepts: AcceptsFrom::Team, engineering: false },
    DemoBot { owner: "sara", id: "invoice-check", name: "Invoice check", role: "Checks invoices against contracts", accepts: AcceptsFrom::Team, engineering: false },
    DemoBot { owner: "vinny", id: "test-runner", name: "Test runner", role: "Runs the test suite on new changes", accepts: AcceptsFrom::Owner, engineering: true },
];

#[derive(Debug, Clone, Copy, PartialEq)]
enum Fate {
    Done,
    Failed,
    Running,
    Queued,
}

/// One bot task of the demo history. `done_h` is how many hours ago it ended; a parent is the lead bot's task it was split from.
#[derive(Debug)]
struct Job {
    bot: usize,
    title: String,
    fate: Fate,
    done_h: i64,
    parent: Option<usize>,
}

const HOUR_MS: i64 = 3_600_000;
/// Hour ranges that stay inside the score's windows (last 7 days, 8–30 days, 31–90 days).
const RECENT: (i64, i64) = (3, 165);
const MID: (i64, i64) = (180, 700);
const OLD: (i64, i64) = (760, 2100);

const CUSTOMERS: [&str; 6] = ["Northwind", "Globex", "Initech", "Hooli", "Soylent", "Vandelay"];
const VERSIONS: [&str; 5] = ["2.4", "2.3", "2.2", "2.1", "2.0"];
const TOPICS: [&str; 9] = [
    "Route the login loop on Safari to Engineering",
    "Sort the refund request from a Pro customer",
    "Tag the upload failure report as a bug",
    "Send the SSO question to Billing",
    "Route the export timeout to Engineering",
    "Sort the dark mode feature request",
    "Answer the data residency question",
    "Escalate the outage report to the on-call",
    "Tag the duplicate crash report",
];
const DIGESTS: [&str; 4] = [
    "Summarise Support's day",
    "Summarise Engineering's day",
    "Post the standup digest for the Mini 1.4 team",
    "Sum up yesterday's open escalations",
];
const NOTES_OWN: [&str; 4] = [
    "Write the release notes for the browser",
    "Update the changelog for the updater",
    "Draft the upgrade guide for portal accounts",
    "Proofread the announcement post",
];
const TESTS_OWN: [&str; 4] = [
    "Run the full test suite on main",
    "Run the parity tests on Windows",
    "Run the browser tests on the reader-mode branch",
    "Run the updater tests on the release branch",
];

/// `n` ages in hours spread over `lo..hi`, newest first, off any regular grid so the days are not stacked.
fn spread(n: usize, lo: i64, hi: i64) -> Vec<i64> {
    let step = ((hi - lo) / n.max(1) as i64).max(1);
    (0..n as i64).map(|i| lo + i * step + (i * 5 + 3) % step).collect()
}

fn add(jobs: &mut Vec<Job>, bot: usize, title: impl Into<String>, fate: Fate, done_h: i64, parent: Option<usize>) -> usize {
    jobs.push(Job { bot, title: title.into(), fate, done_h, parent });
    jobs.len() - 1
}

/// Triage is the busy lead (about Lead level, trusted, hands work to Release notes and Standup digest), Release notes and
/// Standup digest are steady, Invoice check fails often, Test runner has not worked in a month. A parent always comes before
/// the subtasks split from it.
fn network_jobs() -> Vec<Job> {
    let mut jobs = Vec::new();
    let (mut asks, mut tickets) = (0usize, 0usize);

    // Triage: 74 finished, of which 19 were split to other bots (13 to Release notes, 6 to Standup digest).
    for (count, (lo, hi), to_notes, to_digest) in [(12usize, RECENT, 3usize, 2usize), (22, MID, 4, 2), (40, OLD, 6, 2)] {
        for (i, age) in spread(count, lo, hi).into_iter().enumerate() {
            asks += 1;
            tickets += 1;
            if i < to_notes {
                let v = VERSIONS[asks % VERSIONS.len()];
                let c = CUSTOMERS[asks % CUSTOMERS.len()];
                let parent = add(&mut jobs, TRIAGE, format!("Reply to {c}: what shipped in {v}?"), Fate::Done, age, None);
                let ask = match asks % 4 {
                    0 => format!("Which fixes shipped in {v}?"),
                    1 => format!("List the breaking changes in {v}"),
                    2 => format!("What changed in the updater in {v}?"),
                    _ => format!("Which {v} fixes touch the browser?"),
                };
                add(&mut jobs, NOTES, ask, Fate::Done, age + 1, Some(parent));
            } else if i < to_notes + to_digest {
                let c = CUSTOMERS[asks % CUSTOMERS.len()];
                let parent = add(&mut jobs, TRIAGE, format!("Tell {c} how Support did this week"), Fate::Done, age, None);
                add(&mut jobs, DIGEST, DIGESTS[asks % 2], Fate::Done, age + 1, Some(parent));
            } else {
                add(&mut jobs, TRIAGE, format!("{} (#{})", TOPICS[tickets % TOPICS.len()], 4100 + tickets), Fate::Done, age, None);
            }
        }
    }
    add(&mut jobs, TRIAGE, format!("{} (#4097)", TOPICS[3]), Fate::Failed, 430, None);
    add(&mut jobs, TRIAGE, format!("{} (#4031)", TOPICS[1]), Fate::Failed, 1500, None);
    // In flight: one split to Release notes that is running, one to Standup digest that waits in the queue.
    let parent = add(&mut jobs, TRIAGE, "Reply to Globex: what shipped in 2.4?", Fate::Running, 0, None);
    add(&mut jobs, NOTES, "Which fixes shipped in 2.4?", Fate::Running, 0, Some(parent));
    let parent = add(&mut jobs, TRIAGE, "Tell Initech how Support did today", Fate::Running, 0, None);
    add(&mut jobs, DIGEST, "Summarise Support's day", Fate::Queued, 0, Some(parent));

    // Release notes' own work.
    for (count, (lo, hi), tag) in [(3usize, RECENT, 0usize), (6, MID, 1), (8, OLD, 2)] {
        for (i, age) in spread(count, lo, hi).into_iter().enumerate() {
            add(&mut jobs, NOTES, NOTES_OWN[(i + tag) % NOTES_OWN.len()], Fate::Done, age, None);
        }
    }
    add(&mut jobs, NOTES, "Write the release notes for the updater", Fate::Failed, 450, None);

    // Standup digest: a digest every day, and four of its tasks hand a contract check to Invoice check.
    for (count, (lo, hi), tag) in [(6usize, RECENT, 0usize), (8, MID, 1), (6, OLD, 2)] {
        for (i, age) in spread(count, lo, hi).into_iter().enumerate() {
            if tag > 0 && i < 2 {
                let fate = if tag == 1 && i == 1 { Fate::Failed } else { Fate::Done };
                let c = CUSTOMERS[(i + tag * 2) % CUSTOMERS.len()];
                let parent = add(&mut jobs, DIGEST, "Check this month's invoices against contracts", Fate::Done, age, None);
                add(&mut jobs, INVOICE, format!("Check invoice INV-{} against the {c} contract", 2040 + i + tag * 7), fate, age + 1, Some(parent));
            } else {
                add(&mut jobs, DIGEST, DIGESTS[(i + tag) % DIGESTS.len()], Fate::Done, age, None);
            }
        }
    }
    add(&mut jobs, DIGEST, "Sum up the week's escalations", Fate::Failed, 470, None);

    // Invoice check: wrong about as often as it is right lately.
    for (age, fate) in [(6, Fate::Done), (40, Fate::Failed), (210, Fate::Done), (330, Fate::Done), (560, Fate::Done), (1900, Fate::Failed), (820, Fate::Done), (1250, Fate::Done), (1800, Fate::Done)] {
        let c = CUSTOMERS[age as usize % CUSTOMERS.len()];
        add(&mut jobs, INVOICE, format!("Flag price differences on the {c} renewal"), fate, age, None);
    }

    // Test runner: busy two to three months ago, nothing since. Its runs fed Release notes' write-ups.
    for (age, fate) in [(1010, Fate::Done), (1300, Fate::Done), (1700, Fate::Done), (1500, Fate::Failed)] {
        let v = VERSIONS[(age as usize / 400) % VERSIONS.len()];
        let parent = add(&mut jobs, TESTS, format!("Run the suite on the {v} release branch"), Fate::Done, age, None);
        add(&mut jobs, NOTES, format!("Add the test results to the {v} release notes"), fate, age + 1, Some(parent));
    }
    for (i, age) in [800i64, 1100, 1650, 1950].into_iter().enumerate() {
        add(&mut jobs, TESTS, TESTS_OWN[i], Fate::Done, age, None);
    }
    add(&mut jobs, TESTS, "Run the browser tests on Safari", Fate::Failed, 1250, None);
    jobs
}

/// Titles and reporting lines, the bots people own, and what those bots did together, so People → Network shows a company at
/// work. Written straight to the store because the task history needs its own dates; the chart and owners follow the
/// services' rules (Lena is a member, so she can manage people and own a bot). Runs once: nothing happens when Triage is
/// already registered, and a title or manager someone set is left as it is.
async fn seed_network(
    s: &PortalState,
    op: &User,
    org_id: &str,
    eng_id: &str,
    support_id: &str,
    users: &std::collections::HashMap<&'static str, User>,
) -> MiniResult<()> {
    let mut ids: std::collections::HashMap<&'static str, String> = users.iter().map(|(k, u)| (*k, u.id.clone())).collect();
    ids.insert("admin", op.id.clone());
    let (org_id, eng_id, support_id, op) = (org_id.to_string(), eng_id.to_string(), support_id.to_string(), op.clone());
    s.store
        .write(move |tx| {
            let id_of = |k: &str| ids.get(k).cloned().ok_or_else(|| MiniError::internal(format!("seed user {k} missing")));
            for (who, title, boss) in CHART {
                let Some(mut m) = tx.org_member(&org_id, &id_of(who)?)? else { continue };
                if m.title.is_none() && m.manager_user_id.is_none() {
                    m.title = Some((*title).to_string());
                    m.manager_user_id = boss.map(id_of).transpose()?;
                    tx.upsert_org_member(&m)?;
                }
            }

            let address = |b: &DemoBot| Address::bot(&ids[b.owner], b.id).ok_or_else(|| MiniError::internal("seed bot address"));
            if tx.bot_member(&org_id, &address(&BOTS[TRIAGE])?)?.is_some() {
                return Ok(());
            }
            let now = mini_contract::now_ms();
            let support = Some(support_id.clone());
            let eng = Some(eng_id.clone());
            for b in &BOTS {
                tx.put_bot_member(&BotMember {
                    org_id: org_id.clone(),
                    address: address(b)?,
                    owner_user_id: ids[b.owner].clone(),
                    name: b.name.into(),
                    role: b.role.into(),
                    accepts_from: b.accepts,
                    workspace_id: if b.engineering { eng.clone() } else { support.clone() },
                    created_at: now - 100 * 24 * HOUR_MS,
                    updated_at: now - 100 * 24 * HOUR_MS,
                    colleagues: StartRule::Start,
                })?;
            }

            // A bot's tasks sit on the board of the workspace it works for (not the Mini 1.4 board, which shows the team's own).
            let mut board_of = |workspace: &str| -> MiniResult<Board> {
                if tx.board_by_key(workspace)?.is_none() {
                    let scope = ScopeRef::Workspace(workspace.to_string());
                    let made = tasks::create_task(tx, &op, &scope, TaskIn { title: "Board".into(), ..Default::default() })?;
                    if let Some(id) = made["task"]["id"].as_str() {
                        tx.delete_task(id)?;
                    }
                }
                tx.board_by_key(workspace)?.ok_or_else(|| MiniError::internal("seed board missing"))
            };
            let support_board = board_of(&support_id)?;
            let eng_board = board_of(&eng_id)?;

            let jobs = network_jobs();
            let mut content: Vec<std::collections::BTreeSet<Writer>> = Vec::new();
            let mut task_ids: Vec<String> = Vec::new();
            for (i, j) in jobs.iter().enumerate() {
                let bot = &BOTS[j.bot];
                let board = if bot.engineering { &eng_board } else { &support_board };
                let (created_at, updated_at) = match j.fate {
                    Fate::Running => (now - 3 * HOUR_MS, now - 20 * 60_000),
                    Fate::Queued => (now - 50 * 60_000, now - 50 * 60_000),
                    Fate::Done | Fate::Failed => {
                        let end = now - j.done_h * HOUR_MS;
                        (end - (1 + j.done_h % 4) * HOUR_MS, end)
                    }
                };
                let host = Some(format!("dev_{}", bot.owner));
                let claimed_at = Some(if j.fate == Fate::Running { now - 20 * 60_000 } else { created_at + 60_000 });
                let work = match j.fate {
                    Fate::Queued => TaskWork { state: WorkState::Queued, wait: None, host: None, claimed_at: None, error: None, held: None, deferred_until: None },
                    Fate::Running => TaskWork { state: WorkState::Running, wait: None, host, claimed_at, error: None, held: None, deferred_until: None },
                    Fate::Done => TaskWork { state: WorkState::Done, wait: None, host, claimed_at, error: None, held: None, deferred_until: None },
                    Fate::Failed => TaskWork { state: WorkState::Failed, wait: None, host, claimed_at, error: Some(WorkError::RunFailed), held: None, deferred_until: None },
                };
                let (created_by, assigned_by, writers) = match j.parent {
                    Some(p) => {
                        let lead = &BOTS[jobs[p].bot];
                        let lead_addr = address(lead)?;
                        let mut w = content[p].clone();
                        w.insert(Writer::By(lead_addr.clone()));
                        (ids[lead.owner].clone(), lead_addr, w)
                    }
                    None => {
                        let me = Address::user(&ids[bot.owner]).ok_or_else(|| MiniError::internal("seed user address"))?;
                        (ids[bot.owner].clone(), me.clone(), std::collections::BTreeSet::from([Writer::By(me)]))
                    }
                };
                let id = mini_contract::new_id("tsk");
                tx.insert_task(&TaskRow {
                    id: id.clone(),
                    board_id: board.id.clone(),
                    org_id: org_id.clone(),
                    workspace_id: board.workspace_id.clone(),
                    project_id: board.project_id.clone(),
                    title: j.title.clone(),
                    notes: String::new(),
                    column_id: match j.fate {
                        Fate::Done => "done",
                        Fate::Failed => "review",
                        Fate::Running => "doing",
                        Fate::Queued => "todo",
                    }
                    .into(),
                    position: i as i64,
                    assignee: Some(address(bot)?),
                    assignee_label: Some(bot.name.into()),
                    due: None,
                    milestone_id: None,
                    labels: Vec::new(),
                    created_by,
                    via: None,
                    created_at,
                    updated_at,
                    updated_by: ids[bot.owner].clone(),
                    fields: serde_json::Map::new(),
                    risk: Risk::Low,
                    approval_status: "none".into(),
                    approved_by: None,
                    approved_at: None,
                    work: Some(work),
                    assigned_by: Some(assigned_by),
                    assigned_via: false,
                    assigned_app: None,
                    parent_id: j.parent.map(|p| task_ids[p].clone()),
                    content_by: writers.clone(),
                })?;
                task_ids.push(id);
                content.push(writers);
            }
            Ok(())
        })
        .await
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A bot's score as the Network view reads it: 2 a finished task in the last 7 days, 1 in 8–30 days, ½ in 31–90 days, ½ for a
    /// finished task handed on, −2 a failed one. Also (done in 90 days, failed in 90 days, done in 30 days).
    fn score(jobs: &[Job], bot: usize) -> (f64, usize, usize, usize) {
        let (mut value, mut done, mut failed, mut done30) = (0.0, 0, 0, 0);
        for j in jobs.iter().filter(|j| j.bot == bot) {
            match j.fate {
                Fate::Done => {
                    done += 1;
                    done30 += usize::from(j.done_h < 720);
                    value += if j.done_h < 168 { 2.0 } else if j.done_h < 720 { 1.0 } else { 0.5 };
                }
                Fate::Failed => {
                    failed += 1;
                    value -= 2.0;
                }
                Fate::Running | Fate::Queued => {}
            }
        }
        let handed = jobs.iter().filter(|c| c.fate == Fate::Done && c.parent.is_some_and(|p| jobs[p].bot == bot)).count();
        (value + handed as f64 / 2.0, done, failed, done30)
    }

    #[test]
    fn the_demo_history_gives_each_bot_the_standing_it_is_meant_to_show() {
        let jobs = network_jobs();
        assert!(jobs.iter().enumerate().all(|(i, j)| j.parent.is_none_or(|p| p < i)), "a parent comes first");

        let (value, done, failed, done30) = score(&jobs, TRIAGE);
        assert!((60.0..100.0).contains(&value), "Triage is a Lead, not a Principal: {value}");
        assert!((done + 1) * 100 >= 90 * (done + failed + 2) && done30 >= 8, "Triage is trusted and busy");

        let (_, done, failed, done30) = score(&jobs, INVOICE);
        assert!(done30 > 0, "Invoice check still works");
        assert!((done + 1) * 100 < 75 * (done + failed + 2), "Invoice check is weak: {done} done, {failed} failed");

        let tests = jobs.iter().filter(|j| j.bot == TESTS);
        assert!(tests.clone().all(|j| j.done_h >= 744) && tests.count() > 5, "Test runner has been quiet for over 30 days");
    }

    #[test]
    fn the_demo_history_has_the_delegations_the_view_draws() {
        let jobs = network_jobs();
        let split = |from: usize, to: usize, fate: Fate| {
            jobs.iter().filter(|j| j.bot == to && j.fate == fate && j.parent.is_some_and(|p| jobs[p].bot == from)).count()
        };
        assert_eq!(split(TRIAGE, NOTES, Fate::Done), 13);
        assert_eq!(split(TRIAGE, NOTES, Fate::Running), 1);
        assert_eq!(split(TRIAGE, DIGEST, Fate::Queued), 1);
        assert!(split(TRIAGE, DIGEST, Fate::Done) >= 3);
        assert_eq!(split(DIGEST, INVOICE, Fate::Running) + split(DIGEST, INVOICE, Fate::Queued), 0, "Standup digest → Invoice check is idle");
        assert!(split(DIGEST, INVOICE, Fate::Done) >= 3);
        assert!(split(TESTS, NOTES, Fate::Done) >= 3);
    }
}
