//! What people say about themselves to their organisation: a few words, what they can help with, the languages they speak,
//! and when they are usually here.
//!
//! **Hours and time zone have one home**, the room `core/about` of each workspace ("Meet your team"): Schedule, the agent's
//! `platform.team.times.v1` and Mini's own window read them there. A profile writes through to that room in every workspace
//! where the person may write, marked with [`SHARED`], and reads the newest entry back. The rest is in `member_profiles`.
//!
//! **Guests see no more than names.** Every answer here is refused to them but their own, search does not look at these words
//! for them, and [`hide_from_guest`] leaves hours that came from a profile out of the room a guest may read. Hours somebody
//! wrote in "Meet your team" itself are the workspace's, guests included, as before.

use super::collab::{self, OpsIn, RoomPath};
use super::{audit, find_org};
use crate::events::CollabDraft;
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::profiles::ProfileRow;
use crate::store::Tx;
use mini_contract::{now_ms, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::collections::HashMap;

pub const ABOUT_MAX: usize = 600;
/// Most things one person can help with, or languages, and the longest of either.
pub const HELP_MAX: usize = 12;
pub const LANGUAGES_MAX: usize = 8;
pub const TAG_MAX: usize = 40;
const ZONE_MAX: usize = 64;
const DAY: i64 = 1440;
pub const PAGE_MAX: usize = 500;

const APP: &str = "core";
const ROOM: &str = "about";
/// On an entry of the room: its hours are the ones of the person's profile, for the whole organisation but its guests.
const SHARED: &str = "hoursFrom";

// ---------------------------------------------------------------- who may read

/// A guest is given names only, here as in the directory (`people::list_people`).
fn sees_people(tx: &mut Tx<'_>, user: &User, org: &str) -> MiniResult<bool> {
    Ok(user.is_operator || tx.org_member(org, &user.id)?.is_some_and(|m| m.role != OrgRole::Guest))
}

// ---------------------------------------------------------------- hours, in the room

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Hours {
    pub from: i64,
    pub to: i64,
}

/// When somebody is here: their time zone, and their usual hours on its clock.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct When {
    zone: Option<String>,
    hours: Option<Hours>,
}

/// A name as the tz database writes one. The portal keeps no list of zones: whoever reads it asks their own computer.
fn is_zone(s: &str) -> bool {
    s.len() <= ZONE_MAX
        && s.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
        && s.split('/').all(|p| !p.is_empty() && p.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'+' | b'-')))
}

impl When {
    fn of(value: &Value) -> Self {
        let zone = |v: &Value| v.as_str().filter(|z| is_zone(z)).map(str::to_owned);
        let h = &value["hours"];
        let minute = |v: &Value| v.as_i64().filter(|m| (0..DAY).contains(m));
        match (minute(&h["from"]), minute(&h["to"]), zone(&h["zone"])) {
            (Some(from), Some(to), Some(z)) if from != to => Self { zone: Some(z), hours: Some(Hours { from, to }) },
            _ => Self { zone: zone(&value["zone"]), hours: None },
        }
    }
    fn is_empty(&self) -> bool {
        self.zone.is_none()
    }
    /// The same keys as `cleanSaid` in sdk/types/aboutPeople.ts reads: `hours` with its zone, or a `zone` alone.
    fn put_in(&self, value: &mut Map<String, Value>) {
        for k in ["hours", "zone", SHARED] {
            value.remove(k);
        }
        match (&self.zone, &self.hours) {
            (Some(z), Some(h)) => value.insert("hours".into(), json!({"from": h.from, "to": h.to, "zone": z})),
            (Some(z), None) => value.insert("zone".into(), json!(z)),
            _ => return,
        };
        value.insert(SHARED.into(), json!("profile"));
    }
}

fn shared(value: &Value) -> bool {
    value[SHARED] == "profile"
}

fn room_key(org: &str, ws: &str) -> CollabRoomKey {
    CollabRoomKey { org_id: org.into(), scope_kind: "workspace".into(), scope_id: ws.into(), app_id: APP.into(), room: ROOM.into() }
}

/// Whether the person belongs to the workspace now: what they said of their hours counts there for as long.
fn belongs(tx: &mut Tx<'_>, ws: &str, user_id: &str) -> MiniResult<bool> {
    Ok(tx.scope_member_role(MemberScope::Workspace, ws, user_id)?.is_some())
}

/// What the rooms of an organisation say of when people are here, newest first for each person, as `user` may know it: from a
/// workspace they can see, and from a profile wherever it stands. Only workspaces the person still belongs to say it.
fn whens(tx: &mut Tx<'_>, user: &User, org: &str, only: Option<&str>) -> MiniResult<HashMap<String, When>> {
    let mut best: HashMap<String, (i64, When)> = HashMap::new();
    for w in tx.workspaces_for_org(org)? {
        let key = room_key(org, &w.id);
        let rows = match only {
            Some(id) => tx.collab_entry(&key, "e", &format!("about-{id}"))?.into_iter().collect(),
            None => tx.collab_entries_since(&key, 0)?,
        };
        if rows.is_empty() {
            continue;
        }
        let sees = perm::can(tx, user, Perm::ViewWorkspace, &Target::Workspace(w.id.clone()))?;
        for r in rows {
            // Each person writes only their own entry; one in somebody else's name is not read.
            if r.tomb || r.ns != "e" || r.key.strip_prefix("about-") != Some(r.by_user.as_str()) || !(sees || r.by_user == user.id || shared(&r.value)) {
                continue;
            }
            let when = When::of(&r.value);
            if !when.is_empty() && best.get(&r.by_user).is_none_or(|(at, _)| r.at > *at) && belongs(tx, &w.id, &r.by_user)? {
                best.insert(r.by_user, (r.at, when));
            }
        }
    }
    Ok(best.into_iter().map(|(k, (_, v))| (k, v)).collect())
}

/// The time zone Mini itself noted beside people's status (`zone:<id>` in the room `status`, sdk/types/teamZone.ts), newest first,
/// from the workspaces `user` can see: for somebody who chose none in their profile. Taken back there, it is gone here.
fn noted_zones(tx: &mut Tx<'_>, user: &User, org: &str, only: Option<&str>) -> MiniResult<HashMap<String, String>> {
    let mut best: HashMap<String, (i64, String)> = HashMap::new();
    for w in tx.workspaces_for_org(org)? {
        let key = CollabRoomKey { room: "status".into(), ..room_key(org, &w.id) };
        let rows = match only {
            Some(id) => tx.collab_entry(&key, "e", &format!("zone:{id}"))?.into_iter().collect(),
            None => tx.collab_entries_since(&key, 0)?,
        };
        if rows.is_empty() || !perm::can(tx, user, Perm::ViewWorkspace, &Target::Workspace(w.id.clone()))? {
            continue;
        }
        for r in rows {
            let Some(zone) = r.value["zone"].as_str().filter(|z| is_zone(z)) else { continue };
            if r.tomb || r.ns != "e" || r.key.strip_prefix("zone:") != Some(r.by_user.as_str()) {
                continue;
            }
            if best.get(&r.by_user).is_none_or(|(at, _)| r.at > *at) && belongs(tx, &w.id, &r.by_user)? {
                best.insert(r.by_user.clone(), (r.at, zone.to_owned()));
            }
        }
    }
    Ok(best.into_iter().map(|(k, (_, z))| (k, z)).collect())
}

/// The workspaces where the person may write their entry: the ones they belong to. An admin can write in every other one too,
/// and is not put among its people for that.
fn writes_in(tx: &mut Tx<'_>, user: &User, org: &str) -> MiniResult<Vec<String>> {
    let mut out = Vec::new();
    for w in tx.workspaces_for_org(org)? {
        if belongs(tx, &w.id, &user.id)?
            && perm::can(tx, user, Perm::WriteCollab, &Target::Workspace(w.id.clone()))?
        {
            out.push(w.id);
        }
    }
    Ok(out)
}

/// Writes `when` into the person's entry of one workspace, beside what else they say there.
fn write_when(tx: &mut Tx<'_>, user: &User, org: &str, ws: &str, when: &When) -> MiniResult<Option<CollabDraft>> {
    let id = format!("about-{}", user.id);
    let was = tx.collab_entry(&room_key(org, ws), "e", &id)?.filter(|r| !r.tomb);
    // An entry that somebody else wrote here is not theirs to build on: their own goes in its place.
    let mut value = was.as_ref().filter(|r| r.by_user == user.id).and_then(|r| r.value.as_object().cloned()).unwrap_or_default();
    let before = Value::Object(value.clone());
    when.put_in(&mut value);
    value.insert("v".into(), json!(1));
    value.insert("name".into(), json!(user.name));
    let after = Value::Object(value);
    if was.is_none() && when.is_empty() || was.is_some() && before == after {
        return Ok(None);
    }
    let says = after.as_object().is_some_and(|o| o.keys().any(|k| k != "v" && k != "name"));
    let seq = was.map_or(0, |r| r.seq);
    let op = if says { json!({"op": "set", "id": id, "value": after, "ifSeq": seq}) } else { json!({"op": "del", "id": id, "ifSeq": seq}) };
    let path = RoomPath { org: org.into(), scope_kind: "workspace".into(), scope_id: ws.into(), app_id: APP.into(), room: ROOM.into() };
    let (answer, event) = collab::send(tx, user, &path, OpsIn { ops: vec![op], session: Some("profile".into()) })?;
    if answer["applied"].as_array().is_none_or(Vec::is_empty) {
        return Err(super::conflict("Your hours changed somewhere else a moment ago. Try again."));
    }
    Ok(event)
}

/// Somebody was added to a workspace: the hours of their profile are there from the start.
pub fn bring_hours(tx: &mut Tx<'_>, ws_id: &str, user_id: &str) -> MiniResult<()> {
    let (Some(w), Some(u)) = (tx.workspace_by_id(ws_id)?, tx.user_by_id(user_id)?) else { return Ok(()) };
    if tx.collab_entry(&room_key(&w.org_id, &w.id), "e", &format!("about-{user_id}"))?.is_some_and(|r| !r.tomb)
        || !perm::can(tx, &u, Perm::WriteCollab, &Target::Workspace(w.id.clone()))?
    {
        return Ok(());
    }
    let mut newest: Option<(i64, When)> = None;
    for other in tx.workspaces_for_org(&w.org_id)? {
        let Some(r) = tx.collab_entry(&room_key(&w.org_id, &other.id), "e", &format!("about-{user_id}"))? else { continue };
        if !r.tomb && r.by_user == u.id && shared(&r.value) && newest.as_ref().is_none_or(|(at, _)| r.at > *at) && belongs(tx, &other.id, &u.id)? {
            newest = Some((r.at, When::of(&r.value)));
        }
    }
    if let Some((_, when)) = newest {
        // Whoever has the room open reads it again when they next look: a new face is no news to an old list.
        write_when(tx, &u, &w.org_id, &w.id, &when)?;
    }
    Ok(())
}

// ---------------------------------------------------------------- what a guest reads of the room

/// Whether this room holds people's hours.
pub fn is_about_room(p: &RoomPath) -> bool {
    p.app_id == APP && p.room == ROOM && p.scope_kind == "workspace"
}

/// Leaves the hours that came from a profile out of what a guest reads of the room.
pub fn hide_from_guest(tx: &mut Tx<'_>, user: &User, org: &str, rows: &mut [CollabEntryRow]) -> MiniResult<()> {
    if sees_people(tx, user, org)? {
        return Ok(());
    }
    for r in rows.iter_mut().filter(|r| r.by_user != user.id && shared(&r.value)) {
        // `field_versions` names the fields: that somebody has hours is not told either.
        for o in [&mut r.value, &mut r.field_versions].into_iter().filter_map(Value::as_object_mut) {
            for k in ["hours", "zone", SHARED] {
                o.remove(k);
            }
        }
    }
    Ok(())
}

/// A change to the room is told to everybody in the workspace. One that carries hours from a profile says only that something
/// changed: whoever may know reads it again.
pub fn tells_too_much(p: &RoomPath, ops: &[Value]) -> bool {
    is_about_room(p) && ops.iter().any(|o| shared(&o["value"]))
}

// ---------------------------------------------------------------- one's own words

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProfileIn {
    #[serde(default)]
    pub about: String,
    #[serde(default)]
    pub help: Vec<String>,
    #[serde(default)]
    pub languages: Vec<String>,
    #[serde(default)]
    pub zone: Option<String>,
    #[serde(default)]
    pub hours: Option<Hours>,
    /// The `updatedAt` this was written from, so that two windows do not write over each other.
    #[serde(default)]
    pub from: Option<i64>,
}

/// Characters that draw nothing or turn the line around: they would let one word look like another.
fn hidden(c: char) -> bool {
    c.is_control() || matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}' | '\u{ad}')
}

fn clean_about(raw: &str) -> MiniResult<String> {
    let text: String = raw.replace("\r\n", "\n").chars().filter(|c| *c == '\n' || !hidden(*c)).collect();
    let text = text.trim().to_string();
    if text.chars().count() > ABOUT_MAX {
        return Err(MiniError::invalid(format!("About you is at most {ABOUT_MAX} characters.")));
    }
    Ok(text)
}

/// Short words, each once whatever its capitals, in the order they came.
fn clean_tags(raw: &[String], max: usize, what: &str) -> MiniResult<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    for t in raw {
        let t = t.chars().map(|c| if c.is_whitespace() { ' ' } else { c }).filter(|c| !hidden(*c)).collect::<String>();
        let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
        if t.chars().count() > TAG_MAX {
            return Err(MiniError::invalid(format!("Keep each of {what} to {TAG_MAX} characters.")));
        }
        if !t.is_empty() && !out.iter().any(|o| o.to_lowercase() == t.to_lowercase()) {
            out.push(t);
        }
    }
    if out.len() > max {
        return Err(MiniError::invalid(format!("Name at most {max} of {what}.")));
    }
    Ok(out)
}

fn profile_json(id: &str, row: Option<&ProfileRow>, when: Option<&When>, noted: Option<&String>) -> Value {
    json!({
        "userId": id,
        "about": row.map_or("", |r| r.about.as_str()),
        "help": row.map_or(&[][..], |r| &r.help),
        "languages": row.map_or(&[][..], |r| &r.languages),
        "zone": when.and_then(|w| w.zone.as_ref()),
        // Only where they chose none: what Mini noted, to tell the time by.
        "notedZone": noted.filter(|_| when.is_none_or(When::is_empty)),
        "hours": when.and_then(|w| w.hours.as_ref()).map(|h| json!({"from": h.from, "to": h.to})),
        "updatedAt": row.map_or(0, |r| r.updated_at),
    })
}

/// `GET /orgs/{o}/profile` and `GET /orgs/{o}/profiles/{u}`.
pub fn read(tx: &mut Tx<'_>, user: &User, key: &str, member: &str) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    if member != user.id && !sees_people(tx, user, &org.id)? {
        return Err(MiniError::forbidden("Guests see who is in the organisation, not their profiles."));
    }
    tx.org_member(&org.id, member)?
        .filter(|m| m.status != MemberStatus::Removed)
        .ok_or_else(|| MiniError::not_found("Member not found."))?;
    let row = tx.profile(&org.id, member)?;
    let when = whens(tx, user, &org.id, Some(member))?;
    let noted = noted_zones(tx, user, &org.id, Some(member))?;
    let mut v = profile_json(member, row.as_ref(), when.get(member), noted.get(member));
    if member == user.id {
        v["canSetHours"] = json!(!writes_in(tx, user, &org.id)?.is_empty());
    }
    Ok(json!({"profile": v}))
}

/// `PUT /orgs/{o}/profile`: the caller's own, whole. Nobody writes another person's, admins included.
pub fn put_own(tx: &mut Tx<'_>, user: &User, key: &str, input: ProfileIn) -> MiniResult<(Value, Vec<CollabDraft>)> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    tx.org_member(&org.id, &user.id)?
        .filter(|m| m.status == MemberStatus::Active)
        .ok_or_else(|| MiniError::forbidden("Only people in this organisation have a profile here."))?;
    let zone = input.zone.as_deref().map(str::trim).filter(|z| !z.is_empty()).map(str::to_owned);
    if zone.as_deref().is_some_and(|z| !is_zone(z)) {
        return Err(MiniError::invalid("Choose a time zone from the list."));
    }
    if let Some(h) = &input.hours {
        if !(0..DAY).contains(&h.from) || !(0..DAY).contains(&h.to) || h.from == h.to {
            return Err(MiniError::invalid("Choose when your hours begin and when they end."));
        }
        if zone.is_none() {
            return Err(MiniError::invalid("Choose the time zone your hours are in."));
        }
    }
    let was = tx.profile(&org.id, &user.id)?;
    let before = was.as_ref().map_or(0, |r| r.updated_at);
    if input.from.is_some_and(|from| from != before) {
        return Err(super::conflict("You changed your profile somewhere else. Open it again to see that first.").with_detail(json!({"code": "profile_changed"})));
    }
    let row = ProfileRow {
        org_id: org.id.clone(),
        user_id: user.id.clone(),
        about: clean_about(&input.about)?,
        help: clean_tags(&input.help, HELP_MAX, "the things you can help with")?,
        languages: clean_tags(&input.languages, LANGUAGES_MAX, "your languages")?,
        // Two saves in one millisecond are still two.
        updated_at: now_ms().max(before + 1),
    };
    let when = When { zone, hours: input.hours };
    let now = whens(tx, user, &org.id, Some(&user.id))?.remove(&user.id).unwrap_or_default();
    let mut events = Vec::new();
    // Hours that did not change are left alone: somebody may keep other ones in one of their workspaces.
    if when != now {
        let places = writes_in(tx, user, &org.id)?;
        if places.is_empty() {
            return Err(MiniError::invalid("Your time zone and hours are kept with your workspaces. Add them once you can write in one."));
        }
        for ws in &places {
            events.extend(write_when(tx, user, &org.id, ws, &when)?);
        }
    }
    tx.profile_put(&row)?;
    // Which parts changed, never the words: they are the person's to take back.
    let old = was.unwrap_or_default();
    let parts: Vec<&str> = [("about", old.about != row.about), ("help", old.help != row.help), ("languages", old.languages != row.languages), ("hours", when != now)]
        .into_iter().filter_map(|(k, changed)| changed.then_some(k)).collect();
    if !parts.is_empty() {
        audit(tx, Some(&org.id), Some(user), "member.profile", "user", &user.id, json!({"changed": parts}))?;
    }
    Ok((read(tx, user, &org.id, &user.id)?, events))
}

// ---------------------------------------------------------------- the list

#[derive(Debug, Default, Deserialize)]
pub struct PageQuery {
    cursor: Option<String>,
    limit: Option<usize>,
}

/// `GET /orgs/{o}/profiles`: of every active member who says something, what a list shows (all but `about`), by user id. Hours
/// are as the caller may know them. A guest gets their own.
pub fn list(tx: &mut Tx<'_>, user: &User, key: &str, q: &PageQuery) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let all = sees_people(tx, user, &org.id)?;
    let rows: HashMap<String, ProfileRow> = tx.profiles_of_org(&org.id)?.into_iter().map(|r| (r.user_id.clone(), r)).collect();
    let when = whens(tx, user, &org.id, (!all).then_some(user.id.as_str()))?;
    let noted = noted_zones(tx, user, &org.id, (!all).then_some(user.id.as_str()))?;
    let after = q.cursor.as_deref().unwrap_or("");
    let limit = q.limit.unwrap_or(PAGE_MAX).clamp(1, PAGE_MAX);
    let mut ids: Vec<(String, String)> = tx.org_members(&org.id)?.into_iter()
        .filter(|(m, u)| m.status == MemberStatus::Active && (all || u.id == user.id) && u.id.as_str() > after)
        .map(|(_, u)| (u.id, u.name))
        .filter(|(id, _)| when.contains_key(id) || noted.contains_key(id) || rows.get(id).is_some_and(|r| !r.about.is_empty() || !r.help.is_empty() || !r.languages.is_empty()))
        .collect();
    ids.sort();
    let next = (ids.len() > limit).then(|| ids[limit - 1].0.clone());
    ids.truncate(limit);
    let profiles: Vec<Value> = ids.iter().map(|(id, name)| {
        let mut v = profile_json(id, rows.get(id), when.get(id), noted.get(id));
        if let Some(o) = v.as_object_mut() { o.remove("about"); o.insert("name".into(), json!(name)); }
        v
    }).collect();
    Ok(json!({"profiles": profiles, "nextCursor": next}))
}

// ---------------------------------------------------------------- finding people

/// What was typed, as words. Made once for a search, and only for somebody who may read profiles.
pub struct Finder {
    words: Vec<String>,
    rows: HashMap<String, ProfileRow>,
}

/// Why a person was found, when their name, title and address do not say it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Found {
    kind: &'static str,
    text: String,
}

impl Found {
    pub fn to_json(&self) -> Value {
        json!({"kind": self.kind, "text": self.text})
    }
}

impl Finder {
    pub fn new(tx: &mut Tx<'_>, org: &str, q: &str) -> MiniResult<Self> {
        let words = q.split(|c: char| c.is_whitespace() || c == ',').filter(|w| !w.is_empty()).map(str::to_lowercase).collect();
        Ok(Self { words, rows: tx.profiles_of_org(org)?.into_iter().map(|r| (r.user_id.clone(), r)).collect() })
    }

    /// Whether each word is in somebody's name, address, title, or what they can help with or speak. The inner value names the
    /// part of the profile that brought them up, where the rest alone would not have.
    pub fn find(&self, m: &OrgMember, u: &User) -> Option<Option<Found>> {
        let known = [Some(u.name.as_str()), Some(u.email.as_str()), m.title.as_deref()].into_iter().flatten().collect::<Vec<_>>().join("\n").to_lowercase();
        let rest: Vec<&String> = self.words.iter().filter(|w| !known.contains(w.as_str())).collect();
        if rest.is_empty() {
            return Some(None);
        }
        let row = self.rows.get(&u.id)?;
        let tags: Vec<(&'static str, &String, String)> = row.help.iter().map(|t| ("help", t)).chain(row.languages.iter().map(|t| ("language", t)))
            .map(|(k, t)| (k, t, t.to_lowercase())).collect();
        if !rest.iter().all(|w| tags.iter().any(|(_, _, t)| t.contains(w.as_str()))) {
            return None;
        }
        // The one that holds the most of what was typed.
        let hits = |t: &str| rest.iter().filter(|w| t.contains(w.as_str())).count();
        let best = tags.iter().rev().max_by_key(|(_, _, t)| hits(t))?;
        Some(Some(Found { kind: best.0, text: best.1.clone() }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_zone_is_a_name_and_never_an_offset() {
        for z in ["Asia/Kolkata", "America/Argentina/Buenos_Aires", "UTC", "Etc/GMT+5"] {
            assert!(is_zone(z), "{z}");
        }
        for z in ["", "+05:30", "/", "Asia/", "Asia/Kol kata", "<b>"] {
            assert!(!is_zone(z), "{z}");
        }
    }

    #[test]
    fn tags_are_short_and_each_is_there_once() {
        let t = |v: &[&str]| clean_tags(&v.iter().map(|s| s.to_string()).collect::<Vec<_>>(), 3, "them");
        assert_eq!(t(&["  Price   lists ", "price lists", "", "Budgets\u{202e}"]).unwrap(), ["Price lists", "Budgets"]);
        assert!(t(&["a", "b", "c", "d"]).is_err());
        assert!(t(&[&"x".repeat(TAG_MAX + 1)]).is_err());
    }

    #[test]
    fn hours_keep_what_else_the_entry_says() {
        let mut v = json!({"v": 1, "name": "Ana", "does": "Invoices", "zone": "UTC"}).as_object().cloned().unwrap();
        When { zone: Some("Asia/Kolkata".into()), hours: Some(Hours { from: 540, to: 1080 }) }.put_in(&mut v);
        assert_eq!(Value::Object(v.clone()), json!({"v": 1, "name": "Ana", "does": "Invoices", "hours": {"from": 540, "to": 1080, "zone": "Asia/Kolkata"}, "hoursFrom": "profile"}));
        assert_eq!(When::of(&Value::Object(v.clone())).hours, Some(Hours { from: 540, to: 1080 }));
        When::default().put_in(&mut v);
        assert_eq!(Value::Object(v), json!({"v": 1, "name": "Ana", "does": "Invoices"}));
    }
}
