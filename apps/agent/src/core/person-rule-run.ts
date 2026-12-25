// The person's rules in a run: read once when it starts, put in front of the agent, asked about every call by the gate
// (gate.ts), and noted when one was used. Helpers get their parent's (`AgentHooks.rules`), so one list holds for the whole job.
import { HOOK_LOG_KEY, withEntry, type HookLogEntry, type HookOutcome } from "./hook-log";
import { boundedHook } from "./hooks";
import { judgeCall, outcomeOf, type RuledCall } from "./person-rule-check";
import { countUse, loadRules, rulesNamed, type PersonRule, type RuleOutcome } from "./person-rules";
import { DEVICE_TZ_KEY } from "./run-health-records";
import { updateKv } from "./store";
import type { AgentPlatform, Run } from "./types";

const NOTE_WAIT_MS = 1_000;
export const RULES_UNREADABLE = "Mini could not read your rules, so this task only looks and changes nothing. Try again, or open Your rules.";

export interface RuleGuard {
  /** The rules that are on. */
  rules: readonly PersonRule[];
  /** They could not be read: only what changes nothing goes ahead. */
  broken?: true;
  judge(call: RuledCall, run: Run): Promise<{ rule: string; then: "stop" | "ask"; reason: string } | undefined>;
  /** The rules an answer says it kept to. */
  followed(answer: string, run: Run): Promise<void>;
}

async function windowOffset(p: Pick<AgentPlatform, "store">): Promise<number | undefined> {
  const v = await p.store.get<unknown>(DEVICE_TZ_KEY).catch(() => undefined);
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

export async function openRules(p: Pick<AgentPlatform, "store" | "personStore" | "now">, o: { tzOffsetMinutes?: number; /** A trial run leaves no trace. */ quiet?: boolean } = {}): Promise<RuleGuard | undefined> {
  const now = () => p.now?.() ?? Date.now();
  let rules: PersonRule[];
  try {
    rules = (await loadRules(p)).filter((r) => r.on);
  } catch {
    return { rules: [], broken: true, followed: async () => {}, judge: async (call) => (call.risk === "read" ? undefined : { rule: "", then: "stop", reason: RULES_UNREADABLE }) };
  }
  if (!rules.length) return undefined;
  const known = rules.map((r) => r.id);
  // A run nobody watches does not say the person's clock: what their own window last said counts, not the clock of where it runs.
  const tzOffsetMinutes = o.tzOffsetMinutes ?? (rules.some((r) => r.check?.when) ? await windowOffset(p) : undefined);
  // One note at a time: two helpers stopped at once must both be counted.
  let writing: Promise<unknown> = Promise.resolve();
  const note = (rule: PersonRule, did: RuleOutcome, run: Run, action?: string) => {
    if (o.quiet) return Promise.resolve();
    const at = now();
    const entry: HookLogEntry = {
      id: `hl_${at.toString(36)}_${Math.random().toString(36).slice(2, 10)}`, at, hook: rule.id, rule: true, source: "user", event: did === "followed" ? "Stop" : "PreToolUse", outcome: did satisfies HookOutcome,
      ...(action ? { action } : {}), ...(run.conversationId ? { conversationId: run.conversationId } : {}), runId: run.id,
    };
    writing = writing.then(async () => {
      await updateKv<unknown>(p.store, HOOK_LOG_KEY, (log) => withEntry(log, entry)).catch(() => undefined);
      await countUse(p, rule.id, did, at, known).catch(() => undefined);
    });
    // Notes only observe: slow or failing storage never changes what a rule decided.
    return boundedHook(() => writing, undefined, NOTE_WAIT_MS).then(() => undefined, () => undefined);
  };
  return {
    rules,
    async judge(call, run) {
      const hit = judgeCall(rules, call, { now: now(), ...(tzOffsetMinutes === undefined ? {} : { tzOffsetMinutes }) });
      if (!hit) return undefined;
      await note(hit.rule, outcomeOf(hit), run, call.action);
      return { rule: hit.rule.id, then: hit.then, reason: hit.reason };
    },
    async followed(answer, run) {
      for (const r of rulesNamed(answer, rules)) await note(r, "followed", run);
    },
  };
}
