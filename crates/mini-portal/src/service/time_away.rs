//! Time away: people say on which days they are away, so that nobody waits for them in vain (docs/PORTAL_API.md § Time away).
//!
//! Each person enters, changes and cancels their own, and nobody does it for them, an owner included. Members read what is
//! now or ahead, with the note and who covers; what is over only its person reads, for [`KEEP`], and then it is deleted.
//! A guest is told no, in words: an empty answer would say that everybody is there. No reason is asked for or kept.
//!
//! Days are calendar days as the person means them and the server knows no time zones, so "over" means that the day has
//! ended everywhere ([`Days`]). An app compares with its own today.
//!
//! The live event (`time_away.changed`) says only that something changed, since guests share the organisation's stream. The
//! audit row holds ids, never the days or the note.

use super::*;
use crate::store::time_away::TimeAway;
use std::collections::HashMap;

pub const NOTE_MAX: usize = 280;
const HOUR: i64 = 3600 * 1000;
const DAY: i64 = 24 * HOUR;
/// How far ahead days can be entered.
const AHEAD: i64 = 366 * DAY;
/// Somebody back after some days may still say so; further back nobody waits any more.
const BACK: i64 = 31 * DAY;
/// How long the person still sees what is over.
pub const KEEP: i64 = 90 * DAY;
/// The most one person has now and ahead, and the most one answer holds.
const MINE_MAX: usize = 60;
const LIST_MAX: usize = 3000;

/// What day it is, somewhere: the clocks of the world are up to 12 hours behind and 14 hours ahead.
struct Days {
    /// Nowhere is it earlier than this.
    first: String,
    /// A day before that: for who is back today and ends it yesterday.
    before: String,
    back: String,
    ahead: String,
}

fn day(ms: i64) -> String {
    super::gateway::month_and_day(ms).1
}

impl Days {
    fn at(now: i64) -> Self {
        let first = now - 12 * HOUR;
        Self { first: day(first), before: day(first - DAY), back: day(first - BACK), ahead: day(now + 14 * HOUR + AHEAD) }
    }
}

/// The last day that is still kept.
fn kept_since(now: i64) -> String {
    day(now - 12 * HOUR - KEEP)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TimeAwayIn {
    pub from: String,
    pub until: String,
    #[serde(default)]
    pub from_noon: bool,
    #[serde(default)]
    pub until_noon: bool,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub cover_id: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TimeAwayPatch {
    #[serde(default)]
    pub from: Option<String>,
    #[serde(default)]
    pub until: Option<String>,
    #[serde(default)]
    pub from_noon: Option<bool>,
    #[serde(default)]
    pub until_noon: Option<bool>,
    #[serde(default)]
    pub note: Option<String>,
    #[serde(default, deserialize_with = "double_option")]
    pub cover_id: Option<Option<String>>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CoverIn {
    /// `seen`, or `cannot`.
    pub answer: String,
}

/// The caller in one organisation, and the names of the people they read about.
struct Reader<'a> {
    user: &'a User,
    org: Org,
    /// An active member who is not a guest. An operator reads without being one, and has nobody waiting for them here.
    member: bool,
    names: HashMap<String, Option<String>>,
}

impl<'a> Reader<'a> {
    fn open(tx: &mut Tx<'_>, user: &'a User, key: &str) -> MiniResult<Self> {
        let org = find_org(tx, key)?;
        perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
        let member = works_here(tx, &org.id, &user.id)?;
        if !member && !user.is_operator {
            return Err(MiniError::forbidden("Guests cannot see who is away. Ask the person who invited you."));
        }
        Ok(Self { user, org, member, names: HashMap::new() })
    }

    /// The name of somebody who can cover: an active member who is not a guest. Whoever left since covers no more.
    fn covers(&mut self, tx: &mut Tx<'_>, id: &str) -> MiniResult<Option<String>> {
        if let Some(n) = self.names.get(id) {
            return Ok(n.clone());
        }
        let name = if works_here(tx, &self.org.id, id)? { tx.user_by_id(id)?.map(|u| u.name) } else { None };
        self.names.insert(id.to_string(), name.clone());
        Ok(name)
    }

    fn own(&self, tx: &mut Tx<'_>, id: &str) -> MiniResult<TimeAway> {
        tx.time_away_by_id(id)?
            .filter(|a| a.org_id == self.org.id && a.user_id == self.user.id)
            .ok_or_else(|| MiniError::not_found("This time away is not there any more."))
    }

    fn may_enter(&self) -> MiniResult<()> {
        if self.member { Ok(()) } else { Err(MiniError::forbidden("Only members of the organisation can enter time away.")) }
    }

    fn json(&mut self, tx: &mut Tx<'_>, a: &TimeAway) -> MiniResult<Value> {
        let cover = match &a.cover_id {
            Some(id) => self.covers(tx, id)?.map(|name| json!({"userId": id, "name": name})),
            None => None,
        };
        let name = tx.user_by_id(&a.user_id)?.map(|u| u.name).unwrap_or_default();
        let mut v = json!({
            "id": a.id, "userId": a.user_id, "name": name, "from": a.from_day, "until": a.until_day,
            "fromNoon": a.from_noon, "untilNoon": a.until_noon, "note": a.note, "cover": cover,
        });
        // What passed between the two is told to the two alone.
        if a.user_id == self.user.id {
            v["coverLeft"] = json!(a.cover_id.is_some() && cover.is_none());
            if let Some(id) = &a.cover_declined {
                v["coverDeclined"] = json!(tx.user_by_id(id)?.map(|u| json!({"userId": id, "name": u.name})));
            }
        }
        if a.cover_id.as_deref() == Some(self.user.id.as_str()) {
            v["coverSeen"] = json!(a.cover_seen);
        }
        Ok(v)
    }

    /// Everything about one entry that has to be true before it is kept. `was` is the entry before a change.
    fn check(&mut self, tx: &mut Tx<'_>, a: &TimeAway, was: Option<&TimeAway>, now: i64) -> MiniResult<()> {
        let days = Days::at(now);
        let bad = |field: &str, words: &str| Err(MiniError::invalid(words).with_detail(json!({"field": field})));
        if a.until_day < a.from_day {
            return bad("until", "The last day away is before the first one.");
        }
        if a.from_day == a.until_day && a.from_noon && a.until_noon {
            return bad("until", "Choose the morning or the afternoon, or the whole day.");
        }
        if a.until_day > days.ahead || a.from_day > days.ahead {
            return bad("until", "Choose days within a year from now.");
        }
        if &a.until_day < if was.is_some() { &days.before } else { &days.first } {
            return bad("until", "These days are over. Choose a last day from today on.");
        }
        if a.from_day < days.back && was.is_none_or(|w| w.from_day != a.from_day) {
            return bad("from", "The first day can be up to a month ago.");
        }
        let mine: Vec<TimeAway> = tx.time_away_of(&self.org.id, &self.user.id)?.into_iter().filter(|o| o.id != a.id).collect();
        if let Some(o) = mine.iter().find(|o| o.meets(a)) {
            return Err(conflict("You already entered time away on some of these days. Change that one instead.")
                .with_detail(json!({"code": "time_away_overlap", "id": o.id, "from": o.from_day, "until": o.until_day})));
        }
        if was.is_none() && mine.iter().filter(|o| o.until_day >= days.first).count() >= MINE_MAX {
            return Err(conflict("You have entered as many days ahead as Mini keeps. Cancel one first."));
        }
        if a.cover_id.is_some() && was.is_none_or(|w| w.cover_id != a.cover_id) {
            self.check_cover(tx, a.cover_id.as_deref().unwrap_or(""))?;
        }
        Ok(())
    }

    fn check_cover(&mut self, tx: &mut Tx<'_>, id: &str) -> MiniResult<()> {
        let field = json!({"field": "coverId"});
        if id == self.user.id {
            return Err(MiniError::invalid("Choose somebody else to cover for you.").with_detail(field));
        }
        match self.covers(tx, id)? {
            Some(_) => Ok(()),
            None => Err(MiniError::invalid("Whoever covers must be a member of this organisation, and not a guest.").with_detail(field)),
        }
    }
}

fn works_here(tx: &mut Tx<'_>, org: &str, user: &str) -> MiniResult<bool> {
    Ok(tx.org_member(org, user)?.is_some_and(|m| m.status == MemberStatus::Active && m.role != OrgRole::Guest))
}

fn clean_day(raw: &str, field: &str) -> MiniResult<String> {
    crate::tasks::clean_due(raw)
        .ok()
        .flatten()
        .ok_or_else(|| MiniError::invalid(format!("Choose the {} day away. A day looks like 2026-11-30.", if field == "from" { "first" } else { "last" })).with_detail(json!({"field": field})))
}

fn clean_note(raw: &str) -> MiniResult<String> {
    let n = raw.trim();
    if n.chars().count() > NOTE_MAX || n.chars().any(|c| c.is_control() && !"\n\r\t".contains(c)) {
        return Err(MiniError::invalid(format!("A note can have up to {NOTE_MAX} characters.")).with_detail(json!({"field": "note"})));
    }
    Ok(n.to_string())
}

fn clean_id(raw: Option<String>) -> Option<String> {
    raw.map(|c| c.trim().to_string()).filter(|c| !c.is_empty())
}

/// Ids only: the days and the note stay where their readers are.
fn record(tx: &mut Tx<'_>, by: &User, action: &str, a: &TimeAway) -> MiniResult<()> {
    let detail = a.cover_id.as_ref().map_or(json!({}), |c| json!({"coverId": c}));
    audit(tx, Some(&a.org_id), Some(by), action, "time_away", &a.id, detail)
}

/// `GET /orgs/{org}/time-away`: who is away now and ahead, and what of the caller's own is over.
pub fn list(tx: &mut Tx<'_>, user: &User, org: &str, now: i64) -> MiniResult<Value> {
    let mut reader = Reader::open(tx, user, org)?;
    let days = Days::at(now);
    let rows = tx.time_away_from(&reader.org.id, &days.first, LIST_MAX + 1)?;
    let more = rows.len() > LIST_MAX;
    let mut away = Vec::with_capacity(rows.len().min(LIST_MAX));
    for a in rows.iter().take(LIST_MAX) {
        away.push(reader.json(tx, a)?);
    }
    let since = kept_since(now);
    let mut earlier = Vec::new();
    for a in tx.time_away_of(&reader.org.id, &user.id)?.iter().rev().filter(|a| a.until_day < days.first && a.until_day >= since) {
        earlier.push(reader.json(tx, a)?);
    }
    Ok(json!({"away": away, "more": more, "earlier": earlier, "mayEnter": reader.member}))
}

/// `POST /orgs/{org}/time-away`: the caller says when they are away. The same days sent twice (a lost answer) are one entry.
pub fn create(tx: &mut Tx<'_>, user: &User, org: &str, input: TimeAwayIn, now: i64) -> MiniResult<Value> {
    let mut reader = Reader::open(tx, user, org)?;
    reader.may_enter()?;
    let a = TimeAway {
        id: new_id("away"),
        org_id: reader.org.id.clone(),
        user_id: user.id.clone(),
        from_day: clean_day(&input.from, "from")?,
        until_day: clean_day(&input.until, "until")?,
        from_noon: input.from_noon,
        until_noon: input.until_noon,
        note: clean_note(&input.note)?,
        cover_id: clean_id(input.cover_id),
        cover_seen: false,
        cover_declined: None,
        created_at: now,
        updated_at: now,
    };
    let same = |o: &TimeAway| o.halves() == a.halves() && o.note == a.note && o.cover_id == a.cover_id;
    if let Some(o) = tx.time_away_of(&reader.org.id, &user.id)?.into_iter().find(same) {
        return Ok(json!({"entry": reader.json(tx, &o)?, "created": false}));
    }
    reader.check(tx, &a, None, now)?;
    tx.time_away_insert(&a)?;
    record(tx, user, "time_away.add", &a)?;
    Ok(json!({"entry": reader.json(tx, &a)?, "created": true}))
}

/// `PATCH /orgs/{org}/time-away/{id}`: the caller's own, while it is not over. Coming back sooner is an earlier last day.
pub fn update(tx: &mut Tx<'_>, user: &User, org: &str, id: &str, patch: TimeAwayPatch, now: i64) -> MiniResult<Value> {
    let mut reader = Reader::open(tx, user, org)?;
    reader.may_enter()?;
    let was = reader.own(tx, id)?;
    if was.until_day < Days::at(now).before {
        return Err(conflict("These days are over, so they cannot be changed."));
    }
    let mut a = was.clone();
    if let Some(d) = &patch.from {
        a.from_day = clean_day(d, "from")?;
    }
    if let Some(d) = &patch.until {
        a.until_day = clean_day(d, "until")?;
    }
    a.from_noon = patch.from_noon.unwrap_or(a.from_noon);
    a.until_noon = patch.until_noon.unwrap_or(a.until_noon);
    if let Some(n) = &patch.note {
        a.note = clean_note(n)?;
    }
    if let Some(c) = patch.cover_id {
        a.cover_id = clean_id(c);
        // Whatever was chosen, the no has been read.
        a.cover_declined = None;
    }
    reader.check(tx, &a, Some(&was), now)?;
    if a != was {
        // Other days or another person: whoever covers is told again.
        a.cover_seen = was.cover_seen && a.cover_id == was.cover_id && a.halves() == was.halves();
        a.updated_at = now;
        tx.time_away_update(&a)?;
        record(tx, user, "time_away.change", &a)?;
    }
    Ok(json!({"entry": reader.json(tx, &a)?}))
}

/// `DELETE /orgs/{org}/time-away/{id}`: the caller's own, also one that is over.
pub fn delete(tx: &mut Tx<'_>, user: &User, org: &str, id: &str) -> MiniResult<Value> {
    let reader = Reader::open(tx, user, org)?;
    let a = reader.own(tx, id)?;
    tx.time_away_delete(&a.id)?;
    record(tx, user, "time_away.cancel", &a)?;
    Ok(json!({"ok": true}))
}

/// `POST /orgs/{org}/time-away/{id}/cover {answer}`: whoever covers has seen it, or cannot. Then nobody covers, and the
/// person who is away is told to choose again.
pub fn answer(tx: &mut Tx<'_>, user: &User, org: &str, id: &str, input: CoverIn, now: i64) -> MiniResult<Value> {
    let mut reader = Reader::open(tx, user, org)?;
    let mut a = tx
        .time_away_by_id(id)?
        .filter(|a| a.org_id == reader.org.id && a.cover_id.as_deref() == Some(user.id.as_str()))
        .ok_or_else(|| MiniError::not_found("You do not cover for this time away any more."))?;
    match input.answer.as_str() {
        "seen" => {
            a.cover_seen = true;
            tx.time_away_update(&a)?;
        }
        "cannot" => {
            a.cover_id = None;
            a.cover_seen = false;
            a.cover_declined = Some(user.id.clone());
            a.updated_at = now;
            tx.time_away_update(&a)?;
            record(tx, user, "time_away.cover_declined", &a)?;
        }
        _ => return Err(MiniError::invalid("answer must be 'seen' or 'cannot'.")),
    }
    Ok(json!({"entry": reader.json(tx, &a)?}))
}

/// The inbox rows about covering, for `GET /orgs/{org}/notifications?away=1`: who asks the caller to cover and has no answer yet
/// (`asks`), and which of the caller's own days whoever was asked cannot cover. Each is there until it is dealt with.
pub fn notices(tx: &mut Tx<'_>, user: &User, org: &str, now: i64) -> MiniResult<Vec<Value>> {
    let mut out = Vec::new();
    if !works_here(tx, org, &user.id)? {
        return Ok(out);
    }
    for a in tx.time_away_covering(org, &user.id, &Days::at(now).first)? {
        let asks = a.cover_id.is_some();
        let Some(other) = (if asks { Some(&a.user_id) } else { a.cover_declined.as_ref() }) else { continue };
        let Some(name) = tx.user_by_id(other)?.map(|u| u.name) else { continue };
        out.push(json!({"id": a.id, "kind": "time_away", "asks": asks, "from": a.from_day, "until": a.until_day, "title": null, "body": "", "sender": name,
            "workspaceId": null, "projectId": null, "createdAt": a.updated_at, "readAt": null}));
    }
    Ok(out)
}

/// Whether an inbox row is one of these.
pub fn is_notice(id: &str) -> bool {
    id.starts_with("away_")
}

/// Whether the sweep has something to delete.
pub fn any_over(tx: &mut Tx<'_>, now: i64) -> MiniResult<bool> {
    tx.time_away_over(&kept_since(now))
}

/// The sweep's job: what is over is not kept for ever.
pub fn forget(tx: &mut Tx<'_>, now: i64) -> MiniResult<usize> {
    tx.time_away_forget(&kept_since(now))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_day_is_over_when_it_has_ended_everywhere() {
        // 2026-12-26 13:00 UTC: it is still the 26th in Honolulu and already the 27th in Auckland.
        let days = Days::at(1_798_290_000_000);
        assert_eq!((days.first.as_str(), days.before.as_str()), ("2026-12-26", "2026-12-25"));
        assert_eq!(days.ahead, "2027-12-28");
        assert_eq!(Days::at(1_798_290_000_000 - 2 * HOUR).first, "2026-12-25");
    }

    #[test]
    fn half_days_on_the_same_day_can_follow_each_other() {
        let a = |from: &str, from_noon, until: &str, until_noon| TimeAway {
            id: String::new(), org_id: String::new(), user_id: String::new(), from_day: from.into(), until_day: until.into(), from_noon, until_noon,
            note: String::new(), cover_id: None, cover_seen: false, cover_declined: None, created_at: 0, updated_at: 0,
        };
        let morning = a("2027-01-04", false, "2027-01-04", true);
        assert!(!morning.meets(&a("2027-01-04", true, "2027-01-08", false)));
        assert!(morning.meets(&a("2027-01-02", false, "2027-01-04", true)));
        assert!(!morning.meets(&a("2027-01-05", false, "2027-01-05", false)));
        assert!(a("2027-01-01", false, "2027-01-31", false).meets(&morning));
    }
}
