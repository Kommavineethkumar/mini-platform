//! `minHost` / `maxHost` (docs/CONTRACT.md § 3.1): an app that declares the Mini versions it works with is refused at install, at
//! update, and when a folder is linked in developer mode, when the running host is outside the range. A refusal writes nothing and
//! leaves an installed version in place and running.

use super::*;
use crate::updates::{begin_update, UpdateOutcome};
use crate::HostBuilder;
use std::io::Write;

const ID: &str = "dev.test.ranged";

fn new_host() -> (tempfile::TempDir, crate::Host) {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).dev(false).build().unwrap();
    (dir, host)
}

fn manifest(version: &str, range: Value) -> Value {
    let mut m = json!({
        "schema": "mini.app/v1", "id": ID, "name": "Ranged", "version": version, "publisher": {"id": "acme", "name": "Acme"},
        "description": "x", "entry": {"ui": "ui/index.html"}, "icon": "icon.svg",
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
    });
    for (k, v) in range.as_object().unwrap() {
        m[k] = v.clone();
    }
    m
}

fn files(m: &Value) -> Vec<(&'static str, Vec<u8>)> {
    vec![
        ("manifest.json", m.to_string().into_bytes()),
        ("ui/index.html", b"<!doctype html>".to_vec()),
        ("icon.svg", b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>".to_vec()),
    ]
}

fn pkg(version: &str, range: Value) -> Vec<u8> {
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(Cursor::new(&mut buf));
        let opts = zip::write::SimpleFileOptions::default();
        for (name, body) in files(&manifest(version, range)) {
            zip.start_file(name, opts).unwrap();
            zip.write_all(&body).unwrap();
        }
        zip.finish().unwrap();
    }
    buf
}

fn user() -> Scope {
    Scope { kind: ScopeKind::User, id: None }
}

const HOST: &str = env!("CARGO_PKG_VERSION");

#[test]
fn an_app_whose_maxhost_is_below_this_mini_is_refused_with_a_message_and_nothing_is_written() {
    let (_d, host) = new_host();
    let state = &host.state;
    let e = match begin_install(state, pkg("1.0.0", json!({"maxHost": "0.0.1"})), user(), "local", false, true) {
        Err(e) => e,
        Ok(_) => panic!("maxHost 0.0.1 is below this Mini and must be refused"),
    };
    for must in ["Ranged", ID, "0.0.1", HOST] {
        assert!(e.message.contains(must), "the refusal names {must}: {}", e.message);
    }
    assert_eq!(
        e.message,
        format!("Ranged ({ID}) works with Mini 0.0.1 or older (it declares Mini 0.0.1 or older), and this is Mini {HOST}. Install a version of the app made for this Mini, or use an older Mini.")
    );
    assert!(state.store.app_get(ID, &user()).unwrap().is_none(), "no registry row");
    assert!(!state.packages_dir().join(ID).exists(), "nothing unpacked");
    assert!(state.store.grant_list(Some(ID)).unwrap().is_empty(), "no grants recorded for the refused app");
}

#[test]
fn an_app_whose_minhost_is_above_this_mini_is_refused_naming_the_range() {
    let (_d, host) = new_host();
    let e = match begin_install(&host.state, pkg("1.0.0", json!({"minHost": "99.0.0"})), user(), "local", false, true) {
        Err(e) => e,
        Ok(_) => panic!("minHost 99.0.0 must be refused"),
    };
    assert!(e.message.contains("99.0.0") && e.message.contains(HOST) && e.message.contains("Ranged"), "{}", e.message);
    assert_eq!(
        e.message,
        format!("Ranged ({ID}) needs Mini 99.0.0 or newer (it declares Mini 99.0.0 or newer), and this is Mini {HOST}. Update Mini first, then install or update this app.")
    );
}

#[test]
fn an_app_inside_its_range_installs_and_so_does_one_with_no_range() {
    let (_d, host) = new_host();
    let r = begin_install(&host.state, pkg("1.0.0", json!({"minHost": "0.0.1", "maxHost": "99.0.0"})), user(), "local", false, true);
    assert!(matches!(r, Ok(InstallOutcome::Installed(_))), "inside the range installs");
    let (_d2, host2) = new_host();
    let r = begin_install(&host2.state, pkg("1.0.0", json!({})), user(), "local", false, true);
    assert!(matches!(r, Ok(InstallOutcome::Installed(_))), "no range installs as before");
}

#[test]
fn the_range_is_inclusive_at_both_ends() {
    let (_d, host) = new_host();
    let both = json!({"minHost": HOST, "maxHost": HOST});
    assert!(parse_package(pkg("1.0.0", both)).is_ok(), "min = max = this Mini installs");
    drop(host);
}

#[test]
fn an_update_outside_the_range_is_refused_and_the_installed_version_keeps_working() {
    let (_d, host) = new_host();
    let state = &host.state;
    let InstallOutcome::Installed(v1) = begin_install(state, pkg("1.0.0", json!({})), user(), "local", false, true).unwrap() else {
        panic!("v1 installs")
    };
    let e = match begin_update(state, pkg("2.0.0", json!({"maxHost": "0.0.1"})), user(), "local", false) {
        Err(e) => e,
        Ok(UpdateOutcome::Updated(_)) | Ok(UpdateOutcome::Review(_)) => panic!("an update outside the range must be refused"),
    };
    assert!(e.message.contains("0.0.1") && e.message.contains(HOST), "{}", e.message);
    let now = state.store.app_get(ID, &user()).unwrap().expect("still installed");
    assert_eq!(now.version, "1.0.0");
    assert!(now.enabled, "still enabled");
    assert_eq!(now.dir, v1.dir, "the registry row still points at the installed version's directory");
    assert!(v1.dir.join("manifest.json").is_file(), "the installed version's files are still there");
    assert!(state.store.grant_list(Some(ID)).unwrap().is_empty(), "no grants appeared");
    // A package unpacks to a folder named by its hash, so the refused version shows as a second folder.
    let unpacked: Vec<std::path::PathBuf> =
        std::fs::read_dir(state.packages_dir().join(ID)).unwrap().map(|entry| entry.unwrap().path()).collect();
    assert_eq!(unpacked, vec![v1.dir.clone()], "the new version was not unpacked");
}

#[test]
fn a_range_that_is_not_versions_is_a_manifest_error_naming_the_field() {
    for (range, field) in [
        (json!({"maxHost": "banana"}), "maxHost"),
        (json!({"minHost": "1.x"}), "minHost"),
        (json!({"minHost": "2.0.0", "maxHost": "1.0.0"}), "minHost"),
    ] {
        let e = match parse_package(pkg("1.0.0", range.clone())) {
            Err(e) => e,
            Ok(_) => panic!("{range} must be refused"),
        };
        assert!(e.message.contains(field), "{range}: {}", e.message);
    }
}

#[test]
fn a_folder_linked_in_developer_mode_is_held_to_the_range_too() {
    let (_d, host) = new_host();
    let dir = tempfile::tempdir().unwrap();
    for (name, body) in files(&manifest("1.0.0", json!({"maxHost": "0.0.1"}))) {
        let p = dir.path().join(name);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, body).unwrap();
    }
    let e = dev_link(&host.state, dir.path()).expect_err("a folder outside the range is refused");
    assert!(e.message.contains("0.0.1"), "{}", e.message);
    assert!(host.state.store.app_get(ID, &user()).unwrap().is_none());
}

#[test]
fn precedence_ignores_build_metadata_and_puts_prereleases_below_their_release() {
    let m = |min: Option<&str>, max: Option<&str>| {
        Manifest {
            name: "Ranged".into(),
            id: ID.into(),
            min_host: min.map(String::from),
            max_host: max.map(String::from),
            ..Manifest::default()
        }
    };
    assert!(check_host_range(&m(Some("0.1.1"), None), "0.1.1+build.7").is_ok(), "build metadata does not count");
    assert!(check_host_range(&m(None, Some("0.1.1+a")), "0.1.1+b").is_ok(), "equal precedence is inside");
    assert!(check_host_range(&m(Some("0.1.1"), None), "0.1.1-beta.1").is_err(), "a prerelease is below its release");
    assert!(check_host_range(&m(None, Some("0.1.1")), "0.1.1-beta.1").is_ok());
    assert!(check_host_range(&m(None, Some("0.1.1-beta.1")), "0.1.1").is_err(), "the release is above its prerelease");
    // The example in developer/manifest.md: declaring the pre-release lets an app run on it, on later pre-releases and on the release.
    for host in ["0.1.1-beta.1", "0.1.1-beta.2", "0.1.1"] {
        assert!(check_host_range(&m(Some("0.1.1-beta.1"), None), host).is_ok(), "minHost 0.1.1-beta.1 accepts {host}");
    }
    assert!(check_host_range(&m(Some("0.1.1-beta.1"), None), "0.1.0").is_err());
    assert!(m(Some("0.1.1-beta.1"), None).host_range().is_ok(), "the parser accepts the example");
}

#[test]
fn a_preexisting_out_of_range_install_is_temporarily_blocked_without_changing_its_stored_state() {
    for range in [json!({"minHost": "99.0.0"}), json!({"maxHost": "0.0.1"})] {
        let (_dir, host) = new_host();
        let state = &host.state;
        let InstallOutcome::Installed(mut app) = begin_install(state, pkg("1.0.0", json!({})), user(), "local", false, true).unwrap() else { panic!("install") };
        state.store.kv_set("app:dev.test.ranged:user", "item", &json!({"keep": 7})).unwrap();
        let original_dir = app.dir.clone();
        let ranged = parse_package(pkg("1.0.0", range)).unwrap().manifest;
        app.manifest = ranged.into();
        state.store.app_upsert(&app).unwrap();
        let ctx = state.current_context().unwrap();
        let blocked = visible_app(state, &ctx, ID).unwrap().unwrap();
        assert!(!blocked.enabled, "existing app is blocked on this host");
        let notice = list_json(state, &ctx).unwrap().into_iter().find(|a| a["id"] == ID).unwrap();
        assert_eq!(notice["notices"][0]["kind"], "host_range");
        assert_eq!(notice["notices"][0]["keepSlot"], true);
        assert!(notice["notices"][0]["message"].as_str().unwrap().contains("data are kept"));
        app.enabled = false;
        state.store.app_upsert(&app).unwrap();
        let disabled = list_json(state, &ctx).unwrap().into_iter().find(|a| a["id"] == ID).unwrap();
        assert_eq!(disabled["notices"][0]["keepSlot"], false, "do not restore an intentionally disabled app");
        app.enabled = true;
        state.store.app_upsert(&app).unwrap();
        let stored = state.store.app_get(ID, &user()).unwrap().unwrap();
        assert!(stored.enabled, "the stored enabled flag must be unchanged");
        assert_eq!(stored.dir, original_dir);
        assert_eq!(state.store.kv_get("app:dev.test.ranged:user", "item").unwrap(), Some(json!({"keep": 7})));

        // Simulate switching back to a compatible host without changing the stored flag.
        app.manifest = parse_package(pkg("1.0.0", json!({"minHost": HOST, "maxHost": HOST}))).unwrap().manifest.into();
        state.store.app_upsert(&app).unwrap();
        assert!(visible_app(state, &ctx, ID).unwrap().unwrap().enabled, "compatible copy resumes");
        app.enabled = false;
        state.store.app_upsert(&app).unwrap();
        assert!(!visible_app(state, &ctx, ID).unwrap().unwrap().enabled, "intentional disable stays disabled");
    }
}

#[test]
fn host_compatibility_respects_existing_scope_winner_rules() {
    let (_dir, host) = new_host();
    let state = &host.state;
    let InstallOutcome::Installed(mut personal) = begin_install(state, pkg("1.0.0", json!({})), user(), "local", false, true).unwrap() else { panic!("install") };
    let ctx = state.current_context().unwrap();
    let mut scoped = personal.clone();
    scoped.scope = Scope { kind: ScopeKind::Workspace, id: Some(ctx.workspace.clone()) };
    scoped.manifest = parse_package(pkg("2.0.0", json!({"minHost": "99.0.0"}))).unwrap().manifest.into();
    scoped.version = "2.0.0".into();
    state.store.app_upsert(&scoped).unwrap();

    let visible = visible_app(state, &ctx, ID).unwrap().unwrap();
    assert_eq!(visible.scope, scoped.scope, "previously enabled workspace install stays selected despite host block");
    assert!(!visible.enabled, "selected incompatible workspace install cannot execute");
    let row = list_json(state, &ctx).unwrap().into_iter().find(|a| a["id"] == ID).unwrap();
    assert_eq!(row["notices"][0]["keepSlot"], true, "blocked selected workspace install keeps its slot");
    assert!(state.store.app_get(ID, &scoped.scope).unwrap().unwrap().enabled, "guard does not change persisted flag");

    scoped.enabled = false;
    state.store.app_upsert(&scoped).unwrap();
    let fallback = visible_app(state, &ctx, ID).unwrap().unwrap();
    assert_eq!(fallback.scope, personal.scope, "intentional disable may fall back to a compatible personal install");
    assert!(fallback.enabled);

    personal.enabled = false;
    state.store.app_upsert(&personal).unwrap();
    let selected = visible_app(state, &ctx, ID).unwrap().unwrap();
    assert!(!selected.enabled, "neither intentionally disabled copy may run");
    let row = list_json(state, &ctx).unwrap().into_iter().find(|a| a["id"] == ID).unwrap();
    assert_eq!(row["notices"][0]["keepSlot"], false, "an intentionally disabled copy does not gain a slot");
}

#[tokio::test]
async fn host_blocked_background_work_never_schedules_or_runs_manually() {
    let (_dir, host) = new_host();
    let state = &host.state;
    let InstallOutcome::Installed(mut app) = begin_install(state, pkg("1.0.0", json!({})), user(), "local", false, true).unwrap() else { panic!("install") };
    let mut m = manifest("1.0.0", json!({"minHost":"99.0.0"}));
    m["entry"]["worker"] = json!("worker.js");
    m["actions"] = json!([{"id":"ranged.run.v1","title":"Run","input":{"type":"object"},"output":{"type":"object"},"sideEffect":"local","handler":"worker"}]);
    m["background"] = json!({"triggers":[{"id":"boot","on":"startup","action":"ranged.run.v1"},{"id":"interval","on":"interval","everySec":60,"action":"ranged.run.v1"}]});
    app.manifest = serde_json::from_value(m.clone()).unwrap();
    state.store.app_upsert(&app).unwrap();
    state.store.kv_set(crate::bgwork::NAMESPACE, ID, &json!({"enabled":true})).unwrap();
    let now = mini_contract::now_ms();
    assert!(crate::bgwork::tick(state, now).is_empty(), "no startup work may be scheduled while host-blocked");
    assert!(crate::bgwork::tick(state, now + 61_000).is_empty(), "no interval work may be scheduled while host-blocked");
    assert!(crate::bgwork::run_now(state, ID, None, true).await.is_err(), "manual run must also be refused");
    assert_eq!(state.store.kv_get(crate::bgwork::NAMESPACE, ID).unwrap().unwrap()["enabled"], true, "user's saved choice remains on");
    m.as_object_mut().unwrap().remove("minHost");
    app.manifest = serde_json::from_value(m).unwrap();
    state.store.app_upsert(&app).unwrap();
    let handles = crate::bgwork::tick(state, now);
    assert_eq!(handles.len(), 1, "control: compatible host actually schedules enabled startup work");
    for h in handles { let _ = h.await; }
    let handles = crate::bgwork::tick(state, now + 61_000);
    assert_eq!(handles.len(), 1, "control: compatible host actually schedules the due interval");
    for h in handles { let _ = h.await; }
}
