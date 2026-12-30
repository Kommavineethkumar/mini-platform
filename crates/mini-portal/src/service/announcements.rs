//! Announcements: what an admin tells the whole organisation, or a workspace admin tells their workspace
//! (docs/PORTAL_API.md § Announcements).
//!
//! Who may post: org owners and admins for the organisation, those who manage a workspace for that workspace. They also see
//! what is planned and what was taken down there. Everybody else reads what is up and meant for them. Guests are left out
//! unless the author lets them in, and then nobody has to guess: the answer says so.
//!
//! What is kept about readers: that they saw it (only ever told as a number) and that they confirmed it (told by name to
//! those who may post there, because that is what the confirmation is for; the app says so beside the button).
//!
//! Live events say only that something changed (`announcement.changed`): no title, id or author, since a guest who may not
//! read one shares the organisation's stream. The audit row carries ids and never the words.

use super::*;
use crate::store::announcement::{Announcement, AnnouncementRead, AnnouncementState};
use std::collections::HashMap;

pub const TITLE_MAX: usize = 120;
pub const BODY_MAX: usize = 10_000;
const DAY: i64 = 24 * 3600 * 1000;
/// Nobody plans or pins further ahead than this; a slip of the year is caught here.
const AHEAD_MAX: i64 = 366 * DAY;
/// How long an announcement counts as new to somebody who has not opened it.
const NEW_FOR: i64 = 14 * DAY;
/// How long one stays in the inbox of somebody who read it.
const INBOX_FOR: i64 = 30 * DAY;
/// Reminding again sooner than this would be nagging.
pub const REMIND_AGAIN: i64 = 3600 * 1000;
pub const PAGE: usize = 30;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AnnouncementIn {
    pub title: String,
    #[serde(default)]
    pub body: String,
    /// Absent: the whole organisation.
    #[serde(default)]
    pub workspace_id: Option<String>,
    #[serde(default)]
    pub guests: bool,
    #[serde(default)]
    pub ask_confirm: bool,
    #[serde(default)]
    pub confirm_by: Option<String>,
    #[serde(default)]
    pub pinned_until: Option<i64>,
    /// Absent or already past: now.
    #[serde(default)]
    pub publish_at: Option<i64>,
    /// Names this one try, so that a retry after a lost answer does not post it twice.
    #[serde(default)]
    pub client_key: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AnnouncementPatch {
    /// The revision the change was made on.
    pub revision: i64,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub guests: Option<bool>,
    #[serde(default)]
    pub ask_confirm: Option<bool>,
    #[serde(default, deserialize_with = "double_option")]
    pub confirm_by: Option<Option<String>>,
    #[serde(default, deserialize_with = "double_option")]
    pub pinned_until: Option<Option<i64>>,
    #[serde(default)]
    pub publish_at: Option<i64>,
    /// Post a planned one now.
    #[serde(default)]
    pub publish_now: bool,
    /// Everybody who confirmed is asked once more, because what they confirmed has changed.
    #[serde(default)]
    pub ask_again: bool,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListQuery {
    /// `live` (the default), `planned` or `down`.
    #[serde(default)]
    pub state: Option<String>,
    #[serde(default)]
    pub q: Option<String>,
    /// `next` of the page before.
    #[serde(default)]
    pub before: Option<String>,
    #[serde(default)]
    pub limit: Option<usize>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudienceQuery {
    #[serde(default)]
    pub workspace: Option<String>,
    #[serde(default)]
    pub guests: Option<String>,
}

/// What the caller is to one place announcements go to.
#[derive(Clone, Copy)]
struct Place {
    /// May open the place at all.
    sees: bool,
    /// May post there, and see what is planned and taken down.
    manages: bool,
    /// Is one of the people an announcement there is for.
    among: bool,
}

/// The caller in one organisation. Every permission goes through [`perm::can`], asked once for each place.
struct Eyes<'a> {
    user: &'a User,
    org: Org,
    guest: bool,
    joined_at: Option<i64>,
    places: HashMap<Option<String>, Place>,
    names: HashMap<String, String>,
    workspaces: HashMap<String, String>,
}

impl<'a> Eyes<'a> {
    fn open(tx: &mut Tx<'_>, user: &'a User, key: &str) -> MiniResult<Self> {
        let org = find_org(tx, key)?;
        perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
        let member = tx.org_member(&org.id, &user.id)?.filter(|m| m.status == MemberStatus::Active);
        let workspaces = tx.workspaces_for_org(&org.id)?.into_iter().map(|w| (w.id, w.name)).collect();
        Ok(Self {
            user,
            guest: member.as_ref().is_some_and(|m| m.role == OrgRole::Guest),
            joined_at: member.map(|m| m.joined_at),
            org,
            places: HashMap::new(),
            names: HashMap::new(),
            workspaces,
        })
    }

    fn place(&mut self, tx: &mut Tx<'_>, workspace: Option<&str>) -> MiniResult<Place> {
        let key = workspace.map(String::from);
        if let Some(p) = self.places.get(&key) {
            return Ok(*p);
        }
        let member = self.joined_at.is_some();
        let p = match workspace {
            None => Place {
                sees: true,
                manages: perm::can(tx, self.user, Perm::ManageOrg, &Target::Org(self.org.id.clone()))?,
                among: member,
            },
            // Of another organisation, or gone.
            Some(w) if !self.workspaces.contains_key(w) => Place { sees: false, manages: false, among: false },
            Some(w) => {
                let at = Target::Workspace(w.to_string());
                Place {
                    sees: perm::can(tx, self.user, Perm::ViewWorkspace, &at)?,
                    manages: perm::can(tx, self.user, Perm::ManageWorkspace, &at)?,
                    among: member && tx.scope_member_role(MemberScope::Workspace, w, &self.user.id)?.is_some(),
                }
            }
        };
        self.places.insert(key, p);
        Ok(p)
    }

    fn reads(&self, p: Place, a: &Announcement) -> bool {
        p.manages || (p.sees && (a.guests || !self.guest) && a.published_at.is_some() && a.taken_down_at.is_none())
    }

    /// One of the people it was written for. An org admin can open a workspace's announcement without being one of them.
    fn is_for(&self, p: Place, a: &Announcement) -> bool {
        p.among && (a.guests || !self.guest)
    }

    fn name(&mut self, tx: &mut Tx<'_>, id: &str) -> MiniResult<String> {
        if let Some(n) = self.names.get(id) {
            return Ok(n.clone());
        }
        let name = tx.user_by_id(id)?.map(|u| u.name).unwrap_or_else(|| "Former member".into());
        self.names.insert(id.to_string(), name.clone());
        Ok(name)
    }

    /// The announcement, when the caller may read it; otherwise it is not there.
    fn find(&mut self, tx: &mut Tx<'_>, id: &str) -> MiniResult<(Announcement, Place)> {
        if let Some(a) = tx.announcement_by_id(id)?.filter(|a| a.org_id == self.org.id) {
            let p = self.place(tx, a.workspace_id.as_deref())?;
            if self.reads(p, &a) {
                return Ok((a, p));
            }
        }
        Err(MiniError::not_found("This announcement is not there any more."))
    }

    fn managed(&mut self, tx: &mut Tx<'_>, id: &str) -> MiniResult<Announcement> {
        let (a, p) = self.find(tx, id)?;
        if !p.manages {
            return Err(MiniError::forbidden("Only the people who may post there can change an announcement."));
        }
        Ok(a)
    }

    fn json(&mut self, tx: &mut Tx<'_>, a: &Announcement) -> MiniResult<Value> {
        let p = self.place(tx, a.workspace_id.as_deref())?;
        let read = tx.announcement_read_of(&a.id, &self.user.id)?;
        let mine = a.author_id == self.user.id;
        let for_me = self.is_for(p, a);
        let mut v = json!({
            "id": a.id, "title": a.title, "body": a.body,
            "workspaceId": a.workspace_id, "workspaceName": a.workspace_id.as_ref().and_then(|w| self.workspaces.get(w)),
            "author": {"id": a.author_id, "name": self.name(tx, &a.author_id)?},
            "state": state_of(a), "guests": a.guests,
            "askConfirm": a.ask_confirm, "confirmBy": a.confirm_by, "pinnedUntil": a.pinned_until,
            "publishAt": a.publish_at, "publishedAt": a.published_at, "createdAt": a.created_at,
            "editedAt": a.edited_at, "remindedAt": a.reminded_at, "revision": a.revision,
            "forMe": for_me, "mine": mine, "seenAt": read.seen_at,
            "confirmedAt": if confirmed(a, &read) { read.confirmed_at } else { None },
            "toConfirm": for_me && !mine && to_confirm(a, &read),
            // They confirmed before it was changed, and are asked once more.
            "askedAgain": for_me && !mine && to_confirm(a, &read) && read.confirmed_round > 0,
            "canManage": p.manages,
        });
        if let Some(by) = &a.edited_by {
            v["editedBy"] = json!(self.name(tx, by)?);
        }
        if p.manages {
            let (audience, seen, confirmed) = tx.announcement_counts(a)?;
            v["counts"] = json!({"audience": audience, "seen": seen, "confirmed": confirmed});
            if let Some(by) = &a.taken_down_by {
                v["takenDownAt"] = json!(a.taken_down_at);
                v["takenDownBy"] = json!(self.name(tx, by)?);
            }
        }
        Ok(v)
    }

    /// Where the caller may post: the organisation, and the workspaces they manage, by name.
    fn may_post(&mut self, tx: &mut Tx<'_>) -> MiniResult<Value> {
        let org = self.place(tx, None)?.manages;
        let mut all: Vec<(String, String)> = self.workspaces.iter().map(|(id, name)| (id.clone(), name.clone())).collect();
        all.sort_by(|a, b| a.1.to_lowercase().cmp(&b.1.to_lowercase()).then_with(|| a.0.cmp(&b.0)));
        let mut workspaces = Vec::new();
        for (id, name) in all {
            if self.place(tx, Some(&id))?.manages {
                workspaces.push(json!({"id": id, "name": name}));
            }
        }
        Ok(json!({"org": org, "workspaces": workspaces}))
    }
}

fn state_of(a: &Announcement) -> &'static str {
    match a {
        Announcement { taken_down_at: Some(_), .. } => "down",
        Announcement { published_at: Some(_), .. } => "live",
        Announcement { publish_at: Some(_), .. } => "planned",
        // Its time came when its author could no longer post there.
        _ => "held",
    }
}

fn confirmed(a: &Announcement, r: &AnnouncementRead) -> bool {
    r.confirmed_round >= a.confirm_round
}

fn to_confirm(a: &Announcement, r: &AnnouncementRead) -> bool {
    a.ask_confirm && a.published_at.is_some() && a.taken_down_at.is_none() && !confirmed(a, r)
}

fn clean_title(raw: &str) -> MiniResult<String> {
    let t = raw.trim();
    if t.is_empty() || t.chars().count() > TITLE_MAX || t.chars().any(char::is_control) {
        return Err(MiniError::invalid(format!("Give it a title of 1 to {TITLE_MAX} characters.")).with_detail(json!({"field": "title"})));
    }
    Ok(t.to_string())
}

fn clean_body(raw: &str) -> MiniResult<String> {
    let b = raw.trim();
    if b.chars().count() > BODY_MAX || b.chars().any(|c| c.is_control() && !"\n\r\t".contains(c)) {
        return Err(MiniError::invalid(format!("The text can have up to {BODY_MAX} characters.")).with_detail(json!({"field": "body"})));
    }
    Ok(b.to_string())
}

fn clean_day(raw: Option<&str>) -> MiniResult<Option<String>> {
    match raw {
        None => Ok(None),
        Some(d) => crate::tasks::clean_due(d).map_err(|_| MiniError::invalid("The day to confirm by looks like 2026-11-30.").with_detail(json!({"field": "confirmBy"}))),
    }
}

fn clean_pin(until: Option<i64>, from: i64) -> MiniResult<Option<i64>> {
    match until {
        Some(at) if at <= from => Err(MiniError::invalid("Pin it until a time after it is posted.").with_detail(json!({"field": "pinnedUntil"}))),
        Some(at) if at - from > AHEAD_MAX => Err(MiniError::invalid("Pin it for a year at most.").with_detail(json!({"field": "pinnedUntil"}))),
        other => Ok(other),
    }
}

/// When a planned one goes out; `None` when that is now.
fn clean_time(at: Option<i64>, now: i64) -> MiniResult<Option<i64>> {
    match at {
        Some(at) if at.saturating_sub(now) > AHEAD_MAX => Err(MiniError::invalid("Plan it for a day within a year.").with_detail(json!({"field": "publishAt"}))),
        Some(at) if at > now => Ok(Some(at)),
        _ => Ok(None),
    }
}

/// The audit row, which the event hub turns into `announcement.changed` when readers have something new to read (`live`).
fn note(tx: &mut Tx<'_>, by: Option<&User>, action: &str, a: &Announcement, live: bool) -> MiniResult<()> {
    let mut detail = json!({"askConfirm": a.ask_confirm, "guests": a.guests, "live": live});
    if let Some(w) = &a.workspace_id {
        detail["workspaceId"] = json!(w);
    }
    audit(tx, Some(&a.org_id), by, action, "announcement", &a.id, detail)
}

fn changed_meanwhile() -> MiniError {
    conflict("Someone else changed this announcement in the meantime.").with_detail(json!({"code": "announcement_changed"}))
}

/// `GET /orgs/{org}/announcements`.
pub fn list(tx: &mut Tx<'_>, user: &User, org: &str, q: &ListQuery) -> MiniResult<Value> {
    let mut eyes = Eyes::open(tx, user, org)?;
    let state = match q.state.as_deref().unwrap_or("live") {
        "live" => AnnouncementState::Live,
        "planned" => AnnouncementState::Planned,
        "down" => AnnouncementState::Down,
        _ => return Err(MiniError::invalid("state must be 'live', 'planned' or 'down'.")),
    };
    let limit = q.limit.unwrap_or(PAGE).clamp(1, 100);
    let words: String = q.q.as_deref().unwrap_or("").trim().chars().take(100).collect();
    let mut before: Option<(i64, String)> = match q.before.as_deref().filter(|b| !b.is_empty()) {
        None => None,
        Some(b) => Some(b.split_once('.').and_then(|(at, id)| Some((at.parse().ok()?, id.to_string()))).ok_or_else(|| MiniError::invalid("before is not from this list."))?),
    };
    let (mut out, mut next) = (Vec::new(), None);
    // What the caller may not read is left out, so a page is filled from as many reads as it takes.
    'pages: loop {
        let rows = tx.announcements(&eyes.org.id, state, &words, before.as_ref().map(|(at, id)| (*at, id.as_str())), 100)?;
        let last = rows.len() < 100;
        for a in rows {
            let at = match state {
                AnnouncementState::Live => a.published_at,
                AnnouncementState::Planned => a.publish_at,
                AnnouncementState::Down => a.taken_down_at,
            }
            .unwrap_or(0);
            let p = eyes.place(tx, a.workspace_id.as_deref())?;
            if eyes.reads(p, &a) {
                if out.len() == limit {
                    next = before.map(|(at, id)| format!("{at}.{id}"));
                    break 'pages;
                }
                out.push(eyes.json(tx, &a)?);
            }
            before = Some((at, a.id));
        }
        if last {
            break;
        }
    }
    let may_post = eyes.may_post(tx)?;
    Ok(json!({"announcements": out, "next": next, "mayPost": may_post}))
}

/// `GET /orgs/{org}/announcements/home`: what Home shows the caller now, what they are asked to confirm first, then what is
/// pinned, then what is new to them; and how many wait for their confirmation.
pub fn home(tx: &mut Tx<'_>, user: &User, org: &str, now: i64) -> MiniResult<Value> {
    let mut eyes = Eyes::open(tx, user, org)?;
    let since = eyes.joined_at.unwrap_or(now).max(now - NEW_FOR);
    let (mut out, mut waiting) = (Vec::new(), 0);
    for a in tx.announcements_current(&eyes.org.id.clone(), now, since)? {
        let p = eyes.place(tx, a.workspace_id.as_deref())?;
        if !eyes.reads(p, &a) || !eyes.is_for(p, &a) {
            continue;
        }
        let read = tx.announcement_read_of(&a.id, &user.id)?;
        let mine = a.author_id == user.id;
        let asks = !mine && to_confirm(&a, &read);
        let pinned = a.pinned_until.is_some_and(|t| t > now);
        let fresh = !mine && read.seen_at.is_none() && a.published_at.is_some_and(|t| t >= since);
        waiting += i64::from(asks);
        if asks || pinned || fresh {
            out.push((if asks { 0 } else if pinned { 1 } else { 2 }, eyes.json(tx, &a)?));
        }
    }
    // The newest first within each, as they were read.
    out.sort_by_key(|(rank, _)| *rank);
    let may_post = eyes.may_post(tx)?;
    Ok(json!({"announcements": out.into_iter().map(|(_, v)| v).collect::<Vec<_>>(), "waiting": waiting, "mayPost": may_post}))
}

/// `GET /orgs/{org}/announcements/audience`: how many people something posted there would reach, for whoever may post there.
pub fn audience(tx: &mut Tx<'_>, user: &User, org: &str, q: &AudienceQuery) -> MiniResult<Value> {
    let mut eyes = Eyes::open(tx, user, org)?;
    let workspace = q.workspace.as_deref().filter(|w| !w.is_empty());
    let p = eyes.place(tx, workspace)?;
    if !p.sees {
        return Err(MiniError::not_found("Workspace not found."));
    }
    if !p.manages {
        return Err(MiniError::forbidden("You cannot post announcements there."));
    }
    let people = tx.announcement_audience(&eyes.org.id, workspace, false, &user.id)?;
    let with_guests = tx.announcement_audience(&eyes.org.id, workspace, true, &user.id)?;
    let guests = matches!(q.guests.as_deref(), Some("1" | "true"));
    Ok(json!({"people": if guests { with_guests } else { people }, "guests": with_guests - people}))
}

/// `GET /orgs/{org}/announcements/{id}`.
pub fn get(tx: &mut Tx<'_>, user: &User, org: &str, id: &str) -> MiniResult<Value> {
    let mut eyes = Eyes::open(tx, user, org)?;
    let (a, _) = eyes.find(tx, id)?;
    Ok(json!({"announcement": eyes.json(tx, &a)?}))
}

/// `POST /orgs/{org}/announcements`: posts it now, or plans it for `publishAt`.
pub fn create(tx: &mut Tx<'_>, user: &User, org: &str, input: AnnouncementIn, now: i64) -> MiniResult<Value> {
    let mut eyes = Eyes::open(tx, user, org)?;
    let workspace = input.workspace_id.filter(|w| !w.is_empty());
    let p = eyes.place(tx, workspace.as_deref())?;
    if !p.sees {
        return Err(MiniError::not_found("Workspace not found."));
    }
    if !p.manages {
        return Err(MiniError::forbidden(if workspace.is_some() { "Only the people who manage this workspace can post announcements in it." } else { "Only owners and admins can post to the whole organisation." }));
    }
    let key = match input.client_key.as_deref().map(str::trim).filter(|k| !k.is_empty()) {
        Some(k) if k.len() > 80 || !k.chars().all(|c| c.is_ascii_alphanumeric() || "-_".contains(c)) => return Err(MiniError::invalid("clientKey must be up to 80 letters, digits, '-' or '_'.")),
        k => k.map(String::from),
    };
    if let Some(k) = &key {
        if let Some(a) = tx.announcement_by_client_key(&eyes.org.id, &user.id, k)? {
            return Ok(json!({"announcement": eyes.json(tx, &a)?, "created": false}));
        }
    }
    let publish_at = clean_time(input.publish_at, now)?;
    let a = Announcement {
        id: new_id("ann"),
        org_id: eyes.org.id.clone(),
        workspace_id: workspace,
        author_id: user.id.clone(),
        title: clean_title(&input.title)?,
        body: clean_body(&input.body)?,
        guests: input.guests,
        ask_confirm: input.ask_confirm,
        confirm_round: 1,
        confirm_by: if input.ask_confirm { clean_day(input.confirm_by.as_deref())? } else { None },
        pinned_until: clean_pin(input.pinned_until, publish_at.unwrap_or(now))?,
        publish_at,
        published_at: publish_at.is_none().then_some(now),
        created_at: now,
        edited_at: None,
        edited_by: None,
        reminded_at: None,
        taken_down_at: None,
        taken_down_by: None,
        revision: 1,
    };
    tx.announcement_insert(&a, key.as_deref())?;
    let live = a.published_at.is_some();
    note(tx, Some(user), if live { "announcement.publish" } else { "announcement.plan" }, &a, live)?;
    Ok(json!({"announcement": eyes.json(tx, &a)?, "created": true}))
}

/// `PATCH /orgs/{org}/announcements/{id}`: corrects one that is up or planned, posts a planned one now, or asks for confirmations again.
pub fn update(tx: &mut Tx<'_>, user: &User, org: &str, id: &str, patch: AnnouncementPatch, now: i64) -> MiniResult<Value> {
    let mut eyes = Eyes::open(tx, user, org)?;
    let was = eyes.managed(tx, id)?;
    if was.taken_down_at.is_some() {
        return Err(conflict("This announcement was taken down. Put it back first."));
    }
    if was.revision != patch.revision {
        return Err(changed_meanwhile());
    }
    let mut a = was.clone();
    if let Some(t) = &patch.title {
        a.title = clean_title(t)?;
    }
    if let Some(b) = &patch.body {
        a.body = clean_body(b)?;
    }
    a.guests = patch.guests.unwrap_or(a.guests);
    a.ask_confirm = patch.ask_confirm.unwrap_or(a.ask_confirm);
    if let Some(day) = &patch.confirm_by {
        a.confirm_by = clean_day(day.as_deref())?;
    }
    if !a.ask_confirm {
        a.confirm_by = None;
    }
    let live_before = was.published_at.is_some();
    if !live_before {
        if patch.publish_now {
            a.publish_at = None;
            a.published_at = Some(now);
        } else if patch.publish_at.is_some() {
            a.publish_at = Some(clean_time(patch.publish_at, now)?.ok_or_else(|| MiniError::invalid("Pick a time that is still to come.").with_detail(json!({"field": "publishAt"})))?);
        }
    }
    if let Some(until) = patch.pinned_until {
        // A pin that ended is no reason to refuse a corrected word.
        a.pinned_until = if until == was.pinned_until { until } else { clean_pin(until, a.publish_at.unwrap_or(now))? };
    }
    if live_before {
        if patch.ask_again {
            if !a.ask_confirm {
                return Err(MiniError::invalid("Nobody is asked to confirm this announcement."));
            }
            a.confirm_round += 1;
            a.reminded_at = Some(now);
        }
        if a.title != was.title || a.body != was.body {
            a.edited_at = Some(now);
            a.edited_by = Some(user.id.clone());
        }
    }
    if a == was {
        return Ok(json!({"announcement": eyes.json(tx, &a)?}));
    }
    if !tx.announcement_update(&a, was.revision)? {
        return Err(changed_meanwhile());
    }
    a.revision = was.revision + 1;
    let live = a.published_at.is_some();
    note(tx, Some(user), if live && !live_before { "announcement.publish" } else { "announcement.edit" }, &a, live)?;
    Ok(json!({"announcement": eyes.json(tx, &a)?}))
}

/// `POST …/take-down` and `POST …/put-back`. Doing it twice says the same thing.
pub fn set_down(tx: &mut Tx<'_>, user: &User, org: &str, id: &str, down: bool, now: i64) -> MiniResult<Value> {
    let mut eyes = Eyes::open(tx, user, org)?;
    let was = eyes.managed(tx, id)?;
    if was.published_at.is_none() {
        return Err(conflict("This announcement is not posted yet. Delete it instead."));
    }
    if was.taken_down_at.is_some() == down {
        return Ok(json!({"announcement": eyes.json(tx, &was)?}));
    }
    let mut a = was.clone();
    a.taken_down_at = down.then_some(now);
    a.taken_down_by = down.then(|| user.id.clone());
    if !tx.announcement_update(&a, was.revision)? {
        return Err(changed_meanwhile());
    }
    a.revision += 1;
    note(tx, Some(user), if down { "announcement.take_down" } else { "announcement.put_back" }, &a, true)?;
    Ok(json!({"announcement": eyes.json(tx, &a)?}))
}

/// `DELETE …/{id}`: for good, with who read it. Only one nobody can read now.
pub fn delete(tx: &mut Tx<'_>, user: &User, org: &str, id: &str) -> MiniResult<Value> {
    let mut eyes = Eyes::open(tx, user, org)?;
    let a = eyes.managed(tx, id)?;
    if state_of(&a) == "live" {
        return Err(conflict("Take this announcement down before you delete it."));
    }
    tx.announcement_delete(&a.id)?;
    note(tx, Some(user), "announcement.delete", &a, false)?;
    Ok(json!({"ok": true}))
}

/// `POST …/{id}/seen`: the caller opened it. Kept only for people it is for, and told to nobody by name.
pub fn seen(tx: &mut Tx<'_>, user: &User, org: &str, id: &str, now: i64) -> MiniResult<Value> {
    let mut eyes = Eyes::open(tx, user, org)?;
    let (a, p) = eyes.find(tx, id)?;
    if a.author_id != user.id && eyes.is_for(p, &a) && state_of(&a) == "live" {
        tx.announcement_seen(&a.id, &user.id, now)?;
    }
    Ok(json!({"announcement": eyes.json(tx, &a)?}))
}

/// Who hears that one more person confirmed: `(org, author)`, when somebody did just now.
pub type Confirmed = Option<(String, String)>;

/// `POST …/{id}/confirm {revision}`: the caller read it. The revision is the one they had in front of them, so nobody
/// confirms words that changed while they were reading.
pub fn confirm(tx: &mut Tx<'_>, user: &User, org: &str, id: &str, input: ConfirmIn, now: i64) -> MiniResult<(Value, Confirmed)> {
    let mut eyes = Eyes::open(tx, user, org)?;
    let (a, p) = eyes.find(tx, id)?;
    if state_of(&a) != "live" || !a.ask_confirm {
        return Err(conflict("Nobody is asked to confirm this announcement now."));
    }
    if a.author_id == user.id || !eyes.is_for(p, &a) {
        return Err(MiniError::forbidden("You are not one of the people asked to confirm this."));
    }
    if a.revision != input.revision && !confirmed(&a, &tx.announcement_read_of(&a.id, &user.id)?) {
        return Err(conflict("This announcement was changed while you were reading. Read it again, then confirm.").with_detail(json!({"code": "announcement_changed"})));
    }
    let new = tx.announcement_confirm(&a.id, &user.id, a.confirm_round, now)?;
    Ok((json!({"announcement": eyes.json(tx, &a)?}), new.then(|| (a.org_id.clone(), a.author_id.clone()))))
}

#[derive(Debug, Deserialize)]
pub struct ConfirmIn {
    pub revision: i64,
}

/// `GET …/{id}/readers`: who confirmed and who has not, by name, for those who may post there. Who only opened it is a number.
pub fn readers(tx: &mut Tx<'_>, user: &User, org: &str, id: &str) -> MiniResult<Value> {
    let mut eyes = Eyes::open(tx, user, org)?;
    let a = eyes.managed(tx, id)?;
    let all = tx.announcement_readers(&a)?;
    let seen = all.iter().filter(|r| r.read.seen_at.is_some()).count();
    let (audience, mut done, mut waiting) = (all.len(), Vec::new(), Vec::new());
    if a.ask_confirm {
        for r in all {
            if confirmed(&a, &r.read) {
                done.push(json!({"userId": r.user_id, "name": r.name, "at": r.read.confirmed_at}));
            } else {
                // `before`: they confirmed the words from before they were asked again.
                waiting.push(json!({"userId": r.user_id, "name": r.name, "before": r.read.confirmed_at}));
            }
        }
        done.sort_by_key(|v| std::cmp::Reverse(v["at"].as_i64()));
    }
    Ok(json!({"audience": audience, "seen": seen, "askConfirm": a.ask_confirm, "confirmed": done, "waiting": waiting,
              "remindedAt": a.reminded_at, "remindFrom": a.reminded_at.map(|t| t + REMIND_AGAIN)}))
}

/// `POST …/{id}/remind`: brings it back to the top of the inbox of those who have not confirmed.
pub fn remind(tx: &mut Tx<'_>, user: &User, org: &str, id: &str, now: i64) -> MiniResult<Value> {
    let mut eyes = Eyes::open(tx, user, org)?;
    let mut a = eyes.managed(tx, id)?;
    if state_of(&a) != "live" || !a.ask_confirm {
        return Err(conflict("Nobody is asked to confirm this announcement now."));
    }
    if a.reminded_at.is_some_and(|t| now - t < REMIND_AGAIN) {
        return Err(conflict("They were asked less than an hour ago. Give them some time."));
    }
    let (audience, _, done) = tx.announcement_counts(&a)?;
    if audience <= done {
        return Err(conflict("Everyone has confirmed already."));
    }
    a.reminded_at = Some(now);
    tx.announcement_reminded(&a.id, now)?;
    note(tx, Some(user), "announcement.remind", &a, true)?;
    Ok(json!({"announcement": eyes.json(tx, &a)?, "reminded": audience - done}))
}

/// The sweep's job: posts what is due. One whose author may no longer post there is held for the others who may, not posted
/// in the name of somebody who left.
pub fn publish_due(tx: &mut Tx<'_>, now: i64) -> MiniResult<usize> {
    let due = tx.announcements_due(now)?;
    let n = due.len();
    for was in due {
        let author = tx.user_by_id(&was.author_id)?;
        let target = match &was.workspace_id {
            Some(w) => (Perm::ManageWorkspace, Target::Workspace(w.clone())),
            None => (Perm::ManageOrg, Target::Org(was.org_id.clone())),
        };
        let may = match &author {
            Some(u) => perm::can(tx, u, target.0, &target.1)?,
            None => false,
        };
        let mut a = was.clone();
        a.publish_at = None;
        a.published_at = may.then_some(now);
        if tx.announcement_update(&a, was.revision)? {
            note(tx, author.as_ref().filter(|_| may), if may { "announcement.publish" } else { "announcement.hold" }, &a, may)?;
        }
    }
    Ok(n)
}

/// The id of an inbox row. A reminder, or being asked again, makes a new row of it, so it arrives like news.
fn notice_id(a: &Announcement) -> String {
    match a.reminded_at {
        Some(t) => format!("{}~{t}", a.id),
        None => a.id.clone(),
    }
}

/// The caller's inbox rows about announcements (`GET …/notifications?news=1`). One they are asked to confirm stays unread until they do.
pub fn notices(tx: &mut Tx<'_>, user: &User, org: &str, now: i64) -> MiniResult<Vec<Value>> {
    let mut eyes = Eyes::open(tx, user, org)?;
    let since = eyes.joined_at.unwrap_or(now).max(now - INBOX_FOR);
    let mut out = Vec::new();
    for a in tx.announcements_current(org, now, since)? {
        let p = eyes.place(tx, a.workspace_id.as_deref())?;
        if a.author_id == user.id || !eyes.reads(p, &a) || !eyes.is_for(p, &a) {
            continue;
        }
        let read = tx.announcement_read_of(&a.id, &user.id)?;
        let asks = to_confirm(&a, &read);
        if !asks && a.published_at.is_none_or(|t| t < since) {
            continue;
        }
        let (id, at) = if asks { (notice_id(&a), a.reminded_at.or(a.published_at)) } else { (a.id.clone(), a.published_at) };
        out.push(json!({"id": id, "kind": "announcement", "announcementId": a.id, "title": a.title, "body": "", "sender": eyes.name(tx, &a.author_id)?,
            "workspaceId": a.workspace_id, "projectId": null, "createdAt": at, "confirm": asks,
            "readAt": if asks { None } else if a.ask_confirm { read.confirmed_at } else { read.seen_at }}));
    }
    Ok(out)
}

/// Whether an inbox row is one of these, and of which announcement.
pub fn of_notice(id: &str) -> Option<&str> {
    id.starts_with("ann_").then(|| id.split('~').next().unwrap_or(id))
}
