// Open a page at a passage (docs/design/sources.md): the pure part. Another app opens the Browser with `{ url, quote }`; this reads
// the words, and finds the tab that already shows that page, so a source opened twice does not open a second tab. A source's
// address comes cleaned (no session or campaign fields, no `#`), so a tab is matched by the same rule, not letter by letter.
import { parseSource, sourceKey } from "@mini/sdk";
import type { Tab } from "./types";
import { isWebUrl } from "./url";

const keyOf = (url: unknown): string | null => { const s = parseSource({ kind: "page", url }); return s && sourceKey(s); };

/** The words to go to, as one line cut to the shared limit; "" when none are given or the address is not a web page. */
export function passageQuote(params: { quote?: unknown; url?: unknown; tabId?: unknown }): string {
  if (typeof params.quote !== "string") return "";
  if (typeof params.tabId !== "string" && !(typeof params.url === "string" && isWebUrl(params.url))) return "";
  return parseSource({ kind: "chat", id: "q", quote: params.quote })?.quote ?? "";
}

/** Whether a link may be answered with this tab: never a snoozed, private or agent one. With `profile`, only one signed in as it. */
export const mayShowPage = (t: Tab, profile?: string | null): boolean =>
  !t.snoozedUntil && !t.private && !t.agent && (profile === undefined || (t.profile ?? null) === profile);

/** The open tab that shows the page at `url`: never a snoozed, private or agent tab. With `profile`, only one signed in as it. */
export function tabShowing(url: unknown, tabs: readonly Tab[], profile?: string | null): Tab | undefined {
  const key = keyOf(url);
  return key ? tabs.find((t) => mayShowPage(t, profile) && keyOf(t.url) === key) : undefined;
}

/** How long a quote must be before its start alone is worth looking for. */
const LONG = 90;
/**
 * The words to look for, best first: the whole quote, then for a long one its start. A quote made in Reader can run over a caption
 * or a note the page keeps between two paragraphs, and a cut quote may end in the middle of a sentence that changed.
 */
export function quoteTries(quote: string): string[] {
  const q = quote.replace(/[\s…]+$/, "");
  if (q.length <= LONG) return q ? [q] : [];
  const head = q.slice(0, LONG), at = head.lastIndexOf(" ");
  return [q, at > LONG / 2 ? head.slice(0, at) : head];
}
