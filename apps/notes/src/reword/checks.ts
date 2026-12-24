// What a person would want to know before they take new words: a number, date, amount, name, address, link or to-do that is gone,
// or that was not there before. Pure, and the same reading of numbers, dates and names as the answers of "Ask your notes".
import { namesIn, unsureIn } from "../ask/answer";
import type { Change } from "../format/lines";
import { made } from "./diff";
import { spansIn } from "./plan";

export interface Fact { what: string; words: string; gone: boolean; /** The change it is in, by its place among them. */ at: number }

const ITEM = /^[ \t]*(?:>[ \t]*)*(?:[-*+]|\d{1,9}[.)])[ \t]+/gm, BOX = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[([ xX])\][ \t]+(.*)$/gm;
const SIGN = /^[$€£¥₹]/, MONEY = /^\s?(?:%|percent|euros?|eur|dollars?|usd|pounds?|gbp|rupees?|inr|kr|chf|[$€£¥₹])(?![\p{L}\p{N}])/iu;

function whatIs(words: string, text: string): string {
  if (/@|^https?:|^www\./i.test(words)) return "address";
  if (!/\p{N}/u.test(words)) return "name";
  if (SIGN.test(words) || /%$/.test(words)) return "amount";
  if (/\d{4}-\d{2}-\d{2}|\p{L}{3,}\.? \d|\d(?:st|nd|rd|th)?(?: of)? \p{L}{3,}/u.test(words)) return "date";
  const i = text.indexOf(words);
  return i >= 0 && MONEY.test(text.slice(i + words.length)) ? "amount" : "number";
}

interface Kept { src: string; kind: string; name: string }
const keptIn = (text: string): Kept[] => text.split("\n").flatMap((l) => spansIn(l)).filter((s) => !/^(?:[⟦⟧]|\\\|)$/.test(s.src));
/** The words alone, without the links, tags and code, which are looked at by themselves. */
const bare = (text: string): string => text.split("\n").map((l) => { let s = l; for (const x of spansIn(l).reverse()) s = `${s.slice(0, x.from)} ${s.slice(x.to)}`; return s; }).join("\n").replace(ITEM, "").replace(/\*\*|__|~~/g, "");
const boxes = (text: string) => [...text.matchAll(BOX)].map((m) => ({ done: m[1] !== " ", words: (m[2] ?? "").trim() }));

/** What `changes` take out of `text` between `from` and `to`, and what they bring in. `wish`: what the person asked for may say it. */
export function factsOf(text: string, from: number, to: number, changes: readonly Change[], wish: string, today: string): Fact[] {
  if (!changes.length) return [];
  const was = text.slice(from, to), now = made(text, changes, from, to), out: Fact[] = [];
  // Where each change is in the old text and in the new one; a date can be gone with one half of it.
  let by = -from;
  const there = changes.map((c) => { const a = c.from + by; by += c.insert.length - (c.to - c.from); return { gone: [c.from - from, c.to - from] as const, now: [a, a + c.insert.length] as const }; });
  const at = (words: string, gone: boolean) => {
    const all = gone ? was : now;
    for (let i = all.indexOf(words); i >= 0; i = all.indexOf(words, i + 1)) { const n = there.findIndex((t) => { const [a, b] = gone ? t.gone : t.now; return a < i + words.length && b > i; }); if (n >= 0) return n; }
    return -1;
  };
  const add = (what: string, words: string, gone: boolean, src = words) => { if (out.every((f) => f.words !== words || f.gone !== gone)) out.push({ what, words, gone, at: at(src, gone) }); };
  const line = (shown: string) => ({ shown, note: "", heading: "", updatedAt: 0 });
  for (const w of unsureIn(bare(was), [line(now)], "", today, namesIn([line(was)]))) add(whatIs(w, was), w, true);
  for (const w of unsureIn(bare(now), [line(was)], wish, today)) add(whatIs(w, now), w, false);
  const had = keptIn(was), has = keptIn(now);
  for (const [a, b, gone] of [[had, has, true], [has, had, false]] as const) {
    const left = b.map((s) => s.src);
    for (const s of a) {
      const i = left.indexOf(s.src);
      if (i >= 0) left.splice(i, 1);
      else add(s.kind === "note" ? "link" : s.kind, s.name, gone, s.src);
    }
  }
  const before = boxes(was), after = boxes(now);
  if (after.length < before.length) for (const b of before.filter((x) => !after.some((y) => y.words === x.words)).slice(0, before.length - after.length)) add("to-do", b.words, true);
  else if (after.length === before.length && after.filter((b) => b.done).length !== before.filter((b) => b.done).length) add("tick", "of a to-do", true, "x");
  return out;
}
