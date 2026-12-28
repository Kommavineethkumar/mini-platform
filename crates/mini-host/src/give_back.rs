//! Memory that Mini has freed, given back to the system.
//!
//! glibc keeps what a thread frees for the next time that thread asks, so a Mini that does some background work on many threads
//! every few minutes ends up holding far more than it uses: after days of watched pages, 100 of its 230 MB were free.
//! Starting is such work too: opening the profile, signing in and unpacking apps left 180 MB held with 92 MB of it in use. So are a
//! person's own bursts, which show as memory that grew.
//! The scheduler's minute loop calls this after its runs, and once after the start, since a Mini with nothing scheduled has no such loop.
//! Only for glibc: other systems were not measured.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// How long after one time the next may come: walking the free lists took about 50 ms with 230 MB.
const APART: Duration = Duration::from_secs(10 * 60);
/// So much more held than after the last time is worth a look whatever it came from.
const GREW: u64 = 32 * 1024 * 1024;

/// Opening the window and the apps left open takes about this long; what is freed before then is asked for again.
const STARTING: Duration = Duration::from_secs(75);

/// Kept by the loop that does the work.
pub(crate) struct GiveBack {
    used: bool,
    not_before: Instant,
    /// The least this process has held since the last time, in bytes.
    least: Option<u64>,
}

impl GiveBack {
    /// For a Mini that starts at `now`.
    fn starting(now: Instant) -> Self {
        Self { used: false, not_before: now + STARTING, least: None }
    }

    /// A minute went by; `ran` when it started something, `held` what the process holds of its own. True when it is time: something ran
    /// or memory grew since the last time, and that is a while ago.
    fn due(&mut self, ran: bool, held: Option<u64>, now: Instant) -> bool {
        let grew = matches!((held, self.least), (Some(h), Some(least)) if h >= least + GREW);
        // What starts in this minute is still busy. What ran before it is done.
        let due = (self.used || grew) && now >= self.not_before;
        self.used = ran || (self.used && !due);
        if due {
            self.not_before = now + APART;
            self.least = None; // measured anew in a minute, once the memory is back
        } else if let Some(h) = held {
            self.least = Some(self.least.map_or(h, |l| l.min(h)));
        }
        due
    }
}

/// For the scheduler as Mini starts. Starting is work, so memory goes back once it is over, whether or not anything is ever scheduled.
pub(crate) fn from_the_start() -> Arc<Mutex<GiveBack>> {
    let kept = Arc::new(Mutex::new(GiveBack::starting(Instant::now())));
    let later = Arc::downgrade(&kept);
    tokio::spawn(async move {
        tokio::time::sleep(STARTING).await;
        if let Some(kept) = later.upgrade() {
            kept.lock().unwrap_or_else(|p| p.into_inner()).used = true;
            after_a_minute(&kept, false);
        }
    });
    kept
}

/// Called once a minute by the scheduler. Costs nothing while nothing runs.
pub(crate) fn after_a_minute(kept: &Mutex<GiveBack>, ran: bool) {
    if kept.lock().unwrap_or_else(|p| p.into_inner()).due(ran, held(), Instant::now()) {
        tokio::task::spawn_blocking(now);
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
    fn only_after_work_and_not_too_often() {
        let t = Instant::now();
        let mut g = GiveBack::starting(t);
        let at = |m: u64| t + Duration::from_secs(m * 60);
        assert!(!g.due(false, None, at(20)), "nothing ran");
        assert!(!g.due(true, None, at(21)), "it only started");
        assert!(g.due(false, None, at(22)), "the minute after it");
        assert!(!g.due(true, None, at(23)));
        assert!(!g.due(true, None, at(31)), "too soon after the last time");
        assert!(g.due(true, None, at(32)));
        assert!(g.due(false, None, at(42)), "for what started at 32");
        assert!(!g.due(false, None, at(80)), "nothing ran since");
    }

    #[test]
    fn also_when_much_more_is_held_than_before() {
        let t = Instant::now();
        let mut g = GiveBack::starting(t);
        let at = |m: u64| t + Duration::from_secs(m * 60);
        assert!(!g.due(false, Some(20 * MB), t));
        assert!(!g.due(true, Some(180 * MB), at(1)), "it is still starting");
        assert!(g.due(false, Some(180 * MB), at(2)));
        assert!(!g.due(false, Some(92 * MB), at(3)), "what is left is what it uses");
        assert!(!g.due(false, Some(120 * MB), at(20)), "a little more is not worth it");
        assert!(g.due(false, Some(124 * MB), at(21)));
        assert!(!g.due(false, Some(124 * MB), at(22)), "it was all in use");
        assert!(!g.due(false, Some(130 * MB), at(60)), "so it is not looked at again");
        assert!(!g.due(false, Some(100 * MB), at(61)));
        assert!(g.due(false, Some(132 * MB), at(62)), "the least it held counts");
    }

    #[tokio::test(start_paused = true)]
    async fn once_after_the_start_with_nothing_scheduled() {
        let kept = from_the_start();
        let before = kept.lock().unwrap().not_before;
        kept.lock().unwrap().not_before = Instant::now(); // the clock here is tokio's, that one the computer's
        tokio::time::sleep(STARTING + Duration::from_secs(1)).await;
        let g = kept.lock().unwrap();
        assert!(!g.used && g.not_before > before);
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
        assert!(before - after > 48, "{before} MB before, {after} MB after");
        drop(last);
    }
}
