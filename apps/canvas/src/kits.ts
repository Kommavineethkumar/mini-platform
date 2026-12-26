// The board kits kept on this device, and which one is in use. A kit (@mini/boardkit, kit.ts) is made in Builder or by hand; Canvas only
// checks it, keeps it and hands it to whoever draws. A board that was drawn keeps its own look, so taking a kit away changes no board.
import { type BoardKit, checkKit } from "@mini/boardkit";

/** This app's `storage.kv`, as the worker and the page both have it. */
export interface KitStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<unknown>;
  remove(key: string): Promise<unknown>;
  keys(prefix: string): Promise<string[]>;
}
const KITS = "kits/v1/k/", USING = "kits/v1/using";
/** The most kits a device keeps. */
export const MAX_KITS = 30;
const isId = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9][a-z0-9.-]{0,63}$/.test(v);
const refuse = (code: string, message: string): Error => Object.assign(new Error(message), { code });

async function readKit(store: Pick<KitStore, "get">, id: unknown): Promise<BoardKit | undefined> {
  if (!isId(id)) return undefined;
  const got = checkKit(await store.get(KITS + id), { kept: true });
  return "kit" in got ? got.kit : undefined;
}
/** The kit that boards are drawn with now, if any. */
export const kitInUse = async (store: Pick<KitStore, "get">): Promise<BoardKit | undefined> => readKit(store, await store.get(USING));

/** One that a later version wrote, or that was damaged: no board can be drawn with it, but it takes a place, so a person can take it away. */
export interface BrokenKit { id: string; name?: string }
const nameOf = (raw: unknown): string | undefined => { const n = (raw as { name?: unknown } | null)?.name; return typeof n === "string" && n.trim() ? n.replace(/\s+/g, " ").trim().slice(0, 40) : undefined; };
/** `inUse`: only the kit in use, for an agent about to draw. */
export async function listKits(store: KitStore, inUse = false): Promise<{ kits: BoardKit[]; using: string | null; broken?: BrokenKit[] }> {
  if (inUse) { const kit = await kitInUse(store); return { kits: kit ? [kit] : [], using: kit?.id ?? null }; }
  const ids = (await store.keys(KITS)).slice(0, MAX_KITS).map((k) => k.slice(KITS.length)), read = await Promise.all(ids.map((id) => readKit(store, id)));
  const kits = read.filter((k): k is BoardKit => !!k), using = await store.get(USING);
  const broken = await Promise.all(ids.filter((id, i) => !read[i] && isId(id)).map(async (id): Promise<BrokenKit> => { const name = nameOf(await store.get(KITS + id)); return { id, ...(name ? { name } : {}) }; }));
  return { kits: kits.sort((a, b) => a.name.localeCompare(b.name)), using: kits.some((k) => k.id === using) ? (using as string) : null, ...(broken.length ? { broken } : {}) };
}
/** Keeps a kit under its id: one that is there already is replaced. A kit that cannot be used is answered in words, and nothing is kept. */
export async function saveKit(store: KitStore, raw: unknown, use = false): Promise<{ saved: boolean; id?: string; problems?: string[] }> {
  const got = checkKit(raw);
  if ("wrong" in got) return { saved: false, problems: got.wrong.slice(0, 20) };
  const key = KITS + got.kit.id, keys = await store.keys(KITS);
  if (!keys.includes(key) && keys.length >= MAX_KITS) return { saved: false, problems: [`This device keeps up to ${MAX_KITS} kits. Remove one first.`] };
  await store.set(key, got.kit);
  if (use) await store.set(USING, got.kit.id);
  return { saved: true, id: got.kit.id };
}
export async function useKit(store: KitStore, id: unknown): Promise<{ using: string | null }> {
  if (id === null || id === undefined || id === "") { await store.remove(USING); return { using: null }; }
  if (!isId(id)) throw refuse("invalid_input", "id must be a kit's id");
  if (!(await readKit(store, id))) throw refuse("not_found", "There is no such kit on this device.");
  await store.set(USING, id);
  return { using: id };
}

/** Only the person, Canvas itself, or Builder may permanently remove a saved board kit; other apps and agents are refused. */
export function mayRemoveKit(actor: { kind?: unknown; appId?: unknown } | undefined, task?: string): boolean {
  if (task) return false;
  if (actor?.kind === "user" || actor?.kind === "system") return true;
  return actor?.kind === "app" && (actor.appId === "dev.mini.canvas" || actor.appId === "dev.mini.builder");
}

export async function removeKit(store: KitStore, id: unknown): Promise<{ removed: boolean }> {
  if (!isId(id)) throw refuse("invalid_input", "id must be a kit's id");
  const there = (await store.keys(KITS)).includes(KITS + id);
  if (there) await store.remove(KITS + id);
  if ((await store.get(USING)) === id) await store.remove(USING);
  return { removed: there };
}
