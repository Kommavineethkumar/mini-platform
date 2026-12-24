// "Pick up again" (the launcher with nothing typed): the notes, files, pages, chats and tasks a person opened FROM the
// launcher, so the same thing is one Return away next time. Kept on this device only (localStorage), apart for each
// workspace: what kind of thing it is, its id, its name and the app that has it. Never a word of what is inside it, and
// never a thing that does not come back by its id alone. A person turns it off in Settings › General › Your launcher, which
// also empties it; deleting browsing data takes the web pages of that range out (state/historyCleared.ts).
import { signal } from "@preact/signals";
import { hitTarget, type CrossHit, type CrossKind } from "./crossSearch";
import { frecencyBoost, titleMatch } from "./rank";

export const OPENED_KEY = "mini.palette.opened";
/** Present only while the person has turned the list off. */
export const OPENED_OFF_KEY = "mini.palette.opened.off";
/** The most things kept for one workspace, and how many workspaces keep a list: the ones used last. */
export const OPENED_MAX = 30;
export const OPENED_WORKSPACES = 8;
/** Not "lately" any more. */
export const OPENED_DAYS = 30;
/** Opened this often, a thing goes before the others its name matches equally well. */
export const OPENED_OFTEN = 2;
const TITLE_MAX = 200, ID_MAX = 2000;

/** One thing opened: `at` the last time, `n` how often. `url` only for a web page. */
export interface Opened { ws: string; id: string; kind: CrossKind; title: string; appId: string; ref?: string; url?: string; at: number; n: number }

/** Things a person runs, not things they were reading or writing. */
const NOT_KEPT: ReadonlySet<CrossKind> = new Set<CrossKind>(["recipe", "bot"]);
/** Web pages: what a browsing-data clear covers. */
const WEB: ReadonlySet<CrossKind> = new Set<CrossKind>(["tab", "bookmark", "history"]);

const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;

/** The hit again, from what is kept of it. */
export const hitOf = (o: Opened): CrossHit => ({ id: o.id, kind: o.kind, title: o.title, appId: o.appId, workspace: o.ws, ...(o.ref ? { ref: o.ref } : {}), ...(o.url ? { url: o.url } : {}) });

/** What is kept of a hit, or null for one that is not: nothing of the Vault's, and nothing that needs more than its id to open.
 *  `run`: things a person runs are kept too (state/foundWords.ts). */
export function openedOf(h: CrossHit, ws: string, at: number, run = false): Opened | null {
  if (!ws || h.facts?.private || (!run && NOT_KEPT.has(h.kind)) || /(^|\.)vault(\.|$)/i.test(h.appId)) return null;
  const title = h.title.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX);
  const o: Opened = { ws, id: h.id, kind: h.kind, title, appId: h.appId, ...(h.ref ? { ref: h.ref } : {}), ...(WEB.has(h.kind) && h.url ? { url: h.url } : {}), at, n: 1 };
  if (!valid(o)) return null;
  // A file is kept without the line it was found on; anything else must open from here just as it did from the search.
  const { line: _line, ...bare } = h;
  const to = hitTarget(hitOf(o), () => true);
  // A thing in an app is looked up there again, by its id, before it opens (appThings.ts).
  if (h.kind === "thing") return o;
  return (to || o.url) && JSON.stringify(to) === JSON.stringify(hitTarget(bare, () => true)) ? o : null;
}

function valid(v: unknown): v is Opened {
  if (!v || typeof v !== "object") return false;
  const o = v as Partial<Opened>;
  return text(o.ws, ID_MAX) && text(o.id, ID_MAX) && text(o.kind, 40) && text(o.title, TITLE_MAX) && text(o.appId, 200)
    && (o.ref === undefined || text(o.ref, ID_MAX)) && (o.url === undefined || text(o.url, ID_MAX)) && (!!o.ref || !!o.url)
    && typeof o.at === "number" && Number.isFinite(o.at) && typeof o.n === "number" && o.n >= 1;
}

/** One thing as it was kept, or null when it is not one. */
export const readOpened = (v: unknown): Opened | null => (valid(v) ? v : null);

/** The same thing found two ways: a file is one file, in Files or open in the Editor. */
export const placeOf = (o: Pick<Opened, "ws" | "kind" | "id" | "ref">): string => `${o.ws}\n${o.kind === "file" || o.kind === "recent" ? `file:${o.ref}` : o.id}`;

/** Newest first, nothing older than `OPENED_DAYS`, each workspace within its own limit. */
export function pruneOpened(list: readonly Opened[], now: number): Opened[] {
  const seen = new Set<string>(), per = new Map<string, number>();
  return [...list].sort((a, b) => b.at - a.at).filter((o) => {
    const place = placeOf(o), n = per.get(o.ws) ?? 0;
    if (now - o.at > OPENED_DAYS * 86_400_000 || seen.has(place) || n >= OPENED_MAX || (!per.has(o.ws) && per.size >= OPENED_WORKSPACES)) return false;
    seen.add(place);
    per.set(o.ws, n + 1);
    return true;
  });
}

/** `list` with `o` opened once more. */
export function withOpened(list: readonly Opened[], o: Opened): Opened[] {
  const before = list.find((x) => placeOf(x) === placeOf(o));
  return pruneOpened([{ ...o, n: (before?.n ?? 0) + 1 }, ...list.filter((x) => x !== before)], o.at);
}

/** What a browsing-data clear leaves: the web pages opened in its range go. One only of the agent's pages takes none of the person's. */
export const withoutBrowsed = (list: readonly Opened[], c: { since?: number; until: number; agentOnly?: boolean }): Opened[] =>
  c.agentOnly ? [...list] : list.filter((o) => !WEB.has(o.kind) || o.at > c.until || (c.since !== undefined && o.at < c.since));

/**
 * Hits with the things this person opens often from here lifted a little: only within a kind, and only among those whose name
 * matches what was typed equally well. Unchanged when nothing found is opened often.
 */
export function liftOpened(hits: CrossHit[], query: string, opened: readonly Opened[]): CrossHit[] {
  const often = new Map(opened.filter((o) => o.n >= OPENED_OFTEN).map((o) => [o.id, frecencyBoost(o.n)]));
  if (!hits.some((h) => often.has(h.id))) return hits;
  const kinds = [...new Set(hits.map((h) => h.kind))];
  return kinds.flatMap((k) => {
    const rows = hits.filter((h) => h.kind === k);
    if (!rows.some((h) => often.has(h.id))) return rows;
    return rows.map((h) => ({ h, m: titleMatch(query, h.title), b: often.get(h.id) ?? 0 })).sort((x, y) => y.m - x.m || y.b - x.b).map((x) => x.h);
  });
}

// ---------------------------------------------------------------- this device

export const openedList = signal<readonly Opened[]>([]);
/** The person keeps the list (they do until they turn it off). */
export const openedOn = signal(true);

/** Read the device again: another window (the floating launcher, Settings) may have changed it. */
export function reloadOpened(now = Date.now()): void {
  try {
    openedOn.value = localStorage.getItem(OPENED_OFF_KEY) === null;
    const raw = JSON.parse(localStorage.getItem(OPENED_KEY) ?? "[]") as unknown;
    const next = openedOn.peek() && Array.isArray(raw) ? pruneOpened(raw.filter(valid), now) : [];
    if (JSON.stringify(next) !== JSON.stringify(openedList.peek())) openedList.value = next;
  } catch { /* nothing readable: what this window has stands */ }
}

function write(next: readonly Opened[]): void {
  openedList.value = next;
  try {
    if (next.length) localStorage.setItem(OPENED_KEY, JSON.stringify(next));
    else localStorage.removeItem(OPENED_KEY);
  } catch {
    // Full or refused: an older copy must not outlive what was just taken off the list.
    try { localStorage.removeItem(OPENED_KEY); } catch { /* it kept nothing */ }
  }
}

/** A thing was opened from the launcher. */
export function noteOpened(h: CrossHit, ws: string, now = Date.now()): void {
  reloadOpened(now);
  const o = openedOn.peek() ? openedOf(h, h.workspace ?? ws, now) : null;
  if (o) write(withOpened(openedList.peek(), o));
}

/** What was opened in `ws`, newest first. */
export const openedIn = (list: readonly Opened[], ws: string, now = Date.now()): Opened[] => (ws ? list.filter((o) => o.ws === ws && now - o.at <= OPENED_DAYS * 86_400_000) : []);

/** Take one thing off the list. */
export function forgetOpened(id: string, ws: string): void {
  reloadOpened();
  const next = openedList.peek().filter((o) => o.id !== id || o.ws !== ws);
  if (next.length !== openedList.peek().length) write(next);
}

/** Empty the list, in every workspace. */
export const clearOpened = (): void => write([]);

/** Browsing data was deleted (state/historyCleared.ts): the pages opened in that range go from here too. */
export function forgetBrowsedOpened(c: { since?: number; until: number; agentOnly?: boolean }): void {
  reloadOpened();
  const next = withoutBrowsed(openedList.peek(), c);
  if (next.length !== openedList.peek().length) write(next);
}

/** Settings › General › Your launcher. Turning it off empties the list. */
export function keepOpened(on: boolean): void {
  try { if (on) localStorage.removeItem(OPENED_OFF_KEY); else localStorage.setItem(OPENED_OFF_KEY, "1"); } catch { /* kept for this session */ }
  openedOn.value = on;
  if (!on) clearOpened();
}
