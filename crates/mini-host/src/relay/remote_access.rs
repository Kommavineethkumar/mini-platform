//! Access policy for phone pairing. Resolve action ownership from installed descriptors.
use serde_json::Value;

pub fn allows(scope: &str, apps: &[String], snapshot: &Value, command: &Value) -> bool {
    mini_contract::relay_access::allows_scope_str(scope, apps, snapshot, command)
}

pub fn lan_ipv4() -> Vec<std::net::Ipv4Addr> {
    let Ok(networks) = sysinfo::Networks::new_with_refreshed_list() else {
        return vec![];
    };
    let mut addresses: Vec<_> = networks
        .values()
        .flat_map(|network| network.ip_networks())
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

pub fn snapshot(snapshot: Value, scope: &str, apps: &[String]) -> Value {
    mini_contract::relay_access::restrict_snapshot(snapshot, scope, apps)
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
