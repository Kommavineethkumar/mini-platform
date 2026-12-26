// Where website data is kept, on this device (`storage.kv`, for one workspace): the list of sources, and beside each what was read last,
// one entry for each set of inputs. What is read is a copy of a public page and can always be read again.
import { readSource } from "./core/source";
import { DATA_LIMITS, DATA_LIST, type Kept, type Row, type Source } from "./core/types";
import type { DataSet } from "./core/find";
import { get, type StoreCtx } from "../watch/stored";

export const DATA_KV = {
  list: DATA_LIST,
  kept: "browser.data.kept.",
  /** Which sets of inputs of a source are kept, the newest last. */
  sets: (id: string) => `browser.data.sets.${id}`,
  of: (id: string, set: string) => `browser.data.kept.${id}.${set}`,
  /** What was found on a page and not saved yet. */
  looks: "browser.data.looks",
  /** What the sites ask of programs (robots.txt). */
  robots: "browser.data.robots",
} as const;
interface List { v: 1; sources: unknown[] }

const wrap = (v: unknown) => (v === undefined ? { present: false } : { present: true, value: v });
const listOf = (raw: List | undefined): Source[] => (Array.isArray(raw?.sources) ? raw.sources.map(readSource).filter((s): s is Source => !!s) : []);
export const readSources = async (ctx: StoreCtx): Promise<Source[]> => listOf(await get<List>(ctx, DATA_KV.list));

const TRIES = 12;
/** Change the list, again from the start when another call changed it first. `plan` answers null to change nothing. */
export async function changeSources<T>(ctx: StoreCtx, plan: (sources: Source[]) => { sources: Source[]; result: T; drop?: string[] } | null): Promise<T | null> {
  for (let i = 0; i < TRIES; i++) {
    const raw = await get<List>(ctx, DATA_KV.list), next = plan(listOf(raw));
    if (!next) return null;
    const swapped = (await ctx.cap("storage.kv", "compareExchangeMany", { checks: { [DATA_KV.list]: wrap(raw) }, entries: { [DATA_KV.list]: { v: 1, sources: next.sources } } }))?.swapped;
    if (!swapped) continue;
    for (const id of next.drop ?? []) await dropKept(ctx, id);
    return next.result;
  }
  throw Object.assign(new Error("The list of website data kept changing. Try again."), { code: "conflict" });
}
export const newId = (): string => `d_${Array.from({ length: 12 }, () => "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(Math.random() * 36)]).join("")}`;

// ------------------------------------------------------------------ what was read last

/** A short name for a set of inputs. Two sets with one name would show one the other's rows, so what is kept says which it is of. */
export function setName(key: string): string {
  let a = 0x811c9dc5, b = 0x1b873593;
  for (let i = 0; i < key.length; i++) { const c = key.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193) >>> 0; b = Math.imul(b ^ c, 0x85ebca6b) >>> 0; }
  return key ? `${a.toString(36)}${b.toString(36)}` : "one";
}
const isKept = (k: unknown): k is Kept & { key: string } => !!k && typeof k === "object" && Array.isArray((k as Kept).rows) && typeof (k as Kept).at === "number";
export async function readKept(ctx: StoreCtx, id: string, key: string): Promise<Kept | undefined> {
  const k = await get<unknown>(ctx, DATA_KV.of(id, setName(key)));
  return isKept(k) && k.key === key ? k : undefined;
}
/** The rows that fit in what Mini keeps of one read. */
export function fitRows(rows: readonly Row[]): { rows: Row[]; more?: true } {
  let room: number = DATA_LIMITS.keptBytes;
  const n = rows.findIndex((r) => { room -= JSON.stringify(r).length * 2 + 2; return room < 0; });
  return n < 0 ? { rows: [...rows] } : { rows: rows.slice(0, n), more: true };
}
export async function writeKept(ctx: StoreCtx, id: string, key: string, kept: Kept): Promise<void> {
  const name = setName(key);
  await ctx.cap("storage.kv", "set", { key: DATA_KV.of(id, name), value: { ...kept, key } });
  const had = (await get<string[]>(ctx, DATA_KV.sets(id))) ?? [], sets = Array.isArray(had) ? had : [];
  if (sets[sets.length - 1] === name) return;
  const next = [...sets.filter((s) => s !== name), name], gone = next.splice(0, Math.max(0, next.length - DATA_LIMITS.sets));
  await ctx.cap("storage.kv", "set", { key: DATA_KV.sets(id), value: next });
  for (const s of gone) await ctx.cap("storage.kv", "delete", { key: DATA_KV.of(id, s) });
}
export async function dropKept(ctx: StoreCtx, id: string): Promise<void> {
  for (const s of (await get<string[]>(ctx, DATA_KV.sets(id))) ?? []) await ctx.cap("storage.kv", "delete", { key: DATA_KV.of(id, s) });
  await ctx.cap("storage.kv", "delete", { key: DATA_KV.sets(id) });
}

// ------------------------------------------------------------------ what was found and not saved yet

/** The sets found on a page wait here for a choice, so that whoever chooses names one by its number and never brings an address of their own. */
export interface Look { id: string; at: number; url: string; title: string; by: string; sets: DataSet[]; shy?: true }
const LOOKS = 4, LOOK_MS = 60 * 60_000, LOOK_ROWS = 30;
export async function keepLook(ctx: StoreCtx, look: Look): Promise<void> {
  const had = (await get<Look[]>(ctx, DATA_KV.looks)) ?? [], now = Date.now();
  const lean = { ...look, sets: look.sets.map((s) => ({ ...s, rows: s.rows.slice(0, LOOK_ROWS) })) };
  await ctx.cap("storage.kv", "set", { key: DATA_KV.looks, value: [...(Array.isArray(had) ? had : []).filter((l) => l.id !== look.id && now - l.at < LOOK_MS), lean].slice(-LOOKS) });
}
export const findLook = async (ctx: StoreCtx, id: unknown, by: string): Promise<Look | undefined> => ((await get<Look[]>(ctx, DATA_KV.looks)) ?? []).find((l) => l.id === id && l.by === by && Date.now() - l.at < LOOK_MS);
