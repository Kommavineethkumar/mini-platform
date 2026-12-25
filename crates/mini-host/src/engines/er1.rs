//! ER1 (CR ER1, docs/research/BROWSER_ENGINES.md § 4.1, § 8): what the host checks about an engine pack besides its
//! hash. All of it is pure or small so it is tested without a browser.
//!
//! * **Staleness.** `engine.minUpstream` is the date of the upstream Chrome stable a build includes. More than 21 days
//!   behind: the registry row warns. More than 42 days: the host will not start the engine (the Browser falls back to
//!   Built-in).
//! * **Signer pins.** An artifact may name `teamId` (macOS Developer ID team) or `publisher` (Windows Authenticode
//!   subject). The host checks the unpacked program before the first launch of that version in this run.
//! * **DRM.** `features.drm` is never taken from the manifest: the host asks the running browser which key systems it
//!   has (`requestMediaKeySystemAccess`) and keeps the answer next to the engine.
//! * **Chrome for Testing** is a testing build. Owner decision D22 (docs/DECISIONS.md): the pack is offered to everyone,
//!   not only in developer mode; the UI says it is intended for developers. `CFT_SOURCE` only names the source.

use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Days after `minUpstream` at which the registry starts to warn, and at which the host refuses to start the engine.
pub const WARN_AFTER_DAYS: i64 = 21;
pub const REFUSE_AFTER_DAYS: i64 = 42;
pub const CFT_SOURCE: &str = "chrome-for-testing";

/// Days since 1970-01-01 of a proleptic Gregorian date (Howard Hinnant's algorithm).
pub fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// `YYYY-MM-DD` → days since the epoch. `None` for anything else (including impossible dates).
pub fn parse_date(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return None;
    }
    let num = |r: std::ops::Range<usize>| s.get(r)?.parse::<i64>().ok();
    let (y, m, d) = (num(0..4)?, num(5..7)?, num(8..10)?);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) || y < 2000 {
        return None;
    }
    let days = days_from_civil(y, m, d);
    // Reject 2026-02-31 and friends: the date must survive a round trip.
    let (by, bm, bd) = mini_contract::civil_from_days(days);
    ((by, i64::from(bm), i64::from(bd)) == (y, m, d)).then_some(days)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Level {
    Ok,
    Warn,
    Refused,
}

impl Level {
    pub fn as_str(self) -> &'static str {
        match self {
            Level::Ok => "ok",
            Level::Warn => "warn",
            Level::Refused => "refused",
        }
    }
}

/// How far behind upstream the build is on `today_days` (days since the epoch).
pub fn staleness(min_upstream: &str, today_days: i64) -> Option<(i64, Level)> {
    let behind = today_days - parse_date(min_upstream)?;
    let level = if behind > REFUSE_AFTER_DAYS {
        Level::Refused
    } else if behind > WARN_AFTER_DAYS {
        Level::Warn
    } else {
        Level::Ok
    };
    Some((behind.max(0), level))
}

/// The last day (`YYYY-MM-DD`) on which the host starts a build of `min_upstream`: what an app tells the person ahead of time.
pub fn starts_until(min_upstream: &str) -> Option<String> {
    let (y, m, d) = mini_contract::civil_from_days(parse_date(min_upstream)? + REFUSE_AFTER_DAYS);
    Some(format!("{y:04}-{m:02}-{d:02}"))
}

/// The sentence the registry and the refusal use.
pub fn staleness_text(days: i64, level: Level) -> Option<String> {
    match level {
        Level::Ok => None,
        Level::Warn => Some(format!("This engine is {days} days behind Chrome's security updates. Update it when a new version is out.")),
        Level::Refused => Some(format!("This engine is {days} days behind Chrome's security updates, so Mini will not start it. Use Built-in, or update the engine.")),
    }
}

// ------------------------------------------------------------------------------------------------ signer pins

/// A team id is 10 upper-case letters and digits.
pub fn valid_team_id(s: &str) -> bool {
    s.len() == 10 && s.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
}

/// A Windows publisher pin: the certificate subject text, printable, no quotes or control characters.
pub fn valid_publisher(s: &str) -> bool {
    !s.is_empty() && s.len() <= 200 && s.chars().all(|c| !c.is_control() && c != '"' && c != '\'' && c != '`' && c != '$')
}

/// The `codesign -R` requirement that pins the Developer ID team.
pub fn codesign_requirement(team_id: &str) -> String {
    format!("anchor apple generic and certificate leaf[subject.OU] = \"{team_id}\"")
}

/// `…/X.app/Contents/MacOS/X` → `…/X.app`.
pub fn app_bundle_of(exe: &Path) -> Option<PathBuf> {
    exe.ancestors().find(|p| p.extension().is_some_and(|e| e == "app")).map(Path::to_path_buf)
}

/// PowerShell that exits 0 only for a valid Authenticode signature whose subject contains `publisher`.
pub fn powershell_check(publisher: &str) -> String {
    format!(
        "$s = Get-AuthenticodeSignature -LiteralPath $args[0]; if ($s.Status -eq 'Valid' -and $s.SignerCertificate.Subject.Contains('{}')) {{ exit 0 }} else {{ exit 1 }}",
        publisher.replace('\'', "''")
    )
}

fn verified() -> &'static Mutex<HashSet<String>> {
    static V: std::sync::OnceLock<Mutex<HashSet<String>>> = std::sync::OnceLock::new();
    V.get_or_init(|| Mutex::new(HashSet::new()))
}

/// What a signature check produced: the exit code and the end of what it wrote to stderr.
#[derive(Debug, Clone)]
pub struct CheckOut {
    pub code: Option<i32>,
    pub stderr: String,
}

/// The arguments of the macOS check: `codesign --verify --deep --strict -R=<requirement> <bundle>`. One argument per item, no
/// shell: a path with spaces ("Google Chrome for Testing.app", "Application Support") stays whole. The team id is checked in
/// shape first, so nothing but 10 upper-case letters and digits ever reaches the requirement text.
pub fn codesign_args(team_id: &str, bundle: &Path) -> Result<Vec<std::ffi::OsString>, String> {
    if !valid_team_id(team_id) {
        return Err("The engine package names a publisher that is not a valid Developer ID team, so Mini will not start it.".into());
    }
    Ok(vec!["--verify".into(), "--deep".into(), "--strict".into(), format!("-R={}", codesign_requirement(team_id)).into(), bundle.as_os_str().to_owned()])
}

/// The sentence for a failed macOS check, from `codesign`'s own words. A missing tool and a bundle that is not signed
/// are different problems for the person.
pub fn codesign_failure(out: &CheckOut) -> String {
    let low = out.stderr.to_lowercase();
    let why = if low.contains("not signed at all") {
        "the engine is not signed"
    } else if low.contains("a sealed resource is missing or invalid") || low.contains("resource envelope is obsolete") || low.contains("invalid signature") || low.contains("modified") || low.contains("not valid on disk") {
        "its files do not match their signature (the download is damaged)"
    } else if low.contains("does not satisfy") || low.contains("requirement") {
        "it is signed by someone other than the publisher its package names"
    } else {
        "its signature could not be verified"
    };
    let detail = out.stderr.lines().map(str::trim).rfind(|l| !l.is_empty()).map(|l| format!(" ({})", l.chars().take(160).collect::<String>())).unwrap_or_default();
    format!("Mini will not start the engine: {why}{detail}. Download it again in Settings › Advanced › Browser engine, or use Built-in.")
}

fn run_codesign(args: &[std::ffi::OsString]) -> std::io::Result<CheckOut> {
    let out = std::process::Command::new("/usr/bin/codesign").args(args).stdin(std::process::Stdio::null()).output()?;
    Ok(CheckOut { code: out.status.code(), stderr: String::from_utf8_lossy(&out.stderr).into_owned() })
}

fn run_powershell(publisher: &str, exe: &Path) -> std::io::Result<CheckOut> {
    let out = std::process::Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command"])
        .arg(format!("& {{ {} }}", powershell_check(publisher)))
        .arg(exe)
        .output()?;
    Ok(CheckOut { code: out.status.code(), stderr: String::from_utf8_lossy(&out.stderr).into_owned() })
}

/// Check the platform signature pinned by an artifact before its program is started. Nothing pinned (or no check on
/// this platform) passes; a pin that does not match is an error with a sentence for the person. Checked once per
/// program per run.
pub fn verify_signer(team_id: Option<&str>, publisher: Option<&str>, exe: &Path) -> Result<(), String> {
    verify_signer_with(crate::os::Os::current(), team_id, publisher, exe, &|tool, args| match tool {
        "codesign" => run_codesign(args),
        _ => run_powershell(publisher.unwrap_or_default(), exe),
    })
}

/// [`verify_signer`] with the operating system and the tool runner passed in, so the macOS and Windows paths are tested anywhere.
/// A `teamId` pin is a macOS pin and a `publisher` pin a Windows pin: on any other system that pin is not something the host
/// can check, and it is not refused for it (it is the artifact for another platform that carries the other pin).
pub fn verify_signer_with(
    os: super::launchcheck::Os,
    team_id: Option<&str>,
    publisher: Option<&str>,
    exe: &Path,
    run: &dyn Fn(&str, &[std::ffi::OsString]) -> std::io::Result<CheckOut>,
) -> Result<(), String> {
    use super::launchcheck::Os;
    let key = format!("{}|{:?}|{:?}|{:?}", exe.display(), team_id, publisher, os);
    if verified().lock().unwrap().contains(&key) {
        return Ok(());
    }
    match (os, team_id, publisher) {
        (Os::Mac, Some(team), _) => {
            let bundle = app_bundle_of(exe).unwrap_or_else(|| exe.to_path_buf());
            let args = codesign_args(team, &bundle)?;
            match run("codesign", &args) {
                Ok(out) if out.code == Some(0) => {}
                Ok(out) => return Err(codesign_failure(&out)),
                Err(e) => return Err(format!("Mini could not run macOS's signature check ({e}), so it will not start the engine. Use Built-in, or try again.")),
            }
        }
        (Os::Windows, _, Some(p)) => match run("powershell", &[p.into()]) {
            Ok(out) if out.code == Some(0) => {}
            Ok(_) => return Err("The engine is not signed by the publisher its package names, so Mini will not start it. Download it again.".into()),
            Err(e) => return Err(format!("Mini could not check the engine's signature: {e}")),
        },
        _ => {}
    }
    verified().lock().unwrap().insert(key);
    Ok(())
}

// ------------------------------------------------------------------------------------------------ DRM probe

/// Asks the browser which DRM key systems it can use. Runs in a page of the engine (`Runtime.evaluate` with
/// `awaitPromise`) and returns the names of the systems that answered.
pub const DRM_PROBE_JS: &str = r#"(async () => {
  const systems = ['com.widevine.alpha', 'com.microsoft.playready', 'com.apple.fps.1_0', 'com.apple.fps'];
  const config = [{ initDataTypes: ['cenc', 'keyids'], videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"' }, { contentType: 'video/webm; codecs="vp9"' }] }];
  const out = [];
  // Clear Key is in every browser: if even it fails the API is not usable here and the answer is "unknown", not "none".
  await navigator.requestMediaKeySystemAccess('org.w3.clearkey', config);
  for (const ks of systems) {
    try { await navigator.requestMediaKeySystemAccess(ks, config); out.push(ks); } catch (e) { /* not available */ }
  }
  return out;
})()"#;

/// Only the known key-system names survive; the list is sorted and de-duplicated.
pub fn clean_drm(v: &Value) -> Vec<String> {
    const KNOWN: &[&str] = &["com.widevine.alpha", "com.microsoft.playready", "com.apple.fps.1_0", "com.apple.fps"];
    let mut out: Vec<String> = v.as_array().map(|a| a.iter().filter_map(Value::as_str).filter(|s| KNOWN.contains(s)).map(String::from).collect()).unwrap_or_default();
    out.sort();
    out.dedup();
    out
}

/// Where the answer for one version of a pack is kept, so a restart does not need a probe.
pub fn drm_cache_path(pack_root: &Path, version: &str) -> PathBuf {
    pack_root.join(format!("drm-{version}.json"))
}

pub fn read_drm_cache(path: &Path) -> Option<Vec<String>> {
    let v: Value = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
    Some(clean_drm(&v["drm"]))
}

pub fn write_drm_cache(path: &Path, drm: &[String]) {
    let _ = std::fs::write(path, json!({ "drm": drm }).to_string());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_parse_and_reject_the_impossible() {
        assert_eq!(parse_date("1970-01-01"), None, "before 2000 is not a Chrome date");
        assert_eq!(parse_date("2000-01-01"), Some(10_957));
        assert_eq!(parse_date("2026-11-08"), Some(20_765));
        for bad in ["2026-02-30", "2026-13-01", "2026-1-01", "26-01-01", "2026/01/01", "", "2026-00-10", "2026-01-32", "20261108"] {
            assert_eq!(parse_date(bad), None, "{bad}");
        }
        assert_eq!(parse_date("2028-02-29"), Some(parse_date("2028-02-28").unwrap() + 1), "leap day");
    }

    #[test]
    fn engines_warn_after_21_days_and_are_refused_after_42() {
        let base = parse_date("2026-10-28").unwrap();
        assert_eq!(staleness("2026-10-28", base), Some((0, Level::Ok)));
        assert_eq!(staleness("2026-10-28", base + 21), Some((21, Level::Ok)), "21 days is fine");
        assert_eq!(staleness("2026-10-28", base + 22), Some((22, Level::Warn)));
        assert_eq!(staleness("2026-10-28", base + 42), Some((42, Level::Warn)));
        assert_eq!(staleness("2026-10-28", base + 43), Some((43, Level::Refused)));
        assert_eq!(staleness("2026-10-28", base - 5), Some((0, Level::Ok)), "a clock behind the date is not stale");
        assert_eq!(staleness("soon", base), None);
        // The day it names is the last one that is not refused.
        assert_eq!(starts_until("2026-12-17").as_deref(), Some("2027-01-28"));
        let last = parse_date(&starts_until("2026-10-28").unwrap()).unwrap();
        assert_eq!((staleness("2026-10-28", last).unwrap().1, staleness("2026-10-28", last + 1).unwrap().1), (Level::Warn, Level::Refused));
        assert_eq!(starts_until("soon"), None);
        assert!(staleness_text(0, Level::Ok).is_none());
        assert!(staleness_text(30, Level::Warn).unwrap().contains("30 days"));
        assert!(staleness_text(50, Level::Refused).unwrap().contains("will not start"));
    }

    #[test]
    fn signer_pins_are_checked_in_shape_and_built_without_injection() {
        assert!(valid_team_id("EQHXZ8M8AV") && !valid_team_id("eqhxz8m8av") && !valid_team_id("SHORT") && !valid_team_id("EQHXZ8M8AV1"));
        assert!(valid_publisher("CN=Mini Software, O=Mini") && !valid_publisher("CN=\"x\"") && !valid_publisher("a$(b)") && !valid_publisher(""));
        assert_eq!(codesign_requirement("EQHXZ8M8AV"), "anchor apple generic and certificate leaf[subject.OU] = \"EQHXZ8M8AV\"");
        assert_eq!(app_bundle_of(Path::new("/p/chrome/Google Chrome.app/Contents/MacOS/Google Chrome")).unwrap(), PathBuf::from("/p/chrome/Google Chrome.app"));
        assert!(app_bundle_of(Path::new("/p/chrome/chrome")).is_none());
        let ps = powershell_check("CN=Mini, O=O'Neil");
        assert!(ps.contains("O''Neil") && ps.contains("Status -eq 'Valid'"), "{ps}");
        // Nothing pinned: nothing to check, on any platform.
        assert!(verify_signer(None, None, Path::new("/nonexistent/engine")).is_ok());
    }

    fn out(code: i32, stderr: &str) -> CheckOut {
        CheckOut { code: Some(code), stderr: stderr.into() }
    }
    const APP: &str = "/Users/v/Library/Application Support/Mini/engines/dev.mini.engine.chromium/157.0.8103.38/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing";

    #[test]
    fn the_mac_check_runs_codesign_on_the_whole_app_with_the_team_pin_and_no_shell() {
        let exe = Path::new(APP);
        let bundle = app_bundle_of(exe).unwrap();
        assert!(bundle.to_string_lossy().ends_with("Google Chrome for Testing.app"));
        let args = codesign_args("EQHXZ8M8AV", &bundle).unwrap();
        let text: Vec<String> = args.iter().map(|a| a.to_string_lossy().into_owned()).collect();
        assert_eq!(text.len(), 5, "one argument per item: {text:?}");
        assert_eq!(&text[..3], ["--verify", "--deep", "--strict"]);
        assert_eq!(text[3], "-R=anchor apple generic and certificate leaf[subject.OU] = \"EQHXZ8M8AV\"");
        assert_eq!(args[4], bundle.as_os_str(), "the path with spaces is one argument");
        // Nothing but a real team id gets into the requirement text.
        for bad in ["", "eqhxz8m8av", "EQHXZ8M8A\" or anchor apple", "EQHXZ8M8AV; rm -rf /", "SHORT"] {
            assert!(codesign_args(bad, &bundle).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn a_pinned_mac_engine_starts_only_when_codesign_agrees_and_says_why_when_it_does_not() {
        use super::super::launchcheck::Os;
        let exe = Path::new(APP);
        let seen = std::cell::RefCell::new(Vec::<(String, usize)>::new());
        let ok = |tool: &str, args: &[std::ffi::OsString]| {
            seen.borrow_mut().push((tool.to_string(), args.len()));
            Ok(out(0, ""))
        };
        assert!(verify_signer_with(Os::Mac, Some("EQHXZ8M8AV"), None, Path::new("/m/ok/Chrome.app/Contents/MacOS/Chrome"), &ok).is_ok());
        assert_eq!(seen.borrow().as_slice(), [("codesign".to_string(), 5)]);
        // A second start in this run does not run it again.
        assert!(verify_signer_with(Os::Mac, Some("EQHXZ8M8AV"), None, Path::new("/m/ok/Chrome.app/Contents/MacOS/Chrome"), &ok).is_ok());
        assert_eq!(seen.borrow().len(), 1);

        let unsigned = |_: &str, _: &[std::ffi::OsString]| Ok(out(1, "/x/Chrome.app: code object is not signed at all\n"));
        let e = verify_signer_with(Os::Mac, Some("EQHXZ8M8AV"), None, exe, &unsigned).unwrap_err();
        assert!(e.contains("is not signed") && e.contains("Download it again") && e.contains("Built-in"), "{e}");
        let broken = |_: &str, _: &[std::ffi::OsString]| Ok(out(1, "Chrome.app: a sealed resource is missing or invalid\n"));
        assert!(verify_signer_with(Os::Mac, Some("EQHXZ8M8AV"), None, exe, &broken).unwrap_err().contains("damaged"));
        let other = |_: &str, _: &[std::ffi::OsString]| Ok(out(3, "Chrome.app: code failed to satisfy specified code requirement(s)\n"));
        assert!(verify_signer_with(Os::Mac, Some("EQHXZ8M8AV"), None, exe, &other).unwrap_err().contains("someone other than the publisher"));
        let missing = |_: &str, _: &[std::ffi::OsString]| Err(std::io::Error::from(std::io::ErrorKind::NotFound));
        let e = verify_signer_with(Os::Mac, Some("EQHXZ8M8AV"), None, exe, &missing).unwrap_err();
        assert!(e.contains("could not run macOS's signature check"), "{e}");
        // A failed check is not remembered as a pass.
        assert!(verify_signer_with(Os::Mac, Some("EQHXZ8M8AV"), None, exe, &unsigned).is_err());
        // A malformed pin never reaches the tool.
        let never = |_: &str, _: &[std::ffi::OsString]| -> std::io::Result<CheckOut> { panic!("must not run") };
        assert!(verify_signer_with(Os::Mac, Some("bad"), None, Path::new("/m/x/A.app/Contents/MacOS/A"), &never).is_err());
    }

    #[test]
    fn a_pin_for_another_system_is_not_something_this_system_can_refuse_for() {
        use super::super::launchcheck::Os;
        let never = |_: &str, _: &[std::ffi::OsString]| -> std::io::Result<CheckOut> { panic!("must not run") };
        // The team pin is a macOS pin; a Windows publisher pin is a Windows pin. No pin at all: nothing to check anywhere.
        assert!(verify_signer_with(Os::Linux, Some("EQHXZ8M8AV"), Some("CN=x"), Path::new("/l/chrome"), &never).is_ok());
        assert!(verify_signer_with(Os::Windows, Some("EQHXZ8M8AV"), None, Path::new("C:/chrome.exe"), &never).is_ok());
        assert!(verify_signer_with(Os::Mac, None, Some("CN=x"), Path::new("/m/A.app/Contents/MacOS/A"), &never).is_ok());
        assert!(verify_signer_with(Os::Mac, None, None, Path::new("/m/A.app/Contents/MacOS/A"), &never).is_ok());
        // The shipped Chromium pack pins nothing today (no teamId / publisher in its manifest), so a start never waits on codesign.
        let m: Value = serde_json::from_str(include_str!("../../../../apps/browser-chromium/manifest.json")).unwrap();
        for (platform, a) in m["engine"]["artifacts"].as_object().unwrap() {
            assert!(a.get("teamId").is_none() && a.get("publisher").is_none(), "{platform}");
        }
    }

    #[test]
    fn drm_answers_are_cleaned_and_cached() {
        assert_eq!(clean_drm(&json!(["com.widevine.alpha", "x.evil", "com.widevine.alpha", "com.apple.fps.1_0", 3])), ["com.apple.fps.1_0", "com.widevine.alpha"]);
        assert!(clean_drm(&json!("nope")).is_empty());
        let d = tempfile::tempdir().unwrap();
        let p = drm_cache_path(d.path(), "157.0.1");
        assert_eq!(read_drm_cache(&p), None);
        write_drm_cache(&p, &["com.widevine.alpha".to_string()]);
        assert_eq!(read_drm_cache(&p), Some(vec!["com.widevine.alpha".to_string()]));
    }
}
