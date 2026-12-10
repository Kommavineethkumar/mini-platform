//! Output path of a PTY session: coalescing and flow control.
//!
//! ```text
//!  child -> kernel pty -> [reader thread] -> Pipe (Coalescer) -> [flusher thread] -> scrollback + broadcast -> clients
//!                                              ^ pending cap                            ^ FlowGate (client acks)
//! ```
//!
//! * **Coalescing.** A PTY read returns a few KiB at most, so a large `cat` is thousands of tiny reads. The reader
//!   hands them to a [`Coalescer`]: the first bytes after a quiet period go out at once (typing echo stays
//!   instant), everything that arrives within the next [`FLUSH_WINDOW`] is merged into one message, and a message
//!   never exceeds [`FLUSH_MAX`]. A flood therefore costs about 125 messages a second, not one per read.
//! * **Backpressure.** The reader blocks while [`PENDING_MAX`] bytes wait to be flushed, which blocks the child on
//!   its PTY write. The flusher blocks in the [`FlowGate`] while a client that asked for flow control has more than
//!   [`FLOW_HIGH`] bytes un-acknowledged. A client that never acks (every client before flow control existed) is
//!   never waited for, and a flow-controlled client that stops acking for [`FLOW_STALL`] is dropped from the gate
//!   so a hidden or frozen view cannot freeze the shell forever.
//! * **Positions.** A session's output is one byte stream, and position `p` means "`p` bytes were produced since
//!   spawn". The [`Scrollback`] keeps the tail of the stream and counts everything that came before it, so a client
//!   that names the position it reached can be sent only what followed ([`Scrollback::replay`]).
use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// Size of one PTY read.
pub const READ_BUF: usize = 64 * 1024;
/// Output that arrives within this window of the previous flush is merged into one message.
pub const FLUSH_WINDOW: Duration = Duration::from_millis(8);
/// Largest single message sent to clients.
pub const FLUSH_MAX: usize = 64 * 1024;
/// The reader stops reading (and the child blocks) while this much output waits to be flushed.
pub const PENDING_MAX: usize = 1024 * 1024;
/// Un-acknowledged bytes at which the flusher pauses for a flow-controlled client.
pub const FLOW_HIGH: usize = 2 * 1024 * 1024;
/// ... and resumes once the client has acknowledged enough to be at or below this.
pub const FLOW_LOW: usize = FLOW_HIGH / 2;
/// A flow-controlled client that is over [`FLOW_HIGH`] and has acknowledged nothing for this long stops gating.
pub const FLOW_STALL: Duration = Duration::from_secs(5);

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

// ------------------------------------------------------------------ coalescer

/// What a [`Coalescer`] wants the flusher to do now.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Poll {
    /// Nothing is pending.
    Idle,
    /// Take a message now.
    Flush,
    /// Something is pending but the window is still open: look again at this time (or when more arrives).
    Wait(Instant),
}

/// Merges small reads into messages: leading edge immediately, then at most one message per `window`, never larger
/// than `max` bytes. Pure (the caller passes the clock), so it is tested without threads.
#[derive(Debug)]
pub struct Coalescer {
    pending: Vec<u8>,
    head: usize,
    last_flush: Option<Instant>,
    window: Duration,
    max: usize,
}

impl Coalescer {
    pub fn new(window: Duration, max: usize) -> Self {
        Self { pending: Vec::new(), head: 0, last_flush: None, window, max: max.max(1) }
    }

    pub fn push(&mut self, data: &[u8]) {
        if self.head > 0 && self.head == self.pending.len() {
            self.pending.clear();
            self.head = 0;
        }
        self.pending.extend_from_slice(data);
    }

    pub fn len(&self) -> usize {
        self.pending.len() - self.head
    }

    pub fn is_empty(&self) -> bool {
        self.head == self.pending.len()
    }

    pub fn poll(&self, now: Instant) -> Poll {
        let len = self.len();
        if len == 0 {
            return Poll::Idle;
        }
        if len >= self.max {
            return Poll::Flush;
        }
        match self.last_flush {
            None => Poll::Flush,
            Some(t) => {
                let due = t + self.window;
                if now >= due {
                    Poll::Flush
                } else {
                    Poll::Wait(due)
                }
            }
        }
    }

    /// Take the next message (at most `max` bytes). Call when [`Coalescer::poll`] said `Flush`, or to drain at close.
    pub fn take(&mut self, now: Instant) -> Vec<u8> {
        self.last_flush = Some(now);
        let avail = self.len();
        if avail <= self.max {
            if self.head == 0 {
                return std::mem::take(&mut self.pending);
            }
            let out = self.pending[self.head..].to_vec();
            self.pending.clear();
            self.head = 0;
            return out;
        }
        let end = self.head + self.max;
        let out = self.pending[self.head..end].to_vec();
        self.head = end;
        // Amortize compaction to O(1) per byte instead of O(N^2) split_off copying.
        if self.head >= self.pending.len() / 2 {
            let rem = self.pending.len() - self.head;
            self.pending.copy_within(self.head.., 0);
            self.pending.truncate(rem);
            self.head = 0;
        }
        out
    }
}

// ------------------------------------------------------------------ pipe (reader -> flusher)

struct PipeState {
    co: Coalescer,
    closed: bool,
}

/// The hand-over between the reader thread and the flusher thread.
pub struct Pipe {
    m: Mutex<PipeState>,
    /// The flusher waits here for data or a deadline.
    data: Condvar,
    /// The reader waits here while too much is pending.
    space: Condvar,
    cap: usize,
}

impl Pipe {
    pub fn new(window: Duration, max_msg: usize, pending_cap: usize) -> Self {
        Self {
            m: Mutex::new(PipeState { co: Coalescer::new(window, max_msg), closed: false }),
            data: Condvar::new(),
            space: Condvar::new(),
            cap: pending_cap.max(1),
        }
    }

    /// Reader side. Blocks (backpressure) while the cap is reached, unless the pipe was closed.
    pub fn push(&self, data: &[u8]) {
        let mut g = lock(&self.m);
        while g.co.len() >= self.cap && !g.closed {
            g = self.space.wait(g).unwrap_or_else(|e| e.into_inner());
        }
        g.co.push(data);
        self.data.notify_one();
    }

    /// Reader side: no more data will come.
    pub fn close(&self) {
        lock(&self.m).closed = true;
        self.data.notify_all();
        self.space.notify_all();
    }

    /// Flusher side: the next message, blocking as long as the coalescing window requires. `None` when the pipe is
    /// closed and fully drained.
    pub fn next(&self) -> Option<Vec<u8>> {
        let mut g = lock(&self.m);
        loop {
            let now = Instant::now();
            // After close there is nothing to wait for: drain without delay.
            let poll = if g.closed && !g.co.is_empty() { Poll::Flush } else { g.co.poll(now) };
            match poll {
                Poll::Flush => {
                    let msg = g.co.take(now);
                    self.space.notify_all();
                    return Some(msg);
                }
                Poll::Idle => {
                    if g.closed {
                        return None;
                    }
                    g = self.data.wait(g).unwrap_or_else(|e| e.into_inner());
                }
                Poll::Wait(until) => {
                    let dur = until.saturating_duration_since(now);
                    g = self.data.wait_timeout(g, dur).unwrap_or_else(|e| e.into_inner()).0;
                }
            }
        }
    }

    /// Bytes waiting to be flushed (for tests and diagnostics).
    pub fn pending(&self) -> usize {
        lock(&self.m).co.len()
    }
}

// ------------------------------------------------------------------ scrollback

/// The tail of a session's output and how many bytes came before it.
#[derive(Default)]
pub struct Scrollback {
    buf: VecDeque<u8>,
    /// Bytes produced since spawn. The buffer holds positions `[total - len, total)`.
    total: u64,
}

/// What a newly attached client is sent first.
#[derive(Debug, PartialEq)]
pub struct Replay {
    pub bytes: Vec<u8>,
    /// Stream position of `bytes[0]` (equals the session total when `bytes` is empty).
    pub start: u64,
    /// `true`: `bytes` continues exactly from the position the client named. `false`: a snapshot; the client
    /// must drop what it shows.
    pub delta: bool,
}

impl Scrollback {
    /// Append `chunk` and keep only the last `cap` bytes. Every byte counts towards [`Scrollback::total`].
    pub fn push(&mut self, chunk: &[u8], cap: usize) {
        self.buf.extend(chunk);
        self.total += chunk.len() as u64;
        if self.buf.len() > cap {
            let extra = self.buf.len() - cap;
            self.buf.drain(..extra);
        }
    }

    /// Bytes held.
    pub fn len(&self) -> usize {
        self.buf.len()
    }

    pub fn is_empty(&self) -> bool {
        self.buf.is_empty()
    }

    /// Bytes produced since spawn, held or not.
    pub fn total(&self) -> u64 {
        self.total
    }

    /// Everything held, oldest first.
    pub fn snapshot(&self) -> Vec<u8> {
        self.tail(0)
    }

    /// What to send a client that reached position `after`. Only a position the buffer still covers (its start to
    /// the stream's end, inclusive) gets a delta; no position, one already trimmed away and one ahead of the
    /// stream all get a snapshot.
    pub fn replay(&self, after: Option<u64>) -> Replay {
        let first = self.total - self.buf.len() as u64;
        match after {
            Some(p) if (first..=self.total).contains(&p) => {
                Replay { bytes: self.tail((p - first) as usize), start: p, delta: true }
            }
            _ => Replay { bytes: self.snapshot(), start: first, delta: false },
        }
    }

    /// The held bytes from buffer offset `skip` on.
    fn tail(&self, skip: usize) -> Vec<u8> {
        let (a, b) = self.buf.as_slices();
        let mut v = Vec::with_capacity(self.buf.len() - skip);
        if skip < a.len() {
            v.extend_from_slice(&a[skip..]);
            v.extend_from_slice(b);
        } else {
            v.extend_from_slice(&b[skip - a.len()..]);
        }
        v
    }
}

// ------------------------------------------------------------------ flow gate

struct ClientFlow {
    /// Bytes sent to this client (including the scrollback replay) that it has not acknowledged yet.
    unacked: u64,
    /// The client asked for flow control. Until then it is only counted, never waited for.
    enabled: bool,
}

#[derive(Default)]
struct GateState {
    next_id: u64,
    clients: HashMap<u64, ClientFlow>,
    /// Last time any client acknowledged something (stall detection).
    last_ack: Option<Instant>,
}

/// Per-session flow control: tracks what each attached client has not acknowledged yet.
#[derive(Default)]
pub struct FlowGate {
    m: Mutex<GateState>,
    cv: Condvar,
}

impl FlowGate {
    /// Register a client that has just been sent `already_sent` bytes (the scrollback snapshot).
    pub fn register(self: &Arc<Self>, already_sent: usize) -> FlowClient {
        let mut g = lock(&self.m);
        let id = g.next_id;
        g.next_id += 1;
        g.clients.insert(id, ClientFlow { unacked: already_sent as u64, enabled: false });
        FlowClient { gate: self.clone(), id }
    }

    /// The flusher sent `n` bytes to every attached client.
    pub fn sent(&self, n: usize) {
        let mut g = lock(&self.m);
        for c in g.clients.values_mut() {
            c.unacked += n as u64;
        }
    }

    /// Number of clients that are being waited for (diagnostics, tests).
    pub fn gating(&self) -> usize {
        lock(&self.m).clients.values().filter(|c| c.enabled).count()
    }

    /// The largest un-acknowledged amount among flow-controlled clients.
    pub fn max_unacked(&self) -> u64 {
        lock(&self.m).clients.values().filter(|c| c.enabled).map(|c| c.unacked).max().unwrap_or(0)
    }

    /// Block while a flow-controlled client is over `high`, until it is at or below `low`. Returns at once when
    /// `abort` is set (the session ended: what is left is bounded). A client that does not acknowledge anything for
    /// `stall` is dropped from the gate. Returns `true` if it had to wait.
    pub fn wait(&self, high: usize, low: usize, stall: Duration, abort: &AtomicBool) -> bool {
        let mut g = lock(&self.m);
        let over = |g: &GateState, limit: u64| g.clients.values().any(|c| c.enabled && c.unacked > limit);
        if !over(&g, high as u64) {
            return false;
        }
        let began = Instant::now();
        if g.last_ack.map_or(true, |t| t < began) {
            g.last_ack = Some(began);
        }
        loop {
            if abort.load(Ordering::SeqCst) || !over(&g, low as u64) {
                return true;
            }
            let now = Instant::now();
            let since = g.last_ack.map_or(Duration::ZERO, |t| now.saturating_duration_since(t));
            if since >= stall {
                // Nobody is acknowledging: stop waiting for the clients that are over the limit.
                g.clients.retain(|_, c| !(c.enabled && c.unacked > low as u64));
                return true;
            }
            let left = stall - since;
            g = self.cv.wait_timeout(g, left.min(Duration::from_millis(250))).unwrap_or_else(|e| e.into_inner()).0;
        }
    }

    /// Wake a waiting flusher (the session ended).
    pub fn wake(&self) {
        self.cv.notify_all();
    }
}

/// One client's handle on the gate. Dropping it unregisters the client.
pub struct FlowClient {
    gate: Arc<FlowGate>,
    id: u64,
}

impl FlowClient {
    /// The client asked for flow control (it will acknowledge what it has processed).
    pub fn enable(&self) {
        if let Some(c) = lock(&self.gate.m).clients.get_mut(&self.id) {
            c.enabled = true;
        }
    }

    /// The client has processed `bytes` more bytes of output.
    pub fn ack(&self, bytes: u64) {
        let mut g = lock(&self.gate.m);
        if let Some(c) = g.clients.get_mut(&self.id) {
            c.unacked = c.unacked.saturating_sub(bytes);
        }
        g.last_ack = Some(Instant::now());
        drop(g);
        self.gate.cv.notify_all();
    }
}

impl Drop for FlowClient {
    fn drop(&mut self) {
        lock(&self.gate.m).clients.remove(&self.id);
        self.gate.cv.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(base: Instant, ms: u64) -> Instant {
        base + Duration::from_millis(ms)
    }

    #[test]
    fn first_output_after_a_quiet_period_goes_out_at_once() {
        let t0 = Instant::now();
        let mut c = Coalescer::new(Duration::from_millis(8), 1024);
        assert_eq!(c.poll(t0), Poll::Idle);
        c.push(b"a");
        assert_eq!(c.poll(t0), Poll::Flush, "typing echo must not wait for the window");
        assert_eq!(c.take(t0), b"a");
        assert_eq!(c.poll(t0), Poll::Idle);
    }

    #[test]
    fn output_inside_the_window_is_merged_and_flushed_at_the_deadline() {
        let t0 = Instant::now();
        let mut c = Coalescer::new(Duration::from_millis(8), 1024);
        c.push(b"x");
        c.take(t0);
        c.push(b"abc");
        assert_eq!(c.poll(at(t0, 1)), Poll::Wait(at(t0, 8)));
        c.push(b"def");
        assert_eq!(c.poll(at(t0, 7)), Poll::Wait(at(t0, 8)));
        assert_eq!(c.poll(at(t0, 8)), Poll::Flush);
        assert_eq!(c.take(at(t0, 8)), b"abcdef", "reads inside the window become one message");
    }

    #[test]
    fn a_full_message_flushes_without_waiting_and_messages_are_capped() {
        let t0 = Instant::now();
        let mut c = Coalescer::new(Duration::from_millis(8), 10);
        c.push(b"x");
        c.take(t0);
        c.push(&[b'a'; 25]);
        assert_eq!(c.poll(at(t0, 1)), Poll::Flush, "flush on size");
        assert_eq!(c.take(at(t0, 1)).len(), 10);
        assert_eq!(c.poll(at(t0, 1)), Poll::Flush, "still more than a message left");
        assert_eq!(c.take(at(t0, 1)).len(), 10);
        assert_eq!(c.poll(at(t0, 1)), Poll::Wait(at(t0, 9)), "5 bytes left: wait for the window");
        assert_eq!(c.take(at(t0, 9)), vec![b'a'; 5]);
    }

    #[test]
    fn bytes_are_never_lost_or_reordered() {
        let t0 = Instant::now();
        let mut c = Coalescer::new(Duration::from_millis(8), 7);
        let mut want = Vec::new();
        let mut got = Vec::new();
        for i in 0..200u32 {
            let chunk: Vec<u8> = (0..(i % 13 + 1)).map(|j| (i + j) as u8).collect();
            want.extend_from_slice(&chunk);
            c.push(&chunk);
            while c.poll(at(t0, i as u64)) == Poll::Flush {
                got.extend(c.take(at(t0, i as u64)));
            }
        }
        while !c.is_empty() {
            got.extend(c.take(at(t0, 1000)));
        }
        assert_eq!(got, want);
    }

    #[test]
    fn pipe_merges_a_burst_into_few_messages() {
        let pipe = Arc::new(Pipe::new(Duration::from_millis(30), 1 << 20, 1 << 20));
        let p = pipe.clone();
        let producer = std::thread::spawn(move || {
            for _ in 0..200 {
                p.push(&[b'z'; 512]);
                std::thread::sleep(Duration::from_micros(50));
            }
            p.close();
        });
        let mut msgs = 0;
        let mut total = 0;
        while let Some(m) = pipe.next() {
            msgs += 1;
            total += m.len();
        }
        producer.join().unwrap();
        assert_eq!(total, 200 * 512);
        assert!(msgs < 40, "200 small reads became {msgs} messages");
    }

    #[test]
    fn pipe_blocks_the_reader_at_the_pending_cap_until_the_flusher_takes_data() {
        let pipe = Arc::new(Pipe::new(Duration::from_millis(1), 1024, 4096));
        pipe.push(&[1u8; 4096]);
        let done = Arc::new(AtomicBool::new(false));
        let (p, d) = (pipe.clone(), done.clone());
        let t = std::thread::spawn(move || {
            p.push(&[2u8; 100]);
            d.store(true, Ordering::SeqCst);
        });
        std::thread::sleep(Duration::from_millis(150));
        assert!(!done.load(Ordering::SeqCst), "the reader must wait while the cap is reached");
        assert_eq!(pipe.pending(), 4096);
        assert_eq!(pipe.next().unwrap().len(), 1024);
        // The cap is "at or above": 3072 is still below 4096, so the reader may go on.
        t.join().unwrap();
        assert!(done.load(Ordering::SeqCst));
        pipe.close();
        let mut total = 0;
        while let Some(m) = pipe.next() {
            total += m.len();
        }
        assert_eq!(total, 4096 - 1024 + 100);
    }

    #[test]
    fn closing_drains_without_waiting_for_the_window() {
        let pipe = Pipe::new(Duration::from_secs(60), 1024, 4096);
        pipe.push(b"first");
        assert_eq!(pipe.next().unwrap(), b"first");
        pipe.push(b"tail");
        pipe.close();
        let t = Instant::now();
        assert_eq!(pipe.next().unwrap(), b"tail");
        assert!(pipe.next().is_none());
        assert!(t.elapsed() < Duration::from_secs(2));
    }

    #[test]
    fn gate_ignores_clients_that_never_enable_flow_control() {
        let gate = Arc::new(FlowGate::default());
        let legacy = gate.register(0);
        gate.sent(10 * FLOW_HIGH);
        let abort = AtomicBool::new(false);
        let t = Instant::now();
        assert!(!gate.wait(FLOW_HIGH, FLOW_LOW, Duration::from_secs(5), &abort), "no waiting for an old client");
        assert!(t.elapsed() < Duration::from_millis(200));
        assert_eq!(gate.gating(), 0);
        drop(legacy);
    }

    #[test]
    fn gate_pauses_above_the_high_mark_and_resumes_after_acks() {
        let gate = Arc::new(FlowGate::default());
        let client = gate.register(0);
        client.enable();
        gate.sent(FLOW_HIGH + 1);
        let abort = Arc::new(AtomicBool::new(false));
        let resumed = Arc::new(AtomicBool::new(false));
        let (g, a, r) = (gate.clone(), abort.clone(), resumed.clone());
        let t = std::thread::spawn(move || {
            let waited = g.wait(FLOW_HIGH, FLOW_LOW, Duration::from_secs(30), &a);
            r.store(true, Ordering::SeqCst);
            waited
        });
        std::thread::sleep(Duration::from_millis(150));
        assert!(!resumed.load(Ordering::SeqCst), "must pause above the high watermark");
        client.ack(10); // still above the low mark
        std::thread::sleep(Duration::from_millis(100));
        assert!(!resumed.load(Ordering::SeqCst), "hysteresis: resume only at the low watermark");
        client.ack((FLOW_HIGH - FLOW_LOW) as u64);
        assert!(t.join().unwrap(), "it reports that it had to wait");
        assert!(gate.max_unacked() <= FLOW_LOW as u64);
    }

    #[test]
    fn the_scrollback_replay_counts_as_sent_and_a_slow_client_is_the_one_that_gates() {
        let gate = Arc::new(FlowGate::default());
        let fast = gate.register(0);
        let half = FLOW_HIGH / 2 + 1024;
        let slow = gate.register(half); // attached after `half` bytes of scrollback
        fast.enable();
        slow.enable();
        gate.sent(half);
        fast.ack(half as u64);
        let abort = AtomicBool::new(false);
        // slow: 2 * half unacked, over the high mark; fast: 0. The gate waits for the slow one only (stall ends the wait here).
        let t = Instant::now();
        assert!(gate.wait(FLOW_HIGH, FLOW_LOW, Duration::from_millis(300), &abort));
        assert!(t.elapsed() >= Duration::from_millis(250), "it waited for the slow client");
        assert_eq!(gate.gating(), 1, "the stalled client was dropped from the gate");
        drop(fast);
    }

    #[test]
    fn a_stalled_client_stops_gating_and_an_ended_session_never_waits() {
        let gate = Arc::new(FlowGate::default());
        let c = gate.register(0);
        c.enable();
        gate.sent(2 * FLOW_HIGH);
        let t = Instant::now();
        let abort = AtomicBool::new(false);
        assert!(gate.wait(FLOW_HIGH, FLOW_LOW, Duration::from_millis(200), &abort));
        assert!(t.elapsed() < Duration::from_secs(3), "the stall limit ends the wait");
        assert_eq!(gate.gating(), 0);
        c.ack(1); // harmless after being dropped
        // abort short-circuits
        let c2 = gate.register(0);
        c2.enable();
        gate.sent(2 * FLOW_HIGH);
        abort.store(true, Ordering::SeqCst);
        let t = Instant::now();
        gate.wait(FLOW_HIGH, FLOW_LOW, Duration::from_secs(30), &abort);
        assert!(t.elapsed() < Duration::from_millis(500));
    }

    /// A scrollback capped at 8 bytes that has seen `0..n` as bytes (so the byte at position `p` is `p as u8`).
    fn counted(n: u8) -> Scrollback {
        let mut sb = Scrollback::default();
        for chunk in (0..n).collect::<Vec<u8>>().chunks(3) {
            sb.push(chunk, 8);
        }
        sb
    }

    #[test]
    fn scrollback_counts_every_byte_and_keeps_only_the_tail() {
        let mut sb = Scrollback::default();
        assert!(sb.is_empty());
        assert_eq!((sb.total(), sb.len()), (0, 0));
        sb.push(b"abcde", 8);
        sb.push(b"fghij", 8);
        sb.push(b"klmno", 8);
        assert_eq!(sb.total(), 15);
        assert_eq!(sb.len(), 8);
        assert!(!sb.is_empty());
        assert_eq!(sb.snapshot(), b"hijklmno");
        // One chunk larger than the cap keeps its own tail.
        sb.push(b"0123456789", 8);
        assert_eq!((sb.total(), sb.snapshot()), (25, b"23456789".to_vec()));
    }

    #[test]
    fn replay_without_a_position_is_a_snapshot() {
        let sb = counted(20);
        assert_eq!(sb.replay(None), Replay { bytes: (12..20).collect(), start: 12, delta: false });
        let empty = Scrollback::default();
        assert_eq!(empty.replay(None), Replay { bytes: Vec::new(), start: 0, delta: false });
    }

    #[test]
    fn replay_from_a_held_position_is_exactly_the_rest() {
        let sb = counted(20);
        for p in 12..=20u64 {
            assert_eq!(sb.replay(Some(p)), Replay { bytes: (p as u8..20).collect(), start: p, delta: true }, "from {p}");
        }
        assert!(sb.replay(Some(20)).bytes.is_empty());
        // Nothing produced yet: position 0 is the whole (empty) stream.
        assert_eq!(Scrollback::default().replay(Some(0)), Replay { bytes: Vec::new(), start: 0, delta: true });
    }

    #[test]
    fn replay_from_a_trimmed_position_is_a_snapshot() {
        let sb = counted(20);
        assert_eq!(sb.replay(Some(11)), sb.replay(None));
        assert_eq!(sb.replay(Some(0)), sb.replay(None));
    }

    #[test]
    fn replay_from_beyond_the_stream_is_a_snapshot() {
        let sb = counted(20);
        assert_eq!(sb.replay(Some(21)), sb.replay(None));
        assert_eq!(sb.replay(Some(u64::MAX)), sb.replay(None));
    }

    #[test]
    fn dropping_the_handle_releases_the_gate() {
        let gate = Arc::new(FlowGate::default());
        let c = gate.register(0);
        c.enable();
        gate.sent(2 * FLOW_HIGH);
        let abort = Arc::new(AtomicBool::new(false));
        let (g, a) = (gate.clone(), abort.clone());
        let t = std::thread::spawn(move || g.wait(FLOW_HIGH, FLOW_LOW, Duration::from_secs(30), &a));
        std::thread::sleep(Duration::from_millis(100));
        drop(c); // the client disconnected
        assert!(t.join().unwrap());
        assert_eq!(gate.gating(), 0);
    }
}
