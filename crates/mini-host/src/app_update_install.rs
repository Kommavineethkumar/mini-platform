//! "Install and restart": the host's side of replacing Mini with the update it holds ready.
//!
//! `app_update_stage.rs` downloaded a file and checked it once. This file takes it from there, and trusts none of that:
//! [`install_with`] checks the kept checksum list against the release key again and hashes the file again
//! (`app_update_stage::verify_staged`), refuses anything that is not newer than the running version, and only then hands
//! the file to the swap in `app_update_swap.rs`. A copy of Mini the swap cannot replace safely (see
//! [`swap::Manual`]) is never touched: the status says what to do instead ([`status`]).
//!
//! After a swap the desktop restarts Mini ([`restart_after_install`]). The new version is on probation: its start counts
//! itself ([`on_start`]), the shell's first question to the host confirms it ([`confirm_started`]), and a second start
//! with no confirmation in between puts the old program back and starts that instead.
//!
//! Not proven here: the restart of a real window. Everything up to the command that starts the new program is tested;
//! the restart itself needs a desktop session.

use crate::app_update::{self, Available};
use crate::app_update_stage::{self as stage, Stage};
use crate::app_update_swap::{self as swap, Kind, Start};
use crate::state::{HostState, S};
use mini_contract::{ErrorCode, Event, MiniError, MiniResult};
use serde_json::{json, Value};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

const NO_WINDOW: &str = "This Mini runs without its window, so it cannot restart itself into a new version. Update it the way it was installed.";
const WONT_RUN: &str = "The new Mini did not run on this computer when Mini tried it, so nothing was replaced.";
const WRONG_FILE: &str = "The downloaded file is not the one this copy of Mini is replaced from. Download the update again.";

/// How this copy of Mini is installed, worked out once from the running program.
pub fn this_install() -> &'static Kind {
    static KIND: OnceLock<Kind> = OnceLock::new();
    KIND.get_or_init(|| {
        let real = |p: PathBuf| p.canonicalize().ok();
        let Some(exe) = std::env::current_exe().ok().and_then(real) else { return Kind::Manual(swap::Manual::NotARelease) };
        // `main` took these out of the environment (nothing Mini starts should inherit them) and kept them.
        let image = crate::linux_desktop::appimage();
        let env = swap::AppImageEnv { appimage: image.and_then(|a| real(a.file.clone())), appdir: image.and_then(|a| real(a.mounted.clone())) };
        swap::detect(std::env::consts::OS, &exe, &env, &swap::dir_writable)
    })
}

/// The version a swap in this process put in place (Mini is about to restart into it).
static INSTALLED: Mutex<Option<String>> = Mutex::new(None);
/// One install at a time.
static INSTALLING: Mutex<()> = Mutex::new(());

fn installed() -> Option<String> {
    INSTALLED.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

// ---------------------------------------------------------------- what the shell shows

/// The `install` part of the update status: whether "Install and restart" can work here, and if not, what to do instead.
pub fn status(state: &HostState, available: Option<&Available>) -> Value {
    status_for(this_install(), state.role == "desktop", stage::release_key().is_some(), &state.profile, available)
}

fn status_for(kind: &Kind, desktop: bool, can_check: bool, profile: &Path, available: Option<&Available>) -> Value {
    let held = available.map(|a| stage::dir_for(profile, &a.version));
    let help = available.and_then(|a| match kind.manual() {
        Some(why) => Some(why.help(&a.version, held.as_deref().filter(|d| d.is_dir()))),
        None if !desktop => Some(NO_WINDOW.to_string()),
        None => None,
    });
    let supported = kind.manual().is_none() && desktop && can_check;
    json!({
        "supported": supported,
        "help": help,
        // Whether the checked download is of any use here: the file the swap installs, or the installer the person runs.
        "usesDownload": supported || kind.manual().is_some_and(|m| m.uses_download()),
        "installed": installed(),
        "rolledBack": swap::rolled_back(profile),
    })
}

// ---------------------------------------------------------------- installing

/// Try the unpacked new program before it replaces anything.
pub type Preflight<'a> = &'a dyn Fn(&Kind, &Path, &str) -> Result<(), String>;

/// What an install works with; a test stands in for each part.
pub struct Setup<'a> {
    pub kind: &'a Kind,
    pub desktop: bool,
    pub pubkey: Option<&'a str>,
    /// The running version.
    pub current: &'a str,
    pub os: &'a str,
    pub arch: &'a str,
    pub preflight: Preflight<'a>,
}

fn refuse(reason: &str, message: impl Into<String>) -> MiniError {
    MiniError::new(ErrorCode::Conflict, message).with_detail(json!({ "reason": reason }))
}

/// Replace the installed Mini with the held download and start its probation. Returns the version now in place. Nothing
/// is replaced unless every check passes; a failure after the checks leaves the old program in place.
pub fn install_with(state: &HostState, setup: &Setup) -> MiniResult<String> {
    let Ok(_one) = INSTALLING.try_lock() else { return Err(refuse("installing", "Mini is already installing this update.")) };
    let s = app_update::load(state);
    let available = app_update::available_of(&s).ok_or_else(|| MiniError::new(ErrorCode::NotFound, "There is no newer Mini to install."))?;
    if let Some(why) = setup.kind.manual() {
        return Err(refuse("manual_install", why.help(&available.version, None)));
    }
    if !setup.desktop {
        return Err(MiniError::new(ErrorCode::UnsupportedRole, NO_WINDOW));
    }
    let version = available.version.clone();
    // Already swapped in and waiting for its restart: a second swap would put the new program where the old one is kept.
    if installed().as_deref() == Some(version.as_str()) || swap::probation(&state.profile).is_some_and(|p| p.to == version) {
        return Err(refuse("installed", format!("Mini {version} is already installed. Quit Mini and open it again to use it.")));
    }
    let name = s
        .stage
        .filter(|r| r.stage == Stage::Ready && r.version == version)
        .and_then(|r| r.name)
        .ok_or_else(|| refuse("not_downloaded", "Download the update first."))?;
    swap::ensure_newer(setup.current, &version).map_err(|e| refuse("not_newer", e))?;

    // From here a failed check means the held file is no good: it is discarded and the row says why.
    let discard = |message: &str| {
        stage::discard(&state.profile);
        stage::record(state, &available, Stage::Failed, None, Some(message.to_string()));
        refuse("not_verified", message)
    };
    if swap::artifact_name(setup.kind, &version, setup.os, setup.arch).as_deref() != Some(name.as_str()) {
        return Err(discard(WRONG_FILE));
    }
    // The file must still be the one recorded at download time, and (the check that does not rest on anything recorded)
    // the kept list must still carry the release key's signature for this release and name this file's hash.
    if stage::staged_artifact(state).is_none() {
        return Err(discard(stage::CHANGED));
    }
    let artifact = stage::verify_staged(&state.profile, &version, &name, setup.pubkey).map_err(|e| discard(&e))?;

    let incoming = swap::prepare(setup.kind, &artifact, &version).map_err(|e| refuse("not_installed", e))?;
    if let Err(e) = (setup.preflight)(setup.kind, &incoming, &version) {
        swap::tidy(setup.kind);
        return Err(refuse("not_installed", e));
    }
    swap::begin_probation(&state.profile, setup.current, &version).map_err(|e| refuse("not_installed", e))?;
    if let Err(e) = swap::swap(setup.kind, &incoming, swap::SwapOptions::default()) {
        swap::end_probation(&state.profile);
        swap::tidy(setup.kind);
        return Err(refuse("not_installed", e));
    }
    swap::forget_rolled_back(&state.profile);
    *INSTALLED.lock().unwrap_or_else(|e| e.into_inner()) = Some(version.clone());
    tracing::info!(from = setup.current, to = %version, "Mini replaced itself with the update; restarting");
    state.emit(Event::new("app.update.installed", json!({ "version": version })));
    Ok(version)
}

/// `POST /api/v1/app-update/install`: check the held download again, swap it in, and answer with the status. The desktop
/// restarts Mini when it sees the `app.update.installed` event.
pub async fn install(state: &S) -> MiniResult<Value> {
    let st = state.clone();
    tokio::task::spawn_blocking(move || {
        let setup = Setup {
            kind: this_install(),
            desktop: st.role == "desktop",
            pubkey: stage::release_key(),
            current: app_update::current_version(),
            os: std::env::consts::OS,
            arch: std::env::consts::ARCH,
            preflight: &preflight,
        };
        install_with(&st, &setup).map(|_| app_update::status(&st))
    })
    .await
    .map_err(|e| MiniError::new(ErrorCode::Internal, e.to_string()))?
}

/// Run `program --version` and give what it printed, or nothing if it did not end well within `limit`.
fn version_line(program: &Path, limit: Duration) -> Option<String> {
    use std::io::Read;
    let mut child = std::process::Command::new(program)
        .arg("--version")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .spawn()
        .ok()?;
    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed() < limit => std::thread::sleep(Duration::from_millis(50)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    };
    let mut out = String::new();
    child.stdout.take()?.take(4096).read_to_string(&mut out).ok()?;
    status.success().then(|| out.trim().to_string())
}

/// The new program must run here and say it is the version the signed list named (as `scripts/install.sh` checks). A
/// Mac bundle's own code signature and identifier are checked with the system's `codesign`.
fn preflight(kind: &Kind, incoming: &Path, version: &str) -> Result<(), String> {
    match kind {
        Kind::LinuxBinary { .. } | Kind::AppImage { .. } => preflight_version(incoming, version, Duration::from_secs(20)),
        Kind::MacApp { .. } => preflight_bundle(incoming),
        Kind::Manual(_) => Ok(()),
    }
}

fn preflight_version(incoming: &Path, version: &str, limit: Duration) -> Result<(), String> {
    (version_line(incoming, limit).as_deref() == Some(format!("mini {version}").as_str())).then_some(()).ok_or_else(|| WONT_RUN.into())
}

#[cfg(target_os = "macos")]
fn preflight_bundle(incoming: &Path) -> Result<(), String> {
    let ok = std::process::Command::new("/usr/bin/codesign")
        .args(["--verify", "--deep", "--strict", "--all-architectures"])
        .arg(format!("-R=identifier \"{}\"", swap::BUNDLE_ID))
        .arg(incoming)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .is_ok_and(|s| s.success());
    ok.then_some(()).ok_or_else(|| "The new Mini's own code signature did not check out, so nothing was replaced.".into())
}

#[cfg(not(target_os = "macos"))]
fn preflight_bundle(_: &Path) -> Result<(), String> {
    Ok(())
}

// ---------------------------------------------------------------- restarting and probation

/// A command that starts Mini once the process `pid` has ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Relaunch {
    pub program: PathBuf,
    pub args: Vec<OsString>,
}

/// Waits (at most a minute) for the old Mini to be gone, so the new one does not meet it still holding the profile and
/// take itself for a second launch, then becomes the new program. The program and its arguments are passed as arguments,
/// never spliced into the script.
const WAIT_THEN_START: &str = r#"pid=$1; shift; n=0; while kill -0 "$pid" 2>/dev/null && [ "$n" -lt 300 ]; do sleep 0.2; n=$((n+1)); done; exec "$@""#;

/// The command that starts the program `kind` names after `pid` (this process) has ended. `None` where Mini does not
/// restart itself.
pub fn relaunch_command(kind: &Kind, pid: u32) -> Option<Relaunch> {
    let start: Vec<OsString> = match kind {
        // `open` starts the bundle the way the Finder does; `-n` because the old instance may not be forgotten yet.
        Kind::MacApp { bundle } => vec!["/usr/bin/open".into(), "-n".into(), bundle.into()],
        Kind::LinuxBinary { exe } => vec![exe.into()],
        Kind::AppImage { file } => vec![file.into()],
        Kind::Manual(_) => return None,
    };
    let mut args: Vec<OsString> = vec!["-c".into(), WAIT_THEN_START.into(), "mini-restart".into(), pid.to_string().into()];
    args.extend(start);
    Some(Relaunch { program: "/bin/sh".into(), args })
}

impl Relaunch {
    /// Start it, detached from this process (its own process group, no shared input or output).
    pub fn spawn(&self) -> std::io::Result<()> {
        let mut cmd = std::process::Command::new(&self.program);
        cmd.args(&self.args).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            cmd.process_group(0);
        }
        cmd.spawn().map(|_| ())
    }
}

/// For the desktop, when it sees `app.update.installed`: the command that starts the new Mini after this one has quit.
/// `None` when no swap happened in this process.
pub fn restart_after_install() -> Option<Relaunch> {
    installed().and_then(|_| relaunch_command(this_install(), std::process::id()))
}

/// For the desktop, once per start of the Mini that will own `profile` (after a second launch has been told apart, before
/// the host starts). `Some` means the update on probation never confirmed and the old program is back in place: start the
/// returned command and end this process.
pub fn on_start(profile: &Path) -> Option<Relaunch> {
    on_start_with(profile, app_update::current_version(), this_install(), std::process::id())
}

fn on_start_with(profile: &Path, current: &str, kind: &Kind, pid: u32) -> Option<Relaunch> {
    match swap::on_start(profile, current, kind) {
        Start::Nothing => None,
        Start::OnProbation => {
            tracing::info!(version = current, "first start after an update; waiting for the window to confirm it");
            None
        }
        Start::RolledBack(note) => {
            tracing::warn!(failed = %note.failed, kept = %note.kept, "the update did not confirm it started; the previous Mini is back in place");
            relaunch_command(kind, pid)
        }
        Start::RollBackFailed(e) => {
            tracing::warn!("the update did not confirm it started and Mini could not go back: {e}");
            None
        }
    }
}

/// The shell reached the host: this version's window works. Ends the probation and frees the held download.
pub fn confirm_started(state: &HostState) {
    if swap::confirm_started(&state.profile, app_update::current_version()) {
        stage::discard(&state.profile);
        tracing::info!(version = app_update::current_version(), "the update confirmed it started");
    }
}

#[cfg(test)]
mod tests;
