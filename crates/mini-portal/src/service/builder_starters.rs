//! Organisation-shared Builder starters: team members publish reusable app starters (page, header,
//! summary) to their organisation's starter feed, and everyone in the organisation can start
//! new apps from them in Builder's gallery and Workshop.
//!
//! No user data, chat history, or credentials belong in a starter: its page, header and words are scanned
//! for secret/path markers, the plan the app was built from stays with its maker, fields are strictly bounded, and updates/removals require either starter
//! ownership or organisation admin permissions.

use super::{audit, find_org, user_brief};
use crate::model::User;
use crate::perm::{self, Perm, Target};
use crate::store::builder_starters::BuilderStarterRow;
use crate::store::Tx;
use mini_contract::{new_id, now_ms, MiniError, MiniResult};
use serde::de::IgnoredAny;
use serde::Deserialize;
use serde_json::{json, Value};

pub const MAX_STARTERS_PER_ORG: usize = 100;
pub const MAX_HTML_BYTES: usize = 160 * 1024;
pub const MAX_HEADER_BYTES: usize = 32 * 1024;
pub const MAX_NAME_CHARS: usize = 80;
pub const MAX_ABOUT_CHARS: usize = 120;
pub const MAX_ICON_CHARS: usize = 40;
pub const MAX_HAS_ITEMS: usize = 3;
pub const MAX_HAS_CHARS: usize = 120;
pub const MAX_APP_ID_CHARS: usize = 100;

const LOCAL_PATHS: &[&str] = &["/users/", "/home/", "/private/", "/var/folders/", "~/", "c:\\", "file://"];
const SECRETS: &[&str] = &[
    "bearer ", "-----begin", "sk-live", "sk-ant", "sk-proj", "ghp_", "gho_", "xoxb-", "password=", "token=", "secret=", "api_key=",
];

fn bad(m: impl Into<String>) -> MiniError {
    MiniError::invalid(m.into())
}

fn clean_line(raw: &str, max: usize) -> String {
    raw.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(max).collect()
}

fn valid_starter_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 60
        && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

fn valid_app_id(id: &str) -> bool {
    id.len() >= 3
        && id.len() <= MAX_APP_ID_CHARS
        && id.contains('.')
        && id.bytes().next().is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        && id.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'.' || c == b'-')
}

fn check_clean_text(text: &str, what: &str) -> MiniResult<()> {
    if text.contains('\0') {
        return Err(bad(format!("{what} contains an invalid character.")));
    }
    let low = text.to_ascii_lowercase();
    if let Some(hit) = SECRETS
        .iter()
        .find(|p| low.contains(*p))
        .or_else(|| LOCAL_PATHS.iter().find(|p| low.contains(*p)))
        .copied()
        .or_else(|| text.contains("AKIA").then_some("AKIA"))
    {
        return Err(bad(format!(
            "{what} contains \"{hit}\", which looks like a local path or a secret. Remove it before sharing."
        )));
    }
    Ok(())
}

/// [`check_clean_text`] for every text in `v`, the names of its fields included.
fn check_clean_value(v: &Value, what: &str) -> MiniResult<()> {
    match v {
        Value::String(s) => check_clean_text(s, what),
        Value::Array(a) => a.iter().try_for_each(|x| check_clean_value(x, what)),
        Value::Object(o) => o.iter().try_for_each(|(k, x)| check_clean_text(k, what).and_then(|()| check_clean_value(x, what))),
        _ => Ok(()),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PublishStarterIn {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub about: String,
    #[serde(default)]
    pub icon: String,
    #[serde(default)]
    pub has: Vec<String>,
    pub header: Value,
    pub html: String,
    /// Sent by some versions of Builder, and not kept.
    #[serde(default, rename = "plan")]
    pub _plan: IgnoredAny,
    #[serde(default)]
    pub app_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PatchStarterIn {
    pub name: String,
    #[serde(default)]
    pub about: String,
}

fn validate_header(header: &Value) -> MiniResult<String> {
    let obj = header.as_object().ok_or_else(|| bad("header must be an object."))?;
    let name = obj.get("name").and_then(Value::as_str).map(str::trim).unwrap_or("");
    if name.is_empty() || name.chars().count() > MAX_NAME_CHARS {
        return Err(bad(format!("header.name must be 1-{MAX_NAME_CHARS} characters.")));
    }
    if !obj.get("permissions").is_some_and(Value::is_array) {
        return Err(bad("header.permissions must be a list."));
    }
    let serialized = serde_json::to_string(header).map_err(|e| bad(e.to_string()))?;
    if serialized.len() > MAX_HEADER_BYTES {
        return Err(bad("Starter header is too large."));
    }
    Ok(serialized)
}

fn view(tx: &mut Tx<'_>, user: &User, can_manage: bool, s: &BuilderStarterRow, with_body: bool) -> MiniResult<Value> {
    let has: Value = serde_json::from_str(&s.has_json).unwrap_or_else(|_| json!([]));
    let mine = s.created_by == user.id;
    let mut out = json!({
        "id": s.id,
        "name": s.name,
        "about": s.about,
        "icon": s.icon,
        "has": has,
        "version": s.version,
        "at": s.updated_at,
        "createdAt": s.created_at,
        "createdBy": user_brief(tx, &s.created_by)?,
        "updatedBy": user_brief(tx, &s.updated_by)?,
        "mine": mine,
        "canEdit": mine || can_manage,
    });
    if let Some(app_id) = &s.app_id {
        out["appId"] = json!(app_id);
    }
    if with_body {
        out["header"] = serde_json::from_str(&s.header_json).unwrap_or(Value::Null);
        out["html"] = json!(s.html);
    }
    Ok(out)
}

pub fn list(tx: &mut Tx<'_>, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let can_publish = perm::can(tx, user, Perm::Publish, &Target::Org(org.id.clone()))?;
    let can_manage = perm::can(tx, user, Perm::EditTemplates, &Target::Org(org.id.clone()))?;
    let rows = tx.builder_starters_list(&org.id)?;
    let mut starters = Vec::with_capacity(rows.len());
    for s in &rows {
        starters.push(view(tx, user, can_manage, s, false)?);
    }
    Ok(json!({
        "starters": starters,
        "canPublish": can_publish,
        "canManage": can_manage,
    }))
}

pub fn get(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let can_manage = perm::can(tx, user, Perm::EditTemplates, &Target::Org(org.id.clone()))?;
    let s = tx
        .builder_starter_get(&org.id, id)?
        .ok_or_else(|| MiniError::not_found("Starter not found."))?;
    Ok(json!({ "starter": view(tx, user, can_manage, &s, true)? }))
}

pub fn publish(tx: &mut Tx<'_>, user: &User, org_key: &str, input: PublishStarterIn) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::Publish, &Target::Org(org.id.clone()))?;
    let can_manage = perm::can(tx, user, Perm::EditTemplates, &Target::Org(org.id.clone()))?;

    let name = clean_line(&input.name, MAX_NAME_CHARS);
    if name.is_empty() {
        return Err(bad("Give the starter a name."));
    }
    let about = clean_line(&input.about, MAX_ABOUT_CHARS);
    let icon = clean_line(&input.icon, MAX_ICON_CHARS);
    let has: Vec<String> = input
        .has
        .iter()
        .map(|h| clean_line(h, MAX_HAS_CHARS))
        .filter(|h| !h.is_empty())
        .take(MAX_HAS_ITEMS)
        .collect();
    if input.html.trim().is_empty() {
        return Err(bad("A starter needs an app page."));
    }
    if input.html.len() > MAX_HTML_BYTES || input.html.contains('\0') {
        return Err(bad(format!("A starter page is limited to {} KiB.", MAX_HTML_BYTES / 1024)));
    }
    check_clean_text(&name, "Starter name")?;
    check_clean_text(&about, "Starter description")?;
    check_clean_text(&input.html, "Starter page")?;
    for h in &has {
        check_clean_text(h, "Starter summary")?;
    }
    let header_json = validate_header(&input.header)?;
    check_clean_value(&input.header, "Starter header")?;
    let app_id = match input.app_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(aid) => {
            if !valid_app_id(aid) {
                return Err(bad("Starter appId must look like com.team.tracker."));
            }
            Some(aid.to_string())
        }
        None => None,
    };

    let id = match input.id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(given) => {
            if !valid_starter_id(given) {
                return Err(bad("A starter id uses 1 to 60 letters, digits, '-' or '_'."));
            }
            given.to_string()
        }
        None => new_id("st"),
    };

    let existing = tx.builder_starter_get_any(&org.id, &id)?;
    let has_json = serde_json::to_string(&has).map_err(|e| bad(e.to_string()))?;
    let now = now_ms();

    let (created_by, created_at, version) = match existing {
        Some(ref prev) if prev.retracted_at.is_none() => {
            if prev.created_by != user.id && !can_manage {
                return Err(MiniError::forbidden("Only the person who shared this starter, or an organisation admin, can update it."));
            }
            if prev.name == name
                && prev.about == about
                && prev.icon == icon
                && prev.has_json == has_json
                && prev.header_json == header_json
                && prev.html == input.html
                && prev.app_id == app_id
            {
                return Ok(json!({ "starter": view(tx, user, can_manage, prev, true)? }));
            }
            (prev.created_by.clone(), prev.created_at, prev.version + 1)
        }
        Some(ref prev) => {
            if tx.builder_starter_count(&org.id)? >= MAX_STARTERS_PER_ORG {
                return Err(bad(format!("An organisation can share at most {MAX_STARTERS_PER_ORG} starters.")));
            }
            (user.id.clone(), now, prev.version + 1)
        }
        None => {
            if tx.builder_starter_count(&org.id)? >= MAX_STARTERS_PER_ORG {
                return Err(bad(format!("An organisation can share at most {MAX_STARTERS_PER_ORG} starters.")));
            }
            (user.id.clone(), now, 1)
        }
    };

    let row = BuilderStarterRow {
        org_id: org.id.clone(),
        id: id.clone(),
        name,
        about,
        icon,
        has_json,
        header_json,
        html: input.html,
        app_id,
        version,
        created_by,
        updated_by: user.id.clone(),
        created_at,
        updated_at: now,
        retracted_at: None,
    };
    tx.builder_starter_upsert(&row)?;
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "builder_starter.publish",
        "builder_starter",
        &id,
        json!({ "id": id, "name": row.name, "version": row.version, "bytes": row.html.len() }),
    )?;
    Ok(json!({ "starter": view(tx, user, can_manage, &row, true)? }))
}

pub fn patch(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, input: PatchStarterIn) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let can_manage = perm::can(tx, user, Perm::EditTemplates, &Target::Org(org.id.clone()))?;
    let mut row = tx
        .builder_starter_get(&org.id, id)?
        .ok_or_else(|| MiniError::not_found("Starter not found."))?;
    if row.created_by != user.id && !can_manage {
        return Err(MiniError::forbidden("Only the person who shared this starter, or an organisation admin, can change it."));
    }
    let name = clean_line(&input.name, MAX_NAME_CHARS);
    if name.is_empty() {
        return Err(bad("Give the starter a name."));
    }
    let about = clean_line(&input.about, MAX_ABOUT_CHARS);
    check_clean_text(&name, "Starter name")?;
    check_clean_text(&about, "Starter description")?;
    row.name = name;
    row.about = about;
    row.updated_by = user.id.clone();
    row.updated_at = now_ms();
    row.version += 1;
    tx.builder_starter_upsert(&row)?;
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "builder_starter.update",
        "builder_starter",
        id,
        json!({ "id": id, "name": row.name, "version": row.version }),
    )?;
    Ok(json!({ "starter": view(tx, user, can_manage, &row, false)? }))
}

pub fn remove(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let can_manage = perm::can(tx, user, Perm::EditTemplates, &Target::Org(org.id.clone()))?;
    let row = tx
        .builder_starter_get(&org.id, id)?
        .ok_or_else(|| MiniError::not_found("Starter not found."))?;
    if row.created_by != user.id && !can_manage {
        return Err(MiniError::forbidden("Only the person who shared this starter, or an organisation admin, can remove it."));
    }
    tx.builder_starter_retract(&org.id, id, now_ms())?;
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "builder_starter.remove",
        "builder_starter",
        id,
        json!({ "id": id, "name": row.name }),
    )?;
    Ok(json!({ "ok": true }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{MemberStatus, Org, OrgMember, OrgRole};
    use crate::store::sqlite::SqliteBackend;

    fn sample_input(id: Option<&str>, name: &str) -> PublishStarterIn {
        PublishStarterIn {
            id: id.map(String::from),
            name: name.into(),
            about: "Track team requests".into(),
            icon: "inbox".into(),
            has: vec!["Keeps requests".into()],
            header: json!({ "name": name, "description": "Track team requests", "icon": "inbox", "permissions": ["storage.kv"] }),
            html: "<!doctype html><html><body><h1>Requests</h1></body></html>".into(),
            _plan: IgnoredAny,
            app_id: Some("com.acme.requests".into()),
        }
    }

    fn run_tx<T>(db: &SqliteBackend, write: bool, f: impl FnOnce(&mut Tx<'_>) -> MiniResult<T>) -> MiniResult<T> {
        let mut f = Some(f);
        let mut out = None;
        db.run(write, &mut |tx| {
            out = Some((f.take().unwrap())(tx)?);
            Ok(())
        })?;
        Ok(out.unwrap())
    }

    fn make_user(tx: &mut Tx<'_>, id: &str, email: &str, name: &str) -> MiniResult<User> {
        let u = User { id: id.into(), email: email.into(), name: name.into(), is_operator: false, created_at: 1 };
        tx.insert_user(&u, "hash")?;
        Ok(u)
    }

    fn add_member(tx: &mut Tx<'_>, org_id: &str, user_id: &str, role: OrgRole) -> MiniResult<()> {
        tx.upsert_org_member(&OrgMember {
            org_id: org_id.into(),
            user_id: user_id.into(),
            role,
            status: MemberStatus::Active,
            joined_at: 1,
            offboard_at: None,
            transfer_to: None,
            title: None,
            manager_user_id: None,
        })
    }

    #[test]
    fn org_starter_lifecycle_and_permissions() {
        let dir = tempfile::tempdir().unwrap();
        let store = SqliteBackend::open(&dir.path().join("portal.db"), 2).unwrap();
        let (org_id, admin, member, other, guest) = run_tx(&store, true, |tx| {
            let admin = make_user(tx, "u_admin", "admin@acme.test", "Admin")?;
            let member = make_user(tx, "u_member", "member@acme.test", "Member")?;
            let other = make_user(tx, "u_other", "other@acme.test", "Other")?;
            let guest = make_user(tx, "u_guest", "guest@acme.test", "Guest")?;
            let org = Org {
                id: "org_acme".into(),
                slug: "acme".into(),
                name: "Acme".into(),
                logo_svg: None,
                color: None,
                created_at: 1,
                created_by: admin.id.clone(),
                shared_bots: None,
            };
            tx.insert_org(&org)?;
            add_member(tx, &org.id, &admin.id, OrgRole::Owner)?;
            add_member(tx, &org.id, &member.id, OrgRole::Member)?;
            add_member(tx, &org.id, &other.id, OrgRole::Member)?;
            add_member(tx, &org.id, &guest.id, OrgRole::Guest)?;
            Ok((org.id, admin, member, other, guest))
        })
        .unwrap();

        // Guest cannot publish
        run_tx(&store, true, |tx| {
            let err = publish(tx, &guest, &org_id, sample_input(Some("req"), "Request desk")).unwrap_err();
            assert_eq!(err.code, mini_contract::ErrorCode::Forbidden);
            Ok(())
        })
        .unwrap();

        // Member publishes starter
        let created = run_tx(&store, true, |tx| publish(tx, &member, &org_id, sample_input(Some("req"), "Request desk"))).unwrap();
        assert_eq!(created["starter"]["id"], "req");
        assert_eq!(created["starter"]["version"], 1);
        assert_eq!(created["starter"]["appId"], "com.acme.requests");

        // Idempotent publish does not bump version
        let same = run_tx(&store, true, |tx| publish(tx, &member, &org_id, sample_input(Some("req"), "Request desk"))).unwrap();
        assert_eq!(same["starter"]["version"], 1);

        // Other member can list & read, but cannot overwrite or remove member's starter
        run_tx(&store, false, |tx| {
            let listed = list(tx, &other, &org_id)?;
            assert_eq!(listed["starters"].as_array().unwrap().len(), 1);
            assert!(listed["starters"][0].get("html").is_none());
            assert_eq!(listed["starters"][0]["canEdit"], false);
            let full = get(tx, &other, &org_id, "req")?;
            assert!(full["starter"]["html"].as_str().unwrap().contains("Requests"));
            Ok(())
        })
        .unwrap();

        run_tx(&store, true, |tx| {
            assert_eq!(
                publish(tx, &other, &org_id, sample_input(Some("req"), "Hijack")).unwrap_err().code,
                mini_contract::ErrorCode::Forbidden
            );
            assert_eq!(remove(tx, &other, &org_id, "req").unwrap_err().code, mini_contract::ErrorCode::Forbidden);
            Ok(())
        })
        .unwrap();

        // Secret/local path rejected
        run_tx(&store, true, |tx| {
            let mut bad_in = sample_input(Some("bad"), "Bad starter");
            bad_in.about = "Uses token=ghp_1234567890".into();
            assert_eq!(publish(tx, &member, &org_id, bad_in).unwrap_err().code, mini_contract::ErrorCode::InvalidInput);
            Ok(())
        })
        .unwrap();

        // Admin can patch & remove anyone's starter
        let patched = run_tx(&store, true, |tx| {
            patch(tx, &admin, &org_id, "req", PatchStarterIn { name: "IT Desk".into(), about: "Team intake".into() })
        })
        .unwrap();
        assert_eq!(patched["starter"]["name"], "IT Desk");
        assert_eq!(patched["starter"]["version"], 2);

        run_tx(&store, true, |tx| remove(tx, &admin, &org_id, "req")).unwrap();
        let after = run_tx(&store, false, |tx| list(tx, &member, &org_id)).unwrap();
        assert_eq!(after["starters"].as_array().unwrap().len(), 0);
    }
}
