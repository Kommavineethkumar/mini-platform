//! `web.data` (webdata.rs) from end to end: the bundled Browser's own worker reads made-up sites through the host's real path, for
//! apps that hold the capability. What is checked is the host's side: who may read what, one read for all, watching, and the refusals.

use futures_util::StreamExt;
use mini_contract::{BoxFuture, CapCall, CapOutput, Capability, MiniResult, SideEffect};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Write;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const BROWSER: &str = "dev.mini.browser";
const PAGE: &str = "https://rates.example/today";

/// The web: what each address says, and what was asked for.
#[derive(Default)]
struct Web {
    pages: Mutex<HashMap<String, (u16, String)>>,
    asked: Mutex<Vec<String>>,
}
struct Fetch(Arc<Web>);
impl Capability for Fetch {
    fn id(&self) -> &'static str {
        "net.fetch"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["request"]
    }
    fn op_side_effect(&self, _: &str) -> SideEffect {
        SideEffect::None
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        let web = self.0.clone();
        Box::pin(async move {
            let url = call.args["url"].as_str().unwrap_or_default().to_string();
            assert!(!call.args["headers"].to_string().to_lowercase().contains("cookie"), "signed in nowhere");
            web.asked.lock().unwrap().push(url.clone());
            if let Ok(base) = std::env::var("MINI_SPEED_SITE") {
                let at = url.replace("https://rates.example", &base);
                let (status, kind, body) = tokio::task::spawn_blocking(move || {
                    let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
                    let mut r = a.get(&at).call().unwrap();
                    let kind = r.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
                    (r.status().as_u16(), kind, r.body_mut().read_to_string().unwrap_or_default())
                })
                .await
                .unwrap();
                return Ok(CapOutput::Json(json!({ "status": status, "url": url, "headers": { "content-type": kind }, "size": body.len(), "body": body })));
            }
            // Long enough for others to ask meanwhile.
            tokio::time::sleep(Duration::from_millis(60)).await;
            let (status, body) = web.pages.lock().unwrap().get(&url).cloned().unwrap_or((404, String::new()));
            let kind = if body.starts_with(['{', '[']) { "application/json" } else { "text/html" };
            Ok(CapOutput::Json(json!({ "status": status, "url": url, "headers": { "content-type": kind }, "size": body.len(), "body": body })))
        })
    }
}

fn rates(euro: &str) -> String {
    let row = |n: &str, r: &str| format!("<tr><td>{n}</td><td>{r}</td></tr>");
    let rows: String = [("Indian rupee", "84.91"), ("Euro", euro), ("Pound", "0.7912"), ("Yen", "151.20"), ("Dirham", "3.6725"), ("Krona", "10.92")].iter().map(|(n, r)| row(n, r)).collect();
    format!("<html lang=en><head><title>Money today</title></head><body><h1>What one dollar buys around the world today</h1><p>These are the middle rates of the morning, for people who send money home or travel, and not a price that any bank has to give you.</p><h2>Exchange rates</h2><table><tr><th>Currency</th><th>Rate</th></tr>{rows}</table></body></html>")
}

struct T {
    dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
    web: Arc<Web>,
}

async fn http(method: &str, url: String, token: String, body: Value) -> (u16, Value) {
    let method = method.to_string();
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(60))).build().into();
        let auth = format!("Bearer {token}");
        let mut r = match method.as_str() {
            "GET" => a.get(&url).header("Authorization", &auth).call().unwrap(),
            "DELETE" => a.delete(&url).header("Authorization", &auth).call().unwrap(),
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
        let web = Arc::new(Web::default());
        web.pages.lock().unwrap().insert(PAGE.into(), (200, rates("0.9231")));
        let dir = tempfile::tempdir().unwrap();
        let mut caps: Vec<Arc<dyn Capability>> = mini_host::default_capabilities().into_iter().filter(|c| c.id() != "net.fetch").collect();
        caps.push(Arc::new(Fetch(web.clone())));
        let host = HostBuilder::new(dir.path().join("profile"))
            .memory_keystore()
            .port(0)
            .capabilities(caps)
            .ui_dir(None)
            .worker(Arc::new(mini_runtime::QuickJsExecutor::default()))
            .build()
            .unwrap()
            .serve()
            .await
            .unwrap();
        let shell = host.shell_token.clone();
        let t = T { dir, host, shell, web };
        let bytes = mini_host::apps::local_package_bytes(BROWSER).expect("build the apps first: node tools/build-js.mjs");
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
        let m: Value = serde_json::from_reader(zip.by_name("manifest.json").unwrap()).unwrap();
        let grants = m["capabilities"].as_array().unwrap().iter().map(|c| c["id"].clone()).collect();
        t.install(BROWSER, &bytes, grants).await;
        t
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
    /// An app with `caps`, and its token.
    async fn app(&self, id: &str, caps: &[&str]) -> String {
        let m = json!({
            "schema": "mini.app/v1", "id": id, "name": id.rsplit('.').next(), "version": "1.0.0", "publisher": { "id": "test", "name": "Test" },
            "entry": { "ui": "ui/index.html" }, "views": [{ "id": "main", "title": "Main", "slots": ["pane"] }], "actions": [],
            "capabilities": caps.iter().map(|c| json!({ "id": c, "reason": "test" })).collect::<Vec<_>>(),
        });
        let mut out = std::io::Cursor::new(Vec::new());
        let mut zip = zip::ZipWriter::new(&mut out);
        for (p, c) in [("manifest.json", m.to_string()), ("ui/index.html", "<p>x</p>".into())] {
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
    /// The person saves the rates of the page in the Browser.
    async fn saved(&self) -> Value {
        let act = |id: &str, input: Value| json!({ "action": id, "input": input, "waitMs": 0 });
        let (st, r) = self.go("POST", "/api/v1/actions/invoke", &self.shell, act("browser.sitedata.look.v1", json!({ "url": PAGE }))).await;
        assert_eq!(st, 200, "{r}");
        let (st, r) = self.go("POST", "/api/v1/actions/invoke", &self.shell, act("browser.sitedata.save.v1", json!({ "look": r["output"]["look"], "set": 0, "every": 5 }))).await;
        assert_eq!(st, 200, "{r}");
        r["output"]["source"].clone()
    }
    async fn data(&self, token: &str, op: &str, args: Value) -> (u16, Value) {
        self.go("POST", &format!("/api/v1/cap/web.data/{op}"), token, args).await
    }
    fn later(&self, token: &str, op: &str, args: Value) -> tokio::task::JoinHandle<(u16, Value)> {
        tokio::spawn(http("POST", format!("{}/api/v1/cap/web.data/{op}", self.host.url()), token.into(), args))
    }
    async fn events(&self, token: &str) -> tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>> {
        let (mut ws, _) = tokio_tungstenite::connect_async(format!("ws://{}/api/v1/events?token={token}", self.host.addr)).await.unwrap();
        assert!(ws.next().await.unwrap().unwrap().to_string().contains("hello"));
        ws
    }
    /// Make the call, answer the one question it raises, and give the question and what came of the call.
    async fn answered(&self, token: &str, args: Value, decision: &str) -> (Value, (u16, Value)) {
        let mut ws = self.events(&self.shell).await;
        let call = self.later(token, "read", args);
        let ev = event(&mut ws, |e| e["type"] == "request.created").await;
        let (st, r) = self.go("POST", &format!("/api/v1/requests/{}/decide", ev["request"]["id"].as_str().unwrap()), &self.shell, json!({ "decision": decision })).await;
        assert_eq!(st, 200, "{r}");
        (ev["request"].clone(), call.await.unwrap())
    }
    fn asked(&self) -> Vec<String> {
        std::mem::take(&mut *self.web.asked.lock().unwrap())
    }
    fn page(&self, status: u16, body: String) {
        self.web.pages.lock().unwrap().insert(PAGE.into(), (status, body));
    }
}

async fn event<S>(ws: &mut S, pred: impl Fn(&Value) -> bool) -> Value
where
    S: futures_util::Stream<Item = Result<tokio_tungstenite::tungstenite::Message, tokio_tungstenite::tungstenite::Error>> + Unpin,
{
    let until = tokio::time::Instant::now() + Duration::from_secs(20);
    loop {
        let m = tokio::time::timeout_at(until, ws.next()).await.expect("no such event").unwrap().unwrap();
        if let tokio_tungstenite::tungstenite::Message::Text(t) = m {
            let v: Value = serde_json::from_str(t.as_str()).unwrap();
            if pred(&v) {
                return v;
            }
        }
    }
}
fn why(r: &Value) -> &str {
    r["error"]["detail"]["reason"].as_str().or(r["error"]["code"].as_str()).unwrap_or("")
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_app_reads_only_what_the_person_said_yes_to_and_each_app_is_asked_for() {
    let t = T::start().await;
    let id = t.saved().await["id"].clone();
    let (one, two, bare) = (t.app("dev.test.one", &["web.data"]).await, t.app("dev.test.two", &["web.data"]).await, t.app("dev.test.bare", &["storage.kv"]).await);

    // Without the capability there is no question at all.
    let (st, r) = t.data(&bare, "read", json!({ "source": id })).await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("capability_not_declared")), "{r}");
    // An app learns nothing of what the person saved, and guessing tells it no more.
    assert_eq!(t.data(&one, "list", json!({})).await, (200, json!({ "sources": [] })));
    assert_eq!(t.data(&one, "read", json!({ "source": "d_aaaaaaaaaaaa" })).await.0, 404);

    // The question names the data and the site. A no is a no, and is not put again a moment later.
    let (req, (st, r)) = t.answered(&one, json!({ "source": id }), "deny").await;
    assert_eq!((st, r["error"]["code"].as_str()), (403, Some("request_denied")), "{r}");
    assert_eq!(req["summary"], "one wants to read “Exchange rates” from rates.example");
    let card = &req["detail"]["card"];
    assert_eq!((&card["title"], &card["undo"]["text"], &req["risk"]), (&json!("Read “Exchange rates” from rates.example"), &json!("Read only"), &json!("low")));
    let started = Instant::now();
    let (st, r) = t.data(&one, "read", json!({ "source": id })).await;
    assert_eq!((st, why(&r)), (403, "said_no"));
    assert!(started.elapsed() < Duration::from_secs(5), "nobody was asked");

    // A yes for one app is not a yes for another.
    let (_, (st, r)) = t.answered(&two, json!({ "source": id }), "allow_always").await;
    assert_eq!(st, 200, "{r}");
    assert_eq!(r["rows"][1], json!({ "currency": "Euro", "rate": 0.9231 }));
    assert_eq!(why(&t.data(&one, "read", json!({ "source": id })).await.1), "said_no");
    assert_eq!(t.data(&two, "list", json!({})).await.1["sources"][0]["id"], id);

    // The yes is on the person's list like any other, and ends when they take it back there.
    let (_, grants) = t.go("GET", "/api/v1/grants", &t.shell, Value::Null).await;
    let g = grants.as_array().or(grants["grants"].as_array()).unwrap().iter().find(|g| g["capability"] == "web.data.source" && g["appId"] == "dev.test.two").unwrap_or_else(|| panic!("{grants}")).clone();
    assert_eq!((g["constraints"]["site"].as_str(), g["constraints"]["name"].as_str()), (Some("rates.example"), Some("Exchange rates")));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn many_askers_are_one_visit_and_the_second_answer_costs_nothing() {
    let t = T::start().await;
    let id = t.saved().await["id"].clone();
    let app = t.app("dev.test.one", &["web.data"]).await;
    t.answered(&app, json!({ "source": id }), "allow_always").await;

    // The Browser's own saved rows, then ten at once for something new.
    t.asked();
    for _ in 0..20 {
        assert_eq!(t.data(&app, "read", json!({ "source": id })).await.0, 200);
    }
    assert!(t.asked().is_empty(), "what is new enough is not asked for again");
    // The person takes the rows away and asks: everything held is old.
    let carried = json!({ "name": "Rates", "page": PAGE, "every": 5, "fields": [{ "id": "currency", "name": "Currency", "kind": "text" }, { "id": "rate", "name": "Rate", "kind": "number" }],
        "ways": [{ "from": "table", "url": PAGE, "table": { "columns": ["Currency", "Rate"], "name": "Exchange rates", "header": true, "at": 0, "rows": 6, "says": [["Indian rupee", "84.91"]] }, "pick": { "currency": "Currency", "rate": "Rate" } }],
        "look": { "few": 6, "many": 6, "had": { "currency": 100, "rate": 100 }, "keys": [] } });
    let (req, (st, r)) = t.answered(&app, json!({ "source": carried }), "allow_always").await;
    assert_eq!(st, 200, "what an app carries is asked about too: {r}");
    assert_eq!(req["summary"], "one wants to read “Rates” from rates.example");
    let mut other = carried.clone();
    other["name"] = json!("Rates again");
    other["fields"][0]["name"] = json!("Money");
    t.answered(&app, json!({ "source": other }), "allow_always").await;
    other["fields"][1]["name"] = json!("Its rate");
    t.asked();
    let mut ws = t.events(&t.shell).await;
    let calls: Vec<_> = (0..10).map(|_| t.later(&app, "read", json!({ "source": other }))).collect();
    let ev = event(&mut ws, |e| e["type"] == "request.created").await;
    t.go("POST", &format!("/api/v1/requests/{}/decide", ev["request"]["id"].as_str().unwrap()), &t.shell, json!({ "decision": "allow_always" })).await;
    for c in calls {
        let (st, r) = c.await.unwrap();
        assert_eq!((st, r["rows"].as_array().map(Vec::len)), (200, Some(6)), "{r}");
    }
    assert_eq!(t.asked().iter().filter(|u| *u == PAGE).count(), 1, "ten who ask at once are one visit");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_carried_source_is_data_and_nothing_else() {
    let t = T::start().await;
    let app = t.app("dev.test.one", &["web.data"]).await;
    let good = json!({ "name": "x", "page": PAGE, "every": 5, "fields": [{ "id": "a", "name": "A", "kind": "text" }], "ways": [{ "from": "json", "url": PAGE, "rows": [], "pick": { "a": ["a"] } }] });
    for (what, bad) in [
        ("a script", json!({ "ways": [{ "from": "script", "code": "1" }] })),
        ("the person's own network", json!({ "ways": [{ "from": "json", "url": "http://192.168.1.1/", "rows": [], "pick": { "a": ["a"] } }] })),
        ("a file", json!({ "page": "file:///etc/passwd" })),
        ("a key in the address", json!({ "ways": [{ "from": "json", "url": "https://rates.example/?api_key=1", "rows": [], "pick": { "a": ["a"] } }] })),
        ("a site that is filled in", json!({ "inputs": [{ "id": "h", "name": "H", "example": "x" }], "page": "https://{h}.example/" })),
    ] {
        let mut s = good.clone();
        s.as_object_mut().unwrap().extend(bad.as_object().unwrap().clone());
        let (st, r) = t.data(&app, "read", json!({ "source": s })).await;
        assert_eq!((st, why(&r)), (400, "bad_source"), "{what}: {r}");
    }
    for (args, code) in [(json!({}), 400), (json!({ "source": 5 }), 400), (json!({ "source": "x", "input": [1] }), 400), (json!({ "source": "x", "maxAge": 0 }), 400)] {
        assert_eq!(t.data(&app, "read", args.clone()).await.0, code, "{args}");
    }
    assert!(t.asked().is_empty(), "nothing was asked for");
    // Only the Browser says that something changed.
    assert_eq!(t.data(&app, "changed", json!({ "id": "x" })).await.0, 404);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn what_the_person_refreshes_reaches_an_app_that_watches_and_only_that_one() {
    let t = T::start().await;
    let id = t.saved().await["id"].clone();
    let (app, other) = (t.app("dev.test.one", &["web.data"]).await, t.app("dev.test.two", &["web.data"]).await);
    t.answered(&app, json!({ "source": id }), "allow_always").await;
    let (mut mine, mut theirs) = (t.events(&app).await, t.events(&other).await);
    let (st, w) = t.data(&app, "watch", json!({ "source": id })).await;
    assert_eq!((st, w["data"]["rows"][1]["rate"].as_f64()), (200, Some(0.9231)), "{w}");
    let watch = w["watchId"].clone();
    assert_eq!(t.data(&other, "watch", json!({ "watchId": watch })).await.0, 404, "a watch is its app's");
    assert_eq!(t.data(&other, "unwatch", json!({ "watchId": watch })).await.1["ended"], false);
    assert_eq!(t.data(&app, "watch", json!({ "watchId": watch })).await.0, 200);

    // The person has the Browser drop what it holds: the next round reads again, once, and says that nothing is different.
    let browser = t.token(BROWSER).await;
    assert_eq!(t.data(&browser, "changed", json!({ "id": id })).await.0, 200);
    let e = event(&mut mine, |e| e["type"] == "app.event").await;
    assert_eq!((e["name"].as_str(), &e["data"]["watchId"], e["data"]["changed"].as_bool()), (Some("web.data"), &watch, Some(false)), "{e}");
    assert!(tokio::time::timeout(Duration::from_millis(300), event(&mut theirs, |e| e["type"] == "app.event")).await.is_err(), "nobody else hears of it");

    // The site is down: the rows stay, with the reason. Nothing is made up.
    t.page(503, String::new());
    let (st, r) = t.data(&app, "read", json!({ "source": id, "fresh": true })).await;
    assert_eq!((st, r["rows"].as_array().map(Vec::len)), (200, Some(6)), "{r}");

    // How it is read can be carried to another Mini: no row is in it, and it is still asked about.
    let (st, r) = t.data(&app, "describe", json!({ "source": id })).await;
    assert_eq!((st, r["recipe"]["ways"][0]["from"].as_str(), r["recipe"].get("rows")), (200, Some("table"), None), "{r}");
    assert_eq!(why(&t.data(&t.app("dev.test.three", &["web.data"]).await, "readers", json!({ "id": id })).await.1), "not_found", "who reads what is the Browser's page only");

    // Taken back in the Browser: the watch ends, and the app is told so once.
    assert_eq!(t.data(&browser, "readers", json!({ "id": id })).await.1["readers"], json!([{ "appId": "dev.test.one", "name": "one" }]));
    assert_eq!(t.data(&browser, "stop", json!({ "id": id, "appId": "dev.test.one" })).await.1["stopped"], true);
    assert_eq!(t.data(&browser, "readers", json!({ "id": id })).await.1["readers"], json!([]));
    assert_eq!(t.data(&browser, "changed", json!({ "id": id })).await.0, 200);
    let e = event(&mut mine, |e| e["type"] == "app.event" && e["data"]["ended"] == true).await;
    assert_eq!(e["data"]["watchId"], watch);
}

/// How long a read takes, for docs/design/website-data.md. Needs a site to ask: `node tools/perf/website-data/run.mjs`.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "a measurement, not a check"]
async fn speed() {
    let t = T::start().await;
    let browser = t.token(BROWSER).await;
    let said = |mut all: Vec<f64>| {
        all.sort_by(f64::total_cmp);
        json!({ "median": (all[all.len() / 2] * 10.0).round() / 10.0, "most": (all[all.len() - 1] * 10.0).round() / 10.0, "n": all.len() })
    };
    let fields = json!([{ "id": "currency", "name": "Currency", "kind": "text" }, { "id": "rate", "name": "Rate", "kind": "number" }]);
    let look = json!({ "few": 6, "many": 6, "had": { "currency": 100, "rate": 100 }, "keys": [] });
    let from = |json_way: bool, n: usize| {
        let (page, api) = (format!("https://rates.example/today?n={n}"), format!("https://rates.example/api/rates?n={n}"));
        let way = if json_way {
            json!({ "from": "json", "url": api, "rows": ["rates"], "pick": { "currency": ["currency"], "rate": ["rate"] } })
        } else {
            json!({ "from": "table", "url": page, "table": { "columns": ["Currency", "Rate"], "name": "Exchange rates", "header": true, "at": 0, "rows": 6, "says": [["Indian rupee", "84.91"]] }, "pick": { "currency": "Currency", "rate": "Rate" } })
        };
        json!({ "name": format!("Rates {n}"), "page": page, "every": 5, "fields": fields, "ways": [way], "look": look })
    };
    // The first read of all also starts the Browser's worker and reads the site's robots.txt.
    let mut out = serde_json::Map::new();
    for (what, json_way, first) in [("page text", false, 0), ("the page's own JSON", true, 5)] {
        let mut all = Vec::new();
        for n in first..first + 5 {
            let source = from(json_way, n);
            let at = Instant::now();
            let (st, r) = t.data(&browser, "read", json!({ "source": source })).await;
            all.push(at.elapsed().as_secs_f64() * 1000.0);
            assert_eq!((st, r["rows"].as_array().map(Vec::len)), (200, Some(6)), "{r}");
        }
        if first == 0 {
            out.insert("the very first".into(), json!(all.remove(0).round()));
        }
        out.insert(format!("asked of the site: {what}"), said(all));
    }
    let mut kept = Vec::new();
    for _ in 0..200 {
        let at = Instant::now();
        assert_eq!(t.data(&browser, "read", json!({ "source": from(true, 5) })).await.0, 200);
        kept.push(at.elapsed().as_secs_f64() * 1000.0);
    }
    out.insert("asked again".into(), said(kept));
    println!("SPEED {}", Value::Object(out));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "only for looking"]
async fn zz_look() {
    let web = Arc::new(Web::default());
    let dir = tempfile::tempdir().unwrap();
    let mut caps: Vec<Arc<dyn Capability>> = mini_host::default_capabilities().into_iter().filter(|c| c.id() != "net.fetch").collect();
    caps.push(Arc::new(Fetch(web.clone())));
    let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(18520).capabilities(caps)
        .ui_dir(Some("/home/claude/mini-platform/ui/shell/dist".into()))
        .worker(Arc::new(mini_runtime::QuickJsExecutor::default())).build().unwrap().serve().await.unwrap();
    let shell = host.shell_token.clone();
    let t = T { dir, host, shell, web };
    for id in ["dev.mini.browser", "dev.mini.agent", "dev.mini.dashboard", "dev.mini.builder", "dev.mini.platform", "dev.mini.island", "dev.mini.notes", "dev.mini.tables"] {
        let bytes = mini_host::apps::local_package_bytes(id).unwrap();
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
        let m: Value = serde_json::from_reader(zip.by_name("manifest.json").unwrap()).unwrap();
        let grants: Value = m["capabilities"].as_array().unwrap().iter().map(|c| c["id"].clone()).collect();
        t.install(id, &bytes, grants).await;
    }
    let other = t.app("dev.test.travelmoney", &["web.data"]).await;
    std::fs::write("/tmp/look.json", json!({ "url": t.host.url(), "shell": t.shell, "app": other }).to_string()).unwrap();
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(3000) && !std::path::Path::new("/tmp/look.stop").exists() {
        let n = started.elapsed().as_secs() / 20;
        let euro = 0.9231 + ((n * 7) % 13) as f64 / 10000.0;
        let row = |a: &str, b: String, c: &str| format!("<tr><td>{a}</td><td>{b}</td><td>{c}</td></tr>");
        let rows = [("Indian rupee", 84.91 + (n % 5) as f64 / 100.0, "+0.12%"), ("Euro", euro, "-0.05%"), ("British pound", 0.7912, "+0.01%"), ("Japanese yen", 151.2 + (n % 7) as f64 / 10.0, "+0.31%"), ("UAE dirham", 3.6725, "0.00%"), ("Swedish krona", 10.92, "-0.18%"), ("Singapore dollar", 1.3512, "+0.04%")];
        let body: String = rows.iter().map(|(a, b, c)| row(a, format!("{b:.4}"), c)).collect();
        t.page(200, format!("<html lang=en><head><title>What a dollar buys today</title></head><body><h1>What a dollar buys today</h1><p>The middle rates of the morning, for people who send money home and want to know what it is worth when it gets there. They change with the markets through the day, so look again before you send.</p><h2>Exchange rates</h2><table><thead><tr><th>Currency</th><th>Rate</th><th>Today</th></tr></thead><tbody>{body}</tbody></table><p>{}</p></body></html>", "Words about money and where it goes. ".repeat(60)));
        t.web.pages.lock().unwrap().insert("https://jobs.example/open".into(), (200, format!("<html lang=en><head><title>Open jobs at Harbor Hall</title></head><body><h1>Open jobs at Harbor Hall</h1><p>We look for people who like people. Write to us about any of these, whatever your papers say, and we will answer within the week.</p><ul class=jobs>{}</ul><p>{}</p></body></html>", [("Stage hand", "Evenings", "€18.50"), ("Lights", "Full time", "€24.00"), ("Front of house", "Weekends", "€16.20"), ("Bookkeeper", "Part time", "€27.40"), ("Cook", "Evenings", "€19.10")].iter().enumerate().map(|(i, (a, b, c))| format!("<li class=job><h3><a href=/open/{i}>{a}</a></h3><span class=when>{b}</span><span class=pay>{c}</span></li>")).collect::<String>(), "Working here is loud and good. ".repeat(60))));
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
}
