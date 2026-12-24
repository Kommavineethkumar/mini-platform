//! Reading an organisation's knowledge repository: the folder tree, one entry and search, as `GET
//! /orgs/{org}/knowledge/tree`, `/entries/{*path}` and `/search` answer them.
//!
//! Every answer is worked out from the caller's standing at the time of the call (organisation, workspace and project
//! roles) and the folder rules the indexer stored; nothing is kept between calls. Whether a folder may be read is
//! decided by `access::can` alone. An entry the caller may not read answers exactly as one that does not exist, and
//! search asks the store only for the folders the caller may read, so no result, snippet or count comes from any other.

use super::{audit, find_org};
use crate::knowledge::access::{self, Act, Caller, Folder, Rules, ScopeKind};
use crate::knowledge::indexer::SCOPE_NONE;
use crate::knowledge::layout::{self, FileKind};
use crate::knowledge::{MAX_QUERY_CHARS, SEARCH_LIMIT};
use crate::model::{MemberScope, MemberStatus, Org, ProjectRole, User, WsRole};
use crate::perm::{self, Perm, Target};
use crate::store::knowledge::{KnEntryHead, KnFolder, KnRepo};
use crate::store::Tx;
use mini_contract::{MiniError, MiniResult};
use serde_json::{json, Map, Value};
use std::collections::{BTreeSet, HashMap};

/// The audit action of reading an entry whose effective share is `portal`. Not an event: it reaches no stream.
pub const READ_ACTION: &str = "knowledge.entry.read";
const MAX_SEARCH_LIMIT: i64 = 50;
/// Words of a search past this many are dropped.
const MAX_QUERY_WORDS: usize = 8;
const SHARE_PORTAL: &str = "portal";

/// The one answer for an entry that is missing, may not be read, or is not an entry path at all.
fn not_found() -> MiniError {
    MiniError::not_found("Entry not found.")
}

/// The organisation, once the caller is known to be one of its members. Everything else comes after this.
fn read_org(tx: &mut Tx<'_>, user: &User, org_key: &str) -> MiniResult<Org> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadKnowledge, &Target::Org(org.id.clone()))?;
    Ok(org)
}

/// The user's standing in the organisation as it is now. Only an active membership counts, as in `perm::resolve`;
/// workspace and project roles are looked up only for a member or an operator.
pub fn caller(tx: &mut Tx<'_>, user: &User, org_id: &str) -> MiniResult<Caller> {
    let org = tx
        .org_member(org_id, &user.id)?
        .filter(|m| m.status == MemberStatus::Active)
        .map(|m| m.role);
    let mut ws = HashMap::new();
    let mut project = HashMap::new();
    if org.is_some() || user.is_operator {
        for (scope, id, role) in tx.kn_scope_roles(org_id, &user.id)? {
            match scope {
                MemberScope::Workspace => {
                    if let Ok(r) = WsRole::parse(&role) {
                        ws.insert(id, r);
                    }
                }
                MemberScope::Project => {
                    if let Ok(r) = ProjectRole::parse(&role) {
                        project.insert(id, r);
                    }
                }
            }
        }
    }
    Ok(Caller {
        user_id: user.id.clone(),
        email: user.email.clone(),
        is_operator: user.is_operator,
        org,
        policy: perm::org_policy(tx, org_id)?,
        ws,
        project,
    })
}

/// A stored folder row as the check sees it. Rules that cannot be read back are a fault, which closes the folder.
fn folder_of(row: &KnFolder) -> Folder {
    let scope = match row.scope_kind.as_str() {
        "org" => ScopeKind::Org,
        "workspace" => ScopeKind::Workspace,
        "project" => ScopeKind::Project,
        _ => ScopeKind::None,
    };
    let rules = serde_json::from_value::<Rules>(row.rules.clone());
    let fault = row.fault.is_some() || rules.is_err();
    let rules = rules.unwrap_or_else(|_| Rules {
        read: vec![],
        propose: vec![],
        approve: vec![],
        share: SHARE_PORTAL.into(),
    });
    Folder {
        scope,
        ws_id: row.ws_id.clone(),
        project_id: (scope == ScopeKind::Project)
            .then(|| row.scope_id.clone())
            .flatten(),
        rules,
        fault,
    }
}

/// The organisation's folders, with what the caller may do in each, as of this call.
struct View {
    caller: Caller,
    folders: HashMap<String, (KnFolder, Folder)>,
}

impl View {
    fn load(tx: &mut Tx<'_>, user: &User, org_id: &str) -> MiniResult<View> {
        let caller = caller(tx, user, org_id)?;
        let folders = tx
            .kn_folders(org_id)?
            .into_iter()
            .map(|row| {
                let f = folder_of(&row);
                (row.path.clone(), (row, f))
            })
            .collect();
        Ok(View { caller, folders })
    }

    fn can(&self, path: &str, act: Act) -> bool {
        self.folders
            .get(path)
            .is_some_and(|(_, f)| access::can(&self.caller, f, act))
    }

    /// The folders the caller may read, sorted.
    fn readable(&self) -> Vec<String> {
        let mut paths: Vec<String> = self
            .folders
            .iter()
            .filter(|(_, (_, f))| access::can(&self.caller, f, Act::Read))
            .map(|(p, _)| p.clone())
            .collect();
        paths.sort();
        paths
    }

    /// `portal` under `_captured`, else the entry's own, else its folder's.
    fn share(&self, head: &KnEntryHead) -> String {
        if layout::is_captured(&head.path) {
            return SHARE_PORTAL.into();
        }
        head.share
            .clone()
            .or_else(|| {
                self.folders
                    .get(&head.folder)
                    .map(|(_, f)| f.rules.share.clone())
            })
            .unwrap_or_else(|| SHARE_PORTAL.into())
    }

    fn head(&self, h: &KnEntryHead) -> Value {
        let state = if layout::is_captured(&h.path) {
            "captured"
        } else {
            "reviewed"
        };
        json!({
            "path": h.path,
            "title": h.title,
            "kind": h.kind,
            "share": self.share(h),
            "state": state,
            "pin": h.pin,
            "url": h.url,
            "author": h.author,
            "updatedAt": h.updated_at,
        })
    }
}

fn stamp(repo: &KnRepo) -> Value {
    json!({"commit": repo.indexed_commit, "syncedAt": repo.last_sync_at})
}

/// The folders directly below `path` that any folder row sits at or under, sorted. `path` is `""` for the root.
fn children(rows: impl Iterator<Item = String>, path: &str) -> BTreeSet<String> {
    rows.filter_map(|p| {
        let rest = if path.is_empty() {
            (!p.is_empty()).then_some(p.as_str())?
        } else {
            p.strip_prefix(path)?.strip_prefix('/')?
        };
        let name = rest.split('/').next()?;
        Some(if path.is_empty() {
            name.to_string()
        } else {
            format!("{path}/{name}")
        })
    })
    .collect()
}

/// True when `path` is `folder` or below it.
fn at_or_under(path: &str, folder: &str) -> bool {
    path.strip_prefix(folder)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

/// `(label, scope)` of a folder in the tree.
fn label_and_scope(
    tx: &mut Tx<'_>,
    org: &Org,
    path: &str,
    row: Option<&KnFolder>,
) -> MiniResult<(String, Value)> {
    let parts: Vec<&str> = path.split('/').collect();
    let name = parts.last().copied().unwrap_or_default().to_string();
    let scope_id = row
        .filter(|r| r.scope_kind != SCOPE_NONE)
        .and_then(|r| r.scope_id.clone());
    let found = match (parts.as_slice(), scope_id) {
        (["org"], _) => Some((
            "Organisation".to_string(),
            json!({"kind": "org", "id": org.id, "name": org.name}),
        )),
        (["workspaces"], _) => Some(("Workspaces".to_string(), Value::Null)),
        (["workspaces", _, "projects"], _) => Some(("Projects".to_string(), Value::Null)),
        (["workspaces", _], Some(id)) => tx
            .workspace_by_id(&id)?
            .filter(|w| w.org_id == org.id)
            .map(|w| {
                (
                    w.name.clone(),
                    json!({"kind": "workspace", "id": w.id, "name": w.name}),
                )
            }),
        (["workspaces", _, "projects", _], Some(id)) => tx
            .project_by_id(&id)?
            .filter(|p| p.org_id == org.id)
            .map(|p| {
                (
                    p.name.clone(),
                    json!({"kind": "project", "id": p.id, "name": p.name}),
                )
            }),
        _ => None,
    };
    Ok(found.unwrap_or((name, Value::Null)))
}

/// `GET /orgs/{org}/knowledge/tree?path=`: the folders below `path` that the caller may read or that hold a folder
/// they may read, and the entries of `path` when they may read it. A path that is not there, not a safe path, or
/// holds nothing the caller may see answers with empty lists.
pub fn tree(tx: &mut Tx<'_>, user: &User, org_key: &str, path: &str) -> MiniResult<Value> {
    let org = read_org(tx, user, org_key)?;
    let Some(repo) = tx.kn_repo(&org.id)? else {
        return Ok(json!({"connected": false}));
    };
    let mut folders = Vec::new();
    let mut entries = Vec::new();
    if path.is_empty() || layout::safe_path(path) {
        let view = View::load(tx, user, &org.id)?;
        let readable = view.readable();
        for child in children(view.folders.keys().cloned(), path) {
            if !readable.iter().any(|r| at_or_under(r, &child)) {
                continue;
            }
            let row = view.folders.get(&child).map(|(row, _)| row);
            let (label, scope) = label_and_scope(tx, &org, &child, row)?;
            folders.push(json!({
                "path": child,
                "label": label,
                "scope": scope,
                "canPropose": view.can(&child, Act::Propose),
                "canApprove": view.can(&child, Act::Approve),
                // Only someone who may read the folder hears that its rules are broken.
                "fault": view.can(&child, Act::Read) && view.folders.get(&child).is_some_and(|(_, f)| f.fault),
            }));
        }
        if view.can(path, Act::Read) {
            entries = tx
                .kn_entries_in(&org.id, path)?
                .iter()
                .map(|h| view.head(h))
                .collect();
        }
    }
    Ok(json!({"path": path, "folders": folders, "entries": entries, "stamp": stamp(&repo)}))
}

/// `GET /orgs/{org}/knowledge/entries/{*path}`: one entry with its text. Missing, not readable, and any path that
/// could not be an entry (`..`, absolute, `ACCESS`, the manifest) are all [`not_found`]. The route records the read
/// with [`record_read`] when the answer's `share` is `portal`.
pub fn entry(tx: &mut Tx<'_>, user: &User, org_key: &str, path: &str) -> MiniResult<Value> {
    let org = read_org(tx, user, org_key)?;
    // `classify` refuses a path that is not safe before anything else.
    if layout::classify(path, 0) != FileKind::Entry {
        return Err(not_found());
    }
    let Some(repo) = tx.kn_repo(&org.id)? else {
        return Err(not_found());
    };
    let Some(e) = tx.kn_entry(&org.id, path)? else {
        return Err(not_found());
    };
    let view = View::load(tx, user, &org.id)?;
    if !view.can(&e.head.folder, Act::Read) {
        return Err(not_found());
    }
    let mut head = match view.head(&e.head) {
        Value::Object(m) => m,
        _ => Map::new(),
    };
    head.insert("text".into(), json!(e.body));
    head.insert("commit".into(), json!(e.head.commit_id));
    Ok(json!({"entry": head, "stamp": stamp(&repo)}))
}

/// Writes the audit row of reading a confidential entry: the path, never the text.
pub fn record_read(tx: &mut Tx<'_>, user: &User, org_key: &str, path: &str) -> MiniResult<()> {
    let org = find_org(tx, org_key)?;
    audit(
        tx,
        Some(&org.id),
        Some(user),
        READ_ACTION,
        "knowledge",
        path,
        json!({"path": path}),
    )
}

/// `GET /orgs/{org}/knowledge/search?q=&limit=`: full-text search over the folders the caller may read.
pub fn search(
    tx: &mut Tx<'_>,
    user: &User,
    org_key: &str,
    q: &str,
    limit: Option<i64>,
) -> MiniResult<Value> {
    let org = read_org(tx, user, org_key)?;
    let q = q.trim();
    if q.chars().count() > MAX_QUERY_CHARS {
        return Err(MiniError::invalid(format!(
            "The search text is longer than {MAX_QUERY_CHARS} characters."
        )));
    }
    let Some(fts) = fts_query(q) else {
        return Err(MiniError::invalid("The search text is empty."));
    };
    let Some(repo) = tx.kn_repo(&org.id)? else {
        return Ok(json!({"connected": false}));
    };
    let view = View::load(tx, user, &org.id)?;
    let limit = limit.unwrap_or(SEARCH_LIMIT).clamp(1, MAX_SEARCH_LIMIT);
    // The access filter is part of the query: the store is only ever asked about readable folders.
    let results: Vec<Value> = tx
        .kn_search(&org.id, &view.readable(), &fts, limit)?
        .into_iter()
        .map(|hit| {
            let mut v = view.head(&hit.head);
            v["snippet"] = json!(hit.snippet);
            v
        })
        .collect();
    Ok(json!({"query": q, "results": results, "stamp": stamp(&repo)}))
}

/// Turns plain words into an FTS5 query that can only match words: each of the first eight is a quoted string (a `"`
/// inside doubled), so no operator, column filter, `NEAR`, `*`, `-`, `^` or bracket typed by the caller means
/// anything; the last is a prefix. `None` when there are no words.
pub fn fts_query(q: &str) -> Option<String> {
    let words: Vec<String> = q
        .split_whitespace()
        .take(MAX_QUERY_WORDS)
        .map(|w| format!("\"{}\"", w.replace('"', "\"\"")))
        .collect();
    if words.is_empty() {
        return None;
    }
    Some(format!("{}*", words.join(" ")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fts_query_quotes_every_word_and_makes_the_last_a_prefix() {
        assert_eq!(
            fts_query("vpn setup").as_deref(),
            Some("\"vpn\" \"setup\"*")
        );
        assert_eq!(fts_query("  "), None);
        assert_eq!(fts_query(""), None);
        assert_eq!(
            fts_query("say \"hi\"").as_deref(),
            Some("\"say\" \"\"\"hi\"\"\"*")
        );
        assert_eq!(
            fts_query("a b c d e f g h i").as_deref(),
            Some("\"a\" \"b\" \"c\" \"d\" \"e\" \"f\" \"g\" \"h\"*")
        );
        assert_eq!(
            fts_query("NEAR(a b) title:x -y").as_deref(),
            Some("\"NEAR(a\" \"b)\" \"title:x\" \"-y\"*")
        );
    }

    #[test]
    fn children_are_the_next_folder_down_from_any_row() {
        let rows = [
            "",
            "org",
            "org/links",
            "workspaces/eng",
            "workspaces/eng/projects/p1",
            "workspaces2",
        ];
        let rows = || rows.iter().map(|s| s.to_string());
        let names = |path: &str| children(rows(), path).into_iter().collect::<Vec<_>>();
        assert_eq!(names(""), ["org", "workspaces", "workspaces2"]);
        assert_eq!(names("workspaces"), ["workspaces/eng"]);
        assert_eq!(names("workspaces/eng"), ["workspaces/eng/projects"]);
        assert!(names("org/links").is_empty());
        assert!(names("work").is_empty());
    }

    #[test]
    fn a_folder_is_under_itself_and_its_parents_only() {
        assert!(at_or_under("workspaces/eng", "workspaces/eng"));
        assert!(at_or_under("workspaces/eng/private", "workspaces/eng"));
        assert!(!at_or_under("workspaces/engineering", "workspaces/eng"));
        assert!(!at_or_under("workspaces", "workspaces/eng"));
    }

    #[test]
    fn rules_that_cannot_be_read_close_the_folder() {
        let row = KnFolder {
            org_id: "o".into(),
            path: "org".into(),
            scope_kind: "org".into(),
            scope_id: None,
            ws_id: None,
            rules: json!({"read": "everyone"}),
            rules_from: "org".into(),
            fault: None,
            commit_id: "c".into(),
        };
        let f = folder_of(&row);
        assert!(f.fault);
        assert_eq!(f.rules.share, SHARE_PORTAL);
        let f = folder_of(&KnFolder {
            scope_kind: "elsewhere".into(),
            ..row
        });
        assert_eq!(f.scope, ScopeKind::None);
    }
}
