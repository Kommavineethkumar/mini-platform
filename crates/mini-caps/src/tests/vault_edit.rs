//! `vault.update`: the few fields of each kind, no secret in the answer, and nobody but the person's own apps.
use crate::{testutil::*, vault::*, vault_cap::VaultCap};
use mini_contract::*;
use serde_json::{json, Value};

fn item(v: Value) -> NewVaultItem {
    serde_json::from_value(v).unwrap()
}
fn login(name: &str, username: &str) -> NewVaultItem {
    item(
        json!({ "kind": "login", "name": name, "site": "http://a.example", "username": username, "password": "a-secret", "notes": "private words", "totpSecret": "JBSWY3DPEHPK3PXP" }),
    )
}

#[tokio::test]
async fn an_edit_changes_what_it_names_and_answers_without_a_secret() {
    let env = FakeEnv::temp();
    let vault = Vault::open(&env.profile).unwrap();
    let call = |args| {
        call_cap(
            &env,
            &VaultCap,
            Some("dev.vault"),
            "w",
            "update",
            args,
            json!({}),
        )
    };
    let made = vault.create(login("a", "ava")).unwrap();
    vault
        .organise(
            std::slice::from_ref(&made.id),
            &Organise {
                favourite: Some(true),
                add: vec!["Work".into()],
                remove: vec![],
            },
        )
        .unwrap();
    let answer = call(json!({ "id": made.id, "ifUpdatedAt": made.updated_at, "name": " Shop ", "site": "https://a.example", "username": "" })).await.unwrap();
    assert_eq!(
        (
            answer["name"].clone(),
            answer["site"].clone(),
            answer["hasNotes"].clone(),
            answer["favourite"].clone(),
            answer["hasTotp"].clone()
        ),
        (
            json!("Shop"),
            json!("https://a.example"),
            json!(true),
            json!(true),
            json!(true)
        )
    );
    let answer2 = call(json!({ "id": made.id, "password": "b-secret", "notes": "" }))
        .await
        .unwrap();
    for secret in ["a-secret", "b-secret", "private words", "JBSWY3DP"] {
        assert!(!format!("{answer}{answer2}").contains(secret), "{secret}");
    }
    let now = vault.reveal(&made.id).unwrap();
    assert!(
        matches!(&now.data, VaultData::Login { username, password, notes: None, totp_secret: Some(_), .. } if username.is_empty() && password == "b-secret")
    );
    // The one before is kept, as with any other way a password is replaced.
    assert_eq!(
        (now.earlier.len(), answer2["hasNotes"].clone()),
        (1, Value::Null)
    );
    let key = vault
        .create(item(
            json!({ "kind": "api_key", "name": "k", "provider": "p", "key": "one" }),
        ))
        .unwrap()
        .id;
    let note = vault
        .create(item(json!({ "kind": "note", "name": "n", "text": "one" })))
        .unwrap()
        .id;
    call(json!({ "id": key, "provider": "q", "key": "two" }))
        .await
        .unwrap();
    call(json!({ "id": note, "text": "two" })).await.unwrap();
    assert!(
        matches!(&vault.reveal(&key).unwrap().data, VaultData::ApiKey { provider, key } if provider == "q" && key == "two")
    );
    assert!(
        matches!(&vault.reveal(&note).unwrap().data, VaultData::Note { text } if text == "two")
    );
}

#[tokio::test]
async fn what_may_not_change_is_refused_and_stays_as_it_was() {
    let env = FakeEnv::temp();
    let vault = Vault::open(&env.profile).unwrap();
    let made = vault.create(login("a", "ava")).unwrap();
    let (id, minis) = (
        made.id.clone(),
        vault
            .create(login("portal", "owner@personal.mini"))
            .unwrap()
            .id,
    );
    let token = vault.create(item(json!({ "kind": "portal_token", "name": "t", "portalUrl": "https://p.example", "token": "x" }))).unwrap().id;
    let call = |args| {
        call_cap(
            &env,
            &VaultCap,
            Some("dev.vault"),
            "w",
            "update",
            args,
            json!({}),
        )
    };
    for (args, code) in [
        (json!({ "id": id }), ErrorCode::InvalidInput),
        (json!({ "id": id, "name": " " }), ErrorCode::InvalidInput),
        (json!({ "id": id, "password": "" }), ErrorCode::InvalidInput),
        (
            json!({ "id": id, "password": null }),
            ErrorCode::InvalidInput,
        ),
        (
            json!({ "id": id, "site": { "a": 1 } }),
            ErrorCode::InvalidInput,
        ),
        (json!({ "id": id, "key": "k" }), ErrorCode::InvalidInput),
        (
            json!({ "id": id, "totpSecret": "JBSWY3DPEHPK3PXP" }),
            ErrorCode::InvalidInput,
        ),
        (json!({ "id": id, "kind": "note" }), ErrorCode::InvalidInput),
        (json!({ "id": id, "earlier": "x" }), ErrorCode::InvalidInput),
        (
            json!({ "id": id, "name": "b", "ifUpdatedAt": made.updated_at - 1 }),
            ErrorCode::Conflict,
        ),
        (
            json!({ "id": id, "username": "owner@personal.mini" }),
            ErrorCode::Forbidden,
        ),
        (json!({ "id": minis, "name": "b" }), ErrorCode::Forbidden),
        (json!({ "id": token, "name": "b" }), ErrorCode::Forbidden),
        (
            json!({ "id": "vit_none", "name": "b" }),
            ErrorCode::NotFound,
        ),
    ] {
        let error = call(args.clone()).await.unwrap_err();
        assert_eq!(error.code, code, "{args}");
        assert!(!error.message.contains("a-secret"));
    }
    let now = vault.reveal(&id).unwrap();
    assert!(now.name == "a" && now.updated_at == made.updated_at);
    let host: std::sync::Arc<dyn HostEnv> = env.clone();
    for actor in [
        Actor::Agent {
            run_id: "r".into(),
            app_id: "dev.vault".into(),
        },
        Actor::External {
            agent_id: "x".into(),
            name: "x".into(),
        },
    ] {
        let refused = VaultCap
            .call(CapCall {
                actor,
                app_id: Some("dev.vault".into()),
                context: ctx("w"),
                op: "update".into(),
                args: json!({ "id": id, "name": "b" }),
                constraints: json!({}),
                env: host.clone(),
            })
            .await;
        assert_eq!(refused.err().map(|e| e.code), Some(ErrorCode::Forbidden));
    }
    vault.set_passphrase(Some("a long passphrase")).unwrap();
    vault.lock();
    assert_eq!(
        call(json!({ "id": id, "name": "b" }))
            .await
            .unwrap_err()
            .code,
        ErrorCode::Forbidden
    );
}
