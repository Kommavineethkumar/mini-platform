//! Recently deleted and earlier passwords: nothing is lost, nothing deleted is met anywhere else, and no answer holds a password.
use crate::{testutil::*, vault::*, vault_cap::VaultCap};
use mini_contract::*;
use serde_json::json;

const DAY: i64 = 86_400_000;

fn login(name: &str, password: &str) -> NewVaultItem {
    serde_json::from_value(json!({ "kind": "login", "name": name, "site": format!("https://{name}.example"), "username": "ava", "password": password, "totpSecret": "JBSWY3DP" })).unwrap()
}
fn set_password(v: &Vault, id: &str, password: &str) {
    v.update(id, serde_json::from_value(json!({ "password": password })).unwrap()).unwrap();
}
/// The vault as a new start of Mini reads it.
fn again(v: Vault, dir: &std::path::Path) -> Vault {
    drop(v);
    Vault::open(dir).unwrap()
}

#[test]
fn a_deleted_item_is_met_nowhere_and_comes_back_as_it_was() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::open(dir.path()).unwrap();
    let (mail, bank) = (v.create(login("mail", "same-pass")).unwrap(), v.create(login("bank", "same-pass")).unwrap());
    let before = v.reveal(&mail.id).unwrap();
    v.trash(&[mail.id.clone()]).unwrap();
    let v = again(v, dir.path());

    assert_eq!(v.list(None).iter().map(|m| m.id.as_str()).collect::<Vec<_>>(), [bank.id.as_str()]);
    assert_eq!(v.status().item_count, 1);
    assert!(v.list(Some("mail")).is_empty() && v.logins_for("mail.example", "ava").is_empty());
    for gone in [v.reveal(&mail.id).err(), v.secret(&mail.id, "password").err(), v.delete(&mail.id).err(), v.trash(&[mail.id.clone()]).err()] {
        assert_eq!(gone.map(|e| e.code), Some(ErrorCode::NotFound));
    }
    assert_eq!(v.export_all().unwrap().len(), 1, "a backup holds what is in the vault");
    let health = crate::vault_health::health(&v).unwrap();
    assert_eq!((health["logins"].as_array().unwrap().len(), health["reused"].as_array().unwrap().len()), (1, 0));

    let deleted = v.deleted();
    assert_eq!((deleted.len(), deleted[0].item.name.as_str(), deleted[0].goes_at - deleted[0].deleted_at), (1, "mail", KEEP_DAYS * DAY));
    v.restore(&mail.id).unwrap();
    let v = again(v, dir.path());
    let back = v.reveal(&mail.id).unwrap();
    assert!(back.data == before.data && (back.created_at, back.updated_at, back.deleted_at) == (before.created_at, before.updated_at, None));
    assert!(v.deleted().is_empty());
}

#[test]
fn deleted_items_go_for_good_when_told_or_when_their_time_is_over() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::open(dir.path()).unwrap();
    let ids: Vec<String> = ["a", "b", "c", "d"].iter().map(|n| v.create(login(n, "pw-for-it")).unwrap().id).collect();
    v.trash(&ids[..3]).unwrap();
    assert_eq!(v.purge(Some(&ids[3])).unwrap_err().code, ErrorCode::NotFound, "an item in the vault is not deleted this way");
    assert_eq!(v.purge(Some(&ids[0])).unwrap(), 1);
    v.age_deleted(&ids[1], KEEP_DAYS * DAY + 1);
    let v = again(v, dir.path());
    assert_eq!(v.deleted().iter().map(|d| d.item.id.clone()).collect::<Vec<_>>(), [ids[2].clone()]);
    assert_eq!(v.purge(None).unwrap(), 1);
    assert_eq!((v.deleted().len(), v.list(None).len()), (0, 1));
}

#[test]
fn a_new_passphrase_and_a_new_key_keep_what_was_deleted() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::open(dir.path()).unwrap();
    let (gone, _) = (v.create(login("gone", "old-one")).unwrap(), v.create(login("here", "other")).unwrap());
    set_password(&v, &gone.id, "new-one");
    v.trash(&[gone.id.clone()]).unwrap();
    v.set_passphrase(Some("a long passphrase")).unwrap();
    v.reseal_all().unwrap();
    v.lock();
    assert!(v.deleted().is_empty(), "a locked vault says nothing");
    let v = again(v, dir.path());
    v.unlock(Some("a long passphrase")).unwrap();
    v.set_passphrase(None).unwrap();
    let v = again(v, dir.path());
    v.restore(&gone.id).unwrap();
    assert_eq!((v.secret(&gone.id, "password").unwrap().as_str(), v.earlier(&gone.id).unwrap().len()), ("new-one", 1));
}

#[test]
fn a_replaced_password_is_kept_with_its_dates_and_can_be_put_back() {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::open(dir.path()).unwrap();
    let id = v.create(login("mail", "first")).unwrap().id;
    let made = v.list(None)[0].password_changed_at.unwrap();
    v.update(&id, serde_json::from_value(json!({ "name": "Mail", "password": "first" })).unwrap()).unwrap();
    let m = &v.list(None)[0];
    assert_eq!((m.password_changed_at, m.earlier_passwords), (Some(made), 0), "another name, or the same password again, is no change of it");
    set_password(&v, &id, "second");
    set_password(&v, &id, "third");
    let v = again(v, dir.path());
    let earlier = v.earlier(&id).unwrap();
    assert_eq!(earlier.len(), 2);
    assert!(earlier[0].until > earlier[1].until && earlier[1].since == Some(made));
    v.put_back(&id, earlier[1].until).unwrap();
    assert_eq!(v.secret(&id, "password").unwrap(), "first");
    let kept: Vec<_> = v.reveal(&id).unwrap().earlier.iter().map(|e| e.password.clone()).collect();
    assert_eq!(kept, ["second", "third"], "the one put back is not also an earlier one");
    assert_eq!(v.put_back(&id, 7).unwrap_err().code, ErrorCode::NotFound);
    for n in 0..MAX_EARLIER + 3 {
        set_password(&v, &id, &format!("more-{n}"));
    }
    assert_eq!(v.earlier(&id).unwrap().len(), MAX_EARLIER);
    let newest = v.earlier(&id).unwrap()[0].until;
    assert_eq!(v.forget_earlier(&id, Some(newest)).unwrap().earlier_passwords, MAX_EARLIER - 1);
    assert_eq!(v.forget_earlier(&id, None).unwrap().earlier_passwords, 0);
}

#[test]
fn a_backup_brings_earlier_passwords_and_takes_the_place_of_a_deleted_copy() {
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let v = Vault::open(a.path()).unwrap();
    let id = v.create(login("mail", "first")).unwrap().id;
    set_password(&v, &id, "second");
    let backup = || serde_json::to_value(v.export_all().unwrap()).unwrap();
    let kept: Vec<VaultItem> = serde_json::from_value(backup()).unwrap();
    v.trash(&[id.clone()]).unwrap();
    assert_eq!(v.import_items(serde_json::from_value(serde_json::to_value(&kept).unwrap()).unwrap(), &mut |_| Ok(())).unwrap(), 1);
    assert_eq!((v.list(None).len(), v.deleted().len(), v.earlier(&id).unwrap().len()), (1, 0, 1));
    // An item from an older Mini has none of the new fields.
    let w = Vault::open(b.path()).unwrap();
    let old = json!({ "id": "vit_old", "name": "Old", "createdAt": 5, "updatedAt": 9, "kind": "login", "site": "x.example", "username": "", "password": "p" });
    w.import_item(serde_json::from_value(old).unwrap()).unwrap();
    assert_eq!((w.list(None)[0].password_changed_at, w.list(None)[0].earlier_passwords), (None, 0));
    w.update("vit_old", serde_json::from_value(json!({ "name": "Older" })).unwrap()).unwrap();
    assert_eq!(w.list(None)[0].password_changed_at, Some(9), "at least as old as the last change before the date was kept");
}

#[tokio::test]
async fn the_ops_answer_without_a_password_and_refuse_agents() {
    let env = FakeEnv::temp();
    let vault = Vault::open(&env.profile).unwrap();
    let id = vault.create(login("mail", "first-secret")).unwrap().id;
    set_password(&vault, &id, "second-secret");
    let call = |op, args| call_cap(&env, &VaultCap, Some("dev.vault"), "w", op, args, json!({}));
    let mut said = String::new();
    let earlier = call("earlier", json!({ "id": id })).await.unwrap();
    said += &earlier.to_string();
    said += &call("putBack", json!({ "id": id, "until": earlier["earlier"][0]["until"] })).await.unwrap().to_string();
    said += &call("delete", json!({ "id": id })).await.unwrap().to_string();
    let deleted = call("deleted", json!({})).await.unwrap();
    assert_eq!((deleted["items"][0]["id"].as_str(), deleted["keepDays"].as_i64()), (Some(id.as_str()), Some(KEEP_DAYS)));
    said += &deleted.to_string();
    assert_eq!(call("purge", json!({})).await.unwrap_err().code, ErrorCode::InvalidInput, "all of it only when asked in words");
    said += &call("restore", json!({ "id": id })).await.unwrap().to_string();
    said += &call("forgetEarlier", json!({ "id": id, "all": true })).await.unwrap().to_string();
    assert!(!said.contains("secret") && !said.contains("JBSWY3DP"), "{said}");
    call("delete", json!({ "id": id, "forever": true })).await.unwrap();
    assert!(vault.deleted().is_empty() && vault.list(None).is_empty());

    let id = vault.create(login("bank", "third-secret")).unwrap().id;
    let agent_env: std::sync::Arc<dyn HostEnv> = env.clone();
    for op in ["deleted", "restore", "purge", "earlier", "putBack", "forgetEarlier", "delete"] {
        for actor in [Actor::Agent { run_id: "r".into(), app_id: "dev.vault".into() }, Actor::External { agent_id: "x".into(), name: "x".into() }] {
            let refused = VaultCap.call(CapCall { actor, app_id: Some("dev.vault".into()), context: ctx("w"), op: op.into(), args: json!({ "id": id, "all": true }), constraints: json!({}), env: agent_env.clone() }).await;
            assert_eq!(refused.err().map(|e| e.code), Some(ErrorCode::Forbidden), "{op}");
        }
    }
    vault.set_passphrase(Some("a long passphrase")).unwrap();
    vault.lock();
    assert_eq!(call("deleted", json!({})).await.unwrap()["locked"], true);
    assert_eq!(call("purge", json!({ "all": true })).await.unwrap_err().code, ErrorCode::Forbidden);
}
