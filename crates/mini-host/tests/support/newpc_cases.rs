//! A new computer: what a backup holds beside the data of apps, and one workspace instead of two (crates/mini-host/src/backup/).
//! Part of `data_protection_ext.rs`, whose harness it uses.

use super::restore_cases::{backup, kv, preview, put, restore, undo, with};
use super::*;
use sha2::Digest;

/// The start of a PNG and some bytes that make it that one.
fn png(n: u8) -> Vec<u8> {
    let mut b = b"\x89PNG\r\n\x1a\n".to_vec();
    b.extend([n; 300]);
    b
}

async fn here(t: &T) -> (String, Option<String>) {
    let (_, c) = t.get("/api/v1/contexts").await;
    let id = c["active"]["workspace"].as_str().unwrap().to_string();
    let folder = c["local"].as_array().unwrap().iter().find(|w| w["id"] == id).and_then(|w| w["folder"].as_str()).map(String::from);
    (id, folder)
}
async fn workspaces(t: &T) -> usize {
    t.get("/api/v1/contexts").await.1["local"].as_array().unwrap().len()
}
async fn settings(t: &T, b: Value) {
    let (s, r) = t.put("/api/v1/settings", b).await;
    assert_eq!(s, 200, "{r}");
}
async fn setting(t: &T, key: &str) -> Value {
    t.get("/api/v1/settings").await.1[key].clone()
}
fn notes(ws: &str) -> String {
    format!("app:dev.mini.notes:{ws}")
}
async fn preview_into(t: &T, file: &str, into: &str) -> Value {
    let (s, r) = t.post("/api/v1/data/restore/preview", with(file, json!({ "into": into }))).await;
    assert_eq!(s, 200, "{r}");
    r
}

#[tokio::test]
async fn on_a_new_mini_the_backup_comes_into_the_workspace_that_is_there() {
    let mut a = T::start().await;
    let (from, _) = here(&a).await;
    let ns = notes(&from);
    put(&a, &ns, "n1", json!({ "text": "water the plants", "link": format!("mini://open?workspace={from}") }));
    put(&a, &format!("app:dev.mini.teamboard:{from}"), &format!("personal:board:{from}"), json!({ "tasks": [{ "createdAt": 1, "updatedAt": 5 }] }));
    let (_, writing) = a.post("/api/v1/local/workspaces", json!({ "name": "Writing" })).await;
    put(&a, &notes(writing["id"].as_str().unwrap()), "n2", json!("a draft"));
    settings(&a, json!({ "appearance.accent": "violet", "appearance": "dark", "labs.kin": true, "agent.mode": "full", "developer.mode": true, "shortcuts": { "overrides": {} }, "general.startPage": "library" })).await;
    let file = backup(&a).await;

    let mut b = T::start().await;
    let (to, _) = here(&b).await;
    settings(&b, json!({ "appearance": "light" })).await;
    // As the Board leaves it when it is opened for the first time.
    put(&b, &format!("app:dev.mini.teamboard:{to}"), &format!("personal:board:{to}"), json!({ "tasks": [{ "createdAt": 9, "updatedAt": 9 }], "comments": [] }));
    // Without a word about it, everything is as before.
    let own = preview(&b, &file).await;
    assert_eq!((&own["place"]["best"], &own["place"]["into"], &own["place"]["untouched"]), (&json!("here"), &json!("own"), &json!(true)), "{own}");
    assert_eq!(own["workspaces"]["add"], 2, "{own}");
    let seen = preview_into(&b, &file, "auto").await;
    assert_eq!((&seen["place"]["into"], &seen["place"]["from"], &seen["workspaces"]["names"]), (&json!("here"), &json!("Personal"), &json!(["Writing"])), "{seen}");
    assert_eq!(seen["settings"]["replace"], true);
    assert!(seen["apps"].as_array().unwrap().iter().all(|a| a["differ"] == 0), "what an app put there by itself is no question: {seen}");

    let r = restore(&b, &file, json!({ "into": "auto" })).await;
    assert_eq!((&r["into"]["id"], &r["workspaces"]["names"]), (&json!(to), &json!(["Writing"])), "{r}");
    assert_eq!(workspaces(&b).await, 2, "Personal and Writing, not two called Personal");
    assert_eq!(kv(&b, &notes(&to), "n1"), Some(json!({ "text": "water the plants", "link": format!("mini://open?workspace={to}") })));
    assert_eq!(kv(&b, &format!("app:dev.mini.teamboard:{to}"), &format!("personal:board:{to}")).unwrap()["tasks"][0]["updatedAt"], 5);
    assert!(kv(&b, &ns, "n1").is_none());
    for (key, v) in [("appearance.accent", json!("violet")), ("appearance", json!("dark")), ("labs.kin", json!(true)), ("general.startPage", json!("library")), ("agent.mode", json!("ask")), ("developer.mode", json!(false))] {
        assert_eq!(setting(&b, key).await, v, "{key}");
    }

    // The rest of the same backup goes to the same place, though it is not untouched any more.
    let again = preview_into(&b, &file, "auto").await;
    assert_eq!((&again["place"]["into"], &again["place"]["best"], &again["place"]["untouched"]), (&json!("here"), &json!("here"), &json!(false)), "{again}");
    assert_eq!((&again["workspaces"]["add"], again["apps"].as_array().unwrap().iter().map(|a| a["add"].as_u64().unwrap() + a["differ"].as_u64().unwrap()).sum::<u64>()), (&json!(0), 0), "{again}");

    let u = undo(&b).await;
    assert_eq!((&u["changed"], &u["workspacesKept"]), (&json!(0), &json!(0)), "{u}");
    assert_eq!((workspaces(&b).await, kv(&b, &notes(&to), "n1")), (1, None));
    assert_eq!(kv(&b, &format!("app:dev.mini.teamboard:{to}"), &format!("personal:board:{to}")).unwrap()["tasks"][0]["updatedAt"], 9);
    assert_eq!((setting(&b, "appearance").await, setting(&b, "appearance.accent").await), (json!("light"), Value::Null));
    assert_eq!(preview(&b, &file).await["place"]["untouched"], true, "as it was before the restore");
    a.stop().await;
    b.stop().await;
    logs_are_clean();
}

#[tokio::test]
async fn in_a_workspace_that_is_used_what_is_there_stays_and_so_do_the_settings() {
    let mut a = T::start().await;
    let (from, _) = here(&a).await;
    put(&a, &notes(&from), "n1", json!("theirs"));
    put(&a, &notes(&from), "list", json!(["n1"]));
    settings(&a, json!({ "appearance.accent": "violet", "general.motion": "reduced" })).await;
    let file = backup(&a).await;

    let mut b = T::start().await;
    let (to, _) = here(&b).await;
    put(&b, &notes(&to), "list", json!(["mine"]));
    settings(&b, json!({ "appearance.accent": "green" })).await;
    let auto = preview_into(&b, &file, "auto").await;
    assert_eq!((&auto["place"]["into"], &auto["place"]["best"]), (&json!("own"), &json!("own")), "{auto}");
    assert_eq!(auto["settings"], json!({ "add": 1, "same": 0, "differ": 1, "replace": false }), "{auto}");
    let r = restore(&b, &file, json!({ "into": "here" })).await;
    assert_eq!((&r["kv"]["added"], &r["kv"]["kept"], &r["settings"]), (&json!(1), &json!(1), &json!({ "deviceLook": false, "restored": 1, "same": 0, "kept": 1 })), "{r}");
    assert_eq!(kv(&b, &notes(&to), "list"), Some(json!(["mine"])));
    assert_eq!((setting(&b, "appearance.accent").await, setting(&b, "general.motion").await), (json!("green"), json!("reduced")));
    assert_eq!(workspaces(&b).await, 1);
    undo(&b).await;
    assert_eq!((kv(&b, &notes(&to), "n1"), setting(&b, "general.motion").await), (None, Value::Null));

    // On the computer it was made on there is nothing to choose, and settings can be left out.
    let same = preview_into(&a, &file, "here").await;
    assert_eq!(same["place"], Value::Null, "{same}");
    settings(&b, json!({ "general.motion": null })).await;
    let r = restore(&b, &file, json!({ "sections": ["kv", "workspaces"] })).await;
    assert_eq!((&r["settings"]["restored"], &r["workspaces"]["restored"], setting(&b, "general.motion").await), (&json!(0), &json!(1), Value::Null), "{r}");
    let (s, r) = b.post("/api/v1/data/restore", with(&file, json!({ "into": "elsewhere" }))).await;
    assert_eq!(s, 400, "{r}");
    a.stop().await;
    b.stop().await;
    logs_are_clean();
}

#[tokio::test]
async fn pictures_that_notes_name_come_along_and_go_to_the_same_place() {
    let mut a = T::start().await;
    let (from, _) = here(&a).await;
    let folder = a.dir.path().join("My things");
    std::fs::create_dir_all(folder.join("Pictures")).unwrap();
    let pictures = folder.join("Pictures");
    std::fs::write(pictures.join("Plan (1).png"), png(1)).unwrap();
    std::fs::write(pictures.join("Tea.png"), png(2)).unwrap();
    std::fs::write(pictures.join("Holiday.png"), png(3)).unwrap();
    std::fs::write(pictures.join("fake.png"), "<script>").unwrap();
    std::fs::write(folder.join("diary.md"), "theirs").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(folder.join("diary.md"), pictures.join("link.png")).unwrap();
    let (s, r) = a.call_patch(&format!("/api/v1/local/workspaces/{from}"), json!({ "folder": folder })).await;
    assert_eq!(s, 200, "{r}");
    let text = "![Plan](Pictures/Plan%20%281%29.png) ![Tea](Pictures/Tea.png) ![f](Pictures/fake.png) ![l](Pictures/link.png) ![up](Pictures/../diary.md)";
    put(&a, &notes(&from), "n1", json!({ "text": text }));
    let (s, seen) = a.get("/api/v1/data/backup/contents").await;
    assert_eq!((s, &seen["pictures"]["leftOut"]), (200, &json!(0)), "{seen}");
    let (_, r) = a.post("/api/v1/data/backup", json!({ "passphrase": PASSPHRASE })).await;
    assert_eq!((&r["counts"]["files"], &r["picturesLeftOut"]), (&json!(2), &json!(0)), "only the pictures a note names: {r}");
    let file = r["file"].as_str().unwrap().to_string();

    // A new computer: the workspace has no folder yet, so Mini makes one.
    let mut b = T::start().await;
    let (to, none) = here(&b).await;
    assert_eq!(none, None);
    assert_eq!(preview_into(&b, &file, "auto").await["pictures"]["add"], 2);
    let r = restore(&b, &file, json!({ "into": "auto" })).await;
    assert_eq!((&r["pictures"]["restored"], &r["pictures"]["renamed"]), (&json!(2), &json!(0)), "{r}");
    let made = PathBuf::from(here(&b).await.1.unwrap());
    assert!(made.starts_with(b.profile().canonicalize().unwrap()) && made.ends_with("workspaces/personal"), "{made:?}");
    assert_eq!(std::fs::read(made.join("Pictures/Plan (1).png")).unwrap(), png(1));
    assert_eq!(std::fs::read_dir(made.join("Pictures")).unwrap().count(), 2);
    undo(&b).await;
    assert!(!made.exists() && here(&b).await.1.is_none(), "the folder went with what was in it");

    // A folder with another picture of the same name: the restored one gets a new name, and the note shows it.
    std::fs::create_dir_all(made.join("Pictures")).unwrap();
    std::fs::write(made.join("Pictures/Plan (1).png"), png(9)).unwrap();
    std::fs::write(made.join("Pictures/Tea.png"), png(2)).unwrap();
    let (s, _) = b.call_patch(&format!("/api/v1/local/workspaces/{to}"), json!({ "folder": made })).await;
    assert_eq!(s, 200);
    for round in 0..2 {
        let r = restore(&b, &file, json!({ "into": "here" })).await;
        let expected = if round == 0 { (json!(1), json!(1), json!(1)) } else { (json!(0), json!(2), json!(1)) };
        assert_eq!((r["pictures"]["restored"].clone(), r["pictures"]["same"].clone(), r["pictures"]["renamed"].clone()), expected, "{r}");
        assert_eq!(r["kv"]["kept"], 0, "a second time finds its own new name again: {r}");
        assert_eq!(kv(&b, &notes(&to), "n1").unwrap()["text"], text.replace("Plan%20%281%29.png", "Plan%20%281%29%202.png"));
    }
    assert_eq!(std::fs::read(made.join("Pictures/Plan (1).png")).unwrap(), png(9));
    assert_eq!(std::fs::read(made.join("Pictures/Plan (1) 2.png")).unwrap(), png(1));
    let u = undo(&b).await;
    assert_eq!(u["changed"], 0, "{u}");
    assert!(!made.join("Pictures/Plan (1) 2.png").exists() && made.join("Pictures/Tea.png").exists(), "what was there before stays");

    // Left out when asked.
    let (_, r) = a.post("/api/v1/data/backup", json!({ "passphrase": PASSPHRASE, "includePictures": false })).await;
    assert_eq!(r["counts"].get("files"), None, "{r}");
    a.stop().await;
    b.stop().await;
    logs_are_clean();
}

#[tokio::test]
async fn own_skills_come_back_and_apps_that_are_not_here_are_only_named() {
    let mut a = T::start().await;
    install(&a, manifest_with(json!([]))).await;
    let skill = a.profile().join("skills/triage");
    std::fs::create_dir_all(&skill).unwrap();
    std::fs::write(skill.join("SKILL.md"), "---\nname: triage\ndescription: Sort the mail\n---\n\nRead it first.\n").unwrap();
    let file = backup(&a).await;
    let mut b = T::start().await;
    let seen = preview(&b, &file).await;
    assert_eq!(seen["skills"], json!({ "add": 1, "here": 0, "differ": 0 }));
    let missing = seen["missingApps"].as_array().unwrap();
    assert_eq!((missing.len(), &missing[0]["add"], &missing[0]["from"]), (1, &json!(false), &json!("file")), "{seen}");
    let before = b.host().env().kv_get("core:additions", "x").unwrap();
    let r = restore(&b, &file, json!({})).await;
    assert_eq!((&r["skills"]["restored"], r["missingApps"].as_array().unwrap().len()), (&json!(1), 1), "{r}");
    assert_eq!(std::fs::read(b.profile().join("skills/triage/SKILL.md")).unwrap(), std::fs::read(skill.join("SKILL.md")).unwrap());
    let (_, apps) = b.get("/api/v1/apps").await;
    assert_eq!(apps.as_array().map(Vec::len), Some(0), "nothing is installed by a restore: {apps}");
    assert_eq!(b.host().env().kv_get("core:additions", "x").unwrap(), before);

    // One that was changed since stays when the restore is undone.
    std::fs::write(b.profile().join("skills/triage/SKILL.md"), "mine now").unwrap();
    assert_eq!(undo(&b).await["changed"], 1);
    let r = restore(&b, &file, json!({})).await;
    assert_eq!(r["skills"], json!({ "restored": 0, "kept": 1 }), "{r}");
    std::fs::remove_dir_all(b.profile().join("skills")).unwrap();
    restore(&b, &file, json!({})).await;
    undo(&b).await;
    assert!(!b.profile().join("skills/triage").exists());
    a.stop().await;
    b.stop().await;
    logs_are_clean();
}

/// A file sealed as Mini seals one, with this document in it.
fn sealed(doc: &Value) -> String {
    use mini_host::seal::backup::{seal, BackupSecret, SealOptions};
    b64(&seal(&serde_json::to_vec(doc).unwrap(), &BackupSecret::Passphrase(PASSPHRASE), &SealOptions::new("mini test")).unwrap())
}
fn document(version: u64, sections: &[(&str, Value)]) -> Value {
    let mut doc = json!({ "format": "mini-backup-data", "version": version, "createdAt": 7, "appNames": {}, "counts": {}, "digests": {} });
    for (name, v) in sections {
        doc[*name] = v.clone();
        doc["counts"][*name] = json!(v.as_array().unwrap().len());
        doc["digests"][*name] = json!(hex::encode(sha2::Sha256::digest(serde_json::to_vec(v).unwrap())));
    }
    doc
}

#[tokio::test]
async fn an_older_file_still_restores_and_a_newer_one_is_refused_in_plain_words() {
    let mut b = T::start().await;
    let (to, _) = here(&b).await;
    let old = "local:ws_0123456789abcdef0123456789abcdef";
    let kv_rows = json!([{ "namespace": notes(old), "key": "n1", "value": "from before", "updatedAt": 5 }]);
    let workspace = json!([{ "id": old, "name": "Personal", "folder": null, "createdAt": 1 }]);
    let file = sealed(&document(2, &[("workspaces", workspace.clone()), ("kv", kv_rows.clone())]));
    let seen = preview_into(&b, &file, "auto").await;
    assert_eq!((&seen["place"]["into"], &seen["missingApps"], &seen["settings"]["add"]), (&json!("here"), &json!([]), &json!(0)), "{seen}");
    restore(&b, &file, json!({ "into": "auto" })).await;
    assert_eq!(kv(&b, &notes(&to), "n1"), Some(json!("from before")));

    let (s, r) = b.post("/api/v1/data/restore/preview", with(&sealed(&document(4, &[("workspaces", workspace), ("kv", kv_rows)])), json!({}))).await;
    assert_eq!((s, r["error"]["message"].as_str()), (400, Some("This backup was made by a newer version of Mini. Update Mini to restore it.")), "{r}");
    b.stop().await;
    logs_are_clean();
}

/// A file can hold anything its maker put in it.
#[tokio::test]
async fn a_hostile_file_writes_nothing_outside_its_place() {
    let mut b = T::start().await;
    let (to, _) = here(&b).await;
    let of = |name: &str, bytes: &[u8]| json!({ "workspace": to, "name": name, "bytes": bytes.len(), "sha256": hex::encode(sha2::Sha256::digest(bytes)), "data": b64(bytes) });
    let mut wrong_hash = of("wrong.png", &png(1));
    wrong_hash["sha256"] = json!("00");
    let files = json!([of("../../escape.png", &png(1)), of("/tmp/abs.png", &png(1)), of("a/b.png", &png(1)), of(".hidden.png", &png(1)), of("page.html", b"<script>"), of("page.png", b"<script>"), of("con.png", &png(1)), wrong_hash, of("ok.png", &png(7)), of("ok.png", &png(8)), { "workspace": "local:ws_none", "name": "x.png", "sha256": "0", "data": "" }]);
    let settings = json!([
        { "key": "agent.mode", "value": "full" }, { "key": "developer.mode", "value": true }, { "key": "relay.config", "value": { "enabled": true } }, { "key": "privacy.release.mcp", "value": "allow" },
        { "key": "palette.quicklinks", "value": [{ "title": "x", "url": "javascript:alert(1)" }] }, { "key": "appearance.glass.wallpaper", "value": "/etc/passwd" }, { "key": "__proto__", "value": { "a": 1 } },
        { "app": "dev.mini.agent", "key": "hooks", "value": "{}" }, { "app": "../x", "key": "a", "value": 1 }, { "key": "appearance.accent", "value": "red" },
    ]);
    let skills = json!([{ "name": "../../evil", "text": "x" }, { "name": "Big", "text": "x" }, { "name": "huge", "text": "x".repeat(70_000) }, { "name": "fine", "text": "Do it." }]);
    let installed = json!([{ "id": "dev.x.app", "name": "Good\u{0}\napp", "from": "https://evil.example" }, { "id": "<b>", "name": "x", "from": "file" }, { "id": "dev.mini.gone", "name": "Gone", "from": "mini" }]);
    let file = sealed(&document(3, &[("workspaces", json!([])), ("kv", json!([])), ("files", files), ("settings", settings), ("skills", skills), ("installed", installed)]));
    let r = restore(&b, &file, json!({})).await;
    assert_eq!((&r["pictures"]["restored"], &r["settings"]["restored"], &r["skills"]["restored"]), (&json!(1), &json!(1), &json!(1)), "{r}");
    assert_eq!(r["missingApps"], json!([{ "id": "dev.x.app", "name": "Goodapp", "from": "file", "publisher": null, "add": false }]), "{r}");
    let folder = PathBuf::from(here(&b).await.1.unwrap());
    assert_eq!(std::fs::read(folder.join("Pictures/ok.png")).unwrap(), png(7));
    assert_eq!(std::fs::read_dir(folder.join("Pictures")).unwrap().count(), 1);
    assert_eq!(std::fs::read_dir(b.dir.path()).unwrap().count(), 1, "nothing beside the profile");
    let (_, all) = b.get("/api/v1/settings").await;
    assert_eq!((&all["agent.mode"], &all["developer.mode"], all.get("privacy.release.mcp"), &all["appearance.accent"]), (&json!("ask"), &json!(false), None, &json!("red")));
    b.stop().await;
    logs_are_clean();
}
