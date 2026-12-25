// What is different between two versions of a watched page (./history.ts), the way a person would say it: “Sold out” became “Buy tickets”,
// the price went down to €49, two lines are new. What counts as a change is what counted when the page was checked, so nothing is shown
// that Mini would call noise. Pure; ui/WatchHistory.tsx draws it.
import { diffParagraphs, noiseKey } from "../../core/lookAgain";
import { differ, type Version } from "./history";
import { cut } from "./page";
import { same } from "./rule";
import { priceWords } from "./shop";
import type { PricePoint, Watch } from "./types";

/** A piece of a line that is as it was, or is only in the one before (`was`) or in the one now (`now`). */
export interface Piece { text: string; is?: "was" | "now" }
/** One thing that is different. `became`: a line whose words changed, with both lines and the pieces that tell them apart. */
export interface Became { kind: "became"; was: string; now: string; pieces: Piece[] }
export type Change = { kind: "new" | "gone"; text: string } | Became;

export interface Changes {
  list: Change[];
  /** Of a price or stock: "The price went down to €49, from €59", "Sold out", "Can be bought again". */
  price?: string;
  /** Whether it can be bought is part of that. */
  stock?: true;
}

type Side = Pick<Version, "lines" | "price">;
const words = (s: string): string[] => s.split(/\s+/).filter(Boolean);

interface Line { text: string; key: string; words: string[]; used: boolean }
const lineOf = (text: string): Line => ({ text, key: noiseKey(text), words: words(same(text)), used: false });
/** How alike two lines are: words they share, of the longer one. */
function alike(a: Line, b: Line): number {
  if (a.key === b.key) return 1;
  const most = Math.max(a.words.length, b.words.length, 1), left = new Map<string, number>();
  if (Math.min(a.words.length, b.words.length) / most < ALIKE) return 0;
  for (const w of a.words) left.set(w, (left.get(w) ?? 0) + 1);
  let shared = 0;
  for (const w of b.words) { const n = left.get(w) ?? 0; if (n) { left.set(w, n - 1); shared++; } }
  return shared / most;
}
/** From here on two lines are the same line with other words in it. */
const ALIKE = 0.5;
/** Two lines as short as this, one in the place of the other, are one that changed: "Sold out" and "Buy tickets" share no word. */
const SHORT = 40;

/** As many pairs of lines are looked at for one place of the page. */
const PAIRS_MAX = 20_000;

/** The two lines word by word, with what is the same between them once. */
export function pieces(was: string, now: string): Piece[] {
  const out: Piece[] = [], put = (text: string, is?: Piece["is"]): void => { const last = out[out.length - 1]; if (last && last.is === is) last.text += ` ${text}`; else out.push({ text, ...(is ? { is } : {}) }); };
  // Alternating words that changed read as one change: “the old one” then “the new one”, never word for word in turns.
  let gone: string[] = [], came: string[] = [];
  const flush = (): void => { if (gone.length) put(gone.join(" "), "was"); if (came.length) put(came.join(" "), "now"); gone = []; came = []; };
  for (const step of diffParagraphs(words(was), words(now))) {
    if (step.kind === "removed") gone.push(step.text);
    else if (step.kind === "added") came.push(step.text);
    else { flush(); put(step.text); }
  }
  flush();
  return out;
}
const became = (was: string, now: string): Became => ({ kind: "became", was, now, pieces: pieces(was, now) });

/** Lines gone and lines new at one place of the page, each new one with the gone one it came from. */
function paired(gone: readonly string[], came: readonly string[]): Change[] {
  const left = gone.map(lineOf), out: Change[] = [];
  // A page that was written anew has no lines that became others: only the same words with another figure are looked for.
  const all = gone.length * came.length <= PAIRS_MAX, byKey = new Map<string, Line[]>();
  if (!all) for (const g of left) { const same = byKey.get(g.key); if (same) same.push(g); else byKey.set(g.key, [g]); }
  const from = came.map((text) => {
    const now = lineOf(text);
    let best: Line | undefined, most = 0;
    for (const g of all ? left : byKey.get(now.key) ?? []) { const n = g.used ? 0 : alike(g, now); if (n >= ALIKE && n > most) { best = g; most = n; if (n === 1) break; } }
    if (best) best.used = true;
    return best;
  });
  // One line stood where another stands now, whatever words they share: counted from the first line of the place, else from its last.
  for (const shift of [0, came.length - left.length]) left.forEach((g, i) => {
    const text = came[i + shift];
    if (!g.used && text !== undefined && !from[i + shift] && g.text.length <= SHORT && text.length <= SHORT) { g.used = true; from[i + shift] = g; }
  });
  came.forEach((text, i) => { const was = from[i]; out.push(was ? became(was.text, text) : { kind: "new", text }); });
  return [...out, ...left.filter((g) => !g.used).map((g): Change => ({ kind: "gone", text: g.text }))];
}

const price = (p: PricePoint | undefined): string => (p?.n === undefined ? "" : priceWords({ n: p.n, ...(p.u ? { u: p.u } : {}), ...(p.per ? { per: p.per } : {}) }));
/** What happened to the price, and to whether it can be bought. */
export function priceChange(was: PricePoint | undefined, now: PricePoint | undefined): string | undefined {
  if (!was || !now) return undefined;
  const a = price(was), b = price(now), stock = !was.out && now.out ? "Sold out" : was.out && !now.out ? "Can be bought again" : "";
  if (!a || !b || a === b) return stock ? `${stock}${stock !== "Sold out" && b ? `, at ${b}` : ""}` : undefined;
  const moved = was.u !== now.u || was.per !== now.per || was.n === undefined || now.n === undefined ? `The price is ${b} now. It was ${a}` : `The price went ${now.n < was.n ? "down" : "up"} to ${b}, from ${a}`;
  return stock ? `${stock}. ${moved}` : moved;
}

/** Everything that is different, in the order of the page. */
export function changesOf(w: Pick<Watch, "rule" | "part" | "table">, was: Side, now: Side): Changes {
  const diff = differ(w, was.lines, now.lines), cost = priceChange(was.price, now.price), extra = cost ? { price: cost, ...(!was.price?.out !== !now.price?.out ? { stock: true as const } : {}) } : {};
  // These are pairs already: a gate, a time or a status, and what it was.
  if (w.rule.kind === "details") return { ...extra, list: diff.added.map((text, i): Change => { const before = diff.gone[i]; return before ? became(before, text) : { kind: "new", text }; }) };
  const count = (lines: readonly string[]) => { const n = new Map<string, number>(); for (const l of lines) n.set(l, (n.get(l) ?? 0) + 1); return n; };
  const take = (n: Map<string, number>, l: string): boolean => { const left = n.get(l) ?? 0; if (left) n.set(l, left - 1); return left > 0; };
  const gone = count(diff.gone), came = count(diff.added), list: Change[] = [];
  let out: string[] = [], into: string[] = [];
  const flush = (): void => { if (out.length || into.length) list.push(...paired(out, into)); out = []; into = []; };
  for (const step of diffParagraphs([...was.lines], [...now.lines])) {
    if (step.kind === "same") flush();
    else if (step.kind === "removed") { if (take(gone, step.text)) out.push(step.text); }
    else if (take(came, step.text)) into.push(step.text);
  }
  flush();
  return { ...extra, list };
}

const HEAD = 60;
const quoted = (s: string): string => `“${cut(s.replace(/[“”]/g, '"'), HEAD)}”`;
/** One side of a changed line. A long one starts a few words before what is different in it. */
function near(c: Became, side: "was" | "now"): string {
  const whole = side === "was" ? c.was : c.now, at = c.pieces.findIndex((p) => p.is), lead = words(c.pieces.slice(0, at).map((p) => p.text).join(" "));
  if (whole.length <= HEAD || lead.length <= 3) return whole;
  return `…${[...lead.slice(-3), ...c.pieces.slice(at).filter((p) => !p.is || p.is === side).map((p) => p.text)].join(" ")}`;
}
/** One thing that is different, as a sentence. */
export function changeSays(c: Change): string {
  if (c.kind !== "became") return `${c.kind === "new" ? "New" : "Gone"}: ${quoted(c.text)}`;
  return `${quoted(near(c, "was"))} became ${quoted(near(c, "now"))}`;
}
const digits = (s: string | number | undefined): string => String(s ?? "").replace(/\D/g, "");
const more = (n: number): string => (n ? `, and ${n} more ${n === 1 ? "change" : "changes"}` : "");
/** The changes that the word on the price does not say already: not the line of the page with the price in it, nor the short ones of a thing that is sold out, its button and its badge. `now`: the price that `price` is about. */
export function beyondPrice({ list, price: cost, stock }: Changes, now?: PricePoint): Change[] {
  if (!cost) return list;
  return list.filter((c) => { const text = c.kind === "became" ? c.now : c.text; return !(now?.n !== undefined && digits(text).includes(digits(now.n))) && !(stock && text.length <= SHORT); });
}
/** The whole of it in one line: what matters most, and how much more there is. */
export function changesSay(changes: Changes, now?: PricePoint): string {
  const { list, price: cost } = changes;
  if (cost) return `${cost}${more(beyondPrice(changes, now).length)}`;
  // A line that became another says most, then what is new.
  const best = list.find((c) => c.kind === "became") ?? list.find((c) => c.kind === "new") ?? list[0];
  return best ? `${changeSays(best)}${more(list.length - 1)}` : "Only dates, counters or single words are different";
}

/** One change as plain text to paste anywhere: the page, its address, when Mini saw it, and every line of it, whole. */
export function changeText(page: { title: string; url: string }, changes: Changes, v: Pick<Version, "at" | "price">): string {
  const when = new Date(v.at).toLocaleString(undefined, { day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" });
  const list = beyondPrice(changes, v.price).map((c) => (c.kind === "became" ? `“${c.was}” became “${c.now}”` : `${c.kind === "new" ? "New" : "Gone"}: “${c.text}”`));
  const what = [...(changes.price ? [changes.price] : []), ...list];
  return [page.title, page.url, when, "", ...(what.length ? what : [changesSay(changes, v.price)])].join("\n");
}
