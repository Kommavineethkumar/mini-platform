//! Windows: the screens are copied once, and the person chooses on that copy. The copy lies over every screen, darker, and what is
//! chosen shows as it was. Escape, a right click or going to another app gives up. A window that asks Windows to keep it out of
//! pictures stays out: it is black here too.

use super::pick::{self, Pixels, Rect};
use super::{Outcome, Screen, Want, GIVE_UP};
use std::cell::{Cell, RefCell};
use std::rc::Rc;
use windows::core::{w, Result, BOOL};
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS};
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::Input::KeyboardAndMouse::{RegisterHotKey, ReleaseCapture, SetCapture, UnregisterHotKey, HOT_KEY_MODIFIERS, VK_ESCAPE};
use windows::Win32::UI::WindowsAndMessaging::*;

/// How thick the line around the choice is, and its colour (0x00BBGGRR): the blue of Mini's box.
const LINE: i32 = 2;
const LINE_COLOUR: COLORREF = COLORREF(0x00ff_7a0a);

/// Blocks until there is a picture or the person gave up. Never on the main thread.
pub fn picture(want: Want, screen: Screen) -> Result<Outcome> {
    let part = match want {
        Want::Screen => pick::monitor_for(&monitors(), screen),
        _ => Some(all_screens()),
    };
    let Some(at) = part.filter(|r| r.width() > 0 && r.height() > 0) else { return Ok(Outcome::Failed) };
    let windows = if want == Want::Window { windows_on_screen() } else { Vec::new() };
    let (canvas, pixels) = copy(at)?;
    let chosen = if want == Want::Screen { Some(at) } else { choose(want, canvas, &pixels, windows)? };
    Ok(match chosen {
        Some(r) => pixels.png(&r).map_or(Outcome::Failed, Outcome::Picture),
        None => Outcome::Cancelled,
    })
}

fn all_screens() -> Rect {
    // SAFETY: plain reads of the system's numbers.
    unsafe {
        let (x, y) = (GetSystemMetrics(SM_XVIRTUALSCREEN), GetSystemMetrics(SM_YVIRTUALSCREEN));
        Rect::new(x, y, x + GetSystemMetrics(SM_CXVIRTUALSCREEN), y + GetSystemMetrics(SM_CYVIRTUALSCREEN))
    }
}

fn from_rect(r: RECT) -> Rect {
    Rect::new(r.left, r.top, r.right, r.bottom)
}

fn monitors() -> Vec<pick::Monitor> {
    unsafe extern "system" fn each(m: HMONITOR, _: HDC, r: *mut RECT, list: LPARAM) -> BOOL {
        // SAFETY: `list` is the Vec below, alive for the whole call, and `r` is the system's.
        unsafe {
            let (mut x, mut y) = (96, 96);
            let _ = GetDpiForMonitor(m, MDT_EFFECTIVE_DPI, &mut x, &mut y);
            (*(list.0 as *mut Vec<pick::Monitor>)).push((from_rect(*r), f64::from(x) / 96.0));
        }
        true.into()
    }
    let mut list: Vec<pick::Monitor> = Vec::new();
    // SAFETY: `list` outlives the call, which ends before it returns.
    let _ = unsafe { EnumDisplayMonitors(None, None, Some(each), LPARAM(&raw mut list as isize)) };
    list
}

/// The windows the person can see, the front one first.
fn windows_on_screen() -> Vec<Rect> {
    unsafe extern "system" fn each(h: HWND, list: LPARAM) -> BOOL {
        // SAFETY: `list` is the Vec below, alive for the whole call; every other pointer is to a local of the size given.
        unsafe {
            let mut cloaked = 0u32;
            let _ = DwmGetWindowAttribute(h, DWMWA_CLOAKED, (&raw mut cloaked).cast(), 4);
            // A window that lets clicks through is an overlay, not something to point at.
            let through = GetWindowLongW(h, GWL_EXSTYLE) as u32 & WS_EX_TRANSPARENT.0 != 0;
            if IsWindowVisible(h).as_bool() && !IsIconic(h).as_bool() && cloaked == 0 && !through {
                let mut r = RECT::default();
                // The frame as drawn; GetWindowRect also counts the invisible edges around it.
                if DwmGetWindowAttribute(h, DWMWA_EXTENDED_FRAME_BOUNDS, (&raw mut r).cast(), size_of::<RECT>() as u32).is_ok() || GetWindowRect(h, &mut r).is_ok() {
                    let r = from_rect(r);
                    if r.width() >= pick::LEAST && r.height() >= pick::LEAST {
                        (*(list.0 as *mut Vec<Rect>)).push(r);
                    }
                }
            }
        }
        true.into()
    }
    let mut list: Vec<Rect> = Vec::new();
    // SAFETY: `list` outlives the call, which ends before it returns.
    let _ = unsafe { EnumWindows(Some(each), LPARAM(&raw mut list as isize)) };
    list
}

/// A picture in memory that Windows can draw from.
struct Canvas {
    dc: HDC,
    bitmap: HBITMAP,
    before: HGDIOBJ,
    bits: *mut u8,
    len: usize,
}

impl Canvas {
    fn new(width: i32, height: i32) -> Result<Canvas> {
        // SAFETY: the bitmap is top-down, 32 bits a pixel, so its memory is width * height * 4 bytes and lives until `drop`.
        unsafe {
            let info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: width, biHeight: -height, biPlanes: 1, biBitCount: 32, biCompression: BI_RGB.0, ..Default::default() },
                ..Default::default()
            };
            let mut bits = std::ptr::null_mut();
            let bitmap = CreateDIBSection(None, &info, DIB_RGB_COLORS, &mut bits, None, 0)?;
            let dc = CreateCompatibleDC(None);
            let before = SelectObject(dc, bitmap.into());
            Ok(Canvas { dc, bitmap, before, bits: bits.cast(), len: width as usize * height as usize * 4 })
        }
    }

    fn pixels(&mut self) -> &mut [u8] {
        // SAFETY: see `new`; `&mut self` keeps it to one reader or writer, and GdiFlush ends what Windows still draws.
        unsafe {
            let _ = GdiFlush();
            std::slice::from_raw_parts_mut(self.bits, self.len)
        }
    }
}

impl Drop for Canvas {
    fn drop(&mut self) {
        // SAFETY: made in `new`, and nothing else holds them.
        unsafe {
            SelectObject(self.dc, self.before);
            let _ = DeleteObject(self.bitmap.into());
            let _ = DeleteDC(self.dc);
        }
    }
}

fn copy(at: Rect) -> Result<(Canvas, Pixels)> {
    let mut canvas = Canvas::new(at.width(), at.height())?;
    // SAFETY: the screen's DC is given back whatever the copy does.
    unsafe {
        let screen = GetDC(None);
        let copied = BitBlt(canvas.dc, 0, 0, at.width(), at.height(), Some(screen), at.left, at.top, SRCCOPY);
        ReleaseDC(None, screen);
        copied?;
    }
    let bgrx = canvas.pixels().to_vec();
    Ok((canvas, Pixels { at, bgrx }))
}

/// What the person is choosing on. One at a time, on the thread that asked.
struct Choosing {
    want: Want,
    all: Rect,
    bright: Canvas,
    dim: Canvas,
    windows: Vec<Rect>,
    from: Cell<Option<(i32, i32)>>,
    shown: Cell<Option<Rect>>,
    chosen: Cell<Option<Rect>>,
}

thread_local! {
    static CHOOSING: RefCell<Option<Rc<Choosing>>> = const { RefCell::new(None) };
}

const ESCAPE: i32 = 1;
const TIME_UP: usize = 1;

fn choose(want: Want, bright: Canvas, pixels: &Pixels, windows: Vec<Rect>) -> Result<Option<Rect>> {
    let all = pixels.at;
    let mut dim = Canvas::new(all.width(), all.height())?;
    dim.pixels().copy_from_slice(&pick::dimmed(&pixels.bgrx));
    let state = Rc::new(Choosing { want, all, bright, dim, windows, from: Cell::default(), shown: Cell::default(), chosen: Cell::default() });
    CHOOSING.set(Some(state.clone()));
    let ran = run(&state);
    CHOOSING.set(None);
    ran.map(|()| state.chosen.get())
}

fn run(state: &Choosing) -> Result<()> {
    let all = state.all;
    // SAFETY: the window, its timer and its key live on this thread and are gone before the function returns.
    unsafe {
        let module = GetModuleHandleW(None)?.into();
        let class = WNDCLASSW { lpfnWndProc: Some(on_message), hInstance: module, hCursor: LoadCursorW(None, if state.want == Want::Area { IDC_CROSS } else { IDC_HAND })?, lpszClassName: w!("MiniScreenPicture"), ..Default::default() };
        // Registered once; the pointer's shape differs per ask, so an older one is let go first.
        let _ = UnregisterClassW(class.lpszClassName, Some(module));
        RegisterClassW(&class);
        let hwnd = CreateWindowExW(WS_EX_TOPMOST | WS_EX_TOOLWINDOW, class.lpszClassName, w!("Mini"), WS_POPUP, all.left, all.top, all.width(), all.height(), None, None, Some(module), None)?;
        // Escape works even where Windows keeps the keyboard with the app in front.
        let key = RegisterHotKey(Some(hwnd), ESCAPE, HOT_KEY_MODIFIERS(0), u32::from(VK_ESCAPE.0)).is_ok();
        SetTimer(Some(hwnd), TIME_UP, GIVE_UP.as_millis() as u32, None);
        let _ = ShowWindow(hwnd, SW_SHOW);
        let _ = SetForegroundWindow(hwnd);
        if state.want == Want::Window {
            let mut p = Default::default();
            if GetCursorPos(&mut p).is_ok() {
                show(hwnd, state, pick::window_at(&state.windows, (p.x, p.y), &all));
            }
        }
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        if key {
            let _ = UnregisterHotKey(Some(hwnd), ESCAPE);
        }
        let _ = DestroyWindow(hwnd);
        let _ = UnregisterClassW(class.lpszClassName, Some(module));
    }
    Ok(())
}

/// Show `next` as chosen, and draw again only where that changes something.
unsafe fn show(hwnd: HWND, state: &Choosing, next: Option<Rect>) {
    let last = state.shown.replace(next);
    if last == next {
        return;
    }
    for r in [last, next].into_iter().flatten() {
        let (x, y) = (state.all.left, state.all.top);
        let area = RECT { left: r.left - x - LINE, top: r.top - y - LINE, right: r.right - x + LINE, bottom: r.bottom - y + LINE };
        // SAFETY: `area` is a local, read during the call.
        let _ = unsafe { InvalidateRect(Some(hwnd), Some(&area), false) };
    }
}

unsafe extern "system" fn on_message(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    let Some(state) = CHOOSING.with_borrow(Clone::clone) else {
        // SAFETY: what Windows gave, handed back to it.
        return unsafe { DefWindowProcW(hwnd, msg, wp, lp) };
    };
    // The pointer's place in the window, which can be left of or above the main screen's corner.
    let at = (state.all.left + i32::from(lp.0 as u16 as i16), state.all.top + i32::from((lp.0 >> 16) as u16 as i16));
    // SAFETY: every call is about this thread's own window.
    unsafe {
        match msg {
            WM_LBUTTONDOWN => {
                state.from.set(Some(at));
                SetCapture(hwnd);
            }
            WM_MOUSEMOVE => match (state.want, state.from.get()) {
                (Want::Window, _) => show(hwnd, &state, pick::window_at(&state.windows, at, &state.all)),
                (_, Some(from)) => show(hwnd, &state, pick::drawn(from, at, &state.all)),
                _ => {}
            },
            WM_LBUTTONUP => {
                let Some(from) = state.from.take() else { return LRESULT(0) };
                let _ = ReleaseCapture();
                let chosen = if state.want == Want::Window { pick::window_at(&state.windows, at, &state.all) } else { pick::drawn(from, at, &state.all) };
                show(hwnd, &state, chosen);
                if chosen.is_some() {
                    state.chosen.set(chosen);
                    PostQuitMessage(0);
                }
            }
            WM_RBUTTONUP | WM_HOTKEY | WM_TIMER | WM_CLOSE | WM_DISPLAYCHANGE => PostQuitMessage(0),
            WM_KEYDOWN if wp.0 == usize::from(VK_ESCAPE.0) => PostQuitMessage(0),
            // Alt+Tab: the person went elsewhere, and the copy must not stay over it.
            WM_ACTIVATE if wp.0 as u32 & 0xffff == WA_INACTIVE => PostQuitMessage(0),
            WM_ERASEBKGND => return LRESULT(1),
            WM_PAINT => paint(hwnd, &state),
            _ => return DefWindowProcW(hwnd, msg, wp, lp),
        }
    }
    LRESULT(0)
}

unsafe fn paint(hwnd: HWND, state: &Choosing) {
    // SAFETY: everything made here is let go of here, and both canvases are as large as the window.
    unsafe {
        let mut ps = PAINTSTRUCT::default();
        let dc = BeginPaint(hwnd, &mut ps);
        let r = ps.rcPaint;
        let (w, h) = (r.right - r.left, r.bottom - r.top);
        // Put together out of sight, then shown at once, so nothing flickers.
        if let Ok(page) = Canvas::new(w.max(1), h.max(1)) {
            let _ = BitBlt(page.dc, 0, 0, w, h, Some(state.dim.dc), r.left, r.top, SRCCOPY);
            if let Some(c) = state.shown.get() {
                let (x, y) = (c.left - state.all.left, c.top - state.all.top);
                let _ = BitBlt(page.dc, x - r.left, y - r.top, c.width(), c.height(), Some(state.bright.dc), x, y, SRCCOPY);
                let line = CreateSolidBrush(LINE_COLOUR);
                for i in 0..LINE {
                    let edge = RECT { left: x - r.left - i, top: y - r.top - i, right: x - r.left + c.width() + i, bottom: y - r.top + c.height() + i };
                    FrameRect(page.dc, &edge, line);
                }
                let _ = DeleteObject(line.into());
            }
            let _ = BitBlt(dc, r.left, r.top, w, h, Some(page.dc), 0, 0, SRCCOPY);
        }
        let _ = EndPaint(hwnd, &ps);
    }
}
