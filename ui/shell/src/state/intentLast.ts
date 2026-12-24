// Which apps the person sends each kind of thing to, so the chooser (frame/IntentChooser.tsx) can list the one used last first and
// the ones used often after it. Kept in this device's own storage only, never in the settings that sync, and only as ids: the kind of
// thing (`defaultKey`: "share.text", "open.url:web"), the handler ("dev.mini.notes/view:capture") and how many times it was picked.
// Never what was sent, from where or when.
const LAST = "mini.intents.last.v1", USED = "mini.intents.used.v1";
const MOST = 40, MOST_EACH = 12;
/** Past this many picks of one app its kind's counts are halved, so what the person does now outweighs what they did long ago. */
const FULL = 40;
const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 200 && !/\s/.test(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0 && v <= FULL * 2;
const obj = (v: unknown): [string, unknown][] => (v && typeof v === "object" && !Array.isArray(v) ? Object.entries(v) : []);

function read(key: string): [string, unknown][] {
  try { return obj(JSON.parse(localStorage.getItem(key) ?? "{}")).filter(([k]) => isId(k)); } catch { return []; }
}
const write = (key: string, entries: [string, unknown][]) => { try { localStorage.setItem(key, JSON.stringify(Object.fromEntries(entries))); } catch { /* storage is off: nothing is remembered */ } };
const readLast = () => read(LAST).filter((e): e is [string, string] => isId(e[1]));
const readUsed = () => read(USED).map(([k, v]): [string, Record<string, number>] => [k, Object.fromEntries(obj(v).filter((e): e is [string, number] => isId(e[0]) && isCount(e[1])))]);

/** The handler used last for `key`, or undefined. */
export const lastHandler = (key: string): string | undefined => new Map(readLast()).get(key);
/** How many times each handler was picked for `key`. */
export const usedHandlers = (key: string): Record<string, number> => new Map(readUsed()).get(key) ?? {};

/** Remember that `handlerId` took `key`, the newest `MOST` kinds only. */
export function noteHandler(key: string, handlerId: string): void {
  if (!isId(key) || !isId(handlerId)) return;
  write(LAST, [...readLast().filter(([k]) => k !== key), [key, handlerId] as [string, string]].slice(-MOST));
  const all = readUsed(), mine = new Map(Object.entries(all.find(([k]) => k === key)?.[1] ?? {}));
  const n = (mine.get(handlerId) ?? 0) + 1;
  mine.set(handlerId, n);
  let counts = [...mine];
  if (n > FULL) counts = counts.map(([h, c]): [string, number] => [h, Math.floor(c / 2)]).filter(([, c]) => c > 0);
  counts = counts.sort((a, b) => b[1] - a[1]).slice(0, MOST_EACH);
  if (!counts.some(([h]) => h === handlerId)) counts[MOST_EACH - 1] = [handlerId, 1];
  write(USED, [...all.filter(([k]) => k !== key), [key, Object.fromEntries(counts)] as [string, unknown]].slice(-MOST));
}
