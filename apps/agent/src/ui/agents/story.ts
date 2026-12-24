// Labs: A helper's work, told in order (`labsHelperStory`). What a helper did, as a person would tell it: what it looked at,
// what it noted on the way, what it changed, then its answer, and the steps it suggests. Read from the helper's own run
// record, nothing else. Pure: HelperStory.tsx draws it.
import { titleOf } from "../../core/snapshots";
import type { Run, Step } from "../../core/types";
import { stepFamily } from "../run/model";
import { plainLine } from "./family";
import { isWhole, linesOf, linesOfText, type Read } from "./trace";

/** Whether the lab is on in the Agent's saved settings: only `true` turns it on. */
export const helperStoryOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.labsHelperStory === true;

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** The helper's own bookkeeping: its checklist, picking tools, reading a skill. Not work a person asks about. */
const OWN = /^agent\.(todo|plan\.step|goal|activate|skill\.read|read\.output)\b/;

const base = (path: string): string => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;
function site(url: string): string {
  try { const u = new URL(url); return u.hostname.replace(/^www\./, "") + (u.pathname.length > 1 ? u.pathname.replace(/\/$/, "") : ""); } catch { return url; }
}

/** What one read looked at, in a few words: a file's name, a page's or note's title, the words searched for. */
export function readName(step: Step): string {
  const i = rec(step.input);
  const path = str(i.path) ?? str(i.file) ?? str(i.file_path);
  if (path) return base(path);
  const url = str(i.url);
  const titled = titleOf(step.output) ?? (url ? step.sources?.find((x) => x.url === url)?.title : undefined);
  if (titled) return titled;
  if (url) return site(url);
  const asked = str(i.query) ?? str(i.q) ?? str(i.pattern);
  if (asked) return `“${asked}”`;
  // "Read a note · Costs": the part after the dot is the thing.
  const [head = "", ...rest] = step.title.split(" · ");
  return rest.join(" · ").trim() || head.trim() || step.title;
}

export interface SourceRef { name: string; /** The reads of it, in order: the newest is the one shown. */ steps: Step[] }

export type Beat =
  /** Things it looked at, one after another. */
  | { kind: "looked"; key: string; sources: SourceRef[]; live: boolean }
  /** A line it wrote on the way. */
  | { kind: "note"; key: string; text: string }
  /** Something it did, or a read that did not work. */
  | { kind: "did"; key: string; step: Step };

export interface Story {
  beats: Beat[];
  /** The answer: what it wrote after its last step. Empty while it has written none. */
  answer: string;
}

const isRead = (s: Step): boolean => (s.status === "ok" || s.status === "running") && !s.diff && !s.error && !s.simulated && !s.customs && (stepFamily(s) === "read" || (s.risk === "read" && !s.subRunId && !s.children?.length));

/** The first sentence of a note, as one plain line. */
function firstSentence(text: string): string {
  const line = plainLine(text);
  const m = /^.*?[.!?](?=\s+[A-Z0-9“"(]|$)/.exec(line);
  const s = m ? m[0] : line;
  return s.length > 180 ? `${s.slice(0, s.lastIndexOf(" ", 178))}…` : s;
}

/**
 * The helper's run in order. Text before its last step is a note on the way (its first sentence); text after it is the
 * answer. A run that finished with no text after its last step answers with the last text it wrote; one that failed or was
 * stopped there has no answer, only its notes.
 */
export function storyOf(run: Pick<Run, "segments" | "steps" | "status">): Story {
  const byId = new Map(run.steps.map((s) => [s.id, s]));
  const told = (s: Step | undefined): s is Step => !!s && s.kind !== "model" && !OWN.test(s.action ?? "");
  const segs = run.segments.filter((g) => (g.type === "text" && g.text.trim()) || (g.type === "step" && told(byId.get(g.stepId))));
  // Runs keep every step in `steps`; a record with no segment for one still tells it, before the answer.
  const placed = new Set(segs.flatMap((g) => (g.type === "step" ? [g.stepId] : [])));
  const loose = run.steps.filter((s) => told(s) && !placed.has(s.id));
  const lastStep = segs.map((g) => g.type).lastIndexOf("step");
  let from = lastStep + 1;
  if (run.status === "done" && from >= segs.length) { const t = segs.map((g) => g.type).lastIndexOf("text"); if (t >= 0) from = t; }
  const beats: Beat[] = [];
  const add = (s: Step) => {
    if (!isRead(s)) { beats.push({ kind: "did", key: s.id, step: s }); return; }
    const last = beats[beats.length - 1];
    const name = readName(s);
    const group = last?.kind === "looked" ? last : undefined;
    if (!group) { beats.push({ kind: "looked", key: s.id, sources: [{ name, steps: [s] }], live: s.status === "running" }); return; }
    const have = group.sources.find((x) => x.name === name);
    if (have) have.steps.push(s); else group.sources.push({ name, steps: [s] });
    group.live ||= s.status === "running";
  };
  segs.forEach((g, i) => {
    if (i >= from && g.type === "text") return;
    if (g.type === "text") { const text = firstSentence(g.text); if (text) beats.push({ kind: "note", key: `n${i}`, text }); }
    else if (g.type === "step") { const step = byId.get(g.stepId); if (step) add(step); }
  });
  for (const s of loose) add(s);
  const answer = segs.slice(from).flatMap((g) => (g.type === "text" ? [g.text.trim()] : [])).join("\n\n");
  return { beats, answer };
}

/** Whether anything was looked at or done. */
export const storyCount = (s: Story): number => s.beats.reduce((n, b) => n + (b.kind === "looked" ? b.sources.length : 1), 0);

/**
 * Everything the helper had in front of it: its task, then each step's result. `full` holds the whole text of a result the
 * record keeps only the start of, by step id (HelperStory reads it from where the loop put it).
 */
export function readsOf(run: Pick<Run, "steps">, task: string, full: ReadonlyMap<string, { text: string; whole: boolean }> = new Map()): Read[] {
  const out: Read[] = task.trim() ? [{ name: "What it was asked", lines: linesOf(task), whole: true }] : [];
  for (const s of run.steps) {
    if (s.kind === "model" || (OWN.test(s.action ?? "") && !/read\.output/.test(s.action ?? ""))) continue;
    // What it typed or asked for is its own, and is kept apart from what came back.
    if (s.input !== undefined && s.input !== null) out.push({ stepId: s.id, name: s.title, lines: linesOf(s.input), whole: true, own: true });
    if (s.output === undefined || s.output === null) continue;
    const kept = full.get(s.id);
    // The record may say it is longer than what it holds (`outputChars`), and the kept copy may be cut too.
    const whole = kept ? kept.whole : isWhole(s.output) && !s.outputRef;
    out.push({ stepId: s.id, name: stepFamily(s) === "read" ? readName(s) : s.title, lines: kept ? linesOfText(kept.text) : linesOf(s.output), whole });
  }
  return out;
}

// ---------------------------------------------------------------- the steps it suggests

export interface SuggestedStep { text: string; /** What was written under it: how to check it, what it touches. */ more: string[] }
export interface SuggestedPlan { title: string; steps: SuggestedStep[]; /** The answer without the list, so it is not read twice. */ rest: string }

const ITEM = /^(\s{0,3})(\d{1,2})[.)]\s+(.*)$/;
const PLAN_WORDS = /\b(plan|next steps?|steps|to[- ]?do|proposed|recommend(?:ed|ations?)?|suggest(?:ed|ions?)?|do this|fix(?:es)?)\b/i;
const MAX_STEPS = 20;
const clean = (s: string): string => s.replace(/\*\*|__|`/g, "").replace(/^\[[ xX]\]\s+/, "").replace(/\s+/g, " ").trim();

/**
 * The numbered steps in an answer, when they are something to do: a planner's list, or one led in as a plan ("Next steps:").
 * Any other numbered list (three findings, a ranking) stays part of the answer.
 */
export function planIn(answer: string, role?: string): SuggestedPlan | undefined {
  const lines = answer.split("\n");
  const at = (n: number): string => lines[n] ?? "";
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(at(i))) fence = !fence;
    const first = fence ? null : ITEM.exec(at(i));
    if (!first || Number(first[2]) !== 1) continue;
    const steps: SuggestedStep[] = [];
    let end = i;
    for (let j = i; j < lines.length; j++) {
      const line = at(j);
      const m = ITEM.exec(line);
      if (m && Number(m[2]) === steps.length + 1) steps.push({ text: clean(m[3] ?? ""), more: [] });
      else if (/^\s{2,}\S/.test(line) && steps.length) { const t = clean(line.replace(/^\s*(?:[-*•+]|\d+[.)])\s+/, "")); if (t) steps[steps.length - 1]?.more.push(t); }
      else if (line.trim()) break;
      else continue;
      end = j + 1;
    }
    // The line that leads in: a heading, or a sentence that ends in a colon.
    let h = i - 1;
    while (h >= 0 && !at(h).trim()) h--;
    const lead = h >= 0 ? at(h).trim() : "";
    const heading = /^#{1,6}\s+/.test(lead) || /^\*\*.+\*\*:?$/.test(lead) || (lead.endsWith(":") && lead.length <= 80);
    const title = heading ? clean(lead.replace(/^#{1,6}\s+/, "")).replace(/[:.]$/, "") : "";
    if (steps.length < 2 || steps.length > MAX_STEPS || !(role === "planner" || (heading && PLAN_WORDS.test(lead)))) { i = Math.max(i, end - 1); continue; }
    const rest = [...lines.slice(0, heading ? h : i), ...lines.slice(end)].join("\n").replace(/\n{3,}/g, "\n\n").trim();
    return { title: title || "Suggested steps", steps, rest };
  }
  return undefined;
}

/**
 * The message a person sends when they choose from the plan: every word of it is on the card. It is an ordinary message in
 * the chat, so what it leads to asks for the same permissions as anything else they type.
 */
export function planMessage(who: string, plan: SuggestedPlan, off: ReadonlySet<number>): string {
  const on = plan.steps.filter((_, i) => !off.has(i));
  const left = plan.steps.filter((_, i) => off.has(i));
  const one = (s: SuggestedStep, i: number) => [`${i + 1}. ${s.text}`, ...s.more.map((m) => `   - ${m}`)].join("\n");
  return [
    `Do ${on.length === 1 ? "this step" : `these ${on.length} steps`} from ${who}’s report (${plan.title}):`,
    on.map(one).join("\n"),
    ...(left.length ? [`Leave out:\n${left.map((s) => `- ${s.text}`).join("\n")}`] : []),
  ].join("\n\n");
}

/** Which of the plan's steps a sent message left out, or undefined when the message is not this plan's. */
export function planSent(prompt: string | undefined, who: string, plan: SuggestedPlan): ReadonlySet<number> | undefined {
  const text = prompt ?? "";
  if (!text.startsWith("Do th") || !(text.split("\n")[0] ?? "").endsWith(`from ${who}’s report (${plan.title}):`)) return undefined;
  const left = new Set((text.split("\n\nLeave out:\n")[1] ?? "").split("\n").map((l) => l.replace(/^- /, "")));
  return new Set(plan.steps.flatMap((x, i) => (left.has(x.text) ? [i] : [])));
}

export const doStepsLabel = (on: number): string => (on === 1 ? "Do 1 step" : `Do ${on} steps`);
