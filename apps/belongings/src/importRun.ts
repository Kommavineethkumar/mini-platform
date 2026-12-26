// Adding the things of a file, and taking them back. The window reads the file and sends the things part by part, then their photos
// one by one; everything is checked again here by the rules a typed thing goes by. Each step and the note of what the import added
// (`import:<id>`) are written together, so whatever was added can always be taken back, also when a later step fails.
import type { WorkerCtx } from "@mini/sdk/worker";
import { freshThings, type GivenThing } from "./listFile";
import { COVER, type Cover, isPhoto, type Photo, photoKey, THUMB_MAX, URL_MAX } from "./photos";
import { lend, newThing, parsePast, PHOTOS_MAX, problem, readThing, type Thing, THINGS_MAX } from "./thing";

/** Things in one call. */
export const PART_MAX = 100;
const THING = "thing:", IMPORT = "import:";
/** How many imports can be taken back later. */
const KEEP = 5;
const STEP = 50;
const TRIES = 5;

export interface Imported { v: 1; id: string; name: string; at: number; /** A mark of each thing as the import left it: while it is the same, nobody has changed it. */ things: [id: string, mark: string][] }
type Values = Record<string, unknown>;

const isObj = (v: unknown): v is Values => typeof v === "object" && v !== null && !Array.isArray(v);
function readImported(v: unknown): Imported | null {
  if (!isObj(v) || typeof v.id !== "string" || typeof v.name !== "string" || typeof v.at !== "number" || !Array.isArray(v.things)) return null;
  return { v: 1, id: v.id, name: v.name, at: v.at, things: v.things.filter((t): t is [string, string] => Array.isArray(t) && typeof t[0] === "string" && typeof t[1] === "string") };
}

export function markOf(t: Thing): string {
  const text = JSON.stringify(Object.entries(t).sort(([a], [b]) => (a < b ? -1 : 1)));
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `${text.length.toString(36)}.${(h >>> 0).toString(36)}`;
}

/** The imports that can be taken back, the newest first. */
export async function imports(ctx: WorkerCtx): Promise<Imported[]> {
  const { entries } = await ctx.cap<{ entries: { value: unknown }[] }>("storage.kv", "getPrefix", { prefix: IMPORT, limit: 20 });
  return entries.flatMap((e) => readImported(e.value) ?? []).filter((i) => i.things.length > 0).sort((a, b) => b.at - a.at);
}

/** Reads some values, works on them, and writes what changed in one step, or starts again when someone else was first. `undefined` deletes. */
async function together<T>(ctx: WorkerCtx, keys: readonly string[], work: (v: Values) => T): Promise<T> {
  for (let i = 0; i < TRIES; i++) {
    const { values } = await ctx.cap<{ values: Values }>("storage.kv", "getMany", { keys }), now = { ...values }, out = work(now);
    const changed = Object.keys(now).filter((k) => JSON.stringify(now[k]) !== JSON.stringify(values[k]));
    const { swapped } = await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", {
      checks: Object.fromEntries(keys.map((k) => [k, Object.hasOwn(values, k) ? { present: true, value: values[k] } : { present: false }])),
      entries: Object.fromEntries(changed.filter((k) => now[k] !== undefined).map((k) => [k, now[k]])), deleteKeys: Object.keys(now).filter((k) => now[k] === undefined),
    });
    if (swapped) return out;
  }
  throw problem("This is being changed somewhere else. Try again in a moment.", "conflict");
}

const needImport = (v: unknown): string => { if (typeof v !== "string" || !/^i[a-z0-9]{8,24}$/.test(v)) throw problem("That import is not known."); return IMPORT + v; };
const GONE = "That import was taken back meanwhile, so nothing more was added.";

/** A thing from a file, by the same rules as one that is typed. */
function thingFrom(id: string, g: unknown, day: string, currency: string): Thing {
  if (!isObj(g)) throw problem("Give each thing with its name.");
  const { lent, gone, ...fields } = g as unknown as GivenThing, t = newThing(id, fields, day, currency);
  const lentOut = isObj(lent) ? lend(t, lent, false, day) : t;
  return gone === undefined ? lentOut : { ...lentOut, gone: parsePast(gone, day, "the day it was sold") };
}

export async function addPart(ctx: WorkerCtx, part: { import?: unknown; name: string; things: readonly unknown[]; all: readonly Thing[]; day: string; currency: string; newId: () => string }): Promise<{ /** Null when there is nothing to take back. */ id: string | null; ids: (string | null)[] }> {
  const key = part.import === undefined ? `${IMPORT}i${part.newId()}` : needImport(part.import), id = key.slice(IMPORT.length);
  const things = part.things.map((g) => thingFrom(part.newId(), g, part.day, part.currency));
  const before = readImported((await ctx.cap<{ value: unknown }>("storage.kv", "get", { key })).value), mine = new Set(before?.things.map(([t]) => t));
  if (part.import !== undefined && !before) throw problem(GONE, "conflict");
  // What this import added before is not "already here": two chairs may come in two parts.
  const fresh = freshThings(things, (t) => t, part.all.filter((t) => !mine.has(t.id))), add = things.filter((_, i) => fresh[i]);
  if (part.all.length + add.length > THINGS_MAX) throw problem(`Belongings holds up to ${THINGS_MAX} things. Delete some you no longer need first.`, "conflict");
  if (add.length) {
    if (part.import === undefined) for (const old of (await imports(ctx)).slice(KEEP - 1)) await ctx.cap("storage.kv", "deleteMany", { keys: [IMPORT + old.id] });
    await together(ctx, [key, ...add.map((t) => THING + t.id)], (v) => {
      const was = readImported(v[key]);
      if (part.import !== undefined && !was) throw problem(GONE, "conflict");
      for (const t of add) v[THING + t.id] = t;
      v[key] = { v: 1, id, name: part.name, at: was?.at ?? Date.now(), things: [...(was?.things ?? []), ...add.map((t): [string, string] => [t.id, markOf(t)])] } satisfies Imported;
    });
  }
  return { id: part.import !== undefined || add.length ? id : null, ids: things.map((t, i) => (fresh[i] ? t.id : null)) };
}

/** A photo of a thing this import added, while nobody has changed the thing. */
export async function addPhoto(ctx: WorkerCtx, given: { import?: unknown; id?: unknown; photo?: unknown; thumb?: unknown }, photoId: string): Promise<void> {
  const key = needImport(given.import), id = String(given.id), { photo: url, thumb } = given;
  if (!isPhoto(url, URL_MAX) || !isPhoto(thumb, THUMB_MAX)) throw problem("Give the photo as a JPEG picture under 350 KB, with its small picture under 8 KB.");
  await together(ctx, [key, THING + id], (v) => {
    const was = readImported(v[key]), t = readThing(v[THING + id]), at = was?.things.findIndex(([x]) => x === id) ?? -1;
    if (!was || !t || at < 0 || was.things[at]?.[1] !== markOf(t)) throw problem("That thing was changed or taken back meanwhile, so its photo was not added.", "conflict");
    if (t.photos.length >= PHOTOS_MAX) throw problem(`A thing can have ${PHOTOS_MAX} photos.`, "conflict");
    const next: Thing = { ...t, photos: [...t.photos, photoId] };
    v[THING + id] = next;
    v[photoKey(id, photoId)] = { v: 1, url, thumb } satisfies Photo;
    if (next.photos.length === 1) v[COVER + id] = { v: 1, photo: photoId, url: thumb } satisfies Cover;
    v[key] = { ...was, things: was.things.map((x, i): [string, string] => (i === at ? [id, markOf(next)] : x)) } satisfies Imported;
  });
}

const thingsWord = (n: number): string => (n === 1 ? "1 thing" : `${n} things`);

/** Removes what an import added, with its photos. A thing that was changed since stays. */
export async function takeBackImport(ctx: WorkerCtx, wanted: unknown): Promise<{ removed: number; message: string }> {
  const found = (await imports(ctx)).find((i) => i.id === wanted);
  if (!found) throw problem("That import can no longer be taken back.", "not_found");
  const key = IMPORT + found.id;
  let removed = 0;
  for (let i = 0; i < found.things.length; i += STEP) {
    const step = found.things.slice(i, i + STEP), rest = found.things.slice(i + STEP);
    removed += await together(ctx, [key, ...step.map(([id]) => THING + id)], (v) => {
      let gone = 0;
      for (const [id, mark] of step) {
        const t = readThing(v[THING + id]);
        if (!t || markOf(t) !== mark) continue;
        for (const k of [THING + id, COVER + id, ...t.photos.map((p) => photoKey(id, p))]) v[k] = undefined;
        gone++;
      }
      v[key] = rest.length ? { ...found, things: rest } : undefined;
      return gone;
    });
  }
  const stayed = found.things.length - removed;
  const left = stayed === 0 ? "" : stayed === 1 ? " 1 you changed or deleted since was left as it is." : ` ${stayed} you changed or deleted since were left as they are.`;
  return { removed, message: `Took back ${thingsWord(removed)} from ${found.name}.${left}` };
}
