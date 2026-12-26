//! `host.webview create {stayOut: {ownNetwork?, sites?, only?, httpsOnly?}}` (CONTRACT § 3.1): addresses a page may not go to, whoever sends it there:
//! its own script, a redirect or a frame in it. The engine refuses such an address before it is asked for, and the page stays
//! where it was. It is for a page nobody is looking at, which the app opened by itself (the Browser's page watcher).
//!
//! It goes by what the address says: a name for this computer or its network, a private IP address, a listed host. A public name
//! that leads to a private address is not known here, and what a page loads into itself (pictures, requests of its script) is not
//! held to it, as in any browser.

use mini_contract::{MiniError, MiniResult};
use serde_json::Value;

/// The `create` argument.
pub const ARG: &str = "stayOut";
/// Most sites of one page.
pub const MAX_SITES: usize = 2000;

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct StayOut {
    own_network: bool,
    /// Lower case, without a leading `*.`: the site itself and everything under it.
    sites: Vec<String>,
    /// Lower case: when there are any, the page goes nowhere else. `a.example` is that host alone, `*.a.example` what is under it, and
    /// with `https://` or `http://` before it only over that, at its usual port, as in the organization's `agent.domains`.
    only: Vec<String>,
    https_only: bool,
}

/// Why an address was refused, as `list` says it (`stayedOut`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refused {
    OwnNetwork,
    /// A listed site, one that is not among the only ones, or one without https.
    Site,
}

impl Refused {
    pub fn as_str(self) -> &'static str {
        match self {
            Refused::OwnNetwork => "ownNetwork",
            Refused::Site => "site",
        }
    }
}

fn under(host: &str, site: &str) -> bool {
    host.strip_suffix(site).is_some_and(|rest| rest.ends_with('.'))
}

/// `https://a.example` taken apart; a plain name has no scheme.
fn scheme_of(entry: &str) -> (Option<&str>, &str) {
    match entry.split_once("://") {
        Some((scheme @ ("http" | "https"), site)) => (Some(scheme), site),
        _ => (None, entry),
    }
}

impl StayOut {
    /// `create`'s `stayOut`. Absent, `null` or with nothing in it: `None`, and the page goes where any page may.
    pub fn parse(args: &Value) -> MiniResult<Option<StayOut>> {
        let bad = || MiniError::invalid(format!("stayOut must be {{ownNetwork?, httpsOnly?: true or false, sites?, only?: at most {MAX_SITES} host names}}."));
        let given = match args.get(ARG) {
            None | Some(Value::Null) => return Ok(None),
            Some(Value::Object(o)) if o.keys().all(|k| matches!(k.as_str(), "ownNetwork" | "sites" | "only" | "httpsOnly")) => o,
            Some(_) => return Err(bad()),
        };
        let flag = |key: &str| match given.get(key) {
            None | Some(Value::Null) => Ok(false),
            Some(v) => v.as_bool().ok_or_else(bad),
        };
        let hosts = |key: &str, scheme: bool| match given.get(key) {
            None | Some(Value::Null) => Ok(Vec::new()),
            Some(v) => v
                .as_array()
                .filter(|l| l.len() <= MAX_SITES)
                .ok_or_else(bad)?
                .iter()
                .map(|v| {
                    let site = v.as_str().map(|s| s.trim().trim_end_matches('.').to_ascii_lowercase()).ok_or_else(bad)?;
                    let name = if scheme { scheme_of(&site).1 } else { site.as_str() };
                    let name = name.strip_prefix("*.").unwrap_or(name);
                    let fits = !name.is_empty() && name.len() <= 260 && !name.chars().any(|c| c.is_whitespace() || c.is_control() || "/@?#*".contains(c));
                    fits.then(|| site.clone()).ok_or_else(bad)
                })
                .collect::<MiniResult<Vec<_>>>(),
        };
        let sites = hosts("sites", false)?.into_iter().map(|s| s.strip_prefix("*.").map(str::to_string).unwrap_or(s)).collect();
        let rule = StayOut { own_network: flag("ownNetwork")?, sites, only: hosts("only", true)?, https_only: flag("httpsOnly")? };
        Ok((rule != StayOut::default()).then_some(rule))
    }

    /// Whether nothing of the page may come from `host`: the person's own network, by name or address, and the listed sites. `only` and
    /// `httpsOnly` are about where the page itself goes: what it is made of may come from elsewhere.
    pub fn refuses_host(&self, host: &str) -> Option<Refused> {
        let host = host.trim_end_matches('.').to_ascii_lowercase();
        let bare = host.trim_start_matches('[').trim_end_matches(']');
        if self.own_network && (mini_caps::net::is_local_host(bare) || !bare.contains(['.', ':'])) {
            return Some(Refused::OwnNetwork);
        }
        self.sites.iter().any(|s| host == *s || under(&host, s)).then_some(Refused::Site)
    }

    /// Whether what the page connects to has to be looked at, too.
    pub fn guards_connections(&self) -> bool {
        self.own_network
    }

    /// Whether the page may not go to `url`, and why. Only web addresses have a place to go to: `about:blank` and a page's own
    /// `blob:` and `data:` documents are never refused.
    pub fn refuses(&self, url: &str) -> Option<Refused> {
        // The engines hand over an address as they read it: every spelling of an IPv4 address (`0x7f.1`) as its four numbers.
        let origin = super::sites::origin_of(url)?;
        let host = super::sites::host_of_origin(&origin)?.trim_end_matches('.');
        if let Some(why) = self.refuses_host(host) {
            return Some(why);
        }
        let under = |site: &str| under(host, site);
        let usual = |scheme: &str| origin.strip_prefix(scheme).and_then(|rest| rest.strip_prefix("://")).is_some_and(|at| at.trim_end_matches('.') == host);
        let allows = |entry: &String| {
            let (scheme, site) = scheme_of(entry);
            site.strip_prefix("*.").map_or(host == site, under) && scheme.is_none_or(usual)
        };
        let elsewhere = !self.only.is_empty() && !self.only.iter().any(allows);
        (elsewhere || (self.https_only && !origin.starts_with("https:"))).then_some(Refused::Site)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn of(v: Value) -> StayOut {
        StayOut::parse(&json!({ "stayOut": v })).unwrap().unwrap()
    }

    #[test]
    fn a_page_that_asks_for_nothing_goes_anywhere() {
        for args in [json!({}), json!({ "stayOut": null }), json!({ "stayOut": {} }), json!({ "stayOut": { "ownNetwork": false, "sites": [] } })] {
            assert_eq!(StayOut::parse(&args).unwrap(), None, "{args}");
        }
    }

    #[test]
    fn what_is_not_understood_is_refused_rather_than_left_out() {
        for v in [json!(true), json!([]), json!({ "ownNetwork": "yes" }), json!({ "sites": "a.example" }), json!({ "sites": [1] }), json!({ "sites": [""] }), json!({ "sites": ["https://a.example/"] }), json!({ "site": ["a.example"] }), json!({ "only": ["a b"] }), json!({ "only": ["https://a.example/"] }), json!({ "only": ["ftp://a.example"] }), json!({ "only": ["https://"] }), json!({ "httpsOnly": 1 }), json!({ "sites": vec!["a.example"; MAX_SITES + 1] })] {
            assert!(StayOut::parse(&json!({ "stayOut": v })).is_err());
        }
    }

    #[test]
    fn the_persons_own_network_by_name_and_by_address() {
        let s = of(json!({ "ownNetwork": true }));
        for url in ["http://localhost:8080/admin", "http://router/", "http://nas.local/", "http://x.internal/", "http://192.168.1.1/", "https://10.0.0.1/", "http://127.0.0.1:631/", "http://2130706433/", "http://a:b@10.0.0.1/", "http://[::1]/", "http://[fd00::1]/", "http://169.254.169.254/latest", "http://[::ffff:192.168.0.1]/", "http://LOCALHOST./"] {
            assert_eq!(s.refuses(url), Some(Refused::OwnNetwork), "{url}");
        }
        for url in ["https://shop.example/a", "http://93.184.216.34/", "http://[2606:4700::1111]/", "about:blank", "blob:https://shop.example/1", "data:text/html,x", "nonsense"] {
            assert_eq!(s.refuses(url), None, "{url}");
        }
    }

    #[test]
    fn only_some_sites_as_the_organization_writes_them() {
        let s = of(json!({ "only": ["Shop.example", "*.docs.example"] }));
        for url in ["https://shop.example/a", "http://shop.example/", "https://a.docs.example/", "about:blank"] {
            assert_eq!(s.refuses(url), None, "{url}");
        }
        for url in ["https://www.shop.example/", "https://docs.example/", "https://elsewhere.example/", "http://192.168.1.1/"] {
            assert_eq!(s.refuses(url), Some(Refused::Site), "{url}");
        }
        let s = of(json!({ "only": ["https://Shop.example", "http://*.docs.example", "[::1]"] }));
        for url in ["https://shop.example/a", "https://shop.example:443/", "https://shop.example./", "http://a.docs.example/", "http://[::1]:3000/"] {
            assert_eq!(s.refuses(url), None, "{url}");
        }
        for url in ["http://shop.example/", "https://shop.example:8443/", "http://shop.example:443/", "https://a.shop.example/", "https://a.docs.example/", "http://docs.example/", "https://shop.example@elsewhere.example/"] {
            assert_eq!(s.refuses(url), Some(Refused::Site), "{url}");
        }
        let s = of(json!({ "httpsOnly": true }));
        assert_eq!((s.refuses("https://shop.example/"), s.refuses("http://shop.example/")), (None, Some(Refused::Site)));
    }

    #[test]
    fn a_listed_site_and_what_is_under_it() {
        let s = of(json!({ "sites": ["Blocked.example", "*.worse.example", "10.0.0.7"] }));
        for url in ["https://blocked.example/x", "https://cdn.blocked.example/", "https://BLOCKED.example:8443/", "https://worse.example/", "https://a.worse.example/", "http://10.0.0.7/", "https://blocked.example./"] {
            assert_eq!(s.refuses(url), Some(Refused::Site), "{url}");
        }
        for url in ["https://notblocked.example/", "https://blocked.example.org/", "http://192.168.1.1/", "https://shop.example/?to=blocked.example"] {
            assert_eq!(s.refuses(url), None, "{url}");
        }
    }
}
