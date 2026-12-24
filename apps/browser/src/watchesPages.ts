// Whether any page is watched, for the "Page updates" row in the menus: a list that cannot have anything in it is not offered. Read
// from the watcher's own list (watch/store.ts), without waking its worker.
import { signal } from "@preact/signals";
import { mini } from "./mini";

const LIST = "browser.watch.list";
export const watchesPages = signal(false);

export function startWatchesPages(): () => void {
  let asked = 0;
  const load = async () => {
    const mine = ++asked, list = await mini.kv.get<{ watches?: unknown[] }>(LIST).catch(() => undefined);
    if (mine === asked) watchesPages.value = !!list?.watches?.length;
  };
  const stops = [
    mini.on?.("context", () => { watchesPages.value = false; void load(); }),
    mini.on?.("storage.changed", (e: { appId?: string; workspace?: string; key?: string }) => {
      if (e.appId === mini.app?.id && e.workspace === mini.context?.workspace && e.key === LIST) void load();
    }),
  ];
  void load();
  return () => { asked++; for (const stop of stops) stop?.(); };
}
