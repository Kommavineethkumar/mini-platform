// "Talk about these in a session": a page's highlights as cards for a live session in Creative, one for each passage, with the
// page and the words so a card can open it there again. Creative asks which cards and which session before it adds anything.
//
// This is a place the Browser sends tab data out (docs/design/cross-app-flow.md), so it follows the rule of every other exit: a
// private tab is refused before anything is put together. What the person wrote beside a highlight stays.
import { parseSource, sendToSession, sessionCardsHere, SESSION_CARDS_LIMITS, type SessionCardsSend } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { quoteOf, type HighlightPart } from "./core/highlights";
import { urlLooksSecret } from "./core/share";
import { quietToast } from "./live";
import { mini } from "./mini";

export const SESSION_LABEL = "Talk about these in a session";

export interface HighlightsPage { url: string; title: string; private?: boolean | undefined }

/** Whether Creative is here and on. Asked while there are highlights to send, and again when the apps change. */
export function useCreativeHere(want: boolean): boolean {
  const [here, setHere] = useState(false);
  useEffect(() => {
    if (!want) return;
    let live = true;
    const ask = () => void Promise.resolve().then(() => sessionCardsHere(mini)).then((a) => a === "on", () => false).then((yes) => { if (live) setHere(yes); });
    ask();
    const off = mini.on("apps.changed", ask);
    return () => { live = false; off(); };
  }, [want]);
  return want && here;
}

/** The address without its query when that looks like it carries a password, key or token: a team may be shown it. */
function openAddress(url: string): string {
  if (!urlLooksSecret(url)) return url;
  try { const u = new URL(url); return `${u.protocol}//${u.host}${u.pathname}`; } catch { return ""; }
}

/** The highlights as Creative takes them, in the order given. Null for a private page. Pure. */
export function sessionSend(page: HighlightsPage, items: readonly { parts: HighlightPart[] }[]): SessionCardsSend | null {
  if (page.private) return null;
  const url = openAddress(page.url);
  return { from: "browser", title: page.title || "Highlights", cards: items.map((h) => {
    const text = quoteOf(h), from = parseSource({ kind: "page", url, title: page.title, quote: text });
    return { text, ...(from ? { from } : {}) };
  }) };
}

/** Opens Creative with them. Says when some stayed behind, or why it did not open. */
export async function highlightsToSession(page: HighlightsPage, items: readonly { parts: HighlightPart[] }[]): Promise<boolean> {
  const send = sessionSend(page, items), most = SESSION_CARDS_LIMITS.cards;
  if (!send) { quietToast("Private pages are not shared with other apps."); return false; }
  const sent = await sendToSession(mini, send);
  if (!sent.ok) quietToast(sent.message);
  else if (send.cards.length > most) quietToast(`The first ${most} of ${send.cards.length} went to Creative.`);
  return sent.ok;
}
