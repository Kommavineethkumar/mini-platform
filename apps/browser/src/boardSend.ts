// "Put on a board" (docs/design/cross-app-flow.md, "Put on a board from research apps"): the Browser's highlights, or the pages of a
// tab group, as sticky notes in Canvas, each with the page it came from. The hand-off is the SDK's (`boardHandoff`); this says
// what the groups and notes are and tells the person when something did not go. A private page is refused before anything is
// read, and a group's private tabs are never in it (`shareableTabs`).
import { boardHandoff, boardLeftOut, boardQuote, putOnBoard, type BoardGroup, type BoardPutInput } from "@mini/sdk";
import { inReadingOrder, quoteOf, type Highlight } from "./core/highlights";
import { groupNameLine } from "./core/sidebar";
import { shareableTabs } from "./core/tabLinks";
import type { TabsState } from "./core/types";
import { hostOf, pageTitle } from "./core/url";
import { quietToast } from "./live";
import { mini } from "./mini";

export interface MarkedPage { url: string; title: string; items: readonly Pick<Highlight, "parts" | "note">[] }

const nameOf = (p: { url: string; title: string }): string => p.title.trim() || hostOf(p.url) || p.url;

/** A group for each page: its highlights in reading order, the person's thought under the words, the passage as the source. */
export const highlightGroups = (pages: readonly MarkedPage[]): BoardGroup[] => pages.map((p) => ({
  title: nameOf(p),
  items: inReadingOrder(p.items).map((h) => {
    const quote = quoteOf(h);
    return { text: boardQuote(quote, { after: h.note }), from: { kind: "page", url: p.url, title: p.title, quote } };
  }),
}));

const pagesOf = (n: number): string => (n === 1 ? "1 page" : `${n} pages`);

/** Highlights of one page, or of the pages "All reading" found: `title` names what they are when there are several. */
export function highlightsBoard(pages: readonly MarkedPage[], title?: string): BoardPutInput {
  const first = pages[0];
  return { from: "browser", title: title ?? (first ? nameOf(first) : ""), about: title === undefined ? "Highlights" : `Highlights from ${pagesOf(pages.length)}`, groups: highlightGroups(pages) };
}

/** A tab group's pages, one note each: the title and the site. Null when the group has no page that may be shared. */
export function tabGroupBoard(s: Pick<TabsState, "tabs" | "groups">, groupId: string): BoardPutInput | null {
  const pages = shareableTabs(s, { group: groupId });
  if (!pages.length) return null;
  const name = groupNameLine(s.groups.find((g) => g.id === groupId)?.name ?? "", 80) || "Tab group";
  return {
    from: "browser", title: name, about: pagesOf(pages.length),
    groups: [{ title: name, items: pages.map(({ tab, url }) => {
      const title = pageTitle(tab), site = hostOf(url);
      return { text: site && site !== title ? `${title}\n${site}` : title, from: { kind: "page", url, title } };
    }) }],
  };
}

/** Send it, and say in words what kept it here or what was left out. True when Canvas was opened. */
export async function sendToBoard(input: BoardPutInput | null, o: { private?: boolean } = {}): Promise<boolean> {
  if (o.private) { quietToast("Private pages are not shared with other apps."); return false; }
  const put = input && boardHandoff(input);
  if (!put) return false;
  const sent = await putOnBoard(mini, put);
  if (!sent.ok) quietToast(sent.message);
  else if (put.left) quietToast(boardLeftOut(put.left));
  return sent.ok;
}
