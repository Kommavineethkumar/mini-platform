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
    let back = |z: i64| {
        let z = z + 719_468;
        let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
        let doe = z - era * 146_097;
        let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        let mp = (5 * doy + 2) / 153;
        let d = doy - (153 * mp + 2) / 5 + 1;
        let m = if mp < 10 { mp + 3 } else { mp - 9 };
        (yoe + era * 400 + i64::from(m <= 2), m, d)
    };
    (back(days) == (y, m, d)).then_some(days)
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

/// Check the platform signature pinned by an artifact before its program is started. Nothing pinned (or no check on
/// this platform) passes; a pin that does not match is an error with a sentence for the person. Checked once per
/// program per run.
pub fn verify_signer(team_id: Option<&str>, publisher: Option<&str>, exe: &Path) -> Result<(), String> {
    let key = format!("{}|{:?}|{:?}", exe.display(), team_id, publisher);
    if verified().lock().unwrap().contains(&key) {
        return Ok(());
    }
    let run = || -> Result<(), String> {
        if cfg!(target_os = "macos") {
            if let Some(team) = team_id {
                let bundle = app_bundle_of(exe).unwrap_or_else(|| exe.to_path_buf());
                let out = std::process::Command::new("/usr/bin/codesign")
                    .arg("--verify").arg("--deep").arg("--strict").arg(format!("-R={}", codesign_requirement(team))).arg(&bundle)
                    .output()
                    .map_err(|e| format!("Mini could not check the engine's signature: {e}"))?;
                if !out.status.success() {
                    return Err("The engine is not signed by the publisher its package names, so Mini will not start it. Download it again.".into());
                }
            }
        } else if cfg!(windows) {
            if let Some(p) = publisher {
                let out = std::process::Command::new("powershell")
                    .args(["-NoProfile", "-NonInteractive", "-Command"]).arg(format!("& {{ {} }}", powershell_check(p))).arg(exe)
                    .output()
                    .map_err(|e| format!("Mini could not check the engine's signature: {e}"))?;
                if !out.status.success() {
                    return Err("The engine is not signed by the publisher its package names, so Mini will not start it. Download it again.".into());
                }
            }
        }
        Ok(())
    };
    run()?;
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
