//! Persistent, rotating log files (docs/dev/LOGS.md).
//!
//! * Where: macOS `~/Library/Logs/Mini/`, Windows `%LOCALAPPDATA%\Mini\logs\`, Linux `$XDG_STATE_HOME/mini/logs/`
//!   (fallback `~/.local/state/mini/logs/`). `MINI_LOG_DIR` overrides it (tests, support). It is not inside the
//!   profile, so a person (or a support tool) can read it without touching the profile.
//! * What: `mini.log` for the desktop app and `mini serve`, `portal.log` for `mini portal`. Plain text, one event
//!   per line, UTC timestamps and levels. Every byte goes through [`crate::hygiene::scrub`] first, the same as
//!   stderr.
//! * Rotation: the active file is renamed to `<stem>.<YYYY-MM-DD>.log` (UTC) when the day changes, and to
//!   `<stem>.<date>.<n>.log` when it passes `max_file` inside a day. At most `max_files` files per stem are kept
//!   (the active one counts) and the files of all stems together stay under `max_total` bytes; the oldest go first.
//! * Levels: info for Mini's own crates and warn for everything else; `MINI_LOG` (a `tracing` filter such as
//!   `debug` or `mini_host=debug,warn`), then `RUST_LOG`, replace that.
//! * A log file must never stop the app: every I/O error here is swallowed.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

/// Which process family a log belongs to; it names the file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// The desktop app and `mini serve`.
    Mini,
    /// `mini portal`.
    Portal,
}

impl Kind {
    pub fn stem(self) -> &'static str {
        match self {
            Kind::Mini => "mini",
            Kind::Portal => "portal",
        }
    }
}

const STEMS: [&str; 2] = ["mini", "portal"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Os {
    Mac,
    Windows,
    Linux,
}

impl Os {
    pub fn current() -> Os {
        if cfg!(target_os = "macos") {
            Os::Mac
        } else if cfg!(windows) {
            Os::Windows
        } else {
            Os::Linux
        }
    }
}

/// The log folder for `os`, reading the environment through `var` (so every OS can be tested anywhere).
pub fn log_dir_for(os: Os, var: &dyn Fn(&str) -> Option<std::ffi::OsString>) -> PathBuf {
    let get = |k: &str| var(k).filter(|v| !v.is_empty()).map(PathBuf::from);
    if let Some(d) = get("MINI_LOG_DIR") {
        return d;
    }
    let home = || get("HOME").or_else(|| get("USERPROFILE")).unwrap_or_else(|| PathBuf::from("."));
    match os {
        Os::Mac => home().join("Library").join("Logs").join("Mini"),
        Os::Windows => get("LOCALAPPDATA").unwrap_or_else(|| home().join("AppData").join("Local")).join("Mini").join("logs"),
        Os::Linux => get("XDG_STATE_HOME").unwrap_or_else(|| home().join(".local").join("state")).join("mini").join("logs"),
    }
}

/// The log folder of this machine.
pub fn log_dir() -> PathBuf {
    log_dir_for(Os::current(), &|k| std::env::var_os(k))
}

#[derive(Debug, Clone, Copy)]
pub struct Limits {
    /// Files kept per stem, the active one included.
    pub max_files: usize,
    /// All log files together.
    pub max_total: u64,
    /// One file; passing it starts a new one even inside a day.
    pub max_file: u64,
}

impl Default for Limits {
    fn default() -> Self {
        Limits { max_files: 7, max_total: 50 * 1024 * 1024, max_file: 10 * 1024 * 1024 }
    }
}

// ------------------------------------------------------------------------------------------------ dates

fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// `YYYY-MM-DD` of a day number (days since 1970-01-01).
pub fn day_name(day: i64) -> String {
    let (y, m, d) = civil_from_days(day);
    format!("{y:04}-{m:02}-{d:02}")
}

fn unix_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn day_of(t: SystemTime) -> i64 {
    (t.duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) / 86_400) as i64
}

// ------------------------------------------------------------------------------------------------ files

/// An archived file name `<stem>.<date>[.<n>].log` as `(date, n)`.
fn parse_archive(stem: &str, name: &str) -> Option<(String, u32)> {
    let mid = name.strip_prefix(stem)?.strip_prefix('.')?.strip_suffix(".log")?;
    let (date, n) = match mid.split_once('.') {
        Some((d, n)) => (d, n.parse::<u32>().ok()?),
        None => (mid, 0),
    };
    let ok = date.len() == 10 && date.bytes().enumerate().all(|(i, b)| if i == 4 || i == 7 { b == b'-' } else { b.is_ascii_digit() });
    ok.then(|| (date.to_string(), n))
}

/// Archives of `stem` in `dir`, oldest first, with their sizes.
fn archives(dir: &Path, stem: &str) -> Vec<(String, u32, PathBuf, u64)> {
    let mut v: Vec<_> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let (d, n) = parse_archive(stem, &name)?;
            Some((d, n, e.path(), e.metadata().map(|m| m.len()).unwrap_or(0)))
        })
        .collect();
    v.sort_by(|a, b| (&a.0, a.1).cmp(&(&b.0, b.1)));
    v
}

#[cfg(unix)]
fn same_file(f: &File, path: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    match (f.metadata(), fs::metadata(path)) {
        (Ok(a), Ok(b)) => a.dev() == b.dev() && a.ino() == b.ino(),
        _ => false,
    }
}

// Windows: renaming an open log is allowed (std opens with full sharing). If two Mini processes rotate at the same
// moment the loser's rename finds no file, or archives a nearly empty one, which is harmless.
#[cfg(not(unix))]
fn same_file(_f: &File, path: &Path) -> bool {
    path.exists()
}

struct Inner {
    dir: PathBuf,
    stem: String,
    limits: Limits,
    clock: Box<dyn Fn() -> u64 + Send>,
    file: Option<File>,
    day: i64,
    /// Bytes in `file` at the last stat plus what this process wrote since. Another Mini process may append to the same
    /// file, so it is stat'ed again every [`RESTAT_EVERY`] writes and before rotating for size.
    size: u64,
    unstated: u32,
}

const RESTAT_EVERY: u32 = 64;

impl Inner {
    fn active(&self) -> PathBuf {
        self.dir.join(format!("{}.log", self.stem))
    }

    fn archive_path(&self, day: i64) -> PathBuf {
        let date = day_name(day);
        let first = self.dir.join(format!("{}.{date}.log", self.stem));
        if !first.exists() {
            return first;
        }
        (1..).map(|n| self.dir.join(format!("{}.{date}.{n}.log", self.stem))).find(|p| !p.exists()).unwrap_or(first)
    }

    fn open(&mut self, now_day: i64) -> io::Result<()> {
        fs::create_dir_all(&self.dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&self.dir, fs::Permissions::from_mode(0o700));
        }
        // Left over from an earlier day (a previous run): archive it under the day it was last written.
        let active = self.active();
        if let Ok(modified) = fs::metadata(&active).and_then(|m| m.modified()) {
            let d = day_of(modified);
            if d < now_day {
                let _ = fs::rename(&active, self.archive_path(d));
            }
        }
        let mut o = OpenOptions::new();
        o.create(true).append(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            o.mode(0o600);
        }
        let f = o.open(&active)?;
        self.size = f.metadata().map(|m| m.len()).unwrap_or(0);
        self.unstated = 0;
        self.file = Some(f);
        self.day = now_day;
        self.prune();
        Ok(())
    }

    fn rotate(&mut self) {
        let Some(f) = self.file.take() else { return };
        let active = self.active();
        // Another Mini process may have rotated already: then the path is a new file and is not ours to move.
        if same_file(&f, &active) {
            let _ = fs::rename(&active, self.archive_path(self.day));
        }
        drop(f);
    }

    fn prune(&self) {
        let keep = self.limits.max_files.saturating_sub(1);
        let mine = archives(&self.dir, &self.stem);
        for old in mine.iter().take(mine.len().saturating_sub(keep)) {
            let _ = fs::remove_file(&old.2);
        }
        // The size cap covers every stem in the folder. Each active file may still grow to `max_file`, so the
        // archives get what is left: the total can then never pass `max_total`.
        let mut all: Vec<_> = STEMS.iter().flat_map(|s| archives(&self.dir, s)).collect();
        all.sort_by(|a, b| (&a.0, a.1, &a.2).cmp(&(&b.0, b.1, &b.2)));
        let budget = self.limits.max_total.saturating_sub(STEMS.len() as u64 * self.limits.max_file);
        let mut total: u64 = all.iter().map(|a| a.3).sum();
        for a in all {
            if total <= budget {
                break;
            }
            if fs::remove_file(&a.2).is_ok() {
                total = total.saturating_sub(a.3);
            }
        }
    }

    fn write(&mut self, buf: &[u8]) -> io::Result<()> {
        let now_day = ((self.clock)() / 86_400) as i64;
        if let Some(f) = &self.file {
            let (max, len) = (self.limits.max_file, buf.len() as u64);
            let over = |size: u64| size > 0 && size + len > max;
            if self.unstated >= RESTAT_EVERY || over(self.size) {
                self.size = f.metadata().map(|m| m.len()).unwrap_or(0);
                self.unstated = 0;
            }
            if self.day != now_day || over(self.size) {
                self.rotate();
                self.prune();
            }
        }
        if self.file.is_none() {
            self.open(now_day)?;
        }
        match self.file.as_mut() {
            Some(f) => {
                f.write_all(buf)?;
                self.size += buf.len() as u64;
                self.unstated += 1;
                Ok(())
            }
            None => Ok(()),
        }
    }
}

/// A log file that rotates by day and size. Clones share the file; it can be written from any thread. Every write
/// goes straight to the OS (no buffer), so nothing is lost if the process aborts right after a panic.
#[derive(Clone)]
pub struct RollingFile(Arc<Mutex<Inner>>);

impl RollingFile {
    pub fn new(dir: &Path, kind: Kind, limits: Limits) -> RollingFile {
        Self::with_clock(dir, kind.stem(), limits, Box::new(unix_secs))
    }

    /// With a clock in unix seconds (tests move it across midnight).
    pub fn with_clock(dir: &Path, stem: &str, limits: Limits, clock: Box<dyn Fn() -> u64 + Send>) -> RollingFile {
        RollingFile(Arc::new(Mutex::new(Inner { dir: dir.to_path_buf(), stem: stem.to_string(), limits, clock, file: None, day: 0, size: 0, unstated: 0 })))
    }

    /// Open the file now (and prune), so a bad folder shows up at start. Returns the error without keeping it.
    pub fn touch(&self) -> io::Result<()> {
        let mut g = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let day = ((g.clock)() / 86_400) as i64;
        if g.file.is_none() {
            g.open(day)?;
        }
        Ok(())
    }
}

impl Write for RollingFile {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        // Never fail the caller (tracing would print the error on every event).
        let _ = self.0.lock().unwrap_or_else(|e| e.into_inner()).write(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// A writer that scrubs everything before passing it on. `tracing` hands over one formatted event per write.
pub struct Scrubbed<W: Write>(pub W);

impl<W: Write> Write for Scrubbed<W> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        let text = String::from_utf8_lossy(buf);
        let clean = crate::hygiene::scrub(&text);
        self.0.write_all(clean.as_bytes())?;
        Ok(buf.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        self.0.flush()
    }
}

/// `MakeWriter` for the scrubbed file; give it to `tracing_subscriber::fmt::layer().with_writer(..)`.
#[derive(Clone)]
pub struct FileSink(pub RollingFile);

impl<'a> tracing_subscriber::fmt::MakeWriter<'a> for FileSink {
    type Writer = Scrubbed<RollingFile>;
    fn make_writer(&'a self) -> Self::Writer {
        Scrubbed(self.0.clone())
    }
}

/// `MakeWriter` for stderr with the same scrubbing.
#[derive(Clone, Copy)]
pub struct StderrSink;

impl<'a> tracing_subscriber::fmt::MakeWriter<'a> for StderrSink {
    type Writer = Scrubbed<io::Stderr>;
    fn make_writer(&'a self) -> Self::Writer {
        Scrubbed(io::stderr())
    }
}

// ------------------------------------------------------------------------------------------------ reading

/// The last `n` lines of the logs of `kind` in `dir`, oldest first, scrubbed. Reads the active file and, when it
/// has fewer lines, the newest archives before it (at most 2 MiB from each).
pub fn tail(dir: &Path, kind: Kind, n: usize) -> Vec<String> {
    const CHUNK: u64 = 2 * 1024 * 1024;
    let stem = kind.stem();
    let mut files = vec![dir.join(format!("{stem}.log"))];
    files.extend(archives(dir, stem).into_iter().rev().map(|a| a.2));
    let mut lines: Vec<String> = Vec::new(); // newest first while collecting
    for path in files {
        if lines.len() >= n {
            break;
        }
        let Ok(mut f) = File::open(&path) else { continue };
        let len = f.metadata().map(|m| m.len()).unwrap_or(0);
        let from = len.saturating_sub(CHUNK);
        let mut bytes = Vec::new();
        if f.seek(SeekFrom::Start(from)).is_err() || f.read_to_end(&mut bytes).is_err() {
            continue;
        }
        let text = String::from_utf8_lossy(&bytes);
        let mut it = text.lines();
        if from > 0 {
            it.next(); // starts mid-line
        }
        let mut chunk: Vec<String> = it.map(|l| crate::hygiene::scrub(l).into_owned()).collect();
        chunk.reverse();
        lines.extend(chunk);
    }
    lines.truncate(n);
    lines.reverse();
    lines
}

/// The log files in `dir` as `(name, bytes)`, newest name last.
pub fn list_files(dir: &Path) -> Vec<(String, u64)> {
    let mut v: Vec<(String, u64)> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().ends_with(".log"))
        .map(|e| (e.file_name().to_string_lossy().into_owned(), e.metadata().map(|m| m.len()).unwrap_or(0)))
        .collect();
    v.sort();
    v
}

// ------------------------------------------------------------------------------------------------ setup

/// Mini's crates: info. Everything else: warn.
pub const DEFAULT_FILTER: &str = "warn,mini=info,mini_contract=info,mini_host=info,mini_caps=info,mini_store=info,mini_seal=info,mini_runtime=info,mini_mcp=info,mini_desktop=info,mini_portal=info";

/// The filter text in force: `MINI_LOG`, then `RUST_LOG`, then [`DEFAULT_FILTER`].
pub fn filter_spec(var: &dyn Fn(&str) -> Option<String>) -> String {
    ["MINI_LOG", "RUST_LOG"].iter().filter_map(|k| var(k)).find(|v| !v.trim().is_empty()).unwrap_or_else(|| DEFAULT_FILTER.to_string())
}

type ReloadHandle = tracing_subscriber::reload::Handle<tracing_subscriber::EnvFilter, tracing_subscriber::Registry>;
/// The filter handle and the filter text Mini started with (what "verbose" returns to).
static RELOAD: std::sync::OnceLock<(ReloadHandle, String)> = std::sync::OnceLock::new();
/// When verbose logging ends (ms since the epoch); 0 = not verbose. A newer switch cancels an older timer by changing this.
static VERBOSE_UNTIL: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
/// How long "Verbose logs" stays on.
pub const VERBOSE_FOR: std::time::Duration = std::time::Duration::from_secs(24 * 3600);

/// The same text with Mini's own crates at debug (everything else keeps its level).
pub fn verbose_spec(base: &str) -> String {
    format!("{base},mini=debug,mini_contract=debug,mini_host=debug,mini_caps=debug,mini_store=debug,mini_seal=debug,mini_runtime=debug,mini_mcp=debug,mini_desktop=debug,mini_portal=debug")
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// When verbose logging ends, if it is on.
pub fn verbose_until() -> Option<u64> {
    let u = VERBOSE_UNTIL.load(std::sync::atomic::Ordering::Relaxed);
    (u > now_ms()).then_some(u)
}

/// Turn verbose logging on (for [`VERBOSE_FOR`], or until Mini quits) or back to the starting levels. False when logging was not
/// started by [`init`] in this process. The timer lives in a task, so a host that stops also stops the timer; a restart starts normal.
pub fn set_verbose(on: bool) -> bool {
    let Some((handle, base)) = RELOAD.get() else { return false };
    let spec = if on { verbose_spec(base) } else { base.clone() };
    let Ok(filter) = tracing_subscriber::EnvFilter::try_new(spec) else { return false };
    if handle.reload(filter).is_err() {
        return false;
    }
    let until = if on { now_ms() + VERBOSE_FOR.as_millis() as u64 } else { 0 };
    VERBOSE_UNTIL.store(until, std::sync::atomic::Ordering::Relaxed);
    if on {
        tokio::spawn(async move {
            tokio::time::sleep(VERBOSE_FOR).await;
            // Only the switch that started this timer may end it.
            if VERBOSE_UNTIL.load(std::sync::atomic::Ordering::Relaxed) == until {
                set_verbose(false);
            }
        });
    }
    true
}

pub struct LogSetup {
    /// The folder, when the file could be opened.
    pub dir: Option<PathBuf>,
}

/// Start logging for this process: stderr plus the rotating file, both scrubbed, one filter. Safe to call twice
/// (the second call does nothing). When the folder cannot be written, logging continues on stderr alone.
pub fn init(kind: Kind) -> LogSetup {
    use tracing_subscriber::layer::SubscriberExt;
    use tracing_subscriber::util::SubscriberInitExt;
    use tracing_subscriber::{fmt, EnvFilter};

    let spec = filter_spec(&|k| std::env::var(k).ok());
    let (filter, bad_filter) = match EnvFilter::try_new(&spec) {
        Ok(f) => (f, false),
        Err(_) => (EnvFilter::new(DEFAULT_FILTER), true),
    };
    let dir = log_dir();
    let file = RollingFile::new(&dir, kind, Limits::default());
    let opened = file.touch().is_ok();
    let file_layer = opened.then(|| fmt::layer().with_ansi(false).with_target(true).with_writer(FileSink(file)));
    let stderr_layer = fmt::layer().with_target(false).with_writer(StderrSink);
    let (filter, handle) = tracing_subscriber::reload::Layer::new(filter);
    if tracing_subscriber::registry().with(filter).with(stderr_layer).with(file_layer).try_init().is_ok() {
        let _ = RELOAD.set((handle, if bad_filter { DEFAULT_FILTER.to_string() } else { spec.clone() }));
    }
    if bad_filter {
        tracing::warn!("MINI_LOG / RUST_LOG is not a valid filter; using the default levels");
    }
    if !opened {
        tracing::warn!("could not open a log file in {}; logging to the console only", dir.display());
    }
    LogSetup { dir: opened.then_some(dir) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verbose_raises_only_minis_crates_and_is_a_valid_filter() {
        for base in [DEFAULT_FILTER, "warn", "mini_host=trace,warn"] {
            let v = verbose_spec(base);
            assert!(tracing_subscriber::EnvFilter::try_new(&v).is_ok(), "{v}");
            assert!(v.starts_with(base));
            assert!(v.contains("mini_host=debug") && !v.contains("hyper"), "other crates keep their level");
        }
        // Without init() in this process there is nothing to reload, and nothing changes.
        assert!(RELOAD.get().is_none() || verbose_until().is_none());
    }

    fn env<'a>(pairs: &'a [(&'a str, &'a str)]) -> impl Fn(&str) -> Option<std::ffi::OsString> + 'a {
        move |k| pairs.iter().find(|(n, _)| *n == k).map(|(_, v)| std::ffi::OsString::from(*v))
    }

    fn comps(p: &Path) -> Vec<String> {
        p.components()
            .map(|c| match c {
                std::path::Component::RootDir => "/".to_string(),
                _ => c.as_os_str().to_string_lossy().into_owned(),
            })
            .collect()
    }

    #[test]
    fn location_per_os() {
        let mac = log_dir_for(Os::Mac, &env(&[("HOME", "/Users/v")]));
        assert_eq!(comps(&mac), ["/", "Users", "v", "Library", "Logs", "Mini"]);

        let win = log_dir_for(Os::Windows, &env(&[("LOCALAPPDATA", "C:\\Users\\v\\AppData\\Local"), ("HOME", "/h")]));
        assert_eq!(&comps(&win)[comps(&win).len() - 2..], ["Mini", "logs"]);
        assert!(win.to_string_lossy().starts_with("C:\\Users\\v\\AppData\\Local"));
        let win_fallback = log_dir_for(Os::Windows, &env(&[("USERPROFILE", "/up")]));
        assert_eq!(comps(&win_fallback), ["/", "up", "AppData", "Local", "Mini", "logs"]);

        let xdg = log_dir_for(Os::Linux, &env(&[("XDG_STATE_HOME", "/state"), ("HOME", "/h")]));
        assert_eq!(comps(&xdg), ["/", "state", "mini", "logs"]);
        let home = log_dir_for(Os::Linux, &env(&[("HOME", "/h")]));
        assert_eq!(comps(&home), ["/", "h", ".local", "state", "mini", "logs"]);
        let empty_xdg = log_dir_for(Os::Linux, &env(&[("XDG_STATE_HOME", ""), ("HOME", "/h")]));
        assert_eq!(empty_xdg, home, "an empty XDG_STATE_HOME is unset");

        let forced = log_dir_for(Os::Mac, &env(&[("MINI_LOG_DIR", "/tmp/x"), ("HOME", "/h")]));
        assert_eq!(forced, PathBuf::from("/tmp/x"));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn this_mac_uses_library_logs() {
        if std::env::var_os("MINI_LOG_DIR").is_none() {
            assert!(log_dir().ends_with("Library/Logs/Mini"));
        }
    }

    #[cfg(windows)]
    #[test]
    fn this_windows_uses_local_app_data() {
        if std::env::var_os("MINI_LOG_DIR").is_none() {
            assert!(log_dir().ends_with("Mini\\logs"));
        }
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    #[test]
    fn this_linux_uses_state_dir() {
        if std::env::var_os("MINI_LOG_DIR").is_none() {
            assert!(log_dir().ends_with("mini/logs"));
        }
    }

    #[test]
    fn dates_are_civil_utc() {
        assert_eq!(day_name(0), "1970-01-01");
        assert_eq!(day_name(20_400), "2025-11-08");
        assert_eq!(day_name(19_782), "2024-02-29");
    }

    #[test]
    fn archive_names_parse() {
        assert_eq!(parse_archive("mini", "mini.2026-11-08.log"), Some(("2026-11-08".into(), 0)));
        assert_eq!(parse_archive("mini", "mini.2026-11-08.3.log"), Some(("2026-11-08".into(), 3)));
        assert_eq!(parse_archive("mini", "mini.log"), None);
        assert_eq!(parse_archive("mini", "portal.2026-11-08.log"), None);
        assert_eq!(parse_archive("mini", "mini.2026-11-08.x.log"), None);
    }

    fn clocked(dir: &Path, stem: &str, limits: Limits) -> (RollingFile, Arc<std::sync::atomic::AtomicU64>) {
        let now = Arc::new(std::sync::atomic::AtomicU64::new(1_762_560_000)); // 2025-11-08 00:00:00 UTC
        let c = now.clone();
        (RollingFile::with_clock(dir, stem, limits, Box::new(move || c.load(std::sync::atomic::Ordering::SeqCst))), now)
    }

    fn names(dir: &Path) -> Vec<String> {
        list_files(dir).into_iter().map(|f| f.0).collect()
    }

    #[test]
    fn rotates_daily_and_keeps_seven_files() {
        let t = tempfile::tempdir().unwrap();
        let limits = Limits { max_files: 7, ..Limits::default() };
        let (mut f, now) = clocked(t.path(), "mini", limits);
        for day in 0..12u64 {
            now.store(1_762_560_000 + day * 86_400 + 60, std::sync::atomic::Ordering::SeqCst);
            writeln!(f, "line of day {day}").unwrap();
        }
        let n = names(t.path());
        assert_eq!(n.len(), 7, "{n:?}");
        assert!(n.contains(&"mini.log".to_string()));
        // newest archive is the day before the last write, oldest kept is six days earlier
        assert!(n.contains(&"mini.2025-11-18.log".to_string()), "{n:?}");
        assert!(!n.contains(&"mini.2025-11-08.log".to_string()), "{n:?}");
        assert_eq!(fs::read_to_string(t.path().join("mini.log")).unwrap(), "line of day 11\n");
        assert_eq!(fs::read_to_string(t.path().join("mini.2025-11-18.log")).unwrap(), "line of day 10\n");
    }

    #[test]
    fn a_leftover_file_from_an_earlier_run_is_archived_under_its_day() {
        let t = tempfile::tempdir().unwrap();
        let active = t.path().join("mini.log");
        fs::write(&active, "old run\n").unwrap();
        let old = UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000); // 2023-11-14
        File::options().write(true).open(&active).unwrap().set_modified(old).unwrap();
        let (mut f, now) = clocked(t.path(), "mini", Limits::default());
        now.store(1_762_560_000, std::sync::atomic::Ordering::SeqCst);
        writeln!(f, "new run").unwrap();
        assert_eq!(fs::read_to_string(t.path().join("mini.2023-11-14.log")).unwrap(), "old run\n");
        assert_eq!(fs::read_to_string(&active).unwrap(), "new run\n");
    }

    #[test]
    fn size_cap_splits_a_day_and_bounds_the_total() {
        let t = tempfile::tempdir().unwrap();
        let limits = Limits { max_files: 100, max_total: 10_000, max_file: 2_000 };
        let (mut f, _now) = clocked(t.path(), "mini", limits);
        let line = format!("{}\n", "x".repeat(99)); // 100 bytes
        for _ in 0..500 {
            f.write_all(line.as_bytes()).unwrap();
        }
        let total: u64 = list_files(t.path()).iter().map(|f| f.1).sum();
        assert!(total <= 10_000, "total {total}");
        assert!(total >= 4_000, "the newest logs are kept, total {total}");
        for (name, size) in list_files(t.path()) {
            assert!(size <= 2_000, "{name} is {size}");
        }
        assert!(names(t.path()).iter().any(|n| n.starts_with("mini.2025-11-08.")), "{:?}", names(t.path()));
        assert!(t.path().join("mini.log").exists());
    }

    /// The size is tracked, not stat'ed per write: a file rotates at exactly the write that would pass the cap, and what
    /// another process appends is seen within `RESTAT_EVERY` writes.
    #[test]
    fn the_tracked_size_rotates_at_the_cap_and_notices_other_writers() {
        let t = tempfile::tempdir().unwrap();
        let limits = Limits { max_files: 100, max_total: 1_000_000, max_file: 1_000 };
        let (mut f, _now) = clocked(t.path(), "mini", limits);
        let line = format!("{}\n", "x".repeat(99));
        for _ in 0..10 {
            f.write_all(line.as_bytes()).unwrap();
        }
        assert_eq!((list_files(t.path()).len(), fs::metadata(t.path().join("mini.log")).unwrap().len()), (1, 1_000), "full, not rotated");
        f.write_all(line.as_bytes()).unwrap();
        assert_eq!((list_files(t.path()).len(), fs::metadata(t.path().join("mini.log")).unwrap().len()), (2, 100), "the 11th write starts a new file");
        // Another Mini process appends to the same active file.
        let mut other = OpenOptions::new().append(true).open(t.path().join("mini.log")).unwrap();
        other.write_all(&[b'y'; 5_000]).unwrap();
        for _ in 0..RESTAT_EVERY {
            f.write_all(b"z\n").unwrap();
        }
        assert_eq!(list_files(t.path()).len(), 3, "rotated once the other writer's bytes were seen");
    }

    #[test]
    fn the_size_cap_is_shared_by_both_kinds() {
        let t = tempfile::tempdir().unwrap();
        let limits = Limits { max_files: 100, max_total: 6_000, max_file: 1_000 };
        let (mut a, _n1) = clocked(t.path(), "mini", limits);
        let (mut b, _n2) = clocked(t.path(), "portal", limits);
        for i in 0..120 {
            let line = format!("{}\n", "y".repeat(99));
            if i % 2 == 0 { a.write_all(line.as_bytes()).unwrap() } else { b.write_all(line.as_bytes()).unwrap() }
        }
        let total: u64 = list_files(t.path()).iter().map(|f| f.1).sum();
        assert!(total <= 6_000, "total {total}");
    }

    #[test]
    fn tail_reads_across_files_and_scrubs() {
        let t = tempfile::tempdir().unwrap();
        fs::write(t.path().join("mini.2025-11-07.log"), "a1\na2\na3\n").unwrap();
        fs::write(t.path().join("mini.log"), "b1\nlogin token=abc123secret ok\nb3\n").unwrap();
        fs::write(t.path().join("portal.log"), "p1\n").unwrap();
        let l = tail(t.path(), Kind::Mini, 4);
        assert_eq!(l, ["a3", "b1", "login token=[redacted] ok", "b3"]);
        assert_eq!(tail(t.path(), Kind::Mini, 100).len(), 6);
        assert_eq!(tail(t.path(), Kind::Portal, 5), ["p1"]);
        assert!(tail(&t.path().join("nope"), Kind::Mini, 5).is_empty());
    }

    #[test]
    fn filter_precedence() {
        let v = |pairs: &'static [(&'static str, &'static str)]| move |k: &str| pairs.iter().find(|(n, _)| *n == k).map(|(_, v)| v.to_string());
        assert_eq!(filter_spec(&v(&[("MINI_LOG", "debug"), ("RUST_LOG", "warn")])), "debug");
        assert_eq!(filter_spec(&v(&[("RUST_LOG", "warn")])), "warn");
        assert_eq!(filter_spec(&v(&[("MINI_LOG", " ")])), DEFAULT_FILTER);
        assert!(tracing_subscriber::EnvFilter::try_new(DEFAULT_FILTER).is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn files_are_private() {
        use std::os::unix::fs::PermissionsExt;
        let t = tempfile::tempdir().unwrap();
        let dir = t.path().join("logs");
        let mut f = RollingFile::new(&dir, Kind::Mini, Limits::default());
        writeln!(f, "hello").unwrap();
        assert_eq!(fs::metadata(&dir).unwrap().permissions().mode() & 0o777, 0o700);
        assert_eq!(fs::metadata(dir.join("mini.log")).unwrap().permissions().mode() & 0o777, 0o600);
    }
}
