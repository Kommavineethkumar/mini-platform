//! App file grants: an installed app's files reach its frame only under an unguessable path that
//! covers that one app id and version. The Relay gateway keeps a table of them for its
//! `/_relay/assets/{grant}/...` paths.
//!
//! A `Referer` cannot tell the shell from an app's frame (the frame can strip its path, or move to
//! another one), so a grant is minted only when the browser says the shell or the person asked
//! ([`asker`]); an app's frame asking for another app's public name is refused outright.

use axum::http::HeaderMap;
use std::collections::HashMap;

/// How long a grant keeps working after its last use. Each use renews it.
pub(crate) const GRANT_IDLE_MS: i64 = 8 * 60 * 60 * 1000;
/// The same for the windows of this computer. An app stays open there for days, and still has parts to load when they are first
/// used: with its grant gone those fail until the app is opened anew. The table's size is what bounds it.
pub(crate) const WINDOW_GRANT_IDLE_MS: i64 = 90 * 24 * 60 * 60 * 1000;
/// Where the local host serves an app's files under a grant: `/_grant/{grant}/apps/{id}/{version}/{file}`.
/// The Relay gateway has its own, `/_relay/assets/{grant}/...`.
pub(crate) const GRANT_PREFIX: &str = "/_grant/";
/// The most grants a table holds; minting past it drops expired grants, then the least recently used.
pub(crate) const MAX_GRANTS: usize = 1024;
/// The most grants one owner (a Relay session) holds in a shared table, so it cannot evict another's:
/// the table holds every session's full share (`relay::sessions` checks this at compile time).
pub(crate) const MAX_GRANTS_PER_OWNER: usize = 32;

/// Who the browser says made a request, from `Sec-Fetch-Site`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Asker {
    /// `same-origin` (the shell framing an app) or `none` (the person, a top-level webview).
    Own,
    /// `cross-site` or `same-site` (a sandboxed frame, another site), or a header that is sent twice,
    /// is not text or says anything else.
    Foreign,
    /// No `Sec-Fetch-Site`: a browser without fetch metadata, or a non-browser client.
    Unknown,
}

/// What `Sec-Fetch-Site` says about who made the request.
pub(crate) fn asker(headers: &HeaderMap) -> Asker {
    let mut values = headers.get_all("sec-fetch-site").iter();
    let Some(first) = values.next() else {
        return Asker::Unknown;
    };
    if values.next().is_some() {
        return Asker::Foreign;
    }
    match first.to_str() {
        Ok("same-origin" | "none") => Asker::Own,
        _ => Asker::Foreign,
    }
}

/// One app id and version, as `/apps/{id}/{version}/` names it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Package {
    id: String,
    version: String,
}

impl Package {
    /// The package a public app path (`/apps/{id}/{version}/{file}`) names, when that path stays in it.
    pub(crate) fn of_path(path: &str) -> Option<Package> {
        let rest = path.strip_prefix("/apps/")?;
        let mut parts = rest.splitn(3, '/');
        let (id, version, _) = (parts.next()?, parts.next()?, parts.next()?);
        let package = Package { id: id.into(), version: version.into() };
        (plain(id) && plain(version) && package.contains(path)).then_some(package)
    }

    /// The package `prefix` (`/apps/{id}/{version}/`) names.
    pub(crate) fn of_prefix(prefix: &str) -> Option<Package> {
        let rest = prefix.strip_prefix("/apps/")?.strip_suffix('/')?;
        let (id, version) = rest.split_once('/')?;
        let package = Package { id: id.into(), version: version.into() };
        (plain(id) && plain(version)).then_some(package)
    }

    /// The public path every file of this package starts with: `/apps/{id}/{version}/`.
    pub(crate) fn prefix(&self) -> String {
        format!("/apps/{}/{}/", self.id, self.version)
    }

    /// Whether `path` is a file of this package: under its prefix, and no segment after it leaves
    /// its directory (`.`, `..` or a separator, plain or percent-encoded).
    pub(crate) fn contains(&self, path: &str) -> bool {
        let Some(rest) = path
            .strip_prefix("/apps/")
            .and_then(|s| s.strip_prefix(self.id.as_str()))
            .and_then(|s| s.strip_prefix('/'))
            .and_then(|s| s.strip_prefix(self.version.as_str()))
            .and_then(|s| s.strip_prefix('/'))
        else {
            return false;
        };
        rest.split('/').all(inside)
    }
}

/// A segment that names one thing: not empty, not `.` or `..`, and no separator, even encoded.
fn plain(segment: &str) -> bool {
    !segment.is_empty() && inside(segment)
}

/// A segment that does not leave its directory: not `.` or `..`, and no separator, even encoded.
fn inside(segment: &str) -> bool {
    if !segment.as_bytes().iter().any(|&b| b == b'%' || b == b'+') {
        return !matches!(segment, "." | "..") && !segment.contains(['/', '\\']);
    }
    let decoded = crate::auth::percent_decode(segment);
    !matches!(decoded.as_str(), "." | "..") && !decoded.contains(['/', '\\'])
}

struct Entry<O> {
    owner: O,
    package: Package,
    /// When it was minted or last opened (ms).
    used: i64,
}

/// A bounded table of grants. `O` is what a grant belongs to besides its package (the Relay
/// session on the gateway; nothing elsewhere).
pub(crate) struct Grants<O> {
    entries: HashMap<String, Entry<O>>,
    idle_ms: i64,
}

impl<O> Default for Grants<O> {
    fn default() -> Self {
        Grants { entries: HashMap::new(), idle_ms: GRANT_IDLE_MS }
    }
}

fn expired(used: i64, now: i64, idle_ms: i64) -> bool {
    now.saturating_sub(used) >= idle_ms
}

impl<O> Grants<O> {
    /// A table for the windows of this computer ([`WINDOW_GRANT_IDLE_MS`]).
    pub(crate) fn for_windows() -> Self {
        Grants { idle_ms: WINDOW_GRANT_IDLE_MS, ..Default::default() }
    }

    /// A fresh grant for `package`, owned by `owner`. Every navigation gets its own; a full table
    /// first drops every expired grant, then the least recently used one.
    pub(crate) fn mint(&mut self, owner: O, package: Package, now: i64) -> String {
        let idle_ms = self.idle_ms;
        if self.entries.len() >= MAX_GRANTS {
            self.entries.retain(|_, entry| !expired(entry.used, now, idle_ms));
        }
        if self.entries.len() >= MAX_GRANTS {
            let oldest = self.entries.iter().min_by_key(|(_, entry)| entry.used).map(|(grant, _)| grant.clone());
            if let Some(oldest) = oldest {
                self.entries.remove(&oldest);
            }
        }
        let grant = crate::state::random_token("masset");
        self.entries.insert(grant.clone(), Entry { owner, package, used: now });
        grant
    }

    /// [`Grants::mint`] in a table several owners share (the Relay sessions): an owner holding
    /// [`MAX_GRANTS_PER_OWNER`], or minting into a full table, first drops its own expired
    /// grants, then its own least recently used one, so it never evicts another owner's grants
    /// however many it mints. Only an owner holding none falls back to the table's own eviction.
    pub(crate) fn mint_for(&mut self, owner: O, package: Package, now: i64) -> String
    where
        O: PartialEq,
    {
        let idle_ms = self.idle_ms;
        let held = |entries: &HashMap<String, Entry<O>>| entries.values().filter(|entry| entry.owner == owner).count();
        let crowded = |entries: &HashMap<String, Entry<O>>| {
            held(entries) >= MAX_GRANTS_PER_OWNER || entries.len() >= MAX_GRANTS
        };
        if crowded(&self.entries) {
            self.entries.retain(|_, entry| entry.owner != owner || !expired(entry.used, now, idle_ms));
        }
        if crowded(&self.entries) {
            let oldest = self
                .entries
                .iter()
                .filter(|(_, entry)| entry.owner == owner)
                .min_by_key(|(_, entry)| entry.used)
                .map(|(grant, _)| grant.clone());
            if let Some(oldest) = oldest {
                self.entries.remove(&oldest);
            }
        }
        self.mint(owner, package, now)
    }

    /// Like [`Grants::mint_for`], but reuses an existing live grant owned by `owner` for the exact
    /// same `package` (renewing its idle timer). Used for immutable `version~sha256` packages on
    /// Relay so reopening an app hits the browser's HTTP and V8 bytecode cache instead of forcing a
    /// cold WAN download behind a new random URL prefix.
    pub(crate) fn mint_for_or_reuse(&mut self, owner: O, package: Package, now: i64) -> String
    where
        O: PartialEq,
    {
        let idle_ms = self.idle_ms;
        for (grant, entry) in self.entries.iter_mut() {
            if entry.owner == owner && entry.package == package && !expired(entry.used, now, idle_ms) {
                entry.used = entry.used.max(now);
                return grant.clone();
            }
        }
        self.mint_for(owner, package, now)
    }

    /// The owner of `grant` when it is live and covers `path`; opening it renews it. An expired
    /// grant is removed, so it stays gone however the clock moves afterwards.
    pub(crate) fn open(&mut self, grant: &str, path: &str, now: i64) -> Option<&O> {
        if expired(self.entries.get(grant)?.used, now, self.idle_ms) {
            self.entries.remove(grant);
            return None;
        }
        let entry = self.entries.get_mut(grant)?;
        if !entry.package.contains(path) {
            return None;
        }
        entry.used = entry.used.max(now);
        Some(&entry.owner)
    }

    /// Keeps only the grants whose owner `keep` accepts.
    pub(crate) fn retain(&mut self, mut keep: impl FnMut(&O) -> bool) {
        self.entries.retain(|_, entry| keep(&entry.owner));
    }

    pub(crate) fn clear(&mut self) {
        self.entries.clear();
    }

    #[cfg(test)]
    pub(crate) fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    #[cfg(test)]
    pub(crate) fn len(&self) -> usize {
        self.entries.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOUR: i64 = 60 * 60 * 1000;
    const START: i64 = 1_000_000;

    fn notes() -> Package {
        Package::of_prefix("/apps/notes/1.0.0/").unwrap()
    }

    fn mint(grants: &mut Grants<()>, package: Package, now: i64) -> String {
        grants.mint((), package, now)
    }

    #[test]
    fn each_navigation_gets_a_fresh_grant() {
        let mut grants = Grants::default();
        let first = mint(&mut grants, notes(), START);
        let second = mint(&mut grants, notes(), START);
        assert_ne!(first, second);
        assert_eq!(grants.len(), 2);
        for grant in [&first, &second] {
            assert!(grants.open(grant, "/apps/notes/1.0.0/main.js", START).is_some());
        }
    }

    #[test]
    fn a_grant_unused_for_eight_hours_stops_working() {
        let mut grants = Grants::default();
        let grant = mint(&mut grants, notes(), START);
        assert!(grants.open(&grant, "/apps/notes/1.0.0/main.js", START + GRANT_IDLE_MS - 1).is_some());
        let idle_from = START + GRANT_IDLE_MS - 1;
        assert!(grants.open(&grant, "/apps/notes/1.0.0/main.js", idle_from + GRANT_IDLE_MS).is_none());
        // An expired grant is gone: it does not come back however the clock moves.
        assert!(grants.open(&grant, "/apps/notes/1.0.0/main.js", idle_from).is_none());
        assert_eq!(grants.len(), 0);
    }

    #[test]
    fn an_app_left_open_over_a_holiday_still_loads_its_parts() {
        let mut grants = Grants::for_windows();
        let grant = mint(&mut grants, notes(), START);
        assert!(grants.open(&grant, "/apps/notes/1.0.0/main.js", START + 21 * 24 * HOUR).is_some());
    }

    #[test]
    fn a_used_grant_is_renewed() {
        let mut grants = Grants::default();
        let grant = mint(&mut grants, notes(), START);
        let mut now = START;
        // Used every seven hours for two days: never eight hours idle, so it keeps working.
        for _ in 0..7 {
            now += 7 * HOUR;
            assert!(grants.open(&grant, "/apps/notes/1.0.0/index.html", now).is_some(), "{now}");
        }
        assert!(grants.open(&grant, "/apps/notes/1.0.0/index.html", now + GRANT_IDLE_MS).is_none());
    }

    #[test]
    fn a_full_table_drops_the_least_recently_used_grant() {
        let mut grants = Grants::default();
        let oldest = mint(&mut grants, notes(), START);
        let rest: Vec<String> = (1..MAX_GRANTS as i64).map(|i| mint(&mut grants, notes(), START + i)).collect();
        // The oldest grant is used again: the next oldest is now the least recently used.
        let now = START + MAX_GRANTS as i64;
        assert!(grants.open(&oldest, "/apps/notes/1.0.0/a.js", now).is_some());
        let newest = mint(&mut grants, notes(), now + 1);
        assert_eq!(grants.len(), MAX_GRANTS);
        assert!(grants.open(&newest, "/apps/notes/1.0.0/a.js", now + 2).is_some());
        assert!(grants.open(&oldest, "/apps/notes/1.0.0/a.js", now + 2).is_some());
        assert!(grants.open(&rest[0], "/apps/notes/1.0.0/a.js", now + 2).is_none());
        assert!(grants.open(&rest[1], "/apps/notes/1.0.0/a.js", now + 2).is_some());
    }

    #[test]
    fn a_full_table_drops_every_expired_grant_first() {
        let mut grants = Grants::default();
        for i in 0..MAX_GRANTS as i64 - 1 {
            mint(&mut grants, notes(), START + i);
        }
        let live = mint(&mut grants, notes(), START + GRANT_IDLE_MS);
        let now = START + MAX_GRANTS as i64 + GRANT_IDLE_MS;
        let newest = mint(&mut grants, notes(), now);
        // The expired grants are all gone, and both live ones are kept.
        assert_eq!(grants.len(), 2);
        assert!(grants.open(&live, "/apps/notes/1.0.0/a.js", now).is_some());
        assert!(grants.open(&newest, "/apps/notes/1.0.0/a.js", now).is_some());
    }

    #[test]
    fn a_grant_for_one_app_does_not_open_another() {
        let mut grants = Grants::default();
        let grant = mint(&mut grants, notes(), START);
        for path in [
            "/apps/other/1.0.0/main.js",
            "/apps/notes/1.0.01/main.js",
            "/apps/notes/1.0.0",
            "/apps/notes/1.0.0/../../other/1.0.0/main.js",
            "/apps/notes/1.0.0/%2e%2e/%2E%2E/other/1.0.0/main.js",
            "/apps/notes/1.0.0/ui/..%2F..%2F..%2Fother/1.0.0/main.js",
            "/apps/notes/1.0.0/./main.js",
            "/apps/notes/1.0.0/a\\..\\..\\b",
            "/_grant/x/apps/notes/1.0.0/main.js",
        ] {
            assert!(grants.open(&grant, path, START).is_none(), "{path}");
        }
        assert!(grants.open(&grant, "/apps/notes/1.0.0/", START).is_some());
        assert!(grants.open(&grant, "/apps/notes/1.0.0/ui/index.html", START).is_some());
        assert!(grants.open("masset_made_up", "/apps/notes/1.0.0/main.js", START).is_none());
        assert_eq!(Package::of_path("/apps/notes/1.0.01/main.js"), Package::of_prefix("/apps/notes/1.0.01/"));
        assert_ne!(Package::of_path("/apps/notes/1.0.01/main.js"), Some(notes()));
        assert_eq!(Package::of_path("/apps/../1.0.0/main.js"), None);
        assert_eq!(Package::of_path("/apps/notes/1.0.0/../x"), None);
    }

    #[test]
    fn only_same_origin_or_none_says_the_shell_or_the_person_asked() {
        let with = |values: &[&'static str]| {
            let mut headers = HeaderMap::new();
            for value in values {
                headers.append("sec-fetch-site", axum::http::HeaderValue::from_static(value));
            }
            asker(&headers)
        };
        assert_eq!(with(&["same-origin"]), Asker::Own);
        assert_eq!(with(&["none"]), Asker::Own);
        assert_eq!(with(&["cross-site"]), Asker::Foreign);
        assert_eq!(with(&["same-site"]), Asker::Foreign);
        assert_eq!(with(&["Same-Origin"]), Asker::Foreign);
        assert_eq!(with(&["same-origin", "same-origin"]), Asker::Foreign);
        assert_eq!(with(&[]), Asker::Unknown);
    }

    #[test]
    fn one_session_filling_its_grants_does_not_evict_anothers() {
        let file = "/apps/notes/1.0.0/main.js";
        let mut grants = Grants::<&str>::default();
        let theirs = grants.mint_for("b", notes(), START);
        // Far more than a table holds, all from one session, and all live.
        let mine: Vec<String> = (0..MAX_GRANTS + 10).map(|i| grants.mint_for("a", notes(), START + 1 + i as i64)).collect();
        let now = START + MAX_GRANTS as i64 + 20;
        assert_eq!(grants.open(&theirs, file, now), Some(&"b"));
        assert_eq!(grants.len(), MAX_GRANTS_PER_OWNER + 1);
        // The session's own least recently used went first; its newest are kept.
        assert!(grants.open(&mine[0], file, now).is_none());
        for grant in &mine[mine.len() - MAX_GRANTS_PER_OWNER..] {
            assert!(grants.open(grant, file, now).is_some());
        }
    }

    /// The F4 case with every Relay session slot taken: each session mints far past its cap
    /// and the table's bound is never what decides, so every session keeps its newest grants.
    #[test]
    fn many_sessions_filling_their_grants_do_not_evict_each_other() {
        let file = "/apps/notes/1.0.0/main.js";
        let sessions = crate::relay::sessions::MAX_SESSIONS;
        let mut grants = Grants::<usize>::default();
        let mut newest: Vec<Vec<String>> = vec![Vec::new(); sessions];
        let mut now = START;
        for round in 0..MAX_GRANTS_PER_OWNER + 10 {
            for (owner, held) in newest.iter_mut().enumerate() {
                now += 1;
                held.push(grants.mint_for(owner, notes(), now));
                if round >= MAX_GRANTS_PER_OWNER {
                    held.remove(0);
                }
            }
        }
        assert_eq!(grants.len(), sessions * MAX_GRANTS_PER_OWNER);
        for (owner, held) in newest.iter().enumerate() {
            for grant in held {
                assert_eq!(grants.open(grant, file, now), Some(&owner), "session {owner}");
            }
        }
    }

    /// A full table makes room from the minting owner's own grants before anyone else's.
    #[test]
    fn a_full_table_evicts_from_the_minting_session_first() {
        let file = "/apps/notes/1.0.0/main.js";
        let mut grants = Grants::<&str>::default();
        let mine = grants.mint_for("a", notes(), START);
        let theirs: Vec<String> = (1..MAX_GRANTS as i64).map(|i| grants.mint("b", notes(), START + i)).collect();
        assert_eq!(grants.len(), MAX_GRANTS);
        // `theirs[0]` is the least recently used after `mine`; `mine` is the one to go.
        let now = START + MAX_GRANTS as i64;
        grants.open(&mine, file, now);
        grants.mint_for("a", notes(), now + 1);
        assert_eq!(grants.len(), MAX_GRANTS);
        assert!(grants.open(&mine, file, now + 2).is_none());
        for grant in &theirs {
            assert!(grants.open(grant, file, now + 2).is_some());
        }
    }

    #[test]
    fn a_session_at_its_cap_drops_its_own_expired_grants_first() {
        let file = "/apps/notes/1.0.0/main.js";
        let mut grants = Grants::<&str>::default();
        let old = grants.mint_for("a", notes(), START);
        let later = START + GRANT_IDLE_MS / 2;
        let live: Vec<String> = (1..MAX_GRANTS_PER_OWNER).map(|i| grants.mint_for("a", notes(), later + i as i64)).collect();
        // `old` is the least recently used and expires first; the rest stay.
        let now = START + GRANT_IDLE_MS;
        let newest = grants.mint_for("a", notes(), now);
        assert_eq!(grants.len(), MAX_GRANTS_PER_OWNER);
        assert!(grants.open(&old, file, now).is_none());
        for grant in live.iter().chain([&newest]) {
            assert!(grants.open(grant, file, now).is_some());
        }
    }

    #[test]
    fn many_sessions_still_share_the_global_bound() {
        let mut grants = Grants::<usize>::default();
        for owner in 0..MAX_GRANTS / MAX_GRANTS_PER_OWNER + 2 {
            for i in 0..MAX_GRANTS_PER_OWNER {
                grants.mint_for(owner, notes(), START + (owner * MAX_GRANTS_PER_OWNER + i) as i64);
            }
        }
        assert_eq!(grants.len(), MAX_GRANTS);
    }

    #[test]
    fn wave8_package_contains_zero_alloc_fast_path() {
        let pkg = Package::of_prefix("/apps/dev.mini.canvas/1.2.3~abcdef012345/").unwrap();
        let ok_path = "/apps/dev.mini.canvas/1.2.3~abcdef012345/assets/index-9a8b7c6d.js";
        let bad_path = "/apps/dev.mini.canvas/1.2.3~abcdef012345/assets/%2e%2e/secret.txt";
        assert!(pkg.contains(ok_path));
        assert!(!pkg.contains(bad_path));
        // The fastest of ten rounds: another program taking the processor in one of them says nothing about this code.
        let mut avg_ns = f64::MAX;
        for _ in 0..10 {
            let t0 = std::time::Instant::now();
            let hits = (0..1_000).filter(|_| pkg.contains(std::hint::black_box(ok_path))).count();
            avg_ns = avg_ns.min(t0.elapsed().as_secs_f64() * 1_000_000_000.0 / 1_000.0);
            assert_eq!(hits, 1_000);
        }
        println!("[WAVE8 GUARD host/grants::Package::contains 10x1000] fastest avg={avg_ns:.1}ns");
        assert!(avg_ns < 5_000.0, "Package::contains regressed: {avg_ns:.1}ns");
    }
}
