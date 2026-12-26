use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct Config {
    pub mode: String,
    pub public_hostname: String,
    pub dns_enabled: bool,
    pub dns_protocol: String,
    pub dns_ipv6: bool,
    pub tunnel_protocol: String,
    pub origin_port: u16,
    pub auto_start: bool,
    pub prevent_sleep: bool,
    /// Direct mode: the https address the deployer's own reverse proxy serves the gateway at.
    pub public_url: String,
    /// The account whose password signs in to the browser page; stored here, read by sign-in.
    pub sign_in_account: String,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            mode: "quick".into(),
            public_hostname: String::new(),
            dns_enabled: false,
            dns_protocol: "auto".into(),
            dns_ipv6: false,
            tunnel_protocol: "http2".into(),
            origin_port: 17411,
            auto_start: false,
            prevent_sleep: false,
            public_url: String::new(),
            sign_in_account: String::new(),
        }
    }
}

impl Config {
    /// Whether sessions and remembered devices opened under `self` must end under `other`: a different address,
    /// or a different sign-in account (they were opened with the old account's password).
    pub fn connection_changed(&self, other: &Self) -> bool {
        self.transport_changed(other) || self.sign_in_account != other.sign_in_account
    }

    /// Whether a running relay must restart to serve `other`. The sign-in account is read per request, so it is
    /// not part of this: changing it must not give a quick tunnel a new address.
    pub fn transport_changed(&self, other: &Self) -> bool {
        self.mode != other.mode
            || self.public_hostname != other.public_hostname
            || self.dns_enabled != other.dns_enabled
            || self.dns_protocol != other.dns_protocol
            || self.dns_ipv6 != other.dns_ipv6
            || self.tunnel_protocol != other.tunnel_protocol
            || self.origin_port != other.origin_port
            || self.public_url != other.public_url
    }

    pub fn validate(&self) -> anyhow::Result<()> {
        anyhow::ensure!(
            !self.prevent_sleep || super::power::SUPPORTED,
            "Mini cannot keep this kind of computer awake."
        );
        anyhow::ensure!(
            matches!(self.mode.as_str(), "quick" | "named" | "direct"),
            "Choose a quick tunnel, a named tunnel or direct."
        );
        anyhow::ensure!(
            matches!(
                self.dns_protocol.as_str(),
                "auto" | "udp" | "tcp" | "doh" | "http3"
            ),
            "Unknown DNS protocol."
        );
        anyhow::ensure!(
            matches!(self.tunnel_protocol.as_str(), "auto" | "quic" | "http2"),
            "Unknown tunnel protocol."
        );
        anyhow::ensure!(
            self.origin_port >= 1024,
            "Relay origin port must be between 1024 and 65535."
        );
        if self.mode == "named" {
            let h = &self.public_hostname;
            anyhow::ensure!(
                h.len() <= 253
                    && h.contains('.')
                    && h.split('.').all(|label| {
                        !label.is_empty()
                            && label.len() <= 63
                            && !label.starts_with('-')
                            && !label.ends_with('-')
                            && label
                                .bytes()
                                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
                    }),
                "Enter a public hostname without a scheme, port or path."
            );
        }
        if self.mode == "direct" {
            direct_origin(&self.public_url)?;
        }
        Ok(())
    }
}

/// The origin (`https://host[:port]`, lowercase host, default port dropped) the gateway's Host and Origin checks
/// compare against in direct mode. Only `https://` with a host, an optional port and no userinfo, path, query or
/// fragment is accepted (a single trailing `/` is the empty path).
pub fn direct_origin(public_url: &str) -> anyhow::Result<String> {
    const INVALID: &str =
        "Enter the public address as https://host or https://host:port, with no path, query, fragment or login.";
    anyhow::ensure!(
        !public_url.contains(['@', '#', '?']) && !public_url.contains(char::is_whitespace),
        INVALID
    );
    let uri: axum::http::Uri = public_url.parse().map_err(|_| anyhow::anyhow!(INVALID))?;
    anyhow::ensure!(
        uri.scheme_str() == Some("https") && uri.path() == "/",
        INVALID
    );
    let authority = uri.authority().ok_or_else(|| anyhow::anyhow!(INVALID))?;
    let host = authority.host();
    let port = authority.as_str().strip_prefix(host).and_then(|rest| match rest {
        "" => Some(None),
        _ => rest
            .strip_prefix(':')
            .and_then(|p| p.parse::<u16>().ok())
            .filter(|p| *p != 0)
            .map(Some),
    });
    // A trailing-dot host never equals the Host or Origin a browser sends, so every request would be refused.
    anyhow::ensure!(!host.is_empty() && !host.ends_with('.'), INVALID);
    let host = host.to_ascii_lowercase();
    match port.ok_or_else(|| anyhow::anyhow!(INVALID))? {
        Some(port) if port != 443 => Ok(format!("https://{host}:{port}")),
        _ => Ok(format!("https://{host}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_hostname_and_protocol_boundaries() {
        let mut c = Config::default();
        assert!(c.validate().is_ok());
        c.mode = "named".into();
        for h in [
            "",
            "https://mini.example.com",
            "mini.example.com:443",
            "x/evil.com",
            "a..com",
            "-a.com",
        ] {
            c.public_hostname = h.into();
            assert!(c.validate().is_err(), "{h}");
        }
        c.public_hostname = "mini.example.com".into();
        assert!(c.validate().is_ok());
        c.dns_protocol = "warp".into();
        assert!(c.validate().is_err());
    }

    #[test]
    fn direct_origin_accepts_https_host_port_and_ip() {
        for (given, origin) in [
            ("https://mini.example", "https://mini.example"),
            ("https://mini.example/", "https://mini.example"),
            ("https://Mini.Example:8443", "https://mini.example:8443"),
            ("https://mini.example:443", "https://mini.example"),
            ("https://127.0.0.1:8443/", "https://127.0.0.1:8443"),
            ("https://[::1]:8443", "https://[::1]:8443"),
            ("https://localhost:8443", "https://localhost:8443"),
        ] {
            assert_eq!(direct_origin(given).unwrap(), origin, "{given}");
        }
    }

    #[test]
    fn direct_origin_refuses_http_localhost_path_query_fragment_and_userinfo() {
        for bad in [
            "",
            "mini.example",
            "http://mini.example",
            "http://localhost",
            "http://localhost:8080",
            "https://",
            "https://mini.example/app",
            "https://mini.example//",
            "https://mini.example?x=1",
            "https://mini.example/?x=1",
            "https://mini.example#top",
            "https://user@mini.example",
            "https://user:pw@mini.example",
            "https://mini.example:",
            "https://mini.example:0",
            "https://mini.example:99999",
            "https://mini .example",
            "ftp://mini.example",
            "https://mini.example.",
            "https://mini.example./",
            "https://mini.example.:8443",
        ] {
            assert!(direct_origin(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn direct_origin_normalises_scheme_and_host_case() {
        assert_eq!(direct_origin("HTTPS://Mini.Example:443").unwrap(), "https://mini.example");
    }

    #[test]
    fn changing_the_sign_in_account_is_a_connection_change() {
        let before = Config::default();
        let after = Config { sign_in_account: "acct-2".into(), ..Config::default() };
        assert!(before.connection_changed(&after));
        // ...but a running tunnel keeps its address: the account is read per request.
        assert!(!before.transport_changed(&after));
        assert!(!before.connection_changed(&before.clone()));
        // Settings that open no session stay outside the comparison.
        let after = Config { auto_start: true, ..Config::default() };
        assert!(!before.connection_changed(&after));
    }

    #[test]
    fn direct_mode_needs_a_public_url() {
        let mut c = Config {
            mode: "direct".into(),
            ..Config::default()
        };
        assert!(c.validate().is_err());
        c.public_url = "http://mini.example".into();
        assert!(c.validate().is_err());
        c.public_url = "https://mini.example".into();
        assert!(c.validate().is_ok());
        // The address only matters in direct mode; tunnel modes ignore it.
        c.mode = "quick".into();
        c.public_url = "not a url".into();
        assert!(c.validate().is_ok());
    }

    #[test]
    fn old_config_without_new_keys_loads() {
        let c: Config = serde_json::from_value(serde_json::json!({
            "mode":"named","publicHostname":"mini.example.com","dnsEnabled":false,"dnsProtocol":"auto",
            "dnsIpv6":false,"tunnelProtocol":"http2","originPort":17411,"autoStart":false,"preventSleep":false
        }))
        .unwrap();
        assert_eq!((c.public_url.as_str(), c.sign_in_account.as_str()), ("", ""));
        let back = serde_json::to_value(&c).unwrap();
        assert_eq!(back["publicUrl"], "");
        assert_eq!(back["signInAccount"], "");
    }
}
