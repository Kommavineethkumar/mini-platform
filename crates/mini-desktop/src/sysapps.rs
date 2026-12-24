//! Discovery and safe launching of installed OS applications for the Global Palette.

use mini_contract::{MiniError, MiniResult};
use serde::Serialize;
#[cfg(not(target_os = "linux"))]
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemApp {
    pub name: String,
    pub path: String,
    pub category: String,
    /// Linux: what the app says it is, in the person's language ("Spreadsheet"). The search shows it in place of the path.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub about: Option<String>,
    /// Linux: the app's own words to find it by.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub keywords: Vec<String>,
}

fn app_dirs() -> Vec<(PathBuf, &'static str)> {
    let mut dirs = Vec::new();
    #[cfg(target_os = "macos")]
    {
        dirs.push((PathBuf::from("/Applications"), "Applications"));
        dirs.push((PathBuf::from("/System/Applications"), "System"));
        dirs.push((PathBuf::from("/System/Applications/Utilities"), "Utilities"));
        if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
            dirs.push((home.join("Applications"), "User Applications"));
        }
    }
    // The person's own first: an entry there replaces the system's with the same id.
    #[cfg(target_os = "linux")]
    dirs.extend(mini_host::linux_desktop::data_dirs(&|k| std::env::var_os(k), "applications").into_iter().map(|d| (d, "Applications")));
    #[cfg(windows)]
    {
        let start_menu = |var: &str| std::env::var_os(var).map(|b| PathBuf::from(b).join(r"Microsoft\Windows\Start Menu\Programs"));
        if let Some(dir) = start_menu("ProgramData") {
            dirs.push((dir, "Applications"));
        }
        if let Some(dir) = start_menu("APPDATA") {
            dirs.push((dir, "User Applications"));
        }
    }
    dirs
}

/// Files directly inside `dir`, and one folder down: the Start menu on Windows groups shortcuts in folders, and on a Mac a
/// browser keeps the websites a person installed in one (`Chrome Apps.localized`), as some makers do their apps.
#[cfg(not(target_os = "linux"))]
fn candidate_paths(dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut paths = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if groups_apps(&path) {
            if let Ok(inner) = std::fs::read_dir(&path) {
                paths.extend(inner.flatten().map(|e| e.path()));
            }
            continue;
        }
        paths.push(path);
    }
    paths
}

/// A folder to look in, and not an app itself (on a Mac an app is a folder too).
#[cfg(not(target_os = "linux"))]
fn groups_apps(path: &Path) -> bool {
    let app = path.extension().is_some_and(|e| e.eq_ignore_ascii_case("app"));
    let hidden = path.file_name().is_some_and(|n| n.to_string_lossy().starts_with('.'));
    !app && !hidden && path.is_dir()
}

/// Scan standard OS application directories (non-recursive per directory) for installed apps.
pub fn scan_installed_apps() -> Vec<SystemApp> {
    #[cfg(target_os = "linux")]
    return desktop_entry::scan(&app_dirs(), &desktop_entry::Session::current());
    #[cfg(not(target_os = "linux"))]
    scan_dirs(&app_dirs())
}

/// The icon the entry at `path` names: a name in the person's icon theme, or a file.
#[cfg(target_os = "linux")]
pub fn icon_name(path: &Path) -> Option<String> {
    desktop_entry::icon_of(path)
}

/// The name to call the app at `path` in a message: the one the search showed.
pub fn display_name(path: &str) -> String {
    let path = Path::new(path);
    #[cfg(target_os = "linux")]
    if let Some(name) = desktop_entry::name_of(path) {
        return name;
    }
    app_name(path).unwrap_or_default().to_string()
}

#[cfg(not(target_os = "linux"))]
pub fn scan_dirs(dirs: &[(PathBuf, &str)]) -> Vec<SystemApp> {
    let mut by_name: BTreeMap<String, SystemApp> = BTreeMap::new();
    for (dir, category) in dirs {
        for path in candidate_paths(dir) {
            #[cfg(target_os = "macos")]
            let matched = path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("app"));
            #[cfg(windows)]
            let matched = path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("lnk"));
            #[cfg(not(any(target_os = "macos", windows)))]
            let matched = false;
            if !matched {
                continue;
            }
            let Some(stem) = app_name(&path) else {
                continue;
            };
            let key = stem.to_ascii_lowercase();
            by_name.entry(key).or_insert_with(|| SystemApp {
                name: stem.to_string(),
                path: path.to_string_lossy().to_string(),
                category: (*category).to_string(),
                about: None,
                keywords: Vec::new(),
            });
        }
    }
    by_name.into_values().collect()
}

/// The name a person knows an app by: its file name without the extension (`Calculator` for `Calculator.app`).
pub fn app_name(path: &Path) -> Option<&str> {
    path.file_stem().and_then(|s| s.to_str()).map(str::trim).filter(|s| !s.is_empty())
}

/// Validate a system app path before launching: must be an existing absolute `.app` (macOS), `.desktop` (Linux)
/// or `.lnk` (Windows) under one of the allowed application roots with no parent traversal or control characters.
pub fn validate_app_path(raw: &str) -> MiniResult<PathBuf> {
    #[allow(unused_mut)]
    let mut roots: Vec<PathBuf> = app_dirs().into_iter().map(|(d, _)| d).collect();
    // Safari in /Applications is a link to where macOS keeps it since macOS 13.
    #[cfg(target_os = "macos")]
    roots.push(PathBuf::from("/System/Cryptexes/App/System/Applications"));
    validate_app_path_in(raw, &roots)
}

pub fn validate_app_path_in(raw: &str, roots: &[PathBuf]) -> MiniResult<PathBuf> {
    if raw.is_empty() || raw.len() > 1024 || raw.chars().any(|c| c.is_control()) {
        return Err(MiniError::invalid("Invalid application path."));
    }
    let path = Path::new(raw);
    if !path.is_absolute() || path.components().any(|c| matches!(c, std::path::Component::ParentDir)) {
        return Err(MiniError::invalid("Invalid application path."));
    }
    let canon = std::fs::canonicalize(path).map_err(|_| MiniError::not_found("Application not found."))?;
    // Flatpak's and Nix's entries are links to files kept elsewhere, so the folder the entry is in must be an allowed one
    // (whoever can put a link there can put a file there), and the entry keeps the name its desktop id comes from.
    #[cfg(target_os = "linux")]
    let canon = match (canon.is_file(), canon.extension(), path.parent().and_then(|d| d.canonicalize().ok()), path.file_name()) {
        (true, Some(kind), Some(dir), Some(name)) if kind.eq_ignore_ascii_case("desktop") => dir.join(name),
        _ => return Err(MiniError::invalid("Not an application.")),
    };
    let in_root = roots.iter().any(|r| std::fs::canonicalize(r).is_ok_and(|cr| canon.starts_with(&cr)));
    if !in_root {
        return Err(MiniError::forbidden("That path is outside the standard application folders."));
    }
    #[cfg(target_os = "macos")]
    let valid_ext = canon.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("app"));
    #[cfg(target_os = "linux")]
    let valid_ext = canon.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("desktop"));
    #[cfg(windows)]
    let valid_ext = canon.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("lnk"));
    #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
    let valid_ext = false;
    if !valid_ext {
        return Err(MiniError::invalid("Not an application bundle."));
    }
    Ok(canon)
}

/// Launch a validated OS application without invoking a shell. An error means nothing was started. The launcher
/// (`open -a`, `gtk-launch`) can still fail after it starts, so `on_failed` is called, from another thread, when it
/// exits with an error and no other launcher manages either.
pub fn launch_app(raw: &str, on_failed: impl FnOnce() + Send + 'static) -> MiniResult<()> {
    let path = validate_app_path(raw)?;
    #[cfg(target_os = "macos")]
    {
        run_launchers(vec![("open", vec!["-a".to_string(), path.to_string_lossy().to_string()])], on_failed)
    }
    #[cfg(target_os = "linux")]
    {
        run_launchers(linux_launchers(&path), on_failed)
    }
    #[cfg(windows)]
    {
        // `open_path` answers once Windows has taken the shortcut, so there is no later exit to watch.
        drop(on_failed);
        crate::win::open_path(&path).map_err(|e| MiniError::internal(format!("Could not launch app: {e}")))
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
    {
        let _ = (path, on_failed);
        Err(MiniError::internal("OS app launching is not implemented on this platform."))
    }
}

/// Start the first launcher that spawns, then wait for it off the main thread. One that exits with an error hands over
/// to the next (a Linux desktop id that `gtk-launch` does not know may still open with `gio`); `on_failed` runs once
/// none is left.
#[cfg(any(target_os = "macos", target_os = "linux"))]
fn run_launchers(launchers: Vec<(&'static str, Vec<String>)>, on_failed: impl FnOnce() + Send + 'static) -> MiniResult<()> {
    let mut rest = launchers.into_iter();
    let mut child = spawn_next(&mut rest).map_err(|e| {
        MiniError::internal(format!(
            "Could not launch app: {}",
            e.map_or_else(|| "no launcher found".to_string(), |e| e.to_string())
        ))
    })?;
    std::thread::spawn(move || loop {
        if child.wait().is_ok_and(|status| status.success()) {
            return;
        }
        match spawn_next(&mut rest) {
            Ok(next) => child = next,
            Err(_) => return on_failed(),
        }
    });
    Ok(())
}

/// Spawn the next launcher that exists, quietly; `Err` holds the last spawn error, if any launcher was tried.
#[cfg(any(target_os = "macos", target_os = "linux"))]
fn spawn_next(
    launchers: &mut impl Iterator<Item = (&'static str, Vec<String>)>,
) -> Result<std::process::Child, Option<std::io::Error>> {
    let mut last_error = None;
    for (program, args) in launchers {
        let mut command = std::process::Command::new(program);
        // Mini's own choice of display server (linux_display.rs) is not the app's.
        #[cfg(target_os = "linux")]
        command.env_remove("GDK_BACKEND");
        match command
            .args(args)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
        {
            Ok(child) => return Ok(child),
            Err(e) => last_error = Some(e),
        }
    }
    Err(last_error)
}

/// Launchers to try in order on Linux, each with its arguments: `gtk-launch` wants the desktop id, the others want
/// the file path. Minimal desktops often lack `gtk-launch`, so `gio` and `xdg-open` follow it.
#[cfg(target_os = "linux")]
fn linux_launchers(path: &Path) -> Vec<(&'static str, Vec<String>)> {
    let stem = desktop_entry::id_in(path, app_dirs().iter().map(|(d, _)| d.as_path())).unwrap_or_default();
    let file = path.to_string_lossy().to_string();
    vec![("gtk-launch", vec![stem]), ("gio", vec!["launch".to_string(), file.clone()]), ("xdg-open", vec![file])]
}

/// Reading `.desktop` files (freedesktop Desktop Entry Specification): what an app is called and whether it belongs in a list.
#[cfg(target_os = "linux")]
mod desktop_entry {
    use super::SystemApp;
    use mini_host::linux_desktop::has_program;
    use std::collections::{BTreeMap, HashSet};
    use std::path::{Path, PathBuf};

    /// A larger file is not an app's entry.
    const MAX_BYTES: u64 = 512 * 1024;
    /// Entries that are Mini itself.
    const OWN: [&str; 2] = ["mini", "dev.mini.Mini"];

    /// What decides an entry's name and whether it shows.
    pub struct Session {
        /// `Name[..]` keys to try, best first (`de_AT`, `de`).
        pub locales: Vec<String>,
        /// `XDG_CURRENT_DESKTOP`, split.
        pub desktops: Vec<String>,
    }

    impl Session {
        pub fn current() -> Session {
            let get = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
            let locale = get("LC_ALL").or_else(|| get("LC_MESSAGES")).or_else(|| get("LANG")).unwrap_or_default();
            Session { locales: locales(&locale), desktops: get("XDG_CURRENT_DESKTOP").unwrap_or_default().split(':').map(String::from).collect() }
        }
    }

    /// `sr_RS.UTF-8@latin` -> `sr_RS@latin`, `sr_RS`, `sr@latin`, `sr`, as the specification orders them.
    pub fn locales(value: &str) -> Vec<String> {
        let (rest, modifier) = value.split_once('@').map_or((value, None), |(r, m)| (r, Some(m)));
        let rest = rest.split('.').next().unwrap_or_default();
        if matches!(rest, "" | "C" | "POSIX") {
            return Vec::new();
        }
        let lang = rest.split('_').next().unwrap_or_default();
        let mut out = Vec::new();
        for base in [rest, lang] {
            for l in [modifier.map(|m| format!("{base}@{m}")), Some(base.to_string())].into_iter().flatten() {
                if !out.contains(&l) {
                    out.push(l);
                }
            }
        }
        out
    }

    /// The keys of the `[Desktop Entry]` group.
    fn keys(text: &str) -> BTreeMap<&str, &str> {
        text.lines()
            .map(str::trim)
            .skip_while(|l| *l != "[Desktop Entry]")
            .skip(1)
            .take_while(|l| !l.starts_with('['))
            .filter(|l| !l.starts_with('#'))
            .filter_map(|l| l.split_once('=').map(|(k, v)| (k.trim_end(), v.trim_start())))
            .collect()
    }

    fn unescape(v: &str) -> String {
        let mut out = String::with_capacity(v.len());
        let mut chars = v.chars();
        while let Some(c) = chars.next() {
            match (c, c == '\\') {
                (_, false) => out.push(c),
                _ => match chars.next() {
                    Some('s' | 'n' | 't' | 'r') => out.push(' '),
                    Some(c) => out.push(c),
                    None => {}
                },
            }
        }
        out.trim().to_string()
    }

    /// The value of `key` in the person's language, as one line of plain text.
    fn local(keys: &BTreeMap<&str, &str>, key: &str, locales: &[String]) -> Option<String> {
        let found = locales.iter().find_map(|l| keys.get(format!("{key}[{l}]").as_str())).or_else(|| keys.get(key))?;
        let clean: String = unescape(found).chars().filter(|c| !c.is_control()).take(120).collect();
        (!clean.is_empty()).then_some(clean)
    }

    /// What a list of apps shows of an entry.
    #[derive(Debug, PartialEq, Eq)]
    pub struct Listed {
        pub name: String,
        pub about: Option<String>,
        pub keywords: Vec<String>,
    }

    /// The entry as a list of apps shows it, or `None` when it is not for one here.
    pub fn listed(text: &str, session: &Session) -> Option<Listed> {
        let keys = keys(text);
        let on = |k: &str| keys.get(k).is_some_and(|v| *v == "true");
        let names = |k: &str| keys.get(k).map(|v| v.split(';').any(|d| !d.is_empty() && session.desktops.iter().any(|c| c == d)));
        let runs = keys.get("Exec").is_some_and(|e| !e.is_empty()) || on("DBusActivatable");
        if keys.get("Type") != Some(&"Application") || on("NoDisplay") || on("Hidden") || !runs {
            return None;
        }
        if names("OnlyShowIn") == Some(false) || names("NotShowIn") == Some(true) {
            return None;
        }
        if keys.get("TryExec").is_some_and(|t| !t.is_empty() && !has_program(&unescape(t))) {
            return None;
        }
        let get = |k: &str| local(&keys, k, &session.locales);
        let name = get("Name")?;
        let generic = get("GenericName").filter(|g| *g != name);
        let mut keywords: Vec<String> = get("Keywords").unwrap_or_default().split(';').map(str::trim).filter(|k| !k.is_empty()).map(String::from).collect();
        keywords.extend(generic.clone());
        Some(Listed { name, about: generic.or_else(|| get("Comment")), keywords })
    }

    fn read(path: &Path) -> Option<String> {
        let m = std::fs::metadata(path).ok()?;
        (m.is_file() && m.len() <= MAX_BYTES).then(|| std::fs::read(path).ok())?.map(|b| String::from_utf8_lossy(&b).into_owned())
    }

    /// The localized name in the entry at `path`.
    pub fn name_of(path: &Path) -> Option<String> {
        local(&keys(&read(path)?), "Name", &Session::current().locales)
    }

    /// The icon the entry at `path` names.
    pub fn icon_of(path: &Path) -> Option<String> {
        let icon = keys(&read(path)?).get("Icon").map(|v| unescape(v))?;
        (!icon.is_empty() && icon.len() <= 1024 && !icon.chars().any(|c| c.is_control())).then_some(icon)
    }

    /// The entry's desktop id: its path below the first of `roots` that holds it, with `-` between folders.
    pub fn id_in<'a>(path: &Path, mut roots: impl Iterator<Item = &'a Path>) -> Option<String> {
        let below = roots.find_map(|r| path.strip_prefix(r).ok().or_else(|| path.strip_prefix(r.canonicalize().ok()?).ok()));
        let below = below.or_else(|| path.file_name().map(Path::new))?.with_extension("");
        let parts: Vec<&str> = below.iter().filter_map(|p| p.to_str()).collect();
        (!parts.is_empty()).then(|| parts.join("-"))
    }

    /// The entries in `dir` and in the folders right inside it (some packages group theirs).
    fn entries(dir: &Path) -> Vec<PathBuf> {
        let list = |d: &Path| std::fs::read_dir(d).map(|e| e.flatten().map(|e| e.path()).collect::<Vec<_>>()).unwrap_or_default();
        let is_entry = |p: &PathBuf| p.extension().is_some_and(|e| e == "desktop");
        let (mut found, rest): (Vec<_>, Vec<_>) = list(dir).into_iter().partition(is_entry);
        found.extend(rest.iter().filter(|p| p.is_dir()).flat_map(|p| list(p)).filter(is_entry));
        found.sort();
        found
    }

    /// The apps of `dirs`, most important folder first: the first entry with an id decides about it, also when it hides it.
    pub fn scan(dirs: &[(PathBuf, &str)], session: &Session) -> Vec<SystemApp> {
        let mut seen: HashSet<String> = OWN.iter().map(|s| s.to_string()).collect();
        let mut apps: BTreeMap<(String, String), SystemApp> = BTreeMap::new();
        for (dir, category) in dirs {
            for path in entries(dir) {
                let Some(id) = id_in(&path, std::iter::once(dir.as_path())) else { continue };
                if !seen.insert(id.clone()) {
                    continue;
                }
                let Some(Listed { name, about, keywords }) = read(&path).and_then(|t| listed(&t, session)) else { continue };
                apps.insert((name.to_lowercase(), id), SystemApp { name, path: path.to_string_lossy().to_string(), category: (*category).to_string(), about, keywords });
            }
        }
        apps.into_values().collect()
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        fn session(lang: &str, desktop: &str) -> Session {
            Session { locales: locales(lang), desktops: vec![desktop.into()] }
        }

        fn listed_name(text: &str, session: &Session) -> Option<String> {
            listed(text, session).map(|l| l.name)
        }

        fn entry(extra: &str) -> String {
            format!("[Desktop Entry]\nType=Application\nName=Files\nName[de]=Dateien\nExec=nautilus %U\n{extra}\n[Desktop Action new]\nName=New window\nNoDisplay=true\n")
        }

        #[test]
        fn an_app_has_the_name_its_entry_gives_in_the_persons_language() {
            assert_eq!(listed_name(&entry(""), &session("en_US.UTF-8", "GNOME")).as_deref(), Some("Files"));
            assert_eq!(listed_name(&entry(""), &session("de_AT.UTF-8", "GNOME")).as_deref(), Some("Dateien"));
            assert_eq!(listed_name(&entry(""), &session("C.UTF-8", "GNOME")).as_deref(), Some("Files"));
            assert_eq!(locales("sr_RS.UTF-8@latin"), ["sr_RS@latin", "sr_RS", "sr@latin", "sr"]);
        }

        #[test]
        fn an_app_is_found_by_what_it_is_too() {
            let text = "[Desktop Entry]\nType=Application\nName=Calc\nGenericName=Spreadsheet\nGenericName[de]=Tabellendokument\nComment=Do sums\nKeywords=Accounting;Stats;\nExec=x\n";
            let en = listed(text, &session("en_GB", "GNOME")).unwrap();
            assert_eq!((en.about.as_deref(), en.keywords), (Some("Spreadsheet"), vec!["Accounting".into(), "Stats".into(), "Spreadsheet".into()]));
            assert_eq!(listed(text, &session("de_DE", "GNOME")).unwrap().about.as_deref(), Some("Tabellendokument"));
            assert_eq!(listed(&entry("Comment=Browse files"), &session("", "GNOME")).unwrap().about.as_deref(), Some("Browse files"));
        }

        #[test]
        fn entries_that_are_not_for_this_list_are_left_out() {
            let gnome = session("", "GNOME");
            for hidden in ["NoDisplay=true", "Hidden=true", "OnlyShowIn=KDE;", "NotShowIn=XFCE;GNOME;", "TryExec=/no/such/program"] {
                assert_eq!(listed_name(&entry(hidden), &gnome), None, "{hidden}");
            }
            for shown in ["NoDisplay=false", "OnlyShowIn=GNOME;Unity;", "NotShowIn=KDE;", "TryExec=/bin/sh"] {
                assert!(listed_name(&entry(shown), &gnome).is_some(), "{shown}");
            }
            assert_eq!(listed_name("[Desktop Entry]\nType=Link\nName=Site\nURL=https://a.example\n", &gnome), None);
            assert_eq!(listed_name("[Desktop Entry]\nType=Application\nName=No command\n", &gnome), None);
            assert_eq!(listed_name("", &gnome), None);
        }

        #[test]
        fn a_persons_own_entry_replaces_the_systems_and_mini_is_not_listed() {
            let dir = tempfile::tempdir().unwrap();
            let (own, system) = (dir.path().join("own"), dir.path().join("system"));
            std::fs::create_dir_all(system.join("kde")).unwrap();
            std::fs::create_dir_all(&own).unwrap();
            let app = |name: &str| format!("[Desktop Entry]\nType=Application\nName={name}\nExec=x\n");
            std::fs::write(system.join("a.desktop"), app("Archive")).unwrap();
            std::fs::write(system.join("b.desktop"), app("Books")).unwrap();
            std::fs::write(system.join("kde/c.desktop"), app("Calligra")).unwrap();
            std::fs::write(system.join("mini.desktop"), app("Mini")).unwrap();
            std::fs::write(system.join("notes.txt"), app("Notes")).unwrap();
            std::fs::write(own.join("a.desktop"), app("My archive")).unwrap();
            std::fs::write(own.join("b.desktop"), "[Desktop Entry]\nHidden=true\n").unwrap();
            let dirs = [(own, "Applications"), (system.clone(), "Applications")];
            let names: Vec<String> = scan(&dirs, &session("", "GNOME")).into_iter().map(|a| a.name).collect();
            assert_eq!(names, ["Calligra", "My archive"]);
            assert_eq!(id_in(&system.join("kde/c.desktop"), std::iter::once(system.as_path())).as_deref(), Some("kde-c"));
        }

        #[test]
        fn a_flatpak_entry_which_is_a_link_can_be_started_and_a_link_to_something_else_cannot() {
            let dir = tempfile::tempdir().unwrap();
            let (exports, kept) = (dir.path().join("exports"), dir.path().join("app/export"));
            std::fs::create_dir_all(&exports).unwrap();
            std::fs::create_dir_all(&kept).unwrap();
            std::fs::write(kept.join("org.a.App.desktop"), "x").unwrap();
            std::fs::write(kept.join("run.sh"), "x").unwrap();
            let link = |name: &str, to: &str| std::os::unix::fs::symlink(kept.join(to), exports.join(name)).unwrap();
            link("org.a.App.desktop", "org.a.App.desktop");
            link("evil.desktop", "run.sh");
            let roots = [exports.clone()];
            let check = |p: &Path| crate::sysapps::validate_app_path_in(&p.to_string_lossy(), &roots);
            assert_eq!(check(&exports.join("org.a.App.desktop")).unwrap().file_name().unwrap(), "org.a.App.desktop");
            assert!(check(&exports.join("evil.desktop")).is_err());
            assert!(check(&kept.join("org.a.App.desktop")).is_err(), "only through the folder that is allowed");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scans_and_validates_applications() {
        let dir = tempfile::tempdir().unwrap();
        let apps_dir = dir.path().join("Applications");
        std::fs::create_dir_all(&apps_dir).unwrap();
        #[cfg(target_os = "macos")]
        let app_path = apps_dir.join("Calculator.app");
        #[cfg(target_os = "linux")]
        let app_path = apps_dir.join("calculator.desktop");
        #[cfg(windows)]
        let app_path = apps_dir.join("Calculator.lnk");
        #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
        let app_path = apps_dir.join("Calculator.app");

        #[cfg(target_os = "macos")]
        std::fs::create_dir_all(&app_path).unwrap();
        #[cfg(not(target_os = "macos"))]
        std::fs::write(&app_path, b"[Desktop Entry]\nType=Application\nName=Calculator\nExec=calc\n").unwrap();

        #[cfg(not(target_os = "linux"))]
        let scanned = scan_dirs(&[(apps_dir.clone(), "Applications")]);
        #[cfg(target_os = "linux")]
        let scanned = desktop_entry::scan(&[(apps_dir.clone(), "Applications")], &desktop_entry::Session::current());
        #[cfg(any(target_os = "macos", target_os = "linux", windows))]
        {
            assert_eq!(scanned.len(), 1);
            assert!(scanned[0].name.eq_ignore_ascii_case("Calculator"));
            assert!(validate_app_path_in(&app_path.to_string_lossy(), std::slice::from_ref(&apps_dir)).is_ok());
            assert!(validate_app_path_in("/etc/passwd", std::slice::from_ref(&apps_dir)).is_err());
            assert!(validate_app_path_in(&format!("{}/../secret.app", apps_dir.display()), &[apps_dir]).is_err());
        }
        #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
        assert!(scanned.is_empty());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_mac_lists_websites_kept_as_apps_and_apps_in_a_folder_but_not_what_is_inside_an_app() {
        let dir = tempfile::tempdir().unwrap();
        for app in ["Pages.app/Contents/Helper.app", "Chrome Apps.localized/Mail.app", "Suite/Draw.app", "Suite/Deeper/Hidden.app", ".Trash/Old.app"] {
            std::fs::create_dir_all(dir.path().join(app)).unwrap();
        }
        let names: Vec<String> = scan_dirs(&[(dir.path().to_path_buf(), "Applications")]).into_iter().map(|a| a.name).collect();
        assert_eq!(names, ["Draw", "Mail", "Pages"]);
    }

    #[cfg(windows)]
    #[test]
    fn windows_lists_shortcuts_one_folder_deep_and_rejects_other_files() {
        let dir = tempfile::tempdir().unwrap();
        let programs = dir.path().join("Programs");
        let group = programs.join("Accessories");
        let deep = group.join("Deeper");
        std::fs::create_dir_all(&deep).unwrap();
        std::fs::write(programs.join("Settings.lnk"), b"").unwrap();
        std::fs::write(group.join("Notepad.lnk"), b"").unwrap();
        std::fs::write(group.join("readme.txt"), b"").unwrap();
        std::fs::write(deep.join("Hidden.lnk"), b"").unwrap();

        let names: Vec<String> = scan_dirs(&[(programs.clone(), "Applications")]).into_iter().map(|a| a.name).collect();
        assert_eq!(names, ["Notepad", "Settings"]);

        let roots = [programs.clone()];
        assert!(validate_app_path_in(&group.join("Notepad.lnk").to_string_lossy(), &roots).is_ok());
        assert!(validate_app_path_in(&group.join("readme.txt").to_string_lossy(), &roots).is_err());
        let outside = dir.path().join("Evil.lnk");
        std::fs::write(&outside, b"").unwrap();
        assert!(validate_app_path_in(&outside.to_string_lossy(), &roots).is_err());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_tries_gtk_launch_then_gio_then_xdg_open() {
        let launchers = linux_launchers(Path::new("/usr/share/applications/calc.desktop"));
        let order: Vec<&str> = launchers.iter().map(|(p, _)| *p).collect();
        assert_eq!(order, ["gtk-launch", "gio", "xdg-open"]);
        assert_eq!(launchers[0].1, ["calc"]);
        assert_eq!(launchers[1].1, ["launch", "/usr/share/applications/calc.desktop"]);
    }

    #[cfg(any(target_os = "macos", target_os = "linux", windows))]
    #[test]
    fn launching_outside_the_app_folders_fails_at_once_and_starts_nothing() {
        let dir = tempfile::tempdir().unwrap();
        #[cfg(target_os = "macos")]
        let stray = dir.path().join("Stray.app");
        #[cfg(target_os = "linux")]
        let stray = dir.path().join("Stray.desktop");
        #[cfg(windows)]
        let stray = dir.path().join("Stray.lnk");
        #[cfg(target_os = "macos")]
        std::fs::create_dir_all(&stray).unwrap();
        #[cfg(not(target_os = "macos"))]
        std::fs::write(&stray, b"").unwrap();

        let (tx, rx) = std::sync::mpsc::channel();
        assert!(launch_app(&stray.to_string_lossy(), move || tx.send(()).unwrap()).is_err());
        assert!(rx.try_recv().is_err());
        assert_eq!(app_name(&stray), Some("Stray"));
    }

    /// The callback sends when the launch failed; a launch that succeeds drops it unsent, which hangs up the channel.
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    fn launch_outcome(launchers: Vec<(&'static str, Vec<String>)>) -> Result<(), std::sync::mpsc::RecvTimeoutError> {
        let (tx, rx) = std::sync::mpsc::channel();
        run_launchers(launchers, move || tx.send(()).unwrap()).unwrap();
        rx.recv_timeout(std::time::Duration::from_secs(10))
    }

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    #[test]
    fn a_launcher_that_exits_with_an_error_is_reported_after_the_last_one() {
        assert_eq!(launch_outcome(vec![("false", vec![])]), Ok(()));
        assert_eq!(
            launch_outcome(vec![("false", vec![]), ("true", vec![])]),
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected)
        );
        assert_eq!(
            launch_outcome(vec![("true", vec![])]),
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected)
        );
    }
}
