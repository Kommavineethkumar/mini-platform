//! Deterministic CDP fixture: real command/response transport, with no browser process or timing sleeps.
use super::*;
use futures_util::{SinkExt, StreamExt};
use mini_contract::{Actor, CapCall, CapOutput, Capability};
use tokio_tungstenite::tungstenite::Message;
use std::{future::{poll_fn, Future}, task::Poll};

struct Fixture {
    _dir: tempfile::TempDir,
    host: crate::Host,
    cr: Arc<Chromium>,
    browser: Arc<Browser>,
    commands: Arc<Mutex<Vec<Value>>>,
    server: tokio::task::JoinHandle<()>,
}
impl Drop for Fixture {
    fn drop(&mut self) { self.server.abort(); }
}
impl Fixture {
    async fn new() -> Self {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let commands = Arc::new(Mutex::new(Vec::new()));
        let seen = commands.clone();
        let server = tokio::spawn(async move {
            let (socket, _) = listener.accept().await.unwrap();
            let mut ws = tokio_tungstenite::accept_async(socket).await.unwrap();
            while let Some(Ok(Message::Text(text))) = ws.next().await {
                let v: Value = serde_json::from_str(&text).unwrap();
                seen.lock().unwrap().push(v.clone());
                let result = match v["method"].as_str().unwrap() {
                    "Target.createTarget" => json!({"targetId":"target"}),
                    "Target.attachToTarget" => json!({"sessionId":"session"}),
                    "Page.navigate" => json!({"errorText":"net::ERR_CONNECTION_REFUSED"}),
                    "Page.getNavigationHistory" => json!({"currentIndex":0,"entries":[{}]}),
                    _ => json!({}),
                };
                if ws.send(Message::Text(json!({"id":v["id"],"result":result}).to_string().into())).await.is_err() { break; }
            }
        });
        let (cdp, _) = Cdp::connect(&format!("ws://127.0.0.1:{port}/devtools/browser/test")).await.unwrap();
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().ui_dir(None).build().unwrap();
        let cr = host.engines.chromium.clone();
        let browser = Arc::new(Browser {
            pack:"test-engine".into(), store:Store::Personal, pid:None, cdp, product:"Test".into(), user_data:dir.path().into(),
            started_at:0, downloads_dir:dir.path().into(), cdp_port:port, inspector:Mutex::new(None),
            launch:Launch{pack:"test-engine".into(),version:"1".into(),exe:PathBuf::new(),root:dir.path().into()},
            last_used:Mutex::new(Instant::now()), kill:Mutex::new(None), done:watch::channel(false).1,
        });
        cr.browsers.lock().unwrap().insert((browser.pack.clone(),Store::Personal),browser.clone());
        Self {_dir:dir,host,cr,browser,commands,server}
    }
    async fn create(&self, url: &str) -> (String, Option<String>) {
        self.cr.create(&self.browser.launch,"app",&Context::default(),Store::Personal,"pane-1",url,(400,300),1.0,false,82).await.unwrap()
    }
    async fn lifecycle(&self, op: &str, id: &str, instance: Option<&str>) -> MiniResult<Value> {
        let mut args=json!({"id":id,"bounds":{"x":0,"y":0,"w":640,"h":480}});
        if let Some(instance)=instance {args["viewInstance"]=json!(instance);}
        let call=CapCall{actor:Actor::App{app_id:"app".into()},app_id:Some("app".into()),context:Context::default(),op:op.into(),args,constraints:json!({}),env:self.host.env()};
        match super::super::WebviewRouter(self.host.engines.clone()).call(call).await? {
            CapOutput::Json(v)=>Ok(v), _=>panic!("expected JSON"),
        }
    }
}

#[tokio::test]
async fn adoption_fences_scoped_and_unscoped_lifecycle_calls() {
    struct MockNativeCap(Arc<Mutex<Vec<Option<String>>>>);
    impl Capability for MockNativeCap {
        fn id(&self) -> &'static str { "host.webview" }
        fn ops(&self) -> &'static [&'static str] { &["closeAll"] }
        fn op_side_effect(&self, _: &str) -> mini_contract::SideEffect { mini_contract::SideEffect::None }
        fn call(&self, call: CapCall) -> std::pin::Pin<Box<dyn Future<Output = MiniResult<CapOutput>> + Send>> {
            assert_eq!(call.op, "closeAll");
            let vi = call.args.get("viewInstance").and_then(Value::as_str).map(str::to_string);
            self.0.lock().unwrap().push(vi.clone());
            Box::pin(async move { Ok(CapOutput::Json(json!({ "closed": usize::from(vi.as_deref() == Some("pane-1")) }))) })
        }
    }

    let f=Fixture::new().await;
    let forwarded = Arc::new(Mutex::new(Vec::new()));
    let dir = tempfile::tempdir().unwrap();
    let host_with_native = crate::HostBuilder::new(dir.path())
        .memory_keystore()
        .ui_dir(None)
        .capability(Arc::new(MockNativeCap(forwarded.clone())))
        .build()
        .unwrap();
    host_with_native.engines.chromium.browsers.lock().unwrap().insert(
        (f.browser.pack.clone(), Store::Personal),
        f.browser.clone(),
    );

    let (id,_)=f.create("about:blank").await;
    for op in ["setBounds","hide"] {f.lifecycle(op,&id,None).await.unwrap();}
    f.cr.update(&id,|t|t.muted=true);
    let adopted=f.cr.adopt(&id,"app","pane-2").await.unwrap();
    assert_eq!(adopted["muted"],true);
    let before=f.commands.lock().unwrap().len();
    for op in ["setBounds","hide","show","close"] {
        for instance in [Some("pane-1"),None] {
            assert_eq!(f.lifecycle(op,&id,instance).await.unwrap_err().code,ErrorCode::Forbidden,"{op} {instance:?}");
        }
    }
    assert_eq!(f.lifecycle("closeAll",&id,Some("pane-1")).await.unwrap()["closed"],0);
    assert_eq!(f.lifecycle("closeAll",&id,None).await.unwrap()["closed"],0);
    assert_eq!(f.commands.lock().unwrap().len(),before,"rejected/non-owned calls never reach CDP");
    assert_eq!(f.cr.pages_open(),1,"adopted page stays alive across old-pane closeAll");
    assert_eq!(f.cr.tab_of(&id,"app").unwrap().width,640);

    // Verify mixed-engine pane cleanup: adopted Chromium page in pane-2 does NOT block native closeAll for pane-1.
    let (mixed_id, _) = host_with_native
        .engines
        .chromium
        .create(&f.browser.launch, "app", &Context::default(), Store::Personal, "pane-1", "about:blank", (400, 300), 1.0, false, 82)
        .await
        .unwrap();
    host_with_native.engines.chromium.adopt(&mixed_id, "app", "pane-2").await.unwrap();
    let call = CapCall {
        actor: Actor::App { app_id: "app".into() },
        app_id: Some("app".into()),
        context: Context::default(),
        op: "closeAll".into(),
        args: json!({ "viewInstance": "pane-1" }),
        constraints: json!({}),
        env: host_with_native.env(),
    };
    let CapOutput::Json(res) = super::super::WebviewRouter(host_with_native.engines.clone()).call(call).await.unwrap() else {
        panic!("expected JSON");
    };
    assert_eq!(res["closed"], 1, "native page in pane-1 was closed while adopted Chromium page stayed in pane-2");
    assert_eq!(forwarded.lock().unwrap().as_slice(), &[Some("pane-1".to_string())]);
    assert_eq!(host_with_native.engines.chromium.pages_open(), 1);
    host_with_native.engines.chromium.close(&mixed_id, "app", Some("pane-2")).await.unwrap();

    for op in ["setBounds","hide","show"] {f.lifecycle(op,&id,Some("pane-2")).await.unwrap();}
    f.lifecycle("close",&id,Some("pane-2")).await.unwrap();
    assert_eq!(f.cr.pages_open(),0);
    let (id,_)=f.create("about:blank").await;
    f.cr.adopt(&id,"app","pane-2").await.unwrap();
    assert_eq!(f.lifecycle("closeAll",&id,Some("pane-2")).await.unwrap()["closed"],1);
    let (id,_)=f.create("about:blank").await;
    f.lifecycle("close",&id,None).await.unwrap();
    let (id,_)=f.create("about:blank").await;
    assert_eq!(f.lifecycle("closeAll",&id,None).await.unwrap()["closed"],1);
}

#[tokio::test]
async fn queued_old_lifecycle_rechecks_after_adoption_owns_stream_lock() {
    let f=Fixture::new().await;
    for op in ["setBounds","hide","show","close","closeAll"] {
        for instance in [Some("pane-1"),None] {
            let (id,_)=f.create("about:blank").await;
            let tab=f.cr.tab_of(&id,"app").unwrap();
            let guard=tab.stream_lock.lock().await;
            let adoption=f.cr.adopt(&id,"app","pane-2");
            tokio::pin!(adoption);
            assert!(poll_fn(|cx| Poll::Ready(adoption.as_mut().poll(cx))).await.is_pending());
            let stale=f.lifecycle(op,&id,instance);
            tokio::pin!(stale);
            assert!(poll_fn(|cx| Poll::Ready(stale.as_mut().poll(cx))).await.is_pending());
            drop(guard);
            adoption.await.unwrap();
            let before=f.commands.lock().unwrap().len();
            if op == "closeAll" {
                assert_eq!(stale.await.unwrap()["closed"],0,"{op} {instance:?}");
            } else {
                assert_eq!(stale.await.unwrap_err().code,ErrorCode::Forbidden,"{op} {instance:?}");
            }
            assert_eq!(f.commands.lock().unwrap().len(),before);
            let tab=f.cr.tab_of(&id,"app").unwrap();
            assert_eq!((tab.width,tab.height),(400,300));
            assert_eq!(tab.view_instance,"pane-2");
            f.lifecycle("close",&id,Some("pane-2")).await.unwrap();
        }
    }
}

#[tokio::test]
async fn initial_navigation_error_keeps_target_and_emits_load_error() {
    let f=Fixture::new().await;
    let mut events=f.host.state.events.subscribe();
    let url="http://127.0.0.1:1/unreachable";
    let (id,error)=f.create(url).await;
    let error=error.expect("navigation failure must reach create caller");
    assert!(error.contains("ERR_CONNECTION_REFUSED"));
    assert!(!f.cr.tab_of(&id,"app").unwrap().loading);
    let event=loop {let ev=events.try_recv().unwrap();if ev.payload["event"]=="loadError" {break ev;}};
    assert_eq!(Value::Object(event.payload),json!({"id":id,"event":"loadError","url":url,"error":error}));
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn host_revocation_still_closes_adopted_pages() {
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    f.cr.adopt(&id,"app","pane-2").await.unwrap();
    assert_eq!(f.cr.close_owner("app").await,1);
    assert_eq!(f.cr.pages_open(),0);
}
