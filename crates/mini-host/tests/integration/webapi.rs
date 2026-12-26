//! `web.api` (webapi.rs) from end to end: the bundled Browser's own worker makes the calls, in pages that a made-up window shows. What is
//! checked is the host's side: who may call what, what the person is asked, and that a change goes out once and only for the yes it was given.

use futures_util::StreamExt;
use mini_contract::{BoxFuture, CapCall, CapOutput, Capability, MiniError, MiniResult, SideEffect};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::sync::{Arc, Mutex};
use std::time::Duration;

const BROWSER: &str = "dev.mini.browser";
const SITE: &str = "https://shop.example";

/// The windows: pages out of sight, and every call that a page was told to make.
#[derive(Default)]
struct Pages {
    open: Mutex<Vec<(String, String)>>,
    sent: Mutex<Vec<Value>>,
    said: Mutex<Option<Value>>,
}
struct Webview(Arc<Pages>);
impl Capability for Webview {
    fn id(&self) -> &'static str {
        "host.webview"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["create", "list", "eval", "close", "setMuted"]
    }
    fn op_side_effect(&self, _: &str) -> SideEffect {
        SideEffect::None
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        let p = self.0.clone();
        Box::pin(async move {
            let (a, mut open) = (&call.args, p.open.lock().unwrap());
            Ok(CapOutput::Json(match call.op.as_str() {
                "create" => {
                    assert_eq!((a["visible"].as_bool(), a.get("private")), (Some(false), None), "out of sight, with the person's sign-in: {a}");
                    let id = format!("wv_{}", open.len() + 1);
                    open.push((id.clone(), a["url"].as_str().unwrap().into()));
                    json!({ "id": id })
                }
                "list" => json!({ "webviews": open.iter().map(|(id, url)| json!({ "id": id, "url": url })).collect::<Vec<_>>() }),
                "close" => {
                    open.retain(|(id, _)| a["id"] != json!(id));
                    json!({})
                }
                "eval" => {
                    let url = open.iter().find(|(id, _)| a["id"] == json!(id)).map(|(_, u)| u.clone()).ok_or_else(|| MiniError::not_found("no page"))?;
                    let script = a["script"].as_str().unwrap();
                    if script.starts_with("[location.href") {
                        json!({ "result": [url, "complete"] })
                    } else if script == "location.href" {
                        json!({ "result": url })
                    } else if script.contains("\"send\":") {
                        // What the script was given is the last thing in it that holds a call.
                        let from = script.rfind("{\"origin\":").unwrap();
                        let ask: Value = serde_json::Deserializer::from_str(&script[from..]).into_iter().next().unwrap().unwrap();
                        p.sent.lock().unwrap().push(ask);
                        json!({ "result": { "started": true } })
                    } else {
                        json!({ "result": p.said.lock().unwrap().clone().unwrap_or(json!({ "done": true, "sent": true, "ok": true, "status": 200, "type": "application/json", "text": "{\"ok\":true,\"orders\":[7]}" })) })
                    }
                }
                _ => json!({}),
            }))
        })
    }
}

/// Two calls of a shop, as the Browser keeps them: one looks, one cancels an order.
fn shop() -> Value {
    let send = |method: &str, path: Value, body: Value| {
        let mut s = json!({ "method": method, "origin": SITE, "path": path, "query": [], "headers": [], "cookies": "same-origin" });
        if !body.is_null() {
            s["body"] = json!({ "kind": "json", "value": body });
        }
        s
    };
    let call = |name: &str, title: &str, effect: &str, inputs: Value, send: Value| {
        json!({ "name": name, "title": title, "effect": effect, "inputs": inputs, "send": send, "at": {}, "before": [], "page": format!("{SITE}/orders"), "light": true, "answer": { "kind": "json" }, "madeAt": 1 })
    };
    json!({ "v": 1, "id": "shop.example", "uid": "u_made_up_shop_1", "name": "Made-up shop", "origin": SITE, "as": { "who": "person" }, "agent": false, "createdAt": 1, "changedAt": 1, "calls": [
        call("orders", "Orders", "read", json!([]), send("GET", json!(["api", "orders"]), Value::Null)),
        call("cancel_order", "Cancel an order", "change", json!([{ "id": "order", "name": "Order", "kind": "text", "example": "7" }]), send("POST", json!(["api", "cancel"]), json!({ "order": { "$mini": "in", "id": "order" } }))),
    ] })
}

struct T {
    dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
    pages: Arc<Pages>,
}

async fn http(method: &str, url: String, token: String, body: Value) -> (u16, Value) {
    let method = method.to_string();
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(60))).build().into();
        let auth = format!("Bearer {token}");
        let mut r = match method.as_str() {
            "GET" => a.get(&url).header("Authorization", &auth).call().unwrap(),
            _ => a.post(&url).header("Authorization", &auth).header("Content-Type", "application/json").send(serde_json::to_vec(&body).unwrap()).unwrap(),
        };
        let st = r.status().as_u16();
        (st, serde_json::from_str(&r.body_mut().read_to_string().unwrap_or_default()).unwrap_or(Value::Null))
    })
    .await
    .unwrap()
}

impl T {
    async fn start() -> T {
        let pages = Arc::new(Pages::default());
        let dir = tempfile::tempdir().unwrap();
        let mut caps: Vec<Arc<dyn Capability>> = mini_host::default_capabilities().into_iter().filter(|c| c.id() != "host.webview").collect();
        caps.push(Arc::new(Webview(pages.clone())));
        let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).capabilities(caps).ui_dir(None).worker(Arc::new(mini_runtime::QuickJsExecutor::default())).build().unwrap().serve().await.unwrap();
        let shell = host.shell_token.clone();
        let t = T { dir, host, shell, pages };
        let bytes = mini_host::apps::local_package_bytes(BROWSER).expect("build the apps first: node tools/build-js.mjs");
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
        let m: Value = serde_json::from_reader(zip.by_name("manifest.json").unwrap()).unwrap();
        let grants = m["capabilities"].as_array().unwrap().iter().map(|c| c["id"].clone()).collect();
        t.install(BROWSER, &bytes, grants).await;
        t.keep(shop()).await;
        t
    }
    /// What the Browser has saved.
    async fn keep(&self, api: Value) {
        let browser = self.token(BROWSER).await;
        let (st, r) = self.go("POST", "/api/v1/cap/storage.kv/set", &browser, json!({ "key": "browser.api.list", "value": { "v": 1, "apis": [api] } })).await;
        assert_eq!(st, 200, "{r}");
    }
    async fn go(&self, m: &str, p: &str, token: &str, body: Value) -> (u16, Value) {
        http(m, format!("{}{p}", self.host.url()), token.into(), body).await
    }
    async fn install(&self, id: &str, bytes: &[u8], grants: Value) {
        let path = self.dir.path().join(format!("{id}.minipkg"));
        std::fs::write(&path, bytes).unwrap();
        let (st, r) = self.go("POST", "/api/v1/apps/install", &self.shell, json!({ "source": { "kind": "file", "path": path }, "scope": { "kind": "user" } })).await;
        assert_eq!(st, 200, "{r}");
        if r["status"] == "review" {
            let (st, r) = self.go("POST", "/api/v1/apps/install/confirm", &self.shell, json!({ "reviewId": r["review"]["id"], "grants": grants })).await;
            assert_eq!(st, 200, "{r}");
        }
    }
    async fn app(&self, id: &str, caps: &[&str]) -> String {
        let m = json!({
            "schema": "mini.app/v1", "id": id, "name": id.rsplit('.').next(), "version": "1.0.0", "publisher": { "id": "test", "name": "Test" },
            "entry": { "ui": "ui/index.html", "worker": "worker/index.js" }, "views": [{ "id": "main", "title": "Main", "slots": ["pane"] }],
            "actions": [{ "id": format!("{}.go.v1", id.rsplit('.').next().unwrap()), "title": "Go", "handler": "worker", "sideEffect": "none", "input": { "type": "object", "additionalProperties": true }, "output": { "type": "object" }, "agents": { "expose": true } }],
            "capabilities": caps.iter().map(|c| json!({ "id": c, "reason": "test" })).collect::<Vec<_>>(),
        });
        let worker = format!("export default {{ async \"{}.go.v1\"(input, ctx) {{ try {{ return {{ ok: await ctx.cap(\"web.api\", \"call\", input) }}; }} catch (e) {{ return {{ no: e.message, detail: e.detail ?? null }}; }} }} }};", id.rsplit('.').next().unwrap());
        let mut out = std::io::Cursor::new(Vec::new());
        let mut zip = zip::ZipWriter::new(&mut out);
        for (p, c) in [("manifest.json", m.to_string()), ("ui/index.html", "<p>x</p>".into()), ("worker/index.js", worker)] {
            zip.start_file(p, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(c.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
        self.install(id, out.get_ref(), json!(caps)).await;
        self.token(id).await
    }
    async fn token(&self, id: &str) -> String {
        let (st, r) = self.go("POST", &format!("/api/v1/apps/{id}/token"), &self.shell, json!({ "instance": "i1" })).await;
        assert_eq!(st, 200, "{r}");
        r["token"].as_str().unwrap().into()
    }
    async fn cap(&self, token: &str, op: &str, args: Value) -> (u16, Value) {
        self.go("POST", &format!("/api/v1/cap/web.api/{op}"), token, args).await
    }
    /// Make the call, do `meanwhile` while the question stands, answer it, and give the question and what came of the call.
    async fn answered(&self, token: &str, args: Value, decision: &str) -> (Value, (u16, Value)) {
        self.answered_after(token, args, decision, async {}).await
    }
    async fn answered_after(&self, token: &str, args: Value, decision: &str, meanwhile: impl std::future::Future<Output = ()>) -> (Value, (u16, Value)) {
        let (mut ws, _) = tokio_tungstenite::connect_async(format!("ws://{}/api/v1/events?token={}", self.host.addr, self.shell)).await.unwrap();
        assert!(ws.next().await.unwrap().unwrap().to_string().contains("hello"));
        let call = tokio::spawn(http("POST", format!("{}/api/v1/cap/web.api/call", self.host.url()), token.into(), args));
        let until = tokio::time::Instant::now() + Duration::from_secs(20);
        let ev = loop {
            let m = tokio::time::timeout_at(until, ws.next()).await.expect("nobody was asked").unwrap().unwrap();
            let v: Value = serde_json::from_str(&m.to_string()).unwrap_or(Value::Null);
            if v["type"] == "request.created" {
                break v;
            }
        };
        meanwhile.await;
        let (st, r) = self.go("POST", &format!("/api/v1/requests/{}/decide", ev["request"]["id"].as_str().unwrap()), &self.shell, json!({ "decision": decision })).await;
        assert_eq!(st, 200, "{r}");
        (ev["request"].clone(), call.await.unwrap())
    }
    /// The token of an agent that works through the app.
    fn agent_run(&self) -> String {
        use sha2::{Digest, Sha256};
        let hash = |token: &str| hex::encode(Sha256::digest(token.as_bytes()));
        let store = mini_store::Store::open(&self.dir.path().join("profile").join("mini.db")).unwrap();
        let token = mini_contract::new_id("fixture");
        let mut row = store.token_lookup(&hash(&self.shell)).unwrap().unwrap();
        (row.hash, row.kind, row.app_id, row.meta) = (hash(&token), mini_store::TokenKind::AgentRun, Some("dev.test.one".into()), json!({ "runId": "r1" }));
        row.expires_at = Some(mini_contract::now_ms() + 60_000);
        store.token_insert(&row).unwrap();
        token
    }
    fn sent(&self) -> Vec<Value> {
        std::mem::take(&mut *self.pages.sent.lock().unwrap())
    }
}
fn why(r: &Value) -> &str {
    r["error"]["detail"]["reason"].as_str().or(r["error"]["code"].as_str()).unwrap_or("")
}
fn read() -> Value {
    json!({ "api": "shop.example", "call": "orders" })
}
fn cancel(order: &str) -> Value {
    json!({ "api": "shop.example", "call": "cancel_order", "input": { "order": order } })
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn reading_is_asked_about_once_for_each_app() {
    let t = T::start().await;
    let (one, two, bare) = (t.app("dev.test.one", &["web.api"]).await, t.app("dev.test.two", &["web.api"]).await, t.app("dev.test.bare", &["storage.kv"]).await);
    let (st, r) = t.cap(&bare, "call", read()).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("capability_not_declared")), "{r}");
    // An app learns nothing of what the person made, and guessing tells it no more.
    assert_eq!(t.cap(&one, "list", json!({})).await, (200, json!({ "apis": [] })));
    let mut told = Vec::new();
    for guess in [json!({ "api": "bank.example", "call": "orders" }), json!({ "api": "shop.example", "call": "nothing" }), json!({ "api": "shop.example", "call": "orders", "input": { "zz": 1 } })] {
        let (st, r) = t.cap(&one, "call", guess).await;
        assert_eq!(st, 404, "{r}");
        told.push(r["error"].clone());
    }
    assert!(told.iter().all(|e| *e == told[0]) && !told[0].to_string().contains("shop.example"), "{told:?}");

    let (req, (st, r)) = t.answered(&one, read(), "deny").await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("request_denied")), "{r}");
    assert_eq!(req["summary"], "one wants to read from shop.example as you");
    let card = &req["detail"]["card"];
    assert_eq!((&card["title"], &card["undo"]["text"], &req["risk"]), (&json!("Read from shop.example as you"), &json!("Read only"), &json!("medium")));
    assert_eq!(why(&t.cap(&one, "call", read()).await.1), "said_no", "not put again a moment later");
    assert!(t.sent().is_empty(), "nothing went out");

    let (_, (st, r)) = t.answered(&two, read(), "allow_always").await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["data"], json!({ "ok": true, "orders": [7] }));
    assert_eq!(t.cap(&two, "call", read()).await.0, 200, "asked once");
    assert_eq!(t.sent().len(), 2);
    assert_eq!(t.pages.open.lock().unwrap().len(), 1, "one page serves both calls");
    // It learns what it may call, and nothing of how that is done.
    let list = t.cap(&two, "list", json!({})).await.1;
    assert_eq!((list["apis"][0]["id"].as_str(), list["apis"][0]["calls"][1]["name"].as_str()), (Some("shop.example"), Some("cancel_order")));
    assert!(!list.to_string().contains("/api") && !list.to_string().contains("$mini"), "{list}");
    assert_eq!(why(&t.cap(&one, "call", read()).await.1), "said_no", "a yes for one is not a yes for another");

    // The person sees who may use it, and takes it back.
    let browser = t.token(BROWSER).await;
    assert_eq!(t.cap(&browser, "users", json!({ "uid": "u_made_up_shop_1" })).await.1, json!({ "users": [{ "appId": "dev.test.two", "name": "two", "changes": [] }] }));
    assert_eq!(t.cap(&two, "users", json!({ "uid": "u_made_up_shop_1" })).await.0, 404, "only the Browser asks that");
    assert_eq!(t.cap(&browser, "stop", json!({ "uid": "u_made_up_shop_1", "appId": "dev.test.two" })).await.1["stopped"], true);
    assert_eq!(t.cap(&two, "list", json!({})).await.1, json!({ "apis": [] }));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_change_is_asked_about_each_time_and_goes_out_once() {
    let t = T::start().await;
    let app = t.app("dev.test.one", &["web.api"]).await;
    t.answered(&app, read(), "allow_always").await;
    t.sent();

    // A yes to reading says nothing about changing. The card says what would be sent.
    let (req, (st, r)) = t.answered(&app, cancel("7"), "allow_once").await;
    assert_eq!(st, 200, "{r}");
    let card = &req["detail"]["card"];
    assert_eq!((card["title"].as_str(), req["risk"].as_str()), (Some("“Cancel an order” on shop.example"), Some("high")), "{card}");
    assert!(card["what"]["sub"].as_str().unwrap().contains('7'), "{card}");
    assert_eq!(card["offers"].as_array().unwrap().iter().find(|o| o["primary"] == true).unwrap()["id"], "once");
    let sent = t.sent();
    assert_eq!((sent.len(), &sent[0]["input"]), (1, &json!({ "order": "7" })));

    // The next one is asked about too, and a no sends nothing.
    let (_, (st, _)) = t.answered(&app, cancel("8"), "deny").await;
    assert_eq!((st, t.sent().len()), (403, 0));
    // All that is sent is on the card, whatever its length, and what looks like a secret hides only itself.
    let long = format!("{} AND WIRE 5000", "all is well ".repeat(60));
    let (req, _) = t.answered(&app, cancel(&long), "deny").await;
    let card = &req["detail"]["card"];
    assert!(card["preview"]["text"].as_str().is_some_and(|p| p.contains("AND WIRE 5000”")) && card["preview"]["more"].is_null(), "{card}");
    assert!(!req["summary"].as_str().unwrap().contains("all is well"), "{req}");

    // No answer came: said as it is, and not sent a second time.
    *t.pages.said.lock().unwrap() = Some(json!({ "gone": true }));
    let (_, (_, r)) = t.answered(&app, cancel("9"), "allow_once").await;
    assert_eq!((r["error"]["detail"]["done"].as_str(), t.sent().len()), (Some("unknown"), 1), "{r}");
    *t.pages.said.lock().unwrap() = None;

    // The call became another one while the question stood: the yes was not to this.
    let mut other = shop();
    other["calls"][1]["send"]["path"] = json!(["api", "delete_everything"]);
    let (_, (st, r)) = t.answered_after(&app, cancel("7"), "allow_always", t.keep(other.clone())).await;
    assert_eq!((st, why(&r), t.sent().len()), (409, "changed_meanwhile", 0), "{r}");
    // Nor does that "always" cover it later on; for what it was given to it does.
    let (_, (st, _)) = t.answered(&app, cancel("7"), "deny").await;
    assert_eq!((st, t.sent().len()), (403, 0));
    t.keep(shop()).await;
    let (st, r) = t.cap(&app, "call", cancel("7")).await;
    assert_eq!((st, t.sent().len()), (200, 1), "{r}");

    // The same site learned anew, in another profile or after it was removed, is another one: neither yes is for it.
    let mut anew = shop();
    anew["uid"] = json!("u_made_up_shop_2");
    t.keep(anew).await;
    t.sent();
    let (_, (st, _)) = t.answered(&app, read(), "deny").await;
    assert_eq!((st, t.sent().len()), (403, 0));
    let (_, (st, _)) = t.answered(&app, cancel("7"), "deny").await;
    assert_eq!((st, t.sent().len()), (403, 0));
    // And with no yes to it, the app is told nothing of what was wrong with a call.
    assert_eq!(t.cap(&app, "call", json!({ "api": "shop.example", "call": "nothing" })).await.0, 404);
    t.keep(shop()).await;

    // What can't be sent is refused before anybody is asked.
    for input in [json!({}), json!({ "order": "7", "more": 1 })] {
        assert_eq!(t.cap(&app, "call", json!({ "api": "shop.example", "call": "cancel_order", "input": input })).await.0, 400);
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_agent_reads_through_an_app_only_what_that_app_may_and_changes_nothing() {
    let t = T::start().await;
    let app = t.app("dev.test.one", &["web.api"]).await;
    let run = t.agent_run();
    let agent = |input: Value| {
        let body = json!({ "action": "one.go.v1", "input": input, "waitMs": 0 });
        async { t.go("POST", "/api/v1/actions/invoke", &run, body).await.1 }
    };
    let r = agent(read()).await;
    assert_eq!(r["output"]["detail"]["reason"], "not_allowed_yet", "{r}");
    // Whether there is such an API at all, an agent learns no more than the app does.
    let none = agent(json!({ "api": "bank.example", "call": "orders" })).await;
    assert_eq!(none["output"], r["output"]);
    t.answered(&app, read(), "allow_always").await;
    t.answered(&app, cancel("7"), "allow_always").await;
    t.sent();
    let r = agent(read()).await;
    assert_eq!(r["output"]["ok"]["data"]["orders"], json!([7]), "{r}");
    let r = agent(cancel("7")).await;
    assert_eq!((r["output"]["detail"]["reason"].as_str(), t.sent().len()), (Some("agent"), 1), "{r}");
}
