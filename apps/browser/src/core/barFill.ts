// "The bar knows the pane", filled in from the pane (CONTRACT § 5, "Filled in from the pane"; hub command.html#bar: "its
// first suggestions are verbs for that app"). With the command bar open over the Browser, "Add a bookmark" asked for an
// address and a title the person had to type, though the page is right there. The Browser now answers the bar's ask with the
// tab in front: its address and its title. They only go into the bar's form, where the person sees them with a line naming
// them and can change them; nothing is fetched, written or stored for it, and only the person's own press adds the bookmark.
// A private tab, a tab an agent drives and a page that is not on the web fill nothing.
import type { Tab } from "./types";

/** An ask as the SDK hands it over (`mini.bar.onFill`). */
export interface FillAsk { action: string; fields: readonly string[] }
export type FillAnswer = Record<string, { value: string; label?: string }>;
/** The tab in front, as the view holds it, or null. */
export type FillTab = Pick<Tab, "url" | "title" | "private" | "agent"> | null;

const BOOKMARK = "browser.bookmark.add.v1";
const NAME_MAX = 40;
const LABEL_MAX = 80;
const URL_MAX = 2000;
const HIDDEN = /[\p{Cc}\p{Cf}]/u;
const short = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** The page's address when it is on the web and plain enough to hand over, else null. */
function webAddress(url: string): URL | null {
  if (!url || url.length > URL_MAX || HIDDEN.test(url)) return null;
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u : null;
  } catch { return null; }
}

/**
 * Values for `ask` from the tab in front, or null: an action the Browser does not fill, nothing it fills asked, no tab, a
 * private tab, a tab an agent drives, or a page that is not on the web. The title is filled only when the page has one.
 */
export function browserFill(ask: FillAsk, tab: FillTab): FillAnswer | null {
  if (ask.action !== BOOKMARK || !tab || tab.private || tab.agent) return null;
  const u = webAddress(tab.url);
  if (!u) return null;
  const out: FillAnswer = {};
  if (ask.fields.includes("url")) out.url = { value: tab.url, label: short(`the page in this pane, on ${short(u.host, NAME_MAX)}`, LABEL_MAX) };
  const title = tab.title.trim();
  if (ask.fields.includes("title") && title && !HIDDEN.test(title)) out.title = { value: title, label: short(`“${short(title, NAME_MAX)}”, the title of that page`, LABEL_MAX) };
  return Object.keys(out).length ? out : null;
}
