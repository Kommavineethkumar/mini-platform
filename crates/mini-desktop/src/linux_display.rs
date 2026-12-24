//! Linux: which display server the window opens on, and the fall back from Wayland to X11 (XWayland).
//!
//! GTK picks Wayland in a Wayland session. On some compositor and driver pairs the window or the web view then fails
//! while Mini starts, and the person is left with an app that never opens. The rule here:
//!
//! * A Wayland start is marked in the profile before GTK starts and the mark is removed once the window is up.
//! * Two Wayland starts in a row that never got that far mean Wayland does not work here. From then on Mini opens on
//!   X11 through XWayland (`GDK_BACKEND=x11`) and says so, until the person asks for Wayland again.
//! * The person's own choice always wins: a `GDK_BACKEND` that is already set is left alone, and
//!   `MINI_LINUX_DISPLAY=wayland` or `=x11` picks the display server for this start.
//!
//! One unfinished start is not enough: a second launch that hands over to the running Mini, a kill or a power cut
//! during start-up would otherwise turn Wayland off for good.
//!
//! Everything that decides is a plain function over an environment lookup and the mark, so it is tested on every
//! system. Only [`prepare`] and [`window_up`] touch the real environment and the profile, and only Linux calls them.

use crate::shortcuts::{linux_session, Session};
use std::path::{Path, PathBuf};

/// The person's override for one start: `wayland`, `x11`, or `auto` (the same as unset).
pub const OVERRIDE_VAR: &str = "MINI_LINUX_DISPLAY";
/// Unfinished Wayland starts in a row before Mini stops trying Wayland.
pub const FAILED_STARTS: u32 = 2;
const MARK_FILE: &str = "linux-display";
const AVOID: &str = "avoid-wayland";
const STARTING: &str = "wayland-starting";

/// What earlier starts left in the profile.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mark {
    /// Nothing: the last Wayland start (if any) got its window up.
    Clean,
    /// This many Wayland starts in a row began and never got their window up.
    Starting(u32),
    /// Wayland failed here before; stay on X11.
    AvoidWayland,
}

impl Mark {
    /// Reads a mark file's text. Anything unreadable is `Clean`: a damaged file must not turn Wayland off.
    pub fn parse(text: &str) -> Mark {
        let mut words = text.split_whitespace();
        match (words.next(), words.next()) {
            (Some(AVOID), None) => Mark::AvoidWayland,
            (Some(STARTING), n) => match n.map_or(Ok(1), str::parse::<u32>) {
                Ok(n) if n >= 1 => Mark::Starting(n),
                _ => Mark::Clean,
            },
            _ => Mark::Clean,
        }
    }

    /// The file's text, or `None` when there should be no file.
    pub fn text(self) -> Option<String> {
        match self {
            Mark::Clean => None,
            Mark::Starting(n) => Some(format!("{STARTING} {n}\n")),
            Mark::AvoidWayland => Some(format!("{AVOID}\n")),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Backend {
    Wayland,
    X11,
}

/// Why a start is on the display server it is on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reason {
    /// Not a Wayland session, so there is nothing to choose.
    NotWayland,
    /// `GDK_BACKEND` was already set; Mini leaves it alone and keeps no mark.
    GdkBackendSet,
    /// `MINI_LINUX_DISPLAY` asked for it.
    Asked,
    /// A Wayland session with no reason to distrust it.
    Default,
    /// Wayland starts failed, so this start is on XWayland.
    FellBack,
    /// Wayland starts failed (or X11 was asked for) but there is no XWayland to fall back to.
    NoXWayland,
}

/// What to do for this start.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plan {
    /// The display server Mini chose, or `None` when the choice is not Mini's (`NotWayland`, `GdkBackendSet`).
    pub backend: Option<Backend>,
    pub reason: Reason,
    /// The value to give `GDK_BACKEND` before GTK starts.
    pub gdk_backend: Option<&'static str>,
    /// The mark to leave in the profile before GTK starts.
    pub mark: Mark,
    /// A sentence for the person (the log today; a banner in the shell when it is wired).
    pub warning: Option<&'static str>,
}

pub const FELL_BACK_WARNING: &str =
    "Mini could not start on Wayland here, so it is running on X11 (XWayland). Some things differ there: fractional scaling can look soft and system-wide shortcuts see fewer keys. To try Wayland again, start Mini with MINI_LINUX_DISPLAY=wayland.";
pub const NO_XWAYLAND_WARNING: &str =
    "Mini cannot use X11 here because XWayland is not running (DISPLAY is not set), so it is starting on Wayland.";

/// Decides from the environment (`std::env::var` in the app, a table in the tests) and the profile's mark.
pub fn decide(env: &dyn Fn(&str) -> Option<String>, mark: Mark) -> Plan {
    let set = |k: &str| env(k).is_some_and(|v| !v.is_empty());
    let plan = |backend, reason, gdk_backend, mark, warning| Plan { backend, reason, gdk_backend, mark, warning };
    if linux_session(env) != Session::Wayland {
        return plan(None, Reason::NotWayland, None, mark, None);
    }
    if set("GDK_BACKEND") {
        return plan(None, Reason::GdkBackendSet, None, mark, None);
    }
    let xwayland = set("DISPLAY");
    // A Wayland start that is watched: one more unfinished start until the window is up.
    let watched = |reason, warning| {
        let n = if let Mark::Starting(n) = mark { n.saturating_add(1) } else { 1 };
        plan(Some(Backend::Wayland), reason, None, Mark::Starting(n), warning)
    };
    match env(OVERRIDE_VAR).unwrap_or_default().trim().to_ascii_lowercase().as_str() {
        // Asking for Wayland starts the count again, so one good start clears an old "avoid".
        "wayland" => plan(Some(Backend::Wayland), Reason::Asked, None, Mark::Starting(1), None),
        "x11" if xwayland => plan(Some(Backend::X11), Reason::Asked, Some("x11"), mark, None),
        "x11" => watched(Reason::NoXWayland, Some(NO_XWAYLAND_WARNING)),
        _ => {
            let failed = matches!(mark, Mark::AvoidWayland) || matches!(mark, Mark::Starting(n) if n >= FAILED_STARTS);
            match (failed, xwayland) {
                (false, _) => watched(Reason::Default, None),
                (true, true) => plan(Some(Backend::X11), Reason::FellBack, Some("x11"), Mark::AvoidWayland, Some(FELL_BACK_WARNING)),
                (true, false) => watched(Reason::NoXWayland, Some(NO_XWAYLAND_WARNING)),
            }
        }
    }
}

/// The mark once the window is up: a counted Wayland start is forgotten, "avoid" stays.
pub fn after_window_up(mark: Mark) -> Mark {
    match mark {
        Mark::Starting(_) => Mark::Clean,
        other => other,
    }
}

fn mark_path(profile: &Path) -> PathBuf {
    profile.join(MARK_FILE)
}

pub fn read_mark(profile: &Path) -> Mark {
    std::fs::read_to_string(mark_path(profile)).map_or(Mark::Clean, |t| Mark::parse(&t))
}

/// Writes (or removes) the mark. A profile that cannot be written only loses the fall back, so errors are logged.
pub fn write_mark(profile: &Path, mark: Mark) {
    let path = mark_path(profile);
    let done = match mark.text() {
        Some(text) => std::fs::write(&path, text),
        None => match std::fs::remove_file(&path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        },
    };
    if let Err(e) = done {
        tracing::warn!("could not record the Linux display choice in {}: {e}", path.display());
    }
}

/// Before GTK starts (so before the event loop is built, and after a second launch has handed over): decides, sets
/// `GDK_BACKEND` when falling back, leaves the mark and logs the warning. Call on Linux only, from the main thread.
pub fn prepare(profile: &Path) -> Plan {
    let before = read_mark(profile);
    let plan = decide(&|k| std::env::var(k).ok(), before);
    if let Some(value) = plan.gdk_backend {
        std::env::set_var("GDK_BACKEND", value);
    }
    if plan.mark != before {
        write_mark(profile, plan.mark);
    }
    match plan.warning {
        Some(w) => tracing::warn!("{w}"),
        None => tracing::debug!(backend = ?plan.backend, reason = ?plan.reason, "linux display"),
    }
    plan
}

/// Once the window is up: this start worked, so a counted Wayland start is forgotten.
pub fn window_up(profile: &Path, plan: &Plan) {
    // X11 and externally selected backends do not prove that Wayland recovered.
    if plan.backend != Some(Backend::Wayland) {
        return;
    }
    let before = read_mark(profile);
    let after = after_window_up(before);
    if before == plan.mark && after != before {
        write_mark(profile, after);
    }
}

// ---------------------------------------------------------------- the desktop's own file dialog

/// GTK reads this once, while it starts: `1` sends its file dialogs through the desktop's portal.
const PORTAL_VAR: &str = "GTK_USE_PORTAL";
/// Whether Mini chose the portal's dialogs.
#[cfg(target_os = "linux")]
static PORTAL_DIALOGS: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Are Mini's file dialogs the desktop's own, through the portal?
#[cfg(target_os = "linux")]
pub fn portal_dialogs() -> bool {
    PORTAL_DIALOGS.load(std::sync::atomic::Ordering::Relaxed)
}

/// Use the portal for file dialogs? Only on KDE, whose dialog is not GTK's; only when KDE's half of the portal is
/// installed and the portal can answer; and only when the person did not choose themselves.
pub fn wants_portal_dialogs(env: &dyn Fn(&str) -> Option<String>, kde_installed: &dyn Fn() -> bool, answers: &dyn Fn() -> bool) -> bool {
    use mini_host::linux_desktop::Desktop;
    env(PORTAL_VAR).is_none() && Desktop::from_names(&env("XDG_CURRENT_DESKTOP").unwrap_or_default()) == Desktop::Kde && kde_installed() && answers()
}

/// Before GTK starts: choose whose file dialogs Mini shows.
#[cfg(target_os = "linux")]
pub fn prepare_dialogs() {
    let kde_installed = || mini_host::linux_desktop::data_dirs(&|k| std::env::var_os(k), "xdg-desktop-portal/portals").iter().any(|d| d.join("kde.portal").is_file());
    if wants_portal_dialogs(&|k| std::env::var(k).ok(), &kde_installed, &portal_answers) {
        std::env::set_var(PORTAL_VAR, "1");
        PORTAL_DIALOGS.store(true, std::sync::atomic::Ordering::Relaxed);
        tracing::debug!("file dialogs are KDE's, through the desktop portal");
    }
}

/// GTK has started and read [`PORTAL_VAR`]: take it out again, so that no program Mini starts inherits Mini's choice.
#[cfg(target_os = "linux")]
pub fn dialogs_prepared() {
    if portal_dialogs() {
        std::env::remove_var(PORTAL_VAR);
    }
}

/// Are the portal and KDE's half of it running, or started now? Asked before it is relied on: a portal whose KDE half does
/// not start answers every request for a file with "cancelled". In a Plasma session both run already, so this is quick.
#[cfg(target_os = "linux")]
fn portal_answers() -> bool {
    use zbus::blocking::{connection::Builder, fdo::DBusProxy};
    let ask = || -> zbus::Result<()> {
        let conn = Builder::session()?.method_timeout(std::time::Duration::from_millis(1500)).build()?;
        let bus = DBusProxy::new(&conn)?;
        for name in ["org.freedesktop.impl.portal.desktop.kde", "org.freedesktop.portal.Desktop"] {
            bus.start_service_by_name(zbus::names::WellKnownName::try_from(name)?, 0)?;
        }
        Ok(())
    };
    ask().map_err(|e| tracing::debug!("file dialogs are GTK's: {e}")).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env(pairs: &'static [(&'static str, &'static str)]) -> impl Fn(&str) -> Option<String> {
        move |k| pairs.iter().find(|(n, _)| *n == k).map(|(_, v)| v.to_string())
    }

    const WAYLAND: &[(&str, &str)] = &[("XDG_SESSION_TYPE", "wayland"), ("WAYLAND_DISPLAY", "wayland-0"), ("DISPLAY", ":0")];
    const WAYLAND_ONLY: &[(&str, &str)] = &[("XDG_SESSION_TYPE", "wayland"), ("WAYLAND_DISPLAY", "wayland-0")];

    #[test]
    fn file_dialogs_are_kdes_own_only_on_kde_and_only_when_they_can_be_shown() {
        let env = |pairs: &'static [(&'static str, &'static str)]| move |k: &str| pairs.iter().find(|(n, _)| *n == k).map(|(_, v)| v.to_string());
        let kde = env(&[("XDG_CURRENT_DESKTOP", "KDE")]);
        assert!(wants_portal_dialogs(&kde, &|| true, &|| true));
        assert!(!wants_portal_dialogs(&kde, &|| false, &|| true), "KDE's half is not installed");
        assert!(!wants_portal_dialogs(&kde, &|| true, &|| false), "nothing answers");
        assert!(!wants_portal_dialogs(&env(&[("XDG_CURRENT_DESKTOP", "KDE"), ("GTK_USE_PORTAL", "0")]), &|| true, &|| true), "the person's choice");
        assert!(!wants_portal_dialogs(&env(&[("XDG_CURRENT_DESKTOP", "ubuntu:GNOME")]), &|| true, &|| true), "GTK's dialog is GNOME's");
    }

    #[test]
    fn x11_and_headless_sessions_are_left_alone() {
        for pairs in [&[("DISPLAY", ":0"), ("XDG_SESSION_TYPE", "x11")][..], &[][..], &[("DISPLAY", ":0"), ("WAYLAND_DISPLAY", "wayland-0"), ("XDG_SESSION_TYPE", "x11")][..]] {
            let pairs: &'static [(&str, &str)] = Box::leak(pairs.to_vec().into_boxed_slice());
            for mark in [Mark::Clean, Mark::Starting(5), Mark::AvoidWayland] {
                let p = decide(&env(pairs), mark);
                assert_eq!((p.backend, p.reason, p.gdk_backend, p.mark, p.warning), (None, Reason::NotWayland, None, mark, None));
            }
        }
    }

    #[test]
    fn a_wayland_start_is_counted_and_a_good_one_is_forgotten() {
        let p = decide(&env(WAYLAND), Mark::Clean);
        assert_eq!((p.backend, p.reason, p.gdk_backend, p.mark, p.warning), (Some(Backend::Wayland), Reason::Default, None, Mark::Starting(1), None));
        assert_eq!(after_window_up(p.mark), Mark::Clean);
        // One unfinished start is not enough to leave Wayland.
        let p = decide(&env(WAYLAND), Mark::Starting(1));
        assert_eq!((p.backend, p.mark), (Some(Backend::Wayland), Mark::Starting(2)));
    }

    #[test]
    fn two_unfinished_wayland_starts_fall_back_to_xwayland_and_stay_there() {
        let p = decide(&env(WAYLAND), Mark::Starting(FAILED_STARTS));
        assert_eq!((p.backend, p.reason, p.gdk_backend, p.mark), (Some(Backend::X11), Reason::FellBack, Some("x11"), Mark::AvoidWayland));
        assert_eq!(p.warning, Some(FELL_BACK_WARNING));
        // The window coming up on X11 does not make Wayland trusted again.
        assert_eq!(after_window_up(p.mark), Mark::AvoidWayland);
        let again = decide(&env(WAYLAND), Mark::AvoidWayland);
        assert_eq!(again, p);
    }

    #[test]
    fn without_xwayland_there_is_nothing_to_fall_back_to() {
        for mark in [Mark::Starting(FAILED_STARTS), Mark::AvoidWayland] {
            let p = decide(&env(WAYLAND_ONLY), mark);
            assert_eq!((p.backend, p.reason, p.gdk_backend, p.warning), (Some(Backend::Wayland), Reason::NoXWayland, None, Some(NO_XWAYLAND_WARNING)));
            assert!(matches!(p.mark, Mark::Starting(_)));
        }
        assert_eq!(decide(&env(WAYLAND_ONLY), Mark::Starting(u32::MAX)).mark, Mark::Starting(u32::MAX));
    }

    #[test]
    fn the_persons_choice_wins() {
        // GDK_BACKEND already set: nothing changes, nothing is counted.
        let own: &[(&str, &str)] = &[("XDG_SESSION_TYPE", "wayland"), ("WAYLAND_DISPLAY", "wayland-0"), ("DISPLAY", ":0"), ("GDK_BACKEND", "wayland")];
        let p = decide(&env(own), Mark::AvoidWayland);
        assert_eq!((p.backend, p.reason, p.gdk_backend, p.mark, p.warning), (None, Reason::GdkBackendSet, None, Mark::AvoidWayland, None));

        // Asking for Wayland tries it again after a fall back, and one good start then clears the mark.
        let ask: &[(&str, &str)] = &[("XDG_SESSION_TYPE", "wayland"), ("WAYLAND_DISPLAY", "wayland-0"), ("DISPLAY", ":0"), ("MINI_LINUX_DISPLAY", " Wayland ")];
        let p = decide(&env(ask), Mark::AvoidWayland);
        assert_eq!((p.backend, p.reason, p.gdk_backend, p.mark, p.warning), (Some(Backend::Wayland), Reason::Asked, None, Mark::Starting(1), None));
        assert_eq!(after_window_up(p.mark), Mark::Clean);

        // Asking for X11 is not a failure: no warning, and the mark is untouched.
        let x11: &[(&str, &str)] = &[("XDG_SESSION_TYPE", "wayland"), ("WAYLAND_DISPLAY", "wayland-0"), ("DISPLAY", ":0"), ("MINI_LINUX_DISPLAY", "x11")];
        let p = decide(&env(x11), Mark::Clean);
        assert_eq!((p.backend, p.reason, p.gdk_backend, p.mark, p.warning), (Some(Backend::X11), Reason::Asked, Some("x11"), Mark::Clean, None));
        let x11_alone: &[(&str, &str)] = &[("XDG_SESSION_TYPE", "wayland"), ("WAYLAND_DISPLAY", "wayland-0"), ("MINI_LINUX_DISPLAY", "x11")];
        let p = decide(&env(x11_alone), Mark::Clean);
        assert_eq!((p.backend, p.reason, p.warning), (Some(Backend::Wayland), Reason::NoXWayland, Some(NO_XWAYLAND_WARNING)));

        // `auto` and anything unknown behave as unset.
        for v in ["auto", "", "mir"] {
            let pairs: &'static [(&str, &str)] = Box::leak(vec![("XDG_SESSION_TYPE", "wayland"), ("DISPLAY", ":0"), ("MINI_LINUX_DISPLAY", Box::leak(v.to_string().into_boxed_str()) as &str)].into_boxed_slice());
            assert_eq!(decide(&env(pairs), Mark::Clean).reason, Reason::Default, "{v}");
        }
    }

    #[test]
    fn marks_round_trip_and_damage_reads_as_clean() {
        for mark in [Mark::Clean, Mark::Starting(1), Mark::Starting(7), Mark::AvoidWayland] {
            assert_eq!(Mark::parse(&mark.text().unwrap_or_default()), mark);
        }
        assert_eq!(Mark::parse("wayland-starting"), Mark::Starting(1));
        for bad in ["", "  \n", "wayland-starting 0", "wayland-starting -1", "wayland-starting many", "avoid-wayland please", "x11", "\u{0}\u{1}"] {
            assert_eq!(Mark::parse(bad), Mark::Clean, "{bad:?}");
        }
    }

    #[test]
    fn only_a_matching_wayland_start_clears_the_failure_count() {
        let dir = tempfile::tempdir().unwrap();
        let profile = dir.path();
        write_mark(profile, Mark::Starting(1));
        for pairs in [
            &[("DISPLAY", ":0")][..],
            &[("WAYLAND_DISPLAY", "wayland-0"), ("GDK_BACKEND", "x11")],
            &[("WAYLAND_DISPLAY", "wayland-0"), ("DISPLAY", ":0"), (OVERRIDE_VAR, "x11")],
        ] {
            let plan = decide(&env(pairs), read_mark(profile));
            window_up(profile, &plan);
            assert_eq!(read_mark(profile), Mark::Starting(1));
        }
        let stale = decide(&env(WAYLAND), Mark::Clean);
        write_mark(profile, Mark::Starting(2));
        window_up(profile, &stale);
        assert_eq!(read_mark(profile), Mark::Starting(2));
    }

    #[test]
    fn the_mark_file_follows_two_failed_starts_then_a_recovery() {
        let dir = tempfile::tempdir().unwrap();
        let profile = dir.path();
        assert_eq!(read_mark(profile), Mark::Clean);
        write_mark(profile, Mark::Clean); // removing a file that is not there is not an error

        // Start 1 and start 2 begin on Wayland and never get a window.
        for n in 1..=FAILED_STARTS {
            let p = decide(&env(WAYLAND), read_mark(profile));
            assert_eq!(p.backend, Some(Backend::Wayland));
            write_mark(profile, p.mark);
            assert_eq!(read_mark(profile), Mark::Starting(n));
        }
        // Start 3 falls back; its window comes up; start 4 is still on X11.
        let p = decide(&env(WAYLAND), read_mark(profile));
        assert_eq!(p.backend, Some(Backend::X11));
        write_mark(profile, p.mark);
        window_up(profile, &p);
        assert_eq!(read_mark(profile), Mark::AvoidWayland);
        assert_eq!(decide(&env(WAYLAND), read_mark(profile)).reason, Reason::FellBack);

        // A good Wayland start leaves no file behind.
        let p = decide(&env(WAYLAND), Mark::Clean);
        write_mark(profile, p.mark);
        window_up(profile, &p);
        assert_eq!(read_mark(profile), Mark::Clean);
        assert!(!profile.join(MARK_FILE).exists());
        window_up(profile, &p);
        assert!(!profile.join(MARK_FILE).exists());
    }
}
