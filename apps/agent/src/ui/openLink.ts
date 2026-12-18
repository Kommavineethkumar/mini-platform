// Links in a chat open in the Browser: a click puts the page in front, Shift-click shows it as a temporary preview over the page
// in front (CONTRACT § 3.8 `open.url`, `peek`). One listener on the document finds links by where they sit, so the places that
// draw them (answers, source chips, tool results) stay as they are.
import { safeHttpUrl } from "../core/stream/links";
import { chatKinFrom } from "./sidebar";
import { toastError } from "./common";
import type { Controller } from "./controller";

/** Where a link counts: an answer's text, a source chip, a tool result. Anything else (the composer, settings) is left alone. */
export const LINK_SCOPE = ".md, .sources, .result";

const FAILED = "Could not open that link.";

/** The link a click means to open, or null when the click is not ours: another button, a modifier key (Ctrl, Cmd and Alt keep the
 *  system browser), one already handled, or an address that is not an absolute web address. Pure. */
export function linkClickOf(e: MouseEvent): { url: string; peek: boolean } | null {
  if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey) return null;
  const target = e.target as Element | null;
  const a = typeof target?.closest === "function" ? target.closest("a[href]") : null;
  if (!a?.closest(LINK_SCOPE)) return null;
  const url = safeHttpUrl(a.getAttribute("href"));
  return url ? { url, peek: e.shiftKey } : null;
}

/** Listen for link clicks; returns the function that stops listening. */
export function installLinkOpen(c: Pick<Controller, "mini" | "state">, doc: Document = document): () => void {
  const sending = new Set<string>();
  const onClick = (e: MouseEvent) => {
    const link = linkClickOf(e);
    if (!link) return;
    e.preventDefault();
    if (sending.has(link.url)) return;
    sending.add(link.url);
    const kinFrom = chatKinFrom(c.state.conv, c.state.runs);
    // `peek` is not in the standard `open.url` data yet; a handler that does not know it opens a tab in front.
    const data: { url: string; kinFrom?: string; peek?: boolean } = { url: link.url, ...(kinFrom ? { kinFrom } : {}), ...(link.peek ? { peek: true } : {}) };
    void c.mini.intents.send({ intent: "open.url", data } as never)
      .then((r) => { if (!r.ok && r.status !== "cancelled" && r.status !== "pending") toastError(c, FAILED); })
      .catch(() => toastError(c, FAILED))
      .finally(() => sending.delete(link.url));
  };
  doc.addEventListener("click", onClick);
  return () => doc.removeEventListener("click", onClick);
}
