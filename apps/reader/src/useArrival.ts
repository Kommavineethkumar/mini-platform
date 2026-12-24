// Arriving at a passage: the Reader's side of "open at these words" (docs/design/sources.md). `{ path, page, quote }` in the
// view params, a card of the Study panel, or a row of All PDFs name words that were quoted; passageSeek.ts finds them and this
// lights them, on the drawn page and in the reading view, with the Labs tools' own light. The light goes with the person's next
// press on the page, or Escape. When the words are not there any more the page stays as it is and one quiet line says so.
import { useMemo, useRef } from "preact/hooks";
import { parseSource } from "@mini/sdk";
import type { DocState, ReaderSession } from "./session";
import type { Target } from "./labs/useReaderLabs";
import { blockWith, seekPassage, type Placed } from "./passageSeek";

/** The quoted words a hand-off names, by the shared rules for a source (one line, cut to size), or none. */
export function arrivalQuote(raw: unknown): string | undefined {
  const o = (raw && typeof raw === "object" ? raw : {}) as { path?: unknown; quote?: unknown; data?: unknown };
  const from = typeof o.path === "string" ? o : ((o.data && typeof o.data === "object" ? o.data : {}) as { path?: unknown; quote?: unknown });
  if (typeof from.quote !== "string" || typeof from.path !== "string") return undefined;
  return parseSource({ kind: "document", path: from.path, quote: from.quote })?.quote;
}

export interface ArrivalDeps {
  session: ReaderSession;
  view(): "page" | "reflow";
  /** Bring a passage into view and light it. */
  light(at: Target): void;
  /** A quiet note to the person (a toast). */
  tell(text: string): void;
  /** Say it to a screen reader. */
  say(text: string): void;
}

export interface Arrival {
  /** Find `quote` in the PDF at `path` once `opening` has opened it (or in the open one), from page `page` or the page the person is on. */
  seek(quote: string, page: number | undefined, path: string, opening?: Promise<DocState>): Promise<void>;
}

export const GONE_FROM_PAGE = "These words are not on this page any more.";
export const GONE_FROM_PDF = "These words are not in this PDF any more.";
export const NO_TEXT = "This PDF has no text to look in, so the words can't be marked.";

export function makeArrival(deps: () => ArrivalDeps): Arrival {
  let latest = 0;
  return {
    async seek(quote, page, path, opening) {
      const mine = ++latest, { session } = deps();
      // The session names the PDF being opened at once, before its bytes are read.
      const { generation } = session.state;
      // (`askedFor`: it was renamed since.) By path too: with the folder taken back, the PDF asked for is not opened and another one stays on screen.
      const current = () => mine === latest && session.state.generation === generation && (session.state.path === path || session.askedFor === path);
      const changed = () => new Promise<void>((done) => { const off = session.subscribe(() => { off(); done(); }); });
      try { await opening; } catch { return; } // whoever opened it says why it could not be
      // A PDF with a password is waited for until it is given; another PDF ends the wait.
      while (current() && session.state.status !== "ready") {
        if (session.state.status === "error" || session.state.status === "idle") return;
        await changed();
      }
      if (!current()) return;
      const start = session.state.page, near = page ?? start;
      // Someone who has gone on reading is not pulled back. A page beside it is only what fits in the pane.
      const live = () => current() && session.state.status === "ready" && Math.abs(session.state.page - start) <= 1;
      const found = await seekPassage({ pages: () => session.state.pages, items: (p) => session.itemsOf(p), done: () => !!session.state.model || session.state.textless, changed, live }, quote, Math.min(Math.max(1, near), session.state.pages));
      if (!live() || found === "stopped") return;
      if (found === "none" || found === "textless") { deps().tell(found === "textless" ? NO_TEXT : page === undefined ? GONE_FROM_PDF : GONE_FROM_PAGE); return; }
      await show(found, live);
      if (page !== undefined && found.page !== near) deps().tell(`These words are on page ${found.page} now.`);
      else deps().say(`Page ${found.page}. The quoted words are marked.`);
    },
  };

  async function show(at: Placed, live: () => boolean) {
    const d = deps(), { session } = d;
    // The reading view needs its paragraphs; the drawn page only needs the words.
    let model = session.state.model ?? session.state.preview;
    if (d.view() === "reflow" && (!model || model.pages[at.page - 1]?.pending)) { model = await session.ensureModel(); if (!live()) return; }
    const blockId = blockWith(model?.pages[at.page - 1]?.blocks ?? [], at.text) ?? "";
    deps().light({ page: at.page, blockId, text: at.text, ...(at.tail ? { tail: at.tail } : {}), brief: true });
  }
}

export function useArrival(deps: ArrivalDeps): Arrival {
  const now = useRef(deps);
  now.current = deps;
  return useMemo(() => makeArrival(() => now.current), []);
}
