use crate::common;
use common::*;
use serde_json::{json, Value};

#[test]
fn leads_publish_immutable_fixture_metadata_for_another_team_without_granting_access() {
    let data = tempfile::tempdir().unwrap();
    let portal = start_at(data.path(), false, vec![]);
    let c = crew(&portal);
    let owner = format!("/workspaces/{}/shared-action-fixtures", c.w.eng);
    let audience = format!(
        "/workspaces/{}/shared-action-fixtures/{}",
        c.w.support, c.w.eng
    );
    let body = json!({"audienceWorkspaceId":c.w.support});
    let lead_view = format!("{owner}/management");
    assert_eq!(portal.get(&lead_view, &c.rahul).0, 404);
    assert_eq!(portal.get(&lead_view, &c.outsider).0, 404);
    let managed = portal.ok(portal.get(&lead_view, &c.priya));
    assert_eq!(managed["managed"][0]["state"], "unpublished");
    assert_eq!(managed["audiences"][0]["id"], c.w.support);

    let product = portal.ok(portal.post(
        &format!("/orgs/{}/workspaces", c.w.org),
        &c.w.op,
        json!({"name":"Product"}),
    ));
    let product_id = product["workspace"]["id"].as_str().unwrap();
    let (product_user, _) =
        portal.join(&c.w.op, &c.w.org, "pat@acme.test", "member", &[product_id]);

    assert_eq!(portal.get(&format!("{audience}/1"), &c.outsider).0, 404);
    assert!(matches!(
        portal.post(&format!("{owner}/1"), &c.rahul, body.clone()).0,
        403 | 404
    ));
    assert_eq!(
        portal
            .post(
                &format!("{owner}/1"),
                &c.priya,
                json!({"audienceWorkspaceId":c.w.eng})
            )
            .0,
        400
    );
    assert_eq!(portal.post(&format!("{owner}/1"), &c.priya, json!({"audienceWorkspaceId":c.w.support,"description":"Deletes production","scope":"admin"})).0, 400);
    assert_eq!(
        portal.post(&format!("{owner}/4"), &c.priya, body.clone()).0,
        404
    );

    let expected = |revision, input, output, description| {
        json!({
            "reference":{"actionId":"mini.fixture.service-record","ownerTeamId":c.w.eng,"revision":revision},
            "contract":{"input":input,"output":output,"sideEffect":"read","scope":"fixture.service-record.read","description":description},
            "grantsAccess":false
        })
    };
    let v1 = expected(
        1,
        "serviceKey",
        "status",
        "Read the status of a synthetic service.",
    );
    assert_eq!(
        portal.ok(portal.post(&format!("{owner}/1"), &c.priya, body.clone())),
        v1
    );
    assert_eq!(
        portal.ok(portal.post(&format!("{owner}/1"), &c.priya, body.clone())),
        v1
    );
    assert_eq!(
        portal
            .post(
                &format!("{owner}/1"),
                &c.priya,
                json!({"audienceWorkspaceId":product_id})
            )
            .0,
        409
    );
    assert_eq!(
        portal.ok(portal.get(&format!("{audience}/1"), &c.outsider)),
        v1
    );
    assert_eq!(portal.get(&format!("{audience}/1"), &product_user).0, 404);
    assert_eq!(
        portal
            .get(
                &format!(
                    "/workspaces/{product_id}/shared-action-fixtures/{}/1",
                    c.w.eng
                ),
                &product_user
            )
            .0,
        404
    );
    assert!(matches!(
        portal.delete(&format!("{owner}/1"), &c.outsider).0,
        403 | 404
    ));

    let v2 = expected(
        2,
        "recordId",
        "state",
        "Read the state of a synthetic service.",
    );
    assert_eq!(
        portal.ok(portal.post(&format!("{owner}/2"), &c.priya, body.clone())),
        v2
    );
    assert_eq!(
        portal.ok(portal.get(&format!("{audience}/1"), &c.outsider)),
        v1
    );
    assert_eq!(
        portal.ok(portal.delete(&format!("{owner}/1"), &c.priya)),
        json!({"retired":true})
    );
    assert_eq!(
        portal.ok(portal.delete(&format!("{owner}/1"), &c.priya)),
        json!({"retired":true})
    );
    assert_eq!(portal.post(&format!("{owner}/1"), &c.priya, body).0, 409);
    assert_eq!(
        portal.ok(portal.get(
            &format!("/workspaces/{}/work-orders", c.w.support),
            &c.outsider
        ))["sent"],
        json!([])
    );
    assert_eq!(
        portal
            .post(&format!("{audience}/2/run"), &c.outsider, Value::Null)
            .0,
        404
    );

    drop(portal);
    let portal = start_at(data.path(), false, vec![]);
    assert_eq!(portal.get(&format!("{audience}/1"), &c.outsider).0, 404);
    assert_eq!(
        portal.ok(portal.get(&format!("{audience}/2"), &c.outsider)),
        v2
    );
    let recipient = portal.ok(portal.get("/me", &c.outsider));
    let user_id = recipient["user"]["id"].as_str().unwrap();
    portal.ok(portal.delete(
        &format!("/workspaces/{}/members/{user_id}", c.w.support),
        &c.w.op,
    ));
    assert_eq!(portal.get(&format!("{audience}/2"), &c.outsider).0, 404);
    let database = rusqlite::Connection::open(data.path().join("portal.db")).unwrap();
    let count: i64 = database
        .query_row(
            "SELECT count(*) FROM p66_shared_action_fixture_publications",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(count, 2);
}

#[test]
fn exact_fixture_directory_pages_visible_summaries_only() {
    let portal = start();
    let c = crew(&portal);
    let directory = format!("/workspaces/{}/shared-action-fixtures", c.w.support);
    assert_eq!(portal.get(&directory, &c.rahul).0, 404);
    for i in 0..13 {
        let team = portal.ok(portal.post(
            &format!("/orgs/{}/workspaces", c.w.org),
            &c.w.op,
            json!({"name":format!("Publisher {i}")}),
        ));
        let id = team["workspace"]["id"].as_str().unwrap();
        for revision in 1..=2 {
            portal.ok(portal.post(
                &format!("/workspaces/{id}/shared-action-fixtures/{revision}"),
                &c.w.op,
                json!({"audienceWorkspaceId":c.w.support}),
            ));
        }
    }
    let (status, headers, first) = portal.get_with_headers(&directory, Some(&c.outsider), &[]);
    assert_eq!(status, 200);
    assert!(headers
        .iter()
        .any(|(k, v)| k.eq_ignore_ascii_case("cache-control") && v == "no-store"));
    let first_rows = first["offered"].as_array().unwrap();
    assert_eq!(first_rows.len(), 25);
    assert!(first_rows
        .iter()
        .all(|row| row.as_object().unwrap().len() == 3));
    let after_owner = first["next"]["afterOwner"].as_str().unwrap();
    let after_revision = first["next"]["afterRevision"].as_i64().unwrap();
    let last = portal.ok(portal.get(
        &format!("{directory}?afterOwner={after_owner}&afterRevision={after_revision}"),
        &c.outsider,
    ));
    let tail = last["offered"].as_array().unwrap();
    assert_eq!(tail.len(), 1);
    assert!(!first_rows.contains(&tail[0]));
    assert_eq!(last["next"], Value::Null);
    assert_eq!(
        portal
            .get(
                &format!("{directory}?afterOwner={after_owner}"),
                &c.outsider
            )
            .0,
        400
    );
}

#[test]
#[ignore = "requires installed Portal JS dependencies and Corepack"]
fn rendered_recipient_previews_exact_shared_actions() {
    let portal = start();
    let c = crew(&portal);
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let result = std::process::Command::new("corepack")
        .current_dir(root)
        .args([
            "pnpm",
            "--filter",
            "@mini-app/portal",
            "test",
            "src/shared-action-fixtures-ui.test.ts",
        ])
        .env("MINI_P66_LOOPBACK", &portal.base)
        .env("MINI_P66_OWNER", &c.priya)
        .env("MINI_P66_RECIPIENT", &c.outsider)
        .env("MINI_P66_FROM", &c.w.eng)
        .env("MINI_P66_TO", &c.w.support)
        .status()
        .unwrap();
    assert!(result.success());
}

#[test]
fn recipient_playbook_keeps_one_exact_action_pin_without_inheriting_access() {
    use mini_portal::service::hash_token;
    fn digest(value: &Value) -> String {
        let mut v = value.clone();
        fn sort(v: &mut Value) {
            match v {
                Value::Object(m) => {
                    m.sort_keys();
                    m.values_mut().for_each(sort);
                }
                Value::Array(a) => a.iter_mut().for_each(sort),
                _ => (),
            }
        }
        sort(&mut v);
        hash_token(&v.to_string())
    }
    let portal = start();
    let c = crew(&portal);
    let project = portal.ok(portal.post(
        &format!("/workspaces/{}/projects", c.w.support),
        &c.w.op,
        json!({"name":"Support rehearsal"}),
    ));
    let pid = project["project"]["id"].as_str().unwrap();
    let (reader, _) = portal.join(
        &c.w.op,
        &c.w.org,
        "action-reviewer@acme.test",
        "member",
        &[&c.w.support],
    );
    let book = format!("/projects/{pid}/playbooks");
    let wrong_book = format!("/projects/{}/playbooks", c.w.project);
    let share = |n| format!("/workspaces/{}/shared-action-fixtures/{n}", c.w.eng);
    let method = json!({"title":"Check the synthetic service","summary":"Read a fixture entry","steps":[{"id":"read","text":"Read one fixture entry"}],
        "params":[],"tools":[],"reviewPoints":[],"outcome":"Only fixture state"});
    let publish = |m: &Value, version, revision| {
        json!({"type":"agent-playbook-method","version":version,
        "playbookId":"fixture-reference","revision":revision,"methodHash":digest(m),"method":m})
    };
    let options = format!("{book}/shared-action-options");
    assert_eq!(portal.get(&options, &c.rahul).0, 404);
    assert_eq!(
        portal.ok(portal.get(&options, &c.outsider))["offered"],
        json!([])
    );
    let a1 = portal.ok(portal.post(
        &share(1),
        &c.priya,
        json!({"audienceWorkspaceId":c.w.support}),
    ));
    let with_action = |action: &Value| {
        let mut m = method.clone();
        m["sharedAction"] = action["reference"].clone();
        m["sharedAction"]["contractHash"] = json!(digest(&action["contract"]));
        m
    };
    let listed = portal.ok(portal.get(&options, &c.outsider));
    assert_eq!(
        listed["offered"],
        json!([{"ownerTeamId":c.w.eng,"ownerTeamName":"Engineering","revision":1}])
    );
    let opened = format!("{options}/{}/1", c.w.eng);
    assert_eq!(portal.ok(portal.get(&opened, &c.outsider)), a1);
    let v1 = with_action(&a1);
    assert_eq!(portal.post(&book, &c.outsider, publish(&v1, 1, 1)).0, 400);
    assert_eq!(
        portal.post(&book, &c.outsider, publish(&method, 2, 1)).0,
        400
    );
    assert_eq!(portal.post(&book, &c.outsider, publish(&v1, 2, 1)).0, 200);
    let publisher = portal.ok(portal.get("/me", &c.outsider))["user"]["id"]
        .as_str()
        .unwrap()
        .to_owned();

    let a2 = portal.ok(portal.post(
        &share(2),
        &c.priya,
        json!({"audienceWorkspaceId":c.w.support}),
    ));
    let v2 = with_action(&a2);
    let mut incorrect = v2.clone();
    incorrect["sharedAction"]["contractHash"] = v1["sharedAction"]["contractHash"].clone();
    assert_eq!(
        portal.post(&book, &c.outsider, publish(&incorrect, 2, 2)).0,
        409
    );

    let unoffered = portal.ok(portal.post(
        &format!("/orgs/{}/workspaces", c.w.org),
        &c.w.op,
        json!({"name":"Other publisher"}),
    ));
    let other_id = unoffered["workspace"]["id"].as_str().unwrap();
    let other_action = portal.ok(portal.post(
        &format!("/workspaces/{other_id}/shared-action-fixtures/1"),
        &c.w.op,
        json!({"audienceWorkspaceId":c.w.support}),
    ));
    assert_eq!(
        portal
            .post(
                &wrong_book,
                &c.rahul,
                publish(&with_action(&other_action), 2, 1)
            )
            .0,
        404
    );
    let existing = |r| format!("{book}/{publisher}/fixture-reference/{r}");
    assert_eq!(
        portal.ok(portal.get(&existing(1), &reader))["playbook"]["method"],
        v1
    );
    assert_eq!(portal.post(&book, &c.outsider, publish(&v2, 2, 2)).0, 200);
    assert_eq!(
        portal.ok(portal.get(&existing(2), &reader))["playbook"]["method"],
        v2
    );
    assert_eq!(
        portal.ok(portal.get(&existing(1), &reader))["playbook"]["method"],
        v1
    );
    portal.ok(portal.delete(&share(1), &c.priya));
    assert_eq!(portal.post(&book, &c.outsider, publish(&v1, 2, 3)).0, 404);
    // Audit history remains readable. New execution will still need fresh action access.
    assert_eq!(
        portal.ok(portal.get(&existing(1), &reader))["playbook"]["method"],
        v1
    );
}

#[test]
#[ignore = "requires installed Agent JS dependencies and Corepack"]
fn rendered_playbook_author_pins_reviewed_workspace_action() {
    let portal = start();
    let c = crew(&portal);
    let project = portal.ok(portal.post(
        &format!("/workspaces/{}/projects", c.w.support),
        &c.w.op,
        json!({"name":"Support rehearsal"}),
    ));
    let pid = project["project"]["id"].as_str().unwrap();
    let author = portal.ok(portal.get("/me", &c.outsider))["user"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let (reader, _) = portal.join(
        &c.w.op,
        &c.w.org,
        "playbook-review@acme.test",
        "member",
        &[&c.w.support],
    );
    for revision in [1, 2] {
        portal.ok(portal.post(
            &format!("/workspaces/{}/shared-action-fixtures/{revision}", c.w.eng),
            &c.priya,
            json!({"audienceWorkspaceId":c.w.support}),
        ));
    }
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let result = std::process::Command::new("corepack")
        .current_dir(root)
        .args([
            "pnpm",
            "--filter",
            "@mini-app/agent",
            "test",
            "test/playbooks-ui.test.tsx",
            "-t",
            "P66 playbook shared action picker",
        ])
        .env("MINI_P66_AGENT_BASE", &portal.base)
        .env("MINI_P66_AGENT_PROJECT", pid)
        .env("MINI_P66_AGENT_AUTHOR_ID", &author)
        .env("MINI_P66_AGENT_AUTHOR_TOKEN", &c.outsider)
        .env("MINI_P66_AGENT_READER_TOKEN", &reader)
        .env("MINI_P66_AGENT_OWNER_TEAM", &c.w.eng)
        .status()
        .unwrap();
    assert!(result.success());
}

#[test]
fn reviewed_rehearsal_uses_the_exact_same_schema_revision_and_records_its_identity() {
    use mini_portal::service::hash_token;
    fn digest(value: &Value) -> String {
        let mut v = value.clone();
        fn sort(v: &mut Value) {
            match v {
                Value::Object(m) => {
                    m.sort_keys();
                    m.values_mut().for_each(sort);
                }
                Value::Array(a) => a.iter_mut().for_each(sort),
                _ => (),
            }
        }
        sort(&mut v);
        hash_token(&v.to_string())
    }
    let data = tempfile::tempdir().unwrap();
    let portal = start_at(data.path(), false, vec![]);
    let c = crew(&portal);
    let project = portal.ok(portal.post(
        &format!("/workspaces/{}/projects", c.w.support),
        &c.w.op,
        json!({"name":"Fixture rehearsal"}),
    ));
    let pid = project["project"]["id"].as_str().unwrap();
    let (runner, _) = portal.join(
        &c.w.op,
        &c.w.org,
        "fixture-runner@acme.test",
        "member",
        &[&c.w.support],
    );
    let (viewer, viewer_id) = portal.join(
        &c.w.op,
        &c.w.org,
        "fixture-viewer@acme.test",
        "member",
        &[&c.w.support],
    );
    let publisher = portal.ok(portal.get("/me", &c.outsider))["user"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let runner_id = portal.ok(portal.get("/me", &runner))["user"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    portal.ok(portal.put(
        &format!("/workspaces/{}/members", c.w.support),
        &c.w.op,
        json!({"members":[{"userId":viewer_id,"role":"viewer"},{"userId":publisher,"role":"member"},{"userId":runner_id,"role":"member"}]}),
    ));
    let actions = format!("/workspaces/{}/shared-action-fixtures", c.w.eng);
    let playbooks = format!("/projects/{pid}/playbooks");
    let path = |r, action| format!("{playbooks}/{publisher}/service-check/{r}/{action}");
    let share = |r| {
        portal.ok(portal.post(
            &format!("{actions}/{r}"),
            &c.priya,
            json!({"audienceWorkspaceId":c.w.support}),
        ))
    };
    let publish = |action: &Value, revision| {
        let mut pin = action["reference"].clone();
        pin["contractHash"] = json!(digest(&action["contract"]));
        let method = json!({"title":"Fixture check","summary":"Read offline","steps":[{"id":"read","text":"Read the synthetic record"}],
            "params":[],"tools":[],"reviewPoints":[],"outcome":"Synthetic state","sharedAction":pin});
        let method_hash = digest(&method);
        portal.ok(portal.post(&playbooks, &c.outsider, json!({"type":"agent-playbook-method","version":2,
            "playbookId":"service-check","revision":revision,"methodHash":method_hash,"method":method})));
        json!({"methodHash":method_hash,"input":{"recordId":"example-service"}})
    };
    let action2 = share(2);
    let p2 = publish(&action2, 1);
    let preview_path = path(1, "fixture-preview");
    let run_path = path(1, "fixture-rehearsal");
    let reviewed = portal.ok(portal.post(&preview_path, &runner, p2.clone()));
    assert_eq!(reviewed["grantsAccess"], false);
    assert_eq!(reviewed["action"]["revision"], 2);
    assert!(reviewed.get("result").is_none());
    let allowed_scope = "fixture.service-record.read";
    let confirm = |plan: &Value, preview: &Value, request: &str| json!({"plan":plan,"reviewBinding":preview["reviewBinding"],"approvedScope":allowed_scope,"requestId":request});
    let original_request = "test-fixture-request-v2";
    let approval = confirm(&p2, &reviewed, original_request);
    let lookup = format!(
        "{}/{}?methodHash={}&reviewBinding={}",
        path(1, "fixture-receipts"),
        original_request,
        p2["methodHash"].as_str().unwrap(),
        reviewed["reviewBinding"].as_str().unwrap()
    );
    assert_eq!(
        portal.ok(portal.get(&lookup, &runner)),
        json!({"state":"unconfirmed"})
    );
    let mut missing = approval.clone();
    missing.as_object_mut().unwrap().remove("approvedScope");
    assert_eq!(portal.post(&run_path, &runner, missing).0, 403);
    assert_eq!(portal.post(&run_path, &c.outsider, approval.clone()).0, 409);
    assert!(matches!(
        portal.post(&preview_path, &viewer, p2.clone()).0,
        403 | 404
    ));
    let mut changed = approval.clone();
    changed["plan"]["input"]["recordId"] = json!("other-service");
    assert_eq!(portal.post(&run_path, &runner, changed).0, 409);
    assert_eq!(
        portal
            .post(
                &preview_path,
                &runner,
                json!({"methodHash":p2["methodHash"],"input":{"serviceKey":"example-service"}})
            )
            .0,
        400
    );

    let action3 = share(3);
    assert_eq!(action2["contract"], action3["contract"]);
    let next = publish(&action3, 2);
    let gate = std::sync::Barrier::new(2);
    let older = std::thread::scope(|scope| {
        let a = scope.spawn(|| {
            gate.wait();
            portal.ok(portal.post(&run_path, &runner, approval.clone()))
        });
        gate.wait();
        let b = portal.ok(portal.post(&run_path, &runner, approval.clone()));
        assert_eq!(a.join().unwrap(), b);
        b
    });
    assert_eq!(
        portal.ok(portal.get(&lookup, &runner)),
        json!({"state":"recorded","receipt":older})
    );
    assert_eq!(
        portal.ok(portal.get(&lookup, &c.outsider)),
        json!({"state":"unconfirmed"})
    );
    let mut altered = approval.clone();
    altered["plan"]["input"]["recordId"] = json!("other-service");
    assert_eq!(portal.post(&run_path, &runner, altered).0, 409);
    assert_eq!(older["action"]["revision"], 2);
    assert_eq!(older["result"], json!({"state":"healthy"}));
    let new_preview = portal.ok(portal.post(&path(2, "fixture-preview"), &runner, next.clone()));
    let newer = portal.ok(portal.post(
        &path(2, "fixture-rehearsal"),
        &runner,
        confirm(&next, &new_preview, "test-fixture-request-v3"),
    ));
    assert_eq!(newer["action"]["revision"], 3);
    assert_eq!(newer["result"], json!({"state":"degraded"}));
    assert_ne!(
        older["playbook"]["methodHash"],
        newer["playbook"]["methodHash"]
    );
    portal.ok(portal.delete(&format!("{actions}/2"), &c.priya));
    let mut fresh_request = approval.clone();
    fresh_request["requestId"] = json!("test-fixture-after-retire");
    assert_eq!(portal.post(&run_path, &runner, fresh_request).0, 404);
    drop(portal);
    let portal = start_at(data.path(), false, vec![]);
    assert_eq!(
        portal.ok(portal.get(&lookup, &runner)),
        json!({"state":"recorded","receipt":older})
    );
    assert_eq!(portal.ok(portal.post(&run_path, &runner, approval)), older);
    let wrong_revision = lookup.replacen("/service-check/1/", "/service-check/2/", 1);
    assert_eq!(
        portal.ok(portal.get(&wrong_revision, &runner)),
        json!({"state":"unconfirmed"})
    );

    let db = rusqlite::Connection::open(data.path().join("portal.db")).unwrap();
    for (run, action_rev) in [(older, 2), (newer, 3)] {
        let (actor, revision, details): (String, i64, String) = db.query_row(
            "SELECT actor_user_id,json_extract(detail_json,'$.action.revision'),detail_json FROM audit WHERE target_id=?1 AND action='agent.action.fixture.rehearse'",
            [run["runId"].as_str().unwrap()], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?)),
        ).unwrap();
        assert_eq!(actor, runner_id);
        assert_eq!(revision, action_rev);
        assert!(!details.contains("example-service"));
    }
    let count: i64 = db
        .query_row(
            "SELECT count(*) FROM audit WHERE action='agent.action.fixture.rehearse'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(count, 2);
}

#[test]
#[ignore = "requires installed Agent JS dependencies and Corepack"]
fn rendered_runner_recovers_one_private_fixture_outcome() {
    use mini_portal::service::hash_token;
    let data = tempfile::tempdir().unwrap();
    let portal = start_at(data.path(), false, vec![]);
    let c = crew(&portal);
    let project = portal.ok(portal.post(
        &format!("/workspaces/{}/projects", c.w.support),
        &c.w.op,
        json!({"name":"Fixture rehearsal UI"}),
    ));
    let pid = project["project"]["id"].as_str().unwrap();
    let other = portal.ok(portal.post(
        &format!("/workspaces/{}/projects", c.w.support),
        &c.w.op,
        json!({"name":"Separate fixture project"}),
    ));
    let other_pid = other["project"]["id"].as_str().unwrap();
    let publisher = portal.ok(portal.get("/me", &c.outsider))["user"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let (runner, actor) = portal.join(
        &c.w.op,
        &c.w.org,
        "rendered-runner@acme.test",
        "member",
        &[&c.w.support],
    );
    for (i, action_revision) in [2, 3].into_iter().enumerate() {
        let a = portal.ok(portal.post(
            &format!(
                "/workspaces/{}/shared-action-fixtures/{action_revision}",
                c.w.eng
            ),
            &c.priya,
            json!({"audienceWorkspaceId":c.w.support}),
        ));
        let mut contract = a["contract"].clone();
        contract.as_object_mut().unwrap().sort_keys();
        let mut pin = a["reference"].clone();
        pin["contractHash"] = json!(hash_token(&contract.to_string()));
        let mut method = json!({"title":"Fixture check","summary":"Read the fixture","steps":[{"id":"read","text":"Read the synthetic record"}],
            "params":[],"tools":[],"reviewPoints":[],"outcome":"Synthetic state","sharedAction":pin});
        method.as_object_mut().unwrap().sort_keys();
        method["steps"][0].as_object_mut().unwrap().sort_keys();
        method["sharedAction"].as_object_mut().unwrap().sort_keys();
        let payload = json!({"type":"agent-playbook-method","version":2,"playbookId":"fixture-check","revision":i + 1,
            "methodHash":hash_token(&method.to_string()),"method":method});
        portal.ok(portal.post(&format!("/projects/{pid}/playbooks"), &c.outsider, payload));
    }
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let result = std::process::Command::new("corepack")
        .current_dir(root)
        .args([
            "pnpm",
            "--filter",
            "@mini-app/agent",
            "test",
            "test/playbooks-ui.test.tsx",
            "-t",
            "P66 rendered fixture rehearsal",
        ])
        .env("MINI_P66_RUN_BASE", &portal.base)
        .env("MINI_P66_RUN_PROJECT", pid)
        .env("MINI_P117_OTHER_PROJECT", other_pid)
        .env("MINI_P66_RUN_PUBLISHER", &publisher)
        .env("MINI_P66_RUN_ACTOR", &actor)
        .env("MINI_P66_RUN_OWNER", &c.w.eng)
        .env("MINI_P66_RUN_ORG", &c.w.org)
        .env("MINI_P66_RUN_WORKSPACE", &c.w.support)
        .env("MINI_P66_RUN_TOKEN", &runner)
        .status()
        .unwrap();
    assert!(result.success());
    let db = rusqlite::Connection::open(data.path().join("portal.db")).unwrap();
    let revisions: Vec<i64> = db.prepare("SELECT json_extract(detail_json,'$.action.revision') FROM audit WHERE action='agent.action.fixture.rehearse' AND actor_user_id=?1 ORDER BY at")
        .unwrap().query_map([actor], |r| r.get(0)).unwrap().collect::<Result<_,_>>().unwrap();
    assert_eq!(revisions, [2, 3]);
}
