// Where the person stopped in the last few texts they had read aloud, so they can go on. What is kept, and for how long:
//
//   - only a text the person pressed Play on, and only while it is unfinished. Reaching the end, or Remove, deletes it at once;
//   - and the texts waiting to be read after the one that is open ("Up next"), at most NEXT_MAX, until their turn or Remove;
//   - at most KEPT_MAX of them, and KEPT_MS after it was last read it goes, played to the end or not;
//   - on this computer only (`storage.kv`, sealed at rest). The manifest's `retention` puts the keys in the transcripts class with the
//     same three days, so the host's sweep deletes them too when Voice is never opened again.
//
// Three kinds of key: `voice.read.list` holds the names and places (small, written while reading), `voice.read.next` what is up next in
// its order, and `voice.read.text.<id>` one text each (written once), shared by the two lists. The id comes from the words, so the same
// text sent again goes on where it was, and a text goes when neither list names it any more.
import { cleanText, MAX_READ, MAX_READ_TITLE, readBack, type Back, type ToRead } from "./readAloud";
import { webUrl, hostOf } from "./webUrl";

export const READ_LIST_KEY = "voice.read.list";
export const READ_NEXT_KEY = "voice.read.next";
export const READ_TEXT_PREFIX = "voice.read.text.";
export const KEPT_MAX = 5;
export const NEXT_MAX = 10;
export const KEPT_DAYS = 3;
export const KEPT_MS = KEPT_DAYS * 24 * 60 * 60_000;

export interface KeptPlace {
  id: string;
  title: string;
  /** The app that sent it, or "" for pasted text. */
  from: string;
  /** The sentence to go on with, and how many there are. */
  at: number;
  of: number;
  /** When it was last read (ms since the epoch). */
  when: number;
  back?: Back;
  /** The page a title and excerpt came from. */
  url?: string;
}
export interface KeptStore {
  get<T = unknown>(key: string): Promise<T | null | undefined>;
  set(key: string, value: unknown): Promise<unknown>;
  delete(key: string): Promise<unknown>;
}

/**
 * Mini opens a pane again with the params it was opened with, the text in them too, each time it starts. This names the ones that were
 * finished or closed here (the pane and the text's id, no words), so such a text does not come back by itself. Outside `voice.read.`,
 * whose keys go after three days: a pane may stay longer than that.
 */
export const READ_OVER_KEY = "voice.over";
const OVER_MAX = 20;
const overs = (raw: unknown): [string, string][] => (Array.isArray(raw) ? raw.filter((x): x is [string, string] => Array.isArray(x) && x.length === 2 && x.every((y) => typeof y === "string" && y.length <= 200)).slice(0, OVER_MAX) : []);

/** The same words from the same place have the same id. Two 32-bit hashes, only to tell a handful of texts apart. */
export function readId(r: Pick<ToRead, "text" | "title" | "from">): string {
  let a = 0x811c9dc5, b = 0x1b873593;
  const s = `${r.from}\n${r.title}\n${r.text}`;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193) >>> 0; b = (Math.imul(b ^ c, 0x5bd1e995) + (b >>> 13)) >>> 0; }
  return a.toString(36) + b.toString(36);
}

const whole = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);
function placeOf(v: unknown): KeptPlace | null {
  if (!v || typeof v !== "object") return null;
  const p = v as Record<string, unknown>;
  const at = whole(p.at), of = whole(p.of), when = whole(p.when), title = cleanText(p.title, MAX_READ_TITLE).trim();
  if (typeof p.id !== "string" || !/^[a-z0-9]{4,20}$/.test(p.id) || at === null || !of || when === null || at >= of || !title) return null;
  const back = readBack(p.back), url = webUrl(p.url);
  return { id: p.id, title, from: typeof p.from === "string" ? p.from.slice(0, 100) : "", at, of, when, ...(back ? { back } : {}), ...(url ? { url } : {}) };
}

/** The list as stored, checked: newest first, none too old, at most KEPT_MAX. */
export function readPlaces(raw: unknown, now: number): KeptPlace[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.map(placeOf).filter((p): p is KeptPlace => p !== null && now - p.when < KEPT_MS && !seen.has(p.id) && !!seen.add(p.id))
    .sort((a, b) => b.when - a.when).slice(0, KEPT_MAX);
}

const idsOf = (raw: unknown): string[] => (Array.isArray(raw) ? raw.map((p) => (p as { id?: unknown } | null)?.id).filter((id): id is string => typeof id === "string" && /^[a-z0-9]{4,20}$/.test(id)) : []);

/** A text waiting for its turn. */
export interface NextUp {
  id: string;
  title: string;
  from: string;
  /** About how long it takes to read, in minutes, at normal speed. */
  min: number;
  /** When it was added (ms since the epoch). */
  when: number;
  back?: Back;
  url?: string;
}
function nextOf(v: unknown): NextUp | null {
  const p = placeOf(v && typeof v === "object" ? { ...v, at: 0, of: 1 } : v), min = (v as { min?: unknown } | null)?.min;
  if (!p) return null;
  const { at: _at, of: _of, ...rest } = p;
  return { ...rest, min: typeof min === "number" && Number.isFinite(min) ? Math.min(600, Math.max(1, Math.ceil(min))) : 1 };
}
/** What is up next as stored, checked, in its own order. */
export function readNext(raw: unknown, now: number): NextUp[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.map(nextOf).filter((p): p is NextUp => p !== null && now - p.when < KEPT_MS && !seen.has(p.id) && !!seen.add(p.id)).slice(0, NEXT_MAX);
}
/** The list with the row `id` at the place `to`. Unknown ids and places past the ends change as little as they can. */
export function movedTo<T extends { id: string }>(list: readonly T[], id: string, to: number): T[] {
  const row = list.find((x) => x.id === id);
  if (!row) return [...list];
  const rest = list.filter((x) => x !== row);
  rest.splice(Math.max(0, Math.min(rest.length, to)), 0, row);
  return rest;
}

/**
 * The kept places of this device, one change at a time and in order. Best effort: a store that does not answer never stops the reading.
 */
export class Kept {
  private chain: Promise<unknown> = Promise.resolve();
  constructor(private kv: KeptStore, private now: () => number) {}

  private turn<T>(fn: () => Promise<T>, or: T): Promise<T> {
    const p = this.chain.then(fn).catch(() => or);
    this.chain = p;
    return p;
  }
  private async write(list: readonly { id: string }[], was: unknown, key = READ_LIST_KEY) {
    const other = await this.kv.get(key === READ_LIST_KEY ? READ_NEXT_KEY : READ_LIST_KEY);
    const ids = new Set([...list.map((p) => p.id), ...idsOf(other)]);
    // The texts of the ones that went (too old, one too many, removed) go before the list forgets their names.
    for (const id of idsOf(was)) if (!ids.has(id)) await this.kv.delete(READ_TEXT_PREFIX + id);
    if (list.length) await this.kv.set(key, list); else await this.kv.delete(key);
  }

  /** What there is to go on with. Anything too old is deleted here. */
  list(): Promise<KeptPlace[]> {
    return this.turn(async () => {
      const raw = await this.kv.get(READ_LIST_KEY), places = readPlaces(raw, this.now());
      if (Array.isArray(raw) && places.length !== raw.length) await this.write(places, raw);
      return places;
    }, []);
  }

  /** Keep the place in `r`, and its text the first time. */
  keep(r: ToRead, title: string, at: number, of: number): Promise<void> {
    const id = readId(r);
    const place = placeOf({ id, title, from: r.from, at, of, when: this.now(), back: r.back, url: r.page?.url });
    if (!place) return Promise.resolve();
    return this.turn(async () => {
      const raw = await this.kv.get(READ_LIST_KEY), before = readPlaces(raw, this.now());
      if (!before.some((p) => p.id === id)) await this.kv.set(READ_TEXT_PREFIX + id, { title: r.title, text: r.text });
      await this.write([place, ...before.filter((p) => p.id !== id)].slice(0, KEPT_MAX), raw);
    }, undefined);
  }

  /** Read to the end, or removed: its place and its text go. */
  drop(id: string): Promise<void> {
    return this.turn(async () => {
      const raw = await this.kv.get(READ_LIST_KEY);
      if (Array.isArray(raw) && raw.some((p) => (p as { id?: unknown } | null)?.id === id)) await this.write(readPlaces(raw, this.now()).filter((p) => p.id !== id), raw);
    }, undefined);
  }

  /** Taken off by a slip: the place `p` and its text are back as they were, with the day it was last read. */
  restore(p: KeptPlace, r: ToRead): Promise<void> {
    return this.turn(async () => {
      const raw = await this.kv.get(READ_LIST_KEY), before = readPlaces(raw, this.now());
      await this.kv.set(READ_TEXT_PREFIX + p.id, { title: r.title, text: r.text });
      await this.write(readPlaces([p, ...before.filter((x) => x.id !== p.id)], this.now()), raw);
    }, undefined);
  }

  /** What is read after the text that is open, in order. Anything too old is deleted here. */
  next(): Promise<NextUp[]> {
    return this.turn(async () => {
      const raw = await this.kv.get(READ_NEXT_KEY), list = readNext(raw, this.now());
      if (Array.isArray(raw) && list.length !== raw.length) await this.write(list, raw, READ_NEXT_KEY);
      return list;
    }, []);
  }
  /** Put `r` at the end of it. `lost`: this device did not keep it. */
  add(r: ToRead, title: string, min: number): Promise<"added" | "there" | "full" | "lost"> {
    const id = readId(r), row = nextOf({ id, title, from: r.from, min, when: this.now(), back: r.back, url: r.page?.url });
    if (!row) return Promise.resolve("lost");
    return this.turn(async () => {
      const raw = await this.kv.get(READ_NEXT_KEY), list = readNext(raw, this.now());
      if (list.some((x) => x.id === id)) return "there" as const;
      if (list.length >= NEXT_MAX) return "full" as const;
      await this.kv.set(READ_TEXT_PREFIX + id, { title: r.title, text: r.text });
      await this.write([...list, row], raw, READ_NEXT_KEY);
      return "added" as const;
    }, "lost");
  }
  move(id: string, to: number): Promise<void> {
    return this.turn(async () => { const raw = await this.kv.get(READ_NEXT_KEY); await this.write(movedTo(readNext(raw, this.now()), id, to), raw, READ_NEXT_KEY); }, undefined);
  }
  /** Take it off the list, and give its text back when it is still there. */
  take(row: NextUp): Promise<ToRead | null> {
    return this.turn(async () => {
      const what = await this.read(row), raw = await this.kv.get(READ_NEXT_KEY);
      await this.write(readNext(raw, this.now()).filter((x) => x.id !== row.id), raw, READ_NEXT_KEY);
      return what;
    }, null);
  }

  /** The person is done with this text in the pane `pane`: it was read to the end, or closed. */
  over(pane: string, id: string): Promise<void> {
    return this.turn(async () => { await this.kv.set(READ_OVER_KEY, [[pane, id], ...overs(await this.kv.get(READ_OVER_KEY)).filter(([p, x]) => p !== pane || x !== id)].slice(0, OVER_MAX)); }, undefined);
  }
  /** It was sent to this pane again, so it is wanted again. */
  notOver(pane: string, id: string): Promise<void> {
    return this.turn(async () => { const was = overs(await this.kv.get(READ_OVER_KEY)), left = was.filter(([p, x]) => p !== pane || x !== id); if (left.length !== was.length) await (left.length ? this.kv.set(READ_OVER_KEY, left) : this.kv.delete(READ_OVER_KEY)); }, undefined);
  }
  isOver(pane: string, id: string): Promise<boolean> {
    return this.turn(async () => overs(await this.kv.get(READ_OVER_KEY)).some(([p, x]) => p === pane && x === id), false);
  }

  /** The text of a kept place, ready to read, or null when it is gone. */
  open(p: KeptPlace): Promise<ToRead | null> { return this.turn(() => this.read(p), null); }
  private async read(p: Pick<KeptPlace, "id" | "from" | "back" | "url">): Promise<ToRead | null> {
    const v = await this.kv.get<{ title?: unknown; text?: unknown }>(READ_TEXT_PREFIX + p.id);
    const text = cleanText(v?.text, MAX_READ + 1), title = cleanText(v?.title, MAX_READ_TITLE);
    if (!v || (!text.trim() && !title)) return null;
    return { title, text, from: p.from, ...(p.back ? { back: p.back } : {}), ...(p.url ? { page: { url: p.url, host: hostOf(p.url), excerpt: text.trim() !== "" } } : {}) };
  }
}
