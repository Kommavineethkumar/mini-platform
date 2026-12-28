// Two people's changes to one app, put together (docs/design/builder-team-apps.md). Both started from the same version: what each of
// them changed after it is found line by line, and both sets of changes go into one page. Nothing is guessed. Where they changed the
// same lines, or both added something under one name, there is no version with both, and the person chooses. Pure.
import { checkApp } from "./app/check";
import type { AppHeader, AppPermission } from "./app/format";
import type { TeamPage } from "./teamPages";
import type { AppDraft } from "./types";

/** Lines `from` up to `to` of the older text have become `lines`. */
interface Change { from: number; to: number; lines: string[] }
/** Above this many comparisons the middle that differs counts as one change. */
const MAX_CELLS = 4_000_000;

/** What was changed from `a` to `b`, in order. */
function changes(a: readonly string[], b: readonly string[]): Change[] {
  let head = 0, tail = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const n = a.length - head - tail, m = b.length - head - tail;
  if (!n && !m) return [];
  if (!n || !m || n * m > MAX_CELLS) return [{ from: head, to: head + n, lines: b.slice(head, head + m) }];
  // The longest run of lines that both have, filled from the end. n*m is bounded, so the shorter side fits 16 bits.
  const w = m + 1, t = new Uint16Array((n + 1) * w);
  for (let x = n - 1; x >= 0; x--) for (let y = m - 1; y >= 0; y--) t[x * w + y] = a[head + x] === b[head + y] ? t[(x + 1) * w + y + 1] + 1 : Math.max(t[(x + 1) * w + y], t[x * w + y + 1]);
  const out: Change[] = [];
  let i = 0, j = 0, now: Change | undefined;
  while (i < n || j < m) {
    if (i < n && j < m && a[head + i] === b[head + j]) { now = undefined; i++; j++; continue; }
    if (!now) { now = { from: head + i, to: head + i, lines: [] }; out.push(now); }
    if (i < n && (j === m || t[(i + 1) * w + j] >= t[i * w + j + 1])) now.to = head + ++i;
    else now.lines.push(b[head + j++]);
  }
  return out;
}
/** A place that both changed in different ways: the lines that were there, and what each made of them. `at` is its first line in the older text. */
export interface Place { at: number; was: string[]; mine: string[]; theirs: string[] }
export type Side = "mine" | "theirs" | "both";
/** The text with everything that goes together, and the places that do not, in order. */
type Met = (string[] | Place)[];

/** `text` lines `from` up to `to`, with those changes made. */
const made = (text: readonly string[], list: readonly Change[], from: number, to: number): string[] => {
  const out: string[] = [];
  let at = from;
  for (const c of list) { out.push(...text.slice(at, c.from), ...c.lines); at = c.to; }
  return [...out, ...text.slice(at, to)];
};
const alike = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((l, i) => l === b[i]);

/** Where the changes of both touch, by the same line or lines beside each other, they are one place. It is settled where both made the same of it. */
function meet(base: string, mine: string, theirs: string): Met {
  const from = base.split("\n");
  return meetIn(from, changes(from, mine.split("\n")), changes(from, theirs.split("\n")));
}
function meetIn(from: readonly string[], mine: readonly Change[], theirs: readonly Change[]): Met {
  const all = [mine, theirs].flatMap((list, by) => list.map((c) => ({ c, by }))).sort((x, y) => x.c.from - y.c.from || x.c.to - y.c.to);
  const out: Met = [];
  let at = 0;
  for (let i = 0; i < all.length;) {
    const here = [all[i]];
    let to = all[i].c.to;
    for (i++; i < all.length && all[i].c.from <= to; i++) { here.push(all[i]); to = Math.max(to, all[i].c.to); }
    const start = here[0].c.from, of = (by: number) => here.filter((x) => x.by === by).map((x) => x.c), a = of(0), b = of(1);
    const m = made(from, a, start, to), t = made(from, b, start, to);
    out.push(from.slice(at, start), !b.length || alike(m, t) ? m : !a.length ? t : { at: start, was: from.slice(start, to), mine: m, theirs: t });
    at = to;
  }
  return [...out, from.slice(at)];
}
const isPlace = (x: string[] | Place): x is Place => !Array.isArray(x);
/** Both can stand one after the other only where both added something and neither changed what was there. */
export const fitsBoth = (p: Place): boolean => p.was.length === 0;
const settled = (met: Met, sides: readonly Side[]): string => {
  let n = 0;
  return met.flatMap((x) => { if (!isPlace(x)) return x; const s = sides[n++] ?? "theirs"; return s === "mine" ? x.mine : s === "both" && fitsBoth(x) ? [...x.mine, ...x.theirs] : x.theirs; }).join("\n");
};

/** Both sets of changes in one text; null where they changed the same lines, or lines beside each other, in different ways. */
export function mergeText(base: string, mine: string, theirs: string): string | null {
  const met = meet(base, mine, theirs);
  return met.some(isPlace) ? null : settled(met, []);
}

/**
 * The same for one person's page and a newer one of Mini's: there is always an answer, and the person's own stays. What both added in one
 * place is all there. In lines that both changed, words that only the person changed go into the newer lines.
 */
export function mergeMine(base: string, mine: string, theirs: string): string {
  const words = (lines: readonly string[]) => lines.join("\n").split(/(\W)/).filter(Boolean);
  return meet(base, mine, theirs).flatMap((x) => {
    if (!isPlace(x)) return x;
    if (fitsBoth(x)) return [...x.mine, ...x.theirs];
    // The person's as one change, from the first word that differs to the last: words put together from here and there say nothing.
    const was = words(x.was), own = changes(was, words(x.mine)), from = own[0]?.from ?? 0, to = own[own.length - 1]?.to ?? 0;
    const met = x.mine.length ? meetIn(was, [{ from, to, lines: made(was, own, from, to) }], changes(was, words(x.theirs))) : [x];
    return met.some(isPlace) ? x.mine : [(met as string[][]).flat().join("")];
  }).join("\n");
}

/** How often each name is given in a page: an element's id, or something its script declares. */
function names(html: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of html.matchAll(/\bid="([^"]+)"|\b(?:const|let|var|class|function)\s+([A-Za-z_$][\w$]*)/g)) { const k = m[1] !== undefined ? `#${m[1]}` : m[2]; out.set(k, (out.get(k) ?? 0) + 1); }
  return out;
}
/** Each of them added something under this name: together the page would have it twice. */
function twice(base: string, mine: string, theirs: string, both: string): boolean {
  const [b, m, t] = [base, mine, theirs].map(names), of = (x: Map<string, number>, k: string) => x.get(k) ?? 0;
  return [...names(both)].some(([k, n]) => of(m, k) > of(b, k) && of(t, k) > of(b, k) && n > Math.max(of(m, k), of(t, k)));
}

/** What an app asks for, with what each side added and without what either took away. Where both changed one, it has both's hosts. */
function mergeAsks<T extends { id: string; hosts?: string[] }>(base: readonly T[] = [], mine: readonly T[] = [], theirs: readonly T[] = []): T[] {
  const find = (list: readonly T[], id: string) => list.find((x) => x.id === id), text = (x: T | undefined) => JSON.stringify(x ?? null);
  return [...new Set([...mine, ...theirs].map((x) => x.id))].flatMap((id): T[] => {
    const b = find(base, id), m = find(mine, id), t = find(theirs, id);
    if (text(m) === text(b)) return t ? [t] : [];
    if (text(t) === text(b) || !t) return m ? [m] : [];
    if (!m) return [t];
    const hosts = [...new Set([...(m.hosts ?? []), ...(t.hosts ?? [])])];
    return [{ ...m, ...(hosts.length ? { hosts } : {}) }];
  });
}
export const mergeHeader = (base: AppHeader, mine: AppHeader, theirs: AppHeader): AppHeader => {
  const { uses: _mine, ...rest } = mine, uses = mergeAsks(base.uses, mine.uses, theirs.uses);
  const ids = (h: AppHeader) => h.permissions.map((id) => ({ id }));
  return { ...rest, permissions: mergeAsks<{ id: AppPermission }>(ids(base), ids(mine), ids(theirs)).map((p) => p.id), ...(uses.length ? { uses } : {}) };
};

/** `page` has both people's changes. "same": they changed the same part. "gone": the version that they both started from is not kept. */
export type Together = { page: TeamPage } | "same" | "gone";

const wrong = (p: TeamPage) => checkApp(p.html, p.header).filter((x) => x.severity === "error").length;

/** Two pages made from one, put together as far as they go. */
export interface Meeting {
  /** What both changed in different ways, for the person to say whose it is. None: they go together as they are. */
  places: Place[];
  /** The page with these choices, one for each place; undefined where they do not work together. */
  put(sides: readonly Side[]): TeamPage | undefined;
}
/** `base` is the page that both started from. What it asked for is not always known: then nothing that either asks for is left out. */
export function meeting(base: { html: string; header?: AppHeader | undefined }, mine: TeamPage, theirs: TeamPage): Meeting {
  const header = mergeHeader(base.header ?? { ...mine.header, permissions: [], uses: [] }, mine.header, theirs.header), most = Math.max(wrong(mine), wrong(theirs));
  const withMet = (met: Met): Meeting => ({
    places: met.filter(isPlace),
    put(sides) {
      const html = settled(met, sides);
      if (html === mine.html) return mine;
      if (html === theirs.html) return { html, header };
      // Together they may be what neither is alone, such as too big: then there is no such version either.
      return twice(base.html, mine.html, theirs.html, html) || wrong({ html, header }) > most ? undefined : { html, header };
    },
  });
  const met = withMet(meet(base.html, mine.html, theirs.html));
  // Apart in the page and still not working together, such as one name for two things: then the whole app is the one place to choose for.
  if (met.put(met.places.map(() => "theirs"))) return met;
  return withMet([{ at: 0, was: base.html.split("\n"), mine: mine.html.split("\n"), theirs: theirs.html.split("\n") }]);
}

/** What a place is about, for someone who reads no code: the words that show there, or else how the app looks or works. */
export function placeOf(base: string, p: Place): { about: "words" | "look" | "works" | "all"; mine: string; theirs: string } {
  const lines = base.split("\n");
  if (p.at === 0 && p.was.length === lines.length) return { about: "all", mine: "", theirs: "" };
  const before = lines.slice(0, p.at).join("\n"), inside = (tag: string) => before.lastIndexOf(`<${tag}`) > before.lastIndexOf(`</${tag}`);
  if (inside("style")) return { about: "look", mine: "", theirs: "" };
  if (inside("script")) return { about: "works", mine: "", theirs: "" };
  const said = (l: string[]) => { const t = l.join(" ").replace(/<(style|script)\b[\s\S]*?<\/\1>/g, " ").replace(/<[^>]*>?/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim(); return t.length > 90 ? `${t.slice(0, 89).trimEnd()}…` : t; };
  const mine = said(p.mine), theirs = said(p.theirs);
  return mine === theirs ? { about: "look", mine: "", theirs: "" } : { about: "words", mine, theirs };
}

/** The app as it is here and a teammate's page, both made from version `since` of the app. `kept` is that version's page where it is not
 *  among the app's own: what it asked for is not known then, so nothing that either asks for is left out. */
export function together(app: AppDraft, since: string, theirs: TeamPage, kept?: string): Together {
  const turn = app.turns.find((t) => t.sha === since), base = app.snapshots[since] ?? kept;
  if (base === undefined) return "gone";
  const met = meeting({ html: base, header: turn ? turn.header ?? app.header : undefined }, app, theirs), page = met.places.length ? undefined : met.put([]);
  return page ? { page: { header: page.header, html: page.html } } : "same";
}
