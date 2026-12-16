//! One explicit, private progress snapshot. No Agent run, home profile or external provider.

use crate::common;
use common::*;
use serde_json::json;
#[cfg(feature = "agent-progress-checkpoints")]
use serde_json::Value;

#[cfg(not(feature = "agent-progress-checkpoints"))]
#[test]
fn ordinary_portal_build_does_not_expose_progress_checkpoint_routes() {
    let p = start();
    let w = world(&p);
    let base = format!("/projects/{}/agent-progress", w.project);
    assert_eq!(p.post(&base, &w.op, json!({})).0, 404);
    assert_eq!(p.get(&format!("{base}/checkpoint"), &w.op).0, 404);
    assert_eq!(p.get(&format!("{base}/checkpoint/revoke"), &w.op).0, 404);
    assert_eq!(p.get(&format!("{base}/requests/check/terminal"), &w.op).0, 404);
}

#[cfg(feature = "agent-progress-checkpoints")]
fn login(p: &TestPortal, email: &str) -> String {
    p.ok(p.call(
        "POST",
        "/auth/login",
        None,
        Some(json!({"email":email,"password":"correct horse"})),
    ))["token"]
        .as_str()
        .unwrap()
        .to_owned()
}

#[cfg(feature = "agent-progress-checkpoints")]
trait ProgressTransport {
    fn progress_get(&self, path: &str, token: &str) -> Resp;
    fn progress_post(&self, path: &str, token: &str, body: Value) -> Resp;
    fn progress_patch(&self, path: &str, token: &str, body: Value) -> Resp;
}

#[cfg(feature = "agent-progress-checkpoints")]
fn progress_response(response: ureq::http::Response<ureq::Body>) -> Resp {
    let status = response.status().as_u16();
    let bytes = response.into_body().read_to_vec().unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[cfg(feature = "agent-progress-checkpoints")]
impl ProgressTransport for TestPortal {
    fn progress_get(&self, path: &str, token: &str) -> Resp {
        progress_response(
            self.agent
                .get(&format!("{}{}", self.base, path))
                .header("Authorization", format!("Bearer {token}"))
                .header("x-mini-agent-progress-version", "1")
                .call()
                .unwrap(),
        )
    }

    fn progress_post(&self, path: &str, token: &str, body: Value) -> Resp {
        progress_response(
            self.agent
                .post(&format!("{}{}", self.base, path))
                .header("Authorization", format!("Bearer {token}"))
                .header("x-mini-agent-progress-version", "1")
                .send_json(body)
                .unwrap(),
        )
    }

    fn progress_patch(&self, path: &str, token: &str, body: Value) -> Resp {
        progress_response(
            self.agent
                .patch(&format!("{}{}", self.base, path))
                .header("Authorization", format!("Bearer {token}"))
                .header("x-mini-agent-progress-version", "1")
                .send_json(body)
                .unwrap(),
        )
    }
}

#[cfg(feature = "agent-progress-checkpoints")]
#[test]
fn recognizes_only_the_exact_checkpoint_and_named_current_teammate() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let w = world(&p);
    let (author, author_id) = p.join(
        &w.op,
        &w.org,
        "progress-author@acme.test",
        "member",
        &[&w.eng],
    );
    // Deliberately identical display names: delivery follows the reviewed member ID, not a name.
    let join_reader = |email: &str| {
        let invite = p.ok(p.post(
            &format!("/orgs/{}/invites", w.org),
            &w.op,
            json!({"email":email,"role":"member","workspaceIds":[&w.eng]}),
        ));
        let (token, response) = p.register(email, "Alex Rivera", invite["token"].as_str());
        (token, response["user"]["id"].as_str().unwrap().to_owned())
    };
    let (reader, reader_id) = join_reader("progress-reader@acme.test");
    let (unrelated, unrelated_id) = join_reader("other-reader@acme.test");
    let members = format!("/projects/{}/members", w.project);
    let project_roles = json!({"members":[{"userId":author_id,"role":"member"},
        {"userId":reader_id,"role":"viewer"},{"userId":unrelated_id,"role":"viewer"}]});
    p.ok(p.put(&members, &w.op, project_roles.clone()));
    let another_project = p.ok(p.post(
        &format!("/workspaces/{}/projects", w.eng),
        &w.op,
        json!({"name":"Another project"}),
    ));
    let base = format!("/projects/{}/agent-progress", w.project);
    let wrong_project = format!(
        "/projects/{}/agent-progress",
        another_project["project"]["id"].as_str().unwrap()
    );
    let request_key = "2c3f503f245e4f80a0dab33bed01106a";
    let receipt = format!("{base}/requests/{request_key}");
    let terminal = format!("{receipt}/terminal");
    let observed = mini_contract::now_ms();
    let body = json!({"toUserId":reader_id,"requestKey":request_key,"status":"waiting-for-review","observedAt":observed});

    // The ordinary Portal transport is insufficient, even for this authorized member and valid body.
    assert_eq!(p.post(&base, &author, body.clone()).0, 404);
    let response = p
        .agent
        .post(&format!("{}{}", p.base, base))
        .header("Authorization", format!("Bearer {author}"))
        .header("x-mini-agent-progress-version", "2")
        .send_json(body.clone())
        .unwrap();
    assert_eq!(response.status().as_u16(), 404);
    assert_eq!(response.headers()["cache-control"], "no-store");
    let anonymous = p
        .agent
        .get(&format!("{}{}", p.base, receipt))
        .header("x-mini-agent-progress-version", "1")
        .call()
        .unwrap();
    assert_eq!(anonymous.status().as_u16(), 401);
    assert_eq!(p.progress_get(&receipt, &author).0, 404);
    let mut bad = body.clone();
    bad["graphId"] = json!("private graph must not become a Portal field");
    assert_eq!(p.progress_post(&base, &author, bad).0, 400);
    let mut bad = body.clone();
    bad["status"] = json!("done-with-secrets");
    assert_eq!(p.progress_post(&base, &author, bad).0, 400);
    let mut bad = body.clone();
    bad["observedAt"] = json!(observed - 3600_000);
    assert_eq!(p.progress_post(&base, &author, bad).0, 400);
    let mut bad = body.clone();
    bad["toUserId"] = json!(author_id);
    assert_eq!(p.progress_post(&base, &author, bad).0, 404);
    assert_eq!(
        p.progress_post(&wrong_project, &author, body.clone()).0,
        404
    );
    assert_eq!(p.progress_post(&base, &unrelated, body.clone()).0, 404);
    assert_eq!(p.progress_get(&receipt, &author).0, 404);

    // Two signed-in author sessions see one immutable record even if the first success is not delivered.
    let second_author = login(&p, "progress-author@acme.test");
    let (first_result, retry_result) = std::thread::scope(|scope| {
        let one = scope.spawn(|| p.ok(p.progress_post(&base, &author, body.clone())));
        let two = scope.spawn(|| p.ok(p.progress_post(&base, &second_author, body.clone())));
        (one.join().unwrap(), two.join().unwrap())
    });
    assert_eq!(first_result, retry_result);
    let id = first_result["checkpoint"]["id"].as_str().unwrap();
    let read = format!("{base}/{id}");
    let revoke = format!("{read}/revoke");
    let shared_at = first_result["checkpoint"]["sharedAt"].as_i64().unwrap();
    assert_eq!(
        p.ok(p.progress_get(&receipt, &second_author)),
        json!({"checkpoint":{"id":id,"projectId":w.project,
        "fromUserId":author_id,"toUserId":reader_id,"observedAt":observed,"sharedAt":shared_at,"expiresAt":shared_at+mini_portal::service::agent_progress::RETENTION_MS,"status":"waiting-for-review"}})
    );
    if std::env::var_os("MINI_P153_READER_HOST").is_some() {
        let sender = std::env::var_os("MINI_P153_SENDER_E2E").is_some();
        let terminal = sender && std::env::var_os("MINI_P165_TERMINAL_E2E").is_some();
        let revoke_on_host = sender && !terminal && std::env::var_os("MINI_P153_REVOKE_E2E").is_some();
        let reopen = revoke_on_host && std::env::var_os("MINI_P153_REOPEN_E2E").is_some();
        let recover_revocation =
            reopen && std::env::var_os("MINI_P153_REVOKE_RECOVERY_E2E").is_some();
        let exact = &first_result["checkpoint"];
        let fixture = json!({"base":p.base,"org":w.org,"workspace":w.eng,"project":w.project,
            "id":id,"sender":sender,"revoke":revoke_on_host,"reopen":reopen,"recoverRevocation":recover_revocation,"terminal":terminal,"readerId":reader_id,"observedAt":exact["observedAt"],"sharedAt":exact["sharedAt"],"expiresAt":exact["expiresAt"]});
        let child = std::process::Command::new("corepack")
            .args([
                "pnpm",
                "--filter",
                "@mini-app/agent",
                "exec",
                "vitest",
                "run",
                "test/task-graph-app.test.tsx",
                "-t",
                "reads a named Agent checkpoint in two installed Mini profiles",
            ])
            .current_dir(std::env::current_dir().unwrap().join("../.."))
            .env("MINI_P153_READER_FIXTURE", fixture.to_string())
            .output()
            .unwrap();
        let output = String::from_utf8_lossy(&child.stdout);
        assert!(
            child.status.success()
                && output
                    .lines()
                    .any(|l| l.contains("Tests") && l.contains("1 passed")),
            "rendered P153 proof missing: {output}\n{}",
            String::from_utf8_lossy(&child.stderr)
        );
        assert_eq!(p.ok(p.progress_get(&read, &reader)), first_result);
        assert_eq!(p.progress_get(&read, &unrelated).0, 404);
        if sender {
            let db = rusqlite::Connection::open_with_flags(
                dir.path().join("portal.db"),
                rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
            )
            .unwrap();
            let extra: (i64, i64, i64) = db
                .query_row(
                    "SELECT COUNT(*), COUNT(CASE WHEN to_user_id=?4 THEN 1 END), COUNT(revoked_at)
                     FROM agent_progress_checkpoints WHERE project_id=?1 AND from_user_id=?2 AND id<>?3",
                    rusqlite::params![w.project, author_id, id, reader_id],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )
                .unwrap();
            assert_eq!(
                extra,
                (1, 1, if revoke_on_host || terminal { 1 } else { 0 }),
                "exactly one new checkpoint for the selected teammate"
            );
            if !terminal {
                println!("P153: installed headless Agent sent once, restarted, recovered the opaque ID, and only the named teammate opened it");
            }
            if terminal {
                println!("P165: the sender recovered one terminal send after restart, without posting again");
            } else if recover_revocation {
                println!("P153: Agent distinguished a lost request from a lost reply, using only exact read-only checks including after restart");
            } else if reopen {
                println!("P153: the original sender reopened one exact receipt after another Mini restart and revoked it; the named recipient could not reopen");
            } else if revoke_on_host {
                println!("P153: the sender explicitly revoked one checkpoint and a fresh recipient view could not reopen it");
            }
        }
        println!(
            "P153: installed headless Agent read the exact named checkpoint over its scoped reader"
        );
    }
    drop(p);
    let p = start_at(dir.path(), false, vec![]);
    let second_reader = login(&p, "progress-reader@acme.test");
    assert_eq!(p.get(&read, &second_reader).0, 404);
    assert_eq!(p.get(&revoke, &author).0, 404);
    assert_eq!(p.post(&revoke, &author, Value::Null).0, 404);
    let status = |id: &str, revoked: bool| json!({"checkpointId":id,"projectId":w.project,"revoked":revoked});
    // The first scenario has no revoke POST at all. A status check does not revoke the receipt.
    assert_eq!(
        p.ok(p.progress_get(&revoke, &second_author)),
        status(id, false)
    );
    assert_eq!(p.progress_get(&revoke, &reader).0, 404);
    assert_eq!(p.progress_get(&revoke, &unrelated).0, 404);
    assert_eq!(p.progress_get(&revoke, &w.op).0, 404);
    assert_eq!(
        p.progress_get(&format!("{wrong_project}/{id}/revoke"), &author)
            .0,
        404
    );
    assert_eq!(
        p.progress_get(
            &format!("{base}/agp_00000000000000000000000000000000/revoke"),
            &author
        )
        .0,
        404
    );
    assert_eq!(p.ok(p.progress_get(&read, &second_reader)), first_result);
    assert_eq!(p.ok(p.progress_get(&receipt, &author)), first_result);
    assert_eq!(p.progress_get(&receipt, &reader).0, 404);
    assert_eq!(p.progress_get(&read, &unrelated).0, 404);
    assert_eq!(p.progress_get(&read, &w.op).0, 404);
    assert_eq!(
        p.progress_get(&format!("{wrong_project}/{id}"), &reader).0,
        404
    );
    assert_eq!(p.progress_post(&revoke, &reader, json!({})).0, 404);
    assert_eq!(
        p.progress_post(&format!("{read}/run"), &reader, json!({}))
            .0,
        404
    );
    assert_eq!(
        p.progress_patch(&read, &reader, json!({"status":"running"}))
            .0,
        405
    );

    let mut new_status = body.clone();
    new_status["status"] = json!("outcome-unknown");
    assert_eq!(p.progress_post(&base, &author, new_status.clone()).0, 409);
    new_status["requestKey"] = json!("edb0d332010f4fe4b22a80b38b65ad27");
    let observed_later = mini_contract::now_ms();
    assert!(observed_later > observed);
    new_status["observedAt"] = json!(observed_later);
    let second = p.ok(p.progress_post(&base, &author, new_status));
    let second_id = second["checkpoint"]["id"].as_str().unwrap();
    assert_ne!(id, second_id);
    assert_eq!(second["checkpoint"]["observedAt"], observed_later);
    assert_eq!(second["checkpoint"]["status"], "outcome-unknown");
    assert_eq!(p.ok(p.progress_get(&read, &reader)), first_result);

    p.ok(p.delete(&format!("{members}/{reader_id}"), &w.op));
    assert_eq!(p.progress_get(&read, &reader).0, 404);
    assert_eq!(p.progress_get(&receipt, &author).0, 404);
    assert_eq!(p.progress_post(&base, &author, body.clone()).0, 404);
    assert_eq!(p.progress_get(&terminal, &author).0, 404, "losing recipient access is not a recorded revoke");
    // Portal may stop serving the recipient for another reason. That alone must not imply revoke.
    assert_eq!(p.ok(p.progress_get(&revoke, &author)), status(id, false));
    // In the second scenario the POST reaches Portal but the UI must not rely on its body.
    let _withheld_reply = p.progress_post(&revoke, &second_author, Value::Null);
    drop(p);
    let p = start_at(dir.path(), false, vec![]);
    assert_eq!(p.ok(p.progress_get(&revoke, &author)), status(id, true));
    // A sender who lost the original receipt only has its request key and witness.
    let witness = hex::encode(<sha2::Sha256 as sha2::Digest>::digest(
        json!([request_key, reader_id, "waiting-for-review", observed]).to_string().as_bytes(),
    ));
    let result = p.agent.get(format!("{}{terminal}", p.base))
        .header("Authorization", format!("Bearer {author}"))
        .header("x-mini-agent-progress-version", "1").call().unwrap();
    assert_eq!(result.headers().get("Cache-Control").unwrap(), "no-store");
    let result = p.ok(progress_response(result));
    assert_eq!(result, json!({"projectId":w.project, "requestKey":request_key, "witness":witness, "state":"revoked"}));
    for other in [&reader, &unrelated, &w.op] {
        assert_eq!(p.progress_get(&terminal, other).0, 404);
    }
    assert_eq!(p.get(&terminal, &author).0, 404, "ordinary transport is not enabled");
    assert_eq!(p.progress_get(&format!("{base}/requests/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/terminal"), &author).0, 404);
    assert_eq!(p.progress_get(&format!("{base}/requests/edb0d332010f4fe4b22a80b38b65ad27/terminal"), &author).0, 404, "another active checkpoint is untouched");

    assert_eq!(p.progress_get(&revoke, &reader).0, 404);
    assert_eq!(p.progress_get(&revoke, &unrelated).0, 404);
    assert_eq!(
        p.ok(p.progress_get(&format!("{base}/{second_id}/revoke"), &author)),
        status(second_id, false)
    );
    assert_eq!(
        p.ok(p.progress_post(&revoke, &author, Value::Null)),
        json!({"revoked":true,"checkpointId":id,"projectId":w.project})
    );
    p.ok(p.put(&members, &w.op, project_roles));
    assert_eq!(p.progress_get(&read, &reader).0, 404);
    assert_eq!(p.progress_get(&receipt, &author).0, 404);
    assert_eq!(p.progress_post(&base, &author, body).0, 409);
    assert_eq!(
        p.ok(p.progress_get(&format!("{base}/{second_id}"), &reader)),
        second
    );
    p.ok(p.delete(&format!("{members}/{author_id}"), &w.op));
    assert_eq!(p.progress_get(&revoke, &author).0, 404);
    assert_eq!(p.progress_get(&terminal, &author).0, 404);
}

#[cfg(feature = "agent-progress-checkpoints")]
#[test]
fn bounds_recent_writes_and_sweeps_only_expired_checkpoints() {
    use mini_portal::service::agent_progress::{
        Checkpoint, MAX_RECENT_PER_AUTHOR_PROJECT, RETENTION_MS,
    };
    let p = start();
    let w = world(&p);
    let (author, aid) = p.join(
        &w.op,
        &w.org,
        "progress-quota-writer@acme.test",
        "member",
        &[&w.eng],
    );
    let (reader, rid) = p.join(
        &w.op,
        &w.org,
        "progress-quota-reader@acme.test",
        "member",
        &[&w.eng],
    );
    p.ok(p.put(
        &format!("/projects/{}/members", w.project),
        &w.op,
        json!({"members":[{"userId":aid,"role":"member"},{"userId":rid,"role":"member"}]}),
    ));
    let base = format!("/projects/{}/agent-progress", w.project);
    let now = mini_contract::now_ms();
    let old = now - RETENTION_MS - 1000;
    let key = |n: usize| format!("{n:032x}");
    let store = &p.portal.as_ref().unwrap().state().store;
    let (pid, from, to) = (w.project.clone(), aid.clone(), rid.clone());
    p.rt.block_on(store.write(move |tx| {
        // Seed otherwise ordinary expired records on this disposable Portal. The indexed sweep should
        // use two short batches rather than remove all 129 rows in one transaction.
        for n in 0..129 {
            tx.insert_agent_progress(&Checkpoint {
                id: format!("expired-{n}"),
                project_id: pid.clone(),
                from_user_id: from.clone(),
                to_user_id: to.clone(),
                request_key: key(n),
                status: "running".into(),
                observed_at: old,
                shared_at: old,
                revoked_at: None,
            })?;
        }
        Ok(())
    }))
    .unwrap();
    let old_receipt = format!("{base}/requests/{}", key(0));
    let old_body = json!({"toUserId":rid,"requestKey":key(0),"status":"running","observedAt":old});
    assert_eq!(p.progress_get(&old_receipt, &author).0, 404);
    let terminal_old = format!("{old_receipt}/terminal");
    let expected = hex::encode(<sha2::Sha256 as sha2::Digest>::digest(
        json!([key(0), rid, "running", old]).to_string().as_bytes(),
    ));
    assert_eq!(
        p.ok(p.progress_get(&terminal_old, &author)),
        json!({"projectId":w.project,"requestKey":key(0),"witness":expected,"state":"expired"}),
    );
    assert_eq!(p.progress_get(&terminal_old, &reader).0, 404);

    assert_eq!(
        p.progress_get(&format!("{base}/expired-0/revoke"), &author)
            .0,
        404
    );
    assert_eq!(p.progress_get(&format!("{base}/expired-0"), &reader).0, 404);
    assert_eq!(p.progress_post(&base, &author, old_body.clone()).0, 409);

    let next = |n: usize| json!({"toUserId":rid,"requestKey":key(1000+n),"status":"waiting-for-review","observedAt":now});
    let first = p.ok(p.progress_post(&base, &author, next(0)));
    let first_id = first["checkpoint"]["id"].as_str().unwrap();
    for n in 1..MAX_RECENT_PER_AUTHOR_PROJECT {
        p.ok(p.progress_post(&base, &author, next(n)));
    }
    let blocked = p.progress_post(&base, &author, next(MAX_RECENT_PER_AUTHOR_PROJECT));
    assert_eq!(blocked.0, 429);
    assert!(blocked.1["error"]["detail"]["retryAfterMs"]
        .as_u64()
        .is_some_and(|ms| ms > 0 && ms <= RETENTION_MS as u64));
    assert_eq!(p.ok(p.progress_post(&base, &author, next(0))), first);
    // The other author has their own allowance; revocation doesn't open another slot for this author.
    p.ok(p.progress_post(
        &base,
        &reader,
        json!({"toUserId":aid,"requestKey":key(1000),"status":"not-running","observedAt":now}),
    ));
    p.ok(p.progress_post(&format!("{base}/{first_id}/revoke"), &author, Value::Null));
    assert_eq!(
        p.progress_post(&base, &author, next(MAX_RECENT_PER_AUTHOR_PROJECT))
            .0,
        429
    );
    assert_eq!(
        p.progress_get(&format!("{base}/{first_id}"), &reader).0,
        404
    );

    let swept = p.rt.block_on(mini_portal::sweep::run_once(store, now));
    assert_eq!(swept.agent_progress, Some(128));
    assert_eq!(
        p.rt.block_on(mini_portal::sweep::run_once(store, now))
            .agent_progress,
        Some(1)
    );
    assert_eq!(
        p.rt.block_on(mini_portal::sweep::run_once(store, now))
            .agent_progress,
        None
    );
    assert_eq!(p.progress_get(&terminal_old, &author).0, 404, "a swept row provides no evidence");
    assert_eq!(p.progress_post(&base, &author, old_body).0, 400);
    assert_eq!(
        p.progress_post(&base, &author, next(MAX_RECENT_PER_AUTHOR_PROJECT))
            .0,
        429
    );
    let active = format!("{base}/requests/{}", key(1001));
    assert_eq!(
        p.ok(p.progress_get(&active, &author))["checkpoint"]["observedAt"],
        now
    );
}
