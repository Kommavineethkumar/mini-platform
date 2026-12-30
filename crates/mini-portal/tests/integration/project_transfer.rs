//! Moving one project between two disposable Portals (Prompt 37): preview with exclusions, export bundle, explicit
//! identity mapping, no carried grants, links among imported artifacts, an interrupted and a retried import, manifest
//! checks and refused readers on both sides.

use crate::common;
use common::*;
use mini_portal::service::project_transfer::{
    payload_sha256, Payload, LEAD_RULE, MAX_BUNDLE_BYTES, MAX_IMPORT_BODY_BYTES, UNAVAILABLE,
};
use serde_json::{json, Value};

/// Markers seeded into everything the default exclusion list keeps on the source Portal.
const NEVER_IN_BUNDLE: &[&str] = &[
    "COMMENT-MARKER",
    "TRANSCRIPT-MARKER",
    "UNSELECTED-MARKER",
    "REVOKED-MARKER",
    "SCOUT-BOT-MARKER",
    "FIELD-MARKER",
    "APPROVAL-MARKER",
    "OTHER-PROJECT-MARKER",
    "OTHER-TASK-MARKER",
    "@acme.test",
    "correct horse",
];

struct Snap {
    id: String,
    token: String,
    path: String,
}

fn snap(p: &TestPortal, c: &Crew, kind: &str, title: &str, content: &str) -> Snap {
    let v = p.ok(p.post(
        &format!("/orgs/{}/snapshots", c.w.org),
        &c.w.op,
        json!({"title": title, "kind": kind, "content": content, "visibility": "org", "projectId": c.w.project}),
    ));
    Snap {
        id: v["snapshot"]["id"].as_str().unwrap().to_owned(),
        token: v["token"].as_str().unwrap().to_owned(),
        path: v["path"].as_str().unwrap().to_owned(),
    }
}

fn task(p: &TestPortal, c: &Crew, body: Value) -> String {
    let v = p.ok(p.post(&format!("/projects/{}/tasks", c.w.project), &c.w.op, body));
    v["task"]["id"].as_str().unwrap().to_owned()
}

fn detail_code(r: &Resp) -> String {
    r.1["error"]["detail"]["code"]
        .as_str()
        .unwrap_or_default()
        .to_owned()
}

fn denied(status: u16) -> bool {
    status == 403 || status == 404
}

/// A source project with every kind of record: carried ones and excluded ones.
struct Source {
    c: Crew,
    lena_id: String,
    priya_id: String,
    a: Snap,
    b: Snap,
    c_unselected: Snap,
    d_revoked: Snap,
    e_transcript: Snap,
}

fn source(p: &TestPortal) -> Source {
    let c = crew(p);
    let lena_id = p.ok(p.get("/me", &c.lena))["user"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let priya_id = p.ok(p.get("/me", &c.priya))["user"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let proj = c.w.project.clone();
    p.ok(p.patch(
        &format!("/projects/{proj}"),
        &c.w.op,
        json!({"leadUserId": c.rahul_id, "description": "Ship 1.4"}),
    ));
    p.ok(p.post(
        &format!("/projects/{proj}/members"),
        &c.w.op,
        json!({"userId": lena_id, "role": "viewer"}),
    ));
    let ms = p.ok(p.post(
        &format!("/projects/{proj}/milestones"),
        &c.w.op,
        json!({"title": "Beta"}),
    ));
    let ms_id = ms["milestone"]["id"].as_str().unwrap().to_owned();

    let b = snap(p, &c, "note", "Spec", "The spec body.");
    let c_unselected = snap(p, &c, "note", "Scratch", "UNSELECTED-MARKER notes");
    let a = snap(
        p,
        &c,
        "report",
        "Weekly report",
        &format!(
            "See the spec at {} and the scratch at {}.",
            b.path, c_unselected.path
        ),
    );
    let d_revoked = snap(p, &c, "note", "Old plan", "REVOKED-MARKER plan");
    p.ok(p.delete(
        &format!("/orgs/{}/snapshots/{}", c.w.org, d_revoked.id),
        &c.w.op,
    ));
    let e_transcript = snap(
        p,
        &c,
        "conversation",
        "Agent chat",
        "User: hi\nAssistant: TRANSCRIPT-MARKER",
    );

    let t1 = task(
        p,
        &c,
        json!({"title": "Draft spec", "notes": format!("Spec: {} Report: {}", b.path, a.path),
               "assignee": {"kind": "user", "id": c.rahul_id}, "milestoneId": ms_id}),
    );
    let t2 = task(
        p,
        &c,
        json!({"title": "Scout review", "assignee": {"kind": "agent", "name": "SCOUT-BOT-MARKER"},
               "fields": {"Priority": "High"}, "labels": ["review"], "risk": "high"}),
    );
    let t3 = task(
        p,
        &c,
        json!({"title": "Ship", "assignee": {"kind": "user", "id": priya_id}, "parentId": t1}),
    );
    p.ok(p.post(
        &format!("/tasks/{t3}/dependencies"),
        &c.w.op,
        json!({"dependsOnTaskId": t2}),
    ));
    p.ok(p.post(
        &format!("/tasks/{t1}/comments"),
        &c.rahul,
        json!({"body": "COMMENT-MARKER looks right"}),
    ));
    p.ok(p.post(
        &format!("/tasks/{t2}/request-approval"),
        &c.w.op,
        json!({"note": "APPROVAL-MARKER please"}),
    ));
    let up = p.post(
        &format!("/projects/{proj}/updates"),
        &c.w.op,
        json!({"health": "on_track", "title": "Week 1", "body": format!("Spec ready: {}", b.path)}),
    );
    assert_eq!(up.0, 201, "{}", up.1);

    // A decision record: version 1 approved, citing a task that travels and an artifact that does not; version 2 still a
    // suggestion; reviews of a carried artifact and of one that stays behind. Rahul does all of it, so every decision
    // person is someone the import maps.
    let decision = task(
        p,
        &c,
        json!({"title": "Pick a database", "labels": ["Decision"]}),
    );
    let dpath = format!("/tasks/{decision}/decision");
    p.ok(p.post(
        &format!("{dpath}/versions"),
        &c.rahul,
        json!({"ownerId": c.rahul_id, "outcome": "Use SQLite", "rationale": format!("Small team; see {}", b.path),
               "evidence": [{"kind": "task", "id": t1}, {"kind": "snapshot", "id": c_unselected.id}]}),
    ));
    p.ok(p.post(
        &format!("{dpath}/versions/1/approve"),
        &c.rahul,
        json!({}),
    ));
    p.ok(p.post(
        &format!("{dpath}/versions"),
        &c.rahul,
        json!({"ownerId": c.rahul_id, "outcome": "Use Postgres", "rationale": "If we grow.", "baseVersion": 1}),
    ));
    for id in [&b.id, &c_unselected.id] {
        p.ok(p.post(
            &format!("{dpath}/reviews"),
            &c.rahul,
            json!({"kind": "snapshot", "id": id}),
        ));
    }

    let other = p.ok(p.post(
        &format!("/workspaces/{}/projects", c.w.eng),
        &c.w.op,
        json!({"name": "OTHER-PROJECT-MARKER"}),
    ));
    let other_id = other["project"]["id"].as_str().unwrap();
    p.ok(p.post(
        &format!("/projects/{other_id}/tasks"),
        &c.w.op,
        json!({"title": "OTHER-TASK-MARKER"}),
    ));

    Source {
        c,
        lena_id,
        priya_id,
        a,
        b,
        c_unselected,
        d_revoked,
        e_transcript,
    }
}

/// The destination Portal: its own owner and people; none of them exist on the source.
struct Dest {
    owner: String,
    owner_id: String,
    org: String,
    ws: String,
    ws2: String,
    dee: String,
    dee_id: String,
    vic: String,
    vic_id: String,
    gus: String,
}

fn dest(p: &TestPortal) -> Dest {
    let (owner, me) = p.register("owner@beta.test", "Bea", None);
    let owner_id = me["user"]["id"].as_str().unwrap().to_owned();
    let org = p.ok(p.post("/orgs", &owner, json!({"name": "Beta", "slug": "beta"})))["org"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let mk = |name: &str| {
        p.ok(p.post(
            &format!("/orgs/{org}/workspaces"),
            &owner,
            json!({"name": name}),
        ))["workspace"]["id"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let (ws, ws2) = (mk("Imports"), mk("Archive"));
    let (dee, dee_id) = p.join(&owner, &org, "dee@beta.test", "member", &[&ws]);
    let (vic, vic_id) = p.join(&owner, &org, "vic@beta.test", "member", &[]);
    let (gus, _) = p.join(&owner, &org, "gus@beta.test", "guest", &[&ws]);
    Dest {
        owner,
        owner_id,
        org,
        ws,
        ws2,
        dee,
        dee_id,
        vic,
        vic_id,
        gus,
    }
}

fn tokens_in(text: &str) -> Vec<String> {
    text.match_indices("/snapshots/")
        .map(|(i, m)| {
            text[i + m.len()..]
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
                .collect::<String>()
        })
        .filter(|t| t.len() >= 20)
        .collect()
}

fn board_tasks(p: &TestPortal, who: &str, project: &str) -> Vec<Value> {
    let board = p.ok(p.get(&format!("/projects/{project}/board"), who));
    board["tasks"].as_array().unwrap().clone()
}

fn projects_in(p: &TestPortal, who: &str, ws: &str) -> usize {
    p.ok(p.get(&format!("/workspaces/{ws}/projects"), who))["projects"]
        .as_array()
        .unwrap()
        .len()
}

fn snapshot_count(p: &TestPortal, who: &str, org: &str) -> usize {
    p.ok(p.get(&format!("/orgs/{org}/snapshots"), who))["snapshots"]
        .as_array()
        .unwrap()
        .len()
}

#[test]
fn a_project_moves_to_another_portal_with_exclusions_mapping_links_and_retries() {
    let src = start();
    let s = source(&src);
    let c = &s.c;
    let export = format!("/projects/{}/export", c.w.project);

    // ---- refused readers on the source: guest viewer, member outside the workspace, stranger, anonymous
    for who in [&c.lena, &c.outsider] {
        assert!(denied(src.get(&export, who).0), "preview refused");
        assert!(
            denied(src.post(&export, who, json!({"artifactIds": [s.a.id]})).0),
            "export refused"
        );
    }
    let (stranger, _) = src.register("stranger@else.test", "Stranger", None);
    assert!(denied(src.get(&export, &stranger).0));
    assert_eq!(src.call("GET", &export, None, None).0, 401);

    // ---- preview: what would travel and what stays, before anything is created
    let preview = src.ok(src.get(&export, &c.w.op));
    assert_eq!(preview["format"], "mini.project-export");
    assert_eq!(preview["version"], 2);
    let excluded: Vec<&str> = preview["excluded"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["what"].as_str().unwrap())
        .collect();
    for what in [
        "Project members and their roles",
        "Task comments",
        "Conversation snapshots (agent and chat transcripts)",
        "Credentials, tokens, keys, gateway and webhook settings",
        "Email addresses",
        "Decision reviews of work that does not move",
    ] {
        assert!(
            excluded.contains(&what),
            "preview lists '{what}' as excluded: {excluded:?}"
        );
    }
    let artifact = |id: &str| {
        preview["artifacts"]
            .as_array()
            .unwrap()
            .iter()
            .find(|a| a["id"] == id)
            .cloned()
            .unwrap_or(Value::Null)
    };
    assert_eq!(artifact(&s.a.id)["eligible"], true);
    assert_eq!(
        artifact(&s.e_transcript.id)["eligible"],
        false,
        "transcripts are never exportable"
    );
    assert_eq!(
        artifact(&s.d_revoked.id)["eligible"],
        false,
        "revoked artifacts are not exportable"
    );
    assert!(
        !preview.to_string().contains(&s.a.token),
        "the preview never shows link tokens"
    );

    // ---- private and revoked artifacts cannot be selected
    for bad in [&s.e_transcript.id, &s.d_revoked.id] {
        let r = src.post(&export, &c.w.op, json!({"artifactIds": [s.a.id, bad]}));
        assert_eq!(r.0, 400, "{}", r.1);
        assert_eq!(detail_code(&r), "artifact_not_exportable");
    }

    // ---- the bundle
    let bundle = src.ok(src.post(&export, &c.w.op, json!({"artifactIds": [s.a.id, s.b.id]})));
    let bytes = bundle.to_string();
    for marker in NEVER_IN_BUNDLE {
        assert!(
            !bytes.contains(marker),
            "'{marker}' must stay on the source Portal"
        );
    }
    for secret in [&c.w.op, &c.priya, &c.rahul, &c.lena, &c.outsider] {
        assert!(
            !bytes.contains(secret.as_str()),
            "session tokens never travel"
        );
    }
    for t in [
        &s.a.token,
        &s.b.token,
        &s.c_unselected.token,
        &s.d_revoked.token,
        &s.e_transcript.token,
    ] {
        assert!(!bytes.contains(t.as_str()), "link tokens never travel");
    }
    assert!(
        !bytes.contains("approvedBy") && !bytes.contains("\"fields\""),
        "no approvals or field values"
    );
    let payload = &bundle["payload"];
    let titles: Vec<&str> = payload["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["title"].as_str().unwrap())
        .collect();
    assert_eq!(titles.len(), 4, "{titles:?}");
    assert_eq!(payload["artifacts"].as_array().unwrap().len(), 2);
    let decisions = payload["decisions"].as_array().unwrap();
    assert_eq!(decisions.len(), 1);
    assert_eq!(decisions[0]["versions"].as_array().unwrap().len(), 2);
    assert_eq!(
        decisions[0]["reviewed"].as_array().unwrap().len(),
        1,
        "the review of the unselected scratch stays behind"
    );
    let manifest = &bundle["manifest"];
    assert_eq!(manifest["version"], 2);
    assert_eq!(manifest["counts"]["decisions"], 1);
    assert_eq!(manifest["counts"]["tasks"], 4);
    assert_eq!(manifest["counts"]["artifacts"], 2);
    assert!(
        manifest["unavailableLinks"].as_u64().unwrap() >= 1,
        "the unselected scratch link is marked"
    );
    let people: Vec<&str> = manifest["identities"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["sourceUserId"].as_str().unwrap())
        .collect();
    assert!(people.contains(&c.rahul_id.as_str()) && people.contains(&s.priya_id.as_str()));
    assert!(
        !people.contains(&s.lena_id.as_str()),
        "a project viewer is a grant, not an identity in the records"
    );
    let unmapped_source_people: Vec<String> = people.iter().map(|s| s.to_string()).collect();

    // ---- the destination Portal
    let dst = start();
    let d = dest(&dst);
    let imports = format!("/workspaces/{}/project-imports", d.ws);
    let mut map = serde_json::Map::new();
    for id in &unmapped_source_people {
        map.insert(id.clone(), Value::Null);
    }
    map.insert(c.rahul_id.clone(), json!(d.dee_id));
    let good = json!({"bundle": bundle, "identityMap": map});

    // refused importers: org member without the workspace, guest of the workspace, anonymous
    for who in [&d.vic, &d.gus] {
        assert!(
            denied(dst.post(&imports, who, good.clone()).0),
            "import refused"
        );
    }
    assert_eq!(dst.call("POST", &imports, None, Some(good.clone())).0, 401);

    // identity-map errors: someone left out, an unknown source key, a destination user outside the org
    let mut missing = map.clone();
    missing.remove(&c.rahul_id);
    let r = dst.post(
        &imports,
        &d.owner,
        json!({"bundle": bundle, "identityMap": missing}),
    );
    assert_eq!(
        (r.0, detail_code(&r)),
        (400, "identity_map".to_owned()),
        "{}",
        r.1
    );
    assert!(r.1["error"]["detail"]["missing"]
        .to_string()
        .contains(&c.rahul_id));
    // everyone named in a decision record must be mapped: the import refuses rather than rewrite who decided
    let mut no_decider = map.clone();
    no_decider.insert(c.rahul_id.clone(), Value::Null);
    let r = dst.post(
        &imports,
        &d.owner,
        json!({"bundle": bundle, "identityMap": no_decider}),
    );
    assert_eq!(
        (r.0, detail_code(&r)),
        (400, "identity_map".to_owned()),
        "{}",
        r.1
    );
    assert!(r.1["error"]["detail"]["decisionPeople"]
        .to_string()
        .contains(&c.rahul_id));
    assert_eq!(projects_in(&dst, &d.owner, &d.ws), 0, "a refused import writes nothing");
    let mut unknown = map.clone();
    unknown.insert("usr_ghost".into(), Value::Null);
    let r = dst.post(
        &imports,
        &d.owner,
        json!({"bundle": bundle, "identityMap": unknown}),
    );
    assert_eq!((r.0, detail_code(&r)), (400, "identity_map".to_owned()));
    let mut outside = map.clone();
    outside.insert(c.rahul_id.clone(), json!("usr_not_here"));
    let r = dst.post(
        &imports,
        &d.owner,
        json!({"bundle": bundle, "identityMap": outside}),
    );
    assert_eq!((r.0, detail_code(&r)), (400, "identity_map".to_owned()));

    // manifest checks: another version, a changed payload
    let mut b2 = bundle.clone();
    b2["manifest"]["version"] = json!(3);
    let r = dst.post(
        &imports,
        &d.owner,
        json!({"bundle": b2, "identityMap": map}),
    );
    assert_eq!(
        (r.0, detail_code(&r)),
        (400, "unsupported_manifest".to_owned())
    );
    let mut b3 = bundle.clone();
    b3["payload"]["tasks"][0]["title"] = json!("Changed in transit");
    let r = dst.post(
        &imports,
        &d.owner,
        json!({"bundle": b3, "identityMap": map}),
    );
    assert_eq!((r.0, detail_code(&r)), (400, "integrity".to_owned()));

    // an import interrupted part-way (after the project, milestones and artifacts are written) leaves nothing
    let mut broken: Payload = serde_json::from_value(payload.clone()).unwrap();
    let (first, second) = (broken.tasks[0].id.clone(), broken.tasks[1].id.clone());
    broken.tasks[0].parent_id = Some(second);
    broken.tasks[1].parent_id = Some(first);
    let mut b4 = bundle.clone();
    b4["manifest"]["payloadSha256"] = json!(payload_sha256(&broken).unwrap());
    b4["payload"] = serde_json::to_value(&broken).unwrap();
    let r = dst.post(
        &imports,
        &d.owner,
        json!({"bundle": b4, "identityMap": map}),
    );
    assert_eq!(r.0, 400, "{}", r.1);
    assert_eq!(
        projects_in(&dst, &d.owner, &d.ws),
        0,
        "nothing half-imported"
    );
    assert_eq!(
        snapshot_count(&dst, &d.owner, &d.org),
        0,
        "no orphan artifacts"
    );

    // ---- the import
    let receipt = dst.ok(dst.post(&imports, &d.owner, good.clone()));
    assert_eq!(receipt["alreadyImported"], false);
    assert_eq!(receipt["grantsCarried"], false);
    assert_eq!(receipt["moved"]["tasks"], 4);
    assert_eq!(receipt["moved"]["decisions"], 1);
    assert_eq!(receipt["decisionVersions"], 2);
    assert_eq!(receipt["moved"]["artifacts"], 2);
    assert_eq!(receipt["moved"]["milestones"], 1);
    assert_eq!(receipt["moved"]["dependencies"], 1);
    assert_eq!(receipt["moved"]["projectUpdates"], 1);
    assert_eq!(receipt["lead"]["applied"], true, "dee can see Imports");
    assert_eq!(receipt["lead"]["mappedTo"], d.dee_id.as_str());
    assert_eq!(receipt["lead"]["rule"], LEAD_RULE);
    assert!(
        receipt["notApplied"]
            .as_array()
            .unwrap()
            .iter()
            .any(|n| n["sourceUserId"] == s.priya_id.as_str() && n["as"] == "assignee"),
        "the unmapped assignee is reported: {}",
        receipt["notApplied"]
    );
    assert!(!receipt["excluded"].as_array().unwrap().is_empty());
    let project = receipt["project"]["id"].as_str().unwrap().to_owned();
    assert_eq!(
        dst.ok(dst.get(&format!("/projects/{project}"), &d.owner))["project"]["leadUserId"],
        d.dee_id.as_str()
    );

    // no carried grants: only the importer holds a role on the project; dee sees it through the workspace only
    let members = receipt["access"]["projectMembers"].as_array().unwrap();
    assert_eq!(members.len(), 1, "{members:?}");
    assert_eq!(members[0]["userId"], d.owner_id.as_str());
    assert_eq!(dst.get(&format!("/projects/{project}"), &d.dee).0, 200);
    assert!(
        denied(dst.get(&format!("/projects/{project}"), &d.vic).0),
        "vic has no way in"
    );
    assert!(
        !receipt.to_string().contains(&d.vic_id),
        "vic appears nowhere"
    );

    // links among imported artifacts resolve on the destination; the unselected one is marked unavailable
    let tasks = board_tasks(&dst, &d.owner, &project);
    assert_eq!(tasks.len(), 4);

    // the decision record kept its history: version numbers, order and statuses as on the source (nothing re-approved),
    // people mapped, evidence pointing at what moved, the unselected artifact unavailable, its review left behind
    let dec_id = tasks
        .iter()
        .find(|t| t["title"] == "Pick a database")
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let view = dst.ok(dst.get(&format!("/tasks/{dec_id}/decision"), &d.owner));
    let versions = view["versions"].as_array().unwrap();
    let history: Vec<(i64, &str)> = versions
        .iter()
        .map(|v| (v["version"].as_i64().unwrap(), v["status"].as_str().unwrap()))
        .collect();
    assert_eq!(history, vec![(2, "suggested"), (1, "approved")], "{view}");
    assert_eq!(view["current"]["version"], 1);
    assert_eq!(versions[0]["baseVersion"], 1);
    let v1 = &versions[1];
    for who in ["owner", "createdBy", "decidedBy"] {
        assert_eq!(v1[who]["id"], d.dee_id.as_str(), "{who} is mapped: {v1}");
    }
    let evidence = v1["evidence"].as_array().unwrap();
    assert_eq!(evidence.len(), 2, "{v1}");
    assert_eq!(
        (&evidence[0]["readable"], &evidence[0]["title"]),
        (&json!(true), &json!("Draft spec"))
    );
    assert_eq!(evidence[1]["readable"], false, "the unselected scratch is unavailable");
    let rationale = v1["rationale"].as_str().unwrap();
    assert!(!rationale.contains(&s.b.token), "{rationale}");
    assert!(rationale.contains("/snapshots/"), "the spec link was rewritten, not dropped: {rationale}");
    let reviewed: Vec<&str> = view["reviewedWork"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["title"].as_str().unwrap())
        .collect();
    assert_eq!(reviewed, vec!["Spec"]);
    let draft = tasks.iter().find(|t| t["title"] == "Draft spec").unwrap();
    assert_eq!(
        draft["assignee"],
        format!("user:{}", d.dee_id),
        "mapped assignee"
    );
    let ship = tasks.iter().find(|t| t["title"] == "Ship").unwrap();
    assert!(
        ship["assignee"].is_null(),
        "unmapped assignee is left empty"
    );
    assert_eq!(ship["parentId"], draft["id"], "subtask link kept");
    let notes = draft["notes"].as_str().unwrap();
    let new_tokens = tokens_in(notes);
    assert_eq!(new_tokens.len(), 2, "{notes}");
    for t in &new_tokens {
        assert!(
            t != &s.a.token && t != &s.b.token,
            "destination links are new"
        );
    }
    let report = new_tokens
        .iter()
        .map(|t| dst.ok(dst.get(&format!("/snapshots/{t}"), &d.dee)))
        .find(|o| o["snapshot"]["title"] == "Weekly report")
        .expect("the report opens on the destination");
    let content = report["content"].as_str().unwrap();
    assert!(content.contains(UNAVAILABLE), "{content}");
    let spec_link = tokens_in(content);
    assert_eq!(spec_link.len(), 1, "{content}");
    assert_eq!(
        dst.ok(dst.get(&format!("/snapshots/{}", spec_link[0]), &d.dee))["content"],
        "The spec body."
    );

    // ---- a retry returns the same receipt and creates nothing new
    let again = dst.ok(dst.post(&imports, &d.owner, good.clone()));
    assert_eq!(again["alreadyImported"], true);
    assert_eq!(again["project"]["id"], project.as_str());
    assert_eq!(projects_in(&dst, &d.owner, &d.ws), 1);
    assert_eq!(
        board_tasks(&dst, &d.owner, &project).len(),
        4,
        "no duplicate tasks"
    );
    let view = dst.ok(dst.get(&format!("/tasks/{dec_id}/decision"), &d.owner));
    assert_eq!(
        view["versions"].as_array().unwrap().len(),
        2,
        "no duplicate decision versions"
    );
    assert_eq!(
        snapshot_count(&dst, &d.owner, &d.org),
        2,
        "no duplicate artifacts"
    );

    // the record says who brought it in, and the audit log who stands for whom
    let comments = dst.ok(dst.get(&format!("/tasks/{dec_id}/comments"), &d.owner));
    let said: Vec<(&str, &str)> = comments["comments"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| (c["author"]["id"].as_str().unwrap(), c["body"].as_str().unwrap()))
        .collect();
    assert_eq!(said, vec![(d.owner_id.as_str(), "Imported from a project file by Bea. Who owned, wrote, decided and reviewed it is as the file says.")], "{comments}");
    let log = dst.ok(dst.get(&format!("/orgs/{}/audit?action=project.import", d.org), &d.owner));
    assert_eq!(log["audit"][0]["detail"]["decisionPeople"], json!({c.rahul_id.as_str(): d.dee_id}), "{log}");
    let checkins = dst.ok(dst.get(&format!("/projects/{project}/updates"), &d.owner));
    let body = checkins["updates"][0]["body"].as_str().unwrap();
    let day = mini_portal::tasks::date_after(payload["projectUpdates"][0]["createdAt"].as_i64().unwrap(), 0);
    assert!(body.starts_with("Imported by Bea from a project file. The file says ") && body.contains(&format!(" posted it on {day}.\n\n")), "{body}");

    // ---- a name in the file is one line of 80 characters at most
    let mut named = bundle.clone();
    for i in named["manifest"]["identities"].as_array_mut().unwrap() {
        i["name"] = json!(format!("Ann\n\n{}", "x".repeat(200)));
    }
    named["manifest"]["exportId"] = json!("exp_named");
    let copy = dst.ok(dst.post(&imports, &d.owner, json!({"bundle": named, "identityMap": map, "name": "Named"})));
    let checkins = dst.ok(dst.get(&format!("/projects/{}/updates", copy["project"]["id"].as_str().unwrap()), &d.owner));
    let body = checkins["updates"][0]["body"].as_str().unwrap();
    assert!(body.contains(&format!("says Ann {} posted it on", "x".repeat(76))), "{body}");

    // ---- a decision is not recorded in the name of someone who cannot open the workspace, or has left
    let archives = format!("/workspaces/{}/project-imports", d.ws2);
    let decider_refused = |to: &str| {
        let mut other = map.clone();
        other.insert(c.rahul_id.clone(), json!(to));
        let r = dst.post(&archives, &d.owner, json!({"bundle": bundle, "identityMap": other}));
        assert_eq!((r.0, detail_code(&r)), (400, "identity_map".to_owned()), "{}", r.1);
        assert_eq!(r.1["error"]["detail"]["decisionPeople"], json!([c.rahul_id]));
    };
    decider_refused(&d.dee_id);
    let (_, lou_id) = dst.join(&d.owner, &d.org, "lou@beta.test", "member", &[&d.ws2]);
    dst.ok(dst.delete(&format!("/orgs/{}/members/{lou_id}", d.org), &d.owner));
    decider_refused(&lou_id);
    assert_eq!(projects_in(&dst, &d.owner, &d.ws2), 0);

    // ---- into a workspace dee cannot see, the lead is reported and not applied
    let mut plain: Payload = serde_json::from_value(payload.clone()).unwrap();
    plain.decisions.clear();
    let mut without = bundle.clone();
    without["manifest"]["payloadSha256"] = json!(payload_sha256(&plain).unwrap());
    without["manifest"]["counts"]["decisions"] = json!(0);
    without["payload"] = serde_json::to_value(&plain).unwrap();
    let archive = dst.ok(dst.post(
        &archives,
        &d.owner,
        json!({"bundle": without, "identityMap": map}),
    ));
    assert_eq!(archive["lead"]["applied"], false);
    assert!(archive["project"]["leadUserId"].is_null());
    assert!(archive["notApplied"]
        .as_array()
        .unwrap()
        .iter()
        .any(|n| n["as"] == "lead"));
}

#[test]
fn multi_artifact_export_over_2mib_round_trips_over_http() {
    let src = start();
    let c = crew(&src);
    let mut ids = Vec::new();
    let mut bodies = Vec::new();
    for i in 0..4 {
        let body = format!("artifact-{i}:{}", "x".repeat(512 * 1024 - 64));
        let s = snap(&src, &c, "report", &format!("Artifact {i}"), &body);
        ids.push(s.id);
        bodies.push(body);
    }

    let bundle = src.ok(src.post(
        &format!("/projects/{}/export", c.w.project),
        &c.w.op,
        json!({"artifactIds": ids}),
    ));
    let req_body = json!({"bundle": bundle, "identityMap": {}});
    let req_bytes = serde_json::to_vec(&req_body).unwrap().len();
    assert!(
        req_bytes > 2 * 1024 * 1024,
        "expected import body above default 2 MiB limit, got {req_bytes}"
    );

    let dst = start();
    let d = dest(&dst);
    let receipt = dst.ok(dst.post(
        &format!("/workspaces/{}/project-imports", d.ws),
        &d.owner,
        req_body,
    ));
    assert_eq!(receipt["moved"]["artifacts"], 4);
    assert_eq!(snapshot_count(&dst, &d.owner, &d.org), 4);
    let imported = receipt["artifacts"].as_array().unwrap();
    for (src_id, expected_body) in ids.iter().zip(bodies.iter()) {
        let dest_id = imported
            .iter()
            .find(|a| a["sourceId"] == src_id.as_str())
            .expect("artifact in receipt")["id"]
            .as_str()
            .unwrap();
        let opened = dst.ok(dst.get(&format!("/snapshots/{dest_id}"), &d.owner));
        assert_eq!(opened["content"].as_str(), Some(expected_body.as_str()));
    }
}

#[test]
fn oversized_project_transfer_is_refused_explicitly_with_413_on_export_and_import() {
    let src = start();
    let c = crew(&src);
    // 33 artifacts × ~512 KiB > 16 MiB MAX_BUNDLE_BYTES: export must refuse before auditing.
    let chunk = "y".repeat(512 * 1024 - 32);
    let mut ids = Vec::new();
    for i in 0..33 {
        ids.push(snap(&src, &c, "report", &format!("Big {i}"), &chunk).id);
    }
    let exp = src.post(
        &format!("/projects/{}/export", c.w.project),
        &c.w.op,
        json!({"artifactIds": ids}),
    );
    assert_eq!(exp.0, 413, "{}", exp.1);
    assert_eq!(exp.1["error"]["code"], "too_large");
    assert_eq!(detail_code(&exp), "project_transfer_too_large");
    assert_eq!(exp.1["error"]["detail"]["maxBytes"], MAX_BUNDLE_BYTES);
    let audit_rows = src.ok(src.get(&format!("/orgs/{}/audit?action=project.export", c.w.org), &c.w.op));
    assert!(
        audit_rows["audit"].as_array().unwrap().is_empty(),
        "refused export must not write an audit row"
    );

    // Import side: a bundle between MAX_BUNDLE_BYTES and MAX_IMPORT_BODY_BYTES hits the service bundle cap.
    let dst = start();
    let d = dest(&dst);
    let imports = format!("/workspaces/{}/project-imports", d.ws);
    let mut small = src.ok(src.post(
        &format!("/projects/{}/export", c.w.project),
        &c.w.op,
        json!({"artifactIds": []}),
    ));
    small["payload"]["artifacts"] = json!([{
        "id": "snap_over_bundle_cap",
        "title": "Over bundle cap",
        "kind": "report",
        "content": "z".repeat(MAX_BUNDLE_BYTES + 1024),
    }]);
    let over_bundle = dst.post(
        &imports,
        &d.owner,
        json!({"bundle": small, "identityMap": {}}),
    );
    assert_eq!(over_bundle.0, 413, "{}", over_bundle.1);
    assert_eq!(over_bundle.1["error"]["code"], "too_large");
    assert_eq!(detail_code(&over_bundle), "project_transfer_too_large");
    assert_eq!(projects_in(&dst, &d.owner, &d.ws), 0);

    // HTTP body limit: a request larger than MAX_IMPORT_BODY_BYTES is refused with 413 before JSON parsing.
    let over_http = dst.post(
        &imports,
        &d.owner,
        json!({"bundle": {"padding": "p".repeat(MAX_IMPORT_BODY_BYTES + 1024)}, "identityMap": {}}),
    );
    assert_eq!(over_http.0, 413, "{}", over_http.1);
    assert_eq!(over_http.1["error"]["code"], "too_large");
    assert_eq!(detail_code(&over_http), "body_too_large");
    assert_eq!(projects_in(&dst, &d.owner, &d.ws), 0);
}

/// What the source accepted, the destination accepts: a milestone described in several lines and an update as long as one may be.
#[test]
fn a_project_with_long_words_travels_whole() {
    let p = start();
    let c = crew(&p);
    let project = format!("/projects/{}", c.w.project);
    let described = "Ship when:\n\t- the tests pass\n\t- Priya agrees";
    p.ok(p.post(&format!("{project}/milestones"), &c.w.op, json!({"title": "Beta", "description": described})));
    let body = "ü".repeat(10_000);
    assert_eq!(p.post(&format!("{project}/updates"), &c.w.op, json!({"health": "on_track", "body": body})).0, 201);
    assert_eq!(p.post(&format!("{project}/updates"), &c.w.op, json!({"health": "on_track", "body": format!("{body}!")})).0, 400);
    let bundle = p.ok(p.post(&format!("{project}/export"), &c.w.op, json!({"artifactIds": []})));
    let map: serde_json::Map<String, Value> =
        bundle["manifest"]["identities"].as_array().unwrap().iter().map(|i| (i["sourceUserId"].as_str().unwrap().to_owned(), i["sourceUserId"].clone())).collect();
    let receipt = p.ok(p.post(&format!("/workspaces/{}/project-imports", c.w.support), &c.w.op, json!({"bundle": bundle, "identityMap": map, "name": "Copy"})));
    let copy = format!("/projects/{}", receipt["project"]["id"].as_str().unwrap());
    assert_eq!(p.ok(p.get(&format!("{copy}/milestones"), &c.w.op))["milestones"][0]["description"], described);
    let there = p.ok(p.get(&format!("{copy}/updates"), &c.w.op))["updates"][0]["body"].as_str().unwrap().to_owned();
    assert!(there.starts_with("Imported by") && there.ends_with(&body));
}
