//! The sites an organization lets an agent act on: how its published list (`agent.domains`, CONTRACT § 4 "Org policy") is read. The
//! mirror of `sdk/types/agentSites.ts`, which says what each way of writing an entry means and is what the Browser and the Portal use;
//! both are checked against `sdk/js/contract/agentSites.cases.json`.
//!
//! The list gives access, so an entry never allows more than it plainly says, and one that is not understood allows nothing and is named.

use reqwest::Url;
use serde_json::Value;

/// An understood entry: `[http://|https://][*.]host`.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Site {
    /// Only this scheme, at its usual port. `None`: any scheme and port.
    scheme: Option<&'static str>,
    /// The hosts under `host`, not `host` itself.
    under: bool,
    host: String,
}

/// The published list. It is there only when it has an entry: one where nothing is understood allows no site.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AgentSites {
    sites: Vec<Site>,
    unread: Vec<String>,
}

/// The place an address leads to. `scheme` is `None` for one that names none (`shop.example/cart`, or an action's `domain`).
struct Place {
    scheme: Option<String>,
    host: String,
    usual_port: bool,
}

/// A host name the way an address spells it, or `None` when it is no name, or an address would make another name of it.
fn host_name(name: &str) -> Option<String> {
    let labels: Vec<&str> = name.split('.').collect();
    if name.contains('*') || labels.contains(&"") {
        return None;
    }
    let url = Url::parse(&format!("https://{name}/")).ok()?;
    let host = url.host_str()?;
    let spelled: Vec<&str> = host.split('.').collect();
    let same = spelled.len() == labels.len() && labels.iter().zip(&spelled).all(|(l, s)| if l.is_ascii() { l == s } else { s.starts_with("xn--") });
    same.then(|| host.to_string())
}

fn site(entry: &str) -> Option<Site> {
    let entry = entry.trim().to_ascii_lowercase();
    let (said, rest) = match entry.strip_prefix("https://") {
        Some(rest) => (Some("https"), rest),
        None => entry.strip_prefix("http://").map_or((None, entry.as_str()), |rest| (Some("http"), rest)),
    };
    let (under, rest) = rest.strip_prefix("*.").map_or((false, rest), |rest| (true, rest));
    let (place, path) = rest.find('/').map_or((rest, "/"), |at| rest.split_at(at));
    let (name, port) = match place.rsplit_once(':') {
        Some((name, port)) if !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit()) => (name, Some(port)),
        _ => (place, None),
    };
    let scheme = match port {
        None => said,
        Some("443") => Some("https"),
        Some("80") => Some("http"),
        Some(_) => return None, // another port says something else than a site does
    };
    if said.is_some() && scheme != said {
        return None;
    }
    let whole = name.strip_suffix('.');
    let name = whole.unwrap_or(name);
    if path != "/" && (scheme.is_some() || whole.is_some() || !name.is_ascii()) {
        return None;
    }
    Some(Site { scheme, under, host: host_name(name)? })
}

fn place(address: &str) -> Option<Place> {
    let address = address.trim();
    let named = address.split_once("://").is_some_and(|(s, _)| s.starts_with(|c: char| c.is_ascii_alphabetic()) && s.chars().all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c)));
    let url = if named { Url::parse(address) } else { Url::parse(&format!("https://{address}")) }.ok()?;
    let host = url.host_str()?.to_ascii_lowercase();
    let host = host.strip_suffix('.').unwrap_or(&host).to_string();
    Some(Place { scheme: named.then(|| url.scheme().to_string()), host, usual_port: url.port().is_none() })
}

impl AgentSites {
    /// The published value; `None` when it is no list or has nothing in it, and an agent may act anywhere.
    pub fn read(published: &Value) -> Option<AgentSites> {
        let mut list = AgentSites::default();
        for v in published.as_array()? {
            let entry = v.as_str().map_or_else(|| v.to_string(), |s| s.trim().to_string());
            if entry.is_empty() {
                continue;
            }
            match v.as_str().and_then(site) {
                Some(s) if !list.sites.contains(&s) => list.sites.push(s),
                None if !list.unread.contains(&entry) => list.unread.push(entry),
                _ => {}
            }
        }
        (list != AgentSites::default()).then_some(list)
    }

    /// The entries that allow nothing because they are not understood, as they were published.
    pub fn unread(&self) -> &[String] {
        &self.unread
    }

    /// May an agent act at `address`? When not, but its site is on the list for another scheme or port: that entry.
    pub fn allows(&self, address: &str) -> Result<(), Option<String>> {
        let at = place(address).ok_or(None)?;
        let mut only = None;
        for s in &self.sites {
            let named = if s.under { at.host.strip_suffix(&s.host).is_some_and(|rest| rest.ends_with('.')) } else { at.host == s.host };
            if !named {
                continue;
            }
            match s.scheme {
                None => return Ok(()),
                Some(scheme) if at.scheme.as_deref() == Some(scheme) && at.usual_port => return Ok(()),
                Some(scheme) => only = only.or_else(|| Some(format!("{scheme}://{}", at.host))),
            }
        }
        Err(only)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn cases() -> Value {
        serde_json::from_str(include_str!("../../../../sdk/js/contract/agentSites.cases.json")).unwrap()
    }

    fn spelled(s: &Site) -> String {
        format!("{}{}{}", s.scheme.map(|s| format!("{s}://")).unwrap_or_default(), if s.under { "*." } else { "" }, s.host)
    }

    #[test]
    fn an_entry_is_read_and_held_to_as_in_the_browser() {
        for c in cases()["entries"].as_array().unwrap() {
            let entry = c["entry"].as_str().unwrap();
            assert_eq!(site(entry).as_ref().map(spelled).as_deref(), c["site"].as_str(), "{entry:?}");
            let list = AgentSites::read(&json!([entry])).unwrap();
            assert_eq!(list.unread().len(), usize::from(c["site"].is_null()), "{entry:?}");
            for (key, allowed) in [("yes", true), ("no", false)] {
                for url in c[key].as_array().into_iter().flatten().filter_map(Value::as_str) {
                    assert_eq!(list.allows(url).is_ok(), allowed, "{entry:?} and {url}");
                }
            }
        }
    }

    #[test]
    fn a_published_list_is_read_as_in_the_browser() {
        for c in cases()["lists"].as_array().unwrap() {
            let list = AgentSites::read(&c["published"]).unwrap_or_default();
            assert_eq!(json!(list.sites.iter().map(spelled).collect::<Vec<_>>()), c["sites"], "{c}");
            assert_eq!(json!(list.unread()), c["unread"], "{c}");
            assert_eq!(AgentSites::read(&c["published"]).is_none(), c["sites"] == json!([]) && c["unread"] == json!([]), "{c}");
        }
    }

    /// An action may name its site without a scheme: that is enough for a plain entry, and says too little for one with a scheme.
    #[test]
    fn a_place_without_a_scheme() {
        let list = AgentSites::read(&json!(["shop.example", "https://bank.example/", "münchen.example"])).unwrap();
        for at in ["shop.example", "shop.example/cart?to=https://evil.example/", "Shop.Example:8443", " shop.example. ", "münchen.example"] {
            assert_eq!(list.allows(at), Ok(()), "{at}");
        }
        for at in ["evil.example\\@shop.example", "evil.example/?u=https://shop.example", "https:evil.example", "", "evil.example#@shop.example"] {
            assert_eq!(list.allows(at), Err(None), "{at}");
        }
        for at in ["bank.example", "http://bank.example/", "https://bank.example:8443/"] {
            assert_eq!(list.allows(at), Err(Some("https://bank.example".into())), "{at}");
        }
    }
}
