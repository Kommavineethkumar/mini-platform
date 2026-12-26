//! When does an install or update of an app with top-bar alerts (AK18) or background work (AK11) stop for the person?
//! Rule: only when those parts are NEW or CHANGED compared with the copy already installed. An unchanged reinstall or update keeps
//! the answer the person already gave, and Mini's own apps (a first-party source) are trusted and never asked (D23.1).

use super::*;
use crate::updates::{begin_update, UpdateOutcome};
use crate::HostBuilder;
use std::io::Write;

fn host() -> (tempfile::TempDir, crate::Host) {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap();
    (dir, host)
}

fn user() -> Scope {
    Scope { kind: ScopeKind::User, id: None }
}

const ID: &str = "dev.test.watcher";
const SRC: &str = "portal:acct_1";

fn alerts(on: &str) -> Value {
    json!([{ "id": "done", "kind": "generic", "title": "Done", "priority": "normal", "expiresSec": 60, "triggers": [{ "id": "t", "on": on, "minIntervalSec": 30 }] }])
}

fn background(every: u64) -> Value {
    json!({ "triggers": [{ "id": "tick", "on": "interval", "everySec": every, "action": "devtestwatcher.run.v1" }] })
}

/// A third-party package; `alerts_on` / `bg_every` switch the two parts on.
fn pkg(version: &str, alerts_on: Option<&str>, bg_every: Option<u64>) -> Vec<u8> {
    let mut m = json!({
        "schema": "mini.app/v1", "id": ID, "name": "Watcher", "version": version, "publisher": {"id": "test", "name": "Test"},
        "description": "x", "icon": "icon.svg", "entry": {"ui": "ui/index.html", "worker": "worker.js"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "actions": [{"id": "devtestwatcher.run.v1", "title": "Run", "sideEffect": "local", "handler": "worker"}],
    });
    if let Some(on) = alerts_on {
        m["topbar"] = json!({ "activities": alerts(on) });
    }
    if let Some(every) = bg_every {
        m["background"] = background(every);
    }
    zipped(m)
}

fn zipped(m: Value) -> Vec<u8> {
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(Cursor::new(&mut buf));
        let opts = zip::write::SimpleFileOptions::default();
        for (name, body) in [
            ("manifest.json", m.to_string().into_bytes()),
            ("ui/index.html", b"<!doctype html>".to_vec()),
            ("worker.js", b"export default {}".to_vec()),
            ("icon.svg", b"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" stroke=\"currentColor\"><path d=\"M5 12h14\"/></svg>".to_vec()),
        ] {
            zip.start_file(name, opts).unwrap();
            zip.write_all(&body).unwrap();
        }
        zip.finish().unwrap();
    }
    buf
}

fn begin(state: &HostState, bytes: Vec<u8>) -> InstallOutcome {
    begin_install(state, bytes, user(), SRC, false, false).unwrap()
}

/// Answer a review: allow every line, or none.
fn answer(state: &HostState, review: &Value, allow: bool) {
    let ids: Vec<String> = if allow { review["capabilities"].as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap().to_string()).collect() } else { vec![] };
    confirm_install(state, review["id"].as_str().unwrap(), &ids).unwrap();
}

fn review_of(o: InstallOutcome) -> Value {
    match o {
        InstallOutcome::Review(r) => r,
        InstallOutcome::Installed(_) => panic!("expected the person to be asked first"),
    }
}

fn installed(o: InstallOutcome) -> InstalledApp {
    match o {
        InstallOutcome::Installed(a) => *a,
        InstallOutcome::Review(r) => panic!("expected no review, got {r}"),
    }
}

fn consent(state: &HostState) -> Option<RuleDecision> {
    state.store.grant_list(Some(ID)).unwrap().into_iter().find(|g| g.capability == mini_contract::topbar_activities::CONSENT_ID).map(|g| g.decision)
}

#[test]
fn a_first_install_with_alerts_or_background_work_is_always_asked_for() {
    let (_d, h) = host();
    let state = &h.state;
    let r = review_of(begin(state, pkg("1.0.0", Some("app:job.done"), None)));
    assert!(r["capabilities"].as_array().unwrap().iter().any(|c| c["id"] == "topbar.alerts"), "{r}");
    state.reviews.lock().unwrap().clear();
    let r = review_of(begin(state, pkg("1.0.0", None, Some(3600))));
    assert_eq!(r["background"]["needsEnable"], true, "{r}");
}

/// An "always allow" for a kind of vault use, from an older Mini, is not the answer the person gave at the install. An update keeps
/// both, and the first also where an update by that Mini had left only the second.
#[test]
fn an_update_keeps_an_old_yes_to_one_vault_use_beside_the_installs_answer() {
    let keys = |version: &str| {
        zipped(json!({
            "schema": "mini.app/v1", "id": ID, "name": "Watcher", "version": version, "publisher": {"id": "test", "name": "Test"},
            "description": "x", "icon": "icon.svg", "entry": {"ui": "ui/index.html"},
            "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
            "capabilities": [{"id": "vault", "reason": "Fill logins"}],
        }))
    };
    for (allow, installs_answer_is_left) in [(true, true), (true, false), (false, true)] {
        let (_d, h) = host();
        let state = &h.state;
        let r = review_of(begin(state, keys("1.0.0")));
        answer(state, &r, allow);
        let install = state.store.grants_for(ID, "vault").unwrap().remove(0);
        let always = Grant { id: "gr_old".into(), constraints: json!({}), decision: RuleDecision::Allow, granted_by: crate::dispatch::GRANTED_BY_REQUEST.into(), ..install.clone() };
        state.store.grant_insert(&always).unwrap();
        if !installs_answer_is_left {
            state.store.grant_delete(&install.id).unwrap();
        }
        assert!(matches!(begin_update(state, keys("1.0.1"), user(), SRC, true).unwrap(), UpdateOutcome::Updated(_)));
        let mut now: Vec<_> = state.store.grants_for(ID, "vault").unwrap().into_iter().map(|g| (g.granted_by, g.decision, g.constraints)).collect();
        now.sort_by(|a, b| a.0.cmp(&b.0));
        if allow {
            assert_eq!(now, [("request".to_string(), RuleDecision::Allow, json!({ "op": "list" })), ("user".to_string(), RuleDecision::Allow, json!({}))]);
        } else {
            assert_eq!(now, [("user".to_string(), RuleDecision::Deny, json!({}))], "an old yes does not outlive a no to all of it");
        }
    }
}

#[test]
fn an_unchanged_reinstall_does_not_ask_again_and_keeps_the_answer_given() {
    for allow in [true, false] {
        let (_d, h) = host();
        let state = &h.state;
        let r = review_of(begin(state, pkg("1.0.0", Some("app:job.done"), Some(3600))));
        answer(state, &r, allow);
        let want = if allow { RuleDecision::Allow } else { RuleDecision::Deny };
        assert_eq!(consent(state), Some(want));
        // The same package again (and a fix release with the same alerts and background block): no review, and the answer stays.
        installed(begin(state, pkg("1.0.0", Some("app:job.done"), Some(3600))));
        assert_eq!(consent(state), Some(want), "a reinstall never turns a refusal into consent (allow={allow})");
        installed(begin(state, pkg("1.0.1", Some("app:job.done"), Some(3600))));
        assert_eq!(consent(state), Some(want), "allow={allow}");
    }
}

#[test]
fn changed_alerts_or_changed_background_work_ask_again() {
    let (_d, h) = host();
    let state = &h.state;
    let r = review_of(begin(state, pkg("1.0.0", Some("app:job.done"), Some(3600))));
    answer(state, &r, true);
    // Another event to listen to: asked.
    let r = review_of(begin(state, pkg("1.0.0", Some("app:job.failed"), Some(3600))));
    assert!(r["capabilities"].as_array().unwrap().iter().any(|c| c["id"] == "topbar.alerts"), "{r}");
    state.reviews.lock().unwrap().clear();
    // A different background schedule: asked.
    let r = review_of(begin(state, pkg("1.0.0", Some("app:job.done"), Some(60))));
    assert_eq!(r["background"]["needsEnable"], true, "{r}");
    answer(state, &r, true);
    // Back to nothing: an app that drops its alerts or background block asks for nothing new.
    installed(begin(state, pkg("1.0.0", None, None)));
}

#[test]
fn a_third_party_update_asks_only_for_what_changed() {
    let (_d, h) = host();
    let state = &h.state;
    let r = review_of(begin(state, pkg("1.0.0", Some("app:job.done"), Some(3600))));
    answer(state, &r, true);
    // Unchanged alerts and background block: updates in one step, nothing asked, the answer kept.
    match begin_update(state, pkg("1.1.0", Some("app:job.done"), Some(3600)), user(), SRC, true).unwrap() {
        UpdateOutcome::Updated(a) => assert_eq!(a.version, "1.1.0"),
        UpdateOutcome::Review(r) => panic!("{r}"),
    }
    assert_eq!(consent(state), Some(RuleDecision::Allow));
    // Changed alerts: a review that marks the alerts line; the host never installs it on its own.
    let err = begin_update(state, pkg("1.2.0", Some("app:job.failed"), Some(3600)), user(), SRC, true).err().expect("auto never installs an update that needs the review");
    assert_eq!(err.detail.as_ref().and_then(|d| d["reason"].as_str()), Some("needs_review"));
    match begin_update(state, pkg("1.2.0", Some("app:job.failed"), Some(3600)), user(), SRC, false).unwrap() {
        UpdateOutcome::Review(r) => assert_eq!(r["update"]["added"][0]["id"], "topbar.alerts", "{r}"),
        UpdateOutcome::Updated(_) => panic!("changed alerts were installed without asking"),
    }
    state.reviews.lock().unwrap().clear();
    // Changed background block: asked too.
    match begin_update(state, pkg("1.2.0", Some("app:job.done"), Some(60)), user(), SRC, false).unwrap() {
        UpdateOutcome::Review(r) => assert_eq!(r["update"]["added"][0]["id"], "background", "{r}"),
        UpdateOutcome::Updated(_) => panic!("a changed background block was installed without asking"),
    }
}

#[test]
fn mini_own_apps_are_never_asked_about_their_alerts_or_background_work() {
    let (_d, h) = host();
    let state = &h.state;
    // Bundled Terminal declares alerts. Installed from the bundled catalogue (source `local`) it carries no alerts line, and
    // neither an unchanged reinstall nor an update stops for them.
    let bytes = local_package_bytes("dev.mini.terminal").unwrap();
    let parsed = parse_package(bytes.clone()).unwrap();
    assert!(mini_contract::topbar_activities::has_triggers(&parsed.manifest), "the premise: Terminal declares alerts");
    let first = begin_install(state, bytes.clone(), user(), "local", false, false).unwrap();
    let first = match first {
        InstallOutcome::Review(r) => {
            let ids: Vec<String> = r["capabilities"].as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap().to_string()).collect();
            assert!(!ids.iter().any(|i| i == "topbar.alerts"), "no alerts line for Mini's own app: {ids:?}");
            confirm_install(state, r["id"].as_str().unwrap(), &ids).unwrap()
        }
        InstallOutcome::Installed(a) => *a,
    };
    assert!(is_first_party(&first));
    // Whatever its other permissions need, the alerts and background parts add no stop: the forced-review rule is off for first party.
    let again = begin_install(state, bytes.clone(), user(), "local", false, false).unwrap();
    if let InstallOutcome::Review(r) = &again {
        let ids: Vec<&str> = r["capabilities"].as_array().unwrap().iter().filter_map(|c| c["id"].as_str()).collect();
        assert!(ids.iter().all(|i| *i != "topbar.alerts"), "{ids:?}");
        // The only reason left is a permission the app asks for; those are the same as in the first install.
        assert!(parsed.manifest.capabilities.iter().any(|c| !AUTO_GRANTED.contains(&c.id.as_str())), "a review for Terminal needs a real permission behind it: {r}");
    }
}

/// The app under review is not installed, so its icon address has nothing to serve: the review brings the picture itself, the same
/// one the address gives once the app is added.
#[test]
fn a_review_brings_the_icon_the_app_will_have() {
    let (_dir, host) = host();
    let review = review_of(begin(&host.state, pkg("1.0.0", None, Some(600))));
    let icon = review["icon"].as_str().unwrap();
    assert!(icon.starts_with("<svg") && icon.contains("M5 12h14") && icon.contains("color=\"#ffffff\""), "{icon}");
}
