// AGT-02, ask and watch a run (docs/design/mini-vision/agent.html#flow=AGT-02): the two lines a run gives outside its step list.
//   - The sidebar's live run row names the step the run is on ("Comparing 212 rows…"), the same step title the step list
//     shows and the island carries (platform/common.ts `islandText`), shortened to fit; "Working…" when none is known.
//   - The footer under a finished run says how many steps it took, how long, and what it changed ("4 steps · 3s · nothing
//     changed on your computer"), from what the run already records: the files, notes and other items it wrote (`Run.files`,
//     told apart by their record: a path is a file, a `notes.*` record a note, anything else an item), the tabs it opened, the
//     messages it sent, actions on pages, memories it saved and any other write. "Nothing changed" only when the record shows none and nothing
//     in it is unknown (a local agent's own work, a write whose effect is not known, a sub-task whose record is not here).
// Pure, tested (test/run-summary.test.ts).
import { cardLine, runMayShare } from "../../core/run-card";
import type { Run, Step } from "../../core/types";

/** The longest step title the sidebar's live row carries, ellipsis included. */
export const LIVE_STEP_MAX = 48;
/** The sidebar's live row when no step is known. */
export const WORKING = "Working…";

type LiveRun = Pick<Run, "status" | "steps" | "context" | "origin"> & Partial<Pick<Run, "triggerSource" | "parentRunId">>;

/**
 * The step a running run is on, as its sidebar row says it: the newest tool step while it runs (between steps the run is
 * working out the next one, so none is known). Only for a run the person started (not a bot's trigger, a webhook, a handoff
 * or a sub-agent) that may share what it does (`runMayShare`: not walled in a Room, a private tab or Incognito).
 */
export function liveStepTitle(run: LiveRun | undefined): string | undefined {
  if (run?.status !== "running" || run.origin !== "ui" || run.triggerSource || run.parentRunId) return undefined;
  const last = [...run.steps].reverse().find((s) => s.kind === "tool");
  if (last?.status !== "running" || !runMayShare(run)) return undefined;
  const t = cardLine(last.title, LIVE_STEP_MAX);
  if (!t) return undefined;
  return t.endsWith("…") ? t : `${t}…`;
}

/** The sidebar's live run row title for a running run: its step, else "Working…". */
export const liveRowTitle = (run: LiveRun | undefined): string => liveStepTitle(run) ?? WORKING;

// ---------------------------------------------------------------- what a run changed

export interface RunChanges {
  /** Files at a path (Editor writes) the run created or replaced, each counted once. */
  files: number;
  /** Notes it created or replaced, each counted once. */
  notes: number;
  /** Other things it made in an app (`x.create.v1` outside Notes), each counted once. */
  items: number;
  /** Tabs it opened. */
  tabs: number;
  /** Messages it sent or posted. */
  messages: number;
  /** Clicks, typing and other actions on a page (a form may have been sent). */
  pageActions: number;
  /** Memories it saved (proposals waiting for the person are not saved). */
  memories: number;
  /** Any other write that took effect. */
  other: number;
  /** Something in the record may have changed things that are not counted above. */
  unsure: boolean;
}

type ChangeRun = Pick<Run, "steps"> & Partial<Pick<Run, "files" | "id" | "memory">>;
type WrittenKind = "files" | "notes" | "items";

/** What a written record is: a path is a file, a Notes record a note, anything else made in an app an item. */
const writtenKind = (f: NonNullable<Run["files"]>[number]): WrittenKind =>
  f.path ? "files" : /^notes\./.test(f.action) ? "notes" : "items";

const TAB_OPEN = /^browser\.(open|tab\.new)\.v\d+$/;
/** Moving a page the run already has does not change anything of the person's. */
const PAGE_MOVE = /^browser\.(navigate|scroll|hover|wait_for)\.v\d+$/;
const WRITES = new Set(["write_local", "write_external", "send_publish", "destructive", "credential"]);

/** The sub-agent runs a step started. */
const subRunsOf = (s: Step) => [s.subRunId, ...(s.children ?? []).map((k) => k.subRunId)].filter((x): x is string => !!x);

/** What a run and the sub-agent runs it started changed, from their records. `runs` looks the sub-agent runs up. */
export function runChanges(run: ChangeRun, runs: Readonly<Record<string, ChangeRun | undefined>> = {}): RunChanges {
  const out: RunChanges = { files: 0, notes: 0, items: 0, tabs: 0, messages: 0, pageActions: 0, memories: 0, other: 0, unsure: false };
  const fileKeys = new Map<string, WrittenKind>();
  const seen = new Set<string>();
  const visit = (r: ChangeRun) => {
    if (r.id) { if (seen.has(r.id)) return; seen.add(r.id); }
    const fileActions = new Set<string>();
    out.memories += Math.max(0, r.memory?.saved ?? 0);
    for (const f of r.files ?? []) {
      fileActions.add(f.action);
      fileKeys.set(`${f.app}\u0000${f.id ?? ""}\u0000${f.path ?? ""}\u0000${f.id || f.path ? "" : f.title ?? ""}`, writtenKind(f));
    }
    for (const s of r.steps) {
      for (const id of subRunsOf(s)) {
        const sub = runs[id];
        if (sub) visit(sub);
        else out.unsure = true;
      }
      if (s.kind === "model") continue;
      if (s.simulated || s.blocked || s.takenBack) continue;
      // A local agent works with its own access; stopped also covers calls that never reported their outcome.
      if (s.kind === "agent") { if (s.risk !== "read" && (s.status === "ok" || s.status === "running" || s.status === "stopped")) out.unsure = true; continue; }
      if (s.virtual || !s.action) continue;
      const action = s.action;
      const writes = !!s.risk && WRITES.has(s.risk);
      // A write cut off part way (the run ended while it ran, or it was stopped) may have taken effect.
      if (s.status !== "ok") { if (writes && (s.status === "running" || s.status === "stopped")) out.unsure = true; continue; }
      const opensTab = TAB_OPEN.test(action);
      // The action started, but its effect is not known. Do not add it to any confirmed count.
      if (s.unsettled) { if (writes || opensTab) out.unsure = true; continue; }
      // Its app says that nothing changed.
      if (s.check?.state === "nothing") continue;
      if (opensTab) { out.tabs++; continue; }
      if (!writes) continue;
      if (s.risk === "send_publish") { out.messages++; continue; }
      if (fileActions.has(action)) continue;
      if (action.startsWith("browser.")) { if (!PAGE_MOVE.test(action)) out.pageActions++; continue; }
      out.other++;
    }
  };
  visit(run);
  for (const kind of fileKeys.values()) out[kind]++;
  return out;
}

const NOTHING = "Nothing changed on your computer";
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "a", "a and b", "a, b and c". */
const andList = (xs: string[]) => xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;

/**
 * "2 files written, 1 tab opened", "1 note written", "1 file and 1 note written", "6 actions on pages", "Nothing changed on
 * your computer", or, when the record is not complete, that it is not ("Some changes may not be listed", or "…, some may not be
 * listed" after what is known).
 */
export function changesLine(c: RunChanges): string {
  const written = [c.files ? count(c.files, "file") : "", c.notes ? count(c.notes, "note") : "", c.items ? count(c.items, "item") : ""].filter(Boolean);
  const parts = [
    written.length ? `${andList(written)} written` : "",
    c.tabs ? `${count(c.tabs, "tab")} opened` : "",
    c.messages ? `${count(c.messages, "message")} sent` : "",
    c.pageActions ? count(c.pageActions, "action on a page", "actions on pages") : "",
    c.memories ? `${count(c.memories, "memory", "memories")} saved` : "",
    c.other ? count(c.other, "other change") : "",
  ].filter(Boolean);
  if (!parts.length) return c.unsure ? "Some changes may not be listed" : NOTHING;
  return `${parts.join(", ")}${c.unsure ? ", some may not be listed" : ""}`;
}

/** From this many waits on, the words say that Mini is still at it: the first ones pass in a few seconds. */
const LONG_WAIT = 3;

/**
 * What a running run says while its model call is tried again after a failed one, or nothing when it is not: the last
 * recorded try follows a failed one, and nothing has come back or been done since it began.
 */
export function retryWords(run: Pick<Run, "attempts" | "steps">): string | undefined {
  const last = run.attempts?.at(-1);
  const before = run.attempts?.at(-2);
  if (!last || last.endedAt !== undefined || !before?.error) return undefined;
  if (run.steps.some((s) => (s.endedAt ?? 0) >= last.startedAt || (s.kind !== "model" && s.startedAt >= last.startedAt))) return undefined;
  if (last.fallback) return "The model did not answer. Trying another one…";
  if ((last.waits ?? 0) >= LONG_WAIT) return before.errorClass === "rate_limit" ? "The model is still busy. Mini keeps trying…" : "Still no answer from the model. Mini keeps trying…";
  if (before.errorClass === "rate_limit") return "The model is busy. Trying again…";
  return before.errorClass === "transient" ? "The model did not answer. Trying again…" : undefined;
}

/** The steps the thread shows for a run: every step but the model's own turns. */
export const stepCount = (run: Pick<Run, "steps">): number => run.steps.filter((s) => s.kind !== "model").length;

/** How soon after a step began a sign of life still says nothing about how long the run stayed in it. */
const OPEN_STEP_SLACK_MS = 1000;

/**
 * When a finished run ended, as best it is known: its recorded end, else (an older record of a run that lost its owner)
 * the last moment it was seen alive, its latest step or its owner's last heartbeat. Nothing when there is no such
 * moment after it started, so a length of time is left out rather than shown as none.
 * An interrupted run's recorded end is only its last sign of life (`lastAlive` in core/resume.ts). When it was still in
 * a step it never left (waiting on a request, say) and that sign came as the step began, the run went on in that step
 * for a time no record holds: "Interrupted after under 1s" for a run that waited 9s would be wrong, so nothing is said.
 * A heartbeat well inside the step does prove it was still there then, and that end is kept.
 */
export function runEnd(run: Pick<Run, "startedAt"> & Partial<Pick<Run, "endedAt" | "resume" | "status">> & { steps?: readonly Pick<Step, "startedAt" | "endedAt">[] }): number | undefined {
  let at: number;
  if (run.endedAt !== undefined) at = run.endedAt;
  else {
    at = run.resume?.heartbeatAt ?? run.startedAt;
    for (const step of run.steps ?? []) at = Math.max(at, step.endedAt ?? step.startedAt);
    if (at <= run.startedAt) return undefined;
  }
  if (run.endedAt === undefined || run.status === "interrupted") {
    const open = (run.steps ?? []).filter((s) => s.endedAt === undefined);
    if (open.some((s) => at - s.startedAt < OPEN_STEP_SLACK_MS)) return undefined;
  }
  return at;
}

/**
 * The footer's words for a finished run: "3s · Nothing changed on your computer". The time is left out for a run with no known
 * end. The count of steps is not on the line (`stepCount` puts it in the footer's tooltip), so "step" is not a word the line
 * uses for two things. `dur` formats a length of time. `named`: the footer names the apps the run read or changed beside it
 * (AppsUsed.tsx), so what it wrote in them is not counted a second time, and "Read Notes" needs no "Nothing changed".
 */
export function runSummaryLine(run: ChangeRun & Pick<Run, "startedAt"> & Partial<Pick<Run, "endedAt" | "resume" | "status">>, runs: Readonly<Record<string, ChangeRun | undefined>> | undefined, dur: (ms: number) => string, named?: "read" | "changed"): string {
  const end = runEnd(run);
  const all = runChanges(run, runs);
  const said = changesLine(named === "changed" ? { ...all, files: 0, notes: 0, items: 0, other: 0 } : all);
  // An answer that took no step has nothing to say about changes.
  const plain = !run.steps.some((s) => s.kind !== "model");
  return [
    end !== undefined ? dur(Math.max(0, end - run.startedAt)) : "",
    said === NOTHING && (named || (plain && end !== undefined)) ? "" : said,
  ].filter(Boolean).join(" · ");
}
