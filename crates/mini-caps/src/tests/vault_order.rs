//! Favourites and tags: they change nothing else, one tag is written one way, and agents may not touch them.
use crate::{testutil::*, vault::*, vault_cap::VaultCap};
use mini_contract::*;
use serde_json::{json, Value};

fn login(name: &str, username: &str) -> NewVaultItem {
    serde_json::from_value(json!({ "kind": "login", "name": name, "site": format!("https://{name}.example"), "username": username, "password": "a-secret" })).unwrap()
}

#[tokio::test]
async fn favourites_and_tags_change_only_themselves_and_last() {
    let env = FakeEnv::temp();
    let vault = Vault::open(&env.profile).unwrap();
    let ids: Vec<String> = ["a", "b", "c"]
        .iter()
        .map(|n| vault.create(login(n, "ava")).unwrap().id)
        .collect();
    let before = vault.reveal(&ids[0]).unwrap();
    let call = |op, args| call_cap(&env, &VaultCap, Some("dev.vault"), "w", op, args, json!({}));
    let answer = call("organise", json!({ "ids": [ids[0], ids[1]], "favourite": true, "addTags": ["  Work  things ", "Home"] })).await.unwrap();
    assert_eq!(
        (
            answer["items"][0]["tags"].clone(),
            answer["items"][0]["favourite"].clone()
        ),
        (json!(["Work things", "Home"]), json!(true))
    );
    assert!(!answer.to_string().contains("a-secret"));
    let after = vault.reveal(&ids[0]).unwrap();
    assert!(
        after.data == before.data
            && (
                after.updated_at,
                after.password_changed_at,
                after.earlier.len()
            ) == (before.updated_at, before.password_changed_at, 0)
    );
    // Another way to write a tag that is there is that tag.
    call(
        "organise",
        json!({ "ids": [ids[2]], "addTags": ["home", "HOME"] }),
    )
    .await
    .unwrap();
    // An edit of the item keeps them, and so do Recently deleted and a backup.
    vault
        .update(
            &ids[0],
            serde_json::from_value(json!({ "password": "another" })).unwrap(),
        )
        .unwrap();
    call("delete", json!({ "ids": [ids[0], ids[2]] }))
        .await
        .unwrap();
    assert_eq!(
        call("renameTag", json!({ "from": "HOME", "to": "Family" }))
            .await
            .unwrap(),
        json!({ "changed": 1 })
    );
    for id in [&ids[0], &ids[2]] {
        call("restore", json!({ "id": id })).await.unwrap();
    }
    let other = tempfile::tempdir().unwrap();
    let copy = Vault::open(other.path()).unwrap();
    copy.import_items(
        serde_json::from_value(serde_json::to_value(vault.export_all().unwrap()).unwrap()).unwrap(),
        &mut |_| Ok(()),
    )
    .unwrap();
    let of = |v: &Vault, id: &str| {
        v.list(None)
            .into_iter()
            .find(|m| m.id == id)
            .map(|m| (m.favourite, m.tags))
            .unwrap()
    };
    for v in [&vault, &copy] {
        assert_eq!(
            of(v, &ids[0]),
            (true, vec!["Work things".into(), "Family".into()])
        );
        assert_eq!(of(v, &ids[2]), (false, vec!["Family".to_string()]));
    }
    // Into one that is there, and off everything.
    assert_eq!(
        call(
            "renameTag",
            json!({ "from": "Work things", "to": "Family" })
        )
        .await
        .unwrap()["changed"],
        2
    );
    assert_eq!(of(&vault, &ids[0]).1, ["Family"]);
    assert_eq!(
        call("renameTag", json!({ "from": "Family", "to": Value::Null }))
            .await
            .unwrap()["changed"],
        3
    );
    assert!(vault.list(None).iter().all(|m| m.tags.is_empty()));
}

#[tokio::test]
async fn what_is_not_a_tag_or_not_the_persons_is_refused_and_nothing_changes() {
    let env = FakeEnv::temp();
    let vault = Vault::open(&env.profile).unwrap();
    let (mine, minis) = (
        vault.create(login("a", "ava")).unwrap().id,
        vault
            .create(login("portal", "owner@personal.mini"))
            .unwrap()
            .id,
    );
    let call = |op, args| call_cap(&env, &VaultCap, Some("dev.vault"), "w", op, args, json!({}));
    for (op, args, code) in [
        (
            "organise",
            json!({ "ids": [mine], "addTags": ["a,b"] }),
            ErrorCode::InvalidInput,
        ),
        (
            "organise",
            json!({ "ids": [mine], "addTags": ["x".repeat(41)] }),
            ErrorCode::InvalidInput,
        ),
        (
            "organise",
            json!({ "ids": [mine], "addTags": (0..21).map(|n| n.to_string()).collect::<Vec<_>>() }),
            ErrorCode::InvalidInput,
        ),
        (
            "organise",
            json!({ "ids": [], "favourite": true }),
            ErrorCode::InvalidInput,
        ),
        (
            "organise",
            json!({ "ids": [mine, "vit_none"], "favourite": true }),
            ErrorCode::NotFound,
        ),
        (
            "organise",
            json!({ "ids": [mine, minis], "favourite": true }),
            ErrorCode::Forbidden,
        ),
        (
            "delete",
            json!({ "ids": [mine, "vit_none"] }),
            ErrorCode::NotFound,
        ),
        ("renameTag", json!({ "from": "a" }), ErrorCode::InvalidInput),
    ] {
        assert_eq!(
            call(op, args.clone()).await.unwrap_err().code,
            code,
            "{op} {args}"
        );
    }
    let m = vault.list(None).into_iter().find(|m| m.id == mine).unwrap();
    assert!(
        !m.favourite && m.tags.is_empty(),
        "one that fails changes none of them"
    );
    // Not only in the list: the item itself is as it was, or the next save would write the change after all.
    let change = Organise { favourite: Some(true), add: vec!["Work".into()], remove: vec![] };
    assert!(vault.organise(&[mine.clone(), "vit_none".into()], &change).is_err());
    let kept = vault.reveal(&mine).unwrap();
    assert!(!kept.favourite && kept.tags.is_empty());
    let agent_env: std::sync::Arc<dyn HostEnv> = env.clone();
    for op in ["organise", "renameTag"] {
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
                    args: json!({ "ids": [mine], "favourite": true, "from": "a", "to": "b" }),
                    constraints: json!({}),
                    env: agent_env.clone(),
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
        call("organise", json!({ "ids": [mine], "favourite": true }))
            .await
            .unwrap_err()
            .code,
        ErrorCode::Forbidden
    );
}
