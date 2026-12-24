// What the person saved on this device and Mini cannot read (cut short by a crash, or in another version's shape) is copied aside
// before the next save goes over it, and the person is told that their list starts empty. The copies are
// `localStorage["mini.damaged." + key + "." + n]`: the same damage is kept once, and a new one never replaces an earlier copy.
// When each was made is in `mini.damagedAt`, by the copy's own key; one made by an earlier version has no time there. Settings shows
// the copies and brings back what can be read in them (state/keptCopies.ts).

const PREFIX = "mini.damaged.";
const TIMES = "mini.damagedAt";
const told = new Set<string>();

/**
 * Call when `key` is read and again just before it is written. `reads` says whether all of the parsed value is understood; `what`
 * names it in the notice ("your saved snippets"). Throws when the copy cannot be kept: do not write over `key` then.
 */
export function keepDamaged(key: string, reads: (v: unknown) => boolean, what: string): void {
  if (typeof localStorage === "undefined") return;
  const raw = localStorage.getItem(key);
  if (!raw) return;
  try { if (reads(JSON.parse(raw))) return; } catch { /* it does not parse */ }
  let n = 1;
  for (let was = localStorage.getItem(`${PREFIX}${key}.${n}`); was !== null; was = localStorage.getItem(`${PREFIX}${key}.${n}`)) {
    if (was === raw) return;
    n++;
  }
  localStorage.setItem(`${PREFIX}${key}.${n}`, raw);
  noteTime(`${PREFIX}${key}.${n}`, Date.now());
  if (told.has(key)) return;
  told.add(key);
  // After the caller is done: it may be drawing, or inside an effect. The store is loaded only here, so `palette/content` stays free of it.
  void import("./store").then((store) => store.toast(`Mini could not read some of ${what}, so they are missing here. A copy of what was saved is kept on this device.`, {
    icon: "warn", ttl: 10_000, action: "See copies", onAction: () => void store.openCore("settings", "privacy", { row: "backup-kept" }),
  }));
}

function times(): Record<string, unknown> {
  try { const v: unknown = JSON.parse(localStorage.getItem(TIMES) ?? "{}"); return typeof v === "object" && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : {}; } catch { return {}; }
}
/** Only the time: without it a copy is as good, so a full storage is no reason to stop. */
function noteTime(id: string, at?: number): void {
  const { [id]: _was, ...rest } = times();
  try { localStorage.setItem(TIMES, JSON.stringify(at === undefined ? rest : { ...rest, [id]: at })); } catch { /* no room */ }
}

/** `id`: the copy's own key. `key`: what it is a copy of. */
export interface DamagedCopy { id: string; key: string; raw: string; at?: number }
const copyKeys = (): string[] => (typeof localStorage === "undefined" ? [] : Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? "").filter((k) => /\.\d+$/.test(k) && k.startsWith(PREFIX)));
export const hasDamaged = (): boolean => copyKeys().length > 0;
/** Every copy kept on this device, the newest first; those without a time last. */
export function damagedCopies(): DamagedCopy[] {
  const at = times();
  return copyKeys().map((id): DamagedCopy => {
    const time = at[id];
    return { id, key: id.slice(PREFIX.length, id.lastIndexOf(".")), raw: localStorage.getItem(id) ?? "", ...(typeof time === "number" ? { at: time } : {}) };
  }).sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || a.id.localeCompare(b.id));
}
export function dropDamaged(id: string): void {
  if (!id.startsWith(PREFIX)) return;
  localStorage.removeItem(id);
  noteTime(id);
}
