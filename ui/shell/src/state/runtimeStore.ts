// Where a runtime window keeps its layout (docs/design/magnetic-layout-and-runtimes.md § 2.3): this device's
// localStorage, never the host (`api.saveLayout` is the main window's, per workspace).
//   localStorage["mini.runtime.<rt_id>"] = { v: 1, layout: Layout, at }
//   localStorage["mini.runtimes"]        = { "<rt_id>": at, … }     live ids, so stale entries are swept at boot
// Also the hand-over for `/?runtime=<rt_id>`: the window that tears a group off writes the layout, the new one reads it.
import type { Layout } from "@mini/types";
import { fromLayout, toLayout, type ShellLayout } from "./layout";
import { isRuntimeId } from "./runtime";

export const RUNTIME_KEY = (id: string) => `mini.runtime.${id}`;
export const RUNTIME_INDEX = "mini.runtimes";
export const STALE_MS = 7 * 24 * 3600 * 1000;
export const SAVE_DEBOUNCE_MS = 600;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const store = (): Store | null => { try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; } };
const read = <T>(s: Store, k: string): T | null => { try { const v = s.getItem(k); return v === null ? null : (JSON.parse(v) as T); } catch { return null; } };
const write = (s: Store, k: string, v: unknown) => { try { s.setItem(k, JSON.stringify(v)); } catch { /* private mode, quota */ } };
const index = (s: Store): Record<string, number> => { const i = read<Record<string, number>>(s, RUNTIME_INDEX); return i && typeof i === "object" && !Array.isArray(i) ? i : {}; };

export function saveRuntimeLayout(id: string, l: ShellLayout, now = Date.now(), s: Store | null = store()): void {
  if (!s || !isRuntimeId(id)) return;
  write(s, RUNTIME_KEY(id), { v: 1, layout: toLayout(l), at: now });
  write(s, RUNTIME_INDEX, { ...index(s), [id]: now });
}

/** The stored layout of a runtime, or null. Item ids are whatever was stored; the window renames them for itself. */
export function loadRuntimeLayout(id: string, s: Store | null = store()): ShellLayout | null {
  if (!s || !isRuntimeId(id)) return null;
  const e = read<{ v?: number; layout?: Partial<Layout> }>(s, RUNTIME_KEY(id));
  if (!e || e.v !== 1 || !e.layout || typeof e.layout !== "object") return null;
  const l = fromLayout(e.layout);
  return l.items.length ? l : null;
}

export function dropRuntimeLayout(id: string, s: Store | null = store()): void {
  if (!s) return;
  try { s.removeItem(RUNTIME_KEY(id)); } catch { /* ignore */ }
  const i = index(s);
  if (id in i) { delete i[id]; write(s, RUNTIME_INDEX, i); }
}

/** At boot: forget runtimes nobody saved for 7 days (their window is long gone). Returns the ids removed. */
export function sweepRuntimes(now = Date.now(), s: Store | null = store()): string[] {
  if (!s) return [];
  const i = index(s);
  const old = Object.entries(i).filter(([, at]) => !(typeof at === "number") || now - at > STALE_MS).map(([id]) => id);
  for (const id of old) { try { s.removeItem(RUNTIME_KEY(id)); } catch { /* ignore */ } delete i[id]; }
  if (old.length) write(s, RUNTIME_INDEX, i);
  return old;
}
