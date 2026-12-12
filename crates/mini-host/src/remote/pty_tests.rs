use super::super::tests::paired_host_with;
use super::*;
use crate::{PtyApi, PtyAttachmentFrom, PtyResume};
use mini_contract::Decision;
use std::sync::Arc;

/// A terminal backend the test drives: one running session `t1`, its output, and what the phone typed.
struct FakePty {
    out: Mutex<Option<broadcast::Sender<Vec<u8>>>>,
    typed: mpsc::UnboundedSender<PtyInput>,
}

impl FakePty {
    fn new() -> (Arc<Self>, mpsc::UnboundedReceiver<PtyInput>) {
        let (typed, typed_rx) = mpsc::unbounded_channel();
        let (out, _) = broadcast::channel(16);
        (Arc::new(Self { out: Mutex::new(Some(out)), typed }), typed_rx)
    }
    fn emit(&self, bytes: &[u8]) {
        let _ = self.out.lock().unwrap().as_ref().unwrap().send(bytes.to_vec());
    }
    /// The shell ends: output closes.
    fn end(&self) {
        self.out.lock().unwrap().take();
    }
}

impl PtyApi for FakePty {
    fn attach(&self, _: &str) -> Option<crate::PtyAttachment> {
        None
    }
    fn attach_from(&self, id: &str, _: Option<u64>) -> Option<PtyAttachmentFrom> {
        let rx = self.out.lock().unwrap().as_ref()?.subscribe();
        (id == "t1").then(|| ((self.typed.clone(), rx, b"$ ".to_vec()), None, Some(PtyResume { start: 0, delta: false })))
    }
    fn exit_status(&self, _: &str) -> Option<Option<i32>> {
        self.out.lock().unwrap().is_none().then_some(Some(0))
    }
    fn sessions(&self) -> Vec<(Option<String>, Value)> {
        vec![(None, json!({ "id": "t1", "cwd": "/work/app", "status": "running" }))]
    }
}

struct Rig {
    host: crate::Host,
    _stop: tokio::sync::watch::Sender<bool>,
    sid: String,
    headers: HeaderMap,
    pty: Arc<FakePty>,
    typed: mpsc::UnboundedReceiver<PtyInput>,
    _dir: tempfile::TempDir,
}

async fn rig(scope: Option<&str>, apps: &[&str]) -> Rig {
    let dir = tempfile::tempdir().unwrap();
    let (pty, typed) = FakePty::new();
    let (host, stop, sid, headers) = paired_host_with(dir.path(), Some(pty.clone()), scope, apps).await;
    Rig { host, _stop: stop, sid, headers, pty, typed, _dir: dir }
}

impl Rig {
    fn state(&self) -> S {
        self.host.state.clone()
    }
    async fn attach(&self, terminal: &str, write: bool) -> Result<String, ApiError> {
        let body = AttachBody { terminal_id: terminal.into(), write };
        let out = http_attach(State(self.state()), Path(self.sid.clone()), self.headers.clone(), JsonBody(body)).await?;
        Ok(out.0["attachId"].as_str().unwrap().to_string())
    }
    async fn stream(&self, id: &str) -> Result<Frames, ApiError> {
        let resp = http_stream(State(self.state()), Path((self.sid.clone(), id.into())), self.headers.clone(), Query(HashMap::new())).await?;
        let frames = Arc::new(Mutex::new(String::new()));
        let sink = frames.clone();
        tokio::spawn(async move {
            let mut body = resp.into_body().into_data_stream();
            while let Some(Ok(chunk)) = body.next().await {
                sink.lock().unwrap().push_str(&String::from_utf8_lossy(&chunk));
            }
        });
        Ok(Frames(frames))
    }
    async fn input(&self, id: &str, body: InputBody) -> Result<(), ApiError> {
        http_input(State(self.state()), Path((self.sid.clone(), id.into())), self.headers.clone(), JsonBody(body)).await.map(|_| ())
    }
    /// The person answers on the computer.
    fn allow(&self, id: &str, via: Option<&str>) {
        dispatch::decide_from(&self.state(), id, Decision::AllowOnce, None, None, None, "user", via).unwrap();
    }
    fn deny(&self, id: &str) {
        dispatch::decide_from(&self.state(), id, Decision::Deny, None, None, None, "user", Some("dashboard")).unwrap();
    }
}

#[derive(Clone)]
struct Frames(Arc<Mutex<String>>);

impl Frames {
    async fn until(&self, needle: &str) -> String {
        for _ in 0..200 {
            let seen = self.0.lock().unwrap().clone();
            if seen.contains(needle) {
                return seen;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        panic!("never saw {needle:?}; got {:?}", self.0.lock().unwrap());
    }
}

fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

fn text_input(text: &str) -> InputBody {
    InputBody { data: Some(text.into()), cols: None, rows: None }
}

fn refusal(r: Result<impl Sized, ApiError>) -> (ErrorCode, String) {
    match r {
        Ok(_) => panic!("expected a refusal"),
        Err(e) => (e.0.code, e.0.message),
    }
}

#[test]
fn only_full_and_terminal_pairings_may_see_a_terminal() {
    let apps = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    assert!(scope_allows_terminal("full", &[]));
    assert!(scope_allows_terminal("selected_apps", &apps(&["dev.mini.terminal"])));
    assert!(!scope_allows_terminal("selected_apps", &apps(&["dev.mini.notes"])));
    assert!(!scope_allows_terminal("read_only", &apps(&["dev.mini.terminal"])));
    assert!(!scope_allows_terminal("approvals_only", &[]));
    assert!(!scope_allows_terminal("", &[]));
}

#[test]
fn only_an_answer_on_the_computer_counts() {
    let via = |v: Option<&str>| json!({ "decidedVia": v });
    for on_computer in [None, Some("menubar"), Some("island"), Some("dashboard")] {
        assert!(decided_on_computer(&via(on_computer)), "{on_computer:?}");
    }
    for elsewhere in ["phone", "lock", "channel", "cli", "anything"] {
        assert!(!decided_on_computer(&via(Some(elsewhere))), "{elsewhere}");
    }
}

#[test]
fn a_view_must_be_opened_within_a_minute_of_the_answer() {
    assert!(within_open_window(Some(1_000), 1_000 + OPEN_WINDOW_MS));
    assert!(!within_open_window(Some(1_000), 1_001 + OPEN_WINDOW_MS));
    assert!(!within_open_window(None, 1_000));
}

#[tokio::test]
async fn pairings_without_terminal_access_are_refused_before_anything_is_asked() {
    for (scope, apps) in [("read_only", vec![]), ("approvals_only", vec![]), ("selected_apps", vec!["dev.mini.notes"])] {
        let r = rig(Some(scope), &apps).await;
        let (code, message) = refusal(r.attach("t1", false).await);
        assert_eq!(code, ErrorCode::Forbidden, "{scope}");
        assert!(message.contains("terminals"), "{message}");
        assert!(r.state().store.request_list(Some(mini_contract::RequestStatus::Pending), 50).unwrap().is_empty(), "{scope}: nothing reaches the computer");
    }
}

#[tokio::test]
async fn a_selected_apps_pairing_with_terminal_may_ask() {
    let r = rig(Some("selected_apps"), &["dev.mini.terminal"]).await;
    assert!(r.attach("t1", false).await.is_ok());
}

#[tokio::test]
async fn a_terminal_that_is_not_running_or_a_blank_name_is_refused() {
    let r = rig(None, &[]).await;
    assert_eq!(refusal(r.attach("nope", false).await).0, ErrorCode::NotFound);
    assert_eq!(refusal(r.attach("  ", false).await).0, ErrorCode::InvalidInput);
    assert_eq!(refusal(r.attach(&"x".repeat(200), false).await).0, ErrorCode::InvalidInput);
}

#[tokio::test]
async fn asking_raises_one_request_on_the_computer_and_a_repeat_is_the_same_ask() {
    let r = rig(None, &[]).await;
    let first = r.attach("t1", false).await.unwrap();
    assert_eq!(r.attach("t1", false).await.unwrap(), first, "a retry does not pile up requests");
    let pending = r.state().store.request_list(Some(mini_contract::RequestStatus::Pending), 50).unwrap();
    assert_eq!(pending.len(), 1);
    assert_eq!(pending[0].id, first);
    assert_eq!(pending[0].capability.as_deref(), Some(ATTACH_CAPABILITY));
    assert_eq!(pending[0].risk, Risk::High);
    assert!(pending[0].summary.contains("Phone wants to see the terminal in /work/app"), "{}", pending[0].summary);
    let typing = r.attach("t1", true).await.unwrap();
    assert_ne!(typing, first, "typing is a different thing to ask for");
    assert!(r.state().store.request_get(&typing).unwrap().unwrap().summary.contains("see and type in"));
}

#[tokio::test]
async fn one_phone_may_hold_only_a_few_views() {
    let r = rig(None, &[]).await;
    for _ in 0..3 {
        let id = r.attach("t1", false).await.unwrap();
        r.allow(&id, None);
        r.stream(&id).await.unwrap().until("event: hello").await;
    }
    r.attach("t1", true).await.unwrap();
    let (code, message) = refusal(r.attach("t1", false).await);
    assert_eq!(code, ErrorCode::Conflict);
    assert!(message.contains("Close a terminal view"), "{message}");
}

#[tokio::test]
async fn the_view_does_not_open_until_the_computer_allows_it() {
    let r = rig(None, &[]).await;
    let id = r.attach("t1", false).await.unwrap();
    let e = http_stream(State(r.state()), Path((r.sid.clone(), id.clone())), r.headers.clone(), Query(HashMap::new())).await.unwrap_err();
    assert_eq!(e.0.code, ErrorCode::Conflict);
    assert_eq!(e.0.detail.as_ref().unwrap()["reason"], "pending");
    r.deny(&id);
    assert_eq!(refusal(r.stream(&id).await).0, ErrorCode::Forbidden);
    assert_eq!(refusal(r.stream(&id).await).0, ErrorCode::NotFound, "a denied ask is gone");
}

#[tokio::test]
async fn the_phone_cannot_answer_its_own_ask() {
    let r = rig(None, &[]).await;
    let id = r.attach("t1", true).await.unwrap();
    let cmd = json!({ "op": "decide_request", "requestId": id, "decision": "allow_once" });
    let e = crate::remote::execute_remote_command(&r.state(), cmd, true).await.unwrap_err();
    assert_eq!(e.0.code, ErrorCode::Forbidden);
    assert!(e.0.message.contains("your computer"), "{}", e.0.message);
    assert_eq!(r.state().store.request_get(&id).unwrap().unwrap().status, mini_contract::RequestStatus::Pending);
    // Nor does an answer that arrived through a phone surface open it.
    r.allow(&id, Some("phone"));
    assert_eq!(refusal(r.stream(&id).await).0, ErrorCode::Forbidden);
    let lock = r.attach("t1", false).await.unwrap();
    r.allow(&lock, Some("lock"));
    assert_eq!(refusal(r.stream(&lock).await).0, ErrorCode::Forbidden);
}

#[tokio::test]
async fn an_allowed_view_replays_then_follows_the_shell_and_is_read_only() {
    let mut r = rig(None, &[]).await;
    let id = r.attach("t1", false).await.unwrap();
    r.allow(&id, None);
    let frames = r.stream(&id).await.unwrap();
    let seen = frames.until(&format!("event: out\ndata: {}", b64(b"$ "))).await;
    assert!(seen.starts_with("event: hello\ndata: {"), "{seen}");
    assert!(seen.contains("\"write\":false"), "{seen}");
    r.pty.emit(b"ls\r\n");
    frames.until(&format!("event: out\ndata: {}", b64(b"ls\r\n"))).await;

    assert_eq!(refusal(r.input(&id, text_input("rm -rf ~\r")).await), (ErrorCode::Forbidden, "This terminal view is view only.".into()));
    assert!(r.typed.try_recv().is_err(), "nothing reached the shell");

    r.pty.end();
    let seen = frames.until("event: end").await;
    assert!(seen.contains("event: exit\ndata: {\"code\":0}"), "{seen}");
    assert!(seen.contains("\"reason\":\"exited\""), "{seen}");
    assert_eq!(refusal(r.stream(&id).await).0, ErrorCode::NotFound, "an ended view cannot be opened again");
}

#[tokio::test]
async fn a_view_opens_once() {
    let r = rig(None, &[]).await;
    let id = r.attach("t1", false).await.unwrap();
    r.allow(&id, Some("menubar"));
    r.stream(&id).await.unwrap().until("event: hello").await;
    assert_eq!(refusal(r.stream(&id).await).0, ErrorCode::Conflict);
}

#[tokio::test]
async fn an_allowed_typing_view_reaches_the_shell_and_is_bounded() {
    let mut r = rig(None, &[]).await;
    let id = r.attach("t1", true).await.unwrap();
    assert_eq!(refusal(r.input(&id, text_input("a")).await).0, ErrorCode::Conflict, "not open yet");
    r.allow(&id, None);
    r.stream(&id).await.unwrap().until("\"write\":true").await;

    r.input(&id, text_input("ls\r")).await.unwrap();
    r.input(&id, InputBody { data: None, cols: Some(900), rows: Some(0) }).await.unwrap();
    assert!(matches!(r.typed.recv().await, Some(PtyInput::Data(d)) if d == b"ls\r"));
    assert!(matches!(r.typed.recv().await, Some(PtyInput::Resize { cols: 500, rows: 1 })));

    assert_eq!(refusal(r.input(&id, text_input(&"x".repeat(INPUT_MAX + 1))).await).0, ErrorCode::InvalidInput);
    assert_eq!(refusal(r.input(&id, InputBody { data: None, cols: Some(80), rows: None }).await).0, ErrorCode::InvalidInput);
    assert_eq!(refusal(r.input(&id, InputBody { data: None, cols: None, rows: None }).await).0, ErrorCode::InvalidInput);
    assert_eq!(refusal(r.input("req_unknown", text_input("a")).await).0, ErrorCode::NotFound);
    assert!(r.typed.try_recv().is_err());
}

#[tokio::test]
async fn another_phones_view_is_not_reachable() {
    let r = rig(None, &[]).await;
    let id = r.attach("t1", true).await.unwrap();
    let device = r.state().remote.pairing.lock().unwrap().as_ref().unwrap().direct_devices[0].info.id.clone();
    assert_eq!(r.state().remote.terminals.owned(&id, &device).unwrap(), ("t1".to_string(), true));
    assert_eq!(refusal(r.state().remote.terminals.owned(&id, "rd_other")).0, ErrorCode::NotFound);
}

#[tokio::test]
async fn removing_the_phone_cuts_its_view() {
    let r = rig(None, &[]).await;
    let id = r.attach("t1", false).await.unwrap();
    r.allow(&id, None);
    let frames = r.stream(&id).await.unwrap();
    frames.until("event: hello").await;
    let device = r.state().remote.pairing.lock().unwrap().as_ref().unwrap().direct_devices[0].info.id.clone();
    let caller = crate::auth::resolve(&r.state(), r.host.shell_token()).unwrap_or_else(|e| panic!("{}", e.0.message));
    let _ = crate::remote::http_revoke_device(State(r.state()), caller, Path(device)).await.unwrap_or_else(|e| panic!("{}", e.0.message));
    frames.until("\"reason\":\"revoked\"").await;
    assert!(r.state().remote.terminals.map().is_empty());
}

#[tokio::test]
async fn opening_and_ending_a_view_are_in_the_activity_log() {
    let r = rig(None, &[]).await;
    let id = r.attach("t1", true).await.unwrap();
    r.allow(&id, None);
    let frames = r.stream(&id).await.unwrap();
    frames.until("event: hello").await;
    r.input(&id, text_input("ls\r")).await.unwrap();
    r.pty.end();
    frames.until("event: end").await;
    let logged = || {
        let q = mini_store::ActivityQuery { actor_kind: None, app_id: Some(REMOTE_APP_ID.into()), q: Some("terminal".into()), since: None, before: None, limit: 50 };
        serde_json::to_string(&r.state().store.activity_query(&q).unwrap()).unwrap()
    };
    let mut seen = logged();
    for _ in 0..100 {
        if seen.contains("A terminal view ended") {
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
        seen = logged();
    }
    assert!(seen.contains("opened a terminal view"), "{seen}");
    assert!(seen.contains("A terminal view ended (exited)"), "{seen}");
    assert!(seen.contains("\"inputBytes\":3"), "the count is logged, not the keystrokes: {seen}");
    assert!(!seen.contains("ls\\r"), "{seen}");
}

/// One call into the host's real router, the way a client's HTTP request reaches it.
async fn route(r: &Rig, token: &str, path: &str, body: Value) -> axum::http::StatusCode {
    use tower::ServiceExt;
    let req = axum::http::Request::builder()
        .method("POST")
        .uri(path)
        .header("authorization", format!("Bearer {token}"))
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();
    crate::api::router(r.state(), false).oneshot(req).await.unwrap().status()
}

fn phone_token(r: &Rig) -> String {
    r.headers.get(header::AUTHORIZATION).unwrap().to_str().unwrap().trim_start_matches("Bearer ").to_string()
}

#[tokio::test]
async fn a_paired_phone_token_is_refused_on_the_real_decide_route() {
    let r = rig(None, &[]).await;
    let id = r.attach("t1", true).await.unwrap();
    let path = format!("/api/v1/requests/{id}/decide");
    for via in [None, Some("menubar"), Some("dashboard")] {
        let mut body = json!({ "decision": "allow_once" });
        if let Some(via) = via {
            body["via"] = json!(via);
        }
        let status = route(&r, &phone_token(&r), &path, body).await;
        assert!(status.is_client_error(), "via {via:?} gave {status}");
    }
    assert_eq!(r.state().store.request_get(&id).unwrap().unwrap().status, mini_contract::RequestStatus::Pending);
    assert_eq!(refusal(r.stream(&id).await).0, ErrorCode::Conflict);
}

#[tokio::test]
async fn the_shell_deciding_from_the_menu_bar_opens_the_view_end_to_end() {
    let r = rig(None, &[]).await;
    r.pty.emit(b"before\r\n");
    let id = r.attach("t1", false).await.unwrap();
    let path = format!("/api/v1/requests/{id}/decide");
    // The shell's answer relayed from a phone surface is accepted as an answer, but does not open a view.
    let other = r.attach("t1", true).await.unwrap();
    let status = route(&r, r.host.shell_token(), &format!("/api/v1/requests/{other}/decide"), json!({ "decision": "allow_once", "via": "phone" })).await;
    assert!(status.is_success(), "{status}");
    assert_eq!(refusal(r.stream(&other).await).0, ErrorCode::Forbidden);
    // From the menu bar it does.
    let status = route(&r, r.host.shell_token(), &path, json!({ "decision": "allow_once", "via": "menubar" })).await;
    assert!(status.is_success(), "{status}");
    let seen = r.stream(&id).await.unwrap();
    seen.until("event: hello").await;
    seen.until("event: out").await;
}

#[tokio::test]
async fn a_dropped_connection_ends_the_view_and_the_phone_must_ask_again() {
    let r = rig(None, &[]).await;
    let id = r.attach("t1", false).await.unwrap();
    r.allow(&id, Some("menubar"));
    let resp = http_stream(State(r.state()), Path((r.sid.clone(), id.clone())), r.headers.clone(), Query(HashMap::new())).await.unwrap();
    drop(resp);
    // The host notices the closed connection and frees the view: a retry is "no such view", never a half-open one.
    for _ in 0..200 {
        if r.state().remote.terminals.owned(&id, "x").is_err() && refusal(r.stream(&id).await).0 == ErrorCode::NotFound {
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    assert_eq!(refusal(r.stream(&id).await).0, ErrorCode::NotFound);
    // Asking again starts clean and does not count the lost view against the phone.
    let again = r.attach("t1", false).await.unwrap();
    assert_ne!(again, id);
}

#[tokio::test]
async fn the_phones_own_ask_is_not_listed_in_its_requests() {
    let r = rig(None, &[]).await;
    let id = r.attach("t1", false).await.unwrap();
    // The computer still lists it as pending; only the phone's snapshot leaves it out, since the phone cannot answer it.
    assert_eq!(r.state().store.request_get(&id).unwrap().unwrap().status, mini_contract::RequestStatus::Pending);
    let snap = crate::remote::build_snapshot(&r.state()).unwrap();
    let listed = snap["requests"].as_array().unwrap();
    assert!(listed.iter().all(|q| q["id"] != id.as_str()), "the phone must not list its own terminal ask: {listed:?}");
}

#[tokio::test]
async fn the_phone_closing_a_waiting_view_withdraws_the_ask_on_the_computer() {
    let r = rig(None, &[]).await;
    let id = r.attach("t1", false).await.unwrap();
    let out = http_cancel(State(r.state()), Path((r.sid.clone(), id.clone())), r.headers.clone()).await.unwrap_or_else(|e| panic!("{}", e.0.message));
    assert_eq!(out.0["ok"], true);
    assert_eq!(r.state().store.request_get(&id).unwrap().unwrap().status, mini_contract::RequestStatus::Expired);
    assert!(r.state().remote.terminals.map().is_empty());
    assert_eq!(refusal(r.stream(&id).await).0, ErrorCode::NotFound);
    // A second cancel is a plain not-found, and nobody else's view can be cancelled.
    let again = http_cancel(State(r.state()), Path((r.sid.clone(), id)), r.headers.clone()).await;
    assert_eq!(refusal(again).0, ErrorCode::NotFound);
}

#[tokio::test]
async fn cancelling_leaves_an_answered_view_alone() {
    let r = rig(None, &[]).await;
    let id = r.attach("t1", false).await.unwrap();
    r.allow(&id, None);
    let _ = http_cancel(State(r.state()), Path((r.sid.clone(), id.clone())), r.headers.clone()).await.unwrap_or_else(|e| panic!("{}", e.0.message));
    assert_eq!(r.state().store.request_get(&id).unwrap().unwrap().status, mini_contract::RequestStatus::Allowed);
    assert!(r.state().remote.terminals.owned(&id, &r.state().remote.pairing.lock().unwrap().as_ref().unwrap().direct_devices[0].info.id).is_ok());
}
