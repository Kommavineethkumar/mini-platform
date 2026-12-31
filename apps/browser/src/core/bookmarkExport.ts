// The bookmarks as the one file every browser can read back (the "Netscape" bookmarks file, core/bookmarkImport.ts reads it too).
// Pure. Names and addresses are untrusted text, so each is escaped.
import { OWN_FOLDER, isBrowserFolder } from "./bookmarkImport";
import type { Bookmark, BookmarksState } from "./types";

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const esc = (text: string) => text.replace(/\s+/g, " ").replace(/[&<>"]/g, (c) => ESCAPES[c] ?? c);

const line = (b: Bookmark, indent: string) =>
  `${indent}<DT><A HREF="${esc(b.url)}" ADD_DATE="${Math.floor(b.addedAt / 1000) || 0}">${esc(b.title || b.url)}</A>`;

/** Every bookmark, in the order they are kept: each folder with its own, then the ones in no folder. An empty folder is kept too. */
export function bookmarksFile(s: BookmarksState): string {
  const known = new Set(s.folders.map((f) => f.id));
  const out = ["<!DOCTYPE NETSCAPE-Bookmark-file-1>", '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">', "<TITLE>Bookmarks</TITLE>", "<H1>Bookmarks</H1>", "<DL><p>"];
  for (const f of s.folders) {
    out.push(`    <DT><H3${isBrowserFolder(f.name) ? ` ${OWN_FOLDER}="1"` : ""}>${esc(f.name)}</H3>`, "    <DL><p>");
    for (const b of s.items) if (b.folder === f.id) out.push(line(b, "        "));
    out.push("    </DL><p>");
  }
  for (const b of s.items) if (b.folder === null || !known.has(b.folder)) out.push(line(b, "    "));
  out.push("</DL><p>", "");
  return out.join("\n");
}

/** The file's name, with the person's own date so two exports can be told apart. */
export function bookmarksFileName(now: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `bookmarks-${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}.html`;
}
