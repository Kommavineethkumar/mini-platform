//! All two-factor codes in one call, and a setup key for a login that is there.
use crate::{testutil::*, vault::*, vault_cap::VaultCap};
use mini_contract::*;
use serde_json::{json, Value};

const KEY: &str = "JBSWY3DPEHPK3PXP";
fn login(name: &str, username: &str, key: Option<&str>) -> NewVaultItem {
    serde_json::from_value(json!({ "kind": "login", "name": name, "site": format!("https://{name}.example"), "username": username, "password": "a-secret", "totpSecret": key })).unwrap()
}

#[tokio::test]
async fn one_call_answers_with_every_code_and_no_key() {
    let env = FakeEnv::temp();
    let vault = Vault::open(&env.profile).unwrap();
    let link = format!("otpauth://totp/B:ava?secret={KEY}&digits=8&period=60&algorithm=SHA256");
    let (a, b) = (
        vault.create(login("a", "ava", Some(KEY))).unwrap().id,
        vault.create(login("b", "ava", Some(&link))).unwrap().id,
    );
    let (plain, gone, broken) = (
        vault.create(login("c", "ava", None)).unwrap(),
        vault.create(login("d", "ava", Some(KEY))).unwrap().id,
        vault.create(login("e", "ava", Some("no key!"))).unwrap().id,
    );
    vault
        .create(login("portal", "owner@personal.mini", Some(KEY)))
        .unwrap();
    vault.trash(std::slice::from_ref(&gone)).unwrap();
    let call = |op, args| call_cap(&env, &VaultCap, Some("dev.vault"), "w", op, args, json!({}));
    let answer = call("totpCodes", json!({})).await.unwrap();
    let of = |id: &str| {
        answer["codes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["id"] == id)
            .cloned()
            .unwrap_or(Value::Null)
    };
    assert_eq!(answer["codes"].as_array().unwrap().len(), 3);
    assert_eq!(
        (
            of(&a)["code"].as_str().unwrap().len(),
            of(&a)["period"].clone(),
            of(&b)["next"].as_str().unwrap().len(),
            of(&b)["period"].clone()
        ),
        (6, json!(30), 8, json!(60))
    );
    assert_eq!(
        (of(&broken)["error"].clone(), of(&gone), of(&plain.id)),
        (json!("unreadable"), Value::Null, Value::Null)
    );
    // A key on a login that had none: that field and no other.
    let meta = call(
        "setTotp",
        json!({ "id": plain.id, "secret": format!(" {link} ") }),
    )
    .await
    .unwrap();
    assert_eq!(
        (meta["hasTotp"].clone(), meta["passwordChangedAt"].as_i64()),
        (json!(true), plain.password_changed_at)
    );
    let now = vault.reveal(&plain.id).unwrap();
    assert!(
        matches!(&now.data, VaultData::Login { password, totp_secret: Some(key), .. } if password == "a-secret" && *key == link)
    );
    assert!(!format!("{answer}{meta}").contains(KEY));
}

#[tokio::test]
async fn a_key_is_checked_and_never_replaced_by_accident() {
    let env = FakeEnv::temp();
    let vault = Vault::open(&env.profile).unwrap();
    let (id, minis) = (
        vault.create(login("a", "ava", Some(KEY))).unwrap().id,
        vault
            .create(login("portal", "owner@personal.mini", None))
            .unwrap()
            .id,
    );
    let note = vault
        .create(
            serde_json::from_value(json!({ "kind": "note", "name": "n", "text": "t" })).unwrap(),
        )
        .unwrap()
        .id;
    let call = |op, args| call_cap(&env, &VaultCap, Some("dev.vault"), "w", op, args, json!({}));
    for (args, code) in [
        (
            json!({ "id": id, "secret": "GEZDGNBVGY3TQOJQ" }),
            ErrorCode::Conflict,
        ),
        (
            json!({ "id": id, "secret": "not a key 1!", "replace": true }),
            ErrorCode::InvalidInput,
        ),
        (
            json!({ "id": id, "secret": format!("otpauth://hotp/a?secret={KEY}&counter=1"), "replace": true }),
            ErrorCode::InvalidInput,
        ),
        (
            json!({ "id": id, "secret": "" , "replace": true }),
            ErrorCode::InvalidInput,
        ),
        (
            json!({ "id": note, "secret": KEY }),
            ErrorCode::InvalidInput,
        ),
        (json!({ "id": minis, "secret": KEY }), ErrorCode::Forbidden),
        (
            json!({ "id": "vit_none", "secret": KEY }),
            ErrorCode::NotFound,
        ),
    ] {
        let error = call("setTotp", args.clone()).await.unwrap_err();
        assert_eq!(error.code, code, "{args}");
        assert!(!error.message.contains(KEY));
    }
    assert!(
        matches!(&vault.reveal(&id).unwrap().data, VaultData::Login { totp_secret: Some(key), .. } if key == KEY)
    );
    call(
        "setTotp",
        json!({ "id": id, "secret": "GEZDGNBVGY3TQOJQ", "replace": true }),
    )
    .await
    .unwrap();
    let host: std::sync::Arc<dyn HostEnv> = env.clone();
    for op in ["totpCodes", "setTotp"] {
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
                    op: op.into(),
                    args: json!({ "id": id, "secret": KEY, "replace": true }),
                    constraints: json!({}),
                    env: host.clone(),
                })
                .await;
            assert_eq!(
                refused.err().map(|e| e.code),
                Some(ErrorCode::Forbidden),
                "{op}"
            );
        }
    }
    vault.set_passphrase(Some("a long passphrase")).unwrap();
    vault.lock();
    assert_eq!(
        call("totpCodes", json!({})).await.unwrap_err().code,
        ErrorCode::Forbidden
    );
}
