//! Per-app organisation configuration over HTTP: schema from the manifest, levels, inheritance, permissions, validation, audit.

use crate::common;
use common::*;
use serde_json::{json, Value};

const APP: &str = "dev.test.sample";

fn settings() -> Value {
    json!([
        {"key": "region", "type": "enum", "title": "Region", "options": ["eu", "us", "apac"], "default": "eu"},
        {"key": "limit", "type": "integer", "title": "Limit", "min": 1, "max": 10},
        {"key": "motd", "type": "text", "title": "Message", "maxLength": 40},
        {"key": "beta", "type": "boolean", "title": "Beta features", "default": false},
        {"key": "rules", "type": "json", "title": "Rules"},
        {"key": "orgonly", "type": "string", "title": "Org only", "levels": ["org"]}
    ])
}

/// Org Acme with the sample app published to it, plus people in every role that matters.
struct Setup {
    p: TestPortal,
    c: Crew,
    project_manager: String,
}

fn setup() -> Setup {
    let p = start();
    let c = crew(&p);
    p.ok(p.upload(&c.w.op, &settings_package(APP, settings()), &[("scopeKind", "org"), ("scopeId", &c.w.org)]));
    // rahul manages the project; priya is workspace admin of Engineering
    let (_, rid) = (0, c.rahul_id.clone());
    p.ok(p.put(&format!("/projects/{}/members", c.w.project), &c.w.op, json!({"members": [{"userId": rid, "role": "manager"}]})));
    let project_manager = c.rahul.clone();
    Setup { p, c, project_manager }
}

fn cfg(s: &Setup, token: &str, q: &str) -> Value {
    s.p.ok(s.p.get(&format!("/orgs/{}/apps/{APP}/config{q}", s.c.w.org), token))
}

#[test]
fn effective_config_is_defaults_then_org_then_workspace_then_project_with_sources() {
    let s = setup();
    let (p, w) = (&s.p, &s.c.w);
    let v = cfg(&s, &w.op, "");
    assert_eq!(v["values"], json!({"region": "eu", "beta": false}));
    assert_eq!(v["sources"], json!({"region": "default", "beta": "default"}));
    assert_eq!(v["schema"].as_array().unwrap().len(), 6);
    assert_eq!(v["level"], "org");

    // org level
    let r = p.ok(p.put(&format!("/orgs/{}/apps/{APP}/config", w.org), &w.op, json!({"values": {"region": "us", "motd": "Hello"}})));
    assert_eq!(r["values"]["region"], "us");
    assert_eq!(r["sources"]["region"], "org");
    // workspace level sets a different key and overrides one
    let ws = format!("/workspaces/{}/apps/{APP}/config", w.eng);
    let r = p.ok(p.put(&ws, &w.op, json!({"values": {"limit": 3, "motd": "Engineering"}})));
    assert_eq!(r["workspaceId"], w.eng.as_str());
    assert_eq!(r["values"], json!({"region": "us", "beta": false, "limit": 3, "motd": "Engineering"}));
    assert_eq!(r["sources"], json!({"region": "org", "beta": "default", "limit": "workspace", "motd": "workspace"}));
    // project level
    let pj = format!("/projects/{}/apps/{APP}/config", w.project);
    let r = p.ok(p.put(&pj, &w.op, json!({"values": {"region": "apac", "beta": true}})));
    assert_eq!(r["sources"]["region"], "project");
    assert_eq!(r["values"]["limit"], 3, "the project inherits the workspace's limit");
    assert_eq!(r["layers"]["org"], json!({"region": "us", "motd": "Hello"}));
    assert_eq!(r["layers"]["workspace"], json!({"limit": 3, "motd": "Engineering"}));
    assert_eq!(r["layers"]["project"], json!({"region": "apac", "beta": true}));

    // the query form answers the same, and a sibling scope does not see the project's value
    let q = cfg(&s, &w.op, &format!("?workspace={}&project={}", w.eng, w.project));
    assert_eq!(q["values"], r["values"]);
    let org_only = cfg(&s, &w.op, "");
    assert_eq!(org_only["values"]["region"], "us");
    let support = cfg(&s, &w.op, &format!("?workspace={}", w.support));
    assert_eq!(support["values"], json!({"region": "us", "beta": false, "motd": "Hello"}));

    // null resets a key to what it inherits
    let r = p.ok(p.put(&pj, &w.op, json!({"values": {"region": null}})));
    assert_eq!(r["values"]["region"], "us");
    assert_eq!(r["sources"]["region"], "org");
    assert!(r["layers"]["project"].get("region").is_none());
    // emptying a level removes its row; reading still works
    let r = p.ok(p.put(&pj, &w.op, json!({"values": {"beta": null}})));
    assert_eq!(r["layers"]["project"], json!({}));
}

#[test]
fn keys_can_be_limited_to_levels() {
    let s = setup();
    let (p, w) = (&s.p, &s.c.w);
    p.ok(p.put(&format!("/orgs/{}/apps/{APP}/config", w.org), &w.op, json!({"values": {"orgonly": "x"}})));
    let (st, v) = p.put(&format!("/workspaces/{}/apps/{APP}/config", w.eng), &w.op, json!({"values": {"orgonly": "y"}}));
    assert_eq!(st, 400, "{v}");
    assert!(v["error"]["message"].as_str().unwrap().contains("Org only"));
}

#[test]
fn only_the_right_admins_write_each_level() {
    let s = setup();
    let (p, c) = (&s.p, &s.c);
    let org = format!("/orgs/{}/apps/{APP}/config", c.w.org);
    let ws = format!("/workspaces/{}/apps/{APP}/config", c.w.eng);
    let sup = format!("/workspaces/{}/apps/{APP}/config", c.w.support);
    let pj = format!("/projects/{}/apps/{APP}/config", c.w.project);
    let body = json!({"values": {"limit": 2}});

    // a member of Engineering writes nothing at org or workspace level
    assert_eq!(p.put(&org, &c.rahul, body.clone()).0, 403);
    assert_eq!(p.put(&ws, &c.rahul, body.clone()).0, 403);
    // workspace admin: their workspace yes, the org no, a workspace they cannot see is invisible
    assert_eq!(p.put(&org, &c.priya, body.clone()).0, 403);
    assert_eq!(p.put(&ws, &c.priya, body.clone()).0, 200);
    assert_eq!(p.put(&sup, &c.priya, body.clone()).0, 404);
    // project manager: the project yes, the workspace no
    assert_eq!(p.put(&pj, &s.project_manager, json!({"values": {"limit": 4}})).0, 200);
    assert_eq!(p.put(&ws, &s.project_manager, json!({"values": {"limit": 5}})).0, 403);
    // a guest reads but never writes
    assert_eq!(p.get(&org, &c.lena).0, 200);
    assert_eq!(p.get(&ws, &c.lena).0, 200);
    assert_eq!(p.put(&pj, &c.lena, body.clone()).0, 403);
    // an org member outside Engineering cannot even see its configuration
    assert_eq!(p.get(&ws, &c.outsider).0, 404);
    assert_eq!(p.get(&format!("/orgs/{}/apps/{APP}/config?workspace={}", c.w.org, c.w.eng), &c.outsider).0, 404);
    // org admin (the operator is an owner everywhere) writes all three
    assert_eq!(p.put(&org, &c.w.op, body.clone()).0, 200);
    assert_eq!(p.put(&sup, &c.w.op, body).0, 200);
    // no token, no answer
    assert_eq!(p.call("GET", &org, None, None).0, 401);
    // a member sees the effective values their admins chose
    let v = p.ok(p.get(&format!("{org}?workspace={}&project={}", c.w.eng, c.w.project), &c.rahul));
    assert_eq!(v["values"]["limit"], 4);
    assert_eq!(v["can"], json!({"org": false, "workspace": false, "project": true}));
}

#[test]
fn values_are_validated_against_the_declaration() {
    let s = setup();
    let (p, w) = (&s.p, &s.c.w);
    let org = format!("/orgs/{}/apps/{APP}/config", w.org);
    for bad in [
        json!({"region": "mars"}),
        json!({"region": 3}),
        json!({"limit": 11}),
        json!({"limit": 1.5}),
        json!({"limit": "3"}),
        json!({"motd": "x".repeat(41)}),
        json!({"beta": "yes"}),
        json!({"nope": 1}),
    ] {
        let (st, v) = p.put(&org, &w.op, json!({"values": bad}));
        assert_eq!(st, 400, "{bad} -> {v}");
    }
    // nothing was stored by the failed writes, and a good write after them works
    assert_eq!(cfg(&s, &w.op, "")["layers"]["org"], json!({}));
    p.ok(p.put(&org, &w.op, json!({"values": {"rules": {"a": [1, 2, {"b": null}]}, "limit": 10}})));
    assert_eq!(cfg(&s, &w.op, "")["values"]["rules"]["a"][2], json!({"b": null}));
    // one bad key refuses the whole write
    let (st, _) = p.put(&org, &w.op, json!({"values": {"limit": 2, "region": "mars"}}));
    assert_eq!(st, 400);
    assert_eq!(cfg(&s, &w.op, "")["values"]["limit"], 10);
    // a document that is too big
    let big = json!({"values": {"rules": "x".repeat(70_000)}});
    assert_eq!(p.put(&org, &w.op, big).0, 400);
}

#[test]
fn every_change_is_audited_and_a_no_op_is_not() {
    let s = setup();
    let (p, w) = (&s.p, &s.c.w);
    let ws = format!("/workspaces/{}/apps/{APP}/config", w.eng);
    p.ok(p.put(&ws, &w.op, json!({"values": {"limit": 2, "motd": "a"}})));
    p.ok(p.put(&ws, &w.op, json!({"values": {"limit": 2}})));
    p.ok(p.put(&ws, &w.op, json!({"values": {"motd": null}})));
    let a = p.ok(p.get(&format!("/orgs/{}/audit?action=appconfig.update", w.org), &w.op));
    let rows = a["audit"].as_array().unwrap();
    assert_eq!(rows.len(), 2, "{a}");
    let newest = &rows[0];
    assert_eq!(newest["targetId"], APP);
    assert_eq!(newest["detail"]["level"], "workspace");
    assert_eq!(newest["detail"]["scopeId"], w.eng.as_str());
    assert_eq!(newest["detail"]["cleared"], json!(["motd"]));
    assert_eq!(rows[1]["detail"]["keys"].as_array().unwrap().len(), 2);
}

#[test]
fn apps_list_shows_declared_settings_and_how_much_is_configured() {
    let s = setup();
    let (p, w) = (&s.p, &s.c.w);
    let l = p.ok(p.get(&format!("/orgs/{}/apps", w.org), &s.c.rahul));
    let apps = l["apps"].as_array().unwrap();
    assert_eq!(apps.len(), 1);
    assert_eq!(apps[0]["appId"], APP);
    assert_eq!(apps[0]["configured"], json!({"org": 0, "workspaces": 0, "projects": 0}));
    p.ok(p.put(&format!("/orgs/{}/apps/{APP}/config", w.org), &w.op, json!({"values": {"limit": 2}})));
    p.ok(p.put(&format!("/workspaces/{}/apps/{APP}/config", w.eng), &w.op, json!({"values": {"limit": 3}})));
    let l = p.ok(p.get(&format!("/orgs/{}/apps", w.org), &s.c.rahul));
    assert_eq!(l["apps"][0]["configured"], json!({"org": 1, "workspaces": 1, "projects": 0}));
    // an app that declares nothing is not offered, and asking for its config is not found
    let plain = mini_portal::scan::build_package(&[
        ("manifest.json", br#"{"schema":"mini.app/v1","id":"dev.test.plain","name":"Plain","version":"1.0.0","publisher":{"id":"t","name":"T"},"entry":{"ui":"index.html"},"views":[{"id":"main","title":"Main"}]}"#),
        ("index.html", b"<p>plain</p>"),
    ])
    .unwrap();
    p.ok(p.upload(&w.op, &plain, &[("scopeKind", "org"), ("scopeId", &w.org)]));
    assert_eq!(p.ok(p.get(&format!("/orgs/{}/apps", w.org), &s.c.rahul))["apps"].as_array().unwrap().len(), 1);
    assert_eq!(p.get(&format!("/orgs/{}/apps/dev.test.plain/config", w.org), &w.op).0, 404);
    assert_eq!(p.get(&format!("/orgs/{}/apps/dev.test.missing/config", w.org), &w.op).0, 404);
    // the stored manifest keeps the declaration
    let pk = p.ok(p.get(&format!("/packages/{APP}/versions"), &w.op));
    assert_eq!(pk["versions"][0]["manifest"]["orgSettings"].as_array().unwrap().len(), 6);
}

#[test]
fn deleting_a_workspace_or_project_drops_its_configuration() {
    let s = setup();
    let (p, w) = (&s.p, &s.c.w);
    p.ok(p.put(&format!("/projects/{}/apps/{APP}/config", w.project), &w.op, json!({"values": {"limit": 2}})));
    p.ok(p.put(&format!("/workspaces/{}/apps/{APP}/config", w.support), &w.op, json!({"values": {"limit": 3}})));
    p.ok(p.delete(&format!("/projects/{}", w.project), &w.op));
    p.ok(p.delete(&format!("/workspaces/{}", w.support), &w.op));
    let l = p.ok(p.get(&format!("/orgs/{}/apps", w.org), &w.op));
    assert_eq!(l["apps"][0]["configured"], json!({"org": 0, "workspaces": 0, "projects": 0}));
}

// ---------------------------------------------------------------- the Dashboard's team layout

#[test]
fn the_dashboards_team_layout_works_without_uploading_the_app_and_is_checked_on_write() {
    // No package is uploaded: the portal knows the Dashboard's settings itself, like the Team board's.
    let p = start();
    let c = crew(&p);
    let w = &c.w;
    let url = format!("/orgs/{}/apps/dev.mini.dashboard/config", w.org);
    let v = p.ok(p.get(&url, &c.rahul));
    assert_eq!(v["values"], json!({"layout": {"items": []}, "layoutMode": "suggested", "shellLayout": {}, "shellLayoutMode": "suggested"}), "defaults: no team layout");

    let layout = json!({"items": [{"widget": "builtin:needs-you", "size": "l"}, "app:dev.mini.teamboard:due-soon"]});
    let (st, e) = p.put(&url, &c.rahul, json!({"values": {"layout": layout}}));
    assert_eq!(st, 403, "a member cannot set the org's layout: {e}");
    let (st, e) = p.put(&url, &w.op, json!({"values": {"layout": {"items": [{"widget": "builtin:nope"}]}}}));
    assert_eq!(st, 400, "{e}");
    assert!(e["error"]["message"].as_str().unwrap().contains("Team layout"), "{e}");
    let (st, e) = p.put(&url, &w.op, json!({"values": {"layoutMode": "locked"}}));
    assert_eq!(st, 400, "{e}");

    p.ok(p.upload(&w.op, &audience_package("dev.test.personal", "person"), &[("scopeKind", "org"), ("scopeId", &w.org)]));
    let (st, e) = p.put(&url, &w.op, json!({"values": {"layout": {"items": ["app:dev.test.personal:home"]}}}));
    assert_eq!(st, 400, "{e}");
    assert!(e["error"]["message"].as_str().unwrap().contains("Person-only app"), "{e}");

    let r = p.ok(p.put(&url, &w.op, json!({"values": {"layout": layout, "layoutMode": "fixed"}})));
    assert_eq!(r["values"]["layoutMode"], "fixed");
    assert_eq!(r["sources"]["layout"], "org");
    // Stored in full form, and every member reads it.
    let v = p.ok(p.get(&url, &c.lena));
    assert_eq!(v["values"]["layout"]["items"][1], json!({"widget": "app:dev.mini.teamboard:due-soon"}));
    assert_eq!(v["values"]["layout"]["items"][0], json!({"widget": "builtin:needs-you", "size": "l"}));
}

#[test]
fn a_team_layouts_custom_widgets_read_and_a_stored_one_is_served_that_way() {
    let p = start();
    let c = crew(&p);
    let url = format!("/orgs/{}/apps/dev.mini.dashboard/config", c.w.org);
    let layout = |action: &str| json!({"items": [{"widget": "builtin:clock"}, {"widget": "custom:w1"}],
        "customs": {"w1": {"id": "w1", "title": "Bills", "template": "list", "map": {"items": "bills"}, "refreshSec": 300, "source": {"action": action, "input": {"days": 7}}}}});
    let (st, e) = p.put(&url, &c.w.op, json!({"values": {"layout": layout("files.trash.empty.v1")}}));
    assert_eq!(st, 400, "{e}");
    assert!(e["error"]["message"].as_str().unwrap().contains("can use only actions that read"), "{e}");
    let good = layout("bills.upcoming.v1");
    p.ok(p.put(&url, &c.w.op, json!({"values": {"layout": good}})));
    assert_eq!(p.ok(p.get(&url, &c.rahul))["values"]["layout"], good);

    // One that an earlier version stored.
    let db = rusqlite::Connection::open(p._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    assert_eq!(db.execute("UPDATE app_config SET values_json = replace(values_json, 'bills.upcoming.v1', 'bills.delete.v1')", []).unwrap(), 1);
    let v = p.ok(p.get(&url, &c.rahul));
    for shown in [&v["values"]["layout"], &v["layers"]["org"]["layout"]] {
        assert_eq!(*shown, json!({"items": [{"widget": "builtin:clock"}]}));
    }
}

// ---------------------------------------------------------------- shareable layouts: the team's sidebar, top bar and panes

#[test]
fn a_team_shell_layout_is_written_per_workspace_and_project_and_stored_opaque() {
    let s = setup();
    let (p, c) = (&s.p, &s.c);
    let ws = format!("/workspaces/{}/apps/dev.mini.dashboard/config", c.w.eng);
    let pj = format!("/projects/{}/apps/dev.mini.dashboard/config", c.w.project);
    let bundle = json!({"format": "mini.layout", "v": 1, "name": "Release week", "parts": {"shell": {"shell": {"shell.sidebar": {"gap": 4}}, "apps": {}}}, "later": [1]});
    let body = json!({"values": {"shellLayout": bundle, "shellLayoutMode": "fixed"}});
    // the manage permission at that level, enforced by the portal
    assert_eq!(p.put(&ws, &c.rahul, body.clone()).0, 403, "a member of Engineering cannot publish its team layout");
    let r = p.ok(p.put(&ws, &c.priya, body.clone()));
    assert_eq!(r["values"]["shellLayout"], bundle, "stored as it is");
    assert_eq!(r["sources"]["shellLayout"], "workspace");
    // project beats workspace
    let proj = json!({"format": "mini.layout", "v": 1, "name": "Launch", "parts": {"dashboard": {"items": [{"widget": "builtin:clock"}]}}});
    let r = p.ok(p.put(&pj, &s.project_manager, json!({"values": {"shellLayout": proj, "shellLayoutMode": "suggested"}})));
    assert_eq!(r["values"]["shellLayout"]["name"], "Launch");
    assert_eq!(r["values"]["shellLayoutMode"], "suggested");
    let v = p.ok(p.get(&format!("/orgs/{}/apps/dev.mini.dashboard/config?workspace={}", c.w.org, c.w.eng), &c.rahul));
    assert_eq!(v["values"]["shellLayoutMode"], "fixed", "the workspace's own value, where no project is asked for");
    // a value over 64 KB is refused, never truncated
    let (st, e) = p.put(&ws, &c.priya, json!({"values": {"shellLayout": {"x": "y".repeat(70 * 1024)}}}));
    assert_eq!(st, 400, "{e}");
    // Mini matches this text to say "Your Portal needs an update" on a portal that predates these settings.
    let (st, e) = p.put(&ws, &c.priya, json!({"values": {"noSuchSetting": 1}}));
    assert_eq!(st, 400, "{e}");
    assert!(e["error"]["message"].as_str().unwrap().contains("is not a setting of Dashboard"), "{e}");
}

#[test]
#[ignore = "requires offline-installed Portal UI dependencies and Corepack"]
fn rendered_app_settings_keep_two_disposable_project_scopes_separate() {
    let s = setup();
    let (p, c, w) = (&s.p, &s.c, &s.c.w);
    let other = p.ok(p.post(
        &format!("/workspaces/{}/projects", w.support),
        &w.op,
        json!({"name": "Mini 1.4"}),
    ));
    let other_id = other["project"]["id"].as_str().unwrap();
    let routes = [
        (format!("/orgs/{}/apps/{APP}/config", w.org), "Organisation message"),
        (format!("/projects/{}/apps/{APP}/config", w.project), "Engineering override"),
        (format!("/projects/{other_id}/apps/{APP}/config"), "Support override"),
    ];
    for (route, message) in &routes {
        p.ok(p.put(route, &w.op, json!({"values": {"motd": message}})));
    }
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run",
            "src/appsettings.test.ts", "-t", "same-named projects on a disposable Portal"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P193_URL", &p.base).env("MINI_P193_ADMIN", &w.op)
        .env("MINI_P193_VIEWER", &c.lena).env("MINI_P193_ORG", &w.org)
        .env("MINI_P193_ENG", &w.eng).env("MINI_P193_SUPPORT", &w.support)
        .env("MINI_P193_PROJECT", &w.project).env("MINI_P193_OTHER", other_id)
        .status().unwrap();
    assert!(status.success());
    for (q, message) in [
        ("".into(), "Organisation message"),
        (format!("?workspace={}&project={}", w.eng, w.project), "One confirmed engineering save"),
        (format!("?workspace={}&project={other_id}", w.support), "Support override"),
    ] {
        assert_eq!(cfg(&s, &w.op, &q)["values"]["motd"], message);
    }
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?action=appconfig.update", w.org), &w.op));
    let rows = audit["audit"].as_array().unwrap();
    assert_eq!(rows.len(), 4);
    assert_eq!(rows[0]["detail"]["scopeId"], w.project.as_str());
}
