// The Vault widget: a glance and nothing else. It says whether the vault is locked and how many items it holds.
// It never receives, keeps or draws an item's name, site, kind or any other metadata: `vaultGlance` reads only `locked`
// and `items.length` of what the capability answered, and the result has no `items` array for anything to leak into.
export const VAULT_APP = "dev.mini.vault";

export interface VaultGlanceData {
  kind: "metric";
  title: string;
  updatedAt: number;
  value: string | number;
  unit?: string;
  caption: string;
  glance: { text: string; icon: string; tint: "ok" | "warn" };
  footer: { text: string; open: { app: string; view: string } };
}

/** `answer` is whatever `vault.list` returned; only `locked` and the length of `items` are read. */
export function vaultGlance(answer: unknown, now = Date.now()): VaultGlanceData {
  const a = (answer && typeof answer === "object" ? answer : {}) as { locked?: unknown; items?: unknown };
  const locked = a.locked !== false; // anything but a clear "unlocked" is shown as locked
  const count = locked || !Array.isArray(a.items) ? 0 : a.items.length;
  const open = { app: VAULT_APP, view: "main" };
  if (locked) {
    return { kind: "metric", title: "Vault", updatedAt: now, value: "Locked", caption: "Unlock it in Mini Settings → Vault", glance: { text: "Locked", icon: "lock", tint: "warn" }, footer: { text: "Open Vault", open } };
  }
  const text = `${count} ${count === 1 ? "item" : "items"}`;
  return { kind: "metric", title: "Vault", updatedAt: now, value: count, unit: count === 1 ? "item" : "items", caption: "Unlocked", glance: { text, icon: "lock", tint: "ok" }, footer: { text: "Open Vault", open } };
}
