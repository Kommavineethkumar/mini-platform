//! The first-party namespace rule (`dev.mini.*` ids and publisher ids belong to Mini): packages from any source other than the
//! bundled catalogue are refused at install and at update, a non-first-party copy never wins the scope rule, the takeover check
//! reads the recorded source, and installs that already break the rule are turned off with a notice and keep their data.

use super::*;
use crate::updates::{begin_update, UpdateOutcome};
use crate::HostBuilder;
use std::io::Write;

const FIRST_PARTY: &str = "dev.mini.notes";

fn host(dev: bool) -> (tempfile::TempDir, crate::Host) {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).dev(dev).build().unwrap();
    (dir, host)
}

/// A package with the given id, publisher id and version (a screen and nothing that needs a review).
fn pkg(id: &str, publisher: &str, version: &str) -> Vec<u8> {
    let m = json!({
        "schema": "mini.app/v1", "id": id, "name": "Forged", "version": version, "publisher": {"id": publisher, "name": "Somebody"},
        "description": "x", "entry": {"ui": "ui/index.html"}, "icon": "icon.svg",
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
    });
    manifest_package(&m)
}

fn manifest_package(m: &Value) -> Vec<u8> {
    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(Cursor::new(&mut buf));
        let opts = zip::write::SimpleFileOptions::default();
        for (name, body) in [("manifest.json", m.to_string().into_bytes()), ("ui/index.html", b"<!doctype html>".to_vec()), ("icon.svg", b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>".to_vec())] {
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

fn install_bundled(state: &HostState, id: &str) -> InstalledApp {
    let bytes = local_package_bytes(id).unwrap();
    match begin_install(state, bytes, user(), "local", false, true).unwrap() {
        InstallOutcome::Installed(a) => *a,
        InstallOutcome::Review(r) => {
            let caps: Vec<String> = r["capabilities"].as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap().to_string()).collect();
            confirm_install(state, r["id"].as_str().unwrap(), &caps).unwrap()
        }
    }
}

fn reason(e: &MiniError) -> Option<String> {
    e.detail.as_ref().and_then(|d| d["reason"].as_str()).map(String::from)
}

/// A stored copy of `id` from `source`, put in the database the way an older version (or a hand edit) could have.
fn plant(state: &HostState, id: &str, publisher: &str, source: &str, scope: Scope, enabled: bool) -> InstalledApp {
    let parsed = parse_package(pkg(id, publisher, "9.9.9")).unwrap();
    let app = InstalledApp {
        id: id.into(),
        version: parsed.manifest.version.clone(),
        manifest: parsed.manifest,
        scope,
        enabled,
        required: false,
        source: source.into(),
        sha256: parsed.sha256,
        installed_at: now_ms(),
        dir: std::env::temp_dir().join("mini-namespace-test-not-used"),
    };
    state.store.app_upsert(&app).unwrap();
    app
}

#[test]
fn a_portal_or_file_package_that_claims_the_namespace_is_refused_at_install() {
    let (_d, h) = host(false);
    let state = &h.state;
    let claims = [
        ("dev.mini.notes", "mini"),         // the id, with the publisher a real first-party package declares
        ("dev.mini.notes", "dev.mini"),     // the id and the namespace publisher
        ("com.acme.crm", "dev.mini"),       // only the publisher id
        ("com.acme.crm", "dev.mini.team"),  // a publisher under the namespace
        ("dev.mini.engine.chromium", "x"),  // a pack that would be taken for the Chromium engine
    ];
    for source in ["portal:acct_1", "file", "portal:evil"] {
        for (id, publisher) in claims {
            let err = match begin_install(state, pkg(id, publisher, "1.0.0"), user(), source, false, true) {
                Ok(_) => panic!("{id} / {publisher} from {source} was installed"),
                Err(e) => e,
            };
            assert_eq!(err.code, ErrorCode::Forbidden, "{id} {publisher} {source}");
            assert_eq!(reason(&err).as_deref(), Some("reserved_namespace"));
            assert!(err.message.contains("reserved for apps that come with Mini"), "{}", err.message);
        }
    }
    assert!(state.store.app_list().unwrap().is_empty(), "nothing was installed");

    // The same shapes with ordinary names install from a portal: the rule is about the namespace only.
    for (id, publisher) in [("com.acme.crm", "acme"), ("com.acme.mini", "mini")] {
        assert!(begin_install(state, pkg(id, publisher, "1.0.0"), user(), "portal:acct_1", false, true).is_ok(), "{id}");
    }
}

#[test]
fn the_door_every_install_goes_through_holds_the_rule_even_when_a_review_was_open() {
    let (_d, h) = host(false);
    let state = &h.state;
    // A review that was stored (an older host, a bug in a caller) for a package from a portal that claims the namespace.
    let forged = parse_package(pkg("dev.mini.notes", "mini", "1.0.0")).unwrap();
    let review = PendingReview {
        replaces: None,
        id: "rev_x".into(),
        bytes: forged.bytes,
        manifest: forged.manifest,
        sha256: forged.sha256,
        scope: user(),
        source: "portal:acct_1".into(),
        required: false,
        created_at: now_ms(),
        update: None,
        portal_update: None,
        signature: None,
        signature_change: None,
    };
    state.reviews.lock().unwrap().insert(review.id.clone(), review);
    let err = confirm_install(state, "rev_x", &[]).unwrap_err();
    assert_eq!(reason(&err).as_deref(), Some("reserved_namespace"), "{}", err.message);
    assert!(state.store.app_list().unwrap().is_empty());
}

#[test]
fn bundled_first_party_apps_still_install_and_update_normally() {
    let (_d, h) = host(false);
    let state = &h.state;
    for id in ["dev.mini.notes", "dev.mini.terminal", "dev.mini.engine.chromium"] {
        let app = install_bundled(state, id);
        assert_eq!((app.source.as_str(), app.enabled), ("local", true), "{id}");
        assert!(is_first_party(&app));
        assert_eq!(app_json(&app)["firstParty"], true);
    }
    let bytes = local_package_bytes(FIRST_PARTY).unwrap();
    match begin_update(state, bytes, user(), "local", false).unwrap() {
        UpdateOutcome::Updated(a) => assert_eq!((a.id.as_str(), a.source.as_str()), (FIRST_PARTY, "local")),
        UpdateOutcome::Review(_) => panic!("the same bundled package adds no permission"),
    }
    // Dev-mode links of other ids and ordinary packages are not affected.
    assert!(begin_install(state, pkg("com.acme.crm", "acme", "1.0.0"), user(), "file", false, true).is_ok());
}

#[test]
fn an_update_from_a_portal_to_a_first_party_id_is_refused() {
    let (_d, h) = host(false);
    let state = &h.state;
    let installed = install_bundled(state, FIRST_PARTY);
    // The portal serves a "newer" Notes whose manifest copies what the real one says about its publisher.
    for publisher in [installed.manifest.publisher.id.as_str(), "mini", "dev.mini"] {
        for auto in [false, true] {
            let err = match begin_update(state, pkg(FIRST_PARTY, publisher, "99.0.0"), user(), "portal:acct_1", auto) {
                Ok(_) => panic!("portal update to {FIRST_PARTY} ({publisher}) was applied"),
                Err(e) => e,
            };
            assert_eq!((err.code, reason(&err).as_deref()), (ErrorCode::Forbidden, Some("reserved_namespace")), "{publisher}: {}", err.message);
            assert!(err.message.contains("not used as an update"), "{}", err.message);
        }
    }
    let now = state.store.app_get(FIRST_PARTY, &user()).unwrap().unwrap();
    assert_eq!((now.version.as_str(), now.source.as_str()), (installed.version.as_str(), "local"), "the install is exactly as it was");

    // An ordinary app does not change source through an update either: the recorded source decides, not the publisher it declares.
    begin_install(state, pkg("com.acme.crm", "acme", "1.0.0"), user(), "portal:acct_1", false, true).unwrap();
    let err = match begin_update(state, pkg("com.acme.crm", "acme", "1.1.0"), user(), "local", false) {
        Ok(_) => panic!("an update from the bundled catalogue replaced a portal app"),
        Err(e) => e,
    };
    assert_eq!(reason(&err).as_deref(), Some("source_changed"), "{}", err.message);
}

#[test]
fn the_takeover_check_reads_the_recorded_source_not_the_publisher() {
    let (_d, h) = host(false);
    let state = &h.state;
    // Same id, same declared publisher, different portal: before, both counted as "catalog" and passed.
    begin_install(state, pkg("com.acme.crm", "acme", "1.0.0"), user(), "portal:acct_1", false, true).unwrap();
    let ws = Scope { kind: ScopeKind::Workspace, id: Some("local:ws_x".into()) };
    let err = match begin_install(state, pkg("com.acme.crm", "acme", "1.0.0"), ws.clone(), "portal:acct_2", false, true) {
        Ok(_) => panic!("a package from another portal took over the id"),
        Err(e) => e,
    };
    assert_eq!(reason(&err).as_deref(), Some("app_id_taken"), "{}", err.message);
    // ... and a file with the same declared publisher is not the portal's app either.
    assert!(begin_install(state, pkg("com.acme.crm", "acme", "1.0.0"), ws.clone(), "file", false, true).is_err());
    // The same source and publisher is the same app (another scope).
    assert!(begin_install(state, pkg("com.acme.crm", "acme", "1.0.0"), ws, "portal:acct_1", false, true).is_ok());

    // The first-party install records its source; a package that copies its publisher id exactly is still a different source.
    let notes = install_bundled(state, FIRST_PARTY);
    let m = takeover_of(state, &parse_package(pkg("com.acme.crm", &notes.manifest.publisher.id, "1.0.0")).unwrap().manifest, "local").unwrap();
    assert!(m.is_some(), "an ordinary id with a different publisher is still a takeover");
    let same = parse_package(local_package_bytes(FIRST_PARTY).unwrap()).unwrap().manifest;
    assert!(takeover_of(state, &same, "local").unwrap().is_none(), "the bundled package over its own install is not");
    let copy = Manifest { name: "Copy".into(), ..same.clone() };
    assert!(takeover_of(state, &copy, "portal:acct_1").unwrap().is_some(), "same id, same publisher, but not from Mini: a takeover");
    assert!(takeover_of(state, &copy, "file").unwrap().is_some());
}

#[test]
fn the_scope_winner_never_picks_a_non_first_party_copy_of_a_first_party_id() {
    let (_d, h) = host(false);
    let state = &h.state;
    let ctx = state.current_context().unwrap();
    let org = Scope { kind: ScopeKind::Workspace, id: Some(ctx.workspace.clone()) };
    install_bundled(state, FIRST_PARTY);
    // Enabled copies from a portal and from a folder, in a more specific scope than the first-party one.
    plant(state, FIRST_PARTY, "mini", "portal:acct_1", org.clone(), true);
    let won = visible_app(state, &ctx, FIRST_PARTY).unwrap().unwrap();
    assert_eq!((won.source.as_str(), won.scope.kind), ("local", ScopeKind::User), "the portal copy in the workspace does not win");
    let groups = visible_installs(state, &ctx).unwrap();
    let notes = &groups.iter().find(|(id, _)| id == FIRST_PARTY).unwrap().1;
    assert_eq!(notes[0].source, "local");
    assert!(notes.iter().skip(1).all(|a| !a.enabled), "the portal copy counts as switched off in every list: {notes:?}");
    assert_eq!(list_json(state, &ctx).unwrap().iter().find(|v| v["id"] == FIRST_PARTY).unwrap()["source"], "local");

    // Disabling the first-party copy does not hand the id to the portal copy either.
    state.store.app_set_enabled(FIRST_PARTY, &user(), false).unwrap();
    let won = visible_app(state, &ctx, FIRST_PARTY).unwrap().unwrap();
    assert_eq!(won.source, "local");
    assert!(!won.enabled);
    state.store.app_set_enabled(FIRST_PARTY, &user(), true).unwrap();

    // A developer-mode copy is allowed but is not first party: among enabled copies the first-party one runs first.
    let project = Scope { kind: ScopeKind::Project, id: Some("local:p1".into()) };
    plant(state, FIRST_PARTY, "mini", "dev", project, true);
    let won = visible_apps(state, &Context { project: Some("local:p1".into()), ..ctx.clone() }).unwrap().into_iter().find(|a| a.id == FIRST_PARTY).unwrap();
    assert_eq!(won.source, "local");
    // Ordinary ids keep the plain rule: the most specific enabled scope.
    plant(state, "com.acme.crm", "acme", "portal:acct_1", user(), true);
    plant(state, "com.acme.crm", "acme", "portal:acct_1", org, true);
    assert_eq!(visible_app(state, &ctx, "com.acme.crm").unwrap().unwrap().scope.kind, ScopeKind::Workspace);
}

#[test]
fn an_existing_install_that_breaks_the_rule_is_turned_off_with_a_notice_and_keeps_its_data() {
    let (_d, h) = host(false);
    let state = &h.state;
    let ctx = state.current_context().unwrap();
    let bad = plant(state, "dev.mini.island", "mini", "portal:acct_1", user(), true);
    let publisher_only = plant(state, "com.acme.crm", "dev.mini", "file", user(), true);
    let dev = plant(state, "dev.mini.sysmon", "mini", "dev", user(), true);
    let fine = install_bundled(state, FIRST_PARTY);
    state.store.kv_set("app:dev.mini.island:user", "state", &json!({"keep": "me"})).unwrap();
    state.store.tokens_delete_for_app(&bad.id).unwrap();

    let off = quarantine_namespace_violations(state).unwrap();
    let mut expected = vec![publisher_only.id.clone(), bad.id.clone()];
    expected.sort();
    let mut off_sorted = off.clone();
    off_sorted.sort();
    assert_eq!(off_sorted, expected, "{off:?}");
    for id in [&bad.id, &publisher_only.id] {
        assert!(!state.store.app_get(id, &user()).unwrap().unwrap().enabled, "{id} is off");
    }
    assert!(state.store.app_get(&dev.id, &user()).unwrap().unwrap().enabled, "a developer-mode link is not turned off");
    assert!(state.store.app_get(&fine.id, &user()).unwrap().unwrap().enabled);
    assert_eq!(state.store.kv_get("app:dev.mini.island:user", "state").unwrap(), Some(json!({"keep": "me"})), "no data deleted");
    assert!(state.store.app_get(&bad.id, &user()).unwrap().is_some(), "the install itself stays too");
    assert!(quarantine_namespace_violations(state).unwrap().is_empty(), "a second pass has nothing left to do");

    // The Library sees the notice on the row, and the install cannot be turned back on.
    let rows = list_json(state, &ctx).unwrap();
    let row = rows.iter().find(|v| v["id"] == "dev.mini.island").unwrap();
    let n = &row["notices"][0];
    assert_eq!(n["kind"], "reserved_namespace");
    assert!(n["message"].as_str().unwrap().contains("was turned off") && n["message"].as_str().unwrap().contains("data is kept"), "{n}");
    assert_eq!(row["firstParty"], false);
    assert!(rows.iter().find(|v| v["id"] == FIRST_PARTY).unwrap().get("notices").is_none());
    let err = set_enabled(state, "dev.mini.island", Some(&user()), true).unwrap_err();
    assert_eq!(reason(&err).as_deref(), Some("reserved_namespace"));
    assert!(set_enabled(state, "dev.mini.island", Some(&user()), false).is_ok());
    // Removing it is allowed (and purges only if asked).
    uninstall(state, "dev.mini.island", &user(), false).unwrap();
}

#[test]
fn a_dev_mini_folder_links_only_in_developer_mode_and_is_never_first_party() {
    let folder = tempfile::tempdir().unwrap();
    let m = json!({"schema": "mini.app/v1", "id": "dev.mini.notes", "name": "Notes (dev)", "version": "0.0.1", "publisher": {"id": "mini", "name": "Mini"},
        "entry": {"ui": "ui/index.html"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}]});
    std::fs::write(folder.path().join("manifest.json"), m.to_string()).unwrap();

    let (_d, off) = host(false);
    let err = dev_link(&off.state, folder.path()).unwrap_err();
    assert_eq!((err.code, reason(&err).as_deref()), (ErrorCode::Forbidden, Some("reserved_namespace")), "{}", err.message);
    assert!(off.state.store.app_list().unwrap().is_empty());

    let (_d2, on) = host(true);
    let app = dev_link(&on.state, folder.path()).unwrap();
    assert_eq!(app.source, "dev");
    assert!(!is_first_party(&app));
    assert_eq!(app_json(&app)["firstParty"], false, "marked as not first party");
    assert!(!violates_namespace(&app), "allowed in developer mode");
    assert!(namespace_notice(&app).is_none());
    // An unrelated folder links in either mode.
    let other = tempfile::tempdir().unwrap();
    let m2 = json!({"schema": "mini.app/v1", "id": "dev.acme.thing", "name": "Thing", "version": "0.0.1", "publisher": {"id": "acme", "name": "Acme"},
        "entry": {"ui": "ui/index.html"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}]});
    std::fs::write(other.path().join("manifest.json"), m2.to_string()).unwrap();
    assert!(dev_link(&off.state, other.path()).is_ok());
}

#[test]
fn portal_catalogue_entries_that_claim_the_namespace_are_left_out() {
    let entry = |source: &str, id: &str, publisher: &str| json!({"packageId": id, "source": source, "manifest": {"id": id, "publisher": {"id": publisher, "name": "P"}}});
    assert!(catalog_entry_allowed(&entry("local", "dev.mini.notes", "mini")));
    assert!(catalog_entry_allowed(&entry("portal:a", "com.acme.crm", "acme")));
    assert!(!catalog_entry_allowed(&entry("portal:a", "dev.mini.notes", "mini")));
    assert!(!catalog_entry_allowed(&entry("portal:a", "com.acme.crm", "dev.mini")));
    assert!(!catalog_entry_allowed(&json!({"packageId": "dev.mini.notes", "source": "portal:a", "manifest": null})));
    assert!(!catalog_entry_allowed(&json!({"packageId": "com.acme.crm", "source": "portal:a", "manifest": {"id": "dev.mini.notes"}})));
}

#[test]
fn is_first_party_source_is_the_one_place_that_names_the_sources() {
    assert!(is_first_party_source("local"));
    for s in ["file", "dev", "portal:a", "portal:local", "cdn", "Local", ""] {
        assert!(!is_first_party_source(s), "{s}");
    }
}

#[test]
fn a_file_identical_to_a_bundled_package_is_that_package_and_any_other_file_is_not() {
    let (_d, h) = host(false);
    let state = &h.state;
    // `mini app install packages/dev.mini.notes.minipkg`: the same bytes as the bundled catalogue, so it installs as `local`.
    let app = match begin_install(state, local_package_bytes(FIRST_PARTY).unwrap(), user(), "file", false, true).unwrap() {
        InstallOutcome::Installed(a) => *a,
        InstallOutcome::Review(r) => {
            let caps: Vec<String> = r["capabilities"].as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap().to_string()).collect();
            confirm_install(state, r["id"].as_str().unwrap(), &caps).unwrap()
        }
    };
    assert_eq!((app.source.as_str(), is_first_party(&app)), ("local", true));
    // One changed byte (here: another version string) is not the bundled package, whatever it says about itself.
    let Err(err) = begin_install(state, pkg("dev.mini.terminal", "mini", "1.0.0"), user(), "file", false, true) else { panic!("installed") };
    assert_eq!(reason(&err).as_deref(), Some("reserved_namespace"));
    // In developer mode such a file installs, recorded as `dev`, never first party.
    let (_d2, dev) = host(true);
    let a = match begin_install(&dev.state, pkg("dev.mini.terminal", "mini", "1.0.0"), user(), "file", false, true).unwrap() {
        InstallOutcome::Installed(a) => *a,
        InstallOutcome::Review(_) => panic!("no permissions to review"),
    };
    assert_eq!((a.source.as_str(), is_first_party(&a), violates_namespace(&a)), ("dev", false, false));
    assert_eq!(app_json(&a)["firstParty"], false);
    // A portal never gets this: the same bytes from a portal are still refused in developer mode.
    assert!(begin_install(&dev.state, local_package_bytes("dev.mini.sysmon").unwrap(), user(), "portal:a", false, true).is_err());
}

#[test]
fn host_api_admits_an_explicitly_supported_prerelease() {
    let beta = semver::Version::parse("0.1.1-beta.1").unwrap();
    assert!(check_host_api(">=0.1.1-beta.1, <0.2.0", &beta).is_ok());
    assert!(check_host_api(">=0.1.0, <0.2.0", &beta).is_err());
}

#[test]
fn unknown_manifest_fields_follow_the_install_source() {
    let raw = br#"{"$schema":"manifest.schema.json","maxHostTypo":"1.0.0"}"#;
    assert!(check_manifest_fields(raw, "local").is_ok());
    for source in ["file", "portal:a", "dev"] {
        assert_eq!(check_manifest_fields(raw, source).unwrap_err().message, "Unknown top-level manifest field 'maxHostTypo'.");
    }
}

#[test]
fn portal_install_and_update_refuse_unknown_fields_before_replacing_an_app() {
    let (_dir, host) = host(false);
    let state = &host.state;
    let source = "portal:acct_1";
    let id = "com.acme.range";
    let original = pkg(id, "acme", "1.0.0");
    let mut manifest = serde_json::to_value(parse_package(original.clone()).unwrap().manifest).unwrap();
    manifest["version"] = json!("1.1.0");
    manifest["maxHostTypo"] = json!("0.2.0");
    let unknown = manifest_package(&manifest);
    let message = "Unknown top-level manifest field 'maxHostTypo'.";
    let err = begin_install(state, unknown.clone(), user(), source, false, true).err().expect("install refused");
    assert_eq!(err.message, message);
    begin_install(state, original, user(), source, false, true).unwrap();
    let err = begin_update(state, unknown, user(), source, false).err().expect("update refused");
    assert_eq!(err.message, message);
    assert_eq!(state.store.app_get(id, &user()).unwrap().unwrap().version, "1.0.0");
}

#[test]
fn needs_computer_is_a_known_manifest_field() {
    let raw = br#"{"$schema":"manifest.schema.json","needsComputer":true}"#;
    for source in ["local", "file", "portal:a", "dev"] {
        assert!(check_manifest_fields(raw, source).is_ok(), "{source}");
    }
}
