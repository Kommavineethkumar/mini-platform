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

    let m = v
        .create(serde_json::from_value(json!({"name": "GitHub", "kind": "login", "site": "https://github.com", "username": "vinny", "password": "hunter2-ZZ", "totpSecret": "JBSWY3DP", "notes": "work"})).unwrap())
        .unwrap();
    v.create(login("example.org", "", "pw-2")).unwrap();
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

    // metadata never carries secrets
    let listed = serde_json::to_string(&v.list(None)).unwrap();
    for secret in [
        "hunter2-ZZ",
        "JBSWY3DP",
        "sk-ant-1234",
        "4711",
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
    let ct = j["items"][0]["ct"].as_str().unwrap().to_string();
    let mut raw = base64_decode(&ct);
    raw[0] ^= 1;
    j["items"][0]["ct"] = json!(base64_encode(&raw));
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
    j["items"][0] = json!({"id": a["id"], "nonce": b["nonce"], "ct": b["ct"]});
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

#[test]
fn vault_ops_have_sane_side_effects() {
    let c = VaultCap;
    assert_eq!(c.op_side_effect("list"), SideEffect::None);
    assert_eq!(c.op_side_effect("fill"), SideEffect::External);
}
