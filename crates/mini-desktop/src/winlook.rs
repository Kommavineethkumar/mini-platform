//! What makes Mini's windows feel at home on Windows, as plain decisions: no Win32 here, so every system builds and tests
//! them. `win_frame.rs`, `win_start.rs` and `win.rs` do what is decided here.

use crate::window_state::{MonitorRect, WindowState};

// ---------------------------------------------------------------------------------------------- icons

/// The Windows icon with every small size drawn for its own pixels (`assets/brand/build_icons.py`).
pub const MINI_ICO: &[u8] = include_bytes!("../../../assets/brand/mini.ico");

/// The side in pixels of a small icon (title bar, notification area) at a display's dpi: 16 at 100 %, 20 at 125 %, 24 at 150 %.
pub fn small_icon_side(dpi: u32) -> u32 {
    (16 * dpi.clamp(96, 768) + 48) / 96
}

/// The side in pixels of a large icon (taskbar, Alt+Tab) at a display's dpi: 32 at 100 %.
pub fn large_icon_side(dpi: u32) -> u32 {
    2 * small_icon_side(dpi)
}

/// An icon of exactly `side` pixels from an `.ico` file, as RGBA rows from the top: the size drawn for it when the file has
/// it, else the next larger one averaged down. Windows itself would drop pixels from whatever size it is handed.
/// Only uncompressed 32-bit images are read (every size of Mini's own up to 64 px); `None` when none can serve.
pub fn ico_rgba(ico: &[u8], side: u32) -> Option<Vec<u8>> {
    let u16_at = |at: usize| ico.get(at..at + 2).map(|b| u16::from_le_bytes([b[0], b[1]]));
    let u32_at = |at: usize| ico.get(at..at + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]));
    if side == 0 || u16_at(0)? != 0 || u16_at(2)? != 1 {
        return None;
    }
    let mut best: Option<(u32, usize)> = None;
    for i in 0..usize::from(u16_at(4)?) {
        let entry = 6 + 16 * i;
        let at = u32_at(entry + 12)? as usize;
        // BITMAPINFOHEADER: 40 bytes, one plane, 32 bits, uncompressed. A PNG entry starts with its own signature.
        if u32_at(at)? != 40 || u16_at(at + 14)? != 32 || u32_at(at + 16)? != 0 {
            continue;
        }
        let w = u32_at(at + 4)?;
        let better = match best {
            None => w >= side,
            Some((have, _)) => w >= side && w < have,
        };
        if better && w <= 256 {
            best = Some((w, at));
        }
    }
    let (w, at) = best?;
    let pixels = ico.get(at + 40..at + 40 + (w * w * 4) as usize)?;
    let mut rgba = Vec::with_capacity(pixels.len());
    for row in pixels.chunks_exact((w * 4) as usize).rev() {
        for p in row.as_chunks::<4>().0 {
            rgba.extend_from_slice(&[p[2], p[1], p[0], p[3]]);
        }
    }
    Some(shrink_rgba(&rgba, w, side))
}

/// Shrink a square RGBA image by averaging the area under each new pixel, weighted by how opaque it is, so edges stay
/// smooth and no dark fringe appears. An image that is not larger than `side` comes back as it is.
pub fn shrink_rgba(rgba: &[u8], from: u32, side: u32) -> Vec<u8> {
    if from <= side || side == 0 || rgba.len() != (from * from * 4) as usize {
        return rgba.to_vec();
    }
    let step = f64::from(from) / f64::from(side);
    // How much of source pixel `i` lies under `[lo, hi)`.
    let under = |i: u32, lo: f64, hi: f64| (hi.min(f64::from(i) + 1.0) - lo.max(f64::from(i))).max(0.0);
    let mut out = Vec::with_capacity((side * side * 4) as usize);
    for y in 0..side {
        let (top, bottom) = (f64::from(y) * step, f64::from(y + 1) * step);
        for x in 0..side {
            let (left, right) = (f64::from(x) * step, f64::from(x + 1) * step);
            let (mut colour, mut alpha, mut area) = ([0.0f64; 3], 0.0f64, 0.0f64);
            for sy in top as u32..(bottom.ceil() as u32).min(from) {
                for sx in left as u32..(right.ceil() as u32).min(from) {
                    let weight = under(sy, top, bottom) * under(sx, left, right);
                    let p = &rgba[((sy * from + sx) * 4) as usize..][..4];
                    let a = weight * f64::from(p[3]);
                    for (c, v) in colour.iter_mut().zip(p) {
                        *c += a * f64::from(*v);
                    }
                    alpha += a;
                    area += weight;
                }
            }
            let channel = |c: f64| if alpha > 0.0 { (c / alpha).round() as u8 } else { 0 };
            out.extend_from_slice(&[channel(colour[0]), channel(colour[1]), channel(colour[2]), (alpha / area).round() as u8]);
        }
    }
    out
}

/// The mark on Mini's taskbar button while requests wait for an answer: the notification-area icon's blue dot with a white
/// edge, filling a small icon. Windows puts it in the corner of the button.
pub fn taskbar_mark_rgba(side: u32) -> Vec<u8> {
    let middle = side as f32 / 2.0;
    let (outer, inner) = (middle - 0.5, middle - 0.5 - (side as f32 / 12.0).max(1.0));
    let mut out = Vec::with_capacity((side * side * 4) as usize);
    for y in 0..side {
        for x in 0..side {
            let d = ((x as f32 + 0.5 - middle).powi(2) + (y as f32 + 0.5 - middle).powi(2)).sqrt();
            let blue = (inner - d + 0.5).clamp(0.0, 1.0);
            for c in [10.0f32, 132.0, 255.0] {
                out.push((c * blue + 255.0 * (1.0 - blue)).round() as u8);
            }
            out.push(((outer - d + 0.5).clamp(0.0, 1.0) * 255.0).round() as u8);
        }
    }
    out
}

/// What a screen reader says for that mark. `count` is the Dock badge's text (`glance::dock_badge`): a number or `99+`.
pub fn taskbar_mark_text(count: &str) -> String {
    format!("{count} {} waiting", if count == "1" { "request" } else { "requests" })
}

// ------------------------------------------------------------------------------------------ window size

/// A window's smallest size on a small screen: never more than the room the taskbar leaves. 960 x 600 does not fit a
/// 1366 x 768 laptop at 125 % (1092 x 566 of room), where the bottom of the window would sit under the taskbar.
pub fn fitted_min(min: (f64, f64), room: Option<MonitorRect>) -> (f64, f64) {
    match room {
        Some((_, _, w, h)) if w > 0.0 && h > 0.0 => (min.0.min(w), min.1.min(h)),
        _ => min,
    }
}

/// The same for a window that is being resized, in pixels: `frame` is what the window's invisible edges add to its size.
pub fn fitted_track(min: (i32, i32), room: (i32, i32), frame: (i32, i32)) -> (i32, i32) {
    if room.0 <= 0 || room.1 <= 0 {
        return min;
    }
    (min.0.min(room.0 + frame.0.max(0)), min.1.min(room.1 + frame.1.max(0)))
}

/// A window that has no remembered place (the first start) goes in the middle of the main screen's room and is never
/// larger than it. Windows would otherwise open it at its full default size, past the edges of a small screen.
pub fn placed_first(state: WindowState, room: Option<MonitorRect>) -> WindowState {
    let Some((x, y, w, h)) = room.filter(|r| r.2 > 0.0 && r.3 > 0.0) else { return state };
    if state.x.is_some() && state.y.is_some() {
        return state;
    }
    let (width, height) = (state.width.min(w), state.height.min(h));
    WindowState { width, height, x: Some(x + ((w - width) / 2.0).floor()), y: Some(y + ((h - height) / 2.0).floor()), ..state }
}

// -------------------------------------------------------------------------------------------- top edge

/// What a press on a frameless window's top edge resizes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TopEdge {
    Left,
    Top,
    Right,
}

/// Which part of the top edge `x` is on, for a strip `width` pixels wide whose corners are `corner` pixels each.
pub fn top_edge(x: i32, width: i32, corner: i32) -> TopEdge {
    if x < corner {
        TopEdge::Left
    } else if x >= width - corner {
        TopEdge::Right
    } else {
        TopEdge::Top
    }
}

/// Did a `WM_ACTIVATE` make the window the one in front? (`wparam`: the low word is 0 when it lost the front, the high
/// word is not 0 while it is minimized.)
pub fn activated(wparam: usize) -> bool {
    wparam & 0xffff != 0 && (wparam >> 16) & 0xffff == 0
}

// ----------------------------------------------------------------------------------------- right-click

/// WebView2's own menu entries that belong to a browser, not to an app, by the name WebView2 gives them (the same in
/// every language). Compared without case, since the runtime has changed the case of some.
const BROWSER_MENU_ITEMS: [&str; 22] = [
    "back", "forward", "reload", "refresh", "saveas", "savelinkas", "print", "share", "createqrcode", "webselect", "webcapture", "readaloud",
    "translate", "openlinkinnewtab", "openlinkinnewwindow", "openlinkinprivatewindow", "copylinktohighlight", "addtocollections", "viewpagesource",
    "viewframesource", "inspectelement", "sharelink",
];

/// Is this entry one of a browser's?
pub fn is_browser_menu_item(name: &str) -> bool {
    BROWSER_MENU_ITEMS.contains(&name.to_ascii_lowercase().as_str())
}

/// The right-click menu of Mini's windows and of the apps in them: which of WebView2's entries to take out, last first
/// so that each index still holds while they go. `items` is `(name, is a separator)`. A browser's entries go, and so do
/// separators left at the ends or next to each other. When only separators would be left every entry goes: no menu.
pub fn menu_removals(items: &[(String, bool)]) -> Vec<usize> {
    let mut keep: Vec<usize> = Vec::new();
    for (i, (name, separator)) in items.iter().enumerate() {
        if *separator {
            if keep.last().is_some_and(|last| !items[*last].1) {
                keep.push(i);
            }
        } else if !is_browser_menu_item(name) {
            keep.push(i);
        }
    }
    if keep.last().is_some_and(|last| items[*last].1) {
        keep.pop();
    }
    (0..items.len()).rev().filter(|i| !keep.contains(i)).collect()
}

// ------------------------------------------------------------------------------------ start-up messages

/// Microsoft's page for the WebView2 Runtime.
pub const WEBVIEW2_PAGE: &str = "https://developer.microsoft.com/microsoft-edge/webview2/";

/// The WebView2 Runtime is not installed. The text is for a terminal; [`start_message`] has the window's.
#[derive(Debug)]
pub struct NeedsWebView2;

impl std::fmt::Display for NeedsWebView2 {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "Mini needs the Microsoft Edge WebView2 Runtime, which is not installed on this PC. \
             Install it from {WEBVIEW2_PAGE} (the Evergreen Runtime) and start Mini again. \
             Or run `mini serve` and open the address it prints in a browser."
        )
    }
}

impl std::error::Error for NeedsWebView2 {}

/// The message box shown when Mini cannot start and nobody would see the text it prints.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StartMessage {
    pub text: String,
    /// The page OK opens. With one the box also has Cancel.
    pub link: Option<&'static str>,
}

/// What the host says when another Mini holds the profile (`mini-host/src/lib.rs`).
const PROFILE_IN_USE: &str = "already in use by another Host";

/// What to tell the person when Mini could not start.
pub fn start_message(error: &anyhow::Error) -> StartMessage {
    if error.downcast_ref::<NeedsWebView2>().is_some() {
        return StartMessage {
            text: "Mini cannot open yet.\n\n\
                   It needs the Microsoft Edge WebView2 Runtime, a free part of Windows that is missing on this PC.\n\n\
                   Choose OK to open Microsoft's download page. Get the Evergreen Runtime there, then open Mini again."
                .into(),
            link: Some(WEBVIEW2_PAGE),
        };
    }
    let detail = format!("{error:#}");
    if detail.contains(PROFILE_IN_USE) {
        return StartMessage {
            text: "Mini is already running, but it does not answer.\n\n\
                   Press Ctrl+Shift+Esc to open Task Manager, end Mini there, then open Mini again."
                .into(),
            link: None,
        };
    }
    StartMessage { text: format!("Mini could not open.\n\n{detail}\n\nTry again. If it keeps happening, restart this PC."), link: None }
}

/// Does a failed start get a message box? Not when Mini was started from a terminal, which shows the printed text, and not
/// for a start nobody asked for (at sign-in, or for a standalone app, which has its own message).
pub fn shows_start_message(alone_on_console: bool, args: &[String]) -> bool {
    alone_on_console && !crate::background::background_flag(args.iter().cloned()) && !crate::background::for_own_apps_flag(args.iter().cloned())
}

// ------------------------------------------------------------------------------------- taskbar identity

/// Mini's name for the taskbar and for notifications (`AUMID` in `packaging/windows/mini.nsi`).
pub const AUMID: &str = "dev.mini.Mini";

/// The shortcuts that must carry [`AUMID`]: the installer's Start menu entry, and Mini pinned to the taskbar. One without
/// it is a different program to the taskbar, which would show Mini's window as a second button beside the pinned one.
pub fn shortcuts_to_name(appdata: &std::path::Path) -> [std::path::PathBuf; 2] {
    let microsoft = appdata.join("Microsoft");
    [
        microsoft.join("Windows").join("Start Menu").join("Programs").join("Mini.lnk"),
        microsoft.join("Internet Explorer").join("Quick Launch").join("User Pinned").join("TaskBar").join("Mini.lnk"),
    ]
}

/// Do two paths name the same file, as Windows compares them (no case, either slash, with or without the long-path prefix)?
pub fn same_file(a: &str, b: &str) -> bool {
    let plain = |p: &str| p.strip_prefix(r"\\?\").unwrap_or(p).replace('/', "\\").to_lowercase();
    !a.is_empty() && plain(a) == plain(b)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn icon_sizes_follow_the_display() {
        for (dpi, small, large) in [(96, 16, 32), (120, 20, 40), (144, 24, 48), (168, 28, 56), (192, 32, 64), (0, 16, 32)] {
            assert_eq!((small_icon_side(dpi), large_icon_side(dpi)), (small, large), "{dpi} dpi");
        }
    }

    #[test]
    fn every_size_of_the_icon_is_exact_and_not_empty() {
        for side in [16, 20, 24, 28, 32, 40, 48, 56, 64] {
            let rgba = ico_rgba(MINI_ICO, side).unwrap_or_else(|| panic!("no {side} px icon"));
            assert_eq!(rgba.len() as u32, side * side * 4, "{side}");
            assert!(rgba.chunks(4).any(|p| p[3] == 255) && rgba.chunks(4).any(|p| p[3] < 255), "{side}: a shape on a clear ground");
        }
        assert!(ico_rgba(MINI_ICO, 65).is_none(), "the 256 px image is a PNG, which is not read");
        for broken in [&b""[..], &MINI_ICO[..5], &MINI_ICO[..40], &MINI_ICO[..200], b"\0\0\x02\0\x01\0"] {
            assert!(ico_rgba(broken, 16).is_none(), "{} bytes", broken.len());
        }
    }

    /// The 16 px icon is its own drawing, the right way up and with its colours in the right order: close to the large image
    /// averaged down, which a flipped or blue-for-red one is not.
    #[test]
    fn the_small_icon_is_upright_and_in_its_own_colours() {
        const BIG: &[u8] = include_bytes!("../../../assets/brand/mini-window-128.rgba");
        let small = ico_rgba(MINI_ICO, 32).unwrap();
        let wanted = shrink_rgba(BIG, 128, 32);
        let far = |a: &[u8]| a.iter().zip(&wanted).map(|(x, y)| u64::from(x.abs_diff(*y))).sum::<u64>();
        let flipped: Vec<u8> = small.chunks(32 * 4).rev().flatten().copied().collect();
        let swapped: Vec<u8> = small.chunks(4).flat_map(|p| [p[2], p[1], p[0], p[3]]).collect();
        assert!(far(&small) < far(&flipped), "{} {}", far(&small), far(&flipped));
        assert!(far(&small) < far(&swapped), "{} {}", far(&small), far(&swapped));
    }

    #[test]
    fn shrinking_averages_and_keeps_edges_clean() {
        // Left half opaque red, right half clear black: one pixel is half as opaque and still pure red.
        let rgba = [[255, 0, 0, 255], [0, 0, 0, 0], [255, 0, 0, 255], [0, 0, 0, 0]].concat();
        assert_eq!(shrink_rgba(&rgba, 2, 1), [255, 0, 0, 128]);
        assert_eq!(shrink_rgba(&rgba, 2, 2), rgba);
        let grey = [90u8, 90, 90, 255].repeat(9);
        assert_eq!(shrink_rgba(&grey, 3, 2), [90u8, 90, 90, 255].repeat(4), "a size that does not divide evenly");
    }

    #[test]
    fn the_taskbar_mark_is_a_blue_dot_and_says_how_many_wait() {
        for side in [16u32, 20, 24, 32] {
            let m = taskbar_mark_rgba(side);
            let at = |x: u32, y: u32| &m[((y * side + x) * 4) as usize..][..4];
            assert_eq!(at(side / 2, side / 2), [10, 132, 255, 255], "{side}");
            assert_eq!(at(0, 0)[3], 0, "{side}: round");
            assert!(m.chunks(4).any(|p| p[..3] == [255, 255, 255] && p[3] == 255), "{side}: a white edge");
        }
        assert_eq!([taskbar_mark_text("1"), taskbar_mark_text("3"), taskbar_mark_text("99+")], ["1 request waiting", "3 requests waiting", "99+ requests waiting"]);
    }

    #[test]
    fn the_smallest_size_fits_a_small_laptop() {
        // 1366 x 768 at 125 %, less a 48 px taskbar.
        assert_eq!(fitted_min((960.0, 600.0), Some((0.0, 0.0, 1092.0, 566.0))), (960.0, 566.0));
        assert_eq!(fitted_min((960.0, 600.0), Some((0.0, 0.0, 1920.0, 1032.0))), (960.0, 600.0));
        assert_eq!(fitted_min((960.0, 600.0), None), (960.0, 600.0));
        assert_eq!(fitted_track((1200, 750), (1366, 708), (18, 10)), (1200, 718));
        assert_eq!(fitted_track((1200, 750), (0, 0), (18, 10)), (1200, 750), "a monitor that says nothing");
    }

    #[test]
    fn a_first_start_is_centred_inside_the_screen() {
        let room = Some((0.0, 0.0, 1092.0, 566.0));
        let s = placed_first(WindowState { width: 1280.0, height: 800.0, x: None, y: None, ..WindowState::default() }, room);
        assert_eq!((s.x, s.y, s.width, s.height), (Some(0.0), Some(0.0), 1092.0, 566.0));
        let s = placed_first(WindowState { width: 1000.0, height: 500.0, x: None, y: None, ..WindowState::default() }, Some((100.0, 40.0, 1920.0, 1000.0)));
        assert_eq!((s.x, s.y), (Some(560.0), Some(290.0)));
        let kept = WindowState { x: Some(5.0), y: Some(6.0), ..WindowState::default() };
        assert_eq!(placed_first(kept, room).x, kept.x, "a remembered place is left alone");
    }

    #[test]
    fn the_top_edge_has_corners() {
        assert_eq!([0, 7, 8, 500, 991, 992].map(|x| top_edge(x, 1000, 8)), [TopEdge::Left, TopEdge::Left, TopEdge::Top, TopEdge::Top, TopEdge::Top, TopEdge::Right]);
    }

    #[test]
    fn a_window_is_in_front_only_when_it_is_active_and_not_minimized() {
        assert!(activated(1) && activated(2));
        assert!(!activated(0) && !activated(1 << 16) && !activated((1 << 16) | 1));
    }

    fn menu(items: &[&str]) -> Vec<(String, bool)> {
        items.iter().map(|i| ((*i).to_string(), *i == "-")).collect()
    }

    fn left(items: &[&str]) -> Vec<String> {
        let mut all = menu(items);
        for i in menu_removals(&all) {
            all.remove(i);
        }
        all.into_iter().map(|(n, _)| n).collect()
    }

    #[test]
    fn the_right_click_menu_keeps_text_commands_and_loses_the_browsers() {
        assert_eq!(
            left(&["spelling", "-", "emoji", "-", "undo", "redo", "-", "cut", "copy", "paste", "-", "share", "webCapture", "-", "inspectElement"]),
            ["spelling", "-", "emoji", "-", "undo", "redo", "-", "cut", "copy", "paste"]
        );
        assert_eq!(left(&["copy", "copyLinkToHighlight", "-", "print", "-", "selectAll"]), ["copy", "-", "selectAll"]);
        assert_eq!(left(&["saveImageAs", "copyImage", "-", "createQrCode"]), ["saveImageAs", "copyImage"]);
    }

    #[test]
    fn a_right_click_on_an_empty_part_of_an_app_has_no_menu() {
        let page = menu(&["back", "forward", "reload", "-", "saveAs", "print", "-", "createQRCode", "readAloud", "-", "viewPageSource", "inspectElement"]);
        assert_eq!(menu_removals(&page).len(), page.len());
        assert!(menu_removals(&[]).is_empty());
    }

    #[test]
    fn a_missing_webview2_is_said_plainly_with_the_page_to_get_it() {
        let e = anyhow::Error::from(NeedsWebView2);
        let m = start_message(&e);
        assert_eq!(m.link, Some(WEBVIEW2_PAGE));
        assert!(m.text.contains("Choose OK") && !m.text.contains("http") && !m.text.contains("mini serve"), "{}", m.text);
        assert!(e.to_string().contains(WEBVIEW2_PAGE) && e.to_string().contains("mini serve"), "the terminal text keeps both");
        assert!(start_message(&e.context("starting")).link.is_some());
    }

    #[test]
    fn a_profile_in_use_says_what_to_do_and_anything_else_says_what_happened() {
        assert!(include_str!("../../mini-host/src/lib.rs").contains(PROFILE_IN_USE), "the host's words changed");
        let m = start_message(&anyhow::anyhow!("This Mini profile is already in use by another Host: C:\\x").context("starting the Mini host"));
        assert!(m.text.starts_with("Mini is already running") && m.link.is_none());
        let m = start_message(&anyhow::anyhow!("no graphics").context("opening the window"));
        assert!(m.text.contains("opening the window: no graphics"), "{}", m.text);
        assert!(!m.text.contains('\u{2014}'));
    }

    #[test]
    fn only_a_start_the_person_made_and_cannot_read_gets_a_box() {
        let args = |a: &[&str]| a.iter().map(|s| (*s).to_string()).collect::<Vec<_>>();
        assert!(shows_start_message(true, &args(&["mini.exe"])));
        assert!(!shows_start_message(false, &args(&["mini.exe"])));
        assert!(!shows_start_message(true, &args(&["mini.exe", "--background"])));
        assert!(!shows_start_message(true, &args(&["mini.exe", "--for-own-apps"])));
    }

    #[test]
    fn the_taskbar_name_is_the_installers() {
        assert!(include_str!("../../../packaging/windows/mini.nsi").contains(&format!("!define AUMID \"{AUMID}\"")));
        let [start, pinned] = shortcuts_to_name(std::path::Path::new("A"));
        assert!(start.ends_with("Start Menu/Programs/Mini.lnk") && pinned.ends_with("User Pinned/TaskBar/Mini.lnk"));
        assert!(same_file(r"C:\Mini\mini.exe", r"\\?\c:/mini/MINI.EXE") && !same_file("", "") && !same_file("a", "b"));
    }
}
