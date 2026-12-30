//! Whether a shared app is used: how many people opened it in a week, for whoever publishes it (docs/PORTAL_API.md, "Whether an
//! app is used").
//!
//! **A number, never who.** A person's Mini says at most once a day that they opened an app. Kept of it is a mark that only this
//! week's secret can make again, so that somebody who opens it twice counts once; when the week is over, the marks and the secret
//! are deleted and the number stays. No answer says who, a number under [`FEW`] is not said either, and today is left out, so
//! nobody can watch it change as a teammate opens the app. The publisher's own opens are not counted.

use super::packages::listing_visible;
use crate::model::*;
use crate::store::Tx;
use mini_contract::{now_ms, MiniError, MiniResult, ScopeKind};
use serde_json::{json, Value};

/// Fewer people than this are said as "few".
pub const FEW: i64 = 3;
/// How many weeks before this one are kept.
pub const WEEKS_KEPT: i64 = 12;
const DAY_MS: i64 = 86_400_000;

const fn day_of(now: i64) -> i64 {
    now.div_euclid(DAY_MS)
}
/// Weeks start on Monday, in UTC. 1 January 1970 was a Thursday.
const fn week_of(day: i64) -> i64 {
    (day + 3).div_euclid(7)
}
/// The first moment of a week.
const fn week_start(week: i64) -> i64 {
    (week * 7 - 3) * DAY_MS
}

fn not_found() -> MiniError {
    MiniError::not_found("Package not found.")
}

/// `POST /packages/{id}/use`: the caller opened it today. Only somebody it is shared with in an organisation, a workspace or a
/// project counts; for anybody else it is not there.
pub fn opened(tx: &mut Tx<'_>, user: &User, id: &str, now: i64) -> MiniResult<Value> {
    let p = tx.package_by_id(id)?.ok_or_else(not_found)?;
    let mut shared = false;
    for l in tx.listings_for_package(&p.id)? {
        if matches!(l.scope_kind, ScopeKind::Org | ScopeKind::Workspace | ScopeKind::Project) && listing_visible(tx, user, &l)? {
            shared = true;
            break;
        }
    }
    if !shared {
        return Err(not_found());
    }
    if p.publisher_user_id == user.id {
        return Ok(json!({"counted": false}));
    }
    let day = day_of(now);
    close_weeks(tx, now)?;
    let secret = tx.app_use_secret(week_of(day), &hex::encode(rand::random::<[u8; 32]>()))?;
    let mark = crate::crypto::hmac_sha256(secret.as_bytes(), format!("{}|{}", p.id, user.id).as_bytes());
    tx.app_use_mark(&p.id, week_of(day), &mark, day)?;
    Ok(json!({"counted": true}))
}

fn week_json(week: i64, people: i64) -> Value {
    if people > 0 && people < FEW {
        return json!({"from": week_start(week), "few": true});
    }
    json!({"from": week_start(week), "people": people})
}

/// `GET /packages/{id}/use`: for whoever publishes it. `now` is this week up to yesterday, or null on its first day; `weeks` are the
/// ones before, the newest first.
pub fn read(tx: &mut Tx<'_>, user: &User, id: &str, now: i64) -> MiniResult<Value> {
    let p = tx.package_by_id(id)?.ok_or_else(not_found)?;
    if !super::packages::is_publisher(tx, user, &p)? {
        return Err(not_found());
    }
    let day = day_of(now);
    let week = week_of(day);
    let so_far = (week_of(day - 1) == week).then(|| tx.app_use_marked(&p.id, week, day)).transpose()?;
    let mut weeks = Vec::new();
    for w in (week - WEEKS_KEPT..week).rev() {
        // One that was not closed yet, because nobody opened anything since, is counted from its marks.
        let people = match tx.app_use_count(&p.id, w)? {
            Some(n) => n,
            None => tx.app_use_marked(&p.id, w, i64::MAX)?,
        };
        weeks.push((w, people));
    }
    while weeks.last().is_some_and(|(_, n)| *n == 0) {
        weeks.pop();
    }
    Ok(json!({"now": so_far.map(|n| week_json(week, n)), "weeks": weeks.into_iter().map(|(w, n)| week_json(w, n)).collect::<Vec<_>>()}))
}

/// Whether a week is over whose marks are still here.
pub fn week_over(tx: &mut Tx<'_>, now: i64) -> MiniResult<bool> {
    tx.app_use_open_before(week_of(day_of(now)))
}
/// Weeks that are over become a number for each app; their marks and secrets go.
pub fn close_weeks(tx: &mut Tx<'_>, now: i64) -> MiniResult<usize> {
    let week = week_of(day_of(now));
    if !tx.app_use_open_before(week)? {
        return Ok(0);
    }
    Ok(tx.app_use_close(week, week - WEEKS_KEPT)? as usize)
}

pub fn opened_now(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    opened(tx, user, id, now_ms())
}
pub fn read_now(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    read(tx, user, id, now_ms())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn weeks_start_on_monday() {
        // 28 December 2026 is a Monday.
        let monday = 1_798_416_000_000;
        assert_eq!(week_start(week_of(day_of(monday))), monday);
        assert_eq!(week_start(week_of(day_of(monday - 1))), monday - 7 * DAY_MS);
        assert_eq!(week_of(day_of(monday + 7 * DAY_MS - 1)), week_of(day_of(monday)));
    }
    #[test]
    fn a_few_people_are_no_number() {
        assert_eq!(week_json(0, 0)["people"], 0);
        assert_eq!(week_json(0, 2), json!({"from": week_start(0), "few": true}));
        assert_eq!(week_json(0, 3)["people"], 3);
    }
}
