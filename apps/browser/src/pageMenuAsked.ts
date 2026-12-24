// A right-click in a page the built-in engine draws (`contextMenu`, CONTRACT § 3.1): the page events come in here, and the screen
// that draws the menu (ui/Main.tsx) hears of them. Apart from it so that pages.ts needs nothing of the screen.
import type { WebviewEvent } from "./webview";

type Ask = (tabId: string, e: WebviewEvent) => void;
let ask: Ask | null = null;
export const askPageMenu: Ask = (tabId, e) => ask?.(tabId, e);
/** Hear right-clicks in pages. Returns the function that stops. */
export function onPageMenuAsked(fn: Ask): () => void { ask = fn; return () => { if (ask === fn) ask = null; }; }
