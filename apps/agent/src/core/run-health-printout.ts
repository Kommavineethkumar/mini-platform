// Run-health printout: which rules fired on the newest runs, so the owner can judge false alarms before any UI exists.
// Ids, run ids, tool names, error classes and counts only; the type has no text field and stored values are re-checked.
import type { SignalId, SignalLevel } from "./run-health";
import { backfillStamps, readIssues, runStampKey } from "./run-health-store";
import type { IssueState } from "./run-health-issues";
import type { AgentStore } from "./store";
import type { KvStore } from "./types";

export interface PrintoutRule { id: SignalId; level: SignalLevel | null; runs: number; sample: Array<{ runId: string; subject: string; key?: string }> }
export interface Printout {
  generatedAt: number; considered: number;
  cleanLooking: number;
  rules: PrintoutRule[];
  openIssues: Array<{ fp: string; state: IssueState; count: number; cameBack?: true }>;
  flagged: Array<{ id: SignalId; cleanLookingRunsHit: number }>;
}

/** "More than a handful" of ~200 clean-looking runs. */
export const PRINTOUT_GATE = 5;
const SAMPLE_MAX = 5;
const LIMIT_MAX = 200;
const KEY_MAX = 64;

/** Declaration order of `SignalId`; `Record` makes the compiler flag a missing id. */
const SIGNAL_IDS: Record<SignalId, true> = {
  run_failed: true, stopped_by_limit: true, empty_answer: true, repeated_tool_error: true, retry_storm: true,
  high_tool_error_rate: true, no_progress_loop: true, circuit_opened: true, undelivered_handoff: true,
  unknown_outcome: true, cost_spike: true, slow_run: true, broken_tool_across_runs: true,
  used_fallback_model: true, escalated: true, guard_tripped: true, finished_clean: true,
};
const ORDER = Object.keys(SIGNAL_IDS) as SignalId[];

interface Seen { runId: string; subject: string; done: boolean; hits: Array<{ id: SignalId; level: SignalLevel | null; key?: string }> }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A stored stamp may be missing or malformed: anything that is not an object with a string `runId` and an array `signals` is skipped. */
function seenOf(stamp: unknown): Seen | undefined {
  if (!isRecord(stamp) || typeof stamp.runId !== "string" || !Array.isArray(stamp.signals)) return undefined;
  const hits: Seen["hits"] = [];
  for (const h of stamp.signals as unknown[]) {
    if (!isRecord(h) || typeof h.id !== "string" || !Object.hasOwn(SIGNAL_IDS, h.id)) continue;
    const level: SignalLevel | null = h.level === "bad" || h.level === "info" ? h.level : null;
    hits.push(typeof h.key === "string" ? { id: h.id as SignalId, level, key: h.key.slice(0, KEY_MAX) } : { id: h.id as SignalId, level });
  }
  return { runId: stamp.runId, subject: typeof stamp.subject === "string" ? stamp.subject : "", done: stamp.status === "done", hits };
}

export async function buildPrintout(store: AgentStore, kv: KvStore, opts: { limit?: number; now?: () => number } = {}): Promise<Printout> {
  const now = opts.now ?? Date.now;
  const n = typeof opts.limit === "number" && Number.isFinite(opts.limit) ? Math.floor(opts.limit) : LIMIT_MAX;
  const limit = Math.max(1, Math.min(LIMIT_MAX, n));
  const out: Printout = { generatedAt: now(), considered: 0, cleanLooking: 0, rules: [], openIssues: [], flagged: [] };

  const seen: Seen[] = [];
  try {
    await backfillStamps(store, kv, { limit, now });
    const ids = (await store.listRuns()).sort((a, b) => b.startedAt - a.startedAt).slice(0, limit).map((r) => r.id);
    for (const id of ids) {
      try {
        const s = seenOf(await kv.get<unknown>(runStampKey(id)));
        if (s) seen.push(s);
      } catch {
        // An unreadable stamp is not counted.
      }
    }
  } catch {
    // A store that cannot list runs gives an empty printout.
  }

  const rules = new Map<SignalId, PrintoutRule>();
  const gated = new Map<SignalId, number>();
  for (const s of seen) {
    out.considered += 1;
    const bad = s.hits.filter((h) => h.level === "bad");
    if (s.done && bad.length === 0) out.cleanLooking += 1;
    const fired = new Set<SignalId>();
    for (const h of s.hits) {
      let rule = rules.get(h.id);
      if (!rule) { rule = { id: h.id, level: h.level, runs: 0, sample: [] }; rules.set(h.id, rule); }
      if (fired.has(h.id)) continue;
      fired.add(h.id);
      rule.runs += 1;
      if (rule.sample.length < SAMPLE_MAX) rule.sample.push(h.key === undefined ? { runId: s.runId, subject: s.subject } : { runId: s.runId, subject: s.subject, key: h.key });
      // Clean-looking for a rule: status done and no bad hit besides that rule's own.
      if (s.done && !bad.some((b) => b.id !== h.id)) gated.set(h.id, (gated.get(h.id) ?? 0) + 1);
    }
  }
  out.rules = ORDER.flatMap((id) => rules.get(id) ?? []);
  out.flagged = ORDER.flatMap((id) => {
    const cleanLookingRunsHit = gated.get(id) ?? 0;
    return id !== "finished_clean" && cleanLookingRunsHit > PRINTOUT_GATE ? [{ id, cleanLookingRunsHit }] : [];
  });

  const book = await readIssues(kv);
  out.openIssues = book.issues.filter((i) => i.state === "open").map((i) => (i.cameBack === true ? { fp: i.fp, state: i.state, count: i.count, cameBack: true as const } : { fp: i.fp, state: i.state, count: i.count }));
  return out;
}
