//! Who looks after a shared app, and retiring one (docs/design/builder-share.md § Who looks after an app).
//!
//! A shared app has one owner: `packages.publisher_user_id`. The owner, or an admin of every place the app is shared in, asks somebody
//! to look after it; it changes hands when that person says yes, and never before. The app keeps its id and versions, so everybody's
//! copy and the records they share stay as they are.
//!
//! An organisation retires an app it no longer wants used. It leaves the catalogue and takes no new versions; copies stay, and so does
//! the way to get one, because a copy is how shared records are read. Retiring belongs to one organisation, and is taken back in one step.

use super::*;
use crate::store::app_keeping::{AppOffer, AppRetired};
use mini_contract::ScopeKind;
use std::collections::BTreeSet;

const MAX_WORDS: usize = 600;

const OFFER: &str = "app_offer";
const PASSED: &str = "app_passed";
const DECLINED: &str = "app_declined";
const GIVEN: &str = "app_given";
const ALONE: &str = "app_alone";
const RETIRED: &str = "app_retired";

type Place = (ScopeKind, Option<String>);
fn target((kind, id): &Place) -> Target {
    Target::Scope(*kind, id.clone())
}
fn words(s: Option<String>) -> String {
    s.unwrap_or_default().trim().chars().take(MAX_WORDS).collect::<String>().trim_end().to_string()
}
fn active(tx: &mut Tx<'_>, org: &str, user: &str) -> MiniResult<bool> {
    Ok(tx.org_member(org, user)?.is_some_and(|m| m.status == MemberStatus::Active))
}
fn gone() -> MiniError {
    MiniError::not_found("Package not found.")
}

/// Whether this organisation has retired the app.
pub fn is_retired(tx: &mut Tx<'_>, org: Option<&str>, package: &str) -> MiniResult<bool> {
    match org {
        Some(o) => Ok(tx.app_retired(o, package)?.is_some()),
        None => Ok(false),
    }
}
/// A retired app takes no new version and goes to no new place there.
pub fn refuse_if_retired(tx: &mut Tx<'_>, org: Option<&str>, package: &str) -> MiniResult<()> {
    if is_retired(tx, org, package)? {
        let name = tx.package_by_id(package)?.map(|p| p.name).unwrap_or_default();
        return Err(conflict(format!("{name} is retired here. Bring it back before you share it again.")).with_detail(json!({"reason": "app_retired"})));
    }
    Ok(())
}
/// What the catalogue says about a retired app: when, by whom, why, and what to use now.
pub fn retired_json(tx: &mut Tx<'_>, user: &User, org: &str, package: &str) -> MiniResult<Option<Value>> {
    let Some(r) = tx.app_retired(org, package)? else { return Ok(None) };
    let mut out = json!({"at": r.at, "by": name_of(tx, &r.by)?, "reason": r.reason});
    if let Some(i) = &r.instead {
        // Only an app the reader can get too: the name of another would tell them what they may not see.
        if !is_retired(tx, Some(org), i)? && seen_in(tx, user, org, i)? {
            if let Some(p) = tx.package_by_id(i)? {
                out["instead"] = json!({"packageId": p.id, "name": p.name});
            }
        }
    }
    Ok(Some(out))
}
fn name_of(tx: &mut Tx<'_>, id: &str) -> MiniResult<Value> {
    Ok(json!({"id": id, "name": tx.user_by_id(id)?.map(|u| u.name).unwrap_or_else(|| "Unknown".into())}))
}
fn live_in(tx: &mut Tx<'_>, org: &str, package: &str) -> MiniResult<Vec<Listing>> {
    Ok(tx.listings_for_package(package)?.into_iter().filter(|l| l.status == ListingStatus::Approved && l.org_id.as_deref() == Some(org)).collect())
}
fn seen_in(tx: &mut Tx<'_>, user: &User, org: &str, package: &str) -> MiniResult<bool> {
    for l in live_in(tx, org, package)? {
        if packages::listing_visible(tx, user, &l)? {
            return Ok(true);
        }
    }
    Ok(false)
}

/// One app in one organisation, and what the caller may do with it there.
struct Kept {
    app: Package,
    org: Org,
    live: Vec<Listing>,
    places: Vec<Place>,
    /// It is also shared in another organisation or with everyone: passing it on here would change who owns it there.
    elsewhere: bool,
    owner_here: bool,
    owner: bool,
    /// May let apps in everywhere this one is shared here.
    admin: bool,
}

impl Kept {
    /// Whose the app is does not change by where it is shared: an admin decides for the organisation that it was first shared in, or for
    /// somebody's own app once that person has left.
    fn admin_may_pass(&self) -> bool {
        self.admin && (self.app.publisher_org_id.as_deref() == Some(self.org.id.as_str()) || (self.app.publisher_org_id.is_none() && !self.owner_here))
    }
    fn may_pass(&self) -> bool {
        (self.owner && self.owner_here && !self.places.is_empty()) || self.admin_may_pass()
    }
    fn may_retire(&self) -> bool {
        !self.places.is_empty() && ((self.owner && self.owner_here) || self.admin)
    }
}

fn read(tx: &mut Tx<'_>, user: &User, package: &str, org: &str) -> MiniResult<Kept> {
    let org = find_org(tx, org)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let app = tx.package_by_id(package)?.ok_or_else(gone)?;
    let live = live_in(tx, &org.id, package)?;
    let mut places: Vec<Place> = Vec::new();
    for l in &live {
        let at = (l.scope_kind, l.scope_id.clone());
        if !places.contains(&at) {
            places.push(at);
        }
    }
    let elsewhere = tx.listings_for_package(package)?.iter()
        .any(|l| l.status == ListingStatus::Approved && l.scope_kind != ScopeKind::User && l.org_id.as_deref() != Some(org.id.as_str()));
    let mut admin = !places.is_empty();
    for p in &places {
        admin = admin && perm::can(tx, user, Perm::Approve, &target(p))?;
    }
    Ok(Kept { owner_here: active(tx, &org.id, &app.publisher_user_id)?, owner: app.publisher_user_id == user.id, app, org, live, places, elsewhere, admin })
}

fn retired_first(k: &Kept) -> MiniError {
    conflict(format!("{} is retired here. Bring it back first.", k.app.name)).with_detail(json!({"reason": "app_retired"}))
}
/// What stops the app from changing hands here, whoever asks.
fn can_change_hands(tx: &mut Tx<'_>, k: &Kept) -> MiniResult<()> {
    if is_retired(tx, Some(&k.org.id), &k.app.id)? {
        return Err(retired_first(k));
    }
    if k.elsewhere {
        return Err(conflict(format!("{} is also shared outside {}. Stop sharing it there first.", k.app.name, k.org.name)).with_detail(json!({"reason": "shared_elsewhere"})));
    }
    if k.places.is_empty() {
        return Err(conflict(format!("{} is not shared in {} any more.", k.app.name, k.org.name)).with_detail(json!({"reason": "not_shared"})));
    }
    Ok(())
}
/// Whoever looks after an app has to be able to share its next version everywhere people have it.
fn can_look_after(tx: &mut Tx<'_>, k: &Kept, u: &User) -> MiniResult<bool> {
    if !active(tx, &k.org.id, &u.id)? {
        return Ok(false);
    }
    for p in &k.places {
        if !perm::can(tx, u, Perm::Publish, &target(p))? {
            return Ok(false);
        }
    }
    Ok(true)
}
/// Whether whoever asked could still ask now.
fn offer_stands(tx: &mut Tx<'_>, k: &Kept, o: &AppOffer) -> MiniResult<bool> {
    if o.org_id != k.org.id {
        return Ok(false);
    }
    // Asked by its owner before they left is still asked.
    if o.by == k.app.publisher_user_id {
        return Ok(true);
    }
    let Some(by) = tx.user_by_id(&o.by)? else { return Ok(false) };
    Ok(read(tx, &by, &k.app.id, &k.org.id).map(|x| x.admin_may_pass()).unwrap_or(false))
}

/// `GET /packages/{id}/keeping?org=`: who looks after it, whether it is retired, and what the caller may do. `people=1` adds who could.
pub fn get(tx: &mut Tx<'_>, user: &User, package: &str, org: &str, people: bool) -> MiniResult<Value> {
    let k = read(tx, user, package, org)?;
    let mut offer = tx.app_offer(package)?;
    if let Some(o) = &offer {
        if !offer_stands(tx, &k, o)? {
            offer = None;
        }
    }
    let asked = offer.as_ref().is_some_and(|o| o.to == user.id);
    if !(k.owner || k.may_retire() || k.may_pass() || asked || seen_in(tx, user, &k.org.id, package)?) {
        return Err(gone());
    }
    let retired = retired_json(tx, user, &k.org.id, package)?;
    let free = can_change_hands(tx, &k);
    let pass = k.may_pass();
    let mut owner = name_of(tx, &k.app.publisher_user_id)?;
    owner["here"] = json!(k.owner_here);
    let mut out = json!({
        "packageId": k.app.id, "name": k.app.name, "orgId": k.org.id, "owner": owner, "isOwner": k.owner,
        "can": {
            "handOver": pass && free.is_ok(),
            "take": k.admin_may_pass() && !k.owner && free.is_ok() && can_look_after(tx, &k, user)?,
            "answer": asked && free.is_ok(),
            "retire": k.may_retire() && retired.is_none(),
            "bringBack": k.may_retire() && retired.is_some(),
        },
    });
    if let (true, Err(e)) = (pass && retired.is_none(), &free) {
        out["blocked"] = json!(e.message);
    }
    if let Some(r) = retired {
        out["retired"] = r;
    }
    if let Some(o) = offer.filter(|_| asked || pass) {
        out["offer"] = json!({"to": name_of(tx, &o.to)?, "by": name_of(tx, &o.by)?, "at": o.at, "note": o.note, "mine": o.by == user.id});
    }
    if people && pass && free.is_ok() {
        let mut list = Vec::new();
        // Somebody who can take it on at once does not ask themselves.
        let takes = out["can"]["take"] == json!(true);
        for (m, u) in tx.org_members(&k.org.id)? {
            if takes && u.id == user.id {
                continue;
            }
            if m.status == MemberStatus::Active && u.id != k.app.publisher_user_id && can_look_after(tx, &k, &u)? {
                list.push(json!({"id": u.id, "name": u.name, "email": u.email}));
            }
        }
        out["people"] = json!(list);
    }
    Ok(out)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StepIn {
    pub org: String,
    /// Whom to ask (`offer`).
    #[serde(default)]
    pub to: Option<String>,
    /// What the next one should know (`offer`), or why it is retired (`retire`).
    #[serde(default)]
    pub note: Option<String>,
    /// The app to use from now on (`retire`).
    #[serde(default)]
    pub instead: Option<String>,
}

/// `POST /packages/{id}/keeping/{step}`; answers with [`get`].
pub fn step(tx: &mut Tx<'_>, user: &User, package: &str, step: &str, input: StepIn) -> MiniResult<Value> {
    let k = read(tx, user, package, &input.org)?;
    let org = k.org.id.clone();
    match step {
        "offer" => offer(tx, user, k, input)?,
        "take_back" => take_back(tx, user, k)?,
        "accept" => accept(tx, user, k)?,
        "decline" => decline(tx, user, k)?,
        "take" => take(tx, user, k)?,
        "retire" => retire(tx, user, k, input)?,
        "bring_back" => bring_back(tx, user, k)?,
        _ => return Err(MiniError::not_found("Not found.")),
    }
    match get(tx, user, package, &org, false) {
        // Whoever said no may have no other way to see the app.
        Err(e) if step == "decline" && e.code == mini_contract::ErrorCode::NotFound => Ok(json!({"packageId": package})),
        r => r,
    }
}

/// Refuses in the same words as for an app that is not there, unless the caller can see it.
fn refuse(tx: &mut Tx<'_>, user: &User, k: &Kept, why: &str) -> MiniError {
    match k.owner || seen_in(tx, user, &k.org.id, &k.app.id).unwrap_or(false) {
        true => MiniError::forbidden(why.to_string()),
        false => gone(),
    }
}
/// Kept with where the app is shared here and who else hears of it, which is what the event feed goes by (`events::translate`).
fn log(tx: &mut Tx<'_>, user: Option<&User>, k: &Kept, action: &str, to: &[&str], mut detail: Value) -> MiniResult<()> {
    let places: Vec<Value> = k.live.iter().map(|l| json!({"kind": l.scope_kind, "id": l.scope_id, "people": l.people, "requestedBy": l.requested_by})).collect();
    detail["packageId"] = json!(k.app.id);
    detail["places"] = json!(places);
    detail["asked"] = json!([to, &[k.app.publisher_user_id.as_str()]].concat());
    audit(tx, Some(&k.org.id), user, action, "package", &k.app.id, detail)
}

fn offer(tx: &mut Tx<'_>, user: &User, k: Kept, input: StepIn) -> MiniResult<()> {
    if !k.may_pass() {
        return Err(refuse(tx, user, &k, "Only whoever looks after this app, or an admin where it is shared, can hand it over."));
    }
    can_change_hands(tx, &k)?;
    let to = input.to.as_deref().map(str::trim).filter(|t| !t.is_empty()).ok_or_else(|| MiniError::invalid("Choose who should look after it."))?;
    if to == k.app.publisher_user_id {
        return Err(MiniError::invalid("They look after this app already."));
    }
    if to == user.id {
        return Err(MiniError::invalid("Choose somebody else, or take it on yourself."));
    }
    let fits = match tx.user_by_id(to)? {
        Some(u) => can_look_after(tx, &k, &u)?,
        None => false,
    };
    if !fits {
        // One answer for somebody elsewhere and for nobody, so it tells nothing about who has an account.
        return Err(MiniError::invalid("They can't share this app's updates everywhere people have it. Choose somebody else.").with_detail(json!({"reason": "not_able"})));
    }
    let before = tx.app_offer(&k.app.id)?;
    let o = AppOffer { package_id: k.app.id.clone(), org_id: k.org.id.clone(), to: to.to_string(), by: user.id.clone(), note: words(input.note), at: now_ms() };
    tx.app_offer_put(&o)?;
    tx.app_notice_put(&k.org.id, &k.app.id, OFFER, to, &user.id)?;
    let mut hear = vec![to];
    if let Some(b) = &before {
        hear.push(&b.to);
    }
    log(tx, Some(user), &k, "package.offer", &hear, json!({"to": to}))
}

fn take_back(tx: &mut Tx<'_>, user: &User, k: Kept) -> MiniResult<()> {
    let o = tx.app_offer(&k.app.id)?.filter(|o| o.org_id == k.org.id);
    if !k.may_pass() && o.as_ref().is_none_or(|o| o.by != user.id) {
        return Err(refuse(tx, user, &k, "Only whoever asked can take this back."));
    }
    // Answered meanwhile, or taken back already: nothing is waiting either way.
    let Some(o) = o else { return Err(conflict("Nobody is being asked any more.")) };
    tx.app_offer_end(&k.app.id)?;
    log(tx, Some(user), &k, "package.offer_end", &[&o.to], json!({"to": o.to}))
}

fn asked(tx: &mut Tx<'_>, user: &User, k: &Kept) -> MiniResult<AppOffer> {
    match tx.app_offer(&k.app.id)?.filter(|o| o.to == user.id && o.org_id == k.org.id) {
        Some(o) if offer_stands(tx, k, &o)? => Ok(o),
        _ => Err(MiniError::not_found("You are not being asked to look after this app any more.")),
    }
}

fn accept(tx: &mut Tx<'_>, user: &User, k: Kept) -> MiniResult<()> {
    let o = asked(tx, user, &k)?;
    can_change_hands(tx, &k)?;
    if !can_look_after(tx, &k, user)? {
        return Err(MiniError::forbidden("You can't share this app's updates everywhere people have it, so somebody else has to look after it."));
    }
    let asker = o.by.clone();
    pass(tx, Some(user), &k, &user.id)?;
    for who in BTreeSet::from([k.app.publisher_user_id.clone(), asker]) {
        if who != user.id && active(tx, &k.org.id, &who)? {
            tx.app_notice_put(&k.org.id, &k.app.id, PASSED, &who, &user.id)?;
        }
    }
    Ok(())
}

fn decline(tx: &mut Tx<'_>, user: &User, k: Kept) -> MiniResult<()> {
    let o = asked(tx, user, &k)?;
    tx.app_offer_end(&k.app.id)?;
    if active(tx, &k.org.id, &o.by)? {
        tx.app_notice_put(&k.org.id, &k.app.id, DECLINED, &o.by, &user.id)?;
    }
    if !k.owner_here {
        tell_admins(tx, &k)?;
    }
    log(tx, Some(user), &k, "package.offer_end", &[&o.by, &user.id], json!({"to": o.to, "declined": true}))
}

/// An admin looks after it themselves: their own press is the yes.
fn take(tx: &mut Tx<'_>, user: &User, k: Kept) -> MiniResult<()> {
    if k.owner {
        return Err(MiniError::invalid("You look after this app already."));
    }
    if !k.admin_may_pass() {
        return Err(refuse(tx, user, &k, "Only an admin where this app is shared can take it on."));
    }
    can_change_hands(tx, &k)?;
    if !can_look_after(tx, &k, user)? {
        return Err(MiniError::forbidden("You can't share this app's updates everywhere people have it, so somebody else has to look after it."));
    }
    pass(tx, Some(user), &k, &user.id)?;
    if k.owner_here {
        tx.app_notice_put(&k.org.id, &k.app.id, PASSED, &k.app.publisher_user_id, &user.id)?;
    }
    Ok(())
}

/// The app is `to`'s from now on, and so is what its owner had shared here. What still waited for a yes is withdrawn: the new owner
/// asks in their own name, so nobody lets their own request through.
fn pass(tx: &mut Tx<'_>, actor: Option<&User>, k: &Kept, to: &str) -> MiniResult<()> {
    let was = k.app.publisher_user_id.clone();
    let now = now_ms();
    let mut app = k.app.clone();
    app.publisher_user_id = to.to_string();
    app.updated_at = now;
    tx.update_package(&app)?;
    for mut l in tx.listings_for_package(&app.id)? {
        if l.requested_by != was || l.org_id.as_deref() != Some(k.org.id.as_str()) {
            continue;
        }
        if l.status == ListingStatus::Pending {
            l.status = ListingStatus::Withdrawn;
            l.decided_at = Some(now);
            l.note = Some("Somebody else looks after this app now".into());
            tx.update_listing(&l)?;
        } else if l.status == ListingStatus::Approved {
            // Whoever asked for a listing always gets the app. The one before keeps it, and is named like everybody else it is for.
            let people = l.people.clone().map(|mut p| {
                if k.owner_here && !p.contains(&was) {
                    p.push(was.clone());
                }
                if p.len() > 1 {
                    p.retain(|x| x != to);
                }
                p.sort();
                p
            });
            tx.listing_hand(&l.id, to, people.as_deref())?;
        }
    }
    let offered = tx.app_offer(&app.id)?;
    tx.app_offer_end(&app.id)?;
    // An earlier "no" asks nothing of anybody now.
    tx.app_notices_end(&k.org.id, &app.id, DECLINED)?;
    let mut hear: Vec<&str> = vec![&was, to];
    if let Some(o) = &offered {
        hear.extend([o.by.as_str(), o.to.as_str()]);
    }
    log(tx, actor, k, "package.pass", &hear, json!({"from": was, "to": to}))
}

fn retire(tx: &mut Tx<'_>, user: &User, k: Kept, input: StepIn) -> MiniResult<()> {
    if !k.may_retire() {
        return Err(refuse(tx, user, &k, "Only whoever looks after this app, or an admin where it is shared, can retire it."));
    }
    if is_retired(tx, Some(&k.org.id), &k.app.id)? {
        return Err(conflict(format!("{} is retired already.", k.app.name)));
    }
    let instead = input.instead.map(|i| i.trim().to_string()).filter(|i| !i.is_empty());
    if let Some(i) = &instead {
        if *i == k.app.id || is_retired(tx, Some(&k.org.id), i)? || !seen_in(tx, user, &k.org.id, i)? {
            return Err(MiniError::invalid("Choose another app that people here can get.").with_detail(json!({"reason": "instead"})));
        }
    }
    let now = now_ms();
    tx.app_retire(&k.org.id, &k.app.id, &AppRetired { by: user.id.clone(), at: now, reason: words(input.note), instead })?;
    let offered = tx.app_offer(&k.app.id)?.filter(|o| o.org_id == k.org.id);
    if offered.is_some() {
        tx.app_offer_end(&k.app.id)?;
    }
    for mut l in tx.listings_for_package(&k.app.id)? {
        if l.status == ListingStatus::Pending && l.org_id.as_deref() == Some(k.org.id.as_str()) {
            l.status = ListingStatus::Withdrawn;
            l.decided_at = Some(now);
            l.note = Some("This app was retired".into());
            tx.update_listing(&l)?;
        }
    }
    for who in people_of(tx, &k)? {
        if who != user.id {
            tx.app_notice_put(&k.org.id, &k.app.id, RETIRED, &who, &user.id)?;
        }
    }
    let hear: Vec<&str> = offered.iter().map(|o| o.to.as_str()).collect();
    log(tx, Some(user), &k, "package.retire", &hear, json!({}))
}

fn bring_back(tx: &mut Tx<'_>, user: &User, k: Kept) -> MiniResult<()> {
    if !k.may_retire() {
        return Err(refuse(tx, user, &k, "Only whoever looks after this app, or an admin where it is shared, can bring it back."));
    }
    if !is_retired(tx, Some(&k.org.id), &k.app.id)? {
        return Err(conflict(format!("{} is not retired.", k.app.name)));
    }
    tx.app_bring_back(&k.org.id, &k.app.id)?;
    if !k.owner_here {
        tell_admins(tx, &k)?;
    }
    log(tx, Some(user), &k, "package.bring_back", &[], json!({}))
}

/// Everybody the app is for here, its owner and the admins who shared it too.
fn people_of(tx: &mut Tx<'_>, k: &Kept) -> MiniResult<BTreeSet<String>> {
    let mut out = BTreeSet::new();
    for l in &k.live {
        out.insert(l.requested_by.clone());
        match (&l.people, l.scope_kind, &l.scope_id) {
            (Some(p), _, _) => out.extend(p.iter().cloned()),
            (None, ScopeKind::Workspace, Some(id)) => out.extend(tx.scope_members(MemberScope::Workspace, id)?.into_iter().map(|m| m.user_id)),
            (None, ScopeKind::Project, Some(id)) => out.extend(tx.scope_members(MemberScope::Project, id)?.into_iter().map(|m| m.user_id)),
            (None, ScopeKind::Org, _) => out.extend(tx.org_members(&k.org.id)?.into_iter().map(|(m, _)| m.user_id)),
            _ => {}
        }
    }
    let mut here = BTreeSet::new();
    for id in out {
        if active(tx, &k.org.id, &id)? {
            here.insert(id);
        }
    }
    Ok(here)
}

/// Those who can choose who looks after it: admins of the places it is shared in, or the organisation's when there are none.
/// The row is from whoever left, whatever brought it up again.
fn tell_admins(tx: &mut Tx<'_>, k: &Kept) -> MiniResult<()> {
    let mut near = BTreeSet::new();
    for (kind, id) in &k.places {
        let scope = match kind {
            ScopeKind::Workspace => MemberScope::Workspace,
            ScopeKind::Project => MemberScope::Project,
            _ => continue,
        };
        near.extend(tx.scope_members(scope, id.as_deref().unwrap_or_default())?.into_iter().map(|m| m.user_id));
    }
    let all: Vec<String> = tx.org_members(&k.org.id)?.into_iter()
        .filter(|(m, _)| m.status == MemberStatus::Active && matches!(m.role, OrgRole::Owner | OrgRole::Admin))
        .map(|(m, _)| m.user_id)
        .collect();
    for ids in [near.into_iter().collect::<Vec<_>>(), all] {
        let mut told = false;
        for id in ids {
            let Some(u) = tx.user_by_id(&id)? else { continue };
            if read(tx, &u, &k.app.id, &k.org.id).is_ok_and(|x| x.admin_may_pass()) {
                tx.app_notice_put(&k.org.id, &k.app.id, ALONE, &id, &k.app.publisher_user_id)?;
                told = true;
            }
        }
        if told {
            break;
        }
    }
    Ok(())
}

/// Somebody left the organisation. What they looked after goes to `transfer_to` when an admin named someone, and otherwise the admins
/// are asked to choose. People keep the app meanwhile.
pub fn owner_left(tx: &mut Tx<'_>, actor: Option<&User>, org: &str, leaver: &User, transfer_to: Option<&str>) -> MiniResult<()> {
    tx.app_offers_end_for(org, &leaver.id)?;
    let mut apps = BTreeSet::new();
    for l in tx.listings(Some(ListingStatus::Approved), Some(org))? {
        apps.insert(l.package_id);
    }
    for id in apps {
        let k = read_as_leaver(tx, leaver, &id, org)?;
        let was_theirs = k.owner || k.live.iter().any(|l| l.requested_by == leaver.id && transfer_to == Some(k.app.publisher_user_id.as_str()));
        if !was_theirs {
            continue;
        }
        match transfer_to {
            Some(to) => {
                // `finalize_removal` may have moved the app already; what was shared goes with it either way.
                let k = Kept { app: Package { publisher_user_id: leaver.id.clone(), ..k.app }, ..k };
                pass(tx, actor, &k, to)?;
                tx.app_notice_put(org, &id, GIVEN, to, &leaver.id)?;
            }
            None if tx.app_offer(&id)?.is_none() && !is_retired(tx, Some(org), &id)? => tell_admins(tx, &k)?,
            None => {}
        }
    }
    Ok(())
}
/// [`read`] without the check that the caller is in the organisation.
fn read_as_leaver(tx: &mut Tx<'_>, leaver: &User, package: &str, org: &str) -> MiniResult<Kept> {
    let org = find_org(tx, org)?;
    let app = tx.package_by_id(package)?.ok_or_else(gone)?;
    let live = live_in(tx, &org.id, package)?;
    let mut places: Vec<Place> = Vec::new();
    for l in &live {
        let at = (l.scope_kind, l.scope_id.clone());
        if !places.contains(&at) {
            places.push(at);
        }
    }
    Ok(Kept { owner: app.publisher_user_id == leaver.id, app, org, live, places, elsewhere: false, owner_here: false, admin: false })
}

/// The reader's inbox rows about looking after apps that still hold.
pub fn notices(tx: &mut Tx<'_>, user: &User, org: &str) -> MiniResult<Vec<Value>> {
    let mut out = Vec::new();
    for (package, sender, mut row) in tx.app_notices(org, &user.id)? {
        let Ok(k) = read(tx, user, &package, org) else { continue };
        let offer = tx.app_offer(&package)?;
        let retired = tx.app_retired(org, &package)?;
        let mut body = String::new();
        let holds = match row["kind"].as_str().unwrap_or_default() {
            OFFER => match &offer {
                Some(o) if o.to == user.id && retired.is_none() && offer_stands(tx, &k, o)? => {
                    body = o.note.clone();
                    true
                }
                _ => false,
            },
            PASSED => k.app.publisher_user_id == sender && seen_in(tx, user, org, &package)?,
            GIVEN => k.owner,
            DECLINED => offer.is_none() && retired.is_none() && k.app.publisher_user_id != sender && k.may_pass(),
            // Somebody is asked, or it is retired: nothing waits on the reader.
            ALONE => !k.owner_here && offer.is_none() && retired.is_none() && k.admin_may_pass(),
            RETIRED => match retired_json(tx, user, org, &package)? {
                Some(r) if seen_in(tx, user, org, &package)? => {
                    body = r["reason"].as_str().unwrap_or_default().to_string();
                    if !r["instead"].is_null() {
                        row["instead"] = r["instead"].clone();
                    }
                    true
                }
                _ => false,
            },
            _ => false,
        };
        if !holds {
            continue;
        }
        let (workspace, project) = match k.places.first() {
            Some((ScopeKind::Workspace, id)) => (id.clone(), None),
            Some((ScopeKind::Project, Some(id))) => (tx.project_by_id(id)?.map(|p| p.workspace_id), Some(id.clone())),
            _ => (None, None),
        };
        row["title"] = json!(k.app.name);
        row["body"] = json!(body);
        row["workspaceId"] = json!(workspace);
        row["projectId"] = json!(project);
        out.push(row);
    }
    Ok(out)
}
