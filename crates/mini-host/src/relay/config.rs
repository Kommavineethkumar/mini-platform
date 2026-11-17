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
        }
    }
}

impl Config {
    pub fn connection_changed(&self, other: &Self) -> bool {
        self.mode != other.mode
            || self.public_hostname != other.public_hostname
            || self.dns_enabled != other.dns_enabled
            || self.dns_protocol != other.dns_protocol
            || self.dns_ipv6 != other.dns_ipv6
            || self.tunnel_protocol != other.tunnel_protocol
            || self.origin_port != other.origin_port
    }

    pub fn validate(&self) -> anyhow::Result<()> {
        anyhow::ensure!(
            !self.prevent_sleep || cfg!(target_os = "macos"),
            "Keep awake is available on macOS only."
        );
        anyhow::ensure!(
            matches!(self.mode.as_str(), "quick" | "named"),
            "Choose a quick or named tunnel."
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
        Ok(())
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
}
