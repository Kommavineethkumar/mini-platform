// Moments of a video (Labs, `labsMoments`; docs/design/video-moments.md), the pure part: what a moment is, how the kept ones stay
// inside their limits, what a page's player answered, and the list that goes to Notes. No DOM, no storage, no `mini`: the page
// script is core/momentScript.ts, the store and the page are ../moments.ts, the rail ui/Moments.tsx.
//
// A moment's address is the page's own with the site's way of saying a time (@mini/sdk pageMoment.ts), made when it is needed and
// never kept twice: a row holds its seconds, the page its address.
import { momentLabel, momentOf, momentUrl, parseSource, sourceKey, sourceUrl } from "@mini/sdk";
import { words } from "./player";
import { escapeHtml } from "./copySource";
import type { Tab } from "./types";
import { hostOf } from "./url";
import { tabShowing } from "./openQuote";
import { videoIdOf, type Cue } from "./transcript";

export const MOMENT_LIMITS = {
  /** Most moments of one page, and most pages. The oldest go first. */
  perPage: 200, pages: 100,
  /** What was being said there, and the person's own words. */
  said: 200, note: 500, title: 200,
  /** Most characters kept over all pages, so the stored value stays small. */
  chars: 150_000,
} as const;
/** People press late: one step of "earlier" and "later". */
export const STEP_S = 5;
/** Two presses this close are one moment. */
const SAME_S = 1;

/** `at` in seconds; `said` is the page's own text, `note` the person's; `made` in unix milliseconds. */
export interface Moment { id: string; at: number; made: number; said?: string; note?: string }
export interface MomentPage { url: string; title: string; items: Moment[]; used: number }
export type MomentStore = Readonly<Record<string, MomentPage>>;
export const NO_MOMENTS: MomentStore = {};

/** The page moments belong to: the address without a time, a session or a campaign. Null off the web. */
export const momentPageKey = (url: string): string | null => { const s = parseSource({ kind: "page", url }); return s && sourceKey(s); };

/** Cut at a word, with "…" when something was left out. */
const clip = (s: string | undefined, max: number): string => {
  if (!s || s.length <= max) return s ?? "";
  const head = s.slice(0, max - 1), at = head.lastIndexOf(" ");
  return `${(at > max / 2 ? head.slice(0, at) : head).replace(/[\ud800-\udbff]$/, "").trimEnd()}…`;
};
const whole = (v: unknown, max: number): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? Math.floor(v) : null);
const DAYS_S = 360_000;

function readMoment(v: unknown): Moment | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>, at = whole(r.at, DAYS_S), said = clip(words(r.said, MOMENT_LIMITS.said * 2), MOMENT_LIMITS.said), note = clip(words(r.note, MOMENT_LIMITS.note), MOMENT_LIMITS.note);
  if (typeof r.id !== "string" || !/^[\w-]{1,64}$/.test(r.id) || at === null) return null;
  return { id: r.id, at, made: whole(r.made, Number.MAX_SAFE_INTEGER) ?? 0, ...(said ? { said } : {}), ...(note ? { note } : {}) };
}

/** The store as saved, checked: what is not a moment is left out, never thrown. */
export function parseMoments(raw: unknown): MomentStore {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return NO_MOMENTS;
  const out: Record<string, MomentPage> = {};
  for (const [key, v] of Object.entries(raw)) {
    if (!v || typeof v !== "object") continue;
    const p = v as Record<string, unknown>, url = sourceUrl(p.url);
    if (!url || momentPageKey(url) !== key || !Array.isArray(p.items)) continue;
    const items = p.items.map(readMoment).filter((m): m is Moment => !!m);
    if (items.length) out[key] = { url, title: words(p.title, MOMENT_LIMITS.title) ?? "", items, used: whole(p.used, Number.MAX_SAFE_INTEGER) ?? 0 };
  }
  return bounded(out);
}

const weight = (p: MomentPage): number => p.url.length + p.title.length + p.items.reduce((n, m) => n + 40 + (m.said?.length ?? 0) + (m.note?.length ?? 0), 0);
/** Inside the limits: on a page the moments made first go first, and the pages used longest ago go whole. */
export function bounded(store: MomentStore): MomentStore {
  const out: Record<string, MomentPage> = {};
  let n = 0, chars = 0;
  for (const [key, p] of Object.entries(store).sort(([, a], [, b]) => b.used - a.used)) {
    if (!p.items.length) continue;
    const over = p.items.length - MOMENT_LIMITS.perPage;
    const old = over > 0 ? new Set([...p.items].sort((a, b) => a.made - b.made).slice(0, over)) : null;
    const page = old ? { ...p, items: p.items.filter((m) => !old.has(m)) } : p;
    chars += weight(page);
    if (++n > MOMENT_LIMITS.pages || (chars > MOMENT_LIMITS.chars && n > 1)) break;
    out[key] = page;
  }
  return out;
}

const inOrder = (items: readonly Moment[]): Moment[] => [...items].sort((a, b) => a.at - b.at || a.made - b.made);
/** The moment already kept at this time, if there is one. */
export const momentAt = (items: readonly Moment[], at: number): Moment | undefined => items.find((m) => Math.abs(m.at - Math.floor(at)) <= SAME_S);

/** Change the moments of the page at `url`, in the order of the video; a page left without any goes. */
export function changeMoments(store: MomentStore, page: { url: string; title: string }, now: number, fn: (items: readonly Moment[]) => readonly Moment[]): MomentStore {
  const url = sourceUrl(page.url), key = url && momentPageKey(url);
  if (!url || !key) return store;
  const was = store[key], items = fn(was?.items ?? []);
  if (was ? items === was.items : !items.length) return store;
  const { [key]: _gone, ...rest } = store;
  if (!items.length) return rest;
  return bounded({ ...rest, [key]: { url: was?.url ?? withoutTime(url), title: words(page.title, MOMENT_LIMITS.title) ?? was?.title ?? "", items: inOrder(items), used: now } });
}
const withoutTime = (url: string): string => momentOf(url)?.url ?? url;

/** One moment changed: `at` moved by steps (never before the start), other words, or nothing. */
export const editMoment = (id: string, patch: Partial<Pick<Moment, "at" | "said" | "note">>) => (items: readonly Moment[]): readonly Moment[] =>
  items.some((m) => m.id === id) ? items.map((m) => (m.id === id ? readMoment({ ...m, ...patch }) ?? m : m)) : items;

/** Clear browsing data and Forget this site: the pages of the named sites (and under them), or all, used since `since`. */
export function withoutMoments(store: MomentStore, o: { origins?: readonly string[]; since?: number }): MomentStore {
  const sites = o.origins?.map((x) => hostOf(x).replace(/^www\./, "")).filter(Boolean);
  const goes = (p: MomentPage) => { const h = hostOf(p.url); return (o.since === undefined || p.used >= o.since) && (!sites || sites.some((x) => h === x || h.endsWith(`.${x}`))); };
  const left = Object.entries(store).filter(([, p]) => !goes(p));
  return left.length === Object.keys(store).length ? store : Object.fromEntries(left);
}

// ---------------------------------------------------------------- what the page answers

/** How the page's player stands. `length` is absent for a stream with no end or one that has not said it yet; `live` for the first. */
export interface MomentRead { found: boolean; at: number; length?: number; live: boolean; on: boolean; said?: string }
/** The page script's answer, field by field. Null: it did not answer. */
export function readMomentAnswer(raw: unknown): MomentRead | null {
  const r = raw as Record<string, unknown> | null | undefined;
  if (!r || typeof r !== "object" || typeof r.found !== "boolean") return null;
  const length = whole(r.length, DAYS_S), said = clip(words(r.said, MOMENT_LIMITS.said * 2), MOMENT_LIMITS.said);
  return { found: r.found, at: typeof r.at === "number" && Number.isFinite(r.at) && r.at >= 0 ? Math.min(r.at, DAYS_S) : 0, live: r.live === true, on: r.on === true, ...(length ? { length } : {}), ...(said ? { said } : {}) };
}

/** What is said around a time, from a video's captions: the line at it, the one before a short one, and what follows for a few seconds. */
export function saidAround(cues: readonly Cue[], at: number): string | undefined {
  let i = -1;
  for (let k = 0; k < cues.length && (cues[k]?.start ?? Infinity) <= at + 0.5; k++) i = k;
  const line = cues[i];
  // Nothing was said for a while: the last words belong to another moment.
  if (!line || at - line.start > 20) return undefined;
  const before = cues[i - 1], out = before && line.text.length < 40 && at - before.start < 12 ? [before.text] : [];
  for (let k = i, len = 0; k < cues.length && len < MOMENT_LIMITS.said; k++) {
    const c = cues[k];
    if (!c || c.start > at + 6) break;
    out.push(c.text); len += c.text.length;
  }
  return clip(words(out.join(" "), MOMENT_LIMITS.said * 2), MOMENT_LIMITS.said) || undefined;
}

// ---------------------------------------------------------------- a link that names a moment

/** The open tab a moment's address belongs to: the same page by the shared rule, or the same YouTube video however it was opened. Of several, the one used last. */
export function momentTab(url: string, all: readonly Tab[], profile?: string | null): Tab | undefined {
  const id = videoIdOf(url), tabs = [...all].sort((a, b) => b.lastActive - a.lastActive);
  return tabShowing(url, tabs, profile)
    ?? (id ? tabs.find((t) => !t.snoozedUntil && !t.private && !t.agent && (profile === undefined || (t.profile ?? null) === profile) && videoIdOf(t.url) === id) : undefined);
}

// ---------------------------------------------------------------- the list for a note

export interface MomentList { text: string; html: string; count: number; cut: number }
/**
 * The moments as a list: "- [12:34](address) what is said there", with the person's own words as a line under it. A page's words can
 * hold what Markdown reads as a link or a tag, so those characters are taken out of it. Whole moments only, up to `max` characters.
 */
export function momentList(url: string, items: readonly Moment[], max = 19_000): MomentList {
  const page = sourceUrl(url), lines: string[] = [], rows: string[] = [];
  if (!page) return { text: "", html: "", count: 0, cut: items.length };
  let len = 0;
  for (const m of inOrder(items)) {
    const to = momentUrl(page, m.at) ?? page, name = momentLabel(m.at), note = m.note;
    const line = `- [${name}](${to.replace(/\(/g, "%28").replace(/\)/g, "%29")})${m.said ? ` ${plain(m.said)}` : ""}${note ? `\n  - ${note}` : ""}`;
    if (len + line.length + 1 > max) break;
    len += line.length + 1;
    lines.push(line);
    rows.push(`<li><a href="${escapeHtml(to)}">${name}</a>${m.said ? ` ${escapeHtml(m.said)}` : ""}${note ? `<ul><li>${escapeHtml(note)}</li></ul>` : ""}</li>`);
  }
  return { text: lines.join("\n"), html: rows.length ? `<ul>${rows.join("")}</ul>` : "", count: lines.length, cut: items.length - lines.length };
}
/** A page's own words as plain Markdown text. */
const plain = (s: string): string => s.replace(/[[\]<>`*_~#|\\]/g, " ").replace(/\s+/g, " ").trim();
