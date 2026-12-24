//! A picture of the person's screen for the menu bar window's box: "ask about what's on your screen".
//!
//! * **Only on a press.** One `menubar.picture` message takes one picture. Nothing watches the screen, and no app, agent or page can
//!   ask: the message is taken from the menu bar window alone (`app.rs`).
//! * **The person sees it first.** The picture goes back to the box, next to the words, and leaves with them or not at all.
//! * **Nothing is kept.** The system writes the picture to a private folder that is removed as soon as it is read, or it never leaves memory.
//!
//! macOS takes it with the system's own `screencapture`: its crosshair for a part of the screen, its highlight for a window, Escape to
//! give up. macOS asks the person once whether Mini may record the screen, the first time they use this. Windows copies the screens and
//! the person chooses on that copy (`win.rs`): nothing is written to a file, and the clipboard is left alone. Linux takes the whole
//! screen where the display is X11. Wayland cannot yet, and the box offers nothing there ([`offered`]).

#[cfg(any(windows, test))]
mod pick;
#[cfg(windows)]
mod win;

use base64::Engine;
use serde_json::{json, Value};

/// What to take a picture of.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Want {
    /// One window, which the person points at.
    Window,
    /// A part of the screen, which the person draws.
    Area,
    /// The whole screen the menu bar window hangs on.
    Screen,
}

impl Want {
    pub fn id(self) -> &'static str {
        match self {
            Want::Window => "window",
            Want::Area => "area",
            Want::Screen => "screen",
        }
    }

    pub fn from_id(id: &str) -> Option<Want> {
        [Want::Window, Want::Area, Want::Screen].into_iter().find(|w| w.id() == id)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// The picture, as the file the system made.
    Picture(Vec<u8>),
    /// The person gave up (Escape), or nobody chose anything for [`GIVE_UP`].
    Cancelled,
    /// The person has not let Mini record the screen.
    NotAllowed,
    Failed,
}

/// A screen, in points: `(x, y, width, height)`.
pub type Screen = (f64, f64, f64, f64);

/// The largest picture handed to the box. A 6K screen as a JPEG is a few megabytes; the box makes it smaller before it is sent.
pub const MAX_BYTES: usize = 24 * 1024 * 1024;
/// How long the crosshair may wait for the person.
pub const GIVE_UP: std::time::Duration = std::time::Duration::from_secs(180);
/// The menu bar window has to be gone from the screen before the picture is taken.
pub const SETTLE: std::time::Duration = std::time::Duration::from_millis(250);

/// What this computer can take a picture of. Empty: the box does not offer it. `lab` is the person's switch for Windows, off until
/// they turn it on (lab `labs.winpicture`): it has not been tried on a Windows computer. Everywhere else it changes nothing.
pub fn offered(lab: bool) -> &'static [Want] {
    #[cfg(not(windows))]
    let _ = lab;
    #[cfg(target_os = "macos")]
    {
        &[Want::Window, Want::Area, Want::Screen]
    }
    #[cfg(windows)]
    {
        if lab {
            &[Want::Window, Want::Area, Want::Screen]
        } else {
            &[]
        }
    }
    #[cfg(target_os = "linux")]
    {
        use crate::platform::{Backend, Current};
        if Current::display() == mini_contract::desktop_capabilities::Display::X11 {
            &[Want::Screen]
        } else {
            &[]
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
    {
        &[]
    }
}

/// What the box is told ([`crate::scripts::menubar_picture_script`]). The type comes from the bytes, never from a name.
pub fn answer(want: Want, outcome: &Outcome) -> Value {
    let no = |reason: &str| json!({ "ok": false, "what": want.id(), "reason": reason });
    match outcome {
        Outcome::Picture(bytes) => match kind_of(bytes) {
            Some(mime) if bytes.len() <= MAX_BYTES => json!({ "ok": true, "what": want.id(), "mime": mime, "data": base64::engine::general_purpose::STANDARD.encode(bytes) }),
            Some(_) => no("too_large"),
            None => no("failed"),
        },
        Outcome::Cancelled => no("cancelled"),
        Outcome::NotAllowed => no("not_allowed"),
        Outcome::Failed => no("failed"),
    }
}

fn kind_of(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else {
        None
    }
}

/// The arguments of macOS's `screencapture` for `want`, before the file's path. `-x`: no shutter sound. `-o`: a window without its
/// shadow. `-i`: the person chooses, starting with a window (`-W`) or a part of the screen (`-s`). `-R`: exactly this screen.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn screencapture_args(want: Want, screen: Screen) -> Vec<String> {
    let mut args: Vec<String> = ["-x", "-t", "jpg"].map(String::from).to_vec();
    match want {
        Want::Window => args.extend(["-o", "-i", "-W"].map(String::from)),
        Want::Area => args.extend(["-i", "-s"].map(String::from)),
        Want::Screen => {
            let (x, y, w, h) = screen;
            args.push(format!("-R{},{},{},{}", x.round(), y.round(), w.round(), h.round()));
        }
    }
    args
}

/// May Mini take pictures of the screen? Asking macOS the first time also puts its own question on screen, and Mini in the list in
/// System Settings, where the person can turn it on. Call on the main thread.
pub fn ask_permission() -> bool {
    #[cfg(target_os = "macos")]
    {
        use objc2_core_graphics::{CGPreflightScreenCaptureAccess, CGRequestScreenCaptureAccess};
        CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess()
    }
    #[cfg(not(target_os = "macos"))]
    {
        true
    }
}

/// Open the list in System Settings where the person lets Mini record the screen.
pub fn open_permission_settings() {
    #[cfg(target_os = "macos")]
    open_pane("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture");
}

/// Open the list where the person lets Mini use the microphone. Linux has none: any app may.
pub fn open_microphone_settings() {
    #[cfg(target_os = "macos")]
    open_pane("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone");
    #[cfg(windows)]
    if let Err(e) = crate::win::open_external("ms-settings:privacy-microphone") {
        tracing::warn!("could not open the microphone settings: {e}");
    }
}

#[cfg(target_os = "macos")]
fn open_pane(pane: &str) {
    match std::process::Command::new("/usr/bin/open").arg(pane).spawn() {
        // Reaped off the main thread: `open` ends at once.
        Ok(mut child) => drop(std::thread::spawn(move || child.wait())),
        Err(e) => tracing::warn!("could not open System Settings: {e}"),
    }
}

/// Take the picture and hand the outcome to `done`, on another thread. The menu bar window is hidden by now.
#[cfg(target_os = "macos")]
pub fn take(want: Want, screen: Screen, done: impl FnOnce(Outcome) + Send + 'static) {
    std::thread::spawn(move || {
        std::thread::sleep(SETTLE);
        done(run_screencapture(want, screen).unwrap_or_else(|e| {
            tracing::warn!("could not take a picture of the screen: {e}");
            Outcome::Failed
        }));
    });
}

#[cfg(target_os = "macos")]
fn run_screencapture(want: Want, screen: Screen) -> std::io::Result<Outcome> {
    use std::os::unix::fs::DirBuilderExt;
    /// The folder goes with everything in it, however this ends.
    struct Folder(std::path::PathBuf);
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    let folder = Folder(std::env::temp_dir().join(format!("mini-picture-{:032x}", rand::random::<u128>())));
    std::fs::DirBuilder::new().mode(0o700).create(&folder.0)?;
    let file = folder.0.join("picture.jpg");
    let mut child = std::process::Command::new("/usr/sbin/screencapture").args(screencapture_args(want, screen)).arg(&file).spawn()?;
    let end = std::time::Instant::now() + GIVE_UP;
    let status = loop {
        if let Some(status) = child.try_wait()? {
            break status;
        }
        if std::time::Instant::now() > end {
            let _ = child.kill();
            let _ = child.wait();
            return Ok(Outcome::Cancelled);
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    };
    // Escape ends it with no file, and on some versions with an error status as well.
    match std::fs::metadata(&file) {
        Ok(m) if m.len() > 0 => {}
        _ if want == Want::Screen => {
            tracing::warn!(%status, "screencapture made no picture");
            return Ok(Outcome::Failed);
        }
        _ => return Ok(Outcome::Cancelled),
    }
    Ok(Outcome::Picture(std::fs::read(&file)?))
}

/// X11: the whole screen, read by GDK on the main thread once the window is gone.
#[cfg(target_os = "linux")]
pub fn take(want: Want, screen: Screen, done: impl FnOnce(Outcome) + Send + 'static) {
    gtk::glib::timeout_add_local_once(SETTLE, move || {
        let png = (want == Want::Screen).then(|| {
            use gtk::gdk::prelude::*;
            let root = gtk::gdk::Screen::default()?.root_window()?;
            let (x, y, w, h) = screen;
            root.pixbuf(x as i32, y as i32, w as i32, h as i32)?.save_to_bufferv("png", &[]).ok()
        });
        done(png.flatten().map_or(Outcome::Failed, Outcome::Picture));
    });
}

/// Windows: copied and chosen on its own thread, which has its own window.
#[cfg(windows)]
pub fn take(want: Want, screen: Screen, done: impl FnOnce(Outcome) + Send + 'static) {
    std::thread::spawn(move || {
        std::thread::sleep(SETTLE);
        done(win::picture(want, screen).unwrap_or_else(|e| {
            tracing::warn!("could not take a picture of the screen: {e}");
            Outcome::Failed
        }));
    });
}

#[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
pub fn take(_want: Want, _screen: Screen, done: impl FnOnce(Outcome) + Send + 'static) {
    done(Outcome::Failed);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_to_take_round_trips_and_nothing_else_is_read() {
        for w in [Want::Window, Want::Area, Want::Screen] {
            assert_eq!(Want::from_id(w.id()), Some(w));
        }
        assert_eq!(Want::from_id("camera"), None);
        assert_eq!(Want::from_id(""), None);
    }

    /// Linux has to be asked what display it has, which a test without one cannot.
    #[cfg(not(target_os = "linux"))]
    #[test]
    fn only_windows_waits_for_the_switch_in_labs() {
        #[cfg(windows)]
        {
            assert!(offered(false).is_empty(), "off, the box is as it was");
            assert_eq!(offered(true), [Want::Window, Want::Area, Want::Screen]);
        }
        #[cfg(target_os = "macos")]
        assert_eq!(offered(false), offered(true));
    }

    #[test]
    fn the_person_chooses_a_window_or_an_area_and_a_screen_is_exactly_one() {
        let args = |w| screencapture_args(w, (-1440.0, 0.0, 1440.4, 900.0)).join(" ");
        assert_eq!(args(Want::Window), "-x -t jpg -o -i -W");
        assert_eq!(args(Want::Area), "-x -t jpg -i -s");
        assert_eq!(args(Want::Screen), "-x -t jpg -R-1440,0,1440,900");
    }

    #[test]
    fn a_picture_is_answered_with_its_type_read_from_its_bytes() {
        let jpg = answer(Want::Area, &Outcome::Picture(vec![0xff, 0xd8, 0xff, 0xe0, 1, 2]));
        assert_eq!((jpg["ok"].as_bool(), jpg["mime"].as_str(), jpg["what"].as_str()), (Some(true), Some("image/jpeg"), Some("area")));
        assert_eq!(jpg["data"], "/9j/4AEC");
        assert_eq!(answer(Want::Screen, &Outcome::Picture(b"\x89PNG\r\n\x1a\nrest".to_vec()))["mime"], "image/png");
        for bad in [Vec::new(), b"<html>".to_vec()] {
            assert_eq!(answer(Want::Screen, &Outcome::Picture(bad))["reason"], "failed");
        }
        let mut big = vec![0; MAX_BYTES + 1];
        big[..3].copy_from_slice(&[0xff, 0xd8, 0xff]);
        let big = answer(Want::Screen, &Outcome::Picture(big));
        assert_eq!((big["reason"].as_str(), big.get("data")), (Some("too_large"), None));
    }

    #[test]
    fn no_picture_says_why() {
        for (o, why) in [(Outcome::Cancelled, "cancelled"), (Outcome::NotAllowed, "not_allowed"), (Outcome::Failed, "failed")] {
            assert_eq!(answer(Want::Window, &o), json!({ "ok": false, "what": "window", "reason": why }));
        }
    }
}
