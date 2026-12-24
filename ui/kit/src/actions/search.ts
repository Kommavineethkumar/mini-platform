// Finding an action by its name or by another word for it, and what is used most (model.ts). Pure, and loaded with the list itself.
import type { Action, ActionGroup, LabOffer } from "./model";

export interface Mark { from: number; to: number }
export interface Hit { action: Action; score: number; marks: Mark[] }

/** Lower case and without accents, letter by letter so that places in it are places in `s`. */
export const plain = (s: string): string => Array.from(s, (c) => { const p = c.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(); return p.length === c.length ? p : c.length === 1 ? (p[0] ?? c) : c; }).join("");
/** Words people type that help to find nothing. */
const SMALL = new Set(["a", "an", "the", "to", "of", "in", "my", "this", "it", "do", "how", "i", "me", "is", "and", "or"]);
const wordsOf = (s: string): { at: number; word: string }[] => [...plain(s).matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({ at: m.index, word: m[0] }));
const asked = (q: string): string[] => { const all = wordsOf(q).map((w) => w.word), told = all.filter((w) => !SMALL.has(w)); return told.length ? told : all; };

/** One letter wrong, missing, extra or swapped with the next. */
export function oneOff(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const ra = a.slice(i), rb = b.slice(i);
  return ra.slice(1) === rb.slice(1) || ra.slice(1) === rb || ra === rb.slice(1) || (ra[0] === rb[1] && ra[1] === rb[0] && ra.slice(2) === rb.slice(2));
}

/** `term` spread over a name's letters, each jump landing on the start of a word: "fif" is Find in files. */
function initials(term: string, words: readonly { at: number; word: string }[]): Mark[] | null {
  const marks: Mark[] = [];
  let i = 0;
  for (const { at, word } of words) {
    let n = 0;
    while (i + n < term.length && n < word.length && word[n] === term[i + n]) n++;
    if (!n && !marks.length) return null; // the first word has to count, or anything matches anything
    if (n) { marks.push({ from: at, to: at + n }); i += n; }
    if (i === term.length) return marks;
  }
  return null;
}

/** How well one thing answers what was typed, or null. Every word typed has to be found somewhere. */
export function match(action: Pick<Action, "name" | "words" | "sub">, group: string, q: string): { score: number; marks: Mark[] } | null {
  const terms = asked(q);
  if (!terms.length) return { score: 0, marks: [] };
  const name = wordsOf(action.name), other = wordsOf(action.words ?? ""), about = wordsOf(`${group} ${action.sub ?? ""}`);
  let score = 0;
  const marks: Mark[] = [];
  for (const [n, term] of terms.entries()) {
    const start = name.find((w) => w.word.startsWith(term));
    if (start) { score += (start.word === term ? 12 : 9) + (start === name[n] ? 2 : 0); marks.push({ from: start.at, to: start.at + term.length }); continue; }
    if (other.some((w) => w.word === term)) { score += 9; continue; }
    if (term.length > 1 && other.some((w) => w.word.startsWith(term))) { score += 6; continue; }
    if (term.length > 1 && about.some((w) => w.word.startsWith(term))) { score += 3; continue; }
    const far = term.length > 1 ? initials(term, name) : null;
    if (far) { score += 4; marks.push(...far); continue; }
    const inside = term.length > 2 ? name.find((w) => w.word.includes(term)) : undefined;
    if (inside) { const at = inside.at + inside.word.indexOf(term); score += 3; marks.push({ from: at, to: at + term.length }); continue; }
    // A slip of the finger, in a word long enough that it can't be another one.
    const near = term.length > 3 ? name.find((w) => oneOff(term, w.word) || (w.word.length > term.length && oneOff(term, w.word.slice(0, term.length)))) : undefined;
    if (near) { score += 3; marks.push({ from: near.at, to: near.at + near.word.length }); continue; }
    if (term.length > 3 && other.some((w) => oneOff(term, w.word))) { score += 2; continue; }
    return null;
  }
  const whole = plain(q).trim();
  if (plain(action.name).startsWith(whole)) score += 8;
  else if (whole.includes(" ") && plain(action.words ?? "").includes(whole)) score += 6;
  marks.sort((a, b) => a.from - b.from);
  return { score: score / terms.length + (terms.length > 1 ? 1 : 0), marks: marks.filter((m, i) => !i || m.from >= marks[i - 1]!.to) };
}

/** Uses by id: how many, and when last (ms). Kept by the app in its own storage. */
export type Uses = Readonly<Record<string, readonly [times: number, at: number]>>;
export const USES_KEPT = 60;
const WEEK = 7 * 86_400_000;
/** What a use counts for fades by half each week, so the top of the list is what a person does now. */
export const usedMuch = (uses: Uses, id: string, now: number): number => { const u = uses[id]; return u ? u[0] * 0.5 ** (Math.max(0, now - u[1]) / WEEK) : 0; };
export function usedOnce(uses: Uses, id: string, now: number): Uses {
  const next: Record<string, readonly [number, number]> = { ...uses, [id]: [usedMuch(uses, id, now) + 1, now] };
  const ids = Object.keys(next);
  if (ids.length > USES_KEPT) for (const old of ids.sort((a, b) => usedMuch(next, a, now) - usedMuch(next, b, now)).slice(0, ids.length - USES_KEPT)) delete next[old];
  return next;
}
/** What storage holds, whoever wrote it. */
export function readUses(raw: unknown): Uses {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter((e): e is [string, [number, number]] => Array.isArray(e[1]) && e[1].length === 2 && e[1].every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0)).slice(0, USES_KEPT));
}

export interface Section { id: string; name: string; hits: Hit[] }
/** How many the list puts first for having been used. */
export const USED_FIRST = 6;

/** The list with nothing typed: what is used most, then everything by group, what can be done now before what can't. */
export function byGroup(actions: readonly Action[], groups: readonly ActionGroup[], uses: Uses, now: number): Section[] {
  const hit = (action: Action): Hit => ({ action, score: 0, marks: [] });
  const can = actions.filter((a) => a.run);
  const used = can.filter((a) => !a.why && usedMuch(uses, a.id, now) > 0).sort((a, b) => usedMuch(uses, b.id, now) - usedMuch(uses, a.id, now)).slice(0, USED_FIRST);
  const rest = can.filter((a) => !used.includes(a));
  return [
    { id: "used", name: "Used most", hits: used.map(hit) },
    ...groups.map((g) => { const its = rest.filter((a) => a.group === g.id); return { id: g.id, name: g.name, hits: [...its.filter((a) => !a.why), ...its.filter((a) => a.why)].map(hit) }; }),
  ].filter((s) => s.hits.length);
}

/** What answers `q`, best first. What can't be done now is found too, after what can when they are as good. */
export function search(actions: readonly Action[], groups: readonly ActionGroup[], q: string, uses: Uses, now: number): Hit[] {
  const names = new Map(groups.map((g) => [g.id, g.name]));
  return actions.filter((a) => a.run).flatMap((action, i) => {
    const m = match(action, names.get(action.group) ?? "", q);
    return m ? [{ action, marks: m.marks, i, score: m.score + Math.min(3, usedMuch(uses, action.id, now)) - (action.why ? 3 : 0) }] : [];
  }).sort((a, b) => b.score - a.score || a.i - b.i).map(({ action, score, marks }) => ({ action, score, marks }));
}

/** Labs that are off and whose words answer `q`. Asked with whole words only: a guess about something a person does not have is noise. */
export const LABS_OFFERED = 3;
export function labsFor(labs: readonly LabOffer[], q: string): LabOffer[] {
  const terms = asked(q);
  if (!terms.length || terms.join("").length < 3) return [];
  return labs.flatMap((lab) => {
    const name = wordsOf(lab.name), about = wordsOf(lab.about);
    let score = 0;
    for (const t of terms) {
      if (name.some((w) => w.word.startsWith(t))) score += 3;
      else if (t.length > 2 && about.some((w) => w.word === t || (t.length > 3 && w.word.startsWith(t)))) score += 1;
      else return [];
    }
    return [{ lab, score }];
  }).sort((a, b) => b.score - a.score).slice(0, LABS_OFFERED).map((x) => x.lab);
}
