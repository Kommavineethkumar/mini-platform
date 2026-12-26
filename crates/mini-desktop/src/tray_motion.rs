//! How the menu bar icon moves (lab `labs.unfold`; docs/design/menubar-motion.md). The still pictures of `crate::glance::TrayLook`
//! stay what the icon *means*; the motion only gets it from one to the next, and says that something is at work. Every movement has an
//! end, and between movements nothing wakes Mini up: an icon that has nothing to say does not move.
//!
//! This file is the motion as numbers (a [`Pose`] for a moment in time, and when to ask again), so it is tested without a screen.
//! `crate::icon` draws a pose, `crate::tray` puts it on the icon, and `crate::bgrun` keeps the time with the event loop.

use crate::glance::{TrayFace, TrayLook, TrayMark};
use std::time::{Duration, Instant};

/// How much an icon may move here.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Moves {
    /// Never: each look is a still picture. The switch is off, the person or the system asks for less motion, the computer saves
    /// power, or the system's tray is no place for it (Linux: every picture goes over D-Bus, and GNOME keeps each one it was sent).
    #[default]
    Still,
    /// A change moves, and the petals of a working Mini turn for a while; after that they rest (Windows asks for no long-running
    /// animation in the notification area).
    Brief,
    /// The same, and while work goes on they turn on by one petal again and again (macOS).
    Alive,
}

impl Moves {
    /// How long the petals turn without a stop when work starts, in seconds.
    fn spin(self) -> f32 {
        if self == Moves::Alive { SPIN } else { SPIN_BRIEF }
    }

    /// What this system's tray is good for. `MINI_TRAY_MOTION=still|brief|alive` overrides it, to try one on another system.
    pub fn of_system(os: mini_host::os::Os, asked: Option<&str>) -> Moves {
        match asked {
            Some("still") => Moves::Still,
            Some("brief") => Moves::Brief,
            Some("alive") => Moves::Alive,
            _ if os.is_mac() => Moves::Alive,
            _ if os.is_windows() => Moves::Brief,
            _ => Moves::Still,
        }
    }
}

/// Mini at one moment, in the units of the mark (`assets/brand/mini-tray-template.svg`: a 64 x 64 canvas, y down).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Pose {
    /// How far the petals have turned behind the face, in degrees. The face stays as it is.
    pub turn: f32,
    /// How strong the petals are against the face, in the one-colour icon (macOS): a working Mini's step back, so the face stands out and
    /// the turning is seen to be behind it. The coloured icons have the logo's own lighter petals.
    pub petals: f32,
    /// Width and height against rest: jelly keeps its volume, so one grows as the other shrinks.
    pub squash: (f32, f32),
    /// How far it is off the ground.
    pub lift: f32,
    /// 0: eyes open; 1: closed.
    pub lids: f32,
    /// How strong the mark is (a paused Mini is pale).
    pub strength: f32,
    /// The size of the corner's dot against rest.
    pub mark: f32,
}

/// How strong a working Mini's petals are in the one-colour icon.
pub const WORKING_PETALS: f32 = 0.7;
/// How strong the mark of a paused Mini is.
pub const PAUSED_STRENGTH: f32 = 0.5;

impl Pose {
    /// The still picture of `look`. A working Mini is the mark, in one colour with paler petals: the rest is said by their turning.
    pub fn rest(look: TrayLook) -> Pose {
        let on = |b: bool| if b { 1.0 } else { 0.0 };
        Pose {
            turn: 0.0,
            petals: if look.face == TrayFace::Working { WORKING_PETALS } else { 1.0 },
            squash: (1.0, 1.0),
            lift: 0.0,
            lids: on(look.face == TrayFace::Paused),
            strength: if look.face == TrayFace::Paused { PAUSED_STRENGTH } else { 1.0 },
            mark: on(look.mark != TrayMark::None),
        }
    }
}

/// From one look to the next.
const BLEND: f32 = 0.42;
/// Something started to wait for the person: a hop, two when it is urgent.
const HOP: f32 = 0.62;
/// Work ended: a nod and one blink.
const DONE: f32 = 0.9;
/// The icon was pressed: it gives under the finger as the window comes out of it.
const PRESS: f32 = 0.36;
/// While work goes on the petals turn at this pace, in degrees a second: once round in eight seconds. They gather way and lose it in
/// `SOFT`. On a Mac for seven rounds, about a minute; where movement is to be brief, for two. Whole rounds end on the mark as it was drawn.
const PACE: f32 = 45.0;
const SOFT: f32 = 1.0;
const SPIN: f32 = 57.0;
const SPIN_BRIEF: f32 = 17.0;
/// After that minute they turn on by one petal in this time, once in every `REST + STEP`. Each stop is the mark as it always is.
const STEP: f32 = 1.4;
const REST: f32 = 2.6;
/// Six petals: every 60 degrees they look the same.
const PETAL: f32 = 60.0;
/// Pictures: close together for a short movement, further apart for turning petals. The icon is 18 points, so they move by less than
/// half a point from one picture to the next.
const QUICK: Duration = Duration::from_millis(33);
const CALM: Duration = Duration::from_millis(50);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Act {
    Hop { times: u8 },
    Done,
    Press,
}

impl Act {
    fn lasts(self) -> f32 {
        match self {
            Act::Hop { times } => HOP * f32::from(times),
            Act::Done => DONE,
            Act::Press => PRESS,
        }
    }
}

/// The icon's motion.
#[derive(Debug)]
pub struct TrayMotion {
    look: TrayLook,
    /// What it moved away from, and when.
    from: Pose,
    since: Instant,
    act: Option<(Act, Instant)>,
    /// When the work it shows began.
    work: Option<Instant>,
}

impl TrayMotion {
    /// At rest with this look.
    pub fn at(look: TrayLook, now: Instant) -> TrayMotion {
        // Long ago, so nothing is under way; `None` only on a computer that started a moment ago.
        let since = now.checked_sub(Duration::from_secs(3600)).unwrap_or(now);
        TrayMotion { look, from: Pose::rest(look), since, act: None, work: (look.face == TrayFace::Working).then_some(since) }
    }

    pub fn look(&self) -> TrayLook {
        self.look
    }

    /// Mini has something else to say from `now` on. It moves there from wherever it is.
    pub fn say(&mut self, look: TrayLook, moves: Moves, now: Instant) {
        if look == self.look {
            return;
        }
        self.from = self.pose(moves, now);
        let was = std::mem::replace(&mut self.look, look);
        self.since = now;
        let louder = |m: TrayMark| match m {
            TrayMark::None => 0,
            TrayMark::Waiting => 1,
            TrayMark::Urgent => 2,
        };
        self.act = if louder(look.mark) > louder(was.mark) {
            Some((Act::Hop { times: louder(look.mark) }, now))
        } else if was.face == TrayFace::Working && look.face == TrayFace::Idle {
            Some((Act::Done, now))
        } else {
            None
        };
        self.work = match (look.face, was.face) {
            (TrayFace::Working, TrayFace::Working) => self.work,
            (TrayFace::Working, _) => Some(now),
            _ => None,
        };
    }

    /// The person pressed the icon.
    pub fn press(&mut self, now: Instant) {
        if self.act.is_none_or(|(a, at)| secs(at, now) >= a.lasts()) {
            self.act = Some((Act::Press, now));
        }
    }

    /// What to draw at `now`; `None`: the still picture of [`Self::look`].
    pub fn frame(&self, moves: Moves, now: Instant) -> Option<Pose> {
        let p = self.pose(moves, now);
        (p != Pose::rest(self.look)).then_some(p)
    }

    /// When the picture changes next; `None`: not before something happens, so nothing has to wake up for it.
    pub fn next(&self, moves: Moves, now: Instant) -> Option<Instant> {
        if moves == Moves::Still {
            return None;
        }
        let quick = secs(self.since, now) < BLEND || self.act.is_some_and(|(a, at)| secs(at, now) < a.lasts());
        if quick {
            return Some(now + QUICK);
        }
        let (worked, spin) = (secs(self.work?, now), moves.spin());
        if worked < spin {
            return Some(now + CALM);
        }
        if moves == Moves::Brief {
            return None;
        }
        let into = (worked - spin) % (REST + STEP);
        Some(now + if into >= REST { CALM } else { Duration::from_secs_f32(REST - into) + Duration::from_millis(1) })
    }

    fn pose(&self, moves: Moves, now: Instant) -> Pose {
        let mut p = Pose::rest(self.look);
        if moves == Moves::Still {
            return p;
        }
        if let Some(at) = self.work {
            let (worked, spin) = (secs(at, now), moves.spin());
            if worked < spin {
                p.turn = PACE * (spin - SOFT) * soft_ends(worked / spin, SOFT / spin);
            } else if moves == Moves::Alive {
                let into = (worked - spin) % (REST + STEP) - REST;
                p.turn = PETAL * ease_in_out(into / STEP);
            }
        }
        let t = secs(self.since, now) / BLEND;
        if t < 1.0 {
            let (e, f) = (ease_out(t), &self.from);
            let mix = |a: f32, b: f32| a + (b - a) * e;
            // They look the same every 60 degrees, so the way home is the short way on.
            let left = f.turn.rem_euclid(PETAL);
            if left > 0.0 {
                p.turn += left + (PETAL - left) * e;
            }
            p.petals = mix(f.petals, p.petals);
            p.squash = (mix(f.squash.0, p.squash.0), mix(f.squash.1, p.squash.1));
            p.lift = mix(f.lift, p.lift);
            p.lids = mix(f.lids, p.lids);
            p.strength = mix(f.strength, p.strength);
            p.mark = mix(f.mark, p.mark);
        }
        if let Some((act, at)) = self.act {
            let s = secs(at, now);
            if s < act.lasts() {
                self.play(act, s, &mut p);
            }
        }
        p
    }

    fn play(&self, act: Act, s: f32, p: &mut Pose) {
        match act {
            Act::Hop { .. } => {
                let t = s % HOP / HOP;
                p.squash = scale(p.squash, along(t, &[(0.0, (1.0, 1.0)), (0.16, (1.1, 0.84)), (0.36, (0.84, 0.94)), (0.56, (0.86, 0.9)), (0.7, (1.1, 0.82)), (0.86, (0.97, 1.02)), (1.0, (1.0, 1.0))]));
                p.lift += along1(t, &[(0.0, 0.0), (0.16, 0.0), (0.42, 6.6), (0.66, 0.0), (1.0, 0.0)]);
                // The dot pops out while Mini is in the air, once.
                if s < HOP {
                    p.mark = along1(t, &[(0.0, self.from.mark), (0.22, self.from.mark), (0.5, 1.28), (0.72, 0.92), (0.9, 1.0), (1.0, 1.0)]);
                }
            }
            Act::Done => {
                let t = s / DONE;
                p.squash = scale(p.squash, along(t, &[(0.0, (1.0, 1.0)), (0.18, (1.06, 0.9)), (0.36, (0.95, 1.02)), (0.5, (1.0, 1.0)), (1.0, (1.0, 1.0))]));
                p.lids = p.lids.max(along1(t, &[(0.0, 0.0), (0.6, 0.0), (0.72, 1.0), (0.8, 1.0), (1.0, 0.0)]));
            }
            Act::Press => {
                let t = s / PRESS;
                p.squash = scale(p.squash, along(t, &[(0.0, (1.0, 1.0)), (0.3, (1.06, 0.8)), (0.65, (0.94, 1.02)), (1.0, (1.0, 1.0))]));
            }
        }
    }
}

fn secs(from: Instant, now: Instant) -> f32 {
    now.saturating_duration_since(from).as_secs_f32()
}

fn scale(a: (f32, f32), b: (f32, f32)) -> (f32, f32) {
    (a.0 * b.0, a.1 * b.1)
}

fn ease_out(t: f32) -> f32 {
    1.0 - (1.0 - t.clamp(0.0, 1.0)).powi(3)
}

fn ease_in_out(t: f32) -> f32 {
    let t = t.clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// From 0 to 1 at an even pace, but for the first and the last `soft` of the time, in which it gathers way and loses it.
fn soft_ends(t: f32, soft: f32) -> f32 {
    let t = t.clamp(0.0, 1.0);
    let pace = 1.0 / (1.0 - soft);
    if t < soft {
        pace * t * t / (2.0 * soft)
    } else if t > 1.0 - soft {
        1.0 - pace * (1.0 - t) * (1.0 - t) / (2.0 * soft)
    } else {
        pace * (t - soft / 2.0)
    }
}

/// The value at `t` on a path of `(time, value)` steps, eased between them.
fn along1(t: f32, steps: &[(f32, f32)]) -> f32 {
    let Some(i) = steps.iter().rposition(|(at, _)| *at <= t) else { return steps[0].1 };
    let Some(&(end, b)) = steps.get(i + 1) else { return steps[i].1 };
    let (start, a) = steps[i];
    a + (b - a) * ease_in_out((t - start) / (end - start))
}

fn along(t: f32, steps: &[(f32, (f32, f32))]) -> (f32, f32) {
    let pick = |f: fn(&(f32, f32)) -> f32| along1(t, &steps.iter().map(|(at, v)| (*at, f(v))).collect::<Vec<_>>());
    (pick(|v| v.0), pick(|v| v.1))
}

#[cfg(test)]
mod tests {
    use super::*;
    use mini_host::os::Os;

    const IDLE: TrayLook = TrayLook { face: TrayFace::Idle, mark: TrayMark::None };
    const WORKING: TrayLook = TrayLook { face: TrayFace::Working, mark: TrayMark::None };
    const PAUSED: TrayLook = TrayLook { face: TrayFace::Paused, mark: TrayMark::None };
    const WAITING: TrayLook = TrayLook { face: TrayFace::Idle, mark: TrayMark::Waiting };
    const URGENT: TrayLook = TrayLook { face: TrayFace::Idle, mark: TrayMark::Urgent };

    fn after(t0: Instant, s: f32) -> Instant {
        t0 + Duration::from_secs_f32(s)
    }

    /// Run the clock the way the event loop does: only when asked to. How many pictures that is, and when the last one came.
    fn run(m: &TrayMotion, moves: Moves, from: Instant, for_s: f32) -> (usize, f32) {
        let (mut now, mut n, mut last) = (from, 0, 0.0);
        while let Some(next) = m.next(moves, now) {
            assert!(next > now, "time goes on");
            now = next;
            if secs(from, now) > for_s {
                break;
            }
            n += 1;
            last = secs(from, now);
        }
        (n, last)
    }

    #[test]
    fn each_system_moves_as_much_as_its_tray_is_good_for() {
        assert_eq!(Moves::of_system(Os::Mac, None), Moves::Alive);
        assert_eq!(Moves::of_system(Os::Windows, None), Moves::Brief);
        assert_eq!(Moves::of_system(Os::Linux, None), Moves::Still);
        assert_eq!(Moves::of_system(Os::Linux, Some("alive")), Moves::Alive, "to try it");
        assert_eq!(Moves::of_system(Os::Mac, Some("nonsense")), Moves::Alive);
    }

    #[test]
    fn at_rest_nothing_moves_and_nothing_wakes_up() {
        let t0 = Instant::now();
        for look in [IDLE, PAUSED, WAITING, URGENT] {
            let m = TrayMotion::at(look, t0);
            assert_eq!((m.frame(Moves::Alive, t0), m.next(Moves::Alive, t0)), (None, None), "{look:?}");
        }
    }

    #[test]
    fn every_change_comes_to_rest_on_the_still_picture_of_its_look() {
        let t0 = Instant::now();
        for from in [IDLE, WORKING, PAUSED, WAITING, URGENT] {
            for to in [IDLE, PAUSED, WAITING, URGENT] {
                if from == to {
                    continue;
                }
                let mut m = TrayMotion::at(from, t0);
                m.say(to, Moves::Alive, t0);
                // One urgent request less, with another still waiting, is only a smaller dot.
                assert!(m.frame(Moves::Alive, after(t0, 0.1)).is_some() || (from, to) == (URGENT, WAITING), "{from:?} to {to:?} moves");
                let (n, last) = run(&m, Moves::Alive, t0, 60.0);
                assert!(n > 5 && last < 1.4, "{from:?} to {to:?}: {n} pictures, over after {last} s");
                assert_eq!(m.frame(Moves::Alive, after(t0, last + 0.05)), None, "{from:?} to {to:?} ends on the still picture");
            }
        }
    }

    #[test]
    fn a_change_starts_from_where_the_icon_is_so_nothing_jumps() {
        let t0 = Instant::now();
        let mut m = TrayMotion::at(IDLE, t0);
        m.say(WORKING, Moves::Alive, t0);
        for (at, look) in [(0.2, IDLE), (0.3, WORKING), (4.0, PAUSED), (4.1, WORKING), (7.7, WAITING), (7.9, IDLE)] {
            let now = after(t0, at);
            let before = m.pose(Moves::Alive, now);
            m.say(look, Moves::Alive, now);
            let p = m.pose(Moves::Alive, now);
            for (a, b, what) in [(before.lids, p.lids, "lids"), (before.strength, p.strength, "strength"), (before.lift, p.lift, "lift"), (before.mark, p.mark, "mark"), (before.petals, p.petals, "petals"), (before.turn.rem_euclid(60.0), p.turn.rem_euclid(60.0), "turn")] {
                assert!((a - b).abs() < 0.01 || (what == "turn" && (a - b).abs() > 59.9), "{what} at {at}: {a} then {b}");
            }
        }
    }

    #[test]
    fn petals_turn_while_mini_works_and_nothing_else_of_it_changes() {
        let t0 = Instant::now();
        let mut m = TrayMotion::at(IDLE, t0);
        m.say(WORKING, Moves::Alive, t0);
        let at = |moves, s| m.pose(moves, after(t0, s));
        let still = Pose { petals: WORKING_PETALS, ..Pose::rest(IDLE) };
        assert!(at(Moves::Alive, 0.1).petals > WORKING_PETALS + 0.05, "they step back softly");
        for s in [0.5, 4.0, 30.0, 58.5, 60.2, 900.0] {
            assert_eq!(Pose { turn: 0.0, ..at(Moves::Alive, s) }, still, "at {s} it is the mark, turned");
        }
        // An even pace, begun softly.
        assert!(at(Moves::Alive, 0.2).turn < 2.0);
        for s in 2..55 {
            let step = at(Moves::Alive, s as f32 + 1.0).turn - at(Moves::Alive, s as f32).turn;
            assert!((44.0..46.0).contains(&step), "{step} degrees in the second after {s}");
        }
        // It stops on the mark, and goes on petal by petal.
        let off = |t: f32| t.rem_euclid(PETAL).min(PETAL - t.rem_euclid(PETAL));
        assert!(off(at(Moves::Alive, SPIN - 0.01).turn) < 0.1);
        for s in [SPIN + 0.1, SPIN + REST, SPIN + REST + STEP - 0.01, SPIN + REST + STEP + 0.1] {
            assert!(off(at(Moves::Alive, s).turn) < 0.1, "at {s}: {}", at(Moves::Alive, s).turn);
        }
        assert!((25.0..35.0).contains(&at(Moves::Alive, SPIN + REST + STEP / 2.0).turn));
        // Where movement is brief it comes to rest on the mark, and where nothing may move it is the mark.
        assert!(off(at(Moves::Brief, SPIN_BRIEF - 0.01).turn) < 0.1 && at(Moves::Brief, 6.0).turn > 200.0);
        assert_eq!(m.frame(Moves::Brief, after(t0, 60.0)), None);
        assert_eq!((m.frame(Moves::Still, after(t0, 3.0)), m.next(Moves::Still, t0)), (None, None));
    }

    #[test]
    fn an_hour_of_work_costs_a_few_pictures_a_second_with_mini_asleep_between() {
        let t0 = Instant::now();
        let mut m = TrayMotion::at(IDLE, t0);
        m.say(WORKING, Moves::Alive, t0);
        let (alive, _) = run(&m, Moves::Alive, t0, 3600.0);
        assert!(alive < 3600 * 8, "{alive} pictures in an hour is under eight a second");
        let (brief, last) = run(&m, Moves::Brief, t0, 3600.0);
        assert!(brief < 370 && last < SPIN_BRIEF + 0.2, "{brief} pictures, the last after {last} s");
    }

    #[test]
    fn a_request_hops_and_an_urgent_one_hops_twice_but_a_quieter_one_does_not() {
        let t0 = Instant::now();
        let top = |from: TrayLook, to: TrayLook, at: f32| {
            let mut m = TrayMotion::at(from, t0);
            m.say(to, Moves::Alive, t0);
            m.pose(Moves::Alive, after(t0, at)).lift
        };
        assert!(top(IDLE, WAITING, HOP * 0.42) > 6.0);
        assert_eq!(top(IDLE, WAITING, HOP * 1.42), 0.0);
        assert!(top(IDLE, URGENT, HOP * 1.42) > 6.0);
        assert!(top(WAITING, URGENT, HOP * 0.42) > 6.0);
        assert_eq!(top(URGENT, WAITING, HOP * 0.42), 0.0, "one was answered");
        assert_eq!(top(WAITING, IDLE, HOP * 0.42), 0.0);
    }

    #[test]
    fn finished_work_blinks_once() {
        let t0 = Instant::now();
        let mut m = TrayMotion::at(WORKING, t0);
        m.say(IDLE, Moves::Brief, t0);
        let p = m.pose(Moves::Brief, after(t0, DONE * 0.76));
        assert_eq!(p.lids, 1.0);
    }

    #[test]
    fn a_press_gives_and_never_cuts_a_hop_short() {
        let t0 = Instant::now();
        let mut m = TrayMotion::at(IDLE, t0);
        m.press(t0);
        assert!(m.pose(Moves::Brief, after(t0, 0.1)).squash.1 < 0.9);
        assert_eq!(m.frame(Moves::Brief, after(t0, PRESS + 0.01)), None);
        assert_eq!(m.frame(Moves::Still, after(t0, 0.1)), None);
        let mut m = TrayMotion::at(IDLE, t0);
        m.say(WAITING, Moves::Brief, t0);
        m.press(after(t0, 0.1));
        assert!(m.pose(Moves::Brief, after(t0, HOP * 0.42)).lift > 6.0);
    }

    #[test]
    fn it_stays_inside_the_icon() {
        let t0 = Instant::now();
        for (from, to) in [(IDLE, URGENT), (WORKING, WAITING), (PAUSED, WAITING), (WORKING, IDLE)] {
            let mut m = TrayMotion::at(from, t0);
            m.say(to, Moves::Alive, t0);
            m.press(after(t0, 0.02));
            for i in 0..140 {
                let p = m.pose(Moves::Alive, after(t0, i as f32 * 0.01));
                // It stands on its lowest point (y 62) and is 60 high and 58 wide at rest.
                let top = 62.0 - 60.0 * p.squash.1 - p.lift;
                assert!(top >= -1.0, "{from:?} to {to:?} at {i}: top {top}");
                assert!(58.0 * p.squash.0 <= 64.5, "{from:?} to {to:?} at {i}: width {}", 58.0 * p.squash.0);
            }
        }
    }
}
