//! Shared team bot blueprints: a role, instructions and guard rails an org (or one workspace) publishes so members
//! can add the bot to their own agent in one click. The portal stores the blueprint; running it is the member's agent.

use super::{audit, clean_name, find_org, user_brief};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::Tx;
use mini_contract::{new_id, now_ms, MiniError, MiniResult};
use serde_json::{json, Value};

pub const MAX_BOTS: usize = 100;
pub const MAX_ROLE: usize = 120;
pub const MAX_INSTRUCTIONS: usize = 8_000;
pub const MAX_ACTIONS: usize = 50;
pub const MODES: &[&str] = &["read", "ask"];
// A bot's identity. These are the shared numbers in `sdk/types/bot.ts` (`BOT_IDENTITY_LIMITS`, `BOT_HUES`), which the
// Agent, the Builder and the Portal app import; Rust cannot, so `apps/portal/src/botlimits.test.ts` reads these three
// lines and fails when they differ. A glyph is one character as a person sees it (see `one_character`).
pub const MAX_TAGLINE: usize = 80;
pub const MAX_LOOK_SEED: usize = 64;
/// Hues are whole degrees, `0..HUES`.
pub const HUES: i64 = 360;

fn view(tx: &mut Tx<'_>, b: &BotRow) -> MiniResult<Value> {
    let mut v = json!({
        "id": b.id, "orgId": b.org_id, "workspaceId": b.workspace_id, "name": b.name, "role": b.role,
        "instructions": b.instructions, "defaultMode": b.default_mode, "recommendedModel": b.recommended_model,
        "scheduleHint": b.schedule_hint, "allowedActions": b.allowed_actions,
        "createdBy": b.created_by, "createdByUser": user_brief(tx, &b.created_by)?,
        "createdAt": b.created_at, "updatedAt": b.updated_at,
        "tagline": b.tagline,
    });
    // No look means the client draws the bot from its id.
    if let Some(look) = stored_look(b) {
        v["look"] = look;
    }
    Ok(v)
}

/// The text the bot's tagline is stored as: empty when none, one line, at most [`MAX_TAGLINE`] characters.
fn tagline(v: &Value) -> MiniResult<String> {
    let t = match v {
        Value::Null => return Ok(String::new()),
        Value::String(s) => s.trim(),
        _ => return Err(MiniError::invalid("The tagline must be text.")),
    };
    if t.chars().any(char::is_control) {
        return Err(MiniError::invalid("The tagline must be one line."));
    }
    if t.chars().count() > MAX_TAGLINE {
        return Err(MiniError::invalid(format!("The tagline is at most {MAX_TAGLINE} characters.")));
    }
    Ok(t.to_string())
}

/// `look` as it is stored, or why it cannot be. Known fields only; `hue` and `glyph` are left out when not given.
fn look(v: &Value) -> Result<Value, &'static str> {
    let obj = v.as_object().ok_or("The look must be an object with a seed.")?;
    let seed = obj.get("seed").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty() && s.chars().count() <= MAX_LOOK_SEED);
    let mut out = serde_json::Map::new();
    out.insert("seed".into(), json!(seed.ok_or("The look needs a seed of 1 to 64 characters.")?));
    match obj.get("hue") {
        None | Some(Value::Null) => {}
        Some(h) => {
            // A whole number, which JSON may write as `200` or `200.0`.
            let whole = h.as_i64().or_else(|| h.as_f64().filter(|f| f.fract() == 0.0 && f.abs() < 1e9).map(|f| f as i64));
            match whole.filter(|n| (0..HUES).contains(n)) {
                Some(n) => out.insert("hue".into(), json!(n)),
                None => return Err("The look's hue must be a whole number from 0 to 359."),
            };
        }
    }
    match obj.get("glyph") {
        None | Some(Value::Null) => {}
        Some(g) => match g.as_str().map(str::trim) {
            Some("") => {}
            Some(g) if one_character(g) => {
                out.insert("glyph".into(), json!(g));
            }
            _ => return Err("The look's glyph must be one character or emoji."),
        },
    }
    Ok(Value::Object(out))
}

/// The look stored on a bot, or `None` when it has none or the stored text is not a look within the limits (a bad record
/// must never stop the list from loading).
pub fn stored_look(b: &BotRow) -> Option<Value> {
    let v: Value = serde_json::from_str(b.look_json.as_deref()?).ok()?;
    look(&v).ok()
}

/// Whether `s` is one character as a person sees it: one code point plus whatever sticks to it (variation selectors,
/// skin tones, combining marks, keycap, tags), joined emoji (`ZWJ`) and a pair of flag letters. The Agent asks
/// `Intl.Segmenter` for the same; Rust has no segmenter in this crate, so this covers what a bot's mark can be, not every
/// script's grapheme rules.
fn one_character(s: &str) -> bool {
    fn sticks(c: char) -> bool {
        matches!(c as u32, 0x0300..=0x036F | 0x200C | 0x20D0..=0x20FF | 0xFE00..=0xFE0F | 0x1F3FB..=0x1F3FF | 0xE0020..=0xE007F)
    }
    let mut it = s.chars().peekable();
    let Some(first) = it.next() else { return false };
    if first.is_control() || first == '\u{200D}' || sticks(first) {
        return false;
    }
    let flag = |c: char| (0x1F1E6..=0x1F1FF).contains(&(c as u32));
    if flag(first) && it.peek().is_some_and(|c| flag(*c)) {
        it.next();
    }
    while let Some(c) = it.next() {
        if c == '\u{200D}' {
            // Joins the next character on, so something has to follow.
            match it.next() {
                Some(n) if !n.is_control() && n != '\u{200D}' => {}
                _ => return false,
            }
        } else if !sticks(c) {
            return false;
        }
    }
    true
}

fn text(v: &Value, key: &str, max: usize, what: &str) -> MiniResult<Option<String>> {
    match v.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => {
            let t = s.trim();
            if t.is_empty() {
                return Ok(None);
            }
            if t.chars().count() > max || t.contains('\0') {
                return Err(MiniError::invalid(format!("{what} is at most {max} characters.")));
            }
            Ok(Some(t.to_string()))
        }
        Some(_) => Err(MiniError::invalid(format!("{what} must be text."))),
    }
}

/// An action pattern such as `notes.create.v1`, `notes.*` or `*`.
fn valid_action(a: &str) -> bool {
    !a.is_empty() && a.len() <= 100 && a.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '*' | ':'))
}

fn actions(v: &Value) -> MiniResult<Vec<String>> {
    let list = v.as_array().ok_or_else(|| MiniError::invalid("allowedActions must be a list."))?;
    if list.len() > MAX_ACTIONS {
        return Err(MiniError::invalid(format!("At most {MAX_ACTIONS} allowed actions.")));
    }
    let mut out: Vec<String> = Vec::new();
    for a in list {
        let a = a.as_str().unwrap_or_default().trim().to_string();
        if !valid_action(&a) {
            return Err(MiniError::invalid("An allowed action is letters, digits and . _ - : * (for example notes.* or teamboard.task.create.v1)."));
        }
        if !out.contains(&a) {
            out.push(a);
        }
    }
    Ok(out)
}

/// A workspace the bot is scoped to must be in the org, and the author must be able to see it.
fn scope_workspace(tx: &mut Tx<'_>, user: &User, org: &Org, id: &str) -> MiniResult<String> {
    let ws = tx.workspace_by_id(id)?.filter(|w| w.org_id == org.id).ok_or_else(|| MiniError::invalid("That workspace is not in this organisation."))?;
    perm::require(tx, user, Perm::ViewWorkspace, &Target::Workspace(ws.id.clone()))?;
    Ok(ws.id)
}

pub fn list(tx: &mut Tx<'_>, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let can_publish = perm::can(tx, user, Perm::PublishBot, &Target::Org(org.id.clone()))?;
    let is_admin = perm::can(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let mut out = Vec::new();
    for b in tx.bots_for_org(&org.id)? {
        // A bot scoped to a workspace is shown to the people who can see that workspace.
        if let Some(w) = &b.workspace_id {
            if !perm::can(tx, user, Perm::ViewWorkspace, &Target::Workspace(w.clone()))? {
                continue;
            }
        }
        let mut v = view(tx, &b)?;
        v["canEdit"] = json!(is_admin || (can_publish && b.created_by == user.id));
        out.push(v);
    }
    Ok(json!({"bots": out, "canPublish": can_publish}))
}

pub fn create(tx: &mut Tx<'_>, user: &User, org_key: &str, body: Value) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::PublishBot, &Target::Org(org.id.clone()))?;
    let name = clean_name(body.get("name").and_then(Value::as_str).unwrap_or_default(), "A bot name")?;
    let role = text(&body, "role", MAX_ROLE, "The role")?.ok_or_else(|| MiniError::invalid("Describe the bot's role."))?;
    let instructions = text(&body, "instructions", MAX_INSTRUCTIONS, "The instructions")?.ok_or_else(|| MiniError::invalid("Write the bot's instructions."))?;
    let mode = body.get("defaultMode").and_then(Value::as_str).unwrap_or("ask");
    if !MODES.contains(&mode) {
        return Err(MiniError::invalid("defaultMode is 'read' or 'ask'."));
    }
    let workspace_id = match body.get("workspaceId").and_then(Value::as_str).filter(|s| !s.is_empty()) {
        Some(w) => Some(scope_workspace(tx, user, &org, w)?),
        None => None,
    };
    if tx.bots_for_org(&org.id)?.len() >= MAX_BOTS {
        return Err(MiniError::invalid(format!("An organisation can have at most {MAX_BOTS} team bots.")));
    }
    let now = now_ms();
    let bot = BotRow {
        id: new_id("bot"),
        org_id: org.id.clone(),
        workspace_id,
        name,
        role,
        instructions,
        default_mode: mode.to_string(),
        recommended_model: text(&body, "recommendedModel", 120, "The recommended model")?,
        schedule_hint: text(&body, "scheduleHint", 200, "The schedule hint")?,
        allowed_actions: match body.get("allowedActions") {
            None | Some(Value::Null) => Vec::new(),
            Some(a) => actions(a)?,
        },
        tagline: tagline(body.get("tagline").unwrap_or(&Value::Null))?,
        look_json: match body.get("look") {
            None | Some(Value::Null) => None,
            Some(l) => Some(look(l).map_err(MiniError::invalid)?.to_string()),
        },
        created_by: user.id.clone(),
        created_at: now,
        updated_at: now,
    };
    tx.insert_bot(&bot)?;
    audit(tx, Some(&org.id), Some(user), "bot.publish", "bot", &bot.id, json!({"name": bot.name, "role": bot.role, "workspaceId": bot.workspace_id, "defaultMode": bot.default_mode}))?;
    Ok(json!({"bot": view(tx, &bot)?}))
}

/// The bot, if `user` may change it: its author (while still allowed to publish) or an org admin.
fn editable(tx: &mut Tx<'_>, user: &User, org: &Org, bot_id: &str) -> MiniResult<BotRow> {
    let bot = tx.bot_by_id(bot_id)?.filter(|b| b.org_id == org.id).ok_or_else(|| MiniError::not_found("Bot not found."))?;
    if let Some(w) = &bot.workspace_id {
        if !perm::can(tx, user, Perm::ViewWorkspace, &Target::Workspace(w.clone()))? {
            return Err(MiniError::not_found("Bot not found."));
        }
    }
    let org_target = Target::Org(org.id.clone());
    if perm::can(tx, user, Perm::ManageOrg, &org_target)? || (bot.created_by == user.id && perm::can(tx, user, Perm::PublishBot, &org_target)?) {
        Ok(bot)
    } else {
        Err(MiniError::forbidden("Only the person who published this bot or an organisation admin can change it."))
    }
}

pub fn patch(tx: &mut Tx<'_>, user: &User, org_key: &str, bot_id: &str, body: Value) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let mut bot = editable(tx, user, &org, bot_id)?;
    let obj = body.as_object().ok_or_else(|| MiniError::invalid("Send a JSON object."))?;
    let mut changed: Vec<&str> = Vec::new();
    if obj.contains_key("name") {
        bot.name = clean_name(body["name"].as_str().unwrap_or_default(), "A bot name")?;
        changed.push("name");
    }
    if obj.contains_key("role") {
        bot.role = text(&body, "role", MAX_ROLE, "The role")?.ok_or_else(|| MiniError::invalid("Describe the bot's role."))?;
        changed.push("role");
    }
    if obj.contains_key("instructions") {
        bot.instructions = text(&body, "instructions", MAX_INSTRUCTIONS, "The instructions")?.ok_or_else(|| MiniError::invalid("Write the bot's instructions."))?;
        changed.push("instructions");
    }
    if let Some(m) = obj.get("defaultMode") {
        let m = m.as_str().unwrap_or_default();
        if !MODES.contains(&m) {
            return Err(MiniError::invalid("defaultMode is 'read' or 'ask'."));
        }
        bot.default_mode = m.to_string();
        changed.push("defaultMode");
    }
    if obj.contains_key("recommendedModel") {
        bot.recommended_model = text(&body, "recommendedModel", 120, "The recommended model")?;
        changed.push("recommendedModel");
    }
    if obj.contains_key("scheduleHint") {
        bot.schedule_hint = text(&body, "scheduleHint", 200, "The schedule hint")?;
        changed.push("scheduleHint");
    }
    if let Some(a) = obj.get("allowedActions") {
        bot.allowed_actions = if a.is_null() { Vec::new() } else { actions(a)? };
        changed.push("allowedActions");
    }
    if let Some(t) = obj.get("tagline") {
        bot.tagline = tagline(t)?;
        changed.push("tagline");
    }
    if let Some(l) = obj.get("look") {
        bot.look_json = if l.is_null() { None } else { Some(look(l).map_err(MiniError::invalid)?.to_string()) };
        changed.push("look");
    }
    if let Some(w) = obj.get("workspaceId") {
        bot.workspace_id = match w.as_str().filter(|s| !s.is_empty()) {
            Some(w) => Some(scope_workspace(tx, user, &org, w)?),
            None => None,
        };
        changed.push("workspaceId");
    }
    bot.updated_at = now_ms();
    tx.update_bot(&bot)?;
    audit(tx, Some(&org.id), Some(user), "bot.update", "bot", &bot.id, json!({"name": bot.name, "workspaceId": bot.workspace_id, "changed": changed}))?;
    Ok(json!({"bot": view(tx, &bot)?}))
}

pub fn delete(tx: &mut Tx<'_>, user: &User, org_key: &str, bot_id: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let bot = editable(tx, user, &org, bot_id)?;
    tx.delete_bot(&bot.id)?;
    audit(tx, Some(&org.id), Some(user), "bot.delete", "bot", &bot.id, json!({"name": bot.name, "workspaceId": bot.workspace_id}))?;
    Ok(json!({"ok": true}))
}

// ---------------------------------------------------------------- registered bots (org_bot_members)

/// Bots one person may register in one org.
pub const MAX_MEMBERS_PER_OWNER: usize = 50;

/// The portal's own default for [`shared`], kept in `portal_settings` (set from `MINI_PORTAL_SHARED_BOTS` at start).
pub const SHARED_BOTS_DEFAULT: &str = "shared_bots_default";

/// Whether colleagues in `org` see and assign each other's bots (docs/design/company-and-federation.md § 2, Decisions): the
/// org's own choice, else the portal's default, else off. Off, a person's registered bots are theirs alone: nobody else is
/// offered them, nobody else may give them work, and a task one of them has shows "A bot" to everyone but its owner.
pub fn shared(tx: &mut Tx<'_>, org: &Org) -> MiniResult<bool> {
    match org.shared_bots {
        Some(s) => Ok(s),
        None => Ok(tx.portal_setting(SHARED_BOTS_DEFAULT)?.as_deref() == Some("1")),
    }
}

/// [`shared`] for an org known by id (a missing org shares nothing).
pub fn shared_in(tx: &mut Tx<'_>, org_id: &str) -> MiniResult<bool> {
    match tx.org_by_id(org_id)? {
        Some(o) => shared(tx, &o),
        None => Ok(false),
    }
}

/// How someone else's bot is shown while bots are not shared (on a task, its comments and its events: `tasks::Names::bot`,
/// `tasks::event_label`), with no owner or name.
pub const HIDDEN_BOT: &str = "A bot";

/// Someone else's bot as an address while bots are not shared: `bot:hidden/<h>`, the same for the same bot in the same org (so
/// a board can tell two bots apart and send a task's assignee back unchanged), naming neither its owner nor its id.
pub fn hidden_handle(org_id: &str, bot: &Address) -> String {
    use sha2::Digest;
    let h = hex::encode(sha2::Sha256::digest(format!("{org_id}\u{1f}{bot}").as_bytes()));
    format!("bot:hidden/{}", &h[..16])
}

/// Is `bot` someone else's than `reader`'s, in an org that does not share bots?
pub fn hidden_from(tx: &mut Tx<'_>, reader: &str, org_id: &str, bot: &Address) -> MiniResult<bool> {
    Ok(bot.is_bot() && bot.owner() != reader && !shared_in(tx, org_id)?)
}

fn member_view(tx: &mut Tx<'_>, m: &BotMember, user: &User) -> MiniResult<Value> {
    let mut v = json!({
        "address": m.address, "name": m.name, "role": m.role, "acceptsFrom": m.accepts_from, "workspaceId": m.workspace_id,
        "owner": user_brief(tx, &m.owner_user_id)?, "mine": m.owner_user_id == user.id,
        "createdAt": m.created_at, "updatedAt": m.updated_at,
    });
    // the owner's rule for colleagues is theirs to read
    if m.owner_user_id == user.id {
        v["colleagues"] = json!(m.colleagues);
    }
    Ok(v)
}

/// Whether `user` is someone whose work `m` starts on at once in some workspace: its owner, anyone in the org (`org`), or
/// someone sharing a workspace with the owner (`team`). Which workspace counts for a task is decided per task
/// (`tasks::work::trust`); this is what the bot list shows.
fn accepts_user(tx: &mut Tx<'_>, m: &BotMember, user: &User) -> MiniResult<bool> {
    if m.owner_user_id == user.id {
        return Ok(true);
    }
    let active = tx.org_member(&m.org_id, &user.id)?.is_some_and(|x| x.status == MemberStatus::Active && x.role != OrgRole::Guest);
    Ok(match m.accepts_from {
        AcceptsFrom::Owner => false,
        AcceptsFrom::Org => active,
        AcceptsFrom::Team => {
            if !active {
                return Ok(false);
            }
            let mut shared = false;
            for w in tx.workspaces_for_org(&m.org_id)? {
                let both = tx.scope_member_role(MemberScope::Workspace, &w.id, &user.id)?.is_some()
                    && tx.scope_member_role(MemberScope::Workspace, &w.id, &m.owner_user_id)?.is_some();
                if both {
                    shared = true;
                    break;
                }
            }
            shared
        }
    })
}

/// Whether `user` finds bot `m` in the org's lists (the register, the people network); `sharing` is [`shared`] of the org.
pub(super) fn listed_to(tx: &mut Tx<'_>, m: &BotMember, user: &User, sharing: bool) -> MiniResult<bool> {
    // someone else's bot: only while bots are shared, and not one that never takes colleagues' work
    if m.owner_user_id != user.id && (!sharing || m.colleagues == StartRule::Never) {
        return Ok(false);
    }
    let owner_active = tx.org_member(&m.org_id, &m.owner_user_id)?.is_some_and(|x| x.status == MemberStatus::Active);
    Ok(owner_active && accepts_user(tx, m, user)?)
}

/// `GET /orgs/{org}/bots/members`: the caller's own registered bots, and, while the org shares bots ([`shared`]), others'
/// whose `accepts_from` covers the caller. `shared` says which it is.
pub fn members(tx: &mut Tx<'_>, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let sharing = shared(tx, &org)?;
    let mut out = Vec::new();
    for m in tx.bot_members(&org.id)? {
        if listed_to(tx, &m, user, sharing)? {
            out.push(member_view(tx, &m, user)?);
        }
    }
    Ok(json!({"bots": out, "shared": sharing}))
}

/// `PUT /orgs/{org}/bots/members {address, name, role?, acceptsFrom?, workspaceId?, colleagues?}`: the owner registers one of their bots,
/// or changes its registration. Tasks the owner gave to a free-text agent of the same name, when no other of their bots has
/// that name, move to the bot (not queued: nothing starts on its own); tasks of the bot take its new name.
pub fn register_member(tx: &mut Tx<'_>, user: &User, org_key: &str, body: Value) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    if !tx.org_member(&org.id, &user.id)?.is_some_and(|m| m.status == MemberStatus::Active && m.role != OrgRole::Guest) {
        return Err(MiniError::forbidden("Guests cannot register bots to take work."));
    }
    let address: Address = serde_json::from_value(body.get("address").cloned().unwrap_or(Value::Null))
        .map_err(|_| MiniError::invalid("address is the bot's address, bot:<you>/<botId>."))?;
    address.require_local()?;
    if !address.is_bot() || address.owner() != user.id {
        return Err(MiniError::forbidden("You can register only your own bots (bot:<you>/<botId>)."));
    }
    let name = clean_name(body.get("name").and_then(Value::as_str).unwrap_or_default(), "A bot name")?;
    let role = text(&body, "role", MAX_ROLE, "The role")?.unwrap_or_default();
    let accepts_from = match body.get("acceptsFrom").and_then(Value::as_str) {
        None => AcceptsFrom::Owner,
        Some(s) => AcceptsFrom::parse(s).map_err(|_| MiniError::invalid("acceptsFrom is owner, team or org."))?,
    };
    let workspace_id = match body.get("workspaceId").and_then(Value::as_str).filter(|s| !s.is_empty()) {
        Some(w) => Some(scope_workspace(tx, user, &org, w)?),
        None => None,
    };
    let before = tx.bot_member(&org.id, &address)?;
    // the owner's rule for colleagues' work, mirrored from the bot's rules (absent: as before, else wait for the owner)
    let colleagues = match body.get("colleagues").and_then(Value::as_str) {
        None => before.as_ref().map(|b| b.colleagues).unwrap_or(StartRule::Ask),
        Some(s) => StartRule::parse(s).map_err(|_| MiniError::invalid("colleagues is start, ask or never."))?,
    };
    let mine: Vec<BotMember> = tx.bot_members(&org.id)?.into_iter().filter(|m| m.owner_user_id == user.id).collect();
    if before.is_none() && mine.len() >= MAX_MEMBERS_PER_OWNER {
        return Err(MiniError::invalid(format!("You can register at most {MAX_MEMBERS_PER_OWNER} bots in an organisation.")));
    }
    let now = now_ms();
    let m = BotMember {
        org_id: org.id.clone(),
        address: address.clone(),
        owner_user_id: user.id.clone(),
        name: name.clone(),
        role,
        accepts_from,
        workspace_id,
        created_at: before.as_ref().map(|b| b.created_at).unwrap_or(now),
        updated_at: now,
        colleagues,
    };
    tx.put_bot_member(&m)?;
    tx.rename_bot_tasks(&org.id, &address, &name)?;
    let same_name = mine.iter().filter(|x| x.address != address && x.name.eq_ignore_ascii_case(&name)).count();
    let adopted = if same_name == 0 { tx.adopt_legacy_bot_tasks(&org.id, &user.id, &name, &address)? } else { Vec::new() };
    // admins read the audit: while bots are not shared, a bot is "A bot" there as everywhere but to its owner
    let shown = if shared(tx, &org)? { name.clone() } else { HIDDEN_BOT.to_string() };
    audit(
        tx,
        Some(&org.id),
        Some(user),
        if before.is_some() { "bot.member.update" } else { "bot.member.register" },
        "bot_member",
        &address.to_string(),
        json!({"address": address, "name": shown, "acceptsFrom": accepts_from, "colleagues": m.colleagues, "workspaceId": m.workspace_id, "adoptedTasks": adopted}),
    )?;
    Ok(json!({"bot": member_view(tx, &m, user)?, "adoptedTasks": adopted}))
}

/// `DELETE /orgs/{org}/bots/members?address=`: the owner takes a bot off the register. Tasks it has keep it as their assignee
/// until someone reassigns them; nobody can give it new work.
pub fn unregister_member(tx: &mut Tx<'_>, user: &User, org_key: &str, address: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let address = Address::parse(address).ok_or_else(|| MiniError::invalid("address is the bot's address, bot:<you>/<botId>."))?;
    if !address.is_bot() || !address.is_local() || address.owner() != user.id {
        return Err(MiniError::forbidden("You can unregister only your own bots."));
    }
    let removed = tx.delete_bot_member(&org.id, &address)?;
    if removed {
        audit(tx, Some(&org.id), Some(user), "bot.member.unregister", "bot_member", &address.to_string(), json!({"address": address}))?;
    }
    Ok(json!({"ok": true, "removed": removed}))
}
