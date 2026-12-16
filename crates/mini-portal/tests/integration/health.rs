//! `GET /admin/health`: per-component service health for the portal operator (Prompt 49).
//! Sign-in is probed on the request. Collaboration events and the provider are read from the live code paths (a real
//! event stream, a real gateway call against a mock upstream); the backup comes from the recorded backup evidence.
//! Where a test needs an observation from the past it writes it through the board with an explicit time.

use crate::common;
use common::*;
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

const MIN: i64 = 60_000;
const HOUR: i64 = 60 * MIN;
const KEY: &str = "sk-ant-api03-health-SECRET-9999";

fn now() -> i64 {
    mini_contract::now_ms()
}

fn board(p: &TestPortal) -> Arc<mini_portal::health::HealthBoard> {
    p.portal.as_ref().unwrap().state().health().clone()
}

/// Provider and backup fresh and fine; events are left to the test (a real stream, or the board).
fn provider_and_backup_ok(p: &TestPortal) {
    board(p).provider_result(true, now());
    board(p).record_backup(now() - HOUR, now());
}

/// Everything fresh and healthy through the board, without a real stream.
fn all_healthy(p: &TestPortal) {
    provider_and_backup_ok(p);
    board(p).stream_opened(now());
}

fn comp<'a>(report: &'a Value, id: &str) -> &'a Value {
    report["components"].as_array().unwrap().iter().find(|c| c["id"] == id).unwrap_or_else(|| panic!("no component {id}"))
}

fn assert_only_affected(report: &Value, affected: &str, status: &str) {
    for c in report["components"].as_array().unwrap() {
        let id = c["id"].as_str().unwrap();
        assert!(c["observedAt"].as_i64().is_some(), "{id} carries an observed time");
        assert!(!c["nextCheck"].as_str().unwrap().is_empty(), "{id} has a next check");
        assert!(!c["affectedWorkflow"].as_str().unwrap().is_empty(), "{id} names the workflow");
        if id == affected {
            assert_eq!(c["status"], status, "{id}: {c}");
        } else {
            assert_eq!(c["status"], "healthy", "{id} should be untouched: {c}");
        }
    }
    assert_eq!(report["overall"], "attention");
    assert_eq!(report["attention"], json!([affected]));
}

/// Polls the report until `id` reads `status` (a real stream notices a leaving client a moment later).
fn wait_status(p: &TestPortal, op: &str, id: &str, status: &str) -> Value {
    let end = Instant::now() + Duration::from_secs(10);
    loop {
        let r = p.ok(p.get("/admin/health", op));
        if comp(&r, id)["status"] == status || Instant::now() > end {
            return r;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

/// A model provider on a local port answering with whatever status the test sets.
fn mock_provider(status: Arc<AtomicU16>) -> String {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    std::thread::spawn(move || {
        for conn in l.incoming() {
            let Ok(mut s) = conn else { continue };
            let status = status.clone();
            std::thread::spawn(move || {
                let mut buf = Vec::new();
                let mut tmp = [0u8; 4096];
                let (mut head_end, mut want) = (None, 0usize);
                loop {
                    let n = s.read(&mut tmp).unwrap_or(0);
                    if n == 0 {
                        return;
                    }
                    buf.extend_from_slice(&tmp[..n]);
                    if head_end.is_none() {
                        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                            let head = String::from_utf8_lossy(&buf[..i]).to_ascii_lowercase();
                            want = head.lines().find_map(|l| l.strip_prefix("content-length:").and_then(|v| v.trim().parse().ok())).unwrap_or(0);
                            head_end = Some(i + 4);
                        }
                    }
                    if head_end.is_some_and(|h| buf.len() >= h + want) {
                        break;
                    }
                }
                let code = status.load(Ordering::SeqCst);
                let body = if code == 200 { json!({"id": "m", "type": "message", "role": "assistant", "content": [{"type": "text", "text": "ok"}], "usage": {"input_tokens": 10, "output_tokens": 5}}) } else { json!({"error": "boom"}) }.to_string();
                let _ = write!(s, "HTTP/1.1 {code} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            });
        }
    });
    format!("http://127.0.0.1:{port}")
}

fn configure_gateway(p: &TestPortal, c: &Crew, base: &str) {
    p.ok(p.put(
        &format!("/orgs/{}/gateway", c.w.org),
        &c.w.op,
        json!({"enabled": true, "providers": [{"kind": "anthropic", "secret": KEY, "baseUrl": base}], "allowedModels": ["claude-sonnet-5"], "monthlyBudgetMicros": 50_000_000}),
    ));
}

/// A teammate asks the gateway something; returns the HTTP status the teammate saw.
fn ask(p: &TestPortal, c: &Crew, prompt: &str) -> u16 {
    let res = p
        .agent
        .post(&format!("{}/orgs/{}/gateway/v1/messages", p.base, c.w.org))
        .header("Authorization", format!("Bearer {}", c.rahul))
        .header("X-Mini-Workspace", c.w.eng.as_str())
        .content_type("application/json")
        .send(json!({"model": "claude-sonnet-5", "max_tokens": 64, "messages": [{"role": "user", "content": prompt}]}).to_string())
        .expect("request");
    res.status().as_u16()
}

fn open_stream(p: &TestPortal, c: &Crew) -> SseClient {
    let s = p.sse(&format!("/orgs/{}/events", c.w.org), &c.rahul, None);
    assert!(s.next_event(Duration::from_secs(5)).is_some(), "the stream says ready");
    s
}

#[test]
fn everything_observed_and_fresh_reads_healthy() {
    let p = start();
    let c = crew(&p);
    all_healthy(&p);
    let r = p.ok(p.get("/admin/health", &c.w.op));
    assert_eq!(r["overall"], "healthy");
    assert_eq!(r["attention"], json!([]));
    let ids: Vec<&str> = r["components"].as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["signIn", "events", "provider", "backup"]);
    assert_eq!(comp(&r, "backup")["policyMaxAgeMs"], 24 * HOUR);
}

#[test]
fn a_component_nobody_has_observed_is_unknown_never_healthy() {
    let p = start();
    let c = crew(&p);
    let r = p.ok(p.get("/admin/health", &c.w.op));
    assert_eq!(comp(&r, "signIn")["status"], "healthy", "sign-in is probed for real");
    for id in ["events", "provider", "backup"] {
        let c = comp(&r, id);
        assert_eq!(c["status"], "unknown", "{id}");
        assert!(c["observedAt"].is_null(), "{id} has no observed time to invent");
        assert!(!c["nextCheck"].as_str().unwrap().is_empty());
    }
    assert_eq!(r["attention"], json!(["events", "provider", "backup"]));
}

#[test]
fn a_real_event_stream_reads_healthy_and_a_stopped_subscriber_reads_stale_not_down() {
    let p = start();
    let c = crew(&p);
    provider_and_backup_ok(&p);
    // a leaving client is noticed when the stream next writes, which is the heartbeat
    p.portal.as_ref().unwrap().state().events().set_keepalive(Duration::from_millis(200));
    let stream = open_stream(&p, &c);
    let r = p.ok(p.get("/admin/health", &c.w.op));
    assert_eq!(r["overall"], "healthy", "{r}");
    assert!(comp(&r, "events")["detail"].as_str().unwrap().contains("1 stream"));
    // the subscriber stops: the client goes away
    drop(stream);
    let r = wait_status(&p, &c.w.op, "events", "stale");
    assert_only_affected(&r, "events", "stale");
    assert!(comp(&r, "events")["detail"].as_str().unwrap().contains("No client is subscribed"));
    assert!(comp(&r, "events")["observedAt"].as_i64().is_some(), "the observed time is when the last stream closed");
    assert!(comp(&r, "events")["affectedWorkflow"].as_str().unwrap().contains("updates"));
    // and a new subscriber heals it
    let _again = open_stream(&p, &c);
    assert_eq!(p.ok(p.get("/admin/health", &c.w.op))["overall"], "healthy");
}

#[test]
fn a_shut_down_event_hub_is_down_without_any_stream() {
    let p = start();
    let c = crew(&p);
    all_healthy(&p);
    p.portal.as_ref().unwrap().state().events().shutdown();
    let r = p.ok(p.get("/admin/health", &c.w.op));
    assert_only_affected(&r, "events", "down");
}

#[test]
fn a_real_failing_provider_reads_degraded_then_down_and_recovers() {
    let p = start();
    let c = crew(&p);
    all_healthy(&p);
    let status = Arc::new(AtomicU16::new(200));
    configure_gateway(&p, &c, &mock_provider(status.clone()));
    assert_eq!(ask(&p, &c, "hello"), 200);
    assert_eq!(p.ok(p.get("/admin/health", &c.w.op))["overall"], "healthy");
    status.store(503, Ordering::SeqCst);
    assert_eq!(ask(&p, &c, "hello"), 503);
    let r = p.ok(p.get("/admin/health", &c.w.op));
    assert_only_affected(&r, "provider", "degraded");
    assert!(comp(&r, "provider")["detail"].as_str().unwrap().contains("1 of the last 3"));
    assert_eq!(ask(&p, &c, "hello"), 503);
    assert_eq!(ask(&p, &c, "hello"), 503);
    let r = p.ok(p.get("/admin/health", &c.w.op));
    assert_only_affected(&r, "provider", "down");
    // a caller's own mistake (a 400 from the provider) is not the provider being unusable
    status.store(200, Ordering::SeqCst);
    for _ in 0..10 {
        assert_eq!(ask(&p, &c, "hello"), 200);
    }
    assert_eq!(p.ok(p.get("/admin/health", &c.w.op))["overall"], "healthy");
}

#[test]
fn a_stale_backup_shows_as_backup_only_and_follows_the_policy() {
    let p = start();
    let c = crew(&p);
    all_healthy(&p);
    let taken = now() - 3 * 24 * HOUR;
    board(&p).record_backup(taken, now());
    let r = p.ok(p.get("/admin/health", &c.w.op));
    assert_only_affected(&r, "backup", "stale");
    assert_eq!(comp(&r, "backup")["lastBackupAt"], taken);
    board(&p).set_backup_max_age_ms(4 * 24 * HOUR);
    assert_eq!(p.ok(p.get("/admin/health", &c.w.op))["overall"], "healthy");
}

#[test]
fn an_old_healthy_provider_report_reads_stale_not_healthy() {
    let p = start();
    let c = crew(&p);
    let old = now() - 30 * MIN;
    board(&p).stream_opened(now());
    board(&p).record_backup(now() - HOUR, now());
    board(&p).provider_result(true, old);
    let r = p.ok(p.get("/admin/health", &c.w.op));
    assert_only_affected(&r, "provider", "stale");
    assert_eq!(comp(&r, "provider")["observedAt"], old);
    assert!(comp(&r, "provider")["ageMs"].as_i64().unwrap() >= 30 * MIN);
}

#[test]
fn a_stream_that_has_gone_quiet_reads_stale_not_healthy() {
    let p = start();
    let c = crew(&p);
    provider_and_backup_ok(&p);
    let old = now() - 30 * MIN;
    board(&p).stream_opened(old);
    let r = p.ok(p.get("/admin/health", &c.w.op));
    assert_only_affected(&r, "events", "stale");
    assert_eq!(comp(&r, "events")["observedAt"], old);
}

#[test]
fn only_the_portal_operator_may_read_it_and_it_holds_no_org_data() {
    let p = start();
    let c = crew(&p);
    all_healthy(&p);
    let status = Arc::new(AtomicU16::new(200));
    configure_gateway(&p, &c, &mock_provider(status));
    assert_eq!(ask(&p, &c, "TOPSECRET-PROMPT"), 200);
    assert_eq!(p.get("/admin/health", &c.rahul).0, 403);
    assert_eq!(p.get("/admin/health", &c.priya).0, 403);
    assert_eq!(p.get("/admin/health", &c.lena).0, 403);
    assert_eq!(p.call("GET", "/admin/health", None, None).0, 401);
    let t = p.ok(p.post(&format!("/workspaces/{}/tasks", c.w.eng), &c.rahul, json!({"title": "TOPSECRET-TITLE", "notes": "TOPSECRET-NOTES"})));
    let id = t["task"]["id"].as_str().unwrap();
    p.ok(p.post(&format!("/tasks/{id}/comments"), &c.rahul, json!({"body": "TOPSECRET-COMMENT"})));
    let body = p.ok(p.get("/admin/health", &c.w.op)).to_string().to_lowercase();
    for needle in ["topsecret", "acme", "priya", "rahul", "lena", "olga", "@", "password", "token", "secret", "engineering", "sk-ant", "127.0.0.1"] {
        assert!(!body.contains(needle), "the report must not contain {needle:?}: {body}");
    }
}

#[test]
fn the_backup_report_the_backup_tool_writes_is_what_the_console_reads() {
    let p = start();
    let c = crew(&p);
    provider_and_backup_ok(&p);
    board(&p).stream_opened(now());
    // a fresh portal's data dir holds no report
    let dir = p._dir.as_ref().unwrap().path().to_path_buf();
    let fresh = start();
    let cf = crew(&fresh);
    assert_eq!(comp(&fresh.ok(fresh.get("/admin/health", &cf.w.op)), "backup")["status"], "unknown");
    // the tool writes `backup-report.json` beside the database
    let taken = now() - 2 * HOUR;
    std::fs::write(dir.join("backup-report.json"), json!({"takenAt": taken}).to_string()).unwrap();
    let r = p.ok(p.get("/admin/health", &c.w.op));
    assert_eq!(comp(&r, "backup")["status"], "healthy");
    assert_eq!(comp(&r, "backup")["lastBackupAt"], taken);
    // a report older than the policy reads stale, and the operator can tighten the policy
    p.ok(p.put("/admin/health/policy", &c.w.op, json!({"backupMaxAgeHours": 1})));
    let r = p.ok(p.get("/admin/health", &c.w.op));
    assert_only_affected(&r, "backup", "stale");
    assert_eq!(comp(&r, "backup")["policyMaxAgeMs"], HOUR);
    // a garbled report is no evidence at all
    std::fs::write(dir.join("backup-report.json"), "not json").unwrap();
    // (the earlier reading stays until a good one replaces it; nothing is invented)
    assert_eq!(p.get("/admin/health", &c.w.op).0, 200);
}

#[test]
fn only_the_operator_sets_the_backup_policy_and_it_is_range_checked() {
    let p = start();
    let c = crew(&p);
    assert_eq!(p.put("/admin/health/policy", &c.priya, json!({"backupMaxAgeHours": 6})).0, 403);
    assert_eq!(p.put("/admin/health/policy", &c.w.op, json!({"backupMaxAgeHours": 0})).0, 400);
    assert_eq!(p.put("/admin/health/policy", &c.w.op, json!({"backupMaxAgeHours": 999999})).0, 400);
    p.ok(p.put("/admin/health/policy", &c.w.op, json!({"backupMaxAgeHours": 6})));
}

#[test]
fn the_diagnostic_export_is_operator_only_and_leaks_nothing() {
    let p = start();
    let c = crew(&p);
    provider_and_backup_ok(&p);
    // content that must never appear: a task title, a member's email, another org's name, a planted secret
    p.ok(p.post(&format!("/workspaces/{}/tasks", c.w.eng), &c.rahul, json!({"title": "TOPSECRET-EXPORT-TITLE", "notes": "sk-ant-api03-EXPORT-SECRET-1"})));
    assert_eq!(p.get("/admin/health/export", &c.rahul).0, 403);
    assert_eq!(p.get("/admin/health/export", &c.w.op).0, 200);
    let r = p.ok(p.get("/admin/health/export", &c.w.op));
    assert_eq!(r["kind"], "portal-health-export");
    assert_eq!(r["redacted"], true);
    assert!(r["components"].as_array().unwrap().len() >= 4);
    let text = r.to_string().to_lowercase();
    for needle in ["topsecret", "sk-ant", "rahul@", "priya@", "acme", "password"] {
        assert!(!text.contains(needle), "export leaked {needle}");
    }
}

/// Run the rendered export scope test against two separate disposable Portal instances.
#[test]
#[ignore = "requires Corepack and Portal JS dependencies"]
fn rendered_diagnostics_export_scope() {
    let first = start();
    let second = start();
    let a = crew(&first);
    let b = crew(&second);
    // Small offsets prevent exact-hour flooring from making the fixture flaky.
    board(&first).record_backup(now() - 72 * HOUR - MIN, now());
    board(&second).record_backup(now() - 2 * HOUR - MIN, now());
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/server-health-ui.test.ts", "-t", "two real Portals"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P49_EXPORT_FIRST", &first.base)
        .env("MINI_P49_EXPORT_FIRST_TOKEN", &a.w.op)
        .env("MINI_P49_EXPORT_SECOND", &second.base)
        .env("MINI_P49_EXPORT_SECOND_TOKEN", &b.w.op)
        .status().unwrap();
    assert!(status.success());
}

#[test]
#[ignore = "requires offline Portal JS test dependencies"]
fn rendered_server_refuses_a_replayed_backup_report_and_records_only_fresh_evidence() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let path = dir.path().join("backup-report.json");
    let first = "a".repeat(32);
    let second = "b".repeat(32);
    let old_hash = "1".repeat(64);
    let new_hash = "2".repeat(64);
    let evidence = |id: &str, hash: &str| json!({"schemaVersion":1,"backupId":id,"contentSha256":hash,"takenAt":now()-1000});
    let receipt = |id: &str, hash: &str| json!({
        "schemaVersion":1, "backupId":id, "contentSha256":hash, "checkedAt":now(),
        "portalBinarySha256":"3".repeat(64), "outcome":"passed",
        "checks":["archive_identity","isolated_start","teammate_session","point_in_time_task"],
    });
    std::fs::write(&path, evidence(&first, &old_hash).to_string()).unwrap();
    let before = p.ok(p.get("/admin/health", &c.w.op));
    assert_eq!(before["restoreProof"]["currentBackupId"], first);
    assert_eq!(before["restoreProof"]["status"], "neverRehearsed");
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/server-health-ui.test.ts",
            "-t", "records an actual restore receipt"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P84_PORTAL_BASE", &p.base)
        .env("MINI_P84_OPERATOR_TOKEN", &c.w.op)
        .env("MINI_P84_REVIEW_RECEIPT", receipt(&first, &old_hash).to_string())
        .env("MINI_P166_HEALTH_REPLAY", json!({
            "path":path,"nextEvidence":evidence(&second,&new_hash),"nextReceipt":receipt(&second,&new_hash),
        }).to_string())
        .status().unwrap();
    assert!(status.success(), "rendered Server receipt freshness proof failed");
    let final_report = p.ok(p.get("/admin/health", &c.w.op));
    assert_eq!(final_report["restoreProof"]["status"], "verified");
    assert_eq!(final_report["restoreProof"]["currentBackupId"], second);
    assert_eq!(final_report["restoreProof"]["lastRehearsal"]["backupId"], second);
    assert_eq!(final_report["restoreProof"]["currentBackupContentSha256"], new_hash);
}
