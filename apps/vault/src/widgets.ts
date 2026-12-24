// The Vault widget: a glance and nothing else. It says whether the vault is locked and how many items it holds.
// It never keeps or draws an item's name, site, kind or any other metadata: `vaultGlance` reads only `locked` and
// `count` (from `vault/status`) or the length of `items` (from `list` on an older host) of what the capability answered,
// and the result has no `items` array for anything to leak into.
// It has no button: unlocking and locking belong to Mini's own Settings (an app cannot do either), so the last line goes there while
// the vault is locked.
export const VAULT_APP = "dev.mini.vault";

export interface VaultGlanceData {
  kind: "metric";
  title: string;
  updatedAt: number;
  value: string | number;
  unit?: string;
  caption: string;
  glance: { text: string; icon: string; tint: "ok" | "warn" };
  footer: { text: string; open: { app: string; view: string; params?: { section: string } } };
}

/** `answer` is what `vault/status` (`{locked, count}`) or `vault/list` (`{locked, items}`) returned; only `locked`, `count`
 * and the length of `items` are read. */
export function vaultGlance(answer: unknown, now = Date.now()): VaultGlanceData {
  const a = (answer && typeof answer === "object" ? answer : {}) as { locked?: unknown; count?: unknown; items?: unknown };
  const locked = a.locked !== false; // anything but a clear "unlocked" is shown as locked
  const counted = typeof a.count === "number" && Number.isSafeInteger(a.count) && a.count >= 0 ? a.count : undefined;
  const count = locked ? 0 : (counted ?? (Array.isArray(a.items) ? a.items.length : 0));
  const open = { app: VAULT_APP, view: "main" };
  if (locked) {
    return { kind: "metric", title: "Vault", updatedAt: now, value: "Locked", caption: "Unlock it to use what you saved", glance: { text: "Locked", icon: "lock", tint: "warn" }, footer: { text: "Unlock in Settings", open: { app: "core", view: "settings", params: { section: "vault" } } } };
  }
  const text = `${count} ${count === 1 ? "item" : "items"}`;
  return { kind: "metric", title: "Vault", updatedAt: now, value: count, unit: count === 1 ? "item" : "items", caption: "Unlocked", glance: { text, icon: "lock", tint: "ok" }, footer: { text: "Open Vault", open } };
}
