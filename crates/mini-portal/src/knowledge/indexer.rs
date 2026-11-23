//! Turns one commit of a knowledge repository into the folder rows of the index: which workspace or project each
//! folder belongs to, and the rules that apply there. Pure functions: the sync job (`jobs`) reads the tree and the
//! blobs, and this decides.

use super::access::{self, AccessFile, Ids, Rules};
use super::git::TreeItem;
use super::layout::{self, Manifest, Place};
use crate::store::knowledge::KnFolder;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashMap};

/// `rules_from` of a folder with no `ACCESS` file at or above it.
pub const RULES_FROM_DEFAULT: &str = "default";
/// `scope_kind` of the root, `org/` and everything under it.
const SCOPE_ORG: &str = "org";
const SCOPE_WORKSPACE: &str = "workspace";
const SCOPE_PROJECT: &str = "project";
/// `scope_kind` of a workspace or project folder that matches nothing in the organisation, and of everything under it.
pub const SCOPE_NONE: &str = "none";

/// The organisation's workspaces and projects, as the indexer needs them.
#[derive(Debug, Clone, Default)]
pub struct OrgShape {
    /// `(id, slug, name)`.
    pub workspaces: Vec<(String, String, String)>,
    /// `(id, workspace id, slug, name)`.
    pub projects: Vec<(String, String, String, String)>,
}

/// Matches folder names to the organisation's workspaces and projects: the manifest's id when it exists here, else the
/// slug, else the name without regard to case. While the manifest is broken nothing matches: it may have meant a
/// different workspace than the name suggests.
struct Matcher<'a> {
    shape: &'a OrgShape,
    manifest: Option<&'a Manifest>,
    broken: bool,
}

impl Matcher<'_> {
    fn workspace(&self, folder: &str) -> Option<String> {
        if self.broken {
            return None;
        }
        let ws = &self.shape.workspaces;
        let by_manifest = self
            .manifest
            .and_then(|m| m.workspaces.iter().find(|f| f.folder == folder))
            .filter(|f| ws.iter().any(|(id, _, _)| *id == f.id))
            .map(|f| f.id.clone());
        by_manifest
            .or_else(|| {
                ws.iter()
                    .find(|(_, slug, _)| slug == folder)
                    .map(|w| w.0.clone())
            })
            .or_else(|| {
                let folder = folder.to_lowercase();
                ws.iter()
                    .find(|(_, _, name)| name.to_lowercase() == folder)
                    .map(|w| w.0.clone())
            })
    }

    /// A project of workspace `ws_id` for the project folder `folder` inside the workspace folder `ws_folder`. A
    /// manifest id counts only when it is a project of that same workspace.
    fn project(&self, ws_folder: &str, ws_id: &str, folder: &str) -> Option<String> {
        let mut projects = self.shape.projects.iter().filter(|p| p.1 == ws_id);
        let by_manifest = self
            .manifest
            .and_then(|m| m.workspaces.iter().find(|f| f.folder == ws_folder))
            .and_then(|w| w.projects.iter().find(|f| f.folder == folder))
            .filter(|f| projects.clone().any(|p| p.0 == f.id))
            .map(|f| f.id.clone());
        by_manifest
            .or_else(|| {
                projects
                    .clone()
                    .find(|p| p.2 == folder)
                    .map(|p| p.0.clone())
            })
            .or_else(|| {
                let folder = folder.to_lowercase();
                projects
                    .find(|p| p.3.to_lowercase() == folder)
                    .map(|p| p.0.clone())
            })
    }

    /// Folder names to ids for resolving `ACCESS` files: every folder name the tree, the manifest or the
    /// organisation's slugs could use.
    fn ids(&self, tree_ws: &BTreeSet<String>, tree_projects: &BTreeSet<(String, String)>) -> Ids {
        let mut ws_names: BTreeSet<String> = tree_ws.clone();
        ws_names.extend(self.shape.workspaces.iter().map(|w| w.1.clone()));
        if let Some(m) = self.manifest {
            ws_names.extend(m.workspaces.iter().map(|f| f.folder.clone()));
        }
        let mut ids = Ids::default();
        for ws_folder in ws_names {
            let Some(ws_id) = self.workspace(&ws_folder) else {
                continue;
            };
            let mut project_names: BTreeSet<String> = tree_projects
                .iter()
                .filter(|(w, _)| *w == ws_folder)
                .map(|(_, p)| p.clone())
                .collect();
            project_names.extend(
                self.shape
                    .projects
                    .iter()
                    .filter(|p| p.1 == ws_id)
                    .map(|p| p.2.clone()),
            );
            if let Some(f) = self
                .manifest
                .and_then(|m| m.workspaces.iter().find(|f| f.folder == ws_folder))
            {
                project_names.extend(f.projects.iter().map(|p| p.folder.clone()));
            }
            for project in project_names {
                if let Some(id) = self.project(&ws_folder, &ws_id, &project) {
                    ids.projects.insert((ws_folder.clone(), project), id);
                }
            }
            ids.workspaces.insert(ws_folder, ws_id);
        }
        ids
    }

    /// `(scope_kind, scope_id, ws_id)` of a folder.
    fn scope(&self, path: &str) -> (&'static str, Option<String>, Option<String>) {
        match layout::place_of(path) {
            None | Some(Place::Org) => (SCOPE_ORG, None, None),
            Some(Place::Workspace { ws }) => match self.workspace(&ws) {
                Some(id) => (SCOPE_WORKSPACE, Some(id.clone()), Some(id)),
                None => (SCOPE_NONE, None, None),
            },
            Some(Place::Project { ws, project }) => {
                let found = self
                    .workspace(&ws)
                    .and_then(|ws_id| self.project(&ws, &ws_id, &project).map(|p| (p, ws_id)));
                match found {
                    Some((id, ws_id)) => (SCOPE_PROJECT, Some(id), Some(ws_id)),
                    None => (SCOPE_NONE, None, None),
                }
            }
        }
    }
}

/// `dir` and every folder above it, nearest first, ending with the root `""`.
fn self_and_parents(dir: &str) -> impl Iterator<Item = &str> {
    let mut next = Some(dir);
    std::iter::from_fn(move || {
        let here = next?;
        next = if here.is_empty() {
            None
        } else {
            Some(here.rsplit_once('/').map_or("", |(parent, _)| parent))
        };
        Some(here)
    })
}

/// True for `org`, `workspaces/<w>` and `workspaces/<w>/projects/<p>`: the folders that get a row even when they hold
/// no file themselves.
fn is_layout_folder(dir: &str) -> bool {
    let parts: Vec<&str> = dir.split('/').collect();
    layout::place_of(dir).is_some()
        && matches!(
            parts.as_slice(),
            ["org"] | ["workspaces", _] | ["workspaces", _, "projects", _]
        )
}

/// The rules where an `ACCESS` file cannot be used: the folder is closed to everyone but org owners.
fn closed_rules() -> Rules {
    Rules {
        read: vec![],
        propose: vec![],
        approve: vec![],
        share: "portal".into(),
    }
}

/// The folder rows of one commit: the root, every folder inside the layout that holds a file, and every `org`,
/// workspace and project folder. `manifest` is `Ok(None)` when the repository has none and `Err` with the fault when
/// it has one that cannot be used; that fault goes on the root row. `access` holds each `ACCESS` file by its folder,
/// parsed or with the parse error.
pub fn folders(
    org_id: &str,
    commit: &str,
    tree: &[TreeItem],
    manifest: Result<Option<&Manifest>, &str>,
    access: &HashMap<String, Result<AccessFile, String>>,
    shape: &OrgShape,
) -> Vec<KnFolder> {
    let mut paths: BTreeSet<String> = BTreeSet::from([String::new()]);
    let mut tree_ws = BTreeSet::new();
    let mut tree_projects = BTreeSet::new();
    for item in tree {
        let dir = item.path.rsplit_once('/').map_or("", |(d, _)| d);
        if layout::place_of(dir).is_some() {
            paths.insert(dir.to_string());
        }
        for d in self_and_parents(dir).filter(|d| is_layout_folder(d)) {
            paths.insert(d.to_string());
            match layout::place_of(d) {
                Some(Place::Workspace { ws }) => {
                    tree_ws.insert(ws);
                }
                Some(Place::Project { ws, project }) => {
                    tree_projects.insert((ws, project));
                }
                _ => {}
            }
        }
    }

    let matcher = Matcher {
        shape,
        manifest: manifest.unwrap_or(None),
        broken: manifest.is_err(),
    };
    let manifest_fault = manifest.err();
    let ids = matcher.ids(&tree_ws, &tree_projects);
    // Each `ACCESS` file resolved once, against the place of its own folder.
    let mut resolved: HashMap<&str, Result<Rules, String>> = HashMap::new();
    for (dir, file) in access {
        let place = layout::place_of(dir);
        let rules = file
            .as_ref()
            .map_err(Clone::clone)
            .and_then(|f| access::resolve(f, place.as_ref(), &ids));
        resolved.insert(dir.as_str(), rules);
    }

    paths
        .into_iter()
        .map(|path| {
            let from = self_and_parents(&path).find(|d| resolved.contains_key(d));
            let (mut rules, rules_from, fault) = match from {
                None => (
                    Rules::layout_default(),
                    RULES_FROM_DEFAULT.to_string(),
                    None,
                ),
                Some(dir) => match &resolved[dir] {
                    Ok(rules) => (rules.clone(), dir.to_string(), None),
                    Err(message) => (closed_rules(), dir.to_string(), Some(message.clone())),
                },
            };
            if layout::is_captured(&path) {
                rules.share = "portal".into();
            }
            // A broken manifest is a fault of the root, ahead of any fault of the root's own `ACCESS` file.
            let fault = match manifest_fault.filter(|_| path.is_empty()) {
                None => fault,
                Some(m) => Some(fault.map_or_else(|| m.to_string(), |f| format!("{m} {f}"))),
            };
            let (scope_kind, scope_id, ws_id) = matcher.scope(&path);
            KnFolder {
                org_id: org_id.to_string(),
                scope_kind: scope_kind.into(),
                scope_id,
                ws_id,
                rules: serde_json::to_value(&rules).unwrap_or(Value::Null),
                rules_from,
                fault,
                commit_id: commit.to_string(),
                path,
            }
        })
        .collect()
}

/// The sha256 (hex) of the rows without their commit, so a new commit that changes no folder keeps the digest.
pub fn digest(rows: &[KnFolder]) -> String {
    let rows: Vec<Value> = rows
        .iter()
        .map(|f| {
            json!([
                f.org_id,
                f.path,
                f.scope_kind,
                f.scope_id,
                f.ws_id,
                f.rules,
                f.rules_from,
                f.fault
            ])
        })
        .collect();
    hex::encode(Sha256::digest(Value::Array(rows).to_string().as_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::knowledge::access::Who;
    use crate::knowledge::layout::ManifestFolder;

    fn tree(paths: &[&str]) -> Vec<TreeItem> {
        paths
            .iter()
            .map(|p| TreeItem {
                path: (*p).into(),
                oid: "0".repeat(40),
                size: 1,
            })
            .collect()
    }

    fn shape() -> OrgShape {
        OrgShape {
            workspaces: vec![
                ("w-eng".into(), "engineering".into(), "Engineering".into()),
                ("w-sup".into(), "support".into(), "Customer Support".into()),
            ],
            projects: vec![(
                "p-14".into(),
                "w-eng".into(),
                "mini-1-4".into(),
                "Mini 1.4".into(),
            )],
        }
    }

    fn by_path<'a>(rows: &'a [KnFolder], path: &str) -> &'a KnFolder {
        rows.iter()
            .find(|f| f.path == path)
            .unwrap_or_else(|| panic!("no row for {path:?}"))
    }

    fn rules(f: &KnFolder) -> Rules {
        serde_json::from_value(f.rules.clone()).unwrap()
    }

    #[test]
    fn rows_for_the_root_layout_folders_and_folders_with_files() {
        let t = tree(&[
            "README.md",
            "docs/a.md",
            "org/links/vpn.md",
            "workspaces/engineering/projects/mini-1-4/notes/run.md",
        ]);
        let rows = folders("o", "c1", &t, Ok(None), &HashMap::new(), &shape());
        let paths: Vec<&str> = rows.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(
            paths,
            [
                "",
                "org",
                "org/links",
                "workspaces/engineering",
                "workspaces/engineering/projects/mini-1-4",
                "workspaces/engineering/projects/mini-1-4/notes",
            ]
        );
        assert!(rows
            .iter()
            .all(|f| f.commit_id == "c1" && f.org_id == "o" && f.fault.is_none()));
        assert_eq!(by_path(&rows, "").scope_kind, "org");
        assert_eq!(by_path(&rows, "org/links").scope_kind, "org");
        let ws = by_path(&rows, "workspaces/engineering");
        assert_eq!(
            (
                ws.scope_kind.as_str(),
                ws.scope_id.as_deref(),
                ws.ws_id.as_deref()
            ),
            ("workspace", Some("w-eng"), Some("w-eng"))
        );
        let p = by_path(&rows, "workspaces/engineering/projects/mini-1-4/notes");
        assert_eq!(
            (
                p.scope_kind.as_str(),
                p.scope_id.as_deref(),
                p.ws_id.as_deref()
            ),
            ("project", Some("p-14"), Some("w-eng"))
        );
        assert_eq!(rules(p), Rules::layout_default());
        assert_eq!(p.rules_from, "default");
    }

    #[test]
    fn matching_order_is_manifest_then_slug_then_name() {
        let manifest = Manifest {
            version: 1,
            name: "k".into(),
            workspaces: vec![
                ManifestFolder {
                    folder: "eng".into(),
                    id: "w-eng".into(),
                    name: "E".into(),
                    projects: vec![],
                },
                // An id from elsewhere does not count; the folder falls back to slug and name.
                ManifestFolder {
                    folder: "support".into(),
                    id: "w-other-org".into(),
                    name: "S".into(),
                    projects: vec![],
                },
            ],
        };
        let t = tree(&[
            "workspaces/eng/a.md",
            "workspaces/support/a.md",
            "workspaces/customer support/a.md",
            "workspaces/legal/a.md",
        ]);
        let rows = folders("o", "c", &t, Ok(Some(&manifest)), &HashMap::new(), &shape());
        assert_eq!(
            by_path(&rows, "workspaces/eng").scope_id.as_deref(),
            Some("w-eng")
        );
        assert_eq!(
            by_path(&rows, "workspaces/support").scope_id.as_deref(),
            Some("w-sup")
        );
        assert_eq!(
            by_path(&rows, "workspaces/customer support")
                .scope_id
                .as_deref(),
            Some("w-sup")
        );
        let legal = by_path(&rows, "workspaces/legal");
        assert_eq!(
            (legal.scope_kind.as_str(), legal.scope_id.as_deref()),
            ("none", None)
        );
    }

    #[test]
    fn everything_under_an_unmatched_workspace_is_unattached() {
        let t = tree(&["workspaces/legal/projects/mini-1-4/a.md"]);
        let rows = folders("o", "c", &t, Ok(None), &HashMap::new(), &shape());
        assert_eq!(by_path(&rows, "workspaces/legal").scope_kind, "none");
        assert_eq!(
            by_path(&rows, "workspaces/legal/projects/mini-1-4").scope_kind,
            "none"
        );
    }

    #[test]
    fn the_nearest_access_wins_and_a_broken_one_closes_its_folders() {
        let t = tree(&[
            "ACCESS",
            "org/a.md",
            "workspaces/engineering/ACCESS",
            "workspaces/engineering/x/a.md",
            "workspaces/engineering/x/ok/ACCESS",
            "workspaces/engineering/x/ok/a.md",
            "workspaces/engineering/projects/mini-1-4/a.md",
        ]);
        let mut access = HashMap::new();
        access.insert(String::new(), access::parse("read org\n"));
        access.insert(
            "workspaces/engineering".to_string(),
            access::parse("write everyone\n"),
        );
        access.insert(
            "workspaces/engineering/x/ok".to_string(),
            access::parse("read workspace:engineering\nshare client\n"),
        );
        let rows = folders("o", "c", &t, Ok(None), &access, &shape());

        let org = by_path(&rows, "org");
        assert_eq!(
            (org.rules_from.as_str(), rules(org).read),
            ("", vec![Who::Org])
        );
        for broken in [
            "workspaces/engineering",
            "workspaces/engineering/x",
            "workspaces/engineering/projects/mini-1-4",
        ] {
            let f = by_path(&rows, broken);
            assert!(
                f.fault.as_deref().is_some_and(|m| m.contains("line 1")),
                "{broken}: {:?}",
                f.fault
            );
            assert_eq!(f.rules_from, "workspaces/engineering");
            assert!(
                rules(f).read.is_empty() && rules(f).approve.is_empty(),
                "{broken} is closed"
            );
        }
        let ok = by_path(&rows, "workspaces/engineering/x/ok");
        assert_eq!(ok.fault, None);
        assert_eq!(rules(ok).read, vec![Who::Workspace("w-eng".into())]);
        assert_eq!(rules(ok).share, "client");
    }

    #[test]
    fn access_files_at_workspaces_and_at_projects_apply_to_the_folders_below() {
        let t = tree(&[
            "workspaces/ACCESS",
            "workspaces/support/a.md",
            "workspaces/engineering/a.md",
            "workspaces/engineering/projects/ACCESS",
            "workspaces/engineering/projects/mini-1-4/a.md",
        ]);
        let access = HashMap::from([
            ("workspaces".to_string(), access::parse("read workspace:engineering\n")),
            // Resolved with no workspace of its own, so a bare project name is a fault.
            ("workspaces/engineering/projects".to_string(), access::parse("read project:mini-1-4\n")),
        ]);
        let rows = folders("o", "c", &t, Ok(None), &access, &shape());

        for open in ["workspaces/support", "workspaces/engineering"] {
            let f = by_path(&rows, open);
            assert_eq!((f.rules_from.as_str(), &f.fault), ("workspaces", &None), "{open}");
            assert_eq!(rules(f).read, vec![Who::Workspace("w-eng".into())], "{open}");
        }
        let p = by_path(&rows, "workspaces/engineering/projects/mini-1-4");
        assert_eq!(p.rules_from, "workspaces/engineering/projects");
        assert_eq!(p.fault.as_deref(), Some("a project name needs its workspace here"));
        assert!(rules(p).read.is_empty() && rules(p).approve.is_empty(), "closed");
        assert_eq!(by_path(&rows, "").rules_from, RULES_FROM_DEFAULT);
    }

    #[test]
    fn a_broken_access_at_workspaces_closes_the_workspaces_without_a_deeper_one() {
        let t = tree(&[
            "workspaces/ACCESS",
            "workspaces/support/a.md",
            "workspaces/engineering/ACCESS",
            "workspaces/engineering/a.md",
        ]);
        let access = HashMap::from([
            ("workspaces".to_string(), access::parse("bogus\n")),
            ("workspaces/engineering".to_string(), access::parse("read org\n")),
        ]);
        let rows = folders("o", "c", &t, Ok(None), &access, &shape());

        let sup = by_path(&rows, "workspaces/support");
        assert_eq!(sup.rules_from, "workspaces");
        assert!(sup.fault.as_deref().is_some_and(|m| m.contains("line 1")), "{:?}", sup.fault);
        assert!(rules(sup).read.is_empty() && rules(sup).approve.is_empty(), "closed");
        let eng = by_path(&rows, "workspaces/engineering");
        assert_eq!((eng.rules_from.as_str(), &eng.fault), ("workspaces/engineering", &None));
        assert_eq!(rules(eng).read, vec![Who::Org]);
    }

    #[test]
    fn an_access_that_names_an_unknown_folder_is_a_fault() {
        let t = tree(&["org/ACCESS", "org/a.md"]);
        let access = HashMap::from([("org".to_string(), access::parse("read workspace:legal\n"))]);
        let rows = folders("o", "c", &t, Ok(None), &access, &shape());
        assert_eq!(
            by_path(&rows, "org").fault.as_deref(),
            Some("unknown workspace folder")
        );
        assert_eq!(by_path(&rows, "").fault, None);
    }

    #[test]
    fn captured_folders_share_portal_whatever_the_rules_say() {
        let t = tree(&["org/_captured/a.md", "org/a.md"]);
        let access = HashMap::from([("org".to_string(), access::parse("share client\n"))]);
        let rows = folders("o", "c", &t, Ok(None), &access, &shape());
        assert_eq!(rules(by_path(&rows, "org")).share, "client");
        assert_eq!(rules(by_path(&rows, "org/_captured")).share, "portal");
    }

    #[test]
    fn a_broken_manifest_is_a_root_fault_and_matches_nothing() {
        let t = tree(&[
            "org/a.md",
            "workspaces/engineering/a.md",
            "workspaces/engineering/projects/mini-1-4/a.md",
        ]);
        let access = HashMap::from([("".to_string(), access::parse("share bogus\n"))]);
        let rows = folders(
            "o",
            "c",
            &t,
            Err("mini-knowledge.json: broken."),
            &HashMap::new(),
            &shape(),
        );
        assert_eq!(
            by_path(&rows, "").fault.as_deref(),
            Some("mini-knowledge.json: broken.")
        );
        // Not even the slug matches while the manifest is broken; `org/` is unaffected.
        for path in [
            "workspaces/engineering",
            "workspaces/engineering/projects/mini-1-4",
        ] {
            let row = by_path(&rows, path);
            assert_eq!(
                (row.scope_kind.as_str(), &row.scope_id, &row.fault),
                ("none", &None, &None)
            );
        }
        assert_eq!(by_path(&rows, "org").scope_kind, "org");
        // A fault of the root's own `ACCESS` file is kept after the manifest's.
        let both = folders("o", "c", &t, Err("Manifest broken."), &access, &shape());
        let fault = by_path(&both, "").fault.clone().unwrap();
        assert!(
            fault.starts_with("Manifest broken. ") && fault.len() > "Manifest broken. ".len(),
            "{fault}"
        );
        // A manifest that is fixed again changes the rows, so the digest moves.
        let fixed = folders("o", "c", &t, Ok(None), &HashMap::new(), &shape());
        assert_ne!(digest(&rows), digest(&fixed));
    }

    #[test]
    fn the_digest_ignores_the_commit_but_not_the_rows() {
        let t = tree(&["org/a.md", "workspaces/legal/a.md"]);
        let a = folders("o", "c1", &t, Ok(None), &HashMap::new(), &shape());
        let b = folders("o", "c2", &t, Ok(None), &HashMap::new(), &shape());
        assert_eq!(digest(&a), digest(&b));
        assert_eq!(digest(&a).len(), 64);
        let mut with_legal = shape();
        with_legal
            .workspaces
            .push(("w-legal".into(), "legal".into(), "Legal".into()));
        let c = folders("o", "c1", &t, Ok(None), &HashMap::new(), &with_legal);
        assert_ne!(digest(&a), digest(&c));
    }
}
