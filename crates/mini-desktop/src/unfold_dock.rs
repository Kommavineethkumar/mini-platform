//! Unfold from the Dock (macOS, lab `labs.unfold`): Mini's opening, started where the person clicked. The glass flower
//! pops out of Mini's own Dock icon (the icon is left as a faint ghost while it is away), shoots up over the desktop,
//! stretched like jelly by its speed, to the middle of the screen, squashes as it lands, wobbles, blinks, and melts into
//! a warm glass blob that spreads into the window as Mini appears under it. Nothing but the flower and that glass is
//! drawn: the desktop stays in view behind it.
//!
//! This file is the part that can be tested without a screen: the saved switch, where the Dock tile is, where the
//! flower lands, every frame of the motion, and the steps the event loop takes (open the warm sheet, show the window,
//! close the overlay). The overlay itself (an AppKit window with Core Animation layers) is `unfold_dock_mac.rs`.
//!
//! The motion after the landing follows the in-window Unfold's keyframes (ui/shell/src/frame/unfold.css) on a quicker
//! clock, so both openings are one design; the flight from the Dock replaces that page's rise from the window's lower
//! edge. The page plays its own opening (in the window) wherever this one does not run: other systems,
//! no Dock tile found, reduced motion, Mini started in full screen or hidden.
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
}

impl Plan {
    /// One unit of the flower's 64-unit canvas once landed.
    pub fn unit(&self) -> f64 {
        self.size / 64.0
    }

    /// The flower's scale at the Dock, against its landed size.
    pub fn start_scale(&self) -> f64 {
        (self.from.w.min(self.from.h) * self.look.flower_of_icon() / self.size).clamp(0.05, 1.0)
    }
}

fn finite(r: &Rect) -> bool {
    [r.x, r.y, r.w, r.h].iter().all(|v| v.is_finite()) && r.w > 0.0 && r.h > 0.0
}

/// The plan for a window at `window` on `screen`, from the Dock tile at `from`: the flower lands on the very middle of
/// the screen (the part windows may use, so between the menu bar and the Dock), at the page's size, wherever the window
/// is. None when anything is off the screen.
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
    let size = (window.w.min(window.h) * 0.22).clamp(88.0, 176.0).round();
    let v = screen.visible;
    let land = (v.x + v.w / 2.0, v.y + v.h / 2.0);
    Some(Plan { screen: f, window, from, edge, land, size, warm: warm.unwrap_or(MARK_WARM), look: Look::Flat })
}

/// For the main window's page, before it loads: this start's opening is the Dock's, so the page does not play its own.
/// `at` is when it started (ms since 1970); the page ignores a mark older than a few seconds (a later reload).
pub fn page_script(at_ms: u128) -> String {
    format!("window.__MINI_UNFOLD_DOCK__ = Object.freeze({{ at: {at_ms} }});")
}

// ---- The motion ----------------------------------------------------------------------------------------------------

/// The flight from the Dock to the landing, in ms: quick, as a thing flung (the reference's takes about a third of a
/// second; this one goes a little slower so the eye can follow the flower it knows).
pub const FLIGHT_MS: f64 = 440.0;
/// The clock the motion after the landing runs on, keyframes in percent, as unfold.css has them (the page's own clock
/// is 1.5 s; over the desktop the same beats run quicker).
pub const CLOCK_MS: f64 = 1200.0;
/// The page's landing, breath, window and end, in percent of its clock.
const LANDED: f64 = 32.0;
const OPENS: f64 = 63.0;
const FULL: f64 = 84.0;
/// The first part (flight, landing, blink, breath) ends here; then the flower waits, breathing, for the page.
pub const STAGE1_MS: f64 = FLIGHT_MS + (OPENS - LANDED) / 100.0 * CLOCK_MS;
/// From the breath to the warm sheet filling the window.
pub const SHEET_MS: f64 = (FULL - OPENS) / 100.0 * CLOCK_MS;
/// The sheet stays whole this long after it fills the window, so the window is surely on screen under it.
pub const HOLD_FULL_MS: f64 = 80.0;
/// The sheet clears, and Mini is there.
pub const CLEAR_MS: f64 = (100.0 - FULL) / 100.0 * CLOCK_MS;
/// The second part, from the breath to the end.
pub const STAGE2_MS: f64 = SHEET_MS + HOLD_FULL_MS + CLEAR_MS;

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

/// How a part of the flower moves inside it: offset in the flower's units (y down), scale and opacity.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Part {
    pub dx: f64,
    pub dy: f64,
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
    /// The lighter wash over it as it grows (the page's `.uf-sheet::after`).
    pub light: f64,
}

/// Everything on screen at one moment.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Frame {
    /// The flower's middle, from the landing point (screen points, y down).
    pub x: f64,
    pub y: f64,
    /// The flower's scale against its landed size, its squash and its lean (degrees, clockwise).
    pub scale: f64,
    pub sx: f64,
    pub sy: f64,
    pub rot: f64,
    pub petals: [Part; 6],
    pub core: Part,
    pub eyes: Part,
    pub shadow: Part,
    pub sheet: Sheet,
}

/// Each petal's direction from the centre (the page's `--ox`/`--oy`), in the mark's order.
pub const PETAL_OUT: [(f64, f64); 6] = [(0.0, -1.0), (0.866, -0.5), (0.866, 0.5), (0.0, 1.0), (-0.866, 0.5), (-0.866, -0.5)];

/// How far each layer trails in flight: the petals most, the centre about half, the eyes least (as unfold.css).
const LAG_PETAL: f64 = 6.0;
const LAG_CORE: f64 = 3.2;
const LAG_EYES: f64 = 1.0;

fn mix(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}

/// The page's percent for a moment after the landing (`m` ms from the start of the flight).
fn pct(m: f64) -> f64 {
    LANDED + (m - FLIGHT_MS) / CLOCK_MS * 100.0
}

/// The flight's path: from the tile's middle straight out of the Dock, bending onto the landing and coming up to it
/// from just below, so the landing's overshoot carries on the climb. `x` is the eased progress, 0 to 1.
fn path(plan: &Plan, x: f64) -> (f64, f64) {
    let p0 = (plan.from.x + plan.from.w / 2.0, plan.from.y + plan.from.h / 2.0);
    let u = plan.unit();
    let p3 = (plan.land.0, plan.land.1 - 3.0 * u);
    let dist = (p3.0 - p0.0).hypot(p3.1 - p0.1).max(1.0);
    let out = plan.edge.out();
    let p1 = (p0.0 + out.0 * dist * 0.55, p0.1 + out.1 * dist * 0.55);
    let p2 = (p3.0, p3.1 + dist * 0.12);
    let b = |a: f64, b1: f64, c: f64, d: f64| {
        let s = 1.0 - x;
        s * s * s * a + 3.0 * s * s * x * b1 + 3.0 * s * x * x * c + x * x * x * d
    };
    (b(p0.0, p1.0, p2.0, p3.0), b(p0.1, p1.1, p2.1, p3.1))
}

const FLIGHT_EASE: Ease = Ease(0.45, 0.0, 0.2, 1.0);
const GROW_EASE: Ease = Ease(0.3, 0.0, 0.2, 1.0);

/// How flat the flower is as it lands: wider, and shorter (`sx`, `sy`).
pub const SQUASH: (f64, f64) = (1.26, 0.8);
/// How much the flower stretches along its way at full speed, and narrows across it.
const STRETCH: (f64, f64) = (0.45, 0.22);

/// The flower's speed on its path at `fl` (0 to 1 of the flight), in points over a 25th of the way.
fn velocity(plan: &Plan, fl: f64) -> (f64, f64) {
    let (a, b) = (path(plan, FLIGHT_EASE.at((fl - 0.02).max(0.0))), path(plan, FLIGHT_EASE.at((fl + 0.02).min(1.0))));
    (b.0 - a.0, b.1 - a.1)
}

/// 0 to 1, easing in and out (for blends).
fn smooth(t: f64) -> f64 {
    let t = t.clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// The page's own keyframes after the landing, for one part. `lag` scales the trailing offsets.
fn css_part(p: f64, lag: f64, settle: &[(f64, f64, Ease)]) -> f64 {
    track(p, settle) * lag
}

/// The trailing offsets the page's keyframes give after the landing (in units of the part's lag).
const SETTLE: [(f64, f64, Ease); 4] = [
    (33.0, -1.6 / 6.0, Ease(0.4, 0.0, 0.5, 1.0)),
    (45.0, 0.5 / 6.0, Ease(0.4, 0.0, 0.5, 1.0)),
    (54.0, 0.0, Ease(0.4, 0.0, 0.2, 1.0)),
    (100.0, 0.0, Ease::LINEAR),
];

/// The frame at `m` ms of the story: 0 to [`STAGE1_MS`] is the flight, the landing and the breath; from there the
/// sheet. `ms` past [`STAGE1_MS`] count from the moment the sheet starts (the wait in between draws [`STAGE1_MS`]).
pub fn frame(plan: &Plan, m: f64) -> Frame {
    let u = plan.unit();
    let fl = (m / FLIGHT_MS).clamp(0.0, 1.0);
    let landed = m >= FLIGHT_MS;
    let p = pct(m.max(FLIGHT_MS));

    // Where the flower is, and how it holds itself.
    let (x, y) = if landed {
        let dy = track(p, &[(32.0, -3.0, Ease(0.4, 0.0, 0.5, 1.0)), (42.0, 0.8, Ease(0.4, 0.0, 0.5, 1.0)), (50.0, 0.0, Ease::LINEAR)]);
        (0.0, dy * u)
    } else {
        let at = path(plan, FLIGHT_EASE.at(fl));
        (at.0 - plan.land.0, at.1 - plan.land.1)
    };
    let (scale, sx, sy, rot) = if landed {
        // It lands flat, springs up taller, and settles, as jelly does.
        let e = Ease(0.3, 0.0, 0.4, 1.0);
        let sxk = [(32.0, SQUASH.0, e), (38.0, 0.94, e), (44.0, 1.03, e), (50.0, 0.995, e), (54.0, 1.0, Ease::LINEAR)];
        let syk = [(32.0, SQUASH.1, e), (38.0, 1.07, e), (44.0, 0.98, e), (50.0, 1.004, e), (54.0, 1.0, Ease::LINEAR)];
        (1.0, track(p, &sxk), track(p, &syk), 0.0)
    } else {
        // Popped out of the icon (a little larger for a moment), then growing to its landed size.
        let pop = if fl < 0.2 { 1.0 + 0.12 * (std::f64::consts::PI * fl / 0.2).sin() } else { 1.0 };
        let grow = mix(plan.start_scale(), 1.0, GROW_EASE.at(fl));
        // Stretched along its way by its speed, narrower across it; flattening as it comes in to land.
        let (vx, vy) = velocity(plan, fl);
        let k = (vx.hypot(vy) / (plan.size * 0.9)).min(1.0);
        let (along, across) = (1.0 + STRETCH.0 * k, 1.0 - STRETCH.1 * k);
        let (sx, sy) = if vy.abs() >= vx.abs() { (across, along) } else { (along, across) };
        let arrive = smooth((fl - 0.8) / 0.2);
        // It leans a little into the way it travels, and is upright as it lands.
        let side = if plan.land.0 >= plan.from.x + plan.from.w / 2.0 { 1.0 } else { -1.0 };
        let lean = if fl < 0.8 { 4.0 * side * (std::f64::consts::PI * fl / 0.8).sin() } else { 0.0 };
        (grow * pop, mix(sx, SQUASH.0, arrive), mix(sy, SQUASH.1, arrive), lean)
    };

    // In flight the layers trail behind the way the flower moves, harder where it moves fastest; by the landing they
    // have come round to the page's keyframes.
    let trail = |lag: f64| -> (f64, f64) {
        if landed {
            return (0.0, css_part(p, lag, &SETTLE));
        }
        let (vx, vy) = velocity(plan, fl);
        let len = vx.hypot(vy);
        let peak = plan.size * 0.9;
        let k = (len / peak).min(1.0);
        let fade = 1.0 - Ease(0.4, 0.0, 0.6, 1.0).at(((fl - 0.75) / 0.25).clamp(0.0, 1.0));
        let (tx, ty) = if len > 0.0 { (-vx / len * lag * k * fade, -vy / len * lag * k * fade) } else { (0.0, 0.0) };
        let end = css_part(pct(FLIGHT_MS), lag, &SETTLE) * (1.0 - fade);
        (tx, ty + end)
    };

    // In the breath the petals draw in a little and swell, gathering into one drop of jelly; then they melt into the
    // warm glass that spreads from under them.
    let gather = if p <= 54.0 { 0.0 } else { Ease(0.4, 0.0, 0.2, 1.0).at(((p - 54.0) / 9.0).min(1.0)) };
    let melt = Ease(0.4, 0.0, 0.6, 1.0).at(((p - OPENS) / 6.0).clamp(0.0, 1.0));
    let petals = std::array::from_fn(|i| {
        let (ox, oy) = PETAL_OUT[i];
        let (tx, ty) = trail(LAG_PETAL);
        let shrink = if landed { 1.0 } else { mix(0.92, 1.0, fl) };
        let pull = -1.6 * gather - 2.0 * melt;
        let s = shrink * mix(1.0, 1.08, gather) * mix(1.0, 1.3, melt);
        Part { dx: tx + ox * pull, dy: ty + oy * pull, sx: s, sy: s, opacity: 1.0 - melt }
    });

    let core = {
        let (tx, ty) = trail(LAG_CORE);
        let s = if landed { track(p, &[(54.0, 1.0, Ease::LINEAR), (57.0, 1.0, Ease(0.4, 0.0, 0.6, 1.0)), (61.0, 0.92, Ease(0.3, 0.0, 0.3, 1.0)), (63.0, 1.0, Ease::LINEAR)]) } else { mix(0.94, 1.0, fl) };
        let s = s * mix(1.0, 1.5, melt);
        Part { dx: tx, dy: ty, sx: s, sy: s, opacity: 1.0 - melt }
    };

    let eyes = {
        let (tx, ty) = trail(LAG_EYES);
        let blink = track(p, &[(47.0, 1.0, Ease(0.5, 0.0, 0.5, 1.0)), (49.5, 0.08, Ease(0.5, 0.0, 0.5, 1.0)), (52.0, 1.0, Ease::LINEAR)]);
        let grow = track(p, &[(63.0, 1.0, Ease::LINEAR), (67.0, 1.3, Ease::LINEAR)]);
        let opacity = track(p, &[(63.0, 1.0, Ease::LINEAR), (67.0, 0.0, Ease::LINEAR)]);
        Part { dx: tx, dy: ty, sx: grow, sy: blink * grow, opacity }
    };

    // The warm glow under the flower comes in as it lands, and goes as the window opens.
    let shadow = if landed {
        let s = track(p, &[(32.0, 1.04, Ease(0.2, 0.7, 0.3, 1.0)), (40.0, 1.0, Ease::LINEAR), (58.0, 1.0, Ease::LINEAR), (64.0, 1.4, Ease::LINEAR)]);
        Part {
            dx: 0.0,
            dy: track(p, &[(32.0, 1.0, Ease(0.2, 0.7, 0.3, 1.0)), (40.0, 0.0, Ease::LINEAR)]),
            sx: s,
            sy: s,
            opacity: track(p, &[(32.0, 0.6, Ease(0.2, 0.7, 0.3, 1.0)), (40.0, 0.9, Ease::LINEAR), (58.0, 0.9, Ease::LINEAR), (64.0, 0.0, Ease::LINEAR)]),
        }
    } else {
        Part { dx: 0.0, dy: 1.0, sx: 1.04, sy: 1.04, opacity: 0.6 * ((fl - 0.7) / 0.3).clamp(0.0, 1.0) }
    };

    let sheet = sheet_at(plan, m);
    Frame { x, y, scale, sx, sy, rot, petals, core, eyes, shadow, sheet }
}

/// The flower's radius in its own units (the petals reach from 2 to 62 of 64): the warm glass starts this size.
const BLOB_UNITS: f64 = 30.0;

/// The warm glass at `m` ms of the story: a drop the size of the flower that spreads into the window (wider first, so
/// it is a capsule on the way, rounder than the window until the end), holds while the window shows under it, and
/// clears. It is a little see-through as it spreads, and whole once it fills the window.
fn sheet_at(plan: &Plan, m: f64) -> Sheet {
    let r0 = BLOB_UNITS * plan.unit();
    let (cx, cy) = plan.land;
    let w = plan.window;
    let into = m - STAGE1_MS;
    let t = (into / SHEET_MS).clamp(0.0, 1.0);
    let (ow, oh) = (Ease(0.45, 0.0, 0.1, 1.0).at(t), Ease(0.6, 0.0, 0.1, 1.0).at(t));
    let rect = Rect { x: mix(cx - r0, w.x, ow), y: mix(cy - r0, w.y, oh), w: mix(2.0 * r0, w.w, ow), h: mix(2.0 * r0, w.h, oh) };
    let round = rect.w.min(rect.h) / 2.0;
    let radius = mix(round, WINDOW_CORNER, oh * oh).min(round);
    let opacity = if into < 0.0 {
        0.0
    } else if into <= SHEET_MS {
        mix(0.0, 0.9, (into / 60.0).min(1.0)) + 0.1 * t
    } else if into <= SHEET_MS + HOLD_FULL_MS {
        1.0
    } else {
        1.0 - Ease(0.4, 0.0, 0.6, 1.0).at(((into - SHEET_MS - HOLD_FULL_MS) / CLEAR_MS).clamp(0.0, 1.0))
    };
    // The lighter wash: from 66% of the clock to the fill (84%).
    let light_from = (66.0 - OPENS) / 100.0 * CLOCK_MS;
    let light = 0.82 * ((into - light_from) / (SHEET_MS - light_from)).clamp(0.0, 1.0);
    Sheet { rect, radius, opacity, light }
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
pub const CLOSE_MAX: Duration = Duration::from_millis(6000);
/// A skipped opening fades this fast.
pub const SKIP_FADE: Duration = Duration::from_millis(200);

/// What the event loop does next.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Step {
    /// Start the warm sheet this many ms after the flight's start (it may be now or a little later).
    Sheet { at_ms: f64 },
    /// Show Mini's window: the sheet covers where it will be.
    Reveal,
    /// Take the overlay away.
    Close,
}

/// The opening's progress, as the event loop sees it.
#[derive(Debug, Clone, PartialEq)]
pub struct Flight {
    start: Instant,
    painted: Option<Instant>,
    go: Option<Instant>,
    sheet_sent: bool,
    revealed: bool,
    skipped: Option<Instant>,
    closed: bool,
}

impl Flight {
    pub fn new(start: Instant) -> Flight {
        Flight { start, painted: None, go: None, sheet_sent: false, revealed: false, skipped: None, closed: false }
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
        self.start + Duration::from_secs_f64(d.max(0.0) / 1000.0)
    }

    /// When the sheet starts: after the breath, once the page has drawn, and at the latest when waiting has gone on
    /// long enough.
    fn go_at(&self) -> Instant {
        let earliest = self.after(STAGE1_MS);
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
            let full = go + Duration::from_secs_f64(SHEET_MS / 1000.0);
            if !self.revealed && now >= full {
                self.revealed = true;
                steps.push(Step::Reveal);
            }
            let end = go + Duration::from_secs_f64((STAGE2_MS + 40.0) / 1000.0);
            if now >= end {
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
            if self.revealed { go + Duration::from_secs_f64((STAGE2_MS + 40.0) / 1000.0) } else { go + Duration::from_secs_f64(SHEET_MS / 1000.0) }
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
        assert_eq!(p.size, 154.0, "22% of the window's shorter side, as the page");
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

    #[test]
    fn the_flight_starts_on_the_tile_and_ends_on_the_landing() {
        let p = a_plan();
        let first = frame(&p, 0.0);
        let tile = (p.from.x + p.from.w / 2.0, p.from.y + p.from.h / 2.0);
        assert!((p.land.0 + first.x - tile.0).abs() < 1e-6 && (p.land.1 + first.y - tile.1).abs() < 1e-6, "on the Dock tile");
        assert!((first.scale - p.start_scale()).abs() < 1e-9, "the size of the Dock's icon");
        // It rises out of the Dock first, stretched tall by its speed.
        let rising = frame(&p, 120.0);
        assert!(rising.y < first.y - 5.0);
        assert!(rising.sy > 1.15 && rising.sx < 0.95, "stretched along its way: {} x {}", rising.sx, rising.sy);
        let landed = frame(&p, FLIGHT_MS);
        assert!(landed.x.abs() < 1e-6 && (landed.y + 3.0 * p.unit()).abs() < 1e-6, "lands a touch high, as the page");
        assert_eq!((landed.sx, landed.sy), SQUASH, "and lands squashed flat");
        // The landing and the page's keyframes meet without a jump.
        let before = frame(&p, FLIGHT_MS - 1.0);
        assert!((before.scale * before.sx - landed.scale * landed.sx).abs() < 0.01);
        assert!((before.scale * before.sy - landed.scale * landed.sy).abs() < 0.01);
        assert!((before.petals[0].dy - landed.petals[0].dy).abs() < 0.2);
        assert!((before.rot - landed.rot).abs() < 0.5);
        // After the bounce it rests.
        let rest = frame(&p, STAGE1_MS);
        assert_eq!((rest.x, rest.y, rest.sx, rest.sy, rest.rot), (0.0, 0.0, 1.0, 1.0, 0.0));
        assert_eq!(frame(&p, STAGE1_MS - 1.0).sheet.opacity, 0.0, "the sheet waits for the page");
    }

    #[test]
    fn the_eyes_blink_once_after_the_landing() {
        let p = a_plan();
        let at = |pc: f64| frame(&p, FLIGHT_MS + (pc - LANDED) / 100.0 * CLOCK_MS).eyes.sy;
        assert!(at(49.5) < 0.1);
        assert!((at(45.0) - 1.0).abs() < 1e-9 && (at(53.0) - 1.0).abs() < 1e-9);
    }

    #[test]
    fn the_sheet_opens_to_the_window_holds_and_clears() {
        let p = a_plan();
        let s0 = frame(&p, STAGE1_MS).sheet;
        assert!((s0.rect.w - 60.0 * p.unit()).abs() < 1e-9, "the size of the flower");
        assert!((s0.rect.x + s0.rect.w / 2.0 - p.land.0).abs() < 1e-9, "where the flower is");
        // On its way it is wider than tall against the window, and rounder than the window.
        let mid = frame(&p, STAGE1_MS + SHEET_MS * 0.4).sheet;
        assert!(mid.rect.w / p.window.w > mid.rect.h / p.window.h && mid.radius > WINDOW_CORNER);
        assert!(mid.opacity > 0.85 && mid.opacity < 1.0, "a little see-through while it spreads");
        let full = frame(&p, STAGE1_MS + SHEET_MS).sheet;
        assert_eq!((full.rect, full.radius, full.opacity), (p.window, WINDOW_CORNER, 1.0));
        assert!((full.light - 0.82).abs() < 1e-9);
        assert_eq!(frame(&p, STAGE1_MS + SHEET_MS + HOLD_FULL_MS).sheet.opacity, 1.0, "held while the window shows");
        assert!(frame(&p, STAGE1_MS + STAGE2_MS).sheet.opacity < 1e-9);
        let gone = frame(&p, STAGE1_MS + STAGE2_MS);
        assert!(gone.petals.iter().all(|pt| pt.opacity < 1e-9) && gone.core.opacity == 0.0 && gone.eyes.opacity == 0.0);
        // The petals melt into it, close to the flower, not out over the desktop.
        let melting = frame(&p, STAGE1_MS + SHEET_MS * 0.2);
        assert!(melting.petals[0].dy.abs() < 6.0 && melting.petals[0].opacity < 1.0);
    }

    #[test]
    fn frames_cover_both_ends() {
        let p = a_plan();
        let f = frames(&p, 0.0, STAGE1_MS, 1000.0 / 60.0);
        assert_eq!(f.first().unwrap().0, 0.0);
        assert_eq!(f.last().unwrap().0, STAGE1_MS);
        assert!(f.len() >= 45);
        assert!(f.iter().all(|(_, fr)| [fr.x, fr.y, fr.scale, fr.rot, fr.sheet.rect.w].iter().all(|v| v.is_finite())));
    }

    #[test]
    fn the_window_waits_for_the_landing_and_the_page() {
        let t0 = Instant::now();
        let ms = |m: u64| t0 + Duration::from_millis(m);
        let mut f = Flight::new(t0);
        assert!(f.holds_reveal());
        assert!(f.due(ms(100)).is_empty());
        // The page drew early: the sheet still starts after the breath.
        f.painted(ms(300));
        let steps = f.due(ms(310));
        assert_eq!(steps, vec![Step::Sheet { at_ms: STAGE1_MS }]);
        assert!(f.due(ms(320)).is_empty(), "once");
        let full = STAGE1_MS + SHEET_MS;
        assert!(f.due(ms(full as u64 - 5)).is_empty());
        assert_eq!(f.due(ms(full as u64 + 1)), vec![Step::Reveal]);
        assert!(!f.holds_reveal());
        assert_eq!(f.due(ms((STAGE1_MS + STAGE2_MS + 41.0) as u64)), vec![Step::Close]);
        assert!(f.is_closed() && f.deadline().is_none());
    }

    #[test]
    fn a_slow_page_keeps_the_flower_breathing_then_the_window_opens_anyway() {
        let t0 = Instant::now();
        let mut f = Flight::new(t0);
        assert!(f.due(t0 + Duration::from_millis(2000)).is_empty());
        assert_eq!(f.deadline(), Some(t0 + GO_MAX));
        let steps = f.due(t0 + GO_MAX);
        assert_eq!(steps, vec![Step::Sheet { at_ms: GO_MAX.as_millis() as f64 }]);
        // A page that draws late, after the breath, starts the sheet when it draws.
        let mut g = Flight::new(t0);
        g.painted(t0 + Duration::from_millis(1700));
        assert_eq!(g.due(t0 + Duration::from_millis(1701)), vec![Step::Sheet { at_ms: 1700.0 }]);
    }

    #[test]
    fn a_skip_fades_and_lets_the_window_show_the_normal_way() {
        let t0 = Instant::now();
        let mut f = Flight::new(t0);
        assert!(f.skip(t0 + Duration::from_millis(400)));
        assert!(!f.skip(t0 + Duration::from_millis(410)), "once");
        assert!(!f.holds_reveal());
        assert!(f.due(t0 + Duration::from_millis(500)).is_empty());
        assert_eq!(f.due(t0 + Duration::from_millis(600)), vec![Step::Close]);
    }

    #[test]
    fn the_overlay_never_outlives_its_cap() {
        let t0 = Instant::now();
        let mut f = Flight::new(t0);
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

}
