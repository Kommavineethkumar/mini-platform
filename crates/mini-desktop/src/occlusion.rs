//! Pop-ups over native pages (CONTRACT § 5, "Pop-ups over native pages"): the state machine.
//!
//! Native pages (`host.webview`) are drawn above the shell's HTML, so a shell menu or dialog would be
//! hidden behind them. While the shell holds occlusion the desktop swaps every visible page for a
//! snapshot the shell paints in place:
//!
//! ```text
//! shell  occlude on (seq)  ─▶ desktop snapshots the visible pages
//! desktop ─▶ shell  __MINI_SHELL__.occlusion({seq, pages:[{id,x,y,w,h,png}]})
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

/// One snapshot, in shell CSS pixels (the page's last bounds) with the PNG as base64 (no `data:` prefix).
#[derive(Debug, Clone, PartialEq)]
pub struct Shot {
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub png: String,
}

impl Shot {
    pub fn to_json(&self) -> serde_json::Value {
        serde_json::json!({ "id": self.id, "x": self.x, "y": self.y, "w": self.w, "h": self.h, "png": self.png })
    }
}

/// What the window code has to do after an input.
#[derive(Debug, Clone, PartialEq)]
pub enum Effect {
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
    Capturing { gen: u64, waiting: BTreeSet<String>, shots: Vec<Shot>, deadline: Instant },
    Painting { gen: u64, deadline: Instant },
    Hidden { gen: u64 },
}

#[derive(Debug)]
pub struct Occlusion {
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
    pub fn new() -> Self {
        Occlusion { state: State::Idle, gen: 0, lease_until: None }
    }

    /// True while pages are (or are about to be) hidden: new or re-shown pages must stay hidden.
    pub fn hiding(&self) -> bool {
        matches!(self.state, State::Hidden { .. })
    }

    /// True from the first `on` until the pages are shown again.
    pub fn active(&self) -> bool {
        !matches!(self.state, State::Idle)
    }

    /// The generation the shell's snapshots belong to, while occlusion is active.
    pub fn generation(&self) -> Option<u64> {
        match &self.state {
            State::Idle => None,
            State::Capturing { gen, .. } | State::Painting { gen, .. } | State::Hidden { gen } => Some(*gen),
        }
    }

    /// The next moment [`Occlusion::tick`] has something to do.
    pub fn next_deadline(&self) -> Option<Instant> {
        let step = match &self.state {
            State::Idle => None,
            State::Capturing { deadline, .. } | State::Painting { deadline, .. } => Some(*deadline),
            State::Hidden { .. } => None,
        };
        match (step, self.lease_until) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        }
    }

    /// The shell holds occlusion (first time, or a renewal). `visible` are the pages on screen now.
    pub fn on(&mut self, visible: Vec<String>, now: Instant) -> Vec<Effect> {
        self.lease_until = Some(now + LEASE);
        if self.active() {
            return vec![];
        }
        self.gen += 1;
        let gen = self.gen;
        if visible.is_empty() {
            // Nothing to cover: the shell still learns it may show its overlay at once.
            self.state = State::Hidden { gen };
            return vec![Effect::Paint { gen, shots: vec![] }];
        }
        self.state = State::Capturing { gen, waiting: visible.iter().cloned().collect(), shots: vec![], deadline: now + SNAPSHOT_TIMEOUT };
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
        let State::Capturing { gen, shots, .. } = std::mem::replace(&mut self.state, State::Idle) else { return vec![] };
        let mut shots = shots;
        shots.sort_by(|a, b| a.id.cmp(&b.id));
        self.state = State::Painting { gen, deadline: now + ACK_TIMEOUT };
        vec![Effect::Paint { gen, shots }]
    }

    /// The shell says it painted the snapshots of generation `seq`.
    pub fn painted(&mut self, seq: u64) -> Vec<Effect> {
        match self.state {
            State::Painting { gen, .. } if gen == seq => {
                self.state = State::Hidden { gen };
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
            State::Hidden { gen } => vec![Effect::Show, Effect::Clear { gen }],
        }
    }

    /// Timers: a missing acknowledgement, slow snapshots, an expired lease.
    pub fn tick(&mut self, now: Instant) -> Vec<Effect> {
        if self.active() && self.lease_until.is_some_and(|t| now >= t) {
            return self.off();
        }
        match &self.state {
            State::Capturing { deadline, .. } if now >= *deadline => self.start_painting(now),
            State::Painting { gen, deadline } if now >= *deadline => {
                // The acknowledgement got lost: the overlay matters more than a perfect swap.
                let gen = *gen;
                self.state = State::Hidden { gen };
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
        Shot { id: id.into(), x: 1.0, y: 2.0, w: 3.0, h: 4.0, png: "iVBO".into() }
    }

    #[test]
    fn full_cycle_snapshot_paint_hide_show() {
        let t0 = Instant::now();
        let mut o = Occlusion::new();
        let fx = o.on(vec!["a".into(), "b".into()], t0);
        assert_eq!(fx, vec![Effect::Snapshot { gen: 1, ids: vec!["a".into(), "b".into()] }]);
        assert!(o.active() && !o.hiding());
        assert!(o.shot(1, "b", Some(shot("b")), t0).is_empty());
        // a renewal while capturing changes nothing
        assert!(o.on(vec!["a".into()], t0).is_empty());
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
        assert_eq!(o.on(vec!["a".into()], t0), vec![Effect::Snapshot { gen: 2, ids: vec!["a".into()] }]);
    }

    #[test]
    fn no_pages_means_nothing_to_hide() {
        let mut o = Occlusion::new();
        assert_eq!(o.on(vec![], Instant::now()), vec![Effect::Paint { gen: 1, shots: vec![] }]);
        assert!(o.painted(1).is_empty(), "already settled");
        assert_eq!(o.off(), vec![Effect::Show, Effect::Clear { gen: 1 }]);
    }

    #[test]
    fn a_lost_acknowledgement_still_hides_after_the_timeout() {
        let t0 = Instant::now();
        let mut o = Occlusion::new();
        o.on(vec!["a".into()], t0);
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
        o.on(vec!["a".into()], t0);
        o.shot(1, "a", None, t0);
        o.painted(1);
        // renewals keep it alive
        let t1 = t0 + LEASE - Duration::from_millis(100);
        o.on(vec![], t1);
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
        o.on(vec!["a".into(), "b".into()], t0);
        o.shot(1, "a", Some(shot("a")), t0);
        assert_eq!(o.tick(t0 + SNAPSHOT_TIMEOUT), vec![Effect::Paint { gen: 1, shots: vec![shot("a")] }]);
        // the late one is ignored
        assert!(o.shot(1, "b", Some(shot("b")), t0 + SNAPSHOT_TIMEOUT).is_empty());
    }

    #[test]
    fn release_during_capture_drops_the_late_snapshots() {
        let t0 = Instant::now();
        let mut o = Occlusion::new();
        o.on(vec!["a".into()], t0);
        assert_eq!(o.off(), vec![Effect::Clear { gen: 1 }]);
        assert!(o.shot(1, "a", Some(shot("a")), t0).is_empty());
        assert!(o.painted(1).is_empty());
        // and a page that closes mid-capture does not block the swap
        o.on(vec!["a".into(), "b".into()], t0);
        o.shot(2, "a", Some(shot("a")), t0);
        assert_eq!(o.forget("b", t0), vec![Effect::Paint { gen: 2, shots: vec![shot("a")] }]);
    }
}
