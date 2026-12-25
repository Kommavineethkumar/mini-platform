// Go through a checklist (labs): the steps of a note's list, what was answered on each, what the last times said about a step, and
// the words of the result. Pure: text in, text out. A step is known by its words and its section, never by its line, so a list that
// is changed midway keeps every answer whose step still reads the same, and asks again about one that does not.
import { TASK_LINE, scanLines, titleOf } from "../core";
import { noteName, plainWords } from "../todos/model";

/** Fewer than this is hardly a list. */
export const LEAST = 3;
export const REMARK_MOST = 200;
/** How many times through a list are kept, and how many remarks of each. */
export const RUNS_MOST = 20;
const KEPT_NOTES = 60;
/** A pause longer than this between two steps is not time spent on the list. */
const PAUSE_MS = 10 * 60_000;

export type Verdict = "done" | "skip" | "wrong";
/** What names a step: its words, its section, and which one it is of those with the same of both. */
export interface StepId { k: string; s: string; n: number }
export interface Step extends StepId {
  line: number;
  /** The words after the box as written, and as people read them. */
  text: string; shown: string;
  /** What is written under it, as Markdown of its own. */
  details: string;
  section: number;
}
export interface Section { name: string; first: number; count: number }
export interface List { title: string; steps: Step[]; sections: Section[] }
/** `w`: the step's words, kept with a remark so that they are not lost when the step is changed. */
export interface Answer extends StepId { a: Verdict; r?: string; w?: string }
export interface Going {
  started: number; seen: number;
  /** Time spent, without the long pauses. */
  ms: number;
  place?: StepId; answers: Answer[];
  /** At the result: every step was answered, or the person stopped before that. */
  over?: "all" | "early";
}
export interface Run { at: number; total: number; done: number; notes: { k: string; s: string; a: "skip" | "wrong"; r?: string }[] }
/** What is kept for one note. */
export interface Kept { v: 1; now?: Going; runs: Run[]; into?: "own" | "under" }
export const NOTHING: Kept = { v: 1, runs: [] };

export const GO_PREFIX = "going:";
/** One key per note; worker.ts drops it with its note. */
export const goKey = (noteId: string): string => GO_PREFIX + noteId;
/** Going through a shared list is this person's own. It stays on this device: the team never sees it. */
export const teamGoKey = (scopeKey: string, self: string, noteId: string): string => `goingteam:${encodeURIComponent(scopeKey)}:${encodeURIComponent(self)}:${noteId}`;

// ---------------------------------------------------------------- the list

/** A short name for words (cyrb53): what is kept says nothing of the note, and stays small for a long list. */
export function nameOf(words: string): string {
  const s = words.toLowerCase().replace(/\s+/g, " ").trim();
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])\s+(.*)$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
/** A result written under the list (`under`): what is in there is not part of the list. */
const RESULT = /^Went through, \d{1,2} [A-Z][a-z]+ \d{4}\b/;
const indentOf = (text: string): number => (/^[ \t]*/.exec(text)?.[0] ?? "").replace(/\t/g, "    ").length;
const wordsOf = (box: string | undefined): string => (box ?? "").slice(1).trim();

/** Whether a text can hold a list at all, told without reading it line by line. */
export const mayGo = (markdown: string): boolean => (markdown.match(/\[[ xX]\]/g)?.length ?? 0) >= LEAST;

interface Raw { lines: ReturnType<typeof scanLines>; steps: { from: number; to: number; section: number; text: string }[]; sections: { name: string; level: number }[] }
function read(markdown: string): Raw {
  const lines = scanLines(markdown), out: Raw = { lines, steps: [], sections: [] };
  const title = lines.findIndex((l) => l.text.trim());
  let skip = 0, heading = { name: "", level: 0 }, over: { at: number; words: string }[] = [];
  /** The first line after the step on line `i` that is not part of it. */
  const endOf = (i: number): number => {
    const own = indentOf(lines[i]?.text ?? "");
    let end = i + 1, inCode = false;
    for (let at = end; at < lines.length; at++) {
      const l = lines[at], text = l?.text ?? "", near = at === end;
      if (l?.code && inCode) { end = at + 1; continue; }
      if (!text.trim()) { inCode = false; continue; }
      const under = indentOf(text) > own;
      if (!l?.code && HEADING.test(text)) break;
      // Set in, or right under the step without a line between: a paragraph or a block of code that belongs to it.
      if (!under && !(near && (l?.code || (!ITEM.test(text) && !RULE.test(text))))) break;
      inCode = !!l?.code;
      end = at + 1;
    }
    return end;
  };
  for (let i = 0; i < lines.length; i++) {
    const { text, code } = lines[i] ?? { text: "", code: false };
    if (code || !text.trim()) continue;
    const h = HEADING.exec(text), level = h?.[1]?.length ?? 0;
    if (skip) { if (!h || level > skip) continue; skip = 0; }
    if (h) {
      over = [];
      if (RESULT.test(h[2] ?? "")) skip = level;
      else if (i !== title) heading = { name: plainWords(h[2] ?? ""), level };
      continue;
    }
    const at = indentOf(text), box = TASK_LINE.exec(text);
    const words = wordsOf(box?.[3]);
    if (box && !words) continue;
    if (!box) {
      const item = ITEM.exec(text);
      if (item) over = [...over.filter((o) => o.at < at), { at, words: plainWords(item[1] ?? "") }];
      else if (!at) over = [];
      continue;
    }
    // Under a plain line of a list ("- Kitchen"), that line is what it belongs to.
    const name = over.filter((o) => o.at < at).at(-1)?.words ?? heading.name;
    if (out.sections.at(-1)?.name !== name) out.sections.push({ name, level: heading.level });
    const to = endOf(i);
    out.steps.push({ from: i, to, section: out.sections.length - 1, text: words });
    i = to - 1;
  }
  return out;
}

/** The lines under a step, moved to the left edge. A to-do in there is one of the step's details, so it has no box of its own. */
function detailsOf(lines: { text: string; code: boolean }[]): string {
  const least = Math.min(...lines.filter((l) => l.text.trim()).map((l) => indentOf(l.text)));
  if (!Number.isFinite(least)) return "";
  return lines.map(({ text, code }) => {
    const flat = text.replace(/^[ \t]*/, (s) => " ".repeat(Math.max(0, indentOf(s) - least)));
    return code ? flat : flat.replace(/^(\s*(?:[-*+]|\d{1,9}[.)])\s+)\[[ xX]\](?:\s+|$)/, "$1");
  }).join("\n").replace(/^\n+|\s+$/g, "");
}

/** The note's list: every to-do with words is a step, ticked or not, and what is set in under one belongs to it. */
export function listOf(markdown: string): List {
  const raw = read(markdown), seen = new Map<string, number>();
  const sections = raw.sections.map((s): Section => ({ name: s.name, first: -1, count: 0 }));
  const steps = raw.steps.map((r, i): Step => {
    const s = sections[r.section];
    if (s) { if (!s.count) s.first = i; s.count++; }
    const shown = plainWords(r.text), id = { k: nameOf(shown), s: nameOf(s?.name ?? "") }, same = `${id.k} ${id.s}`, n = seen.get(same) ?? 0;
    seen.set(same, n + 1);
    return { ...id, n, line: r.from, text: r.text, shown, section: r.section, details: detailsOf(raw.lines.slice(r.from + 1, r.to)) };
  });
  return { title: noteName(markdown), steps, sections };
}

// ---------------------------------------------------------------- where the person is

const same = (a: StepId, b: StepId): boolean => a.k === b.k && a.s === b.s && a.n === b.n;
const idOf = ({ k, s, n }: StepId): StepId => ({ k, s, n });

/** Each step's answer, and the answers whose step does not read that way any more. */
export function answersOn(steps: readonly Step[], answers: readonly Answer[]): { by: (Answer | undefined)[]; gone: Answer[] } {
  const by = new Array<Answer | undefined>(steps.length).fill(undefined), left = new Set(answers);
  // Its very words in its section first, then in the same section, then a step that was moved to another one.
  for (const fits of [same, (a: StepId, b: StepId) => a.k === b.k && a.s === b.s, (a: StepId, b: StepId) => a.k === b.k]) {
    if (!left.size) break;
    const names = new Map<string, Answer[]>();
    for (const a of left) names.set(a.k, [...(names.get(a.k) ?? []), a]);
    steps.forEach((step, i) => {
      if (by[i]) return;
      const a = names.get(step.k)?.find((x) => left.has(x) && fits(x, step));
      if (a) { by[i] = a; left.delete(a); }
    });
  }
  return { by, gone: [...left] };
}

/** The next step without an answer after `from`, or else the first one there is; -1 when all have one. */
export function nextOpen(by: readonly (Answer | undefined)[], from: number): number {
  for (let i = from + 1; i < by.length; i++) if (!by[i]) return i;
  for (let i = 0; i < by.length; i++) if (!by[i]) return i;
  return -1;
}

/** The step to show: where the person was, or the first one that is open. */
export function placeOf(steps: readonly Step[], by: readonly (Answer | undefined)[], going: Going | undefined): number {
  const p = going?.place;
  const at = p ? steps.findIndex((s) => same(s, p)) : -1;
  return at >= 0 ? at : Math.max(0, nextOpen(by, -1));
}

/** At the result. A step that is new, or reads otherwise since, is asked first, unless the person had stopped early. */
export const atResult = (going: Going | undefined, by: readonly (Answer | undefined)[]): boolean =>
  going?.over === "early" || (going?.over === "all" && by.every(Boolean));

export const cleanRemark = (words: string): string => Array.from(words.replace(/\s+/g, " ").trim()).slice(0, REMARK_MOST).join("").trim();
export const begin = (now: number): Going => ({ started: now, seen: now, ms: 0, answers: [] });
const spent = (g: Going, now: number): Pick<Going, "ms" | "seen"> => ({ ms: g.ms + Math.min(PAUSE_MS, Math.max(0, now - g.seen)), seen: now });

/** The step answered, and the person on the next open one, or at the result after the last. */
export function answer(g: Going, list: List, at: number, a: Verdict, remark: string, now: number): Going {
  const step = list.steps[at];
  if (!step) return g;
  const was = answersOn(list.steps, g.answers).by[at], r = a === "done" ? "" : cleanRemark(remark);
  const said: Answer = { ...idOf(step), a, ...(r ? { r } : {}), ...(a === "wrong" || r ? { w: step.shown.slice(0, REMARK_MOST) } : {}) };
  const answers = was ? g.answers.map((x) => (x === was ? said : x)) : [...g.answers, said];
  const next = list.steps[nextOpen(answersOn(list.steps, answers).by, at)];
  const { over: _over, ...rest } = g;
  return { ...rest, ...spent(g, now), answers, place: idOf(next ?? step), ...(next ? {} : { over: "all" as const }) };
}

export function goTo(g: Going, list: List, at: number, now: number): Going {
  const step = list.steps[at], { over: _over, ...rest } = g;
  return step ? { ...rest, ...spent(g, now), place: idOf(step) } : g;
}

export interface Tally { total: number; done: number; skip: number; wrong: number; left: number }
export function tallyOf(by: readonly (Answer | undefined)[]): Tally {
  const n = (a: Verdict) => by.filter((x) => x?.a === a).length, t = { total: by.length, done: n("done"), skip: n("skip"), wrong: n("wrong") };
  return { ...t, left: t.total - t.done - t.skip - t.wrong };
}

// ---------------------------------------------------------------- the last times

/** What stays of one time through. Steps that went well are only counted: what is asked of it later is what did not. */
export function runOf(list: List, g: Going, at: number): Run {
  const { by, gone } = answersOn(list.steps, g.answers), t = tallyOf(by);
  const notes = [...by, ...gone].flatMap((x): Run["notes"] => (x && x.a !== "done" ? [{ k: x.k, s: x.s, a: x.a, ...(x.r ? { r: x.r } : {}) }] : []));
  // Past the most that is kept, what was wrong stays before what was only skipped.
  return { at, total: t.total, done: t.done, notes: [...notes.filter((x) => x.a === "wrong"), ...notes.filter((x) => x.a === "skip")].slice(0, KEPT_NOTES) };
}
export const withRun = (k: Kept, run: Run): Kept => ({ ...k, runs: [run, ...k.runs.filter((r) => r.at !== run.at)].sort((a, b) => b.at - a.at).slice(0, RUNS_MOST) });

export interface Before { at: number; a: "skip" | "wrong"; r: string; /** It was the last time through, not one before it. */ last: boolean }
/** What was said about this step the last time it was looked at. A time it was skipped without a word says nothing of the one before. */
export function lastTime(step: StepId, runs: readonly Run[]): Before | null {
  for (const [i, run] of runs.entries()) {
    const about = run.notes.filter((n) => n.k === step.k), note = about.find((n) => n.s === step.s) ?? about[0];
    if (!note) return null;
    if (note.a === "wrong" || note.r) return { at: run.at, a: note.a, r: note.r ?? "", last: !i };
  }
  return null;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const longDay = (ms: number): string => { const d = new Date(ms); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
/** With its year once that could be in doubt. */
export function shortDay(ms: number, now: number): string {
  const d = new Date(ms), t = new Date(now);
  if (d.toDateString() === t.toDateString()) return "today";
  return `${d.getDate()} ${(MONTHS[d.getMonth()] ?? "").slice(0, 3)}${now - ms < 300 * 86_400_000 ? "" : ` ${d.getFullYear()}`}`;
}
/** "Last time, 3 Dec: the lamp did not light", in two parts: the remark may read from right to left. */
export function beforeWords(b: Before, now: number): { when: string; what: string } {
  const day = shortDay(b.at, now), when = b.last ? `Last time, ${day}` : day === "today" ? "Earlier today" : `On ${day}`;
  return b.a === "skip" ? { when: `${when}, skipped`, what: b.r } : { when, what: b.r || "something was wrong" };
}

// ---------------------------------------------------------------- the result

export function spentWords(ms: number): string {
  const min = Math.round(ms / 60_000), h = Math.floor(min / 60), m = min % 60, of = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  return min < 1 ? "" : !h ? of(min, "minute") : `${of(h, "hour")}${m ? ` ${of(m, "minute")}` : ""}`;
}
/** "14 done, 1 skipped, 2 with something wrong, 3 not reached": only what there is. */
export const tallyWords = (t: Tally, done = true): string => [done && `${t.done} done`, t.skip && `${t.skip} skipped`, t.wrong && `${t.wrong} with something wrong`, t.left && `${t.left} not reached`].filter(Boolean).join(", ");

/** The title of a result's own note, short enough for a link to hold it, and no other note's. */
export function resultTitle(title: string, now: number, taken: readonly string[]): string {
  const short = Array.from(title).length > 50 ? `${Array.from(title).slice(0, 49).join("").trim()}…` : title;
  const name = `${short.replace(/[[\]|]/g, "")}, ${longDay(now)}`, has = new Set(taken.map((t) => t.trim().toLowerCase()));
  if (!has.has(name.toLowerCase())) return name;
  const d = new Date(now), at = `${name}, ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  for (let n = 2, next = at; ; n++) { if (!has.has(next.toLowerCase())) return next; next = `${at} (${n})`; }
}

const said = (words: string, remark: string | undefined): string => (!remark ? words : /[.:!?…]$/.test(words) ? `${words} ${remark}` : `${words}: ${remark}`);

export interface ResultChoice {
  /** A to-do for each thing that was wrong. */
  fix: boolean;
  /** Whether `[[…]]` finds the list from where the result goes. */
  link: boolean;
}
/** The result under its heading. `own`: in a note of its own, so its parts are headings; under the list they are bold lines. */
function resultBody(markdown: string, list: List, g: Going, { fix, link }: ResultChoice, own: boolean): string {
  const { by, gone } = answersOn(list.steps, g.answers), time = spentWords(g.ms);
  const part = (name: string, rows: string[]) => (rows.length ? [`${own ? `## ${name}` : `**${name}**`}\n\n${rows.join("\n")}`] : []);
  const rows = (a: Verdict | undefined, box = "- ") => list.steps.flatMap((s, i) => (by[i]?.a === a ? [`${box}${said(s.text, by[i]?.r)}`] : []));
  // What went well is said section by section, as the list has it.
  const done = list.sections.flatMap((sec, at) => {
    const in_ = list.steps.flatMap((s, i) => (s.section === at && by[i]?.a === "done" ? [`- ${s.text}`] : []));
    return in_.length ? [`${list.sections.length > 1 && sec.name ? `${sec.name}:\n\n` : ""}${in_.join("\n")}`] : [];
  });
  const changed = gone.flatMap((x) => (x.w ? [`- ${said(x.w, x.r ?? "something was wrong")}`] : []));
  // A link only where one can hold the title.
  const title = titleOf(markdown), from = own ? `From ${link && !/[[\]|]|…$/.test(title) ? `[[${title}]]` : `“${list.title}”`}. ` : "";
  return [
    `${from}${tallyWords(tallyOf(by))}${time ? `, in ${time}` : ""}.`,
    ...part("Something was wrong", rows("wrong", fix ? "- [ ] Fix: " : "- ")),
    ...part("Skipped", rows("skip")),
    ...part("Not reached", rows(undefined)),
    ...part("Said before the list changed", changed),
    ...part("Done", done.length ? [done.join("\n\n")] : []),
  ].join("\n\n");
}

export const resultNote = (markdown: string, list: List, g: Going, title: string, choice: ResultChoice): string => `# ${title}\n\n${resultBody(markdown, list, g, choice, true)}\n`;

/** The note with the result under its list: after the section the list ends in, before the result of the time before. */
export function resultUnder(markdown: string, g: Going, now: number, fix: boolean): string {
  const list = listOf(markdown), raw = read(markdown), last = raw.steps.at(-1);
  if (!last) return markdown;
  const own = raw.sections[last.section]?.level ?? 0;
  const headings = raw.lines.flatMap(({ text, code }, i) => { const h = i >= last.to && !code ? HEADING.exec(text) : null; return h ? [{ i, level: h[1]?.length ?? 1, result: RESULT.test(h[2] ?? "") }] : []; });
  const next = headings.find((h) => h.result || !own || h.level <= own);
  const eol = markdown.includes("\r\n") ? "\r\n" : "\n", lines = markdown.split("\n");
  const cut = next ? next.i : lines.length, before = lines.slice(0, cut).join("\n").trimEnd(), after = lines.slice(cut).join("\n");
  const block = `${"#".repeat(own || next?.level || 2)} Went through, ${longDay(now)}\n\n${resultBody(markdown, list, g, { fix, link: false }, false)}`.replace(/\n/g, eol);
  return `${before}${eol}${eol}${block}${eol}${after ? `${eol}${after}` : ""}`;
}

/** The note with every step that was done ticked, and the to-dos under it with it. Nothing else changes. */
export function tickDone(markdown: string, g: Going): string {
  const raw = read(markdown), { by } = answersOn(listOf(markdown).steps, g.answers), lines = markdown.split("\n");
  raw.steps.forEach((s, i) => {
    if (by[i]?.a !== "done") return;
    for (let at = s.from; at < s.to; at++) if (!raw.lines[at]?.code && TASK_LINE.test(raw.lines[at]?.text ?? "")) lines[at] = (lines[at] ?? "").replace(/\[ \]/, "[x]");
  });
  return lines.join("\n");
}

// ---------------------------------------------------------------- what storage holds, made safe

const str = (v: unknown): v is string => typeof v === "string";
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const stepId = (v: unknown): StepId | null => { const o = v as StepId | null; return o && typeof o === "object" && str(o.k) && str(o.s) ? { k: o.k, s: o.s, n: num(o.n) } : null; };
const remark = (v: unknown) => (str(v) && v ? { r: cleanRemark(v) } : {});

export function keptOf(v: unknown): Kept {
  const o = (v && typeof v === "object" ? v : {}) as Partial<Record<keyof Kept, unknown>>;
  const g = o.now as Partial<Going> | undefined, place = stepId(g?.place);
  const now = g && typeof g === "object" && Array.isArray(g.answers) ? {
    started: num(g.started), seen: num(g.seen), ms: num(g.ms), ...(place ? { place } : {}), ...(g.over === "all" || g.over === "early" ? { over: g.over } : {}),
    answers: g.answers.flatMap((x): Answer[] => { const id = stepId(x); return id && (x.a === "done" || x.a === "skip" || x.a === "wrong") ? [{ ...id, a: x.a, ...remark(x.r), ...(str(x.w) ? { w: x.w } : {}) }] : []; }),
  } : null;
  const runs = (Array.isArray(o.runs) ? o.runs : []).flatMap((r: Partial<Run> | null): Run[] => (r && typeof r === "object" && Array.isArray(r.notes)
    ? [{ at: num(r.at), total: num(r.total), done: num(r.done), notes: r.notes.flatMap((x) => { const id = stepId(x); return id && (x.a === "skip" || x.a === "wrong") ? [{ k: id.k, s: id.s, a: x.a, ...remark(x.r) }] : []; }) }] : []));
  return { v: 1, ...(now ? { now } : {}), runs: runs.slice(0, RUNS_MOST), ...(o.into === "under" ? { into: "under" as const } : {}) };
}

/** The same, for a change: what cannot be read (a newer Notes wrote it, or it was cut short) must not be written over. */
export function keptToChange(v: unknown): Kept {
  const o = v as { now?: { answers?: unknown } | null; runs?: unknown } | null | undefined;
  if (o && (typeof o !== "object" || Array.isArray(o) || (o.now && !Array.isArray(o.now.answers)) || (o.runs && !Array.isArray(o.runs)))) throw new Error("What was kept of this list could not be read.");
  return keptOf(v);
}

// ---------------------------------------------------------------- keys

export type Press = Verdict | "back" | "on" | "leave";
/** What a key does on a step. A letter is read by its place too, so it works on a keyboard that writes other letters. */
export function pressOf(e: Pick<KeyboardEvent, "key" | "code">): Press | null {
  const by: Record<string, Press> = { Enter: "done", d: "done", s: "skip", w: "wrong", ArrowLeft: "back", ArrowRight: "on", Escape: "leave" };
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (by[key]) return by[key] ?? null;
  return /^[a-z]$/.test(key) ? null : by[/^Key([DSW])$/.exec(e.code)?.[1]?.toLowerCase() ?? ""] ?? null;
}
