// Labs: While you were away (app setting `labsAwayRecap`, off by default; Settings › Labs). When a run's view comes back
// after it was hidden for a while, one card says what the run did meanwhile: where it stands now, the steps it took and
// what else moved. Step titles are shown with card and account numbers masked, as the run view shows them. This file is the pure part: a snapshot taken when the view goes away, and the recap read against it.
// AwayRecap.tsx follows the switch and the view. Nothing here is stored or sent.
import type { Run, RunStatus } from "../core/types";
import { dollars } from "./costSplitModel";
import { stepTitleMasked } from "./numbersShown";
import { spoken } from "./timeSplitModel";

export const AWAY_RECAP_SETTING = "labsAwayRecap";

export const awayRecapOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[AWAY_RECAP_SETTING] === true;

/** How long the view must have been away before a recap is worth a card. */
export const AWAY_MIN_MS = 20_000;
/** How many new steps the card names; the rest are counted. */
export const AWAY_ROWS = 4;

/** What the run looked like when its view went away. */
export interface AwaySnapshot {
  at: number;
  status: RunStatus;
  steps: readonly string[];
  todoDone: number;
  files: number;
  usd?: number;
}

export interface AwayRow { id: string; title: string; status: string }

export interface AwayRecap {
  /** How long the view was away, spoken ("6m 12s"). */
  away: string;
  /** Where the run stands now, one sentence. */
  head: string;
  rows: AwayRow[];
  /** New steps beyond the rows named. */
  more: number;
  /** Other things that moved: checklist items done, files written, money spent. */
  extras: string[];
  /** The run waits on the person now. */
  waiting: boolean;
}

type RunLike = Pick<Run, "status" | "steps" | "todo" | "files" | "cost" | "reason">;

const toolSteps = (run: Pick<Run, "steps">) => run.steps.filter((s) => s.kind === "tool");
const todoDone = (run: Pick<Run, "todo">) => (run.todo ?? []).filter((i) => i.status === "done").length;

export function awaySnapshot(run: RunLike, at: number): AwaySnapshot {
  return {
    at,
    status: run.status,
    steps: toolSteps(run).map((s) => s.id),
    todoDone: todoDone(run),
    files: run.files?.length ?? 0,
    ...(run.cost && !run.cost.unpriced ? { usd: run.cost.usd } : {}),
  };
}

function headFor(run: RunLike, before: RunStatus): string {
  switch (run.status) {
    case "done": return run.reason === "max_steps" ? "The run stopped at its step limit." : "The run finished.";
    case "waiting": return "The run is waiting for you.";
    case "stopped": return "The run stopped.";
    case "error": return "The run ran into an error.";
    case "interrupted": return "The run was interrupted.";
    default: return before === "waiting" ? "The run got its answer and kept going." : "The run kept working.";
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * What the run did while its view was away, or null when the view was away too briefly or nothing moved. `now` is when the
 * view came back.
 */
export function awayRecap(snap: AwaySnapshot, run: RunLike, now: number, minMs = AWAY_MIN_MS): AwayRecap | null {
  if (now - snap.at < minMs) return null;
  const seen = new Set(snap.steps);
  const fresh = toolSteps(run).filter((s) => !seen.has(s.id));
  const done = Math.max(0, todoDone(run) - snap.todoDone);
  const files = Math.max(0, (run.files?.length ?? 0) - snap.files);
  const spent = snap.usd !== undefined && run.cost && !run.cost.unpriced ? run.cost.usd - snap.usd : 0;
  if (!fresh.length && run.status === snap.status && !done && !files) return null;
  const extras: string[] = [];
  if (done) extras.push(`${plural(done, "checklist item", "checklist items")} done`);
  if (files) extras.push(`${plural(files, "file", "files")} written`);
  if (spent >= 0.01) extras.push(`${dollars(spent)} spent`);
  const rows = fresh.slice(0, AWAY_ROWS).map((s) => ({ id: s.id, title: stepTitleMasked(s) || s.action || "A step", status: s.status }));
  return {
    away: spoken(now - snap.at),
    head: headFor(run, snap.status),
    rows,
    more: Math.max(0, fresh.length - rows.length),
    extras,
    waiting: run.status === "waiting",
  };
}

/** The card's one-line summary, for its label and for anyone who hears rather than reads it. */
export function awayWords(r: AwayRecap): string {
  const steps = r.rows.length + r.more;
  const parts = [steps ? plural(steps, "new step", "new steps") : "", ...r.extras].filter(Boolean);
  return `While you were away (${r.away}): ${r.head}${parts.length ? ` ${parts.join(", ")}.` : ""}`;
}

const STEP_WORDS: Record<string, string> = { running: "going", waiting: "waiting for you", denied: "declined", error: "failed", stopped: "stopped" };

/** A row's status in words; an ordinary finished step says nothing. */
export const stepWord = (status: string): string => STEP_WORDS[status] ?? "";
