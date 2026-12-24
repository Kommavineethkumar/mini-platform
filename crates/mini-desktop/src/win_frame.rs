//! Windows: the frame of Mini's own windows, for what tao does not do for a window whose whole inside is a web view.
//!
//! * **Which window is in front.** tao's `Focused` follows the keyboard, and the keyboard is in the WebView2 child from the
//!   first moment: tao then says "not focused" for the window the person is typing in, and says nothing at all when they
//!   go to another program. [`attach`] listens to `WM_ACTIVATE` instead, which is about the window.
//! * **The top edge.** A frameless window keeps Windows' own left, right and bottom resize edges (they are outside what is
//!   drawn), but its top edge is inside, under the web view, which takes the press. A see-through strip over it gives
//!   the edge back.
//! * **The smallest size** never exceeds the screen it is on (`winlook::fitted_track`).
//! * **Icons** in the sizes the display needs, redrawn when the window moves to another display.
//!
//! Everything runs on the thread that made the window. The decisions are in `winlook.rs`.

use crate::window_state::MonitorRect;
use crate::winlook;
use std::cell::{Cell, RefCell};
use std::rc::Rc;
use tao::monitor::MonitorHandle;
use tao::platform::windows::{MonitorHandleExtWindows as _, WindowExtWindows as _};
use tao::window::{Icon, Window};
use windows::core::{w, HSTRING};
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromPoint, MonitorFromWindow, ScreenToClient, HMONITOR, MONITORINFO, MONITOR_DEFAULTTONEAREST, MONITOR_DEFAULTTOPRIMARY};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, GetDpiForWindow, GetSystemMetricsForDpi, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::Input::KeyboardAndMouse::ReleaseCapture;
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};
use windows::Win32::UI::Shell::{DefSubclassProc, ITaskbarList3, RemoveWindowSubclass, SetWindowSubclass, TaskbarList};
use windows::Win32::UI::WindowsAndMessaging::*;

const SUBCLASS: usize = 0x4d69_6e69;

struct Frame {
    on_active: Box<dyn Fn(bool)>,
    /// The strip over the top edge, for a window without a native frame; null when it has none.
    top: Cell<HWND>,
}

fn hwnd_of(window: &Window) -> HWND {
    HWND(window.hwnd() as *mut _)
}

/// The dpi of the display a window is on (96 at 100 %).
pub fn dpi_of(window: &Window) -> u32 {
    // SAFETY: a getter; 0 for a window that is gone.
    unsafe { GetDpiForWindow(hwnd_of(window)) }.max(96)
}

/// Is this the window in front? The web view inside it has the keyboard, so tao's `is_focused` cannot say.
pub fn in_front(window: &Window) -> bool {
    // SAFETY: a getter.
    unsafe { GetForegroundWindow() == hwnd_of(window) }
}

/// Look after a window from now until it is destroyed. `on_active` hears each time it comes to the front or leaves it.
/// `top_edge`: the window has no native frame and can be resized, so it needs its top edge back.
pub fn attach(window: &Window, top_edge: bool, on_active: impl Fn(bool) + 'static) {
    let hwnd = hwnd_of(window);
    let frame = Rc::new(Frame { on_active: Box::new(on_active), top: Cell::new(HWND::default()) });
    if top_edge {
        match make_top_edge(hwnd) {
            Ok(strip) => frame.top.set(strip),
            Err(e) => tracing::warn!("this window cannot be resized by its top edge: {e}"),
        }
    }
    let top = frame.top.get();
    let data = Rc::into_raw(frame) as usize;
    // SAFETY: the window lives on this thread; `data` is given back once, on WM_NCDESTROY or right here.
    unsafe {
        if !SetWindowSubclass(hwnd, Some(frame_proc), SUBCLASS, data).as_bool() {
            tracing::warn!("could not follow whether this window is in front");
            drop(Rc::from_raw(data as *const Frame));
            return;
        }
    }
    if !top.is_invalid() {
        place_strip(hwnd, top);
    }
}

unsafe extern "system" fn frame_proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM, _: usize, data: usize) -> LRESULT {
    // SAFETY: `data` is the `Rc` from `attach`, alive until WM_NCDESTROY takes it back below. This message holds a count
    // of its own, so a handler further down that destroys the window cannot free it under us.
    let frame = unsafe {
        Rc::increment_strong_count(data as *const Frame);
        Rc::from_raw(data as *const Frame)
    };
    if msg == WM_NCDESTROY {
        // SAFETY: the last message a window gets: hand back what `attach` leaked.
        unsafe {
            let _ = RemoveWindowSubclass(hwnd, Some(frame_proc), SUBCLASS);
            drop(Rc::from_raw(data as *const Frame));
            return DefSubclassProc(hwnd, msg, wparam, lparam);
        }
    }
    // SAFETY: the message as it came.
    let result = unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) };
    match msg {
        WM_ACTIVATE => (frame.on_active)(winlook::activated(wparam.0)),
        WM_GETMINMAXINFO => {
            // SAFETY: for this message `lparam` is a MINMAXINFO the sender owns.
            let info = unsafe { &mut *(lparam.0 as *mut MINMAXINFO) };
            if let Some(room) = room_of(hwnd) {
                let min = (info.ptMinTrackSize.x, info.ptMinTrackSize.y);
                let (x, y) = winlook::fitted_track(min, (room.right - room.left, room.bottom - room.top), frame_size(hwnd));
                info.ptMinTrackSize = POINT { x, y };
            }
        }
        WM_SIZE | WM_STYLECHANGED | WM_DPICHANGED if !frame.top.get().is_invalid() => place_strip(hwnd, frame.top.get()),
        // A web view was added. wry puts it on top once it exists, which is after this, so look again when that is done.
        WM_PARENTNOTIFY if wparam.0 & 0xffff == WM_CREATE as usize && !frame.top.get().is_invalid() => {
            // SAFETY: a message to this window, on its own thread.
            let _ = unsafe { PostMessageW(Some(hwnd), raise_message(), WPARAM(0), LPARAM(0)) };
        }
        m if m == raise_message() && !frame.top.get().is_invalid() => place_strip(hwnd, frame.top.get()),
        m if m == button_message() => MARK.with(|mark| {
            if let Some(mark) = mark.borrow().as_ref().filter(|mark| mark.window == hwnd) {
                draw_mark(hwnd, Some(mark));
            }
        }),
        _ => {}
    }
    result
}

// ------------------------------------------------------------------------------------------ screens

fn monitor_info(monitor: HMONITOR) -> Option<MONITORINFO> {
    let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
    // SAFETY: a valid out pointer whose size is set.
    unsafe { GetMonitorInfoW(monitor, &mut info) }.as_bool().then_some(info)
}

/// The room on the screen a window is on: all of it but the taskbar.
fn room_of(hwnd: HWND) -> Option<RECT> {
    // SAFETY: a getter; the nearest monitor always exists.
    monitor_info(unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) }).map(|i| i.rcWork)
}

/// The room on a screen, in the logical units windows are placed in. The whole screen when Windows does not say.
pub fn room(monitor: &MonitorHandle) -> MonitorRect {
    let sf = monitor.scale_factor();
    let (p, s) = (monitor.position(), monitor.size());
    let rc = monitor_info(HMONITOR(monitor.hmonitor() as *mut _)).map(|i| i.rcWork).filter(|r| r.right > r.left && r.bottom > r.top);
    let rc = rc.unwrap_or(RECT { left: p.x, top: p.y, right: p.x + s.width as i32, bottom: p.y + s.height as i32 });
    (f64::from(rc.left) / sf, f64::from(rc.top) / sf, f64::from(rc.right - rc.left) / sf, f64::from(rc.bottom - rc.top) / sf)
}

/// What the window's invisible edges add to its size, in pixels.
fn frame_size(hwnd: HWND) -> (i32, i32) {
    let (mut outer, mut inner) = (RECT::default(), RECT::default());
    // SAFETY: getters with valid out pointers.
    if unsafe { GetWindowRect(hwnd, &mut outer).is_err() || GetClientRect(hwnd, &mut inner).is_err() } {
        return (0, 0);
    }
    (outer.right - outer.left - inner.right, outer.bottom - outer.top - inner.bottom)
}

// ----------------------------------------------------------------------------------------- the top edge

/// The strip: a child window over the web view, one step from fully clear so that Windows still gives it the mouse.
fn make_top_edge(parent: HWND) -> windows::core::Result<HWND> {
    // SAFETY: a class registered once per process (a second registration fails and is not needed) and a child window that
    // goes away with its parent.
    unsafe {
        let class = w!("MINI_TOP_EDGE");
        let instance = GetModuleHandleW(None)?;
        RegisterClassW(&WNDCLASSW { lpfnWndProc: Some(strip_proc), hInstance: instance.into(), lpszClassName: class, ..Default::default() });
        let make = |style| CreateWindowExW(style, class, None, WS_CHILD, 0, 0, 0, 0, Some(parent), None, Some(instance.into()), None);
        // A see-through child needs a program that says it knows Windows 10 (`crates/mini/build.rs` does). Without that the strip
        // is an ordinary one that never paints.
        match make(WS_EX_LAYERED | WS_EX_NOACTIVATE) {
            Ok(strip) => {
                SetLayeredWindowAttributes(strip, COLORREF(0), 1, LWA_ALPHA)?;
                Ok(strip)
            }
            Err(_) => make(WS_EX_NOACTIVATE),
        }
    }
}

/// Posted to a window that just got a new child: that one is on top now, so the strip goes back over it.
fn raise_message() -> u32 {
    static ID: std::sync::OnceLock<u32> = std::sync::OnceLock::new();
    // SAFETY: a NUL-terminated name; the same number for every caller.
    *ID.get_or_init(|| unsafe { RegisterWindowMessageW(w!("MiniRaiseTopEdge")) })
}

/// Put the strip along the top of its window, above every web view, or hide it while the window is maximized or full screen.
fn place_strip(hwnd: HWND, strip: HWND) {
    let mut inner = RECT::default();
    // SAFETY: getters and a move of our own child window.
    unsafe {
        let resizable = GetWindowLongW(hwnd, GWL_STYLE) as u32 & WS_THICKFRAME.0 != 0;
        if !resizable || IsZoomed(hwnd).as_bool() || GetClientRect(hwnd, &mut inner).is_err() {
            let _ = ShowWindow(strip, SW_HIDE);
            return;
        }
        let height = GetSystemMetricsForDpi(SM_CYFRAME, GetDpiForWindow(hwnd).max(96)).max(4);
        let _ = SetWindowPos(strip, Some(HWND_TOP), 0, 0, inner.right, height, SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_NOOWNERZORDER);
    }
}

unsafe extern "system" fn strip_proc(strip: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    // SAFETY: messages to a window of ours, on its own thread; the parent outlives its child.
    unsafe {
        match msg {
            WM_NCHITTEST => {
                let mut at = POINT { x: i32::from(lparam.0 as i16), y: i32::from((lparam.0 >> 16) as i16) };
                let mut inner = RECT::default();
                let _ = ScreenToClient(strip, &mut at);
                let _ = GetClientRect(strip, &mut inner);
                LRESULT(match winlook::top_edge(at.x, inner.right, inner.bottom * 2) {
                    winlook::TopEdge::Left => HTTOPLEFT,
                    winlook::TopEdge::Top => HTTOP,
                    winlook::TopEdge::Right => HTTOPRIGHT,
                } as isize)
            }
            // The press belongs to the window the strip is part of: Windows resizes that one (and a double-click on the edge
            // makes it as tall as the screen, as on any other window).
            WM_NCLBUTTONDOWN | WM_NCLBUTTONDBLCLK => {
                if let Ok(parent) = GetParent(strip) {
                    let _ = ReleaseCapture();
                    let _ = PostMessageW(Some(parent), msg, wparam, lparam);
                }
                LRESULT(0)
            }
            WM_MOUSEACTIVATE => LRESULT(MA_NOACTIVATE as isize),
            // Never the keyboard's: a click here must not take it from the web view.
            _ => DefWindowProcW(strip, msg, wparam, lparam),
        }
    }
}

// ----------------------------------------------------------------------------------------------- icons

fn icon(rgba: Vec<u8>, side: u32) -> Option<Icon> {
    Icon::from_rgba(rgba, side, side).ok()
}

/// Mini's icon for the title bar and the taskbar, each in the size the window's display draws it.
pub fn set_mini_icons(window: &Window) {
    let dpi = dpi_of(window);
    let sized = |side: u32| winlook::ico_rgba(winlook::MINI_ICO, side).and_then(|rgba| icon(rgba, side));
    if let Some(small) = sized(winlook::small_icon_side(dpi)) {
        window.set_window_icon(Some(small));
    }
    if let Some(large) = sized(winlook::large_icon_side(dpi)) {
        window.set_taskbar_icon(Some(large));
    }
}

/// The same for a standalone app, whose icon is one square RGBA image `from` pixels wide.
pub fn set_app_icons(window: &Window, rgba: &[u8], from: u32) {
    let dpi = dpi_of(window);
    let sized = |side: u32| icon(winlook::shrink_rgba(rgba, from, side), side.min(from));
    window.set_window_icon(sized(winlook::small_icon_side(dpi)));
    window.set_taskbar_icon(sized(winlook::large_icon_side(dpi)));
}

// ------------------------------------------------------------------------------------- the taskbar mark

struct Mark {
    window: HWND,
    icon: HICON,
    says: String,
}

impl Drop for Mark {
    fn drop(&mut self) {
        // SAFETY: an icon this module made, which the taskbar has its own copy of.
        let _ = unsafe { DestroyIcon(self.icon) };
    }
}

thread_local! {
    /// The mark on the main window's taskbar button, kept to draw it again when Windows makes the button anew.
    static MARK: RefCell<Option<Mark>> = const { RefCell::new(None) };
}

/// Show on this window's taskbar button that `count` requests wait, or take the mark away.
pub fn set_taskbar_mark(window: &Window, count: Option<&str>) {
    let hwnd = hwnd_of(window);
    let side = winlook::small_icon_side(dpi_of(window));
    let mark = count.and_then(|count| {
        let mut bgra = winlook::taskbar_mark_rgba(side);
        for p in bgra.as_chunks_mut::<4>().0 {
            p.swap(0, 2);
        }
        // SAFETY: both buffers hold the image whose size is given (the mask one bit per pixel, whole words a row).
        let mask = vec![0u8; (side.div_ceil(16) * 2 * side) as usize];
        let icon = unsafe { CreateIcon(None, side as i32, side as i32, 1, 32, mask.as_ptr(), bgra.as_ptr()) }.ok()?;
        Some(Mark { window: hwnd, icon, says: winlook::taskbar_mark_text(count) })
    });
    draw_mark(hwnd, mark.as_ref());
    MARK.with(|m| *m.borrow_mut() = mark);
}

fn draw_mark(hwnd: HWND, mark: Option<&Mark>) {
    // SAFETY: COM on the thread tao set it up on; the icon and the text outlive the call.
    let drawn = unsafe {
        CoCreateInstance::<_, ITaskbarList3>(&TaskbarList, None, CLSCTX_INPROC_SERVER).and_then(|bar| {
            bar.HrInit()?;
            match mark {
                Some(m) => bar.SetOverlayIcon(hwnd, m.icon, &HSTRING::from(m.says.as_str())),
                None => bar.SetOverlayIcon(hwnd, HICON::default(), None),
            }
        })
    };
    if let Err(e) = drawn {
        tracing::debug!("the taskbar button did not take its mark: {e}");
    }
}

/// Sent to a window when its taskbar button exists: the first time it is shown, and again when the taskbar restarts.
fn button_message() -> u32 {
    static ID: std::sync::OnceLock<u32> = std::sync::OnceLock::new();
    // SAFETY: a NUL-terminated name.
    *ID.get_or_init(|| unsafe { RegisterWindowMessageW(w!("TaskbarButtonCreated")) })
}

/// The size of a notification-area icon now: Windows draws them in the small icon size of the main display.
pub fn tray_icon_side() -> u32 {
    let (mut x, mut y) = (96, 96);
    // SAFETY: getters. The main display always holds the point 0, 0.
    let _ = unsafe { GetDpiForMonitor(MonitorFromPoint(POINT::default(), MONITOR_DEFAULTTOPRIMARY), MDT_EFFECTIVE_DPI, &mut x, &mut y) };
    winlook::small_icon_side(x)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tao::dpi::{LogicalSize, PhysicalSize};
    use tao::event_loop::{EventLoop, EventLoopBuilder};
    use tao::platform::windows::EventLoopBuilderExtWindows as _;
    use tao::window::WindowBuilder;

    fn frameless(min: (f64, f64)) -> (EventLoop<()>, Window) {
        let events = EventLoopBuilder::new().with_any_thread(true).build();
        let wb = WindowBuilder::new().with_inner_size(LogicalSize::new(700.0, 500.0)).with_min_inner_size(LogicalSize::new(min.0, min.1)).with_visible(false);
        let window = crate::titlebar::TitleBar::Frameless.apply(wb).build(&events).expect("a window");
        (events, window)
    }

    fn strip_of(window: &Window) -> HWND {
        // SAFETY: a getter.
        unsafe { FindWindowExW(Some(hwnd_of(window)), None, w!("MINI_TOP_EDGE"), None) }.expect("the strip")
    }

    #[test]
    fn the_window_in_front_is_told_from_its_activation() {
        let (_events, window) = frameless((300.0, 200.0));
        let heard: Rc<RefCell<Vec<bool>>> = Rc::default();
        let sink = heard.clone();
        attach(&window, true, move |on| sink.borrow_mut().push(on));
        // The last word is what counts: a new window may also be brought to the front by the desktop itself.
        for (wparam, on) in [(1usize, true), (0, false), (2, true), ((1 << 16) | 1, false), (1, true)] {
            // SAFETY: a message to our own window.
            unsafe { SendMessageW(hwnd_of(&window), WM_ACTIVATE, Some(WPARAM(wparam)), Some(LPARAM(0))) };
            assert_eq!(heard.borrow().last(), Some(&on), "{wparam:#x}");
        }
        // The keyboard going to a web view inside the window is not the window leaving the front.
        let before = heard.borrow().len();
        unsafe { SendMessageW(hwnd_of(&window), WM_KILLFOCUS, None, None) };
        assert_eq!((heard.borrow().len(), heard.borrow().last()), (before, Some(&true)));
    }

    #[test]
    fn the_top_edge_lies_over_the_window_and_goes_while_it_is_maximized() {
        let (_events, window) = frameless((300.0, 200.0));
        attach(&window, true, |_| {});
        window.set_visible(true);
        let strip = strip_of(&window);
        let mut rect = RECT::default();
        // SAFETY: getters and messages to our own windows.
        unsafe {
            GetClientRect(strip, &mut rect).unwrap();
            assert_eq!(rect.right as u32, window.inner_size().width, "as wide as the window");
            assert!((4..=16).contains(&rect.bottom), "{}", rect.bottom);
            assert_eq!(GetTopWindow(Some(hwnd_of(&window))).unwrap(), strip, "above the web views");
            let mut at = POINT { x: 350, y: 1 };
            let _ = windows::Win32::Graphics::Gdi::ClientToScreen(strip, &mut at);
            let point = LPARAM(((at.y as u16 as isize) << 16) | at.x as u16 as isize);
            assert_eq!(SendMessageW(strip, WM_NCHITTEST, None, Some(point)).0, HTTOP as isize);
            let corner = LPARAM(((at.y as u16 as isize) << 16) | (at.x - 350) as u16 as isize);
            assert_eq!(SendMessageW(strip, WM_NCHITTEST, None, Some(corner)).0, HTTOPLEFT as isize);
            window.set_inner_size(PhysicalSize::new(620, 400));
            GetClientRect(strip, &mut rect).unwrap();
            assert_eq!(rect.right as u32, window.inner_size().width, "follows a resize");
            window.set_maximized(true);
            assert!(!IsWindowVisible(strip).as_bool(), "nothing to resize while maximized");
            window.set_maximized(false);
            assert!(IsWindowVisible(strip).as_bool());
        }
    }

    #[test]
    fn the_top_edge_comes_back_over_a_web_view_that_is_added_later() {
        let (_events, window) = frameless((300.0, 200.0));
        attach(&window, true, |_| {});
        window.set_visible(true);
        let (hwnd, strip) = (hwnd_of(&window), strip_of(&window));
        // SAFETY: plain windows and messages of our own.
        unsafe {
            let child = CreateWindowExW(Default::default(), w!("STATIC"), None, WS_CHILD | WS_VISIBLE, 0, 0, 700, 500, Some(hwnd), None, None, None).unwrap();
            SetWindowPos(child, Some(HWND_TOP), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE).unwrap();
            assert_eq!(GetTopWindow(Some(hwnd)).unwrap(), child, "as wry leaves it");
            let mut msg = MSG::default();
            while PeekMessageW(&mut msg, Some(hwnd), 0, 0, PM_REMOVE).as_bool() {
                DispatchMessageW(&msg);
            }
            assert_eq!(GetTopWindow(Some(hwnd)).unwrap(), strip);
        }
    }

    /// Before the web view is there, and beside it while a resize is ahead of it, the window shows the shell's own colour.
    #[test]
    fn the_window_itself_has_the_shells_colour() {
        use windows::Win32::Graphics::Gdi::{GetDC, GetPixel, ReleaseDC};
        let (_events, window) = frameless((300.0, 200.0));
        <crate::platform::Current as crate::platform::Backend>::window_ground(&window, [24, 24, 28]);
        window.set_visible(true);
        // SAFETY: the window's own device context, given back.
        let pixel = unsafe {
            let dc = GetDC(Some(hwnd_of(&window)));
            SendMessageW(hwnd_of(&window), WM_ERASEBKGND, Some(WPARAM(dc.0 as usize)), None);
            let pixel = GetPixel(dc, 40, 40);
            ReleaseDC(Some(hwnd_of(&window)), dc);
            pixel
        };
        assert_eq!(pixel.0, 24 | (24 << 8) | (28 << 16), "{:#x}", pixel.0);
    }

    #[test]
    fn a_window_can_be_made_to_fit_its_screen() {
        // The test display is 1400 x 900: a minimum of 3000 x 2000 cannot be kept there.
        let (_events, window) = frameless((3000.0, 2000.0));
        attach(&window, true, |_| {});
        let mut info = MINMAXINFO::default();
        // SAFETY: a message to our own window with a structure we own.
        unsafe { SendMessageW(hwnd_of(&window), WM_GETMINMAXINFO, None, Some(LPARAM(&mut info as *mut _ as isize))) };
        let room = room_of(hwnd_of(&window)).unwrap();
        let (fw, fh) = frame_size(hwnd_of(&window));
        assert_eq!((info.ptMinTrackSize.x, info.ptMinTrackSize.y), (room.right - room.left + fw, room.bottom - room.top + fh));
    }

    #[test]
    fn both_icons_are_the_size_the_display_draws() {
        let (_events, window) = frameless((300.0, 200.0));
        set_mini_icons(&window);
        let side = |which: u32| {
            let mut info = ICONINFO::default();
            let mut bitmap = windows::Win32::Graphics::Gdi::BITMAP::default();
            // SAFETY: getters on the icon the window just got; the bitmaps end with the test process.
            unsafe {
                let icon = SendMessageW(hwnd_of(&window), WM_GETICON, Some(WPARAM(which as usize)), None);
                assert_ne!(icon.0, 0, "icon {which}");
                GetIconInfo(HICON(icon.0 as *mut _), &mut info).unwrap();
                windows::Win32::Graphics::Gdi::GetObjectW(info.hbmColor.into(), std::mem::size_of_val(&bitmap) as i32, Some(&mut bitmap as *mut _ as *mut _));
            }
            bitmap.bmWidth as u32
        };
        let dpi = dpi_of(&window);
        assert_eq!((side(ICON_SMALL), side(ICON_BIG)), (winlook::small_icon_side(dpi), winlook::large_icon_side(dpi)));
        assert!([16, 20, 24, 28, 32, 40, 48].contains(&tray_icon_side()));
    }

    #[test]
    fn the_taskbar_mark_is_kept_for_the_next_button_and_taken_away() {
        let (_events, window) = frameless((300.0, 200.0));
        attach(&window, true, |_| {});
        let kept = || MARK.with(|m| m.borrow().as_ref().map(|m| m.says.clone()));
        set_taskbar_mark(&window, Some("3"));
        assert_eq!(kept().as_deref(), Some("3 requests waiting"));
        // SAFETY: a message to our own window.
        unsafe { SendMessageW(hwnd_of(&window), button_message(), None, None) };
        set_taskbar_mark(&window, None);
        assert_eq!(kept(), None);
    }

    #[test]
    fn a_screens_room_is_inside_the_screen() {
        let (_events, window) = frameless((300.0, 200.0));
        let m = window.primary_monitor().or_else(|| window.available_monitors().next()).expect("a monitor");
        let (_, _, w, h) = room(&m);
        let size = m.size().to_logical::<f64>(m.scale_factor());
        assert!(w > 0.0 && w <= size.width && h > 0.0 && h <= size.height, "{w} x {h} in {size:?}");
    }

    /// A person's hand on a real window, with a child over the whole of it as the web view is. Moves the mouse, so it runs
    /// only when asked: `cargo test -p mini-desktop --lib --target x86_64-pc-windows-gnu -- --ignored hand` (Windows, or Wine
    /// under Xvfb).
    #[test]
    #[ignore = "moves the mouse on the desktop it runs on"]
    fn by_hand_the_top_edge_resizes_and_the_front_is_known_while_a_child_has_the_keyboard() {
        use std::time::{Duration, Instant};
        use tao::event::{Event, StartCause, WindowEvent};
        use tao::event_loop::ControlFlow;
        use tao::platform::run_return::EventLoopExtRunReturn as _;
        use windows::Win32::UI::Input::KeyboardAndMouse::{mouse_event, SetFocus, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP};

        let (mut events, window) = frameless((300.0, 200.0));
        window.set_outer_position(tao::dpi::PhysicalPosition::new(200, 200));
        let heard: Rc<RefCell<Vec<bool>>> = Rc::default();
        let sink = heard.clone();
        attach(&window, std::env::var_os("MINI_TEST_NO_TOP_EDGE").is_none(), move |on| sink.borrow_mut().push(on));
        // The web view: a child as large as the window, which takes the keyboard, below the strip.
        let size = window.inner_size();
        // SAFETY: a plain child window of our own. SS_NOTIFY (0x100): it takes the mouse, as the web view does.
        let child = unsafe { CreateWindowExW(Default::default(), w!("STATIC"), None, WS_CHILD | WS_VISIBLE | WINDOW_STYLE(0x100), 0, 0, size.width as i32, size.height as i32, Some(hwnd_of(&window)), None, None, None) }.unwrap();
        window.set_visible(true);
        window.set_focus();
        unsafe {
            let _ = SetWindowPos(child, Some(HWND_BOTTOM), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            let _ = SetFocus(Some(child));
        }
        let before = window.inner_size().height;
        let at = window.inner_position().unwrap();
        let handle = window.hwnd();
        let hand = std::thread::spawn(move || {
            let (x, y) = (at.x + 300, at.y + 2);
            let wait = || std::thread::sleep(Duration::from_millis(80));
            // SAFETY: input to the desktop this test was asked to run on.
            unsafe {
                let top = || {
                    let mut rect = RECT::default();
                    let _ = GetWindowRect(HWND(handle as *mut _), &mut rect);
                    rect.top
                };
                let start = top();
                // Wine loses a press now and then while its desktop is still starting: a few tries.
                for _ in 0..4 {
                    std::thread::sleep(Duration::from_millis(500));
                    let _ = SetCursorPos(x, y);
                    wait();
                    mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0);
                    for step in 1..=8 {
                        wait();
                        let _ = SetCursorPos(x, y - step * 10);
                    }
                    wait();
                    mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, 0);
                    wait();
                    if top() != start {
                        break;
                    }
                }
            }
        });
        let until = Instant::now() + Duration::from_secs(8);
        let mut tao_said = Vec::new();
        events.run_return(|event, _, flow| {
            *flow = if Instant::now() >= until { ControlFlow::Exit } else { ControlFlow::WaitUntil(until) };
            if let Event::WindowEvent { event: WindowEvent::Focused(on), .. } = &event {
                tao_said.push(*on);
            }
            let _ = matches!(event, Event::NewEvents(StartCause::Init));
        });
        hand.join().unwrap();
        println!("height {before} -> {}, tao's Focused {tao_said:?}, activation {:?}, tao is_focused {}, in front {}", window.inner_size().height, heard.borrow(), window.is_focused(), in_front(&window));
        assert!(window.inner_size().height >= before + 60, "the top edge moved: {before} -> {}", window.inner_size().height);
        assert_eq!(heard.borrow().last(), Some(&true), "still in front");
        assert!(in_front(&window));
    }
}
