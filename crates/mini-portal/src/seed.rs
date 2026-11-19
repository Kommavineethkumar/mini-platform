//! `--seed-demo`: builds the Acme demo through the same service functions the API uses
//! (register, invites, workspaces, publish, templates). Running it twice changes nothing.

use crate::http::{hash_password, publish_bytes, PortalState};
use crate::model::*;
use crate::service::{self, admin, orgs, packages};
use crate::appconfig::{self, Level};
use crate::boardcfg::TEAMBOARD_ID;
use crate::boardtpl::{self, ApplyIn};
use crate::tasks::{self, AssigneeIn, CommentIn, ScopeRef, TaskIn, TaskPatch};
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
    Person { key: "lena", name: "Lena Fischer", role: OrgRole::Guest, workspaces: &["support"] },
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
        let input = packages::PublishIn { scope_kind: ScopeKind::Public, scope_id: None, availability: Availability::Available };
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
            let ws = |tx: &mut dyn crate::store::Tx, slug: &str, name: &str| -> MiniResult<Workspace> {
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
            let set = |tx: &mut dyn crate::store::Tx, scope: MemberScope, id: &str, user: &str, role: &str| -> MiniResult<()> {
                let mut members: Vec<orgs::MemberIn> = tx
                    .scope_members(scope, id)?
                    .into_iter()
                    .filter(|m| m.user_id != user)
                    .map(|m| orgs::MemberIn { user_id: m.user_id, role: m.role })
                    .collect();
                if tx.scope_member_role(scope, id, user)?.as_deref() == Some(role) {
                    return Ok(());
                }
                members.push(orgs::MemberIn { user_id: user.into(), role: role.into() });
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
        "Require Team board in the Acme template" => json!({"Type": "Feature", "Priority": "Medium", "Story points": 2, "Sprint": "Sprint 41", "Component": ["Backend"]}),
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
                title: "Require Team board in the Acme template".into(),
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
