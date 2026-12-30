//! Pop-ups over native pages (CONTRACT § 5, "Pop-ups over native pages"): the state machine.
//!
//! Native pages (`host.webview`) are drawn above the shell's HTML, so a shell menu or dialog would be
//! hidden behind them. While the shell holds occlusion the desktop swaps every visible page for a
//! snapshot the shell paints in place:
//!
//! ```text
//! shell  occlude on (seq)  ─▶ desktop snapshots the visible pages
//! desktop ─▶ shell  __MINI_SHELL__.occlusion({seq, format:"image/jpeg", pages:[{id,x,y,w,h,png}]})
//! shell  occlusionPainted (seq) ─▶ desktop hides the native views
//! shell  occlude off       ─▶ desktop shows the views again ─▶ shell  __MINI_SHELL__.occlusion({seq, pages:[], done:true})
//! ```
//!
//! Two timers make sure nothing can leave pages hidden for good: a lost paint acknowledgement only
//! delays hiding by [`ACK_TIMEOUT`], and occlusion is a *lease*: the shell repeats `occlude on` about
//! once a second while it holds it, and the desktop shows the pages again when it has heard nothing
//! for [`LEASE`] (a lost `off`, a reloaded or hung shell). Pure: no window, so it is unit tested.

use std::collections::BTreeSet;
use std::time::{Duration, Instant};

/// How long the desktop waits for the shell to paint the snapshots before hiding the pages anyway.
pub const ACK_TIMEOUT: Duration = Duration::from_millis(600);
/// How long snapshots may take before the desktop goes on with the ones it has.
pub const SNAPSHOT_TIMEOUT: Duration = Duration::from_millis(1500);
/// Occlusion ends by itself when the shell has not renewed it for this long.
pub const LEASE: Duration = Duration::from_millis(3500);

/// How every platform encodes a snapshot. JPEG: a page picture has no transparency, and a JPEG is a fraction of
/// the PNG's size to encode, carry as base64 and decode in the shell.
pub const SNAPSHOT_FORMAT: &str = "image/jpeg";
/// JPEG quality (0..1) where the platform lets us choose it (macOS, Linux; WebView2 picks its own). 0.9 keeps text
/// edges clean when the picture stands in for a page under a menu, for about 0.3 ms more per 3000x2000 picture.
pub const JPEG_QUALITY: f64 = 0.9;

/// One snapshot, in shell CSS pixels (the page's last bounds) with the picture as base64 (no `data:` prefix),
/// encoded as [`SNAPSHOT_FORMAT`].
#[derive(Debug, Clone, PartialEq)]
pub struct Shot {
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub data: String,
}

impl Shot {
    /// The wire key is still `png` whatever the encoding: the message's `format` says what it is, and shells
    /// from before the field read the key they know.
    pub fn to_json(&self) -> serde_json::Value {
        serde_json::json!({ "id": self.id, "x": self.x, "y": self.y, "w": self.w, "h": self.h, "png": self.data })
    }
}

/// The message for [`Effect::Paint`]: `window.__MINI_SHELL__.occlusion(...)` with the pictures and their format.
pub fn paint_message(gen: u64, shots: &[Shot]) -> serde_json::Value {
    let pages: Vec<serde_json::Value> = shots.iter().map(Shot::to_json).collect();
    serde_json::json!({ "seq": gen, "format": SNAPSHOT_FORMAT, "pages": pages })
}

/// How a window gets the shell's overlays above its native pages.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    /// Swap the pages for pictures the shell paints (Windows; Linux and macOS when lifting is not possible).
    Snapshot,
    /// Keep the pages live under the shell's overlays (macOS lifts the shell's webview above them; Linux cuts a hole in
    /// each page for each overlay box): no pictures; the pages keep painting and scrolling.
    /// Used only when the shell says every open overlay can be drawn that way (`occlude` with `lift: true`).
    Lift,
}

/// A rectangle in shell CSS pixels, top-left origin.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Rect {
    pub fn right(&self) -> f64 {
        self.x + self.w
    }

    pub fn bottom(&self) -> f64 {
        self.y + self.h
    }

    pub fn contains(&self, px: f64, py: f64) -> bool {
        px >= self.x && px < self.right() && py >= self.y && py < self.bottom()
    }

    fn intersects(&self, o: &Rect) -> bool {
        self.x < o.right() && o.x < self.right() && self.y < o.bottom() && o.y < self.bottom()
    }

    /// What is left of `self` once `hole` is cut out: up to four disjoint bands.
    fn minus(self, hole: &Rect, out: &mut Vec<Rect>) {
        if !self.intersects(hole) {
            out.push(self);
            return;
        }
        if hole.y > self.y {
            out.push(Rect { h: hole.y - self.y, ..self });
        }
        if hole.bottom() < self.bottom() {
            out.push(Rect { y: hole.bottom(), h: self.bottom() - hole.bottom(), ..self });
        }
        let (top, bottom) = (self.y.max(hole.y), self.bottom().min(hole.bottom()));
        if hole.x > self.x {
            out.push(Rect { x: self.x, y: top, w: hole.x - self.x, h: bottom - top });
        }
        if hole.right() < self.right() {
            out.push(Rect { x: hole.right(), y: top, w: self.right() - hole.right(), h: bottom - top });
        }
    }
}

/// `outer` without the `holes` (which may overlap each other), as disjoint rectangles: where a lifted shell stays
/// visible around the live pages.
pub fn subtract(outer: Rect, holes: &[Rect]) -> Vec<Rect> {
    let mut out = vec![outer];
    for hole in holes {
        let mut next = Vec::with_capacity(out.len() + 4);
        for r in out {
            r.minus(hole, &mut next);
        }
        out = next;
    }
    out
}

/// One overlay surface (a menu, the palette, a dialog, a toast) and its corner radius, in shell CSS pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct OverlayBox {
    pub rect: Rect,
    pub radius: f64,
}

/// What the shell reports while it is lifted (`overlayRects`): where its overlays are, whether one of them catches
/// every click (a backdrop or scrim), and whether one of them holds the keyboard focus.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Region {
    pub boxes: Vec<OverlayBox>,
    pub modal: bool,
    pub keyboard: bool,
}

impl Region {
    /// Whether a click at (`px`, `py`) over a live page goes to the page rather than to the lifted shell.
    pub fn passes_through(&self, px: f64, py: f64) -> bool {
        !self.modal && !self.boxes.iter().any(|b| b.rect.contains(px, py))
    }
}

/// What the window code has to do after an input.
#[derive(Debug, Clone, PartialEq)]
pub enum Effect {
    /// Put the shell's webview above the live pages (with its mask and hit region) and tell the shell:
    /// `window.__MINI_SHELL__.occlusion({seq: gen, lifted: true, pages: []})`.
    Lift { gen: u64 },
    /// Put the shell's webview back under the pages and drop its mask.
    Lower,
    /// The lifted shell's overlays moved: redraw its mask and hit region from [`Occlusion::lift_region`].
    Region,
    /// Snapshot these pages (answer each with [`Occlusion::shot`]).
    Snapshot { gen: u64, ids: Vec<String> },
    /// Hand the snapshots to the shell: `window.__MINI_SHELL__.occlusion({seq: gen, pages})`.
    Paint { gen: u64, shots: Vec<Shot> },
    /// Hide every visible page (natively; the registry keeps saying it is visible).
    Hide,
    /// Show every page the registry says is visible.
    Show,
    /// Tell the shell occlusion is over (`pages: [], done: true`), so it drops the snapshots.
    Clear { gen: u64 },
}

#[derive(Debug, Clone, PartialEq)]
enum State {
    Idle,
    Capturing { gen: u64, pages: BTreeSet<String>, waiting: BTreeSet<String>, shots: Vec<Shot>, deadline: Instant },
    Painting { gen: u64, pages: BTreeSet<String>, deadline: Instant },
    /// `pages`: the ones a picture was asked for. One the app showed later has none (see [`Occlusion::refresh`]).
    Hidden { gen: u64, pages: BTreeSet<String> },
    Lifted { gen: u64, region: Region },
}

#[derive(Debug)]
pub struct Occlusion {
    mode: Mode,
    state: State,
    gen: u64,
    lease_until: Option<Instant>,
}

impl Default for Occlusion {
    fn default() -> Self {
        Self::new()
    }
}

impl Occlusion {
    /// Snapshots only.
    pub fn new() -> Self {
        Self::with_mode(Mode::Snapshot)
    }

    pub fn with_mode(mode: Mode) -> Self {
        Occlusion { mode, state: State::Idle, gen: 0, lease_until: None }
    }

    pub fn mode(&self) -> Mode {
        self.mode
    }

    /// True while pages are (or are about to be) hidden: new or re-shown pages must stay hidden.
    pub fn hiding(&self) -> bool {
        matches!(self.state, State::Hidden { .. })
    }

    /// True while the shell is lifted above the live pages.
    pub fn lifted(&self) -> bool {
        matches!(self.state, State::Lifted { .. })
    }

    /// The overlays the lifted shell last reported (empty until it does), while it is lifted.
    pub fn lift_region(&self) -> Option<&Region> {
        match &self.state {
            State::Lifted { region, .. } => Some(region),
            _ => None,
        }
    }

    /// True from the first `on` until the pages are shown again.
    pub fn active(&self) -> bool {
        !matches!(self.state, State::Idle)
    }

    /// The generation the shell's snapshots belong to, while occlusion is active.
    pub fn generation(&self) -> Option<u64> {
        match &self.state {
            State::Idle => None,
            State::Capturing { gen, .. } | State::Painting { gen, .. } | State::Hidden { gen, .. } | State::Lifted { gen, .. } => Some(*gen),
        }
    }

    /// The next moment [`Occlusion::tick`] has something to do.
    pub fn next_deadline(&self) -> Option<Instant> {
        let step = match &self.state {
            State::Idle => None,
            State::Capturing { deadline, .. } | State::Painting { deadline, .. } => Some(*deadline),
            State::Hidden { .. } | State::Lifted { .. } => None,
        };
        match (step, self.lease_until) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        }
    }

    /// The shell holds occlusion (first time, or a renewal). `visible` are the pages on screen now; `lift` says
    /// whether every open overlay can be drawn over live pages (used only in [`Mode::Lift`]). An overlay that cannot
    /// joining a lifted shell turns the hold into snapshots. Once only liftable ones are left (a dialog closed and its
    /// toast is still up) the hidden pages come back live under them.
    pub fn on(&mut self, visible: Vec<String>, lift: bool, now: Instant) -> Vec<Effect> {
        self.lease_until = Some(now + LEASE);
        match self.state {
            State::Idle => {}
            State::Lifted { .. } if !lift => return self.lifted_to_snapshots(visible, now),
            State::Hidden { .. } if lift && self.mode == Mode::Lift => {
                self.gen += 1;
                let gen = self.gen;
                self.state = State::Lifted { gen, region: Region::default() };
                // The shell drops its pictures when it hears it is lifted.
                return vec![Effect::Show, Effect::Lift { gen }];
            }
            _ => return vec![],
        }
        self.gen += 1;
        let gen = self.gen;
        if self.mode == Mode::Lift && lift {
            self.state = State::Lifted { gen, region: Region::default() };
            return vec![Effect::Lift { gen }];
        }
        self.start_capturing(gen, visible, now)
    }

    /// [`Occlusion::on`] from a shell that says where its overlays are already. The lift then starts with them, so the
    /// pages make room for a menu in the step that lifts it, not after the shell has heard of the lift and answered.
    pub fn on_over(&mut self, visible: Vec<String>, lift: bool, over: Option<Region>, now: Instant) -> Vec<Effect> {
        let mut fx = self.on(visible, lift, now);
        if let (State::Lifted { region, .. }, Some(over)) = (&mut self.state, over) {
            if *region != over {
                *region = over;
                if !fx.iter().any(|e| matches!(e, Effect::Lift { .. })) {
                    fx.push(Effect::Region);
                }
            }
        }
        fx
    }

    /// Only small boxes (a toast) hold occlusion now, over pages that are hidden. A page the app showed meanwhile has no
    /// picture, so its place would stay empty for as long as the box is up: show the pages and take new pictures. Each
    /// page is asked for once, so one that gives no picture does not make them come and go.
    pub fn refresh(&mut self, visible: Vec<String>, now: Instant) -> Vec<Effect> {
        match &self.state {
            State::Hidden { pages, .. } if visible.iter().any(|id| !pages.contains(id)) => {}
            _ => return vec![],
        }
        self.gen += 1;
        let mut fx = vec![Effect::Show];
        fx.extend(self.start_capturing(self.gen, visible, now));
        fx
    }

    /// The window could not lift its shell (no superview, a class it cannot extend): snapshots from now on, for this
    /// hold and every later one.
    pub fn give_up_lifting(&mut self, visible: Vec<String>, now: Instant) -> Vec<Effect> {
        self.mode = Mode::Snapshot;
        if self.lifted() {
            return self.lifted_to_snapshots(visible, now);
        }
        vec![]
    }

    fn lifted_to_snapshots(&mut self, visible: Vec<String>, now: Instant) -> Vec<Effect> {
        let State::Lifted { gen: old, .. } = std::mem::replace(&mut self.state, State::Idle) else { return vec![] };
        self.gen += 1;
        let mut fx = vec![Effect::Lower, Effect::Clear { gen: old }];
        fx.extend(self.start_capturing(self.gen, visible, now));
        fx
    }

    /// The lifted shell reported its overlays for generation `seq`.
    pub fn region(&mut self, seq: u64, next: Region) -> Vec<Effect> {
        match &mut self.state {
            State::Lifted { gen, region } if *gen == seq => {
                if *region == next {
                    return vec![];
                }
                *region = next;
                vec![Effect::Region]
            }
            _ => vec![],
        }
    }

    fn start_capturing(&mut self, gen: u64, visible: Vec<String>, now: Instant) -> Vec<Effect> {
        if visible.is_empty() {
            // No picture to take: the shell still learns it may show its overlay at once. `visible` counts only the
            // system's own page views; a built-in Chromium page is a view of another kind and has no picture, so it is
            // hidden first, or it would stay in front of the overlay.
            self.state = State::Hidden { gen, pages: BTreeSet::new() };
            return vec![Effect::Hide, Effect::Paint { gen, shots: vec![] }];
        }
        let pages: BTreeSet<String> = visible.iter().cloned().collect();
        self.state = State::Capturing { gen, waiting: pages.clone(), pages, shots: vec![], deadline: now + SNAPSHOT_TIMEOUT };
        vec![Effect::Snapshot { gen, ids: visible }]
    }

    /// A snapshot finished (`None`: it failed; the page is hidden without a picture).
    pub fn shot(&mut self, gen: u64, id: &str, shot: Option<Shot>, now: Instant) -> Vec<Effect> {
        let State::Capturing { gen: g, waiting, shots, .. } = &mut self.state else { return vec![] };
        if *g != gen || !waiting.remove(id) {
            return vec![];
        }
        if let Some(s) = shot {
            shots.push(s);
        }
        if waiting.is_empty() {
            return self.start_painting(now);
        }
        vec![]
    }

    /// A page went away while its snapshot was pending.
    pub fn forget(&mut self, id: &str, now: Instant) -> Vec<Effect> {
        if let State::Capturing { waiting, .. } = &mut self.state {
            if waiting.remove(id) && waiting.is_empty() {
                return self.start_painting(now);
            }
        }
        vec![]
    }

    fn start_painting(&mut self, now: Instant) -> Vec<Effect> {
        let State::Capturing { gen, pages, shots, .. } = std::mem::replace(&mut self.state, State::Idle) else { return vec![] };
        let mut shots = shots;
        shots.sort_by(|a, b| a.id.cmp(&b.id));
        self.state = State::Painting { gen, pages, deadline: now + ACK_TIMEOUT };
        vec![Effect::Paint { gen, shots }]
    }

    /// The shell says it painted the snapshots of generation `seq`.
    pub fn painted(&mut self, seq: u64) -> Vec<Effect> {
        match &mut self.state {
            State::Painting { gen, pages, .. } if *gen == seq => {
                self.state = State::Hidden { gen: *gen, pages: std::mem::take(pages) };
                vec![Effect::Hide]
            }
            _ => vec![],
        }
    }

    /// The shell let go (or the desktop decided it must: lease over, shell reloaded).
    pub fn off(&mut self) -> Vec<Effect> {
        self.lease_until = None;
        match std::mem::replace(&mut self.state, State::Idle) {
            State::Idle => vec![],
            State::Capturing { gen, .. } | State::Painting { gen, .. } => vec![Effect::Clear { gen }],
            State::Hidden { gen, .. } => vec![Effect::Show, Effect::Clear { gen }],
            State::Lifted { gen, .. } => vec![Effect::Lower, Effect::Clear { gen }],
        }
    }

    /// Timers: a missing acknowledgement, slow snapshots, an expired lease.
    pub fn tick(&mut self, now: Instant) -> Vec<Effect> {
        if self.active() && self.lease_until.is_some_and(|t| now >= t) {
            return self.off();
        }
        match &mut self.state {
            State::Capturing { deadline, .. } if now >= *deadline => self.start_painting(now),
            State::Painting { gen, pages, deadline } if now >= *deadline => {
                // The acknowledgement got lost: the overlay matters more than a perfect swap.
                self.state = State::Hidden { gen: *gen, pages: std::mem::take(pages) };
                vec![Effect::Hide]
            }
            _ => vec![],
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shot(id: &str) -> Shot {
        Shot { id: id.into(), x: 1.0, y: 2.0, w: 3.0, h: 4.0, data: "/9j/".into() }
    }

    #[test]
    fn the_paint_message_says_jpeg_and_keeps_the_png_key() {
        let msg = paint_message(3, &[shot("a")]);
        assert_eq!(msg["seq"], 3);
        assert_eq!(msg["format"], "image/jpeg");
        assert_eq!(msg["pages"][0], serde_json::json!({ "id": "a", "x": 1.0, "y": 2.0, "w": 3.0, "h": 4.0, "png": "/9j/" }));
        // Nothing visible: the shell still learns the format and that it may show its overlay.
        assert_eq!(paint_message(1, &[]), serde_json::json!({ "seq": 1, "format": "image/jpeg", "pages": [] }));
    }

    #[test]
    fn full_cycle_snapshot_paint_hide_show() {
        let t0 = Instant::now();
        let mut o = Occlusion::new();
        let fx = o.on(vec!["a".into(), "b".into()], true, t0);
        assert_eq!(fx, vec![Effect::Snapshot { gen: 1, ids: vec!["a".into(), "b".into()] }]);
        assert!(o.active() && !o.hiding());
        assert!(o.shot(1, "b", Some(shot("b")), t0).is_empty());
        // a renewal while capturing changes nothing
        assert!(o.on(vec!["a".into()], true, t0).is_empty());
        let fx = o.shot(1, "a", Some(shot("a")), t0);
        assert_eq!(fx, vec![Effect::Paint { gen: 1, shots: vec![shot("a"), shot("b")] }]);
        // a stale acknowledgement is ignored
        assert!(o.painted(7).is_empty());
        assert_eq!(o.painted(1), vec![Effect::Hide]);
        assert!(o.hiding());
        assert_eq!(o.off(), vec![Effect::Show, Effect::Clear { gen: 1 }]);
        assert!(!o.active());
        assert!(o.off().is_empty());
        // the next round has a new generation
        assert_eq!(o.on(vec!["a".into()], true, t0), vec![Effect::Snapshot { gen: 2, ids: vec!["a".into()] }]);
    }

    #[test]
    fn with_no_pictures_to_take_pages_are_still_hidden_before_the_overlay_shows() {
        // A window whose only pages are built-in Chromium ones has nothing in `visible`, yet they must not stay in
        // front of the overlay: Hide comes first, then the shell is told it may show.
        let mut o = Occlusion::new();
        assert_eq!(o.on(vec![], true, Instant::now()), vec![Effect::Hide, Effect::Paint { gen: 1, shots: vec![] }]);
        assert!(o.hiding(), "the shell is not made to wait for a second hide");
        assert!(o.painted(1).is_empty(), "already settled");
        assert_eq!(o.off(), vec![Effect::Show, Effect::Clear { gen: 1 }]);
    }

    #[test]
    fn a_lost_acknowledgement_still_hides_after_the_timeout() {
        let t0 = Instant::now();
        let mut o = Occlusion::new();
        o.on(vec!["a".into()], true, t0);
        o.shot(1, "a", Some(shot("a")), t0);
        assert!(o.tick(t0 + ACK_TIMEOUT / 2).is_empty());
        assert_eq!(o.next_deadline(), Some(t0 + ACK_TIMEOUT));
        assert_eq!(o.tick(t0 + ACK_TIMEOUT), vec![Effect::Hide]);
        assert!(o.hiding());
    }

    #[test]
    fn a_lost_release_cannot_hide_pages_for_good() {
        let t0 = Instant::now();
        let mut o = Occlusion::new();
        o.on(vec!["a".into()], true, t0);
        o.shot(1, "a", None, t0);
        o.painted(1);
        // renewals keep it alive
        let t1 = t0 + LEASE - Duration::from_millis(100);
        o.on(vec![], true, t1);
        assert!(o.tick(t0 + LEASE).is_empty());
        assert_eq!(o.next_deadline(), Some(t1 + LEASE));
        // then the shell goes quiet
        assert_eq!(o.tick(t1 + LEASE), vec![Effect::Show, Effect::Clear { gen: 1 }]);
        assert!(!o.active());
        assert_eq!(o.next_deadline(), None);
    }

    #[test]
    fn slow_snapshots_go_ahead_with_what_is_there() {
        let t0 = Instant::now();
        let mut o = Occlusion::new();
        o.on(vec!["a".into(), "b".into()], true, t0);
        o.shot(1, "a", Some(shot("a")), t0);
        assert_eq!(o.tick(t0 + SNAPSHOT_TIMEOUT), vec![Effect::Paint { gen: 1, shots: vec![shot("a")] }]);
        // the late one is ignored
        assert!(o.shot(1, "b", Some(shot("b")), t0 + SNAPSHOT_TIMEOUT).is_empty());
    }

    #[test]
    fn release_during_capture_drops_the_late_snapshots() {
        let t0 = Instant::now();
        let mut o = Occlusion::new();
        o.on(vec!["a".into()], true, t0);
        assert_eq!(o.off(), vec![Effect::Clear { gen: 1 }]);
        assert!(o.shot(1, "a", Some(shot("a")), t0).is_empty());
        assert!(o.painted(1).is_empty());
        // and a page that closes mid-capture does not block the swap
        o.on(vec!["a".into(), "b".into()], true, t0);
        o.shot(2, "a", Some(shot("a")), t0);
        assert_eq!(o.forget("b", t0), vec![Effect::Paint { gen: 2, shots: vec![shot("a")] }]);
    }

    fn rect(x: f64, y: f64, w: f64, h: f64) -> Rect {
        Rect { x, y, w, h }
    }

    fn region(boxes: &[Rect], modal: bool) -> Region {
        Region { boxes: boxes.iter().map(|&rect| OverlayBox { rect, radius: 8.0 }).collect(), modal, keyboard: false }
    }

    #[test]
    fn snapshot_mode_ignores_a_request_to_lift() {
        // Linux and Windows: the shell asks for a lift whenever its overlays could be lifted; it gets pictures.
        let t0 = Instant::now();
        let mut o = Occlusion::new();
        assert_eq!(o.on(vec!["a".into()], true, t0), vec![Effect::Snapshot { gen: 1, ids: vec!["a".into()] }]);
        assert!(!o.lifted() && o.lift_region().is_none());
        assert!(o.region(1, region(&[Rect { x: 0.0, y: 0.0, w: 1.0, h: 1.0 }], false)).is_empty());
    }

    #[test]
    fn a_lift_starts_with_the_overlays_that_came_with_the_hold() {
        let t0 = Instant::now();
        let mut o = Occlusion::with_mode(Mode::Lift);
        let menu = region(&[rect(10.0, 10.0, 200.0, 80.0)], true);
        assert_eq!(o.on_over(vec!["a".into()], true, Some(menu.clone()), t0), vec![Effect::Lift { gen: 1 }]);
        assert_eq!(o.lift_region(), Some(&menu), "known before the window is asked to lift");
        // The same boxes again (the shell reports them once it hears of the lift), and a beat with none, change nothing.
        assert!(o.region(1, menu.clone()).is_empty());
        assert!(o.on_over(vec!["a".into()], true, None, t0).is_empty() && o.lift_region() == Some(&menu));
        // A second overlay that joins with the next message.
        let two = region(&[rect(10.0, 10.0, 200.0, 80.0), rect(300.0, 10.0, 50.0, 50.0)], true);
        assert_eq!(o.on_over(vec!["a".into()], true, Some(two.clone()), t0), vec![Effect::Region]);
        assert_eq!(o.lift_region(), Some(&two));
        // Pictures have no region to keep.
        let mut s = Occlusion::new();
        assert_eq!(s.on_over(vec!["a".into()], true, Some(two), t0), vec![Effect::Snapshot { gen: 1, ids: vec!["a".into()] }]);
        assert!(s.lift_region().is_none());
    }

    #[test]
    fn lifting_takes_no_pictures_and_never_hides_the_pages() {
        let t0 = Instant::now();
        let mut o = Occlusion::with_mode(Mode::Lift);
        assert_eq!(o.on(vec!["a".into()], true, t0), vec![Effect::Lift { gen: 1 }]);
        assert!(o.active() && o.lifted() && !o.hiding());
        assert_eq!(o.generation(), Some(1));
        assert_eq!(o.lift_region(), Some(&Region::default()));
        // renewals, snapshots and paint acknowledgements change nothing
        assert!(o.on(vec!["a".into()], true, t0).is_empty());
        assert!(o.shot(1, "a", Some(shot("a")), t0).is_empty());
        assert!(o.painted(1).is_empty());
        assert_eq!(o.off(), vec![Effect::Lower, Effect::Clear { gen: 1 }]);
        assert!(!o.active() && o.lift_region().is_none());
        // with nothing on screen too: the shell still learns at once that it may draw
        assert_eq!(o.on(vec![], true, t0), vec![Effect::Lift { gen: 2 }]);
    }

    #[test]
    fn an_overlay_that_cannot_be_lifted_gets_snapshots() {
        let t0 = Instant::now();
        let mut o = Occlusion::with_mode(Mode::Lift);
        assert_eq!(o.on(vec!["a".into()], false, t0), vec![Effect::Snapshot { gen: 1, ids: vec!["a".into()] }]);
        // nothing left but liftable ones before the pictures are up: the swap finishes first
        assert!(o.on(vec!["a".into()], true, t0).is_empty());
        o.off();
        // a lifted hold that a non-liftable overlay joins: down, the shell told, then pictures
        assert_eq!(o.on(vec!["a".into()], true, t0), vec![Effect::Lift { gen: 2 }]);
        assert_eq!(
            o.on(vec!["a".into()], false, t0),
            vec![Effect::Lower, Effect::Clear { gen: 2 }, Effect::Snapshot { gen: 3, ids: vec!["a".into()] }]
        );
        assert!(!o.lifted() && o.region(2, region(&[rect(0.0, 0.0, 1.0, 1.0)], false)).is_empty());
        assert_eq!(o.mode(), Mode::Lift, "the next hold may lift again");
    }

    #[test]
    fn a_page_comes_back_under_the_toast_a_dialog_leaves_behind() {
        // An app hides its own page for its dialog, so the hold starts with nothing on screen.
        let t0 = Instant::now();
        let mut o = Occlusion::with_mode(Mode::Lift);
        assert_eq!(o.on(vec![], false, t0), vec![Effect::Hide, Effect::Paint { gen: 1, shots: vec![] }]);
        // Another beat of the dialog changes nothing. Saving closes it, the app shows its page, the toast holds on.
        assert!(o.on(vec![], false, t0).is_empty() && o.hiding());
        assert_eq!(o.on(vec!["a".into()], true, t0), vec![Effect::Show, Effect::Lift { gen: 2 }]);
        assert!(o.lifted() && !o.hiding());
        assert!(o.on(vec!["a".into()], true, t0).is_empty(), "its next beat");
        assert!(o.refresh(vec!["a".into()], t0).is_empty(), "a live page needs no picture");
        assert_eq!(o.off(), vec![Effect::Lower, Effect::Clear { gen: 2 }]);
    }

    #[test]
    fn where_nothing_lifts_a_page_shown_under_a_toast_gets_a_picture_once() {
        let t0 = Instant::now();
        let mut o = Occlusion::new();
        o.on(vec![], true, t0);
        assert!(o.refresh(vec![], t0).is_empty());
        assert!(o.on(vec!["a".into()], true, t0).is_empty());
        assert_eq!(o.refresh(vec!["a".into()], t0), vec![Effect::Show, Effect::Snapshot { gen: 2, ids: vec!["a".into()] }]);
        assert!(o.refresh(vec!["a".into()], t0).is_empty(), "already on its way");
        // It gives none: the place stays empty, and the page does not blink with every beat.
        assert_eq!(o.shot(2, "a", None, t0), vec![Effect::Paint { gen: 2, shots: vec![] }]);
        assert_eq!(o.painted(2), vec![Effect::Hide]);
        assert!(o.refresh(vec!["a".into()], t0).is_empty());
        assert_eq!(o.refresh(vec!["a".into(), "b".into()], t0), vec![Effect::Show, Effect::Snapshot { gen: 3, ids: vec!["a".into(), "b".into()] }]);
    }

    #[test]
    fn giving_up_lifting_is_for_good() {
        let t0 = Instant::now();
        let mut o = Occlusion::with_mode(Mode::Lift);
        o.on(vec!["a".into()], true, t0);
        assert_eq!(o.give_up_lifting(vec!["a".into()], t0), vec![Effect::Lower, Effect::Clear { gen: 1 }, Effect::Snapshot { gen: 2, ids: vec!["a".into()] }]);
        assert_eq!(o.mode(), Mode::Snapshot);
        o.off();
        assert_eq!(o.on(vec!["a".into()], true, t0), vec![Effect::Snapshot { gen: 3, ids: vec!["a".into()] }]);
        assert!(o.give_up_lifting(vec![], t0).is_empty());
    }

    #[test]
    fn the_region_belongs_to_the_current_lift() {
        let t0 = Instant::now();
        let mut o = Occlusion::with_mode(Mode::Lift);
        assert!(o.region(1, region(&[], true)).is_empty(), "nothing lifted yet");
        o.on(vec!["a".into()], true, t0);
        let r = region(&[rect(10.0, 10.0, 100.0, 50.0)], false);
        assert!(o.region(7, r.clone()).is_empty(), "a stale generation");
        assert_eq!(o.region(1, r.clone()), vec![Effect::Region]);
        assert!(o.region(1, r.clone()).is_empty(), "unchanged");
        assert_eq!(o.lift_region(), Some(&r));
    }

    #[test]
    fn a_lost_release_cannot_leave_the_shell_lifted() {
        let t0 = Instant::now();
        let mut o = Occlusion::with_mode(Mode::Lift);
        o.on(vec!["a".into()], true, t0);
        assert_eq!(o.next_deadline(), Some(t0 + LEASE));
        assert!(o.tick(t0 + LEASE / 2).is_empty());
        assert_eq!(o.tick(t0 + LEASE), vec![Effect::Lower, Effect::Clear { gen: 1 }]);
        assert!(!o.active() && o.next_deadline().is_none());
    }

    #[test]
    fn clicks_pass_through_outside_the_boxes_unless_a_backdrop_catches_them() {
        let r = region(&[rect(10.0, 10.0, 100.0, 50.0)], false);
        assert!(!r.passes_through(10.0, 10.0) && !r.passes_through(109.9, 59.9));
        assert!(r.passes_through(110.0, 30.0) && r.passes_through(5.0, 5.0));
        assert!(!region(&[], true).passes_through(5.0, 5.0));
    }

    fn area(rs: &[Rect]) -> f64 {
        rs.iter().map(|r| r.w * r.h).sum()
    }

    #[test]
    fn subtracting_leaves_disjoint_bands() {
        let win = rect(0.0, 0.0, 100.0, 80.0);
        assert_eq!(subtract(win, &[]), vec![win]);
        assert_eq!(subtract(win, &[rect(200.0, 0.0, 10.0, 10.0)]), vec![win], "a hole outside");
        assert!(subtract(win, &[rect(-5.0, -5.0, 200.0, 200.0)]).is_empty(), "a hole over everything");
        // a page in the middle: four bands around it
        let rs = subtract(win, &[rect(20.0, 10.0, 60.0, 50.0)]);
        assert_eq!(rs.len(), 4);
        assert_eq!(area(&rs), 100.0 * 80.0 - 60.0 * 50.0);
        // two overlapping pages: the overlap is cut once, and nothing left covers either page
        let holes = [rect(10.0, 10.0, 50.0, 40.0), rect(40.0, 30.0, 50.0, 40.0)];
        let rs = subtract(win, &holes);
        assert_eq!(area(&rs), 100.0 * 80.0 - (50.0 * 40.0 * 2.0 - 20.0 * 20.0));
        for (i, a) in rs.iter().enumerate() {
            assert!(holes.iter().all(|h| !a.intersects(h)), "{a:?} covers a page");
            assert!(rs[i + 1..].iter().all(|b| !a.intersects(b)), "{a:?} overlaps another band");
        }
    }
}
