//! System-wide shortcuts on a real X server (CR IS1): registers the four-modifier "Hyper" chord with the real `global-hotkey`
//! backend, presses and releases it with `xdotool` (XTEST, so the server sees real key events), and checks that press and release
//! both arrive, that a second registrant is refused and that replacing by name moves the grab. Runs under a virtual display:
//!
//!   xvfb-run -a cargo test -p mini-desktop --test shortcuts_x11
//!
//! Without an X display (or on a Wayland session, or without xdotool) it says so and passes.
#![cfg(target_os = "linux")]

use mini_desktop::shortcuts::{linux_session, Emit, Note, Session, Shortcuts};
use std::process::Command;
use std::sync::mpsc::{channel, Receiver};
use std::sync::{Arc, Mutex};
use std::time::Duration;

fn recv_until(rx: &Receiver<Note>, wait: Duration, pick: impl Fn(&Note) -> bool) -> Option<Note> {
    let end = std::time::Instant::now() + wait;
    while let Some(left) = end.checked_duration_since(std::time::Instant::now()) {
        match rx.recv_timeout(left) {
            Ok(n) if pick(&n) => return Some(n),
            Ok(_) => {}
            Err(_) => return None,
        }
    }
    None
}

fn xdotool(args: &[&str]) -> bool {
    Command::new("xdotool").args(args).status().is_ok_and(|s| s.success())
}

#[test]
fn the_four_modifier_chord_reports_press_and_release_and_a_second_registrant_is_refused() {
    if linux_session(&|k| std::env::var(k).ok()) != Session::X11 || !xdotool(&["version"]) {
        eprintln!("skipped: needs an X11 display and xdotool (run under xvfb-run)");
        return;
    }
    let (tx, rx) = channel::<Note>();
    let tx = Mutex::new(tx);
    let emit: Emit = Arc::new(move |n| {
        let _ = tx.lock().unwrap().send(n);
    });
    let mut s = Shortcuts::for_session(emit);
    assert!(s.support().supported, "{:?}", s.support());

    s.register("voice", "Control+Alt+Shift+Super+KeyM");
    let Some(Note::Result(r)) = recv_until(&rx, Duration::from_secs(5), |n| matches!(n, Note::Result(_))) else { panic!("no answer to the registration") };
    assert_eq!(r, serde_json::json!({"name": "voice", "ok": true}));

    // Hold the chord: the press arrives at once, the release only when the keys go up.
    assert!(xdotool(&["keydown", "ctrl", "alt", "shift", "super", "m"]));
    let down = recv_until(&rx, Duration::from_secs(5), |n| matches!(n, Note::Fired { .. }));
    assert_eq!(down, Some(Note::Fired { name: "voice".into(), down: true }), "press");
    assert_eq!(s.fire("voice", true), Some("down"));
    assert!(recv_until(&rx, Duration::from_millis(600), |n| matches!(n, Note::Fired { down: false, .. })).is_none(), "no release while the keys are held");
    assert!(xdotool(&["keyup", "m", "super", "shift", "alt", "ctrl"]));
    let up = recv_until(&rx, Duration::from_secs(5), |n| matches!(n, Note::Fired { .. }));
    assert_eq!(up, Some(Note::Fired { name: "voice".into(), down: false }), "release");
    assert_eq!(s.fire("voice", false), Some("up"));

    // The same chord for another name is Mini's own conflict.
    s.register("palette", "Control+Alt+Shift+Super+KeyM");
    let Some(Note::Result(r)) = recv_until(&rx, Duration::from_secs(5), |n| matches!(n, Note::Result(_))) else { panic!("no answer") };
    assert_eq!(r["ok"], false);
    assert!(r["reason"].as_str().unwrap().contains("voice"), "{r}");

    // Replacing by name moves the grab: the old chord goes quiet, the new one fires.
    s.register("voice", "Control+Alt+Shift+Super+KeyJ");
    let Some(Note::Result(r)) = recv_until(&rx, Duration::from_secs(5), |n| matches!(n, Note::Result(_))) else { panic!("no answer") };
    assert_eq!(r["ok"], true, "{r}");
    assert!(xdotool(&["key", "--delay", "50", "ctrl+alt+shift+super+m"]));
    assert!(recv_until(&rx, Duration::from_millis(800), |n| matches!(n, Note::Fired { .. })).is_none(), "the replaced chord is gone");
    assert!(xdotool(&["key", "--delay", "50", "ctrl+alt+shift+super+j"]));
    assert!(recv_until(&rx, Duration::from_secs(5), |n| matches!(n, Note::Fired { down: true, .. })).is_some(), "the new chord fires");

    s.unregister("voice");
    assert!(s.get("voice").is_none());
}
