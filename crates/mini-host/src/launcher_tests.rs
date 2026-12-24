//! The launcher setting: the cases shared with `sdk/js/test/launcherSettings.test.ts`, the person's own write, and what
//! `shell.launcher` does for each kind of caller.

use super::*;
use crate::{caps, HostBuilder};
use mini_contract::{CapabilityRequest, Context, ErrorCode, Grant, Manifest, RuleDecision, Scope, ScopeKind};
use serde::Deserialize;

#[derive(Deserialize)]
struct Cases {
    own: Vec<OwnCase>,
    change: Vec<ChangeCase>,
    read: Vec<ReadCase>,
}
#[derive(Deserialize)]
struct OwnCase {
    name: String,
    command: Value,
    problem: Option<String>,
}
#[derive(Deserialize)]
struct ChangeCase {
    name: String,
    settings: Value,
    change: Value,
    result: Option<Value>,
    error: Option<String>,
}
#[derive(Deserialize)]
struct ReadCase {
    name: String,
    value: Value,
    settings: Value,
}

fn cases() -> Cases {
    serde_json::from_str(include_str!("../../../sdk/js/contract/launcherSettings.cases.json")).unwrap()
}

#[test]
fn the_shared_cases_hold() {
    let all = cases();
    for c in all.own {
        assert_eq!(own_problem(&c.command), c.problem, "{}", c.name);
        assert_eq!(read_own(&c.command), c.problem.is_none().then_some(c.command), "{}", c.name);
    }
    for c in all.change {
        let got = change(read(&c.settings), &c.change);
        assert_eq!((got.as_ref().ok().map(|s| json!(s)), got.err()), (c.result, c.error), "{}", c.name);
    }
    for c in all.read {
        assert_eq!(json!(read(&c.value)), c.settings, "{}", c.name);
    }
}

#[derive(Deserialize)]
struct ListCases {
    cases: Vec<ListCase>,
}
#[derive(Deserialize)]
struct ListCase {
    name: String,
    problem: Option<String>,
    list: Value,
    read: Option<Value>,
}

#[test]
fn the_shared_cases_of_a_shown_list_hold() {
    let all: ListCases = serde_json::from_str(include_str!("../../../sdk/js/contract/launcherList.cases.json")).unwrap();
    for c in all.cases {
        let want = c.problem.map_or_else(|| Ok(c.read.unwrap_or(c.list.clone())), Err);
        assert_eq!(list::read(&c.list), want, "{}", c.name);
    }
    let item = json!({ "title": "A", "command": { "do": "copy", "text": "x".repeat(20_000) } });
    assert!(list::read(&json!({ "title": "A", "items": vec![item.clone(); 6] })).is_ok());
    assert_eq!(list::read(&json!({ "title": "A", "items": vec![item; 10] })).unwrap_err(), "a list may be at most 128 KB");
}

/// What TypeScript's types rule out arrives here as JSON: a missing row or a value of the wrong type is refused, not taken as text.
#[test]
fn a_change_of_the_wrong_shape_is_refused() {
    for bad in [json!(null), json!([]), json!({ "do": "alias", "alias": "n" }), json!({ "do": "pin", "row": 4 }), json!({ "do": "alias", "row": "app:x", "alias": 4 }), json!({ "do": "command" }), json!({ "do": "remove" })] {
        assert!(change(Settings::default(), &bad).is_err(), "{bad}");
    }
}

#[test]
fn lists_are_bounded() {
    let command = |i: usize| json!({ "id": format!("c{i}"), "title": "C", "do": "ask", "prompt": "p" });
    let full = read(&json!({
        "aliases": (0..ALIASES_MAX).map(|i| (format!("page:p{i}"), json!(format!("a{i}")))).collect::<Map<_, _>>(),
        "hidden": (0..ROWS_MAX).map(|i| format!("page:p{i}")).collect::<Vec<_>>(),
        "commands": (0..OWN_MAX).map(command).collect::<Vec<_>>(),
    }));
    let refused = |c: Value| change(full.clone(), &c).unwrap_err();
    assert_eq!(refused(json!({ "do": "alias", "row": "page:more", "alias": "more" })), "at most 200 aliases");
    assert_eq!(refused(json!({ "do": "hide", "row": "page:more" })), "at most 500 hidden rows");
    assert_eq!(refused(json!({ "do": "command", "command": command(OWN_MAX) })), "at most 100 commands of your own");
    assert!(change(full.clone(), &json!({ "do": "command", "command": command(0) })).is_ok());
}

fn ask(id: &str) -> Value {
    json!({ "id": id, "title": "Plan my day", "do": "ask", "prompt": "Plan my day" })
}
fn by(mut c: Value, kind: &str, name: &str) -> Value {
    c["madeBy"] = json!({ "kind": kind, "name": name });
    c
}

#[test]
fn a_whole_write_is_strict() {
    let full = &cases().change.into_iter().find_map(|c| c.result.filter(|r| r["commands"].as_array().is_some_and(|c| !c.is_empty()) && r["commands"][0].get("madeBy").is_none())).unwrap();
    for good in [json!(null), json!({}), json!({ "pins": ["app:x"] }), full.clone()] {
        assert!(validate(&good, None).is_ok(), "{good}");
    }
    for (bad, says) in [
        (json!([]), "must be an object"),
        (json!({ "recent": [] }), "recent"),
        (json!({ "pins": ["x"] }), "pins"),
        (json!({ "pins": ["app:x", "app:x"] }), "pins"),
        (json!({ "hidden": null }), "hidden"),
        (json!({ "aliases": { "app:x": "Two words" } }), "aliases"),
        (json!({ "aliases": { "app:x": "x", "app:y": "x" } }), "aliases"),
        (json!({ "commands": [ask("a"), ask("a")] }), "commands"),
        (json!({ "commands": [ask("a"), { "id": "b" }] }), "Command 2: title must be"),
        (json!({ "commands": [{ "id": "a", "title": "A", "do": "ask", "prompt": "p", "url": "https://example.com" }] }), "commands"),
    ] {
        let e = validate(&bad, None).unwrap_err();
        assert!(e.message.contains(says), "{bad}: {}", e.message);
    }
}

/// The person cannot say somebody else made a command, may keep what is stored, and drops it when they agree to it.
#[test]
fn only_a_stored_maker_survives_a_whole_write() {
    let made = by(ask("a"), "agent", "Agent");
    let stored = json!({ "commands": [made, ask("mine")] });
    let write = |commands: Value| validate(&json!({ "commands": commands }), Some(&stored));
    assert!(write(json!([made, ask("mine")])).is_ok());
    assert!(write(json!([ask("a"), ask("mine")])).is_ok());
    let mut renamed = made.clone();
    renamed["title"] = json!("Plan today");
    assert!(write(json!([renamed])).is_ok(), "an edit keeps the mark until they agree");
    for forged in [by(ask("a"), "agent", "Other"), by(ask("a"), "app", "Agent"), by(ask("mine"), "agent", "Agent"), by(ask("new"), "agent", "Agent")] {
        assert!(write(json!([forged])).unwrap_err().message.contains("only Mini writes who made"), "{forged}");
    }
    assert!(validate(&json!({ "commands": [made] }), None).is_err());
}

// ---------------------------------------------------------------- the capability

const APP: &str = "dev.test.tools";

fn user() -> Scope {
    Scope { kind: ScopeKind::User, id: None }
}

fn host() -> (tempfile::TempDir, crate::Host) {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap();
    host.state.store.workspace_insert(&mini_store::LocalWorkspace { id: "local:ws_home".into(), name: "Home".into(), folder: None, created_at: 1 }).unwrap();
    install(&host, APP, "Tools", "file", true);
    (dir, host)
}

/// An app with two launcher commands that declares the capability and, when `granted`, holds it.
fn install(host: &crate::Host, id: &str, name: &str, source: &str, granted: bool) {
    let mut manifest: Manifest = serde_json::from_value(json!({
        "schema": "mini.app/v1", "id": id, "name": name, "version": "1.0.0", "publisher": { "id": "test", "name": "Test" },
        "entry": { "ui": "index.html" }, "views": [{ "id": "main", "title": "Main", "slots": ["pane"] }],
        "launcher": { "commands": [
            { "id": "board", "title": "Open the board", "mode": "open", "view": "main" },
            { "id": "find", "title": "Find", "subtitle": "By name", "mode": "open", "view": "main", "arguments": [{ "name": "q", "title": "Name", "required": true }] },
        ] },
    }))
    .unwrap();
    manifest.capabilities = vec![CapabilityRequest { id: CAPABILITY.into(), reason: "x".into(), constraints: Default::default() }];
    let store = &host.state.store;
    store
        .app_upsert(&InstalledApp {
            id: id.into(), version: "1.0.0".into(), manifest: manifest.into(), scope: user(), enabled: true, required: false,
            source: source.into(), installed_at: 1, sha256: format!("sha-{id}"), dir: host.state.profile.join(id),
        })
        .unwrap();
    if granted {
        store
            .grant_insert(&Grant {
                id: format!("g-{id}"), app_id: id.into(), capability: CAPABILITY.into(), constraints: json!({}), scope: user(),
                decision: RuleDecision::Allow, granted_by: "user".into(), created_at: 1, expires_at: None,
            })
            .unwrap();
    }
}

async fn cap(h: &crate::Host, actor: Actor, app: &str, op: &str, args: Value) -> MiniResult<Value> {
    let ctx = Context { workspace: "local:ws_home".into(), ..Default::default() };
    match caps::call(&h.state, actor, app.into(), Some(ctx), CAPABILITY, op, args).await? {
        CapOutput::Json(v) => Ok(v),
        CapOutput::Stream(_) => panic!("no stream"),
    }
}
fn app() -> Actor {
    Actor::App { app_id: APP.into() }
}

#[tokio::test]
async fn get_lists_the_setting_and_the_commands_of_apps_that_are_on() {
    let (_d, h) = host();
    install(&h, "dev.test.off", "Off", "file", false);
    h.state.store.app_set_enabled("dev.test.off", &user(), false).unwrap();
    let got = cap(&h, app(), APP, "get", json!({})).await.unwrap();
    assert_eq!(got["settings"], json!(Settings::default()));
    assert_eq!(
        got["commands"],
        json!([
            { "row": "launch:dev.test.tools/board", "appId": APP, "app": "Tools", "title": "Open the board", "mode": "open" },
            { "row": "launch:dev.test.tools/find", "appId": APP, "app": "Tools", "title": "Find", "subtitle": "By name", "mode": "open", "arguments": [{ "name": "q", "title": "Name", "required": true }] },
        ])
    );
}

#[tokio::test]
async fn update_applies_all_changes_or_none_and_tells_open_windows() {
    let (_d, h) = host();
    let mut events = h.state.events.subscribe();
    let two = json!({ "changes": [{ "do": "pin", "row": "app:x" }, { "do": "alias", "row": "app:x", "alias": "x" }] });
    let got = cap(&h, app(), APP, "update", two.clone()).await.unwrap();
    assert_eq!((&got["settings"]["pins"], &got["settings"]["aliases"]), (&json!(["app:x"]), &json!({ "app:x": "x" })));
    assert_eq!(h.state.store.setting_get(SETTING).unwrap().unwrap(), got["settings"]);
    let ev = events.try_recv().unwrap();
    assert_eq!((ev.kind.as_str(), &ev.payload["keys"]), ("settings.changed", &json!(["launcher"])));
    // The same again changes nothing and tells nobody.
    cap(&h, app(), APP, "update", two).await.unwrap();
    assert!(events.try_recv().is_err());

    let e = cap(&h, app(), APP, "update", json!({ "changes": [{ "do": "unpin", "row": "app:x" }, { "do": "remove", "id": "none" }] })).await.unwrap_err();
    assert_eq!(e.message, "Change 2: there is no command `none`.");
    assert_eq!(h.state.store.setting_get(SETTING).unwrap().unwrap(), got["settings"]);
    let pin = json!({ "do": "pin", "row": "app:x" });
    for bad in [json!({}), json!({ "changes": [] }), json!({ "changes": vec![pin; CHANGES_MAX + 1] })] {
        assert!(cap(&h, app(), APP, "update", bad).await.unwrap_err().message.contains("1 to 50 changes"));
    }
    assert!(events.try_recv().is_err());
}

/// It would send an app what the person types, so neither an app nor an agent turns it on, not even as the person.
#[tokio::test]
async fn nobody_else_lets_an_app_see_what_is_typed() {
    let (_d, h) = host();
    install(&h, "dev.mini.first", "First", "local", true);
    let show = |row: &str| json!({ "changes": [{ "do": "show", "row": row }] });
    let agent = Actor::Agent { run_id: "r".into(), app_id: APP.into() };
    for (actor, through) in [(app(), APP), (agent, "dev.mini.first"), (Actor::User, "dev.mini.first")] {
        let e = cap(&h, actor, through, "update", show("launch:dev.t.books/*")).await.unwrap_err();
        assert_eq!((e.code, e.message.starts_with("Change 1: only the person")), (ErrorCode::Forbidden, true), "{}", e.message);
    }
    assert!(h.state.store.setting_get(SETTING).unwrap().is_none());
    assert_eq!(cap(&h, app(), APP, "update", show("launch:dev.t.books/find")).await.unwrap()["settings"]["shown"], json!(["launch:dev.t.books/find"]));
}

#[tokio::test]
async fn the_host_says_who_made_a_command() {
    let (_d, h) = host();
    install(&h, "dev.mini.first", "First", "local", true);
    let external = |name: &str| Actor::External { agent_id: "x".into(), name: name.into() };
    let long = "n".repeat(100);
    for (actor, through, want) in [
        (app(), APP, json!({ "kind": "app", "name": "Tools" })),
        (external("Helper"), APP, json!({ "kind": "agent", "name": "Helper" })),
        (external(" \n"), APP, json!({ "kind": "agent", "name": "An agent" })),
        (external("Hel\u{202e}per\u{200b}"), APP, json!({ "kind": "agent", "name": "Helper" })),
        (external("\u{200d}\u{2060}"), APP, json!({ "kind": "agent", "name": "An agent" })),
        (external(&long), APP, json!({ "kind": "agent", "name": &long[..80] })),
        (Actor::Agent { run_id: "r".into(), app_id: APP.into() }, "dev.mini.first", json!({ "kind": "agent", "name": "Tools" })),
        // The person ran an action, but the code that made the command is an app's that did not come with Mini.
        (Actor::User, APP, json!({ "kind": "app", "name": "Tools" })),
        (Actor::User, "dev.mini.first", Value::Null),
    ] {
        for sent in [ask("a"), by(ask("a"), "agent", "Somebody"), by(ask("a"), "person", "You")] {
            let got = cap(&h, actor.clone(), through, "update", json!({ "changes": [{ "do": "command", "command": sent }] })).await.unwrap();
            assert_eq!(got["settings"]["commands"][0]["madeBy"], want, "{actor:?}");
        }
    }
}

#[tokio::test]
async fn open_only_asks_the_shell_to_show_the_launcher() {
    let (_d, h) = host();
    let mut events = h.state.events.subscribe();
    assert_eq!(cap(&h, app(), APP, "open", json!({ "row": "own:plan", "query": "plan" })).await.unwrap(), json!({}));
    let ev = events.try_recv().unwrap();
    assert_eq!((ev.kind.as_str(), json!(ev.payload)), (OPEN_EVENT, json!({ "row": "own:plan", "query": "plan", "by": app() })));
    cap(&h, app(), APP, "open", json!({})).await.unwrap();
    assert_eq!(json!(events.try_recv().unwrap().payload), json!({ "by": app() }));
    for bad in [json!({ "row": "plan" }), json!({ "row": 4 }), json!({ "query": "a\nb" }), json!({ "query": "x".repeat(QUERY_MAX + 1) })] {
        assert!(cap(&h, app(), APP, "open", bad).await.is_err());
    }
    assert!(events.try_recv().is_err());
    assert!(cap(&h, app(), APP, "run", json!({})).await.unwrap_err().message.contains("no operation run"));
}

#[tokio::test]
async fn show_sends_the_list_and_the_hosts_word_for_who_it_is_from() {
    let (_d, h) = host();
    install(&h, "dev.mini.first", "First", "local", true);
    let mut events = h.state.events.subscribe();
    let list = json!({ "title": "Three ways", "items": [{ "title": "Plan it", "command": { "do": "ask", "prompt": "Plan" } }] });
    // A caller cannot say who it is, that it is the person, or which session it is for.
    let mut forged = list.clone();
    forged["from"] = json!({ "kind": "app", "name": "Mini" });
    forged["by"] = json!({ "kind": "user" });
    forged["relaySession"] = json!("mrs_1");
    let agent = Actor::Agent { run_id: "r".into(), app_id: APP.into() };
    for (actor, through, from) in [
        (agent, "dev.mini.first", json!({ "kind": "agent", "name": "Tools" })),
        (Actor::External { agent_id: "x".into(), name: "Hel\u{202e}per".into() }, "dev.mini.first", json!({ "kind": "agent", "name": "Helper" })),
        (app(), APP, json!({ "kind": "app", "name": "Tools" })),
        (Actor::User, "dev.mini.first", Value::Null),
    ] {
        assert_eq!(cap(&h, actor.clone(), through, "show", forged.clone()).await.unwrap(), json!({}));
        // An agent's or a guest's use of a capability is in the activity log too.
        let ev = std::iter::from_fn(|| events.try_recv().ok()).find(|e| e.kind != "activity.appended").unwrap();
        let mut want = list.clone();
        want["from"] = from;
        want["by"] = json!(actor);
        assert_eq!((ev.kind.as_str(), json!(ev.payload), ev.app_id.as_deref()), (SHOW_EVENT, want, None));
    }
    let e = cap(&h, app(), APP, "show", json!({ "title": "A", "items": [] })).await.unwrap_err();
    assert_eq!(e.message, "The list cannot be shown: items must be a list of 1 to 50 items.");
    assert!(std::iter::from_fn(|| events.try_recv().ok()).all(|e| e.kind == "activity.appended"));
    assert_eq!(h.state.store.setting_get(SETTING).unwrap(), None, "nothing is kept");
    assert_eq!(caps::side_effect_of(&h.state, CAPABILITY, "show"), mini_contract::SideEffect::None);
}
