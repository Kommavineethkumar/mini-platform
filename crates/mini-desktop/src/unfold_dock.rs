//! Unfold from the Dock (macOS, lab `labs.unfold`): Mini's opening, started where the person clicked. The desktop goes
//! soft and a warm light wells up along the Dock's edge of the screen, full of rising pollen. The little flower in Mini's
//! tile ducks under that edge, and comes up from behind it large, half the screen tall: the first time it looks round,
//! finds the pointer and blinks. It winds up its petals and lets go; they turn round its still face as it rises, trailing
//! light, to the very middle of the screen. Then it comes at you: its warm centre opens into the window, and the desktop
//! is sharp again. Nothing is drawn over the desktop but light: it is only out of focus.
//!
//! There are two tellings of the one story: in full, the first time (the switch was just turned on, or Unfold itself is
//! new since the last start), and short, every other start, which keeps the size, the light and the turning petals but
//! has Mini there in just over a second.
//!
//! This file is the part that can be tested without a screen: the saved switch, where the Dock tile is, where the
//! flower lands, every frame of the motion, and the steps the event loop takes (open the warm sheet, show the window,
//! close the overlay). The overlay itself (an AppKit window with Core Animation layers) is `unfold_dock_mac.rs`.
//!
//! The page plays its own opening (ui/shell/src/frame/unfold.css: the short telling, in the window) wherever this one
//! does not run: other systems, no Dock tile found, reduced motion, Mini started in full screen or hidden.
//!
//! Geometry is in logical points with a top-left origin (tao's, and Accessibility's): y grows downwards.

use crate::magnet::Rect;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

// ---- The switch, kept for the next start -------------------------------------------------------------------------

/// Mini's own motion setting, as the shell keeps it (`mini.motion`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Motion {
    /// Follow the system's Reduce motion.
    #[default]
    System,
    Full,
    Reduced,
    Off,
}

/// What the shell last said about the opening: the lab's switch, the motion setting and the theme's warm colour
/// (`x-unfold`). Kept in `<profile>/unfold.json`, because the overlay starts before the shell exists.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct Pref {
    pub on: bool,
    #[serde(default)]
    pub motion: Motion,
    #[serde(default)]
    pub warm: Option<[u8; 3]>,
}

/// Which telling of the opening this is. It goes up when the motion itself changes, and the next start then plays it in
/// full once.
pub const EDITION: u32 = 3;

/// Whether this profile has seen this edition in full: a file of its own beside [`Pref`]'s, which the shell rewrites.
pub fn seen(profile: &Path) -> bool {
    std::fs::read_to_string(profile.join("unfold-seen")).ok().and_then(|s| s.trim().parse::<u32>().ok()).is_some_and(|n| n >= EDITION)
}

/// It is being played in full now. A profile that cannot be written plays it in full again: no harm done.
pub fn mark_seen(profile: &Path) {
    let _ = std::fs::write(profile.join("unfold-seen"), EDITION.to_string());
}

/// The mark's warm centre (assets/brand/mini, `#FC9E3D`): the sheet's colour when the theme names none.
pub const MARK_WARM: [u8; 3] = [0xfc, 0x9e, 0x3d];

impl Pref {
    pub fn path(profile: &Path) -> PathBuf {
        profile.join("unfold.json")
    }

    /// The saved switch; off when there is none or it cannot be read.
    pub fn load(profile: &Path) -> Pref {
        std::fs::read(Self::path(profile)).ok().and_then(|b| serde_json::from_slice::<Pref>(&b).ok()).unwrap_or_default()
    }

    pub fn save_with(&self, profile: &Path, saver: &crate::window_state::Saver) {
        saver.save(Self::path(profile), self, "the opening switch");
    }

    /// The shell's message `{"type":"window","op":"unfold","on":true,"motion":"system","warm":"#fc9e3d"}` (warm optional).
    pub fn parse(v: &Value) -> Option<Pref> {
        let on = v.get("on")?.as_bool()?;
        let motion = match v.get("motion").and_then(|m| m.as_str()) {
            None | Some("system") => Motion::System,
            Some("full") => Motion::Full,
            Some("reduced") => Motion::Reduced,
            Some("off") => Motion::Off,
            Some(_) => return None,
        };
        let warm = match v.get("warm") {
            None | Some(Value::Null) => None,
            Some(w) => Some(crate::window_state::Ground::parse_hex(w.as_str()?)?),
        };
        Some(Pref { on, motion, warm })
    }

    /// Whether this start flies from the Dock: the switch is on, and motion is full, or follows a system that does not
    /// ask for reduced motion. (Reduced motion gets the page's still opening in the window instead.)
    pub fn flies(&self, system_reduces_motion: bool) -> bool {
        self.on
            && match self.motion {
                Motion::Full => true,
                Motion::System => !system_reduces_motion,
                Motion::Reduced | Motion::Off => false,
            }
    }
}

// ---- Where Mini's Dock tile is -----------------------------------------------------------------------------------

/// The screen edge the Dock sits on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Edge {
    Bottom,
    Left,
    Right,
}

impl Edge {
    /// The Dock's `orientation` setting.
    pub fn parse(s: Option<&str>) -> Edge {
        match s {
            Some("left") => Edge::Left,
            Some("right") => Edge::Right,
            _ => Edge::Bottom,
        }
    }

    /// The way out of the Dock, towards the middle of the screen (y down).
    pub fn out(self) -> (f64, f64) {
        match self {
            Edge::Bottom => (0.0, -1.0),
            Edge::Left => (1.0, 0.0),
            Edge::Right => (-1.0, 0.0),
        }
    }
}

/// The Dock's own settings (`com.apple.dock`), as far as the tile's place needs them.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct DockPrefs {
    pub edge: Option<Edge>,
    /// `tilesize`: the icons' size in points.
    pub tile: Option<f64>,
    pub autohide: bool,
    /// The bundle ids of the apps kept in the Dock (`persistent-apps`), in order.
    pub pinned: Vec<String>,
    /// How many folders and files are kept on the other side of the divider (`persistent-others`).
    pub others: usize,
    /// `show-recents` (on unless turned off).
    pub show_recents: bool,
    /// The bundle ids in the recent-apps section (`recent-apps`).
    pub recents: Vec<String>,
}

/// The Dock's default icon size, when it does not say.
pub const DEFAULT_TILE: f64 = 48.0;
const FINDER: &str = "com.apple.finder";

/// Where one tile sits along the Dock, counted in tiles and dividers, and how long the Dock is in the same counts.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Slot {
    pub before: f64,
    pub dividers_before: f64,
    pub items: f64,
    pub dividers: f64,
}

/// Mini's place in the Dock, worked out from its settings: Finder first, then the kept apps; an app that is not kept
/// joins the running ones after them (or, with recent apps shown, leads the recent section, being the newest); then the
/// divider, the kept folders and the Bin. `own` is Mini's bundle id (none when it runs unbundled); `running` the other
/// running apps with a Dock icon that are not kept there. An estimate: Accessibility gives the exact frame when Mini
/// is already allowed to use it.
pub fn slot(p: &DockPrefs, own: Option<&str>, running: &[String]) -> Slot {
    let pinned: Vec<&str> = p.pinned.iter().map(String::as_str).filter(|id| *id != FINDER).collect();
    let is_pinned = |id: &str| pinned.contains(&id) || id == FINDER;
    let others_running: Vec<&str> = running.iter().map(String::as_str).filter(|id| !is_pinned(id) && Some(*id) != own).collect();
    let apps = 1.0 + pinned.len() as f64;
    let right = p.others as f64 + 1.0;
    if let Some(i) = own.and_then(|o| pinned.iter().position(|id| *id == o)) {
        let section = if p.show_recents { recent_section(p, &pinned, &others_running) } else { others_running.len() as f64 };
        let recent_divider = if p.show_recents && section > 0.0 { 1.0 } else { 0.0 };
        return Slot { before: 1.0 + i as f64, dividers_before: 0.0, items: apps + section + right, dividers: 1.0 + recent_divider };
    }
    if p.show_recents {
        let section = recent_section(p, &pinned, &others_running) + 1.0;
        Slot { before: apps, dividers_before: 1.0, items: apps + section + right, dividers: 2.0 }
    } else {
        let running_n = others_running.len() as f64;
        Slot { before: apps + running_n, dividers_before: 0.0, items: apps + running_n + 1.0 + right, dividers: 1.0 }
    }
}

/// The recent section without Mini: the running apps that are not kept, and the recent ones that are neither.
fn recent_section(p: &DockPrefs, pinned: &[&str], running: &[&str]) -> f64 {
    let recent = p.recents.iter().filter(|id| !pinned.contains(&id.as_str()) && !running.contains(&id.as_str())).count();
    (running.len() + recent) as f64
}

/// A screen: its whole frame, and the part windows may use (without the menu bar and a Dock that is shown).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Screen {
    pub frame: Rect,
    pub visible: Rect,
}

impl Screen {
    /// How far the Dock reaches in from `edge` (0 when it hides itself or is on another screen).
    pub fn inset(&self, edge: Edge) -> f64 {
        let (f, v) = (self.frame, self.visible);
        let d = match edge {
            Edge::Bottom => (f.y + f.h) - (v.y + v.h),
            Edge::Left => v.x - f.x,
            Edge::Right => (f.x + f.w) - (v.x + v.w),
        };
        if d.is_finite() { d.max(0.0) } else { 0.0 }
    }

    pub fn contains(&self, x: f64, y: f64) -> bool {
        let f = self.frame;
        x >= f.x && x <= f.x + f.w && y >= f.y && y <= f.y + f.h
    }
}

/// A divider and the Dock's two ends, in tiles.
const DIVIDER: f64 = 0.36;
const END: f64 = 0.28;

/// The tile at `slot` on `screen`'s `edge`: centred on that edge, one icon per tile. A Dock that hides itself puts the
/// tile just past the edge, where it is when it slides out.
pub fn tile_rect(screen: &Screen, edge: Edge, tile: f64, slot: &Slot) -> Rect {
    let t = if tile.is_finite() && tile >= 16.0 { tile.min(256.0) } else { DEFAULT_TILE };
    let length = (2.0 * END + slot.items + DIVIDER * slot.dividers) * t;
    let along = (END + slot.before + DIVIDER * slot.dividers_before) * t;
    let f = screen.frame;
    let inset = screen.inset(edge);
    let shown = inset >= t * 0.5;
    let across = |edge_at: f64, inward: f64| if shown { edge_at + inward * inset / 2.0 } else { edge_at - inward * t / 2.0 };
    let (cx, cy) = match edge {
        Edge::Bottom => (f.x + f.w / 2.0 - length / 2.0 + along + t / 2.0, across(f.y + f.h, -1.0)),
        Edge::Left => (across(f.x, 1.0), f.y + f.h / 2.0 - length / 2.0 + along + t / 2.0),
        Edge::Right => (across(f.x + f.w, -1.0), f.y + f.h / 2.0 - length / 2.0 + along + t / 2.0),
    };
    Rect { x: cx - t / 2.0, y: cy - t / 2.0, w: t, h: t }
}

// ---- The flight's plan -------------------------------------------------------------------------------------------

/// The window's corner, as the shell draws it on macOS (the warm sheet ends on it).
pub const WINDOW_CORNER: f64 = 12.0;
/// Which drawing of Mini's icon the Dock shows, so the flower that leaves it is the same size and finish.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Look {
    /// A bundled `Mini.app`: the Dock draws the glass icon compiled from `assets/brand/Mini.icon` (`Assets.car`). Its
    /// layers sit 12 to the unit on a 1024 canvas (64 units = 768), and the Dock fits that canvas into 824 of the tile's
    /// 1024 points, as for every Mac icon.
    Glass,
    /// A bare binary: the Dock shows `assets/brand/png/mac`, drawn from `mini-icon.svg`, where the mark sits 9.156 to the
    /// unit on the 1024 tile (64 units = 586).
    Flat,
}

impl Look {
    /// How much of the Dock tile the flower's 64-unit canvas is.
    pub fn flower_of_icon(self) -> f64 {
        match self {
            Look::Glass => 768.0 / 1024.0 * 824.0 / 1024.0,
            Look::Flat => 64.0 * 9.156 / 1024.0,
        }
    }
}

/// One petal of the mark as `assets/brand/mini/icon.svg` draws it: its centre on the 64-unit canvas (radius
/// [`MARK_PETAL_R`]), and its gradient's two ends, from [`MARK_LIGHT`] at its tip to [`MARK_WARM`] at the centre.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MarkPetal {
    pub centre: (f64, f64),
    pub from: (f64, f64),
    pub to: (f64, f64),
}

/// The six petals, in the order the mark draws them (the first under the rest).
pub const MARK_PETALS: [MarkPetal; 6] = [
    MarkPetal { centre: (32.0, 16.0), from: (22.0, 5.0), to: (30.5, 33.1) },
    MarkPetal { centre: (45.9, 24.0), from: (50.4, 9.8), to: (30.3, 31.2) },
    MarkPetal { centre: (45.9, 40.0), from: (60.4, 36.8), to: (31.8, 30.1) },
    MarkPetal { centre: (32.0, 48.0), from: (42.0, 59.0), to: (33.5, 30.9) },
    MarkPetal { centre: (18.1, 40.0), from: (13.6, 54.2), to: (33.7, 32.8) },
    MarkPetal { centre: (18.1, 24.0), from: (3.6, 27.2), to: (32.2, 33.9) },
];
pub const MARK_PETAL_R: f64 = 14.0;
/// The mark's centre: one flat circle of [`MARK_WARM`].
pub const MARK_CENTRE: (f64, f64, f64) = (32.0, 32.0, 18.0);
/// The eyes: two flat circles of [`MARK_INK`].
pub const MARK_EYES: [(f64, f64); 2] = [(26.0, 31.0), (38.0, 31.0)];
pub const MARK_EYE_R: f64 = 4.0;
/// The petals' light end (`#FFE489`) and the eyes' ink (`#211742`).
pub const MARK_LIGHT: [u8; 3] = [0xFF, 0xE4, 0x89];
pub const MARK_INK: [u8; 3] = [0x21, 0x17, 0x42];

/// Everything the overlay needs: where it is drawn, where the flower starts and lands, and the window it becomes.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Plan {
    /// The screen the window opens on; the overlay covers it.
    pub screen: Rect,
    /// Mini's window, as it will be shown.
    pub window: Rect,
    /// Mini's tile in the Dock.
    pub from: Rect,
    pub edge: Edge,
    /// Where the flower's middle lands (screen points).
    pub land: (f64, f64),
    /// The flower's 64-unit canvas once it has landed, in points (the page's `--uf-s`).
    pub size: f64,
    pub warm: [u8; 3],
    /// Which icon the Dock shows (the flower leaves it at that size and finish).
    pub look: Look,
    /// Where the pointer was when it started: the flower looks there.
    pub pointer: Option<(f64, f64)>,
    /// The story in full (the first time), or the short one of every other start.
    pub full: bool,
}

impl Plan {
    /// One unit of the flower's 64-unit canvas once landed.
    pub fn unit(&self) -> f64 {
        self.size / 64.0
    }

    /// The flower's scale at the Dock, against its landed size.
    pub fn start_scale(&self) -> f64 {
        (self.from.w.min(self.from.h) * self.look.flower_of_icon() / self.size).clamp(0.02, 1.0)
    }

    fn times(&self) -> Times {
        if self.full { FULL } else { SHORT }
    }

    /// When the flower is ready to open, in ms of the story; there it waits for the page.
    pub fn ready_ms(&self) -> f64 {
        self.times().ready
    }

    pub fn beats(&self) -> Beats {
        let t = self.times();
        Beats { ready: t.ready, sheet: t.sheet, end: t.sheet + HOLD_FULL_MS + CLEAR_MS }
    }
}

fn finite(r: &Rect) -> bool {
    [r.x, r.y, r.w, r.h].iter().all(|v| v.is_finite()) && r.w > 0.0 && r.h > 0.0
}

/// How large the flower is, against the height of the screen windows may use: half of it, so that it has come to see you
/// and is not a sticker on the desktop.
const SIZE_OF_SCREEN: f64 = 0.54;

/// The plan for a window at `window` on `screen`, from the Dock tile at `from`: the flower lands on the very middle of
/// the screen (the part windows may use, so between the menu bar and the Dock), wherever the window is. None when anything is off the screen.
pub fn plan(screen: &Screen, window: Rect, from: Rect, edge: Edge, warm: Option<[u8; 3]>) -> Option<Plan> {
    if !finite(&screen.frame) || !finite(&screen.visible) || !finite(&window) || !finite(&from) {
        return None;
    }
    let f = screen.frame;
    // The tile is on this screen, or just past its edge (a Dock that hides itself).
    let (tx, ty) = (from.x + from.w / 2.0, from.y + from.h / 2.0);
    let near = |v: f64, lo: f64, hi: f64| v >= lo - from.w && v <= hi + from.w;
    if !(near(tx, f.x, f.x + f.w) && near(ty, f.y, f.y + f.h)) {
        return None;
    }
    // Most of the window is on this screen.
    let (wx, wy) = (window.x + window.w / 2.0, window.y + window.h / 2.0);
    if !screen.contains(wx, wy) {
        return None;
    }
    let v = screen.visible;
    let size = (v.h.min(v.w * 0.7) * SIZE_OF_SCREEN).clamp(220.0, 900.0).round();
    let land = (v.x + v.w / 2.0, v.y + v.h / 2.0);
    Some(Plan { screen: f, window, from, edge, land, size, warm: warm.unwrap_or(MARK_WARM), look: Look::Flat, pointer: None, full: false })
}

/// For the main window's page, before it loads: this start's opening is the Dock's, so the page does not play its own.
/// `at` is when it started (ms since 1970); the page ignores a mark older than a few seconds (a later reload).
pub fn page_script(at_ms: u128) -> String {
    format!("window.__MINI_UNFOLD_DOCK__ = Object.freeze({{ at: {at_ms} }});")
}

// ---- The motion ----------------------------------------------------------------------------------------------------

/// The story's moments, in ms. Two tellings of one story: in full (the first time) and short (every other start), which
/// comes up from the Dock and rises to the middle in one breath.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Times {
    /// The desktop has gone soft by then.
    soft: f64,
    /// The little flower in the Dock ducks under the screen's edge, and is gone.
    duck: f64,
    gone: f64,
    /// It comes up from under the edge, large.
    up: f64,
    /// It winds up (petals back and in), and lets go: the petals turn as it rises to the middle.
    wind: f64,
    go: f64,
    /// It has come to rest in the middle, and may open.
    ready: f64,
    /// How long its centre takes to become the window.
    sheet: f64,
    /// How long the ring of light takes to cross the screen.
    ring: f64,
    /// How far the petals turn, in degrees (a multiple of 60, so that they end as they began).
    turn: f64,
}

const FULL: Times = Times { soft: 700.0, duck: 430.0, gone: 640.0, up: 740.0, wind: 1960.0, go: 2230.0, ready: 3560.0, sheet: 380.0, ring: 1900.0, turn: 360.0 };
const SHORT: Times = Times { soft: 280.0, duck: 40.0, gone: 170.0, up: 170.0, wind: 170.0, go: 190.0, ready: 930.0, sheet: 260.0, ring: 900.0, turn: 180.0 };

/// The glass stays whole this long after it fills the window, so the window is surely on screen under it.
pub const HOLD_FULL_MS: f64 = 60.0;
/// The glass clears, and Mini is there.
pub const CLEAR_MS: f64 = 240.0;

/// The moments the event loop needs: see [`Plan::beats`].
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Beats {
    /// When the flower is ready to open (ms of the story).
    pub ready: f64,
    /// When the glass fills the window, and when the overlay is done (ms from the start of the glass).
    pub sheet: f64,
    pub end: f64,
}

/// Easing curves, as CSS's `cubic-bezier`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Ease(pub f64, pub f64, pub f64, pub f64);

impl Ease {
    pub const LINEAR: Ease = Ease(0.0, 0.0, 1.0, 1.0);

    /// The curve's height where its time is `x` (0 to 1).
    pub fn at(self, x: f64) -> f64 {
        if x <= 0.0 {
            return 0.0;
        }
        if x >= 1.0 {
            return 1.0;
        }
        let Ease(x1, y1, x2, y2) = self;
        if x1 == y1 && x2 == y2 {
            return x;
        }
        let bez = |t: f64, a: f64, b: f64| 3.0 * (1.0 - t) * (1.0 - t) * t * a + 3.0 * (1.0 - t) * t * t * b + t * t * t;
        // Bisection: the time curve is monotonic for x1, x2 in [0, 1].
        let (mut lo, mut hi) = (0.0, 1.0);
        for _ in 0..40 {
            let mid = (lo + hi) / 2.0;
            if bez(mid, x1, x2) < x {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        bez((lo + hi) / 2.0, y1, y2)
    }
}

/// One value over time: keys `(time, value, the curve to the next key)`, held before the first and after the last.
fn track(t: f64, keys: &[(f64, f64, Ease)]) -> f64 {
    let Some(first) = keys.first() else { return 0.0 };
    if t <= first.0 {
        return first.1;
    }
    for w in keys.windows(2) {
        let (a, b) = (w[0], w[1]);
        if t <= b.0 {
            let span = b.0 - a.0;
            let x = if span > 0.0 { (t - a.0) / span } else { 1.0 };
            return a.1 + (b.1 - a.1) * a.2.at(x);
        }
    }
    keys[keys.len() - 1].1
}

/// A weight on a spring, let go at 0 and drawn to 1: `period` ms to swing once if nothing held it back, `damp` how much
/// does (below 1 it goes past and comes back). This is what gives the flower its weight; no curve is drawn by hand.
fn spring(t: f64, period: f64, damp: f64) -> f64 {
    if t <= 0.0 {
        return 0.0;
    }
    let w = std::f64::consts::TAU / period;
    let d = w * (1.0 - damp * damp).sqrt();
    let (sn, cs) = (d * t).sin_cos();
    1.0 - (-damp * w * t).exp() * (cs + damp * w / d * sn)
}

/// How a part of the flower moves inside it: offset in the flower's units (y down), its own turn (degrees, clockwise),
/// scale and opacity.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Part {
    pub dx: f64,
    pub dy: f64,
    pub rot: f64,
    pub sx: f64,
    pub sy: f64,
    pub opacity: f64,
}

/// The warm sheet: a rounded rectangle from the flower's centre to the whole window (screen points).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Sheet {
    pub rect: Rect,
    pub radius: f64,
    pub opacity: f64,
    /// The lighter wash over it as it grows.
    pub light: f64,
}

/// Everything on screen at one moment.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Frame {
    /// The flower's middle, from the landing point (screen points, y down).
    pub x: f64,
    pub y: f64,
    /// The flower's scale against its size in the middle, how it is stretched (`sy` along `axis`, `sx` across it; the
    /// axis in degrees clockwise from upright) and its lean (degrees, clockwise).
    pub scale: f64,
    pub sx: f64,
    pub sy: f64,
    pub axis: f64,
    pub rot: f64,
    pub opacity: f64,
    pub petals: [Part; 6],
    pub core: Part,
    pub eyes: Part,
    pub sheet: Sheet,
    /// How soft the desktop is, 0 to 1.
    pub soft: f64,
    /// The light that wells up from the Dock's edge, the ring of it that crosses the screen, and the light the flower
    /// brings with it (centred on the flower).
    pub glow: Light,
    pub ring: Light,
    pub halo: Light,
    pub motes: [Mote; MOTES],
}

impl Frame {
    /// The flower's lean, stretch and scale as one matrix, `[xx, xy, yx, yy]`: a point `(x, y)` of the flower lands at
    /// `(xx * x + xy * y, yx * x + yy * y)` from its middle.
    pub fn matrix(&self) -> [f64; 4] {
        let (s, c) = self.axis.to_radians().sin_cos();
        let (a, b, d) = (self.sx * c * c + self.sy * s * s, (self.sx - self.sy) * s * c, self.sx * s * s + self.sy * c * c);
        // The stretch is along `axis`; an upright axis stretches up and down.
        let (rs, rc) = self.rot.to_radians().sin_cos();
        [rc * a - rs * b, rc * b - rs * d, rs * a + rc * b, rs * b + rc * d].map(|v| v * self.scale)
    }
}

/// A light: its scale against its full size, and its opacity.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Light {
    pub scale: f64,
    pub opacity: f64,
}

/// A grain of pollen: its middle (screen points), its size against [`mote_radius`] and its opacity.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Mote {
    pub x: f64,
    pub y: f64,
    pub scale: f64,
    pub opacity: f64,
}

/// The grains that rise in the light along the Dock's edge, and all of them with those the turning petals throw off.
const RISING: usize = 64;
pub const MOTES: usize = RISING + 16;

/// Each petal's angle round the centre, clockwise from the top, in the mark's order.
const PETAL_AT: [f64; 6] = [0.0, 60.0, 120.0, 180.0, 240.0, 300.0];
/// How far the petals' middles are from the centre in the mark, in its units.
const PETAL_OUT: f64 = 16.0;

/// How far the eyes move inside the centre when the flower looks somewhere (its units, sideways and up or down).
const GAZE: (f64, f64) = (4.6, 3.4);
/// How far in from the screen's edge the flower's middle is while it looks over it, against its size.
const OVER: f64 = 0.16;
/// It is a little nearer to you there than in the middle.
const NEAR: f64 = 1.24;

fn mix(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}

/// How far `t` has come from `a` to `b`, 0 to 1.
fn span(t: f64, a: f64, b: f64) -> f64 {
    ((t - a) / (b - a)).clamp(0.0, 1.0)
}

/// 0 to 1, easing in and out (for blends).
fn smooth(t: f64) -> f64 {
    let t = t.clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

fn middle(r: &Rect) -> (f64, f64) {
    (r.x + r.w / 2.0, r.y + r.h / 2.0)
}

/// Where the Dock's edge of the screen is, level with Mini's tile: the light wells up there and the flower comes from it.
pub fn source(plan: &Plan) -> (f64, f64) {
    let (t, s) = (middle(&plan.from), plan.screen);
    match plan.edge {
        Edge::Bottom => (t.0, s.y + s.h),
        Edge::Left => (s.x, t.1),
        Edge::Right => (s.x + s.w, t.1),
    }
}

/// Where the large flower's middle is and how large it is, without its squash: under the edge, up over it for a look
/// (in full), and away to the middle.
fn place(plan: &Plan, t: &Times, m: f64) -> (f64, f64, f64) {
    let (x, y, scale) = drawn_to(plan, t, m);
    // The springs are all but still by then; this takes the last of it out, so that it opens from the very middle.
    let rest = smooth(span(m, t.ready - 380.0, t.ready));
    (mix(x, plan.land.0, rest), mix(y, plan.land.1, rest), mix(scale, 1.0, rest))
}

fn drawn_to(plan: &Plan, t: &Times, m: f64) -> (f64, f64, f64) {
    let (at, out) = (source(plan), plan.edge.out());
    let depth = |d: f64| (at.0 + out.0 * d * plan.size, at.1 + out.1 * d * plan.size);
    let under = depth(-0.62);
    if plan.full {
        let over = depth(OVER);
        let come = spring(m - t.up, 760.0, 0.62);
        // It sinks a little as it winds up.
        let sink = depth(OVER - 0.075);
        let low = smooth(span(m, t.wind, t.go));
        let (hx, hy) = (mix(under.0, over.0, come) + (sink.0 - over.0) * low, mix(under.1, over.1, come) + (sink.1 - over.1) * low);
        // Sideways it lets itself be carried a little longer, so the way up bends.
        let (ry, rx) = (spring(m - t.go, 1150.0, 0.76), spring(m - t.go, 1330.0, 0.86));
        let (ax, ay) = if out.1 != 0.0 { (rx, ry) } else { (ry, rx) };
        (mix(hx, plan.land.0, ax), mix(hy, plan.land.1, ay), mix(NEAR, 1.0, ry))
    } else {
        let (ry, rx) = (spring(m - t.up, 800.0, 0.74), spring(m - t.up, 900.0, 0.84));
        let (ax, ay) = if out.1 != 0.0 { (rx, ry) } else { (ry, rx) };
        (mix(under.0, plan.land.0, ax), mix(under.1, plan.land.1, ay), mix(NEAR, 1.0, ry))
    }
}

/// How the whole flower is held at one moment (see [`Frame`]).
struct Pose {
    x: f64,
    y: f64,
    scale: f64,
    sx: f64,
    sy: f64,
    axis: f64,
    rot: f64,
}

/// The little flower in Mini's tile: it perks up, and ducks under the screen's edge.
fn little(plan: &Plan, t: &Times, m: f64) -> Pose {
    let (at, out, edge) = (middle(&plan.from), plan.edge.out(), source(plan));
    let start = plan.start_scale();
    let s = plan.size * start;
    let far = (at.0 - edge.0).abs().max((at.1 - edge.1).abs()) + s;
    // Up a touch first, as anything does before it ducks.
    let perk = track(m, &[((t.duck - 170.0).max(0.0), 0.0, Ease(0.3, 0.0, 0.3, 1.0)), (t.duck, 1.0, Ease(0.5, 0.0, 0.8, 0.5)), (t.gone, 0.0, Ease::LINEAR)]);
    let down = Ease(0.6, 0.0, 0.9, 0.5).at(span(m, t.duck, t.gone));
    let d = 0.2 * s * perk - far * down;
    Pose { x: at.0 + out.0 * d, y: at.1 + out.1 * d, scale: start, sx: 1.0 - 0.06 * perk, sy: 1.0 + 0.1 * perk, axis: 0.0, rot: 0.0 }
}

/// The large flower, stretched along its way by its own speed and squashed where it is stopped.
fn large(plan: &Plan, t: &Times, m: f64) -> Pose {
    let (x, y, scale) = place(plan, t, m);
    let (a, b) = (place(plan, t, m - 8.0), place(plan, t, m + 8.0));
    let (vx, vy) = ((b.0 - a.0) / 16.0, (b.1 - a.1) / 16.0);
    // Points a ms, against its own size: the same on a small screen and a large one.
    let v = vx.hypot(vy) / plan.size * 400.0;
    let k = (v / 2.4).min(1.0);
    let long = 0.13 * k * k * (3.0 - 2.0 * k);
    // What it takes to stop it goes into its shape: a spring of its own, a little behind.
    let jelly = |from: f64, by: f64| {
        let d = m - from;
        if d <= 0.0 { 0.0 } else { by * (-d / 210.0).exp() * (d / 330.0 * std::f64::consts::TAU).sin() }
    };
    let stop = if plan.full { jelly(t.up + 330.0, -0.085) + jelly(t.go + 560.0, -0.06) } else { jelly(t.up + 390.0, -0.07) };
    let crouch = if plan.full { smooth(span(m, t.wind, t.go)) * (1.0 - smooth(span(m, t.go, t.go + 130.0))) } else { 0.0 };
    let breath = 0.035 * breath_in(t, m);
    let tall = 1.0 + long + stop - 0.11 * crouch;
    let axis = if long > 0.002 { vx.atan2(-vy).to_degrees() } else { 0.0 };
    // An axis is a line: up and down are the same to it, and it eases to upright as the speed goes.
    let axis = if axis > 90.0 { axis - 180.0 } else if axis < -90.0 { axis + 180.0 } else { axis } * smooth(k * 3.0);
    // In full it leans over the edge towards the middle of the screen, as someone looking round a door.
    let side = if plan.land.0 >= source(plan).0 { 1.0 } else { -1.0 };
    let lean = if plan.full && plan.edge == Edge::Bottom {
        let here = spring(m - t.up - 90.0, 820.0, 0.6) * (1.0 - spring(m - t.go, 900.0, 0.8));
        5.0 * side * here
    } else {
        0.0
    };
    Pose { x, y, scale: scale * (1.0 - breath), sx: 1.0 - 0.62 * (tall - 1.0), sy: tall, axis, rot: lean }
}

/// The breath before it opens, 0 to 1.
fn breath_in(t: &Times, m: f64) -> f64 {
    Ease(0.4, 0.0, 0.2, 1.0).at(span(m, t.ready - if t.sheet > 300.0 { 300.0 } else { 150.0 }, t.ready))
}

/// How far the petals have turned round the centre at `m` ms, in degrees: back a little as it winds up, round as it
/// lets go, a little past, and home. `late` ms behind for a petal that trails.
fn turned(plan: &Plan, t: &Times, m: f64, late: f64) -> f64 {
    let m = m - late;
    let back = if plan.full { -26.0 } else { -14.0 };
    let wind = if plan.full { smooth(span(m, t.wind, t.go)) } else { 1.0 };
    let free = if plan.full { spring(m - t.go, 1500.0, 0.7) } else { spring(m - t.go, 900.0, 0.7) };
    let free = mix(free, 1.0, smooth(span(m, t.ready - 300.0, t.ready)));
    back * wind + (t.turn - back * wind) * free - 9.0 * breath_in(t, m + late)
}

/// The frame at `m` ms of the story: 0 to [`Plan::ready_ms`] is everything up to the breath; from there its centre opens
/// into the window. `m` past it counts from the moment the glass starts (the wait in between draws the ready frame).
pub fn frame(plan: &Plan, m: f64) -> Frame {
    let t = plan.times();
    let into = m - t.ready;
    // Past the ready moment the flower itself rests: it opens from where it is.
    let at = m.min(t.ready);
    let small = at < t.up;
    let mut pose = if small { little(plan, &t, at) } else { large(plan, &t, at) };
    let open = opening(plan, &t, into);
    pose.x = mix(pose.x, plan.land.0, smooth(open.t * 2.0));
    pose.y = mix(pose.y, plan.land.1, smooth(open.t * 2.0));
    pose.scale *= open.grow;

    // The petals: drawn in as it winds up, thrown wide by the turn, and home.
    let fold = if plan.full {
        // Half shut as it comes up, opening as it looks round.
        let shy = 0.55 * (1.0 - spring(at - t.up - 160.0, 900.0, 0.6));
        let wind = smooth(span(at, t.wind, t.go));
        shy.max(0.0) + wind * (1.0 - spring(at - t.go - 40.0, 980.0, 0.5))
    } else {
        1.0 - spring(at - t.up - 60.0, 760.0, 0.56)
    };
    let fold = if small { 0.0 } else { fold };
    let breath = breath_in(&t, at) * (1.0 - smooth(open.t * 4.0));
    let petals = std::array::from_fn(|i| {
        // Each a little behind the one before it: they fan out as they go, and close up as they arrive.
        let turn = if small { 0.0 } else { turned(plan, &t, at, 7.0 * i as f64) };
        let a = turn + open.turn;
        let (sn, cs) = (PETAL_AT[i] + a).to_radians().sin_cos();
        let r = PETAL_OUT * (1.0 - 0.36 * fold - 0.11 * breath);
        let (s0, c0) = PETAL_AT[i].to_radians().sin_cos();
        let s = 1.0 - 0.07 * fold.max(0.0) + 0.05 * breath;
        Part { dx: r * sn - PETAL_OUT * s0, dy: -r * cs + PETAL_OUT * c0, rot: a, sx: s, sy: s, opacity: open.petals }
    });
    let core = {
        let s = 1.0 + 0.03 * fold.max(0.0) - 0.05 * breath;
        // The glass takes its place.
        Part { dx: 0.0, dy: 0.0, rot: 0.0, sx: s, sy: s, opacity: 1.0 - span(into, 90.0, 110.0) }
    };
    Frame {
        x: pose.x - plan.land.0,
        y: pose.y - plan.land.1,
        scale: pose.scale,
        sx: pose.sx,
        sy: pose.sy,
        axis: pose.axis,
        rot: pose.rot,
        // Behind the window from the moment it is there.
        opacity: if into >= t.sheet { 0.0 } else { 1.0 },
        petals,
        core,
        eyes: eyes_at(plan, &t, at, into),
        sheet: sheet_at(plan, &t, into),
        soft: soft_at(plan, &t, m, into),
        glow: glow_at(plan, &t, m, into),
        ring: ring_at(&t, m),
        halo: {
            // It grows with the flower as that comes at you, to a point.
            let l = halo_at(&t, at, into);
            Light { scale: l.scale * pose.scale.min(1.6), ..l }
        },
        motes: std::array::from_fn(|i| mote_at(plan, &t, i, m)),
    }
}

/// The opening, `into` ms from its start: the whole flower comes at you, turning, its centre becoming the window and
/// its petals sweeping past.
struct Opening {
    t: f64,
    grow: f64,
    turn: f64,
    petals: f64,
}

fn opening(plan: &Plan, t: &Times, into: f64) -> Opening {
    let k = span(into, 0.0, t.sheet);
    let r0 = MARK_CENTRE.2 * plan.unit();
    // As the glass is the flower's own centre, the flower grows with it.
    let grow = (reach(plan, t, into) / r0).min(4.5);
    Opening { t: k, grow, turn: 60.0 * Ease(0.5, 0.0, 0.4, 1.0).at(k), petals: 1.0 - smooth(span(k, 0.3, 0.86)) }
}

/// How far the glass has spread from the flower's middle: a circle, until it meets the window's edges.
fn reach(plan: &Plan, t: &Times, into: f64) -> f64 {
    let r0 = MARK_CENTRE.2 * plan.unit();
    let w = plan.window;
    let (cx, cy) = plan.land;
    let far = (cx - w.x).max(w.x + w.w - cx).max((cy - w.y).max(w.y + w.h - cy)) * 1.02;
    mix(r0, far.max(r0), Ease(0.6, 0.0, 0.3, 1.0).at(span(into, 0.0, t.sheet)))
}

/// The eyes. In full: up over the edge they look to the side, then find your pointer and blink; they look where it goes;
/// in the middle they find you again. They shut as the window opens over them.
fn eyes_at(plan: &Plan, t: &Times, m: f64, into: f64) -> Part {
    let shut = Ease(0.5, 0.0, 0.5, 1.0);
    let e = Ease(0.3, 0.0, 0.2, 1.0);
    // Where the pointer is from where the flower is now.
    let (hx, hy, _) = place(plan, t, m);
    let you = plan.pointer.map_or((0.0, 0.0), |(px, py)| {
        let (dx, dy) = (px - hx, py - hy);
        let d = dx.hypot(dy).max(1.0);
        let near = (d / (plan.size * 0.5)).min(1.0);
        (dx / d * near, dy / d * near)
    });
    let side = if plan.land.0 >= source(plan).0 { 1.0 } else { -1.0 };
    let blink = |at: f64| track(m, &[(at - 70.0, 1.0, shut), (at, 0.07, shut), (at + 100.0, 1.0, Ease::LINEAR)]);
    let (gx, gy, lids) = if plan.full {
        let (u, g) = (t.up, t.go);
        // Up, then a look to the far side, then you.
        let up = track(m, &[(u, 1.0, e), (u + 420.0, 0.0, Ease::LINEAR)]);
        let round = track(m, &[(u + 330.0, 0.0, e), (u + 480.0, 1.0, Ease::LINEAR), (u + 740.0, 1.0, e), (u + 880.0, 0.0, Ease::LINEAR)]);
        let look = track(m, &[(u + 740.0, 0.0, e), (u + 880.0, 1.0, Ease::LINEAR), (t.wind + 60.0, 1.0, e), (g, 0.0, Ease::LINEAR)]);
        let away = track(m, &[(t.wind + 60.0, 0.0, e), (g, 1.0, Ease::LINEAR), (g + 420.0, 1.0, e), (g + 700.0, 0.0, Ease::LINEAR)]);
        let again = track(m, &[(g + 620.0, 0.0, e), (g + 800.0, 1.0, Ease::LINEAR), (t.ready - 260.0, 1.0, e), (t.ready - 80.0, 0.0, Ease::LINEAR)]);
        let look = look.max(again);
        (-side * round + you.0 * look, -0.75 * up - 0.12 * round + you.1 * look - 0.8 * away, blink(u + 700.0).min(blink(g + 900.0)))
    } else {
        let away = track(m, &[(t.up, 1.0, e), (t.up + 330.0, 1.0, e), (t.up + 460.0, 0.0, Ease::LINEAR)]);
        let look = track(m, &[(t.up + 380.0, 0.0, e), (t.up + 480.0, 1.0, Ease::LINEAR), (t.ready - 90.0, 1.0, e), (t.ready, 0.0, Ease::LINEAR)]);
        (you.0 * look, you.1 * look - 0.7 * away, blink(t.up + 560.0))
    };
    let close = track(into, &[(0.0, 1.0, shut), (60.0, 0.07, Ease::LINEAR)]);
    let small = m < t.up;
    let (gx, gy) = if small { (0.0, 0.0) } else { (gx, gy) };
    Part { dx: gx * GAZE.0, dy: gy * GAZE.1, rot: 0.0, sx: 1.0, sy: if small { 1.0 } else { lids * close }, opacity: 1.0 - span(into, 60.0, 110.0) }
}

/// The desktop goes soft as the light comes, and sharp again as the window opens.
fn soft_at(plan: &Plan, t: &Times, m: f64, into: f64) -> f64 {
    let most = if plan.full { 1.0 } else { 0.85 };
    let come = Ease(0.3, 0.0, 0.3, 1.0).at(span(m, 0.0, t.soft));
    most * come * (1.0 - Ease(0.4, 0.0, 0.4, 1.0).at(span(into, 0.15 * t.sheet, t.sheet + 60.0)))
}

/// The light along the Dock's edge: it wells up before anything moves, swells as the flower comes, and goes with it.
fn glow_at(plan: &Plan, t: &Times, m: f64, into: f64) -> Light {
    let e = Ease(0.3, 0.0, 0.3, 1.0);
    let opacity = if plan.full {
        track(m, &[(0.0, 0.0, Ease(0.4, 0.0, 0.5, 1.0)), (t.up - 60.0, 0.86, e), (t.up + 260.0, 1.0, e), (t.wind, 0.86, e), (t.go + 160.0, 1.0, e), (t.go + 1000.0, 0.22, e), (t.ready, 0.16, Ease::LINEAR)])
    } else {
        track(m, &[(0.0, 0.0, e), (t.up, 0.95, e), (t.up + 160.0, 1.0, e), (t.ready, 0.12, Ease::LINEAR)])
    };
    let scale = if plan.full {
        track(m, &[(0.0, 0.35, Ease(0.3, 0.0, 0.3, 1.0)), (t.up, 0.86, e), (t.up + 420.0, 1.06, e), (t.wind, 0.97, e), (t.go + 700.0, 1.12, Ease::LINEAR)])
    } else {
        track(m, &[(0.0, 0.4, e), (t.up + 200.0, 1.05, Ease::LINEAR)])
    };
    // Mini's icon gets the flower back with a last glint of it.
    let home = track(into, &[(t.sheet - 40.0, 0.0, e), (t.sheet + 70.0, 0.5, e), (t.sheet + HOLD_FULL_MS + CLEAR_MS, 0.0, Ease::LINEAR)]);
    if home > 0.0 {
        return Light { scale: 0.16, opacity: home };
    }
    Light { scale, opacity: opacity * (1.0 - span(into, 0.0, t.sheet * 0.6)) }
}

/// A light's colours from its middle out: colour, opacity, and how far out (0 to 1).
pub type Stops<const N: usize> = [([u8; 3], f64, f64); N];
/// Gold in the middle, then coral, rose and violet as it thins, as at sunset: a thin yellow laid over a blue desktop turns
/// green, and a thin white one grey.
pub const GLOW_STOPS: Stops<6> = [([255, 250, 232], 0.98, 0.0), ([255, 236, 184], 0.92, 0.18), ([255, 203, 134], 0.76, 0.38), ([255, 150, 118], 0.5, 0.6), ([236, 110, 158], 0.24, 0.82), ([170, 100, 230], 0.0, 1.0)];
/// The ring: clear in the middle, then a soft band from the violet of the eyes through the flower's own colours to white.
pub const RING_STOPS: Stops<9> = [([170, 130, 255], 0.0, 0.0), ([170, 130, 255], 0.0, 0.5), ([170, 130, 255], 0.26, 0.63), ([250, 110, 160], 0.4, 0.74), ([255, 160, 100], 0.55, 0.82), ([255, 224, 130], 0.7, 0.89), ([255, 250, 232], 0.85, 0.94), ([170, 230, 255], 0.4, 0.972), ([170, 230, 255], 0.0, 1.0)];
pub const HALO_STOPS: Stops<5> = [([255, 250, 232], 0.95, 0.0), ([255, 234, 178], 0.86, 0.38), ([255, 190, 128], 0.46, 0.58), ([246, 128, 140], 0.18, 0.8), ([190, 100, 220], 0.0, 1.0)];
/// A grain of pollen and the light round it (its box is [`MOTE_BOX`] times the grain).
pub const MOTE_STOPS: Stops<4> = [([255, 250, 232], 1.0, 0.0), ([255, 244, 205], 1.0, 0.27), ([255, 228, 137], 0.4, 0.36), ([255, 228, 137], 0.0, 1.0)];
pub const MOTE_BOX: f64 = 3.4;
/// What each petal, and the centre, lays on the one under it: large as it is now, the flower needs it to be six petals
/// and not one shape. Its box is [`SHADE_BOX`] times the part.
pub const SHADE_STOPS: Stops<4> = [([150, 62, 0], 0.3, 0.0), ([150, 62, 0], 0.3, 0.76), ([150, 62, 0], 0.09, 0.88), ([150, 62, 0], 0.0, 1.0)];
pub const SHADE_BOX: f64 = 1.26;
/// The centre is a little lighter towards its rim, as a round thing in light is.
pub const ROUND_STOPS: Stops<3> = [([255, 206, 120], 0.0, 0.0), ([255, 206, 120], 0.0, 0.55), ([255, 214, 130], 0.34, 1.0)];

/// The light's size, along the Dock's edge and out from it, against the screen's own sides. It is centred on the edge,
/// so half of it is seen.
pub const GLOW_OF_SCREEN: (f64, f64) = (1.25, 1.2);
/// The flower's own light, against the flower.
pub const HALO_OF_FLOWER: f64 = 2.5;

/// The ring's radius when it is done: past the screen's far corner.
pub fn ring_radius(plan: &Plan) -> f64 {
    plan.screen.w.hypot(plan.screen.h) * 1.1
}

/// The ring of light that leaves the Dock's edge with the flower and crosses the whole screen.
fn ring_at(t: &Times, m: f64) -> Light {
    let k = span(m, t.up + 40.0, t.up + 40.0 + t.ring);
    Light { scale: mix(0.05, 1.0, Ease(0.25, 0.4, 0.55, 1.0).at(k)), opacity: 0.9 * smooth(k / 0.12) * (1.0 - k).powf(1.1) }
}

/// The light round the flower: it has it with it from the edge on, and it is brightest as the petals fly open.
fn halo_at(t: &Times, m: f64, into: f64) -> Light {
    let come = smooth(span(m, t.up, t.up + 400.0));
    let fly = spring(m - t.go, 1100.0, 0.55);
    Light { scale: 0.8 + 0.2 * fly, opacity: come * (0.4 + 0.45 * fly).clamp(0.0, 1.0) * (1.0 - span(into, 0.0, t.sheet * 0.7)) }
}

/// The size of a grain of pollen at scale 1, in points.
pub fn mote_radius(plan: &Plan) -> f64 {
    (plan.screen.h / 982.0 * 3.0).clamp(2.0, 6.0)
}

/// Grain `i` at `m` ms. Most drift up through the light, all along the Dock's edge; the last ones are thrown off by the
/// turning petals, and curl away. Each has its own place, size and pace, the same every time.
fn mote_at(plan: &Plan, t: &Times, i: usize, m: f64) -> Mote {
    let chance = |k: f64| (((i as f64 + 1.0) * 12.9898 + k * 78.233).sin() * 43758.5453).rem_euclid(1.0);
    let (s, at, out) = (plan.screen, source(plan), plan.edge.out());
    let (wide, tall) = if out.1 != 0.0 { (s.w, s.h) } else { (s.h, s.w) };
    if i < RISING {
        let (first, last, life) = if plan.full { (60.0, 1500.0, mix(1500.0, 2600.0, chance(2.0))) } else { (0.0, 260.0, mix(560.0, 900.0, chance(2.0))) };
        let k = span(m, mix(first, last, chance(1.0)), mix(first, last, chance(1.0)) + life);
        // Thickest near Mini's icon, thinning along the edge.
        let c = chance(4.0) * 2.0 - 1.0;
        let aside = wide * 0.52 * c * c.abs().sqrt() + 14.0 * (k * 6.0 + 6.0 * chance(5.0)).sin();
        let rise = tall * (0.01 + mix(0.12, 0.56, chance(3.0)) * Ease(0.15, 0.4, 0.5, 1.0).at(k));
        let twinkle = 0.62 + 0.38 * (m / mix(90.0, 190.0, chance(8.0)) + 6.0 * chance(6.0)).sin();
        let small = chance(7.0);
        return Mote {
            x: at.0 + out.0 * rise + out.1.abs() * aside,
            y: at.1 + out.1 * rise + out.0.abs() * aside,
            scale: mix(0.34, 1.0, small * small),
            opacity: (std::f64::consts::PI * k).sin().max(0.0).powf(0.7) * twinkle * (1.0 - span(m, t.ready, t.ready + 120.0)),
        };
    }
    let n = (i - RISING) as f64;
    let from = t.go + if plan.full { 150.0 + 22.0 * n } else { 90.0 + 10.0 * n };
    let life = if plan.full { 1000.0 + 300.0 * chance(1.0) } else { 460.0 + 120.0 * chance(1.0) };
    let k = span(m, from, from + life);
    // Off the tip of a petal as it passes, and round with it for a while.
    let (hx, hy, scale) = place(plan, t, from.max(t.up));
    let (fx, fy, _) = place(plan, t, m.min(t.ready).max(from));
    let go = Ease(0.05, 0.55, 0.35, 1.0).at(k);
    let a = (n * 137.5 + 95.0 * go).to_radians();
    let r = plan.unit() * scale * mix(27.0, mix(46.0, 74.0, chance(3.0)), go);
    let c = (mix(fx, hx, 0.35 * go), mix(fy, hy, 0.35 * go));
    Mote {
        x: c.0 + r * a.sin(),
        y: c.1 - r * a.cos(),
        scale: mix(0.7, 1.7, chance(4.0)) * (1.0 - 0.6 * k),
        opacity: if k > 0.0 { smooth(k / 0.08) * (1.0 - k).powf(0.8) } else { 0.0 },
    }
}

/// The warm glass `into` ms from its start: the flower's own centre, a circle that grows until it meets the window's
/// edges and takes their shape, holds while the window shows under it, and clears.
fn sheet_at(plan: &Plan, t: &Times, into: f64) -> Sheet {
    let (cx, cy) = plan.land;
    let w = plan.window;
    let r = reach(plan, t, into);
    let k = span(into, 0.0, t.sheet);
    // The circle, cut where it passes the window's edges. A window off to one side pulls it over.
    let (r0, pull) = (MARK_CENTRE.2 * plan.unit(), smooth(k));
    let cut = |c: f64, lo: f64, hi: f64| ((c - r).max(mix(lo.min(c - r0), lo, pull)), (c + r).min(mix(hi.max(c + r0), hi, pull)));
    let ((x0, x1), (y0, y1)) = (cut(cx, w.x, w.x + w.w), cut(cy, w.y, w.y + w.h));
    let rect = if k >= 1.0 { w } else { Rect { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
    // Round until it meets an edge; from there its corners follow the window's.
    let round = rect.w.min(rect.h) / 2.0;
    let touch = (w.w.min(w.h) / 2.0).max(r0);
    let met = span(r, touch, touch.max(w.w.max(w.h) / 2.0) + 1.0);
    let radius = if k >= 1.0 { WINDOW_CORNER } else { mix(round, WINDOW_CORNER, met.sqrt() * met.sqrt().sqrt()).min(round) };
    let opacity = if into <= t.sheet {
        span(into, 40.0, 90.0)
    } else {
        1.0 - Ease(0.25, 0.0, 0.5, 1.0).at(span(into, t.sheet + HOLD_FULL_MS, t.sheet + HOLD_FULL_MS + CLEAR_MS))
    };
    Sheet { rect, radius, opacity, light: 0.7 * smooth(span(k, 0.25, 1.0)) }
}

/// Frames for the native keyframes: every `step` ms from `from` to `to`, both ends included.
pub fn frames(plan: &Plan, from: f64, to: f64, step: f64) -> Vec<(f64, Frame)> {
    let step = if step.is_finite() && step > 1.0 { step } else { 1000.0 / 60.0 };
    let n = (((to - from) / step).ceil() as usize).max(1);
    (0..=n).map(|i| {
        let m = from + (to - from) * i as f64 / n as f64;
        (m, frame(plan, m))
    }).collect()
}

// ---- The steps -----------------------------------------------------------------------------------------------------

/// The longest the flower waits, breathing, for the page's first frame before the window opens anyway (the window's
/// own wait for a first frame is shorter: the flight has to land first).
pub const GO_MAX: Duration = Duration::from_millis(2600);
/// Whatever happens, the overlay is gone by then.
pub const CLOSE_MAX: Duration = Duration::from_millis(7000);
/// A skipped opening fades this fast.
pub const SKIP_FADE: Duration = Duration::from_millis(200);

fn ms(v: f64) -> Duration {
    Duration::from_secs_f64(v.max(0.0) / 1000.0)
}

/// What the event loop does next.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Step {
    /// Start the warm sheet this many ms after the flight's start (it may be now or a little later).
    Sheet { at_ms: f64 },
    /// Show Mini's window: the sheet covers where it will be. Its Dock icon is whole again.
    Reveal,
    /// Take the overlay away.
    Close,
}

/// The opening's progress, as the event loop sees it.
#[derive(Debug, Clone, PartialEq)]
pub struct Flight {
    start: Instant,
    beats: Beats,
    painted: Option<Instant>,
    go: Option<Instant>,
    sheet_sent: bool,
    revealed: bool,
    skipped: Option<Instant>,
    closed: bool,
}

impl Flight {
    pub fn new(start: Instant, beats: Beats) -> Flight {
        Flight { start, beats, painted: None, go: None, sheet_sent: false, revealed: false, skipped: None, closed: false }
    }

    /// The page has drawn its first frame.
    pub fn painted(&mut self, now: Instant) {
        self.painted.get_or_insert(now);
    }

    /// Whether the window's own reveal waits for this opening: until the sheet covers it, unless the opening was skipped.
    pub fn holds_reveal(&self) -> bool {
        !self.closed && self.skipped.is_none() && !self.revealed
    }

    pub fn is_closed(&self) -> bool {
        self.closed
    }

    /// A key or a click ended it early. True the first time.
    pub fn skip(&mut self, now: Instant) -> bool {
        if self.closed || self.skipped.is_some() {
            return false;
        }
        self.skipped = Some(now);
        true
    }

    fn after(&self, d: f64) -> Instant {
        self.start + ms(d)
    }

    /// When the sheet starts: after the breath, once the page has drawn, and at the latest when waiting has gone on
    /// long enough.
    fn go_at(&self) -> Instant {
        let earliest = self.after(self.beats.ready);
        let latest = (self.start + GO_MAX).max(earliest);
        match self.painted {
            Some(p) => p.max(earliest).min(latest),
            None => latest,
        }
    }

    /// The steps due at `now`, in order.
    pub fn due(&mut self, now: Instant) -> Vec<Step> {
        let mut steps = Vec::new();
        if self.closed {
            return steps;
        }
        if now >= self.start + CLOSE_MAX {
            self.closed = true;
            if !self.revealed && self.skipped.is_none() {
                steps.push(Step::Reveal);
            }
            steps.push(Step::Close);
            return steps;
        }
        if let Some(s) = self.skipped {
            // Only the fade remains; the window shows the normal way (its first frame, or its timeout).
            if now >= s + SKIP_FADE {
                self.closed = true;
                steps.push(Step::Close);
            }
            return steps;
        }
        if !self.sheet_sent {
            // The page has drawn, or the wait is over: the sheet's start is known now, even if it is a moment away.
            if self.painted.is_some() || now >= self.start + GO_MAX {
                let go = self.go_at();
                self.go = Some(go);
                self.sheet_sent = true;
                steps.push(Step::Sheet { at_ms: go.duration_since(self.start).as_secs_f64() * 1000.0 });
            }
        }
        if let Some(go) = self.go {
            let full = go + ms(self.beats.sheet);
            if !self.revealed && now >= full {
                self.revealed = true;
                steps.push(Step::Reveal);
            }
            if now >= go + ms(self.beats.end + 40.0) {
                self.closed = true;
                steps.push(Step::Close);
            }
        }
        steps
    }

    /// The skip's fade, when it starts (for the event loop to apply once).
    pub fn skipped_at(&self) -> Option<Instant> {
        self.skipped
    }

    /// When the event loop should look again.
    pub fn deadline(&self) -> Option<Instant> {
        if self.closed {
            return None;
        }
        let cap = self.start + CLOSE_MAX;
        let next = if let Some(s) = self.skipped {
            s + SKIP_FADE
        } else if let Some(go) = self.go {
            if !self.revealed {
                go + ms(self.beats.sheet)
            } else {
                go + ms(self.beats.end + 40.0)
            }
        } else {
            self.start + GO_MAX
        };
        Some(next.min(cap))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(x: f64, y: f64, w: f64, h: f64) -> Rect {
        Rect { x, y, w, h }
    }

    /// A 1512×982 laptop screen with a 25-point menu bar and a 70-point Dock at the bottom.
    fn laptop() -> Screen {
        Screen { frame: r(0.0, 0.0, 1512.0, 982.0), visible: r(0.0, 25.0, 1512.0, 887.0) }
    }

    fn a_plan() -> Plan {
        let s = laptop();
        let tile = tile_rect(&s, Edge::Bottom, 48.0, &Slot { before: 5.0, dividers_before: 0.0, items: 12.0, dividers: 1.0 });
        plan(&s, r(256.0, 120.0, 1000.0, 700.0), tile, Edge::Bottom, None).unwrap()
    }

    #[test]
    fn the_switch_parses_and_decides() {
        let v = serde_json::json!({ "on": true, "motion": "system", "warm": "#ff8800" });
        let p = Pref::parse(&v).unwrap();
        assert_eq!(p, Pref { on: true, motion: Motion::System, warm: Some([0xff, 0x88, 0x00]) });
        assert!(p.flies(false));
        assert!(!p.flies(true), "the system's Reduce motion is followed");
        assert!(Pref { motion: Motion::Full, ..p }.flies(true), "Mini's own full motion wins");
        assert!(!Pref { motion: Motion::Reduced, ..p }.flies(false));
        assert!(!Pref { motion: Motion::Off, ..p }.flies(false));
        assert!(!Pref { on: false, ..p }.flies(false));
        assert_eq!(Pref::parse(&serde_json::json!({ "on": false })).unwrap(), Pref::default());
        assert!(Pref::parse(&serde_json::json!({ "on": true, "motion": "loud" })).is_none());
        assert!(Pref::parse(&serde_json::json!({ "on": true, "warm": "orange" })).is_none());
        assert!(Pref::parse(&serde_json::json!({ "motion": "full" })).is_none());
    }

    #[test]
    fn the_switch_is_kept_in_the_profile() {
        let dir = std::env::temp_dir().join(format!("mini-unfold-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(Pref::load(&dir), Pref::default());
        let p = Pref { on: true, motion: Motion::Full, warm: Some([1, 2, 3]) };
        std::fs::write(Pref::path(&dir), serde_json::to_vec(&p).unwrap()).unwrap();
        assert_eq!(Pref::load(&dir), p);
        std::fs::write(Pref::path(&dir), b"nonsense").unwrap();
        assert_eq!(Pref::load(&dir), Pref::default(), "an unreadable file is off");
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn prefs(pinned: &[&str]) -> DockPrefs {
        DockPrefs { pinned: pinned.iter().map(|s| s.to_string()).collect(), others: 1, ..DockPrefs::default() }
    }

    #[test]
    fn a_kept_app_sits_after_finder_and_the_apps_before_it() {
        let p = prefs(&["com.apple.Safari", "app.mini", "com.apple.mail"]);
        let s = slot(&p, Some("app.mini"), &[]);
        assert_eq!(s.before, 2.0, "Finder and Safari come first");
        assert_eq!(s.dividers_before, 0.0);
        assert_eq!(s.items, 4.0 + 2.0, "four apps, one kept folder and the Bin");
        assert_eq!(s.dividers, 1.0);
    }

    #[test]
    fn finder_kept_in_the_list_is_not_counted_twice() {
        let p = prefs(&["com.apple.finder", "app.mini"]);
        assert_eq!(slot(&p, Some("app.mini"), &[]).before, 1.0);
    }

    #[test]
    fn an_app_not_kept_joins_the_running_ones_or_leads_the_recent_section() {
        let mut p = prefs(&["com.apple.Safari"]);
        let running = vec!["com.other.one".to_string(), "com.apple.Safari".to_string(), "app.mini".to_string()];
        let s = slot(&p, Some("app.mini"), &running);
        assert_eq!(s.before, 3.0, "Finder, Safari and the other running app");
        assert_eq!(s.items, 4.0 + 2.0);
        p.show_recents = true;
        p.recents = vec!["com.old.one".into(), "com.apple.Safari".into()];
        let s = slot(&p, Some("app.mini"), &running);
        assert_eq!((s.before, s.dividers_before), (2.0, 1.0), "first in the recent section, after its divider");
        assert_eq!(s.items, 2.0 + 3.0 + 2.0, "two kept, Mini, the other running app, one recent, then the right side");
        assert_eq!(s.dividers, 2.0);
    }

    #[test]
    fn unbundled_mini_counts_as_not_kept() {
        let p = prefs(&["app.mini"]);
        assert_eq!(slot(&p, None, &[]).before, 2.0);
    }

    #[test]
    fn the_tile_is_on_the_docks_edge_in_its_place() {
        let s = laptop();
        let slot = Slot { before: 0.0, dividers_before: 0.0, items: 10.0, dividers: 1.0 };
        let first = tile_rect(&s, Edge::Bottom, 48.0, &slot);
        let next = tile_rect(&s, Edge::Bottom, 48.0, &Slot { before: 1.0, ..slot });
        assert_eq!(next.x - first.x, 48.0, "one tile further along");
        assert_eq!(first.y + 24.0, 982.0 - 35.0, "in the middle of the Dock's 70 points");
        let length = (2.0 * END + 10.0 + DIVIDER) * 48.0;
        assert!((first.x - (756.0 - length / 2.0 + END * 48.0)).abs() < 1e-9, "the Dock is centred");
        // A Dock that hides itself: the tile is just under the screen.
        let hidden = Screen { frame: s.frame, visible: r(0.0, 25.0, 1512.0, 957.0) };
        assert_eq!(tile_rect(&hidden, Edge::Bottom, 48.0, &slot).y, 982.0);
        // Left and right Docks run down their edge.
        let left = Screen { frame: s.frame, visible: r(60.0, 25.0, 1452.0, 957.0) };
        let t = tile_rect(&left, Edge::Left, 48.0, &slot);
        assert_eq!(t.x + 24.0, 30.0);
        let right = Screen { frame: s.frame, visible: r(0.0, 25.0, 1452.0, 957.0) };
        assert_eq!(tile_rect(&right, Edge::Right, 48.0, &slot).x + 24.0, 1512.0 - 30.0);
        // A nonsense size falls back to the default.
        assert_eq!(tile_rect(&s, Edge::Bottom, f64::NAN, &slot).w, DEFAULT_TILE);
    }

    #[test]
    fn the_flower_lands_on_the_screens_very_middle() {
        let p = a_plan();
        assert_eq!(p.size, 479.0, "over half of the height windows may use");
        assert_eq!(p.land, (756.0, 468.5), "the middle of the usable screen");
        // A window off to one side: the flower still lands on the screen's middle, and the glass spreads to the window.
        let s = laptop();
        let q = plan(&s, r(900.0, 100.0, 600.0, 500.0), p.from, Edge::Bottom, None).unwrap();
        assert_eq!(q.land, p.land);
        assert_eq!(q.warm, MARK_WARM);
        // A tile on another screen, or a window that is not on this one: no flight.
        assert!(plan(&s, p.window, r(3000.0, 900.0, 48.0, 48.0), Edge::Bottom, None).is_none());
        assert!(plan(&s, r(2000.0, 100.0, 600.0, 500.0), p.from, Edge::Bottom, None).is_none());
        assert!(plan(&s, r(f64::NAN, 100.0, 600.0, 500.0), p.from, Edge::Bottom, None).is_none());
    }

    #[test]
    fn easing_matches_css() {
        assert_eq!(Ease::LINEAR.at(0.3), 0.3);
        let e = Ease(0.42, 0.0, 0.58, 1.0);
        assert!((e.at(0.5) - 0.5).abs() < 1e-6);
        assert!(e.at(0.1) < 0.1 && e.at(0.9) > 0.9);
        assert_eq!(e.at(-1.0), 0.0);
        assert!((e.at(2.0) - 1.0).abs() < 1e-9);
    }

    /// Where the flower's middle is, on the screen.
    fn at(p: &Plan, f: &Frame) -> (f64, f64) {
        (p.land.0 + f.x, p.land.1 + f.y)
    }

    fn in_full() -> Plan {
        Plan { full: true, pointer: Some((1080.0, 610.0)), ..a_plan() }
    }

    #[test]
    fn it_starts_as_the_icon_and_ducks_under_the_edge() {
        for p in [a_plan(), in_full()] {
            let (t, tile) = (p.times(), middle(&p.from));
            let first = frame(&p, 0.0);
            assert!((at(&p, &first).0 - tile.0).abs() < 1e-6 && (at(&p, &first).1 - tile.1).abs() < 3.0, "on the Dock tile");
            assert!((first.scale - p.start_scale()).abs() < 1e-9, "the size of the Dock's icon");
            assert_eq!((first.glow.opacity, first.soft), (0.0, 0.0), "nothing is lit yet, and the desktop is sharp");
            // It is out of sight when it changes size.
            let (gone, up) = (frame(&p, t.up - 0.01), frame(&p, t.up));
            assert!(at(&p, &gone).1 - 30.0 * p.unit() * gone.scale > 982.0, "the little one is under the edge");
            assert!(at(&p, &up).1 - 30.0 * p.unit() * up.scale * up.sy > 982.0, "and so is the large one");
            assert!(up.scale > 10.0 * gone.scale);
            assert!(up.glow.opacity > 0.8 && up.soft > 0.3, "the light and the soft desktop come first");
        }
    }

    #[test]
    fn in_full_it_looks_over_the_edge_large_and_finds_the_pointer() {
        let p = in_full();
        let t = p.times();
        let there = frame(&p, t.wind);
        let (_, y) = at(&p, &there);
        assert!(p.size * there.scale > 0.5 * 887.0, "half the screen tall");
        assert!(y < 982.0 - 0.1 * p.size && y + 30.0 * p.unit() > 982.0 + 0.2 * p.size, "cut off by the screen's edge: {y}");
        assert!((there.soft - 1.0).abs() < 1e-9);
        let look = frame(&p, t.up + 1000.0).eyes;
        assert!(look.dx > 1.5 && look.dy < -0.8, "up and to the right, where the pointer is: {look:?}");
        assert!((look.dx / GAZE.0).hypot(look.dy / GAZE.1) <= 1.0 + 1e-9, "the eyes stay on the centre");
        assert!(frame(&p, t.up + 700.0).eyes.sy < 0.1, "it blinks");
    }

    #[test]
    fn the_petals_wind_up_turn_past_and_come_home_round_a_still_face() {
        for p in [a_plan(), in_full()] {
            let t = p.times();
            let turn = |m: f64, i: usize| frame(&p, m).petals[i].rot;
            let from = if p.full { t.wind } else { t.up };
            let all: Vec<f64> = (0..=400).map(|k| turn(mix(from, t.ready - 100.0, k as f64 / 400.0), 0)).collect();
            assert!(all.iter().cloned().fold(f64::MAX, f64::min) < -10.0, "back first");
            assert!(all.iter().cloned().fold(f64::MIN, f64::max) > t.turn, "then a little past");
            assert_eq!(t.turn % 60.0, 0.0, "home is a whole number of petals");
            assert!((turn(t.ready, 0) - t.turn + 9.0).abs() < 1.5, "and back, drawn in for the breath: {}", turn(t.ready, 0));
            // The last one trails the first on the way round, and never overlaps the next round.
            let mid = t.go + if p.full { 330.0 } else { 210.0 };
            let behind = turn(mid, 0) - turn(mid, 5);
            assert!(behind > 4.0 && behind < 40.0, "{behind}");
            for (_, f) in frames(&p, 0.0, t.ready, 8.0) {
                assert_eq!((f.eyes.rot, f.core.rot), (0.0, 0.0), "the face stays upright");
            }
        }
    }

    #[test]
    fn it_comes_to_rest_in_the_very_middle() {
        for p in [a_plan(), in_full()] {
            let rest = frame(&p, p.ready_ms());
            assert!(rest.x.hypot(rest.y) < 2.5, "{} {}", rest.x, rest.y);
            assert!((rest.sx - 1.0).abs() < 0.01 && (rest.sy - 1.0).abs() < 0.01 && rest.rot.abs() < 0.5);
            assert_eq!(rest.sheet.opacity, 0.0, "the glass waits for the page");
            for q in &rest.petals {
                assert_eq!(q.opacity, 1.0);
            }
        }
    }

    #[test]
    fn a_dock_on_the_side_sends_it_in_from_the_side() {
        let s = Screen { frame: r(0.0, 0.0, 1512.0, 982.0), visible: r(70.0, 25.0, 1442.0, 957.0) };
        let tile = tile_rect(&s, Edge::Left, 48.0, &Slot { before: 5.0, dividers_before: 0.0, items: 12.0, dividers: 1.0 });
        let p = Plan { full: true, ..plan(&s, r(256.0, 120.0, 1000.0, 700.0), tile, Edge::Left, None).unwrap() };
        let up = frame(&p, p.times().up);
        assert!(at(&p, &up).0 + 30.0 * p.unit() * up.scale < 0.0, "from behind the left edge");
        let there = frame(&p, p.times().wind);
        assert!(at(&p, &there).0 > 0.05 * p.size && at(&p, &there).0 < 0.4 * p.size);
        assert!(there.rot.abs() < 1e-9, "upright");
    }

    #[test]
    fn nothing_jumps_from_one_frame_to_the_next() {
        let s = laptop();
        let tile = a_plan().from;
        let side = plan(&s, r(40.0, 40.0, 1200.0, 860.0), tile, Edge::Bottom, None).unwrap();
        for p in [a_plan(), in_full(), side, Plan { full: true, ..side }] {
            let t = p.times();
            let all = frames(&p, 0.0, p.ready_ms() + p.beats().end, 4.0);
            for w in all.windows(2) {
                let ((m, a), (n, b)) = (w[0], w[1]);
                // The little flower and the large one change places under the screen's edge.
                if m < t.up && n >= t.up {
                    continue;
                }
                let (pa, pb) = (at(&p, &a), at(&p, &b));
                assert!((pa.0 - pb.0).hypot(pa.1 - pb.1) < 24.0, "the flower at {m}: {pa:?} to {pb:?}");
                let (ma, mb) = (a.matrix(), b.matrix());
                assert!((0..4).all(|i| (ma[i] - mb[i]).abs() < 0.26), "its shape at {m}: {ma:?} to {mb:?}");
                for i in 0..6 {
                    let (q, z) = (a.petals[i], b.petals[i]);
                    assert!((q.dx - z.dx).hypot(q.dy - z.dy) < 1.6 && (q.rot - z.rot).abs() < 5.0, "petal {i} at {m}");
                }
                assert!((a.eyes.dx - b.eyes.dx).hypot(a.eyes.dy - b.eyes.dy) < 1.0, "the eyes at {m}");
                for (q, z) in [(a.ring, b.ring), (a.halo, b.halo)] {
                    assert!((q.opacity - z.opacity).abs() < 0.12, "the light at {m}");
                }
                assert!((a.soft - b.soft).abs() < 0.05, "the desktop at {m}");
                assert!(a.motes.iter().all(|g| g.x.is_finite() && g.y.is_finite() && (0.0..=1.0).contains(&g.opacity)));
            }
        }
    }

    #[test]
    fn its_centre_becomes_the_window_as_the_petals_sweep_past() {
        for p in [a_plan(), in_full()] {
            let (t, ready) = (p.times(), p.ready_ms());
            let s0 = frame(&p, ready).sheet;
            assert!((s0.rect.w - 36.0 * p.unit()).abs() < 1e-6, "the flower's own centre");
            assert!((s0.rect.w - s0.rect.h).abs() < 1e-6 && (s0.radius - s0.rect.w / 2.0).abs() < 1e-6, "round");
            let mut last = 0.0;
            for i in 0..=100 {
                let f = frame(&p, ready + t.sheet * i as f64 / 100.0);
                let (g, w) = (f.sheet.rect, p.window);
                assert!(g.w >= last - 1e-6, "it only grows");
                last = g.w;
                assert!(g.x >= w.x - 1e-6 && g.y >= w.y - 1e-6 && g.x + g.w <= w.x + w.w + 1e-6 && g.y + g.h <= w.y + w.h + 1e-6, "never past the window at {i}%");
            }
            let mid = frame(&p, ready + t.sheet * 0.45);
            assert!(mid.scale > 1.2 && mid.petals[0].opacity > 0.3, "the flower comes at you with it");
            let full = frame(&p, ready + t.sheet);
            assert_eq!((full.sheet.rect, full.sheet.radius, full.sheet.opacity, full.opacity), (p.window, WINDOW_CORNER, 1.0, 0.0));
            assert_eq!(frame(&p, ready + t.sheet + HOLD_FULL_MS).sheet.opacity, 1.0, "held while the window shows");
            let end = frame(&p, ready + p.beats().end);
            assert!(end.sheet.opacity < 1e-9 && end.soft < 1e-9 && end.glow.opacity < 1e-9 && end.ring.opacity < 1e-9, "all clear");
            // The eyes are shut before the glass is over them.
            assert!(frame(&p, ready + 61.0).eyes.sy < 0.1 && frame(&p, ready + 40.0).sheet.opacity < 0.01);
        }
    }

    #[test]
    fn frames_cover_both_ends_and_a_start_is_quick() {
        let p = a_plan();
        let ready = p.ready_ms();
        let f = frames(&p, 0.0, ready, 1000.0 / 60.0);
        assert_eq!((f.first().unwrap().0, f.last().unwrap().0), (0.0, ready));
        assert!(f.iter().all(|(_, fr)| [fr.x, fr.y, fr.scale, fr.rot, fr.axis, fr.sheet.rect.w].iter().all(|v| v.is_finite())));
        let b = p.beats();
        assert!(b.ready + b.sheet < 1200.0, "Mini is there in just over a second");
        let q = in_full().beats();
        assert!(q.ready + q.sheet < 4000.0 && ms(q.ready + q.end + 100.0) < CLOSE_MAX, "and in four the first time");
    }

    /// The page's opening (ui/shell/src/frame/unfold.css) is the short telling: its light and its spring are these.
    #[test]
    fn the_pages_opening_has_the_same_light_and_the_same_spring() {
        let css = std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../ui/shell/src/frame/unfold.css")).unwrap();
        let rule = |name: &str| {
            let from = css.find(&format!("\n.{name} {{")).unwrap();
            &css[from..from + css[from..].find("\n}").unwrap()]
        };
        for (name, stops) in [("uf-glow", &GLOW_STOPS[..]), ("uf-ring", &RING_STOPS[..]), ("uf-halo", &HALO_STOPS[..])] {
            for ([r, g, b], _, _) in stops {
                assert!(rule(name).contains(&format!("rgba({r},{g},{b},")), "{name}: {r},{g},{b}");
            }
        }
        let from = css.find("@keyframes uf-y").unwrap();
        let curve = &css[from + css[from..].find("linear(").unwrap() + 7..];
        let at: Vec<f64> = curve[..curve.find(')').unwrap()].split(',').map(|v| v.trim().parse().unwrap()).collect();
        // Sampled evenly over its 760 ms; the last part of both is eased to rest.
        for (i, v) in at.iter().enumerate().take(9) {
            assert!((v - spring(760.0 * i as f64 / (at.len() - 1) as f64, 800.0, 0.74)).abs() < 0.002, "point {i}: {v}");
        }
    }

    #[test]
    fn it_is_told_in_full_once_for_each_edition() {
        let dir = std::env::temp_dir().join(format!("mini-unfold-seen-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(!seen(&dir));
        std::fs::write(dir.join("unfold-seen"), (EDITION - 1).to_string()).unwrap();
        assert!(!seen(&dir), "an older one does not count");
        mark_seen(&dir);
        assert!(seen(&dir));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_window_waits_for_the_landing_and_the_page() {
        let t0 = Instant::now();
        let at = |m: f64| t0 + ms(m);
        let beats = a_plan().beats();
        let mut f = Flight::new(t0, beats);
        assert!(f.holds_reveal());
        assert!(f.due(at(100.0)).is_empty());
        // The page drew early: the glass still starts after the breath.
        f.painted(at(300.0));
        assert_eq!(f.due(at(310.0)), vec![Step::Sheet { at_ms: beats.ready }]);
        assert!(f.due(at(320.0)).is_empty(), "once");
        let full = beats.ready + beats.sheet;
        assert!(f.due(at(full - 5.0)).is_empty());
        assert_eq!(f.due(at(full + 1.0)), vec![Step::Reveal]);
        assert!(!f.holds_reveal(), "Mini is there while the glass clears");
        assert_eq!(f.due(at(beats.ready + beats.end + 41.0)), vec![Step::Close]);
        assert!(f.is_closed() && f.deadline().is_none());
    }

    #[test]
    fn a_slow_page_keeps_the_flower_breathing_then_the_window_opens_anyway() {
        let t0 = Instant::now();
        let mut f = Flight::new(t0, a_plan().beats());
        assert!(f.due(t0 + Duration::from_millis(2000)).is_empty());
        assert_eq!(f.deadline(), Some(t0 + GO_MAX));
        let steps = f.due(t0 + GO_MAX);
        assert_eq!(steps, vec![Step::Sheet { at_ms: GO_MAX.as_millis() as f64 }]);
        // A page that draws late, after the breath, starts the sheet when it draws.
        let mut g = Flight::new(t0, a_plan().beats());
        g.painted(t0 + Duration::from_millis(1700));
        assert_eq!(g.due(t0 + Duration::from_millis(1701)), vec![Step::Sheet { at_ms: 1700.0 }]);
    }

    #[test]
    fn a_skip_fades_and_lets_the_window_show_the_normal_way() {
        let t0 = Instant::now();
        let mut f = Flight::new(t0, a_plan().beats());
        assert!(f.skip(t0 + Duration::from_millis(400)));
        assert!(!f.skip(t0 + Duration::from_millis(410)), "once");
        assert!(!f.holds_reveal());
        assert!(f.due(t0 + Duration::from_millis(500)).is_empty());
        assert_eq!(f.due(t0 + Duration::from_millis(600)), vec![Step::Close]);
    }

    #[test]
    fn the_overlay_never_outlives_its_cap() {
        let t0 = Instant::now();
        let mut f = Flight::new(t0, a_plan().beats());
        assert_eq!(f.due(t0 + CLOSE_MAX), vec![Step::Reveal, Step::Close]);
    }

    #[test]
    fn the_page_mark_carries_its_time() {
        assert_eq!(page_script(42), "window.__MINI_UNFOLD_DOCK__ = Object.freeze({ at: 42 });");
    }

    fn brand(path: &str) -> String {
        std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../assets/brand").join(path)).unwrap()
    }

    fn attr(tag: &str, name: &str) -> f64 {
        let at = tag.find(&format!(" {name}=\"")).unwrap_or_else(|| panic!("{name} in {tag}")) + name.len() + 3;
        tag[at..at + tag[at..].find('"').unwrap()].parse().unwrap()
    }

    #[test]
    fn the_flower_is_drawn_from_the_marks_own_numbers() {
        let svg = brand("mini/icon.svg");
        let circles: Vec<&str> = svg.split("<circle").skip(1).collect();
        let gradients: Vec<&str> = svg.split("<linearGradient").skip(1).collect();
        assert_eq!(circles.len(), 6 + 1 + 2, "six petals, the centre, two eyes");
        for (i, p) in MARK_PETALS.iter().enumerate() {
            let (c, g) = (circles[i], gradients[i]);
            assert_eq!((attr(c, "cx"), attr(c, "cy"), attr(c, "r")), (p.centre.0, p.centre.1, MARK_PETAL_R), "petal {}", i + 1);
            assert_eq!((attr(g, "x1"), attr(g, "y1"), attr(g, "x2"), attr(g, "y2")), (p.from.0, p.from.1, p.to.0, p.to.1), "petal {}", i + 1);
            assert!(g.contains("#FFE489") && g.contains("#FC9E3D"));
        }
        assert_eq!((attr(circles[6], "cx"), attr(circles[6], "cy"), attr(circles[6], "r")), MARK_CENTRE);
        assert!(circles[6].contains("#FC9E3D") && MARK_WARM == [0xFC, 0x9E, 0x3D] && MARK_LIGHT == [0xFF, 0xE4, 0x89]);
        for (k, e) in MARK_EYES.iter().enumerate() {
            let c = circles[7 + k];
            assert_eq!((attr(c, "cx"), attr(c, "cy"), attr(c, "r")), (e.0, e.1, MARK_EYE_R));
            assert!(c.contains("#211742") && MARK_INK == [0x21, 0x17, 0x42]);
        }
    }

    #[test]
    fn the_flower_leaves_the_dock_at_the_size_the_dock_draws_it() {
        // The bare binary's icon: the mark is placed at 9.156 to the unit on the 1024 tile.
        assert!(brand("mini-icon.svg").contains("scale(9.156)"));
        // The bundle's glass icon: every layer at 12 to the unit on Icon Composer's 1024 canvas.
        for n in 1..=6 {
            assert!(brand(&format!("Mini.icon/Assets/{n}-petal.svg")).contains("translate(128 128) scale(12)"), "petal {n}");
        }
        assert!((Look::Flat.flower_of_icon() - 0.5723).abs() < 1e-3);
        assert!((Look::Glass.flower_of_icon() - 0.6035).abs() < 1e-3);
        let mut p = a_plan();
        assert_eq!(p.look, Look::Flat);
        let flat = p.start_scale() * p.size;
        p.look = Look::Glass;
        assert!((p.start_scale() * p.size / flat - Look::Glass.flower_of_icon() / Look::Flat.flower_of_icon()).abs() < 1e-6);
        assert!((flat - p.from.w * 0.5723).abs() < 0.1, "the 64-unit canvas at the Dock is the tile's share of it");
    }

    /// The preview page (docs/design/unfold.md) plays these very frames: `MINI_UNFOLD_OUT=<dir> cargo test -p mini-desktop
    /// --lib unfold_dock -- --ignored` writes them.
    #[test]
    #[ignore = "writes the motion's frames for the preview page"]
    fn export_the_frames() {
        let out = PathBuf::from(std::env::var("MINI_UNFOLD_OUT").expect("MINI_UNFOLD_OUT"));
        let num = |v: f64| serde_json::json!((v * 1000.0).round() / 1000.0);
        for full in [false, true] {
            let mut p = Plan { full, look: Look::Glass, ..a_plan() };
            p.pointer = Some(if full { (1080.0, 610.0) } else { (middle(&p.from).0 + 6.0, middle(&p.from).1 + 4.0) });
            let b = p.beats();
            let frames: Vec<Value> = frames(&p, 0.0, b.ready + b.end, 1000.0 / 60.0)
                .iter()
                .map(|(m, f)| {
                    let rc = |q: &Rect| [q.x, q.y, q.w, q.h];
                    let mut v = vec![*m, p.land.0 + f.x, p.land.1 + f.y];
                    v.extend(f.matrix());
                    v.push(f.opacity);
                    f.petals.iter().chain([&f.core, &f.eyes]).for_each(|q| v.extend([q.dx, q.dy, q.rot, q.sx, q.sy, q.opacity]));
                    v.extend(rc(&f.sheet.rect));
                    v.extend([f.sheet.radius, f.sheet.opacity, f.sheet.light, f.soft]);
                    [f.glow, f.ring, f.halo].iter().for_each(|l| v.extend([l.scale, l.opacity]));
                    f.motes.iter().for_each(|g| v.extend([g.x, g.y, g.scale, g.opacity]));
                    Value::Array(v.into_iter().map(num).collect())
                })
                .collect();
            let t = p.times();
            let plan = serde_json::json!({
                "screen": [p.screen.w, p.screen.h], "window": [p.window.x, p.window.y, p.window.w, p.window.h],
                "tile": [p.from.x, p.from.y, p.from.w, p.from.h], "land": p.land, "size": p.size, "pointer": p.pointer,
                "source": source(&p), "ring": ring_radius(&p), "mote": mote_radius(&p), "glow": GLOW_OF_SCREEN, "halo": HALO_OF_FLOWER,
                "stops": { "glow": GLOW_STOPS, "ring": RING_STOPS, "halo": HALO_STOPS, "mote": MOTE_STOPS, "shade": SHADE_STOPS, "round": ROUND_STOPS },
                "moteBox": MOTE_BOX, "shadeBox": SHADE_BOX,
                "up": t.up, "wind": t.wind, "go": t.go, "ready": b.ready, "shown": b.ready + b.sheet, "end": b.ready + b.end,
            });
            let name = if full { "full.json" } else { "start.json" };
            std::fs::write(out.join(name), serde_json::json!({ "plan": plan, "frames": frames }).to_string()).unwrap();
        }
    }
}
