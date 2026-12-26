//! The Linux desktop Mini runs on: which one it is, what it calls its own things, the person's folders
//! (`xdg-user-dirs`), and the AppImage Mini may run from, which nothing it starts should inherit.
//!
//! Everything that decides something is a plain function over the environment or a file's text, so it is tested on macOS
//! too. Callers ask on Linux only (`Os::current().is_linux()`).

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

/// The desktops whose words and tools differ enough to matter here. Everything else is `Other`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Desktop {
    /// GNOME Shell, including Ubuntu's.
    Gnome,
    /// KDE Plasma.
    Kde,
    /// Another desktop built on GTK (XFCE, Cinnamon, MATE, Budgie ...).
    Gtk,
    Other,
}

impl Desktop {
    /// From `XDG_CURRENT_DESKTOP`, a list separated by colons (`ubuntu:GNOME`).
    pub fn from_names(names: &str) -> Desktop {
        let list: Vec<String> = names.split(':').map(|n| n.trim().to_ascii_lowercase()).collect();
        let has = |wanted: &[&str]| list.iter().any(|n| wanted.contains(&n.as_str()));
        if has(&["kde"]) {
            Desktop::Kde
        } else if has(&["xfce", "x-cinnamon", "cinnamon", "mate", "budgie", "lxde", "pantheon", "unity"]) {
            // Before GNOME: Budgie and Unity list `GNOME` too, and have settings and a tray of their own.
            Desktop::Gtk
        } else if has(&["gnome", "gnome-classic", "gnome-flashback"]) {
            Desktop::Gnome
        } else {
            Desktop::Other
        }
    }

    pub fn current() -> Desktop {
        Desktop::from_names(&std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default())
    }

    /// Where this desktop keeps its notification settings, as its own menus say it.
    pub fn notification_settings(self) -> &'static str {
        match self {
            Desktop::Gnome => "Settings > Notifications",
            Desktop::Kde => "System Settings > Notifications",
            Desktop::Gtk | Desktop::Other => "your desktop's notification settings",
        }
    }

    /// The program that keeps passwords on this desktop, by the name people see.
    pub fn keyring(self) -> &'static str {
        match self {
            Desktop::Kde => "KWallet",
            Desktop::Gnome | Desktop::Gtk => "GNOME Keyring",
            Desktop::Other => "a keyring such as GNOME Keyring or KWallet",
        }
    }

    /// What to do so that a tray icon shows, after "This desktop does not show tray icons".
    pub fn tray_advice(self) -> &'static str {
        match self {
            Desktop::Gnome => "Install the AppIndicator and KStatusNotifierItem Support extension for GNOME, then turn this on again.",
            Desktop::Kde => "Add the System Tray widget to a panel, then turn this on again.",
            Desktop::Gtk => "Add a status or notification area to your panel, then turn this on again.",
            Desktop::Other => "Start a system tray (many bars have one), then turn this on again.",
        }
    }
}

// ---------------------------------------------------------------- folders

/// `$XDG_CONFIG_HOME`, else `~/.config`. A relative value is ignored, as the specification says.
fn config_home(get: &dyn Fn(&str) -> Option<OsString>) -> Option<PathBuf> {
    absolute(get("XDG_CONFIG_HOME")).or_else(|| absolute(get("HOME")).map(|h| h.join(".config")))
}

fn absolute(v: Option<OsString>) -> Option<PathBuf> {
    v.map(PathBuf::from).filter(|p| p.is_absolute())
}

/// One folder of `user-dirs.dirs` (`XDG_DOWNLOAD_DIR="$HOME/T\303\251l\303\251chargements"` is written as UTF-8 there):
/// `None` when the file does not name it, or names the home folder itself, which is how a removed folder is written.
pub fn parse_user_dir(text: &str, key: &str, home: &Path) -> Option<PathBuf> {
    let raw = text.lines().filter_map(|l| l.trim().strip_prefix(key)?.trim_start().strip_prefix('=')).next_back()?;
    let raw = raw.trim().strip_prefix('"')?.strip_suffix('"')?;
    let mut value = String::with_capacity(raw.len());
    let mut chars = raw.chars();
    while let Some(c) = chars.next() {
        value.push(if c == '\\' { chars.next()? } else { c });
    }
    let path = match value.strip_prefix("$HOME") {
        Some(rest) if rest.is_empty() || rest.starts_with('/') => home.join(rest.trim_start_matches('/')),
        Some(_) => return None,
        None => PathBuf::from(value),
    };
    (path.is_absolute() && path != home).then_some(path)
}

/// The person's Downloads folder on Linux: `XDG_DOWNLOAD_DIR` when it is set, else what `user-dirs.dirs` says (it has the
/// name in the person's language, or wherever they moved it), else `~/Downloads`.
pub fn downloads_dir() -> Option<PathBuf> {
    downloads_dir_from(&|k| std::env::var_os(k))
}

pub fn downloads_dir_from(get: &dyn Fn(&str) -> Option<OsString>) -> Option<PathBuf> {
    if let Some(set) = absolute(get("XDG_DOWNLOAD_DIR")) {
        return Some(set);
    }
    let home = absolute(get("HOME"))?;
    config_home(get)
        .and_then(|c| std::fs::read_to_string(c.join("user-dirs.dirs")).ok())
        .and_then(|t| parse_user_dir(&t, "XDG_DOWNLOAD_DIR", &home))
        .or_else(|| Some(home.join("Downloads")))
}

/// The folders that hold `<sub>` for this person, most important first: `$XDG_DATA_HOME`, the Flatpak exports, then
/// `$XDG_DATA_DIRS` and Snap's. A session that started before Flatpak or Snap was installed lacks their folders in
/// `XDG_DATA_DIRS`, so they are always looked at. No folder twice.
pub fn data_dirs(get: &dyn Fn(&str) -> Option<OsString>, sub: &str) -> Vec<PathBuf> {
    let home = absolute(get("HOME"));
    let mut dirs: Vec<PathBuf> = Vec::new();
    let mut add = |d: PathBuf| {
        let d = d.join(sub);
        if !dirs.contains(&d) {
            dirs.push(d);
        }
    };
    if let Some(own) = absolute(get("XDG_DATA_HOME")).or_else(|| home.as_ref().map(|h| h.join(".local/share"))) {
        add(own.clone());
        add(own.join("flatpak/exports/share"));
    }
    let listed = get("XDG_DATA_DIRS").filter(|v| !v.is_empty()).unwrap_or_else(|| "/usr/local/share:/usr/share".into());
    std::env::split_paths(&listed).filter(|p| p.is_absolute()).for_each(&mut add);
    for d in ["/var/lib/flatpak/exports/share", "/usr/local/share", "/usr/share", "/var/lib/snapd/desktop"] {
        add(PathBuf::from(d));
    }
    dirs
}

/// Is `program` something that can be started: a path to an executable file, or a name found on `PATH`?
pub fn has_program(program: &str) -> bool {
    has_program_in(program, std::env::var_os("PATH"))
}

pub fn has_program_in(program: &str, path: Option<OsString>) -> bool {
    if program.is_empty() {
        return false;
    }
    if program.contains('/') {
        return Path::new(program).is_absolute() && is_executable(Path::new(program));
    }
    path.is_some_and(|p| std::env::split_paths(&p).any(|d| d.is_absolute() && is_executable(&d.join(program))))
}

fn is_executable(p: &Path) -> bool {
    let Ok(m) = std::fs::metadata(p) else { return false };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        m.is_file() && m.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    m.is_file()
}

// ---------------------------------------------------------------- the AppImage

/// Set by the AppImage runtime for the program it starts, and wrong for any program that one starts: `ARGV0` renames
/// every command zsh runs, and the others make a second AppImage take Mini's file for its own.
const APPIMAGE_VARS: [&str; 4] = ["APPIMAGE", "APPDIR", "ARGV0", "OWD"];
/// Search paths that may hold folders of the mounted image.
const SEARCH_VARS: [&str; 5] = ["PATH", "LD_LIBRARY_PATH", "XDG_DATA_DIRS", "GSETTINGS_SCHEMA_DIR", "GIO_EXTRA_MODULES"];

/// What Mini takes out of its own environment when it runs from an AppImage, so that no program it starts (a terminal, an
/// agent, the browser that opens a link) inherits it: each variable with its new value, `None` to unset it.
fn appimage_env_changes(get: &dyn Fn(&str) -> Option<OsString>) -> Vec<(&'static str, Option<OsString>)> {
    let Some(mounted) = absolute(get("APPDIR")) else { return Vec::new() };
    let mut out: Vec<(&'static str, Option<OsString>)> = APPIMAGE_VARS.iter().filter(|k| get(k).is_some()).map(|k| (*k, None)).collect();
    for k in SEARCH_VARS {
        let Some(v) = get(k) else { continue };
        let all: Vec<PathBuf> = std::env::split_paths(&v).collect();
        let kept: Vec<PathBuf> = all.iter().filter(|p| !p.starts_with(&mounted)).cloned().collect();
        if kept.len() != all.len() {
            out.push((k, std::env::join_paths(&kept).ok().filter(|v| !v.is_empty())));
        }
    }
    out
}

/// The AppImage this process was started from: the file the person ran, and where it is mounted for this run.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppImage {
    pub file: PathBuf,
    pub mounted: PathBuf,
}

/// The variables alone prove nothing: a Mini started from a terminal inside another AppImage inherits that program's.
/// Only a program that runs from the mounted image is the AppImage.
fn appimage_of(exe: &Path, get: &dyn Fn(&str) -> Option<OsString>) -> Option<AppImage> {
    let (file, mounted) = (absolute(get("APPIMAGE"))?, absolute(get("APPDIR"))?);
    let mounted = std::fs::canonicalize(&mounted).unwrap_or(mounted);
    exe.starts_with(&mounted).then_some(AppImage { file, mounted })
}

static APPIMAGE: OnceLock<Option<AppImage>> = OnceLock::new();

/// Linux: remember which AppImage this is and take it out of the environment. Call first thing in `main`, before any
/// other thread reads the environment.
pub fn leave_appimage() {
    if !cfg!(target_os = "linux") {
        return;
    }
    appimage();
    for (k, v) in appimage_env_changes(&|k| std::env::var_os(k)) {
        match v {
            Some(v) => std::env::set_var(k, v),
            None => std::env::remove_var(k),
        }
    }
}

/// The AppImage this Mini runs from, if it does.
pub fn appimage() -> Option<&'static AppImage> {
    APPIMAGE.get_or_init(|| appimage_of(&std::env::current_exe().ok()?, &|k| std::env::var_os(k))).as_ref()
}

/// Mini's own program, to be started again later (at the next login, from a launcher). For an AppImage that is the file the
/// person has: the program inside it is under a mount that is gone when Mini ends.
pub fn lasting_exe() -> std::io::Result<PathBuf> {
    match appimage() {
        Some(a) => Ok(a.file.clone()),
        None => std::env::current_exe(),
    }
}

// ---------------------------------------------------------------- coming to the front

/// How long a token is worth trying: the desktop forgets it soon after the click it was made for.
const ACTIVATION_KEEPS: Duration = Duration::from_secs(15);
static ACTIVATION: Mutex<Option<(String, Instant)>> = Mutex::new(None);

/// The variables a launcher passes its token in (Wayland's, then X11's).
pub const ACTIVATION_VARS: [&str; 2] = ["XDG_ACTIVATION_TOKEN", "DESKTOP_STARTUP_ID"];

/// Is `token` one a desktop could have made: short, printable, no spaces?
pub fn activation_ok(token: &str) -> bool {
    !token.is_empty() && token.len() <= 512 && token.bytes().all(|b| b.is_ascii_graphic())
}

/// The person clicked something that stands for Mini (its launcher, a link, a notification), and the desktop gave this
/// token for it. Without one, Wayland does not let a window come to the front and says "Mini is ready" instead.
pub fn offer_activation(token: &str) {
    if activation_ok(token) {
        *ACTIVATION.lock().unwrap_or_else(|e| e.into_inner()) = Some((token.to_string(), Instant::now()));
    }
}

/// The token for the window that comes to the front now. It works once.
pub fn take_activation() -> Option<String> {
    let taken = ACTIVATION.lock().unwrap_or_else(|e| e.into_inner()).take();
    taken.filter(|(_, at)| at.elapsed() < ACTIVATION_KEEPS).map(|(t, _)| t)
}

// ---------------------------------------------------------------- the file manager

/// The `file://` address of a path, with every byte that is not plain escaped.
pub fn file_uri(path: &Path) -> String {
    let mut out = String::from("file://");
    for b in path.to_string_lossy().bytes() {
        if b.is_ascii_alphanumeric() || b"/-_.~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// Open `folder` in the file manager. Without `xdg-open` (a small desktop), `gio` does it.
pub fn open_folder(folder: &Path) -> std::io::Result<()> {
    let start = |program: &str, args: &[&std::ffi::OsStr]| {
        let mut c = Command::new(program);
        c.args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        c.spawn()
    };
    let mut child = start("xdg-open", &[folder.as_os_str()]).or_else(|first| start("gio", &["open".as_ref(), folder.as_os_str()]).map_err(|_| first))?;
    // Reap the child so it does not stay as a zombie.
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

// The paths below are Unix paths.
#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn env(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<OsString> {
        let map: HashMap<String, OsString> = pairs.iter().map(|(k, v)| (k.to_string(), OsString::from(v))).collect();
        move |k| map.get(k).cloned()
    }

    #[test]
    fn the_desktop_is_read_from_its_list_of_names() {
        assert_eq!(Desktop::from_names("ubuntu:GNOME"), Desktop::Gnome);
        assert_eq!(Desktop::from_names("KDE"), Desktop::Kde);
        assert_eq!(Desktop::from_names("Budgie:GNOME"), Desktop::Gtk, "its settings and tray are its own");
        assert_eq!(Desktop::from_names("X-Cinnamon"), Desktop::Gtk);
        assert_eq!(Desktop::from_names("sway"), Desktop::Other);
        assert_eq!(Desktop::from_names(""), Desktop::Other);
        assert_eq!(Desktop::Gnome.notification_settings(), "Settings > Notifications");
        assert_eq!(Desktop::Kde.notification_settings(), "System Settings > Notifications");
        assert!(Desktop::Gnome.tray_advice().contains("AppIndicator") && !Desktop::Kde.tray_advice().contains("AppIndicator"));
    }

    #[test]
    fn a_download_folder_in_another_language_is_used() {
        let home = Path::new("/home/ava");
        let text = "# written by xdg-user-dirs-update\nXDG_DESKTOP_DIR=\"$HOME/Bureau\"\nXDG_DOWNLOAD_DIR=\"$HOME/Téléchargements\"\n";
        assert_eq!(parse_user_dir(text, "XDG_DOWNLOAD_DIR", home), Some(PathBuf::from("/home/ava/Téléchargements")));
        assert_eq!(parse_user_dir("XDG_DOWNLOAD_DIR=\"/data/My \\\"Stuff\\\"\"", "XDG_DOWNLOAD_DIR", home), Some(PathBuf::from("/data/My \"Stuff\"")));
        assert_eq!(parse_user_dir("XDG_DOWNLOAD_DIR=\"$HOME/\"", "XDG_DOWNLOAD_DIR", home), None, "a removed folder is written as home");
        assert_eq!(parse_user_dir("XDG_DOWNLOAD_DIR=\"$HOMEX/a\"", "XDG_DOWNLOAD_DIR", home), None);
        assert_eq!(parse_user_dir("XDG_DOWNLOAD_DIR=\"relative\"", "XDG_DOWNLOAD_DIR", home), None);
        assert_eq!(parse_user_dir("#XDG_DOWNLOAD_DIR=\"$HOME/x\"", "XDG_DOWNLOAD_DIR", home), None);
    }

    #[test]
    fn the_downloads_folder_comes_from_the_environment_then_the_file_then_home() {
        let dir = tempfile::tempdir().unwrap();
        let (home, config) = (dir.path().join("home"), dir.path().join("config"));
        std::fs::create_dir_all(&config).unwrap();
        let (h, c) = (home.to_str().unwrap(), config.to_str().unwrap());
        assert_eq!(downloads_dir_from(&env(&[("HOME", h), ("XDG_CONFIG_HOME", c)])), Some(home.join("Downloads")));
        std::fs::write(config.join("user-dirs.dirs"), "XDG_DOWNLOAD_DIR=\"$HOME/Загрузки\"\n").unwrap();
        assert_eq!(downloads_dir_from(&env(&[("HOME", h), ("XDG_CONFIG_HOME", c)])), Some(home.join("Загрузки")));
        assert_eq!(downloads_dir_from(&env(&[("HOME", h), ("XDG_CONFIG_HOME", c), ("XDG_DOWNLOAD_DIR", "/data/dl")])), Some(PathBuf::from("/data/dl")));
        assert_eq!(downloads_dir_from(&env(&[])), None);
    }

    #[test]
    fn flatpak_and_snap_apps_are_looked_for_even_when_the_session_does_not_list_them() {
        let dirs = data_dirs(&env(&[("HOME", "/h"), ("XDG_DATA_DIRS", "/opt/share:relative:/usr/share")]), "applications");
        let want: Vec<PathBuf> = [
            "/h/.local/share/applications",
            "/h/.local/share/flatpak/exports/share/applications",
            "/opt/share/applications",
            "/usr/share/applications",
            "/var/lib/flatpak/exports/share/applications",
            "/usr/local/share/applications",
            "/var/lib/snapd/desktop/applications",
        ]
        .iter()
        .map(PathBuf::from)
        .collect();
        assert_eq!(dirs, want);
        let own = data_dirs(&env(&[("HOME", "/h"), ("XDG_DATA_HOME", "/data")]), "applications");
        assert_eq!(own[0], PathBuf::from("/data/applications"));
        assert!(own.contains(&PathBuf::from("/usr/share/applications")), "the default list");
    }

    #[cfg(unix)]
    #[test]
    fn a_program_must_be_there_and_executable() {
        use std::os::unix::fs::PermissionsExt as _;
        let dir = tempfile::tempdir().unwrap();
        let (tool, note) = (dir.path().join("tool"), dir.path().join("note"));
        for f in [&tool, &note] {
            std::fs::write(f, "").unwrap();
        }
        std::fs::set_permissions(&tool, std::fs::Permissions::from_mode(0o755)).unwrap();
        std::fs::set_permissions(&note, std::fs::Permissions::from_mode(0o644)).unwrap();
        let path = || Some(dir.path().as_os_str().to_owned());
        assert!(has_program_in("tool", path()) && has_program_in(tool.to_str().unwrap(), None));
        assert!(!has_program_in("note", path()) && !has_program_in("other", path()) && !has_program_in("", path()));
    }

    #[test]
    fn a_program_started_from_the_appimage_does_not_inherit_it() {
        let from_image = env(&[
            ("APPDIR", "/tmp/.mount_MiniAb"),
            ("APPIMAGE", "/home/ava/Mini.AppImage"),
            ("ARGV0", "./Mini.AppImage"),
            ("PATH", "/tmp/.mount_MiniAb/usr/bin:/usr/bin"),
            ("LD_LIBRARY_PATH", "/tmp/.mount_MiniAb/usr/lib"),
            ("XDG_DATA_DIRS", "/usr/share"),
        ]);
        let changes: HashMap<_, _> = appimage_env_changes(&from_image).into_iter().collect();
        assert_eq!(changes.get("ARGV0"), Some(&None));
        assert_eq!(changes.get("APPIMAGE"), Some(&None));
        assert_eq!(changes.get("PATH"), Some(&Some(OsString::from("/usr/bin"))));
        assert_eq!(changes.get("LD_LIBRARY_PATH"), Some(&None), "nothing is left of it");
        assert!(!changes.contains_key("XDG_DATA_DIRS") && !changes.contains_key("OWD"), "what holds nothing of the image stays");
        assert!(appimage_env_changes(&env(&[("PATH", "/usr/bin")])).is_empty());

        let image = appimage_of(Path::new("/tmp/.mount_MiniAb/usr/bin/mini"), &from_image).unwrap();
        assert_eq!(image.file, PathBuf::from("/home/ava/Mini.AppImage"), "what starts Mini at the next login");
        assert_eq!(appimage_of(Path::new("/usr/bin/mini"), &from_image), None, "started from another AppImage's terminal");
        assert_eq!(appimage_of(Path::new("/usr/bin/mini"), &env(&[])), None);
    }

    #[test]
    fn a_token_brings_one_window_to_the_front_once() {
        offer_activation("bad token");
        offer_activation(&"x".repeat(513));
        assert_eq!(take_activation(), None);
        offer_activation("gnome-shell_TIME123");
        assert_eq!(take_activation().as_deref(), Some("gnome-shell_TIME123"));
        assert_eq!(take_activation(), None);
    }

    #[test]
    fn a_file_address_escapes_everything_but_plain_characters() {
        assert_eq!(file_uri(Path::new("/home/a b/50%é#.txt")), "file:///home/a%20b/50%25%C3%A9%23.txt");
    }
}
