// "Find words in your PDFs" in Mini's launcher: the passages, from the text the Reader kept when the person last searched on its
// start screen (saved.ts). No PDF is read here (the worker has no PDF engine), so it is quick, and a PDF never looked in is not
// found: the screen says so. A file that was changed, moved or taken back since is left out: each one is asked for before a word of
// it is shown. Data only; pure but for what is passed in.
import type { LauncherAnswer, LauncherItem } from "@mini/types";
import type { FoundPdf } from "../home/folderPdfs";
import { basename } from "../policy";
import { foldText, inside, termsOf, type Passage } from "./match";
import { loadHeads, loadPages, sameFileAs, type Head, type WordsKv } from "./saved";

/** How long one answer looks once it has something to show, how long at most (the launcher waits 10 s), and the most passages it gives. */
const LOOK_MS = 1200, LOOK_MOST_MS = 5000, ROWS = 60;

export interface FindDeps {
  kv: WordsKv; workspace: string;
  /** The file's size and time now, or null when it is not there or may not be read. */
  stat(path: string): Promise<Pick<FoundPdf, "size" | "mtime"> | null>;
  now?: () => number;
}

const oneLine = (s: string, max: number): string => s.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, max).replace(/[\ud800-\udbff]$/, "");

function row(h: Head, at: Passage): LauncherItem {
  const name = oneLine(h.title || basename(h.path).replace(/\.pdf$/i, ""), 200) || "Untitled PDF";
  return {
    id: `${at.page}:${h.path}`.slice(0, 200), title: oneLine(`${at.before ? "…" : ""}${at.text}${at.after ? "…" : ""}`, 200) || name, subtitle: `${name.slice(0, 200)} · Page ${at.page}`, icon: "reader",
    detail: { text: at.text, facts: [{ label: "PDF", value: name }, { label: "Page", value: String(at.page) }, { label: "File", value: oneLine(h.path, 300) || "PDF" }] },
    actions: [
      { do: "open", title: "Open at these words", icon: "reader", view: "main", params: { path: h.path, page: at.page, quote: at.text } },
      { do: "copy", title: "Copy these words", icon: "copy", key: "Mod+Shift+C", text: at.text },
    ],
  };
}

const screen = (items: LauncherItem[], title: string, text: string, next?: string): LauncherAnswer =>
  ({ screen: "list", placeholder: "Words inside your PDFs", search: "app", items, empty: { title, text }, ...(next ? { next } : {}) });

export async function findScreen(input: { query?: unknown; cursor?: unknown } | undefined, d: FindDeps): Promise<LauncherAnswer> {
  const now = d.now ?? Date.now, began = now();
  const terms = termsOf(typeof input?.query === "string" ? input.query : "");
  const heads = [...(await loadHeads(d.kv, d.workspace)).values()].filter((h) => h.outcome === "text").sort((a, b) => b.mtime - a.mtime || a.path.localeCompare(b.path));
  if (!heads.length) return screen([], "No PDF has been looked in yet", "Search once on Reader’s start screen. After that, the words inside your PDFs are found here too.");
  if (!terms.length) return screen([], "Type the words you remember", `Looks in the ${heads.length === 1 ? "PDF" : `${heads.length} PDFs`} that Reader has read before.`);
  const items: LauncherItem[] = [], ids = new Set<string>();
  let i = typeof input?.cursor === "string" && /^\d{1,5}$/.test(input.cursor) ? Number(input.cursor) : 0;
  for (; i < heads.length && items.length < ROWS && now() - began < (items.length ? LOOK_MS : LOOK_MOST_MS); i++) {
    const h = heads[i] as Head, pages = await loadPages(d.kv, d.workspace, h);
    const { passages } = pages ? inside(pages, pages.map(foldText), terms) : { passages: [] };
    if (!passages.length) continue;
    const is = await d.stat(h.path);
    if (is && sameFileAs(h, is)) for (const at of passages) { const r = row(h, at); if (!ids.has(r.id)) { ids.add(r.id); items.push(r); } }
  }
  return screen(items, "No PDF has these words", "Every word has to be on the same page. PDFs that Reader has not looked in yet are not searched here.", i < heads.length ? String(i) : undefined);
}
