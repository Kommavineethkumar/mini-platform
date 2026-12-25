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

    /// The same policy for a caller that would rather hear than wait longer than `cap` at a time (it has another model to turn to).
    pub fn at_most(mut self, cap: Option<Duration>) -> Self {
        if let Some(cap) = cap {
            self.max_retry_after = self.max_retry_after.min(cap);
            let keep = self.delays.iter().take_while(|d| **d <= cap).count();
            self.delays.truncate(keep);
        }
        self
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

/// Whether a refusal is worth another try: the service's own word (`x-should-retry`, which Anthropic and OpenAI send) before the
/// list of statuses.
pub fn worth_another_try(status: u16, h: &HeaderMap) -> bool {
    match h.get("x-should-retry").and_then(|v| v.to_str().ok()).map(str::trim) {
        Some("true") => true,
        Some("false") => false,
        _ => retriable_status(status),
    }
}

/// The code a refusal carries, most exact first: Anthropic's `error.details.error_code`, OpenAI's `error.code`, else the type
/// or Google's `status`. A number (Google repeats the HTTP status there) says nothing new.
pub fn refusal_code(body: &str) -> Option<String> {
    let v: Value = serde_json::from_str(body).ok()?;
    // Google's OpenAI-style address answers with a list of one.
    let e = v.get(0).unwrap_or(&v).get("error")?;
    let named = [&e["details"]["error_code"], &e["code"], &e["type"], &e["status"]];
    let code = named.iter().find_map(|c| c.as_str().filter(|c| !c.is_empty() && c.len() <= 80));
    code.map(String::from)
}

/// Codes of an account that has nothing left to spend, or has reached a limit on what it may spend. Read on 2026-12-24 from
/// platform.claude.com/docs/en/api/errors, developers.openai.com/api/docs/guides/error-codes and
/// ai.google.dev/gemini-api/docs/api-errors.
const SPENT_CODES: [&str; 10] = [
    "enforced_spend_limit_reached",
    "billing_error",
    "insufficient_quota",
    "credit_balance_exhausted",
    "organization_spend_limit_exceeded",
    "project_spend_limit_exceeded",
    "api_key_spend_limit_exceeded",
    "organization_usage_limit_exceeded",
    "payment_required",
    "billing_hard_limit_reached",
];

/// An account that is out of credit, by the code or the words of a refusal's body. Some services send it as 429, like a rate
/// limit, but no wait lifts it, so the person should hear it at once. A body that says when to come back ("Please retry in 32s")
/// is a limit by the minute, even when it speaks of the account's plan and billing.
pub fn out_of_credit(body: &str) -> bool {
    if retry_after_in(body).is_some() {
        return false;
    }
    if refusal_code(body).is_some_and(|c| SPENT_CODES.contains(&c.as_str())) {
        return true;
    }
    let b = body.to_ascii_lowercase();
    [
        "insufficient_quota",
        "insufficient credit",
        "insufficient balance",
        "exceeded your current quota",
        "credit balance is too low",
        // A spend limit the person set at Anthropic comes as a 400, the plan's own as a 429.
        "reached your specified api usage limits",
        "reached your specified workspace api usage limits",
        "reached your api usage limits",
    ]
    .iter()
    .any(|w| b.contains(w))
}

/// How long to wait, by the words of a refusal: "Please retry in 32.1s" and `"retryDelay": "32s"` (Google), "Please try again
/// in 6m0s" and "in 250ms" (OpenAI). Neither service always sends the header.
pub fn retry_after_in(body: &str) -> Option<Duration> {
    let b = body.to_ascii_lowercase();
    ["retry in ", "try again in ", "retry after ", "retrydelay"].iter().find_map(|w| {
        let rest = b.get(b.find(w)? + w.len()..)?;
        parse_span(rest.trim_start_matches(['"', ':', ' ', '\\']))
    })
}

/// "32.1s", "250ms", "6m0s", "1h2m", "20 seconds" at the start of `t`.
fn parse_span(t: &str) -> Option<Duration> {
    let (mut rest, mut total, mut any) = (t, 0f64, false);
    loop {
        let digits = rest.find(|c: char| !c.is_ascii_digit() && c != '.').unwrap_or(rest.len());
        let Ok(n) = rest[..digits].trim_end_matches('.').parse::<f64>() else { break };
        let after = rest[digits..].trim_start();
        let word = after.find(|c: char| !c.is_ascii_alphabetic()).unwrap_or(after.len());
        total += n * match &after[..word] {
            "ms" | "milliseconds" => 0.001,
            "s" | "sec" | "secs" | "second" | "seconds" => 1.0,
            "m" | "min" | "mins" | "minute" | "minutes" => 60.0,
            "h" | "hour" | "hours" => 3600.0,
            _ => break,
        };
        any = true;
        rest = &after[word..];
    }
    // A day is longer than anybody waits, and keeps a wild number from overflowing.
    (any && total.is_finite()).then(|| Duration::from_millis((total.min(86_400.0) * 1000.0) as u64))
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
        // By code, whatever the words are, and Anthropic's three ways to say it.
        assert!(out_of_credit(r#"{"error":{"message":"No.","code":"project_spend_limit_exceeded"}}"#));
        assert!(out_of_credit(r#"{"type":"error","error":{"type":"rate_limit_error","message":"You have reached your API usage limits.","details":{"error_code":"enforced_spend_limit_reached"}}}"#));
        assert!(out_of_credit(r#"{"type":"error","error":{"type":"invalid_request_error","message":"You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC."}}"#));
        assert!(out_of_credit(r#"{"type":"error","error":{"type":"billing_error","message":"Check your payment details."}}"#));
        assert!(!out_of_credit(r#"{"type":"error","error":{"type":"rate_limit_error","message":"This request would exceed your organization's rate limit."}}"#));
    }

    #[test]
    fn the_wait_is_read_from_the_words_when_no_header_gives_it() {
        let ms = |t: &str| retry_after_in(t).map(|d| d.as_millis());
        assert_eq!(ms("You exceeded your current quota. Please retry in 32.1s."), Some(32_100));
        assert_eq!(ms(r#"{"details":[{"retryDelay": "32s"}]}"#), Some(32_000));
        assert_eq!(ms("Rate limit reached for gpt-5. Please try again in 6m0s. Visit"), Some(360_000));
        assert_eq!(ms("Please try again in 250ms."), Some(250));
        assert_eq!(ms("Try again in 20 seconds."), Some(20_000));
        assert_eq!(ms("Please try again in 1h2m"), Some(3_720_000));
        for none in ["Please try again in a while", "Try again later", "retry in ", ""] {
            assert_eq!(ms(none), None, "{none}");
        }
    }

    #[test]
    fn the_code_of_a_refusal() {
        assert_eq!(refusal_code(r#"{"error":{"type":"rate_limit_error","details":{"error_code":"enforced_spend_limit_reached"}}}"#).as_deref(), Some("enforced_spend_limit_reached"));
        assert_eq!(refusal_code(r#"{"error":{"type":"tokens","code":"rate_limit_exceeded"}}"#).as_deref(), Some("rate_limit_exceeded"));
        assert_eq!(refusal_code(r#"[{"error":{"code":429,"status":"RESOURCE_EXHAUSTED"}}]"#).as_deref(), Some("RESOURCE_EXHAUSTED"));
        assert_eq!(refusal_code("<html>"), None);
    }

    #[test]
    fn the_service_may_say_that_another_try_is_no_use() {
        let mut h = HeaderMap::new();
        assert!(worth_another_try(503, &h) && !worth_another_try(400, &h));
        h.insert("x-should-retry", "false".parse().unwrap());
        assert!(!worth_another_try(503, &h));
        h.insert("x-should-retry", "true".parse().unwrap());
        assert!(worth_another_try(409, &h));
    }

    #[test]
    fn a_caller_can_ask_for_short_waits_only() {
        let p = RetryPolicy::default().at_most(Some(Duration::from_secs(8)));
        assert_eq!(p.delays.len(), 2, "2 and 6 seconds, not 15");
        assert_eq!(p.wait(0, Some(Duration::from_secs(9))), None);
        assert_eq!(RetryPolicy::default().at_most(None).delays.len(), 3);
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
