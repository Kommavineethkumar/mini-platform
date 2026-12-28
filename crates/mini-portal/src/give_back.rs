//! Memory that the portal has freed, given back to the system.
//!
//! glibc keeps what a thread frees for the next time that thread asks. A team that comes online all at once is such a burst, spread
//! over many threads: with 50 people on a Board of 1,500 tasks the portal held 211 MB, 128 MB once it gave back what was free.
//! The desktop host does the same for its own process (`mini-host`, `give_back.rs`).
//! Only for glibc: other systems were not measured.

use std::time::{Duration, Instant};

/// How long after one time the next may come: it walks every free list.
const APART: Duration = Duration::from_secs(10 * 60);
/// So much more held than it needed at its least is worth a look.
const GREW: u64 = 32 * 1024 * 1024;

/// Kept by the sweep, which asks every half minute.
pub(crate) struct GiveBack {
    not_before: Instant,
    /// The least this process has held since the last time, in bytes. Nothing at the start, so what starting left is looked at too.
    least: Option<u64>,
}

impl GiveBack {
    pub(crate) fn new(now: Instant) -> Self {
        Self { not_before: now, least: Some(0) }
    }

    /// True when this process holds much more than it did (`held`, in bytes) and the last time is a while ago.
    fn due(&mut self, held: u64, now: Instant) -> bool {
        let due = now >= self.not_before && self.least.is_some_and(|least| held >= least + GREW);
        if due {
            self.not_before = now + APART;
            self.least = None; // measured anew next time, once the memory is back
        } else {
            self.least = Some(self.least.map_or(held, |l| l.min(held)));
        }
        due
    }

    /// Costs one small read while nothing grows.
    pub(crate) fn tick(&mut self) {
        if held().is_some_and(|held| self.due(held, Instant::now())) {
            tokio::task::spawn_blocking(now);
        }
    }
}

/// What this process holds that is not a file's, in bytes.
fn held() -> Option<u64> {
    #[cfg(all(target_os = "linux", target_env = "gnu"))]
    {
        let s = std::fs::read_to_string("/proc/self/statm").ok()?;
        let mut pages = s.split(' ').skip(1).map_while(|n| n.trim().parse::<u64>().ok());
        let (resident, files) = (pages.next()?, pages.next()?);
        // SAFETY: asks for a constant.
        let page = u64::try_from(unsafe { libc::sysconf(libc::_SC_PAGESIZE) }).ok()?;
        Some(resident.saturating_sub(files) * page)
    }
    #[cfg(not(all(target_os = "linux", target_env = "gnu")))]
    None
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

    const MB: u64 = 1024 * 1024;

    #[test]
    fn when_much_more_is_held_than_before_and_not_too_often() {
        let t = Instant::now();
        let at = |m: u64| t + Duration::from_secs(m * 60);
        let mut g = GiveBack::new(t);
        assert!(!g.due(20 * MB, at(1)), "a small portal is left alone");
        let mut g = GiveBack::new(t);
        assert!(g.due(210 * MB, at(1)), "a team came online as it started");
        assert!(!g.due(128 * MB, at(2)), "what is left is what it uses");
        assert!(!g.due(200 * MB, at(3)), "too soon after the last time");
        assert!(g.due(200 * MB, at(11)));
        assert!(!g.due(190 * MB, at(12)), "it was in use this time");
        assert!(!g.due(200 * MB, at(60)), "so it is not looked at again");
        assert!(!g.due(120 * MB, at(61)));
        assert!(g.due(152 * MB, at(62)), "the least it held counts");
    }

    #[cfg(all(target_os = "linux", target_env = "gnu"))]
    #[test]
    fn freed_memory_goes_back_to_the_system() {
        let held = || held().unwrap() / MB;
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
        assert!(before.saturating_sub(after) > 48, "{before} MB before, {after} MB after");
        drop(last);
    }
}
