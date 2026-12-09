// The mark left after a permission (TRUST-SPEC.md 5.9, spec step 13). A step the host let run under a lasting yes in the
// Trust ledger never had a card, so the thread marks it instead: "Allowed by your yes", and a press opens that line in
// Settings. The host names the line on the call's own `action.invoke` activity row (`approvedBy: "rule:<id>"`, or
// `trustLine: "req:<id>"` for a task yes, TRUST-HOST.md); the Agent never works this out itself, and a step the person was
// asked about (it has a request) gets no mark, since the card was the permission.
import type { ActivityEvent } from "@mini/types";
import { useEffect, useState } from "preact/hooks";
import type { Step } from "../core/types";

/** The line a step ran under: its id as the ledger knows it, and whether it was a task yes. */
export interface TrustMark { line: string; task: boolean }

const LINE_ID = /^(rule|req):[A-Za-z0-9_.:-]{1,200}$/;

/** The line that let a call run without a card, read off its `action.invoke` row. A once-yes's request id is not a line. */
export function lineOfRow(e: Pick<ActivityEvent, "kind" | "detail">): TrustMark | undefined {
  if (e.kind !== "action.invoke" || !e.detail || typeof e.detail !== "object") return undefined;
  const d = e.detail as { approvedBy?: unknown; trustLine?: unknown };
  if (typeof d.approvedBy === "string" && d.approvedBy.startsWith("rule:") && LINE_ID.test(d.approvedBy)) return { line: d.approvedBy, task: false };
  if (typeof d.trustLine === "string" && d.trustLine.startsWith("req:") && LINE_ID.test(d.trustLine)) return { line: d.trustLine, task: true };
  return undefined;
}

/** A step that may carry the mark: a call the host ran, with its invocation id, that nobody was asked about. */
export const markable = (s: Step): boolean =>
  s.kind === "tool" && s.status === "ok" && !!s.invocation && !s.request && !s.simulated && !s.virtual;

/** Each markable step's line, from the run's activity rows (matched on the host's invocation id). */
export function marksFor(steps: readonly Step[], events: readonly Pick<ActivityEvent, "kind" | "detail">[]): Map<string, TrustMark> {
  const byInvocation = new Map<string, TrustMark>();
  for (const e of events) {
    const inv = (e.detail as { invocation?: unknown } | undefined)?.invocation;
    const m = typeof inv === "string" && inv ? lineOfRow(e) : undefined;
    if (m) byInvocation.set(inv as string, m);
  }
  const out = new Map<string, TrustMark>();
  for (const s of steps) {
    const m = markable(s) && s.invocation ? byInvocation.get(s.invocation) : undefined;
    if (m) out.set(s.id, m);
  }
  return out;
}

/** The mark's words. The ledger, one press away, has the date and the place. */
export const markWords = (m: TrustMark): string => (m.task ? "Allowed by your yes for this task" : "Allowed by your yes");

/** Where the mark leads: Settings, Agent and access, the ledger, with the line opened (TrustLedger's `focusLine`). */
export const ledgerParams = (m: TrustMark) => ({ section: "agent", row: "trust", line: m.line });

type Activity = { list(q: { actor?: string; limit?: number }): Promise<ActivityEvent[]> };

/** Rows already read, per run, with the invocations they were read for (a finished run is read once). */
const seen = new Map<string, { key: string; events: Pick<ActivityEvent, "kind" | "detail">[] }>();
const SEEN_MAX = 200;

/** Forget what was read (tests). */
export const forgetMarks = () => seen.clear();

/**
 * The marks of a run's steps. Reads the run's activity rows only when a step may carry a mark, and again only when a new
 * one appears. A row the host has not written yet is looked for once more, a moment later.
 */
export function useTrustMarks(activity: Activity | undefined, runId: string | undefined, steps: readonly Step[]): Map<string, TrustMark> {
  const wanted = steps.filter(markable).map((s) => s.invocation ?? "");
  const key = wanted.join(",");
  const [events, setEvents] = useState<{ of: string; rows: Pick<ActivityEvent, "kind" | "detail">[] } | null>(() => {
    const kept = runId ? seen.get(runId) : undefined;
    return kept && runId && kept.key === key ? { of: runId, rows: kept.events } : null;
  });
  useEffect(() => {
    if (!activity || !runId || !key) return;
    const kept = seen.get(runId);
    if (kept && kept.key === key) { setEvents({ of: runId, rows: kept.events }); return; }
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async (again: boolean) => {
      let rows: ActivityEvent[];
      try { rows = await activity.list({ actor: `agent:${runId}`, limit: 200 }); } catch { return; }
      if (!alive) return;
      const found = new Set(rows.map((e) => (e.detail as { invocation?: unknown } | undefined)?.invocation));
      const missing = wanted.some((inv) => !found.has(inv));
      const kept = rows.filter((e) => e.kind === "action.invoke").map((e) => ({ kind: e.kind, detail: e.detail }));
      if (!missing) {
        const oldest = seen.keys().next().value;
        if (seen.size >= SEEN_MAX && oldest !== undefined) seen.delete(oldest);
        seen.set(runId, { key, events: kept });
      }
      setEvents({ of: runId, rows: kept });
      if (missing && !again) timer = setTimeout(() => void read(true), 1500);
    };
    void read(false);
    return () => { alive = false; clearTimeout(timer); };
  }, [activity, runId, key]);
  return events && events.of === runId ? marksFor(steps, events.rows) : new Map();
}
