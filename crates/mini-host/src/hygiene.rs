//! Log hygiene (docs/design/data-protection.md DP10): no log line, panic message, activity summary or error
//! carries sealed content, keys, recovery keys or passphrases.
//!
//! * Types that hold secrets have a redacted `Debug` (`mini-seal`, the vault); errors carry reasons, never values.
//! * [`install_panic_hook`] replaces the default hook, which prints the panic *payload* (for example the text
//!   of an `expect` on a value, or an `unwrap` on an `Err` that wraps user data). The replacement logs the
//!   place (`file:line`), the thread and a fixed sentence, and keeps the payload out of every log.
//! * [`disable_core_dumps`] sets the core-file limit to zero (unix) so a crash does not write the keys to disk.
//! * [`scrub`] is the last line of defence for every log line, on stderr and in the log files
//!   (`crate::logfile`): sealed envelopes, registered secrets, `token=`/`Authorization:` style values and long
//!   opaque runs (tokens, recovery keys) become `[redacted]`. It only catches what has a recognisable shape;
//!   not logging the value in the first place remains the rule.
//! * `tests/data_protection_ext.rs` and `tools/e2e-demo.py` scan the logs they produce for a canary.

use std::borrow::Cow;
use std::sync::{Arc, Mutex, Once};

static HOOK: Once = Once::new();
/// Registered secrets, oldest first. A snapshot: registering replaces it, so a scrub only bumps a count instead of
/// cloning every string.
static SECRETS: Mutex<Option<Arc<[String]>>> = Mutex::new(None);

const REDACTED: &str = "[redacted]";

/// Teach the scrubber an exact secret (a passphrase just typed, a generated key) so it is removed from every
/// later log line wherever it appears. Values shorter than 6 characters are ignored (too many false hits).
/// The dash-less form is registered too, because recovery keys are shown grouped and typed plain.
pub fn register_secret(secret: &str) {
    let mut g = SECRETS.lock().unwrap_or_else(|e| e.into_inner());
    let mut v: Vec<String> = g.as_deref().map(<[String]>::to_vec).unwrap_or_default();
    if add_secret(&mut v, secret) {
        *g = Some(v.into());
    }
}

/// The list's rules, apart from the process-wide registry: both forms, in order, no duplicates, the newest 256 (the
/// oldest go first). True when `list` changed.
fn add_secret(list: &mut Vec<String>, secret: &str) -> bool {
    let mut changed = false;
    for s in [secret.to_string(), secret.replace(['-', ' '], "")] {
        if s.len() >= 6 && !list.contains(&s) {
            list.push(s);
            changed = true;
            if list.len() > 256 {
                list.remove(0);
            }
        }
    }
    changed
}

/// Remove secrets from one piece of log text (a line or a whole event). Borrowed when nothing changed.
pub fn scrub(text: &str) -> Cow<'_, str> {
    let known: Option<Arc<[String]>> = SECRETS.lock().unwrap_or_else(|e| e.into_inner()).clone();
    scrub_with(text, known.as_deref().unwrap_or_default())
}

/// [`scrub`] against a given list of registered secrets.
fn scrub_with<'a>(text: &'a str, known: &[String]) -> Cow<'a, str> {
    let mut cur: Cow<'a, str> = Cow::Borrowed(text);
    for s in known {
        if cur.contains(s.as_str()) {
            cur = Cow::Owned(cur.replace(s.as_str(), REDACTED));
        }
    }
    if let Some(n) = scrub_envelopes(&cur) {
        cur = Cow::Owned(n);
    }
    if let Some(n) = scrub_pairs(&cur) {
        cur = Cow::Owned(n);
    }
    if let Some(n) = scrub_opaque_runs(&cur) {
        cur = Cow::Owned(n);
    }
    cur
}

/// `mini-seal:1:...` up to the next space or quote.
fn scrub_envelopes(s: &str) -> Option<String> {
    const P: &str = "mini-seal:";
    if !s.contains(P) {
        return None;
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find(P) {
        out.push_str(&rest[..i]);
        out.push_str("[sealed]");
        let tail = &rest[i..];
        let end = tail.find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | ',' | ')' | '}' | ']')).unwrap_or(tail.len());
        rest = &tail[end..];
    }
    out.push_str(rest);
    Some(out)
}

/// Names whose value is a secret. `(name, to_end_of_line, whitespace_is_separator)`.
const KEYS: &[(&str, bool, bool)] = &[
    ("authorization", true, false),
    ("set-cookie", true, false),
    ("cookie", true, false),
    ("bearer", false, true),
    ("passphrase", false, false),
    ("password", false, false),
    ("recovery_key", false, false),
    ("recoverykey", false, false),
    ("recovery-key", false, false),
    ("api_key", false, false),
    ("api-key", false, false),
    ("apikey", false, false),
    ("secret_key", false, false),
    ("private_key", false, false),
    ("access_key", false, false),
    ("secret", false, false),
    ("token", false, false),
];

fn is_word_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// `token=abc`, `"password": "abc"`, `Authorization: Bearer abc`, `Bearer abc`.
fn scrub_pairs(s: &str) -> Option<String> {
    let lower = s.to_ascii_lowercase();
    if !KEYS.iter().any(|(k, _, _)| lower.contains(k)) {
        return None;
    }
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    let mut changed = false;
    'outer: while i < s.len() {
        let before_ok = s[..i].chars().next_back().is_none_or(|c| !is_word_char(c));
        if before_ok {
            for (key, to_eol, ws_sep) in KEYS {
                if !lower[i..].starts_with(key) {
                    continue;
                }
                let mut j = i + key.len();
                if s[j..].chars().next().is_some_and(is_word_char) {
                    continue;
                }
                // optional closing quote, spaces, then the separator
                if matches!(s[j..].chars().next(), Some('"' | '\'')) {
                    j += 1;
                }
                let spaces = s[j..].len() - s[j..].trim_start_matches([' ', '\t']).len();
                let k = j + spaces;
                let sep = s[k..].chars().next();
                let value_start = match sep {
                    Some('=' | ':') => {
                        let mut v = k + 1;
                        v += s[v..].len() - s[v..].trim_start_matches([' ', '\t']).len();
                        v
                    }
                    Some(_) if *ws_sep && spaces > 0 => k,
                    _ => continue,
                };
                let quote = s[value_start..].chars().next().filter(|c| matches!(c, '"' | '\''));
                let vs = value_start + quote.map_or(0, |_| 1);
                let value = &s[vs..];
                let len = if *to_eol {
                    value.find(['\n', '\r']).unwrap_or(value.len())
                } else if let Some(q) = quote {
                    value.find(q).unwrap_or(value.len())
                } else {
                    value.find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '&' | ',' | ';' | '}' | ')')).unwrap_or(value.len())
                };
                if len == 0 || &value[..len] == REDACTED {
                    continue;
                }
                out.push_str(&s[i..vs]);
                out.push_str(REDACTED);
                i = vs + len;
                changed = true;
                continue 'outer;
            }
        }
        let c = s[i..].chars().next().unwrap_or(' ');
        out.push(c);
        i += c.len_utf8();
    }
    changed.then_some(out)
}

/// Runs of 40 or more letters, digits, `-` and `_` that have a digit: random tokens (hex or base64url), and
/// grouped recovery keys. Hashes of 40 or more hex digits go too, which costs nothing in a support log.
fn scrub_opaque_runs(s: &str) -> Option<String> {
    let is_tok = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_';
    let mut out = String::new();
    let mut last = 0;
    let mut changed = false;
    let mut start: Option<usize> = None;
    let check = |from: usize, to: usize, out: &mut String, last: &mut usize, changed: &mut bool| {
        let run = &s[from..to];
        if run.len() >= 40 && run.bytes().any(|b| b.is_ascii_digit()) && run.bytes().any(|b| b.is_ascii_alphabetic()) {
            out.push_str(&s[*last..from]);
            out.push_str(REDACTED);
            *last = to;
            *changed = true;
        }
    };
    for (i, c) in s.char_indices() {
        match (is_tok(c), start) {
            (true, None) => start = Some(i),
            (false, Some(f)) => {
                check(f, i, &mut out, &mut last, &mut changed);
                start = None;
            }
            _ => {}
        }
    }
    if let Some(f) = start {
        check(f, s.len(), &mut out, &mut last, &mut changed);
    }
    if !changed {
        return None;
    }
    out.push_str(&s[last..]);
    Some(out)
}

/// Replace the panic hook with one that never prints the payload. Call once at start of a long-running process
/// (`mini serve`, the desktop app). Safe to call more than once.
pub fn install_panic_hook() {
    HOOK.call_once(|| {
        std::panic::set_hook(Box::new(|info| {
            let place = info.location().map(|l| format!("{}:{}", l.file(), l.line())).unwrap_or_else(|| "unknown place".into());
            let thread = std::thread::current();
            tracing::error!(place = %place, thread = thread.name().unwrap_or("unnamed"), "Mini hit an internal error (details withheld so private data stays out of logs)");
            // The backtrace holds function names and file paths, no values: it is what makes a report readable.
            // Release builds are stripped, so it may be addresses only; the scrubber still sees every line.
            let bt = std::backtrace::Backtrace::force_capture();
            tracing::error!(thread = thread.name().unwrap_or("unnamed"), "backtrace:\n{bt}");
            // Opt-in, for a developer reproducing a crash: the message goes through the scrubber, which knows
            // only secret shapes, so it stays off by default (DP10).
            if std::env::var("MINI_LOG_PANIC_MESSAGE").is_ok_and(|v| v == "1") {
                let payload = info.payload();
                let msg = payload.downcast_ref::<&str>().map(|s| s.to_string()).or_else(|| payload.downcast_ref::<String>().cloned()).unwrap_or_default();
                tracing::error!("panic message (MINI_LOG_PANIC_MESSAGE=1): {msg}");
            }
            // The log layer may not be set up this early or late; make sure the fact is visible somewhere.
            eprintln!("mini: internal error at {place} (details withheld so private data stays out of logs)");
        }));
    });
}

/// No core file on a crash. A core would hold the unlocked keys and decrypted data.
pub fn disable_core_dumps() {
    #[cfg(unix)]
    {
        let lim = libc::rlimit { rlim_cur: 0, rlim_max: 0 };
        // SAFETY: plain syscall with a valid pointer to a local struct.
        let _ = unsafe { libc::setrlimit(libc::RLIMIT_CORE, &lim) };
    }
}

/// Both of the above. What the `mini` binary calls once at start.
pub fn harden_process() {
    install_panic_hook();
    disable_core_dumps();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_lines_are_untouched_and_not_copied() {
        for l in ["INFO mini_host: listening on 127.0.0.1:7421", "2026-11-08T10:00:00Z WARN opened /home/v/.local/share/mini/mini.db (3 tokens used)", "key=notes:todo count=5"] {
            assert!(matches!(scrub(l), Cow::Borrowed(_)), "{l}");
        }
    }

    #[test]
    fn sealed_envelopes_go() {
        let l = scrub(r#"wrote value="mini-seal:1:AAAA+bbbb/CC==" for kv"#);
        assert_eq!(l, r#"wrote value="[sealed]" for kv"#);
        assert!(!scrub("x mini-seal:1:zzz").contains("zzz"));
    }

    #[test]
    fn named_secrets_go() {
        assert_eq!(scrub("GET /x?token=abc123&b=1"), "GET /x?token=[redacted]&b=1");
        assert_eq!(scrub(r#"{"password":"hunter2 with space","a":1}"#), r#"{"password":"[redacted]","a":1}"#);
        assert_eq!(scrub("Authorization: Bearer abcdef.ghi"), "Authorization: [redacted]");
        assert_eq!(scrub("sent Bearer abc123 to host"), "sent Bearer [redacted] to host");
        assert_eq!(scrub("PASSPHRASE = correct horse"), "PASSPHRASE = [redacted] horse");
        assert_eq!(scrub("Cookie: a=b; c=d\nnext line"), "Cookie: [redacted]\nnext line");
        // words that merely contain a key name, or are about it, stay
        assert_eq!(scrub("the token expired; tokens: 5; mytoken=1"), "the token expired; tokens: 5; mytoken=1");
        assert_eq!(scrub("token=[redacted]"), "token=[redacted]");
    }

    #[test]
    fn opaque_runs_go() {
        let hex = "a".repeat(30) + &"1b".repeat(20);
        assert_eq!(scrub(&format!("tok {hex} end")), "tok [redacted] end");
        let rk = "7QX3-9MBD-04KF-ZT8N-C2WH-VJ5R-A61E-YP0G-HDS7-3KMX-N94B-QTW2-8FZC-6RA1";
        assert_eq!(scrub(&format!("recovery {rk}!")), "recovery [redacted]!");
        // a uuid, a path, a long word with no digit and a version string stay
        for keep in ["id 550e8400-e29b-41d4-a716-446655440000", "/home/v/Library/Application Support/Mini/mini.db", &"w".repeat(60), "mini 0.9.12-beta.3"] {
            assert_eq!(scrub(keep), keep);
        }
    }

    #[test]
    fn registered_secrets_go_in_both_forms() {
        register_secret("my secret phrase 42");
        register_secret("AB12-CD34-EF56-GH78");
        assert_eq!(scrub("typed my secret phrase 42 ok"), "typed [redacted] ok");
        assert_eq!(scrub("AB12-CD34-EF56-GH78 and AB12CD34EF56GH78"), "[redacted] and [redacted]");
        register_secret("abc"); // too short: ignored
        assert_eq!(scrub("abc"), "abc");
    }

    /// The registry keeps the list's rules: in order, no duplicates, the newest 256 (the oldest go first), and a scrub
    /// removes every registered value, also when several overlap in one line.
    ///
    /// On a list of its own, not the process-wide registry: filling that one past 256 (300 values, 600 with their
    /// dash-less forms) evicted what `registered_secrets_go_in_both_forms` had just registered whenever the two ran
    /// at the same time. No test may fill the shared registry.
    #[test]
    fn the_secret_snapshot_keeps_order_dedup_and_the_newest_256() {
        let s = |i: usize| format!("snap-{i:03}-zq");
        let mut list = Vec::new();
        for i in 0..300 {
            assert!(add_secret(&mut list, &s(i)));
            assert!(!add_secret(&mut list, &s(i)), "again: no duplicate");
        }
        assert_eq!(list.len(), 256);
        let mine: Vec<&String> = list.iter().filter(|x| x.starts_with("snap-")).collect();
        assert!(mine.windows(2).all(|w| w[0] < w[1]), "ordered, no duplicates");
        assert_eq!(scrub_with(&s(0), &list), s(0), "the oldest was dropped");
        assert_eq!(scrub_with(&format!("{} {}", s(299), s(298)), &list), "[redacted] [redacted]");
        add_secret(&mut list, "snap-xx-zq-longer");
        add_secret(&mut list, "snap-xx-zq");
        assert_eq!(scrub_with("a snap-xx-zq-longer b", &list), "a [redacted] b", "registered first, matched first");
    }
}
