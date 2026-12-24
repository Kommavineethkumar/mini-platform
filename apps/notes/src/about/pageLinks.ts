// Which pages the notes name (`page.links` v1, sdk/js/src/pageLinks.ts), so the Browser can say how many notes link to the page
// in front. The Browser never says which page that is: it asks for all of them and compares on its side. Pure, like match.ts.
import { pageLinksCollector, pagesIn, type PageLinks } from "@mini/sdk/page-links";
import { isTrashed, kindOf, titleOf, type Note } from "../core";
import { parseAddress } from "./match";

const KIND_WORD: Readonly<Record<string, string>> = { clip: "Clip", bookmark: "Bookmark" };

/**
 * The addresses a note names, as they were written: the page it was kept from, then what its text links to. `source.page`
 * never carries a query, and an address without one matches every query of that page. So when the text names the page in
 * full (`/watch?v=a`), that is the better answer and `source.page` is left out, as `namesPage` (match.ts) has it.
 */
export function pagesOf(note: Pick<Note, "text" | "source">): string[] {
  const written = pagesIn(note.text), from = note.source?.page, page = parseAddress(from);
  if (typeof from !== "string" || !page) return written;
  return written.some((u) => { const a = parseAddress(u); return a?.key === page.key && !!a.query; }) ? written : [from, ...written];
}

/** Gathers notes as they are offered, in any order and any number of batches. A note in Trash, or one that cannot be read, is passed over. */
export function notePageLinks(): { offer(values: readonly unknown[]): void; answer(): PageLinks } {
  const found = pageLinksCollector();
  return {
    offer(values) {
      for (const n of values as readonly (Note | null | undefined)[]) {
        if (!n || typeof n.text !== "string" || isTrashed(n)) continue;
        const pages = pagesOf(n);
        if (pages.length) found.add({ id: n.id, title: titleOf(n.text), kind: KIND_WORD[kindOf(n)] ?? "Note", updatedAt: n.updatedAt, open: { view: "main", params: { noteId: n.id } } }, pages);
      }
    },
    answer: () => found.answer(),
  };
}
