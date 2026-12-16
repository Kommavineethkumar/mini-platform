//! Team skills (versions, permissions, audit) and the member-readable effective policy.

use crate::common;
use common::*;
use serde_json::json;

fn skills(org: &str) -> String {
    format!("/orgs/{org}/skills")
}

#[test]
fn skills_are_versioned_and_published_by_developers_and_up() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let (dev, _) = p.join(&c.w.op, org, "dev@acme.test", "developer", &[&c.w.eng]);

    let v1 = p.ok(p.post(&skills(org), &dev, json!({"name": "release-notes", "description": "How we write release notes", "body": "# Notes\nBe brief."})));
    assert_eq!(v1["skill"]["version"], 1);
    assert_eq!(v1["skill"]["publishedBy"]["name"], "dev");

    // identical publish is a no-op, a change is version 2
    let again = p.ok(p.post(&skills(org), &dev, json!({"name": "release-notes", "description": "How we write release notes", "body": "# Notes\nBe brief."})));
    assert_eq!(again["skill"]["version"], 1);
    let v2 = p.ok(p.post(&skills(org), &c.w.op, json!({"name": "release-notes", "description": "How we write release notes", "body": "# Notes\nBe brief and kind."})));
    assert_eq!(v2["skill"]["version"], 2);
    p.ok(p.post(&skills(org), &dev, json!({"name": "triage", "body": "Triage bugs daily."})));

    // everyone, guests included, lists the latest bodies in name order
    for t in [&c.rahul, &c.lena, &c.outsider] {
        let l = p.ok(p.get(&skills(org), t));
        let names: Vec<_> = l["skills"].as_array().unwrap().iter().map(|s| s["name"].as_str().unwrap().to_string()).collect();
        assert_eq!(names, ["release-notes", "triage"]);
        assert_eq!(l["skills"][0]["version"], 2);
        assert_eq!(l["skills"][0]["body"], "# Notes\nBe brief and kind.");
    }
    // an older version stays readable; versions list is for publishers
    let old = p.ok(p.get(&format!("{}/release-notes?version=1", skills(org)), &c.rahul));
    assert_eq!(old["skill"]["body"], "# Notes\nBe brief.");
    let vs = p.ok(p.get(&format!("{}/release-notes/versions", skills(org)), &dev));
    assert_eq!(vs["versions"].as_array().unwrap().len(), 2);
    assert_eq!(vs["versions"][0]["version"], 2);
    assert_eq!(p.get(&format!("{}/release-notes/versions", skills(org)), &c.rahul).0, 403);

    // members and guests cannot publish or retract
    let body = json!({"name": "mine", "body": "x"});
    assert_eq!(p.post(&skills(org), &c.rahul, body.clone()).0, 403);
    assert_eq!(p.post(&skills(org), &c.lena, body).0, 403);
    assert_eq!(p.delete(&format!("{}/triage", skills(org)), &dev).0, 403);
    assert_eq!(p.delete(&format!("{}/triage", skills(org)), &c.rahul).0, 403);
    // an outsider to the org sees nothing
    let (stranger, _) = p.register("x@other.test", "X", None);
    assert_eq!(p.get(&skills(org), &stranger).0, 404);
}

#[test]
fn skill_input_is_validated_and_retract_restarts_at_the_next_version() {
    let p = start();
    let w = world(&p);
    let org = &w.org;
    for bad in [
        json!({"name": "Bad Name", "body": "x"}),
        json!({"name": "", "body": "x"}),
        json!({"name": "-lead", "body": "x"}),
        json!({"name": "ok", "body": ""}),
        json!({"name": "ok", "body": "x", "description": "two\nlines"}),
        json!({"name": "ok", "body": "x".repeat(64 * 1024 + 1)}),
        json!({"name": "ok", "body": "a\u{0}b"}),
        json!({"name": "ok", "body": "x", "description": "d".repeat(301)}),
    ] {
        assert_eq!(p.post(&skills(org), &w.op, bad.clone()).0, 400, "{bad}");
    }
    p.ok(p.post(&skills(org), &w.op, json!({"name": "ok", "body": "one"})));
    p.ok(p.post(&skills(org), &w.op, json!({"name": "ok", "body": "two"})));
    p.ok(p.delete(&format!("{}/ok", skills(org)), &w.op));
    assert_eq!(p.get(&format!("{}/ok", skills(org)), &w.op).0, 404);
    assert_eq!(p.ok(p.get(&skills(org), &w.op))["skills"].as_array().unwrap().len(), 0);
    assert_eq!(p.delete(&format!("{}/ok", skills(org)), &w.op).0, 404);
    let again = p.ok(p.post(&skills(org), &w.op, json!({"name": "ok", "body": "three"})));
    assert_eq!(again["skill"]["version"], 3);

    let audit = p.ok(p.get(&format!("/orgs/{org}/audit?action=skill.publish"), &w.op));
    assert_eq!(audit["audit"].as_array().unwrap().len(), 3);
    let audit = p.ok(p.get(&format!("/orgs/{org}/audit?action=skill.retract"), &w.op));
    assert_eq!(audit["audit"].as_array().unwrap().len(), 1);
    assert_eq!(audit["audit"][0]["targetKind"], "skill");
}

#[test]
fn at_most_one_hundred_skills_per_org() {
    let p = start();
    let w = world(&p);
    for i in 0..100 {
        p.ok(p.post(&skills(&w.org), &w.op, json!({"name": format!("s{i}"), "body": "x"})));
    }
    assert_eq!(p.post(&skills(&w.org), &w.op, json!({"name": "s100", "body": "x"})).0, 400);
    // a new version of an existing skill is still fine
    p.ok(p.post(&skills(&w.org), &w.op, json!({"name": "s0", "body": "y"})));
}

#[test]
fn members_read_only_the_published_policy() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    // nothing published yet
    let v = p.ok(p.get(&format!("/orgs/{org}/policy"), &c.rahul));
    assert_eq!(v["policies"], json!({}));
    assert_eq!(v["orgId"], org.as_str());

    p.ok(p.put(&format!("/orgs/{org}/policies/agent"), &c.w.op, json!({"allowFull": false})));
    // a draft is not visible to members
    assert_eq!(p.ok(p.get(&format!("/orgs/{org}/policy"), &c.rahul))["policies"], json!({}));
    p.ok(p.post(&format!("/orgs/{org}/policies/agent/publish"), &c.w.op, json!({})));
    p.ok(p.put(&format!("/orgs/{org}/policies/dashboard"), &c.w.op, json!({"startPage": "agent", "inlineApprovals": false})));
    p.ok(p.post(&format!("/orgs/{org}/policies/dashboard/publish"), &c.w.op, json!({})));
    // a new draft of agent does not change the published one
    p.ok(p.put(&format!("/orgs/{org}/policies/agent"), &c.w.op, json!({"allowFull": true})));

    for t in [&c.rahul, &c.lena, &c.outsider] {
        let v = p.ok(p.get(&format!("/orgs/{org}/policy"), t));
        assert_eq!(v["policies"]["agent"]["json"], json!({"allowFull": false}));
        assert_eq!(v["policies"]["agent"]["version"], 1);
        assert_eq!(v["policies"]["dashboard"]["json"]["startPage"], "agent");
        assert!(v["policies"].get("models").is_none());
    }
    let (stranger, _) = p.register("x@other.test", "X", None);
    assert_eq!(p.get(&format!("/orgs/{org}/policy"), &stranger).0, 404);
}

#[test]
#[ignore = "requires a pinned provider-disabled Mini fixture and offline Agent dependencies"]
fn installed_agent_keeps_listed_team_skill_version_through_an_update() {
    for key in ["MINI_P18_HOST", "MINI_P18_HOST_SHA256", "MINI_P18_APP_SHA256"] {
        assert!(std::env::var_os(key).is_some(), "Missing fixture setting {key}");
    }
    let p = start();
    let c = crew(&p);
    let other = p.ok(p.post(&format!("/workspaces/{}/projects", c.w.eng), &c.w.op,
        json!({"name":"Neighboring skill project"})));
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/agent", "exec", "vitest", "run", "test/skill-versions.test.ts",
            "-t", "keeps team skill versions stable through a live Portal update"])
        .current_dir(std::env::current_dir().unwrap().join("../.."))
        .env("MINI_P18_PORTAL", &p.base)
        .env("MINI_P18_OPERATOR", &c.w.op)
        .env("MINI_P18_ORG", &c.w.org)
        .env("MINI_P18_WORKSPACE", &c.w.eng)
        .env("MINI_P18_PROJECT", &c.w.project)
        .env("MINI_P18_OTHER_PROJECT", other["project"]["id"].as_str().unwrap())
        .status().unwrap();
    assert!(status.success(), "{status}");
    assert_eq!(p.get(&format!("/projects/{}/skills/triage", c.w.project), &c.rahul).0, 404);
}
