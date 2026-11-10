//! Obvious-secret scanner for shared snapshots (E1): API keys (`sk-…`), GitHub tokens (`ghp_…`, `github_pat_…`),
//! Slack tokens (`xox?-…`), AWS access key ids (`AKIA…`), `Bearer <token>` headers and PEM private key blocks.
//!
//! It is a safety net for pasted transcripts, not a DLP product: it looks for well-known prefixes followed by a
//! token-shaped run of characters. A hit is reported by kind and line, never by value.

use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Finding {
    pub kind: &'static str,
    /// 1-based line of the first byte.
    pub line: usize,
    #[serde(skip)]
    pub start: usize,
    #[serde(skip)]
    pub end: usize,
}

struct Rule {
    prefix: &'static str,
    kind: &'static str,
    /// Characters allowed in the token after the prefix.
    body: fn(u8) -> bool,
    min: usize,
    /// `Some(n)`: exactly this many body characters (AWS key ids).
    exact: Option<usize>,
    /// Compare the prefix ignoring ASCII case.
    nocase: bool,
    /// The token must look random: a digit or an upper-case letter somewhere.
    random: bool,
}

fn word(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b == b'-'
}
fn alnum_dash(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'-'
}
fn upper_digit(b: u8) -> bool {
    b.is_ascii_uppercase() || b.is_ascii_digit()
}
fn bearer(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b"._~+/=-".contains(&b)
}

const RULES: &[Rule] = &[
    Rule { prefix: "sk-", kind: "api_key", body: word, min: 20, exact: None, nocase: false, random: true },
    Rule { prefix: "ghp_", kind: "github_token", body: word, min: 20, exact: None, nocase: false, random: false },
    Rule { prefix: "gho_", kind: "github_token", body: word, min: 20, exact: None, nocase: false, random: false },
    Rule { prefix: "ghu_", kind: "github_token", body: word, min: 20, exact: None, nocase: false, random: false },
    Rule { prefix: "ghs_", kind: "github_token", body: word, min: 20, exact: None, nocase: false, random: false },
    Rule { prefix: "ghr_", kind: "github_token", body: word, min: 20, exact: None, nocase: false, random: false },
    Rule { prefix: "github_pat_", kind: "github_token", body: word, min: 20, exact: None, nocase: false, random: false },
    Rule { prefix: "xoxb-", kind: "slack_token", body: alnum_dash, min: 10, exact: None, nocase: false, random: false },
    Rule { prefix: "xoxa-", kind: "slack_token", body: alnum_dash, min: 10, exact: None, nocase: false, random: false },
    Rule { prefix: "xoxp-", kind: "slack_token", body: alnum_dash, min: 10, exact: None, nocase: false, random: false },
    Rule { prefix: "xoxr-", kind: "slack_token", body: alnum_dash, min: 10, exact: None, nocase: false, random: false },
    Rule { prefix: "xoxs-", kind: "slack_token", body: alnum_dash, min: 10, exact: None, nocase: false, random: false },
    Rule { prefix: "AKIA", kind: "aws_access_key", body: upper_digit, min: 16, exact: Some(16), nocase: false, random: false },
    Rule { prefix: "ASIA", kind: "aws_access_key", body: upper_digit, min: 16, exact: Some(16), nocase: false, random: false },
    Rule { prefix: "Bearer ", kind: "bearer_token", body: bearer, min: 20, exact: None, nocase: true, random: true },
];

/// Every secret-looking span of `text`, in order, non-overlapping.
pub fn scan(text: &str) -> Vec<Finding> {
    let bytes = text.as_bytes();
    let mut spans: Vec<(usize, usize, &'static str)> = Vec::new();

    // PEM private key blocks (through the END line, or to the end of the line when the block is cut off)
    let mut from = 0;
    while let Some(i) = text[from..].find("-----BEGIN ") {
        let start = from + i;
        let head_end = text[start..].find('\n').map(|n| start + n).unwrap_or(text.len());
        if text[start..head_end].contains("PRIVATE KEY-----") {
            let end = match text[head_end..].find("-----END ") {
                Some(e) => {
                    let e = head_end + e;
                    // the closing dashes of the END line
                    text[e + 9..].find("-----").map(|n| e + 9 + n + 5).unwrap_or(text.len())
                }
                None => head_end,
            };
            spans.push((start, end.min(text.len()), "private_key"));
            from = end.max(start + 1);
        } else {
            from = start + 11;
        }
        if from >= text.len() {
            break;
        }
    }

    for rule in RULES {
        let p = rule.prefix.as_bytes();
        let mut i = 0;
        while i + p.len() <= bytes.len() {
            let hit = if rule.nocase { bytes[i..i + p.len()].eq_ignore_ascii_case(p) } else { &bytes[i..i + p.len()] == p };
            if !hit {
                i += 1;
                continue;
            }
            // must start a word: `task-…` or `RISK-…` is not an API key
            let boundary = i == 0 || !bytes[i - 1].is_ascii_alphanumeric();
            let body_start = i + p.len();
            let mut j = body_start;
            while j < bytes.len() && (rule.body)(bytes[j]) && rule.exact.map(|n| j - body_start < n).unwrap_or(true) {
                j += 1;
            }
            let n = j - body_start;
            let long = n >= rule.min && rule.exact.map(|e| n == e).unwrap_or(true);
            let followed_ok = rule.exact.is_none() || bytes.get(j).map(|b| !b.is_ascii_alphanumeric()).unwrap_or(true);
            let random = !rule.random || bytes[body_start..j].iter().any(|b| b.is_ascii_digit() || b.is_ascii_uppercase());
            if boundary && long && followed_ok && random {
                spans.push((i, j, rule.kind));
                i = j;
            } else {
                i += p.len();
            }
        }
    }

    spans.sort_by_key(|s| (s.0, std::cmp::Reverse(s.1)));
    let mut out: Vec<Finding> = Vec::new();
    let mut covered = 0;
    for (start, end, kind) in spans {
        if start < covered {
            continue;
        }
        covered = end;
        out.push(Finding { kind, line: 1 + text[..start].matches('\n').count(), start, end });
    }
    out
}

/// `text` with every finding replaced by `[REDACTED:kind]`.
pub fn redact(text: &str, findings: &[Finding]) -> String {
    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    for f in findings {
        out.push_str(&text[at..f.start]);
        out.push_str("[REDACTED:");
        out.push_str(f.kind);
        out.push(']');
        at = f.end;
    }
    out.push_str(&text[at..]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kinds(t: &str) -> Vec<&'static str> {
        scan(t).into_iter().map(|f| f.kind).collect()
    }

    #[test]
    fn finds_well_known_secrets() {
        assert_eq!(kinds("key sk-proj-AbCd1234EfGh5678IjKl9012 end"), vec!["api_key"]);
        assert_eq!(kinds("token ghp_abcdefghijklmnopqrstuvwxyz0123456789"), vec!["github_token"]);
        assert_eq!(kinds("slack xoxb-1234567890-abcdefghij"), vec!["slack_token"]);
        assert_eq!(kinds("aws AKIAIOSFODNN7EXAMPLE here"), vec!["aws_access_key"]);
        assert_eq!(kinds("Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig"), vec!["bearer_token"]);
        assert_eq!(kinds("-----BEGIN RSA PRIVATE KEY-----\nMIIE...\n-----END RSA PRIVATE KEY-----\nafter"), vec!["private_key"]);
        assert_eq!(kinds("-----BEGIN PRIVATE KEY-----"), vec!["private_key"]);
    }

    #[test]
    fn leaves_ordinary_text_alone() {
        assert!(scan("the task-list and risk-assessment-framework-for-everything are fine").is_empty());
        assert!(scan("Use a Bearer token in the header, see docs").is_empty());
        assert!(scan("AKIA short and sk-short").is_empty());
        assert!(scan("-----BEGIN CERTIFICATE-----").is_empty());
    }

    #[test]
    fn reports_lines_and_redacts() {
        let text = "first\nsecond sk-proj-AbCd1234EfGh5678IjKl9012 tail\nthird";
        let f = scan(text);
        assert_eq!(f.len(), 1);
        assert_eq!(f[0].line, 2);
        assert_eq!(redact(text, &f), "first\nsecond [REDACTED:api_key] tail\nthird");
    }
}
