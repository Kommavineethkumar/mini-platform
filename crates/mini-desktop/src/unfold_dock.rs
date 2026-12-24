//! Unfold from the Dock (macOS, lab `labs.unfold`): Mini's opening, started where the person clicked. A warm light stirs
//! at Mini's own Dock icon and a few grains of pollen rise; the flower crouches in its tile (which is left as a faint
//! ghost while it is away), leaps over the desktop, stretched like jelly along its way, to the middle of the screen,
//! squashes as it lands, looks at the pointer and blinks. Its warm centre opens into glass that spreads into the window
//! in front of it, and as Mini appears the flower peeks over the window's edge, looks at what it opened, and ducks back
//! behind it, home to the Dock. Nothing but that is drawn: the desktop stays in view behind it.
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
    /// Where the pointer was when it started: the flower looks there once it has landed.
    pub pointer: Option<(f64, f64)>,
    /// The first time (the switch was just turned on): it also waves before it opens.
    pub hello: bool,
    /// Where it peeks over the window's edge once Mini is there; none when no edge has room beside it.
    pub perch: Option<Perch>,
}

/// The flower's place behind an edge of the window, from which it peeks out.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Perch {
    /// Its middle while it is hidden behind the window (screen points).
    pub hidden: (f64, f64),
    /// The way out from behind the window.
    pub out: (f64, f64),
    /// How far its middle moves out, to show both eyes.
    pub reach: f64,
    /// Its scale there, against its landed size.
    pub scale: f64,
    /// Its turn there, in degrees clockwise (its head points out).
    pub rot: f64,
    /// The part of the screen it may be seen in: what is beyond that edge.
    pub beyond: Rect,
}

/// How much of the flower shows when it peeks, and how far inside the edge it hides, in its units.
const PEEK_UNITS: f64 = 36.0;
const HIDE_UNITS: f64 = 33.0;
/// It rises a little past its place before it settles.
const PEEK_OVER: f64 = 1.1;
/// It peeks at most this large, and not at all when there is only room for less than the smallest.
const PEEK_SCALE: (f64, f64) = (0.36, 0.8);

/// Over the window's top edge when there is room above it, else past the side with more room.
fn perch(screen: &Screen, window: &Rect, land: (f64, f64), unit: f64) -> Option<Perch> {
    let (f, v, w) = (screen.frame, screen.visible, *window);
    let fit = |room: f64| ((room - 4.0) / ((PEEK_UNITS + (PEEK_OVER - 1.0) * (PEEK_UNITS + HIDE_UNITS)) * unit)).min(PEEK_SCALE.1);
    // The middle of the flower along an edge from `lo` to `hi`, clear of its corners.
    let along = |want: f64, lo: f64, hi: f64, r: f64| if hi - lo > 2.0 * r { want.clamp(lo + r, hi - r) } else { (lo + hi) / 2.0 };
    let top = fit(w.y - v.y);
    let (left, right) = (fit(w.x - v.x), fit(v.x + v.w - (w.x + w.w)));
    let (scale, out) = if top >= PEEK_SCALE.0 {
        (top, (0.0, -1.0))
    } else if right >= left && right >= PEEK_SCALE.0 {
        (right, (1.0, 0.0))
    } else if left >= PEEK_SCALE.0 {
        (left, (-1.0, 0.0))
    } else {
        return None;
    };
    let r = HIDE_UNITS * unit * scale;
    let (hidden, beyond) = if out.1 < 0.0 {
        ((along(land.0, w.x, w.x + w.w, r), w.y + r), Rect { x: f.x, y: f.y, w: f.w, h: w.y - f.y })
    } else {
        let y = along(w.y + w.h * 0.3, w.y, w.y + w.h, r);
        if out.0 > 0.0 {
            let edge = w.x + w.w;
            ((edge - r, y), Rect { x: edge, y: f.y, w: f.x + f.w - edge, h: f.h })
        } else {
            ((w.x + r, y), Rect { x: f.x, y: f.y, w: w.x - f.x, h: f.h })
        }
    };
    let reach = r + (PEEK_UNITS - 30.0) * unit * scale;
    Some(Perch { hidden, out, reach, scale, rot: 90.0 * out.0, beyond })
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

    /// How long the wave takes, when there is one.
    fn wave_ms(&self) -> f64 {
        if self.hello { WAVE_MS } else { 0.0 }
    }

    /// When the flower is ready to open, in ms of the story; there it waits for the page.
    pub fn ready_ms(&self) -> f64 {
        READY_MS + self.wave_ms()
    }

    /// The story after the flower is ready, in ms from the moment the glass starts.
    pub fn beats(&self) -> Beats {
        let (home, end) = if self.perch.is_some() { (SHEET_MS + HOME_MS, SHEET_MS + HOME_MS + GLINT_MS) } else { (SHEET_MS, SHEET_MS + HOLD_FULL_MS + CLEAR_MS) };
        Beats { ready: self.ready_ms(), home, end }
    }
}

fn finite(r: &Rect) -> bool {
    [r.x, r.y, r.w, r.h].iter().all(|v| v.is_finite()) && r.w > 0.0 && r.h > 0.0
}

/// How large the flower lands, against the window's shorter side: larger than the page's (which has only the window to
/// be in), so that over a whole desktop it is someone who has come to see you.
const SIZE_OF_WINDOW: f64 = 0.28;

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
    let size = (window.w.min(window.h) * SIZE_OF_WINDOW).clamp(100.0, 220.0).round();
    let v = screen.visible;
    let land = (v.x + v.w / 2.0, v.y + v.h / 2.0);
    Some(Plan { screen: f, window, from, edge, land, size, warm: warm.unwrap_or(MARK_WARM), look: Look::Flat, pointer: None, hello: false, perch: perch(screen, &window, land, size / 64.0) })
}

/// For the main window's page, before it loads: this start's opening is the Dock's, so the page does not play its own.
/// `at` is when it started (ms since 1970); the page ignores a mark older than a few seconds (a later reload).
pub fn page_script(at_ms: u128) -> String {
    format!("window.__MINI_UNFOLD_DOCK__ = Object.freeze({{ at: {at_ms} }});")
}

// ---- The motion ----------------------------------------------------------------------------------------------------

/// The stir before the leap, in ms: light at the Dock, the first grains of pollen, and the flower crouching in its tile.
/// Something is about to happen, and the eye is there when it does.
pub const STIR_MS: f64 = 170.0;
/// The leap from the Dock to the middle of the screen: quick, as a thing flung.
pub const LEAP_MS: f64 = 350.0;
/// When the flower lands.
pub const LAND_MS: f64 = STIR_MS + LEAP_MS;
/// The clock the motion after the landing runs on, keyframes in percent, as unfold.css has them (the page's own clock
/// is longer; over the desktop the same beats run quicker).
pub const CLOCK_MS: f64 = 1200.0;
/// The page's landing, rest (after the blink), breath, window and end, in percent of its clock.
const LANDED: f64 = 32.0;
const RESTS: f64 = 54.0;
const OPENS: f64 = 63.0;
const FULL: f64 = 84.0;
/// The first part (leap, landing, look, blink, breath) ends here, without a wave; then the flower waits, breathing, for
/// the page.
pub const READY_MS: f64 = LAND_MS + (OPENS - LANDED) / 100.0 * CLOCK_MS;
/// The first time, it waves one petal between the blink and the breath.
pub const WAVE_MS: f64 = 1050.0;
/// From the breath to the warm glass filling the window.
pub const SHEET_MS: f64 = (FULL - OPENS) / 100.0 * CLOCK_MS;
/// The glass stays whole this long after it fills the window, so the window is surely on screen under it.
pub const HOLD_FULL_MS: f64 = 80.0;
/// The glass clears, and Mini is there.
pub const CLEAR_MS: f64 = (100.0 - FULL) / 100.0 * CLOCK_MS;
/// The peek, in ms from the glass filling the window (Mini can be used all the while): out from behind the edge, up,
/// settled, down again, and gone home.
const PEEK_AT: f64 = 140.0;
const PEEK_UP: f64 = 340.0;
const PEEK_REST: f64 = 480.0;
const DUCK_AT: f64 = 1180.0;
const HOME_MS: f64 = 1400.0;
/// The light at the Dock as the flower gets home.
const GLINT_MS: f64 = 260.0;

/// The moments the event loop needs: see [`Plan::beats`].
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Beats {
    /// When the flower is ready to open (ms of the story).
    pub ready: f64,
    /// When the flower is back in the Dock, and when the overlay is done (ms from the start of the glass).
    pub home: f64,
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
    /// The flower's scale against its landed size, how it is stretched (`sy` along `axis`, `sx` across it; the axis in
    /// degrees clockwise from upright) and its lean (degrees, clockwise).
    pub scale: f64,
    pub sx: f64,
    pub sy: f64,
    pub axis: f64,
    pub rot: f64,
    pub petals: [Part; 6],
    pub core: Part,
    pub eyes: Part,
    pub shadow: Part,
    pub sheet: Sheet,
    /// The part of the screen the flower may be seen in (all of it until it hides behind the window).
    pub clip: Rect,
    /// The light at the Dock, and the ring of light that spreads from it as the flower leaps.
    pub glow: Light,
    pub ring: Light,
    pub motes: [Mote; MOTES],
}

impl Frame {
    /// The flower's lean, stretch and scale as one matrix, `[xx, xy, yx, yy]`: a point `(x, y)` of the flower lands at
    /// `(xx * x + xy * y, yx * x + yy * y)` from its middle.
    pub fn matrix(&self) -> [f64; 4] {
        let (s, c) = self.axis.to_radians().sin_cos();
        let (a, b, d) = (self.sx * c * c + self.sy * s * s, (self.sx - self.sy) * s * c, self.sx * s * s + self.sy * c * c);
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

/// The grains that rise from the Dock, and all of them with the six the landing shakes loose.
const RISING: usize = 10;
pub const MOTES: usize = RISING + 6;

/// Each petal's direction from the centre (the page's `--ox`/`--oy`), in the mark's order.
pub const PETAL_OUT: [(f64, f64); 6] = [(0.0, -1.0), (0.866, -0.5), (0.866, 0.5), (0.0, 1.0), (-0.866, 0.5), (-0.866, -0.5)];

/// How far the petals and the centre trail in flight (as unfold.css). The eyes lead instead: it looks where it goes.
const LAG_PETAL: f64 = 6.0;
const LAG_CORE: f64 = 3.2;
const LEAD_EYES: f64 = 2.4;
/// How far the eyes move inside the centre when the flower looks somewhere (its units, sideways and up or down).
const GAZE: (f64, f64) = (3.4, 2.6);

fn mix(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}

/// How far `t` has come from `a` to `b`, 0 to 1.
fn span(t: f64, a: f64, b: f64) -> f64 {
    ((t - a) / (b - a)).clamp(0.0, 1.0)
}

fn middle(r: &Rect) -> (f64, f64) {
    (r.x + r.w / 2.0, r.y + r.h / 2.0)
}

/// Where the story is on the page's clock (percent) at `m` ms, and how far through the wave (0 to 1) while it waves.
fn story(plan: &Plan, m: f64) -> (f64, Option<f64>) {
    let pct = |m: f64| LANDED + (m.max(LAND_MS) - LAND_MS) / CLOCK_MS * 100.0;
    let from = LAND_MS + (RESTS - LANDED) / 100.0 * CLOCK_MS;
    let wave = plan.wave_ms();
    if wave > 0.0 && m > from {
        if m < from + wave {
            return (RESTS, Some((m - from) / wave));
        }
        return (pct(m - wave), None);
    }
    (pct(m), None)
}

/// The leap's path: from the tile's middle straight out of the Dock, bending onto the landing and coming up to it
/// from just below, so the landing's overshoot carries on the climb. `x` is the eased progress, 0 to 1.
fn path(plan: &Plan, x: f64) -> (f64, f64) {
    let p0 = middle(&plan.from);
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

/// It leaves fast: the crouch has done the slow start.
const LEAP_EASE: Ease = Ease(0.32, 0.0, 0.2, 1.0);
const GROW_EASE: Ease = Ease(0.3, 0.0, 0.2, 1.0);

/// How flat the flower is as it lands: wider, and shorter (`sx`, `sy`).
pub const SQUASH: (f64, f64) = (1.26, 0.8);
/// How far down it crouches in its tile before it leaps: wider, and shorter.
const CROUCH: (f64, f64) = (0.13, 0.2);
/// How much the flower stretches along its way at full speed, and narrows across it.
const STRETCH: (f64, f64) = (0.4, 0.2);

/// The flower's speed on its path at `fl` (0 to 1 of the leap), in points over a 25th of the way.
fn velocity(plan: &Plan, fl: f64) -> (f64, f64) {
    let (a, b) = (path(plan, LEAP_EASE.at((fl - 0.02).max(0.0))), path(plan, LEAP_EASE.at((fl + 0.02).min(1.0))));
    (b.0 - a.0, b.1 - a.1)
}

/// How fast that is, 0 to 1, against the fastest it goes: the same on a small screen and a large one.
fn haste(plan: &Plan, (vx, vy): (f64, f64)) -> f64 {
    let from = middle(&plan.from);
    let far = (plan.land.0 - from.0).hypot(plan.land.1 - from.1).max(1.0);
    (vx.hypot(vy) / (far * 0.09)).min(1.0)
}

/// 0 to 1, easing in and out (for blends).
fn smooth(t: f64) -> f64 {
    let t = t.clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// The trailing offsets the page's keyframes give after the landing (in units of the part's lag).
const SETTLE: [(f64, f64, Ease); 4] = [
    (33.0, -1.6 / 6.0, Ease(0.4, 0.0, 0.5, 1.0)),
    (45.0, 0.5 / 6.0, Ease(0.4, 0.0, 0.5, 1.0)),
    (54.0, 0.0, Ease(0.4, 0.0, 0.2, 1.0)),
    (100.0, 0.0, Ease::LINEAR),
];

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

/// The frame at `m` ms of the story: 0 to [`Plan::ready_ms`] is the stir, the leap, the landing and the breath; from
/// there the glass and the peek. `m` past it counts from the moment the glass starts (the wait in between draws the
/// ready frame).
pub fn frame(plan: &Plan, m: f64) -> Frame {
    let fl = span(m, STIR_MS, LAND_MS);
    let landed = m >= LAND_MS;
    let into = m - plan.ready_ms();
    let (p, wave) = story(plan, m);
    // The wave comes in and goes out softly; the raised petal swings two and a half times.
    let hail = wave.map_or(0.0, |w| smooth(w / 0.16) * smooth((1.0 - w) / 0.16));
    let swing = wave.map_or(0.0, |w| (w * 2.5 * std::f64::consts::TAU).sin()) * hail;

    let pose = if into > 0.0 {
        behind(plan, into)
    } else if landed {
        settling(plan, p, hail, swing)
    } else {
        leaping(plan, m, fl)
    };

    // In flight the layers trail behind the way the flower moves, harder where it moves fastest; by the landing they
    // have come round to the page's keyframes.
    let (vx, vy) = if landed { (0.0, 0.0) } else { velocity(plan, fl) };
    let len = vx.hypot(vy);
    let k = haste(plan, (vx, vy)) * (1.0 - Ease(0.4, 0.0, 0.6, 1.0).at(span(fl, 0.75, 1.0)));
    let way = if len > 0.0 { (vx / len * k, vy / len * k) } else { (0.0, 0.0) };
    let settle = if landed { 1.0 } else { Ease(0.4, 0.0, 0.6, 1.0).at(span(fl, 0.75, 1.0)) };
    let trail = |lag: f64| (-way.0 * lag, -way.1 * lag + track(p, &SETTLE) * lag * settle);

    // In the breath the petals draw in a little and swell, before the centre opens; behind the glass they let go again.
    let gather = Ease(0.4, 0.0, 0.2, 1.0).at(span(p, RESTS, OPENS)) * (1.0 - span(into, 0.0, SHEET_MS));
    let petals = std::array::from_fn(|i| {
        let (ox, oy) = PETAL_OUT[i];
        let (tx, ty) = trail(LAG_PETAL);
        let s = mix(0.92, 1.0, fl) * mix(1.0, 1.08, gather);
        let pull = -1.6 * gather;
        // The upper right petal is the one it waves: lifted out, and swung about the flower's middle.
        let (wx, wy) = if i == 1 {
            let (sn, cs) = (-6.0 * hail + 17.0 * swing).to_radians().sin_cos();
            let r = 16.0 + 9.0 * hail;
            (r * (ox * cs - oy * sn) - 16.0 * ox, r * (ox * sn + oy * cs) - 16.0 * oy)
        } else {
            (0.0, 0.0)
        };
        Part { dx: tx + ox * pull + wx, dy: ty + oy * pull + wy, sx: s, sy: s, opacity: 1.0 }
    });

    let core = {
        let (tx, ty) = trail(LAG_CORE);
        let breath = track(p, &[(57.0, 1.0, Ease(0.4, 0.0, 0.6, 1.0)), (61.0, 0.92, Ease(0.3, 0.0, 0.3, 1.0)), (63.0, 1.0, Ease::LINEAR)]);
        let s = mix(0.94, 1.0, fl) * breath;
        Part { dx: tx, dy: ty, sx: s, sy: s, opacity: 1.0 }
    };

    let shadow = shadow_at(p, fl, landed);
    Frame {
        x: pose.x - plan.land.0,
        y: pose.y - plan.land.1,
        scale: pose.scale,
        sx: pose.sx,
        sy: pose.sy,
        axis: pose.axis,
        rot: pose.rot,
        petals,
        core,
        eyes: eyes_at(plan, p, into, hail, way),
        shadow,
        sheet: sheet_at(plan, into),
        clip: clip_at(plan, into),
        glow: glow_at(plan, m, into),
        ring: ring_at(m),
        motes: std::array::from_fn(|i| mote_at(plan, i, m)),
    }
}

/// In the tile, crouching towards the Dock, and then on its way.
fn leaping(plan: &Plan, m: f64, fl: f64) -> Pose {
    let (x, y) = path(plan, LEAP_EASE.at(fl));
    let out = plan.edge.out();
    let crouch = if fl <= 0.0 { smooth(m / (STIR_MS * 0.8)) } else { 1.0 - smooth(fl / 0.14) };
    // Stretched along its way by its speed, narrower across it; flattening as it comes in to land.
    let (vx, vy) = velocity(plan, fl);
    let k = haste(plan, (vx, vy));
    let arrive = smooth((fl - 0.8) / 0.2);
    let sx = (1.0 - STRETCH.1 * k) * (1.0 + CROUCH.0 * crouch);
    let sy = (1.0 + STRETCH.0 * k) * (1.0 - CROUCH.1 * crouch);
    let axis = vx.atan2(-vy).to_degrees() * (1.0 - arrive);
    // Its foot stays put as it crouches.
    let start = plan.start_scale();
    let sink = CROUCH.1 * crouch * plan.size * start / 2.0;
    // It leans a little into the way it travels, and is upright as it lands.
    let side = if plan.land.0 >= middle(&plan.from).0 { 1.0 } else { -1.0 };
    let lean = 4.0 * side * (std::f64::consts::PI * (fl / 0.8).min(1.0)).sin();
    Pose {
        x: x - out.0 * sink,
        y: y - out.1 * sink,
        scale: mix(start, 1.0, GROW_EASE.at(fl)),
        sx: mix(sx, SQUASH.0, arrive),
        sy: mix(sy, SQUASH.1, arrive),
        axis,
        rot: lean,
    }
}

/// Landed: it comes down flat, springs up taller, and settles, as jelly does; the first time it then rocks as it waves.
fn settling(plan: &Plan, p: f64, hail: f64, swing: f64) -> Pose {
    let e = Ease(0.3, 0.0, 0.4, 1.0);
    let bob = Ease(0.4, 0.0, 0.5, 1.0);
    let dy = track(p, &[(32.0, -3.0, bob), (42.0, 0.8, bob), (50.0, 0.0, Ease::LINEAR)]);
    Pose {
        x: plan.land.0,
        y: plan.land.1 + dy * plan.unit(),
        scale: 1.0,
        sx: track(p, &[(32.0, SQUASH.0, e), (38.0, 0.94, e), (44.0, 1.03, e), (50.0, 0.995, e), (54.0, 1.0, Ease::LINEAR)]),
        sy: track(p, &[(32.0, SQUASH.1, e), (38.0, 1.07, e), (44.0, 0.98, e), (50.0, 1.004, e), (54.0, 1.0, Ease::LINEAR)]),
        axis: 0.0,
        rot: -7.0 * hail + 2.5 * swing,
    }
}

/// How the glass spreads, sideways and up and down: wider first.
fn spread(into: f64) -> (f64, f64) {
    let t = span(into, 0.0, SHEET_MS);
    (Ease(0.45, 0.0, 0.1, 1.0).at(t), Ease(0.6, 0.0, 0.1, 1.0).at(t))
}

/// Behind the glass, then behind the window: carried along inside the glass, so it is never seen past it,
/// and once Mini is there, up over the edge for a look and down again.
fn behind(plan: &Plan, into: f64) -> Pose {
    let (g, w) = (sheet_at(plan, into).rect, plan.window);
    let (gm, wm) = (middle(&g), middle(&w));
    let Some(q) = plan.perch else {
        // No room to peek: it stays in the middle of the glass, which is whole by the time the flower goes.
        return Pose { x: gm.0, y: gm.1, scale: mix(1.0, 0.6, spread(into).1), sx: 1.0, sy: 1.0, axis: 0.0, rot: 0.0 };
    };
    // In the middle of the glass at first, seen through it like something in amber; then up to its edge.
    let e = Ease(0.4, 0.0, 0.2, 1.0).at(span(into, 0.3 * SHEET_MS, SHEET_MS));
    let edge = if q.out.1 < 0.0 {
        (gm.0 + (q.hidden.0 - wm.0) * e, g.y + (q.hidden.1 - w.y))
    } else {
        let inside = if q.out.0 > 0.0 { g.x + g.w - (w.x + w.w - q.hidden.0) } else { g.x + (q.hidden.0 - w.x) };
        (inside, gm.1 + (q.hidden.1 - wm.1) * e)
    };
    let f = into - SHEET_MS;
    let (up, set) = (Ease(0.2, 0.7, 0.3, 1.0), Ease(0.4, 0.0, 0.4, 1.0));
    let mid = (PEEK_UP + PEEK_REST) / 2.0;
    let h = track(f, &[(PEEK_AT, 0.0, up), (PEEK_UP, PEEK_OVER, set), (mid, 0.97, set), (PEEK_REST, 1.0, Ease::LINEAR), (DUCK_AT, 1.0, set), (DUCK_AT + 70.0, 1.05, Ease(0.6, 0.0, 0.9, 0.6)), (HOME_MS, 0.0, Ease::LINEAR)]);
    let tall = track(f, &[(PEEK_AT, 1.0, set), (PEEK_AT + 80.0, 1.14, set), (PEEK_UP, 0.95, set), (mid, 1.02, set), (PEEK_REST, 1.0, Ease::LINEAR), (DUCK_AT, 1.0, set), (DUCK_AT + 70.0, 0.96, set), (HOME_MS - 60.0, 1.12, set), (HOME_MS, 1.0, Ease::LINEAR)]);
    let sway = 3.5 * (std::f64::consts::TAU * span(f, PEEK_REST, DUCK_AT)).sin();
    Pose {
        x: mix(gm.0, edge.0, e) + q.out.0 * q.reach * h,
        y: mix(gm.1, edge.1, e) + q.out.1 * q.reach * h,
        scale: mix(1.0, q.scale, e),
        sx: 1.0 - 0.6 * (tall - 1.0),
        sy: tall,
        axis: 0.0,
        rot: q.rot * e + sway,
    }
}

/// The flower is in front of the desktop until the glass has filled the window; from then on it is behind the window, so
/// only what is past the edge it peeks over shows (nothing at all when it has no place to peek from).
fn clip_at(plan: &Plan, into: f64) -> Rect {
    if into < SHEET_MS {
        return plan.screen;
    }
    plan.perch.map_or(Rect { w: 0.0, h: 0.0, ..plan.screen }, |q| q.beyond)
}

/// The eyes: they look where the flower goes, then at the pointer, blink, close as the glass opens over them, and look
/// down at Mini from the window's edge.
fn eyes_at(plan: &Plan, p: f64, into: f64, hail: f64, way: (f64, f64)) -> Part {
    let shut = Ease(0.5, 0.0, 0.5, 1.0);
    let f = into - SHEET_MS;
    if f >= 0.0 {
        let down = smooth(span(f, PEEK_REST - 60.0, PEEK_REST + 60.0)) * (1.0 - smooth(span(f, 830.0, 880.0)));
        let blink = track(f, &[(820.0, 1.0, shut), (865.0, 0.08, shut), (920.0, 1.0, Ease::LINEAR)]);
        return Part { dx: 0.0, dy: GAZE.1 * down, sx: 1.0, sy: blink, opacity: 1.0 };
    }
    let (gx, gy) = plan.pointer.map_or((0.0, 0.0), |(px, py)| {
        let (dx, dy) = (px - plan.land.0, py - plan.land.1);
        let d = dx.hypot(dy).max(1.0);
        let near = (d / plan.size).min(1.0);
        (dx / d * near * GAZE.0, dy / d * near * GAZE.1)
    });
    let look = (smooth(span(p, 36.0, 40.0)) * (1.0 - smooth(span(p, 48.5, 50.5)))).max(hail);
    let blink = track(p, &[(47.0, 1.0, shut), (49.5, 0.08, shut), (52.0, 1.0, Ease::LINEAR)]);
    let close = track(into, &[(0.0, 1.0, shut), (45.0, 0.08, Ease::LINEAR)]);
    Part { dx: way.0 * LEAD_EYES + gx * look, dy: way.1 * LEAD_EYES + gy * look, sx: 1.0, sy: blink * close, opacity: 1.0 }
}

/// The soft shadow under the flower comes in as it lands, and goes as the window opens.
fn shadow_at(p: f64, fl: f64, landed: bool) -> Part {
    if !landed {
        return Part { dx: 0.0, dy: 1.0, sx: 1.04, sy: 1.04, opacity: 0.6 * span(fl, 0.7, 1.0) };
    }
    let e = Ease(0.2, 0.7, 0.3, 1.0);
    let s = track(p, &[(32.0, 1.04, e), (40.0, 1.0, Ease::LINEAR), (58.0, 1.0, Ease::LINEAR), (64.0, 1.4, Ease::LINEAR)]);
    Part {
        dx: 0.0,
        dy: track(p, &[(32.0, 1.0, e), (40.0, 0.0, Ease::LINEAR)]),
        sx: s,
        sy: s,
        opacity: track(p, &[(32.0, 0.6, e), (40.0, 0.9, Ease::LINEAR), (58.0, 0.9, Ease::LINEAR), (64.0, 0.0, Ease::LINEAR)]),
    }
}

/// The light at the Dock: it wells up under Mini's icon before the leap and fades behind it, and glints once more when
/// the flower is home.
fn glow_at(plan: &Plan, m: f64, into: f64) -> Light {
    let e = Ease(0.3, 0.0, 0.3, 1.0);
    let stir = track(m, &[(0.0, 0.0, e), (STIR_MS * 0.85, 0.8, Ease::LINEAR), (STIR_MS + 60.0, 0.8, e), (STIR_MS + 520.0, 0.0, Ease::LINEAR)]);
    let glint = if plan.perch.is_some() {
        let h = SHEET_MS + HOME_MS;
        track(into, &[(h - 60.0, 0.0, e), (h + 40.0, 0.5, e), (h + GLINT_MS, 0.0, Ease::LINEAR)])
    } else {
        0.0
    };
    let scale = if glint > 0.0 { 0.55 } else { mix(0.5, 1.0, Ease(0.2, 0.7, 0.3, 1.0).at(span(m, 0.0, STIR_MS + 200.0))) };
    Light { scale, opacity: stir.max(glint) }
}

/// The glow's size along the Dock and out from it, in tiles.
pub const GLOW_TILES: (f64, f64) = (9.0, 3.4);
/// How long the ring of light takes to spread and fade.
const RING_MS: f64 = 640.0;

/// The ring's radius when it is done: a good part of the screen.
pub fn ring_radius(plan: &Plan) -> f64 {
    plan.screen.w.min(plan.screen.h) * 0.5
}

/// The ring of light the leap pushes out from the Dock.
fn ring_at(m: f64) -> Light {
    let t = span(m, STIR_MS, STIR_MS + RING_MS);
    Light { scale: mix(0.08, 1.0, Ease(0.15, 0.6, 0.35, 1.0).at(t)), opacity: 0.6 * (t / 0.08).min(1.0) * (1.0 - t).powf(1.4) }
}

/// The size of a grain of pollen at scale 1, in points.
pub fn mote_radius(plan: &Plan) -> f64 {
    plan.unit() * 1.1
}

/// Grain `i` at `m` ms. The first ones drift up out of the Dock from the stir on; the last six are shaken loose from
/// between the petals by the landing. Each has its own place, size and pace, the same every time.
fn mote_at(plan: &Plan, i: usize, m: f64) -> Mote {
    let chance = |k: f64| (((i as f64 + 1.0) * 12.9898 + k * 78.233).sin() * 43758.5453).rem_euclid(1.0);
    if i < RISING {
        let t = span(m, 90.0 * chance(1.0) + 14.0 * i as f64, 760.0 + 420.0 * chance(2.0));
        let tile = plan.from.w.min(plan.from.h);
        let (at, out) = (middle(&plan.from), plan.edge.out());
        let rise = tile * (0.3 + mix(1.4, 4.2, chance(3.0)) * Ease(0.1, 0.5, 0.4, 1.0).at(t));
        let aside = tile * (3.4 * (chance(4.0) - 0.5) + 0.22 * (t * 5.0 + 6.0 * chance(5.0)).sin());
        let twinkle = 0.75 + 0.25 * (t * 22.0 + 6.0 * chance(6.0)).sin();
        return Mote {
            x: at.0 + out.0 * rise + out.1.abs() * aside,
            y: at.1 + out.1 * rise + out.0.abs() * aside,
            scale: mix(0.45, 1.0, chance(7.0)),
            opacity: (std::f64::consts::PI * t).sin().max(0.0) * twinkle,
        };
    }
    let t = span(m, LAND_MS - 20.0, LAND_MS + 380.0 + 160.0 * chance(1.0));
    let a = ((i - RISING) as f64 * 60.0 + 30.0 + 16.0 * (chance(2.0) - 0.5)).to_radians();
    let r = plan.unit() * mix(26.0, mix(44.0, 56.0, chance(3.0)), Ease(0.1, 0.6, 0.3, 1.0).at(t));
    let opacity = if t > 0.0 { 1.0 - t } else { 0.0 };
    Mote { x: plan.land.0 + r * a.sin(), y: plan.land.1 - r * a.cos(), scale: mix(0.7, 1.1, chance(4.0)) * (1.0 - 0.5 * t), opacity }
}

/// The warm glass `into` ms from its start: the flower's own centre, which spreads into the window in front of it (wider
/// first, so it is a capsule on the way, rounder than the window until the end), holds while the window shows under it,
/// and clears. It is a little see-through as it spreads, and whole once it fills the window.
fn sheet_at(plan: &Plan, into: f64) -> Sheet {
    let r0 = MARK_CENTRE.2 * plan.unit();
    let (cx, cy) = plan.land;
    let w = plan.window;
    let t = span(into, 0.0, SHEET_MS);
    let (ow, oh) = spread(into);
    let rect = Rect { x: mix(cx - r0, w.x, ow), y: mix(cy - r0, w.y, oh), w: mix(2.0 * r0, w.w, ow), h: mix(2.0 * r0, w.h, oh) };
    let round = rect.w.min(rect.h) / 2.0;
    let radius = mix(round, WINDOW_CORNER, oh * oh).min(round);
    let opacity = if into <= SHEET_MS {
        // Over the eyes once they have closed.
        0.88 * span(into, 25.0, 80.0) + 0.12 * t * t
    } else {
        1.0 - Ease(0.4, 0.0, 0.6, 1.0).at(span(into, SHEET_MS + HOLD_FULL_MS, SHEET_MS + HOLD_FULL_MS + CLEAR_MS))
    };
    // The lighter wash: from 66% of the clock to the fill (84%).
    let light = 0.82 * span(into, (66.0 - OPENS) / 100.0 * CLOCK_MS, SHEET_MS);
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
    /// Show Mini's window: the sheet covers where it will be.
    Reveal,
    /// The flower is back in the Dock: Mini's icon is whole again.
    Home,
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
    home: bool,
    skipped: Option<Instant>,
    closed: bool,
}

impl Flight {
    pub fn new(start: Instant, beats: Beats) -> Flight {
        Flight { start, beats, painted: None, go: None, sheet_sent: false, revealed: false, home: false, skipped: None, closed: false }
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
            let full = go + ms(SHEET_MS);
            if !self.revealed && now >= full {
                self.revealed = true;
                steps.push(Step::Reveal);
            }
            if !self.home && now >= go + ms(self.beats.home) {
                self.home = true;
                steps.push(Step::Home);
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
                go + ms(SHEET_MS)
            } else if !self.home {
                go + ms(self.beats.home)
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
        assert_eq!(p.size, 196.0, "28% of the window's shorter side");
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

    /// How large the flower is drawn, sideways and up and down.
    fn drawn(f: &Frame) -> (f64, f64) {
        let [xx, xy, yx, yy] = f.matrix();
        (xx.hypot(xy), yx.hypot(yy))
    }

    #[test]
    fn it_stirs_and_crouches_in_the_dock_before_it_leaps() {
        let p = a_plan();
        let tile = middle(&p.from);
        let first = frame(&p, 0.0);
        assert!((at(&p, &first).0 - tile.0).abs() < 1e-6 && (at(&p, &first).1 - tile.1).abs() < 1e-6, "on the Dock tile");
        assert!((first.scale - p.start_scale()).abs() < 1e-9, "the size of the Dock's icon");
        assert!((first.sx - 1.0).abs() < 0.02 && (first.sy - 1.0).abs() < 0.03, "and its shape");
        assert_eq!((first.glow.opacity, first.ring.opacity), (0.0, 0.0), "nothing is lit yet");
        let low = frame(&p, STIR_MS);
        assert!(low.sx > 1.1 && low.sy < 0.85, "crouched: {} x {}", low.sx, low.sy);
        let foot = |f: &Frame| at(&p, f).1 + 30.0 * p.unit() * f.scale * f.sy;
        assert!((foot(&low) - foot(&first)).abs() < 1.5, "its foot stays on the tile");
        assert!(low.glow.opacity > 0.7 && low.ring.opacity == 0.0);
        assert!(low.motes[..RISING].iter().any(|g| g.opacity > 0.1), "pollen is rising already");
    }

    #[test]
    fn it_leaps_to_the_middle_stretched_along_its_way() {
        let p = a_plan();
        let rising = frame(&p, STIR_MS + 110.0);
        assert!(at(&p, &rising).1 < middle(&p.from).1 - 5.0);
        assert!(rising.sy > 1.15 && rising.sx < 0.95, "stretched along its way: {} x {}", rising.sx, rising.sy);
        // The stretch follows the path: where it moves up and to the right, so does the long side.
        let (a, b) = (frame(&p, STIR_MS + 105.0), frame(&p, STIR_MS + 115.0));
        let way = (b.x - a.x).atan2(-(b.y - a.y)).to_degrees();
        assert!(way.abs() > 1.0 && (rising.axis - way).abs() < 2.0, "axis {} for a way of {way}", rising.axis);
        assert!(rising.ring.opacity > 0.2 && rising.eyes.dy < -1.0, "a ring of light, and its eyes on where it goes");
        let landed = frame(&p, LAND_MS);
        assert!(landed.x.abs() < 1e-6 && (landed.y + 3.0 * p.unit()).abs() < 1e-6, "lands a touch high, as the page");
        assert_eq!((landed.sx, landed.sy), SQUASH, "and lands squashed flat");
        let rest = frame(&p, p.ready_ms());
        assert_eq!((rest.x, rest.y, rest.sx, rest.sy, rest.rot), (0.0, 0.0, 1.0, 1.0, 0.0));
        assert_eq!(rest.sheet.opacity, 0.0, "the glass waits for the page");
    }

    #[test]
    fn a_dock_on_the_side_crouches_and_stretches_sideways() {
        let s = Screen { frame: r(0.0, 0.0, 1512.0, 982.0), visible: r(70.0, 25.0, 1442.0, 957.0) };
        let tile = tile_rect(&s, Edge::Left, 48.0, &Slot { before: 5.0, dividers_before: 0.0, items: 12.0, dividers: 1.0 });
        let p = plan(&s, r(256.0, 120.0, 1000.0, 700.0), tile, Edge::Left, None).unwrap();
        let (w, h) = drawn(&frame(&p, STIR_MS));
        assert!(w < h, "flat against the left edge: {w} x {h}");
        let (w, h) = drawn(&frame(&p, STIR_MS + 90.0));
        assert!(w > h, "long the way it goes: {w} x {h}");
    }

    #[test]
    fn nothing_jumps_from_one_frame_to_the_next() {
        let s = laptop();
        let tile = a_plan().from;
        let mut hello = a_plan();
        hello.hello = true;
        hello.pointer = Some((300.0, 900.0));
        let side = plan(&s, r(40.0, 40.0, 1200.0, 860.0), tile, Edge::Bottom, None).unwrap();
        let none = plan(&s, r(0.0, 25.0, 1512.0, 887.0), tile, Edge::Bottom, None).unwrap();
        assert!(side.perch.is_some_and(|q| q.out == (1.0, 0.0)) && none.perch.is_none());
        for p in [a_plan(), hello, side, none] {
            let all = frames(&p, 0.0, p.ready_ms() + p.beats().end, 4.0);
            for w in all.windows(2) {
                let ((m, a), (_, b)) = (w[0], w[1]);
                let (pa, pb) = (at(&p, &a), at(&p, &b));
                assert!((pa.0 - pb.0).hypot(pa.1 - pb.1) < if a.sheet.opacity > 0.8 { 36.0 } else { 24.0 }, "the flower at {m}: {pa:?} to {pb:?}");
                let (ma, mb) = (a.matrix(), b.matrix());
                assert!((0..4).all(|i| (ma[i] - mb[i]).abs() < 0.09), "its shape at {m}: {ma:?} to {mb:?}");
                for i in 0..6 {
                    assert!((a.petals[i].dx - b.petals[i].dx).hypot(a.petals[i].dy - b.petals[i].dy) < 1.6, "petal {i} at {m}");
                }
                assert!((a.eyes.dx - b.eyes.dx).hypot(a.eyes.dy - b.eyes.dy) < 1.0, "the eyes at {m}");
                assert!((a.ring.opacity - b.ring.opacity).abs() < 0.12 && (a.glow.opacity - b.glow.opacity).abs() < 0.12, "the light at {m}");
                assert!((0..MOTES).all(|i| (a.motes[i].opacity - b.motes[i].opacity).abs() < 1.01 && a.motes[i].x.is_finite()));
            }
        }
    }

    #[test]
    fn the_eyes_find_the_pointer_then_blink() {
        let mut p = a_plan();
        let pc = |p: &Plan, pc: f64| frame(p, LAND_MS + (pc - LANDED) / 100.0 * CLOCK_MS).eyes;
        assert_eq!((pc(&p, 44.0).dx, pc(&p, 44.0).dy), (0.0, 0.0), "no pointer, nowhere to look");
        p.pointer = Some((p.land.0 - 500.0, p.land.1 + 400.0));
        let look = pc(&p, 44.0);
        assert!(look.dx < -2.0 && look.dy > 1.0, "down and to the left: {look:?}");
        assert!((look.dx / GAZE.0).hypot(look.dy / GAZE.1) <= 1.0 + 1e-9, "the eyes stay on the centre");
        assert!(pc(&p, 49.5).sy < 0.1);
        assert!((pc(&p, 45.0).sy - 1.0).abs() < 1e-9 && (pc(&p, 53.0).sy - 1.0).abs() < 1e-9);
        assert!(pc(&p, 53.0).dx.abs() < 1e-9, "and look ahead again");
    }

    #[test]
    fn the_first_time_it_waves_one_petal() {
        let mut p = a_plan();
        let quick = p.ready_ms();
        p.hello = true;
        assert_eq!(p.ready_ms(), quick + WAVE_MS);
        let from = LAND_MS + (RESTS - LANDED) / 100.0 * CLOCK_MS;
        let wave: Vec<Frame> = (0..=100).map(|i| frame(&p, from + WAVE_MS * i as f64 / 100.0)).collect();
        let lean = |f: &Frame| f.petals[1].dx + f.petals[1].dy;
        let turns = wave.windows(3).filter(|w| (lean(&w[1]) - lean(&w[0])) * (lean(&w[2]) - lean(&w[1])) < 0.0).count();
        assert!(turns >= 4, "back and forth: {turns}");
        assert!(wave.iter().all(|f| f.petals[4].dx == 0.0 && f.petals[4].dy == 0.0), "only that petal");
        assert!(wave.iter().any(|f| f.rot < -5.0), "it leans into it");
        // Then the same breath, as if nothing had come between.
        let mut plain = p;
        plain.hello = false;
        assert_eq!(frame(&p, p.ready_ms() - 40.0).core, frame(&plain, plain.ready_ms() - 40.0).core);
    }

    #[test]
    fn the_glass_opens_from_the_centre_to_the_window_holds_and_clears() {
        let p = a_plan();
        let ready = p.ready_ms();
        let s0 = frame(&p, ready).sheet;
        assert!((s0.rect.w - 36.0 * p.unit()).abs() < 1e-9, "the flower's own centre");
        assert_eq!(middle(&s0.rect), p.land);
        // On its way it is wider than tall against the window, and rounder than the window.
        let mid = frame(&p, ready + SHEET_MS * 0.4).sheet;
        assert!(mid.rect.w / p.window.w > mid.rect.h / p.window.h && mid.radius > WINDOW_CORNER);
        assert!(mid.opacity > 0.85 && mid.opacity < 1.0, "a little see-through while it spreads");
        let full = frame(&p, ready + SHEET_MS).sheet;
        assert_eq!((full.rect, full.radius, full.opacity), (p.window, WINDOW_CORNER, 1.0));
        assert!((full.light - 0.82).abs() < 1e-9);
        assert_eq!(frame(&p, ready + SHEET_MS + HOLD_FULL_MS).sheet.opacity, 1.0, "held while the window shows");
        assert!(frame(&p, ready + SHEET_MS + HOLD_FULL_MS + CLEAR_MS).sheet.opacity < 1e-9);
        // The eyes are shut before the glass is over them.
        assert!(frame(&p, ready + 46.0).eyes.sy < 0.1 && frame(&p, ready + 25.0).sheet.opacity < 0.01);
    }

    #[test]
    fn the_flower_stays_behind_the_glass_and_then_behind_the_window() {
        let p = a_plan();
        let (ready, w) = (p.ready_ms(), p.window);
        // From a little past half way, the glass covers all of it.
        for i in 60..=100 {
            let f = frame(&p, ready + SHEET_MS * i as f64 / 100.0);
            let (c, r, g) = (at(&p, &f), 30.0 * p.unit() * f.scale, f.sheet.rect);
            assert!(c.0 - r >= g.x && c.0 + r <= g.x + g.w && c.1 - r >= g.y - 1e-6 && c.1 + r <= g.y + g.h, "at {i}%");
            assert_eq!(f.clip == p.screen, i < 100, "in front of the desktop until the window is there");
        }
        // Then only what is above the window shows.
        let q = p.perch.unwrap();
        assert_eq!(q.beyond, r(0.0, 0.0, 1512.0, w.y));
        let up = frame(&p, ready + SHEET_MS + 700.0);
        let eyes_foot = at(&p, &up).1 + (31.0 - 32.0 + MARK_EYE_R + up.eyes.dy) * p.unit() * up.scale;
        assert!(eyes_foot < w.y, "both eyes over the edge");
        assert!(at(&p, &up).1 + 14.0 * p.unit() * up.scale > w.y, "and the rest of it behind");
        assert!(up.eyes.dy > 2.0, "looking down at Mini");
        let gone = frame(&p, ready + p.beats().home);
        assert!(at(&p, &gone).1 - 30.0 * p.unit() * gone.scale > w.y, "down again, out of sight");
        // It never reaches the menu bar.
        for (_, f) in frames(&p, ready + SHEET_MS, ready + p.beats().end, 8.0) {
            assert!(at(&p, &f).1 - 30.0 * p.unit() * drawn(&f).1 >= 25.0 - 1e-6);
        }
    }

    #[test]
    fn it_peeks_where_there_is_room_and_nowhere_when_there_is_none() {
        let (s, from) = (laptop(), a_plan().from);
        let q = |w: Rect| plan(&s, w, from, Edge::Bottom, None).unwrap();
        let low = q(r(256.0, 95.0, 1000.0, 700.0)).perch.unwrap();
        assert!(low.out == (0.0, -1.0) && low.scale < a_plan().perch.unwrap().scale, "smaller in a narrow gap");
        let left = q(r(300.0, 25.0, 1212.0, 887.0));
        let l = left.perch.unwrap();
        assert_eq!((l.out, l.rot, l.beyond), ((-1.0, 0.0), -90.0, r(0.0, 0.0, 300.0, 982.0)));
        let filling = q(r(0.0, 25.0, 1512.0, 887.0));
        assert!(filling.perch.is_none());
        let b = filling.beats();
        assert_eq!((b.home, b.end), (SHEET_MS, SHEET_MS + HOLD_FULL_MS + CLEAR_MS), "home at once, and no longer than the glass");
        assert_eq!(frame(&filling, b.ready + SHEET_MS).clip.w, 0.0, "nothing of it over the window");
    }

    #[test]
    fn frames_cover_both_ends() {
        let p = a_plan();
        let ready = p.ready_ms();
        let f = frames(&p, 0.0, ready, 1000.0 / 60.0);
        assert_eq!(f.first().unwrap().0, 0.0);
        assert_eq!(f.last().unwrap().0, ready);
        assert!(f.len() >= 45);
        assert!(f.iter().all(|(_, fr)| [fr.x, fr.y, fr.scale, fr.rot, fr.axis, fr.sheet.rect.w].iter().all(|v| v.is_finite())));
        assert!(READY_MS + SHEET_MS < 1160.0, "Mini is there in just over a second");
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
        let full = beats.ready + SHEET_MS;
        assert!(f.due(at(full - 5.0)).is_empty());
        assert_eq!(f.due(at(full + 1.0)), vec![Step::Reveal]);
        assert!(!f.holds_reveal(), "Mini is there while the flower peeks");
        assert_eq!(f.deadline(), Some(at(beats.ready) + ms(beats.home)));
        assert_eq!(f.due(at(beats.ready + beats.home + 1.0)), vec![Step::Home]);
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
        for hello in [false, true] {
            let mut p = a_plan();
            (p.hello, p.look, p.pointer) = (hello, Look::Glass, Some((middle(&p.from).0 + 6.0, middle(&p.from).1 + 4.0)));
            if hello {
                p.pointer = Some((1080.0, 610.0));
            }
            let b = p.beats();
            let frames: Vec<Value> = frames(&p, 0.0, b.ready + b.end, 1000.0 / 60.0)
                .iter()
                .map(|(m, f)| {
                    let part = |q: &Part| [q.dx, q.dy, q.sx, q.sy, q.opacity];
                    let rc = |q: &Rect| [q.x, q.y, q.w, q.h];
                    let mut v = vec![*m, p.land.0 + f.x, p.land.1 + f.y];
                    v.extend(f.matrix());
                    f.petals.iter().chain([&f.core, &f.eyes, &f.shadow]).for_each(|q| v.extend(part(q)));
                    v.extend(rc(&f.sheet.rect));
                    v.extend([f.sheet.radius, f.sheet.opacity, f.sheet.light]);
                    v.extend(rc(&f.clip));
                    v.extend([f.glow.scale, f.glow.opacity, f.ring.scale, f.ring.opacity]);
                    f.motes.iter().for_each(|g| v.extend([g.x, g.y, g.scale, g.opacity]));
                    Value::Array(v.into_iter().map(num).collect())
                })
                .collect();
            let plan = serde_json::json!({
                "screen": [p.screen.w, p.screen.h], "window": [p.window.x, p.window.y, p.window.w, p.window.h],
                "tile": [p.from.x, p.from.y, p.from.w, p.from.h], "land": p.land, "size": p.size, "pointer": p.pointer,
                "ring": ring_radius(&p), "mote": mote_radius(&p), "glow": GLOW_TILES,
                "stir": STIR_MS, "landed": LAND_MS, "ready": b.ready, "shown": b.ready + SHEET_MS, "home": b.ready + b.home, "end": b.ready + b.end,
            });
            let name = if hello { "hello.json" } else { "start.json" };
            std::fs::write(out.join(name), serde_json::json!({ "plan": plan, "frames": frames }).to_string()).unwrap();
        }
    }
}
