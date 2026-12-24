// A link goes to the page you already have open (Labs `labsSameTab`, docs/design/page-links.md): what happens once viewHandoff.ts
// has shown the tab. The choice of the tab and the words are in core/sameTab.ts.
import { atSection, linkPlace, sameTabNote } from "./core/sameTab";
import type { OpenedBy } from "./core/kinOpened";
import type { Tab } from "./core/types";
import type { HandoffMeta } from "./viewHandoff";
import { audible, formIsClean, navigate, pages } from "./pages";
import { openTab } from "./tabActions";
import { tabs } from "./state";

export interface Arrival {
  link: string;
  /** The tab was the one in front before the link was pressed. */
  inFront: boolean;
  /** The tab was asleep with no page anywhere, so its page is a new one with nothing of the person's in it. */
  slept: boolean;
  /** The words the link asked for are looked for in the page (passageOpen.ts), so the page is not moved under them. */
  toWords: boolean;
  /** The thing the link was pressed in, for the copy the person may ask for. The tab shown keeps its own, or none. */
  openedBy?: OpenedBy;
}

/**
 * Take the tab to the link's `#section`, but only where nothing of the person's can go: the page answers that its forms are as they
 * loaded, and it is not playing sound. A section keeps the same page, but some sites read it as "show something else" and
 * throw away what is on screen. Any other address would load a page over this one, so that is left to the person.
 */
async function reach(tabId: string, { link, slept, toWords }: Arrival): Promise<boolean> {
  const place = () => { const t = tabs.peek().tabs.find((x) => x.id === tabId); return t ? { url: t.url, at: linkPlace(link, t.url) } : undefined; };
  const first = place();
  if (first?.at !== "section" || toWords) return first?.at !== "elsewhere";
  if (!pages.peek()[tabId]?.wvId) return false;
  if (!slept && (audible.peek().has(tabId) || !await formIsClean(tabId))) return false;
  const now = place(); // the person may have moved on while the page was asked
  if (now?.at === "section") await navigate(tabId, atSection(link, now.url));
  return !!now && now.at !== "elsewhere";
}

/** After the tab is shown: go to the link's section when that is safe, then say what happened, once. Never throws. */
export async function arriveAt(tab: Pick<Tab, "id" | "profile">, a: Arrival, say: HandoffMeta["say"]): Promise<void> {
  const reached = await reach(tab.id, a).catch(() => false);
  if (!tabs.peek().tabs.some((t) => t.id === tab.id)) return; // closed meanwhile: nothing to say about it
  const note = sameTabNote(reached, a.inFront);
  if (!note) return;
  // Both buttons open the link in a tab of its own, in the same profile, so nothing on the page shown is ever replaced.
  say?.(note.text, { label: note.label, run: () => { void openTab(a.link, { profile: tab.profile ?? null, ...(a.openedBy ? { openedBy: a.openedBy } : {}) }).catch(() => {}); } });
}
