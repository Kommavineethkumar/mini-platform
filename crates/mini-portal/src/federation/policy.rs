//! Whom an org exchanges mail and direct messages with (docs/design/company-and-federation.md § 3, Policy).
//!
//! An entry names a portal and optionally one org on it: `*` (anyone), `portal.example.com`, `portal.example.com/acme`,
//! `local` (every other org on this portal) or `local/acme`. A deny entry wins over an allow entry. An org that is not
//! enabled, or whose allow list is empty, exchanges nothing.
//!
//! An org on another portal is known only by its slug there. An org of this portal is named by its slug when an admin
//! types it, but stored and matched by its id (`local/<org id>`), so a renamed org keeps its entries and an org that later
//! takes the old slug inherits none; it is shown by the slug it has now.

use crate::model::Host;
use mini_contract::{MiniError, MiniResult};
use serde_json::{json, Value};

/// The name policy entries, payloads and conversation origins use for this portal's other orgs.
pub const LOCAL: &str = "local";
pub const MAX_ENTRIES: usize = 200;

/// The other side of a delivery: another org on this portal, or another portal.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Peer {
    Local,
    Remote(Host),
}

impl Peer {
    pub fn parse(s: &str) -> Option<Peer> {
        if s == LOCAL {
            return Some(Peer::Local);
        }
        Host::parse(s).map(Peer::Remote)
    }

    pub fn as_str(&self) -> &str {
        match self {
            Peer::Local => LOCAL,
            Peer::Remote(h) => h.as_str(),
        }
    }

    pub fn host(&self) -> Option<&Host> {
        match self {
            Peer::Local => None,
            Peer::Remote(h) => Some(h),
        }
    }
}

impl std::fmt::Display for Peer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum PortalPattern {
    Any,
    Is(Peer),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    portal: PortalPattern,
    org: Option<String>,
}

fn is_slug(s: &str) -> bool {
    (1..=48).contains(&s.len())
        && s.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
        && !s.starts_with('-')
        && !s.ends_with('-')
}

fn is_org_id(s: &str) -> bool {
    (1..=128).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-' | b'.'))
}

/// `*`, or a portal and the org named after the `/`, unchecked.
fn split(s: &str) -> Option<(PortalPattern, Option<&str>)> {
    if s == "*" {
        return Some((PortalPattern::Any, None));
    }
    let (portal, org) = match s.split_once('/') {
        Some((p, o)) => (p, Some(o)),
        None => (s, None),
    };
    Some((PortalPattern::Is(Peer::parse(portal)?), org))
}

impl Entry {
    /// One entry as stored (canonical): an org of this portal by its id.
    pub fn parse(s: &str) -> Option<Entry> {
        let (portal, org) = split(s)?;
        let ok = match (&portal, org) {
            (_, None) => true,
            (PortalPattern::Is(Peer::Local), Some(o)) => is_org_id(o),
            (PortalPattern::Is(Peer::Remote(_)), Some(o)) => is_slug(o),
            (PortalPattern::Any, Some(_)) => false,
        };
        ok.then(|| Entry { portal, org: org.map(String::from) })
    }

    /// As people read it: an org of this portal by its slug now (`slug_of` its id), `None` when that org is gone.
    fn shown(&self, slug_of: &mut dyn FnMut(&str) -> Option<String>) -> Option<String> {
        match (&self.portal, &self.org) {
            (PortalPattern::Is(Peer::Local), Some(id)) => slug_of(id).map(|s| format!("{LOCAL}/{s}")),
            _ => Some(self.to_string()),
        }
    }

    fn portal_matches(&self, peer: &Peer) -> bool {
        match &self.portal {
            PortalPattern::Any => true,
            PortalPattern::Is(p) => p == peer,
        }
    }

    fn matches(&self, peer: &Peer, org: &str) -> bool {
        self.portal_matches(peer) && self.org.as_deref().is_none_or(|o| o == org)
    }
}

impl std::fmt::Display for Entry {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match (&self.portal, &self.org) {
            (PortalPattern::Any, _) => f.write_str("*"),
            (PortalPattern::Is(p), None) => write!(f, "{p}"),
            (PortalPattern::Is(p), Some(o)) => write!(f, "{p}/{o}"),
        }
    }
}

/// An org's federation settings. The default exchanges nothing.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct OrgPolicy {
    pub enabled: bool,
    pub allow: Vec<Entry>,
    pub deny: Vec<Entry>,
}

impl OrgPolicy {
    /// Mail from org `org` on `peer` may arrive here: an org id for [`Peer::Local`], else the org's slug on that portal.
    pub fn admits(&self, peer: &Peer, org: &str) -> bool {
        self.enabled && !self.deny.iter().any(|e| e.matches(peer, org)) && self.allow.iter().any(|e| e.matches(peer, org))
    }

    /// Mail may leave for `peer`. On another portal the receiving org is that portal's to decide, so only a whole-portal
    /// deny refuses it here, and any allow entry for the portal lets it go (the receiver applies its own policy too).
    pub fn reaches(&self, peer: &Peer, org: Option<&str>) -> bool {
        match org {
            Some(o) => self.admits(peer, o),
            None => {
                self.enabled
                    && !self.deny.iter().any(|e| e.org.is_none() && e.portal_matches(peer))
                    && self.allow.iter().any(|e| e.portal_matches(peer))
            }
        }
    }

    /// As stored (this portal's orgs by id).
    pub fn to_json(&self) -> Value {
        let list = |l: &[Entry]| l.iter().map(Entry::to_string).collect::<Vec<_>>();
        json!({"enabled": self.enabled, "allow": list(&self.allow), "deny": list(&self.deny)})
    }

    /// As people read and type it: this portal's orgs by their slug now (`slug_of` an org id); entries for an org that is
    /// gone are left out, since they match nothing.
    pub fn to_json_named(&self, slug_of: &mut dyn FnMut(&str) -> Option<String>) -> Value {
        let mut list = |l: &[Entry]| l.iter().filter_map(|e| e.shown(&mut *slug_of)).collect::<Vec<_>>();
        let (allow, deny) = (list(&self.allow), list(&self.deny));
        json!({"enabled": self.enabled, "allow": allow, "deny": deny})
    }

    /// Stored lists (written by [`parse_list`]); an entry that no longer parses is dropped rather than widening anything.
    pub fn from_stored(enabled: bool, allow: &[String], deny: &[String]) -> OrgPolicy {
        let list = |l: &[String]| l.iter().filter_map(|s| Entry::parse(s)).collect();
        OrgPolicy { enabled, allow: list(allow), deny: list(deny) }
    }
}

/// Entries as an admin typed them: trimmed, lowercased, deduplicated, and an org of this portal (`local/<slug>`) turned
/// into its id by `org_id` (its slug's org, if any). A bad one, or one naming no org here, is refused by name.
pub fn parse_list(field: &str, raw: &[String], org_id: &mut dyn FnMut(&str) -> MiniResult<Option<String>>) -> MiniResult<Vec<Entry>> {
    let mut out: Vec<Entry> = Vec::new();
    for r in raw {
        let s = r.trim().trim_end_matches('/').to_ascii_lowercase();
        if s.is_empty() {
            continue;
        }
        let bad = |why: &str| {
            MiniError::invalid(format!("'{}' in {field} {why}", r.chars().take(120).collect::<String>()))
                .with_detail(json!({"code": "bad_entry", "field": field, "entry": r}))
        };
        let shape = "is not a portal or org: use portal.example.com, portal.example.com/org-slug, local/org-slug or *.";
        let e = match split(&s) {
            Some((PortalPattern::Is(Peer::Local), Some(slug))) if is_slug(slug) => match org_id(slug)? {
                Some(id) => Entry { portal: PortalPattern::Is(Peer::Local), org: Some(id) },
                None => return Err(bad("names no organisation on this portal.")),
            },
            Some((PortalPattern::Is(Peer::Local), Some(_))) => return Err(bad(shape)),
            _ => Entry::parse(&s).ok_or_else(|| bad(shape))?,
        };
        if !out.contains(&e) {
            out.push(e);
        }
    }
    if out.len() > MAX_ENTRIES {
        return Err(MiniError::invalid(format!("{field} holds at most {MAX_ENTRIES} entries.")));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn host(s: &str) -> Peer {
        Peer::Remote(Host::parse(s).unwrap())
    }

    /// Every slug names an org here, whose id is `org_<slug>`.
    fn ids(slug: &str) -> MiniResult<Option<String>> {
        Ok(Some(format!("org_{slug}")))
    }

    fn policy(allow: &[&str], deny: &[&str]) -> OrgPolicy {
        let l = |v: &[&str]| parse_list("x", &v.iter().map(|s| s.to_string()).collect::<Vec<_>>(), &mut ids).unwrap();
        OrgPolicy { enabled: true, allow: l(allow), deny: l(deny) }
    }

    #[test]
    fn nothing_is_exchanged_by_default_or_when_off() {
        assert!(!OrgPolicy::default().admits(&host("a.test"), "x"));
        assert!(!OrgPolicy::default().reaches(&Peer::Local, Some("x")));
        let mut p = policy(&["*"], &[]);
        assert!(p.admits(&host("a.test"), "x") && p.admits(&Peer::Local, "org_y"));
        p.enabled = false;
        assert!(!p.admits(&host("a.test"), "x"));
        assert!(!policy(&[], &[]).admits(&Peer::Local, "org_x"), "enabled with an empty allow list admits nobody");
    }

    #[test]
    fn entries_name_a_portal_or_one_org_on_it_and_deny_wins() {
        let p = policy(&["portal.example.com", "other.test/acme", "local/beta"], &["portal.example.com/evil", "local/beta"]);
        assert!(p.admits(&host("portal.example.com"), "good"));
        assert!(!p.admits(&host("portal.example.com"), "evil"));
        assert!(p.admits(&host("other.test"), "acme"));
        assert!(!p.admits(&host("other.test"), "acme2"));
        assert!(!p.admits(&Peer::Local, "org_beta"), "deny wins");
        assert!(!p.admits(&Peer::Local, "beta"), "matched by id, not by slug");
        assert!(!p.admits(&host("portal.example.com:8443"), "good"), "a port is part of the portal");
        // outbound to another portal: the receiving org is not known here
        assert!(p.reaches(&host("other.test"), None));
        assert!(p.reaches(&host("portal.example.com"), None), "a deny for one org there does not stop the portal");
        assert!(!policy(&["*"], &["bad.test"]).reaches(&host("bad.test"), None));
        assert!(!p.reaches(&host("third.test"), None));
    }

    #[test]
    fn typed_entries_are_cleaned_and_bad_ones_named() {
        let got = parse_list("allow", &[" Portal.Example.com/ ".into(), "portal.example.com".into(), "LOCAL/Acme".into(), "".into()], &mut ids).unwrap();
        assert_eq!(got.iter().map(Entry::to_string).collect::<Vec<_>>(), ["portal.example.com", "local/org_acme"], "stored by id");
        let p = OrgPolicy { enabled: true, allow: got, deny: vec![] };
        let named = p.to_json_named(&mut |id| id.strip_prefix("org_").filter(|s| *s != "gone").map(String::from));
        assert_eq!(named["allow"], json!(["portal.example.com", "local/acme"]), "shown by slug");
        for bad in ["http://x.test", "x.test/a/b", "x.test/-a", "*/acme", "a b", "x.test:0", "local/org_x"] {
            let e = parse_list("allow", &[bad.into()], &mut ids).unwrap_err();
            assert_eq!(e.detail.unwrap()["code"], "bad_entry", "{bad}");
        }
        let e = parse_list("deny", &["local/nobody".into()], &mut |_| Ok(None)).unwrap_err();
        assert_eq!(e.detail.unwrap()["code"], "bad_entry", "an org that is not here");
        assert_eq!(Entry::parse("local/org_01ab").map(|e| e.to_string()).as_deref(), Some("local/org_01ab"));
        assert!(Entry::parse("x.test/org_01ab").is_none(), "an org on another portal is a slug");
        let many: Vec<String> = (0..=MAX_ENTRIES).map(|i| format!("h{i}.test")).collect();
        assert!(parse_list("allow", &many, &mut ids).is_err());
    }
}
