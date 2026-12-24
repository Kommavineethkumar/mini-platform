//! Retries for provider requests (PARITY PAR8). A provider that is busy answers 429, 5xx or `overloaded`;
//! one more try a few seconds later nearly always works, and an agent run that dies on the first hiccup is
//! a bad run. The wait before try 2, 3 and 4 is 2, 6 and 15 s, or the provider's `Retry-After` when that is
//! longer. A `Retry-After` beyond [`RetryPolicy::max_retry_after`] is not waited out: the person sees the error
//! (with the time) instead of a request that hangs for an hour.
//!
//! Only a request that has not started to answer is retried. Once text has streamed, a retry would repeat it.
use serde_json::Value;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use ureq::http::HeaderMap;

#[derive(Debug, Clone)]
pub struct RetryPolicy {
    /// The wait before each retry; its length is the number of retries.
    pub delays: Vec<Duration>,
    /// The longest `Retry-After` that is honoured.
    pub max_retry_after: Duration,
}

impl Default for RetryPolicy {
    fn default() -> Self {
        RetryPolicy { delays: [2, 6, 15].map(Duration::from_secs).to_vec(), max_retry_after: Duration::from_secs(60) }
    }
}

impl RetryPolicy {
    /// No retries (tests that look at the first answer).
    pub fn none() -> Self {
        RetryPolicy { delays: vec![], max_retry_after: Duration::ZERO }
    }

    /// How long to wait before retry number `attempt` (0 for the first retry), given the provider's hint.
    /// `None`: stop retrying, either because retries are used up or the hint is longer than we will wait.
    pub fn wait(&self, attempt: usize, hint: Option<Duration>) -> Option<Duration> {
        let base = *self.delays.get(attempt)?;
        match hint {
            Some(h) if h > self.max_retry_after => None,
            Some(h) => Some(base.max(h)),
            None => Some(base),
        }
    }
}

/// HTTP statuses worth another try: request timeout, rate limit, and server-side trouble (including
/// Anthropic's 529 `overloaded`). 501 means "never", so it is not one of them.
pub fn retriable_status(status: u16) -> bool {
    matches!(status, 408 | 429) || ((500..=599).contains(&status) && status != 501)
}

/// An account that is out of credit, by the words of a refusal's body. Some services send it as 429, like a rate limit, but no
/// wait lifts it, so the person should hear it at once. A body that says when to come back ("Please retry in 32s") is a limit
/// by the minute, even when it speaks of the account's plan and billing.
pub fn out_of_credit(body: &str) -> bool {
    let b = body.to_ascii_lowercase();
    let says_when = ["retry in ", "retry after ", "retrydelay"].iter().any(|w| b.contains(w));
    !says_when && ["insufficient_quota", "insufficient credit", "insufficient balance", "exceeded your current quota", "credit balance is too low"].iter().any(|w| b.contains(w))
}

/// A request that failed before the first response byte: retry the ones that look like a dropped connection.
pub fn retriable_transport(e: &ureq::Error) -> bool {
    use std::io::ErrorKind::*;
    matches!(e, ureq::Error::Io(io) if matches!(io.kind(), ConnectionReset | ConnectionAborted | BrokenPipe | UnexpectedEof))
}

/// An error chunk from the provider's stream that is worth a retry (`code` set by the stream parsers).
pub fn retriable_error_chunk(c: &Value) -> bool {
    c["type"] == "error" && matches!(c["code"].as_str(), Some("overloaded" | "rate_limit"))
}

/// The provider's wish for how long to wait: `retry-after-ms` (OpenAI), else `retry-after` in seconds or as a date.
pub fn retry_after(h: &HeaderMap) -> Option<Duration> {
    let get = |k: &str| h.get(k).and_then(|v| v.to_str().ok()).map(str::trim);
    if let Some(ms) = get("retry-after-ms").and_then(|v| v.parse::<f64>().ok()).filter(|v| v.is_finite() && *v >= 0.0) {
        return Some(Duration::from_millis(ms as u64));
    }
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    get("retry-after").and_then(|v| parse_retry_after(v, now))
}

/// `Retry-After` is whole seconds (`"3"`, some servers send `"2.5"`) or an HTTP date.
pub fn parse_retry_after(v: &str, now_unix: u64) -> Option<Duration> {
    if let Ok(secs) = v.parse::<f64>() {
        return (secs.is_finite() && secs >= 0.0).then(|| Duration::from_millis((secs * 1000.0) as u64));
    }
    let at = parse_http_date(v)?;
    Some(Duration::from_secs(at.saturating_sub(now_unix)))
}

/// `Wed, 21 Oct 2015 07:28:00 GMT` (the only date form current servers send) as unix seconds.
pub fn parse_http_date(v: &str) -> Option<u64> {
    let rest = v.split_once(',')?.1.trim();
    let mut it = rest.split_whitespace();
    let day: u64 = it.next()?.parse().ok()?;
    let mon = it.next()?;
    let month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].iter().position(|m| m.eq_ignore_ascii_case(mon))? as u64 + 1;
    let year: i64 = it.next()?.parse().ok()?;
    let mut hms = it.next()?.split(':').map(|p| p.parse::<u64>().ok());
    let (h, m, s) = (hms.next()??, hms.next()??, hms.next()??);
    if !(1..=31).contains(&day) || h > 23 || m > 59 || s > 60 || it.next()? != "GMT" {
        return None;
    }
    // days from civil (Howard Hinnant)
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400) as u64;
    let doy = (153 * (if month > 2 { month - 3 } else { month + 9 }) + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe as i64 - 719_468;
    u64::try_from(days).ok().map(|d| d * 86_400 + h * 3600 + m * 60 + s)
}

/// Sleep for `d`, waking early when `cancelled()` turns true. Returns false if it was cancelled.
pub fn sleep_unless(d: Duration, cancelled: impl Fn() -> bool) -> bool {
    let end = std::time::Instant::now() + d;
    loop {
        if cancelled() {
            return false;
        }
        let left = end.saturating_duration_since(std::time::Instant::now());
        if left.is_zero() {
            return true;
        }
        std::thread::sleep(left.min(Duration::from_millis(50)));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn schedule_is_2_6_15_and_ends() {
        let p = RetryPolicy::default();
        let secs = |a| p.wait(a, None).map(|d| d.as_secs());
        assert_eq!((secs(0), secs(1), secs(2), secs(3)), (Some(2), Some(6), Some(15), None));
    }

    #[test]
    fn retry_after_wins_when_longer_and_reasonable() {
        let p = RetryPolicy::default();
        assert_eq!(p.wait(0, Some(Duration::from_secs(10))), Some(Duration::from_secs(10)));
        assert_eq!(p.wait(2, Some(Duration::from_secs(1))), Some(Duration::from_secs(15)), "never shorter than the schedule");
        assert_eq!(p.wait(0, Some(Duration::from_secs(61))), None, "a long Retry-After is reported, not waited out");
    }

    #[test]
    fn which_statuses_retry() {
        for s in [408, 429, 500, 502, 503, 504, 529] {
            assert!(retriable_status(s), "{s}");
        }
        for s in [200, 400, 401, 403, 404, 413, 422, 501] {
            assert!(!retriable_status(s), "{s}");
        }
    }

    #[test]
    fn an_empty_account_is_not_a_busy_one() {
        assert!(out_of_credit(r#"{"error":{"message":"You exceeded your current quota, please check your plan and billing details.","code":"insufficient_quota"}}"#));
        assert!(out_of_credit("Your credit balance is too low to access the API."));
        assert!(!out_of_credit("You exceeded your current quota, please check your plan and billing details. Please retry in 32.1s."));
        assert!(!out_of_credit(r#"{"error":{"message":"Rate limit reached for requests"}}"#));
    }

    #[test]
    fn retry_after_forms() {
        assert_eq!(parse_retry_after("3", 0), Some(Duration::from_secs(3)));
        assert_eq!(parse_retry_after("2.5", 0), Some(Duration::from_millis(2500)));
        assert_eq!(parse_retry_after("-1", 0), None);
        assert_eq!(parse_retry_after("soon", 0), None);
        // 2015-10-21 07:28:00 GMT is 1445412480
        assert_eq!(parse_http_date("Wed, 21 Oct 2015 07:28:00 GMT"), Some(1_445_412_480));
        assert_eq!(parse_retry_after("Wed, 21 Oct 2015 07:28:00 GMT", 1_445_412_470), Some(Duration::from_secs(10)));
        assert_eq!(parse_retry_after("Wed, 21 Oct 2015 07:28:00 GMT", 1_445_412_999), Some(Duration::ZERO), "a date in the past is now");
        assert_eq!(parse_http_date("Wed, 31 Feb 2015 07:28:00 PST"), None);
        let mut h = HeaderMap::new();
        h.insert("retry-after", "7".parse().unwrap());
        assert_eq!(retry_after(&h), Some(Duration::from_secs(7)));
        h.insert("retry-after-ms", "250".parse().unwrap());
        assert_eq!(retry_after(&h), Some(Duration::from_millis(250)), "the millisecond header is more precise");
    }

    #[test]
    fn sleep_can_be_cancelled() {
        let t = std::time::Instant::now();
        assert!(!sleep_unless(Duration::from_secs(30), || true));
        assert!(t.elapsed() < Duration::from_secs(1));
        assert!(sleep_unless(Duration::from_millis(5), || false));
    }
}
