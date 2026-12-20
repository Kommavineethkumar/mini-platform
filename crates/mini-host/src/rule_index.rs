//! Pre-indexed rule set for O(1) exact-action rule lookup, zero-rule fast exits,
//! and single-pass agent evaluation in `dispatch.rs`.

use crate::dispatch::glob_match;
use mini_contract::{Rule, RuleDecision};
use std::collections::HashMap;
use std::sync::Arc;

#[derive(Clone, Copy)]
pub(crate) struct RuleMeta {
    pub(crate) rank: (u8, usize, u8),
}

pub struct RuleIndex {
    pub rules: Arc<Vec<Rule>>,
    pub(crate) meta: Vec<RuleMeta>,
    /// True iff any live rule targets `user` with `Deny`. When false, `Actor::User | Actor::System` skips all rule scanning.
    pub(crate) has_user_deny: bool,
    /// True iff any live rule targets `any`. When false, `Actor::App` skips all rule scanning.
    pub(crate) has_app_rules: bool,
    /// Rules whose `action_pattern` has no `*` or `?`, grouped by exact pattern string.
    exact: HashMap<Box<str>, Vec<usize>>,
    /// Rules whose `action_pattern` contains `*` or `?`.
    wildcards: Vec<usize>,
}

#[inline]
fn specificity(pattern: &str) -> usize {
    pattern.chars().filter(|c| *c != '*').count()
}

#[inline]
fn decision_rank(d: RuleDecision) -> u8 {
    match d {
        RuleDecision::Deny => 3,
        RuleDecision::Ask => 2,
        RuleDecision::Allow => 1,
    }
}

impl RuleIndex {
    pub fn build(rules: Vec<Rule>) -> Self {
        let mut meta = Vec::with_capacity(rules.len());
        let mut has_user_deny = false;
        let mut has_app_rules = false;
        let mut exact: HashMap<Box<str>, Vec<usize>> = HashMap::new();
        let mut wildcards = Vec::new();

        for (i, r) in rules.iter().enumerate() {
            if r.actor_kind == "user" && r.decision == RuleDecision::Deny {
                has_user_deny = true;
            }
            if r.actor_kind == "any" {
                has_app_rules = true;
            }
            let rank = (
                r.source.starts_with("org:") as u8,
                specificity(&r.action_pattern) + usize::from(r.r#where != "*"),
                decision_rank(r.decision),
            );
            meta.push(RuleMeta { rank });
            if r.action_pattern.contains(['*', '?']) {
                wildcards.push(i);
            } else {
                exact.entry(r.action_pattern.as_str().into()).or_default().push(i);
            }
        }

        Self {
            rules: Arc::new(rules),
            meta,
            has_user_deny,
            has_app_rules,
            exact,
            wildcards,
        }
    }

    /// Visit every candidate rule index whose `action_pattern` matches `id` (exact matches first, then globs).
    #[inline]
    pub(crate) fn for_each_matching<'a, F: FnMut(usize, &'a Rule, (u8, usize, u8))>(&'a self, id: &str, mut visit: F) {
        if let Some(indices) = self.exact.get(id) {
            for &i in indices {
                visit(i, &self.rules[i], self.meta[i].rank);
            }
        }
        for &i in &self.wildcards {
            let r = &self.rules[i];
            if glob_match(&r.action_pattern, id) {
                visit(i, r, self.meta[i].rank);
            }
        }
    }
}
