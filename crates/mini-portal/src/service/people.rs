//! Company structure (docs/design/company-and-federation.md § 1): titles, reporting lines and the people directory.
//! Reporting lines live on `org_members` and grant no permission except the one `tasks.rs` reads (a manager may assign a
//! task to a report).

use super::*;
use std::collections::{HashMap, HashSet};

pub const TITLE_MAX: usize = 80;

/// Who reports to whom in one org: user id → manager id, for every member who is not removed.
pub struct ReportingLines(HashMap<String, String>);

impl ReportingLines {
    pub fn load(tx: &mut Tx<'_>, org_id: &str) -> MiniResult<Self> {
        Ok(Self(
            tx.org_members(org_id)?
                .into_iter()
                .filter(|(m, _)| m.status != MemberStatus::Removed)
                .filter_map(|(m, _)| m.manager_user_id.map(|mgr| (m.user_id, mgr)))
                .collect(),
        ))
    }

    /// The managers above `user`, nearest first. Stops at a repeat, so a cycle written before these rules cannot loop.
    pub fn chain_above(&self, user: &str) -> Vec<String> {
        let mut seen = HashSet::from([user.to_string()]);
        let mut out = Vec::new();
        let mut at = user;
        while let Some(next) = self.0.get(at) {
            if !seen.insert(next.clone()) {
                break;
            }
            out.push(next.clone());
            at = next;
        }
        out
    }

    /// Does `report` report to `manager`, directly or through others?
    pub fn reports_to(&self, report: &str, manager: &str) -> bool {
        report != manager && self.chain_above(report).iter().any(|m| m == manager)
    }

    pub fn direct_reports(&self, manager: &str) -> Vec<String> {
        let mut out: Vec<String> = self.0.iter().filter(|(_, m)| m.as_str() == manager).map(|(u, _)| u.clone()).collect();
        out.sort();
        out
    }
}

/// May `manager` hand work to `report` in `org_id`? Only while `report` reports to them (directly or not) and they are an
/// active member who is not a guest: a demotion to guest leaves the line on the chart but takes away what it granted.
pub fn manages(tx: &mut Tx<'_>, org_id: &str, manager: &str, report: &str) -> MiniResult<bool> {
    let can_manage = tx.org_member(org_id, manager)?.is_some_and(|m| m.status == MemberStatus::Active && m.role != OrgRole::Guest);
    Ok(can_manage && ReportingLines::load(tx, org_id)?.reports_to(report, manager))
}

fn clean_title(raw: &str) -> MiniResult<Option<String>> {
    let t = raw.trim();
    if t.chars().count() > TITLE_MAX || t.chars().any(char::is_control) {
        return Err(MiniError::invalid(format!("A title is at most {TITLE_MAX} characters, on one line.")));
    }
    Ok(Some(t.to_string()).filter(|t| !t.is_empty()))
}

fn name_of(tx: &mut Tx<'_>, id: &str) -> MiniResult<String> {
    Ok(tx.user_by_id(id)?.map(|u| u.name).unwrap_or_else(|| "Someone".into()))
}

/// Refuses `manager` for `member`: themselves, someone who is not an active member, a guest, or anyone below `member`
/// (a cycle).
fn check_manager(tx: &mut Tx<'_>, org_id: &str, member: &str, manager: &str) -> MiniResult<()> {
    if manager == member {
        return Err(MiniError::invalid("A person cannot be their own manager.").with_detail(json!({"code": "manager_self"})));
    }
    let Some(m) = tx.org_member(org_id, manager)?.filter(|m| m.status == MemberStatus::Active) else {
        return Err(MiniError::invalid("The manager must be an active member of this organisation."));
    };
    if m.role == OrgRole::Guest {
        return Err(MiniError::invalid("A guest cannot be anyone's manager.").with_detail(json!({"code": "manager_guest"})));
    }
    let above = ReportingLines::load(tx, org_id)?.chain_above(manager);
    if let Some(at) = above.iter().position(|m| m == member) {
        let (who, boss) = (name_of(tx, member)?, name_of(tx, manager)?);
        let mut through = Vec::new();
        for id in &above[..at] {
            through.push(name_of(tx, id)?);
        }
        let line = if through.is_empty() { String::new() } else { format!(" through {}", through.join(", ")) };
        let mut chain = vec![manager.to_string()];
        chain.extend(above[..=at].iter().cloned());
        return Err(MiniError::invalid(format!("{boss} reports to {who}{line}, so {who} cannot report to {boss}."))
            .with_detail(json!({"code": "manager_cycle", "chain": chain})));
    }
    Ok(())
}

pub(super) fn member_json(m: &OrgMember, u: &User, full: bool) -> Value {
    let mut v = json!({
        "userId": u.id, "email": u.email, "name": u.name, "role": m.role, "status": m.status,
        "joinedAt": m.joined_at, "offboardAt": m.offboard_at, "transferTo": m.transfer_to,
    });
    if full {
        v["title"] = json!(m.title);
        v["managerUserId"] = json!(m.manager_user_id);
    }
    v
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MemberPatch {
    #[serde(default)]
    pub role: Option<String>,
    /// The role `role` was chosen in place of (`still_their_role`).
    #[serde(default)]
    pub from: Option<String>,
    #[serde(default, deserialize_with = "double_option")]
    pub title: Option<Option<String>>,
    #[serde(default, deserialize_with = "double_option")]
    pub manager_user_id: Option<Option<String>>,
}

/// `PATCH /orgs/{o}/members/{u}`: role and manager for org owners and admins; a title for them or for the person themself.
pub fn patch_member(tx: &mut Tx<'_>, user: &User, key: &str, member_id: &str, p: MemberPatch) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    let target = Target::Org(org.id.clone());
    perm::require(tx, user, Perm::ReadOrg, &target)?;
    let own_title_only = member_id == user.id && p.role.is_none() && p.manager_user_id.is_none();
    if !own_title_only {
        perm::require(tx, user, Perm::ManageMembers, &target)?;
    }
    if let Some(role) = &p.role {
        let now = tx.org_member(&org.id, member_id)?.map(|m| m.role);
        super::still_their_role(p.from.as_deref().map(Some), now.as_ref().map(|r| r.as_str()))?;
        super::orgs::set_member_role(tx, user, &org.id, member_id, role)?;
    }
    let mut m = tx
        .org_member(&org.id, member_id)?
        .filter(|m| m.status != MemberStatus::Removed)
        .ok_or_else(|| MiniError::not_found("Member not found."))?;
    let before = (m.title.clone(), m.manager_user_id.clone());
    if let Some(title) = p.title {
        m.title = match title {
            Some(t) => clean_title(&t)?,
            None => None,
        };
    }
    if let Some(manager) = p.manager_user_id {
        let manager = manager.filter(|id| !id.trim().is_empty());
        if let Some(id) = &manager {
            check_manager(tx, &org.id, member_id, id)?;
        }
        m.manager_user_id = manager;
    }
    if (m.title.clone(), m.manager_user_id.clone()) != before {
        tx.upsert_org_member(&m)?;
        audit(
            tx,
            Some(&org.id),
            Some(user),
            "member.update",
            "user",
            member_id,
            json!({"title": m.title, "managerUserId": m.manager_user_id, "from": {"title": before.0, "managerUserId": before.1}}),
        )?;
    }
    let u = find_user(tx, member_id)?;
    Ok(json!({"member": member_json(&m, &u, true)}))
}

pub const PEOPLE_PAGE_DEFAULT: usize = 200;
pub const PEOPLE_PAGE_MAX: usize = 500;

/// `GET /orgs/{o}/people`: the active members, ordered by user id and paged by the last id seen, with what an org chart
/// needs. Teams are the workspaces the caller can see. Guests get names only.
pub fn list_people(
    tx: &mut Tx<'_>,
    user: &User,
    key: &str,
    q: Option<&str>,
    cursor: Option<&str>,
    limit: Option<usize>,
) -> MiniResult<Value> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let full = user.is_operator || tx.org_member(&org.id, &user.id)?.is_some_and(|m| m.role != OrgRole::Guest);
    let limit = limit.unwrap_or(PEOPLE_PAGE_DEFAULT).clamp(1, PEOPLE_PAGE_MAX);
    let q = q.map(|s| s.trim().to_lowercase()).filter(|s| !s.is_empty());
    let finder = match &q {
        Some(q) if full => Some(super::profiles::Finder::new(tx, &org.id, q)?),
        _ => None,
    };
    let mut active: Vec<(OrgMember, User)> =
        tx.org_members(&org.id)?.into_iter().filter(|(m, _)| m.status == MemberStatus::Active).collect();
    active.sort_by(|a, b| a.1.id.cmp(&b.1.id));
    let mut reports: HashMap<String, usize> = HashMap::new();
    for (m, _) in &active {
        if let Some(mgr) = &m.manager_user_id {
            *reports.entry(mgr.clone()).or_default() += 1;
        }
    }
    let mut teams: HashMap<String, Vec<Value>> = HashMap::new();
    if full {
        for w in tx.workspaces_for_org(&org.id)? {
            if !perm::can(tx, user, Perm::ViewWorkspace, &Target::Workspace(w.id.clone()))? {
                continue;
            }
            for sm in tx.scope_members(MemberScope::Workspace, &w.id)? {
                let lead = w.lead_user_id.as_deref() == Some(sm.user_id.as_str());
                teams.entry(sm.user_id).or_default().push(json!({"workspaceId": w.id, "name": w.name, "role": sm.role, "lead": lead}));
            }
        }
    }
    // A guest finds people by name. Anybody else also by title, and by what people say they can help with or speak.
    let matches = |m: &OrgMember, u: &User| match (&finder, &q) {
        (Some(f), _) => f.find(m, u).is_some(),
        (None, Some(q)) => u.name.to_lowercase().contains(q.as_str()),
        (None, None) => true,
    };
    let mut page: Vec<&(OrgMember, User)> = active
        .iter()
        .filter(|(_, u)| cursor.is_none_or(|c| u.id.as_str() > c))
        .filter(|(m, u)| matches(m, u))
        .take(limit + 1)
        .collect();
    let next = (page.len() > limit).then(|| page[limit - 1].1.id.clone());
    page.truncate(limit);
    let people: Vec<Value> = page
        .into_iter()
        .map(|(m, u)| {
            if !full {
                return json!({"userId": u.id, "name": u.name});
            }
            let mut v = json!({
                "userId": u.id, "name": u.name, "email": u.email, "role": m.role, "title": m.title,
                "managerUserId": m.manager_user_id, "reports": reports.get(&u.id).copied().unwrap_or(0),
                "teams": teams.remove(&u.id).unwrap_or_default(),
            });
            if let Some(found) = finder.as_ref().and_then(|f| f.find(m, u)).flatten() {
                v["found"] = found.to_json();
            }
            v
        })
        .collect();
    Ok(json!({"people": people, "nextCursor": next}))
}

/// The person `m` leaves the org: whoever reported to them now reports to their manager (or to nobody), and their own
/// line is dropped. Derived from the rows as they are, so it is safe to run again.
pub fn leave_reporting_line(tx: &mut Tx<'_>, actor: Option<&User>, m: &mut OrgMember) -> MiniResult<()> {
    let mut next = m.manager_user_id.take();
    if let Some(id) = &next {
        if !tx.org_member(&m.org_id, id)?.is_some_and(|x| x.status != MemberStatus::Removed) {
            next = None;
        }
    }
    let mut moved = Vec::new();
    for (mut r, _) in tx.org_members(&m.org_id)? {
        if r.status == MemberStatus::Removed || r.manager_user_id.as_deref() != Some(m.user_id.as_str()) {
            continue;
        }
        r.manager_user_id = next.clone().filter(|n| *n != r.user_id);
        tx.upsert_org_member(&r)?;
        moved.push(r.user_id);
    }
    if !moved.is_empty() {
        audit(
            tx,
            Some(&m.org_id),
            actor,
            "member.reports",
            "user",
            &m.user_id,
            json!({"reports": moved, "to": next}),
        )?;
    }
    Ok(())
}

/// `user`'s status in `org_id` while they are still in it: active, or offboarding that is scheduled but not final.
fn still_in_org(tx: &mut Tx<'_>, org_id: &str, user: &str) -> MiniResult<Option<MemberStatus>> {
    Ok(tx.org_member(org_id, user)?.map(|m| m.status).filter(|s| *s != MemberStatus::Removed))
}

/// Leads follow membership: a workspace's lead who is no longer one of its members, and a project's lead who can no
/// longer see the project, are cleared. `left_project` names people just taken off a project: its lead role goes with
/// them even when the workspace still lets them see it. Someone whose offboarding is scheduled keeps their leads (they
/// have no permissions meanwhile, so sight is not asked) until the offboarding is final and this runs again. Reads the
/// rows as they are, so a repeat is a no-op.
pub fn drop_stale_leads(
    tx: &mut Tx<'_>,
    actor: Option<&User>,
    ws_id: &str,
    left_project: Option<(&str, &[String])>,
) -> MiniResult<()> {
    let Some(mut w) = tx.workspace_by_id(ws_id)? else {
        return Ok(());
    };
    if let Some(lead) = w.lead_user_id.clone() {
        let member = still_in_org(tx, &w.org_id, &lead)?.is_some();
        if !member || tx.scope_member_role(MemberScope::Workspace, ws_id, &lead)?.is_none() {
            w.lead_user_id = None;
            tx.update_workspace(&w)?;
            audit(tx, Some(&w.org_id), actor, "workspace.update", "workspace", &w.id,
                json!({"name": w.name, "workspaceId": w.id, "leadUserId": null, "leadLeft": lead}))?;
        }
    }
    for mut p in tx.projects_for_workspace(ws_id)? {
        let Some(lead) = p.lead_user_id.clone() else {
            continue;
        };
        let taken_off = left_project.is_some_and(|(id, users)| id == p.id && users.contains(&lead));
        let sees = !taken_off
            && match (still_in_org(tx, &p.org_id, &lead)?, tx.user_by_id(&lead)?) {
                (Some(MemberStatus::Offboarding), Some(_)) => true,
                (_, Some(u)) => perm::can(tx, &u, Perm::ViewProject, &Target::Project(p.id.clone()))?,
                (_, None) => false,
            };
        if !sees {
            p.lead_user_id = None;
            tx.update_project(&p)?;
            audit(tx, Some(&p.org_id), actor, "project.update", "project", &p.id,
                json!({"name": p.name, "workspaceId": p.workspace_id, "projectId": p.id, "leadUserId": null, "leadLeft": lead}))?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lines(pairs: &[(&str, &str)]) -> ReportingLines {
        ReportingLines(pairs.iter().map(|(u, m)| (u.to_string(), m.to_string())).collect())
    }

    #[test]
    fn the_chain_walks_up_and_stops_at_a_repeat() {
        let l = lines(&[("c", "b"), ("b", "a")]);
        assert_eq!(l.chain_above("c"), vec!["b", "a"]);
        assert!(l.reports_to("c", "a") && l.reports_to("c", "b") && !l.reports_to("a", "c") && !l.reports_to("a", "a"));
        assert_eq!(l.direct_reports("b"), vec!["c"]);
        let looped = lines(&[("a", "b"), ("b", "c"), ("c", "a")]);
        assert_eq!(looped.chain_above("a"), vec!["b", "c"]);
    }

    #[test]
    fn titles_are_trimmed_short_and_one_line() {
        assert_eq!(clean_title("  Staff engineer ").unwrap().as_deref(), Some("Staff engineer"));
        assert_eq!(clean_title("   ").unwrap(), None);
        assert!(clean_title(&"x".repeat(81)).is_err());
        assert!(clean_title(&"é".repeat(80)).is_ok());
        assert!(clean_title("two\nlines").is_err());
    }
}
