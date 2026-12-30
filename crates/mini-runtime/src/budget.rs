//! Measuring what a worker call costs (docs/design/app-kinds.md § 7.6; change request AK19).
//!
//! `Timed` wraps the future that runs the worker's JavaScript and adds up the processor time of its polls. Awaiting the host (a
//! capability, an action, a timer) happens between polls, so it is not counted: the sum is the CPU the call used, which is
//! what the widget runtime budgets. One pool thread runs many calls, but the polls of one future cannot overlap, so what the
//! thread's CPU clock moved during them is this call's alone. The clock on the wall would also count the time the thread
//! waited for a processor: on a busy computer every widget would then be over its budget. The first call of a worker version also
//! compiles it, inside a poll: `execute` takes that part off again, since no refresh of a widget could do anything about it.
//!
//! A poll is also the only time the thread runs JavaScript, so `Timed` keeps the thread's "in JS" count while it polls:
//! the dispatcher sends new calls to threads that are not stuck in a long-running script.

use mini_contract::RunStats;
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll};
use std::time::Duration;

/// How long this thread has run on a processor so far. Only the difference of two readings on one thread means anything.
#[cfg(unix)]
pub(crate) fn thread_cpu() -> Duration {
    let mut t = libc::timespec {
        tv_sec: 0,
        tv_nsec: 0,
    };
    // SAFETY: the call writes one timespec, and `t` is one that lives through it.
    let ok = unsafe { libc::clock_gettime(libc::CLOCK_THREAD_CPUTIME_ID, &mut t) } == 0;
    if ok {
        Duration::new(t.tv_sec as u64, t.tv_nsec as u32)
    } else {
        Duration::ZERO
    }
}

/// Windows counts a thread's processor time in steps of about 16 ms, too coarse for a budget of 50, so there it is the clock
/// on the wall.
#[cfg(not(unix))]
pub(crate) fn thread_cpu() -> Duration {
    static START: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();
    START.get_or_init(std::time::Instant::now).elapsed()
}

pub(crate) struct Timed<F> {
    inner: Pin<Box<F>>,
    stats: Arc<Mutex<RunStats>>,
    in_js: Arc<AtomicUsize>,
    local_micros: u64,
}

impl<F> Timed<F> {
    pub(crate) fn new(inner: F, stats: Arc<Mutex<RunStats>>, in_js: Arc<AtomicUsize>) -> Self {
        Timed {
            inner: Box::pin(inner),
            stats,
            in_js,
            local_micros: 0,
        }
    }

    fn flush_stats(&mut self) {
        if self.local_micros > 0 {
            let mut s = self.stats.lock().unwrap_or_else(|e| e.into_inner());
            s.cpu_micros = s.cpu_micros.saturating_add(self.local_micros);
            self.local_micros = 0;
        }
    }
}

impl<F> Drop for Timed<F> {
    fn drop(&mut self) {
        self.flush_stats();
    }
}

/// Holds one "in JS" count for the length of a poll, also when the poll panics.
struct InJs<'a>(&'a AtomicUsize);

impl<'a> InJs<'a> {
    #[inline]
    fn enter(n: &'a AtomicUsize) -> Self {
        n.fetch_add(1, Ordering::AcqRel);
        InJs(n)
    }
}

impl Drop for InJs<'_> {
    #[inline]
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
    }
}

impl<F: Future> Future for Timed<F> {
    type Output = F::Output;
    fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<F::Output> {
        let this = self.get_mut();
        let t = thread_cpu();
        let r = {
            let _in_js = InJs::enter(&this.in_js);
            this.inner.as_mut().poll(cx)
        };
        let micros = thread_cpu().saturating_sub(t).as_micros() as u64;
        this.local_micros = this.local_micros.saturating_add(micros);
        if r.is_ready() {
            this.flush_stats();
        }
        r
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn counts_polling_not_waiting() {
        let stats = Arc::new(Mutex::new(RunStats::default()));
        let work = async {
            // 30 ms of waiting (not counted), then 20 ms of spinning (counted)
            tokio::time::sleep(Duration::from_millis(30)).await;
            let t = thread_cpu();
            while thread_cpu().saturating_sub(t) < Duration::from_millis(20) {
                std::hint::spin_loop();
            }
        };
        let in_js = Arc::new(AtomicUsize::new(0));
        Timed::new(work, stats.clone(), in_js.clone()).await;
        let us = stats.lock().unwrap().cpu_micros;
        assert!(
            (18_000..28_000).contains(&us),
            "counted {us} us: the wait must not be in it"
        );
        assert_eq!(in_js.load(Ordering::SeqCst), 0);
    }

    /// A thread that stands still inside a poll is what a busy computer looks like from here: other programs have the processors.
    #[cfg(unix)]
    #[tokio::test]
    async fn waiting_for_a_processor_is_not_the_calls_doing() {
        let stats = Arc::new(Mutex::new(RunStats::default()));
        let work = async { std::thread::sleep(Duration::from_millis(60)) };
        Timed::new(work, stats.clone(), Arc::new(AtomicUsize::new(0))).await;
        let us = stats.lock().unwrap().cpu_micros;
        assert!(us < 20_000, "counted {us} us of 60 ms in which nothing ran");
    }

    #[tokio::test]
    async fn in_js_while_polling_and_after_a_panicking_poll() {
        let stats = Arc::new(Mutex::new(RunStats::default()));
        let in_js = Arc::new(AtomicUsize::new(0));
        let seen = in_js.clone();
        let work = async move { seen.load(Ordering::SeqCst) };
        assert_eq!(
            Timed::new(work, stats.clone(), in_js.clone()).await,
            1,
            "counted while the future runs"
        );
        assert_eq!(in_js.load(Ordering::SeqCst), 0);
        let boom = Timed::new(async { panic!("boom") }, stats, in_js.clone());
        assert!(tokio::spawn(boom).await.is_err());
        assert_eq!(
            in_js.load(Ordering::SeqCst),
            0,
            "a panicking poll must not leave the thread marked busy"
        );
    }
}
