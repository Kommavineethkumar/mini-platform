use crate::common;
use common::*;
use serde_json::json;

#[test]
fn paged_members_preserve_legacy_filters_visibility_and_actions() {
    let p = start();
    let w = world(&p);
    let mut ids = Vec::new();
    for i in 0..5 {
        let email = format!("same{i}@acme.test");
        let invite = p.ok(p.post(&format!("/orgs/{}/invites", w.org), &w.op, json!({"email":email,"role":"member","workspaceIds":[]})));
        let (_, u) = p.register(&email, "Same Name", invite["token"].as_str());
        ids.push(u["user"]["id"].as_str().unwrap().to_string());
    }
    let base = format!("/orgs/{}/members", w.org);
    let old = p.ok(p.get(&base, &w.op));
    assert_eq!(old["members"].as_array().unwrap().len(), 6);
    assert!(old.get("nextCursor").is_none());
    let mut seen = Vec::new();
    let mut cursor = String::new();
    loop {
        let path = format!("{base}?limit=2&role=member&q=Same&cursor={cursor}");
        let page = p.ok(p.get(&path, &w.op));
        let rows = page["members"].as_array().unwrap();
        assert!(rows.len() <= 2);
        seen.extend(rows.iter().map(|v| v["userId"].as_str().unwrap().to_string()));
        match page["nextCursor"].as_str() {
            Some(next) => { assert_ne!(cursor, next); cursor = next.to_string(); }
            None => break,
        }
    }
    ids.sort(); assert_eq!(seen, ids);
    let target = &seen[3];
    p.ok(p.call("PATCH", &format!("{base}/{target}"), Some(&w.op), Some(json!({"role":"developer"}))));
    let after = p.ok(p.get(&format!("{base}?limit=10&q=Same"), &w.op));
    for row in after["members"].as_array().unwrap() {
        assert_eq!(row["role"], if row["userId"] == *target { "developer" } else { "member" });
    }
    let one = p.ok(p.get(&format!("{base}/{target}"), &w.op));
    assert_eq!(one["member"]["userId"], *target);
    assert_eq!(one["member"]["role"], "developer");
    p.ok(p.call("DELETE", &format!("{base}/{target}"), Some(&w.op), None));
    assert_eq!(p.get(&format!("{base}/{target}"), &w.op).0, 404);
    let removed = p.ok(p.get(&format!("{base}?status=removed&limit=1&q=Same"), &w.op));
    assert_eq!(removed["members"][0]["userId"], *target);
    p.ok(p.post(&format!("{base}/{target}/restore"), &w.op, json!({})));
    assert!(p.ok(p.get(&format!("{base}?status=removed&limit=1&q=Same"), &w.op))["members"]
        .as_array().unwrap().is_empty());
    let (guest, _) = p.join(&w.op, &w.org, "guest@acme.test", "guest", &[]);
    let guest_page = p.ok(p.get(&format!("{base}?limit=1"), &guest));
    let guest_old = p.ok(p.get(&base, &guest));
    let row = &guest_page["members"][0];
    let original = guest_old["members"].as_array().unwrap().iter()
        .find(|m| m["userId"] == row["userId"]).unwrap();
    assert_eq!(row, original, "pagination must not broaden guest visibility");
    let (outsider, _) = p.register("outside@example.test", "Outside", None);
    assert_eq!(p.get(&format!("{base}?limit=1"), &outsider).0, 404);
    assert_eq!(p.get(&format!("{base}?limit=0"), &w.op).0, 400);
    assert_eq!(p.get(&format!("{base}?limit=201"), &w.op).0, 400);
    assert_eq!(p.get(&format!("{base}?cursor=x"), &w.op).0, 400);
}

#[test]
fn sparse_filter_scans_multiple_bounded_batches() {
    use mini_portal::model::{User, MemberStatus, OrgRole};
    let p = start();
    let w = world(&p);
    let (_, member_id) = p.join(&w.op, &w.org, "source@acme.test", "member", &[]);
    let org = w.org.clone();
    let state = p.portal.as_ref().unwrap().state().clone();
    p.rt.block_on(state.store.write(move |tx| {
        let original = tx.org_member(&org, &member_id)?.unwrap();
        for i in 0..405 {
            let id = format!("fixture_{i:04}");
            tx.insert_user(&User { id: id.clone(), email: format!("{id}@test.invalid"),
                name: if i == 202 || i == 404 { "Needle".into() } else { "Other".into() },
                is_operator: false, created_at: 0 }, "unused")?;
            let mut m = original.clone(); m.user_id = id;
            m.role = OrgRole::Member; m.status = MemberStatus::Active;
            tx.upsert_org_member(&m)?;
        }
        Ok(())
    })).unwrap();
    let base = format!("/orgs/{}/members?limit=1&q=Needle", w.org);
    let first = p.ok(p.get(&base, &w.op));
    assert_eq!(first["members"][0]["userId"], "fixture_0202");
    let cursor = first["nextCursor"].as_str().unwrap();
    let second = p.ok(p.get(&format!("{base}&cursor={cursor}"), &w.op));
    assert_eq!(second["members"][0]["userId"], "fixture_0404");
    assert!(second["nextCursor"].is_null());
}
