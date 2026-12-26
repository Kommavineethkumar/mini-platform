// "Weekly round-up" (Labs, this app's `labsRoundUp` setting, off by default). One week's check-ins from everyone, rearranged into
// one page: by person or by section, each line once. Pure: RoundUpPage.tsx draws it.
//
// Nothing is summarised or left out quietly. A line a person wrote in several check-ins shows once, where their latest check-in put
// it; a next step or blocker their latest check-in no longer has keeps the day it was written. Answers to the project's own questions
// stand under each question as it was asked. A post in another shape is shown whole.
import { healthLabel, type Update } from "./core";
import { answersIn, authorId, isAutomatic, isCapped, newestFirst, parseCheckin, sameWords, type Entry } from "./checkinBody";
import { dateWords } from "./days";
import { weekStart } from "./weeks";

export type Section = "done" | "next" | "blockers";
export type Grouping = "person" | "section";
export const SECTIONS: readonly { id: Section; title: string }[] = [{ id: "done", title: "Completed" }, { id: "next", title: "Up next" }, { id: "blockers", title: "Blockers" }];

/** One line, the indented lines under it, and who wrote it. `from`: when, if it is not in that person's latest check-in any more. */
export interface Line { text: string; more: string[]; who: string[]; from: number | null }
export type Lines = Record<Section, Line[]>;
/** The answers to one of the project's own questions. */
export interface Asked { question: string; lines: Line[] }
export interface Person { key: string; name: string; health: string; lines: Lines; asked: Asked[] }
export interface RoundUp {
  start: number; end: number;
  /** The check-ins it is made of, oldest first, and those of them that are in another shape. */
  used: Update[]; others: Update[];
  people: Person[]; sections: Lines; asked: Asked[];
  /** Some of the week is older than the oldest update the list holds. */
  partial: boolean;
  /** Whether several people can write to this list, and whether anyone checked in more than once. */
  shared: boolean; repeats: boolean;
}

const none = (): Lines => ({ done: [], next: [], blockers: [] });
const byName = (a: Person, b: Person) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key);
/** The post's writer. In a shared list one with no id is nobody we can match, so it stands alone. */
const writer = (u: Update, shared: boolean): string => shared ? authorId(u) ?? `update:${u.id}` : "only-me";

function healthOf(posts: readonly Update[]): string {
  const chosen = posts.filter(u => !isAutomatic(u)), [latest] = chosen;
  if (!latest) return "";
  const n = chosen.length, differed = chosen.some(u => u.health !== latest.health);
  return `${healthLabel(latest.health)}${n > 1 ? `, by the last of ${n} check-ins${differed ? ", which differed" : ""}` : ""}`;
}

/** The answers under a question, begun when there are none yet. The same question written with other case or punctuation is one. */
function under(all: Asked[], question: string): Line[] {
  const words = sameWords(question), there = all.find(a => sameWords(a.question) === words) ?? { question, lines: [] };
  if (!all.includes(there)) all.push(there);
  return there.lines;
}

/** One person's lines, newest check-in first. */
function linesOf(posts: readonly Update[], name: string): Pick<Person, "lines" | "asked"> {
  const out = none(), asked: Asked[] = [], placed = new Map<string, { update: string; lines: Line[] }>();
  let latest: string | null = null;
  for (const u of posts) {
    const parts = parseCheckin(u.body);
    if (!parts) continue;
    latest ??= u.id;
    /** `once`: what a line is known by. A name under one question and the same name under another are two things. */
    const place = (entry: Entry, to: Line[], once: string, stands: boolean) => {
      const words = `${once}\n${sameWords(entry.text)}`, before = placed.get(words);
      if (before && before.update !== u.id) {
        // The same line in an earlier check-in: only the notes under it that are not there yet are added.
        const [line] = before.lines;
        if (line) line.more.push(...entry.more.filter(m => !line.more.some(x => sameWords(x) === sameWords(m))));
        return;
      }
      const line: Line = { text: entry.text, more: [...entry.more], who: [name], from: stands || u.id === latest ? null : u.createdAt };
      to.push(line);
      placed.set(words, { update: u.id, lines: [...(before?.lines ?? []), line] });
    };
    for (const { id } of SECTIONS) for (const entry of parts[id]) place(entry, out[id], "", id === "done");
    for (const a of answersIn(u.body)) for (const entry of a.entries) place(entry, under(asked, a.asked), sameWords(a.asked), false);
  }
  return { lines: out, asked: asked.filter(a => a.lines.length) };
}

/** Everyone's lines together. The same line from two people shows once with both names, unless either has notes under it. */
function together(people: readonly Person[]): Pick<RoundUp, "sections" | "asked"> {
  const out = none(), asked: Asked[] = [];
  const add = (to: Line[], line: Line) => {
    const same = line.more.length ? undefined : to.find(l => !l.more.length && l.from === null && line.from === null && sameWords(l.text) === sameWords(line.text));
    if (same) same.who.push(...line.who); else to.push({ ...line, who: [...line.who] });
  };
  for (const { id } of SECTIONS) for (const person of people) for (const line of person.lines[id]) add(out[id], line);
  for (const person of people) for (const a of person.asked) for (const line of a.lines) add(under(asked, a.question), line);
  return { sections: out, asked };
}

/** The week that starts `back` weeks before the one `now` is in. */
export const roundUp = (feed: readonly Update[], now: number, back: number, shared: boolean): RoundUp => roundUpOf(feed, { start: weekStart(now, -back), end: weekStart(now, 1 - back) }, shared);
/** Any stretch of time, `end` left out. */
export function roundUpOf(feed: readonly Update[], { start, end }: { start: number; end: number }, shared: boolean): RoundUp {
  const posts = newestFirst(feed).filter(u => u.createdAt >= start && u.createdAt < end);
  const mine = new Map<string, Update[]>();
  for (const u of posts) { const key = writer(u, shared); mine.set(key, [...(mine.get(key) ?? []), u]); }
  const people = [...mine].map(([key, list]): Person => {
    const name = list[0]?.author?.name || "Someone";
    return { key, name, health: healthOf(list), ...linesOf(list, name) };
  }).filter(p => p.health || p.asked.length || SECTIONS.some(s => p.lines[s.id].length)).sort(byName);
  const used = [...posts].reverse();
  return { start, end, used, others: used.filter(u => !parseCheckin(u.body)), people, ...together(people),
    partial: isCapped(feed, shared) && start < Math.min(...feed.map(u => u.createdAt)),
    shared, repeats: [...mine.values()].some(list => list.filter(u => parseCheckin(u.body)).length > 1) };
}

/** "7 Dec to 13 Dec 2026", with "so far" while the week is not over. */
export function weekWords(r: RoundUp, now: number): string {
  const last = r.end - 1, split = new Date(r.start).getFullYear() !== new Date(last).getFullYear();
  return `${dateWords(r.start, now, split)} to ${dateWords(last, now, true)}${r.end > now ? ", so far" : ""}`;
}

const some = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** Lines as this grouping shows them, so the numbers match the page. */
export function counts(r: RoundUp, by: Grouping): string {
  const total = (id: Section) => by === "section" ? r.sections[id].length : r.people.reduce((n, p) => n + p.lines[id].length, 0);
  const checkins = r.used.length - r.others.length, other = r.others.length;
  const posts = [checkins || !other ? some(checkins, "check-in", "check-ins") : "", other ? some(other, "other update", "other updates") : ""].filter(Boolean).join(" and ");
  const from = r.people.length > 1 ? `, from ${r.people.length} people` : "";
  return `${posts}${from}. ${total("done")} completed, ${total("next")} up next, ${some(total("blockers"), "blocker", "blockers")}${r.asked.length ? `, and answers to ${some(r.asked.length, "question", "questions")}` : ""}.`;
}

/** What stands after a line: who wrote it, and the day when it is not in their latest check-in. */
export function lineNote(line: Line, names: boolean, now: number): string {
  return [names ? line.who.join(", ") : "", line.from === null ? "" : `from ${dateWords(line.from, now)}`].filter(Boolean).join(", ");
}

/** What to know before going by the page; empty when there is nothing to say. */
export const caveats = (r: RoundUp): string[] => [
  ...(r.repeats ? [`A line written in several check-ins shows once, where ${r.shared ? "that person’s" : "the"} latest one put it. A line with a day after it is not in ${r.shared ? "their" : "the"} latest check-in.`] : []),
  ...(r.partial ? ["Only the most recent updates are loaded, so earlier ones from this week may be missing."] : []),
];

const time = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
/** One post named so it can be found: who, when, and its title when it has one. */
export const usedLabel = (u: Update, names: boolean, now: number): string =>
  [names ? u.author?.name || "Someone" : "", `${dateWords(u.createdAt, now)}, ${time(u.createdAt)}`, u.title ?? ""].filter(Boolean).join(" · ");

/** The whole page as text to paste elsewhere, plain or as Markdown. */
export function asText(r: RoundUp, by: Grouping, format: "text" | "markdown", now: number): string {
  const md = format === "markdown", names = r.shared, out: string[] = [];
  const gap = () => { if (out.at(-1) !== "") out.push(""); };
  const head = (level: number, text: string) => { gap(); out.push(md ? `${"#".repeat(level)} ${text}` : text); if (md) gap(); };
  const lines = (level: number, all: Lines, asked: readonly Asked[], withNames: boolean) => {
    for (const { title, list } of [...SECTIONS.map(s => ({ title: s.title, list: all[s.id] })), ...asked.map(a => ({ title: a.question, list: a.lines }))]) {
      if (!list.length) continue;
      head(level, title);
      for (const line of list) {
        const note = lineNote(line, withNames, now);
        out.push(`- ${line.text}${note ? ` (${note})` : ""}`, ...line.more.map(m => `  - ${m}`));
      }
    }
  };
  out.push(md ? `# Weekly round-up, ${weekWords(r, now)}` : `Weekly round-up, ${weekWords(r, now)}`, ...(md ? [""] : []), counts(r, by));
  if (by === "person" && names) for (const p of r.people) {
    head(2, p.name);
    if (p.health) out.push(p.health);
    lines(3, p.lines, p.asked, false);
  } else {
    const health = r.people.filter(p => p.health);
    if (health.length) { head(2, "Health"); out.push(...health.map(p => `- ${names ? `${p.name}: ` : ""}${p.health}`)); }
    lines(2, r.sections, r.asked, names);
  }
  if (r.others.length) {
    head(2, "Other updates");
    r.others.forEach((u, i) => {
      if (i) out.push("");
      out.push(usedLabel(u, names, now), ...(md ? [""] : []), ...u.body.replace(/\r\n?/g, "\n").trim().split("\n").map(l => (md ? `> ${l}` : `  ${l}`).trimEnd()));
    });
  }
  head(2, "Made from");
  out.push(...r.used.map(u => `- ${usedLabel(u, names, now)}`));
  const notes = caveats(r);
  if (notes.length) { gap(); out.push(...notes); }
  return out.join("\n");
}
