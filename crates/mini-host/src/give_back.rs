//! Memory that Mini has freed, given back to the system.
//!
//! glibc keeps what a thread frees for the next time that thread asks, so a Mini that does some background work on many threads
//! every few minutes ends up holding far more than it uses: after days of watched pages, 100 of its 230 MB were free.
//! The scheduler's minute loop calls this after its runs. macOS and Windows give freed memory back by themselves.

use std::sync::Mutex;
use std::time::{Duration, Instant};

/// How long after one time the next may come: walking the free lists took about 50 ms with 230 MB.
const APART: Duration = Duration::from_secs(10 * 60);

/// Kept by the loop that does the work.
#[derive(Default)]
pub(crate) struct GiveBack {
    used: bool,
    last: Option<Instant>,
}

impl GiveBack {
    /// A minute went by; `ran` when it started something. True when it is time: something ran since the last time, and that is a while ago.
    fn due(&mut self, ran: bool, now: Instant) -> bool {
        // What starts in this minute is still busy. What ran before it is done.
        let due = self.used && self.last.is_none_or(|t| now.saturating_duration_since(t) >= APART);
        self.used = ran || (self.used && !due);
        if due {
            self.last = Some(now);
        }
        due
    }
}

/// Called once a minute by the scheduler. Costs nothing while nothing runs.
pub(crate) fn after_a_minute(kept: &Mutex<GiveBack>, ran: bool) {
    if kept.lock().unwrap_or_else(|p| p.into_inner()).due(ran, Instant::now()) {
        tokio::task::spawn_blocking(now);
    }
}

fn now() {
    // SAFETY: takes a number and touches only the allocator's own lists, which it locks one arena at a time.
    #[cfg(all(target_os = "linux", target_env = "gnu"))]
    unsafe {
        libc::malloc_trim(0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_after_work_and_not_too_often() {
        let (mut g, t) = (GiveBack::default(), Instant::now());
        let at = |m: u64| t + Duration::from_secs(m * 60);
        assert!(!g.due(false, at(0)), "nothing ran");
        assert!(!g.due(true, at(1)), "it only started");
        assert!(g.due(false, at(2)), "the minute after it");
        assert!(!g.due(true, at(3)));
        assert!(!g.due(true, at(11)), "too soon after the last time");
        assert!(g.due(true, at(12)));
        assert!(g.due(false, at(22)), "for what started at 12");
        assert!(!g.due(false, at(60)), "nothing ran since");
    }

    #[cfg(all(target_os = "linux", target_env = "gnu"))]
    #[test]
    fn freed_memory_goes_back_to_the_system() {
        let held = || {
            let s = std::fs::read_to_string("/proc/self/smaps_rollup").unwrap();
            s.lines().find_map(|l| l.strip_prefix("Anonymous:")).unwrap().trim().trim_end_matches(" kB").parse::<i64>().unwrap() / 1024
        };
        // Another thread frees 96 MB but keeps the last block, so that nothing goes back by itself.
        let last = std::thread::spawn(|| {
            let mut blocks: Vec<Vec<u8>> = (0..96 * 1024).map(|_| vec![1u8; 1000]).collect();
            blocks.pop().unwrap()
        })
        .join()
        .unwrap();
        let before = held();
        now();
        let after = held();
        assert!(before - after > 48, "{before} MB before, {after} MB after");
        drop(last);
    }
}
