//! Magnetic proximity between Mini's windows: which window a dragged one could attach to, and when to tell the shells.
//! Pure (no window types), so it is tested on every OS without a window. Rectangles are logical outer rects on the
//! desktop; the shell mirrors the same constants.
//!
//! * [`nearest`]: the geometry. Two windows are near when facing edges are within [`REACH`] (with hysteresis up to
//!   [`RELEASE`]) and overlap along that edge by at least [`MIN_OVERLAP`] of the shorter one.
//! * [`Tracker`]: what `app.rs` drives from `WindowEvent::Moved` and its tick: which `__MINI_SHELL__.magnet(...)` calls to
//!   make, rate limited per window, and the "the person let go" step (`armed: true` to the source). Only a drag starts
//!   an offer: windows also report moves when they get the keyboard or when Mini places them.

use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::{Duration, Instant};

/// Logical pixels between facing edges for an offer to start.
pub const REACH: f64 = 28.0;
/// Hysteresis: a window that was near stays near until it is farther than this.
pub const RELEASE: f64 = 44.0;
/// The share of the shorter facing edge that must overlap.
pub const MIN_OVERLAP: f64 = 0.35;
/// At most one gap update per window in this time (a change of peer or side, and leaving, always go through).
pub const PUSH_GAP: Duration = Duration::from_millis(50);
/// Where the OS gives no "mouse released" signal: no move for this long while near counts as letting go.
pub const SETTLE: Duration = Duration::from_millis(400);
/// How often the event loop looks for the release while a window is near another.
pub const POLL: Duration = Duration::from_millis(50);

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Rect {
    fn usable(&self) -> bool {
        [self.x, self.y, self.w, self.h].iter().all(|v| v.is_finite()) && self.w > 0.0 && self.h > 0.0
    }
    fn intersects(&self, o: &Rect) -> bool {
        self.x < o.x + o.w && o.x < self.x + self.w && self.y < o.y + o.h && o.y < self.y + self.h
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Side {
    Left,
    Right,
    Top,
    Bottom,
}

impl Side {
    pub fn opposite(self) -> Side {
        match self {
            Side::Left => Side::Right,
            Side::Right => Side::Left,
            Side::Top => Side::Bottom,
            Side::Bottom => Side::Top,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Side::Left => "left",
            Side::Right => "right",
            Side::Top => "top",
            Side::Bottom => "bottom",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Near {
    pub peer: String,
    /// The moving window's side that faces the peer.
    pub side: Side,
    pub gap: f64,
}

/// How much of the shorter of two spans `[a, a + al)` and `[b, b + bl)` they share, 0 to 1.
fn overlap_share(a: f64, al: f64, b: f64, bl: f64) -> f64 {
    let shared = (a + al).min(b + bl) - a.max(b);
    if shared <= 0.0 {
        0.0
    } else {
        shared / al.min(bl)
    }
}

/// The closest window `moving` could attach to, or `None`. `was` gives hysteresis: the pairing it names holds up to
/// [`RELEASE`], any other must come within [`REACH`]. Windows that overlap each other are not near (there is no facing
/// edge), and the moving window's top never faces anything (v1 offers a column merge on the left and right, and the
/// dock below).
pub fn nearest(moving: (&str, Rect), others: &[(String, Rect)], was: Option<&Near>) -> Option<Near> {
    let (id, m) = moving;
    if !m.usable() {
        return None;
    }
    let mut best: Option<Near> = None;
    for (peer, o) in others {
        if peer == id || !o.usable() || m.intersects(o) {
            continue;
        }
        let vertical = overlap_share(m.y, m.h, o.y, o.h);
        let horizontal = overlap_share(m.x, m.w, o.x, o.w);
        let candidates = [(Side::Right, o.x - (m.x + m.w), vertical), (Side::Left, m.x - (o.x + o.w), vertical), (Side::Bottom, o.y - (m.y + m.h), horizontal)];
        for (side, gap, share) in candidates {
            let held = was.is_some_and(|w| &w.peer == peer && w.side == side);
            let limit = if held { RELEASE } else { REACH };
            if gap < 0.0 || gap > limit || share < MIN_OVERLAP {
                continue;
            }
            // The closest wins; at the same distance the pairing already shown stays.
            if best.as_ref().is_none_or(|b| gap < b.gap || (gap == b.gap && held)) {
                best = Some(Near { peer: peer.clone(), side, gap });
            }
        }
    }
    best
}

/// One `__MINI_SHELL__.magnet(msg)` call: `msg` is `{role, peer, side, gap, armed?}` or `null` (the offer is over).
#[derive(Debug, Clone, PartialEq)]
pub struct Push {
    pub window: String,
    pub msg: Value,
}

fn source_msg(near: &Near, armed: bool) -> Value {
    let mut v = json!({ "role": "source", "peer": near.peer, "side": near.side.as_str(), "gap": near.gap });
    if armed {
        v["armed"] = Value::Bool(true);
    }
    v
}

fn target_msg(moving: &str, near: &Near) -> Value {
    json!({ "role": "target", "peer": moving, "side": near.side.opposite().as_str(), "gap": near.gap })
}

/// How far (|dx| + |dy|, logical pixels) a window must have gone before a `Moved` counts as a move at all.
pub const NOISE: f64 = 1.0;
/// How far a window must be dragged before it takes an offer over from the window that is its source now.
pub const TAKEOVER: f64 = 4.0;
/// After Mini itself placed, resized or opened a window, its `Moved` events are not a drag for this long.
pub const QUIET_PROGRAMMATIC: Duration = Duration::from_millis(250);
/// After a window got the keyboard (a click, Cmd-`), the jitter of its activation is not a drag for this long.
pub const QUIET_FOCUS: Duration = Duration::from_millis(180);

fn travel(a: &Rect, b: &Rect) -> f64 {
    (a.x - b.x).abs() + (a.y - b.y).abs()
}

/// The proximity state of the one window being dragged, and what each shell was last told.
///
/// Only a drag starts an offer or changes who its source is. A `Moved` that is not one (no mouse button is down, Mini
/// moved the window itself, the window just got the keyboard, or it went less than [`NOISE`]) can only update the gap of
/// the offer on screen, or end it when the two windows are no longer near.
#[derive(Default)]
pub struct Tracker {
    /// `(the moving window, what it is near)`.
    state: Option<(String, Near)>,
    /// The source was told the person let go.
    armed: bool,
    last_move: Option<Instant>,
    last_push: HashMap<String, Instant>,
    /// Where each window was at its last counted move: distances are measured from here, so slow drags add up.
    seen: HashMap<String, Rect>,
    /// Until when a window's `Moved` events are not a drag.
    quiet_until: HashMap<String, Instant>,
}

impl Tracker {
    /// Mini itself is about to move, resize, open or show `win`: what follows is not a drag ([`QUIET_PROGRAMMATIC`]).
    pub fn note_programmatic(&mut self, win: &str, now: Instant) {
        self.quiet(win, now + QUIET_PROGRAMMATIC);
    }

    /// `win` got the keyboard: the OS may nudge it while it activates ([`QUIET_FOCUS`]).
    pub fn note_focused(&mut self, win: &str, now: Instant) {
        self.quiet(win, now + QUIET_FOCUS);
    }

    fn quiet(&mut self, win: &str, until: Instant) {
        let t = self.quiet_until.entry(win.to_string()).or_insert(until);
        *t = (*t).max(until);
    }

    /// Window `moving` moved; `rects` are the visible app windows (it may be among them). `mouse_down`: what the OS says
    /// about the mouse buttons (`Some(false)`: none is pressed, so nobody is dragging), or `None` where it cannot say.
    /// Returns the shell calls to make.
    pub fn moved(&mut self, moving: &str, rects: &[(String, Rect)], mouse_down: Option<bool>, now: Instant) -> Vec<Push> {
        let Some(rect) = rects.iter().find(|(id, _)| id == moving).map(|(_, r)| *r) else {
            self.seen.remove(moving);
            return self.clear_if(|m, n| m == moving || n.peer == moving);
        };
        // `None`: first seen, which counts as a move.
        let travelled = self.seen.get(moving).map(|p| travel(p, &rect));
        for (id, r) in rects {
            self.seen.entry(id.clone()).or_insert(*r);
        }
        let quiet = self.quiet_until.get(moving).is_some_and(|t| now < *t);
        if mouse_down == Some(false) || quiet {
            self.seen.insert(moving.to_string(), rect);
            return self.recheck(moving, rects, now);
        }
        // Less than a pixel since the last counted move: the place it is measured from stays, so half pixels add up.
        if travelled.is_some_and(|d| d < NOISE) {
            return self.recheck(moving, rects, now);
        }
        let other_source = self.state.as_ref().filter(|(m, _)| m != moving).map(|(m, _)| m.clone());
        if let Some(source) = &other_source {
            // Two windows near each other both report moves; only a real drag of this one, while the source rests,
            // makes it the source.
            if travelled.is_some_and(|d| d < TAKEOVER) {
                return self.recheck(moving, rects, now);
            }
            self.seen.insert(moving.to_string(), rect);
            let source_rests = match (rects.iter().find(|(id, _)| id == source), self.seen.get(source)) {
                (Some((_, at)), Some(was)) => travel(at, was) < NOISE,
                _ => true,
            };
            if !source_rests {
                return self.recheck(moving, rects, now);
            }
        } else {
            self.seen.insert(moving.to_string(), rect);
        }

        let was = self.state.as_ref().filter(|(m, _)| m == moving).map(|(_, n)| n.clone());
        let near = nearest((moving, rect), rects, was.as_ref());
        let mut out = Vec::new();
        if other_source.is_some() {
            // Dragged, but to nowhere it could attach: the offer on screen stays unless this ended it.
            if near.is_none() {
                return self.recheck(moving, rects, now);
            }
            out.extend(self.clear());
        }
        match near {
            None => out.extend(self.clear()),
            Some(n) => {
                let same_pair = was.as_ref().is_some_and(|w| w.peer == n.peer && w.side == n.side);
                if let Some(w) = was.as_ref().filter(|w| w.peer != n.peer) {
                    out.push(Push { window: w.peer.clone(), msg: Value::Null });
                    self.last_push.remove(&w.peer);
                }
                // Moving again after letting go takes the countdown back; the next release arms it again.
                let disarmed = std::mem::take(&mut self.armed);
                let changed = !same_pair || disarmed;
                if changed || was.as_ref().is_none_or(|w| w.gap != n.gap) {
                    out.extend(self.tell(moving, &n, changed, now));
                }
                self.last_move = Some(now);
                self.state = Some((moving.to_string(), n));
            }
        }
        out
    }

    /// `moved` is part of the offer on screen but was not dragged: the roles and the countdown stay; the gap is updated,
    /// or the offer ends when the two are no longer near.
    fn recheck(&mut self, moved: &str, rects: &[(String, Rect)], now: Instant) -> Vec<Push> {
        let Some((source, was)) = self.state.clone() else { return Vec::new() };
        if moved != source && moved != was.peer {
            return Vec::new();
        }
        let peer: Vec<(String, Rect)> = rects.iter().filter(|(id, _)| *id == was.peer).cloned().collect();
        let near = rects.iter().find(|(id, _)| *id == source).and_then(|(_, r)| nearest((&source, *r), &peer, Some(&was)));
        let Some(n) = near else { return self.clear() };
        let same_side = n.side == was.side;
        let out = if same_side && n.gap == was.gap { Vec::new() } else { self.tell(&source, &n, !same_side, now) };
        self.state = Some((source, n));
        out
    }

    /// The offer as it is now, to the source and to its peer: always when `force`, else at most one per [`PUSH_GAP`].
    fn tell(&mut self, source: &str, near: &Near, force: bool, now: Instant) -> Vec<Push> {
        let mut out = Vec::new();
        for (window, msg) in [(source.to_string(), source_msg(near, self.armed)), (near.peer.clone(), target_msg(source, near))] {
            let due = self.last_push.get(&window).is_none_or(|t| now.saturating_duration_since(*t) >= PUSH_GAP);
            if force || due {
                self.last_push.insert(window.clone(), now);
                out.push(Push { window, msg });
            }
        }
        out
    }

    /// Is a window near another with the release not yet seen? Then the event loop polls ([`POLL`]).
    pub fn waiting_for_release(&self) -> bool {
        self.state.is_some() && !self.armed
    }

    /// The tick while [`Tracker::waiting_for_release`]. `mouse_up`: what the OS says about the mouse buttons (`Some(true)`:
    /// none is pressed), or `None` where it cannot say; then no move for [`SETTLE`] counts as letting go. Returns the
    /// `armed: true` call for the source, once per offer and drag.
    pub fn tick(&mut self, mouse_up: Option<bool>, now: Instant) -> Option<Push> {
        if self.armed {
            return None;
        }
        let (moving, near) = self.state.as_ref()?;
        let released = match mouse_up {
            Some(up) => up,
            None => self.last_move.is_some_and(|t| now.saturating_duration_since(t) >= SETTLE),
        };
        if !released {
            return None;
        }
        self.armed = true;
        self.last_push.insert(moving.clone(), now);
        Some(Push { window: moving.clone(), msg: source_msg(near, true) })
    }

    /// A window closed or was hidden: an offer it was part of is over (the other side is told), and nothing is
    /// remembered about it.
    pub fn forget(&mut self, win: &str) -> Vec<Push> {
        self.last_push.remove(win);
        self.seen.remove(win);
        self.quiet_until.remove(win);
        self.clear_if(|m, n| m == win || n.peer == win).into_iter().filter(|p| p.window != win).collect()
    }

    fn clear_if(&mut self, f: impl Fn(&str, &Near) -> bool) -> Vec<Push> {
        if self.state.as_ref().is_some_and(|(m, n)| f(m, n)) {
            self.clear()
        } else {
            Vec::new()
        }
    }

    fn clear(&mut self) -> Vec<Push> {
        self.armed = false;
        self.last_move = None;
        match self.state.take() {
            Some((moving, near)) => {
                self.last_push.remove(&moving);
                self.last_push.remove(&near.peer);
                vec![Push { window: moving, msg: Value::Null }, Push { window: near.peer, msg: Value::Null }]
            }
            None => Vec::new(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(x: f64, y: f64, w: f64, h: f64) -> Rect {
        Rect { x, y, w, h }
    }

    /// A 400 x 600 peer at (1000, 100), and the moving window (also 400 x 600) placed `gap` to its left, `dy` lower.
    fn beside(gap: f64, dy: f64) -> ((&'static str, Rect), Vec<(String, Rect)>) {
        (("win_2", r(1000.0 - gap - 400.0, 100.0 + dy, 400.0, 600.0)), vec![("main".to_string(), r(1000.0, 100.0, 400.0, 600.0))])
    }

    #[test]
    fn facing_edges_within_reach_and_overlapping_are_near() {
        let (m, others) = beside(20.0, 0.0);
        assert_eq!(nearest(m, &others, None), Some(Near { peer: "main".into(), side: Side::Right, gap: 20.0 }));
        // from the other side, and from above (the moving window's bottom faces the peer: the dock)
        let left = nearest(("win_2", r(1410.0, 100.0, 400.0, 600.0)), &others, None).unwrap();
        assert_eq!((left.side, left.gap), (Side::Left, 10.0));
        let above = nearest(("win_2", r(1000.0, -510.0, 400.0, 600.0)), &others, None).unwrap();
        assert_eq!((above.side, above.gap), (Side::Bottom, 10.0));
        // touching counts; just out of reach does not
        assert!(nearest(beside(0.0, 0.0).0, &others, None).is_some());
        assert!(nearest(beside(REACH, 0.0).0, &others, None).is_some());
        assert!(nearest(beside(REACH + 0.5, 0.0).0, &others, None).is_none());
    }

    #[test]
    fn diagonal_neighbours_and_thin_overlaps_are_not_near() {
        let (_, others) = beside(0.0, 0.0);
        // below and to the left: the edges are close but nothing faces anything
        assert_eq!(nearest(beside(10.0, 620.0).0, &others, None), None);
        // 600 px edges: 35 % is 210 px of shared height
        assert!(nearest(beside(10.0, 600.0 - 211.0).0, &others, None).is_some(), "just over MIN_OVERLAP");
        assert!(nearest(beside(10.0, 600.0 - 209.0).0, &others, None).is_none(), "just under MIN_OVERLAP");
        // the share is of the shorter edge: a small window beside a tall one is fully overlapped
        assert!(nearest(("win_2", r(690.0, 300.0, 300.0, 100.0)), &others, None).is_some());
    }

    #[test]
    fn the_closest_of_two_peers_wins() {
        let others = vec![("main".to_string(), r(1000.0, 100.0, 400.0, 600.0)), ("win_3".to_string(), r(160.0, 100.0, 400.0, 600.0))];
        // 400 wide at x = 580: 20 from win_3 on the left, 20 from main... make main closer
        let n = nearest(("win_2", r(585.0, 100.0, 400.0, 600.0)), &others, None).unwrap();
        assert_eq!((n.peer.as_str(), n.side, n.gap), ("main", Side::Right, 15.0));
        let n = nearest(("win_2", r(575.0, 100.0, 400.0, 600.0)), &others, None).unwrap();
        assert_eq!((n.peer.as_str(), n.side, n.gap), ("win_3", Side::Left, 15.0));
        // at the same distance the pairing already shown stays
        let was = Near { peer: "win_3".into(), side: Side::Left, gap: 12.0 };
        let n = nearest(("win_2", r(580.0, 100.0, 400.0, 600.0)), &others, Some(&was)).unwrap();
        assert_eq!(n.peer, "win_3");
        // the moving window is never its own peer
        assert_eq!(nearest(("main", r(1000.0, 100.0, 400.0, 600.0)), &others[..1], None), None);
    }

    #[test]
    fn hysteresis_keeps_a_near_window_near_a_little_longer() {
        let others = beside(0.0, 0.0).1;
        let at = |gap: f64, was: Option<&Near>| nearest(beside(gap, 0.0).0, &others, was);
        let near = at(27.0, None).expect("near at 27");
        assert!(at(40.0, None).is_none(), "40 is out of reach for a newcomer");
        let still = at(40.0, Some(&near)).expect("still near at 40");
        assert_eq!(still.gap, 40.0);
        assert!(at(45.0, Some(&still)).is_none(), "gone at 45");
        // the longer reach belongs to that pairing only
        let other = Near { peer: "win_9".into(), side: Side::Right, gap: 5.0 };
        assert!(at(40.0, Some(&other)).is_none());
        let other_side = Near { peer: "main".into(), side: Side::Left, gap: 5.0 };
        assert!(at(40.0, Some(&other_side)).is_none());
    }

    #[test]
    fn overlapping_windows_and_the_top_edge_offer_nothing() {
        let others = beside(0.0, 0.0).1;
        assert_eq!(nearest(beside(-5.0, 0.0).0, &others, None), None, "overlapping by 5 px");
        assert_eq!(nearest(("win_2", r(1100.0, 200.0, 100.0, 100.0)), &others, None), None, "inside the peer");
        // right below the peer: only the moving window's top faces it
        assert_eq!(nearest(("win_2", r(1000.0, 710.0, 400.0, 600.0)), &others, None), None, "Top is never offered");
        // rects the OS could not describe
        assert_eq!(nearest(("win_2", r(f64::NAN, 0.0, 1.0, 1.0)), &others, None), None);
        assert_eq!(nearest(("win_2", r(590.0, 100.0, 400.0, 600.0)), &[("main".to_string(), r(1000.0, 100.0, 0.0, 600.0))], None), None);
        assert_eq!((Side::Left.opposite(), Side::Bottom.opposite().as_str()), (Side::Right, "top"));
    }

    fn rects(gap: f64) -> Vec<(String, Rect)> {
        let (m, mut v) = beside(gap, 0.0);
        v.push((m.0.to_string(), m.1));
        v
    }

    #[test]
    fn the_tracker_tells_both_shells_and_arms_on_release() {
        let mut t = Tracker::default();
        let t0 = Instant::now();
        assert!(t.moved("win_2", &rects(200.0), None, t0).is_empty(), "far away: nothing to say");
        assert!(!t.waiting_for_release());
        let p = t.moved("win_2", &rects(20.0), None, t0);
        assert_eq!(
            p,
            vec![
                Push { window: "win_2".into(), msg: json!({ "role": "source", "peer": "main", "side": "right", "gap": 20.0 }) },
                Push { window: "main".into(), msg: json!({ "role": "target", "peer": "win_2", "side": "left", "gap": 20.0 }) },
            ]
        );
        assert!(t.waiting_for_release());
        // gap updates are rate limited per window
        assert!(t.moved("win_2", &rects(18.0), None, t0 + Duration::from_millis(10)).is_empty());
        let p = t.moved("win_2", &rects(15.0), None, t0 + PUSH_GAP);
        assert_eq!(p.len(), 2);
        assert_eq!(p[0].msg["gap"], 15.0);
        // the button is still down
        assert_eq!(t.tick(Some(false), t0 + Duration::from_secs(5)), None);
        // released: the source is armed, once
        let armed = t.tick(Some(true), t0 + Duration::from_secs(5)).unwrap();
        assert_eq!(armed, Push { window: "win_2".into(), msg: json!({ "role": "source", "peer": "main", "side": "right", "gap": 15.0, "armed": true }) });
        assert!(!t.waiting_for_release());
        assert_eq!(t.tick(Some(true), t0 + Duration::from_secs(6)), None);
        // dragging again takes the countdown back, at once
        let p = t.moved("win_2", &rects(16.0), None, t0 + Duration::from_secs(6));
        assert_eq!(p.len(), 2);
        assert!(p[0].msg.get("armed").is_none());
        assert!(t.waiting_for_release());
        // leaving tells both, whatever the rate limit says
        let p = t.moved("win_2", &rects(60.0), None, t0 + Duration::from_secs(6));
        assert_eq!(p, vec![Push { window: "win_2".into(), msg: Value::Null }, Push { window: "main".into(), msg: Value::Null }]);
        assert!(!t.waiting_for_release());
        assert!(t.moved("win_2", &rects(61.0), None, t0 + Duration::from_secs(7)).is_empty(), "nothing more to say");
    }

    #[test]
    fn without_a_release_signal_a_window_that_settles_is_armed() {
        let mut t = Tracker::default();
        let t0 = Instant::now();
        t.moved("win_2", &rects(10.0), None, t0);
        assert_eq!(t.tick(None, t0 + Duration::from_millis(399)), None);
        t.moved("win_2", &rects(9.0), None, t0 + Duration::from_millis(399));
        assert_eq!(t.tick(None, t0 + Duration::from_millis(700)), None, "still moving 301 ms ago");
        let p = t.tick(None, t0 + Duration::from_millis(399) + SETTLE).unwrap();
        assert_eq!((p.window.as_str(), &p.msg["armed"], &p.msg["gap"]), ("win_2", &json!(true), &json!(9.0)));
    }

    #[test]
    fn the_peer_changes_and_closed_windows_end_the_offer() {
        let mut t = Tracker::default();
        let t0 = Instant::now();
        let mut all = rects(20.0);
        t.moved("win_2", &all, None, t0);
        // another window is now the closer one: the old peer is released, the new one told
        all.push(("win_3".to_string(), r(160.0, 100.0, 400.0, 600.0)));
        all.iter_mut().find(|(id, _)| id == "win_2").unwrap().1 = r(565.0, 100.0, 400.0, 600.0);
        let p = t.moved("win_2", &all, None, t0 + Duration::from_millis(1));
        assert_eq!(p[0], Push { window: "main".into(), msg: Value::Null });
        assert_eq!((p[1].window.as_str(), &p[1].msg["peer"], &p[1].msg["side"]), ("win_2", &json!("win_3"), &json!("left")));
        assert_eq!((p[2].window.as_str(), &p[2].msg["role"], &p[2].msg["side"]), ("win_3", &json!("target"), &json!("right")));
        // the peer closes: only the source is left to tell
        assert_eq!(t.forget("win_3"), vec![Push { window: "win_2".into(), msg: Value::Null }]);
        assert!(!t.waiting_for_release());
        assert!(t.forget("win_3").is_empty());
        // the source closes
        t.moved("win_2", &rects(20.0), None, t0 + Duration::from_secs(1));
        assert_eq!(t.forget("win_2"), vec![Push { window: "main".into(), msg: Value::Null }]);
        // a window that is no longer on screen cannot be near anything
        t.moved("win_2", &rects(20.0), None, t0 + Duration::from_secs(2));
        let gone: Vec<(String, Rect)> = rects(20.0).into_iter().filter(|(id, _)| id != "win_2").collect();
        assert_eq!(t.moved("win_2", &gone, None, t0 + Duration::from_secs(3)).len(), 2);
    }

    #[test]
    fn the_moving_window_is_always_the_source() {
        let mut t = Tracker::default();
        let t0 = Instant::now();
        // main dragged towards a pop-out
        let p = t.moved("main", &rects(20.0), None, t0);
        assert_eq!((p[0].window.as_str(), &p[0].msg["role"], &p[0].msg["side"]), ("main", &json!("source"), &json!("left")));
        assert_eq!((p[1].window.as_str(), &p[1].msg["role"], &p[1].msg["side"]), ("win_2", &json!("target"), &json!("right")));
        // then the pop-out is the one dragged (at least TAKEOVER): the roles swap, the old offer ends first
        let p = t.moved("win_2", &rects(14.0), None, t0 + Duration::from_secs(1));
        assert_eq!(p[0].msg, Value::Null);
        assert_eq!(p[1].msg, Value::Null);
        assert_eq!((p[2].window.as_str(), &p[2].msg["role"]), ("win_2", &json!("source")));
    }

    /// Both windows placed freely: `win_2` with its right edge `gap` left of `main`, `main` shifted right by `main_dx`.
    fn placed(gap: f64, main_dx: f64) -> Vec<(String, Rect)> {
        vec![("main".to_string(), r(1000.0 + main_dx, 100.0, 400.0, 600.0)), ("win_2".to_string(), r(600.0 - gap, 100.0, 400.0, 600.0))]
    }

    fn roles(p: &[Push]) -> Vec<(&str, Option<&str>)> {
        p.iter().map(|p| (p.window.as_str(), p.msg.get("role").and_then(|v| v.as_str()))).collect()
    }

    const UP: Option<bool> = Some(false);
    const DOWN: Option<bool> = Some(true);

    #[test]
    fn switching_between_two_near_windows_offers_nothing() {
        // Cmd-`: each window gets the keyboard and reports a move, 12 px apart, with no mouse button down.
        let mut t = Tracker::default();
        let t0 = Instant::now();
        for i in 0..6u64 {
            let now = t0 + Duration::from_millis(300 * i);
            let win = if i % 2 == 0 { "main" } else { "win_2" };
            t.note_focused(win, now);
            assert!(t.moved(win, &rects(12.0), UP, now).is_empty(), "{win} at step {i}");
            // long after the focus guard, and with a real nudge: still no drag
            assert!(t.moved(win, &placed(12.0, 0.0), UP, now + Duration::from_millis(250)).is_empty());
            assert!(!t.waiting_for_release());
            assert_eq!(t.tick(Some(true), now + Duration::from_millis(260)), None);
        }
        // where the OS cannot say, the focus guard alone holds the activation jitter back
        let mut t = Tracker::default();
        t.note_focused("main", t0);
        assert!(t.moved("main", &rects(12.0), None, t0 + Duration::from_millis(20)).is_empty());
        assert!(!t.waiting_for_release());
    }

    #[test]
    fn a_focus_switch_after_a_drag_keeps_the_roles_and_the_countdown() {
        let mut t = Tracker::default();
        let t0 = Instant::now();
        assert!(t.moved("win_2", &rects(200.0), DOWN, t0).is_empty());
        let p = t.moved("win_2", &rects(12.0), DOWN, t0 + Duration::from_millis(100));
        assert_eq!(roles(&p), vec![("win_2", Some("source")), ("main", Some("target"))]);
        assert_eq!(t.tick(Some(false), t0 + Duration::from_millis(150)), None, "the button is still down");
        let armed = t.tick(Some(true), t0 + Duration::from_millis(200)).unwrap();
        assert_eq!((armed.window.as_str(), &armed.msg["armed"]), ("win_2", &json!(true)));
        assert_eq!(t.tick(Some(true), t0 + Duration::from_millis(250)), None, "armed once");
        // Cmd-` back and forth: nothing is said, nobody changes role, the countdown is not taken back
        for i in 0..6u64 {
            let now = t0 + Duration::from_secs(1 + i);
            let win = if i % 2 == 0 { "main" } else { "win_2" };
            t.note_focused(win, now);
            assert!(t.moved(win, &rects(12.0), UP, now).is_empty(), "{win} at step {i}");
            assert!(!t.waiting_for_release());
            assert_eq!(t.tick(Some(true), now + POLL), None);
        }
        // the target is nudged with no button down: the gap follows, the roles and `armed` stay
        let p = t.moved("main", &placed(12.0, 6.0), UP, t0 + Duration::from_secs(10));
        assert_eq!(roles(&p), vec![("win_2", Some("source")), ("main", Some("target"))]);
        assert_eq!((&p[0].msg["gap"], &p[0].msg["armed"], &p[1].msg["gap"]), (&json!(18.0), &json!(true), &json!(18.0)));
        assert!(!t.waiting_for_release());
    }

    #[test]
    fn windows_that_part_end_the_offer_even_with_no_button_down() {
        let t0 = Instant::now();
        let offer = || {
            let mut t = Tracker::default();
            t.moved("win_2", &rects(12.0), DOWN, t0);
            t.tick(Some(true), t0);
            t
        };
        let over = vec![Push { window: "win_2".into(), msg: Value::Null }, Push { window: "main".into(), msg: Value::Null }];
        // the source goes beyond RELEASE
        let mut t = offer();
        assert!(t.moved("win_2", &rects(RELEASE), UP, t0 + Duration::from_secs(1)).len() <= 2, "44 is still near");
        assert!(t.state.is_some());
        assert_eq!(t.moved("win_2", &rects(RELEASE + 1.0), UP, t0 + Duration::from_secs(2)), over);
        assert!(!t.waiting_for_release());
        assert_eq!(t.tick(Some(true), t0 + Duration::from_secs(3)), None);
        // the target goes
        let mut t = offer();
        assert_eq!(t.moved("main", &placed(12.0, 50.0), UP, t0 + Duration::from_secs(1)), over);
        // the facing edges no longer overlap
        let mut t = offer();
        let mut apart = rects(12.0);
        apart.iter_mut().find(|(id, _)| id == "main").unwrap().1.y += 500.0;
        assert_eq!(t.moved("main", &apart, UP, t0 + Duration::from_secs(1)), over);
        // a window that is not part of the offer changes nothing
        let mut t = offer();
        let mut three = rects(12.0);
        three.push(("win_3".to_string(), r(3000.0, 100.0, 400.0, 600.0)));
        assert!(t.moved("win_3", &three, UP, t0 + Duration::from_secs(1)).is_empty());
        assert!(t.state.is_some());
    }

    #[test]
    fn moves_mini_made_itself_start_nothing() {
        let mut t = Tracker::default();
        let t0 = Instant::now();
        // a new window placed beside the main one, then staged and grown, where the OS cannot say what the mouse does
        t.note_programmatic("win_2", t0);
        assert!(t.moved("win_2", &rects(12.0), None, t0 + Duration::from_millis(30)).is_empty());
        t.note_programmatic("win_2", t0 + Duration::from_millis(100));
        assert!(t.moved("win_2", &rects(20.0), None, t0 + Duration::from_millis(340)).is_empty(), "the later note counts");
        assert!(!t.waiting_for_release());
        // a focus note never shortens the guard
        t.note_programmatic("win_2", t0 + Duration::from_secs(1));
        t.note_focused("win_2", t0 + Duration::from_secs(1));
        assert!(t.moved("win_2", &rects(10.0), DOWN, t0 + Duration::from_millis(1200)).is_empty());
        // the guard ends: a drag is a drag again
        let p = t.moved("win_2", &rects(8.0), DOWN, t0 + Duration::from_millis(1250));
        assert_eq!(roles(&p), vec![("win_2", Some("source")), ("main", Some("target"))]);
        // Mini moves the source of an offer: the offer follows, and ends when the two are apart
        t.tick(Some(true), t0 + Duration::from_secs(2));
        t.note_programmatic("win_2", t0 + Duration::from_secs(3));
        let p = t.moved("win_2", &rects(30.0), None, t0 + Duration::from_secs(3));
        assert_eq!((&p[0].msg["gap"], &p[0].msg["armed"]), (&json!(30.0), &json!(true)));
        assert_eq!(t.moved("win_2", &rects(90.0), None, t0 + Duration::from_millis(3100)).len(), 2);
        assert!(t.state.is_none());
    }

    #[test]
    fn moves_of_less_than_a_pixel_are_not_a_drag_but_add_up() {
        let mut t = Tracker::default();
        let t0 = Instant::now();
        assert!(t.moved("win_2", &rects(29.0), None, t0).is_empty());
        assert!(t.moved("win_2", &rects(28.5), None, t0).is_empty(), "half a pixel");
        assert!(!t.waiting_for_release());
        assert_eq!(t.moved("win_2", &rects(28.0), None, t0).len(), 2, "a slow drag still gets there");
        t.tick(None, t0 + SETTLE).unwrap();
        // a move that goes nowhere does not take the countdown back
        assert!(t.moved("win_2", &rects(28.0), None, t0 + Duration::from_secs(1)).is_empty());
        assert!(!t.waiting_for_release());
        let p = t.moved("win_2", &rects(27.5), None, t0 + Duration::from_secs(2));
        assert!(p.iter().all(|p| p.msg["role"] != "source" || p.msg["armed"] == true));
        assert!(!t.waiting_for_release());
        // a whole pixel from where it rested is a drag
        let p = t.moved("win_2", &rects(27.0), None, t0 + Duration::from_secs(3));
        assert!(p[0].msg.get("armed").is_none());
        assert!(t.waiting_for_release());
    }

    #[test]
    fn the_target_takes_over_only_when_it_is_dragged_while_the_source_rests() {
        let mut t = Tracker::default();
        let t0 = Instant::now();
        t.moved("win_2", &placed(200.0, 0.0), None, t0);
        t.moved("win_2", &placed(12.0, 0.0), None, t0);
        let at = |s: u64| t0 + Duration::from_secs(s);
        // both windows went the same way (a display change): each reports it, nobody becomes the source
        let both: Vec<(String, Rect)> = placed(12.0, 0.0).into_iter().map(|(id, rc)| (id, Rect { x: rc.x + 50.0, ..rc })).collect();
        assert!(t.moved("main", &both, None, at(1)).is_empty());
        assert!(t.moved("win_2", &both, None, at(1)).is_empty());
        assert_eq!(t.state.as_ref().map(|(m, _)| m.as_str()), Some("win_2"));
        // 2 px of the target: the gap follows, the roles stay
        let mut step = both.clone();
        step[0].1.x += 2.0;
        let p = t.moved("main", &step, None, at(2));
        assert_eq!(roles(&p), vec![("win_2", Some("source")), ("main", Some("target"))]);
        // 2 px more is TAKEOVER from where it rested: now it is the one dragged
        step[0].1.x += 2.0;
        let p = t.moved("main", &step, None, at(3));
        assert_eq!(roles(&p), vec![("win_2", None), ("main", None), ("main", Some("source")), ("win_2", Some("target"))]);
        assert_eq!(p[2].msg["gap"], 16.0);
        // the old target dragged away from everything ends the offer instead of leaving it up
        let mut t = Tracker::default();
        t.moved("win_2", &placed(12.0, 0.0), None, t0);
        assert_eq!(roles(&t.moved("main", &placed(12.0, 300.0), None, at(1))), vec![("win_2", None), ("main", None)]);
    }

    #[test]
    fn hiding_the_main_window_ends_its_offer_and_forgets_it() {
        let t0 = Instant::now();
        let alone: Vec<(String, Rect)> = rects(12.0).into_iter().filter(|(id, _)| id != "main").collect();
        // the main window is the target
        let mut t = Tracker::default();
        t.moved("win_2", &rects(12.0), DOWN, t0);
        t.tick(Some(true), t0);
        assert_eq!(t.forget("main"), vec![Push { window: "win_2".into(), msg: Value::Null }]);
        assert!(!t.waiting_for_release());
        assert!(!t.seen.contains_key("main") && !t.last_push.contains_key("main") && !t.quiet_until.contains_key("main"));
        assert_eq!(t.tick(Some(true), t0 + Duration::from_secs(1)), None);
        // hidden, it is not among the rects: the pop-out left behind has nothing to be near
        assert!(t.moved("win_2", &alone, DOWN, t0 + Duration::from_secs(2)).is_empty());
        assert!(t.forget("main").is_empty());
        // the main window is the source
        let mut t = Tracker::default();
        t.moved("main", &rects(12.0), DOWN, t0);
        t.note_focused("main", t0);
        assert_eq!(t.forget("main"), vec![Push { window: "win_2".into(), msg: Value::Null }]);
        assert!(t.state.is_none() && t.quiet_until.is_empty());
        // shown again (Mini does that itself), it is not dragged; after that it attaches like any window
        t.note_programmatic("main", t0 + Duration::from_secs(5));
        assert!(t.moved("main", &rects(12.0), None, t0 + Duration::from_secs(5)).is_empty());
        let p = t.moved("main", &placed(12.0, 5.0), DOWN, t0 + Duration::from_secs(6));
        assert_eq!(roles(&p), vec![("main", Some("source")), ("win_2", Some("target"))]);
    }
}
