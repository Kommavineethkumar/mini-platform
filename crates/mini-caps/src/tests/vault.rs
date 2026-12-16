use crate::testutil::*;
use crate::vault::*;
use crate::vault_cap::VaultCap;
use mini_contract::*;
use serde_json::{json, Value};

fn login(site: &str, user: &str, pw: &str) -> NewVaultItem {
    serde_json::from_value(json!({"kind": "login", "site": site, "username": user, "password": pw}))
        .unwrap()
}

fn read_all(dir: &std::path::Path) -> Vec<(String, Vec<u8>)> {
    let vdir = dir.join("vault");
    let mut out = Vec::new();
    for e in std::fs::read_dir(&vdir).unwrap() {
        let e = e.unwrap();
        out.push((
            e.file_name().to_string_lossy().into_owned(),
            std::fs::read(e.path()).unwrap(),
        ));
    }
    out
}

fn contains(hay: &[u8], needle: &str) -> bool {
    hay.windows(needle.len()).any(|w| w == needle.as_bytes())
}

#[test]
fn create_list_secret_reveal_update_delete() {
    let tmp = tempfile::tempdir().unwrap();
    let v = Vault::open(tmp.path()).unwrap();
    assert_eq!(
        v.status(),
        VaultStatus {
            initialized: false,
            locked: false,
            item_count: 0
        }
    );
    assert!(v.list(None).is_empty());

    let before = now_ms();
    let m = v
        .create(serde_json::from_value(json!({"name": "GitHub", "kind": "login", "site": "https://github.com", "username": "vinny", "password": "hunter2-ZZ", "totpSecret": "JBSWY3DP", "notes": "work"})).unwrap())
        .unwrap();
    let plain = v.create(login("example.org", "", "pw-2")).unwrap();
    let key = v
        .create(
            serde_json::from_value(
                json!({"kind": "api_key", "provider": "anthropic", "key": "sk-ant-1234"}),
            )
            .unwrap(),
        )
        .unwrap();
    let note = v
        .create(
            serde_json::from_value(
                json!({"name": "wifi", "kind": "note", "text": "the code is 4711"}),
            )
            .unwrap(),
        )
        .unwrap();
    let tok = v.create(serde_json::from_value(json!({"kind": "portal_token", "portalUrl": "https://portal.acme.test", "token": "tok_abc"})).unwrap()).unwrap();
    let after = now_ms();

    assert_eq!(
        v.status(),
        VaultStatus {
            initialized: true,
            locked: false,
            item_count: 5
        }
    );
    assert_eq!(
        (
            m.kind.as_str(),
            m.name.as_str(),
            m.site.as_deref(),
            m.username.as_deref(),
            m.has_totp
        ),
        (
            "login",
            "GitHub",
            Some("https://github.com"),
            Some("vinny"),
            true
        )
    );
    assert_eq!(key.name, "anthropic"); // defaulted from the provider
    assert_eq!(note.site, None);

    // metadata never carries secrets. Each item carries only the meta fields. The generated ones (a random id, two
    // millisecond times) are left out of the text search, since a short secret such as "4711" can occur by chance
    // inside them (Task 11a: gate run 5 failed on exactly that). They are pinned exactly instead: each listed id is
    // the id `create` returned for that item, and both times fall within the span of the create calls, so neither
    // can carry a secret.
    let created: Vec<VaultItemMeta> =
        vec![m.clone(), plain, key.clone(), note.clone(), tok.clone()];
    let mut metas: Value = serde_json::to_value(v.list(None)).unwrap();
    let mut seen = Vec::new();
    for m in metas.as_array_mut().unwrap() {
        let m = m.as_object_mut().unwrap();
        for k in m.keys() {
            assert!(
                [
                    "id",
                    "kind",
                    "name",
                    "site",
                    "username",
                    "hasTotp",
                    "createdAt",
                    "updatedAt"
                ]
                .contains(&k.as_str()),
                "unexpected field {k} in list()"
            );
        }
        let id = m.remove("id").unwrap();
        let id = id.as_str().unwrap().to_string();
        let made = created
            .iter()
            .find(|c| c.id == id)
            .unwrap_or_else(|| panic!("listed id {id} is not an id that create returned"));
        assert_eq!(
            m["name"],
            made.name.as_str(),
            "id {id} is listed under another item"
        );
        assert!(!seen.contains(&id), "id {id} listed twice");
        seen.push(id);
        for t in ["createdAt", "updatedAt"] {
            let at = m
                .remove(t)
                .unwrap()
                .as_i64()
                .expect("a number of milliseconds");
            assert!(
                (before..=after).contains(&at),
                "{t} {at} is outside the create calls ({before}..={after})"
            );
        }
    }
    assert_eq!(seen.len(), created.len());
    let listed = serde_json::to_string(&metas).unwrap();
    for secret in [
        "hunter2-ZZ",
        "JBSWY3DP",
        "sk-ant-1234",
        "the code is 4711",
        "tok_abc",
        "pw-2",
    ] {
        assert!(!listed.contains(secret), "{secret} leaked into list()");
    }
    assert_eq!(v.list(None).len(), 5);
    let names: Vec<String> = v.list(None).into_iter().map(|m| m.name).collect();
    assert_eq!(
        names,
        vec![
            "anthropic",
            "example.org",
            "GitHub",
            "https://portal.acme.test",
            "wifi"
        ]
    );

    // filters: by host (subdomains match), by name, none
    assert_eq!(v.list(Some("github.com")).len(), 1);
    assert_eq!(v.list(Some("https://gist.github.com/x")).len(), 1);
    assert_eq!(
        v.list(Some("https://login.example.org:8443/a?b=c")).len(),
        1
    );
    assert_eq!(v.list(Some("gith")).len(), 1);
    assert_eq!(v.list(Some("nothing-here")).len(), 0);
    assert_eq!(v.list(Some("")).len(), 5);

    assert_eq!(v.secret(&m.id, "password").unwrap(), "hunter2-ZZ");
    assert_eq!(v.secret(&m.id, "username").unwrap(), "vinny");
    assert_eq!(v.secret(&m.id, "totpSecret").unwrap(), "JBSWY3DP");
    assert_eq!(v.secret(&key.id, "key").unwrap(), "sk-ant-1234");
    assert_eq!(v.secret(&tok.id, "token").unwrap(), "tok_abc");
    assert_eq!(v.secret(&note.id, "text").unwrap(), "the code is 4711");
    assert_eq!(
        v.secret(&key.id, "password").unwrap_err().code,
        ErrorCode::NotFound
    );
    assert_eq!(
        v.secret("vit_missing", "key").unwrap_err().code,
        ErrorCode::NotFound
    );

    let full = v.reveal(&m.id).unwrap();
    let j = serde_json::to_value(&full).unwrap();
    assert_eq!(
        (j["kind"].clone(), j["password"].clone(), j["notes"].clone()),
        (json!("login"), json!("hunter2-ZZ"), json!("work"))
    );
    assert!(
        !format!("{full:?}").contains("hunter2"),
        "Debug must not print secrets"
    );

    // update: partial fields, rename, clearing an optional field
    let up = v
        .update(
            &m.id,
            serde_json::from_value(json!({"name": "GH", "password": "new-pass", "notes": null}))
                .unwrap(),
        )
        .unwrap();
    assert_eq!(up.name, "GH");
    assert!(up.updated_at >= m.updated_at);
    assert_eq!(v.secret(&m.id, "password").unwrap(), "new-pass");
    assert_eq!(v.secret(&m.id, "username").unwrap(), "vinny");
    assert_eq!(
        v.secret(&m.id, "notes").unwrap_err().code,
        ErrorCode::NotFound
    );
    assert_eq!(
        v.update(
            &m.id,
            serde_json::from_value(json!({"kind": "note"})).unwrap()
        )
        .unwrap_err()
        .code,
        ErrorCode::InvalidInput
    );
    assert_eq!(
        v.update(
            &m.id,
            serde_json::from_value(json!({"password": ""})).unwrap()
        )
        .unwrap_err()
        .code,
        ErrorCode::InvalidInput
    );
    assert_eq!(
        v.update(
            &m.id,
            serde_json::from_value(json!({"token": "x"})).unwrap()
        )
        .unwrap()
        .id,
        m.id
    ); // unknown fields are ignored

    // validation
    assert_eq!(
        v.create(login("", "u", "p")).unwrap_err().code,
        ErrorCode::InvalidInput
    );
    assert_eq!(
        v.create(login("a.com", "u", "")).unwrap_err().code,
        ErrorCode::InvalidInput
    );
    assert!(serde_json::from_value::<NewVaultItem>(json!({"kind": "wat"})).is_err());

    v.delete(&note.id).unwrap();
    assert_eq!(v.delete(&note.id).unwrap_err().code, ErrorCode::NotFound);
    assert_eq!(v.status().item_count, 4);
    assert_eq!(v.reveal(&note.id).unwrap_err().code, ErrorCode::NotFound);
}

#[test]
fn files_are_encrypted_private_and_persistent() {
    let tmp = tempfile::tempdir().unwrap();
    let id;
    {
        let v = Vault::open(tmp.path()).unwrap();
        id = v.create(serde_json::from_value(json!({"name": "My Bank", "kind": "login", "site": "bank.example", "username": "alice-the-user", "password": "correct-horse-battery"})).unwrap()).unwrap().id;
        v.create(
            serde_json::from_value(
                json!({"kind": "note", "name": "n", "text": "plain-text-marker-9"}),
            )
            .unwrap(),
        )
        .unwrap();
    }
    let files = read_all(tmp.path());
    let names: Vec<&str> = files.iter().map(|f| f.0.as_str()).collect();
    assert!(names.contains(&"vault.json.enc"), "{names:?}");
    assert!(
        !names.iter().any(|n| n.ends_with(".tmp")),
        "temp files must not be left behind: {names:?}"
    );
    for (name, bytes) in &files {
        for needle in [
            "correct-horse-battery",
            "alice-the-user",
            "bank.example",
            "My Bank",
            "plain-text-marker-9",
            "\"password\"",
            "\"site\"",
        ] {
            assert!(!contains(bytes, needle), "{name} contains {needle}");
        }
    }
    let enc = &files.iter().find(|f| f.0 == "vault.json.enc").unwrap().1;
    let parsed: Value = serde_json::from_slice(enc).expect("envelope is JSON");
    assert_eq!(parsed["items"].as_array().unwrap().len(), 2);
    assert_eq!(parsed["cipher"], "xchacha20poly1305");

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        for f in ["vault.json.enc", "master.key"] {
            let p = tmp.path().join("vault").join(f);
            if p.exists() {
                assert_eq!(
                    std::fs::metadata(&p).unwrap().permissions().mode() & 0o777,
                    0o600,
                    "{f}"
                );
            } else {
                if !cfg!(target_os = "macos") {
                    panic!("{f} missing");
                }
            }
        }
    }

    // reopen from disk
    let v = Vault::open(tmp.path()).unwrap();
    assert_eq!(
        v.status(),
        VaultStatus {
            initialized: true,
            locked: false,
            item_count: 2
        }
    );
    assert_eq!(v.secret(&id, "password").unwrap(), "correct-horse-battery");
    assert_eq!(v.list(Some("bank.example"))[0].name, "My Bank");
    drop(v);

    // a flipped ciphertext bit is detected, not decrypted into garbage
    let path = tmp.path().join("vault/vault.json.enc");
    let mut j: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    let sealed = j["items"][0]["sealed"].as_str().unwrap().to_string();
    let (head, body) = sealed.rsplit_once(':').unwrap();
    let mut raw = base64_decode(body);
    let last = raw.len() - 1;
    raw[last] ^= 1;
    j["items"][0]["sealed"] = json!(format!("{head}:{}", base64_encode(&raw)));
    std::fs::write(&path, serde_json::to_vec(&j).unwrap()).unwrap();
    let v = Vault::open(tmp.path()).unwrap();
    let bad = j["items"][0]["id"].as_str().unwrap().to_string();
    assert_eq!(v.reveal(&bad).unwrap_err().code, ErrorCode::Internal);
    assert_eq!(
        v.list(None).len(),
        1,
        "the damaged item is skipped, the rest still works"
    );

    // swapping ciphertext between items is detected too (the item id is authenticated)
    drop(v);
    let mut j: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    let (a, b) = (j["items"][0].clone(), j["items"][1].clone());
    j["items"][0] = json!({"id": a["id"], "sealed": b["sealed"]});
    std::fs::write(&path, serde_json::to_vec(&j).unwrap()).unwrap();
    let v = Vault::open(tmp.path()).unwrap();
    assert!(v.reveal(a["id"].as_str().unwrap()).is_err());
}

fn base64_decode(s: &str) -> Vec<u8> {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.decode(s).unwrap()
}
fn base64_encode(b: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.encode(b)
}

#[test]
fn passphrase_lock_and_unlock() {
    let tmp = tempfile::tempdir().unwrap();
    let id;
    {
        let v = Vault::open(tmp.path()).unwrap();
        v.unlock(Some("correct horse")).unwrap(); // first use creates a passphrase-protected vault
        assert!(v.has_passphrase());
        assert_eq!(
            v.status(),
            VaultStatus {
                initialized: true,
                locked: false,
                item_count: 0
            }
        );
        id = v.create(login("a.example", "u", "pw-secret-1")).unwrap().id;
        assert_eq!(v.list(None).len(), 1);

        v.lock();
        assert_eq!(
            v.status(),
            VaultStatus {
                initialized: true,
                locked: true,
                item_count: 1
            }
        );
        assert!(v.list(None).is_empty());
        assert_eq!(
            v.secret(&id, "password").unwrap_err().code,
            ErrorCode::Forbidden
        );
        assert_eq!(v.reveal(&id).unwrap_err().code, ErrorCode::Forbidden);
        assert_eq!(
            v.create(login("b.example", "u", "p")).unwrap_err().code,
            ErrorCode::Forbidden
        );
        assert_eq!(v.delete(&id).unwrap_err().code, ErrorCode::Forbidden);

        assert_eq!(
            v.unlock(Some("wrong")).unwrap_err().code,
            ErrorCode::Forbidden
        );
        assert_eq!(v.unlock(None).unwrap_err().code, ErrorCode::InvalidInput);
        assert!(v.status().locked);
        v.unlock(Some("correct horse")).unwrap();
        assert!(!v.status().locked);
        assert_eq!(v.secret(&id, "password").unwrap(), "pw-secret-1");
    }
    // nothing key-like is stored beside the encrypted file
    let files = read_all(tmp.path());
    assert!(
        files.iter().all(|f| f.0 == "vault.json.enc"),
        "{:?}",
        files.iter().map(|f| &f.0).collect::<Vec<_>>()
    );
    assert!(!contains(&files[0].1, "pw-secret-1"));

    // a new process (fresh open) starts locked
    let v = Vault::open(tmp.path()).unwrap();
    assert_eq!(
        v.status(),
        VaultStatus {
            initialized: true,
            locked: true,
            item_count: 1
        }
    );
    v.unlock(Some("correct horse")).unwrap();
    assert_eq!(v.list(None).len(), 1);

    // change the passphrase: old one stops working, items are untouched
    v.set_passphrase(Some("battery staple")).unwrap();
    drop(v);
    let v = Vault::open(tmp.path()).unwrap();
    assert_eq!(
        v.unlock(Some("correct horse")).unwrap_err().code,
        ErrorCode::Forbidden
    );
    v.unlock(Some("battery staple")).unwrap();
    assert_eq!(v.secret(&id, "password").unwrap(), "pw-secret-1");

    // remove the passphrase: key moves to master.key (or the Keychain) and the vault opens by itself
    v.set_passphrase(None).unwrap();
    drop(v);
    let v = Vault::open(tmp.path()).unwrap();
    assert!(!v.has_passphrase());
    assert!(!v.status().locked);
    assert_eq!(v.secret(&id, "password").unwrap(), "pw-secret-1");
    assert_eq!(
        v.set_passphrase(Some("")).unwrap_err().code,
        ErrorCode::InvalidInput
    );
    v.set_passphrase(Some("again")).unwrap();
    assert!(
        !tmp.path().join("vault/master.key").exists(),
        "master.key must be removed once a passphrase is set"
    );
}

#[test]
fn handles_for_the_same_profile_share_lock_state() {
    let tmp = tempfile::tempdir().unwrap();
    let a = Vault::open(tmp.path()).unwrap();
    a.unlock(Some("pw")).unwrap();
    a.create(login("s.example", "u", "p")).unwrap();
    let b = Vault::open(tmp.path()).unwrap();
    assert_eq!(b.list(None).len(), 1);
    a.lock();
    assert!(b.status().locked);
    b.unlock(Some("pw")).unwrap();
    assert!(!a.status().locked);
    fn is_send_sync<T: Send + Sync + Clone>() {}
    is_send_sync::<Vault>();
}

fn cons() -> Value {
    json!({})
}

#[tokio::test]
async fn vault_capability_lists_metadata_and_fills_webviews() {
    let env = FakeEnv::temp();
    let v = Vault::open(&env.profile).unwrap();
    let login_id = v.create(serde_json::from_value(json!({"name": "Shop", "kind": "login", "site": "shop.example", "username": "bob", "password": "bobs-password"})).unwrap()).unwrap().id;
    let key_id = v
        .create(
            serde_json::from_value(
                json!({"kind": "api_key", "provider": "openai", "key": "sk-live"}),
            )
            .unwrap(),
        )
        .unwrap()
        .id;

    let r = call_cap(
        &env,
        &VaultCap,
        Some("dev.browser"),
        "w",
        "list",
        json!({"site": "https://www.shop.example/login"}),
        cons(),
    )
    .await
    .unwrap();
    let text = r.to_string();
    assert_eq!(r["items"].as_array().unwrap().len(), 1);
    assert_eq!(r["items"][0]["username"], "bob");
    assert!(!text.contains("bobs-password") && !text.contains("sk-live"));
    let all = call_cap(
        &env,
        &VaultCap,
        Some("dev.browser"),
        "w",
        "list",
        json!({}),
        cons(),
    )
    .await
    .unwrap();
    assert_eq!(all["items"].as_array().unwrap().len(), 2);
    let only = call_cap(
        &env,
        &VaultCap,
        Some("dev.browser"),
        "w",
        "list",
        json!({"kind": "api_key"}),
        cons(),
    )
    .await
    .unwrap();
    assert_eq!(only["items"].as_array().unwrap().len(), 1);

    // fill goes to the desktop capability as the system actor, and the secret is not in the reply
    let r = call_cap(
        &env,
        &VaultCap,
        Some("dev.browser"),
        "w",
        "fill",
        json!({"webviewId": "wv_1", "itemId": login_id}),
        cons(),
    )
    .await
    .unwrap();
    assert!(!r.to_string().contains("bobs-password"));
    {
        let calls = env.cap_calls.lock().unwrap();
        assert_eq!(calls.len(), 1);
        let (actor, app, _ctx, capability, op, args) = &calls[0];
        assert_eq!(actor, &Actor::System);
        assert_eq!(app, "dev.browser", "routed under the asking app so the desktop can check page ownership");
        assert_eq!(
            (capability.as_str(), op.as_str()),
            ("host.webview", "fillCredentials")
        );
        assert_eq!(
            (
                args["id"].clone(),
                args["username"].clone(),
                args["password"].clone()
            ),
            (json!("wv_1"), json!("bob"), json!("bobs-password"))
        );
        assert_eq!(args["appId"], "dev.browser");
        // the login's site goes along, so the desktop fills only a page on that site
        assert_eq!(args["site"], "shop.example");
    }
    // only logins can be filled; unknown ids fail; a locked vault refuses
    let e = call_cap(
        &env,
        &VaultCap,
        Some("dev.browser"),
        "w",
        "fill",
        json!({"webviewId": "wv_1", "itemId": key_id}),
        cons(),
    )
    .await
    .unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
    let e = call_cap(
        &env,
        &VaultCap,
        Some("dev.browser"),
        "w",
        "fill",
        json!({"webviewId": "wv_1", "itemId": "vit_nope"}),
        cons(),
    )
    .await
    .unwrap_err();
    assert_eq!(e.code, ErrorCode::NotFound);
    assert_eq!(env.cap_calls.lock().unwrap().len(), 1);

    // `use` is host-internal: apps are refused, the system actor gets the value
    let e = call_cap(
        &env,
        &VaultCap,
        Some("dev.browser"),
        "w",
        "use",
        json!({"itemId": key_id, "field": "key"}),
        cons(),
    )
    .await
    .unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    let env_dyn: std::sync::Arc<dyn HostEnv> = env.clone();
    let out = VaultCap
        .call(CapCall {
            actor: Actor::System,
            app_id: None,
            context: ctx("w"),
            op: "use".into(),
            args: json!({"itemId": key_id}),
            constraints: json!({}),
            env: env_dyn,
        })
        .await
        .unwrap();
    match out {
        CapOutput::Json(v) => assert_eq!(v["value"], "sk-live"),
        _ => panic!(),
    }

    v.lock(); // no passphrase set, but locking still drops the key from memory
    let e = call_cap(
        &env,
        &VaultCap,
        Some("dev.browser"),
        "w",
        "fill",
        json!({"webviewId": "wv_1", "itemId": login_id}),
        cons(),
    )
    .await
    .unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    let l = call_cap(
        &env,
        &VaultCap,
        Some("dev.browser"),
        "w",
        "list",
        json!({}),
        cons(),
    )
    .await
    .unwrap();
    assert_eq!(l["items"].as_array().unwrap().len(), 0);
    assert_eq!(l["locked"], true);
}

/// Everyday basics, lane 11 (Browser offers to save a login): `saveLogin` creates the login when the site has none for that
/// sign-in name, changes only the password when it differs (the 2FA secret and notes stay), and says so when nothing changed.
#[tokio::test]
async fn vault_capability_saves_a_login_once_and_updates_only_a_password_that_differs() {
    let env = FakeEnv::temp();
    let call = |args| call_cap(&env, &VaultCap, Some("dev.vault"), "w", "saveLogin", args, json!({}));
    let first = call(json!({ "site": "https://example.com/login", "username": "ava", "password": "first-password" })).await.unwrap();
    assert_eq!(first["status"], "created");
    assert_eq!(first["item"]["site"], "example.com", "only the host is kept, never the path of the sign-in page");
    assert_eq!(first["item"]["username"], "ava");
    assert!(!first.to_string().contains("first-password"));
    let id = first["item"]["id"].as_str().unwrap().to_string();
    let vault = Vault::open(&env.profile).unwrap();
    vault.update(&id, serde_json::from_value(json!({ "totpSecret": "JBSWY3DP", "notes": "kept-note" })).unwrap()).unwrap();

    let same = call(json!({ "site": "example.com", "username": "ava", "password": "first-password" })).await.unwrap();
    assert_eq!((same["status"].as_str(), same["item"]["id"].as_str()), (Some("unchanged"), Some(id.as_str())));

    let changed = call(json!({ "site": "EXAMPLE.com", "username": "ava", "password": "second-password" })).await.unwrap();
    assert_eq!((changed["status"].as_str(), changed["item"]["id"].as_str()), (Some("updated"), Some(id.as_str())));
    assert!(!changed.to_string().contains("second-password"));
    assert_eq!(changed["item"]["hasTotp"], true);
    assert_eq!(vault.secret(&id, "password").unwrap(), "second-password");
    assert_eq!(vault.secret(&id, "notes").unwrap(), "kept-note");

    // Another sign-in name, or another site (a subdomain is another site here), is a new login.
    assert_eq!(call(json!({ "site": "example.com", "username": "ben", "password": "pw" })).await.unwrap()["status"], "created");
    assert_eq!(call(json!({ "site": "mail.example.com", "username": "ava", "password": "pw" })).await.unwrap()["status"], "created");
    assert_eq!(vault.list(None).len(), 3);

    for (bad, why) in [
        (json!({ "username": "ava", "password": "pw" }), "site"),
        (json!({ "site": "  ", "username": "ava", "password": "pw" }), "site"),
        (json!({ "site": "example.com", "username": "ava" }), "password"),
        (json!({ "site": "example.com", "username": "ava", "password": "" }), "password"),
        (json!({ "site": "example.com", "username": 7, "password": "pw" }), "username"),
    ] {
        let e = call(bad).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidInput, "{why}");
        assert!(e.message.contains(why), "{}", e.message);
    }
    assert_eq!(vault.list(None).len(), 3);

    let agent_env: std::sync::Arc<dyn HostEnv> = env.clone();
    let refused = VaultCap.call(CapCall {
        actor: Actor::Agent { run_id: "run-1".into(), app_id: "dev.vault".into() },
        app_id: Some("dev.vault".into()), context: ctx("w"), op: "saveLogin".into(),
        args: json!({ "site": "example.com", "username": "ava", "password": "from-an-agent" }),
        constraints: json!({}), env: agent_env,
    }).await;
    assert_eq!(refused.err().map(|e| e.code), Some(ErrorCode::Forbidden));
    assert_eq!(vault.secret(&id, "password").unwrap(), "second-password");

    vault.set_passphrase(Some("a long passphrase")).unwrap();
    vault.lock();
    assert_eq!(call(json!({ "site": "example.com", "username": "ava", "password": "pw" })).await.unwrap_err().code, ErrorCode::Forbidden);
}

#[test]
fn vault_ops_have_sane_side_effects() {
    let c = VaultCap;
    assert_eq!(c.op_side_effect("list"), SideEffect::None);
    assert_eq!(c.op_side_effect("fill"), SideEffect::External);
    assert_eq!(c.op_side_effect("create"), SideEffect::Local);
    assert_eq!(c.op_side_effect("saveLogin"), SideEffect::Local);
    assert!(c.ops().contains(&"saveLogin"));
    assert_eq!(c.op_side_effect("delete"), SideEffect::Destructive);
    assert_eq!(c.op_side_effect("totpCode"), SideEffect::External);
    for op in ["list", "fill", "use", "totpCode", "create", "delete", "generatePassword", "checkPassword"] {
        assert!(c.ops().contains(&op));
    }
}

#[tokio::test]
async fn vault_capability_creates_deletes_and_keeps_secrets_private() {
    let env = FakeEnv::temp();
    let call = |app, op, args| call_cap(&env, &VaultCap, app, "w", op, args, json!({}));
    let created = call(Some("dev.vault"), "create", json!({
        "kind": "login", "name": "Work", "site": "https://example.com", "username": "ava",
        "password": "private-password", "totpSecret": "JBSWY3DP", "notes": "private-note"
    })).await.unwrap();
    assert_eq!(created["name"], "Work");
    assert_eq!(created["hasTotp"], true);
    assert!(!created.to_string().contains("private-password"));
    assert!(!created.to_string().contains("JBSWY3DP"));
    assert!(!created.to_string().contains("private-note"));

    let code = call(Some("dev.vault"), "totpCode", json!({ "itemId": created["id"] })).await.unwrap();
    assert_eq!(code["code"].as_str().unwrap().len(), 6);
    assert!(code["secondsRemaining"].as_u64().unwrap() > 0);
    assert!(!code.to_string().contains("JBSWY3DP"));

    assert_eq!(call(None, "create", json!({ "kind": "login", "site": "example.com", "password": "pw", "totpSecret": "not-base32!" })).await.unwrap_err().code, ErrorCode::InvalidInput);
    assert_eq!(call(None, "create", json!({ "kind": "portal_token", "portalUrl": "https://portal.example", "token": "portal-secret" })).await.unwrap_err().code, ErrorCode::Forbidden);

    let portal = Vault::open(&env.profile).unwrap().create(serde_json::from_value(json!({
        "kind": "portal_token", "portalUrl": "https://portal.example", "token": "portal-secret"
    })).unwrap()).unwrap();
    assert_eq!(call(None, "delete", json!({ "id": portal.id })).await.unwrap_err().code, ErrorCode::Forbidden);
    let removed = call(None, "delete", json!({ "itemId": created["id"] })).await.unwrap();
    assert_eq!(removed, json!({ "ok": true, "id": created["id"] }));

    let agent_env: std::sync::Arc<dyn HostEnv> = env.clone();
    for op in ["create", "delete", "totpCode"] {
        let args = if op == "create" { json!({ "kind": "note", "text": "secret" }) } else { json!({ "id": portal.id }) };
        let result = VaultCap.call(CapCall {
            actor: Actor::Agent { run_id: "run-1".into(), app_id: "dev.vault".into() },
            app_id: Some("dev.vault".into()), context: ctx("w"), op: op.into(), args,
            constraints: json!({}), env: agent_env.clone(),
        }).await;
        match result {
            Err(error) => assert_eq!(error.code, ErrorCode::Forbidden, "{op}"),
            Ok(_) => panic!("{op} unexpectedly allowed an agent"),
        }
    }
}

// ------------------------------------------------------------------ keyring mode and the version 1 migration

mod keyring_mode {
    use super::*;
    use mini_seal::{DataKey, KeyId, Sealer, XChaChaSealer};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;

    /// A stand-in for the host's keyring: locks and unlocks on demand.
    struct Source {
        locked: AtomicBool,
        key: DataKey,
    }
    impl VaultKeySource for Source {
        fn sealer(&self) -> Result<Arc<dyn Sealer>, VaultKeyError> {
            if self.locked.load(Ordering::SeqCst) {
                return Err(VaultKeyError::Locked);
            }
            Ok(Arc::new(XChaChaSealer::single(KeyId(1), &self.key).unwrap()))
        }
    }
    fn with_source(dir: &std::path::Path) -> Arc<Source> {
        let s = Arc::new(Source { locked: AtomicBool::new(false), key: DataKey::generate().unwrap() });
        set_key_source(dir, s.clone());
        s
    }
    fn all_bytes(dir: &std::path::Path) -> Vec<(String, Vec<u8>)> {
        fn walk(p: &std::path::Path, out: &mut Vec<(String, Vec<u8>)>) {
            for e in std::fs::read_dir(p).unwrap() {
                let e = e.unwrap();
                if e.path().is_dir() {
                    walk(&e.path(), out);
                } else {
                    out.push((e.path().display().to_string(), std::fs::read(e.path()).unwrap()));
                }
            }
        }
        let mut v = vec![];
        walk(dir, &mut v);
        v
    }

    /// A version 1 file as the old vault wrote it (master key in `master.key`), made here with the old format.
    fn write_v1_key_vault(dir: &std::path::Path, items: &[(&str, Value)]) -> Vec<u8> {
        use base64::Engine;
        use chacha20poly1305::aead::{Aead, KeyInit, Payload};
        use chacha20poly1305::{XChaCha20Poly1305, XNonce};
        let key = [7u8; 32];
        let vdir = dir.join("vault");
        std::fs::create_dir_all(&vdir).unwrap();
        std::fs::write(vdir.join("master.key"), hex::encode(key)).unwrap();
        let b = base64::engine::general_purpose::STANDARD;
        let cipher = XChaCha20Poly1305::new_from_slice(&key).unwrap();
        let enc: Vec<Value> = items
            .iter()
            .map(|(id, body)| {
                let nonce = [3u8; 24];
                let aad = [b"mini.vault.item.v1:".as_slice(), id.as_bytes()].concat();
                let ct = cipher.encrypt(&XNonce::from(nonce), Payload { msg: &serde_json::to_vec(body).unwrap(), aad: &aad }).unwrap();
                json!({"id": id, "nonce": b.encode(nonce), "ct": b.encode(ct)})
            })
            .collect();
        let file = json!({"version": 1, "cipher": "xchacha20poly1305", "kdf": null, "wrappedKey": null, "items": enc});
        std::fs::write(vdir.join("vault.json.enc"), serde_json::to_vec_pretty(&file).unwrap()).unwrap();
        key.to_vec()
    }

    fn login_body(id: &str, site: &str, pw: &str) -> Value {
        json!({"id": id, "name": site, "createdAt": 1, "updatedAt": 2, "kind": "login", "site": site, "username": "u", "password": pw})
    }

    #[test]
    fn the_vault_follows_the_keyring_lock_and_unlock_and_keeps_no_key_of_its_own() {
        let tmp = tempfile::tempdir().unwrap();
        let src = with_source(tmp.path());
        let v = Vault::open(tmp.path()).unwrap();
        let id = v.create(login("keyring.example", "ann", "pw-in-keyring-mode-77")).unwrap().id;
        assert_eq!(v.status(), VaultStatus { initialized: true, locked: false, item_count: 1 });

        // the keyring locks (auto-lock, lost key): the vault is locked at once, lists nothing, refuses everything
        src.locked.store(true, Ordering::SeqCst);
        assert!(v.status().locked);
        assert!(v.list(None).is_empty());
        assert_eq!(v.reveal(&id).unwrap_err().code, ErrorCode::Forbidden);
        assert_eq!(v.create(login("x.example", "x", "pw")).unwrap_err().code, ErrorCode::Forbidden);
        assert_eq!(v.unlock(None).unwrap_err().code, ErrorCode::Forbidden, "unlocking the vault cannot open a locked keyring");

        // the keyring opens again: the vault opens with it, nothing else to do
        src.locked.store(false, Ordering::SeqCst);
        assert!(!v.status().locked);
        assert_eq!(v.secret(&id, "password").unwrap(), "pw-in-keyring-mode-77");

        // an explicit lock needs unlock(None), like the old keychain mode
        v.lock();
        assert!(v.status().locked);
        v.unlock(None).unwrap();
        assert!(!v.status().locked);

        // no key and no plaintext on disk
        for (name, bytes) in all_bytes(tmp.path()) {
            assert!(!name.ends_with("master.key"), "no key file in keyring mode: {name}");
            assert!(!contains(&bytes, "pw-in-keyring-mode-77") && !contains(&bytes, "keyring.example"), "{name}");
        }
        let j: Value = serde_json::from_slice(&std::fs::read(tmp.path().join("vault/vault.json.enc")).unwrap()).unwrap();
        assert_eq!((j["version"].as_u64(), j["mode"].as_str()), (Some(2), Some("keyring")));
        assert!(j["items"][0]["sealed"].as_str().unwrap().starts_with("mini-seal:1:1:"));
        // another process (a reopened handle) with the right source still reads it
        drop(v);
        let v = Vault::open(tmp.path()).unwrap();
        assert_eq!(v.secret(&id, "password").unwrap(), "pw-in-keyring-mode-77");
    }

    #[test]
    fn a_version_1_key_vault_is_migrated_and_the_old_key_is_removed() {
        let tmp = tempfile::tempdir().unwrap();
        let old_key = write_v1_key_vault(tmp.path(), &[("vit_a", login_body("vit_a", "old.example", "old-secret-one-55")), ("vit_b", login_body("vit_b", "two.example", "old-secret-two-66"))]);
        let _src = with_source(tmp.path());
        let v = Vault::open(tmp.path()).unwrap();
        // migrated on open: both items readable, same ids, same fields
        assert_eq!(v.status(), VaultStatus { initialized: true, locked: false, item_count: 2 });
        assert_eq!(v.secret("vit_a", "password").unwrap(), "old-secret-one-55");
        assert_eq!(v.reveal("vit_b").unwrap().created_at, 1);
        assert_eq!(v.list(Some("two.example")).len(), 1);
        // the old key is gone, nothing on disk holds it or a secret
        assert!(!tmp.path().join("vault/master.key").exists());
        let hexed = hex::encode(&old_key);
        for (name, bytes) in all_bytes(tmp.path()) {
            assert!(!contains(&bytes, &hexed) && !contains(&bytes, "old-secret-one-55"), "{name}");
        }
        let j: Value = serde_json::from_slice(&std::fs::read(tmp.path().join("vault/vault.json.enc")).unwrap()).unwrap();
        assert_eq!(j["version"], 2);
        assert!(j["items"][0].get("ct").is_none() && j["items"][0]["sealed"].is_string());
        // idempotent
        drop(v);
        let v = Vault::open(tmp.path()).unwrap();
        assert_eq!(v.list(None).len(), 2);
    }

    #[test]
    fn a_migration_waits_for_the_keyring_and_never_loses_items() {
        let tmp = tempfile::tempdir().unwrap();
        write_v1_key_vault(tmp.path(), &[("vit_a", login_body("vit_a", "wait.example", "waiting-secret-12"))]);
        let src = with_source(tmp.path());
        src.locked.store(true, Ordering::SeqCst);
        let v = Vault::open(tmp.path()).unwrap();
        assert!(v.status().locked, "locked keyring: the version 1 file is untouched");
        assert!(tmp.path().join("vault/master.key").exists());
        src.locked.store(false, Ordering::SeqCst);
        assert_eq!(v.secret("vit_a", "password").unwrap(), "waiting-secret-12");
        assert!(!tmp.path().join("vault/master.key").exists(), "removed once the new file is safely written");
    }

    #[test]
    fn a_stray_master_key_next_to_a_keyring_vault_is_removed() {
        let tmp = tempfile::tempdir().unwrap();
        let _src = with_source(tmp.path());
        let v = Vault::open(tmp.path()).unwrap();
        v.create(login("s.example", "u", "pw-stray-1")).unwrap();
        drop(v);
        // an interrupted migration left a key behind
        std::fs::write(tmp.path().join("vault/master.key"), "00".repeat(32)).unwrap();
        let v = Vault::open(tmp.path()).unwrap();
        assert_eq!(v.list(None).len(), 1);
        assert!(!tmp.path().join("vault/master.key").exists());
    }

    #[test]
    fn a_version_1_passphrase_vault_keeps_its_passphrase_and_is_converted_at_unlock() {
        let tmp = tempfile::tempdir().unwrap();
        // make a v2 passphrase vault, then rewrite its file in the version 1 shape (items under the wrapped key directly)
        let _src = with_source(tmp.path());
        {
            use base64::Engine;
            use chacha20poly1305::aead::{Aead, KeyInit, Payload};
            use chacha20poly1305::{XChaCha20Poly1305, XNonce};
            let vdir = tmp.path().join("vault");
            std::fs::create_dir_all(&vdir).unwrap();
            let b = base64::engine::general_purpose::STANDARD;
            let key = [9u8; 32];
            let salt = b.encode([5u8; 16]);
            let kdf = json!({"alg": "argon2id", "salt": salt, "m": 19456, "t": 2, "p": 1});
            let aad = format!("mini.vault.key.v1:argon2id:19456:2:1:{salt}");
            let mut dk = [0u8; 32];
            argon2::Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, argon2::Params::new(19456, 2, 1, Some(32)).unwrap())
                .hash_password_into(b"v1 passphrase 123", &[5u8; 16], &mut dk)
                .unwrap();
            let wrap = XChaCha20Poly1305::new_from_slice(&dk).unwrap().encrypt(&XNonce::from([1u8; 24]), Payload { msg: &key, aad: aad.as_bytes() }).unwrap();
            let item_aad = [b"mini.vault.item.v1:".as_slice(), b"vit_p"].concat();
            let ct = XChaCha20Poly1305::new_from_slice(&key).unwrap().encrypt(&XNonce::from([2u8; 24]), Payload { msg: &serde_json::to_vec(&login_body("vit_p", "pp.example", "pp-secret-99")).unwrap(), aad: &item_aad }).unwrap();
            let file = json!({"version": 1, "cipher": "xchacha20poly1305", "kdf": kdf, "wrappedKey": {"nonce": b.encode([1u8; 24]), "ct": b.encode(wrap)}, "items": [{"id": "vit_p", "nonce": b.encode([2u8; 24]), "ct": b.encode(ct)}]});
            std::fs::write(vdir.join("vault.json.enc"), serde_json::to_vec(&file).unwrap()).unwrap();
        }
        let v = Vault::open(tmp.path()).unwrap();
        assert!(v.status().locked && v.has_passphrase());
        assert_eq!(v.unlock(Some("wrong")).unwrap_err().code, ErrorCode::Forbidden);
        v.unlock(Some("v1 passphrase 123")).unwrap();
        assert_eq!(v.secret("vit_p", "password").unwrap(), "pp-secret-99");
        let j: Value = serde_json::from_slice(&std::fs::read(tmp.path().join("vault/vault.json.enc")).unwrap()).unwrap();
        assert_eq!((j["version"].as_u64(), j["mode"].as_str()), (Some(2), Some("passphrase")));
        drop(v);
        let v = Vault::open(tmp.path()).unwrap();
        assert!(v.status().locked, "a passphrase vault stays locked until its passphrase is entered, whatever the keyring does");
        v.unlock(Some("v1 passphrase 123")).unwrap();
        assert_eq!(v.list(None).len(), 1);
    }

    #[test]
    fn moving_between_keyring_mode_and_a_vault_passphrase_reseals_without_leaving_plaintext() {
        let tmp = tempfile::tempdir().unwrap();
        let src = with_source(tmp.path());
        let v = Vault::open(tmp.path()).unwrap();
        let id = v.create(login("mv.example", "u", "move-secret-31")).unwrap().id;
        v.set_passphrase(Some("my own vault passphrase")).unwrap();
        assert!(v.has_passphrase());
        // the keyring locking no longer matters: the passphrase vault is independent of it
        src.locked.store(true, Ordering::SeqCst);
        assert!(!v.status().locked);
        assert_eq!(v.secret(&id, "password").unwrap(), "move-secret-31");
        // ...and it needs its passphrase after a lock
        v.lock();
        assert_eq!(v.unlock(None).unwrap_err().code, ErrorCode::InvalidInput);
        v.unlock(Some("my own vault passphrase")).unwrap();
        // back to following the keyring (needs the keyring to be open to re-seal)
        assert!(v.set_passphrase(None).is_err());
        src.locked.store(false, Ordering::SeqCst);
        v.set_passphrase(None).unwrap();
        assert!(!v.has_passphrase());
        for (name, bytes) in all_bytes(tmp.path()) {
            assert!(!contains(&bytes, "move-secret-31") && !name.ends_with("master.key"), "{name}");
        }
        assert_eq!(v.secret(&id, "password").unwrap(), "move-secret-31");
    }

    #[test]
    fn reseal_all_moves_items_to_the_active_key_and_import_keeps_ids() {
        let tmp = tempfile::tempdir().unwrap();
        let _src = with_source(tmp.path());
        let v = Vault::open(tmp.path()).unwrap();
        let id = v.create(login("r.example", "u", "reseal-secret-8")).unwrap().id;
        assert_eq!(v.reseal_all().unwrap(), 1);
        assert_eq!(v.secret(&id, "password").unwrap(), "reseal-secret-8");
        // backup round trip into a second vault keeps id, times and secrets; a second import is a no-op
        let all = v.export_all().unwrap();
        let tmp2 = tempfile::tempdir().unwrap();
        let _s2 = with_source(tmp2.path());
        let w = Vault::open(tmp2.path()).unwrap();
        for it in all {
            let json = serde_json::to_value(&it).unwrap();
            let it: VaultItem = serde_json::from_value(json.clone()).unwrap();
            assert!(w.import_item(it).unwrap());
            let again: VaultItem = serde_json::from_value(json).unwrap();
            assert!(!w.import_item(again).unwrap());
        }
        assert_eq!(w.secret(&id, "password").unwrap(), "reseal-secret-8");
    }
}

#[test]
fn unlock_derives_the_key_without_holding_the_vault() {
    use std::time::{Duration, Instant};
    let tmp = tempfile::tempdir().unwrap();
    let v = Vault::open(tmp.path()).unwrap();
    v.unlock(Some("pw")).unwrap();
    let id = v.create(login("s.example", "u", "p")).unwrap().id;
    v.lock();
    let t = Instant::now();
    v.unlock(Some("pw")).unwrap();
    let unlock = t.elapsed();
    v.lock();
    // Unlock again on another thread, calling status() all along: the longest single call shows any wait.
    let u = v.clone();
    let h = std::thread::spawn(move || u.unlock(Some("pw")));
    let mut longest = Duration::ZERO;
    while !h.is_finished() {
        let s = Instant::now();
        let _ = v.status();
        longest = longest.max(s.elapsed());
    }
    h.join().unwrap().unwrap();
    println!("MEASURE vault: unlock {unlock:?}, longest status() during an unlock {longest:?}");
    assert!(longest < unlock / 2, "status waited {longest:?} behind a {unlock:?} unlock");
    assert_eq!(v.secret(&id, "password").unwrap(), "p");
}

#[test]
fn passphrase_change_during_unlock_keeps_the_vault_consistent() {
    let tmp = tempfile::tempdir().unwrap();
    let a = Vault::open(tmp.path()).unwrap();
    a.unlock(Some("old")).unwrap();
    let id = a.create(login("s.example", "u", "p")).unwrap().id;
    let b = Vault::open(tmp.path()).unwrap();
    let h = std::thread::spawn(move || b.unlock(Some("old")));
    std::thread::sleep(std::time::Duration::from_millis(20));
    a.set_passphrase(Some("new")).unwrap();
    // Either the unlock finished first, or it saw the new wrapped key and the old passphrase no longer opens it.
    if let Err(e) = h.join().unwrap() {
        assert_eq!(e.code, ErrorCode::Forbidden);
    }
    // Never a stale key in memory: items still open, and only the new passphrase unlocks.
    assert_eq!(a.secret(&id, "password").unwrap(), "p");
    a.lock();
    assert_eq!(a.unlock(Some("old")).unwrap_err().code, ErrorCode::Forbidden);
    a.unlock(Some("new")).unwrap();
    assert_eq!(a.secret(&id, "password").unwrap(), "p");
}

#[tokio::test]
async fn vault_status_says_locked_and_how_many_and_nothing_about_an_item() {
    let env = FakeEnv::temp();
    let v = Vault::open(&env.profile).unwrap();
    v.unlock(Some("correct horse")).unwrap();
    v.create(serde_json::from_value(json!({"name": "Shop", "kind": "login", "site": "shop.example", "username": "bob", "password": "bobs-password"})).unwrap()).unwrap();
    v.create(serde_json::from_value(json!({"kind": "api_key", "provider": "openai", "key": "sk-live"})).unwrap()).unwrap();
    assert_eq!(VaultCap.op_side_effect("status"), SideEffect::None);

    let r = call_cap(&env, &VaultCap, Some("dev.widget"), "w", "status", json!({}), cons()).await.unwrap();
    assert_eq!(r, json!({"locked": false, "count": 2}));

    v.lock();
    let r = call_cap(&env, &VaultCap, Some("dev.widget"), "w", "status", json!({}), cons()).await.unwrap();
    assert_eq!(r, json!({"locked": true, "count": 0}), "a locked vault says only that it is locked");
}

/// Everyday basics round 2, lane 12: the reuse report names which logins share a password as groups of ids, and holds
/// no password. It changes nothing, needs an unlocked vault, and is not for agents.
#[tokio::test]
async fn vault_capability_reports_reused_passwords_by_id_only() {
    let env = FakeEnv::temp();
    let vault = Vault::open(&env.profile).unwrap();
    let mail = vault.create(login("mail.example", "ava", "Tr0ub4dor-shared")).unwrap().id;
    vault.create(login("bank.example", "ava", "bank-only")).unwrap();
    let shop = vault.create(login("shop.example", "ava", "Tr0ub4dor-shared")).unwrap().id;
    let report = call_cap(&env, &VaultCap, Some("dev.mini.vault"), "w", "reuseReport", json!({}), json!({})).await.unwrap();
    assert_eq!(report, json!({ "groups": [[mail, shop]] }));
    // Which logins share a password is for the Vault app alone: any other app is refused here too, whatever the host let through.
    let other = call_cap(&env, &VaultCap, Some("dev.vault"), "w", "reuseReport", json!({}), json!({})).await.unwrap_err();
    assert_eq!(other.code, ErrorCode::Forbidden);
    assert_eq!(VaultCap.op_side_effect("reuseReport"), SideEffect::None);

    let as_actor = |actor: Actor, op: &str| {
        let env: std::sync::Arc<dyn HostEnv> = env.clone();
        VaultCap.call(CapCall { actor, app_id: Some("dev.mini.vault".into()), context: ctx("w"), op: op.into(), args: json!({}), constraints: json!({}), env })
    };
    for actor in [Actor::Agent { run_id: "run-1".into(), app_id: "dev.mini.vault".into() }, Actor::External { agent_id: "ext-1".into(), name: "cli".into() }] {
        assert_eq!(as_actor(actor, "reuseReport").await.err().map(|e| e.code), Some(ErrorCode::Forbidden));
    }

    vault.set_passphrase(Some("a long passphrase")).unwrap();
    vault.lock();
    let locked = call_cap(&env, &VaultCap, Some("dev.mini.vault"), "w", "reuseReport", json!({}), json!({})).await.unwrap_err();
    assert_eq!(locked.code, ErrorCode::Forbidden);
}

/// Everyday basics round 2, lane 12: the full export is written by the host to the Downloads folder; the app's answer
/// is a file name and a count. Only the Vault app itself may ask: never an agent, another app, or another app acting
/// through Vault. A locked vault writes nothing.
#[tokio::test]
async fn vault_capability_exports_logins_to_a_file_and_never_to_the_caller() {
    let env = FakeEnv::temp();
    let downloads = tempfile::tempdir().unwrap();
    // The only test in this crate that reads this variable.
    std::env::set_var("XDG_DOWNLOAD_DIR", downloads.path());
    let vault = Vault::open(&env.profile).unwrap();
    vault.create(login("mail.example", "ava", "export-secret-1")).unwrap();
    vault.create(login("bank.example", "ava", "export-secret-2")).unwrap();
    let files = || std::fs::read_dir(downloads.path()).unwrap().count();
    let as_actor = |actor: Actor, app: &str| {
        let env: std::sync::Arc<dyn HostEnv> = env.clone();
        VaultCap.call(CapCall { actor, app_id: Some(app.into()), context: ctx("w"), op: "exportLogins".into(), args: json!({}), constraints: json!({}), env })
    };
    let vault_app = || Actor::App { app_id: "dev.mini.vault".into() };

    for (actor, app) in [
        (Actor::Agent { run_id: "run-1".into(), app_id: "dev.mini.vault".into() }, "dev.mini.vault"),
        (Actor::External { agent_id: "ext-1".into(), name: "cli".into() }, "dev.mini.vault"),
        (Actor::App { app_id: "dev.other".into() }, "dev.other"),
        // Another app reaching the op through one of Vault's actions.
        (Actor::App { app_id: "dev.other".into() }, "dev.mini.vault"),
        (Actor::User, "dev.mini.vault"),
    ] {
        let refused = as_actor(actor.clone(), app).await;
        assert_eq!(refused.err().map(|e| e.code), Some(ErrorCode::Forbidden), "{actor:?} as {app}");
    }
    assert_eq!(files(), 0);

    let CapOutput::Json(done) = as_actor(vault_app(), "dev.mini.vault").await.unwrap() else { panic!("unexpected stream") };
    assert_eq!(done["ok"], true);
    assert_eq!(done["count"], 2);
    assert_eq!(done["folder"], downloads.path().to_string_lossy().as_ref());
    let name = done["fileName"].as_str().unwrap();
    assert!(name.starts_with("vault-logins-") && name.ends_with(".csv"), "{name}");
    assert!(!done.to_string().contains("export-secret"));
    let text = std::fs::read_to_string(downloads.path().join(name)).unwrap();
    assert!(text.contains("mail.example,mail.example,ava,export-secret-1,,\r\n") && text.contains("export-secret-2"), "{text}");
    assert!(env.events.lock().unwrap().iter().all(|e| !serde_json::to_string(&e.payload).unwrap().contains("export-secret")));
    assert_eq!(VaultCap.op_side_effect("exportLogins"), SideEffect::External);

    vault.set_passphrase(Some("a long passphrase")).unwrap();
    vault.lock();
    assert_eq!(as_actor(vault_app(), "dev.mini.vault").await.err().map(|e| e.code), Some(ErrorCode::Forbidden));
    assert_eq!(files(), 1);
    std::env::remove_var("XDG_DOWNLOAD_DIR");
}
