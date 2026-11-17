//! Access policy for phone pairing. Resolve action ownership from installed descriptors.
use serde_json::Value;

pub fn allows(scope: &str, apps: &[String], snapshot: &Value, command: &Value) -> bool {
    let op = command["op"].as_str().unwrap_or_default();
    match scope {
        "full" => true,
        "read_only" => op == "read_widget",
        "approvals_only" => op == "decide_request",
        "selected_apps" => {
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
        _ => false,
    }
}

pub fn lan_ipv4() -> Vec<std::net::Ipv4Addr> {
    let Ok(networks) = sysinfo::Networks::new_with_refreshed_list() else {
        return vec![];
    };
    let mut addresses: Vec<_> = networks
        .iter()
        .flat_map(|(_, network)| network.ip_networks())
        .filter_map(|network| match network.addr {
            std::net::IpAddr::V4(ip)
                if !ip.is_loopback() && !ip.is_unspecified() && !ip.is_link_local() =>
            {
                Some(ip)
            }
            _ => None,
        })
        .collect();
    addresses.sort_by_key(|ip| (!ip.is_private(), *ip));
    addresses.dedup();
    addresses
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn scopes_reject_spoofed_action_ownership() {
        let snap = json!({"apps":[{"id":"notes","actions":[{"id":"notes.save"}]}]});
        let apps = vec!["notes".into()];
        assert!(allows(
            "selected_apps",
            &apps,
            &snap,
            &json!({"op":"invoke_action","action":"notes.save"})
        ));
        assert!(!allows(
            "selected_apps",
            &apps,
            &snap,
            &json!({"op":"invoke_action","appId":"notes","action":"terminal.exec"})
        ));
        assert!(!allows(
            "read_only",
            &[],
            &snap,
            &json!({"op":"invoke_action","action":"notes.save"})
        ));
        assert!(allows(
            "approvals_only",
            &[],
            &snap,
            &json!({"op":"decide_request"})
        ));
    }
}

pub fn snapshot(mut snapshot: Value, scope: &str, apps: &[String]) -> Value {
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
    if !apps.iter().any(|id| id == "dev.mini.agent") || scope == "approvals_only" {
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
