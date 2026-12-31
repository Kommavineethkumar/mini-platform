//! `skills.write` (`check` and `save`): who may call, what a save refuses, and the file it leaves. The caller is the
//! Agent's own window, installed as the bundled catalogue installs it (id `dev.mini.agent`, source `local`); the
//! bundled package itself is not used because it needs `packages/` to be built and does not declare the capability yet.

use super::*;
use crate::{caps, HostBuilder};
use mini_contract::{Actor, CapOutput, Grant, InstalledApp, Rule, RuleDecision, Scope, ScopeKind};
use mini_store::TokenKind;

const AGENT: &str = "dev.mini.agent";
const DESCRIPTION: &str = "Show a before and after of design changes (side by side)";

struct Fx {
    dir: tempfile::TempDir,
    host: crate::Host,
}

fn fixture() -> Fx {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap();
    host.state
        .store
        .workspace_insert(&mini_store::LocalWorkspace { id: "local:ws_home".into(), name: "Home".into(), folder: None, created_at: 1 })
        .unwrap();
    host.state
        .store
        .account_upsert(&mini_store::AccountRow {
            id: "acct_1".into(),
            portal_url: "https://portal.example".into(),
            user: json!({ "id": "u_1", "email": "a@example.com", "name": "A" }),
            me: json!({ "orgs": [{ "id": "org_b", "name": "B", "role": "member", "workspaces": [
                { "id": "ws_b", "name": "Team B", "role": "member", "projects": [] }
            ] }] }),
            status: "online".into(),
            token_item: None,
            created_at: 1,
            updated_at: 1,
        })
        .unwrap();
    Fx { dir, host }
}

fn here() -> Context {
    Context { workspace: "local:ws_home".into(), ..Default::default() }
}

/// An installed app that declares `skills.write` and, when `granted`, holds the grant.
fn install(fx: &Fx, id: &str, source: &str, granted: bool, skills: Option<&str>) -> InstalledApp {
    let mut manifest = crate::dispatch::blank_manifest();
    manifest.id = id.into();
    manifest.name = id.into();
    manifest.version = "1.0.0".into();
    manifest.skills = skills.map(Into::into);
    manifest.capabilities = vec![mini_contract::CapabilityRequest { id: "skills.write".into(), reason: "x".into(), constraints: Default::default() }];
    let app = InstalledApp {
        id: id.into(),
        version: "1.0.0".into(),
        manifest: manifest.into(),
        scope: Scope { kind: ScopeKind::User, id: None },
        enabled: true,
        required: false,
        source: source.into(),
        sha256: "fixture".into(),
        installed_at: 1,
        dir: fx.dir.path().join(id),
    };
    fx.host.state.store.app_upsert(&app).unwrap();
    if granted {
        fx.host
            .state
            .store
            .grant_insert(&Grant {
                id: format!("grant-{id}"),
                app_id: id.into(),
                capability: "skills.write".into(),
                constraints: json!({}),
                scope: app.scope.clone(),
                decision: RuleDecision::Allow,
                granted_by: "user".into(),
                created_at: 1,
                expires_at: None,
            })
            .unwrap();
    }
    app
}

fn window(app_id: &str) -> Actor {
    Actor::App { app_id: app_id.into() }
}

fn agent_fx() -> Fx {
    let fx = fixture();
    install(&fx, AGENT, "local", true, None);
    fx
}

async fn call_as(fx: &Fx, actor: Actor, app_id: &str, ctx: Context, op: &str, args: Value) -> MiniResult<Value> {
    match caps::call(&fx.host.state, actor, app_id.into(), Some(ctx), "skills.write", op, args).await? {
        CapOutput::Json(v) => Ok(v),
        CapOutput::Stream(_) => panic!("unexpected stream"),
    }
}

async fn save_args(fx: &Fx, args: Value) -> MiniResult<Value> {
    call_as(fx, window(AGENT), AGENT, here(), "save", args).await
}

async fn save(fx: &Fx, name: &str, description: &str, body: &str) -> MiniResult<Value> {
    save_args(fx, json!({ "name": name, "description": description, "body": body })).await
}

fn skills_dir(fx: &Fx) -> std::path::PathBuf {
    fx.host.state.profile.join("skills")
}

fn folders(fx: &Fx) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(skills_dir(fx))
        .map(|rd| rd.filter_map(Result::ok).map(|e| e.file_name().to_string_lossy().to_string()).collect())
        .unwrap_or_default();
    names.sort();
    names
}

fn put(fx: &Fx, dir: &str, text: &str) {
    let p = skills_dir(fx).join(dir);
    std::fs::create_dir_all(&p).unwrap();
    std::fs::write(p.join("SKILL.md"), text).unwrap();
}

fn reason(e: &MiniError) -> Option<&str> {
    e.detail.as_ref().and_then(|d| d.get("reason")).and_then(Value::as_str)
}

#[tokio::test]
async fn save_writes_a_listed_profile_skill() {
    let fx = agent_fx();
    let out = save(&fx, "before-after", DESCRIPTION, "  1. Take both screenshots.\n2. Put them side by side.  \n").await.unwrap();
    assert_eq!(out["id"], "profile:before-after");
    assert_eq!((out["name"].as_str(), out["source"].as_str()), (Some("before-after"), Some("profile")));
    assert_eq!(out["description"], DESCRIPTION);
    let text = std::fs::read_to_string(skills_dir(&fx).join("before-after/SKILL.md")).unwrap();
    assert_eq!(
        text,
        format!("---\nname: before-after\ndescription: {DESCRIPTION}\n---\n\n1. Take both screenshots.\n2. Put them side by side.\n")
    );
    assert_eq!(out["bytes"], text.len());
    let listed = list_json(&fx.host.state, &here()).unwrap();
    let hit = listed["skills"].as_array().unwrap().iter().find(|s| s["id"] == "profile:before-after").unwrap();
    assert_eq!(hit["description"], DESCRIPTION);
    let read = read_json(&fx.host.state, &here(), "profile:before-after").unwrap();
    assert_eq!(read["body"], "1. Take both screenshots.\n2. Put them side by side.");
}

#[tokio::test]
async fn save_creates_missing_skills_folder() {
    let fx = agent_fx();
    assert!(!skills_dir(&fx).exists());
    save(&fx, "first", "A first skill", "Do it.").await.unwrap();
    assert_eq!(folders(&fx), ["first"]);
}

#[tokio::test]
async fn save_refuses_existing_name() {
    let fx = agent_fx();
    put(&fx, "triage", "---\nname: triage\ndescription: mine\n---\nMine.");
    let e = save(&fx, "triage", "Another", "Body.").await.unwrap_err();
    assert_eq!((e.code, reason(&e)), (ErrorCode::Conflict, Some("name_taken")));
    assert_eq!(folders(&fx), ["triage"]);
    assert_eq!(std::fs::read_to_string(skills_dir(&fx).join("triage/SKILL.md")).unwrap(), "---\nname: triage\ndescription: mine\n---\nMine.");
}

#[tokio::test]
async fn a_folder_left_empty_by_a_cut_short_save_does_not_take_its_name() {
    let fx = agent_fx();
    std::fs::create_dir_all(skills_dir(&fx).join("triage")).unwrap();
    save(&fx, "triage", "Sorts the inbox", "Body.").await.unwrap();
    assert_eq!(folders(&fx), ["triage"]);
    assert!(std::fs::read_to_string(skills_dir(&fx).join("triage/SKILL.md")).unwrap().trim_end().ends_with("Body."));
}

#[tokio::test]
async fn a_folder_with_other_files_keeps_its_name() {
    let fx = agent_fx();
    std::fs::create_dir_all(skills_dir(&fx).join("triage")).unwrap();
    std::fs::write(skills_dir(&fx).join("triage/notes.txt"), "Mine.").unwrap();
    let e = save(&fx, "triage", "Another", "Body.").await.unwrap_err();
    assert_eq!((e.code, reason(&e)), (ErrorCode::Conflict, Some("name_taken")));
    assert!(!skills_dir(&fx).join("triage/SKILL.md").exists());
}

#[tokio::test]
async fn save_refuses_name_differing_only_by_case() {
    let fx = agent_fx();
    put(&fx, "Triage", "Mine.");
    let e = save(&fx, "triage", "Another", "Body.").await.unwrap_err();
    assert_eq!((e.code, reason(&e)), (ErrorCode::Conflict, Some("name_taken")));
    assert_eq!(folders(&fx), ["Triage"]);
}

#[tokio::test]
async fn save_refuses_name_declared_by_another_folder() {
    let fx = agent_fx();
    put(&fx, "a-old", "---\nname: triage\n---\nMine.");
    let e = save(&fx, "triage", "Another", "Body.").await.unwrap_err();
    assert_eq!((e.code, reason(&e)), (ErrorCode::Conflict, Some("name_taken")));
    assert_eq!(folders(&fx), ["a-old"]);
}

#[tokio::test]
async fn save_refuses_name_of_a_visible_app_skill() {
    let fx = agent_fx();
    let app = install(&fx, "dev.test.reports", "file", true, Some("skills/"));
    let p = app.dir.join("skills/weekly");
    std::fs::create_dir_all(&p).unwrap();
    std::fs::write(p.join("SKILL.md"), "---\nname: weekly\n---\nApp text.").unwrap();
    let e = save(&fx, "weekly", "Mine", "Body.").await.unwrap_err();
    assert_eq!((e.code, reason(&e)), (ErrorCode::Conflict, Some("name_taken")));
    assert!(folders(&fx).is_empty());
}

#[tokio::test]
async fn save_refuses_bad_name() {
    let fx = agent_fx();
    for name in ["Before After", "", &"a".repeat(65), "../x", "a/b"] {
        let e = save(&fx, name, "A description", "Body.").await.unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidInput, "{name:?}");
    }
    let e = save_args(&fx, json!({ "description": "A description", "body": "Body." })).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput, "a missing name");
    assert!(folders(&fx).is_empty());
}

#[tokio::test]
async fn save_refuses_multiline_description() {
    let fx = agent_fx();
    for d in ["one\ntwo", "one\r\ntwo", "tab\there"] {
        let e = save(&fx, "multi", d, "Body.").await.unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidInput, "{d:?}");
    }
    assert!(folders(&fx).is_empty());
}

#[tokio::test]
async fn save_refuses_description_needing_quotes() {
    let fx = agent_fx();
    for d in ["\"x", "x\"", "'x'", "a: b", "[x]", "{x}", "`x`", "a #b", "#x", "- x", "& x", "* x", "! x", "| x", "> x", "@x", "%x", "? x", ", x"] {
        let e = save(&fx, "quoted", d, "Body.").await.unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidInput, "{d:?}");
    }
    assert!(folders(&fx).is_empty());
}

#[tokio::test]
async fn save_refuses_blank_or_long_description() {
    let fx = agent_fx();
    let e = save(&fx, "long", &"d".repeat(301), "Body.").await.unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
    for d in ["", "   "] {
        let e = save(&fx, "blank", d, "Body.").await.unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidInput, "{d:?}");
    }
    assert!(folders(&fx).is_empty());
    // the limit itself is fine, counted in characters
    save(&fx, "edge", &"d".repeat(300), "Body.").await.unwrap();
    save(&fx, "wide", &"é".repeat(300), "Body.").await.unwrap();
}

#[tokio::test]
async fn save_refuses_oversize_body() {
    let fx = agent_fx();
    let e = save(&fx, "big", "A description", &"x".repeat(MAX_FILE_BYTES as usize + 1)).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
    // the header counts toward the file: a body of exactly 64 KB is too big once the header is added
    let e = save(&fx, "big", "A description", &"x".repeat(MAX_FILE_BYTES as usize)).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
    assert!(folders(&fx).is_empty());
    save(&fx, "fits", "A description", &"x".repeat(MAX_FILE_BYTES as usize - 200)).await.unwrap();
    assert!(read_json(&fx.host.state, &here(), "profile:fits").is_ok());
}

#[tokio::test]
async fn save_refuses_blank_body() {
    let fx = agent_fx();
    for body in ["", "  \n\t "] {
        let e = save(&fx, "blank", "A description", body).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidInput, "{body:?}");
    }
    let e = save_args(&fx, json!({ "name": "blank", "description": "A description" })).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput, "a missing body");
    assert!(folders(&fx).is_empty());
}

#[tokio::test]
async fn save_refuses_the_101st_skill() {
    let fx = agent_fx();
    for n in 0..MAX_PER_SOURCE {
        put(&fx, &format!("skill_{n:03}"), "Text.");
    }
    let e = save(&fx, "one-more", "A description", "Body.").await.unwrap_err();
    assert_eq!((e.code, reason(&e)), (ErrorCode::Conflict, Some("limit_reached")));
    assert_eq!(folders(&fx).len(), MAX_PER_SOURCE);
    assert!(!skills_dir(&fx).join("one-more").exists());
}

#[tokio::test]
async fn the_100th_skill_is_saved() {
    let fx = agent_fx();
    for n in 0..MAX_PER_SOURCE - 1 {
        put(&fx, &format!("skill_{n:03}"), "Text.");
    }
    // a folder that is not a skill does not count
    std::fs::create_dir_all(skills_dir(&fx).join("not-a-skill")).unwrap();
    save(&fx, "last-one", "A description", "Body.").await.unwrap();
    assert!(skills_dir(&fx).join("last-one/SKILL.md").is_file());
}

#[cfg(unix)]
#[tokio::test]
async fn save_refuses_symlinked_skills_folder() {
    let fx = agent_fx();
    let elsewhere = fx.dir.path().join("elsewhere");
    std::fs::create_dir_all(&elsewhere).unwrap();
    std::fs::create_dir_all(fx.host.state.profile.as_path()).unwrap();
    std::os::unix::fs::symlink(&elsewhere, skills_dir(&fx)).unwrap();
    let e = save(&fx, "linked", "A description", "Body.").await.unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
    assert_eq!(std::fs::read_dir(&elsewhere).unwrap().count(), 0, "nothing is written through the link");
}

#[tokio::test]
async fn failed_save_leaves_no_folder() {
    let fx = agent_fx();
    put(&fx, "keep", "Text.");
    let before = folders(&fx);
    for (name, d, body) in [
        ("Bad Name", "ok", "Body."),
        ("fine-name", "a: b", "Body."),
        ("fine-name", "ok", ""),
        ("keep", "ok", "Body."),
    ] {
        assert!(save(&fx, name, d, body).await.is_err());
        assert_eq!(folders(&fx), before, "{name}");
    }
    // a refused name does not block it afterwards
    save(&fx, "fine-name", "ok", "Body.").await.unwrap();
    assert_eq!(folders(&fx), ["fine-name", "keep"]);
}

#[tokio::test]
async fn description_round_trips() {
    let fx = agent_fx();
    save(&fx, "round-trip", DESCRIPTION, "Body.").await.unwrap();
    let text = std::fs::read_to_string(skills_dir(&fx).join("round-trip/SKILL.md")).unwrap();
    let (fields, body) = parse_frontmatter(&text);
    assert_eq!(field(&fields, "description"), Some(DESCRIPTION));
    assert_eq!(field(&fields, "name"), Some("round-trip"));
    assert_eq!(body.trim(), "Body.");
    // runs of spaces are made single, as the reader would
    let out = save(&fx, "spaced", "a   b  c", "Body.").await.unwrap();
    assert_eq!(out["description"], "a b c");
}

#[tokio::test]
async fn a_body_that_looks_like_frontmatter_stays_in_the_body() {
    let fx = agent_fx();
    let body = "---\nname: other\n---\nStill the body.";
    let out = save(&fx, "tricky", "A description", body).await.unwrap();
    assert_eq!(out["name"], "tricky");
    let read = read_json(&fx.host.state, &here(), "profile:tricky").unwrap();
    assert_eq!(read["body"], body);
    assert_eq!(folders(&fx), ["tricky"]);
}

#[tokio::test]
async fn check_ok_for_agent_window() {
    let fx = agent_fx();
    let out = call_as(&fx, window(AGENT), AGENT, here(), "check", json!({})).await.unwrap();
    assert_eq!(out, json!({ "ok": true }));
    assert!(!skills_dir(&fx).exists(), "check writes nothing");
}

#[tokio::test]
async fn check_refused_when_not_granted() {
    let fx = fixture();
    install(&fx, AGENT, "local", false, None);
    let e = call_as(&fx, window(AGENT), AGENT, here(), "check", json!({})).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::CapabilityNotGranted);
    let e = save(&fx, "nope", "A description", "Body.").await.unwrap_err();
    assert_eq!(e.code, ErrorCode::CapabilityNotGranted);
    assert!(folders(&fx).is_empty());
}

#[tokio::test]
async fn check_refused_when_not_declared() {
    let fx = fixture();
    let mut app = install(&fx, AGENT, "local", true, None);
    std::sync::Arc::make_mut(&mut app.manifest).capabilities.clear();
    fx.host.state.store.app_upsert(&app).unwrap();
    let e = call_as(&fx, window(AGENT), AGENT, here(), "check", json!({})).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::CapabilityNotDeclared);
}

#[tokio::test]
async fn save_refused_for_other_app() {
    let fx = agent_fx();
    // declares and is granted the capability, and is first party, but is not the Agent
    install(&fx, "dev.mini.notes", "local", true, None);
    // has the Agent's id and the grant, but did not come from Mini (the host already treats it as turned off; the
    // caller test itself is covered for every source in `the_caller_test_is_the_agents_own_window_in_a_personal_context`)
    let fx2 = fixture();
    install(&fx2, AGENT, "file", true, None);
    for (fx, id) in [(&fx, "dev.mini.notes"), (&fx2, AGENT)] {
        for op in ["check", "save"] {
            let args = json!({ "name": "planted", "description": "A description", "body": "Body." });
            let e = call_as(fx, window(id), id, here(), op, args).await.unwrap_err();
            assert_eq!(e.code, ErrorCode::Forbidden, "{id} {op}");
            assert!(id == AGENT || e.message.contains("Only Mini Agent"), "refused by the caller test: {}", e.message);
        }
        assert!(folders(fx).is_empty(), "{id}");
    }
}

fn pending_requests(fx: &Fx) -> usize {
    fx.host.state.store.request_list(Some(mini_contract::RequestStatus::Pending), 50).unwrap().len()
}

fn activity(fx: &Fx) -> Vec<mini_contract::ActivityEvent> {
    fx.host
        .state
        .store
        .activity_query(&mini_store::ActivityQuery { app_id: Some(AGENT.into()), limit: 50, ..Default::default() })
        .unwrap()
}

#[tokio::test]
async fn save_refused_from_a_run() {
    let fx = agent_fx();
    // even a rule that allows everything the run does cannot give it this
    fx.host
        .state
        .store
        .rule_insert(&Rule {
            id: "rule_allow_all".into(),
            actor_kind: "any".into(),
            action_pattern: "*".into(),
            r#where: "*".into(),
            decision: RuleDecision::Allow,
            scope: None,
            source: "local".into(),
            created_at: 1,
            expires_at: None,
            created_from: None,
            kind: None,
            risk: None,
            constraints: None,
        })
        .unwrap();
    let run = Actor::Agent { run_id: "run_1".into(), app_id: AGENT.into() };
    for op in ["check", "save"] {
        let args = json!({ "name": "from-a-run", "description": "A description", "body": "Body." });
        let e = call_as(&fx, run.clone(), AGENT, here(), op, args).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden, "{op}");
        assert!(e.message.contains("Only Mini Agent"), "refused by the caller test: {}", e.message);
    }
    assert!(folders(&fx).is_empty());
}

#[tokio::test]
async fn a_run_is_refused_before_any_approval_card() {
    let fx = agent_fx();
    // no rule and the default mode (ask): a Local call by a run would wait for the person's answer
    assert_eq!(fx.host.state.agent_mode(), "ask");
    let run = Actor::Agent { run_id: "run_1".into(), app_id: AGENT.into() };
    for op in ["check", "save"] {
        let args = json!({ "name": "from-a-run", "description": "A description", "body": "Body." });
        let refused = tokio::time::timeout(std::time::Duration::from_secs(5), call_as(&fx, run.clone(), AGENT, here(), op, args))
            .await
            .unwrap_or_else(|_| panic!("{op}: the run was held for an approval instead of being refused"));
        assert_eq!(refused.unwrap_err().code, ErrorCode::Forbidden, "{op}");
    }
    assert_eq!(pending_requests(&fx), 0, "no approval request for a call that always fails");
    assert!(folders(&fx).is_empty());
    // each refusal is logged once, by the one place that refuses it
    let refusals: Vec<_> = activity(&fx).into_iter().filter(|r| r.summary.starts_with("Refused skills.write.")).collect();
    assert_eq!(refusals.len(), 2, "{refusals:?}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_agents_run_token_is_refused_over_http() {
    let fx = fixture();
    install(&fx, AGENT, "local", true, None);
    let Fx { dir, host } = fx;
    let host = host.serve().await.unwrap();
    let post = |path: &'static str, token: String| {
        let url = format!("{}/api/v1/cap/skills.write/{path}", host.url());
        async move {
            let body = (serde_json::to_vec(&json!({ "name": "from-a-run", "description": "A description", "body": "Body." })).unwrap(), "application/json".to_string());
            let r = crate::portal::request("POST", url, Some(token), Some(body)).await.unwrap();
            (r.status, serde_json::from_slice::<Value>(&r.body).unwrap_or(Value::Null))
        }
    };
    let (run, _) = host.state.mint_token(TokenKind::AgentRun, Some(AGENT), None, json!({ "runId": "run_1" }), None).unwrap();
    for op in ["check", "save"] {
        let (status, v) = post(op, run.clone()).await;
        assert_eq!((status, v["error"]["code"].as_str()), (403, Some("forbidden")), "{op}: {v}");
    }
    assert!(!host.state.profile.join("skills").exists(), "nothing was written");
    // the window's own token is let through, so the refusals above are about the run
    let (window, _) = host.state.mint_token(TokenKind::App, Some(AGENT), None, json!({}), None).unwrap();
    let (status, v) = post("check", window).await;
    assert_eq!((status, v["ok"].as_bool()), (200, Some(true)), "{v}");
    drop(dir);
}

#[tokio::test]
async fn save_refused_in_org_context() {
    let fx = agent_fx();
    let org = Context { account: Some("acct_1".into()), org: Some("org_b".into()), workspace: "acct_1/ws_b".into(), project: None };
    for op in ["check", "save"] {
        let args = json!({ "name": "team-thing", "description": "A description", "body": "Body." });
        let e = call_as(&fx, window(AGENT), AGENT, org.clone(), op, args).await.unwrap_err();
        assert_eq!((e.code, reason(&e)), (ErrorCode::Forbidden, Some("org_context")), "{op}");
    }
    assert!(folders(&fx).is_empty());
}

#[tokio::test]
async fn save_refused_from_a_remote_session() {
    let fx = agent_fx();
    for op in ["check", "save"] {
        let args = json!({ "name": "from-afar", "description": "A description", "body": "Body." });
        let e = caps::call_in(&fx.host.state, window(AGENT), AGENT.into(), Some(here()), "skills.write", op, args, Some("sess_1"), None).await.err().unwrap();
        assert_eq!((e.code, reason(&e)), (ErrorCode::Forbidden, Some("remote_session")), "{op}");
    }
    assert!(folders(&fx).is_empty());
}

fn personal(org: Option<&str>) -> Context {
    Context { org: org.map(Into::into), workspace: "local:ws_home".into(), ..Default::default() }
}

#[test]
fn the_caller_test_is_the_agents_own_window_in_a_personal_context() {
    let fx = fixture();
    let agent = install(&fx, AGENT, "local", true, None);
    assert!(check_caller_context(&agent, &window(AGENT), &personal(None), false).is_ok());
    for actor in [
        Actor::Agent { run_id: "run_1".into(), app_id: AGENT.into() },
        Actor::External { agent_id: "x".into(), name: "x".into() },
        window("dev.test.other"),
        Actor::User,
        Actor::System,
    ] {
        let e = check_caller_context(&agent, &actor, &personal(None), false).unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden, "{actor:?}");
    }
    for source in ["file", "dev", "portal:acct_1"] {
        let other = InstalledApp { source: source.into(), ..agent.clone() };
        assert_eq!(check_caller_context(&other, &window(AGENT), &personal(None), false).unwrap_err().code, ErrorCode::Forbidden, "{source}");
    }
    let renamed = InstalledApp { id: "dev.mini.notes".into(), ..agent.clone() };
    assert_eq!(check_caller_context(&renamed, &window("dev.mini.notes"), &personal(None), false).unwrap_err().code, ErrorCode::Forbidden);
    let e = check_caller_context(&agent, &window(AGENT), &personal(None), true).unwrap_err();
    assert_eq!((e.code, reason(&e)), (ErrorCode::Forbidden, Some("remote_session")));
    let e = check_caller_context(&agent, &window(AGENT), &personal(Some("org_b")), false).unwrap_err();
    assert_eq!((e.code, reason(&e)), (ErrorCode::Forbidden, Some("org_context")));
}

#[tokio::test]
async fn save_is_logged() {
    let fx = agent_fx();
    save(&fx, "logged", "A description", "Body.").await.unwrap();
    let e = save(&fx, "logged", "A description", "Body.").await.unwrap_err();
    assert_eq!(e.code, ErrorCode::Conflict);
    let rows = activity(&fx);
    let saves: Vec<_> = rows.iter().filter(|r| r.action.as_deref() == Some("cap:skills.write.save")).collect();
    assert_eq!(saves.len(), 2, "{rows:?}");
    assert!(saves.iter().all(|r| r.kind == "capability.call"));
    assert!(saves.iter().any(|r| r.result == "ok" && r.summary.contains("logged")));
    assert!(saves.iter().any(|r| r.result == "error"));
    assert!(rows.iter().all(|r| r.action.as_deref() != Some("cap:skills.write.check")), "a passing check is not logged");
}

#[tokio::test]
async fn the_log_never_holds_the_description_or_the_body() {
    let fx = agent_fx();
    // a saved one, a refused one (name taken), and a refused one (name invalid): each with its own distinctive text
    let texts = [("secret-one", "Description-marker-aaa", "Body-marker-aaa"), ("secret-one", "Description-marker-bbb", "Body-marker-bbb"), ("Not A Name", "Description-marker-ccc", "Body-marker-ccc")];
    for (name, description, body) in texts {
        let _ = save(&fx, name, description, body).await;
    }
    // and a refused one from a run, (logged at the early refusal)
    let run = Actor::Agent { run_id: "run_1".into(), app_id: AGENT.into() };
    let args = json!({ "name": "from-a-run", "description": "Description-marker-ddd", "body": "Body-marker-ddd" });
    call_as(&fx, run, AGENT, here(), "save", args).await.unwrap_err();
    let rows = activity(&fx);
    assert!(rows.iter().filter(|r| r.action.as_deref() == Some("cap:skills.write.save")).count() >= 4, "{rows:?}");
    // the whole row: summary, detail and everything else it carries
    let logged = serde_json::to_string(&rows).unwrap() + &format!("{rows:?}");
    for marker in ["Description-marker", "Body-marker"] {
        assert!(!logged.contains(marker), "{marker} is in the activity log: {logged}");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_saves_of_one_name_save_once() {
    let fx = agent_fx();
    for round in 0..20 {
        let name = format!("twin-{round}");
        let (a, b) = tokio::join!(save(&fx, &name, "A description", "First."), save(&fx, &name, "A description", "Second."));
        let (ok, err): (Vec<_>, Vec<_>) = [a, b].into_iter().partition(Result::is_ok);
        assert_eq!((ok.len(), err.len()), (1, 1), "{name}");
        let e = err.into_iter().next().unwrap().unwrap_err();
        assert_eq!((e.code, reason(&e)), (ErrorCode::Conflict, Some("name_taken")), "{name}");
        assert!(skills_dir(&fx).join(&name).join("SKILL.md").is_file());
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_saves_at_the_limit_save_once() {
    // the count check and the write are one step: with 99 saved, two different names cannot both get in
    for round in 0..10 {
        let fx = agent_fx();
        for n in 0..MAX_PER_SOURCE - 1 {
            put(&fx, &format!("skill_{n:03}"), "Text.");
        }
        let (a, b) = tokio::join!(save(&fx, "late-one", "A description", "First."), save(&fx, "late-two", "A description", "Second."));
        let (ok, err): (Vec<_>, Vec<_>) = [a, b].into_iter().partition(Result::is_ok);
        assert_eq!((ok.len(), err.len()), (1, 1), "round {round}");
        let e = err.into_iter().next().unwrap().unwrap_err();
        assert_eq!((e.code, reason(&e)), (ErrorCode::Conflict, Some("limit_reached")), "round {round}");
        assert_eq!(folders(&fx).len(), MAX_PER_SOURCE, "round {round}");
    }
}

#[tokio::test]
async fn an_unknown_operation_is_not_found() {
    let fx = agent_fx();
    let e = call_as(&fx, window(AGENT), AGENT, here(), "delete", json!({})).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::NotFound);
}

// ---- `update` and `reset` ----

const BUILT_IN: &str = "---\nname: weekly\ndescription: The built-in weekly digest\n---\n\n1. Original step.\n";

/// The Agent with a bundled skill called `weekly`, as the catalogue install lays it out (`<app dir>/skills/weekly`).
fn agent_with_builtin() -> Fx {
    let fx = fixture();
    install(&fx, AGENT, "local", true, Some("skills"));
    let dir = fx.dir.path().join(AGENT).join("skills/weekly");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("SKILL.md"), BUILT_IN).unwrap();
    fx
}

async fn update(fx: &Fx, name: &str, description: &str, body: &str) -> MiniResult<Value> {
    call_as(fx, window(AGENT), AGENT, here(), "update", json!({ "name": name, "description": description, "body": body })).await
}

async fn reset(fx: &Fx, name: &str) -> MiniResult<Value> {
    call_as(fx, window(AGENT), AGENT, here(), "reset", json!({ "name": name })).await
}

fn skill_file(fx: &Fx, name: &str) -> String {
    std::fs::read_to_string(skills_dir(fx).join(name).join("SKILL.md")).unwrap()
}

#[tokio::test]
async fn update_rewrites_my_own_skill_in_place() {
    let fx = agent_fx();
    save(&fx, "triage", "Sorts the inbox", "1. Old step.").await.unwrap();
    let out = update(&fx, "triage", "Sorts the inbox by sender", "1. New step.\n2. Another.").await.unwrap();
    assert_eq!((out["id"].as_str(), out["copied"].as_bool()), (Some("profile:triage"), Some(false)));
    assert_eq!(skill_file(&fx, "triage"), "---\nname: triage\ndescription: Sorts the inbox by sender\n---\n\n1. New step.\n2. Another.\n");
    assert_eq!(folders(&fx), ["triage"]);
    let read = read_json(&fx.host.state, &here(), "profile:triage").unwrap();
    assert_eq!(read["body"], "1. New step.\n2. Another.");
}

/// The same skill open in two windows, or changed by hand in the skills folder while the editor was open.
#[tokio::test]
async fn an_update_made_from_older_words_leaves_the_newer_ones() {
    let fx = agent_fx();
    let args = |body: &str, was: &Value| json!({ "name": "triage", "description": "Sorts the inbox", "body": body, "was": was });
    let change = |body: &'static str, was: Value| call_as(&fx, window(AGENT), AGENT, here(), "update", args(body, &was));
    save(&fx, "triage", "Sorts the inbox", "1. Old.").await.unwrap();
    let opened = read_json(&fx.host.state, &here(), "profile:triage").unwrap()["hash"].clone();
    let theirs = change("1. From the other window.", opened.clone()).await.unwrap();
    let e = change("1. Mine.", opened).await.unwrap_err();
    assert_eq!((e.code, e.detail.as_ref().unwrap()["reason"].as_str()), (ErrorCode::Conflict, Some("changed")));
    let now = read_json(&fx.host.state, &here(), "profile:triage").unwrap();
    assert_eq!((&now["body"], &now["hash"]), (&json!("1. From the other window."), &theirs["hash"]));
    // With the words that are there now, or for a caller that names none, it goes through.
    change("1. Both.", theirs["hash"].clone()).await.unwrap();
    change("1. Last.", Value::Null).await.unwrap();
    assert_eq!(read_json(&fx.host.state, &here(), "profile:triage").unwrap()["body"], "1. Last.");
}

#[tokio::test]
async fn update_of_a_built_in_makes_my_copy_that_wins() {
    let fx = agent_with_builtin();
    let out = update(&fx, "weekly", "Mine", "1. My step.").await.unwrap();
    assert_eq!((out["source"].as_str(), out["copied"].as_bool()), (Some("profile"), Some(true)));
    let list = list_json(&fx.host.state, &here()).unwrap();
    let rows: Vec<&Value> = list["skills"].as_array().unwrap().iter().filter(|s| s["name"] == "weekly").collect();
    assert_eq!(rows.len(), 2);
    assert_eq!((rows[0]["source"].as_str(), rows[0]["shadowed"].as_bool()), (Some("profile"), Some(false)));
    assert_eq!(rows[1]["shadowed"].as_bool(), Some(true));
    assert_eq!(std::fs::read_to_string(fx.dir.path().join(AGENT).join("skills/weekly/SKILL.md")).unwrap(), BUILT_IN);
}

#[tokio::test]
async fn a_second_update_of_the_copy_edits_it_in_place() {
    let fx = agent_with_builtin();
    update(&fx, "weekly", "Mine", "1. First.").await.unwrap();
    let out = update(&fx, "weekly", "Mine again", "1. Second.").await.unwrap();
    assert_eq!(out["copied"].as_bool(), Some(false));
    assert_eq!(folders(&fx), ["weekly"]);
}

#[tokio::test]
async fn update_refuses_an_unknown_name() {
    let fx = agent_with_builtin();
    let e = update(&fx, "nothing", "d", "b").await.unwrap_err();
    assert_eq!((e.code, reason(&e)), (ErrorCode::NotFound, Some("not_found")));
    assert!(e.message.contains("no saved skill"));
    assert!(folders(&fx).is_empty());
}

#[tokio::test]
async fn update_refuses_a_skill_that_belongs_to_another_app() {
    let fx = agent_with_builtin();
    install(&fx, "dev.mini.reports", "local", false, Some("skills"));
    let dir = fx.dir.path().join("dev.mini.reports").join("skills/digest");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("SKILL.md"), "---\nname: digest\ndescription: Theirs\n---\n\nSteps.\n").unwrap();
    let e = update(&fx, "digest", "d", "b").await.unwrap_err();
    assert_eq!(e.code, ErrorCode::NotFound);
    assert!(folders(&fx).is_empty());
}

#[tokio::test]
async fn update_refuses_a_bad_name_blank_or_long_description_and_empty_or_big_body() {
    let fx = agent_fx();
    save(&fx, "triage", "Sorts", "Steps.").await.unwrap();
    for (name, d, body) in [
        ("Not A Name", "d", "b"),
        ("triage", "  ", "b"),
        ("triage", "two\nlines", "b"),
        ("triage", "a: b", "b"),
        ("triage", "d", "   "),
    ] {
        assert_eq!(update(&fx, name, d, body).await.unwrap_err().code, ErrorCode::InvalidInput, "{name} {d:?} {body:?}");
    }
    let long = "x".repeat(MAX_DESCRIPTION + 1);
    assert_eq!(update(&fx, "triage", &long, "b").await.unwrap_err().code, ErrorCode::InvalidInput);
    let big = "y".repeat(MAX_FILE_BYTES as usize);
    assert_eq!(update(&fx, "triage", "d", &big).await.unwrap_err().code, ErrorCode::InvalidInput);
    assert!(skill_file(&fx, "triage").contains("Steps."));
}

#[tokio::test]
async fn update_refuses_a_skill_with_other_settings() {
    let fx = agent_fx();
    let text = "---\nname: triage\ndescription: Sorts\nallowed-tools: Read\n---\n\nSteps.\n";
    put(&fx, "triage", text);
    let e = update(&fx, "triage", "d", "b").await.unwrap_err();
    assert_eq!(reason(&e), Some("other_settings"));
    assert_eq!(skill_file(&fx, "triage"), text);
}

#[tokio::test]
async fn update_refuses_a_skill_declared_in_another_folder() {
    let fx = agent_fx();
    let text = "---\nname: triage\ndescription: Sorts\n---\n\nSteps.\n";
    put(&fx, "inbox", text);
    let e = update(&fx, "triage", "d", "b").await.unwrap_err();
    assert_eq!(reason(&e), Some("elsewhere"));
    assert_eq!(skill_file(&fx, "inbox"), text);
    assert_eq!(folders(&fx), ["inbox"]);
}

#[cfg(unix)]
#[tokio::test]
async fn update_refuses_a_symlinked_skill_file_and_a_symlinked_skills_folder() {
    let fx = agent_fx();
    let real = fx.dir.path().join("elsewhere.md");
    std::fs::write(&real, "---\nname: linked\ndescription: d\n---\n\nSteps.\n").unwrap();
    std::fs::create_dir_all(skills_dir(&fx).join("linked")).unwrap();
    std::os::unix::fs::symlink(&real, skills_dir(&fx).join("linked/SKILL.md")).unwrap();
    assert_eq!(update(&fx, "linked", "d", "b").await.unwrap_err().code, ErrorCode::NotFound);
    assert!(std::fs::read_to_string(&real).unwrap().contains("Steps."));

    let fx = agent_fx();
    let target = fx.dir.path().join("somewhere");
    std::fs::create_dir_all(&target).unwrap();
    std::os::unix::fs::symlink(&target, skills_dir(&fx)).unwrap();
    let e = update(&fx, "triage", "d", "b").await.unwrap_err();
    assert_eq!(reason(&e), Some("skills_folder"));
    assert_eq!(std::fs::read_dir(&target).unwrap().count(), 0);
}

#[tokio::test]
async fn update_counts_toward_the_limit_when_copying() {
    let fx = agent_with_builtin();
    for n in 0..MAX_PER_SOURCE {
        put(&fx, &format!("skill_{n:03}"), "Text.");
    }
    let e = update(&fx, "weekly", "d", "b").await.unwrap_err();
    assert_eq!(reason(&e), Some("limit_reached"));
    // editing one of the hundred in place still works
    assert!(update(&fx, "skill_000", "d", "b").await.is_ok());
}

#[tokio::test]
async fn a_failed_copy_leaves_no_folder() {
    let fx = agent_with_builtin();
    let big = "y".repeat(MAX_FILE_BYTES as usize);
    assert!(update(&fx, "weekly", "d", &big).await.is_err());
    assert!(folders(&fx).is_empty());
}

#[tokio::test]
async fn two_updates_of_one_skill_both_apply_in_order() {
    let fx = agent_fx();
    save(&fx, "triage", "Sorts", "Steps.").await.unwrap();
    let (a, b) = tokio::join!(update(&fx, "triage", "First", "1. A."), update(&fx, "triage", "Second", "1. B."));
    assert!(a.is_ok() && b.is_ok());
    let text = skill_file(&fx, "triage");
    assert!(text.contains("description: First") && text.contains("1. A.") || text.contains("description: Second") && text.contains("1. B."), "{text}");
    assert_eq!(text.matches("name: triage").count(), 1);
}

#[tokio::test]
async fn reset_removes_my_copy_and_the_built_in_shows_again() {
    let fx = agent_with_builtin();
    update(&fx, "weekly", "Mine", "1. My step.").await.unwrap();
    let out = reset(&fx, "weekly").await.unwrap();
    assert_eq!(out, json!({ "name": "weekly", "reset": true }));
    assert!(folders(&fx).is_empty());
    let got = read_json(&fx.host.state, &here(), "weekly").unwrap();
    assert_eq!(got["source"], "app:dev.mini.agent");
}

#[tokio::test]
async fn reset_with_no_copy_answers_reset_false() {
    let fx = agent_with_builtin();
    assert_eq!(reset(&fx, "weekly").await.unwrap(), json!({ "name": "weekly", "reset": false }));
    assert_eq!(reset(&fx, "weekly").await.unwrap()["reset"], false);
}

#[tokio::test]
async fn reset_of_a_skill_with_no_built_in_is_refused() {
    let fx = agent_with_builtin();
    save(&fx, "triage", "Sorts", "Steps.").await.unwrap();
    let e = reset(&fx, "triage").await.unwrap_err();
    assert_eq!(reason(&e), Some("no_original"));
    assert!(skills_dir(&fx).join("triage/SKILL.md").exists());
}

#[tokio::test]
async fn reset_of_a_folder_with_other_files_is_refused() {
    let fx = agent_with_builtin();
    update(&fx, "weekly", "Mine", "1. My step.").await.unwrap();
    std::fs::write(skills_dir(&fx).join("weekly/notes.txt"), "keep").unwrap();
    let e = reset(&fx, "weekly").await.unwrap_err();
    assert_eq!(reason(&e), Some("has_other_files"));
    assert!(skills_dir(&fx).join("weekly/SKILL.md").exists() && skills_dir(&fx).join("weekly/notes.txt").exists());
}

#[tokio::test]
async fn update_reset_and_remove_refuse_the_callers_save_refuses() {
    let fx = agent_with_builtin();
    install(&fx, "dev.mini.other", "local", true, None);
    for op in ["update", "reset", "remove"] {
        let args = json!({ "name": "weekly", "description": "d", "body": "b" });
        let e = call_as(&fx, window("dev.mini.other"), "dev.mini.other", here(), op, args.clone()).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden, "{op}: other app");
        let org = Context { account: Some("acct_1".into()), org: Some("org_b".into()), workspace: "acct_1/ws_b".into(), project: None };
        let e = call_as(&fx, window(AGENT), AGENT, org, op, args.clone()).await.unwrap_err();
        assert_eq!(reason(&e), Some("org_context"), "{op}: organisation");
        let e = call_as(&fx, Actor::Agent { run_id: "run_1".into(), app_id: AGENT.into() }, AGENT, here(), op, args).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden, "{op}: a run");
    }
    assert!(folders(&fx).is_empty());
}

#[tokio::test]
async fn update_and_reset_are_logged_without_the_description_or_the_body() {
    let fx = agent_with_builtin();
    update(&fx, "weekly", "Description-marker-aaa", "Body-marker-bbb").await.unwrap();
    update(&fx, "weekly", "Description-marker-ccc", "Body-marker-ddd").await.unwrap();
    reset(&fx, "weekly").await.unwrap();
    let logged = serde_json::to_string(&activity(&fx)).unwrap();
    for op in ["update", "reset"] {
        assert!(logged.contains(&format!("cap:skills.write.{op}")), "{op} logged");
    }
    assert!(logged.contains("Made your own copy of the skill weekly") && logged.contains("Changed the skill weekly") && logged.contains("Went back to the built-in skill weekly"));
    for marker in ["Description-marker", "Body-marker"] {
        assert!(!logged.contains(marker), "{marker} stays out of the log");
    }
}

// ---- `remove`, and what the list says of a skill's text and origin ----

async fn remove(fx: &Fx, name: &str) -> MiniResult<Value> {
    call_as(fx, window(AGENT), AGENT, here(), "remove", json!({ "name": name })).await
}

fn row(fx: &Fx, id: &str) -> Value {
    list_json(&fx.host.state, &here()).unwrap()["skills"].as_array().unwrap().iter().find(|s| s["id"] == id).cloned().unwrap_or(Value::Null)
}

#[tokio::test]
async fn remove_takes_away_my_skill_and_answers_with_its_text_so_it_can_come_back() {
    let fx = agent_fx();
    let saved = save(&fx, "triage", "Sorts the inbox", "1. Sort.\n2. Flag.").await.unwrap();
    let out = remove(&fx, "triage").await.unwrap();
    assert_eq!(out, json!({ "name": "triage", "removed": true, "description": "Sorts the inbox", "body": "1. Sort.\n2. Flag." }));
    assert!(folders(&fx).is_empty());
    assert_eq!(remove(&fx, "triage").await.unwrap_err().code, ErrorCode::NotFound);
    let again = save(&fx, "triage", out["description"].as_str().unwrap(), out["body"].as_str().unwrap()).await.unwrap();
    assert_eq!(again["hash"], saved["hash"], "undo brings back the same words");
}

#[tokio::test]
async fn remove_leaves_what_mini_did_not_write() {
    let fx = agent_with_builtin();
    for (name, text) in [("settings", "---\nname: settings\nallowed-tools: all\n---\nx"), ("elsewhere", "---\nname: other-name\n---\nx")] {
        std::fs::create_dir_all(skills_dir(&fx).join(name)).unwrap();
        std::fs::write(skills_dir(&fx).join(name).join("SKILL.md"), text).unwrap();
    }
    save(&fx, "triage", "Sorts", "Steps.").await.unwrap();
    std::fs::write(skills_dir(&fx).join("triage/notes.txt"), "keep").unwrap();
    for (name, why) in [("settings", "other_settings"), ("other-name", "elsewhere"), ("triage", "has_other_files")] {
        let e = remove(&fx, name).await.unwrap_err();
        assert_eq!(reason(&e), Some(why), "{name}");
        assert!(e.message.contains("turn it off"), "{name}: {}", e.message);
    }
    assert_eq!(folders(&fx).len(), 3);
    // One that is not the person's: a bundled skill, and no path is ever taken from a name.
    assert_eq!(remove(&fx, "weekly").await.unwrap_err().code, ErrorCode::NotFound);
    assert_eq!(remove(&fx, "../weekly").await.unwrap_err().code, ErrorCode::InvalidInput);
    assert!(fx.dir.path().join(AGENT).join("skills/weekly/SKILL.md").exists());
}

#[tokio::test]
async fn remove_is_logged_by_name_only() {
    let fx = agent_fx();
    save(&fx, "triage", "Description-marker", "Body-marker").await.unwrap();
    remove(&fx, "triage").await.unwrap();
    let logged = serde_json::to_string(&activity(&fx)).unwrap();
    assert!(logged.contains("Removed the skill triage") && logged.contains("cap:skills.write.remove"));
    assert!(!logged.contains("Body-marker") && !logged.contains("Description-marker"));
}

#[tokio::test]
async fn the_list_marks_what_came_with_mini_and_fingerprints_the_words() {
    let fx = agent_with_builtin();
    // An app that calls itself Mini's but did not come from Mini.
    install(&fx, "dev.mini.pretend", "file", false, Some("skills"));
    let dir = fx.dir.path().join("dev.mini.pretend/skills/helper");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("SKILL.md"), "---\nname: helper\n---\nDo it.").unwrap();
    save(&fx, "triage", "Sorts", "1. One.").await.unwrap();

    assert_eq!(row(&fx, "app:dev.mini.agent:weekly")["bundled"], true);
    assert_eq!(row(&fx, "app:dev.mini.pretend:helper")["bundled"], Value::Null);
    assert_eq!(row(&fx, "profile:triage")["bundled"], Value::Null);

    let before = row(&fx, "profile:triage")["hash"].clone();
    assert_eq!(before.as_str().map(str::len), Some(32));
    assert_eq!(read_json(&fx.host.state, &here(), "profile:triage").unwrap()["hash"], before, "the read says which text it is");
    update(&fx, "triage", "Sorts", "1. Two.").await.unwrap();
    let body = row(&fx, "profile:triage")["hash"].clone();
    assert_ne!(body, before);
    update(&fx, "triage", "Sorts more", "1. Two.").await.unwrap();
    assert_ne!(row(&fx, "profile:triage")["hash"], body, "the description is what the agent sees first, so it counts");
}
