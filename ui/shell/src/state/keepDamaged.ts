// What the person saved on this device and Mini cannot read (cut short by a crash, or in another version's shape) is copied aside
// before the next save goes over it, and the person is told that their list starts empty. The copies are
// `localStorage["mini.damaged." + key + "." + n]`: the same damage is kept once, and a new one never replaces an earlier copy.

const PREFIX = "mini.damaged.";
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
  if (told.has(key)) return;
  told.add(key);
  // After the caller is done: it may be drawing, or inside an effect. The store is loaded only here, so `palette/content` stays free of it.
  void import("./store").then(({ toast }) => toast(`Mini could not read some of ${what}, so they are missing here. A copy of what was saved is kept on this device.`, { icon: "warn", ttl: 10_000 }));
}
