//! Thanks: one person thanks one or more others in a few words (docs/PORTAL_API.md, "Thanks").
//!
//! Its writer chooses who sees it: the organisation, one workspace, or the people of the conversation it came from. **That is
//! asked again at every read** ([`sees`]), for everybody the same, its writer and the people it thanks included: somebody who can
//! no longer open that place no longer sees what was said there. A guest sees what a place they are in was given, and one for the
//! organisation only when it thanks them.
//!
//! Nothing here counts or compares: no answer says how many thanks anybody has.

use super::messages;
use super::{audit, find_org};
use crate::events::Audience;
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::sqlite::thanks::{ThankedRow, ThanksRow};
use crate::store::Tx;
use mini_contract::{new_id, now_ms, ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;

pub const WORDS_MAX: usize = 400;
pub const PEOPLE_MAX: usize = 20;
/// The pictures one can have. The app draws them; the portal only keeps which.
pub const LOOKS: [&str; 6] = ["thanks", "help", "work", "idea", "care", "team"];
/// The most one person gives in a day: enough for anybody who means it.
const PER_DAY: i64 = 50;
const DAY_MS: i64 = 86_400_000;
const PAGE: usize = 20;
const PAGE_MAX: usize = 50;
/// How many rows one read looks through for those the reader may see.
const LOOK_THROUGH: usize = 2_000;

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", content = "id", rename_all = "lowercase")]
pub enum SeenBy {
    Org,
    Workspace(String),
    Conversation(String),
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThanksIn {
    /// User ids.
    pub to: Vec<String>,
    pub words: String,
    #[serde(default)]
    pub look: Option<String>,
    pub seen_by: SeenBy,
    /// The message it is about, which its writer can read.
    #[serde(default)]
    pub message: Option<String>,
    #[serde(default)]
    pub client_id: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
pub struct ThanksQ {
    /// Only those that thank this person, as on their profile.
    pub user: Option<String>,
    /// Only those given to this workspace.
    pub workspace: Option<String>,
    /// The id of the last one had.
    pub before: Option<String>,
    pub limit: Option<usize>,
}

#[derive(Debug, Deserialize)]
pub struct OnProfile {
    pub on: bool,
}

/// What is told when one came, went or changed on a profile: to whoever sees it, and to the people in it.
pub struct ThanksNews {
    pub org: String,
    pub audience: Audience,
    pub people: Vec<String>,
}

fn news(t: &ThanksRow, people: &[ThankedRow]) -> ThanksNews {
    let audience = match t.seen_by.as_str() {
        "workspace" => Audience::Workspace(t.place_id.clone()),
        "conversation" => Audience::Conversation(t.place_id.clone()),
        _ => Audience::Org,
    };
    ThanksNews { org: t.org_id.clone(), audience, people: people.iter().map(|p| p.user_id.clone()).collect() }
}

fn not_found() -> MiniError {
    MiniError::not_found("This thanks is not there any more.")
}

/// Whether somebody who is in the organisation as `guest` or not may open the place one was given to. Asked once a place.
struct Eyes {
    guest: bool,
    places: HashMap<(String, String), bool>,
}

impl Eyes {
    fn of(tx: &mut Tx<'_>, user: &User, org: &str) -> MiniResult<Self> {
        let guest = !user.is_operator && tx.org_member(org, &user.id)?.is_none_or(|m| m.role == OrgRole::Guest);
        Ok(Self { guest, places: HashMap::new() })
    }
    fn see(&mut self, tx: &mut Tx<'_>, user: &User, t: &ThanksRow, people: &[ThankedRow]) -> MiniResult<bool> {
        if t.seen_by == "org" {
            return Ok(!self.guest || people.iter().any(|p| p.user_id == user.id));
        }
        let key = (t.seen_by.clone(), t.place_id.clone());
        if let Some(yes) = self.places.get(&key) {
            return Ok(*yes);
        }
        let yes = if t.seen_by == "workspace" {
            tx.workspace_by_id(&t.place_id)?.is_some() && perm::can(tx, user, Perm::ViewWorkspace, &Target::Workspace(t.place_id.clone()))?
        } else {
            messages::can_read(tx, user, &t.place_id)?
        };
        self.places.insert(key, yes);
        Ok(yes)
    }
}

/// Who may take one away: its writer, and an owner or admin of the organisation, for words that should not stand there.
fn may_remove(tx: &mut Tx<'_>, user: &User, t: &ThanksRow) -> MiniResult<bool> {
    Ok(t.from_user == user.id || tx.org_member(&t.org_id, &user.id)?.is_some_and(|m| matches!(m.role, OrgRole::Owner | OrgRole::Admin)))
}

fn place_name(tx: &mut Tx<'_>, t: &ThanksRow) -> MiniResult<Option<String>> {
    Ok(match t.seen_by.as_str() {
        "workspace" => tx.workspace_by_id(&t.place_id)?.map(|w| w.name),
        "conversation" => tx.conversation_by_id(&t.place_id)?.and_then(|c| c.title),
        _ => None,
    })
}

/// One as `user` sees it, who may.
fn thanks_json(tx: &mut Tx<'_>, user: &User, t: &ThanksRow, people: &[ThankedRow]) -> MiniResult<Value> {
    let from = tx.user_by_id(&t.from_user)?.map(|u| u.name).unwrap_or_default();
    let to: Vec<Value> = people.iter().map(|p| json!({"id": p.user_id, "name": p.name})).collect();
    let mut seen_by = json!({"kind": t.seen_by});
    if t.seen_by != "org" {
        seen_by["id"] = json!(t.place_id);
        seen_by["name"] = json!(place_name(tx, t)?);
    }
    let mut v = json!({"id": t.id, "from": {"id": t.from_user, "name": from}, "to": to, "words": t.words, "look": t.look, "seenBy": seen_by, "at": t.at, "canRemove": may_remove(tx, user, t)?});
    // Which message it is about is said only to somebody who can read that message.
    if let Some(m) = t.message_id.as_deref().map(|m| tx.message_by_id(m)).transpose()?.flatten() {
        if m.removed_at.is_none() && messages::can_read_seq(tx, user, &m.conversation_id, Some(m.seq))? {
            v["about"] = json!({"conversation": m.conversation_id, "message": m.id});
        }
    }
    if let Some(p) = people.iter().find(|p| p.user_id == user.id) {
        v["onProfile"] = json!(p.hidden_at.is_none());
    }
    Ok(v)
}

/// `GET /orgs/{org}/thanks`: those the caller may see, the newest first.
pub fn list(tx: &mut Tx<'_>, user: &User, org_key: &str, q: &ThanksQ) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let limit = q.limit.unwrap_or(PAGE).clamp(1, PAGE_MAX);
    let mut from = match &q.before {
        Some(id) => Some(tx.thanks_by_id(id)?.filter(|t| t.org_id == org.id).map(|t| (t.at, t.id)).ok_or_else(not_found)?),
        None => None,
    };
    let mut eyes = Eyes::of(tx, user, &org.id)?;
    let (mut out, mut looked, mut more) = (Vec::new(), 0, false);
    'pages: loop {
        let rows = tx.thanks_page(&org.id, from.as_ref().map(|(at, id)| (*at, id.as_str())), q.user.as_deref(), 100)?;
        let last = rows.len() < 100;
        for t in rows {
            from = Some((t.at, t.id.clone()));
            if q.workspace.as_ref().is_some_and(|w| t.seen_by != "workspace" || t.place_id != *w) {
                continue;
            }
            let people = tx.thanks_people(&t.id)?;
            if !eyes.see(tx, user, &t, &people)? {
                continue;
            }
            // Off their profile for everybody but themselves, who can put it back.
            if q.user.as_deref().is_some_and(|u| u != user.id && people.iter().any(|p| p.user_id == u && p.hidden_at.is_some())) {
                continue;
            }
            if out.len() == limit {
                more = true;
                break 'pages;
            }
            out.push(thanks_json(tx, user, &t, &people)?);
        }
        looked += 100;
        if last || looked >= LOOK_THROUGH {
            break;
        }
    }
    Ok(json!({"thanks": out, "more": more, "canGive": !eyes.guest}))
}

/// `POST /orgs/{org}/thanks`. The same `clientId` again answers with the one that is there.
pub fn give(tx: &mut Tx<'_>, user: &User, org_key: &str, input: ThanksIn) -> MiniResult<(Value, Option<ThanksNews>)> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    if !tx.org_member(&org.id, &user.id)?.is_some_and(|m| m.role != OrgRole::Guest) {
        return Err(MiniError::forbidden("Guests read thanks here but do not give them."));
    }
    let words = input.words.trim().replace("\r\n", "\n");
    if words.is_empty() {
        return Err(MiniError::invalid("Say what you thank them for."));
    }
    if words.chars().count() > WORDS_MAX || words.contains('\0') {
        return Err(MiniError::invalid(format!("Keep it to {WORDS_MAX} characters.")));
    }
    let look = input.look.unwrap_or_else(|| LOOKS[0].into());
    if !LOOKS.contains(&look.as_str()) {
        return Err(MiniError::invalid("That picture is not one of those a thanks can have."));
    }
    if input.client_id.as_deref().is_some_and(|c| c.is_empty() || c.len() > 128 || c.chars().any(char::is_control)) {
        return Err(MiniError::invalid("clientId is 1 to 128 bytes of text."));
    }
    if let Some(key) = &input.client_id {
        if let Some(was) = tx.thanks_by_client_id(&user.id, key)? {
            let people = tx.thanks_people(&was.id)?;
            return Ok((json!({"thanks": thanks_json(tx, user, &was, &people)?}), None));
        }
    }
    let mut to: Vec<String> = Vec::new();
    for id in input.to {
        if !to.contains(&id) {
            to.push(id);
        }
    }
    if to.is_empty() {
        return Err(MiniError::invalid("Choose who you thank."));
    }
    if to.len() > PEOPLE_MAX {
        return Err(MiniError::invalid(format!("Thank at most {PEOPLE_MAX} people at once.")));
    }
    if to.contains(&user.id) {
        return Err(MiniError::invalid("Choose somebody other than yourself."));
    }
    let (kind, place) = match input.seen_by {
        SeenBy::Org => ("org", org.id.clone()),
        SeenBy::Workspace(id) => ("workspace", id),
        SeenBy::Conversation(id) => ("conversation", id),
    };
    let message_id = match input.message {
        Some(id) => {
            let m = tx.message_by_id(&id)?.filter(|m| m.removed_at.is_none());
            let read = match &m {
                Some(m) => messages::can_read_seq(tx, user, &m.conversation_id, Some(m.seq))? && tx.conversation_by_id(&m.conversation_id)?.is_some_and(|c| c.org_id == org.id),
                None => false,
            };
            if !read {
                return Err(MiniError::not_found("That message is not there any more."));
            }
            Some(id)
        }
        None => None,
    };
    let row = ThanksRow { id: new_id("thx"), org_id: org.id.clone(), from_user: user.id.clone(), words, look, seen_by: kind.into(), place_id: place, message_id, client_id: input.client_id, at: now_ms() };
    let here = match kind {
        "workspace" => tx.workspace_by_id(&row.place_id)?.is_some_and(|w| w.org_id == org.id),
        "conversation" => tx.conversation_by_id(&row.place_id)?.is_some_and(|c| c.org_id == org.id),
        _ => true,
    };
    if !here || !Eyes::of(tx, user, &org.id)?.see(tx, user, &row, &[])? {
        return Err(MiniError::not_found("The place you chose is not there, or you cannot open it."));
    }
    // Everybody thanked is somebody here who will see it: a thanks nobody can show them is no thanks.
    let mut people = Vec::new();
    for id in &to {
        let member = tx.org_member(&org.id, id)?.is_some_and(|m| m.status != MemberStatus::Removed);
        let Some(who) = tx.user_by_id(id)?.filter(|_| member) else {
            return Err(MiniError::not_found("Somebody you chose is not in this organisation any more."));
        };
        people.push(ThankedRow { user_id: who.id.clone(), name: who.name.clone(), hidden_at: None, read_at: None });
        if !Eyes::of(tx, &who, &org.id)?.see(tx, &who, &row, &people)? {
            let place = if kind == "workspace" { "workspace" } else { "conversation" };
            return Err(MiniError::invalid(format!("{} is not in that {place}, so they would not see it. Choose who sees it again.", who.name)).with_detail(json!({"code": "not_seen", "user": who.id})));
        }
    }
    if tx.thanks_since(&user.id, row.at - DAY_MS)? >= PER_DAY {
        return Err(MiniError::new(ErrorCode::RateLimited, "That is a lot of thanks for one day. Go on tomorrow."));
    }
    tx.thanks_insert(&row, &to)?;
    let told = news(&row, &people);
    Ok((json!({"thanks": thanks_json(tx, user, &row, &people)?}), Some(told)))
}

/// `DELETE /orgs/{org}/thanks/{id}`: gone for everybody. Its writer may also where they can no longer read it.
pub fn remove(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str) -> MiniResult<(Value, Option<ThanksNews>)> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let t = tx.thanks_by_id(id)?.filter(|t| t.org_id == org.id).ok_or_else(not_found)?;
    let people = tx.thanks_people(&t.id)?;
    if t.from_user != user.id && !Eyes::of(tx, user, &org.id)?.see(tx, user, &t, &people)? {
        return Err(not_found());
    }
    if !may_remove(tx, user, &t)? {
        return Err(MiniError::forbidden("Only whoever wrote it can take it back."));
    }
    if t.from_user != user.id {
        audit(tx, Some(&org.id), Some(user), "thanks.remove", "thanks", &t.id, json!({"from": t.from_user}))?;
    }
    tx.thanks_delete(&t.id)?;
    Ok((json!({"ok": true}), Some(news(&t, &people))))
}

/// `POST /orgs/{org}/thanks/{id}/profile {on}`: a person it thanks takes it off their own profile, or puts it back.
pub fn on_profile(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, input: &OnProfile) -> MiniResult<(Value, Option<ThanksNews>)> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let t = tx.thanks_by_id(id)?.filter(|t| t.org_id == org.id).ok_or_else(not_found)?;
    let people = tx.thanks_people(&t.id)?;
    if !people.iter().any(|p| p.user_id == user.id) || !Eyes::of(tx, user, &org.id)?.see(tx, user, &t, &people)? {
        return Err(not_found());
    }
    tx.thanks_hide(&t.id, &user.id, (!input.on).then(now_ms))?;
    let people = tx.thanks_people(&t.id)?;
    Ok((json!({"thanks": thanks_json(tx, user, &t, &people)?}), Some(news(&t, &people))))
}

/// What thanks the caller, of the last month, as rows of their inbox (`tasks::discussion::inbox`).
pub fn inbox_rows(tx: &mut Tx<'_>, user: &User, org: &Org) -> MiniResult<Vec<Value>> {
    let (mut out, since) = (Vec::new(), now_ms() - 30 * DAY_MS);
    let mut eyes = Eyes::of(tx, user, &org.id)?;
    for t in tx.thanks_page(&org.id, None, Some(&user.id), 50)? {
        let people = tx.thanks_people(&t.id)?;
        if t.at < since || !eyes.see(tx, user, &t, &people)? {
            continue;
        }
        let title = if t.seen_by == "org" { Some(org.name.clone()) } else { place_name(tx, &t)? };
        let sender = tx.user_by_id(&t.from_user)?.map(|u| u.name).unwrap_or_default();
        let read = people.iter().find(|p| p.user_id == user.id).and_then(|p| p.read_at);
        let workspace = (t.seen_by == "workspace").then(|| t.place_id.clone());
        out.push(json!({
            "id": t.id, "kind": "message", "why": "thanks", "conversationId": t.id, "messageId": t.id, "body": t.words,
            "title": title, "sender": sender, "workspaceId": workspace, "projectId": null, "createdAt": t.at, "readAt": read,
        }));
    }
    Ok(out)
}

pub fn mark_read(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<()> {
    if id.starts_with("thx_") {
        tx.thanks_read(id, &user.id, now_ms())?;
    }
    Ok(())
}
