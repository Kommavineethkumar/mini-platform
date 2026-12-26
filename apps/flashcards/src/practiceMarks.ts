// What practice leaves behind for the person alone: the best times in Match, how the last test of a deck went and how it was set up,
// and a test that was left halfway. In the view's own storage, for each workspace. It is never part of a shared deck.
import { mini } from "@mini/sdk";
import { type Halfway, type Kind, KINDS, readHalfway } from "./quiz";

export const MARKS_KEY = "practice:marks";
export const halfwayKey = (deck: string): string => `practice:test:${deck}`;
/** The decks practised last are kept, no more. */
const DECKS_KEPT = 200;

export interface DeckMarks { /** By how many pairs were on the board, in milliseconds. */ best?: Record<string, number>; /** The last test. */ test?: { had: number; of: number } }
export interface Marks { decks: Record<string, DeckMarks>; /** How the last test was set up. */ kinds?: Kind[]; count?: number }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const count = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
/** Anything malformed is left out. */
export function readMarks(raw: unknown): Marks {
  const r = isObj(raw) ? raw : {}, decks: Marks["decks"] = {};
  for (const [id, v] of Object.entries(isObj(r.decks) ? r.decks : {}).slice(-DECKS_KEPT)) {
    if (!isObj(v)) continue;
    const best = Object.fromEntries(Object.entries(isObj(v.best) ? v.best : {}).filter((e): e is [string, number] => count(e[1]) && e[1] > 0));
    decks[id] = { ...(Object.keys(best).length ? { best } : {}), ...(isObj(v.test) && count(v.test.had) && count(v.test.of) && v.test.of > 0 ? { test: { had: v.test.had, of: v.test.of } } : {}) };
  }
  const kinds = Array.isArray(r.kinds) ? KINDS.filter((k) => (r.kinds as unknown[]).includes(k)) : [];
  return { decks, ...(kinds.length ? { kinds } : {}), ...(count(r.count) && r.count > 0 ? { count: r.count } : {}) };
}

const kv = () => { try { return mini.kv; } catch { return undefined; } };
/** The one the person is in now. */
export const workspace = (): string | undefined => { try { return mini.context?.workspace; } catch { return undefined; } };
/** What could not be written stands here, so that a storage that does not answer loses nothing while the app is open. */
const unsaved = new Map<string, unknown>();
async function read(key: string): Promise<unknown> {
  const ws = workspace(), at = `${ws}/${key}`;
  await line;
  return unsaved.has(at) ? unsaved.get(at) : Promise.resolve(kv()?.get(key, ws)).catch(() => undefined);
}
/** One write at a time, in the order they were asked for. */
let line: Promise<unknown> = Promise.resolve();
function write(key: string, value: unknown, ws = workspace()): Promise<void> {
  const at = `${ws}/${key}`;
  const done = line.then(() => (value === undefined ? kv()?.delete(key, ws) : kv()?.set(key, value, ws))).then(() => { unsaved.delete(at); }, () => { unsaved.set(at, value); });
  line = done;
  return done;
}

export const marks = async (): Promise<Marks> => readMarks(await read(MARKS_KEY));
async function change(deck: string, set: (d: DeckMarks) => DeckMarks, more: Partial<Marks> = {}): Promise<void> {
  const all = await marks(), { [deck]: own = {}, ...others } = all.decks;
  await write(MARKS_KEY, readMarks({ ...all, ...more, decks: { ...others, [deck]: set(own) } }));
}
/** Keeps a time if it is the best one with so many pairs. Returns the best one before it. */
export async function keepTime(deck: string, pairs: number, ms: number): Promise<number | undefined> {
  const before = (await marks()).decks[deck]?.best?.[pairs];
  if (before === undefined || ms < before) await change(deck, (d) => ({ ...d, best: { ...d.best, [pairs]: ms } }));
  return before;
}
export const keepScore = (deck: string, had: number, of: number): Promise<void> => change(deck, (d) => ({ ...d, test: { had, of } }));
export const keepSetUp = (deck: string, kinds: Kind[], count: number): Promise<void> => change(deck, (d) => d, { kinds, count });

export const halfwayOf = async (deck: string): Promise<Halfway | null> => readHalfway(await read(halfwayKey(deck)));
/** `place`: the workspace the test was begun in, which may not be the one the person is in by now. */
export const keepHalfway = (deck: string, test: Halfway | null, place?: string): Promise<void> => write(halfwayKey(deck), test ?? undefined, place);
