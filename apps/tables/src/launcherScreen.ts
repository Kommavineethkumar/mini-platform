// "Open a table" in Mini's launcher (`launcher.commands` in the manifest, CONTRACT § 5 "Launcher screens"): the files opened lately,
// then the table files found in the workspace. Names and places only, never what is in a file. Data only: Mini draws it. Pure.
import type { LauncherAnswer, LauncherItem } from "@mini/types";
import type { Recent } from "./keep";
import { basename, folderOf } from "./policy";
import type { Found } from "./walk";
import { bytes, count } from "./words";

const PATH_MAX = 1000;
const oneLine = (s: string, max: number): string => s.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, max);

function row(id: string, path: string, size: number | undefined, recent?: Recent): LauncherItem {
  const name = oneLine(basename(path), 200) || "Table", folder = oneLine(folderOf(path), 300);
  return {
    id, title: name, subtitle: folder || "Workspace folder", icon: "grid", keywords: [/\.xlsx$/i.test(path) ? "excel" : "csv", "spreadsheet"],
    ...(recent?.unsaved ? { tags: [{ text: `${count(recent.unsaved, "change")} not saved` }] } : {}),
    detail: { facts: [{ label: "File", value: name }, { label: "Folder", value: folder || "Workspace folder" }, ...(size === undefined ? [] : [{ label: "Size", value: bytes(size) }])] },
    actions: [
      { do: "open", title: "Open table", icon: "grid", view: "main", params: { path } },
      { do: "copy", title: "Copy path", icon: "copy", key: "Mod+Shift+C", text: path },
      ...(recent && !recent.unsaved ? [{ do: "run" as const, title: "Remove from this list", icon: "x", action: "tables.forget.v1", input: { path }, after: "refresh" as const }] : []),
    ],
  };
}

export function tablesScreen(recent: readonly Recent[], found: readonly Found[]): LauncherAnswer {
  const sizes = new Map(found.map((f) => [f.path, f.size])), known = new Set(recent.map((r) => r.path));
  const lately = recent.filter((r) => r.path.length <= PATH_MAX).map((r, i) => row(`r${i}`, r.path, sizes.get(r.path), r));
  const rest = found.filter((f) => !known.has(f.path) && f.path.length <= PATH_MAX).slice(0, 200 - lately.length).map((f, i) => row(`f${i}`, f.path, f.size));
  return {
    screen: "list", placeholder: "Search table files",
    sections: [{ title: "Opened lately", items: lately }, { title: "In this workspace", items: rest }].filter((s) => s.items.length),
    empty: { title: "No tables yet", text: "Put a CSV or Excel file in your workspace folder and it shows up here." },
  };
}
