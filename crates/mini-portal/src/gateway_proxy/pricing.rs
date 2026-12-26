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
///
/// Read on 2026-12-24 from the providers' own pages: platform.claude.com/docs/en/about-claude/pricing and
/// developers.openai.com/api/docs/pricing. A family row (`opus`, `gpt-6`) stands for a version the page did not list yet.
const TABLE: &[(&str, Rate)] = &[
    ("3-opus", (15_000_000, 75_000_000)),
    ("opus-4-0", (15_000_000, 75_000_000)),
    ("opus-4-1", (15_000_000, 75_000_000)),
    ("opus-4-2", (15_000_000, 75_000_000)),
    ("opus-5-5", (4_000_000, 20_000_000)),
    ("opus-5-6", (4_000_000, 20_000_000)),
    ("opus", (5_000_000, 25_000_000)),
    ("sonnet-5", (2_000_000, 10_000_000)),
    ("sonnet", (3_000_000, 15_000_000)),
    ("haiku-5-5", (100_000, 500_000)),
    ("haiku", (1_000_000, 5_000_000)),
    ("fable-5-2", (8_000_000, 40_000_000)),
    ("mythos-5-2", (8_000_000, 40_000_000)),
    ("fable", (10_000_000, 50_000_000)),
    ("mythos", (10_000_000, 50_000_000)),
    ("gpt-4o-mini", (150_000, 600_000)),
    ("gpt-4.1-nano", (100_000, 400_000)),
    ("gpt-4.1-mini", (400_000, 1_600_000)),
    ("gpt-4.1", (2_000_000, 8_000_000)),
    ("gpt-4o", (2_500_000, 10_000_000)),
    ("gpt-6-astra", (10_000_000, 50_000_000)),
    ("astra", (8_000_000, 40_000_000)),
    ("gpt-6.1-terra", (1_000_000, 5_000_000)),
    ("gpt-6-luna", (100_000, 500_000)),
    ("gpt-6", (2_000_000, 10_000_000)),
    ("gpt-5.6-terra", (2_000_000, 12_000_000)),
    ("gpt-5.6-luna", (200_000, 1_200_000)),
    ("gpt-5.6", (5_000_000, 30_000_000)),
    ("gpt-5.5-pro", (30_000_000, 180_000_000)),
    ("gpt-5.5", (5_000_000, 30_000_000)),
    ("gpt-5.4-pro", (30_000_000, 180_000_000)),
    ("gpt-5.4-mini", (750_000, 4_500_000)),
    ("gpt-5.4-nano", (200_000, 1_250_000)),
    ("gpt-5.4", (2_500_000, 15_000_000)),
    ("gpt-5.2-pro", (21_000_000, 168_000_000)),
    ("gpt-5.2", (1_750_000, 14_000_000)),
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

/// A request whose whole prompt (cached part included) is longer than this many tokens is billed at a higher rate, in and out:
/// `(needle, tokens, input, output)`, the last two in tenths of the usual rate. First match wins; no row, no higher rate.
const LONG_PROMPT: &[(&str, u64, u64, u64)] = &[
    ("haiku-5-5", 100_000, 50, 50),
    ("gpt-5.4-mini", u64::MAX, 10, 10),
    ("gpt-5.4-nano", u64::MAX, 10, 10),
    ("gpt-5.4", 272_000, 20, 15),
    ("gpt-5.5", 272_000, 20, 15),
    ("gpt-5.6", 272_000, 20, 15),
    ("gpt-6", 272_000, 20, 15),
];

/// What a prompt-cache read costs as a share of the input rate, where it is not the usual one ([`cache_read_share`]).
const CACHE_READ: &[(&str, (u64, u64))] = &[
    ("opus-5-5", (1, 20)),
    ("opus-5-6", (1, 20)),
    ("sonnet-5-5", (1, 20)),
    ("sonnet-5-6", (1, 20)),
    ("fable-5-1", (1, 40)),
    ("fable-5-2", (1, 40)),
    ("mythos-5-1", (1, 40)),
    ("mythos-5-2", (1, 40)),
    ("gpt-4.1", (1, 4)),
    ("gpt-6.", (1, 20)),
    ("gpt-6", (1, 10)),
    ("gpt-5.2-pro", (1, 1)),
    ("gpt-5.4-pro", (1, 1)),
    ("gpt-5.5-pro", (1, 1)),
    ("gpt-5", (1, 10)),
];

/// The id as the tables spell it: lowercase, and `claude-opus-4.5` (as some gateways write it) read as `claude-opus-4-5`.
fn normal(model: &str) -> String {
    let m = model.to_ascii_lowercase();
    if m.contains("claude") { m.replace('.', "-") } else { m }
}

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
    rate_for_lower(&normal(model))
}

/// The table's rate for a model, or `None` when no family matches. [`rate_for`] never says "unknown" (it falls back); a joint-run
/// estimate (`crate::joint_run`) must show a pricing gap instead of a guessed charge.
pub fn known_rate(model: &str) -> Option<Rate> {
    let m = normal(model);
    TABLE.iter().find(|(needle, _)| matches_family(&m, needle)).map(|(_, r)| *r)
}

fn rate_for_lower(m: &str) -> Rate {
    TABLE.iter().find(|(needle, _)| matches_family(m, needle)).map(|(_, r)| *r).unwrap_or(FALLBACK)
}

/// The rate a request of `input` prompt tokens is billed at.
fn rate_at(m: &str, input: u64) -> Rate {
    let (rin, rout) = rate_for_lower(m);
    match LONG_PROMPT.iter().find(|(needle, ..)| m.contains(needle)) {
        Some((_, over, i, o)) if input > *over => (rin * i / 10, rout * o / 10),
        _ => (rin, rout),
    }
}

/// Prompt-cache reads are billed at a fraction of the input rate: (numerator, denominator).
fn cache_read_share(m: &str) -> (u64, u64) {
    let usual = if m.contains("claude") { (1, 10) } else { (1, 2) };
    CACHE_READ.iter().find(|(needle, _)| m.contains(needle)).map_or(usual, |(_, share)| *share)
}

/// Cost of a request in whole micro-USD, rounded up (a request is never free). `usage.input` is the whole prompt, of which
/// `cache_read` was served from the provider's cache at a discount and `cache_write` is billed at 125% on Anthropic models.
pub fn cost_micros(model: &str, usage: &Usage) -> i64 {
    let model = normal(model);
    let claude = model.contains("claude");
    let (rin, rout) = rate_at(&model, usage.input);
    let (n, d) = cache_read_share(&model);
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
        assert_eq!(rate_for("claude-sonnet-5-5"), (2_000_000, 10_000_000));
        assert_eq!(rate_for("claude-sonnet-4-6"), (3_000_000, 15_000_000));
        assert_eq!(rate_for("claude-opus-4-1"), (15_000_000, 75_000_000));
        assert_eq!(rate_for("claude-opus-4-20250514"), (15_000_000, 75_000_000), "the dated first Opus 4");
        assert_eq!(rate_for("anthropic.claude-opus-4-8-v1:0"), (5_000_000, 25_000_000));
        assert_eq!(rate_for("anthropic/claude-opus-4.5"), (5_000_000, 25_000_000), "a dot reads as a dash");
        assert_eq!(rate_for("claude-opus-5-6"), (4_000_000, 20_000_000));
        assert_eq!(rate_for("claude-haiku-5-5"), (100_000, 500_000));
        assert_eq!(rate_for("claude-fable-5-2"), (8_000_000, 40_000_000));
        assert_eq!(rate_for("gpt-6.1-sol"), (2_000_000, 10_000_000));
        assert_eq!(rate_for("gpt-6.3-astra"), (8_000_000, 40_000_000));
        assert_eq!(rate_for("gpt-5.1"), (1_250_000, 10_000_000));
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
        assert_eq!(cost_micros("claude-sonnet-4-6", &u(1000, 500)), 10_500);
        assert_eq!(cost_micros("claude-sonnet-4-6", &u(0, 0)), 0);
        assert_eq!(cost_micros("claude-sonnet-4-6", &u(1, 0)), 3, "$3/M: one token is 3 micro-USD");
        assert_eq!(cost_micros("gpt-4o-mini", &u(1, 0)), 1, "a fraction of a micro-dollar still rounds up to one");
    }

    #[test]
    fn cache_reads_are_discounted_and_writes_cost_a_premium() {
        let read = Usage { input: 1_000_000, cache_read: 1_000_000, ..Default::default() };
        assert_eq!(cost_micros("claude-sonnet-4-6", &read), 300_000, "10% of $3");
        let write = Usage { input: 1_000_000, cache_write: 1_000_000, ..Default::default() };
        assert_eq!(cost_micros("claude-sonnet-4-6", &write), 3_750_000, "125% of $3");
        let oai = Usage { input: 1_000_000, cache_read: 1_000_000, ..Default::default() };
        assert_eq!(cost_micros("gpt-4o", &oai), 1_250_000, "half of $2.50");
    }

    #[test]
    fn newer_models_read_their_cache_for_less() {
        let read = Usage { input: 100_000, cache_read: 100_000, ..Default::default() };
        assert_eq!(cost_micros("claude-opus-5-6", &read), 20_000, "5% of $4");
        assert_eq!(cost_micros("claude-fable-5-2", &read), 20_000, "2.5% of $8");
        assert_eq!(cost_micros("gpt-6.1-sol", &read), 10_000, "5% of $2");
        assert_eq!(cost_micros("gpt-5.4", &read), 25_000, "10% of $2.50");
        assert_eq!(cost_micros("gpt-4.1", &read), 50_000, "25% of $2");
        assert_eq!(cost_micros("gpt-5.4-pro", &read), 3_000_000, "no cached price is listed");
    }

    #[test]
    fn a_long_prompt_is_billed_at_its_higher_rate() {
        assert_eq!(cost_micros("claude-haiku-5-5", &u(100_000, 1000)), 10_500);
        assert_eq!(cost_micros("claude-haiku-5-5", &u(200_000, 1000)), 102_500, "$0.50 and $2.50 over 100k");
        assert_eq!(cost_micros("gpt-5.4", &u(300_000, 1000)), 1_522_500, "twice the input rate and half as much again for the output");
        assert_eq!(cost_micros("gpt-5.4-mini", &u(300_000, 0)), 225_000, "one rate");
    }
}
