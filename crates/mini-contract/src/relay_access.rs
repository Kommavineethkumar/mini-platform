//! Shared remote/relay access scope checks and snapshot filtering (used by `mini-host` and `mini-portal`).

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AccessScope {
    #[default]
    Full,
    ReadOnly,
    ApprovalsOnly,
    SelectedApps,
}

impl AccessScope {
    pub fn parse_str(scope: &str) -> Option<Self> {
        match scope {
            "full" => Some(Self::Full),
            "read_only" => Some(Self::ReadOnly),
            "approvals_only" => Some(Self::ApprovalsOnly),
            "selected_apps" => Some(Self::SelectedApps),
            _ => None,
        }
    }
}

/// Whether `command` is permitted under `scope` for `apps`, resolving action ownership from `snapshot`.
pub fn allows(scope: AccessScope, apps: &[String], snapshot: &Value, command: &Value) -> bool {
    let op = command["op"].as_str().unwrap_or_default();
    match scope {
        AccessScope::Full => true,
        AccessScope::ReadOnly => op == "read_widget",
        AccessScope::ApprovalsOnly => op == "decide_request",
        AccessScope::SelectedApps => {
            matches!(
                op,
                "invoke_action" | "read_widget" | "focus_app" | "open_view" | "update_app_settings"
            ) && snapshot["apps"].as_array().is_some_and(|descriptors| {
                descriptors.iter().any(|app| {
                    apps.iter().any(|id| app["id"].as_str() == Some(id))
                        && if op == "invoke_action" {
                            app["actions"].as_array().is_some_and(|actions| {
                                actions.iter().any(|a| a["id"] == command["action"])
                            })
                        } else {
                            app["id"] == command["appId"]
                        }
                })
            })
        }
    }
}

/// String-scope variant of [`allows`] (returns `false` for unrecognized scopes).
pub fn allows_scope_str(scope: &str, apps: &[String], snapshot: &Value, command: &Value) -> bool {
    AccessScope::parse_str(scope).is_some_and(|s| allows(s, apps, snapshot, command))
}

/// Filter a host snapshot down to the apps/requests visible under `scope`.
pub fn restrict_snapshot(mut snapshot: Value, scope: &str, apps: &[String]) -> Value {
    if !matches!(scope, "selected_apps" | "approvals_only") {
        return snapshot;
    }
    let allowed = |app: Option<&str>| {
        scope == "selected_apps" && app.is_some_and(|id| apps.iter().any(|a| a == id))
    };
    for key in ["apps", "sessions", "routines", "recentActivity", "requests"] {
        if let Some(items) = snapshot[key].as_array_mut() {
            if key == "requests" && scope == "approvals_only" {
                continue;
            }
            items.retain(|item| allowed(item[if key == "apps" { "id" } else { "appId" }].as_str()));
        }
    }
    if !apps.iter().any(|id| id == crate::app_ids::AGENT) || scope == "approvals_only" {
        snapshot["agentRuns"] = serde_json::json!([]);
    }
    for key in ["shell", "relayShell"] {
        if !snapshot[key].is_object() {
            continue;
        }
        for list in ["openViews", "activities", "statusItems"] {
            if let Some(items) = snapshot[key][list].as_array_mut() {
                items.retain(|item| allowed(item["appId"].as_str()));
            }
        }
        if !allowed(snapshot[key]["activeAppId"].as_str()) {
            snapshot[key]["activeAppId"] = Value::Null;
            snapshot[key]["focusedItemId"] = Value::Null;
        }
    }
    snapshot
}
