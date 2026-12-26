// Library › Apps: how the catalogue is ordered, whether it shows as cards or a list, and the line that says how many apps show. Pure; the choice is kept on this device.
import type { RichEntry } from "./logic";

export type CatalogSort = "suggested" | "name" | "used";
export const SORT_KEY = "mini.library.sort";
export const SORT_OPTIONS: { value: CatalogSort; label: string }[] = [
  { value: "suggested", label: "Suggested" },
  { value: "name", label: "Name" },
  { value: "used", label: "Most used" },
];

type Store = Pick<Storage, "getItem" | "setItem">;
const local = (): Store | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

export function readSort(store: Store | undefined = local()): CatalogSort {
  try { const v = store?.getItem(SORT_KEY); return v === "name" || v === "used" ? v : "suggested"; } catch { return "suggested"; }
}
export function saveSort(v: CatalogSort, store: Store | undefined = local()): void {
  try { store?.setItem(SORT_KEY, v); } catch { /* kept for this visit */ }
}

/** Cards, or a list with one app to a line, for a person who knows what they are looking for. */
export type CatalogView = "cards" | "list";
export const VIEW_KEY = "mini.library.view";
export function readView(store: Store | undefined = local()): CatalogView {
  try { return store?.getItem(VIEW_KEY) === "list" ? "list" : "cards"; } catch { return "cards"; }
}
export function saveView(v: CatalogView, store: Store | undefined = local()): void {
  try { store?.setItem(VIEW_KEY, v); } catch { /* kept for this visit */ }
}

/** Suggested keeps the catalogue's own order. Name is A to Z. Most used puts the apps opened most first (installed ones only have counts), then by name. */
export function sortCatalog<T extends Pick<RichEntry, "name" | "packageId">>(entries: readonly T[], sort: CatalogSort, opens: ReadonlyMap<string, number> = new Map()): T[] {
  if (sort === "suggested") return [...entries];
  const byName = (a: T, b: T) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true });
  if (sort === "name") return [...entries].sort(byName);
  return [...entries].sort((a, b) => (opens.get(b.packageId) ?? 0) - (opens.get(a.packageId) ?? 0) || byName(a, b));
}

/** Library › Installed: A to Z, or the app you opened last on top. */
export type InstalledSort = "name" | "recent";
export const INSTALLED_SORT_KEY = "mini.library.installedSort";
export const INSTALLED_SORT_OPTIONS: { value: InstalledSort; label: string }[] = [{ value: "name", label: "Name" }, { value: "recent", label: "Last opened" }];
export function readInstalledSort(store: Store | undefined = local()): InstalledSort {
  try { return store?.getItem(INSTALLED_SORT_KEY) === "recent" ? "recent" : "name"; } catch { return "name"; }
}
export function saveInstalledSort(v: InstalledSort, store: Store | undefined = local()): void {
  try { store?.setItem(INSTALLED_SORT_KEY, v); } catch { /* kept for this visit */ }
}

/** `recent` is the launcher's own list, last opened first; it is short, so apps past it go by how often they were opened lately, then by name. */
export function sortInstalled<T extends { app: { id: string; manifest: { name: string } } }>(rows: readonly T[], sort: InstalledSort, recent: readonly string[] = [], opens: ReadonlyMap<string, number> = new Map()): T[] {
  const byName = (a: T, b: T) => a.app.manifest.name.localeCompare(b.app.manifest.name, undefined, { sensitivity: "base", numeric: true });
  if (sort === "name") return [...rows].sort(byName);
  const at = (r: T) => { const i = recent.indexOf(r.app.id); return i < 0 ? recent.length : i; };
  return [...rows].sort((a, b) => at(a) - at(b) || (opens.get(b.app.id) ?? 0) - (opens.get(a.app.id) ?? 0) || byName(a, b));
}

/** "4 apps", "1 of 4 apps" while a search, scope or kind narrows the list, or "1 theme" on the Themes shelf, which holds nothing else. */
export function countLine(shown: number, total: number, narrowed: boolean, themes = false): string {
  if (themes) return `${shown} ${shown === 1 ? "theme" : "themes"}`;
  const noun = (n: number) => (n === 1 ? "app" : "apps");
  return narrowed && shown !== total ? `${shown} of ${total} ${noun(total)}` : `${shown} ${noun(shown)}`;
}
