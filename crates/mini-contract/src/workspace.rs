//! The two kinds of workspace, and the one way to tell them apart (docs/design/workspaces.md).
//!
//! A workspace is a place to work. It is personal (the person's own, on this computer, never shared) or a team's (an
//! organisation's, on its portal, with members). A project is a part of a team workspace. An agent has no kind of its own: its
//! session works inside one of these two.
//!
//! The rules are shared with `sdk/types/workspace.ts` and the fixture `sdk/js/contract/workspace.cases.json`, which both
//! languages run. Change the three together. No I/O here (docs/dev/CONVENTIONS.md).

use crate::{Context, MiniError, MiniResult};

/// The account on the portal the host runs for personal workspaces. The host creates it; the person never connects it, and it
/// is never a team.
pub const PERSONAL_ACCOUNT_ID: &str = "acct_personal";
/// How long a workspace's name may be, in characters.
pub const WORKSPACE_NAME_MAX: usize = 80;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum WorkspaceKind {
    Personal,
    Team,
}

/// Whether an id alone names a personal workspace. With a [`Context`] in hand, ask [`Context::workspace_kind`].
pub fn is_personal_workspace_id(id: &str) -> bool {
    id.starts_with("local:")
}

/// A name as it is kept: trimmed, 1 to [`WORKSPACE_NAME_MAX`] characters.
pub fn workspace_name(name: &str) -> MiniResult<String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > WORKSPACE_NAME_MAX {
        return Err(MiniError::invalid(format!(
            "Workspace name must be 1–{WORKSPACE_NAME_MAX} characters."
        )));
    }
    Ok(name.to_string())
}

impl Context {
    /// The kind of workspace this context is in. Anything that is not surely a team's is personal, so nothing is shared by
    /// mistake. Whether an organisation's rules apply is a separate question, asked of `org`.
    pub fn workspace_kind(&self) -> WorkspaceKind {
        let team = self
            .account
            .as_deref()
            .is_some_and(|a| !a.is_empty() && a != PERSONAL_ACCOUNT_ID)
            && !self.workspace.is_empty()
            && !is_personal_workspace_id(&self.workspace);
        if team {
            WorkspaceKind::Team
        } else {
            WorkspaceKind::Personal
        }
    }

    pub fn is_personal(&self) -> bool {
        self.workspace_kind() == WorkspaceKind::Personal
    }

    pub fn is_team(&self) -> bool {
        self.workspace_kind() == WorkspaceKind::Team
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn cases() -> Value {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../sdk/js/contract/workspace.cases.json"
        );
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    #[test]
    fn the_shared_kinds() {
        for c in cases()["kinds"].as_array().unwrap() {
            let ctx: Context = serde_json::from_value(c["context"].clone()).unwrap();
            assert_eq!(ctx.is_team(), c["kind"] == "team", "{}", c["name"]);
            assert_eq!(ctx.is_personal(), c["kind"] == "personal", "{}", c["name"]);
        }
    }

    #[test]
    fn the_shared_ids_and_names() {
        let cases = cases();
        for c in cases["ids"].as_array().unwrap() {
            assert_eq!(
                is_personal_workspace_id(c["id"].as_str().unwrap()),
                c["personal"],
                "{}",
                c["id"]
            );
        }
        for c in cases["names"].as_array().unwrap() {
            let given = c["name"]
                .as_str()
                .unwrap()
                .repeat(c["repeat"].as_u64().unwrap_or(1) as usize);
            let want = if c["ok"] == true {
                Some(given.clone())
            } else {
                c["ok"].as_str().map(String::from)
            };
            assert_eq!(
                workspace_name(&given).ok(),
                want,
                "{} x{}",
                c["name"],
                c["repeat"]
            );
        }
    }
}
