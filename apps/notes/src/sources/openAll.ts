// "Open 7 pages and 2 PDFs" in a note's sources, without a view: what there is to open, what goes to the Browser, and what is said
// after. The pages open in the background as one tab group named after the note (browser.tabs.sources.v1). Reader shows one PDF at a
// time here, so the first is opened and the panel offers the next.
import { mini, type SourceRef } from "@mini/sdk";
import type { ListedSource } from "./list";

export const OPEN_PAGES = "browser.tabs.sources.v1";
/** More than this at once is seldom meant: the person picks. */
export const ASK_ABOVE = 12;
/** The most pages the Browser opens in one go. */
export const MOST_PAGES = 20;

export const isPage = (s: ListedSource): boolean => s.open.kind === "page";
const some = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
/** "7 pages and 2 PDFs". */
export function countWords(list: readonly ListedSource[]): string {
  const pages = list.filter(isPage).length, pdfs = list.length - pages;
  return [pages && some(pages, "page"), pdfs && some(pdfs, "PDF")].filter(Boolean).join(" and ");
}

/** A PDF opens at the words taken from its first cited page, so it is there to be read and not only found. */
export const pdfAt = (s: ListedSource): SourceRef => {
  const at = s.open.kind === "document" ? s.open.page : undefined;
  return s.quotes.find((q) => q.open.kind === "document" && q.open.page === at)?.open ?? s.open;
};

export type OpenPages = { opened: number; already: number; group: string | null } | { problem: string };
type Invoke = (action: string, input: unknown) => Promise<unknown>;
const viaMini: Invoke = (action, input) => mini.call(action, input);

export async function openPages(name: string, list: readonly ListedSource[], invoke: Invoke = viaMini): Promise<OpenPages> {
  const pages = list.flatMap((s) => (s.open.kind === "page" ? [{ url: s.open.url, title: s.title }] : [])).slice(0, MOST_PAGES);
  try {
    const r = (await invoke(OPEN_PAGES, { name, pages })) as { opened?: unknown; already?: unknown; group?: unknown } | null;
    if (typeof r?.opened !== "number" || typeof r.already !== "number") return { problem: "The pages could not be opened. Try again." };
    return { opened: r.opened, already: r.already, group: typeof r.group === "string" && r.group ? r.group : null };
  } catch (e) {
    return { problem: (e as { code?: unknown } | null)?.code === "not_found" ? "The Browser is not here, or it is turned off. Look for it in the Library." : "The pages could not be opened. Try again." };
  }
}

export function openedWords(r: OpenPages): string {
  if ("problem" in r) return r.problem;
  const { opened, already, group } = r;
  if (!opened) return already === 1 ? "The page is open in the Browser already." : "The pages are open in the Browser already.";
  return `${some(opened, "page")} opened in the Browser${group ? `, in the group “${group}”` : ""}.${already ? ` ${already} ${already === 1 ? "was" : "were"} open already.` : ""}`;
}
