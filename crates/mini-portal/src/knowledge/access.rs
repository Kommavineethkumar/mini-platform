//! `ACCESS` files and who may do what in a folder: parsing the file, turning folder names into ids, and the check every
//! read, proposal and approval goes through. Nothing here does I/O or runs a program; a wrong answer is a leak, so every
//! doubt (a fault in the file, an unknown scope, no membership) answers no.

use super::layout::Place;
use crate::model::{OrgRole, ProjectRole, WsRole};
use crate::perm::{allowed, collab_role, OrgPolicy, Perm, Roles, TargetKind};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// The most names one line of an `ACCESS` file may carry.
const MAX_NAMES_PER_LINE: usize = 64;
/// The roles `role:<role>` may name (the values of [`collab_role`]).
const ROLE_NAMES: [&str; 8] = [
    "owner",
    "admin",
    "manager",
    "developer",
    "approver",
    "member",
    "guest",
    "viewer",
];
/// The values `share` may take.
const SHARE_VALUES: [&str; 2] = ["client", "portal"];

/// A name as written in an `ACCESS` file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Name {
    Org,
    Workspace(String),
    /// `<project>` or `<workspace>/<project>`, folder names.
    Project(String),
    /// Lower-case.
    Email(String),
    Role(String),
}

/// What an `ACCESS` file says; a line that is absent is `None`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AccessFile {
    pub read: Option<Vec<Name>>,
    pub propose: Option<Vec<Name>>,
    pub approve: Option<Vec<Name>>,
    pub share: Option<String>,
}

fn parse_name(word: &str) -> Option<Name> {
    if word == "org" {
        return Some(Name::Org);
    }
    if let Some((kind, rest)) = word.split_once(':') {
        return match kind {
            "workspace" if !rest.is_empty() && !rest.contains('/') => {
                Some(Name::Workspace(rest.to_string()))
            }
            "project" if rest.split('/').count() <= 2 && rest.split('/').all(|p| !p.is_empty()) => {
                Some(Name::Project(rest.to_string()))
            }
            "role" if ROLE_NAMES.contains(&rest) => Some(Name::Role(rest.to_string())),
            _ => None,
        };
    }
    match word.split_once('@') {
        Some((user, host)) if !user.is_empty() && !host.is_empty() && !host.contains('@') => {
            Some(Name::Email(word.to_lowercase()))
        }
        _ => None,
    }
}

/// Parses an `ACCESS` file. Every error names the line it is on and says what is wrong, never what the line holds.
pub fn parse(text: &str) -> Result<AccessFile, String> {
    if text.len() > super::MAX_ACCESS_BYTES {
        return Err(format!(
            "the file is larger than {} KB",
            super::MAX_ACCESS_BYTES / 1024
        ));
    }
    let mut file = AccessFile::default();
    for (i, raw) in text.lines().enumerate() {
        let n = i + 1;
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut words = line.split_whitespace();
        let keyword = words.next().unwrap_or_default();
        let args: Vec<&str> = words.collect();
        if keyword == "share" {
            if file.share.is_some() {
                return Err(format!("line {n}: share given twice"));
            }
            match args.as_slice() {
                [v] if SHARE_VALUES.contains(v) => file.share = Some((*v).to_string()),
                [_] => return Err(format!("line {n}: share must be client or portal")),
                _ => return Err(format!("line {n}: share takes exactly one value")),
            }
            continue;
        }
        let slot = match keyword {
            "read" => &mut file.read,
            "propose" => &mut file.propose,
            "approve" => &mut file.approve,
            _ => return Err(format!("line {n}: unknown keyword")),
        };
        if slot.is_some() {
            return Err(format!("line {n}: keyword given twice"));
        }
        if args.is_empty() {
            return Err(format!("line {n}: no names"));
        }
        if args.len() > MAX_NAMES_PER_LINE {
            return Err(format!("line {n}: more than {MAX_NAMES_PER_LINE} names"));
        }
        let mut names = Vec::with_capacity(args.len());
        for word in args {
            names.push(parse_name(word).ok_or_else(|| format!("line {n}: not a valid name"))?);
        }
        *slot = Some(names);
    }
    Ok(file)
}

/// A name with folder names turned into ids (and the email lower-cased); what is stored per folder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "k", content = "v", rename_all = "lowercase")]
pub enum Who {
    /// The layout's own answer for the folder (see [`can`]).
    Default,
    Org,
    Workspace(String),
    Project(String),
    Email(String),
    /// The caller's effective role (`collab_role`) in the workspace or project the folder belongs to, so the caller
    /// must be able to see that workspace or project; in `org/` it is their org role.
    Role(String),
}

/// The rules for one folder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rules {
    pub read: Vec<Who>,
    pub propose: Vec<Who>,
    pub approve: Vec<Who>,
    pub share: String,
}

impl Rules {
    /// The rules of a folder with no `ACCESS` file above it.
    pub fn layout_default() -> Rules {
        Rules {
            read: vec![Who::Default],
            propose: vec![Who::Default],
            approve: vec![Who::Default],
            share: "portal".into(),
        }
    }
}

/// Folder name(s) to id, for the organisation being resolved.
#[derive(Debug, Clone, Default)]
pub struct Ids {
    pub workspaces: HashMap<String, String>,
    /// Keyed by (workspace folder, project folder).
    pub projects: HashMap<(String, String), String>,
}

fn resolve_name(name: &Name, here: Option<&Place>, ids: &Ids) -> Result<Who, String> {
    Ok(match name {
        Name::Org => Who::Org,
        Name::Email(e) => Who::Email(e.to_lowercase()),
        Name::Role(r) => Who::Role(r.clone()),
        Name::Workspace(w) => Who::Workspace(
            ids.workspaces
                .get(w)
                .cloned()
                .ok_or("unknown workspace folder")?,
        ),
        Name::Project(p) => {
            let (ws, project) = match p.split_once('/') {
                Some((w, p)) => (w, p),
                None => match here {
                    Some(Place::Workspace { ws }) | Some(Place::Project { ws, .. }) => {
                        (ws.as_str(), p.as_str())
                    }
                    _ => return Err("a project name needs its workspace here".into()),
                },
            };
            Who::Project(
                ids.projects
                    .get(&(ws.to_string(), project.to_string()))
                    .cloned()
                    .ok_or("unknown project folder")?,
            )
        }
    })
}

fn resolve_list(names: &[Name], here: Option<&Place>, ids: &Ids) -> Result<Vec<Who>, String> {
    names.iter().map(|n| resolve_name(n, here, ids)).collect()
}

/// Turns a parsed file into the rules for the folder at `here`. A line that is absent means the layout's answer
/// (`Default`), except `propose`, which follows `read`.
pub fn resolve(file: &AccessFile, here: Option<&Place>, ids: &Ids) -> Result<Rules, String> {
    let read = file
        .read
        .as_deref()
        .map(|n| resolve_list(n, here, ids))
        .transpose()?;
    let propose = match &file.propose {
        Some(n) => Some(resolve_list(n, here, ids)?),
        None => read.clone(),
    };
    let approve = file
        .approve
        .as_deref()
        .map(|n| resolve_list(n, here, ids))
        .transpose()?;
    let default = || vec![Who::Default];
    Ok(Rules {
        read: read.unwrap_or_else(default),
        propose: propose.unwrap_or_else(default),
        approve: approve.unwrap_or_else(default),
        share: file.share.clone().unwrap_or_else(|| "portal".into()),
    })
}

/// What kind of folder this is, for the permission check. (Not `mini_contract::ScopeKind`.)
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScopeKind {
    Org,
    Workspace,
    Project,
    /// A folder outside the layout: only org owners and operators get in.
    None,
}

/// A folder as the check sees it: where it sits, its rules, and whether its `ACCESS` file could be used.
#[derive(Debug, Clone)]
pub struct Folder {
    pub scope: ScopeKind,
    pub ws_id: Option<String>,
    pub project_id: Option<String>,
    pub rules: Rules,
    pub fault: bool,
}

/// One user's standing in the organisation.
#[derive(Debug, Clone)]
pub struct Caller {
    pub user_id: String,
    pub email: String,
    pub is_operator: bool,
    pub org: Option<OrgRole>,
    pub policy: OrgPolicy,
    pub ws: HashMap<String, WsRole>,
    pub project: HashMap<String, ProjectRole>,
}

#[derive(Debug, Clone, Copy)]
pub enum Act {
    Read,
    Propose,
    Approve,
}

fn roles(c: &Caller, target: TargetKind, ws_id: Option<&str>, project_id: Option<&str>) -> Roles {
    Roles {
        user_id: c.user_id.clone(),
        is_operator: c.is_operator,
        org: c.org,
        workspace: ws_id.and_then(|id| c.ws.get(id)).copied(),
        project: project_id.and_then(|id| c.project.get(id)).copied(),
        policy: c.policy,
        target,
        own_user_scope: false,
    }
}

fn is_non_guest_member(c: &Caller) -> bool {
    c.org.is_some_and(|r| r != OrgRole::Guest)
}

/// May `c` do `act` in folder `f`? Decided in this order, the first that decides stopping the rest:
/// no membership at all is no; an operator or org owner is yes; a faulty `ACCESS` file or a folder outside the layout
/// is no; otherwise any name in the folder's list for `act` that matches the caller is yes.
pub fn can(c: &Caller, f: &Folder, act: Act) -> bool {
    if !c.is_operator && c.org.is_none() {
        return false;
    }
    if c.is_operator || c.org == Some(OrgRole::Owner) {
        return true;
    }
    if f.fault {
        return false;
    }
    let target = match f.scope {
        ScopeKind::Org => TargetKind::Org,
        ScopeKind::Workspace => TargetKind::Workspace,
        ScopeKind::Project => TargetKind::Project,
        ScopeKind::None => return false,
    };
    let here = roles(c, target, f.ws_id.as_deref(), f.project_id.as_deref());
    let list = match act {
        Act::Read => &f.rules.read,
        Act::Propose => &f.rules.propose,
        Act::Approve => &f.rules.approve,
    };
    list.iter().any(|who| matches(c, f, &here, act, who))
}

fn matches(c: &Caller, f: &Folder, here: &Roles, act: Act, who: &Who) -> bool {
    match who {
        Who::Default => match act {
            Act::Read | Act::Propose => match f.scope {
                ScopeKind::Org => is_non_guest_member(c),
                ScopeKind::Workspace => allowed(here, Perm::ViewWorkspace),
                ScopeKind::Project => allowed(here, Perm::ViewProject),
                ScopeKind::None => false,
            },
            Act::Approve => match collab_role(here) {
                "owner" | "admin" => true,
                "manager" => f.scope == ScopeKind::Project,
                _ => false,
            },
        },
        Who::Org => is_non_guest_member(c),
        Who::Workspace(id) => allowed(
            &roles(c, TargetKind::Workspace, Some(id), None),
            Perm::ViewWorkspace,
        ),
        Who::Project(id) => allowed(
            &roles(c, TargetKind::Project, None, Some(id)),
            Perm::ViewProject,
        ),
        Who::Email(e) => c.email.to_lowercase() == e.to_lowercase(),
        Who::Role(r) => {
            let inside = match f.scope {
                ScopeKind::Org => true,
                ScopeKind::Workspace => allowed(here, Perm::ViewWorkspace),
                ScopeKind::Project => allowed(here, Perm::ViewProject),
                ScopeKind::None => false,
            };
            inside && collab_role(here) == r
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::knowledge::layout::Place;
    use crate::model::{OrgRole, ProjectRole, WsRole};
    use crate::perm::OrgPolicy;
    use std::collections::HashMap;

    fn err_line(text: &str, line: usize) {
        let e = parse(text).expect_err(text);
        assert!(e.contains(&format!("line {line}")), "{text:?} -> {e}");
    }

    #[test]
    fn parses_the_spec_example() {
        let f = parse(
            "# engineering workspace\n\nread      workspace:engineering\npropose   workspace:engineering\n\
             approve   Priya@Acme.test  role:admin\nshare     portal\n",
        )
        .unwrap();
        assert_eq!(f.read, Some(vec![Name::Workspace("engineering".into())]));
        assert_eq!(f.propose, Some(vec![Name::Workspace("engineering".into())]));
        assert_eq!(
            f.approve,
            Some(vec![
                Name::Email("priya@acme.test".into()),
                Name::Role("admin".into())
            ])
        );
        assert_eq!(f.share, Some("portal".into()));
    }

    #[test]
    fn parses_project_with_workspace_and_org() {
        let f = parse("read project:engineering/billing-api org").unwrap();
        assert_eq!(
            f.read,
            Some(vec![
                Name::Project("engineering/billing-api".into()),
                Name::Org
            ])
        );
    }

    #[test]
    fn empty_and_comment_only_files_parse_to_nothing() {
        for t in ["", "   \n\n", "# only\n# comments\n"] {
            assert_eq!(parse(t).unwrap(), AccessFile::default());
        }
    }

    #[test]
    fn parse_errors_name_the_line() {
        err_line("# c\nwrite x", 2);
        err_line("read org\nread org", 2);
        err_line("share public", 1);
        err_line("\nshare portal client", 2);
        err_line("share", 1);
        err_line("read", 1);
        err_line("read team:x", 1);
        err_line("read role:boss", 1);
        err_line("read workspace:", 1);
        err_line("read project:", 1);
        err_line("read project:a/b/c", 1);
        err_line("read not-a-name", 1);
        err_line("read @acme.test", 1);
        let many = format!("read {}", vec!["org"; 65].join(" "));
        err_line(&many, 1);
        assert!(parse(&format!("read {}", vec!["org"; 64].join(" "))).is_ok());
        let big = format!("# {}\n", "x".repeat(crate::knowledge::MAX_ACCESS_BYTES));
        assert!(parse(&big).is_err());
    }

    #[test]
    fn parse_never_panics_on_odd_input() {
        for t in [
            "\u{feff}read org",
            "read ünï@cödé.test",
            "read \u{0}",
            "\r\n\r\n",
            "read\u{a0}org",
            &"a".repeat(10_000),
        ] {
            let _ = parse(t);
        }
    }

    #[test]
    fn errors_do_not_echo_the_text() {
        let e = parse("read secret-token:abc").unwrap_err();
        assert!(!e.contains("secret-token"), "{e}");
    }

    fn ids() -> Ids {
        let mut i = Ids::default();
        i.workspaces.insert("engineering".into(), "w1".into());
        i.projects
            .insert(("engineering".into(), "billing-api".into()), "p1".into());
        i
    }

    fn who(text: &str, here: Option<&Place>) -> Result<Rules, String> {
        resolve(&parse(text).unwrap(), here, &ids())
    }

    #[test]
    fn resolve_maps_folder_names_to_ids() {
        let r = who("read workspace:engineering", None).unwrap();
        assert_eq!(r.read, vec![Who::Workspace("w1".into())]);
        let here = Place::Workspace {
            ws: "engineering".into(),
        };
        let r = who("read project:billing-api", Some(&here)).unwrap();
        assert_eq!(r.read, vec![Who::Project("p1".into())]);
        let r = who("read project:engineering/billing-api", Some(&Place::Org)).unwrap();
        assert_eq!(r.read, vec![Who::Project("p1".into())]);
        let here = Place::Project {
            ws: "engineering".into(),
            project: "billing-api".into(),
        };
        assert_eq!(
            who("read project:billing-api", Some(&here)).unwrap().read,
            vec![Who::Project("p1".into())]
        );
    }

    #[test]
    fn resolve_refuses_what_it_cannot_place() {
        assert!(who("read project:billing-api", Some(&Place::Org)).is_err());
        assert!(who("read project:billing-api", None).is_err());
        assert!(who("read workspace:nope", None).is_err());
        let here = Place::Workspace {
            ws: "engineering".into(),
        };
        assert!(who("read project:nope", Some(&here)).is_err());
    }

    #[test]
    fn resolve_fills_the_defaults() {
        let r = who("approve role:admin", None).unwrap();
        assert_eq!(r.read, vec![Who::Default]);
        assert_eq!(r.propose, vec![Who::Default]);
        assert_eq!(r.approve, vec![Who::Role("admin".into())]);
        assert_eq!(r.share, "portal");
        assert_eq!(who("", None).unwrap(), Rules::layout_default());
        let r = who("read org", None).unwrap();
        assert_eq!(r.propose, vec![Who::Org]);
        assert_eq!(r.approve, vec![Who::Default]);
        let r = who("propose org", None).unwrap();
        assert_eq!(r.read, vec![Who::Default]);
        assert_eq!(r.propose, vec![Who::Org]);
    }

    #[test]
    fn who_serialises_with_tag_and_content() {
        assert_eq!(
            serde_json::to_string(&Who::Default).unwrap(),
            r#"{"k":"default"}"#
        );
        assert_eq!(
            serde_json::to_string(&Who::Workspace("w1".into())).unwrap(),
            r#"{"k":"workspace","v":"w1"}"#
        );
    }

    fn caller(org: Option<OrgRole>) -> Caller {
        Caller {
            user_id: "u1".into(),
            email: "Dev@Acme.Test".into(),
            is_operator: false,
            org,
            policy: OrgPolicy::default(),
            ws: HashMap::new(),
            project: HashMap::new(),
        }
    }

    fn folder(scope: ScopeKind, ws: Option<&str>, project: Option<&str>) -> Folder {
        Folder {
            scope,
            ws_id: ws.map(Into::into),
            project_id: project.map(Into::into),
            rules: Rules::layout_default(),
            fault: false,
        }
    }

    fn acts() -> [Act; 3] {
        [Act::Read, Act::Propose, Act::Approve]
    }

    #[test]
    fn layout_defaults() {
        let mut c = caller(Some(OrgRole::Member));
        c.ws.insert("w1".into(), WsRole::Member);
        let org = folder(ScopeKind::Org, None, None);
        assert!(can(&c, &org, Act::Read));
        assert!(can(&c, &org, Act::Propose));
        assert!(!can(&c, &org, Act::Approve));
        let w1 = folder(ScopeKind::Workspace, Some("w1"), None);
        assert!(can(&c, &w1, Act::Read));
        assert!(!can(&c, &w1, Act::Approve));
        let w2 = folder(ScopeKind::Workspace, Some("w2"), None);
        assert!(!can(&c, &w2, Act::Read));
    }

    #[test]
    fn workspace_admin_and_project_manager_approve() {
        let mut c = caller(Some(OrgRole::Member));
        c.ws.insert("w1".into(), WsRole::Admin);
        let w1 = folder(ScopeKind::Workspace, Some("w1"), None);
        let p1 = folder(ScopeKind::Project, Some("w1"), Some("p1"));
        assert!(can(&c, &w1, Act::Approve));
        assert!(can(&c, &p1, Act::Approve));
        assert!(!can(&c, &folder(ScopeKind::Org, None, None), Act::Approve));

        let mut m = caller(Some(OrgRole::Member));
        m.project.insert("p1".into(), ProjectRole::Manager);
        assert!(can(&m, &p1, Act::Approve));
        assert!(!can(&m, &w1, Act::Approve));
        assert!(!can(
            &m,
            &folder(ScopeKind::Project, Some("w1"), Some("p2")),
            Act::Approve
        ));
    }

    #[test]
    fn owner_passes_everywhere_even_faults() {
        let c = caller(Some(OrgRole::Owner));
        let mut f = folder(ScopeKind::None, None, None);
        f.fault = true;
        for a in acts() {
            assert!(can(&c, &f, a));
            assert!(can(&c, &folder(ScopeKind::Org, None, None), a));
        }
        let mut op = caller(None);
        op.is_operator = true;
        for a in acts() {
            assert!(can(&op, &f, a));
        }
    }

    #[test]
    fn admin_is_closed_out_of_faults_and_unknown_scopes() {
        let c = caller(Some(OrgRole::Admin));
        let mut faulty = folder(ScopeKind::Org, None, None);
        faulty.fault = true;
        let none = folder(ScopeKind::None, None, None);
        for a in acts() {
            assert!(!can(&c, &faulty, a));
            assert!(!can(&c, &none, a));
        }
        assert!(can(&c, &folder(ScopeKind::Org, None, None), Act::Approve));
    }

    #[test]
    fn a_stranger_gets_nothing() {
        let c = caller(None);
        let mut f = folder(ScopeKind::Org, None, None);
        f.rules.read = vec![
            Who::Role("viewer".into()),
            Who::Email("dev@acme.test".into()),
            Who::Org,
            Who::Default,
        ];
        for a in acts() {
            assert!(!can(&c, &f, a));
        }
    }

    #[test]
    fn guests_read_only_where_they_are_let_in() {
        let mut c = caller(Some(OrgRole::Guest));
        c.ws.insert("w1".into(), WsRole::Member);
        assert!(can(
            &c,
            &folder(ScopeKind::Workspace, Some("w1"), None),
            Act::Read
        ));
        let mut org = folder(ScopeKind::Org, None, None);
        assert!(!can(&c, &org, Act::Read));
        org.rules.read = vec![Who::Org];
        assert!(!can(&c, &org, Act::Read));
        org.rules.read = vec![Who::Role("guest".into())];
        assert!(can(&c, &org, Act::Read));
        org.rules.read = vec![Who::Email("dev@acme.test".into())];
        assert!(can(&c, &org, Act::Read));
        org.rules.read = vec![Who::Email("other@acme.test".into())];
        assert!(!can(&c, &org, Act::Read));
    }

    #[test]
    fn email_ignores_case_on_both_sides() {
        let c = caller(Some(OrgRole::Member));
        let mut f = folder(ScopeKind::Org, None, None);
        f.rules.read = vec![Who::Email("DEV@ACME.TEST".into())];
        assert!(can(&c, &f, Act::Read));
    }

    #[test]
    fn named_workspace_and_project_rules_use_membership() {
        let mut c = caller(Some(OrgRole::Member));
        c.ws.insert("w1".into(), WsRole::Member);
        c.project.insert("p1".into(), ProjectRole::Member);
        let mut f = folder(ScopeKind::Org, None, None);
        f.rules.read = vec![Who::Workspace("w1".into())];
        assert!(can(&c, &f, Act::Read));
        f.rules.read = vec![Who::Workspace("w2".into())];
        assert!(!can(&c, &f, Act::Read));
        f.rules.read = vec![Who::Project("p1".into())];
        assert!(can(&c, &f, Act::Read));
        f.rules.read = vec![Who::Project("p2".into())];
        assert!(!can(&c, &f, Act::Read));
        f.rules.approve = vec![Who::Role("member".into())];
        assert!(can(&c, &f, Act::Approve));
        f.rules.approve = vec![Who::Role("admin".into())];
        assert!(!can(&c, &f, Act::Approve));
    }

    #[test]
    fn role_rule_needs_the_caller_inside_the_workspace() {
        let w2 = folder(ScopeKind::Workspace, Some("w2"), None);
        let mut f = w2.clone();
        f.rules.read = vec![Who::Role("member".into())];
        let mut c = caller(Some(OrgRole::Member));
        assert!(!can(&c, &f, Act::Read));
        c.ws.insert("w2".into(), WsRole::Member);
        assert!(can(&c, &f, Act::Read));

        f.rules.read = vec![Who::Role("guest".into())];
        let mut g = caller(Some(OrgRole::Guest));
        assert!(!can(&g, &f, Act::Read));
        g.ws.insert("w2".into(), WsRole::Member);
        assert!(
            can(&g, &f, Act::Read),
            "a guest inside a workspace reports guest"
        );
    }

    #[test]
    fn role_rule_needs_the_caller_inside_the_project() {
        let mut f = folder(ScopeKind::Project, Some("w2"), Some("p2"));
        f.rules.read = vec![Who::Role("member".into())];
        let mut c = caller(Some(OrgRole::Member));
        assert!(!can(&c, &f, Act::Read));
        c.project.insert("p2".into(), ProjectRole::Member);
        assert!(can(&c, &f, Act::Read));

        f.rules.read = vec![Who::Role("guest".into())];
        let mut g = caller(Some(OrgRole::Guest));
        assert!(!can(&g, &f, Act::Read));
        g.project.insert("p2".into(), ProjectRole::Member);
        assert!(can(&g, &f, Act::Read));
    }

    #[test]
    fn role_rule_still_serves_admins_and_operators() {
        let mut f = folder(ScopeKind::Workspace, Some("w2"), None);
        f.rules.read = vec![Who::Role("admin".into())];
        assert!(can(&caller(Some(OrgRole::Admin)), &f, Act::Read));
        let mut p = folder(ScopeKind::Project, Some("w2"), Some("p2"));
        p.rules.read = vec![Who::Role("admin".into())];
        assert!(can(&caller(Some(OrgRole::Admin)), &p, Act::Read));
        let mut op = caller(None);
        op.is_operator = true;
        assert!(can(&op, &f, Act::Read));
    }
}
