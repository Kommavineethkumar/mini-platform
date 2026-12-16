//! Per-task request expiry (W5-E): ending a task expires its pending requests and `allow_task` approvals in the
//! store, so they stay dead across a reopen; `request_live_tasks` names the tasks that still have a live request.

use mini_contract::{
    new_id, now_ms, Actor, ApprovalRequest, Decision, RequestKind, RequestStatus, Risk,
};
use mini_store::Store;
use serde_json::json;

const ACTION: &str = "notes.make.v1";

fn agent() -> Actor {
    Actor::External {
        agent_id: "ag".into(),
        name: "Agent".into(),
    }
}

fn request(status: RequestStatus, decision: Option<Decision>, task: &str) -> ApprovalRequest {
    ApprovalRequest {
        id: new_id("req"),
        kind: RequestKind::Action,
        actor: agent(),
        app_id: None,
        action: Some(ACTION.into()),
        capability: None,
        summary: "x".into(),
        detail: json!({ "where": "example.com" }),
        risk: Risk::Low,
        status,
        decision,
        limits: json!({}),
        task: Some(task.into()),
        created_at: now_ms(),
        expires_at: now_ms() + 60_000,
        decided_by: None,
        decided_at: Some(now_ms()),
        routed_to: "user".into(),
        answer: None,
        via: None,
    }
}

fn insert(s: &Store, r: ApprovalRequest) -> String {
    s.request_insert(&r).unwrap();
    r.id
}

fn status(s: &Store, id: &str) -> RequestStatus {
    s.request_get(id).unwrap().unwrap().status
}

fn task_allowance(s: &Store, task: &str) -> Option<String> {
    let whole = s
        .request_take_allowance(&agent(), ACTION, Some(task), Some("h"))
        .unwrap();
    let site = s
        .request_take_allowance_at(
            &agent(),
            ACTION,
            Some(task),
            Some("h"),
            Some("example.com"),
            None,
        )
        .unwrap();
    whole.or(site).map(|r| r.id)
}

#[test]
fn ending_a_task_expires_its_pending_requests_and_task_approvals_only() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("mini.db");
    let s = Store::open(&path).unwrap();
    let pending = insert(&s, request(RequestStatus::Pending, None, "run_1"));
    let mut q = request(RequestStatus::Pending, None, "run_1");
    q.kind = RequestKind::Question;
    let question = insert(&s, q);
    let task = insert(
        &s,
        request(RequestStatus::Allowed, Some(Decision::AllowTask), "run_1"),
    );
    let site = insert(
        &s,
        request(
            RequestStatus::Allowed,
            Some(Decision::AllowTaskSite),
            "run_1",
        ),
    );
    // decisions that are not task-wide keep their status
    let mut once = request(RequestStatus::Allowed, Some(Decision::AllowOnce), "run_1");
    once.action = Some("notes.other.v1".into());
    let once = insert(&s, once);
    let always = insert(
        &s,
        request(RequestStatus::Allowed, Some(Decision::AllowAlways), "run_1"),
    );
    let mut a = request(RequestStatus::Allowed, Some(Decision::Answer), "run_1");
    a.kind = RequestKind::Question;
    let answered = insert(&s, a);
    let denied = insert(
        &s,
        request(RequestStatus::Denied, Some(Decision::Deny), "run_1"),
    );
    let other = insert(
        &s,
        request(RequestStatus::Allowed, Some(Decision::AllowTask), "run_2"),
    );
    assert!(task_allowance(&s, "run_1").is_some());

    let mut got = s.requests_expire_for_task("run_1").unwrap();
    got.sort();
    let mut want = vec![
        pending.clone(),
        question.clone(),
        task.clone(),
        site.clone(),
    ];
    want.sort();
    assert_eq!(got, want);
    for id in &want {
        assert_eq!(status(&s, id), RequestStatus::Expired);
    }
    assert_eq!(status(&s, &once), RequestStatus::Allowed);
    assert_eq!(status(&s, &always), RequestStatus::Allowed);
    assert_eq!(status(&s, &answered), RequestStatus::Allowed);
    assert_eq!(status(&s, &denied), RequestStatus::Denied);
    assert_eq!(
        s.requests_expire_for_task("run_1").unwrap(),
        Vec::<String>::new()
    );

    // the store alone refuses them; another task's approval is untouched
    assert_eq!(task_allowance(&s, "run_1"), None);
    assert_eq!(task_allowance(&s, "run_2"), Some(other.clone()));
    // an expired pending request can't be allowed later
    let mut late = s.request_get(&pending).unwrap().unwrap();
    late.status = RequestStatus::Allowed;
    late.decision = Some(Decision::AllowTask);
    assert!(!s.request_finish(&late).unwrap());

    // and after a reopen
    drop(s);
    let s = Store::open(&path).unwrap();
    assert_eq!(task_allowance(&s, "run_1"), None);
    assert_eq!(status(&s, &pending), RequestStatus::Expired);
    assert_eq!(task_allowance(&s, "run_2"), Some(other));
}

#[test]
fn live_tasks_have_no_row_cap_and_skip_closed_requests() {
    let dir = tempfile::tempdir().unwrap();
    let s = Store::open(&dir.path().join("mini.db")).unwrap();
    for i in 0..1500 {
        let (st, d) = if i % 2 == 0 {
            (RequestStatus::Allowed, Some(Decision::AllowTask))
        } else {
            (RequestStatus::Pending, None)
        };
        insert(&s, request(st, d, &format!("t{i}")));
    }
    insert(
        &s,
        request(RequestStatus::Denied, Some(Decision::Deny), "denied"),
    );
    insert(
        &s,
        request(RequestStatus::Allowed, Some(Decision::AllowTask), "ended"),
    );
    let mut untasked = request(RequestStatus::Pending, None, "x");
    untasked.task = None;
    insert(&s, untasked);
    s.requests_expire_for_task("ended").unwrap();

    let live = s.request_live_tasks().unwrap();
    assert_eq!(live.len(), 1500);
    assert!(live.contains("t0") && live.contains("t1499"));
    assert!(!live.contains("denied") && !live.contains("ended"));
}

/// Stopping or removing an app expires the capability and credential cards it raised; action and install cards that
/// name it, Mini's MCP consent, other apps' cards and already-closed cards are left alone.
#[test]
fn expiring_an_apps_requests_closes_only_its_pending_capability_and_credential_cards() {
    let dir = tempfile::tempdir().unwrap();
    let s = Store::open(&dir.path().join("mini.db")).unwrap();
    let card = |kind: RequestKind, app: &str, st: RequestStatus| {
        let mut r = request(st, None, "t");
        r.kind = kind;
        r.app_id = Some(app.into());
        r.task = None;
        r
    };
    let cap = insert(&s, card(RequestKind::Capability, "dev.a", RequestStatus::Pending));
    let cred = insert(&s, card(RequestKind::Credential, "dev.a", RequestStatus::Pending));
    let action = insert(&s, card(RequestKind::Action, "dev.a", RequestStatus::Pending));
    let install = insert(&s, card(RequestKind::Install, "dev.a", RequestStatus::Pending));
    let other = insert(&s, card(RequestKind::Capability, "dev.b", RequestStatus::Pending));
    let denied = insert(&s, card(RequestKind::Capability, "dev.a", RequestStatus::Denied));
    let mut consent = card(RequestKind::Capability, "dev.a", RequestStatus::Pending);
    consent.capability = Some("mcp".into());
    let mcp = insert(&s, consent);

    let mut ids = s.requests_expire_for_app("dev.a").unwrap();
    ids.sort();
    let mut want = vec![cap.clone(), cred.clone()];
    want.sort();
    assert_eq!(ids, want);
    assert_eq!(status(&s, &cap), RequestStatus::Expired);
    assert_eq!(status(&s, &cred), RequestStatus::Expired);
    assert_eq!(status(&s, &action), RequestStatus::Pending);
    assert_eq!(status(&s, &install), RequestStatus::Pending);
    assert_eq!(status(&s, &other), RequestStatus::Pending);
    assert_eq!(status(&s, &denied), RequestStatus::Denied);
    assert_eq!(status(&s, &mcp), RequestStatus::Pending);
    assert!(s.requests_expire_for_app("dev.a").unwrap().is_empty(), "a second sweep finds nothing");
}
