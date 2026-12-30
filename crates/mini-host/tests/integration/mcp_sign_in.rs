//! Signing in to a server through its own web page, on a real host with a small sign-in service of our own
//! (`tools/fixtures/mcp/fake_sign_in.py`): what the person is shown, where the keys go, how they are renewed, a tool that wants
//! more access, and signing out. The service checks each step as a strict one would. Nothing outside this computer is asked.
use super::mcp_connect::{said, web, Web, T};
use serde_json::{json, Value};
use std::time::Duration;

/// A plain GET: (status, `Location`, body). Redirects are left to the caller, as the browser's own step.
async fn get(url: &str) -> (u16, String, String) {
    let url = url.to_string();
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).max_redirects(0).proxy(None).timeout_global(Some(Duration::from_secs(20))).build().into();
        let mut r = a.get(&url).call().unwrap();
        let to = r.headers().get("location").and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
        (r.status().as_u16(), to, r.body_mut().read_to_string().unwrap_or_default())
    })
    .await
    .unwrap()
}

struct Service(Web, String);
impl Service {
    fn start(era: &str) -> Service {
        let w = web(&["--era", era, "--sign-in"]);
        let origin = w.1.trim_end_matches("/mcp").to_string();
        Service(w, origin)
    }
    fn url(&self) -> &str {
        &self.0 .1
    }
    async fn set(&self, q: &str) {
        assert_eq!(get(&format!("{}/control?{q}", self.1)).await.0, 200);
    }
    async fn seen(&self) -> Value {
        serde_json::from_str(&get(&format!("{}/seen", self.1)).await.2).unwrap()
    }
    async fn asked(&self, what: &str) -> Vec<Value> {
        self.seen().await["asked"].as_array().unwrap().iter().filter(|a| a[0] == what).map(|a| a[1].clone()).collect()
    }
}

impl T {
    async fn begin(&self, body: Value) -> (u16, Value) {
        self.sh("POST", "/api/v1/mcp/servers/fake/sign-in", Some(body)).await
    }
    async fn step(&self, id: &Value) -> Value {
        for _ in 0..100 {
            let (st, v) = self.sh("GET", &format!("/api/v1/mcp/servers/fake/sign-in/{}", id.as_str().unwrap()), None).await;
            assert_eq!(st, 200, "{v}");
            if v["state"] == "done" || v["state"] == "failed" {
                return v;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("the sign-in never ended");
    }
    /// The person's whole part: Sign in, yes on the service's page, back to Mini.
    async fn sign_in(&self, body: Value) -> Value {
        let (st, b) = self.begin(body).await;
        assert_eq!(st, 200, "{b}");
        let (st, back, _) = get(b["page"].as_str().unwrap()).await;
        assert_eq!(st, 302, "{b}");
        let (st, _, page) = get(&back).await;
        assert!(st == 200 && page.contains("Signed in to fake"), "{page}");
        assert_eq!(self.step(&b["id"]).await["state"], "done");
        b
    }
    async fn server(&self) -> Value {
        let (_, v) = self.sh("GET", "/api/v1/mcp/servers", None).await;
        v["servers"].as_array().unwrap().iter().find(|s| s["name"] == "fake").cloned().unwrap_or_default()
    }
    async fn wanted(&self) -> Value {
        let (st, r) = self.sh("POST", "/api/v1/mcp/servers/fake/start", None).await;
        assert!(st >= 400 && r["error"]["detail"]["reason"] == "needs_sign_in", "{st} {r}");
        r
    }
    /// Everything Mini keeps in the open: its file, its database and its activity.
    fn in_the_open(&self) -> String {
        let p = self.dir.path().join("profile");
        ["mcp.json", "mini.db", "mini.db-wal"].iter().filter_map(|f| std::fs::read(p.join(f)).ok()).map(|b| String::from_utf8_lossy(&b).to_string()).collect()
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_person_signs_in_on_the_services_page_and_out_again() {
    let t = T::start().await;
    let agent = t.agent().await;
    for era in ["older", "modern"] {
        let s = Service::start(era);
        t.add(json!({ "url": s.url() })).await;
        // Nothing is asked of the service before the person allowed the address.
        let (st, r) = t.begin(json!({})).await;
        assert!(st >= 400 && r["error"]["detail"]["reason"] == "needs_consent", "{r}");
        t.wanted().await;
        assert_eq!((t.server().await["status"].clone(), t.server().await["signIn"].clone()), (json!("needs_sign_in"), json!({ "state": "needed", "ended": false })), "{era}");

        // What is asked for is shown before anything opens, and it is what the server named, no more.
        let (st, b) = t.begin(json!({})).await;
        assert_eq!(st, 200, "{b}");
        assert_eq!((&b["scopes"], &b["host"]), (&json!(["read", "offline_access"]), &json!(s.1.trim_start_matches("http://"))));
        // The service's own page, and a no there.
        let (st, _, page) = get(b["page"].as_str().unwrap()).await;
        assert!(st == 200 && page.contains("Mini wants to use Test service"), "{page}");
        let (_, back, _) = get(&b["page"].as_str().unwrap().replace("/authorize", "/no")).await;
        assert!(get(&back).await.2.contains("You said no on its page"));
        assert_eq!(t.step(&b["id"]).await["reason"], "sign_in_denied");
        t.wanted().await;

        s.set("yes=1").await;
        t.sign_in(json!({})).await;
        assert_eq!(t.press_start().await["status"], "running", "{era}");
        let now = t.server().await;
        assert_eq!((&now["signIn"]["state"], &now["signIn"]["scopes"]), (&json!("in"), &json!(["read"])), "what it gave, not what was asked: {now}");
        let (_, r) = t.person_calls("mcp.fake.echo", json!({ "text": "hi" })).await;
        assert_eq!(said(&r), "echo: hi", "{r}");
        assert!(t.listed(&agent, json!({})).await.iter().any(|a| a == "mcp.fake.echo"));
        assert_eq!(s.asked("register").await.len(), 2, "each sign-in that starts from nothing makes itself known");

        // The keys are in the Vault and nowhere else, and it says whose they are.
        let (_, items) = t.sh("GET", "/api/v1/vault/items", None).await;
        assert_eq!(items.as_array().unwrap().iter().filter(|i| i["kind"] == "portal_token").count(), 1, "{items}");
        let open = t.in_the_open();
        assert!(!open.contains("key-") && !open.contains("last-"), "a key lies in the open");

        // Out again: the keys stop working there, leave the Vault, and the agent has no tools of it.
        let (st, v) = t.sh("POST", "/api/v1/mcp/servers/fake/sign-out", None).await;
        assert!(st == 200 && v["told"] == true, "{v}");
        assert_eq!((s.seen().await["keys"].clone(), s.seen().await["lasting"].clone()), (json!(0), json!(0)));
        let (_, items) = t.sh("GET", "/api/v1/vault/items", None).await;
        assert_eq!(items, json!([]));
        assert_eq!(t.server().await["status"], "needs_sign_in");
        let left = t.listed(&agent, json!({ "connect": true })).await;
        assert_eq!(left.iter().filter(|a| a.starts_with("mcp.fake.")).collect::<Vec<_>>(), ["mcp.fake.mini_connect"], "only the way to look again");
        let r = t.agent_calls(&agent, "mcp.fake.mini_connect", json!({})).await;
        assert!(r.to_string().contains("Sign in to fake first"), "{r}");
        t.sh("DELETE", "/api/v1/mcp/servers/fake", None).await;
    }
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn keys_are_renewed_once_and_a_sign_in_that_ended_is_asked_for_again() {
    let t = T::start().await;
    let s = Service::start("modern");
    s.set("yes=1&lasts=1").await;
    t.add(json!({ "url": s.url() })).await;
    t.wanted().await;
    t.sign_in(json!({})).await;
    // A key about to end is renewed before it is used, once, whoever asks at the same time.
    s.set("lasts=3600").await;
    tokio::time::sleep(Duration::from_millis(800)).await;
    let calls = futures_util::future::join_all((0..4).map(|_| t.person_calls("mcp.fake.echo", json!({ "text": "x" })))).await;
    assert!(calls.iter().all(|(_, r)| said(r) == "echo: x"), "{calls:?}");
    let renewals = |a: Vec<Value>| a.iter().filter(|q| q["grant_type"] == "refresh_token").count();
    assert_eq!(renewals(s.asked("token").await), 1);
    // A key taken back early: a new one is fetched, and the call that only reads is sent again.
    s.set("forget=1").await;
    t.sh("PUT", "/api/v1/mcp/servers/fake", Some(json!({ "url": s.url(), "sideEffect": "none" }))).await;
    let (_, r) = t.person_calls("mcp.fake.echo", json!({ "text": "y" })).await;
    assert_eq!(said(&r), "echo: y", "{r}");
    assert_eq!(renewals(s.asked("token").await), 2);
    // The person took Mini off the service's own page: the sign-in is over, and Mini says so.
    s.set("end=1").await;
    t.sh("POST", "/api/v1/mcp/servers/fake/stop", None).await;
    let r = t.wanted().await;
    assert!(r["error"]["message"].as_str().unwrap().contains("Sign in to fake first"), "{r}");
    assert_eq!(t.server().await["signIn"], json!({ "state": "needed", "ended": true }));
    // It has forgotten Mini too: its page says so, and the next try makes Mini known again.
    s.set("strangers=1").await;
    let (_, b) = t.begin(json!({})).await;
    assert_eq!(get(b["page"].as_str().unwrap()).await.0, 400);
    t.sign_in(json!({})).await;
    assert_eq!(t.press_start().await["status"], "running");
    let (_, items) = t.sh("GET", "/api/v1/vault/items", None).await;
    assert_eq!(items.as_array().unwrap().len(), 1, "the old keys are gone: {items}");
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_tool_that_wants_more_access_waits_for_the_person() {
    let t = T::start().await;
    let s = Service::start("modern");
    s.set("yes=1&more=1").await;
    t.add(json!({ "url": s.url() })).await;
    t.wanted().await;
    t.sign_in(json!({})).await;
    t.press_start().await;
    let file = t.dir.path().join("x.txt");
    let (_, r) = t.person_calls("mcp.fake.write", json!({ "path": file, "text": "x" })).await;
    assert!(r.to_string().contains("needs more access"), "{r}");
    let now = t.server().await;
    assert_eq!((&now["status"], &now["signIn"]["scopes"], &now["signIn"]["more"]), (&json!("running"), &json!(["read"]), &json!(["write"])), "the rest goes on: {now}");
    let (_, r) = t.person_calls("mcp.fake.echo", json!({ "text": "still" })).await;
    assert_eq!(said(&r), "echo: still");
    // A key taken back early: a new one is fetched. What may change something is not sent twice, and the sign-in goes on.
    s.set("forget=1").await;
    let (_, r) = t.person_calls("mcp.fake.echo", json!({ "text": "n" })).await;
    assert_eq!(r["error"]["detail"]["reason"], "renewed", "{r}");
    assert!(!r.to_string().contains("resource_metadata"), "a server's own words about signing in stay here: {r}");
    assert_eq!(said(&t.person_calls("mcp.fake.echo", json!({ "text": "n" })).await.1), "echo: n");
    assert_eq!(t.server().await["signIn"]["state"], "in");
    // Asked for again: what was given stays, what is new is named, and the app is not registered twice.
    let b = t.sign_in(json!({})).await;
    assert_eq!((&b["scopes"], &b["new"]), (&json!(["read", "write", "offline_access"]), &json!(["write"])));
    assert_eq!(s.asked("register").await.len(), 1);
    let (_, r) = t.person_calls("mcp.fake.write", json!({ "path": file, "text": "x" })).await;
    assert_eq!(said(&r), "written", "{r}");
    assert_eq!(t.server().await["signIn"]["more"], json!([]));
    // Signing out takes back the keys of both.
    assert_eq!(s.seen().await["lasting"], 2);
    let (_, v) = t.sh("POST", "/api/v1/mcp/servers/fake/sign-out", None).await;
    assert_eq!((&v["told"], &s.seen().await["keys"], &s.seen().await["lasting"]), (&json!(true), &json!(0), &json!(0)));
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn answers_that_are_not_the_services_are_not_used() {
    let t = T::start().await;
    let s = Service::start("modern");
    s.set("yes=1&iss=https://evil.example").await;
    t.add(json!({ "url": s.url() })).await;
    t.wanted().await;
    let (_, b) = t.begin(json!({})).await;
    let back = get(b["page"].as_str().unwrap()).await.1;
    // Another page guessing at the door is turned away, and the sign-in goes on waiting.
    let door = back.split('?').next().unwrap();
    for wrong in [format!("{door}?code=x&state=guess"), format!("{door}?code=x"), door.replace("/callback", "/")] {
        assert_eq!(get(&wrong).await.0, 404, "{wrong}");
    }
    let page = get(&back).await.2;
    assert!(page.contains("Not signed in to fake") && page.contains("did not come from the service"), "{page}");
    assert_eq!(t.step(&b["id"]).await["reason"], "sign_in_other");
    assert!(s.asked("token").await.is_empty(), "the code went nowhere");
    // The door is shut once the sign-in is over. Every sign-in uses the same door when it is free, so one of another test may
    // stand there by now: that one turns this address away.
    let shut = back.clone();
    let after = tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).max_redirects(0).proxy(None).timeout_global(Some(Duration::from_secs(5))).build().into();
        a.get(&shut).call().map(|r| r.status().as_u16())
    });
    assert!(!matches!(after.await.unwrap(), Ok(status) if status != 404), "the door of a finished sign-in still takes an answer");

    // Stopped by the person: a late yes brings nothing in.
    s.set(&format!("iss={}", s.1)).await;
    let (_, b) = t.begin(json!({})).await;
    let back = get(b["page"].as_str().unwrap()).await.1;
    let (st, _) = t.sh("DELETE", &format!("/api/v1/mcp/servers/fake/sign-in/{}", b["id"].as_str().unwrap()), None).await;
    assert_eq!(st, 200);
    let (st, _) = t.sh("POST", &format!("/api/v1/mcp/servers/fake/sign-in/{}", b["id"].as_str().unwrap()), Some(json!({ "address": back }))).await;
    assert!(st >= 400);
    assert_eq!(t.sh("GET", "/api/v1/vault/items", None).await.1, json!([]));

    // A browser on another computer cannot reach the door: the address it ended on is enough.
    let (_, b) = t.begin(json!({})).await;
    let back = get(b["page"].as_str().unwrap()).await.1;
    let at = format!("/api/v1/mcp/servers/fake/sign-in/{}", b["id"].as_str().unwrap());
    assert!(t.sh("POST", &at, Some(json!({ "address": "https://example.com/?code=1" }))).await.0 >= 400);
    let (st, v) = t.sh("POST", &at, Some(json!({ "address": back }))).await;
    assert!(st == 200 && v["state"] == "done", "{v}");
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_service_that_must_know_mini_first_says_what_to_type() {
    let t = T::start().await;
    let s = Service::start("modern");
    s.set("yes=1&register=0").await;
    t.add(json!({ "url": s.url() })).await;
    t.wanted().await;
    let (st, r) = t.begin(json!({})).await;
    assert!(st >= 400 && r["error"]["detail"]["reason"] == "client_needed", "{r}");
    assert_eq!(r["error"]["detail"]["back"], "http://127.0.0.1:47823/callback");
    // The door it names can be taken by another test of this file at the same moment.
    let mut b = (0, Value::Null);
    let host = s.1.trim_start_matches("http://");
    assert_eq!(t.begin(json!({ "clientId": "by-hand", "clientSecret": "hush-hush", "for": "elsewhere.example" })).await.1["error"]["detail"]["reason"], "client_needed", "typed for another service");
    for id in ["mistyped", "by-hand"] {
        for _ in 0..100 {
            b = t.begin(json!({ "clientId": id, "clientSecret": "hush-hush", "for": host })).await;
            if b.1["error"]["detail"]["reason"] != "door_taken" {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert_eq!(b.0, 200, "{}", b.1);
        if id == "mistyped" {
            // Only the service's own page shows it. Trying again asks for the ID again.
            assert_eq!(get(b.1["page"].as_str().unwrap()).await.0, 400);
            assert_eq!(t.sh("DELETE", &format!("/api/v1/mcp/servers/fake/sign-in/{}", b.1["id"].as_str().unwrap()), None).await.0, 200);
            let (_, r) = t.begin(json!({})).await;
            assert_eq!((&r["error"]["detail"]["reason"], &r["error"]["detail"]["id"]), (&json!("client_needed"), &json!("mistyped")));
        }
    }
    let (_, items) = t.sh("GET", "/api/v1/vault/items", None).await;
    assert_eq!(items.as_array().unwrap().iter().filter(|i| i["name"] == "fake: app secret").count(), 1, "the mistyped one's secret is gone: {items}");
    let back = get(b.1["page"].as_str().unwrap()).await.1;
    get(&back).await;
    assert_eq!(t.step(&b.1["id"]).await["state"], "done");
    assert!(!t.in_the_open().contains("hush-hush"));
    assert_eq!(t.press_start().await["status"], "running");

    // Some services know this computer as localhost alone.
    t.sh("DELETE", "/api/v1/mcp/servers/fake", None).await;
    s.set("register=1&local=1").await;
    t.add(json!({ "url": s.url() })).await;
    t.wanted().await;
    let (st, b) = t.begin(json!({})).await;
    if st == 200 {
        assert!(b["page"].as_str().unwrap().contains("localhost"), "{b}");
    } else {
        // Without the second number nobody can say who stands at that name, so it is not used.
        assert_eq!(b["error"]["detail"]["reason"], "sign_in_register", "{b}");
    }
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn keys_never_follow_a_server_to_another_address_and_only_the_person_signs_in() {
    let t = T::start().await;
    let (s, other) = (Service::start("modern"), web(&["--era", "modern"]));
    s.set("yes=1").await;
    t.add(json!({ "url": s.url() })).await;
    t.wanted().await;
    let cli = t.host.cli_token.clone();
    assert_eq!(t.go("POST", "/api/v1/mcp/servers/fake/sign-in", &cli, Some(json!({}))).await.0, 403);
    assert_eq!(t.go("POST", "/api/v1/mcp/servers/fake/sign-out", &cli, None).await.0, 403);
    t.sign_in(json!({})).await;

    // The Vault is closed: nothing is signed out by halves, and nothing is started.
    t.sh("POST", "/api/v1/vault/lock", None).await;
    let (st, r) = t.sh("POST", "/api/v1/mcp/servers/fake/sign-out", None).await;
    assert!(st >= 400 && r["error"]["detail"]["reason"] == "vault_locked", "{r}");
    let (st, r) = t.sh("DELETE", "/api/v1/mcp/servers/fake", None).await;
    assert!(st >= 400 && r["error"]["detail"]["reason"] == "vault_locked", "{r}");
    assert_eq!(t.server().await["signIn"]["state"], "in");
    t.sh("POST", "/api/v1/vault/unlock", Some(json!({}))).await;

    t.add(json!({ "url": other.1 })).await;
    let (_, items) = t.sh("GET", "/api/v1/vault/items", None).await;
    assert_eq!(items, json!([]), "the keys went with the address");
    assert_eq!(t.press_start().await["signIn"], Value::Null);
    // The service was told, though nobody waited for it.
    for _ in 0..100 {
        if s.seen().await["lasting"] == 0 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(s.seen().await["lasting"], 0);
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_server_that_greets_anybody_and_wants_the_person_for_its_tools() {
    let t = T::start().await;
    let s = Service::start("modern");
    s.set("yes=1&open=1").await;
    t.add(json!({ "url": s.url() })).await;
    assert_eq!(t.press_start().await["status"], "running");
    let (_, r) = t.person_calls("mcp.fake.echo", json!({ "text": "x" })).await;
    assert_eq!(r["error"]["detail"]["reason"], "needs_sign_in", "{r}");
    // That it lets Mini look again is no sign-in.
    t.wanted().await;
    t.sign_in(json!({})).await;
    assert_eq!(t.press_start().await["status"], "running");
    assert_eq!(said(&t.person_calls("mcp.fake.echo", json!({ "text": "x" })).await.1), "echo: x");
    // Over at the service: the next call finds out, and it is not tried for ever.
    s.set("end=1").await;
    let (_, r) = t.person_calls("mcp.fake.echo", json!({ "text": "x" })).await;
    assert_eq!(r["error"]["detail"]["reason"], "needs_sign_in", "{r}");
    assert_eq!(t.server().await["signIn"], json!({ "state": "needed", "ended": true }));
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_file_changed_by_hand_leaves_no_keys_behind() {
    let t = T::start().await;
    let s = Service::start("modern");
    s.set("yes=1").await;
    let file = t.dir.path().join("profile/mcp.json");
    let items = || async { t.sh("GET", "/api/v1/vault/items", None).await.1.as_array().unwrap().len() };
    for locked in [false, true] {
        t.add(json!({ "url": s.url() })).await;
        t.wanted().await;
        t.sign_in(json!({})).await;
        assert_eq!(items().await, 1);
        if locked {
            t.sh("POST", "/api/v1/vault/lock", None).await;
        }
        // Not a whole file: a slip of the hand is no sign-out.
        let was = std::fs::read_to_string(&file).unwrap();
        std::fs::write(&file, "{").unwrap();
        t.sh("GET", "/api/v1/mcp/servers", None).await;
        std::fs::write(&file, was.replace("/mcp\"", "/mcp?elsewhere=1\"")).unwrap();
        assert_eq!(t.server().await["signIn"], Value::Null, "the sign-in was made for the other address");
        if locked {
            t.sh("POST", "/api/v1/vault/unlock", Some(json!({}))).await;
            assert_eq!(items().await, 1);
            t.sh("DELETE", "/api/v1/mcp/servers/fake", None).await;
        }
        assert_eq!(items().await, 0, "locked: {locked}");
    }
    t.host.stop().await.unwrap();
}
