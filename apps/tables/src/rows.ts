// Open tables as rows in Mini's sidebar (@mini/sdk/openItems holds the rules): one row for each workspace file open here. A view of
// Tables keeps several files, so pressing a row shows that file in the view that is already there. Files of this computer have no
// row: there is no path to open them by again.
import { mini, type MiniSidebar } from "@mini/sdk";
import { openItems, type OpenItem } from "@mini/sdk/openItems";
import { useEffect } from "preact/hooks";
import type { Desk } from "./desk";
import { folderOf } from "./policy";

export const ROW = "open:";
const sidebarNow = (): MiniSidebar | undefined => { try { return (mini.sidebar as Partial<MiniSidebar> | undefined)?.upsert ? mini.sidebar : undefined; } catch { return undefined; } };
const instanceNow = (): string | undefined => { try { return mini.view?.instance || undefined; } catch { return undefined; } };

/** `close` puts a file away and answers false when it stays (the person is asked first). */
export function useRows(desk: Desk, workspace: string | undefined, close: (path: string) => boolean): void {
  useEffect(() => {
    const sidebar = sidebarNow();
    if (!sidebar) return;
    // The rows are this workspace's: nothing that is still on its way is said in another one.
    const here = <A extends unknown[], T>(fn: (...a: A) => Promise<T>) => async (...a: A): Promise<T> => {
      if (mini.context?.workspace !== workspace) throw new Error("The workspace changed.");
      return fn(...a);
    };
    const shown = (): OpenItem | null => {
      const f = desk.front;
      return f?.path && f.status !== "failed" ? { key: f.path, title: f.name, subtitle: folderOf(f.path) || "Workspace folder" } : null;
    };
    const items = openItems({
      instance: instanceNow(),
      sidebar: {
        list: here(() => sidebar.list()), upsert: here((r) => sidebar.upsert(r)), remove: here((ids) => sidebar.remove(ids)),
        on: (command, fn) => sidebar.on(command, (args) => {
          // A file kept here behind the one in front is put away too when its row is closed.
          const id = String(args?.id ?? ""), path = id.startsWith(ROW) ? id.slice(ROW.length) : "";
          const closes = command === "close" || (command === "action" && (args as { action?: unknown }).action === "close");
          if (closes && path && path !== items.shown() && desk.find(path) && !close(path)) return { closed: false };
          return fn(args);
        }),
      },
    }, {
      prefix: ROW,
      open: async (path) => (await desk.open(path)).status !== "failed",
      params: (path) => ({ path }),
      free: () => true,
      close,
      create: () => desk.show(null),
      createParams: {},
    });
    let said = "";
    const say = () => {
      const next = shown(), words = JSON.stringify(next), before = items.shown();
      if (words === said) return;
      said = words;
      if (before && before !== next?.key && !desk.find(before)) items.forget(before); // closed, not only left
      items.show(next);
    };
    say();
    const offs = [desk.subscribe(say), mini.on("lifecycle", ({ state }) => { if (state === "active") items.again(); })];
    return () => { for (const off of offs) off(); items.stop(); };
  }, [desk, workspace]);
}
