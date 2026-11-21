//! Built-in prices for the org gateway's automatic metering. Integer **micro-USD per million tokens** (`3_000_000` = $3/M).
//!
//! These are list-price estimates matched by model family (substring of the lowercased model id), not a billing system:
//! a model the table does not know is priced at [`FALLBACK`], so a custom or new model is never free.

use super::usage::Usage;

/// `(input, output)` micro-USD per 1M tokens.
pub type Rate = (u64, u64);

/// Used for any model no family below matches (Sonnet-class pricing).
pub const FALLBACK: Rate = (3_000_000, 15_000_000);

/// Most specific families first: the first row whose needle the model id contains wins.
const TABLE: &[(&str, Rate)] = &[
    ("opus", (15_000_000, 75_000_000)),
    ("sonnet", (3_000_000, 15_000_000)),
    ("haiku", (1_000_000, 5_000_000)),
    ("gpt-4o-mini", (150_000, 600_000)),
    ("gpt-4.1-nano", (100_000, 400_000)),
    ("gpt-4.1-mini", (400_000, 1_600_000)),
    ("gpt-4.1", (2_000_000, 8_000_000)),
    ("gpt-4o", (2_500_000, 10_000_000)),
    ("gpt-5-nano", (50_000, 400_000)),
    ("gpt-5-mini", (250_000, 2_000_000)),
    ("gpt-5", (1_250_000, 10_000_000)),
    ("o4-mini", (1_100_000, 4_400_000)),
    ("o3-mini", (1_100_000, 4_400_000)),
    ("o3", (2_000_000, 8_000_000)),
    ("o1", (15_000_000, 60_000_000)),
    ("llama", (200_000, 600_000)),
    ("mistral", (400_000, 1_200_000)),
    ("gemini", (1_250_000, 5_000_000)),
];

/// The OpenAI reasoning families are short (`o1`, `o3`): they only count at the start of a name segment, so `mistral-nemo12b` or
/// `qwen-zero1` are not mistaken for them. `m` is lowercased.
fn is_short_family(needle: &str) -> bool {
    needle.len() <= 2 || needle.starts_with("o3-") || needle.starts_with("o4-")
}

fn matches_family(m: &str, needle: &str) -> bool {
    if !is_short_family(needle) {
        return m.contains(needle);
    }
    let boundary = |c: char| matches!(c, '-' | '_' | ':' | '/' | '.' | ' ');
    m.match_indices(needle).any(|(i, _)| {
        let starts = i == 0 || m[..i].chars().next_back().is_some_and(boundary);
        let rest = &m[i + needle.len()..];
        starts && (rest.is_empty() || rest.starts_with(boundary))
    })
}

pub fn rate_for(model: &str) -> Rate {
    let m = model.to_ascii_lowercase();
    rate_for_lower(&m)
}

/// The table's rate for a model, or `None` when no family matches. [`rate_for`] never says "unknown" (it falls back); a joint-run
/// estimate (`crate::joint_run`) must show a pricing gap instead of a guessed charge.
pub fn known_rate(model: &str) -> Option<Rate> {
    let m = model.to_ascii_lowercase();
    TABLE.iter().find(|(needle, _)| matches_family(&m, needle)).map(|(_, r)| *r)
}

fn rate_for_lower(m: &str) -> Rate {
    TABLE.iter().find(|(needle, _)| matches_family(m, needle)).map(|(_, r)| *r).unwrap_or(FALLBACK)
}

/// Prompt-cache reads are billed at a fraction of the input rate: (numerator, denominator).
fn cache_read_share(claude: bool) -> (u64, u64) {
    if claude { (1, 10) } else { (1, 2) }
}

/// Cost of a request in whole micro-USD, rounded up (a request is never free). `usage.input` is the whole prompt, of which
/// `cache_read` was served from the provider's cache at a discount and `cache_write` is billed at 125% on Anthropic models.
pub fn cost_micros(model: &str, usage: &Usage) -> i64 {
    let model = model.to_ascii_lowercase();
    let claude = model.contains("claude");
    let (rin, rout) = rate_for_lower(&model);
    let (n, d) = cache_read_share(claude);
    let fresh = usage.input.saturating_sub(usage.cache_read);
    let write_extra = if claude { usage.cache_write.min(fresh) } else { 0 };
    // input·rate in units of 1/(4·d) tokens so the 125% write premium and the read discount stay integers.
    let weighted = (fresh as u128) * 4 * d as u128 + (write_extra as u128) * d as u128 + (usage.cache_read as u128) * 4 * n as u128;
    let input = weighted * rin as u128;
    let output = (usage.output as u128) * 4 * d as u128 * rout as u128;
    let denom = 4 * d as u128 * 1_000_000;
    let total = (input + output).div_ceil(denom);
    i64::try_from(total).unwrap_or(i64::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u(input: u64, output: u64) -> Usage {
        Usage { input, output, ..Default::default() }
    }

    #[test]
    fn families_match_and_unknown_models_use_the_fallback() {
        assert_eq!(rate_for("claude-sonnet-5-5"), (3_000_000, 15_000_000));
        assert_eq!(rate_for("claude-opus-4-1"), (15_000_000, 75_000_000));
        assert_eq!(rate_for("gpt-4o-mini-2024"), (150_000, 600_000), "the mini row wins over gpt-4o");
        assert_eq!(rate_for("gpt-4o"), (2_500_000, 10_000_000));
        assert_eq!(rate_for("acme-internal-7b"), FALLBACK);
    }

    #[test]
    fn short_families_match_on_segment_boundaries_only() {
        assert_eq!(rate_for("mistral-nemo12b"), (400_000, 1_200_000), "not o1");
        assert_eq!(rate_for("qwen-zero1"), FALLBACK);
        assert_eq!(rate_for("o1"), (15_000_000, 60_000_000));
        assert_eq!(rate_for("o1-preview"), (15_000_000, 60_000_000));
        assert_eq!(rate_for("openai/o3"), (2_000_000, 8_000_000));
        assert_eq!(rate_for("O3-Mini"), (1_100_000, 4_400_000));
        assert_eq!(rate_for("azure:o4-mini-2025"), (1_100_000, 4_400_000));
    }

    #[test]
    fn cost_is_integer_and_rounds_up() {
        // 1000 in at $3/M + 500 out at $15/M = 3000 + 7500 micro-USD
        assert_eq!(cost_micros("claude-sonnet-5-5", &u(1000, 500)), 10_500);
        assert_eq!(cost_micros("claude-sonnet-5-5", &u(0, 0)), 0);
        assert_eq!(cost_micros("claude-sonnet-5-5", &u(1, 0)), 3, "$3/M: one token is 3 micro-USD");
        assert_eq!(cost_micros("gpt-4o-mini", &u(1, 0)), 1, "a fraction of a micro-dollar still rounds up to one");
    }

    #[test]
    fn cache_reads_are_discounted_and_writes_cost_a_premium() {
        let read = Usage { input: 1_000_000, cache_read: 1_000_000, ..Default::default() };
        assert_eq!(cost_micros("claude-sonnet-5-5", &read), 300_000, "10% of $3");
        let write = Usage { input: 1_000_000, cache_write: 1_000_000, ..Default::default() };
        assert_eq!(cost_micros("claude-sonnet-5-5", &write), 3_750_000, "125% of $3");
        let oai = Usage { input: 1_000_000, cache_read: 1_000_000, ..Default::default() };
        assert_eq!(cost_micros("gpt-4o", &oai), 1_250_000, "half of $2.50");
    }
}
