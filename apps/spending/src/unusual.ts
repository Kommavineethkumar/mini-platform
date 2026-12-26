// What stands out in a period, each with its reason. Only what a person would want to look at again: every rule needs enough from before
// to know what is usual, and an amount that matters beside a usual month. With too little to go by it says nothing. Pure.
import { type Book, categoryName, type Entry, OTHER, sum } from "./book";
import { addMonths, beginsWithDate, dayCount, dayInWords, daysInMonth, monthName, monthOf } from "./days";
import { perCategory, shopKey, shopName } from "./insights";
import type { Cash } from "./money";
import { roughly, type Say } from "./month";
import { SO_FAR_NOTE } from "./soFar";

/** twice: the same charge again; price: a monthly one that rose; far: far above what is usual for its shop or category; new: a large
 *  amount at a shop not seen before; month: a category far above its usual month. */
export type FindingKind = "twice" | "price" | "far" | "new" | "month";
export interface Finding {
  /** What it is remembered by when the person says it is not unusual. */
  key: string;
  kind: FindingKind;
  /** The shop, or the category for "month" and for an entry judged by its category. */
  name: string; category: string;
  date: string; amount: number;
  /** What it usually is; null where nothing was there before. */
  usual: number | null;
  /** How many entries: of the same charge, or at the old price. */
  times: number;
  /** Its entries: what spending.search.v1 takes. */
  from: string; to: string; shop?: string;
  /** What it cost beyond the usual, to put the largest first. */
  extra: number;
}

export const FINDINGS_MAX = 5;
/** Finished months before any of this is said, and before a category's month is judged. */
const MONTHS_LEAST = 2, CATEGORY_MONTHS = 3, CATEGORY_LOOK = 6;
const SHOP_LEAST = 4, CATEGORY_LEAST = 10, ALL_LEAST = 30;

const median = (list: readonly number[]): number => { const s = [...list].sort((a, b) => a - b), mid = s.length >> 1; return s.length % 2 ? s[mid] ?? 0 : Math.round(((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2); };
const apart = (a: Entry, b: Entry): number => dayCount(b.date) - dayCount(a.date);
const monthly = (days: number): boolean => days >= 25 && days <= 35;
const push = <K, V>(m: Map<K, V[]>, k: K, v: V): void => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };

/**
 * `byMonth` holds the period and up to a year before it. `first`: the earliest month with any entries. All that was found, the largest
 * first; the caller leaves out what the person has settled and shows a few.
 */
export function unusual(byMonth: ReadonlyMap<string, readonly Entry[]>, period: readonly string[], first: string, book: Book, today: string): Finding[] {
  const now = monthOf(today), months = [...byMonth.keys()].filter((m) => m >= first && m <= now).sort(), over = months.filter((m) => m < now);
  if (over.length < MONTHS_LEAST) return [];
  const usualMonth = median(over.map((m) => sum(byMonth.get(m) ?? [])));
  if (usualMonth <= 0) return [];
  const matters = usualMonth * 0.02, judged = new Set(period.filter((m) => m >= addMonths(first, MONTHS_LEAST)));
  const all = months.flatMap((m) => byMonth.get(m) ?? []).filter((e) => e.date <= today).sort((a, b) => (a.date === b.date ? a.at - b.at : a.date < b.date ? -1 : 1));
  const paid = all.filter((e) => !e.back && e.note !== SO_FAR_NOTE), found: Finding[] = [], used = new Set<string>();
  const catOf = (e: Entry): string => (book.categories.some((c) => c.id === e.cat) ? e.cat : OTHER), keys = new Map(paid.map((e) => [e.id, shopKey(e.what)] as const)), shopFor = (e: Entry): string => keys.get(e.id) ?? "";
  const shops = new Map<string, Entry[]>();
  for (const e of paid) if (shopFor(e)) push(shops, shopFor(e), e);
  const add = (e: Entry, f: Pick<Finding, "kind" | "usual" | "times" | "extra"> & Partial<Finding>): void => {
    used.add(e.id);
    found.push({ key: `entry:${e.id}`, name: shopName(e.what) || categoryName(book, catOf(e)), category: categoryName(book, catOf(e)), date: e.date, amount: e.amount, from: e.date, to: e.date, ...(shopFor(e) ? { shop: shopName(e.what) } : {}), ...f });
  };

  for (const list of shops.values()) {
    // The same amount on the same or the next day, once: a shop where that happens again and again is only visited often.
    const runs: Entry[][] = [], byAmount = new Map<number, Entry[]>();
    for (const e of list) push(byAmount, e.amount, e);
    for (const same of byAmount.values()) {
      let run: Entry[] = [];
      for (const e of same) { const last = run[run.length - 1]; if (last?.part && last.part.id === e.part?.id) continue; if (last && apart(last, e) <= 1) run.push(e); else { if (run.length > 1) runs.push(run); run = [e]; } }
      if (run.length > 1) runs.push(run);
    }
    const [run] = runs, a = run?.[0], z = run?.[run.length - 1];
    if (runs.length === 1 && run && a && z && apart(a, z) <= 1 && judged.has(monthOf(z.date)) && a.amount >= matters / 2
      && !all.some((e) => e.back && e.amount === a.amount && e.date >= a.date && shopKey(e.what) === shopFor(a))) {
      for (const e of run) used.add(e.id);
      add(z, { kind: "twice", key: `twice:${a.id}`, usual: null, times: run.length, from: a.date, extra: a.amount * (run.length - 1) });
    }
    // Paid monthly at one price at least three times, and then more.
    for (let i = list.length - 1; i >= 3; i--) {
      const e = list[i], old = list[i - 1], next = list[i + 1];
      if (!e || !old || used.has(e.id) || !judged.has(monthOf(e.date)) || e.amount <= old.amount * 1.02 || (next && next.amount < e.amount)) continue;
      let j = i - 1;
      if (!monthly(apart(old, e))) continue;
      while (j > 0) { const p = list[j - 1], q = list[j]; if (!p || !q || p.amount !== old.amount || !monthly(apart(p, q))) break; j--; }
      if (i - j < 3 || (next && !monthly(apart(e, next)))) continue;
      add(e, { kind: "price", usual: old.amount, times: i - j, from: list[j]?.date ?? e.date, extra: e.amount - old.amount });
      break;
    }
  }

  // One look through all of it, the earliest first, with what came before each.
  const seen = { shop: new Map<string, number[]>(), cat: new Map<string, number[]>(), all: [] as number[] };
  for (const e of paid) {
    const key = shopFor(e), cat = catOf(e), mine = seen.shop.get(key) ?? [], theirs = seen.cat.get(cat) ?? [];
    if (e.amount >= matters && judged.has(monthOf(e.date)) && !used.has(e.id)) {
      const byShop = key !== "" && mine.length >= SHOP_LEAST, most = (l: readonly number[]): number => l.reduce((n, v) => Math.max(n, v), 0);
      if (byShop) {
        if (e.amount > most(mine) * 1.25) { const usual = median(mine); if (e.amount >= usual * 2.5 && e.amount - usual >= matters) add(e, { kind: "far", usual, times: mine.length, extra: e.amount - usual }); }
      } else if (key && !mine.length && seen.all.length >= ALL_LEAST && e.amount >= usualMonth * 0.1 && e.amount >= median(seen.all) * 4 && seen.all.filter((n) => n < e.amount).length >= seen.all.length * 0.95) {
        add(e, { kind: "new", usual: null, times: 0, extra: e.amount });
      } else if (theirs.length >= CATEGORY_LEAST && e.amount > most(theirs) * 1.5) {
        const usual = median(theirs);
        if (e.amount >= usual * 5 && e.amount >= usualMonth * 0.05) { const name = categoryName(book, cat); add(e, { kind: "far", usual, times: 0, extra: e.amount - usual, name: shopName(e.what) || name }); }
      }
    }
    if (key) push(seen.shop, key, e.amount);
    push(seen.cat, cat, e.amount);
    seen.all.push(e.amount);
  }

  // A category's month against the months before it. One large entry that is told of already is not told of twice.
  const sums = new Map(months.map((m) => [m, perCategory(byMonth.get(m) ?? [], book)]));
  for (const c of book.categories) {
    let best: Finding | undefined;
    for (const m of months) {
      const before = months.filter((x) => x < m).slice(-CATEGORY_LOOK).map((x) => sums.get(x)?.get(c.id) ?? 0), total = sums.get(m)?.get(c.id) ?? 0, usual = median(before), extra = total - usual;
      if (!judged.has(m) || before.length < CATEGORY_MONTHS || usual <= 0 || total < usual * 1.6 || total <= Math.max(...before) * 1.15 || extra < usualMonth * 0.1 || (best && extra <= best.extra)) continue;
      if ((byMonth.get(m) ?? []).some((e) => used.has(e.id) && catOf(e) === c.id && e.amount >= extra * 0.6)) continue;
      const to = `${m}-${daysInMonth(m)}`;
      best = { key: `month:${c.id}:${m}`, kind: "month", name: c.name, category: c.name, date: m === now ? today : to, amount: total, usual, times: before.length, from: `${m}-01`, to, extra };
    }
    if (best) found.push(best);
  }
  return found.sort((a, b) => b.extra - a.extra || (a.key < b.key ? -1 : 1));
}

/** The largest few, the latest first. */
export const topFindings = <T extends Pick<Finding, "date">>(found: readonly T[]): T[] => found.slice(0, FINDINGS_MAX).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

type Told = Pick<Finding, "kind" | "name" | "category" | "date" | "from" | "amount" | "usual" | "times">;
/** What was found, and why it is said. */
export function findingWords(f: Told, today: string, cash: Cash, say: Say): { title: string; why: string } {
  const day = (d: string): string => { const w = dayInWords(d, today); return beginsWithDate(w) ? `on ${w}` : w; }, Day = (d: string): string => { const w = day(d); return w.slice(0, 1).toUpperCase() + w.slice(1); };
  const usual = say(roughly(f.usual ?? 0, cash)), sumOf = say(f.amount);
  if (f.kind === "twice") return { title: `${f.name}, ${sumOf} ${f.times === 2 ? "twice" : `${f.times} times`}`, why: `The same amount ${f.from === f.date ? `${f.times === 2 ? "twice" : "again"} ${day(f.date)}` : `${day(f.from)} and ${day(f.date)}`}. It may have been charged more than once.` };
  if (f.kind === "price") return { title: `${f.name} went up to ${sumOf}`, why: `${Day(f.date)}. It was ${say(f.usual ?? 0)} each of the ${f.times} months before.` };
  if (f.kind === "new") return { title: `${f.name}, ${sumOf}`, why: `${Day(f.date)}. A large amount, and there was nothing with this name in the year before.` };
  if (f.kind === "month") return { title: `${f.name}, ${sumOf} in ${monthName(monthOf(f.date), today)}${monthOf(f.date) === monthOf(today) ? " so far" : ""}`, why: `The months before were usually about ${usual}.` };
  return { title: `${f.name}, ${sumOf}`, why: `${Day(f.date)}. ${f.times ? `It is usually about ${usual} there.` : `An entry in ${f.category} is usually about ${usual}.`}` };
}
