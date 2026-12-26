// The canvas of one chat as data (ui/work/deck/): the way from the request to the result as stations, with what was asked, chosen, found
// and measured at the station it belongs to. Worked out from the panel's record and the runs, so nothing is kept twice. Pure.
import type { Run, Step } from "../types";
import { nowOf, type RunNow } from "../liveboard/now";
import type { Stage } from "@mini/types/agentSetup";
import type { Outcome, Reading, Target, WorkNote, WorkSpec, WorkState } from "./types";
import { stagesOf } from "./work";

export type StationState = "next" | "now" | "held" | "asks" | "done" | "skipped";
export type DeckCard =
  | { kind: "ask"; key: string; ask: NonNullable<RunNow["ask"]>; by?: string }
  | { kind: "review"; key: string; review: NonNullable<RunNow["review"]> }
  | { kind: "choice" | "guess" | "saw" | "varies" | "answer"; key: string; note: WorkNote }
  | { kind: "try"; key: string; target: Target; reading: Reading; before?: number }
  | { kind: "panel"; key: string; panel: NonNullable<WorkState["panels"]>[number] }
  | { kind: "result"; key: string; outcome: Outcome };
export interface DeckStep { id: string; run: string; title: string; status: Step["status"]; ms?: number }
export interface Station { stage: Stage; state: StationState; /** How often it came here. */ times: number; text?: string; steps: DeckStep[]; cards: DeckCard[]; ms: number; stop: boolean }
export interface Deck { stations: Station[]; at?: string; running: boolean; now?: RunNow; run?: Run; /** Time worked in all runs, and how many steps. */ ms: number; steps: number }

/** The words of a step without its marks, short enough for a trail. */
const trail = (t: string): string => t.replace(/\s+/g, " ").trim().slice(0, 90);
const counted = (s: Step): boolean => s.kind !== "model" && s.virtualKind !== "upkeep" && s.virtual !== "ask" && !s.batch;

export function deckOf(o: { spec: WorkSpec; w: WorkState; runs: readonly Run[]; running: boolean; now: number }): Deck {
  const { spec, w, runs, running, now } = o, stages = stagesOf(spec), went = (w.went ?? []).filter((x) => stages.some((s) => s.id === x.stage)), run = runs.at(-1), live = running && run ? nowOf(run) : undefined;
  const byId = new Map<string, Station>(stages.map((stage) => [stage.id, { stage, state: "next", times: 0, steps: [], cards: [], ms: 0, stop: !!w.stops?.includes(stage.id) }]));
  for (const x of went) { const s = byId.get(x.stage)!; s.times++; if (x.text) s.text = x.text; }
  // What has no time of its own station yet stands at the first one: the Agent looked around before it said where it is.
  const first = stages[0]!.id, stationAt = (t: number): Station => byId.get(went.filter((x) => x.at <= t).at(-1)?.stage ?? first)!;
  let ms = 0, steps = 0;
  /** The time a step waited for the person is theirs, and not time it worked. */
  const waited = (s: Step): number => (s.waits ?? []).reduce((n, x) => n + Math.max(0, (x.to ?? now) - x.from), 0);
  for (const r of runs) {
    ms -= r.steps.reduce((n, s) => n + waited(s), 0);
    ms += Math.max(0, (r.endedAt ?? (running && r === run ? now : r.startedAt)) - r.startedAt);
    for (const s of r.steps) {
      if (!counted(s)) continue;
      const at = stationAt(s.startedAt), took = s.endedAt ? Math.max(0, s.endedAt - s.startedAt - waited(s)) : undefined;
      steps++;
      at.steps.push({ id: s.id, run: r.id, title: trail(s.title), status: s.status, ...(took !== undefined ? { ms: took } : {}) });
      at.ms += took ?? 0;
    }
  }
  for (const n of w.notes) stationAt(n.at).cards.push({ kind: n.kind, key: n.id, note: n });
  for (const t of w.targets) t.readings.forEach((reading, i) => { if (reading.when === "after") stationAt(reading.at).cards.push({ kind: "try", key: `${t.id}:${i}`, target: t, reading }); });
  for (const p of w.panels ?? []) (byId.get(p.stage ?? "") ?? stationAt(p.at)).cards.push({ kind: "panel", key: p.id, panel: p });
  const at = went.at(-1)?.stage ?? (runs.length ? first : undefined), last = byId.get(stages.at(-1)!.id)!;
  if (w.outcome) last.cards.push({ kind: "result", key: "result", outcome: w.outcome });
  const here = at ? byId.get(at)! : undefined;
  if (here && live?.ask) here.cards.unshift({ kind: "ask", key: live.ask.request, ask: live.ask, ...(live.by ? { by: live.by.title } : {}) });
  else if (here && live?.review) here.cards.unshift({ kind: "review", key: live.review.request, review: live.review });
  for (const s of byId.values()) {
    const seen = s.times > 0 || s.steps.length > 0;
    s.state = running && s === here ? (w.heldAt === s.stage.id ? "held" : live?.ask || live?.review || live?.state === "waiting" ? "asks" : "now") : seen ? "done" : w.outcome && !running ? "skipped" : "next";
  }
  return { stations: [...byId.values()], ...(at ? { at } : {}), running, ...(live ? { now: live } : {}), ...(run ? { run } : {}), ms: Math.max(0, ms), steps };
}

/** "3 min 20 s", "45 s": time worked, to read at a glance. */
export const sayTime = (ms: number): string => { const s = Math.round(ms / 1000), m = Math.floor(s / 60), h = Math.floor(m / 60); return h ? `${h} h ${m % 60} min` : m >= 10 ? `${m} min` : m ? `${m} min${s % 60 ? ` ${s % 60} s` : ""}` : `${s} s`; };
/** A question as it was put: the question itself, and what the Agent says it is good for. */
export function askParts(prompt: string): { title: string; more: string } {
  // The record keeps a question on one line, so the first question mark ends it there.
  const [head = "", ...rest] = prompt.trim().split(/\n{2,}/), q = rest.length ? -1 : head.search(/[?？؟]\s+\S/u);
  return q < 0 ? { title: head.trim(), more: rest.join(" ").trim() } : { title: head.slice(0, q + 1), more: head.slice(q + 1).trim() };
}
/** Words from the Agent often begin small: a line on a card begins with a capital. */
export const cap = (s: string): string => s.charAt(0).toLocaleUpperCase() + s.slice(1);
/** The readings of a target as points on a line: the first ones, then one for each try, in order. */
export function points(t: Target): { label: string; values: number[]; first: boolean }[] {
  const out: { label: string; values: number[]; first: boolean }[] = [], before = t.readings.filter((r) => r.when === "before").flatMap((r) => r.values);
  if (before.length) out.push({ label: "Before", values: before, first: true });
  for (const r of t.readings) {
    if (r.when !== "after") continue;
    const at = out.at(-1), label = r.change ?? "After a change";
    if (at && !at.first && at.label === label) at.values.push(...r.values); else out.push({ label, values: [...r.values], first: false });
  }
  return out;
}
/** The line of a target with another number to reach, or undefined where it names none that can be changed. */
export function withGoal(text: string, was: number | undefined, to: number): string | undefined {
  if (was === undefined) return undefined;
  const at = [...text.matchAll(/\d[\d,]*(?:\.\d+)?/g)].find((m) => Number(m[0].replace(/,/g, "")) === was);
  return at ? `${text.slice(0, at.index)}${to}${text.slice(at.index + at[0].length)}` : undefined;
}
