// The recordings kept in this app's storage: a short list and, for each, its file under a key of its own, so the list stays small. Both
// are bounded. Nothing is put here unless the person says so. Every change is made on the list as it is stored now, and a list that
// can't be read is never written over.
export const LIST_KEY = "recordings/v1";
export const KEPT_MAX = 5;
/** Characters of one file: a few minutes of ordinary work. */
export const KEPT_SIZE = 200_000;
export const dataKey = (id: string): string => `recording/${id}`;

export interface Meta { id: string; name: string; at: number; /** Seconds. */ length: number; size: number; /** Values covered, or null for a file from elsewhere. */ covered: number | null; theme: string }
export interface Store { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<void>; delete(key: string): Promise<void> }

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
function meta(v: unknown): Meta | null {
  const o = v as Partial<Meta> | null;
  if (typeof o !== "object" || o === null || typeof o.id !== "string" || !/^r[a-z0-9]{4,40}$/.test(o.id) || typeof o.name !== "string" || !num(o.at) || !num(o.length) || !num(o.size)) return null;
  return { id: o.id, name: o.name.slice(0, 80), at: o.at, length: o.length, size: o.size, covered: num(o.covered) ? o.covered : null, theme: typeof o.theme === "string" ? o.theme.slice(0, 60) : "" };
}
export function readList(raw: unknown): Meta[] {
  if (raw === undefined || raw === null) return [];
  const list = (raw as { list?: unknown }).list;
  if (!Array.isArray(list)) throw new Error("Your kept recordings could not be read. Nothing was changed.");
  return list.map(meta).filter((m) => m !== null);
}
async function change(store: Store, fn: (now: Meta[]) => Meta[]): Promise<Meta[]> {
  const next = fn(readList(await store.get(LIST_KEY)));
  await store.set(LIST_KEY, { v: 1, list: next });
  return next;
}
export const listKept = async (store: Store): Promise<Meta[]> => readList(await store.get(LIST_KEY));
export async function readKept(store: Store, id: string): Promise<string | null> { const v = await store.get(dataKey(id)); return typeof v === "string" ? v : null; }

export async function keep(store: Store, m: Meta, text: string): Promise<Meta[]> {
  if (text.length > KEPT_SIZE) throw new Error(`Terminal keeps recordings of up to ${KEPT_SIZE / 1000} KB. Save this one as a file.`);
  const full = (now: readonly Meta[]) => { if (now.filter((x) => x.id !== m.id).length >= KEPT_MAX) throw new Error(`Terminal keeps up to ${KEPT_MAX} recordings. Delete one first, or save this one as a file.`); };
  full(await listKept(store));
  await store.set(dataKey(m.id), text);
  try { return await change(store, (now) => { full(now); return [m, ...now.filter((x) => x.id !== m.id)].sort((a, b) => b.at - a.at); }); }
  catch (e) { await store.delete(dataKey(m.id)).catch(() => {}); throw e; }
}
export async function dropKept(store: Store, id: string): Promise<Meta[]> {
  const next = await change(store, (now) => now.filter((x) => x.id !== id));
  await store.delete(dataKey(id)).catch(() => {});
  return next;
}
export const renameKept = (store: Store, id: string, name: string): Promise<Meta[]> => change(store, (now) => now.map((x) => (x.id === id ? { ...x, name } : x)));
