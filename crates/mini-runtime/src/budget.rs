//! Measuring what a worker call costs (docs/design/app-kinds.md § 7.6; change request AK19).
//!
//! `Timed` wraps the future that runs the worker's JavaScript and adds up how long its polls take. Awaiting the host (a
//! capability, an action, a timer) happens between polls, so it is not counted: the sum is the CPU the call used, which is
//! what the widget runtime budgets. One pool thread runs many calls, so the thread's own CPU clock would blame a call for its
//! neighbours; the polls of one future cannot overlap, so their sum is exact for it.

use mini_contract::RunStats;
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll};
use std::time::Instant;

pub(crate) struct Timed<F> {
    inner: Pin<Box<F>>,
    stats: Arc<Mutex<RunStats>>,
}

impl<F> Timed<F> {
    pub(crate) fn new(inner: F, stats: Arc<Mutex<RunStats>>) -> Self {
        Timed { inner: Box::pin(inner), stats }
    }
}

impl<F: Future> Future for Timed<F> {
    type Output = F::Output;
    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<F::Output> {
        let t = Instant::now();
        let r = self.inner.as_mut().poll(cx);
        let micros = t.elapsed().as_micros() as u64;
        if let Ok(mut s) = self.stats.lock() {
            s.cpu_micros = s.cpu_micros.saturating_add(micros);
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
        Timed::new(work, stats.clone()).await;
        let us = stats.lock().unwrap().cpu_micros;
        assert!((18_000..28_000).contains(&us), "counted {us} us: the wait must not be in it");
    }
}
