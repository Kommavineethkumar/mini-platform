//! Pre-indexed, actor-partitioned rule set for O(1) exact and prefix-glob action lookup,
//! zero-rule fast exits, and single-pass agent evaluation in `dispatch.rs`.

use crate::dispatch::glob_match;
use crate::state::FxHashMap;
use mini_contract::{Rule, RuleDecision};
use std::sync::Arc;

#[derive(Clone, Copy)]
pub(crate) struct RuleMeta {
    pub(crate) rank: (u8, usize, u8),
}

/// One actor bucket (`user`, `app`/`any`, `agent`+`any`, `external`+`any`).
#[derive(Default)]
struct ActorBucket {
    /// Rules whose `action_pattern` has no `*` or `?`, keyed by exact pattern.
    exact: FxHashMap<Box<str>, Vec<usize>>,
    /// Prefix-glob rules (`foo.*` or `foo.bar.*`) indexed by their leading segment before the first `.`
    /// so `app42.*` is never tested against `notes.save.v1` — O(1) even with thousands of namespace wildcards.
    prefix_by_head: FxHashMap<Box<str>, Vec<(Box<str>, usize)>>,
    /// Catch-all `"*"` rules (always match any action id without running `glob_match`).
    match_all: Vec<usize>,
    /// Remaining arbitrary globs (e.g. `*foo*`, `a?b`).
    other_globs: Vec<usize>,
}

impl ActorBucket {
    fn insert(&mut self, i: usize, pattern: &str) {
        if pattern == "*" {
            self.match_all.push(i);
            return;
        }
        if !pattern.contains(['*', '?']) {
            self.exact.entry(pattern.into()).or_default().push(i);
            return;
        }
        // Single trailing `*` with a non-empty literal prefix containing `.` (e.g. `notes.*`, `cap:host.fs.*`):
        if let Some(prefix) = pattern.strip_suffix('*') {
            if !prefix.is_empty() && !prefix.contains(['*', '?']) {
                if let Some((head, _)) = prefix.split_once('.') {
                    if !head.is_empty() {
                        self.prefix_by_head
                            .entry(head.into())
                            .or_default()
                            .push((prefix.into(), i));
                        return;
                    }
                }
            }
        }
        self.other_globs.push(i);
    }

    #[inline]
    fn is_empty(&self) -> bool {
        self.exact.is_empty()
            && self.prefix_by_head.is_empty()
            && self.match_all.is_empty()
            && self.other_globs.is_empty()
    }

    #[inline]
    fn for_each_matching<'a, F: FnMut(usize, &'a Rule, (u8, usize, u8))>(
        &self,
        rules: &'a [Rule],
        meta: &[RuleMeta],
        id: &str,
        mut visit: F,
    ) {
        if let Some(indices) = self.exact.get(id) {
            for &i in indices {
                visit(i, &rules[i], meta[i].rank);
            }
        }
        if !self.prefix_by_head.is_empty() {
            if let Some((head, _)) = id.split_once('.') {
                if let Some(list) = self.prefix_by_head.get(head) {
                    for (prefix, i) in list {
                        if id.starts_with(prefix.as_ref()) {
                            visit(*i, &rules[*i], meta[*i].rank);
                        }
                    }
                }
            }
        }
        for &i in &self.match_all {
            visit(i, &rules[i], meta[i].rank);
        }
        for &i in &self.other_globs {
            let r = &rules[i];
            if glob_match(&r.action_pattern, id) {
                visit(i, r, meta[i].rank);
            }
        }
    }
}

pub struct RuleIndex {
    pub rules: Arc<Vec<Rule>>,
    meta: Vec<RuleMeta>,
    /// True iff any live rule targets `user` with `Deny`.
    pub(crate) has_user_deny: bool,
    /// True iff any live rule targets `any`.
    pub(crate) has_app_rules: bool,
    user_bucket: ActorBucket,
    app_bucket: ActorBucket,
    agent_bucket: ActorBucket,
    external_bucket: ActorBucket,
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
        let mut user_bucket = ActorBucket::default();
        let mut app_bucket = ActorBucket::default();
        let mut agent_bucket = ActorBucket::default();
        let mut external_bucket = ActorBucket::default();

        for (i, r) in rules.iter().enumerate() {
            let rank = (
                r.source.starts_with("org:") as u8,
                specificity(&r.action_pattern) + usize::from(r.r#where != "*"),
                decision_rank(r.decision),
            );
            meta.push(RuleMeta { rank });
            match r.actor_kind.as_str() {
                "user" => {
                    if r.decision == RuleDecision::Deny {
                        has_user_deny = true;
                    }
                    user_bucket.insert(i, &r.action_pattern);
                }
                "any" => {
                    app_bucket.insert(i, &r.action_pattern);
                    agent_bucket.insert(i, &r.action_pattern);
                    external_bucket.insert(i, &r.action_pattern);
                }
                "agent" => {
                    agent_bucket.insert(i, &r.action_pattern);
                }
                "external" => {
                    external_bucket.insert(i, &r.action_pattern);
                }
                _ => {}
            }
        }

        let has_app_rules = !app_bucket.is_empty();
        Self {
            rules: Arc::new(rules),
            meta,
            has_user_deny,
            has_app_rules,
            user_bucket,
            app_bucket,
            agent_bucket,
            external_bucket,
        }
    }

    /// Visit candidate rules for a specific actor bucket (`"user"`, `"app"`, `"agent"`, `"external"`).
    #[inline]
    pub(crate) fn for_each_matching_actor<'a, F: FnMut(usize, &'a Rule, (u8, usize, u8))>(
        &'a self,
        bucket: &str,
        id: &str,
        visit: F,
    ) {
        let b = match bucket {
            "user" => &self.user_bucket,
            "app" | "any" => &self.app_bucket,
            "agent" => &self.agent_bucket,
            "external" => &self.external_bucket,
            _ => return,
        };
        b.for_each_matching(&self.rules, &self.meta, id, visit);
    }
}
