// "Recent tables" (docs/CONTRACT.md § 3.7): the files opened lately on this device, the ones with changes that wait to be saved
// first. Names, folders and how many changes wait, never what is in a file: reading or changing one happens in the view. Pure.
import type { WidgetData } from "@mini/types";
import type { Recent } from "./keep";
import { basename, folderOf } from "./policy";
import { count } from "./words";

export const WIDGET_ROWS = 6;
const APP = "dev.mini.tables";
const line = (s: string): string => s.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, 200);

export function recentTables(recent: readonly Recent[], now: number): WidgetData {
  const base = { title: "Recent tables", updatedAt: now, private: true, actions: [{ id: "tables.choose.v1", label: "Open a table", icon: "folder" }] } satisfies Partial<WidgetData>;
  if (!recent.length) return { ...base, kind: "empty", empty: { text: "No tables opened yet. Open a CSV or Excel file, and it waits here.", icon: "columns" } };
  // Newest first, as they come; the ones with something to save before the others.
  const files = [...recent.filter((r) => r.unsaved), ...recent.filter((r) => !r.unsaved)], waiting = recent.filter((r) => r.unsaved).length;
  const items = files.slice(0, WIDGET_ROWS).map((r, i) => ({
    id: `t${i}`, title: line(basename(r.path)) || "Table", icon: "grid", private: true, open: { app: APP, view: "main", params: { path: r.path } },
    ...(r.unsaved ? { subtitle: `${count(r.unsaved, "change")} not saved`, tint: "warn" as const } : {
      subtitle: line(folderOf(r.path)) || "Workspace folder", time: r.at,
      more: [{ id: "tables.forget.v1", label: "Take off the list", icon: "x", input: { path: r.path }, done: "Taken off the list" }],
    }),
  }));
  return waiting
    ? { ...base, kind: "list", value: waiting, unit: "to save", items, glance: { text: `${waiting} to save`, icon: "grid" } }
    : { ...base, kind: "list", value: recent.length, unit: recent.length === 1 ? "table" : "tables", items, glance: { text: count(recent.length, "table"), icon: "grid" } };
}
