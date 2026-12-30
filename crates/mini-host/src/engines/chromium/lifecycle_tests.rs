//! Deterministic CDP fixture: real command/response transport, with no browser process or timing sleeps.
use super::*;
use super::media::{mute_script, MediaHook};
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
    /// CDP methods the fake browser answers with an error (a stream that will not restart, a target that went away).
    failing: Arc<Mutex<Vec<&'static str>>>,
    /// CDP methods the fake browser never answers (a navigation a dialog or a login prompt holds open), until
    /// [`Fixture::release`] answers the ones withheld so far.
    held: Arc<Mutex<Vec<&'static str>>>,
    /// CDP methods answered with the error of a context that is gone (a document that navigated away).
    gone: Arc<Mutex<Vec<&'static str>>>,
    /// `Runtime.evaluate` contexts (their `contextId`, `null` for the session's default one) answered as gone: a
    /// document that navigated away while its frame stayed.
    gone_ctx: Arc<Mutex<Vec<Value>>>,
    /// The value `Runtime.evaluate` returns (`true`: the mute script applied).
    eval_value: Arc<Mutex<Value>>,
    /// The title `Target.getTargetInfo` reports (the page's `document.title`, as the browser last learned of it).
    title: Arc<Mutex<String>>,
    /// Per session, the frame tree `Page.getFrameTree` answers (default: the session's main frame alone, `main` for the
    /// page's session and `<session>-frame` for a child's).
    trees: Arc<Mutex<HashMap<String, Value>>>,
    /// What `Page.getNavigationHistory` answers (default: the second of three entries, so both ways are open).
    history: Arc<Mutex<Value>>,
    release: tokio::sync::mpsc::UnboundedSender<&'static str>,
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
        let failing: Arc<Mutex<Vec<&'static str>>> = Arc::new(Mutex::new(Vec::new()));
        let fail = failing.clone();
        let held: Arc<Mutex<Vec<&'static str>>> = Arc::new(Mutex::new(Vec::new()));
        let hold = held.clone();
        let gone: Arc<Mutex<Vec<&'static str>>> = Arc::new(Mutex::new(Vec::new()));
        let lost = gone.clone();
        let gone_ctx: Arc<Mutex<Vec<Value>>> = Arc::new(Mutex::new(Vec::new()));
        let lost_ctx = gone_ctx.clone();
        let eval_value = Arc::new(Mutex::new(json!(true)));
        let evaluates = eval_value.clone();
        let title: Arc<Mutex<String>> = Arc::new(Mutex::new(String::new()));
        let target_title = title.clone();
        let trees: Arc<Mutex<HashMap<String, Value>>> = Arc::new(Mutex::new(HashMap::new()));
        let frame_trees = trees.clone();
        let history = Arc::new(Mutex::new(json!({"currentIndex":1,"entries":[{"id":1},{"id":2},{"id":3}]})));
        let nav_history = history.clone();
        let (release, mut released) = tokio::sync::mpsc::unbounded_channel::<&'static str>();
        let server = tokio::spawn(async move {
            let (socket, _) = listener.accept().await.unwrap();
            let mut ws = tokio_tungstenite::accept_async(socket).await.unwrap();
            let answer = |v: &Value| {
                let result = match v["method"].as_str().unwrap() {
                    "Target.createBrowserContext" => json!({"browserContextId":"context"}),
                    "Target.createTarget" => json!({"targetId":"target"}),
                    "Target.attachToTarget" => json!({"sessionId":"session"}),
                    "Page.navigate" => if v["params"]["url"].as_str().is_some_and(|u| u.ends_with(".zip")) { json!({"errorText":"net::ERR_ABORTED"}) } else { json!({"errorText":"net::ERR_CONNECTION_REFUSED"}) },
                    "Page.getNavigationHistory" => nav_history.lock().unwrap().clone(),
                    "Page.addScriptToEvaluateOnNewDocument" => json!({"identifier":format!("script-{}",v["id"])}),
                    "Runtime.evaluate" => json!({"result":{"type":"boolean","value":evaluates.lock().unwrap().clone()}}),
                    "Target.getTargetInfo" => json!({"targetInfo":{"targetId":"target","title":target_title.lock().unwrap().clone()}}),
                    "Page.createIsolatedWorld" => json!({"executionContextId":7}),
                    "Page.getFrameTree" => {
                        let session = v["sessionId"].as_str().unwrap_or("");
                        frame_trees.lock().unwrap().get(session).cloned().unwrap_or_else(|| {
                            let root = if session == "session" { "main".to_owned() } else { format!("{session}-frame") };
                            json!({"frameTree":{"frame":{"id":root}}})
                        })
                    }
                    _ => json!({}),
                };
                json!({"id":v["id"],"result":result}).to_string()
            };
            let mut parked: Vec<Value> = Vec::new();
            loop {
                let v: Value = tokio::select! {
                    m = ws.next() => match m { Some(Ok(Message::Text(text))) => serde_json::from_str(&text).unwrap(), _ => break },
                    Some(method) = released.recv() => {
                        let (now, keep): (Vec<Value>, Vec<Value>) = parked.drain(..).partition(|v| v["method"] == method);
                        parked = keep;
                        for v in now { if ws.send(Message::Text(answer(&v).into())).await.is_err() { return; } }
                        continue;
                    }
                };
                seen.lock().unwrap().push(v.clone());
                if fail.lock().unwrap().iter().any(|m| v["method"] == *m) {
                    let reply = json!({"id":v["id"],"error":{"code":-32000,"message":"Target closed"}});
                    if ws.send(Message::Text(reply.to_string().into())).await.is_err() { break; }
                    continue;
                }
                let ctx_gone = v["method"] == "Runtime.evaluate" && lost_ctx.lock().unwrap().contains(&v["params"].get("contextId").cloned().unwrap_or(Value::Null));
                if ctx_gone || lost.lock().unwrap().iter().any(|m| v["method"] == *m) {
                    let reply = json!({"id":v["id"],"error":{"code":-32000,"message":"Cannot find context with specified id"}});
                    if ws.send(Message::Text(reply.to_string().into())).await.is_err() { break; }
                    continue;
                }
                if hold.lock().unwrap().iter().any(|m| v["method"] == *m) { parked.push(v); continue; }
                if ws.send(Message::Text(answer(&v).into())).await.is_err() { break; }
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
            last_used:Mutex::new(Instant::now()), stopping:Default::default(), warm_target:Mutex::new(None), kill:Mutex::new(None), done:watch::channel(false).1,
        });
        cr.browsers.lock().unwrap().insert((browser.pack.clone(),Store::Personal),browser.clone());
        Self {_dir:dir,host,cr,browser,commands,failing,held,gone,gone_ctx,eval_value,title,trees,history,release,server}
    }
    /// Stop withholding `method` and answer the commands of it withheld so far.
    fn release(&self, method: &'static str) {
        self.held.lock().unwrap().retain(|m| *m != method);
        self.release.send(method).unwrap();
    }
    async fn create(&self, url: &str) -> (String, Option<String>) {
        self.cr.create(&self.browser.launch,"app",&Context::default(),Store::Personal,"pane-1",url,(400,300),1.0,false,82,false).await.unwrap()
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
async fn a_late_fenced_adoption_cannot_take_the_page_back_from_a_later_winner() {
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    // The winner (token 5) gets there first; the paused mover's adoption (token 3) arrives afterwards.
    let won=f.cr.adopt(&id,"app","winner",Some(5)).await.unwrap();
    assert_eq!((won["adopted"].clone(),won["fence"].clone()),(json!(true),json!(5)),"the token is echoed");
    let late=f.cr.adopt(&id,"app","mover",Some(3)).await.unwrap();
    assert_eq!(late,json!({"id":id,"adopted":false,"reason":"fenced","fence":5}));
    assert_eq!(f.cr.adopt(&id,"app","mover",Some(5)).await.unwrap()["reason"],"fenced","an equal token is not newer");
    assert_eq!(f.lifecycle("hide",&id,Some("mover")).await.unwrap_err().code,ErrorCode::Forbidden,"the mover got nothing");
    f.lifecycle("hide",&id,Some("winner")).await.unwrap();
    // Through the router too (the Browser's `wv.adopt` path), including the stale holder taking it back with a higher token.
    let route=|args:Value| {
        let call=CapCall{actor:Actor::App{app_id:"app".into()},app_id:Some("app".into()),context:Context::default(),op:"adopt".into(),args,constraints:json!({}),env:f.host.env()};
        super::super::WebviewRouter(f.host.engines.clone()).call(call)
    };
    let CapOutput::Json(late)=route(json!({"id":id,"instance":"mover","fence":4})).await.unwrap() else { panic!("expected JSON") };
    assert_eq!(late["reason"],"fenced");
    let CapOutput::Json(r)=route(json!({"id":id,"instance":"pane-1","fence":6})).await.unwrap() else { panic!("expected JSON") };
    assert_eq!((r["adopted"].clone(),r["fence"].clone()),(json!(true),json!(6)));
    assert!(route(json!({"id":id,"instance":"pane-1","fence":-1})).await.is_err(),"a fence is a non-negative integer");
    // A tokenless (older or stale) caller cannot rebind the page from the fenced holder; the holder itself still can.
    let stale=f.cr.adopt(&id,"app","pane-3",None).await.unwrap();
    assert_eq!(stale,json!({"id":id,"adopted":false,"reason":"fenced","fence":6}));
    let CapOutput::Json(stale)=route(json!({"id":id,"instance":"pane-3"})).await.unwrap() else { panic!("expected JSON") };
    assert_eq!(stale["reason"],"fenced","through the router too");
    f.lifecycle("hide",&id,Some("pane-1")).await.unwrap();
    let same=f.cr.adopt(&id,"app","pane-1",None).await.unwrap();
    assert_eq!((same["adopted"].clone(),same.get("fence").cloned()),(json!(true),None));
    // The capability probe: an unknown id with an invalid token is refused as invalid input, before any lookup.
    let Err(probe)=route(json!({"id":format!("{id}probe"),"instance":"pane-1","fence":-1})).await else { panic!("the probe must be refused") };
    assert_eq!(probe.code,ErrorCode::InvalidInput);
}

#[tokio::test]
async fn tokenless_adoption_works_until_fencing_takes_part() {
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let legacy=f.cr.adopt(&id,"app","pane-3",None).await.unwrap();
    assert_eq!((legacy["adopted"].clone(),legacy.get("fence").cloned()),(json!(true),None),"older callers are not fenced or echoed");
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
    let adopted=f.cr.adopt(&id,"app","pane-2",None).await.unwrap();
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
        .create(&f.browser.launch, "app", &Context::default(), Store::Personal, "pane-1", "about:blank", (400, 300), 1.0, false, 82, false)
        .await
        .unwrap();
    host_with_native.engines.chromium.adopt(&mixed_id, "app", "pane-2", None).await.unwrap();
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
    f.cr.adopt(&id,"app","pane-2",None).await.unwrap();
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
            let adoption=f.cr.adopt(&id,"app","pane-2",None);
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

/// Poll `fut` once; it must be waiting (for the stream lock).
async fn pending<F: Future>(fut: std::pin::Pin<&mut F>) {
    let mut fut = fut;
    assert!(poll_fn(|cx| Poll::Ready(fut.as_mut().poll(cx))).await.is_pending());
}

#[tokio::test]
async fn a_view_op_blocked_behind_an_aba_handback_is_refused() {
    // pane-1 sends an op while an adoption holds the stream lock; before the op gets the lock, the page goes to pane-2
    // and back to pane-1 (or pane-1 re-adopts it, tokenless). The instance matches again when the op runs, but the
    // ownership generation it snapshotted does not, so it never touches the page.
    type Step = (&'static str, Option<u64>);
    let scenarios: [&[Step]; 3] = [
        &[("pane-2", None), ("pane-1", None)],
        &[("pane-2", Some(1)), ("pane-1", Some(2))],
        &[("pane-1", None)],
    ];
    let ops: [(&str, Value); 9] = [
        ("navigate", json!({"url":"https://stale.example/"})),
        ("back", json!({})), ("forward", json!({})), ("reload", json!({})), ("stop", json!({})),
        ("setBounds", json!({"bounds":{"x":0,"y":0,"w":640,"h":480}})), ("hide", json!({})),
        ("setMuted", json!({"muted":true})), ("close", json!({})),
    ];
    let f=Fixture::new().await;
    let route=|op:&str,id:&str,instance:&str,extra:&Value| {
        let mut args=json!({"id":id,"viewInstance":instance});
        for (k,v) in extra.as_object().unwrap() { args[k]=v.clone(); }
        let call=CapCall{actor:Actor::App{app_id:"app".into()},app_id:Some("app".into()),context:Context::default(),op:op.into(),args,constraints:json!({}),env:f.host.env()};
        super::super::WebviewRouter(f.host.engines.clone()).call(call)
    };
    for steps in scenarios {
        for (op, extra) in &ops {
            let (id,_)=f.create("about:blank").await;
            let tab=f.cr.tab_of(&id,"app").unwrap();
            let guard=tab.stream_lock.lock().await;
            let mut adoptions=Vec::new();
            for (instance,fence) in steps {
                let mut a=Box::pin(f.cr.adopt(&id,"app",instance,*fence));
                pending(a.as_mut()).await;
                adoptions.push(a);
            }
            let mut stale=Box::pin(route(op,&id,"pane-1",extra));
            pending(stale.as_mut()).await;
            drop(guard);
            for a in adoptions { assert_eq!(a.await.unwrap()["adopted"],true,"{op} {steps:?}"); }
            let before=f.commands.lock().unwrap().len();
            let Err(e)=stale.await else { panic!("{op} {steps:?}: a stale op went through") };
            assert_eq!(e.code,ErrorCode::Forbidden,"{op} {steps:?}");
            assert_eq!(f.commands.lock().unwrap().len(),before,"{op} {steps:?}: no CDP command was sent");
            let tab=f.cr.tab_of(&id,"app").unwrap();
            assert_eq!((tab.view_instance.as_str(),tab.width,tab.muted,tab.url.as_str()),("pane-1",400,false,"about:blank"),"{op} {steps:?}");
            // The current ownership's own ops go through.
            let CapOutput::Json(_)=route("hide",&id,"pane-1",&json!({})).await.unwrap() else { panic!() };
            f.lifecycle("close",&id,Some("pane-1")).await.unwrap();
        }
    }
}

#[tokio::test]
async fn a_checked_view_command_is_issued_before_a_queued_adoption_rebinds_the_page() {
    // pane-1's op is queued for the stream lock with an adoption to pane-2 queued right behind it. The op passes its view
    // check when it gets the lock; its page command must then reach the engine before the adoption rebinds the page (the
    // adoption's own commands, starting with the stream restart, come after it), whether the op needs one round trip
    // (navigate, reload, stop) or two (back/forward read the history first). And a command whose answer a dialog holds
    // open must not hold the lock: the adoption completes while the op is still waiting.
    let ops: [(&str, Value, &str); 5] = [
        ("navigate", json!({"url":"https://next.example/"}), "Page.navigate"),
        ("back", json!({}), "Page.navigateToHistoryEntry"),
        ("forward", json!({}), "Page.navigateToHistoryEntry"),
        ("reload", json!({}), "Page.reload"),
        ("stop", json!({}), "Page.stopLoading"),
    ];
    let f=Fixture::new().await;
    let route=|op:&str,id:&str,extra:&Value| {
        let mut args=json!({"id":id,"viewInstance":"pane-1"});
        for (k,v) in extra.as_object().unwrap() { args[k]=v.clone(); }
        let call=CapCall{actor:Actor::App{app_id:"app".into()},app_id:Some("app".into()),context:Context::default(),op:op.into(),args,constraints:json!({}),env:f.host.env()};
        super::super::WebviewRouter(f.host.engines.clone()).call(call)
    };
    for held in [false,true] {
        for (op,extra,method) in &ops {
            let (id,_)=f.create("about:blank").await;
            f.lifecycle("show",&id,Some("pane-1")).await.unwrap();
            if held { f.held.lock().unwrap().push(method); }
            let tab=f.cr.tab_of(&id,"app").unwrap();
            let guard=tab.stream_lock.lock().await;
            let mut command=Box::pin(route(op,&id,extra));
            pending(command.as_mut()).await;
            let mut adoption=Box::pin(f.cr.adopt(&id,"app","pane-2",Some(1)));
            pending(adoption.as_mut()).await;
            let start=f.commands.lock().unwrap().len();
            drop(guard);
            // Drive both: the op owns the lock first (the lock is fair), then the adoption.
            let (adopted,result)=tokio::time::timeout(Duration::from_secs(5),async {
                match futures_util::future::select(adoption,command.as_mut()).await {
                    futures_util::future::Either::Left((adopted,_)) => (adopted,None),
                    futures_util::future::Either::Right((result,adoption)) => (adoption.await,Some(result)),
                }
            }).await.unwrap_or_else(|_| panic!("{op} held={held}: the adoption waited for the op's answer"));
            assert_eq!(adopted.unwrap()["adopted"],true,"{op} held={held}");
            if held {
                assert!(result.is_none(),"{op}: its answer is still held");
                pending(command.as_mut()).await;
            } else if let Some(Err(e))=&result {
                // The fake browser answers navigate with a load error; what matters is that the view check passed.
                assert_ne!(e.code,ErrorCode::Forbidden,"{op}: pane-1 still held the page when it was checked");
            }
            let sent:Vec<String>=f.commands.lock().unwrap()[start..].iter().map(|c| c["method"].as_str().unwrap().to_owned()).collect();
            let issued=sent.iter().position(|m| m==method).unwrap_or_else(|| panic!("{op} held={held}: {method} was never sent: {sent:?}"));
            let rebound=sent.iter().position(|m| m=="Page.stopScreencast").unwrap_or_else(|| panic!("{op} held={held}: no stream restart: {sent:?}"));
            assert!(issued<rebound,"{op} held={held}: the command reached the engine after the adoption: {sent:?}");
            assert_eq!(f.cr.tab_of(&id,"app").unwrap().view_instance,"pane-2");
            drop(command);
            f.held.lock().unwrap().clear();
            f.lifecycle("close",&id,Some("pane-2")).await.unwrap();
        }
    }
}

#[tokio::test]
async fn view_ops_check_the_callers_view_on_the_offscreen_engine() {
    // navigate/back/forward/reload/stop/setMuted carry the caller's view (the API takes it from the request's instance
    // header) and are refused for a view the page is not bound to, like the lifecycle ops.
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    f.cr.adopt(&id,"app","pane-2",Some(1)).await.unwrap();
    for (op,extra) in [("navigate",json!({"url":"https://x.example/"})),("back",json!({})),("forward",json!({})),("reload",json!({})),("stop",json!({})),("setMuted",json!({"muted":true}))] {
        for instance in [Some("pane-1"),None] {
            let mut args=json!({"id":id});
            if let Some(i)=instance { args["viewInstance"]=json!(i); }
            for (k,v) in extra.as_object().unwrap() { args[k]=v.clone(); }
            let call=CapCall{actor:Actor::App{app_id:"app".into()},app_id:Some("app".into()),context:Context::default(),op:op.into(),args:args.clone(),constraints:json!({}),env:f.host.env()};
            let before=f.commands.lock().unwrap().len();
            let Err(e)=super::super::WebviewRouter(f.host.engines.clone()).call(call).await else { panic!("{op} {instance:?} went through") };
            assert_eq!(e.code,ErrorCode::Forbidden,"{op} {instance:?}");
            assert_eq!(f.commands.lock().unwrap().len(),before);
        }
        let mut args=json!({"id":id,"viewInstance":"pane-2"});
        for (k,v) in extra.as_object().unwrap() { args[k]=v.clone(); }
        let call=CapCall{actor:Actor::App{app_id:"app".into()},app_id:Some("app".into()),context:Context::default(),op:op.into(),args,constraints:json!({}),env:f.host.env()};
        let r=super::super::WebviewRouter(f.host.engines.clone()).call(call).await;
        // navigate reaches the fake browser, which answers with a load error; what matters is the view check passed.
        assert!(r.as_ref().map(|_|true).unwrap_or_else(|e| e.code!=ErrorCode::Forbidden),"{op}: the bound view may act: {:?}",r.err());
    }
}

#[tokio::test]
async fn an_adoption_whose_stream_restart_fails_still_reports_the_rebinding() {
    // The rebinding is the commit point: an error after it would make the Browser believe nothing was bound (and drop
    // the recovery marker) while the host binds the page to the new view.
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    f.lifecycle("show",&id,Some("pane-1")).await.unwrap();
    f.failing.lock().unwrap().push("Page.startScreencast");
    let r=f.cr.adopt(&id,"app","pane-2",Some(3)).await.expect("an adoption that rebound the page answers adopted");
    assert_eq!((r["adopted"].clone(),r["fence"].clone()),(json!(true),json!(3)));
    assert!(r["streamError"].as_str().is_some_and(|e| e.contains("Target closed")),"{r}");
    let tab=f.cr.tab_of(&id,"app").unwrap();
    assert_eq!((tab.view_instance.as_str(),tab.adopt_fence,tab.owner_gen),("pane-2",3,1));
    assert_eq!(f.lifecycle("hide",&id,Some("pane-1")).await.unwrap_err().code,ErrorCode::Forbidden,"the old view lost it");
    // The new holder's next show restarts the stream.
    f.failing.lock().unwrap().clear();
    f.lifecycle("show",&id,Some("pane-2")).await.unwrap();
    assert!(f.cr.tab_of(&id,"app").unwrap().streaming.is_some());
    // Through the router too.
    f.failing.lock().unwrap().push("Page.startScreencast");
    let call=CapCall{actor:Actor::App{app_id:"app".into()},app_id:Some("app".into()),context:Context::default(),op:"adopt".into(),args:json!({"id":id,"instance":"pane-3","fence":4}),constraints:json!({}),env:f.host.env()};
    let CapOutput::Json(r)=super::super::WebviewRouter(f.host.engines.clone()).call(call).await.unwrap() else { panic!() };
    assert_eq!((r["adopted"].clone(),r["fence"].clone()),(json!(true),json!(4)));
    assert!(r.get("streamError").is_some());
}

#[tokio::test]
async fn a_scroll_gesture_restarts_the_stream_cheaper_and_its_end_restores_it() {
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    f.lifecycle("show",&id,Some("pane-1")).await.unwrap();
    let tab=f.cr.tab_of(&id,"app").unwrap();
    let (session,full)=(tab.session.clone(),tab.quality);
    assert!(full>scroll::SCROLL_QUALITY,"the test needs a page quality above the scroll quality");
    let wheel=json!({"type":"wheel","x":10,"y":10,"deltaX":0,"deltaY":40,"modifiers":0});
    // Waits until the page streams at `quality` and returns the qualities of the screencasts started since `start`.
    let settle=|start:usize,quality:u8| { let (f,id,session)=(&f,id.clone(),session.clone()); async move {
        for _ in 0..200 {
            if f.cr.tab_of(&id,"app").unwrap().streaming.is_some_and(|s| s.quality==quality) {
                return sent_on(f,start,&session,"Page.startScreencast").await.into_iter().map(|(_,p)| p["quality"].as_u64().unwrap()).collect::<Vec<_>>();
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        panic!("the page never streamed at quality {quality}");
    }};

    // Wheel steps without a start stream as before.
    let start=f.commands.lock().unwrap().len();
    f.cr.input(&id,"app",Acting::Trusted,std::slice::from_ref(&wheel),None).await.unwrap();
    assert!(sent_on(&f,start,&session,"Page.startScreencast").await.is_empty());

    let start=f.commands.lock().unwrap().len();
    f.cr.input(&id,"app",Acting::Trusted,std::slice::from_ref(&wheel),Some(ScrollPhase::Start)).await.unwrap();
    assert_eq!(settle(start,scroll::SCROLL_QUALITY).await,vec![u64::from(scroll::SCROLL_QUALITY)]);
    // More steps within the gesture leave the stream alone.
    let start=f.commands.lock().unwrap().len();
    f.cr.input(&id,"app",Acting::Trusted,std::slice::from_ref(&wheel),None).await.unwrap();
    assert!(sent_on(&f,start,&session,"Page.startScreencast").await.is_empty());

    let start=f.commands.lock().unwrap().len();
    f.cr.input(&id,"app",Acting::Trusted,&[],Some(ScrollPhase::End)).await.unwrap();
    assert_eq!(settle(start,full).await,vec![u64::from(full)]);
    assert!(!f.cr.tab_of(&id,"app").unwrap().scroll.active());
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
    assert_eq!(Value::Object(event.payload.clone()),json!({"id":id,"event":"loadError","url":url,"error":error}));
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn a_page_that_is_swapping_documents_is_asked_again_and_any_other_refusal_is_told() {
    use std::sync::atomic::AtomicUsize;
    let asked=AtomicUsize::new(0);
    let refuse=|text: &str| Err::<Value,_>(MiniError::new(ErrorCode::UpstreamError,format!("The engine refused Page.getNavigationHistory: {text}")));
    let r=super::while_swapping(|| { let n=asked.fetch_add(1,Ordering::SeqCst); async move { if n<3 {refuse("Not attached to an active page")} else {Ok(json!(n))} } }).await;
    assert_eq!(r.unwrap(),json!(3));
    asked.store(0,Ordering::SeqCst);
    assert!(super::while_swapping(|| { asked.fetch_add(1,Ordering::SeqCst); async { refuse("Target closed") } }).await.unwrap_err().message.contains("Target closed"));
    assert_eq!(asked.load(Ordering::SeqCst),1);
    // A page that never gets there is told of too.
    let at=Instant::now();
    assert!(super::while_swapping(|| async { refuse("Not attached to an active page") }).await.is_err());
    assert!(at.elapsed()>=super::SWAP_LIMIT);
}

/// The page's stream and picture commands since `from`, in the order they were sent.
fn drawing(f: &Fixture, from: usize) -> Vec<String> {
    f.commands.lock().unwrap()[from..].iter().filter_map(|c| c["method"].as_str())
        .filter(|m| matches!(*m, "Page.startScreencast" | "Page.stopScreencast" | "Page.captureScreenshot" | "Target.activateTarget")).map(|m| m.trim_start_matches("Page.").to_owned()).collect()
}

/// Wait until `done` holds of [`drawing`].
async fn drawn(f: &Fixture, from: usize, done: impl Fn(&[String]) -> bool) -> Vec<String> {
    for _ in 0..200 {
        let seen = drawing(f, from);
        if done(&seen) { return seen; }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("not drawn as expected: {:?}", drawing(f, from));
}

#[tokio::test]
async fn a_picture_of_a_page_nobody_looks_at_makes_it_draw_and_leaves_the_page_in_front_alone() {
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let count=|seen: &[String], m: &str| seen.iter().filter(|s| *s==m).count();
    let picture=|| { let (cr,id)=(f.cr.clone(),id.clone()); tokio::spawn(async move { cr.capture_area(&id,"app",&json!({})).await }) };

    // The stream is there before the picture is asked for, and gone after it. Nothing is brought to the front.
    let from=f.commands.lock().unwrap().len();
    picture().await.unwrap().unwrap();
    assert_eq!(drawn(&f,from,|s| count(s,"stopScreencast")==1).await,["startScreencast","captureScreenshot","stopScreencast"]);

    // Two pictures at once share it, and the first one done does not take it from the other.
    let from=f.commands.lock().unwrap().len();
    f.held.lock().unwrap().push("Page.captureScreenshot");
    let (one,two)=(picture(),picture());
    drawn(&f,from,|s| count(s,"captureScreenshot")==2).await;
    one.abort();
    assert!(one.await.unwrap_err().is_cancelled());
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(drawing(&f,from),["startScreencast","captureScreenshot","captureScreenshot"]);
    f.release("Page.captureScreenshot");
    two.await.unwrap().unwrap();
    drawn(&f,from,|s| count(s,"stopScreencast")==1).await;

    // Shown while its picture is taken: the stream is the view's now and stays.
    let from=f.commands.lock().unwrap().len();
    f.held.lock().unwrap().push("Page.captureScreenshot");
    let shown=picture();
    drawn(&f,from,|s| count(s,"captureScreenshot")==1).await;
    f.cr.set_visible(&id,"app",None,true).await.unwrap();
    let from=f.commands.lock().unwrap().len();
    f.release("Page.captureScreenshot");
    shown.await.unwrap().unwrap();
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(count(&drawing(&f,from),"stopScreencast"),0);
    // And a page that is shown needs no stream but its own.
    let from=f.commands.lock().unwrap().len();
    picture().await.unwrap().unwrap();
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!((count(&drawing(&f,from),"startScreencast"),count(&drawing(&f,from),"stopScreencast")),(0,0));
    f.lifecycle("close",&id,None).await.unwrap();
}

/// The next `kind` event of page `id`.
async fn next_of(events: &mut tokio::sync::broadcast::Receiver<std::sync::Arc<Event>>, id: &str, kind: &str) -> Value {
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let ev=events.recv().await.unwrap();
            if ev.payload["id"]==id && ev.payload["event"]==kind {return Value::Object(ev.payload.clone());}
        }
    }).await.unwrap_or_else(|_| panic!("no {kind} event"))
}

#[tokio::test]
async fn a_slow_site_is_not_waited_for_and_its_late_failure_is_still_told() {
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let tab=f.cr.tab_of(&id,"app").unwrap();
    let mut events=f.host.state.events.subscribe();
    let started=page_ev(&tab.session,"Page.frameStartedLoading",json!({"frameId":"main"}));
    let go=|url: &'static str| { let (cr,id)=(f.cr.clone(),id.clone()); tokio::spawn(async move { cr.navigate(&id,"app",None,url).await }) };
    let asked=|n: usize| { let f=&f; async move { while f.commands.lock().unwrap().iter().filter(|c|c["method"]=="Page.navigate").count()<n {tokio::time::sleep(Duration::from_millis(5)).await;} } };

    // The page is loading and the site says nothing: the caller goes on.
    f.held.lock().unwrap().push("Page.navigate");
    let nav=go("https://slow.example/");
    asked(1).await;
    let at=Instant::now();
    f.cr.auto_event("test-engine",Store::Personal,&started);
    assert!(nav.await.unwrap().unwrap());
    assert!(at.elapsed()<Duration::from_secs(2),"waited for the site: {:?}",at.elapsed());
    assert!(f.cr.tab_of(&id,"app").unwrap().loading);
    // It turns out that nobody answers there.
    f.release("Page.navigate");
    let told=next_of(&mut events,&id,"loadError").await;
    assert_eq!(told["url"],"https://slow.example/");
    assert!(told["error"].as_str().unwrap().contains("ERR_CONNECTION_REFUSED"),"{told}");
    assert!(!f.cr.tab_of(&id,"app").unwrap().loading);

    // A late failure of an address the page has since left for another says nothing.
    f.held.lock().unwrap().push("Page.navigate");
    let first=go("https://first.example/");
    asked(2).await;
    f.cr.auto_event("test-engine",Store::Personal,&started);
    first.await.unwrap().unwrap();
    let second=go("https://second.example/");
    asked(3).await;
    f.cr.auto_event("test-engine",Store::Personal,&started);
    second.await.unwrap().unwrap();
    f.release("Page.navigate");
    assert_eq!(next_of(&mut events,&id,"loadError").await["url"],"https://second.example/");
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn an_address_that_fails_at_once_reaches_the_caller_although_the_page_said_it_was_loading() {
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let tab=f.cr.tab_of(&id,"app").unwrap();
    f.held.lock().unwrap().push("Page.navigate");
    let (cr,page)=(f.cr.clone(),id.clone());
    let nav=tokio::spawn(async move { cr.navigate(&page,"app",None,"http://127.0.0.1:1/").await });
    while !f.commands.lock().unwrap().iter().any(|c|c["method"]=="Page.navigate") {tokio::time::sleep(Duration::from_millis(5)).await;}
    f.cr.auto_event("test-engine",Store::Personal,&page_ev(&tab.session,"Page.frameStartedLoading",json!({"frameId":"main"})));
    f.release("Page.navigate");
    let error=nav.await.unwrap().unwrap_err();
    assert!(error.message.contains("ERR_CONNECTION_REFUSED"),"{error:?}");
}

/// What Chrome sends when the main frame's document of `loader` does not arrive: why, then its own error page in that place.
fn document_failure(session: &str, url: &str, loader: &str, why: &str) -> Vec<CdpEvent> {
    vec![
        page_ev(session,"Page.frameStartedLoading",json!({"frameId":"main"})),
        page_ev(session,"Network.loadingFailed",json!({"requestId":loader,"type":"Document","timestamp":1.0,"errorText":why,"canceled":false})),
        page_ev(session,"Page.frameNavigated",json!({"frame":{"id":"main","loaderId":loader,"url":"chrome-error://chromewebdata/","unreachableUrl":url},"type":"Navigation"})),
        page_ev(session,"Page.frameStoppedLoading",json!({"frameId":"main"})),
    ]
}

/// The `loadError` reports that have arrived since the last call.
fn load_errors(events: &mut tokio::sync::broadcast::Receiver<Arc<Event>>) -> Vec<Value> {
    std::iter::from_fn(|| events.try_recv().ok()).filter(|ev| ev.payload["event"]=="loadError").map(|ev| Value::Object(ev.payload.clone())).collect()
}

#[tokio::test]
async fn an_address_the_page_went_to_by_itself_and_could_not_open_is_told_and_so_is_its_coming_back() {
    // A followed link, a form, Back and Reload have no `Page.navigate` whose answer says that nobody was there.
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let session=f.cr.tab_of(&id,"app").unwrap().session.clone();
    let (mut reports,mut errors)=(f.host.state.events.subscribe(),f.host.state.events.subscribe());
    let play=|evs: Vec<CdpEvent>| for ev in evs { f.cr.on_event("test-engine",Store::Personal,ev); };
    play(document_load(&session,"https://site.example/"));
    load_reports(&f,&mut reports,&id,1).await;
    assert_eq!(load_errors(&mut errors),Vec::<Value>::new());

    let link="https://gone.example/page";
    play(document_failure(&session,link,"l1","net::ERR_NAME_NOT_RESOLVED"));
    let seen=load_reports(&f,&mut reports,&id,1).await;
    assert_eq!(load_errors(&mut errors),[json!({"id":id,"event":"loadError","url":link,"error":format!("Could not open {link}: net::ERR_NAME_NOT_RESOLVED")})]);
    // The page is at the address that did not open, not at the error page's own.
    let navigated=&seen.iter().find(|(k,_)| k=="navigated").unwrap().1;
    assert_eq!((&navigated["url"],&navigated["opened"]),(&json!(link),&json!(false)));
    assert_eq!(f.cr.tab_of(&id,"app").unwrap().url,link);
    assert!(seen.iter().all(|(_,e)| !e["url"].as_str().unwrap_or("").starts_with("chrome-error")),"{seen:?}");

    // The network is back and Chrome asks again by itself: the site's own page is there.
    play(document_load(&session,link));
    let seen=load_reports(&f,&mut reports,&id,1).await;
    assert_eq!(seen.iter().find(|(k,_)| k=="navigated").unwrap().1["opened"],json!(true));
    assert_eq!(load_errors(&mut errors),Vec::<Value>::new());

    // Chrome does not always say why (an answer without a page in it): the page still did not open.
    play(document_failure(&session,link,"l2",""));
    assert_eq!(load_errors(&mut errors),[json!({"id":id,"event":"loadError","url":link,"error":format!("Could not open {link}")})]);
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn a_failure_is_told_once_and_never_over_an_address_asked_for_since() {
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let session=f.cr.tab_of(&id,"app").unwrap().session.clone();
    let mut errors=f.host.state.events.subscribe();
    let play=|evs: Vec<CdpEvent>| for ev in evs { f.cr.on_event("test-engine",Store::Personal,ev); };

    // The caller has the answer already; the error page that follows it adds nothing.
    let nobody="http://127.0.0.1:1/";
    f.cr.navigate(&id,"app",None,nobody).await.unwrap_err();
    play(document_failure(&session,nobody,"l1","net::ERR_CONNECTION_REFUSED").split_off(1));
    assert_eq!(load_errors(&mut errors),Vec::<Value>::new());
    // Reload finds nobody there either, and that is news again.
    play(document_failure(&session,nobody,"l2","net::ERR_CONNECTION_REFUSED"));
    assert_eq!(load_errors(&mut errors).len(),1);

    // A followed link fails after the person has asked for another address: only that one counts now.
    f.held.lock().unwrap().push("Page.navigate");
    let (cr,page)=(f.cr.clone(),id.clone());
    let nav=tokio::spawn(async move { cr.navigate(&page,"app",None,"https://next.example/").await });
    while !f.cr.tab_of(&id,"app").unwrap().leaving {tokio::time::sleep(Duration::from_millis(5)).await;}
    play(document_failure(&session,"https://left.example/","l3","net::ERR_TIMED_OUT"));
    assert_eq!(load_errors(&mut errors),Vec::<Value>::new());
    nav.abort();
    f.lifecycle("close",&id,None).await.unwrap();
}

#[test]
fn a_navigation_that_became_a_download_is_not_a_failure() {
    assert!(super::navigation_stayed(&json!({"frameId":"f","errorText":"net::ERR_ABORTED"})));
    assert!(super::navigation_stayed(&json!({"frameId":"f","isDownload":true})));
    assert!(!super::navigation_stayed(&json!({"frameId":"f","errorText":"net::ERR_CONNECTION_REFUSED"})));
    assert!(!super::navigation_stayed(&json!({"frameId":"f","loaderId":"l"})));
}

#[tokio::test]
async fn navigating_to_a_download_leaves_the_page_where_it_was_without_an_error() {
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let before=f.cr.tab_of(&id,"app").unwrap().url;
    let mut events=f.host.state.events.subscribe();
    assert!(!f.cr.navigate(&id,"app",None,"http://files.example/report.zip").await.unwrap());
    let tab=f.cr.tab_of(&id,"app").unwrap();
    assert!(!tab.loading);
    assert_eq!(tab.url,before);
    let mut seen=Vec::new();
    while let Ok(ev)=events.try_recv() {seen.push(Value::Object(ev.payload.clone()));}
    assert!(seen.iter().all(|e|e["event"]!="loadError"),"{seen:?}");
    let stayed=seen.iter().find(|e|e["event"]=="navigated").expect("the page says it stayed");
    assert_eq!(stayed["url"],json!(before));
    assert_eq!(stayed["loading"],json!(false));
    // A page that really could not be reached still fails.
    let error=f.cr.navigate(&id,"app",None,"http://127.0.0.1:1/unreachable").await.unwrap_err();
    assert!(error.message.contains("ERR_CONNECTION_REFUSED"));
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn host_revocation_still_closes_adopted_pages() {
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    f.cr.adopt(&id,"app","pane-2",None).await.unwrap();
    assert_eq!(f.cr.close_owner("app").await,1);
    assert_eq!(f.cr.pages_open(),0);
}

#[tokio::test]
async fn set_muted_issues_under_the_lock_but_does_not_hold_it_while_a_dialog_withholds_the_answer() {
    // A renderer showing a JavaScript dialog answers no script registration (nor Runtime.evaluate) until it closes. The
    // mute must still be checked and issued before a queued adoption rebinds the page, but must not keep the stream lock
    // while it waits, or navigation and adoption of this page would wait on the dialog too.
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    f.lifecycle("show",&id,Some("pane-1")).await.unwrap();
    f.held.lock().unwrap().push("Page.addScriptToEvaluateOnNewDocument");
    let tab=f.cr.tab_of(&id,"app").unwrap();
    let guard=tab.stream_lock.lock().await;
    let mut mute=Box::pin(f.cr.set_muted(&id,"app",Some("pane-1"),true,None));
    pending(mute.as_mut()).await;
    let mut adoption=Box::pin(f.cr.adopt(&id,"app","pane-2",Some(1)));
    pending(adoption.as_mut()).await;
    let start=f.commands.lock().unwrap().len();
    drop(guard);
    let adopted=tokio::time::timeout(Duration::from_secs(5),async {
        match futures_util::future::select(adoption,mute.as_mut()).await {
            futures_util::future::Either::Left((adopted,_)) => adopted,
            futures_util::future::Either::Right((r,_)) => panic!("the mute finished although its answer is held: {r:?}"),
        }
    }).await.expect("the adoption waited for the mute's withheld answer");
    assert_eq!(adopted.unwrap()["adopted"],true);
    pending(mute.as_mut()).await;
    let sent:Vec<String>=f.commands.lock().unwrap()[start..].iter().map(|c| c["method"].as_str().unwrap().to_owned()).collect();
    let issued=sent.iter().position(|m| m=="Page.addScriptToEvaluateOnNewDocument").unwrap_or_else(|| panic!("never registered: {sent:?}"));
    let rebound=sent.iter().position(|m| m=="Page.stopScreencast").unwrap_or_else(|| panic!("no stream restart: {sent:?}"));
    assert!(issued<rebound,"the mute reached the engine after the adoption: {sent:?}");
    let tab=f.cr.tab_of(&id,"app").unwrap();
    assert_eq!((tab.muted,tab.view_instance.as_str(),tab.mute_seq),(true,"pane-2",1));
    // The old view's next mute is refused: the generation it was checked at is gone.
    assert_eq!(f.cr.set_muted(&id,"app",Some("pane-1"),false,None).await.unwrap_err().code,ErrorCode::Forbidden);
    drop(mute);
    f.held.lock().unwrap().clear();
    f.lifecycle("close",&id,Some("pane-2")).await.unwrap();
}

#[tokio::test]
async fn mute_script_bookkeeping_follows_the_mute_order_not_the_answer_order() {
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let session=f.cr.tab_of(&id,"app").unwrap().session;
    // Mute #2's answer is processed before mute #1's: #1's registration is stale on arrival and is the one removed.
    assert_eq!(f.cr.record_media_script(&id,&session,2,"s2"),None);
    assert_eq!(f.cr.record_media_script(&id,&session,1,"s1").as_deref(),Some("s1"));
    assert_eq!(f.cr.tab_of(&id,"app").unwrap().media_scripts.get(&session).cloned(),Some((2,"s2".to_owned())));
    // A later mute replaces it and removes #2's.
    assert_eq!(f.cr.record_media_script(&id,&session,3,"s3").as_deref(),Some("s2"));
    f.lifecycle("close",&id,None).await.unwrap();
    // Sequential mutes through the engine keep exactly one registration per session, and remove the replaced one.
    let (id,_)=f.create("about:blank").await;
    let start=f.commands.lock().unwrap().len();
    f.cr.set_muted(&id,"app",None,true,None).await.unwrap();
    f.cr.set_muted(&id,"app",None,false,None).await.unwrap();
    let tab=f.cr.tab_of(&id,"app").unwrap();
    assert_eq!((tab.muted,tab.mute_seq,tab.media_scripts.len()),(false,2,1));
    // The removal is posted (nothing waits on it): a round trip first, so it has reached the log.
    f.browser.cdp.send("Test.flush", json!({}), None).await.unwrap();
    let removes=f.commands.lock().unwrap()[start..].iter().filter(|c| c["method"]=="Page.removeScriptToEvaluateOnNewDocument").count();
    assert_eq!(removes,1);
    f.lifecycle("close",&id,None).await.unwrap();
}

/// The CDP commands sent since `start` on `session` with `method`, with their position in the whole command log. A
/// round trip first: commands go out in order, so its answer means every command posted before it reached the log.
async fn sent_on(f: &Fixture, start: usize, session: &str, method: &str) -> Vec<(usize, Value)> {
    f.browser.cdp.send("Test.flush", json!({}), None).await.unwrap();
    f.commands.lock().unwrap().iter().enumerate().skip(start)
        .filter(|(_, c)| c["sessionId"] == session && c["method"] == method)
        .map(|(i, c)| (i, c["params"].clone())).collect()
}

#[tokio::test]
async fn media_setup_takes_the_mute_state_a_concurrent_set_muted_left_and_keeps_its_script_bookkeeping() {
    // A `setMuted` that reaches the page while a session's media hook is being set up (the page's own at creation, or
    // an out-of-process iframe's after auto-attach) must not be overwritten by a hook built from the state before it:
    // its registration runs first in new documents and finds no hook, so the hook itself must carry the latest state.
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let tab=f.cr.tab_of(&id,"app").unwrap();
    let bind=format!("{}_media",tab.auto.bind);
    tab.auto.add_child("child","child-frame",None);
    for (seq,(session,muted)) in [("session",true),("child",false)].into_iter().enumerate() {
        let start=f.commands.lock().unwrap().len();
        let guard=tab.stream_lock.lock().await;
        // The mute is queued on the lock first, the setup after it (the lock is fair: they run in that order).
        let mut mute=Box::pin(f.cr.set_muted(&id,"app",None,muted,None));
        pending(mute.as_mut()).await;
        let mut setup=Box::pin(f.cr.media_setup(&f.browser,session));
        pending(setup.as_mut()).await;
        drop(guard);
        let (r,())=tokio::time::timeout(Duration::from_secs(5),futures_util::future::join(mute,setup)).await.unwrap();
        assert_eq!(r.unwrap()["muted"],muted);
        let scripts=sent_on(&f,start,session,"Page.addScriptToEvaluateOnNewDocument").await;
        let hook=scripts.iter().find(|(_,p)| p["runImmediately"]==true).unwrap_or_else(|| panic!("{session}: no hook: {scripts:?}"));
        let source=hook.1["source"].as_str().unwrap();
        assert!(source.contains(&format!("let muted={muted},")),"{session}: the hook was built from a stale mute state");
        let registered=scripts.iter().find(|(_,p)| p["source"]==mute_script(muted,&bind)).unwrap_or_else(|| panic!("{session}: {scripts:?}"));
        assert!(registered.0<hook.0,"{session}: the mute was issued first");
        // The mute's registration on this session stays recorded (a later mute removes it), the setup does not drop it.
        let t=f.cr.tab_of(&id,"app").unwrap();
        assert_eq!(t.media_scripts.get(session).map(|(s,_)| *s),Some(seq as u64+1),"{session}: {:?}",t.media_scripts);
        assert_eq!((t.muted,t.mute_seq),(muted,seq as u64+1));
    }
    // A later mute replaces (and removes) the child's earlier registration instead of leaking it.
    let start=f.commands.lock().unwrap().len();
    let before=f.cr.tab_of(&id,"app").unwrap().media_scripts.get("child").cloned().unwrap();
    f.cr.set_muted(&id,"app",None,true,None).await.unwrap();
    let removed:Vec<Value>=sent_on(&f,start,"child","Page.removeScriptToEvaluateOnNewDocument").await.into_iter().map(|(_,p)| p["identifier"].clone()).collect();
    assert_eq!(removed,vec![json!(before.1)]);
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn media_setup_reconciles_the_running_document_with_a_set_muted_issued_after_its_hook() {
    // The setup issues its hook first; a mute queued behind it lands after the hook in new documents, and the running
    // document (whose context the mute may not have known) is set to the latest state once the hook is installed, for
    // the page's session and a child frame's alike.
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let tab=f.cr.tab_of(&id,"app").unwrap();
    let bind=format!("{}_media",tab.auto.bind);
    tab.auto.add_child("child","child-frame",None);
    for (session,muted) in [("session",true),("child",false)] {
        let start=f.commands.lock().unwrap().len();
        let guard=tab.stream_lock.lock().await;
        let mut setup=Box::pin(f.cr.media_setup(&f.browser,session));
        pending(setup.as_mut()).await;
        let mut mute=Box::pin(f.cr.set_muted(&id,"app",None,muted,None));
        pending(mute.as_mut()).await;
        drop(guard);
        let ((),r)=tokio::time::timeout(Duration::from_secs(5),futures_util::future::join(setup,mute)).await.unwrap();
        r.unwrap();
        let scripts=sent_on(&f,start,session,"Page.addScriptToEvaluateOnNewDocument").await;
        let hook=scripts.iter().find(|(_,p)| p["runImmediately"]==true).unwrap();
        assert!(hook.1["source"].as_str().unwrap().contains(&format!("let muted={},",!muted)),"built before the mute");
        assert!(hook.1["source"].as_str().unwrap().starts_with("(()=>{\n if(window.__miniAudio)return;"),"the hook itself, not a mute script");
        let registered=scripts.iter().find(|(_,p)| p["source"]==mute_script(muted,&bind)).unwrap();
        assert!(hook.0<registered.0,"new documents run the mute after the hook");
        let evals=sent_on(&f,start,session,"Runtime.evaluate").await;
        let fixed=evals.iter().find(|(_,p)| p["expression"]==mute_script(muted,&bind) && p.get("contextId").is_none())
            .unwrap_or_else(|| panic!("{session}: the running document was not reconciled: {evals:?}"));
        assert!(fixed.0>hook.0);
    }
    // Without a mute in between, the setup sends no reconciling command.
    let start=f.commands.lock().unwrap().len();
    f.cr.media_setup(&f.browser,"child").await;
    assert!(sent_on(&f,start,"child","Runtime.evaluate").await.is_empty());
    f.lifecycle("close",&id,None).await.unwrap();
}

fn context_created(session: &str, ctx: i64, frame: &str, name: &str) -> CdpEvent {
    CdpEvent{received_at:Instant::now(),method:"Runtime.executionContextCreated".into(),session_id:Some(session.into()),
        params:json!({"context":{"id":ctx,"origin":"http://127.0.0.1","name":name,"auxData":{"frameId":frame,"isDefault":true}}}),raw_frame:None}
}

/// The `Runtime.evaluate`s on `session` for context `ctx` since `start`, once the spawned reconciliation has run (it is
/// polled by yielding, not by sleeping; the bound only turns a missing command into a failure).
async fn evals_in(f: &Fixture, start: usize, session: &str, ctx: i64, want: usize) -> Vec<String> {
    let collect=|| async {
        sent_on(f,start,session,"Runtime.evaluate").await.into_iter().filter(|(_,p)| p["contextId"]==ctx)
            .map(|(_,p)| p["expression"].as_str().unwrap_or("").to_owned()).collect::<Vec<_>>()
    };
    let _=tokio::time::timeout(Duration::from_secs(5),async {
        loop { if collect().await.len()>=want { break; } tokio::task::yield_now().await; }
    }).await;
    collect().await
}

#[tokio::test]
async fn a_page_context_reported_after_a_mute_is_set_to_the_latest_mute_state() {
    // Regression: a same-process iframe whose context the page had not reported when `setMuted` ran kept the hook's
    // baked-in `false` (the setup's reconciliation reached only the default, main-frame context), so it stayed audible.
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let session=f.cr.tab_of(&id,"app").unwrap().session;
    let bind=format!("{}_media",f.cr.tab_of(&id,"app").unwrap().auto.bind);
    // Before any mute, the hook's state is current: a new context gets no command.
    let start=f.commands.lock().unwrap().len();
    assert!(f.cr.auto_event("test-engine",Store::Personal,&context_created(&session,5,"frame-a","")));
    assert!(evals_in(&f,start,&session,5,1).await.is_empty());
    f.cr.set_muted(&id,"app",None,true,None).await.unwrap();
    // A context reported after the mute (the iframe's) gets it; an isolated world does not.
    let start=f.commands.lock().unwrap().len();
    f.cr.auto_event("test-engine",Store::Personal,&context_created(&session,7,"iframe",""));
    f.cr.auto_event("test-engine",Store::Personal,&context_created(&session,8,"iframe",crate::engines::autoplan::WORLD_NAME));
    assert_eq!(evals_in(&f,start,&session,7,1).await,vec![mute_script(true,&bind)]);
    assert!(evals_in(&f,start,&session,8,1).await.is_empty());
    // A context reported while a `setMuted` holds or waits for the lock is set to the state that mute left, after it.
    let tab=f.cr.tab_of(&id,"app").unwrap();
    let start=f.commands.lock().unwrap().len();
    let guard=tab.stream_lock.lock().await;
    let mut unmute=Box::pin(f.cr.set_muted(&id,"app",None,false,None));
    pending(unmute.as_mut()).await;
    f.cr.auto_event("test-engine",Store::Personal,&context_created(&session,9,"iframe-2",""));
    drop(guard);
    tokio::time::timeout(Duration::from_secs(5),unmute).await.unwrap().unwrap();
    let evals=evals_in(&f,start,&session,9,2).await;
    assert_eq!(evals.last().map(String::as_str),Some(mute_script(false,&bind).as_str()),"{evals:?}");
    assert!(evals.iter().all(|e| *e==mute_script(false,&bind)),"{evals:?}");
    f.lifecycle("close",&id,None).await.unwrap();
}

fn frame_navigated(session: &str, frame: &str) -> CdpEvent {
    CdpEvent{received_at:Instant::now(),method:"Page.frameNavigated".into(),session_id:Some(session.into()),
        params:json!({"frame":{"id":frame,"url":"http://127.0.0.1/next","securityOrigin":"http://127.0.0.1"},"type":"Navigation"}),raw_frame:None}
}

/// The `Runtime.evaluate`s of the mute script sent since `start`, as (session, contextId).
async fn mute_evals(f: &Fixture, start: usize, session: &str, bind: &str, muted: bool) -> Vec<Value> {
    sent_on(f,start,session,"Runtime.evaluate").await.into_iter()
        .filter(|(_,p)| p["expression"]==mute_script(muted,bind)).map(|(_,p)| p["contextId"].clone()).collect()
}

#[tokio::test]
async fn a_context_reported_before_its_frame_navigated_is_still_muted() {
    // Regression (review P1): Chromium reports a new document's context before the `Page.frameNavigated` that commits
    // it. Forgetting the frame's contexts on that navigation dropped the live one, and a later mute missed it.
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let tab=f.cr.tab_of(&id,"app").unwrap();
    let (session,bind)=(tab.session.clone(),format!("{}_media",tab.auto.bind));
    for ev in [context_created(&session,3,"main",""),context_created(&session,4,"main",""),frame_navigated(&session,"main")] {
        f.cr.auto_event("test-engine",Store::Personal,&ev);
    }
    // The old document's context (3) is superseded; the new one (4) survives its own navigation.
    assert_eq!(tab.auto.page_contexts(),vec![(session.clone(),4)]);
    let start=f.commands.lock().unwrap().len();
    let r=f.cr.set_muted(&id,"app",None,true,None).await.unwrap();
    assert_eq!((r["ok"].clone(),r["state"].clone(),r["documents"].clone()),(json!(true),json!("confirmed"),json!(1)),"{r}");
    // (The context's own reconciliation, spawned when it was reported, may also reach it; never the superseded one.)
    let evals=mute_evals(&f,start,&session,&bind,true).await;
    assert!(evals.contains(&json!(4)) && evals.iter().all(|c| *c==json!(4)),"{evals:?}");
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn set_muted_confirms_only_what_the_documents_applied() {
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let tab=f.cr.tab_of(&id,"app").unwrap();
    let session=tab.session.clone();
    f.cr.auto_event("test-engine",Store::Personal,&context_created(&session,4,"main",""));
    // No context known on a session: its default context is asked, and must answer too.
    tab.auto.add_child("child","child-frame",None);
    let r=f.cr.set_muted(&id,"app",None,true,None).await.unwrap();
    assert_eq!((r["state"].clone(),r["documents"].clone()),(json!("confirmed"),json!(2)),"{r}");
    // A document that answers without applying it (no `true`) is not a success.
    *f.eval_value.lock().unwrap()=json!(false);
    let e=f.cr.set_muted(&id,"app",None,false,None).await.unwrap_err();
    assert!(e.message.contains("did not apply"),"{e:?}");
    *f.eval_value.lock().unwrap()=json!(true);
    // A refused evaluation is an error, not a success.
    f.failing.lock().unwrap().push("Runtime.evaluate");
    let e=f.cr.set_muted(&id,"app",None,true,None).await.unwrap_err();
    assert_eq!(e.code,ErrorCode::UpstreamError);
    assert!(e.message.contains("did not answer"),"{e:?}");
    f.failing.lock().unwrap().clear();
    // A refused registration (new documents would not be muted) is an error too.
    f.failing.lock().unwrap().push("Page.addScriptToEvaluateOnNewDocument");
    let e=f.cr.set_muted(&id,"app",None,true,None).await.unwrap_err();
    assert!(e.message.contains("new documents"),"{e:?}");
    f.failing.lock().unwrap().clear();
    // A context that is gone (it navigated away) is forgotten, but its frame is still there: with no successor
    // document reported that applied it, the mute is not confirmed.
    f.gone.lock().unwrap().push("Runtime.evaluate");
    let e=tokio::time::timeout(Duration::from_secs(5),f.cr.set_muted(&id,"app",None,true,None)).await.unwrap().unwrap_err();
    assert!(e.message.contains("not confirmed"),"{e:?}");
    assert!(tab.auto.ctx(&session,4).is_none());
    f.gone.lock().unwrap().clear();
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn a_withheld_answer_makes_the_mute_pending_and_its_outcome_follows_as_an_event() {
    let f=Fixture::new().await;
    let mut events=f.host.state.events.subscribe();
    let (id,_)=f.create("about:blank").await;
    let tab=f.cr.tab_of(&id,"app").unwrap();
    f.cr.auto_event("test-engine",Store::Personal,&context_created(&tab.session,4,"main",""));
    // A busy renderer: the answer is late, past the wait.
    f.held.lock().unwrap().push("Runtime.evaluate");
    let r=tokio::time::timeout(Duration::from_secs(10),f.cr.set_muted(&id,"app",None,true,None)).await.unwrap().unwrap();
    assert_eq!((r["ok"].clone(),r["muted"].clone(),r["state"].clone(),r["pending"].clone()),(json!(false),json!(true),json!("pending"),json!(1)),"{r}");
    assert!(!std::iter::from_fn(|| events.try_recv().ok()).any(|e| e.payload["event"]=="audible"),"no audible event before the documents answer");
    f.release("Runtime.evaluate");
    let state=tokio::time::timeout(Duration::from_secs(5),async {
        loop { let e=events.recv().await.unwrap(); if e.payload["event"]=="muteState" { break e; } }
    }).await.expect("the late outcome was not reported");
    assert_eq!((state.payload["id"].clone(),state.payload["muted"].clone(),state.payload["state"].clone()),(json!(id),json!(true),json!("confirmed")));
    // A dialog withholds every answer: the mute says `pending` at once, without waiting the full period.
    f.held.lock().unwrap().push("Runtime.evaluate");
    tab.auto.add_prompt(crate::engines::autostate::PromptKind::Dialog,&tab.session,json!({}));
    let started=Instant::now();
    let r=f.cr.set_muted(&id,"app",None,false,None).await.unwrap();
    assert_eq!(r["state"],"pending","{r}");
    assert!(started.elapsed()<Duration::from_millis(1000),"waited on a dialog: {:?}",started.elapsed());
    // A dialog that opens while the mute waits ends the wait too.
    tab.auto.take_all();
    let mut mute=Box::pin(f.cr.set_muted(&id,"app",None,true,None));
    tokio::time::timeout(Duration::from_millis(300),mute.as_mut()).await.expect_err("answered although withheld");
    tab.auto.add_prompt(crate::engines::autostate::PromptKind::Dialog,&tab.session,json!({}));
    tab.auto.signal.notify_waiters();
    let r=tokio::time::timeout(Duration::from_millis(500),mute).await.expect("kept waiting after the dialog opened").unwrap();
    assert_eq!(r["state"],"pending");
    tab.auto.take_all();
    f.release("Runtime.evaluate");
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn a_failed_media_hook_registration_is_recorded_retried_and_repaired_by_set_muted() {
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let tab=f.cr.tab_of(&id,"app").unwrap();
    tab.auto.add_child("child","child-frame",None);
    // Refused on every attempt: recorded as failed, after retrying.
    f.failing.lock().unwrap().push("Page.addScriptToEvaluateOnNewDocument");
    let start=f.commands.lock().unwrap().len();
    tokio::time::timeout(Duration::from_secs(5),f.cr.media_setup(&f.browser,"child")).await.unwrap();
    let attempts=sent_on(&f,start,"child","Page.addScriptToEvaluateOnNewDocument").await.len();
    assert_eq!(attempts,3,"retried");
    assert!(matches!(f.cr.tab_of(&id,"app").unwrap().media_hooks.get("child"),Some(MediaHook::Failed(e)) if e.contains("Target closed")));
    // A mute while the registration is still refused is not a success.
    assert!(f.cr.set_muted(&id,"app",None,true,None).await.is_err());
    // Once the session accepts it, the mute re-adds the binding and its registration (which carries the hook).
    f.failing.lock().unwrap().clear();
    let start=f.commands.lock().unwrap().len();
    let r=f.cr.set_muted(&id,"app",None,true,None).await.unwrap();
    assert_eq!(r["state"],"confirmed","{r}");
    assert_eq!(sent_on(&f,start,"child","Runtime.addBinding").await.len(),1);
    assert!(sent_on(&f,start,"session","Runtime.addBinding").await.is_empty(),"the page's own hook was registered");
    assert_eq!(f.cr.tab_of(&id,"app").unwrap().media_hooks.get("child"),Some(&MediaHook::Ready));
    // Unanswered registrations time out per attempt and are retried; one that finally answers makes the hook ready.
    tab.auto.add_child("child-2","child-frame-2",None);
    f.held.lock().unwrap().push("Page.addScriptToEvaluateOnNewDocument");
    let mut setup=Box::pin(f.cr.media_setup(&f.browser,"child-2"));
    tokio::time::timeout(Duration::from_millis(450),setup.as_mut()).await.expect_err("still retrying");
    assert!(matches!(f.cr.tab_of(&id,"app").unwrap().media_hooks.get("child-2"),Some(MediaHook::Failed(e)) if e.contains("too long")));
    f.release("Page.addScriptToEvaluateOnNewDocument");
    tokio::time::timeout(Duration::from_secs(5),setup).await.unwrap();
    assert_eq!(f.cr.tab_of(&id,"app").unwrap().media_hooks.get("child-2"),Some(&MediaHook::Ready));
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn a_new_context_on_a_session_without_a_hook_gets_the_hook_before_any_mute() {
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let tab=f.cr.tab_of(&id,"app").unwrap();
    let bind=format!("{}_media",tab.auto.bind);
    tab.auto.add_child("child","child-frame",None);
    f.failing.lock().unwrap().push("Page.addScriptToEvaluateOnNewDocument");
    f.cr.media_setup(&f.browser,"child").await;
    f.failing.lock().unwrap().clear();
    let start=f.commands.lock().unwrap().len();
    f.cr.auto_event("test-engine",Store::Personal,&context_created("child",11,"child-frame",""));
    assert_eq!(evals_in(&f,start,"child",11,1).await,vec![mute_script(false,&bind)]);
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn set_muted_echoes_the_request_id_in_its_answer_and_its_event() {
    // Two requests for the same state are told apart by their id, not by their `muted` value.
    let f=Fixture::new().await;
    let mut events=f.host.state.events.subscribe();
    let (id,_)=f.create("about:blank").await;
    let tab=f.cr.tab_of(&id,"app").unwrap();
    f.cr.auto_event("test-engine",Store::Personal,&context_created(&tab.session,4,"main",""));
    let r=f.cr.set_muted(&id,"app",None,true,Some("req-1")).await.unwrap();
    assert_eq!((r["state"].clone(),r["requestId"].clone()),(json!("confirmed"),json!("req-1")),"{r}");
    let r=f.cr.set_muted(&id,"app",None,true,None).await.unwrap();
    assert!(r.get("requestId").is_none(),"{r}");
    f.held.lock().unwrap().push("Runtime.evaluate");
    let r=tokio::time::timeout(Duration::from_secs(10),f.cr.set_muted(&id,"app",None,true,Some("req-2"))).await.unwrap().unwrap();
    assert_eq!((r["state"].clone(),r["requestId"].clone()),(json!("pending"),json!("req-2")),"{r}");
    f.release("Runtime.evaluate");
    let state=tokio::time::timeout(Duration::from_secs(5),async {
        loop { let e=events.recv().await.unwrap(); if e.payload["event"]=="muteState" { break e; } }
    }).await.expect("the late outcome was not reported");
    assert_eq!((state.payload["state"].clone(),state.payload["requestId"].clone()),(json!("confirmed"),json!("req-2")));
    for bad in ["", &"x".repeat(129), "a\nb"] {
        assert_eq!(f.cr.set_muted(&id,"app",None,true,Some(bad)).await.unwrap_err().code,ErrorCode::InvalidInput,"{bad:?}");
    }
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn an_accepted_registration_with_a_refused_binding_is_not_a_ready_hook() {
    // Regression (review P1): the registration's answer marked the hook ready although its binding was refused, so the
    // next mute skipped the binding and the session's documents could never report audio.
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let tab=f.cr.tab_of(&id,"app").unwrap();
    tab.auto.add_child("child","child-frame",None);
    f.failing.lock().unwrap().push("Runtime.addBinding");
    f.cr.media_setup(&f.browser,"child").await;
    assert!(matches!(f.cr.tab_of(&id,"app").unwrap().media_hooks.get("child"),Some(MediaHook::Failed(_))));
    let e=f.cr.set_muted(&id,"app",None,true,None).await.unwrap_err();
    assert!(e.message.contains("binding was refused"),"{e:?}");
    assert!(matches!(f.cr.tab_of(&id,"app").unwrap().media_hooks.get("child"),Some(MediaHook::Failed(m)) if m.contains("binding")),"the registration alone made it ready");
    // Once the binding is accepted, the next mute re-adds it and the hook is ready.
    f.failing.lock().unwrap().clear();
    let start=f.commands.lock().unwrap().len();
    assert_eq!(f.cr.set_muted(&id,"app",None,true,None).await.unwrap()["state"],"confirmed");
    assert_eq!(sent_on(&f,start,"child","Runtime.addBinding").await.len(),1);
    assert_eq!(f.cr.tab_of(&id,"app").unwrap().media_hooks.get("child"),Some(&MediaHook::Ready));
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn set_muted_waits_for_a_listed_frame_whose_context_is_reported_late_and_confirms_its_answer() {
    // Regression (review P1): a same-process iframe that existed but whose context was not reported yet was not counted,
    // so the mute was confirmed before that frame's document applied it.
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let tab=f.cr.tab_of(&id,"app").unwrap();
    let (session,bind)=(tab.session.clone(),format!("{}_media",tab.auto.bind));
    f.cr.auto_event("test-engine",Store::Personal,&context_created(&session,4,"main",""));
    f.trees.lock().unwrap().insert(session.clone(),json!({"frameTree":{"frame":{"id":"main"},"childFrames":[{"frame":{"id":"late"}}]}}));
    let start=f.commands.lock().unwrap().len();
    let mut mute=Box::pin(f.cr.set_muted(&id,"app",None,true,Some("r")));
    tokio::time::timeout(Duration::from_millis(150),mute.as_mut()).await.expect_err("confirmed before the iframe's document was reached");
    f.cr.auto_event("test-engine",Store::Personal,&context_created(&session,12,"late",""));
    let r=tokio::time::timeout(Duration::from_secs(5),mute).await.unwrap().unwrap();
    assert_eq!((r["state"].clone(),r["documents"].clone()),(json!("confirmed"),json!(2)),"{r}");
    let awaited=sent_on(&f,start,&session,"Runtime.evaluate").await.into_iter()
        .any(|(_,p)| p["contextId"]==12 && p["returnByValue"]==true && p["expression"]==mute_script(true,&bind));
    assert!(awaited,"the late frame was not evaluated with an awaited answer");
    // A frame that refuses the state fails the mute.
    f.trees.lock().unwrap().insert(session.clone(),json!({"frameTree":{"frame":{"id":"main"},"childFrames":[{"frame":{"id":"later"}}]}}));
    let mut mute=Box::pin(f.cr.set_muted(&id,"app",None,false,None));
    tokio::time::timeout(Duration::from_millis(100),mute.as_mut()).await.expect_err("confirmed early");
    *f.eval_value.lock().unwrap()=json!(false);
    f.cr.auto_event("test-engine",Store::Personal,&context_created(&session,13,"later",""));
    let e=tokio::time::timeout(Duration::from_secs(5),mute).await.unwrap().unwrap_err();
    assert!(e.message.contains("did not apply"),"{e:?}");
    *f.eval_value.lock().unwrap()=json!(true);
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn a_listed_frame_never_reported_fails_the_mute_unless_it_went_away() {
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let tab=f.cr.tab_of(&id,"app").unwrap();
    let session=tab.session.clone();
    f.cr.auto_event("test-engine",Store::Personal,&context_created(&session,4,"main",""));
    let with_ghost=json!({"frameTree":{"frame":{"id":"main"},"childFrames":[{"frame":{"id":"ghost"}}]}});
    f.trees.lock().unwrap().insert(session.clone(),with_ghost.clone());
    let e=tokio::time::timeout(Duration::from_secs(5),f.cr.set_muted(&id,"app",None,true,None)).await.unwrap().unwrap_err();
    assert!(e.message.contains("not confirmed"),"{e:?}");
    // The frame detached while the mute looked for it: nothing left to mute there.
    let trees=f.trees.clone();
    let mut mute=Box::pin(f.cr.set_muted(&id,"app",None,true,None));
    tokio::time::timeout(Duration::from_millis(100),mute.as_mut()).await.expect_err("confirmed early");
    trees.lock().unwrap().remove(&session);
    let r=tokio::time::timeout(Duration::from_secs(5),mute).await.unwrap().unwrap();
    assert_eq!(r["state"],"confirmed","{r}");
    // A later mute supersedes one still looking: the earlier one says so instead of confirming or failing.
    trees.lock().unwrap().insert(session.clone(),with_ghost);
    let mut first=Box::pin(f.cr.set_muted(&id,"app",None,true,Some("first")));
    tokio::time::timeout(Duration::from_millis(100),first.as_mut()).await.expect_err("confirmed early");
    let mut second=Box::pin(f.cr.set_muted(&id,"app",None,false,Some("second")));
    let (r,_)=tokio::time::timeout(Duration::from_secs(5),futures_util::future::join(first,second.as_mut())).await.unwrap();
    let r=r.unwrap();
    assert_eq!((r["state"].clone(),r["requestId"].clone()),(json!("superseded"),json!("first")),"{r}");
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn a_document_replaced_under_the_mute_is_confirmed_only_by_its_successor() {
    // Regression (review P1): an `Execution context was destroyed` answer counted the frame as reached, although the
    // document that replaced it may have committed before the registration took effect and still play unmuted.
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let tab=f.cr.tab_of(&id,"app").unwrap();
    let (session,bind)=(tab.session.clone(),format!("{}_media",tab.auto.bind));
    f.cr.auto_event("test-engine",Store::Personal,&context_created(&session,4,"main",""));
    // The known document (4) navigated away; the main frame has no current document to ask yet.
    f.gone_ctx.lock().unwrap().extend([json!(4),Value::Null]);
    let start=f.commands.lock().unwrap().len();
    let mut mute=Box::pin(f.cr.set_muted(&id,"app",None,true,Some("swap")));
    tokio::time::timeout(Duration::from_millis(150),mute.as_mut()).await.expect_err("confirmed although the frame's current document never applied it");
    assert!(tab.auto.ctx(&session,4).is_none(),"the replaced context is forgotten");
    // Its successor is reported: the mute evaluates it with an awaited answer and confirms on that.
    f.cr.auto_event("test-engine",Store::Personal,&context_created(&session,9,"main",""));
    let r=tokio::time::timeout(Duration::from_secs(5),mute).await.unwrap().unwrap();
    assert_eq!((r["state"].clone(),r["documents"].clone(),r["requestId"].clone()),(json!("confirmed"),json!(1),json!("swap")),"{r}");
    let awaited=sent_on(&f,start,&session,"Runtime.evaluate").await.into_iter()
        .any(|(_,p)| p["contextId"]==9 && p["returnByValue"]==true && p["expression"]==mute_script(true,&bind));
    assert!(awaited,"the successor was not evaluated with an awaited answer");
    // A successor that is itself replaced before it answers is not a confirmation either; with none after it, the
    // mute says it is not confirmed.
    f.gone_ctx.lock().unwrap().push(json!(9));
    let e=tokio::time::timeout(Duration::from_secs(5),f.cr.set_muted(&id,"app",None,false,None)).await.unwrap().unwrap_err();
    assert!(e.message.contains("not confirmed"),"{e:?}");
    f.gone_ctx.lock().unwrap().clear();
    f.lifecycle("close",&id,None).await.unwrap();
}

/// `input`/`edit` through the router as `actor`, naming `instance` the way the host API does for a view-scoped token.
async fn page_act(f: &Fixture, actor: Actor, op: &str, id: &str, instance: Option<&str>) -> MiniResult<Value> {
    let mut args = match op {
        "input" => json!({"id":id,"action":"click","point":{"x":5,"y":6}}),
        _ => json!({"id":id,"command":"selectAll"}),
    };
    if let Some(instance)=instance {args["viewInstance"]=json!(instance);}
    route(f, actor, op, args).await
}

/// One op through the router as `actor`, with `args` as given.
async fn route(f: &Fixture, actor: Actor, op: &str, args: Value) -> MiniResult<Value> {
    let call=CapCall{actor,app_id:Some("app".into()),context:Context::default(),op:op.into(),args,constraints:json!({}),env:f.host.env()};
    match super::super::WebviewRouter(f.host.engines.clone()).call(call).await? {
        CapOutput::Json(v)=>Ok(v), _=>panic!("expected JSON"),
    }
}

/// A view on pane-1 whose main frame already has the page agent's world and knows the ref `abcde-1`; the page agent
/// answers every call with an element rectangle.
async fn agent_page(f: &Fixture) -> String {
    let (id,_)=f.create("about:blank").await;
    let tab=f.cr.tab_of(&id,"app").unwrap();
    let main=tab.main_frame.clone().expect("main frame");
    tab.auto.set_world(&tab.session,&main,7);
    tab.auto.set_route("abcde",&main);
    *f.eval_value.lock().unwrap()=json!({"ok":true,"x":10.0,"y":20.0,"w":30.0,"h":40.0});
    id
}

/// Wait until an agent call to `func` has been sent to the engine.
async fn sent_agent_call(f: &Fixture, func: &str) {
    let needle=format!("__miniAutomation.{func}(");
    tokio::time::timeout(Duration::from_secs(5), async {
        while !f.commands.lock().unwrap().iter().any(|c| c["method"]=="Runtime.evaluate" && c["params"]["expression"].as_str().unwrap_or("").contains(&needle)) {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }).await.unwrap_or_else(|_| panic!("{func} was never sent"));
}

fn mouse_events(f: &Fixture) -> usize {
    f.commands.lock().unwrap().iter().filter(|c| c["method"]=="Input.dispatchMouseEvent").count()
}

#[tokio::test]
async fn an_adoption_waits_for_a_running_ref_scroll_and_then_refuses_the_click() {
    let f=Fixture::new().await;
    let id=agent_page(&f).await;
    f.held.lock().unwrap().push("Runtime.evaluate");
    let mut click=Box::pin(route(&f,Actor::App{app_id:"app".into()},"input",json!({"id":id,"action":"click","ref":"abcde-1","viewInstance":"pane-1"})));
    tokio::select! { r=&mut click => panic!("finished before its answer: {r:?}"), _=sent_agent_call(&f,"scrollIntoView") => {} }
    // The scroll changes the page and is still running: the adoption waits for it to settle (no dialog holds it).
    let mut adopt=Box::pin(f.cr.adopt(&id,"app","pane-2",None));
    tokio::select! { r=&mut adopt => panic!("adopted over a running change: {r:?}"), _=tokio::time::sleep(Duration::from_millis(200)) => {} }
    f.release("Runtime.evaluate");
    // Both run at once, as with real callers: the click's answer settles the change the adoption waits on.
    let (adopted,out)=tokio::time::timeout(Duration::from_secs(5), async { tokio::join!(adopt, click) }).await.expect("adoption or click hung after the scroll settled");
    adopted.unwrap();
    assert_eq!(out.unwrap_err().code,ErrorCode::Forbidden,"the click must be refused after the adoption");
    assert_eq!(mouse_events(&f),0,"no input may reach the adopted page");
}

#[tokio::test]
async fn a_ref_scroll_is_refused_once_an_adoption_has_come_in() {
    let f=Fixture::new().await;
    let id=agent_page(&f).await;
    f.cr.adopt(&id,"app","pane-2",None).await.unwrap();
    let before=f.commands.lock().unwrap().len();
    let out=route(&f,Actor::App{app_id:"app".into()},"input",json!({"id":id,"action":"click","ref":"abcde-1","viewInstance":"pane-1"})).await;
    assert_eq!(out.unwrap_err().code,ErrorCode::Forbidden);
    let sent=f.commands.lock().unwrap()[before..].to_vec();
    assert!(!sent.iter().any(|c| c["params"]["expression"].as_str().unwrap_or("").contains("scrollIntoView")),"the stale view scrolled the page: {sent:?}");
    assert_eq!(mouse_events(&f),0);
}

#[tokio::test]
async fn a_script_input_paused_in_a_dialog_reports_unsettled_and_fences_adoption_until_it_settles() {
    let f=Fixture::new().await;
    let id=agent_page(&f).await;
    let tab=f.cr.tab_of(&id,"app").unwrap();
    f.held.lock().unwrap().push("Runtime.evaluate");
    let mut check=Box::pin(route(&f,Actor::App{app_id:"app".into()},"input",json!({"id":id,"action":"check","ref":"abcde-1","viewInstance":"pane-1"})));
    tokio::select! { r=&mut check => panic!("finished before its answer: {r:?}"), _=sent_agent_call(&f,"scriptInput") => {} }
    // An `onchange` alert: the page will not answer until the dialog closes.
    let prompt=tab.auto.add_prompt(crate::engines::autostate::PromptKind::Dialog,&tab.session,json!({}));
    tab.auto.signal.notify_waiters();
    let out=tokio::time::timeout(Duration::from_secs(5), check).await.expect("the input waited past the dialog");
    let out=out.unwrap();
    assert_eq!(out["trusted"],json!(false));
    // The script is paused inside the alert: the answer must not read as a finished change.
    assert_eq!(out["settled"],json!(false),"{out}");
    assert_eq!(tab.auto.mutations_in_flight(),1,"the paused change stays counted");
    // An adoption now would let the old owner's change resume and mutate the new owner's page: refused, promptly.
    let e=tokio::time::timeout(Duration::from_secs(5), f.cr.adopt(&id,"app","pane-2",None)).await.expect("adoption deadlocked").unwrap_err();
    assert_eq!(e.code,ErrorCode::Conflict);
    assert_eq!(e.detail.as_ref().unwrap()["reason"],json!("change_in_flight"));
    // The dialog is answered and the script finishes: the change settles and the page can be adopted.
    tab.auto.take_any(&prompt).expect("the dialog");
    f.held.lock().unwrap().clear();
    f.release("Runtime.evaluate");
    tokio::time::timeout(Duration::from_secs(5), async { while tab.auto.mutations_in_flight()>0 { tokio::time::sleep(Duration::from_millis(5)).await } }).await.expect("the change settled");
    tokio::time::timeout(Duration::from_secs(5), f.cr.adopt(&id,"app","pane-2",None)).await.expect("adoption blocked").unwrap();
}

#[tokio::test]
async fn a_dialog_opening_while_a_ref_scroll_is_answered_fails_the_click() {
    let f=Fixture::new().await;
    let id=agent_page(&f).await;
    let tab=f.cr.tab_of(&id,"app").unwrap();
    f.held.lock().unwrap().push("Runtime.evaluate");
    let mut click=Box::pin(route(&f,Actor::App{app_id:"app".into()},"input",json!({"id":id,"action":"click","ref":"abcde-1","viewInstance":"pane-1"})));
    tokio::select! { r=&mut click => panic!("finished before its answer: {r:?}"), _=sent_agent_call(&f,"scrollIntoView") => {} }
    tab.auto.add_prompt(crate::engines::autostate::PromptKind::Dialog,&tab.session,json!({}));
    tab.auto.signal.notify_waiters();
    let out=tokio::time::timeout(Duration::from_secs(5), click).await.expect("the click waited past the dialog");
    let (e,want)=(out.unwrap_err(),crate::engines::autoplan::err::dialog_open());
    assert_eq!((e.code,e.message),(want.code,want.message),"the click must fail as blocked by the dialog");
    assert_eq!(mouse_events(&f),0,"the element's place is unknown: nothing may be clicked");
    f.held.lock().unwrap().clear();
    f.release("Runtime.evaluate");
}

#[tokio::test]
async fn paused_input_and_edit_are_refused_after_an_adoption_even_one_back_aba() {
    let f=Fixture::new().await;
    let app=||Actor::App{app_id:"app".into()};
    for op in ["input","edit"] {
        for back in [false,true] {
            let (id,_)=f.create("about:blank").await;
            let tab=f.cr.tab_of(&id,"app").unwrap();
            let guard=tab.stream_lock.lock().await;
            // The adoption (and, for A-B-A, the one back to pane-1) is queued first; the stale view's op arrives while
            // the page is still its own (the ownership snapshot passes) and waits behind them to issue anything.
            let adoption=f.cr.adopt(&id,"app","pane-2",None);
            tokio::pin!(adoption);
            assert!(poll_fn(|cx| Poll::Ready(adoption.as_mut().poll(cx))).await.is_pending());
            let mut adopt_back=back.then(|| Box::pin(f.cr.adopt(&id,"app","pane-1",None)));
            if let Some(a)=adopt_back.as_mut() {
                assert!(poll_fn(|cx| Poll::Ready(a.as_mut().poll(cx))).await.is_pending());
            }
            let stale=page_act(&f,app(),op,&id,Some("pane-1"));
            tokio::pin!(stale);
            assert!(poll_fn(|cx| Poll::Ready(stale.as_mut().poll(cx))).await.is_pending());
            drop(guard);
            tokio::time::timeout(Duration::from_secs(5),adoption).await.expect("adoption").unwrap();
            if let Some(a)=adopt_back {
                tokio::time::timeout(Duration::from_secs(5),a).await.expect("adoption back").unwrap();
            }
            let before=f.commands.lock().unwrap().len();
            let refused=tokio::time::timeout(Duration::from_secs(5),stale).await.expect("stale op").unwrap_err();
            assert_eq!(refused.code,ErrorCode::Forbidden,"{op} back={back}");
            let sent=f.commands.lock().unwrap()[before..].to_vec();
            assert!(sent.iter().all(|c| { let m=c["method"].as_str().unwrap_or(""); !m.starts_with("Input.") && m != "Runtime.evaluate" }),"{op} back={back}: {sent:?}");
            let owner=if back {"pane-1"} else {"pane-2"};
            let former=if back {"pane-2"} else {"pane-1"};
            // A fresh call from the former view (named or unnamed) is refused up front; the current view acts.
            for instance in [Some(former),None] {
                assert_eq!(page_act(&f,app(),op,&id,instance).await.unwrap_err().code,ErrorCode::Forbidden,"{op} {instance:?}");
            }
            page_act(&f,app(),op,&id,Some(owner)).await.unwrap();
            f.lifecycle("close",&id,Some(owner)).await.unwrap();
        }
    }
}

#[tokio::test]
async fn agents_keep_the_trusted_path_on_an_adopted_page() {
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    f.cr.adopt(&id,"app","pane-2",None).await.unwrap();
    let agent=||Actor::Agent{run_id:"r".into(),app_id:"app".into()};
    for op in ["input","edit"] {
        // An agent acts on whichever view shows the page; the view it names (if any) is ignored.
        page_act(&f,agent(),op,&id,None).await.unwrap();
        page_act(&f,agent(),op,&id,Some("pane-1")).await.unwrap();
    }
}

#[tokio::test]
async fn a_login_prompt_wakes_a_script_input_but_does_not_cut_its_wait_short() {
    let f=Fixture::new().await;
    let id=agent_page(&f).await;
    let tab=f.cr.tab_of(&id,"app").unwrap();
    f.held.lock().unwrap().push("Runtime.evaluate");
    let mut check=Box::pin(route(&f,Actor::App{app_id:"app".into()},"input",json!({"id":id,"action":"check","ref":"abcde-1","viewInstance":"pane-1"})));
    tokio::select! { r=&mut check => panic!("finished before its answer: {r:?}"), _=sent_agent_call(&f,"scriptInput") => {} }
    // An auth challenge wakes every waiter, but it does not pause page scripts: the input keeps waiting.
    tab.auto.add_prompt(crate::engines::autostate::PromptKind::Auth,&tab.session,json!({}));
    tab.auto.signal.notify_waiters();
    tokio::select! { r=&mut check => panic!("a login prompt ended the wait: {r:?}"), _=tokio::time::sleep(Duration::from_millis(200)) => {} }
    f.release("Runtime.evaluate");
    let out=tokio::time::timeout(Duration::from_secs(5), check).await.expect("the input hung").unwrap();
    assert_eq!(out,json!({"trusted":false}),"settled, and not reported as cut short");
    assert_eq!(tab.auto.mutations_in_flight(),0);
}

#[tokio::test]
async fn a_dropped_or_timed_out_waiter_leaves_no_pending_command() {
    let f=Fixture::new().await;
    let cdp=&f.browser.cdp;
    let base=cdp.pending_len();
    f.held.lock().unwrap().push("Test.stall");
    // A waiter cancelled mid-wait (its future dropped) forgets its pending entry.
    let wait=Box::pin(cdp.send("Test.stall", json!({}), None));
    assert!(tokio::time::timeout(Duration::from_millis(100), wait).await.is_err(),"the fixture withholds the answer");
    assert_eq!(cdp.pending_len(),base,"the cancelled send left a sender behind");
    // So does a timed-out one, and an issued command dropped before it was awaited.
    assert_eq!(cdp.send_timeout("Test.stall", json!({}), None, Duration::from_millis(50)).await.unwrap_err().code,ErrorCode::Timeout);
    drop(cdp.issue("Test.stall", json!({}), None).unwrap());
    assert_eq!(cdp.pending_len(),base,"a timed-out or dropped command left a sender behind");
    // A detached command is kept until its answer, then forgotten too.
    let detached=cdp.issue("Test.stall", json!({}), None).unwrap().detach();
    assert_eq!(cdp.pending_len(),base+1);
    f.release("Test.stall");
    tokio::time::timeout(Duration::from_secs(5), detached.wait()).await.expect("answer").unwrap();
    assert_eq!(cdp.pending_len(),base,"the answered command left a sender behind");
}

#[tokio::test]
async fn an_adoption_stalled_on_the_engine_does_not_hold_the_page_lock() {
    let f=Fixture::new().await;
    let id=agent_page(&f).await;
    // The engine withholds the history reply the adoption waits for.
    f.held.lock().unwrap().push("Page.getNavigationHistory");
    let mut adopt=Box::pin(f.cr.adopt(&id,"app","pane-2",None));
    tokio::select! { r=&mut adopt => panic!("finished before the engine answered: {r:?}"), _=tokio::time::sleep(Duration::from_millis(200)) => {} }
    // The rebinding is committed and its commands issued in order: the new owner's lifecycle calls run meanwhile,
    // and the old owner is already refused.
    tokio::time::timeout(Duration::from_secs(5), f.lifecycle("hide",&id,Some("pane-2"))).await.expect("the page lock is held across the engine's reply").unwrap();
    assert_eq!(f.lifecycle("hide",&id,Some("pane-1")).await.unwrap_err().code,ErrorCode::Forbidden);
    f.release("Page.getNavigationHistory");
    let out=tokio::time::timeout(Duration::from_secs(5), adopt).await.expect("adoption hung").unwrap();
    assert_eq!(out["adopted"],json!(true));
}

/// A `Page.screencastFrame` of the page's session: `data` stands for the picture, `css` for the page size Chrome says it has.
fn screencast_frame_event(data: &str, css: (u32, u32)) -> CdpEvent {
    CdpEvent{received_at:Instant::now(),method:"Page.screencastFrame".into(),session_id:Some("session".into()),
        params:json!({"data":data,"sessionId":1,"metadata":{"deviceWidth":css.0,"deviceHeight":css.1,"offsetTop":0,"pageScaleFactor":1}}),raw_frame:None}
}

/// A page that streams at 400x300 and is at rest: its PNG was sent after a JPEG of `last`.
async fn resting_page(f: &Fixture, last: &str) -> String {
    let (id,_)=f.create("about:blank").await;
    f.cr.update(&id,|t| {
        t.visible=true; t.loading=false; t.restarting=false; t.streaming=Some(StreamSpec{width:400,height:300,quality:t.quality});
        t.stream_started_at=Instant::now()-Duration::from_secs(10);
        t.last_frame=Some(frame_fingerprint(&json!({"data":last}))); t.rested=true;
        t.frame_size=Some((400.0,300.0));
    });
    id
}

/// The frames sent to apps, as the event socket sends them.
fn frames_emitted(frames: &mut tokio::sync::broadcast::Receiver<Arc<crate::state::Frame>>) -> Vec<Value> {
    let mut out=Vec::new();
    while let Ok(frame)=frames.try_recv() { out.push(serde_json::from_str(frame.text().unwrap().as_str()).unwrap()); }
    out
}

/// Frames of the page's session, as Chrome streams them.
fn frame(f: &Fixture, data: &str, css: (u32, u32)) {
    f.cr.on_event("test-engine",Store::Personal,screencast_frame_event(data,css));
}

/// Keep the next resting capture (a delayed task a delivered frame schedules) out of a test that drives the frames by hand.
fn no_capture_follows(f: &Fixture, id: &str) {
    f.cr.update(id,|t| { if let Some(job)=t.resting.take() { job.abort(); } });
}

/// Open a capture window on a page at rest, as `resting_frame` does just before `Page.captureScreenshot`.
fn open_window(f: &Fixture, id: &str) -> u64 {
    let generation=f.cr.tab_of(id,"app").unwrap().generation;
    f.cr.update(id,|t| t.shot=Some(Shot::new(generation,t.last_frame)));
    generation
}

#[tokio::test]
async fn a_frame_trailing_a_resting_capture_by_any_time_is_not_a_change_of_the_page() {
    // Chrome's own frames of a capture (the page again, and a resized transient) can arrive after the capture window closed
    // when the machine is slow: they must not overdraw the PNG and start the next capture (a PNG/JPEG alternation forever),
    // however often the capture is repeated and whichever of them comes first.
    let f=Fixture::new().await;
    let mut events=f.host.state.frames.subscribe();
    let id=resting_page(&f,"page").await;
    let seq=f.cr.tab_of(&id,"app").unwrap().seq;
    for _ in 0..3 {
        // The transient of a capture, the first time anything of it shows, long after the window closed...
        frame(&f,"transient",(200,150));
        // ...and the page again, as the app last saw it.
        frame(&f,"page",(400,300));
        frame(&f,"transient",(200,150));
        assert!(frames_emitted(&mut events).is_empty(), "Chrome's own frames of a capture are not news");
        let t=f.cr.tab_of(&id,"app").unwrap();
        assert!(t.rested && t.seq==seq, "the page stays at rest");
    }
    // A real change of the page is delivered, and the page is no longer at rest.
    frame(&f,"page, changed",(400,300));
    let sent=frames_emitted(&mut events);
    assert_eq!(sent.len(),1, "{sent:?}");
    assert_eq!((sent[0]["mime"].clone(),sent[0]["seq"].clone()),(json!("image/jpeg"),json!(seq+1)));
    assert!(!f.cr.tab_of(&id,"app").unwrap().rested);
}

#[tokio::test]
async fn a_change_during_a_capture_is_delivered_and_so_is_the_return_to_the_old_picture() {
    // X -> Y while the capture is open, then Y -> X later: neither is Chrome's echo, though X was seen during the capture and
    // X is what the app had before. Nothing about earlier pictures may hide a change of the page.
    let f=Fixture::new().await;
    let mut events=f.host.state.frames.subscribe();
    let id=resting_page(&f,"X").await;
    let seq=f.cr.tab_of(&id,"app").unwrap().seq;
    let generation=open_window(&f,&id);
    frame(&f,"transient",(200,150));
    frame(&f,"X",(400,300));      // the page again, as Chrome echoes it
    frame(&f,"Y",(400,300));      // the page really changed
    assert!(frames_emitted(&mut events).is_empty(), "held until the window closes");
    f.cr.close_shot(&id,generation);
    no_capture_follows(&f,&id);
    let sent=frames_emitted(&mut events);
    assert_eq!(sent.iter().map(|s| (s["data"].clone(),s["seq"].clone())).collect::<Vec<_>>(),vec![(json!("Y"),json!(seq+1))]);
    let t=f.cr.tab_of(&id,"app").unwrap();
    assert!(!t.rested && t.last_frame==Some(frame_fingerprint(&json!({"data":"Y"}))));
    // The page rests again (its PNG of Y), then goes back to X: a change like any other, however many windows ago X was seen.
    f.cr.update(&id,|t| t.rested=true);
    frame(&f,"Y",(400,300));      // Chrome's echo of the second capture
    frame(&f,"transient",(200,150));
    assert!(frames_emitted(&mut events).is_empty());
    frame(&f,"X",(400,300));
    let sent=frames_emitted(&mut events);
    assert_eq!(sent.iter().map(|s| (s["data"].clone(),s["seq"].clone())).collect::<Vec<_>>(),vec![(json!("X"),json!(seq+2))]);
    no_capture_follows(&f,&id);
    // And again, X -> Y -> X after yet another rest: the history grows no suppression.
    f.cr.update(&id,|t| t.rested=true);
    frame(&f,"Y",(400,300));
    frame(&f,"X",(400,300));
    assert_eq!(frames_emitted(&mut events).len(),2);
}

#[tokio::test]
async fn a_change_that_comes_back_within_the_capture_window_needs_no_frame() {
    let f=Fixture::new().await;
    let mut events=f.host.state.frames.subscribe();
    let id=resting_page(&f,"X").await;
    let generation=open_window(&f,&id);
    frame(&f,"Y",(400,300));
    frame(&f,"X",(400,300));
    f.cr.close_shot(&id,generation);
    assert!(frames_emitted(&mut events).is_empty(), "the app already shows X");
    assert!(f.cr.tab_of(&id,"app").unwrap().shot.is_none());
}

#[tokio::test]
async fn a_frame_of_another_size_during_a_resting_capture_is_no_part_of_the_page() {
    let f=Fixture::new().await;
    let mut events=f.host.state.frames.subscribe();
    let id=resting_page(&f,"page").await;
    let generation=open_window(&f,&id);
    // The transient frame of the capture, at the size Chrome gave the page for it: dropped, not even held.
    frame(&f,"transient",(200,150));
    let t=f.cr.tab_of(&id,"app").unwrap();
    assert!(t.shot.as_ref().unwrap().latest.is_none());
    // So a capture window that closes with only the transient does not send it as the page.
    assert!(t.shot.clone().unwrap().finish().is_none());
    // The page's own frame is held (and sent after the capture if it differs from what the app has).
    frame(&f,"page, changed",(400,300));
    assert!(frames_emitted(&mut events).is_empty(), "held until the window closes");
    assert_eq!(f.cr.tab_of(&id,"app").unwrap().shot.unwrap().finish().unwrap()["data"],"page, changed");
    // A frame that does not say its size is taken for the page's.
    f.cr.update(&id,|t| t.shot=Some(Shot::new(generation,t.last_frame)));
    f.cr.on_event("test-engine",Store::Personal,CdpEvent{received_at:Instant::now(),method:"Page.screencastFrame".into(),session_id:Some("session".into()),params:json!({"data":"nosize","sessionId":2,"metadata":{}}),raw_frame:None});
    assert_eq!(f.cr.tab_of(&id,"app").unwrap().shot.unwrap().finish().unwrap()["data"],"nosize");
}

#[tokio::test]
async fn the_size_of_a_transient_is_judged_against_the_pages_own_frames() {
    // Whatever size the page's own frames say they are (the browser's idea of it need not be the emulated one), they are the
    // page's, and only a frame of another size is Chrome's: a page at rest is never frozen by a size mismatch.
    let f=Fixture::new().await;
    let mut events=f.host.state.frames.subscribe();
    let id=resting_page(&f,"page").await;
    f.cr.update(&id,|t| t.frame_size=Some((410.0,310.0)));
    frame(&f,"page, changed",(410,310));
    assert_eq!(frames_emitted(&mut events).len(),1);
    no_capture_follows(&f,&id);
    f.cr.update(&id,|t| t.rested=true);
    frame(&f,"transient",(400,300));
    assert!(frames_emitted(&mut events).is_empty());
}

#[tokio::test]
async fn a_title_the_apps_script_sets_reaches_the_app_though_the_browser_did_not_announce_it() {
    // Headless Chromium does not always report a `document.title` set by a script (`eval`): the host asks for it.
    let f=Fixture::new().await;
    let mut events=f.host.state.events.subscribe();
    let (id,_)=f.create("about:blank").await;
    while events.try_recv().is_ok() {}
    *f.title.lock().unwrap()="Live inspector title".into();
    let call=CapCall{actor:Actor::App{app_id:"app".into()},app_id:Some("app".into()),context:Context::default(),op:"eval".into(),
        args:json!({"id":id,"script":"document.title='Live inspector title';true"}),constraints:json!({}),env:f.host.env()};
    super::super::WebviewRouter(f.host.engines.clone()).call(call).await.unwrap();
    let title=tokio::time::timeout(Duration::from_secs(5),async { loop {
        let ev=events.recv().await.unwrap();
        if ev.payload.get("event")==Some(&json!("title")) { break ev; }
    }}).await.expect("the title reaches the app");
    assert_eq!((title.payload["id"].clone(),title.payload["title"].clone()),(json!(id),json!("Live inspector title")));
    assert_eq!(f.cr.tab_of(&id,"app").unwrap().title,"Live inspector title");
}

#[tokio::test]
async fn title_checks_are_one_task_per_page_that_a_shorter_request_does_not_replace() {
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let job=|f: &Fixture| f.cr.tab_of(&id,"app").unwrap().title_job.map(|(job,due)| (job.id(),due));
    f.cr.script_may_have_retitled(&id);
    let first=job(&f).expect("a script asks for the title for a few seconds");
    // A load asks for less than the running task will: it covers it.
    f.cr.later_title(&id);
    assert_eq!(job(&f).unwrap().0,first.0);
    // Another script asks for a few seconds from now: the one task is replaced by one, not joined by another.
    f.cr.script_may_have_retitled(&id);
    let second=job(&f).unwrap();
    assert!(second.0!=first.0 && second.1>=first.1);
    // A page that goes away ends its task.
    let handle=f.cr.tab_of(&id,"app").unwrap().title_job.unwrap().0;
    f.cr.tabs.lock().unwrap().remove(&id);
    tokio::time::timeout(Duration::from_secs(2),async { while !handle.is_finished() { tokio::time::sleep(Duration::from_millis(20)).await; } }).await.expect("the task ends with the page");
}

/// A `Page.screencastFrame` of `session`, at the 400x300 the test pages stream at.
fn frame_of(f: &Fixture, session: &str, data: &str) {
    let mut ev=screencast_frame_event(data,(400,300));
    ev.session_id=Some(session.into());
    f.cr.on_event("test-engine",Store::Personal,ev);
}

type EventSocket=tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

/// An event socket of `token` (past its hello), served by the host's own handler, and the task serving it.
async fn event_socket(state: &crate::state::S, token: &str) -> (EventSocket, tokio::task::JoinHandle<()>) {
    let listener=tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr=listener.local_addr().unwrap();
    let router=axum::Router::new().route("/events",axum::routing::get(crate::ws::events)).with_state(state.clone());
    let server=tokio::spawn(async move { axum::serve(listener,router).await.unwrap() });
    let (mut ws,_)=tokio_tungstenite::connect_async(format!("ws://{addr}/events?token={token}")).await.unwrap();
    assert!(ws.next().await.unwrap().unwrap().to_text().unwrap().contains("\"hello\""));
    (ws,server)
}

/// Two of the app's pages, each in its own view and each with its ack window full (frame 1 acked to Chrome, frame 2 held
/// back until the app acks): `(page, session, generation)`.
async fn two_stalled_views(f: &Fixture) -> [(String, &'static str, u64); 2] {
    let one=resting_page(f,"page").await;
    let two=resting_page(f,"page").await;
    let pages=[(one,"session","view-1"),(two,"session-2","view-2")];
    for (id,session,view) in &pages {
        f.cr.update(id,|t| { t.session=(*session).into(); t.view_instance=(*view).into(); t.adopted=true; });
    }
    let mut out=Vec::new();
    for (id,session,view) in pages {
        frame_of(f,session,&format!("{view} A"));
        frame_of(f,session,&format!("{view} B"));
        no_capture_follows(f,&id);
        let t=f.cr.tab_of(&id,"app").unwrap();
        assert_eq!((t.seq,t.acked,t.held_ack.len()),(2,0,1),"the window is full and Chrome is held back");
        out.push((id,session,t.generation));
    }
    out.try_into().unwrap()
}

fn chrome_acks(f: &Fixture) -> usize {
    f.commands.lock().unwrap().iter().filter(|c| c["method"]=="Page.screencastFrameAck").count()
}

fn captures(f: &Fixture) -> usize {
    f.commands.lock().unwrap().iter().filter(|c| c["method"]=="Page.captureScreenshot").count()
}

/// Flood the frame ring (32) for `app` with no yield in between, so a socket that has not read yet lags.
fn flood(state: &crate::state::S, app: &str) {
    for n in 0..32 {
        state.emit(Event::new("webview.frame",json!({"id":"flood","seq":n,"generation":1,"mime":"image/jpeg","data":"x"})).for_app(app));
    }
}

#[tokio::test]
async fn a_slow_agent_socket_neither_acks_nor_captures_for_the_apps_real_viewers() {
    // The app's views draw and ack their pages' frames; an agent run of the same app (its own event socket) is slow and
    // falls behind the frame ring. Its lag is no ack of anyone's: the views' windows stay as they are, no capture is
    // forced, and only a view's own ack releases its page.
    let f=Fixture::new().await;
    let state=f.host.state.clone();
    let token=state.mint_token(mini_store::TokenKind::AgentRun,Some("app"),None,json!({"runId":"run-1"}),None).unwrap().0;
    let (mut agent,server)=event_socket(&state,&token).await;
    // Nothing from here on yields until the flood, so the agent's socket reads none of it until the ring has moved on.
    let [(one,_,gen_one),(two,..)]=two_stalled_views(&f).await;

    flood(&state,"app");
    let lagged=tokio::time::timeout(Duration::from_secs(5),agent.next()).await.expect("the agent's socket lags").unwrap().unwrap();
    assert!(lagged.to_text().unwrap().contains("\"events.lagged\""),"{lagged:?}");
    // Whatever the lagging socket does next has had its chance to reach the engine (and a resting capture its 220 ms).
    tokio::time::sleep(Duration::from_millis(600)).await;
    for id in [&one,&two] {
        let t=f.cr.tab_of(id,"app").unwrap();
        assert_eq!((t.acked,t.held_ack.len()),(0,1),"no view's frames are acked for it");
        assert!(t.resting.is_none(),"no resting capture is forced on a view");
    }
    let acks=chrome_acks(&f);
    assert_eq!((acks,captures(&f)),(2,0),"Chrome is told nothing on the views' behalf: only each page's first frame, which had room, is acked");

    // The first view draws its newest frame: its page alone is released.
    f.cr.frame_ack(&one,"app",2,Some(gen_one)).unwrap();
    tokio::time::timeout(Duration::from_secs(5),async { while chrome_acks(&f)<acks+1 { tokio::time::sleep(Duration::from_millis(10)).await; } })
        .await.expect("the view's ack releases its page");
    assert_eq!(f.cr.tab_of(&two,"app").unwrap().held_ack.len(),1,"the other view has not acked yet");
    server.abort();
}

/// The next text message on `ws`, if one comes within `wait`.
async fn next_text(ws: &mut EventSocket, wait: Duration) -> Option<String> {
    tokio::time::timeout(wait,ws.next()).await.ok().flatten().map(|m| m.unwrap().to_text().unwrap().to_owned())
}

#[tokio::test]
async fn a_viewer_that_lost_its_pages_windows_to_lag_is_sent_their_newest_frames_again_and_its_acks_release_them() {
    // The viewer's socket falls more than the frame ring (32) behind: the two frames that filled each page's ack window are
    // gone, Chrome is held back and no resting frame is due, so without help the pages would wait forever. The socket is
    // sent the newest frame of each of the app's pages again (no other app's, nothing older after it), and the viewer's
    // own acks of them release the pages.
    let f=Fixture::new().await;
    let state=f.host.state.clone();
    let foreign=resting_page(&f,"page").await;
    f.cr.update(&foreign,|t| { t.session="foreign".into(); t.app_id="other".into(); });
    let token=state.mint_token(mini_store::TokenKind::App,Some("app"),None,json!({}),None).unwrap().0;
    let (mut viewer,server)=event_socket(&state,&token).await;
    // Nothing from here on yields until the flood, so the viewer's socket reads none of it until the ring has moved on.
    let pages=two_stalled_views(&f).await;
    frame_of(&f,"foreign","other A");
    frame_of(&f,"foreign","other B");
    no_capture_follows(&f,&foreign);
    flood(&state,"app");

    let lagged=next_text(&mut viewer,Duration::from_secs(5)).await.expect("the socket reports the lag");
    assert!(lagged.contains("\"events.lagged\"") && lagged.contains("\"missed\":6"),"{lagged}");
    let mut again=Vec::new();
    for _ in 0..2 {
        let frame: Value=serde_json::from_str(&next_text(&mut viewer,Duration::from_secs(5)).await.expect("a page's newest frame")).unwrap();
        again.push((frame["id"].as_str().unwrap().to_owned(),frame["seq"].as_u64().unwrap(),frame["generation"].as_u64().unwrap(),frame["data"].as_str().unwrap().to_owned()));
    }
    again.sort();
    let mut want: Vec<_>=pages.iter().zip(["view-1 B","view-2 B"]).map(|((id,_,generation),data)| (id.clone(),2,*generation,data.to_owned())).collect();
    want.sort();
    assert_eq!(again,want,"each of the app's pages: its newest frame, in its current stream");
    assert_eq!(next_text(&mut viewer,Duration::from_millis(200)).await,None,"nothing older follows: not the flood, not the other app's");
    assert_eq!(chrome_acks(&f),3,"nothing is acked for the viewer: only each page's first frame, which had room");

    // The viewer draws them and acks, as for any frame.
    for (id,seq,generation,_) in &again {
        f.cr.frame_ack(id,"app",*seq,Some(*generation)).unwrap();
    }
    tokio::time::timeout(Duration::from_secs(5),async { while chrome_acks(&f)<5 { tokio::time::sleep(Duration::from_millis(10)).await; } })
        .await.expect("Chrome is released for both of the app's stalled pages");
    for (id,_,generation) in &pages {
        let t=f.cr.tab_of(id,"app").unwrap();
        assert_eq!((t.acked,t.held_ack.len(),t.generation),(2,0,*generation),"acked up to the newest frame, in the same stream");
    }
    let x=f.cr.tab_of(&foreign,"other").unwrap();
    assert_eq!((x.acked,x.held_ack.len()),(0,1),"another app's page is not the lagging socket's");
    server.abort();
}

#[tokio::test]
async fn a_pages_newest_frame_is_kept_only_for_its_current_stream_and_while_it_is_open() {
    let f=Fixture::new().await;
    let mut rx=f.host.state.frames.subscribe();
    let id=resting_page(&f,"page").await;
    frame(&f,"A",(400,300));
    no_capture_follows(&f,&id);
    let latest=|rx: &mut tokio::sync::broadcast::Receiver<Arc<crate::state::Frame>>| f.cr.latest_frames("app",rx).len();
    assert_eq!((latest(&mut rx),f.cr.latest_frames("other",&mut rx).len()),(1,0),"kept for its own app");
    assert!(rx.try_recv().is_err(),"the receiver is moved past every frame sent so far");
    f.cr.update(&id,|t| t.new_stream());
    assert_eq!(latest(&mut rx),0,"a new stream keeps nothing of the old one's");
    frame(&f,"B",(400,300));
    no_capture_follows(&f,&id);
    assert_eq!(latest(&mut rx),1);
    f.cr.tabs.lock().unwrap().remove(&id);
    assert_eq!(latest(&mut rx),0,"gone with the page");
}

/// Task 11a: an idle stop that lands while a page is being opened (its target made and attached, the page not yet
/// registered) must not leave that page on the stopping browser. Before, `reap_idle` saw no page, asked the browser to
/// close, and `create` registered the page on it all the same; the page then closed with `engine_stopped` and never
/// loaded (the intermittent engines.rs gate failures).
#[tokio::test]
async fn an_idle_stop_while_a_page_is_opening_refuses_the_page_instead_of_stranding_it() {
    let f = Fixture::new().await;
    *f.cr.idle.lock().unwrap() = Some(Duration::ZERO);
    f.held.lock().unwrap().push("Target.attachToTarget");
    let (cr, launch) = (f.cr.clone(), f.browser.launch.clone());
    let create = tokio::spawn(async move {
        cr.create(&launch, "app", &Context::default(), Store::Personal, "pane-1", "about:blank", (400, 300), 1.0, false, 82, false).await
    });
    let deadline = Instant::now() + Duration::from_secs(5);
    while !f.commands.lock().unwrap().iter().any(|c| c["method"] == "Target.attachToTarget") {
        assert!(Instant::now() < deadline, "create never reached Target.attachToTarget");
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert_eq!(f.cr.reap_idle().await, 1, "no page is registered yet, so the idle browser is stopped");
    assert!(f.browser.stopping() && !f.browser.running());
    f.release("Target.attachToTarget");
    let r = create.await.unwrap();
    // The page is refused on the stopping browser; the retry finds no browser it can start in this fixture.
    assert!(r.is_err(), "the page was registered on a stopping browser: {r:?}");
    assert!(f.cr.tabs.lock().unwrap().is_empty(), "no page is left on the stopped browser");
    f.browser.cdp.send("Test.flush", json!({}), None).await.unwrap();
    assert!(f.commands.lock().unwrap().iter().any(|c| c["method"] == "Target.closeTarget"), "the refused target is closed");
}

/// A browser like the fixture's on the same connection, for `store`, with its exit under the test's control (`done`
/// fires when the test says the process has exited). It is registered for its store, replacing any there.
fn controlled_browser(f: &Fixture, store: Store, stopping: bool) -> (Arc<Browser>, watch::Sender<bool>) {
    let (done_tx, done) = watch::channel(false);
    let b = &f.browser;
    let old = Arc::new(Browser {
        pack: b.pack.clone(), store, pid: None, cdp: b.cdp.clone(), product: b.product.clone(),
        user_data: b.user_data.clone(), started_at: 0, downloads_dir: b.downloads_dir.clone(), cdp_port: b.cdp_port,
        inspector: Mutex::new(None), launch: b.launch.clone(), last_used: Mutex::new(Instant::now()),
        stopping: AtomicBool::new(stopping), warm_target: Mutex::new(None), kill: Mutex::new(None), done,
    });
    f.cr.browsers.lock().unwrap().insert((old.pack.clone(), store), old.clone());
    (old, done_tx)
}

/// Task 11a review: a successor browser for the same profile is not launched while a stopping one has not exited
/// (two Chromes on one profile: the second hands over to the first and exits). The launch attempt is seen through the
/// start error the fixture's launch (no program) leaves; it must not appear before the old browser's exit.
#[tokio::test]
async fn a_successor_browser_waits_for_the_stopping_one_to_exit_before_it_launches() {
    let f = Fixture::new().await;
    let (old, done_tx) = controlled_browser(&f, Store::Personal, true);
    assert!(old.stopping() && !old.running());
    let (cr, launch) = (f.cr.clone(), f.browser.launch.clone());
    let next = tokio::spawn(async move { cr.browser(&launch, Store::Personal).await.map(|_| ()) });
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(!next.is_finished(), "the successor did not wait for the stopping browser");
    assert!(f.cr.start_error("test-engine").is_none(), "a launch was tried before the old browser exited");
    done_tx.send(true).unwrap();
    let r = tokio::time::timeout(Duration::from_secs(5), next).await.expect("the successor went on once the old one exited");
    assert!(r.unwrap().is_err(), "this fixture has no program to launch");
    assert!(f.cr.start_error("test-engine").is_some(), "the launch was tried after the exit");
}

/// The wait is bounded: a stopping browser that never reports its exit holds the successor back for `STOP_GRACE * 3`
/// (9 s: the stop's own grace and kill time, with room), not for ever. Real time: tokio's test clock is not enabled here.
#[tokio::test]
async fn a_successor_browser_stops_waiting_for_a_stopping_one_after_the_bound() {
    let f = Fixture::new().await;
    let (_old, _done_tx) = controlled_browser(&f, Store::Personal, true);
    let (cr, launch) = (f.cr.clone(), f.browser.launch.clone());
    let next = tokio::spawn(async move { cr.browser(&launch, Store::Personal).await.map(|_| ()) });
    let start = Instant::now();
    tokio::time::sleep(STOP_GRACE * 3 - Duration::from_millis(500)).await;
    assert!(!next.is_finished(), "the successor gave up waiting before the bound");
    assert!(f.cr.start_error("test-engine").is_none());
    let r = tokio::time::timeout(Duration::from_secs(5), next).await.expect("the wait ended at its bound").unwrap();
    assert!(start.elapsed() >= STOP_GRACE * 3 - Duration::from_millis(500));
    assert!(r.is_err(), "this fixture has no program to launch");
    assert!(f.cr.start_error("test-engine").is_some(), "the launch was tried once the bound passed");
}

/// Task 11a review: `reap_idle` marks every browser it chose as stopping before it stops the first. Each stop waits
/// (bounded) for its process to exit, so a browser marked only when its own turn came would stay open to new pages
/// during the earlier ones' waits, and then be stopped under them.
#[tokio::test]
async fn reap_idle_marks_every_chosen_browser_stopping_before_it_waits_for_the_first() {
    let f = Fixture::new().await;
    *f.cr.idle.lock().unwrap() = Some(Duration::ZERO);
    let (a, a_done) = controlled_browser(&f, Store::Personal, false);
    let (b, b_done) = controlled_browser(&f, Store::Agent, false);
    let cr = f.cr.clone();
    let reap = tokio::spawn(async move { cr.reap_idle().await });
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(!reap.is_finished(), "the first stop waits for its browser to exit");
    assert!(a.stopping() && b.stopping(), "a chosen browser is still open to new pages while another one stops");
    a_done.send(true).unwrap();
    b_done.send(true).unwrap();
    assert_eq!(tokio::time::timeout(Duration::from_secs(5), reap).await.expect("the stops end on exit").unwrap(), 2);
}

/// Perf phase: while the app is in the foreground the personal browser stays up with no pages (the next page opens
/// warm); other stores are still reaped. Back in the background, the personal one is reaped like the rest.
#[tokio::test]
async fn reap_idle_keeps_the_personal_browser_only_while_in_the_foreground() {
    let f = Fixture::new().await;
    *f.cr.idle.lock().unwrap() = Some(Duration::ZERO);
    let (a, a_done) = controlled_browser(&f, Store::Personal, false);
    let (b, b_done) = controlled_browser(&f, Store::Agent, false);
    f.cr.set_foreground(true);
    b_done.send(true).unwrap();
    let reaped = tokio::time::timeout(Duration::from_secs(5), f.cr.reap_idle()).await.expect("the agent stop ends on exit");
    assert_eq!(reaped, 1, "only the agent browser is reaped in the foreground");
    assert!(!a.stopping() && b.stopping(), "the personal browser is kept while the app is in the foreground");

    f.cr.set_foreground(false);
    a_done.send(true).unwrap();
    let reaped = tokio::time::timeout(Duration::from_secs(5), f.cr.reap_idle()).await.expect("the personal stop ends on exit");
    assert_eq!(reaped, 1, "the personal browser is reaped once the app is in the background");
    assert!(a.stopping());
}

/// A private browser has nothing to keep warm: it goes half a minute after its last page, while the others wait out the idle time.
#[tokio::test]
async fn reap_idle_stops_a_private_browser_sooner() {
    let f = Fixture::new().await;
    *f.cr.idle.lock().unwrap() = Some(IDLE_DEFAULT);
    let (private, private_done) = controlled_browser(&f, Store::Private, false);
    let (agent, _agent_done) = controlled_browser(&f, Store::Agent, false);
    private_done.send(true).unwrap();
    let used = |ago: Duration| {
        for b in [&private, &agent] {
            *b.last_used.lock().unwrap() = Instant::now().checked_sub(ago).expect("a clock that has run for a minute");
        }
    };
    used(IDLE_PRIVATE / 2);
    assert_eq!(f.cr.reap_idle().await, 0, "a page closed a moment ago may be followed by another");
    used(IDLE_PRIVATE);
    assert_eq!(tokio::time::timeout(Duration::from_secs(5), f.cr.reap_idle()).await.expect("the private stop ends on exit"), 1);
    assert!(private.stopping() && !agent.stopping());
}

#[tokio::test]
async fn clear_store_deletes_only_that_project_profile() {
    let dir = tempfile::tempdir().unwrap();
    let host = crate::HostBuilder::new(dir.path()).memory_keystore().ui_dir(None).build().unwrap();
    let cr = host.engines.chromium.clone();
    let root = dir.path().join("pack");
    let acme = Store::parse("project-acme").unwrap();
    std::fs::create_dir_all(root.join("profiles/project-acme/Default")).unwrap();
    std::fs::write(root.join("profiles/project-acme/Default/Cookies"), b"x").unwrap();
    std::fs::create_dir_all(root.join("profiles/personal")).unwrap();
    assert!(cr.clear_store(&root, "pack", acme).await.unwrap());
    assert!(!root.join("profiles/project-acme").exists());
    assert!(root.join("profiles/personal").exists(), "other profiles stay");
    assert!(!cr.clear_store(&root, "pack", acme).await.unwrap(), "nothing left to clear");
    assert!(cr.clear_store(&root, "pack", Store::Personal).await.is_err());
}

fn page_ev(session: &str, method: &str, params: Value) -> CdpEvent {
    CdpEvent{received_at:Instant::now(),method:method.into(),session_id:Some(session.into()),params,raw_frame:None}
}

/// What Chrome sends for one document of the main frame, start to finish.
fn document_load(session: &str, url: &str) -> Vec<CdpEvent> {
    vec![
        page_ev(session,"Page.frameStartedLoading",json!({"frameId":"main"})),
        page_ev(session,"Page.frameNavigated",json!({"frame":{"id":"main","url":url},"type":"Navigation"})),
        page_ev(session,"Page.loadEventFired",json!({"timestamp":1.0})),
        page_ev(session,"Page.frameStoppedLoading",json!({"frameId":"main"})),
    ]
}

/// The page's `loading`/`navigated`/`loaded` reports, in order, once `loaded` of them have arrived and the engine
/// has had time to send anything further.
async fn load_reports(f: &Fixture, events: &mut tokio::sync::broadcast::Receiver<Arc<Event>>, id: &str, loaded: usize) -> Vec<(String, Value)> {
    let mut seen=Vec::new();
    let mut drain=|seen: &mut Vec<(String, Value)>| while let Ok(ev)=events.try_recv() {
        let kind=ev.payload["event"].as_str().unwrap_or("").to_string();
        if ev.payload["id"]==id && matches!(kind.as_str(),"loading"|"navigated"|"loaded") { seen.push((kind,Value::Object(ev.payload.clone()))); }
    };
    let deadline=Instant::now()+Duration::from_secs(3);
    while seen.iter().filter(|(k,_)| k=="loaded").count()<loaded && Instant::now()<deadline {
        f.browser.cdp.send("Test.flush", json!({}), None).await.unwrap();
        tokio::time::sleep(Duration::from_millis(5)).await;
        drain(&mut seen);
    }
    for _ in 0..5 {
        f.browser.cdp.send("Test.flush", json!({}), None).await.unwrap();
        tokio::time::sleep(Duration::from_millis(5)).await;
        drain(&mut seen);
    }
    seen
}

fn kinds(reports: &[(String, Value)]) -> Vec<&str> { reports.iter().map(|(k,_)| k.as_str()).collect() }

#[tokio::test]
async fn one_document_is_reported_loaded_once() {
    // Regression: `Page.loadEventFired` and `Page.frameStoppedLoading` each reported "loaded", and each again once the
    // history had been read: four for one document. The Browser counts "loaded" reports to tell one document from the
    // next (reader, highlights, review, walkthrough), so a follower saw "the tab changed" on a page that had not.
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let session=f.cr.tab_of(&id,"app").unwrap().session.clone();
    let mut events=f.host.state.events.subscribe();
    for ev in document_load(&session,"http://127.0.0.1/guide") { f.cr.on_event("test-engine",Store::Personal,ev); }
    let first=load_reports(&f,&mut events,&id,1).await;
    // One of each, and the address ("navigated") before the end of the load, whichever Chrome's history read allows.
    assert_eq!(kinds(&first),["loading","navigated","loaded"],"{first:?}");
    let loaded=&first.iter().find(|(k,_)| k=="loaded").unwrap().1;
    assert_eq!(loaded["url"],json!("http://127.0.0.1/guide"));
    assert!(!f.cr.tab_of(&id,"app").unwrap().loading);
    assert_eq!((loaded["canGoBack"].clone(),loaded["canGoForward"].clone()),(json!(true),json!(true)),"{loaded}");

    // The next document, and a reload of the same address, are each one more.
    for url in ["http://127.0.0.1/next","http://127.0.0.1/next"] {
        for ev in document_load(&session,url) { f.cr.on_event("test-engine",Store::Personal,ev); }
        let again=load_reports(&f,&mut events,&id,1).await;
        assert_eq!(kinds(&again),["loading","navigated","loaded"],"{again:?}");
    }
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn a_page_that_says_again_that_it_loads_still_tells_where_it_went() {
    // Regression: on a busy computer Chrome can send a second `Page.frameStartedLoading` after the document has arrived and before
    // the history is read. The report was then dropped, and the app went on showing the address and the arrows of the page before.
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let session=f.cr.tab_of(&id,"app").unwrap().session.clone();
    let mut events=f.host.state.events.subscribe();
    f.held.lock().unwrap().push("Page.getNavigationHistory");
    let mut load=document_load(&session,"http://127.0.0.1/guide");
    load.insert(2,page_ev(&session,"Page.frameStartedLoading",json!({"frameId":"main"})));
    for ev in load { f.cr.on_event("test-engine",Store::Personal,ev); }
    while !f.commands.lock().unwrap().iter().any(|c|c["method"]=="Page.getNavigationHistory") {tokio::time::sleep(Duration::from_millis(5)).await;}
    f.release("Page.getNavigationHistory");
    let reports=load_reports(&f,&mut events,&id,1).await;
    assert_eq!(kinds(&reports),["loading","loading","navigated","loaded"],"{reports:?}");
    assert_eq!(reports[2].1["url"],json!("http://127.0.0.1/guide"));
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn a_page_being_left_does_not_say_that_the_next_one_has_loaded() {
    // Regression: the host names the address it asks for at once, so the end of the load before it was reported as the end of that one
    // (for a new page: of the blank one it starts from). A click sent then went to the document that was about to vanish.
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let session=f.cr.tab_of(&id,"app").unwrap().session.clone();
    let mut events=f.host.state.events.subscribe();
    f.held.lock().unwrap().push("Page.navigate");
    let (cr,page)=(f.cr.clone(),id.clone());
    let nav=tokio::spawn(async move { cr.navigate(&page,"app",None,"http://127.0.0.1/next").await });
    while !f.commands.lock().unwrap().iter().any(|c|c["method"]=="Page.navigate") {tokio::time::sleep(Duration::from_millis(5)).await;}
    for ev in [page_ev(&session,"Page.loadEventFired",json!({"timestamp":1.0})),page_ev(&session,"Page.frameStoppedLoading",json!({"frameId":"main"}))] {
        f.cr.on_event("test-engine",Store::Personal,ev);
    }
    assert!(f.cr.tab_of(&id,"app").unwrap().loading,"the page asked for is still on its way");
    for ev in document_load(&session,"http://127.0.0.1/next") { f.cr.on_event("test-engine",Store::Personal,ev); }
    let reports=load_reports(&f,&mut events,&id,1).await;
    assert_eq!(kinds(&reports),["loading","loading","navigated","loaded"],"{reports:?}");
    assert!(!f.cr.tab_of(&id,"app").unwrap().loading);
    nav.abort();

    // An address that Chrome never brings leaves the page as it was: the ends of its loads count again.
    f.held.lock().unwrap().clear();
    assert!(!f.cr.navigate(&id,"app",None,"http://files.example/report.zip").await.unwrap());
    assert!(!f.cr.tab_of(&id,"app").unwrap().leaving);
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn navigated_carries_back_and_forward_from_the_pages_own_history() {
    // CHANGE_REQUESTS EUX2: the Browser enables Back and Forward from `navigated`. The engine reads the browser's history for
    // every address it reports, so the flags follow the history list, not a guess (first page: neither; then back; then forward).
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let session=f.cr.tab_of(&id,"app").unwrap().session.clone();
    let mut events=f.host.state.events.subscribe();
    let steps=[
        ("http://127.0.0.1/one",json!({"currentIndex":0,"entries":[{"id":1}]}),(false,false)),
        ("http://127.0.0.1/two",json!({"currentIndex":1,"entries":[{"id":1},{"id":2}]}),(true,false)),
        ("http://127.0.0.1/one",json!({"currentIndex":0,"entries":[{"id":1},{"id":2}]}),(false,true)),
    ];
    for (url,history,(back,forward)) in steps {
        *f.history.lock().unwrap()=history;
        for ev in document_load(&session,url) { f.cr.on_event("test-engine",Store::Personal,ev); }
        let reports=load_reports(&f,&mut events,&id,1).await;
        let navigated=&reports.iter().find(|(k,_)| k=="navigated").unwrap_or_else(|| panic!("{url}: {reports:?}")).1;
        assert_eq!(navigated["url"],json!(url));
        assert_eq!((navigated["canGoBack"].clone(),navigated["canGoForward"].clone()),(json!(back),json!(forward)),"{url}: {navigated}");
    }
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn a_load_that_ends_without_a_load_event_or_from_the_back_cache_is_still_reported_once() {
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let session=f.cr.tab_of(&id,"app").unwrap().session.clone();
    let mut events=f.host.state.events.subscribe();
    for ev in document_load(&session,"http://127.0.0.1/guide") { f.cr.on_event("test-engine",Store::Personal,ev); }
    load_reports(&f,&mut events,&id,1).await;

    // Stopped before the page's load event (the person pressed Stop): the stop alone ends the load.
    for ev in [page_ev(&session,"Page.frameStartedLoading",json!({"frameId":"main"})),page_ev(&session,"Page.frameStoppedLoading",json!({"frameId":"main"}))] {
        f.cr.on_event("test-engine",Store::Personal,ev);
    }
    let stopped=load_reports(&f,&mut events,&id,1).await;
    assert_eq!(kinds(&stopped).iter().filter(|k| **k=="loaded").count(),1,"{stopped:?}");
    assert!(!f.cr.tab_of(&id,"app").unwrap().loading);

    // Back to a page kept in the back/forward cache: Chrome restores it and then says the frame stopped loading.
    for ev in [
        page_ev(&session,"Page.frameStartedLoading",json!({"frameId":"main"})),
        page_ev(&session,"Page.frameNavigated",json!({"frame":{"id":"main","url":"http://127.0.0.1/guide"},"type":"BackForwardCacheRestore"})),
        page_ev(&session,"Page.frameStoppedLoading",json!({"frameId":"main"})),
    ] { f.cr.on_event("test-engine",Store::Personal,ev); }
    let restored=load_reports(&f,&mut events,&id,1).await;
    assert_eq!(kinds(&restored).iter().filter(|k| **k=="loaded").count(),1,"{restored:?}");

    // An inner frame finishing changes nothing for the page.
    f.cr.on_event("test-engine",Store::Personal,page_ev(&session,"Page.frameStoppedLoading",json!({"frameId":"inner"})));
    let inner=load_reports(&f,&mut events,&id,0).await;
    assert!(kinds(&inner).iter().all(|k| *k!="loaded"),"{inner:?}");
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn live_resize_and_fast_bounds_update_in_place_without_stopping_screencast_or_blacking_out_frames() {
    let f = Fixture::new().await;
    let (id, _) = f.create("about:blank").await;
    f.lifecycle("show", &id, Some("pane-1")).await.unwrap();
    let tab0 = f.cr.tab_of(&id, "app").unwrap();
    let gen0 = tab0.generation;
    let session = tab0.session.clone();
    let start = f.commands.lock().unwrap().len();

    // Scenario 1: Rapid drag-resize (widen, shrink, aspect flip, DPR change) via WS fast path
    for (w, h, scale) in [
        (900, 650, 2.0), (1020, 710, 2.0), (1280, 800, 2.0), (640, 900, 2.0), (800, 600, 1.0), (1440, 900, 2.0),
    ] {
        f.cr.set_bounds_fast(&id, "app", Some("pane-1"), (w, h), Some(scale)).unwrap();
        let t = f.cr.tab_of(&id, "app").unwrap();
        assert!(!t.restarting, "live resize must never enter restarting blackout");
        assert_eq!(t.generation, gen0, "live resize must preserve stream generation");
        assert_eq!((t.width, t.height), (w, h));
    }
    // Scenario 2: HTTP set_bounds also updates in-place with zero Page.stopScreencast
    f.cr.set_bounds(&id, "app", Some("pane-1"), (1000, 700), Some(2.0)).await.unwrap();
    let t = f.cr.tab_of(&id, "app").unwrap();
    assert!(!t.restarting);
    assert_eq!(t.generation, gen0);

    let stops = sent_on(&f, start, &session, "Page.stopScreencast").await;
    assert!(stops.is_empty(), "resize must never call Page.stopScreencast: {stops:?}");
    let starts = sent_on(&f, start, &session, "Page.startScreencast").await;
    assert!(starts.is_empty(), "resize must never rebuild Chrome screencast capturer: {starts:?}");
    let metrics = sent_on(&f, start, &session, "Emulation.setDeviceMetricsOverride").await;
    assert_eq!(metrics.len(), 7, "every distinct resize step sent device metrics");
    f.lifecycle("close", &id, None).await.unwrap();
}

#[tokio::test]
async fn a_page_at_rest_that_gets_a_new_size_is_pictured_again_though_chrome_sends_no_frame() {
    // A bar above the page comes or goes, and the page itself has nothing new to draw: the old picture must not stay up, stretched.
    let f = Fixture::new().await;
    let id = resting_page(&f, "page").await;
    let session = f.cr.tab_of(&id, "app").unwrap().session.clone();
    let start = f.commands.lock().unwrap().len();
    f.cr.set_bounds_fast(&id, "app", None, (400, 260), None).unwrap();
    for _ in 0..40 {
        tokio::time::sleep(Duration::from_millis(50)).await;
        if !sent_on(&f, start, &session, "Page.captureScreenshot").await.is_empty() {
            return;
        }
    }
    panic!("no picture of the page in its new size");
}

#[tokio::test]
async fn fast_scroll_and_input_stream_smoothly_without_stop_screencast_or_blackout() {
    let f = Fixture::new().await;
    let (id, _) = f.create("about:blank").await;
    f.lifecycle("show", &id, Some("pane-1")).await.unwrap();
    let tab0 = f.cr.tab_of(&id, "app").unwrap();
    let gen0 = tab0.generation;
    let session = tab0.session.clone();
    let start = f.commands.lock().unwrap().len();

    let wheel = json!({"type": "wheel", "x": 200, "y": 200, "deltaX": 0, "deltaY": 60, "modifiers": 0});
    f.cr.input_fast(&id, "app", Some("pane-1"), std::slice::from_ref(&wheel), Some(ScrollPhase::Start)).unwrap();
    for _ in 0..30 {
        f.cr.input_fast(&id, "app", Some("pane-1"), std::slice::from_ref(&wheel), None).unwrap();
    }
    f.cr.input_fast(&id, "app", Some("pane-1"), &[], Some(ScrollPhase::End)).unwrap();

    let t = f.cr.tab_of(&id, "app").unwrap();
    assert!(!t.restarting, "scroll transition must never black out frames");
    assert_eq!(t.generation, gen0, "scroll transition must keep stream generation");

    let stops = sent_on(&f, start, &session, "Page.stopScreencast").await;
    assert!(stops.is_empty(), "scroll transitions must never call Page.stopScreencast: {stops:?}");
    let starts = sent_on(&f, start, &session, "Page.startScreencast").await;
    assert!(starts.is_empty(), "fast scroll must never rebuild Chrome screencast capturer: {starts:?}");
    let wheels = sent_on(&f, start, &session, "Input.dispatchMouseEvent").await;
    assert_eq!(wheels.len(), 31, "all 31 wheel events dispatched via fast path");
    f.lifecycle("close", &id, None).await.unwrap();
}

#[tokio::test]
async fn real_chromium_resize_and_scroll_scenarios_stream_binary_frames_without_blackout() {
    let exe = PathBuf::from("/usr/bin/google-chrome");
    if !exe.exists() {
        return;
    }
    std::env::set_var("MINI_ENGINE_NO_SANDBOX", "1");
    let dir = tempfile::tempdir().unwrap();
    let host = crate::HostBuilder::new(dir.path()).memory_keystore().ui_dir(None).build().unwrap();
    let cr = host.engines.chromium.clone();
    let _bin_guard = host.state.binary_frames();
    let mut frames_rx = host.state.frames.subscribe();

    let launch = Launch {
        pack: "real-chrome-test".into(),
        version: "1".into(),
        exe,
        root: dir.path().join("engine"),
    };
    let (id, nav_err) = cr
        .create(&launch, "app", &Context::default(), Store::Personal, "pane-1", "about:blank", (800, 600), 2.0, true, 82, false)
        .await
        .unwrap();
    assert!(nav_err.is_none());

    let html = "<!doctype html><html><head><style>body{margin:0;background:#111;color:#eee}.c{height:120px;margin:8px;background:#2563eb}</style></head><body>"
        .to_owned()
        + &"<div class=c>card</div>".repeat(80)
        + "</body></html>";
    let url = format!("data:text/html;charset=utf-8,{}", html.replace('#', "%23"));
    cr.navigate(&id, "app", Some("pane-1"), &url).await.unwrap();
    tokio::time::sleep(Duration::from_millis(250)).await;

    let mut total_binary_frames = 0usize;
    let drain_and_ack = |rx: &mut tokio::sync::broadcast::Receiver<Arc<crate::state::Frame>>, cr: &Arc<Chromium>, id: &str, count: &mut usize| {
        while let Ok(frame) = rx.try_recv() {
            if let Some(bin) = &frame.binary {
                assert_eq!(&bin[0..4], b"MWF1", "binary frame must carry MWF1 header");
                let seq = u32::from_le_bytes(bin[8..12].try_into().unwrap()) as u64;
                let gen = u32::from_le_bytes(bin[12..16].try_into().unwrap()) as u64;
                let _ = cr.frame_ack(id, "app", seq, Some(gen));
                *count += 1;
            }
        }
    };
    drain_and_ack(&mut frames_rx, &cr, &id, &mut total_binary_frames);
    let gen0 = cr.tab_of(&id, "app").unwrap().generation;

    // Scenario 1: Live widen drag-resize (800x600 -> 1200x800)
    for i in 1..=10 {
        cr.set_bounds_fast(&id, "app", Some("pane-1"), (800 + i * 40, 600 + i * 20), Some(2.0)).unwrap();
        assert_eq!(cr.tab_of(&id, "app").unwrap().generation, gen0);
        tokio::time::sleep(Duration::from_millis(12)).await;
        drain_and_ack(&mut frames_rx, &cr, &id, &mut total_binary_frames);
    }

    // Scenario 2: Live shrink + aspect flip + DPR change (1200x800 -> 500x760 at 1x -> 900x640 at 2x)
    for (w, h, s) in [(960, 720, 2.0), (680, 740, 1.0), (500, 760, 1.0), (900, 640, 2.0)] {
        cr.set_bounds_fast(&id, "app", Some("pane-1"), (w, h), Some(s)).unwrap();
        assert_eq!(cr.tab_of(&id, "app").unwrap().generation, gen0);
        tokio::time::sleep(Duration::from_millis(20)).await;
        drain_and_ack(&mut frames_rx, &cr, &id, &mut total_binary_frames);
    }

    // Scenario 3: Continuous wheel scrolling via WS fast path
    let wheel = json!({"type": "wheel", "x": 300, "y": 300, "deltaX": 0, "deltaY": 120, "modifiers": 0});
    cr.input_fast(&id, "app", Some("pane-1"), std::slice::from_ref(&wheel), Some(ScrollPhase::Start)).unwrap();
    for _ in 0..24 {
        cr.input_fast(&id, "app", Some("pane-1"), std::slice::from_ref(&wheel), None).unwrap();
        tokio::time::sleep(Duration::from_millis(12)).await;
        drain_and_ack(&mut frames_rx, &cr, &id, &mut total_binary_frames);
    }
    cr.input_fast(&id, "app", Some("pane-1"), &[], Some(ScrollPhase::End)).unwrap();

    // Scenario 4: Simultaneous scroll + resize
    cr.input_fast(&id, "app", Some("pane-1"), std::slice::from_ref(&wheel), Some(ScrollPhase::Start)).unwrap();
    for i in 1..=5 {
        cr.set_bounds_fast(&id, "app", Some("pane-1"), (900 + i * 30, 640 + i * 16), Some(2.0)).unwrap();
        cr.input_fast(&id, "app", Some("pane-1"), std::slice::from_ref(&wheel), None).unwrap();
        tokio::time::sleep(Duration::from_millis(16)).await;
        drain_and_ack(&mut frames_rx, &cr, &id, &mut total_binary_frames);
    }
    cr.input_fast(&id, "app", Some("pane-1"), &[], Some(ScrollPhase::End)).unwrap();
    tokio::time::sleep(Duration::from_millis(150)).await;
    drain_and_ack(&mut frames_rx, &cr, &id, &mut total_binary_frames);

    let scroll_y = cr.eval(&id, "app", "window.scrollY").await.unwrap().as_f64().unwrap_or(0.0);
    let inner_w = cr.eval(&id, "app", "window.innerWidth").await.unwrap().as_f64().unwrap_or(0.0);
    assert!(scroll_y > 500.0, "real Chromium page must have scrolled smoothly: scrollY={scroll_y}");
    assert_eq!(inner_w as u32, 1050, "real Chromium viewport must match final resize width");
    assert!(total_binary_frames >= 5, "real Chromium must stream binary MWF1 frames continuously: {total_binary_frames}");
    assert_eq!(cr.tab_of(&id, "app").unwrap().generation, gen0, "generation must never bump across resize/scroll");
    eprintln!("REAL_CHROMIUM_E2E | binary_frames={total_binary_frames} | scrollY={scroll_y:.0} | finalInnerWidth={inner_w:.0} | generation_bumps=0");

    cr.close(&id, "app", Some("pane-1")).await.unwrap();
    cr.stop_all().await;
}

// ---------------------------------------------------------------- data.clear (PAR10)

fn clear_plan(v: Value) -> mini_contract::webview_data::DataClear {
    mini_contract::webview_data::DataClear::parse(&v).unwrap()
}

#[tokio::test]
async fn clear_data_sends_the_cdp_calls_for_each_kind() {
    let f = Fixture::new().await;
    let launch = f.browser.launch.clone();
    let before = f.commands.lock().unwrap().len();
    // Every site: cookies on the browser, the cache on a blank page of its own that is closed again.
    assert!(f.cr.clear_data(&launch, Store::Personal, &clear_plan(json!({ "store": "personal", "kinds": ["cookies", "cache"] }))).await.unwrap());
    let sent: Vec<Value> = f.commands.lock().unwrap()[before..].to_vec();
    let methods: Vec<&str> = sent.iter().map(|v| v["method"].as_str().unwrap()).collect();
    assert_eq!(methods, ["Storage.clearCookies", "Target.createTarget", "Target.attachToTarget", "Network.clearBrowserCache", "Target.closeTarget"]);
    assert!(sent[0].get("sessionId").is_none(), "cookies are cleared on the browser itself");
    assert_eq!(sent[1]["params"]["url"], "about:blank");
    assert_eq!(sent[3]["sessionId"], "session", "the cache is cleared from the page opened for it");
    assert_eq!(sent[4]["params"]["targetId"], "target");
    // Named sites: one call per site with the kinds asked for.
    let before = f.commands.lock().unwrap().len();
    let plan = clear_plan(json!({ "store": "personal", "kinds": ["cookies", "storage"], "origins": ["https://a.test", "https://b.test:8443"] }));
    assert!(f.cr.clear_data(&launch, Store::Personal, &plan).await.unwrap());
    let sent: Vec<Value> = f.commands.lock().unwrap()[before..].to_vec();
    assert_eq!(sent.len(), 2);
    assert!(sent.iter().all(|v| v["method"] == "Storage.clearDataForOrigin" && v.get("sessionId").is_none()));
    assert_eq!(sent[0]["params"]["origin"], "https://a.test");
    assert_eq!(sent[1]["params"]["origin"], "https://b.test:8443");
    let types = sent[0]["params"]["storageTypes"].as_str().unwrap();
    assert!(types.starts_with("cookies,") && types.contains("local_storage") && types.contains("indexeddb"), "{types}");
}

#[tokio::test]
async fn clear_data_refuses_what_it_cannot_do_before_sending_anything() {
    let f = Fixture::new().await;
    let launch = f.browser.launch.clone();
    let before = f.commands.lock().unwrap().len();
    for (args, why) in [
        (json!({ "store": "personal", "kinds": ["cookies"], "since": 1_700_000_000_000u64 }), "since"),
        (json!({ "store": "personal", "kinds": ["cookies", "cache"], "origins": ["https://a.test"] }), "cache_by_site"),
        (json!({ "store": "personal", "kinds": ["cookies", "storage"] }), "storage_all_sites"),
    ] {
        let e = f.cr.clear_data(&launch, Store::Personal, &clear_plan(args)).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::UnsupportedRole);
        assert_eq!(e.detail.as_ref().unwrap()["reason"], why);
    }
    assert_eq!(f.commands.lock().unwrap().len(), before, "nothing was cleared, not even in part");
}

#[tokio::test]
async fn clear_data_reports_a_failed_call_and_still_closes_its_page() {
    let f = Fixture::new().await;
    f.failing.lock().unwrap().push("Network.clearBrowserCache");
    let e = f.cr.clear_data(&f.browser.launch, Store::Personal, &clear_plan(json!({ "store": "personal", "kinds": ["cache"] }))).await.unwrap_err();
    assert!(e.message.starts_with("The engine could not clear this data"), "{}", e.message);
    let last = f.commands.lock().unwrap().last().cloned().unwrap();
    assert_eq!(last["method"], "Target.closeTarget");
}

#[tokio::test]
async fn clear_data_starts_no_browser_for_a_store_it_never_held() {
    let dir = tempfile::tempdir().unwrap();
    let host = crate::HostBuilder::new(dir.path()).memory_keystore().ui_dir(None).build().unwrap();
    let cr = host.engines.chromium.clone();
    // No program at all: starting a browser would fail, so `false` here means nothing was started.
    let launch = Launch { pack: "pack".into(), version: "1".into(), exe: dir.path().join("no-such-browser"), root: dir.path().join("pack") };
    let plan = clear_plan(json!({ "store": "agent", "kinds": ["cookies"] }));
    assert!(!cr.clear_data(&launch, Store::Agent, &plan).await.unwrap());
    assert!(!cr.clear_data(&launch, Store::Private, &plan).await.unwrap());
    assert!(cr.browsers.lock().unwrap().is_empty());
}

// ---------------------------------------------------------------- downloads that wait for the app (CR F3-4)

fn browser_ev(method: &str, params: Value) -> CdpEvent {
    CdpEvent{received_at:Instant::now(),method:method.into(),session_id:None,params,raw_frame:None}
}

fn will_begin(guid: &str) -> CdpEvent {
    browser_ev("Browser.downloadWillBegin",json!({"frameId":"main","guid":guid,"url":"https://files.example/report.pdf","suggestedFilename":"report.pdf"}))
}

fn progress(guid: &str, state: &str) -> CdpEvent {
    browser_ev("Browser.downloadProgress",json!({"guid":guid,"state":state,"receivedBytes":4,"totalBytes":4}))
}

/// The `download` events sent since `events` was subscribed.
fn download_events(events: &mut tokio::sync::broadcast::Receiver<Arc<Event>>) -> Vec<Value> {
    let mut seen=Vec::new();
    while let Ok(ev)=events.try_recv() { if ev.payload["event"]=="download" { seen.push(Value::Object(ev.payload.clone())); } }
    seen
}

impl Fixture {
    async fn create_holding(&self) -> String {
        self.cr.create(&self.browser.launch,"app",&Context::default(),Store::Personal,"pane-1","about:blank",(400,300),1.0,false,82,true).await.unwrap().0
    }
    async fn route(&self, actor: Actor, app: &str, op: &str, args: Value) -> MiniResult<Value> {
        let call=CapCall{actor,app_id:Some(app.into()),context:Context::default(),op:op.into(),args,constraints:json!({}),env:self.host.env()};
        match super::super::WebviewRouter(self.host.engines.clone()).call(call).await? {
            CapOutput::Json(v)=>Ok(v), _=>panic!("expected JSON"),
        }
    }
    async fn answer(&self, id: &str, guid: &str, allow: bool) -> MiniResult<Value> {
        self.route(Actor::App{app_id:"app".into()},"app","answerDownload",json!({"id":id,"downloadId":guid,"allow":allow})).await
    }
    fn cancels(&self, guid: &str) -> usize {
        self.commands.lock().unwrap().iter().filter(|c| c["method"]=="Browser.cancelDownload" && c["params"]["guid"]==guid).count()
    }
}

#[tokio::test]
async fn a_finished_download_of_the_persons_page_can_be_kept_and_no_other() {
    let f=Fixture::new().await;
    for (guid,app,kept) in [("g-k1","dev.mini.browser",true),("g-k2","app",false)] {
        let id=f.cr.create(&f.browser.launch,app,&Context::default(),Store::Personal,"pane-1","about:blank",(400,300),1.0,false,82,false).await.unwrap().0;
        let mut events=f.host.state.events.subscribe();
        f.cr.download_event("test-engine",Store::Personal,&will_begin(guid));
        std::fs::write(f.browser.downloads_dir.join(guid),"data").unwrap();
        f.cr.download_event("test-engine",Store::Personal,&progress(guid,"completed"));
        let seen=download_events(&mut events);
        assert_eq!(seen.iter().map(|e| e["state"].as_str().unwrap()).collect::<Vec<_>>(),["started","completed"]);
        assert!(seen.iter().all(|e| e.get("store").is_none()),"the store is the engine's word to the host: {seen:?}");
        assert!(seen[0].get("keepId").is_none(),"not before it finished");
        assert_eq!(seen[1]["keepId"].as_str().is_some_and(|k| k.starts_with("kd_")),kept,"{app}");
        f.cr.close(&id,app,None).await.unwrap();
    }
}

#[tokio::test]
async fn a_download_that_waits_keeps_its_temporary_name_until_it_is_allowed() {
    let f=Fixture::new().await;
    let id=f.create_holding().await;
    let dir=f.browser.downloads_dir.clone();
    let mut events=f.host.state.events.subscribe();
    assert!(f.cr.download_event("test-engine",Store::Personal,&will_begin("g-1")));
    let started=download_events(&mut events);
    assert_eq!(started.len(),1);
    assert_eq!((started[0]["state"].clone(),started[0]["held"].clone(),started[0]["awaitsAnswer"].clone()),(json!("started"),json!(false),json!(true)),"CDP cannot pause it, and says so");
    assert_eq!(started[0]["downloadId"],"g-1");
    // The transfer finishes before the app answers: no `completed`, and the file keeps the download's id for a name.
    std::fs::write(dir.join("g-1"),"data").unwrap();
    f.cr.download_event("test-engine",Store::Personal,&progress("g-1","completed"));
    let finished=download_events(&mut events);
    assert!(finished.iter().all(|e| e["state"]!="completed"),"{finished:?}");
    assert!(!dir.join("report.pdf").exists());
    f.answer(&id,"g-1",true).await.unwrap();
    let landed=download_events(&mut events);
    assert_eq!(landed.len(),1,"{landed:?}");
    assert_eq!(landed[0]["state"],"completed");
    assert_eq!(landed[0]["path"],json!(dir.join("report.pdf")));
    assert_eq!(std::fs::read_to_string(dir.join("report.pdf")).unwrap(),"data");
    assert!(landed[0].get("held").is_none() && landed[0].get("awaitsAnswer").is_none(),"only `started` says how it waits");
    assert_eq!(f.cancels("g-1"),0);
    // Answered once: a second answer finds nothing waiting.
    assert_eq!(f.answer(&id,"g-1",true).await.unwrap_err().code,ErrorCode::NotFound);
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn an_allowed_download_still_running_finishes_as_usual() {
    let f=Fixture::new().await;
    let id=f.create_holding().await;
    let dir=f.browser.downloads_dir.clone();
    let mut events=f.host.state.events.subscribe();
    f.cr.download_event("test-engine",Store::Personal,&will_begin("g-2"));
    f.answer(&id,"g-2",true).await.unwrap();
    std::fs::write(dir.join("g-2"),"data").unwrap();
    f.cr.download_event("test-engine",Store::Personal,&progress("g-2","completed"));
    let seen=download_events(&mut events);
    assert_eq!(seen.last().unwrap()["state"],"completed","{seen:?}");
    assert!(dir.join("report.pdf").exists());
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn a_denied_download_is_cancelled_and_leaves_no_file() {
    let f=Fixture::new().await;
    let id=f.create_holding().await;
    let dir=f.browser.downloads_dir.clone();
    let mut events=f.host.state.events.subscribe();
    // Still running: the transfer is cancelled, and what it wrote goes when the engine reports the cancel.
    f.cr.download_event("test-engine",Store::Personal,&will_begin("g-3"));
    std::fs::write(dir.join("g-3"),"part").unwrap();
    f.answer(&id,"g-3",false).await.unwrap();
    assert_eq!(f.cancels("g-3"),1);
    f.cr.download_event("test-engine",Store::Personal,&progress("g-3","inProgress"));
    f.cr.download_event("test-engine",Store::Personal,&progress("g-3","canceled"));
    let seen=download_events(&mut events);
    let last=seen.last().unwrap();
    assert_eq!((last["state"].clone(),last["denied"].clone()),(json!("failed"),json!(true)),"{seen:?}");
    assert!(seen.iter().all(|e| e["state"]!="completed"));
    assert!(!dir.join("g-3").exists() && !dir.join("report.pdf").exists());
    // Finished before the denial: nothing to cancel, and the finished file is deleted.
    f.cr.download_event("test-engine",Store::Personal,&will_begin("g-4"));
    std::fs::write(dir.join("g-4"),"data").unwrap();
    f.cr.download_event("test-engine",Store::Personal,&progress("g-4","completed"));
    download_events(&mut events);
    f.answer(&id,"g-4",false).await.unwrap();
    let seen=download_events(&mut events);
    assert_eq!(seen.len(),1,"{seen:?}");
    assert_eq!((seen[0]["state"].clone(),seen[0]["denied"].clone()),(json!("failed"),json!(true)));
    assert!(!dir.join("g-4").exists() && !dir.join("report.pdf").exists());
    assert_eq!(f.cancels("g-4"),0);
    // A denial that crosses the transfer's last bytes still lands nothing.
    f.cr.download_event("test-engine",Store::Personal,&will_begin("g-5"));
    std::fs::write(dir.join("g-5"),"data").unwrap();
    f.answer(&id,"g-5",false).await.unwrap();
    f.cr.download_event("test-engine",Store::Personal,&progress("g-5","completed"));
    let seen=download_events(&mut events);
    assert_eq!(seen.last().unwrap()["denied"],true,"{seen:?}");
    assert!(!dir.join("g-5").exists() && !dir.join("report.pdf").exists());
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn a_download_with_no_answer_is_denied_never_allowed() {
    let f=Fixture::new().await;
    f.cr.set_download_wait(Duration::from_millis(30));
    let id=f.create_holding().await;
    let dir=f.browser.downloads_dir.clone();
    let mut events=f.host.state.events.subscribe();
    f.cr.download_event("test-engine",Store::Personal,&will_begin("g-6"));
    std::fs::write(dir.join("g-6"),"data").unwrap();
    f.cr.download_event("test-engine",Store::Personal,&progress("g-6","completed"));
    let denied=tokio::time::timeout(Duration::from_secs(5),async {
        loop {
            if let Some(e)=download_events(&mut events).into_iter().find(|e| e["denied"]==true) { break e; }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }).await.expect("the backstop denies it");
    assert_eq!(denied["state"],"failed");
    assert!(!dir.join("g-6").exists() && !dir.join("report.pdf").exists());
    assert_eq!(f.answer(&id,"g-6",true).await.unwrap_err().code,ErrorCode::NotFound,"too late to allow");
    // One still running when the time is up is cancelled.
    f.cr.download_event("test-engine",Store::Personal,&will_begin("g-7"));
    tokio::time::timeout(Duration::from_secs(5),async { while f.cancels("g-7")==0 { tokio::time::sleep(Duration::from_millis(10)).await; } }).await.expect("cancelled");
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn a_page_that_did_not_ask_downloads_as_before_and_has_nothing_to_answer() {
    let f=Fixture::new().await;
    let (id,_)=f.create("about:blank").await;
    let dir=f.browser.downloads_dir.clone();
    let mut events=f.host.state.events.subscribe();
    f.cr.download_event("test-engine",Store::Personal,&will_begin("g-8"));
    let started=download_events(&mut events);
    assert!(started[0].get("held").is_none() && started[0].get("awaitsAnswer").is_none(),"{started:?}");
    assert_eq!(f.answer(&id,"g-8",false).await.unwrap_err().code,ErrorCode::NotFound);
    std::fs::write(dir.join("g-8"),"data").unwrap();
    f.cr.download_event("test-engine",Store::Personal,&progress("g-8","completed"));
    assert_eq!(download_events(&mut events)[0]["state"],"completed");
    assert!(dir.join("report.pdf").exists());
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn a_cancel_of_a_waiting_download_is_a_denial() {
    let f=Fixture::new().await;
    let id=f.create_holding().await;
    let dir=f.browser.downloads_dir.clone();
    let mut events=f.host.state.events.subscribe();
    f.cr.download_event("test-engine",Store::Personal,&will_begin("g-9"));
    std::fs::write(dir.join("g-9"),"data").unwrap();
    f.cr.download_event("test-engine",Store::Personal,&progress("g-9","completed"));
    assert_eq!(f.route(Actor::App{app_id:"app".into()},"app","cancelDownload",json!({"id":id,"downloadId":"g-9"})).await.unwrap(),json!({"ok":true}));
    assert!(download_events(&mut events).iter().any(|e| e["denied"]==true));
    assert!(!dir.join("g-9").exists() && !dir.join("report.pdf").exists());
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn only_the_page_owner_answers_its_downloads() {
    let f=Fixture::new().await;
    let id=f.create_holding().await;
    f.cr.download_event("test-engine",Store::Personal,&will_begin("g-10"));
    let args=json!({"id":id,"downloadId":"g-10","allow":true});
    let agent=Actor::Agent{run_id:"run_1".into(),app_id:"app".into()};
    let e=f.route(agent,"app","answerDownload",args.clone()).await.unwrap_err();
    assert_eq!((e.code,e.detail.as_ref().and_then(|d| d["reason"].as_str())),(ErrorCode::Forbidden,Some("agent")));
    let mcp=Actor::External{agent_id:"x".into(),name:"x".into()};
    assert_eq!(f.route(mcp,"app","answerDownload",args.clone()).await.unwrap_err().code,ErrorCode::Forbidden);
    assert!(f.route(Actor::App{app_id:"other".into()},"other","answerDownload",args.clone()).await.is_err(),"another app's page");
    for bad in [json!({"id":id,"downloadId":"g-10"}),json!({"id":id,"downloadId":"../g","allow":true}),json!({"id":id,"allow":false})] {
        assert_eq!(f.route(Actor::App{app_id:"app".into()},"app","answerDownload",bad.clone()).await.unwrap_err().code,ErrorCode::InvalidInput,"{bad}");
    }
    // None of the refusals answered it: it still waits, and its owner's answer goes through.
    assert_eq!(f.cancels("g-10"),0);
    f.answer(&id,"g-10",false).await.unwrap();
    assert_eq!(f.cancels("g-10"),1);
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn an_engine_that_cannot_hold_says_so() {
    let f=Fixture::new().await;
    // A page of the built-in engine (this host has no desktop) and a CEF page: both refuse in the contract's own words.
    for id in ["wv_native_1","cef_1"] {
        let e=f.route(Actor::App{app_id:"app".into()},"app","answerDownload",json!({"id":id,"downloadId":"d1","allow":false})).await.unwrap_err();
        assert_eq!(e.code,ErrorCode::UnsupportedRole,"{id}");
        assert_eq!(e.detail.as_ref().and_then(|d| d["code"].as_str()),Some("unsupported"),"{id}");
    }
    // `holdDownloads` must be a boolean wherever the page opens.
    let bad=json!({"url":"about:blank","bounds":{"x":0,"y":0,"w":10,"h":10},"viewInstance":"pane-1","holdDownloads":"yes"});
    assert_eq!(f.route(Actor::App{app_id:"app".into()},"app","create",bad).await.unwrap_err().code,ErrorCode::InvalidInput);
}

fn document_asked_for(session: &str, frame: &str, rid: &str, kind: &str, url: &str) -> CdpEvent {
    CdpEvent{received_at:Instant::now(),method:"Fetch.requestPaused".into(),session_id:Some(session.into()),
        params:json!({"requestId":rid,"request":{"url":url},"frameId":frame,"resourceType":kind}),raw_frame:None}
}

#[tokio::test]
async fn a_page_that_stays_out_never_asks_for_such_a_document_and_says_why() {
    let f=Fixture::new().await;
    let answer_of=|rid: &'static str| {
        let commands=f.commands.clone();
        async move {
            for _ in 0..200 {
                if let Some(v)=commands.lock().unwrap().iter().find(|v| v["params"]["requestId"]==rid) { return (v["method"].as_str().unwrap().to_string(),v["params"]["errorReason"].clone()); }
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            panic!("{rid} was never answered");
        }
    };
    let go=("Fetch.continueRequest".to_string(),Value::Null);
    let no=("Fetch.failRequest".to_string(),json!("Aborted"));
    let row=|id: &str| f.cr.list("app").into_iter().find(|r| r["id"]==id).unwrap();

    // Any other page: nothing is looked at, wherever it goes.
    let (free,_)=f.create("about:blank").await;
    assert!(!f.cr.has_blocked.load(Ordering::Relaxed));
    f.cr.auto_event("test-engine",Store::Personal,&document_asked_for("session","target","r-0","Document","http://192.168.1.1/"));
    assert_eq!(answer_of("r-0").await,go);
    assert_eq!(row(&free).get("stayedOut"),None);
    f.lifecycle("close",&free,None).await.unwrap();

    let rule=StayOut::parse(&json!({"stayOut":{"ownNetwork":true,"sites":["blocked.example"]}})).unwrap();
    let (id,_)=f.cr.create_staying_out(&f.browser.launch,"app",&Context::default(),Store::Personal,"pane-1","about:blank",(400,300),1.0,false,82,false,rule,false).await.unwrap();
    assert!(f.cr.has_blocked.load(Ordering::Relaxed));
    for (rid,frame,kind,url,want) in [
        ("r-1","target","Document","https://shop.example/a",&go),
        ("r-2","inner","Document","https://ads.blocked.example/",&no),
        ("r-3","target","Image","http://192.168.1.1/logo.png",&go),
    ] {
        f.cr.auto_event("test-engine",Store::Personal,&document_asked_for("session",frame,rid,kind,url));
        assert_eq!(&answer_of(rid).await,want,"{url}");
        assert_eq!(row(&id).get("stayedOut"),None,"only the page itself counts, not a frame in it");
    }
    f.cr.auto_event("test-engine",Store::Personal,&document_asked_for("session","target","r-4","Document","http://192.168.1.1/"));
    assert_eq!(answer_of("r-4").await,no);
    assert_eq!(row(&id)["stayedOut"],"ownNetwork");
    f.cr.auto_event("test-engine",Store::Personal,&document_asked_for("session","target","r-5","Document","https://blocked.example/x"));
    assert_eq!(answer_of("r-5").await,no);
    assert_eq!(row(&id)["stayedOut"],"site");
    f.lifecycle("close",&id,None).await.unwrap();
    assert!(!f.cr.has_blocked.load(Ordering::Relaxed),"nothing is left to hold back for");
}

#[tokio::test]
async fn a_stay_out_that_is_not_understood_opens_no_page() {
    let f=Fixture::new().await;
    let bad=json!({"url":"about:blank","bounds":{"x":0,"y":0,"w":10,"h":10},"viewInstance":"pane-1","stayOut":{"network":true}});
    assert_eq!(f.route(Actor::App{app_id:"app".into()},"app","create",bad).await.unwrap_err().code,ErrorCode::InvalidInput);
}

fn media_report(session: &str, ctx: i64, bind: &str, payload: Value) -> CdpEvent {
    CdpEvent{received_at:Instant::now(),method:"Runtime.bindingCalled".into(),session_id:Some(session.into()),
        params:json!({"name":format!("{bind}_media"),"payload":payload.to_string(),"executionContextId":ctx}),raw_frame:None}
}

/// The `sharing` events the page has sent so far, as their values.
fn sharing_events(events: &mut tokio::sync::broadcast::Receiver<Arc<mini_contract::Event>>) -> Vec<Value> {
    std::iter::from_fn(|| events.try_recv().ok()).filter(|e| e.payload["event"]=="sharing").map(|e| e.payload["sharing"].clone()).collect()
}

/// A page with one reported document (context 4) and a subscription to its events.
async fn sharing_page() -> (Fixture,String,Tab,tokio::sync::broadcast::Receiver<Arc<mini_contract::Event>>) {
    let f=Fixture::new().await;
    let events=f.host.state.events.subscribe();
    let (id,_)=f.create("about:blank").await;
    let tab=f.cr.tab_of(&id,"app").unwrap();
    f.cr.auto_event("test-engine",Store::Personal,&context_created(&tab.session,4,"main",""));
    (f,id,tab,events)
}

#[tokio::test]
async fn a_sharing_report_marks_the_page_and_a_clear_unmarks_it_one_event_each_way() {
    let (f,id,tab,mut events)=sharing_page().await;
    let bind=tab.auto.bind.clone();
    let report=|ctx,on:bool| f.cr.auto_event("test-engine",Store::Personal,&media_report(&tab.session,ctx,&bind,json!({"sharing":on})));
    assert!(report(4,true));
    assert!(report(4,true), "a repeated report is answered too");
    assert_eq!(sharing_events(&mut events),vec![json!(true)], "one event, not two");
    assert!(report(4,false));
    assert_eq!(sharing_events(&mut events),vec![json!(false)]);
    assert!(report(4,false));
    assert!(sharing_events(&mut events).is_empty(), "no event when the state did not change");
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn a_page_stays_marked_while_another_document_still_shares() {
    let (f,id,tab,mut events)=sharing_page().await;
    let bind=tab.auto.bind.clone();
    for ctx in [4,5] { f.cr.auto_event("test-engine",Store::Personal,&media_report(&tab.session,ctx,&bind,json!({"sharing":true}))); }
    assert_eq!(sharing_events(&mut events),vec![json!(true)], "the second document changes nothing");
    f.cr.auto_event("test-engine",Store::Personal,&media_report(&tab.session,4,&bind,json!({"sharing":false})));
    assert!(sharing_events(&mut events).is_empty(), "still shared by the other document");
    f.cr.auto_event("test-engine",Store::Personal,&media_report(&tab.session,5,&bind,json!({"sharing":false})));
    assert_eq!(sharing_events(&mut events),vec![json!(false)]);
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn a_destroyed_context_a_cleared_session_or_a_detached_child_clears_its_share() {
    let (f,id,tab,mut events)=sharing_page().await;
    let bind=tab.auto.bind.clone();
    let share=|session:&str,ctx| f.cr.auto_event("test-engine",Store::Personal,&media_report(session,ctx,&bind,json!({"sharing":true})));
    let event=|method:&str,session:&str,params:Value| CdpEvent{received_at:Instant::now(),method:method.into(),session_id:Some(session.into()),params,raw_frame:None};
    share(&tab.session,4);
    f.cr.auto_event("test-engine",Store::Personal,&event("Runtime.executionContextDestroyed",&tab.session,json!({"executionContextId":4})));
    assert_eq!(sharing_events(&mut events),vec![json!(true),json!(false)], "a navigating document stops sharing with its context");
    share(&tab.session,4);
    f.cr.auto_event("test-engine",Store::Personal,&event("Runtime.executionContextsCleared",&tab.session,json!({})));
    assert_eq!(sharing_events(&mut events),vec![json!(true),json!(false)], "a reload clears every context");
    // An out-of-process iframe's session that goes away takes its share with it.
    f.cr.auto_event("test-engine",Store::Personal,&event("Target.attachedToTarget",&tab.session,json!({"sessionId":"child","targetInfo":{"targetId":"t-child","type":"iframe"},"waitingForDebugger":false})));
    share("child",9);
    f.cr.auto_event("test-engine",Store::Personal,&event("Target.detachedFromTarget",&tab.session,json!({"sessionId":"child"})));
    assert_eq!(sharing_events(&mut events),vec![json!(true),json!(false)]);
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn a_report_without_a_known_context_or_with_a_non_boolean_value_changes_nothing() {
    let (f,id,tab,mut events)=sharing_page().await;
    let bind=tab.auto.bind.clone();
    for payload in [json!({"sharing":"yes"}),json!({"sharing":1}),json!({"sharing":null}),json!({})] {
        f.cr.auto_event("test-engine",Store::Personal,&media_report(&tab.session,4,&bind,payload));
    }
    let mut no_context=media_report(&tab.session,4,&bind,json!({"sharing":true}));
    no_context.params["executionContextId"]=Value::Null;
    assert!(f.cr.auto_event("test-engine",Store::Personal,&no_context), "still answered, so it is not taken for an app's binding");
    assert!(sharing_events(&mut events).is_empty());
    f.lifecycle("close",&id,None).await.unwrap();
}

#[tokio::test]
async fn an_audible_report_still_works_beside_the_sharing_state() {
    let (f,id,tab,mut events)=sharing_page().await;
    let bind=tab.auto.bind.clone();
    f.cr.auto_event("test-engine",Store::Personal,&media_report(&tab.session,4,&bind,json!({"audible":true})));
    let heard:Vec<Value>=std::iter::from_fn(|| events.try_recv().ok()).filter(|e| e.payload["event"]=="audible").map(|e| e.payload["audible"].clone()).collect();
    assert_eq!(heard,vec![json!(true)]);
    f.cr.auto_event("test-engine",Store::Personal,&media_report(&tab.session,4,&bind,json!({"sharing":true})));
    assert_eq!(sharing_events(&mut events),vec![json!(true)], "sharing leaves the audible state alone");
    f.lifecycle("close",&id,None).await.unwrap();
}
