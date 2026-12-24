import type { ComponentChildren } from "preact";
import { modPressed } from "@mini/kit";
import { isWebUrl } from "../core/url";

/** Where Reader's links open: this tab, and (never from a private tab) a tab behind this one, or beside it. */
export interface ReaderLinks { open(url: string): void; background?(url: string): void; beside?(url: string): void }

/**
 * A link in a Reader article. A press goes there in this tab, as on the page itself; Cmd- or Ctrl-click and a middle click open
 * it in a tab behind this one, and Option-click beside it, as in Mini's own lists of pages. It carries no `href`: the engine
 * would follow one inside Reader's own frame, past the Browser.
 */
export function ReaderLink({ url, links, children }: { url: string; links: ReaderLinks; children?: ComponentChildren }) {
  const go = (e: MouseEvent | KeyboardEvent) => {
    if (!isWebUrl(url)) return;
    if (modPressed(e) && links.background) links.background(url);
    else if (e.altKey && links.beside) links.beside(url);
    else links.open(url);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: an <a href> would be followed by the engine inside Reader's own frame.
    <span class="reader-link" role="link" tabIndex={0} title={url}
      onClick={(e) => { if (e.currentTarget.ownerDocument.getSelection()?.isCollapsed === false) return; go(e); }}
      onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); go(e); } }}
      onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }}
      onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); if (isWebUrl(url)) (links.background ?? links.open)(url); } }}>
      {children}
    </span>
  );
}
