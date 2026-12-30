//! Replacing the installed Mini with a newer one, and going back when the newer one does not start.
//!
//! This file touches only the disk it is given, so every step is tested in a temporary folder. The host side (which file is
//! held ready, the signature check before anything here runs, the restart) is `app_update_install.rs`.
//!
//! **How Mini is installed decides what can be done** ([`detect`], from the layouts `scripts/install.sh`, `install.ps1` and
//! `docs/RELEASING.md` produce): a Mac app bundle in a folder the person can write, the Linux binary `install.sh` puts in
//! `~/.local/bin`, or a Linux AppImage are replaced here. A Debian package (owned by root), a read-only place, a Mac app
//! that macOS runs from a translocated copy, and every Windows install are [`Kind::Manual`]: nothing is attempted, and
//! [`Manual::help`] says what to do instead.
//!
//! **The steps.** [`prepare`] unpacks the checked download into a private folder beside the installed program (never
//! through a symlink, never outside that folder, never a symlink from the archive), [`swap`] puts it in place in one atomic
//! step and keeps the old program beside it, and the probation marker ([`begin_probation`], [`on_start`],
//! [`confirm_started`]) lets the new version's second unconfirmed start put the old program back ([`roll_back`]).
//! A swap that fails or is cut short leaves a whole program in place: the old one, or (after the atomic step) the new one.

use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::{Component, Path, PathBuf};

/// The bundle identifier every Mini app carries (`packaging/macos/Info.plist.in`, `scripts/install.sh`).
pub const BUNDLE_ID: &str = "dev.mini.Mini";
/// The bundle names a release has used: today's, and the earlier one `install.sh` still updates in place.
const MAC_NAMES: [&str; 2] = ["Mini Platform.app", "Mini.app"];
/// The private folder beside the installed program: the incoming copy (`new`) and the kept old one (`previous`).
const SWAP_DIR: &str = ".mini-update";
const INCOMING: &str = "new";
/// A bundle keeps its extension while it waits, so macOS tools (`codesign`) read it as the app it is.
const INCOMING_APP: &str = "new.app";
const PREVIOUS: &str = "previous";
const MAX_UNPACKED: u64 = 2 * 1024 * 1024 * 1024;
const MAX_ENTRIES: usize = 50_000;

const NOT_MINI: &str = "The download is not the Mini this computer runs, so nothing was installed.";
const UNSAFE_ARCHIVE: &str = "The download holds a file that points outside Mini, so nothing was installed.";
const NO_ROOM: &str = "Mini could not unpack the update. Check that the disk has room. Nothing was replaced.";
const NOT_REPLACEABLE: &str = "Mini could not replace the installed program, so the old one is still in place.";

// ---------------------------------------------------------------- how Mini is installed

/// Why Mini cannot replace itself here.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Manual {
    /// Under a system folder (a Debian package, a distribution's own package): root owns it.
    SystemPackage,
    /// A folder this account cannot write (a mounted disk image, a shared install).
    ReadOnly,
    /// macOS runs a quarantined app from a temporary read-only copy until it is moved.
    Translocated,
    /// Installed by `setup.exe`, which has its own uninstaller and registry entries.
    WindowsSetup,
    /// Unpacked by `install.ps1`.
    WindowsPortable,
    /// A build that did not come from a release (run from a build folder, renamed, another system).
    NotARelease,
}

/// How this copy of Mini is installed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Kind {
    /// `<folder>/Mini Platform.app` (or the earlier `Mini.app`), replaced as a whole.
    MacApp { bundle: PathBuf },
    /// The one binary `install.sh` puts at `<prefix>/bin/mini`.
    LinuxBinary { exe: PathBuf },
    /// The AppImage file the person runs.
    AppImage { file: PathBuf },
    Manual(Manual),
}

impl Kind {
    /// What gets replaced.
    pub fn target(&self) -> Option<&Path> {
        match self {
            Kind::MacApp { bundle } => Some(bundle),
            Kind::LinuxBinary { exe } => Some(exe),
            Kind::AppImage { file } => Some(file),
            Kind::Manual(_) => None,
        }
    }

    pub fn manual(&self) -> Option<Manual> {
        match self {
            Kind::Manual(m) => Some(*m),
            _ => None,
        }
    }

    fn swap_dir(&self) -> Option<PathBuf> {
        Some(self.target()?.parent()?.join(SWAP_DIR))
    }

    fn incoming_name(&self) -> &'static str {
        if matches!(self, Kind::MacApp { .. }) {
            INCOMING_APP
        } else {
            INCOMING
        }
    }

    /// Where the unpacked new program waits for the swap.
    pub fn incoming(&self) -> Option<PathBuf> {
        Some(self.swap_dir()?.join(self.incoming_name()))
    }

    /// Where the old program is kept after a swap.
    pub fn previous(&self) -> Option<PathBuf> {
        Some(self.swap_dir()?.join(PREVIOUS))
    }
}

impl Manual {
    /// What to do instead, as a sentence for the person. `held` is the folder of the checked download, when there is one
    /// worth pointing to.
    pub fn help(self, version: &str, held: Option<&Path>) -> String {
        match self {
            Manual::SystemPackage => format!(
                "This Mini was installed as a system package, so only your system can replace it. Get the package for Mini {version} from the release page and install it the same way (on Debian or Ubuntu: sudo apt install ./mini_{version}-1_amd64.deb)."
            ),
            Manual::ReadOnly => "Mini runs from a folder it cannot change, so it cannot replace itself. Install the new version from the release page over this one.".into(),
            Manual::Translocated => "macOS is running Mini from a temporary copy it cannot change, because Mini was opened straight from the download. Move Mini Platform to the Applications folder, open it from there, then install the update.".into(),
            Manual::WindowsSetup => {
                let file = format!("Mini-{version}-windows-x64-setup.exe");
                match held {
                    Some(dir) => format!("On Windows the installer does the update. Quit Mini and run {file} from {}. Your data is kept.", dir.display()),
                    None => format!("On Windows the installer does the update. Download it, then quit Mini and run {file}. Your data is kept."),
                }
            }
            Manual::WindowsPortable => "This Mini was installed with install.ps1. Quit Mini and run install.ps1 again to update. Your data is kept.".into(),
            Manual::NotARelease => "This copy of Mini was not installed from a release, so it cannot replace itself. Get the new version from the release page.".into(),
        }
    }

    /// Whether the checked download is the file the person then runs by hand (only the Windows installer is).
    pub fn uses_download(self) -> bool {
        self == Manual::WindowsSetup
    }
}

/// What the AppImage runtime tells the program it starts.
#[derive(Debug, Default, Clone)]
pub struct AppImageEnv {
    /// `APPIMAGE`: the file the person ran.
    pub appimage: Option<PathBuf>,
    /// `APPDIR`: where that file is mounted for this run.
    pub appdir: Option<PathBuf>,
}

/// Folders a package manager owns on Linux. A binary under one is replaced by the system, never by Mini.
const SYSTEM_PREFIXES: [&str; 12] = ["/usr", "/bin", "/sbin", "/opt", "/snap", "/app", "/nix", "/gnu", "/var", "/lib", "/lib64", "/etc"];

/// Work out the install kind from the running program's real path (`exe`, symlinks already resolved). `writable` answers
/// whether this account can create files in a folder.
pub fn detect(os: &str, exe: &Path, env: &AppImageEnv, writable: &dyn Fn(&Path) -> bool) -> Kind {
    let parent_named = |p: &Path, name: &str| p.parent().filter(|d| d.file_name().is_some_and(|n| n == name)).map(Path::to_path_buf);
    match os {
        "macos" => {
            if exe.components().any(|c| c.as_os_str() == "AppTranslocation") {
                return Kind::Manual(Manual::Translocated);
            }
            let bundle = parent_named(exe, "MacOS").and_then(|macos| parent_named(&macos, "Contents")).and_then(|c| c.parent().map(Path::to_path_buf));
            let Some(bundle) = bundle.filter(|b| b.file_name().and_then(|n| n.to_str()).is_some_and(|n| MAC_NAMES.contains(&n))) else {
                return Kind::Manual(Manual::NotARelease);
            };
            match bundle.parent() {
                Some(folder) if writable(folder) => Kind::MacApp { bundle },
                _ => Kind::Manual(Manual::ReadOnly),
            }
        }
        "linux" => {
            // `APPIMAGE` alone proves nothing: a Mini started from inside another AppImage inherits that program's value.
            // Only a Mini that runs from the mounted image (`APPDIR`) is the AppImage.
            if let (Some(file), Some(dir)) = (&env.appimage, &env.appdir) {
                if file.has_root() && exe.starts_with(dir) {
                    return match file.parent() {
                        Some(folder) if writable(folder) => Kind::AppImage { file: file.clone() },
                        _ => Kind::Manual(Manual::ReadOnly),
                    };
                }
            }
            if SYSTEM_PREFIXES.iter().any(|p| exe.starts_with(p)) {
                return Kind::Manual(Manual::SystemPackage);
            }
            if exe.file_name().is_none_or(|n| n != "mini") {
                return Kind::Manual(Manual::NotARelease);
            }
            match parent_named(exe, "bin") {
                Some(bin) if writable(&bin) => Kind::LinuxBinary { exe: exe.to_path_buf() },
                Some(_) => Kind::Manual(Manual::ReadOnly),
                None => Kind::Manual(Manual::NotARelease),
            }
        }
        "windows" => match exe.parent() {
            Some(dir) if dir.join("uninstall.exe").exists() => Kind::Manual(Manual::WindowsSetup),
            _ => Kind::Manual(Manual::WindowsPortable),
        },
        _ => Kind::Manual(Manual::NotARelease),
    }
}

/// Can this account create a file in `dir`? Asked by trying, since permission bits do not tell the whole story.
pub fn dir_writable(dir: &Path) -> bool {
    tempfile::Builder::new().prefix(".mini-write-check").tempfile_in(dir).is_ok()
}

/// The release file this kind of install is replaced from.
pub fn artifact_name(kind: &Kind, version: &str, os: &str, arch: &str) -> Option<String> {
    match (kind, arch) {
        (Kind::LinuxBinary { .. }, "x86_64") => Some(format!("Mini-{version}-linux-x64.tar.gz")),
        (Kind::LinuxBinary { .. }, "aarch64") => Some(format!("Mini-{version}-linux-arm64.tar.gz")),
        (Kind::LinuxBinary { .. }, _) => None,
        _ => crate::app_update_stage::artifact_name(version, os, arch),
    }
}

/// Never a downgrade and never the same version again: `new` must be a later version than `current`.
pub fn ensure_newer(current: &str, new: &str) -> Result<(), String> {
    match (semver::Version::parse(current), semver::Version::parse(new)) {
        (Ok(c), Ok(n)) if n > c => Ok(()),
        _ => Err(format!("Mini {new} is not newer than the Mini you have ({current}), so nothing was installed.")),
    }
}

// ---------------------------------------------------------------- unpacking

fn is_real_dir(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|m| m.is_dir())
}

fn is_real_file(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|m| m.is_file())
}

/// Remove whatever is at `path` without following a symlink.
fn remove_any(path: &Path) -> std::io::Result<()> {
    match std::fs::symlink_metadata(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
        Ok(m) if m.is_dir() => std::fs::remove_dir_all(path),
        Ok(_) => std::fs::remove_file(path),
    }
}

#[cfg(unix)]
fn set_mode(path: &Path, mode: u32) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode))
}
#[cfg(not(unix))]
fn set_mode(_: &Path, _: u32) -> std::io::Result<()> {
    Ok(())
}

/// Whether the swap folder is a real folder that only the account Mini runs as can change. The folder sits beside the
/// program, where another account may be able to make one first (a shared `/Applications`, a group-writable prefix):
/// whoever can write into it could change the incoming program after its checks, or the kept one before a roll back.
fn swap_dir_is_ours(dir: &Path) -> bool {
    let Ok(m) = std::fs::symlink_metadata(dir) else { return false };
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        // SAFETY: `geteuid` takes nothing, changes nothing and cannot fail.
        let me = unsafe { libc::geteuid() };
        m.is_dir() && owned_and_private(m.uid(), m.mode(), me)
    }
    #[cfg(not(unix))]
    m.is_dir()
}

/// The private folder beside the target, made (or found) as a real folder of ours. A symlink there is refused: following
/// it would unpack and rename somewhere else. So is a folder somebody else made or can write into ([`swap_dir_is_ours`]).
fn swap_dir(kind: &Kind) -> Result<PathBuf, String> {
    let dir = kind.swap_dir().ok_or(NOT_REPLACEABLE)?;
    match std::fs::symlink_metadata(&dir) {
        Ok(_) if swap_dir_is_ours(&dir) => {}
        Ok(_) => return Err(NOT_REPLACEABLE.into()),
        Err(_) => {
            std::fs::create_dir(&dir).map_err(|_| NOT_REPLACEABLE)?;
            set_mode(&dir, 0o700).map_err(|_| NOT_REPLACEABLE)?;
        }
    }
    Ok(dir)
}

/// Whether a folder with this owner and mode is ours alone to change: made by the account Mini runs as, and writable
/// by nobody else. Others may look into it.
#[cfg(unix)]
fn owned_and_private(owner: u32, mode: u32, me: u32) -> bool {
    owner == me && mode & 0o022 == 0
}

/// A bundle swap that died between its two renames (a disk that cannot exchange two folders, see [`swap`]) left nothing
/// where the app was and the old bundle under its kept name. Put the old bundle back. True when it did; nothing is
/// touched while a bundle is in place, and only a real folder in a swap folder of ours is moved.
pub fn restore_missing(kind: &Kind) -> bool {
    let (Kind::MacApp { bundle }, Some(dir)) = (kind, kind.swap_dir()) else { return false };
    if !matches!(std::fs::symlink_metadata(bundle), Err(e) if e.kind() == std::io::ErrorKind::NotFound) {
        return false;
    }
    let previous = dir.join(PREVIOUS);
    swap_dir_is_ours(&dir) && is_real_dir(&previous) && std::fs::rename(&previous, bundle).is_ok()
}

/// The installed program must be what this kind says it is, and not a symlink to somewhere else.
fn check_target(kind: &Kind) -> Result<&Path, String> {
    let target = kind.target().ok_or(NOT_REPLACEABLE)?;
    let ok = match kind {
        Kind::MacApp { .. } => is_real_dir(target),
        _ => is_real_file(target),
    };
    ok.then_some(target).ok_or_else(|| NOT_REPLACEABLE.into())
}

/// The parts of an archive entry's name, when every one is a plain name: no `..`, no absolute path, no drive, no
/// backslash (a separator on Windows), nothing empty.
fn plain_parts(name: &str) -> Option<Vec<&str>> {
    if name.contains('\\') || name.contains('\0') || name.starts_with('/') {
        return None;
    }
    let parts: Vec<&str> = name.trim_end_matches('/').split('/').collect();
    parts.iter().all(|p| !p.is_empty() && *p != "." && *p != ".." && !p.contains(':')).then_some(parts)
}

fn copy_limited(from: &mut dyn Read, to: &Path, budget: &mut u64) -> Result<(), String> {
    let mut out = std::fs::OpenOptions::new().write(true).create_new(true).open(to).map_err(|_| NO_ROOM)?;
    let wrote = std::io::copy(&mut from.take(*budget + 1), &mut out).map_err(|_| NO_ROOM)?;
    if wrote > *budget {
        return Err(NOT_MINI.into());
    }
    *budget -= wrote;
    // On the disk before it takes the installed program's place: after a power cut there must never be a half program there.
    out.sync_all().map_err(|_| NO_ROOM.to_string())
}

/// Unpack the app bundle from a release zip (`ditto -c -k --keepParent`) to `dest`, which must not exist. The archive
/// may hold one bundle and nothing else; any entry that is a symlink, or whose name would land outside the bundle, refuses
/// the whole archive.
fn unpack_bundle(zip_path: &Path, dest: &Path) -> Result<(), String> {
    let file = std::fs::File::open(zip_path).map_err(|_| NOT_MINI)?;
    let mut zip = zip::ZipArchive::new(file).map_err(|_| NOT_MINI)?;
    if zip.len() > MAX_ENTRIES {
        return Err(NOT_MINI.into());
    }
    std::fs::create_dir(dest).map_err(|_| NO_ROOM)?;
    let mut budget = MAX_UNPACKED;
    let mut top: Option<String> = None;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|_| NOT_MINI)?;
        let name = entry.name().map_err(|_| UNSAFE_ARCHIVE)?.into_owned();
        let parts = plain_parts(&name).ok_or(UNSAFE_ARCHIVE)?;
        if entry.is_symlink() || entry.unix_mode().is_some_and(|m| m & 0o170000 == 0o120000) {
            return Err(UNSAFE_ARCHIVE.into());
        }
        // Finder metadata that `ditto` may add beside the bundle: never unpacked.
        if parts[0] == "__MACOSX" {
            continue;
        }
        if !MAC_NAMES.contains(&parts[0]) || top.as_deref().is_some_and(|t| t != parts[0]) {
            return Err(NOT_MINI.into());
        }
        top = Some(parts[0].to_string());
        let path = parts[1..].iter().fold(dest.to_path_buf(), |p, part| p.join(part));
        if entry.is_dir() {
            std::fs::create_dir_all(&path).map_err(|_| NO_ROOM)?;
            continue;
        }
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|_| NO_ROOM)?;
        }
        let executable = entry.unix_mode().is_some_and(|m| m & 0o111 != 0);
        copy_limited(&mut entry, &path, &mut budget)?;
        set_mode(&path, if executable { 0o755 } else { 0o644 }).map_err(|_| NO_ROOM)?;
    }
    top.map(|_| ()).ok_or_else(|| NOT_MINI.into())
}

/// The one file `<top>/bin/mini` from a release tarball, written to `dest` (which must not exist). Nothing else is
/// unpacked, and an entry whose name leaves the archive's folder refuses the whole archive.
fn unpack_binary(tar_gz: &Path, dest: &Path) -> Result<(), String> {
    let file = std::fs::File::open(tar_gz).map_err(|_| NOT_MINI)?;
    let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(file));
    let mut budget = MAX_UNPACKED;
    let mut found = false;
    for (n, entry) in archive.entries().map_err(|_| NOT_MINI)?.enumerate() {
        let mut entry = entry.map_err(|_| NOT_MINI)?;
        if n >= MAX_ENTRIES {
            return Err(NOT_MINI.into());
        }
        let path = entry.path().map_err(|_| UNSAFE_ARCHIVE)?.into_owned();
        let mut parts = vec![];
        for c in path.components() {
            match c {
                Component::CurDir => {}
                Component::Normal(p) => parts.push(p.to_owned()),
                _ => return Err(UNSAFE_ARCHIVE.into()),
            }
        }
        if parts.len() != 3 || parts[1] != "bin" || parts[2] != "mini" {
            continue;
        }
        // A link here is not the program; it is refused rather than followed.
        if entry.header().entry_type() != tar::EntryType::Regular || found {
            return Err(UNSAFE_ARCHIVE.into());
        }
        copy_limited(&mut entry, dest, &mut budget)?;
        found = true;
    }
    found.then_some(()).ok_or_else(|| NOT_MINI.into())
}

/// The value of a string key in an XML property list (the form `Info.plist.in` is written in).
fn plist_string(xml: &str, key: &str) -> Option<String> {
    let after = xml.split_once(&format!("<key>{key}</key>"))?.1.trim_start();
    Some(after.strip_prefix("<string>")?.split_once("</string>")?.0.to_string())
}

/// An unpacked bundle is Mini, is the version the signed list named, and has its program.
fn check_bundle(bundle: &Path, version: &str) -> Result<(), String> {
    let plist = std::fs::read_to_string(bundle.join("Contents/Info.plist")).map_err(|_| NOT_MINI)?;
    let is_mini = plist_string(&plist, "CFBundleIdentifier").as_deref() == Some(BUNDLE_ID);
    let is_version = plist_string(&plist, "CFBundleShortVersionString").as_deref() == Some(version);
    (is_mini && is_version && is_real_file(&bundle.join("Contents/MacOS/mini"))).then_some(()).ok_or_else(|| NOT_MINI.into())
}

fn is_elf(path: &Path) -> bool {
    let mut magic = [0u8; 4];
    std::fs::File::open(path).and_then(|mut f| f.read_exact(&mut magic)).is_ok() && magic == *b"\x7fELF"
}

/// Unpack the checked download `artifact` into the private folder beside the installed program and return the incoming
/// copy, ready for [`swap`]. The installed program is not touched. `artifact` must already have passed its signature
/// check (`app_update_stage::verify_staged`); this step only refuses what is not a Mini for this install.
pub fn prepare(kind: &Kind, artifact: &Path, version: &str) -> Result<PathBuf, String> {
    // An earlier swap that died halfway left no app in place: the old one goes back first, and is what gets replaced.
    restore_missing(kind);
    check_target(kind)?;
    let dir = swap_dir(kind)?;
    let incoming = dir.join(kind.incoming_name());
    remove_any(&incoming).map_err(|_| NOT_REPLACEABLE)?;
    let made = match kind {
        Kind::MacApp { .. } => unpack_bundle(artifact, &incoming).and_then(|()| check_bundle(&incoming, version)),
        Kind::LinuxBinary { .. } => unpack_binary(artifact, &incoming),
        Kind::AppImage { .. } => {
            let mut budget = MAX_UNPACKED;
            std::fs::File::open(artifact).map_err(|_| NOT_MINI.to_string()).and_then(|mut f| copy_limited(&mut f, &incoming, &mut budget))
        }
        Kind::Manual(_) => Err(NOT_REPLACEABLE.into()),
    };
    let made = made.and_then(|()| match kind {
        Kind::MacApp { .. } => Ok(()),
        _ if is_elf(&incoming) => set_mode(&incoming, 0o755).map_err(|_| NO_ROOM.into()),
        _ => Err(NOT_MINI.into()),
    });
    if let Err(e) = made {
        let _ = remove_any(&incoming);
        return Err(e);
    }
    Ok(incoming)
}

// ---------------------------------------------------------------- the swap

/// Exchange two paths in one step, so neither name is ever missing. `Err` when the system or the disk cannot.
#[cfg(target_os = "linux")]
fn exchange(a: &Path, b: &Path) -> std::io::Result<()> {
    use std::os::unix::ffi::OsStrExt;
    let c = |p: &Path| std::ffi::CString::new(p.as_os_str().as_bytes()).map_err(|_| std::io::Error::from(std::io::ErrorKind::InvalidInput));
    let (a, b) = (c(a)?, c(b)?);
    // SAFETY: both pointers are valid NUL-terminated strings for the length of the call; renameat2 keeps neither.
    let r = unsafe { libc::syscall(libc::SYS_renameat2, libc::AT_FDCWD, a.as_ptr(), libc::AT_FDCWD, b.as_ptr(), 2 as libc::c_uint /* RENAME_EXCHANGE */) };
    if r == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(target_os = "macos")]
fn exchange(a: &Path, b: &Path) -> std::io::Result<()> {
    use std::os::unix::ffi::OsStrExt;
    extern "C" {
        fn renamex_np(from: *const std::ffi::c_char, to: *const std::ffi::c_char, flags: std::ffi::c_uint) -> std::ffi::c_int;
    }
    let c = |p: &Path| std::ffi::CString::new(p.as_os_str().as_bytes()).map_err(|_| std::io::Error::from(std::io::ErrorKind::InvalidInput));
    let (a, b) = (c(a)?, c(b)?);
    // SAFETY: both pointers are valid NUL-terminated strings for the length of the call; renamex_np keeps neither.
    let r = unsafe { renamex_np(a.as_ptr(), b.as_ptr(), 2 /* RENAME_SWAP */) };
    if r == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
fn exchange(_: &Path, _: &Path) -> std::io::Result<()> {
    Err(std::io::Error::from(std::io::ErrorKind::Unsupported))
}

/// Where a swap can be cut short, for the tests that pull the plug there.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CutAt {
    /// The old program has its kept copy; the new one is not in place yet.
    BeforeCommit,
    /// A bundle on a disk that cannot exchange two folders: the old one was moved away, the new one is not in place.
    BetweenRenames,
    /// The new program is in place; tidying up has not happened.
    AfterCommit,
}

/// How [`swap`] may work. The defaults are what the app uses.
#[derive(Debug, Clone, Copy, Default)]
pub struct SwapOptions {
    /// Stop (as if the process died) at this point, leaving everything as it is.
    pub cut_at: Option<CutAt>,
    /// Behave as a disk that cannot exchange two folders in one step.
    pub no_exchange: bool,
}

/// Put `incoming` (from [`prepare`]) in place of the installed program and keep the old one at [`Kind::previous`].
///
/// A single file is replaced by one rename over it, after the old one got a second name: the program is never missing. A
/// bundle is exchanged with the incoming one in one step where the system can; where it cannot, it is two renames, and a
/// failure of the second puts the old bundle back. On `Err` the old program is the one in place. If Mini dies between
/// those two renames, no bundle is in place until [`restore_missing`] runs (the next start, or the next install).
pub fn swap(kind: &Kind, incoming: &Path, opts: SwapOptions) -> Result<(), String> {
    let target = check_target(kind)?;
    let dir = swap_dir(kind)?;
    let previous = dir.join(PREVIOUS);
    if incoming != dir.join(kind.incoming_name()) {
        return Err(NOT_REPLACEABLE.into());
    }
    let cut = |at: CutAt| if opts.cut_at == Some(at) { Err("cut short".to_string()) } else { Ok(()) };
    let is_bundle = matches!(kind, Kind::MacApp { .. });
    if !(if is_bundle { is_real_dir(incoming) } else { is_real_file(incoming) }) {
        return Err(NOT_REPLACEABLE.into());
    }
    // The copy kept from the update before this one makes room for this one's.
    remove_any(&previous).map_err(|_| NOT_REPLACEABLE)?;
    if !is_bundle {
        // A second name for the old file (or a copy, across a link boundary), then one rename over the first.
        if std::fs::hard_link(target, &previous).is_err() {
            std::fs::copy(target, &previous).map_err(|_| NOT_REPLACEABLE)?;
        }
        cut(CutAt::BeforeCommit)?;
        std::fs::rename(incoming, target).map_err(|_| NOT_REPLACEABLE)?;
        return cut(CutAt::AfterCommit);
    }
    cut(CutAt::BeforeCommit)?;
    if !opts.no_exchange && exchange(incoming, target).is_ok() {
        // The old bundle now sits under the incoming name.
        cut(CutAt::AfterCommit)?;
        return std::fs::rename(incoming, &previous).map_err(|_| NOT_REPLACEABLE.into());
    }
    std::fs::rename(target, &previous).map_err(|_| NOT_REPLACEABLE)?;
    // Mini dying here leaves no bundle in place: [`restore_missing`] puts the old one back at the next start or install.
    cut(CutAt::BetweenRenames)?;
    if std::fs::rename(incoming, target).is_err() {
        return match std::fs::rename(&previous, target) {
            Ok(()) => Err(NOT_REPLACEABLE.into()),
            Err(_) => Err(format!("Mini could not finish replacing itself. The old program is at {}; move it back to {}.", previous.display(), target.display())),
        };
    }
    cut(CutAt::AfterCommit)
}

/// Put the kept old program back in place of the one that did not start. The failed one is removed.
pub fn roll_back(kind: &Kind) -> Result<(), String> {
    const NOTHING_KEPT: &str = "There is no earlier Mini kept to go back to.";
    let target = check_target(kind)?;
    let dir = swap_dir(kind)?;
    let previous = dir.join(PREVIOUS);
    let incoming = dir.join(kind.incoming_name());
    if matches!(kind, Kind::MacApp { .. }) {
        settle_after_commit(kind);
        remove_any(&incoming).map_err(|_| NOT_REPLACEABLE)?;
        if !is_real_dir(&previous) {
            return Err(NOTHING_KEPT.into());
        }
        if exchange(&previous, target).is_ok() {
            return remove_any(&previous).map_err(|_| NOT_REPLACEABLE.into());
        }
        std::fs::rename(target, &incoming).map_err(|_| NOT_REPLACEABLE)?;
        if std::fs::rename(&previous, target).is_err() {
            let _ = std::fs::rename(&incoming, target);
            return Err(NOT_REPLACEABLE.into());
        }
        let _ = remove_any(&incoming);
        return Ok(());
    }
    if !is_real_file(&previous) {
        return Err(NOTHING_KEPT.into());
    }
    remove_any(&incoming).map_err(|_| NOT_REPLACEABLE)?;
    // A fresh copy, then one rename over the failed program; the kept copy stays until that worked.
    std::fs::copy(&previous, &incoming).map_err(|_| NOT_REPLACEABLE)?;
    std::fs::rename(&incoming, target).map_err(|_| NOT_REPLACEABLE)?;
    let _ = remove_any(&previous);
    Ok(())
}

/// A bundle swap cut short right after its atomic step left the old bundle under the incoming name. Called only when the
/// new version is the one running, which is what makes that folder the old one: give it its kept name.
fn settle_after_commit(kind: &Kind) {
    if let (Kind::MacApp { .. }, Some(dir)) = (kind, kind.swap_dir()) {
        let (incoming, previous) = (dir.join(kind.incoming_name()), dir.join(PREVIOUS));
        if swap_dir_is_ours(&dir) && is_real_dir(&incoming) && std::fs::symlink_metadata(&previous).is_err() {
            let _ = std::fs::rename(&incoming, &previous);
        }
    }
}

/// Clear what an unfinished install left beside the program (the unpacked incoming copy). The kept old copy stays.
pub fn tidy(kind: &Kind) {
    if let Some(dir) = kind.swap_dir().filter(|d| is_real_dir(d)) {
        let _ = remove_any(&dir.join(kind.incoming_name()));
    }
}

// ---------------------------------------------------------------- probation

/// Written before the swap, cleared by the new version once it has started properly.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Probation {
    /// The version that was replaced.
    pub from: String,
    /// The version put in its place.
    pub to: String,
    /// How many times `to` has started without confirming.
    #[serde(default)]
    pub launches: u32,
}

/// What the last roll back did, for the person to read in Settings > About.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RolledBack {
    /// The version that did not start.
    pub failed: String,
    /// The version Mini went back to.
    pub kept: String,
}

fn probation_path(profile: &Path) -> PathBuf {
    profile.join("updates").join("app-probation.json")
}

fn rolled_back_path(profile: &Path) -> PathBuf {
    profile.join("updates").join("app-rolled-back.json")
}

fn write_json<T: Serialize>(path: &Path, value: &T) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("json.part");
    let mut file = std::fs::File::create(&tmp)?;
    std::io::Write::write_all(&mut file, &serde_json::to_vec(value).map_err(std::io::Error::other)?)?;
    file.sync_all()?;
    drop(file);
    std::fs::rename(&tmp, path)
}

fn read_json<T: for<'de> Deserialize<'de>>(path: &Path) -> Option<T> {
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

/// Start the probation for a swap from `from` to `to`. Called before [`swap`], so a new version always finds it.
pub fn begin_probation(profile: &Path, from: &str, to: &str) -> Result<(), String> {
    write_json(&probation_path(profile), &Probation { from: from.into(), to: to.into(), launches: 0 }).map_err(|_| "Mini could not write to its data folder, so it did not start the install.".to_string())
}

/// Drop the probation (the swap did not happen).
pub fn end_probation(profile: &Path) {
    let _ = std::fs::remove_file(probation_path(profile));
}

pub fn probation(profile: &Path) -> Option<Probation> {
    read_json(&probation_path(profile))
}

/// The roll back the person has not been told about yet.
pub fn rolled_back(profile: &Path) -> Option<RolledBack> {
    read_json(&rolled_back_path(profile))
}

pub fn forget_rolled_back(profile: &Path) {
    let _ = std::fs::remove_file(rolled_back_path(profile));
}

/// What [`on_start`] found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Start {
    /// No update is on probation (or one was, for a program that is not the one running: cleared).
    Nothing,
    /// This is the new version's first start. It has until its next start to call [`confirm_started`].
    OnProbation,
    /// The new version started before and never confirmed: the old program is back in place. Start it and end this one.
    RolledBack(RolledBack),
    /// The same, but the old program could not be put back. The marker is cleared so this is not tried on every start.
    RollBackFailed(String),
}

/// Call once at each start of the program that owns the profile (not for a second launch that only wakes the first).
/// `current` is the running version.
pub fn on_start(profile: &Path, current: &str, kind: &Kind) -> Start {
    // A swap that died halfway left no app in place: the old one goes back before anything else is looked at.
    restore_missing(kind);
    let Some(mut p) = probation(profile) else { return Start::Nothing };
    if p.to != current {
        // The old version is still (or again) the one running: the swap never landed, or someone put it back by hand.
        end_probation(profile);
        tidy(kind);
        return Start::Nothing;
    }
    if p.launches == 0 {
        settle_after_commit(kind);
        p.launches = 1;
        return match write_json(&probation_path(profile), &p) {
            Ok(()) => Start::OnProbation,
            // A marker that cannot be counted up would roll back a healthy version next time; without it nothing does.
            Err(_) => {
                end_probation(profile);
                Start::Nothing
            }
        };
    }
    end_probation(profile);
    match roll_back(kind) {
        Ok(()) => {
            let note = RolledBack { failed: p.to, kept: p.from };
            let _ = write_json(&rolled_back_path(profile), &note);
            Start::RolledBack(note)
        }
        Err(e) => Start::RollBackFailed(e),
    }
}

/// The running version says it started properly: the probation ends and the update stays. True when one ended.
pub fn confirm_started(profile: &Path, current: &str) -> bool {
    match probation(profile) {
        Some(p) if p.to == current => {
            end_probation(profile);
            forget_rolled_back(profile);
            true
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests;
