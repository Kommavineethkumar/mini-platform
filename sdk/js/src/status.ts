// `mini.status`: one small item in the top band's right side (CONTRACT § 5, "Top-bar status items"):
// a download count, a recording dot, a sync state.
//
//   await mini.status.set({ icon: "download", text: "2", tooltip: "2 downloads", progress: 0.4 });
//   mini.status.onClick(() => showDownloads());
//   mini.status.onMenu((id) => id === "cancel" && cancelAll());   // with `menu: [{id, label}]`
//   await mini.status.clear();
//
// The shell shows at most 4 items, most recent first, the rest behind an overflow menu. Clicks reach the
// app as `command status.click` and menu picks as `command status.menu {id}` on its best open view.
import type { StatusItem } from "@mini/types";
import type { CapCaller } from "./caps";

export interface MiniStatus {
  /** Show or replace this app's status item. */
  set(item: StatusItem): Promise<void>;
  /** Remove it. */
  clear(): Promise<void>;
  /** The person clicked the item (no menu). Returns an unsubscribe function. */
  onClick(fn: () => unknown): () => void;
  /** The person picked a menu item. */
  onMenu(fn: (id: string) => unknown): () => void;
}

type Handle = (name: string, fn: (args: unknown) => unknown) => () => void;

export function makeStatus(c: CapCaller, handle: Handle): MiniStatus {
  const click = new Set<() => unknown>();
  const menu = new Set<(id: string) => unknown>();
  let offClick: (() => void) | null = null, offMenu: (() => void) | null = null;
  const run = async <A>(set: Set<(a: A) => unknown>, a: A) => { for (const f of [...set]) await f(a); return { ok: true }; };
  return {
    async set(item) { await c.cap("notify", "status", item); },
    async clear() { await c.cap("notify", "status", { clear: true }); },
    onClick(fn) {
      click.add(fn);
      offClick ??= handle("status.click", () => run(click as Set<(a: undefined) => unknown>, undefined));
      return () => { click.delete(fn); if (!click.size && offClick) { offClick(); offClick = null; } };
    },
    onMenu(fn) {
      menu.add(fn);
      offMenu ??= handle("status.menu", (args) => run(menu, String((args as { id?: unknown } | null)?.id ?? "")));
      return () => { menu.delete(fn); if (!menu.size && offMenu) { offMenu(); offMenu = null; } };
    },
  };
}
