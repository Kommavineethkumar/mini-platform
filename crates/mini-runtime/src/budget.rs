//! Measuring what a worker call costs (docs/design/app-kinds.md § 7.6; change request AK19).
//!
//! `Timed` wraps the future that runs the worker's JavaScript and adds up how long its polls take. Awaiting the host (a
//! capability, an action, a timer) happens between polls, so it is not counted: the sum is the CPU the call used, which is
//! what the widget runtime budgets. One pool thread runs many calls, so the thread's own CPU clock would blame a call for its
//! neighbours; the polls of one future cannot overlap, so their sum is exact for it. The first call of a worker version also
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
use std::time::Instant;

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
        let t = Instant::now();
        let r = {
            let _in_js = InJs::enter(&this.in_js);
            this.inner.as_mut().poll(cx)
        };
        let micros = t.elapsed().as_micros() as u64;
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
            tokio::time::sleep(std::time::Duration::from_millis(30)).await;
            let t = Instant::now();
            while t.elapsed() < std::time::Duration::from_millis(20) {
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
