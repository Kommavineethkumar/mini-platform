// What was kept but could not be read is put aside, never written over. The person hears of each such copy once.
export const ASIDE = "aside:";
const TOLD = "aside-told";
export const ASIDE_TEXT = "Some of your earlier workouts, plans or exercises could not be read. They were not thrown away: a copy is kept in Mini’s storage on this computer.";

type Cap = <T>(cap: string, op: string, args: unknown) => Promise<T>;

/** Whether something was put aside that the person was not told of yet. From now on they were. */
export async function newlyAside(cap: Cap): Promise<boolean> {
  const { keys = [] } = await cap<{ keys?: string[] }>("storage.kv", "list", { prefix: ASIDE });
  if (!keys.length) return false;
  const newest = Math.max(...keys.map((k) => Number(k.slice(k.lastIndexOf(":") + 1)) || 0));
  const { value } = await cap<{ value?: unknown }>("storage.kv", "get", { key: TOLD });
  if (typeof value === "number" && value >= newest) return false;
  await cap("storage.kv", "set", { key: TOLD, value: newest });
  return true;
}
