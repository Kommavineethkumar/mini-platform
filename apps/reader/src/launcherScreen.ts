// "Continue reading a PDF" in Mini's launcher (`launcher.commands` in the manifest, CONTRACT § 5 "Launcher screens"): recent PDFs
// with the page where the person stopped. Data only: Mini draws it. Pure.
import type { LauncherAnswer, LauncherItem } from "@mini/types";
import type { DocRecord } from "./core";
import { basename } from "./policy";

const PATH_MAX = 1000;
/** One line without control characters, at most `max` long: what a row may hold. */
const oneLine = (s: string, max: number): string => s.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, max);

function docItem(d: DocRecord, n: number): LauncherItem {
  const read = Math.round(d.progress * 100), folder = oneLine(d.path.slice(0, Math.max(0, d.path.lastIndexOf("/"))), 300);
  return {
    id: `d${n}`, title: oneLine(d.title || basename(d.path), 200) || "Untitled PDF", subtitle: `Page ${d.page} of ${d.pages}`, icon: "reader",
    keywords: [oneLine(basename(d.path), 120)].filter(Boolean),
    tags: [d.page >= d.pages && d.pages > 1 ? { text: "Finished", tone: "ok" } : { text: `${read}%` }],
    detail: { facts: [{ label: "File", value: oneLine(basename(d.path), 300) || "PDF" }, ...(folder ? [{ label: "Folder", value: folder }] : []), { label: "Read", value: `${read}%` }] },
    actions: [
      { do: "open", title: "Continue reading", icon: "reader", view: "main", params: { path: d.path, page: d.page } },
      ...(d.page > 1 ? [{ do: "open" as const, title: "Start from page 1", icon: "refresh", view: "main", params: { path: d.path, page: 1 } }] : []),
      { do: "copy", title: "Copy path", icon: "copy", key: "Mod+Shift+C", text: d.path },
      { do: "run", title: "Remove from recent PDFs", icon: "x", action: "reader.forget.v1", input: { path: d.path }, after: "refresh" },
    ],
  };
}

export function readingScreen(docs: readonly DocRecord[]): LauncherAnswer {
  return { screen: "list", placeholder: "Search recent PDFs", items: docs.filter((d) => d.path.length <= PATH_MAX).map(docItem), empty: { title: "Nothing to continue", text: "Open a PDF in Reader and it will wait here." } };
}
