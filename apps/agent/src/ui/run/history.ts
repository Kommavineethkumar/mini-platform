// What a run did, told as a person would tell it: one line for each thing, in order, with how long it took and what it
// cost. Read from the run's own record and from what the automatic checks noted about it (core/hook-log.ts); nothing is
// asked of a model and nothing is stored. Pure: RunHistory.tsx draws it. The technical view of the same run stays below it.
//
// Time and money belong to lines, not to calls. What the model thought before a step counts for that step, so the lines add
// up to the run.
import type { HookLogEntry } from "../../core/hook-log";
import type { Run, Step } from "../../core/types";
import { isUpkeepStep } from "../../core/virtual-names";
import { plainLine } from "../agents/family";
import { costSplit } from "../costSplitModel";
import { exploreCounts, isExplore } from "./model";
import { changesLine, runChanges, runEnd } from "./summary";

export type HistoryKind = "looked" | "did" | "asked" | "helper" | "check" | "said" | "you" | "warning" | "tidied" | "answer";
export interface HistoryLine {
  key: string;
  kind: HistoryKind;
  words: string;
  /** A second, quieter line: how it went when it did not simply work, what the person answered, how long it waited for them. */
  note?: string;
  /** Went wrong, or was not allowed. */
  bad?: true;
  live?: true;
  /** Milliseconds, thinking before it included. */
  ms: number;
  usd: number;
  /** The steps it stands for, to open. */
  steps: Step[];
}
export interface History {
  /** "Done in 2m 41s. 2 notes written." */
  headline: string;
  lines: HistoryLine[];
  usd: number;
  /** The price is an estimate. */
  about: boolean;
}

export interface HistoryWords {
  /** A length of time in words. */
  dur(ms: number): string;
  /** A step's title as it may be shown. */
  title(step: Step): string;
  /** Any other text as it may be shown. */
  text(text: string): string;
  /** What an automatic check did, in words. */
  check(entry: HookLogEntry): string;
}

/** The first sentence of what it wrote on the way. */
function firstSentence(text: string): string {
  const line = plainLine(text);
  const s = /^.*?[.!?](?=\s|$)/.exec(line)?.[0] ?? line;
  return s.length > 160 ? `${s.slice(0, s.lastIndexOf(" ", 158))}…` : s;
}

const waited = (s: Step): number => (s.waits ?? []).reduce((n, w) => n + Math.max(0, (w.to ?? s.endedAt ?? w.from) - w.from), 0);
const took = (s: Step, now: number): number => Math.max(0, (s.endedAt ?? (s.status === "running" || s.status === "waiting" ? now : s.startedAt)) - s.startedAt);

const CHECKED: Record<NonNullable<Step["check"]>["state"], string> = {
  nothing: "The app says it changed nothing.", differs: "What was saved is not what was asked for.", partly: "Only part of it was done.", silent: "The app gave no sign that it was saved.",
};

/** How a step went, when it did not simply work. */
function outcome(s: Step, w: HistoryWords): { note?: string; bad?: true } {
  if (s.simulated) return { note: "A try-out: nothing was changed." };
  if (s.status === "waiting") return { note: "Waiting for you." };
  if (s.status === "stopped") return { note: "Stopped before it finished." };
  // The person's own no is an answer, not something that went wrong.
  if (s.status === "denied") return s.virtual === "ask" || s.waits?.length || /^The person/.test(s.error ?? "") ? { note: "You said no, so it was not done." } : { note: "Not allowed, so it was not done.", bad: true };
  if (s.status === "error") return { note: ["It did not work.", firstSentence(w.text(s.error ?? ""))].filter(Boolean).join(" "), bad: true };
  if (s.unsettled) return { note: "It was started. Mini could not see whether it took effect.", bad: true };
  if (s.takenBack) return { note: "Put back again." };
  // The app said "ok", and its own answer says otherwise (core/change-held.ts).
  if (s.check) return { note: [CHECKED[s.check.state], s.check.why ? w.text(s.check.why) : ""].filter(Boolean).join(" "), bad: true };
  const ms = waited(s);
  return ms >= 1000 ? { note: `Waited ${w.dur(ms)} for your OK.` } : {};
}

function lineOf(s: Step, w: HistoryWords): Omit<HistoryLine, "ms" | "usd" | "steps" | "key"> {
  if (s.virtual === "ask") {
    const q = w.text(s.ask?.prompt ?? w.title(s).replace(/^Asked you:\s*/, ""));
    return { kind: "asked", words: `Asked you: ${firstSentence(q)}`, ...(s.status === "ok" ? { note: s.summary ? `You said: ${w.text(s.summary)}` : "You answered." } : outcome(s, w)) };
  }
  const helper = !!s.subRunId || !!s.children?.length || s.virtual === "delegate" || s.virtual === "handoff";
  return { kind: helper ? "helper" : "did", words: w.title(s), ...outcome(s, w) };
}

const TOLD_CHECK = new Set(["asked", "stopped", "checked", "changed", "failed", "paused"]);

/** The run in lines. `checks` are the entries of the automatic checks; only this run's are used. `now` is the clock for a live run. */
export function historyOf(run: Run, w: HistoryWords, now: number, checks: readonly HookLogEntry[] = [], runs?: Readonly<Record<string, Run | undefined>>): History {
  const split = costSplit(run);
  const costs = new Map((split?.calls ?? []).map((c) => [c.stepId, c.usd]));
  const lines: HistoryLine[] = [];
  /** Thinking that no line has taken yet. */
  let ms = 0, usd = 0;
  const push = (line: Omit<HistoryLine, "ms" | "usd">, own = 0, cost = 0) => {
    lines.push({ ...line, ms: ms + own, usd: usd + cost });
    ms = 0; usd = 0;
  };
  // A remark between two lines takes no time of its own: the thinking around it is for what comes next.
  const remark = (line: Pick<HistoryLine, "key" | "kind" | "words" | "note" | "bad">) => { lines.push({ ...line, ms: 0, usd: 0, steps: [] }); };

  const segments = run.segments;
  const at = new Map(segments.flatMap((g, i) => (g.type === "step" ? [[g.stepId, i] as const] : [])));
  const lastStep = segments.map((g) => g.type).lastIndexOf("step");
  let next = 0;
  const upTo = (end: number) => {
    for (; next < end; next++) {
      const g = segments[next];
      if (!g) continue;
      if (g.type === "steer") remark({ key: `s${next}`, kind: "you", words: `You added: ${firstSentence(w.text(g.text))}` });
      else if (g.type === "notice" && g.kind === "guard") remark({ key: `s${next}`, kind: "warning", words: w.text(plainLine(g.text)), bad: true });
      // What it wrote after its last step is its answer, not a remark on the way.
      else if (g.type === "text" && g.text.trim() && next < lastStep) remark({ key: `s${next}`, kind: "said", words: firstSentence(w.text(g.text)) });
    }
  };

  const mine = checks.filter((e) => e.runId === run.id && TOLD_CHECK.has(e.outcome)).sort((a, b) => a.at - b.at);
  let nextCheck = 0;
  const checksUpTo = (time: number) => {
    for (let e = mine[nextCheck]; e && e.at <= time; e = mine[++nextCheck]) remark({ key: `h${e.id}`, kind: "check", words: w.check(e), ...(e.outcome === "stopped" || e.outcome === "failed" ? { bad: true as const } : {}) });
  };

  for (const s of run.steps) {
    const cost = costs.get(s.id) ?? 0;
    if (s.kind === "model") {
      if (s.action === "compact" && s.status === "ok" && !/^Nothing to summari[sz]e$/.test(s.summary ?? "")) { push({ key: s.id, kind: "tidied", words: "Shortened the earlier conversation to make room", steps: [] }, took(s, now), cost); continue; }
      ms += took(s, now);
      usd += cost;
      continue;
    }
    const place = at.get(s.id);
    if (place !== undefined) upTo(place);
    if (isUpkeepStep(s)) { ms += took(s, now); usd += cost; continue; }
    const last = lines[lines.length - 1];
    if (isExplore(s)) {
      if (last?.kind === "looked") {
        last.steps.push(s);
        last.ms += ms + took(s, now); last.usd += usd + cost;
        ms = 0; usd = 0;
      } else push({ key: s.id, kind: "looked", words: "", steps: [s] }, took(s, now), cost);
    } else push({ key: s.id, ...lineOf(s, w), steps: [s] }, took(s, now), cost);
    if (s.status === "running" || s.status === "waiting") { const line = lines[lines.length - 1]; if (line) line.live = true; }
    checksUpTo(s.endedAt ?? now);
  }
  upTo(segments.length);
  checksUpTo(Number.POSITIVE_INFINITY);
  for (const l of lines) if (l.kind === "looked") {
    const [only] = l.steps;
    l.words = l.steps.length === 1 && only ? w.title(only) : `${l.live ? "Looking at" : "Looked at"} ${exploreCounts(l.steps)}`;
  }

  const live = run.status === "running" || run.status === "waiting";
  const answered = segments.slice(lastStep + 1).some((g) => g.type === "text" && g.text.trim());
  if (answered && (run.status === "done" || run.status === "stopped")) push({ key: "answer", kind: "answer", words: "Wrote the answer", steps: [] });
  else if (live && (!lines[lines.length - 1]?.live)) push({ key: "now", kind: "answer", words: "Working out what to do next", live: true, steps: [] });
  else if (ms || usd) { const last = lines[lines.length - 1]; if (last) { last.ms += ms; last.usd += usd; } }

  const end = live ? now : runEnd(run);
  const time = end === undefined ? undefined : w.dur(Math.max(0, end - run.startedAt));
  const how = run.status === "done" ? "Done" : run.status === "error" ? "It did not finish" : run.status === "interrupted" ? "Cut off" : run.status === "stopped" ? "Stopped" : run.status === "waiting" ? "Waiting for you" : "Working";
  const when = !time ? "" : live ? ` · ${time} so far` : run.status === "done" ? ` in ${time}` : ` after ${time}`;
  const headline = [`${how}${when}.`, live || run.cleared ? "" : `${changesLine(runChanges(run, runs))}.`].filter(Boolean).join(" ");
  return { headline, lines, usd: run.cost?.usd ?? split?.total ?? 0, about: run.cost?.unpriced ?? split?.estimated ?? false };
}
