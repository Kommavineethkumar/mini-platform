// What was kept but could not be read is put aside, never written over. The person hears of each such copy once.
export const ASIDE = "aside:";
const TOLD = "aside-told";
export const ASIDE_TEXT = "Some of your earlier workouts, plans or exercises could not be read. They were not thrown away: a copy is kept in Mini’s storage on this computer.";

type Cap = <T>(cap: string, op: string, args: unknown) => Promise<T>;

/** Which key a copy was made of, and when: "aside:month:2026-12:1766563200000". */
export const madeOf = (key: string): { from: string; at: number } => { const end = key.lastIndexOf(":"); return { from: key.slice(ASIDE.length, end), at: Number(key.slice(end + 1)) || 0 }; };
export async function asideKeys(cap: Cap): Promise<string[]> {
  return (await cap<{ keys?: string[] }>("storage.kv", "list", { prefix: ASIDE })).keys ?? [];
}

/** Whether something was put aside that the person was not told of yet. From now on they were. */
export async function newlyAside(cap: Cap, given?: readonly string[]): Promise<boolean> {
  const keys = given ?? await asideKeys(cap);
  if (!keys.length) return false;
  const newest = Math.max(...keys.map((k) => madeOf(k).at));
  const { value } = await cap<{ value?: unknown }>("storage.kv", "get", { key: TOLD });
  if (typeof value === "number" && value >= newest) return false;
  await cap("storage.kv", "set", { key: TOLD, value: newest });
  return true;
}
