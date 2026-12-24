//! Background Mini on the desktop (AK20, D27, D32): the decisions, kept pure so they are tested on every OS without a window.
//!
//! * [`close_decision`]: a window asked to close; does Mini quit or stay (hidden, with its icon)?
//! * [`dock_visible`]: macOS Dock icon while no window is open.
//! * [`user_quit`] and [`engine_done`]: Fledge's standalone apps keep Mini's engine running, out of sight, until the last
//!   one closes (docs/design/fledge.md, "Lifetime").
//! * [`menu_model`]: what the icon menu shows. **Glance level only**: counts and fixed words, never a title, a name or any
//!   text an app wrote; nothing but Open and Quit while Mini is locked. The tooltip is the constant [`TOOLTIP`].
//! * [`start_hidden`]: does this launch open without a window?
//! * [`platform_report`]: the facts Settings needs (is there an icon, what is the login item's status).
//!
//! The pieces that touch the OS are `tray.rs` (the icon), `login.rs` (the login item) and the hooks in `app.rs` / `native.rs`.

use crate::login::LoginStatus;
use mini_host::background::{Prefs, Snapshot, COUNT_CAP};
use mini_host::os::Os;
use serde_json::{json, Value};

/// The icon's tooltip. A constant, so no item text can reach it.
pub const TOOLTIP: &str = "Mini";
/// How long "Pause background work" pauses from the icon menu.
pub const PAUSE_MINUTES: i64 = 60;

/// What the desktop does when a window asks to close.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloseDecision {
    /// Mini quits (hosts stop, workers end).
    Quit,
    /// The main window hides and the process stays; the icon is the way back.
    HideMain,
    /// Only this window closes (a pop-out).
    CloseWindow,
    /// The last window on screen was a pop-out and nothing keeps Mini alive: close it, then quit.
    CloseWindowThenQuit,
}

/// Everything the close decision needs.
#[derive(Debug, Clone, Copy)]
pub struct Closing {
    /// The window asking is the main window.
    pub is_main: bool,
    /// What applies after the organization's say (`background.allow`).
    pub prefs: Prefs,
    /// An icon is on screen right now. Without one a background process would be invisible, so Mini quits instead.
    pub icon_shown: bool,
    /// The main window is on screen (not hidden).
    pub main_visible: bool,
    /// Pop-out / runtime windows open, not counting the one asking.
    pub other_pops: usize,
    /// Fledge's standalone apps open now (satellites beating). They need Mini's engine, so while any is open no window
    /// closing ends Mini.
    pub standalone: usize,
}

/// On macOS the menu is also available while Mini is open. It never grants background execution.
pub fn wants_icon(prefs: &Prefs) -> bool {
    cfg!(target_os = "macos") || (prefs.keep_running && prefs.allowed)
}

/// Is background Mini usable: the person turned it on, the organization allows it, and the icon is up?
pub fn background_usable(prefs: &Prefs, icon_shown: bool) -> bool {
    prefs.keep_running && prefs.allowed && icon_shown
}

/// The process lives while an app window (the main window when visible, or a pop-out) is on screen, a standalone app is
/// open, or background Mini is usable. Closing the main window hides it while anything else keeps Mini alive, and quits
/// otherwise, as it always did. Closing a pop-out closes that window; when it was the last thing on screen and nothing keeps
/// Mini alive, Mini quits after it.
pub fn close_decision(c: &Closing) -> CloseDecision {
    let keep = background_usable(&c.prefs, c.icon_shown) || c.standalone > 0;
    if c.is_main {
        return if c.other_pops > 0 || keep { CloseDecision::HideMain } else { CloseDecision::Quit };
    }
    if c.main_visible || c.other_pops > 0 || keep {
        CloseDecision::CloseWindow
    } else {
        CloseDecision::CloseWindowThenQuit
    }
}

/// macOS: is the Dock icon shown? It goes away while background Mini, or Mini's engine serving standalone apps
/// (`serving_standalone`: one is open, or Mini was started for one that has yet to beat), has no window of its own open,
/// so only the standalone apps' own icons stay in the Dock. It returns with the next window.
pub fn dock_visible(background_active: bool, serving_standalone: bool, main_visible: bool, pop_windows: usize) -> bool {
    !((background_active || serving_standalone) && !main_visible && pop_windows == 0)
}

/// What a person's Quit of Mini (the app menu, the shell's quit, the icon menu) does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UserQuit {
    /// Mini ends, as it always did.
    Quit,
    /// Standalone apps are open and need Mini's engine: Mini's own windows go (pop-outs close, the main window hides, the
    /// Dock icon goes) and the engine keeps running for them, out of sight.
    StepBack,
}

/// A person quit Mini with `standalone` standalone apps open.
pub fn user_quit(standalone: usize) -> UserQuit {
    if standalone > 0 {
        UserQuit::StepBack
    } else {
        UserQuit::Quit
    }
}

/// Everything the engine's exit needs (Mini runs with no window of its own while standalone apps use it).
#[derive(Debug, Clone, Copy)]
pub struct Engine {
    /// Mini has a window of its own on screen (the main window not hidden, or a pop-out).
    pub own_window: bool,
    /// Background Mini is usable ([`background_usable`]): it keeps Mini running without a window anyway.
    pub background: bool,
    /// The person quit Mini while standalone apps were open ([`UserQuit::StepBack`]), and has not opened a window of
    /// Mini's since: background Mini then does not keep it running once they have closed, since a quit was asked for.
    pub quit_asked: bool,
    /// Standalone apps open now.
    pub standalone: usize,
    /// A standalone app was seen open in this run.
    pub seen_standalone: bool,
    /// This run was started for standalone apps (`--for-own-apps`).
    pub for_own_apps: bool,
    /// Time since launch.
    pub since_launch: std::time::Duration,
}

/// How long Mini's engine started for a standalone app waits for one to beat before it may end. A satellite starting
/// Mini waits this long for it ([`crate::satellite::HOST_WAIT`]), so nothing it may still bring is cut short.
pub const FIRST_BEAT_WAIT: std::time::Duration = crate::satellite::HOST_WAIT;

/// Does Mini's engine end now? Only once it has served a standalone app in this run (or, started for one, waited
/// [`FIRST_BEAT_WAIT`] for it), with no window of its own on screen, no usable background Mini (unless the person quit
/// Mini meanwhile), and no standalone app left.
pub fn engine_done(e: &Engine) -> bool {
    let armed = e.seen_standalone || (e.for_own_apps && e.since_launch >= FIRST_BEAT_WAIT);
    let kept = e.background && !e.quit_asked;
    armed && !e.own_window && !kept && e.standalone == 0
}

/// Does this launch open with no window? Only when background Mini is on, an icon is up, and the launch came from the login item
/// (`--background`, or on macOS the `SMAppService` heuristic).
pub fn start_hidden(background_flag: bool, prefs: &Prefs, icon_possible: bool) -> bool {
    background_flag && prefs.keep_running && prefs.allowed && icon_possible
}

/// `--background` among the process arguments.
pub fn background_flag(args: impl IntoIterator<Item = String>) -> bool {
    args.into_iter().any(|a| a == crate::login::BACKGROUND_FLAG)
}

/// `--for-own-apps` among the process arguments ([`crate::login::FOR_OWN_APPS_FLAG`]): a standalone app started Mini's engine.
pub fn for_own_apps_flag(args: impl IntoIterator<Item = String>) -> bool {
    args.into_iter().any(|a| a == crate::login::FOR_OWN_APPS_FLAG)
}

// ---------------------------------------------------------------- the icon menu

/// What a click on the icon menu means.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum TrayCommand {
    Open,
    /// The menu bar window (chat, build, notes), from the menu where a click on the icon may only ever show the menu (Linux).
    MenuBar,
    Settings,
    /// The count line, when something is running: opens Settings, Running (AK11).
    Running,
    PauseOneHour,
    Resume,
    Quit,
}

impl TrayCommand {
    pub fn id(self) -> &'static str {
        match self {
            TrayCommand::Open => "open",
            TrayCommand::MenuBar => "menubar",
            TrayCommand::Settings => "settings",
            TrayCommand::Running => "running",
            TrayCommand::PauseOneHour => "pause",
            TrayCommand::Resume => "resume",
            TrayCommand::Quit => "quit",
        }
    }
    pub fn from_id(id: &str) -> Option<TrayCommand> {
        [TrayCommand::Open, TrayCommand::MenuBar, TrayCommand::Settings, TrayCommand::Running, TrayCommand::PauseOneHour, TrayCommand::Resume, TrayCommand::Quit].into_iter().find(|c| c.id() == id)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MenuEntry {
    /// A clickable item.
    Item { command: TrayCommand, label: String },
    /// A line of information (greyed out, not clickable).
    Info(String),
    Separator,
}

fn count(n: usize) -> String {
    if n >= COUNT_CAP {
        format!("{COUNT_CAP}+")
    } else {
        n.to_string()
    }
}

fn plural(n: usize, one: &str, many: &str) -> String {
    format!("{} {}", count(n), if n == 1 { one } else { many })
}

/// The icon menu for a snapshot. The words are fixed; the only data in them are counts.
pub fn menu_model(snap: &Snapshot) -> Vec<MenuEntry> {
    menu_model_on(Os::current(), snap)
}

fn menu_model_on(os: Os, snap: &Snapshot) -> Vec<MenuEntry> {
    let g = &snap.glance;
    let open = MenuEntry::Item { command: TrayCommand::Open, label: "Open Mini".into() };
    let quit = MenuEntry::Item { command: TrayCommand::Quit, label: "Quit Mini".into() };
    if g.locked {
        // Locked redacts everything: not even a count is shown.
        return vec![open, MenuEntry::Info("Mini is locked".into()), MenuEntry::Separator, quit];
    }
    let mut v = vec![open];
    if os.is_linux() {
        v.push(MenuEntry::Item { command: TrayCommand::MenuBar, label: "Chat, build or note\u{2026}".into() });
    }
    let items = g.services + g.routines;
    v.push(if g.paused_until.is_some() {
        MenuEntry::Info("Background work is paused".into())
    } else if items == 0 {
        MenuEntry::Info("Nothing running in the background".into())
    } else {
        // The count is a link to Settings, Running: what runs, when it last ran, and Pause (AK11).
        MenuEntry::Item { command: TrayCommand::Running, label: format!("{} running", plural(items, "background item", "background items")) }
    });
    if g.pending_approvals > 0 {
        // Like the running count, the approvals count is a way in: it opens Mini, where the approvals wait (the same
        // action as the menu bar popover's Approvals button).
        v.push(MenuEntry::Item { command: TrayCommand::Open, label: format!("{} waiting", plural(g.pending_approvals, "approval", "approvals")) });
    }
    v.push(MenuEntry::Separator);
    v.push(if g.paused_until.is_some() {
        MenuEntry::Item { command: TrayCommand::Resume, label: "Resume background work".into() }
    } else {
        MenuEntry::Item { command: TrayCommand::PauseOneHour, label: "Pause background work for 1 hour".into() }
    });
    v.push(MenuEntry::Item { command: TrayCommand::Settings, label: "Settings\u{2026}".into() });
    v.push(MenuEntry::Separator);
    v.push(quit);
    v
}

/// Every string a menu shows, for the "no item text" test.
pub fn menu_text(entries: &[MenuEntry]) -> Vec<&str> {
    entries
        .iter()
        .filter_map(|e| match e {
            MenuEntry::Item { label, .. } => Some(label.as_str()),
            MenuEntry::Info(t) => Some(t.as_str()),
            MenuEntry::Separator => None,
        })
        .collect()
}

// ---------------------------------------------------------------- what Settings is told

/// The facts only the desktop knows, reported to the host after start: `GET /api/v1/background` → `platform`.
///
/// `tray`: `{available, name, reason?}`; `login`: `{status, backend, note?}`; `dock`: `true` on macOS (the Dock icon hides while no
/// window is open, which Settings says in its help text).
pub fn platform_report(tray: &Result<(), String>, login: Option<(&str, &LoginStatus)>) -> Value {
    let os = Os::current();
    let name = match os {
        Os::Mac => "menu bar",
        Os::Windows => "notification area",
        Os::Linux => "system tray",
    };
    let tray = match tray {
        Ok(()) => json!({ "available": true, "name": name }),
        Err(why) => json!({ "available": false, "name": name, "reason": why }),
    };
    let login = match login {
        Some((backend, st)) => json!({ "supported": !matches!(st, LoginStatus::Unavailable(_)), "status": st.code(), "backend": backend, "note": st.note() }),
        None => json!({ "supported": false, "status": "unavailable", "note": "Mini could not find a way to start at login on this computer." }),
    };
    json!({ "os": std::env::consts::OS, "tray": tray, "login": login, "dock": os.is_mac() })
}

/// The sentence shown when a Linux desktop has no tray host (GNOME without the AppIndicator extension, a bare window
/// manager): what is missing, and what to do about it on this desktop.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn no_tray_host(desktop: mini_host::linux_desktop::Desktop) -> String {
    format!("This desktop does not show tray icons, so Mini cannot keep running without a window here. {}", desktop.tray_advice())
}

#[cfg(test)]
mod tests {
    use super::*;
    use mini_host::background::Glance;

    fn prefs(keep: bool, allowed: bool) -> Prefs {
        mini_host::background::effective_prefs(keep, false, allowed)
    }

    fn snap(glance: Glance) -> Snapshot {
        Snapshot { prefs: prefs(true, true), glance }
    }

    // ---- process lifetime

    #[test]
    fn closing_the_last_window_quits_unless_background_mini_is_on() {
        let main = |keep, allowed, icon| close_decision(&Closing { is_main: true, prefs: prefs(keep, allowed), icon_shown: icon, main_visible: true, other_pops: 0, standalone: 0 });
        assert_eq!(main(false, true, true), CloseDecision::Quit, "off: Mini quits as it always did");
        assert_eq!(main(true, true, true), CloseDecision::HideMain, "on, with an icon: the process stays");
        assert_eq!(main(true, true, false), CloseDecision::Quit, "no icon on screen: never run invisibly");
        assert_eq!(main(true, false, true), CloseDecision::Quit, "the org turned it off: the stored choice reads as off");
        assert_eq!(main(false, false, false), CloseDecision::Quit);
    }

    #[test]
    fn closing_main_with_a_pop_out_open_hides_it_whatever_the_setting() {
        for keep in [false, true] {
            for allowed in [false, true] {
                for icon in [false, true] {
                    for other_pops in [1, 3] {
                        let c = Closing { is_main: true, prefs: prefs(keep, allowed), icon_shown: icon, main_visible: true, other_pops, standalone: 0 };
                        assert_eq!(close_decision(&c), CloseDecision::HideMain, "keep {keep} allowed {allowed} icon {icon}");
                    }
                }
            }
        }
    }

    #[test]
    fn foreground_menu_does_not_enable_background_execution() {
        for p in [prefs(false, true), prefs(true, false)] {
            assert_eq!(wants_icon(&p), cfg!(target_os = "macos"));
            assert!(!background_usable(&p, true));
        }
        assert!(wants_icon(&prefs(true, true)));
    }

    #[test]
    fn a_pop_out_just_closes() {
        for keep in [false, true] {
            let c = Closing { is_main: false, prefs: prefs(keep, true), icon_shown: true, main_visible: true, other_pops: 0, standalone: 0 };
            assert_eq!(close_decision(&c), CloseDecision::CloseWindow);
        }
    }

    #[test]
    fn the_last_pop_out_quits_when_main_is_hidden_and_nothing_keeps_mini_alive() {
        for keep in [false, true] {
            for allowed in [false, true] {
                for icon in [false, true] {
                    for main_visible in [false, true] {
                        for other_pops in [0, 1] {
                            let c = Closing { is_main: false, prefs: prefs(keep, allowed), icon_shown: icon, main_visible, other_pops, standalone: 0 };
                            let background = keep && allowed && icon;
                            let want = if !main_visible && other_pops == 0 && !background { CloseDecision::CloseWindowThenQuit } else { CloseDecision::CloseWindow };
                            assert_eq!(close_decision(&c), want, "keep {keep} allowed {allowed} icon {icon} main {main_visible} pops {other_pops}");
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn a_standalone_app_keeps_mini_running_when_its_windows_close() {
        for keep in [false, true] {
            for allowed in [false, true] {
                for icon in [false, true] {
                    for main_visible in [false, true] {
                        for other_pops in [0, 1] {
                            let main = Closing { is_main: true, prefs: prefs(keep, allowed), icon_shown: icon, main_visible, other_pops, standalone: 1 };
                            assert_eq!(close_decision(&main), CloseDecision::HideMain, "main: keep {keep} allowed {allowed} icon {icon} pops {other_pops}");
                            let pop = Closing { is_main: false, standalone: 2, ..main };
                            assert_eq!(close_decision(&pop), CloseDecision::CloseWindow, "pop: keep {keep} allowed {allowed} icon {icon} main {main_visible} pops {other_pops}");
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn the_dock_icon_hides_only_when_no_window_is_open_in_background_mode() {
        assert!(dock_visible(false, false, false, 0), "background mode off: the Dock icon is Mini's own business");
        assert!(dock_visible(true, false, true, 0), "main window open");
        assert!(dock_visible(true, false, false, 1), "a pop-out is a window");
        assert!(!dock_visible(true, false, false, 0), "no window, background on: accessory");
    }

    #[test]
    fn the_dock_icon_goes_while_mini_only_serves_standalone_apps() {
        assert!(!dock_visible(false, true, false, 0), "only the standalone apps' own icons stay");
        assert!(!dock_visible(true, true, false, 0));
        assert!(dock_visible(false, true, true, 0), "Mini's window is open: its icon is back");
        assert!(dock_visible(false, true, false, 1), "a pop-out is Mini's window too");
    }

    #[test]
    fn quitting_mini_steps_back_while_standalone_apps_are_open() {
        assert_eq!(user_quit(0), UserQuit::Quit);
        assert_eq!(user_quit(1), UserQuit::StepBack);
        assert_eq!(user_quit(5), UserQuit::StepBack);
    }

    #[test]
    fn the_engine_ends_with_the_last_standalone_app_and_not_before() {
        use std::time::Duration;
        let idle = Engine { own_window: false, background: false, quit_asked: false, standalone: 0, seen_standalone: true, for_own_apps: false, since_launch: Duration::from_secs(60) };
        assert!(engine_done(&idle), "served one, none left, nothing else on screen: end");
        assert!(!engine_done(&Engine { standalone: 1, ..idle }), "one still open");
        assert!(!engine_done(&Engine { own_window: true, ..idle }), "Mini's own window is open: Mini lives as it always did");
        assert!(!engine_done(&Engine { background: true, ..idle }), "background Mini keeps it running");
        assert!(engine_done(&Engine { background: true, quit_asked: true, ..idle }), "unless the person quit Mini");
        assert!(!engine_done(&Engine { background: true, quit_asked: true, standalone: 1, ..idle }));
        // A run that never served one is never ended by this rule.
        assert!(!engine_done(&Engine { seen_standalone: false, ..idle }));
        // Started for a standalone app that has yet to beat: not before it had the time to.
        let started = Engine { seen_standalone: false, for_own_apps: true, since_launch: Duration::from_secs(2), ..idle };
        assert!(!engine_done(&started));
        assert!(!engine_done(&Engine { since_launch: FIRST_BEAT_WAIT - Duration::from_millis(1), ..started }));
        assert!(engine_done(&Engine { since_launch: FIRST_BEAT_WAIT, ..started }), "nothing came: end");
        assert!(!engine_done(&Engine { since_launch: FIRST_BEAT_WAIT, own_window: true, ..started }), "the person opened Mini meanwhile");
    }

    #[test]
    fn only_the_login_launch_starts_without_a_window() {
        assert!(start_hidden(true, &prefs(true, true), true));
        assert!(!start_hidden(false, &prefs(true, true), true), "a person opening Mini sees the window");
        assert!(!start_hidden(true, &prefs(false, true), true), "background off: the login entry is stale; show the window");
        assert!(!start_hidden(true, &prefs(true, false), true), "locked by the org");
        assert!(!start_hidden(true, &prefs(true, true), false), "no icon to come back through");
        assert!(background_flag(["mini".to_string(), "--background".to_string()]));
        assert!(!background_flag(["mini".to_string(), "--dev".to_string()]));
        assert!(for_own_apps_flag(["mini".to_string(), "--profile".to_string(), "/p".to_string(), "--for-own-apps".to_string()]));
        assert!(!for_own_apps_flag(["mini".to_string(), "--background".to_string()]));
    }

    // ---- the icon menu

    #[test]
    fn the_menu_is_glance_level() {
        let m = menu_model_on(Os::Mac, &snap(Glance { locked: false, pending_approvals: 2, services: 1, routines: 3, paused_until: None }));
        assert_eq!(
            m,
            vec![
                MenuEntry::Item { command: TrayCommand::Open, label: "Open Mini".into() },
                MenuEntry::Item { command: TrayCommand::Running, label: "4 background items running".into() },
                MenuEntry::Item { command: TrayCommand::Open, label: "2 approvals waiting".into() },
                MenuEntry::Separator,
                MenuEntry::Item { command: TrayCommand::PauseOneHour, label: "Pause background work for 1 hour".into() },
                MenuEntry::Item { command: TrayCommand::Settings, label: "Settings\u{2026}".into() },
                MenuEntry::Separator,
                MenuEntry::Item { command: TrayCommand::Quit, label: "Quit Mini".into() },
            ]
        );
    }

    #[test]
    fn the_count_links_to_settings_running_only_when_something_runs() {
        let has = |g: Glance| menu_model(&snap(g)).iter().any(|e| matches!(e, MenuEntry::Item { command: TrayCommand::Running, .. }));
        assert!(has(Glance { routines: 1, ..Default::default() }));
        assert!(!has(Glance::default()), "nothing running: plain text");
        assert!(!has(Glance { routines: 1, paused_until: Some(1), ..Default::default() }));
        assert!(!has(Glance { locked: true, routines: 1, ..Default::default() }));
    }

    #[test]
    fn counts_are_singular_capped_and_omitted_when_zero() {
        let one = menu_text_of(Glance { pending_approvals: 1, services: 1, ..Default::default() });
        assert!(one.contains(&"1 approval waiting".to_string()), "{one:?}");
        assert!(one.contains(&"1 background item running".to_string()), "{one:?}");
        let none = menu_text_of(Glance::default());
        assert!(none.iter().all(|t| !t.contains("approval")), "no approvals line at zero: {none:?}");
        assert!(none.contains(&"Nothing running in the background".to_string()));
        let many = menu_text_of(Glance { pending_approvals: COUNT_CAP, ..Default::default() });
        assert!(many.contains(&format!("{COUNT_CAP}+ approvals waiting")), "{many:?}");
    }

    fn menu_text_of(g: Glance) -> Vec<String> {
        menu_text(&menu_model(&snap(g))).into_iter().map(String::from).collect()
    }

    #[test]
    fn pause_turns_into_resume() {
        let paused = menu_model_on(Os::Mac, &snap(Glance { paused_until: Some(i64::MAX), services: 5, ..Default::default() }));
        let cmds: Vec<TrayCommand> = paused.iter().filter_map(|e| if let MenuEntry::Item { command, .. } = e { Some(*command) } else { None }).collect();
        assert_eq!(cmds, [TrayCommand::Open, TrayCommand::Resume, TrayCommand::Settings, TrayCommand::Quit], "paused: the count is not a link");
        assert!(menu_text(&paused).contains(&"Background work is paused"), "a paused Mini says so instead of counting");
    }

    #[test]
    fn a_locked_mini_shows_nothing_but_open_and_quit() {
        // The glance a locked host produces carries no counts (mini-host); even if it did, the menu must not show them.
        let g = Glance { locked: true, pending_approvals: 7, services: 2, routines: 9, paused_until: None };
        let m = menu_model(&snap(g));
        assert_eq!(menu_text(&m), ["Open Mini", "Mini is locked", "Quit Mini"]);
        assert!(!menu_text(&m).iter().any(|t| t.chars().any(|c| c.is_ascii_digit())), "no counts while locked");
    }

    #[test]
    fn a_linux_menu_opens_the_menu_bar_window() {
        // Some Linux trays (GNOME's extension among them) answer every click with the menu and never tell Mini the icon was pressed.
        let opens = |os, g: Glance| menu_model_on(os, &snap(g)).iter().position(|e| matches!(e, MenuEntry::Item { command: TrayCommand::MenuBar, .. }));
        assert_eq!(opens(Os::Linux, Glance::default()), Some(1), "right under Open Mini");
        assert_eq!(opens(Os::Linux, Glance { paused_until: Some(1), services: 2, ..Default::default() }), Some(1));
        assert_eq!(opens(Os::Linux, Glance { locked: true, ..Default::default() }), None, "a locked Mini opens nothing");
        for os in [Os::Mac, Os::Windows] {
            assert_eq!(opens(os, Glance::default()), None, "{os:?}: a click on the icon opens the window");
        }
    }

    #[test]
    fn no_text_of_any_app_can_reach_the_menu_or_the_tooltip() {
        // The model takes counts only (the type has no string field), and every label is a fixed word or a number plus a fixed word.
        let allowed: [&str; 10] = ["Open Mini", "Chat, build or note\u{2026}", "Nothing running in the background", "Background work is paused", "Resume background work", "Pause background work for 1 hour", "Settings\u{2026}", "Quit Mini", "Mini is locked", ""];
        for g in [Glance::default(), Glance { pending_approvals: 3, services: 2, routines: 1, ..Default::default() }, Glance { paused_until: Some(1), ..Default::default() }, Glance { locked: true, ..Default::default() }] {
            for t in menu_text(&menu_model(&snap(g))) {
                let words = t.trim_start_matches(|c: char| c.is_ascii_digit() || c == '+' || c == ' ');
                assert!(
                    allowed.contains(&t) || words.starts_with("approval") || words.starts_with("background item"),
                    "unexpected menu text {t:?}"
                );
            }
        }
        assert_eq!(TOOLTIP, "Mini");
    }

    #[test]
    fn command_ids_round_trip() {
        for c in [TrayCommand::Open, TrayCommand::MenuBar, TrayCommand::Settings, TrayCommand::Running, TrayCommand::PauseOneHour, TrayCommand::Resume, TrayCommand::Quit] {
            assert_eq!(TrayCommand::from_id(c.id()), Some(c));
        }
        assert_eq!(TrayCommand::from_id("nonsense"), None);
    }

    // ---- what Settings is told

    #[test]
    fn the_platform_report_says_why_there_is_no_tray() {
        let r = platform_report(&Err(no_tray_host(mini_host::linux_desktop::Desktop::Gnome)), Some(("autostart file", &LoginStatus::Off)));
        assert_eq!(r["tray"]["available"], false);
        assert!(r["tray"]["reason"].as_str().unwrap().contains("tray"));
        assert_eq!(r["login"]["status"], "off");
        assert_eq!(r["login"]["backend"], "autostart file");
        let r = platform_report(&Ok(()), Some(("SMAppService", &LoginStatus::NeedsApproval)));
        assert_eq!(r["tray"]["available"], true);
        assert_eq!(r["login"]["status"], "needs-approval");
        assert!(r["login"]["note"].as_str().unwrap().contains("System Settings"));
        let r = platform_report(&Ok(()), None);
        assert_eq!(r["login"]["supported"], false);
    }
}
