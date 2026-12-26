//! `vault/health`: ratings and groups by id, nothing a password could be found by, and never for an agent.
use crate::{testutil::*, vault::Vault, vault_cap::VaultCap};
use mini_contract::*;
use serde_json::json;

fn login(name: &str, username: &str, password: &str) -> crate::vault::NewVaultItem {
    serde_json::from_value(json!({ "kind": "login", "name": name, "site": format!("https://{}.example", name.to_lowercase()), "username": username, "password": password })).unwrap()
}

#[tokio::test]
async fn health_answers_by_id_and_says_nothing_a_password_could_be_found_by() {
    let env = FakeEnv::temp();
    let vault = Vault::open(&env.profile).unwrap();
    let id = |name: &str, password: &str| vault.create(login(name, "ava", password)).unwrap().id;
    let (shared, strong) = ("blue kettle walks 9 dogs", "v9$Kq!2mZr7#Lw");
    let (mail, shop, bank, music) = (id("Mail", shared), id("Shop", shared), id("Bank", "Sunshine1"), id("Music", strong));
    // Not the person's own: a login Mini made for itself, with the same password as Mail. And not a login at all.
    vault.create(login("Portal", "owner@personal.mini", shared)).unwrap();
    vault.create(serde_json::from_value(json!({ "kind": "note", "name": "Note", "text": shared })).unwrap()).unwrap();

    let call = || call_cap(&env, &VaultCap, Some("dev.vault"), "w", "health", json!({}), json!({}));
    let answer = call().await.unwrap();
    let mut pair = vec![mail.clone(), shop.clone()];
    pair.sort();
    assert_eq!(answer["reused"], json!([pair]));
    let of = |id: &str| answer["logins"].as_array().unwrap().iter().find(|l| l["id"] == id).unwrap().clone();
    assert_eq!(answer["logins"].as_array().unwrap().len(), 4);
    assert_eq!(of(&bank), json!({ "id": bank, "score": 0, "why": "common" }));
    // About a good one there is the score and no more.
    assert_eq!(of(&music).as_object().unwrap().keys().collect::<Vec<_>>(), ["id", "score"]);
    assert!(of(&music)["score"].as_u64().unwrap() >= 3);
    let text = answer.to_string();
    for secret in [shared, strong, "Sunshine1", "sunshine"] {
        assert!(!text.contains(secret), "{text}");
    }

    vault.set_passphrase(Some("a long passphrase")).unwrap();
    vault.lock();
    assert_eq!(call().await.unwrap(), json!({ "locked": true, "logins": [], "reused": [] }));
}

#[tokio::test]
async fn health_is_refused_to_agents() {
    let env = FakeEnv::temp();
    Vault::open(&env.profile).unwrap().create(login("Bank", "ava", "Sunshine1")).unwrap();
    let agent_env: std::sync::Arc<dyn HostEnv> = env.clone();
    for actor in [Actor::Agent { run_id: "run-1".into(), app_id: "dev.vault".into() }, Actor::External { agent_id: "x".into(), name: "x".into() }] {
        let refused = VaultCap
            .call(CapCall { actor, app_id: Some("dev.vault".into()), context: ctx("w"), op: "health".into(), args: json!({}), constraints: json!({}), env: agent_env.clone() })
            .await;
        assert_eq!(refused.err().map(|e| e.code), Some(ErrorCode::Forbidden));
    }
}

#[test]
fn a_large_vault_is_rated_at_once() {
    let started = std::time::Instant::now();
    for i in 0..500 {
        crate::vault_health::rate(&format!("Kq{i}!vLm-88xPz#{}", i * 7919), &["Some site", "https://some-site.example", "ava.stone@mail.example"]);
    }
    assert!(started.elapsed().as_millis() < 4_000, "{:?}", started.elapsed());
}
