//! Restoring a backup between two hosts: the look inside, what is chosen, what wins, and the way back
//! (crates/mini-host/src/restore.rs). Part of `data_protection_ext.rs`, whose harness and log scan it uses.

use super::*;

const NOTES: &str = "app:dev.mini.notes:local:ws_1";
const TASKS: &str = "app:dev.test.tasks:local:ws_1";

pub(super) async fn backup(t: &T) -> String {
    let (s, r) = t.post("/api/v1/data/backup", json!({ "passphrase": PASSPHRASE })).await;
    assert_eq!(s, 200, "{r}");
    r["file"].as_str().unwrap().to_string()
}

/// `body` with the file and its passphrase added.
pub(super) fn with(file: &str, mut body: Value) -> Value {
    body["file"] = json!(file);
    body["passphrase"] = json!(PASSPHRASE);
    body
}

pub(super) async fn preview(t: &T, file: &str) -> Value {
    let (s, r) = t.post("/api/v1/data/restore/preview", with(file, json!({}))).await;
    assert_eq!(s, 200, "{r}");
    r
}
pub(super) async fn restore(t: &T, file: &str, body: Value) -> Value {
    let (s, r) = t.post("/api/v1/data/restore", with(file, body)).await;
    assert_eq!(s, 200, "{r}");
    r["restored"].clone()
}
pub(super) async fn undo(t: &T) -> Value {
    let (s, r) = t.post("/api/v1/data/restore/undo", json!({})).await;
    assert_eq!(s, 200, "{r}");
    r["undone"].clone()
}
pub(super) async fn status(t: &T) -> Value {
    let (s, r) = t.get("/api/v1/data/backup").await;
    assert_eq!(s, 200, "{r}");
    r
}
pub(super) fn kv(t: &T, ns: &str, key: &str) -> Option<Value> {
    t.host().env().kv_get(ns, key).unwrap()
}
pub(super) fn put(t: &T, ns: &str, key: &str, v: Value) {
    t.host().env().kv_set(ns, key, &v).unwrap();
}
pub(super) fn app<'a>(seen: &'a Value, id: &str) -> &'a Value {
    seen["apps"].as_array().unwrap().iter().find(|a| a["id"] == id).unwrap_or(&Value::Null)
}

#[tokio::test]
async fn a_look_inside_counts_without_writing_and_the_restore_matches_it() {
    let mut a = T::start().await;
    write_things(&a.host().env());
    put(&a, TASKS, "t:1", json!("water the plants"));
    vault_save(&a).await;
    let (s, _) = a.post("/api/v1/history", json!({ "url": "https://seen.example/", "title": "Seen" })).await;
    assert_eq!(s, 200);
    let mut b = T::start().await;
    assert_eq!(status(&b).await, json!({ "lastAt": null, "undo": null }));
    put(&b, NOTES, "note:mine", json!("only here"));
    put(&b, TASKS, "t:1", json!("water the plants"));
    // written on B before A's copy, so the backup's is the newer one
    put(&b, AGENT_NS, "conv:a", json!("an older chat"));
    tokio::time::sleep(Duration::from_millis(20)).await;
    put(&a, AGENT_NS, "conv:a", json!({ "text": format!("{CANARY} later") }));
    let file = backup(&a).await;
    assert!(status(&a).await["lastAt"].as_i64().unwrap() > 0);
    put(&b, NOTES, "note:1", json!("changed here afterwards"));

    let seen = preview(&b, &file).await;
    let n = |id: &str| { let a = app(&seen, id); [a["add"].clone(), a["same"].clone(), a["backupNewer"].clone(), a["hereNewer"].clone()] };
    assert_eq!(n("dev.mini.notes"), [0, 0, 0, 1].map(Value::from), "{seen}");
    assert_eq!(n("dev.test.tasks"), [0, 1, 0, 0].map(Value::from), "{seen}");
    assert_eq!(n("dev.mini.agent"), [0, 0, 1, 0].map(Value::from), "{seen}");
    assert_eq!(app(&seen, "dev.test.tasks")["name"], "Tasks");
    assert_eq!(seen["history"], json!({ "add": 1, "here": 0 }), "{seen}");
    assert_eq!(seen["vault"], json!({ "add": 1, "here": 0 }), "{seen}");
    assert_eq!(seen["wayBack"], json!({ "keep": true, "newer": true, "days": 30 }));
    for private in [CANARY, VAULT_PW, "bank.example", "Bank", "seen.example", "water the plants", "note:1"] {
        assert!(!seen.to_string().contains(private), "a look inside shows counts, never content: {private}");
    }
    assert_eq!(kv(&b, AGENT_NS, "conv:a"), Some(json!("an older chat")), "nothing was written");
    assert_eq!(status(&b).await["undo"], Value::Null);

    // The default: what is here stays, older or not.
    let r = restore(&b, &file, json!({})).await;
    assert_eq!((&r["kv"]["added"], &r["kv"]["replaced"], &r["kv"]["kept"]), (&seen["apps"].as_array().unwrap().iter().map(|a| a["add"].as_u64().unwrap()).sum::<u64>().into(), &json!(0), &json!(2)), "{r}");
    assert_eq!(kv(&b, AGENT_NS, "conv:a"), Some(json!("an older chat")));
    assert_eq!(kv(&b, NOTES, "note:1"), Some(json!("changed here afterwards")));
    // Asked for: the newer copy wins, whichever side it is on.
    let r = restore(&b, &file, json!({ "whenDifferent": "newer" })).await;
    assert_eq!((&r["kv"]["replaced"], &r["kv"]["kept"]), (&json!(1), &json!(1)), "{r}");
    assert_eq!(kv(&b, AGENT_NS, "conv:a").unwrap()["text"], format!("{CANARY} later"));
    assert_eq!(kv(&b, NOTES, "note:1"), Some(json!("changed here afterwards")));
    a.stop().await;
    b.stop().await;
    logs_are_clean();
}

#[tokio::test]
async fn only_what_was_chosen_comes_back() {
    let mut a = T::start().await;
    let (_, writing) = a.post("/api/v1/local/workspaces", json!({ "name": "Writing" })).await;
    let writing = writing["id"].as_str().unwrap().to_string();
    write_things(&a.host().env());
    put(&a, &format!("app:dev.mini.notes:{writing}"), "note:2", json!("a draft"));
    put(&a, TASKS, "t:1", json!("water the plants"));
    vault_save(&a).await;
    let file = backup(&a).await;

    let mut b = T::start().await;
    let places = preview(&b, &file).await["workspaces"]["names"].to_string();
    assert!(places.contains("Writing") && places.contains("Recovered workspace (ws_1)"), "{places}");
    let r = restore(&b, &file, json!({ "apps": ["dev.test.tasks"], "sections": ["kv"] })).await;
    assert_eq!((&r["kv"]["added"], &r["workspaces"]["restored"]), (&json!(1), &json!(1)), "{r}");
    assert_eq!((&r["activity"]["restored"], &r["history"]["restored"], r.get("vault")), (&json!(0), &json!(0), None), "{r}");
    assert_eq!(r["workspaces"]["names"], json!(["Recovered workspace (ws_1)"]), "{r}");
    assert!(kv(&b, TASKS, "t:1").is_some());
    assert!(kv(&b, NOTES, "note:1").is_none() && kv(&b, AGENT_NS, "conv:a").is_none());
    let (_, contexts) = b.get("/api/v1/contexts").await;
    assert!(!contexts["local"].to_string().contains("Writing"), "a workspace no chosen app has data in does not come along");
    // passwords alone
    let r = restore(&b, &file, json!({ "sections": ["vault"] })).await;
    assert_eq!((&r["vault"]["restored"], &r["kv"]["restored"]), (&json!(1), &json!(0)), "{r}");

    for (body, why) in [
        (json!({ "apps": ["dev.mini.nope"] }), "an app the file has nothing from"),
        (json!({ "sections": ["everything"] }), "a section that does not exist"),
        (json!({ "whenDifferent": "backup" }), "a choice that does not exist"),
    ] {
        let (s, r) = b.post("/api/v1/data/restore", with(&file, body)).await;
        assert_eq!(s, 400, "{why}: {r}");
    }
    a.stop().await;
    b.stop().await;
    logs_are_clean();
}

#[tokio::test]
async fn a_restore_is_taken_back_and_later_changes_stay() {
    let mut a = T::start().await;
    write_things(&a.host().env());
    put(&a, NOTES, "note:2", json!("second note"));
    put(&a, TASKS, "t:1", json!("water the plants"));
    let bank = vault_save(&a).await;
    let (s, _) = a.post("/api/v1/history", json!({ "url": "https://seen.example/", "title": "Seen" })).await;
    assert_eq!(s, 200);
    let mut b = T::start().await;
    put(&b, AGENT_NS, "conv:a", json!(format!("{CANARY} as it was here")));
    tokio::time::sleep(Duration::from_millis(20)).await;
    put(&a, AGENT_NS, "conv:a", json!("newer"));
    let file = backup(&a).await;

    let r = restore(&b, &file, json!({ "whenDifferent": "newer" })).await;
    let id = r["undo"].as_str().unwrap().to_string();
    let last = status(&b).await["undo"].clone();
    assert_eq!((&last["id"], &last["replaced"]), (&json!(id), &json!(1)), "{last}");
    assert!(last["until"].as_i64().unwrap() > last["at"].as_i64().unwrap() && last["madeAt"].is_i64(), "{last}");
    assert!(!last.to_string().contains("dev."), "the page gets counts and times: {last}");
    // The earlier value is kept sealed, and leaves in neither a backup nor an export.
    let (_, export) = b.post("/api/v1/data/export", json!({})).await;
    assert!(!export.to_string().contains("as it was here"));
    // Restoring once more changes nothing and does not take the place of the one that did.
    let r = restore(&b, &file, json!({ "whenDifferent": "newer" })).await;
    assert_eq!(r["undo"], Value::Null, "{r}");
    assert_eq!(status(&b).await["undo"]["id"], json!(id));
    assert!(!contains(&profile_bytes(&b.profile()), "as it was here"));

    put(&b, NOTES, "note:2", json!("typed after the restore"));
    // Another id than the last restore's undoes nothing.
    let (s, r) = b.post("/api/v1/data/restore/undo", json!({ "id": "000000000000001" })).await;
    assert_eq!((s, r["error"]["detail"]["reason"].as_str()), (409, Some("nothing_to_undo")), "{r}");
    let (s, r) = b.post("/api/v1/data/restore/undo", json!({ "id": id })).await;
    assert_eq!(s, 200, "{r}");
    assert_eq!((&r["undone"]["putBack"], &r["undone"]["changed"], &r["undone"]["workspacesKept"]), (&json!(1), &json!(1), &json!(1)), "{r}");
    assert_eq!(kv(&b, AGENT_NS, "conv:a"), Some(json!(format!("{CANARY} as it was here"))));
    assert_eq!(kv(&b, NOTES, "note:2"), Some(json!("typed after the restore")));
    assert!(kv(&b, NOTES, "note:1").is_none() && kv(&b, TASKS, "t:1").is_none());
    assert_eq!(vault_reveal(&b, &bank).await.0, 404, "the password went again");
    let (_, h) = b.get("/api/v1/history").await;
    assert!(h["entries"].as_array().unwrap().is_empty(), "{h}");
    // once only
    let (s, r) = b.post("/api/v1/data/restore/undo", json!({})).await;
    assert_eq!((s, r["error"]["detail"]["reason"].as_str()), (409, Some("nothing_to_undo")), "{r}");
    assert_eq!(status(&b).await["undo"], Value::Null);

    // Two restores go back one at a time, and with nothing changed in between everything is as it was.
    let mut c = T::start().await;
    let (_, before_c) = c.get("/api/v1/contexts").await;
    restore(&c, &file, json!({ "sections": ["kv"], "apps": ["dev.test.tasks"] })).await;
    restore(&c, &file, json!({})).await;
    undo(&c).await;
    assert!(kv(&c, TASKS, "t:1").is_some() && kv(&c, NOTES, "note:1").is_none());
    let done = undo(&c).await;
    assert_eq!((&done["changed"], &done["workspacesKept"]), (&json!(0), &json!(0)), "{done}");
    assert!(kv(&c, TASKS, "t:1").is_none());
    assert_eq!(c.get("/api/v1/contexts").await.1["local"], before_c["local"], "the restored workspaces went again");
    for t in [&mut a, &mut b, &mut c] {
        t.stop().await;
    }
    logs_are_clean();
}

#[tokio::test]
async fn a_locked_vault_a_wrong_secret_or_a_damaged_file_changes_nothing() {
    let mut a = T::start().await;
    write_things(&a.host().env());
    vault_save(&a).await;
    let file = backup(&a).await;
    let mut b = T::start().await;
    let mut bad = unb64(&file);
    let mid = bad.len() / 2;
    bad[mid] ^= 1;
    for path in ["/api/v1/data/restore", "/api/v1/data/restore/preview"] {
        let (s, r) = b.post(path, json!({ "file": file, "passphrase": "not the phrase at all" })).await;
        assert_eq!(s, 400, "{path}: {r}");
        let (s, r) = b.post(path, with(&b64(&bad), json!({}))).await;
        assert_eq!(s, 400, "{path}: {r}");
        let (s, r) = b.post(path, with(&b64(b"not a backup at all"), json!({}))).await;
        assert_eq!(s, 400, "{path}: {r}");
        let (s, r) = b.post(path, json!({ "file": file })).await;
        assert_eq!(s, 400, "{path} without a secret: {r}");
    }

    // A vault locked by itself: the look inside still counts, the restore stops before it writes anything.
    vault_save(&b).await;
    let (s, r) = b.post("/api/v1/vault/lock", json!({})).await;
    assert_eq!(s, 200, "{r}");
    let seen = preview(&b, &file).await;
    if seen["vault"]["locked"] == true {
        assert_eq!(seen["vault"], json!({ "count": 1, "locked": true }));
        let (s, r) = b.post("/api/v1/data/restore", with(&file, json!({}))).await;
        assert_eq!((s, r["error"]["detail"]["reason"].as_str()), (409, Some("vault_locked")), "{r}");
        assert!(kv(&b, NOTES, "note:1").is_none(), "nothing was restored");
        assert_eq!(status(&b).await["undo"], Value::Null);
        restore(&b, &file, json!({ "sections": ["kv", "activity"] })).await;
        assert!(kv(&b, NOTES, "note:1").is_some(), "without the passwords it goes on");
    } else {
        panic!("the vault did not lock: {seen}");
    }

    // Mini locked: no look, no restore, no undo.
    b.recovery_key().await;
    b.post("/api/v1/data-protection/lock", json!({})).await;
    for (path, body) in [("/api/v1/data/restore/preview", with(&file, json!({}))), ("/api/v1/data/restore", with(&file, json!({}))), ("/api/v1/data/restore/undo", json!({}))] {
        let (s, r) = b.post(path, body).await;
        assert_eq!((s, r["error"]["detail"]["reason"].as_str()), (409, Some("sealed_locked")), "{path}: {r}");
    }
    assert_eq!(status(&b).await["undo"], Value::Null, "nothing sealed is read while locked");
    a.stop().await;
    b.stop().await;
    logs_are_clean();
}

#[tokio::test]
async fn apps_and_outside_agents_are_refused_and_the_cli_asks_each_time() {
    let mut t = T::start().await;
    write_things(&t.host().env());
    let file = backup(&t).await;
    install(&t, manifest_with(json!([]))).await;
    let (_, r) = t.post("/api/v1/apps/dev.test.ret/token", json!({})).await;
    let app_token = r["token"].as_str().unwrap().to_string();
    let cli = t.host().cli_token.clone();
    let url = |p: &str| format!("{}{p}", t.host().url());
    let calls = [("/api/v1/data/restore/preview", with(&file, json!({ "waitMs": 0 }))), ("/api/v1/data/restore", with(&file, json!({ "waitMs": 0 }))), ("/api/v1/data/restore/undo", json!({ "waitMs": 0 }))];
    for (path, body) in &calls {
        let (s, r) = call("POST", url(path), &app_token, Some(body.clone())).await;
        assert_eq!(s, 403, "an app: {path} {r}");
        let s = as_agent(&url(path), &cli, body.clone()).await;
        assert_eq!(s, 403, "an outside agent: {path}");
    }
    assert_eq!(call("GET", url("/api/v1/data/backup"), &app_token, None).await.0, 403);
    assert_eq!(call("GET", url("/api/v1/data/backup"), &cli, None).await.0, 200);

    // The CLI: one approval for each, which says what it is for and covers only the choices it was asked with.
    let allow = |path: &'static str, body: Value| {
        let (u, cli, t) = (url(path), cli.clone(), &t);
        async move {
            let (s, r) = call("POST", u, &cli, Some(body)).await;
            assert_eq!(s, 202, "{path}: {r}");
            let id = r["request"].as_str().unwrap().to_string();
            let (_, req) = t.get(&format!("/api/v1/requests/{id}")).await;
            assert!(!req.to_string().contains(PASSPHRASE));
            assert_eq!(t.post(&format!("/api/v1/requests/{id}/decide"), json!({ "decision": "allow_once" })).await.0, 200);
            req["summary"].as_str().unwrap_or_default().to_string()
        }
    };
    let [look, keep, back] = calls.clone();
    assert!(allow(look.0, look.1.clone()).await.contains("Look inside"));
    assert_eq!(call("POST", url(look.0), &cli, Some(look.1)).await.0, 200);
    assert!(allow(keep.0, keep.1.clone()).await.contains("replaces nothing"));
    let mut newer = keep.1.clone();
    newer["whenDifferent"] = json!("newer");
    assert!(allow(keep.0, newer.clone()).await.contains("newer copy"), "a yes to keep is not a yes to replace");
    assert_eq!(call("POST", url(keep.0), &cli, Some(keep.1)).await.0, 200);
    assert_eq!(call("POST", url(keep.0), &cli, Some(newer)).await.0, 200);
    allow(back.0, back.1.clone()).await;
    let (s, r) = call("POST", url(back.0), &cli, Some(back.1)).await;
    assert_eq!((s, &r["undone"]["putBack"], &r["undone"]["removed"]), (200, &json!(0), &json!(0)), "all that was added is the workspace its own data is in, which stays: {r}");
    assert!(kv(&t, NOTES, "note:1").is_some());
    t.stop().await;
    logs_are_clean();
}

/// The status of a call made as an outside agent (`mini call --as-agent`).
async fn as_agent(url: &str, token: &str, body: Value) -> u16 {
    let (url, token) = (url.to_string(), format!("Bearer {token}"));
    tokio::task::spawn_blocking(move || {
        let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
        agent.post(&url).header("Authorization", &token).header("x-mini-as-agent", "DemoBot").send_json(body).unwrap().status().as_u16()
    })
    .await
    .unwrap()
}

/// Automatic backups through the running host: only Mini's own window may set them up, the command line may read how they do,
/// nobody is handed a secret, and the file they make comes back on another computer.
#[tokio::test]
async fn automatic_backups_are_set_up_by_the_window_only_and_the_file_restores_elsewhere() {
    let mut a = T::start().await;
    write_things(&a.host().env());
    let key = a.recovery_key().await;
    let folder = a.dir.path().join("Backups");
    std::fs::create_dir(&folder).unwrap();
    let plan = json!({ "on": true, "every": "day", "folder": folder, "keep": 3, "includeVault": false, "recoveryKey": key });
    install(&a, manifest_with(json!([]))).await;
    let (_, r) = a.post("/api/v1/apps/dev.test.ret/token", json!({})).await;
    let app_token = r["token"].as_str().unwrap().to_string();
    let cli = a.host().cli_token.clone();
    let url = |p: &str| format!("{}{p}", a.host().url());
    const AUTO: &str = "/api/v1/data/backup/auto";
    const RUN: &str = "/api/v1/data/backup/auto/run";
    for (who, token) in [("an app", &app_token), ("the command line", &cli)] {
        assert_eq!(call("PUT", url(AUTO), token, Some(plan.clone())).await.0, 403, "{who}");
        assert_eq!(call("PUT", url(AUTO), token, Some(json!({ "on": false }))).await.0, 403, "{who}");
        assert_eq!(call("POST", url(RUN), token, Some(json!({}))).await.0, 403, "{who}");
    }
    assert_eq!(as_agent(&url(RUN), &cli, json!({})).await, 403, "an outside agent");
    assert_eq!(call("GET", url(AUTO), &app_token, None).await.0, 403);
    let (s, off) = call("GET", url(AUTO), &cli, None).await;
    assert_eq!((s, &off["on"], &off["canChange"]), (200, &json!(false), &json!(false)), "{off}");
    assert_eq!(a.post(RUN, json!({})).await.0, 409, "nothing to run while it is off");

    let mut inside = plan.clone();
    inside["folder"] = json!(a.profile());
    let (s, r) = a.put(AUTO, inside).await;
    assert_eq!((s, &r["error"]["detail"]["reason"]), (400, &json!("folder_in_mini")), "{r}");
    let (s, on) = a.put(AUTO, plan).await;
    assert_eq!((s, &on["on"], &on["opensWith"], &on["canChange"]), (200, &json!(true), &json!("recovery"), &json!(true)), "{on}");
    let (s, done) = a.post(RUN, json!({})).await;
    assert_eq!((s, &done["problem"], &done["last"]["vault"]), (200, &Value::Null, &json!("off")), "{done}");
    assert!(!done.to_string().contains(&key));
    let (_, export) = a.post("/api/v1/data/export", json!({})).await;
    assert!(!export.to_string().contains("core:auto-backup"), "the key of the backups is in no export");
    let file = std::fs::read(folder.join(done["last"]["name"].as_str().unwrap())).unwrap();

    let mut b = T::start().await;
    let file = base64::engine::general_purpose::STANDARD.encode(file);
    let (s, r) = b.post("/api/v1/data/restore", json!({ "file": file, "recoveryKey": key })).await;
    assert_eq!(s, 200, "{r}");
    assert!(r["restored"]["kv"]["added"].as_u64().unwrap() > 0, "{r}");
    let places = &r["restored"]["workspaces"];
    assert_eq!(places["ids"].as_array().map(Vec::len), places["names"].as_array().map(Vec::len), "{r}");
    assert_eq!(b.get(AUTO).await.1["on"], false, "a restore does not turn them on here");
    assert_eq!(a.put(AUTO, json!({ "on": false })).await.1["on"], false);
    a.stop().await;
    b.stop().await;
    logs_are_clean();
}
