// Replay (labs, app setting `labsReplay`): a rewind tells Trust. The hub's Earned leash "shortens it at once on a rewind",
// and CRITIQUE's "Rewinds feed trust, so Replay and the ledger finally touch": when the person takes a step back, a lasting
// yes that let that step run without asking should ask every time again. The host already does the shortening
// (TRUST-HOST.md Part 4, the capability op `actions.invoke/rewound`, which reads only this app's own calls and works out
// which line approved each step from its own activity rows); this is the Agent's side, which says which steps went back.
//
// Only steps that actually went back are named: files a take-back or rewind put back (by the action that changed them, in
// the run that changed them) and steps taken back through their apps. A step set aside but left as it is, a dry run, a
// step done outside Mini and a local agent's own report are never named. This only ever narrows what the Agent may do:
// the host can shorten a line or end its streak, never widen one. Pure apart from `reportRewound`, which calls what it is
// given and never throws.
import type { LeashRewoundBody } from "@mini/types";
import type { Conversation, FileSnapshot, Run } from "./types";

/** One step that went back: the run it ran in (the host's task) and its action. */
export interface RewoundStep {
  task: string;
  action: string;
}

/** What Trust did with a rewind: lines it made ask every time again, and lines whose streak it only ended. */
export interface LeashReport {
  shortened: number;
  touched: number;
  /**
   * The shortened lines as the ledger knows them (`rule:<id>`, `req:<id>`), in the host's order, at most `LEASH_LINES_MAX`:
   * the note's press opens the first in the Trust ledger. Only ids of the host's own form are kept.
   */
  lines: string[];
}

/** At most this many shortened lines are kept for the note's link. */
export const LEASH_LINES_MAX = 20;
/** A line id as the ledger knows it (ui/trustMark.ts reads the same form off activity rows). */
const LINE_ID = /^(rule|req):[A-Za-z0-9_.:-]{1,200}$/;

/** At most this many runs are reported for one press, and this many actions for each. */
export const LEASH_TASKS_MAX = 20;
export const LEASH_ACTIONS_MAX = 50;

const ACTION_ID = /^[a-z0-9][a-z0-9._-]{0,127}$/i;
const okTask = (t: string) => !!t.trim() && t.length <= 200;
const fileKey = (f: Pick<FileSnapshot, "app" | "id" | "path" | "action" | "at">) => `${f.app}\u0000${f.id ?? ""}\u0000${f.path ?? ""}\u0000${f.action}\u0000${f.at}`;

/**
 * The host's bodies for these steps: one per run, its actions in a stable order, each named once. Local agents' reports
 * (`local_agent.*`), anything that is not a plain action id and empty or over-long run ids are left out.
 */
export function rewoundBodies(steps: readonly RewoundStep[]): LeashRewoundBody[] {
  const byTask = new Map<string, Set<string>>();
  for (const s of steps) {
    if (!okTask(s.task) || !ACTION_ID.test(s.action) || s.action.startsWith("local_agent.")) continue;
    let set = byTask.get(s.task);
    if (!set) {
      if (byTask.size >= LEASH_TASKS_MAX) continue;
      set = new Set();
      byTask.set(s.task, set);
    }
    if (set.size < LEASH_ACTIONS_MAX) set.add(s.action);
  }
  return [...byTask].map(([task, actions]) => ({ task, actions: [...actions].sort() }));
}

/**
 * The steps behind the kept copies that were put back: each copy in `files` whose label is in `changed` (what the restore
 * reported as written), by the run whose checkpoint holds it and the action that changed it. A copy no checkpoint of the
 * chat holds is left out, so a run is never guessed.
 */
export function stepsOfFiles(conv: Conversation, files: readonly FileSnapshot[], changed: readonly string[], labelOf: (f: FileSnapshot) => string): RewoundStep[] {
  if (!changed.length || !files.length) return [];
  const went = new Set(changed);
  const runOf = new Map<string, string>();
  for (const cp of conv.checkpoints ?? []) for (const f of cp.files) if (!runOf.has(fileKey(f))) runOf.set(fileKey(f), cp.runId);
  const out: RewoundStep[] = [];
  for (const f of files) {
    if (!went.has(labelOf(f))) continue;
    const task = runOf.get(fileKey(f));
    if (task) out.push({ task, action: f.action });
  }
  return out;
}

/** The steps a take-back ran through their apps (`WorldStep` run and step ids), by the action each step called. */
export function stepsOfApps(runs: Readonly<Record<string, Run | undefined>>, done: readonly { scope: { step: { runId: string; stepId: string } } }[]): RewoundStep[] {
  const out: RewoundStep[] = [];
  for (const d of done) {
    const { runId, stepId } = d.scope.step;
    const step = runs[runId]?.steps.find((s) => s.id === stepId);
    if (step?.kind === "tool" && step.action && !step.simulated) out.push({ task: runId, action: step.action });
  }
  return out;
}

/**
 * Tell the host which steps went back (`call` is `actions.invoke/rewound`), one call per run. Undefined when there was
 * nothing to tell or every call failed (a host without the op, say): then nothing is said to the person. A failure never
 * stops or undoes the rewind itself.
 */
export async function reportRewound(call: (body: LeashRewoundBody) => Promise<unknown>, steps: readonly RewoundStep[]): Promise<LeashReport | undefined> {
  const bodies = rewoundBodies(steps);
  if (!bodies.length) return undefined;
  const shortened = new Set<string>();
  const touched = new Set<string>();
  let answered = 0;
  for (const body of bodies) {
    try {
      const r = (await call(body)) as { shortened?: unknown; touched?: unknown } | undefined;
      answered++;
      for (const l of Array.isArray(r?.shortened) ? r.shortened : []) if (typeof l === "string") shortened.add(l);
      for (const l of Array.isArray(r?.touched) ? r.touched : []) if (typeof l === "string" && !shortened.has(l)) touched.add(l);
    } catch {
      // The rewind stands either way; Trust is only not told about this run.
    }
  }
  if (!answered) return undefined;
  for (const l of shortened) touched.delete(l);
  const lines = [...shortened].filter((l) => LINE_ID.test(l)).slice(0, LEASH_LINES_MAX);
  return { shortened: shortened.size, touched: touched.size, lines };
}

/** Said before every press that takes steps back, beside its confirm. */
export const LEASH_BEFORE = "If a lasting yes let any of these steps run without asking, it asks every time again after this.";

/** The note's headline once Trust shortened lines, or undefined when it shortened none. */
export function leashHeadline(r: LeashReport | undefined): string | undefined {
  if (!r?.shortened) return undefined;
  return r.shortened === 1 ? "A lasting yes now asks every time again" : `${r.shortened} lasting yeses now ask every time again`;
}

/** The note's second line. */
export function leashSub(r: Pick<LeashReport, "shortened"> & Partial<Pick<LeashReport, "lines">>): string {
  const one = r.shortened === 1;
  const first = `${one ? "It" : "They"} let a step you took back run without asking. Undo does not change this`;
  // With a line to open, the note's own button leads there; otherwise it says where to look.
  return leashLedgerParams({ lines: r.lines ?? [] }) ? `${first}.` : `${first}; you can see ${one ? "it" : "them"} in What you've allowed in Settings.`;
}

/**
 * Where the note's press leads: Settings, Agent and access, the Trust ledger with the first shortened line opened (the same
 * place a step's "Allowed by your yes" mark opens, `ledgerParams` in ui/trustMark.ts). Undefined when the host named no line
 * the ledger could find, so the note offers no press. Opening the ledger changes nothing: forgiving the rewind or
 * renewing the yes stays the person's own press there.
 */
export function leashLedgerParams(r: Pick<LeashReport, "lines"> | undefined): { section: "agent"; row: "trust"; line: string } | undefined {
  const line = r?.lines?.find((l) => LINE_ID.test(l));
  return line ? { section: "agent", row: "trust", line } : undefined;
}

/** The note's button: the ledger opens at the one line, or at the first of several (each shows its rewind there). */
export const leashOpenLabel = (r: Pick<LeashReport, "shortened">): string => (r.shortened === 1 ? "Show it in What you've allowed" : "Show them in What you've allowed");
