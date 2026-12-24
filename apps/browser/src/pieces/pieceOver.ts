// PROOF (docs/design/live-pieces.md): one piece drawn over the page of another site. The piece is a page of its own; the page
// under it is told nothing, runs nothing for it and is not changed.
import type { WebviewEvent } from "../webview";
import { afterGoing, grown, type Box, type Piece } from "./piece";
import { PIECE_STATE, pieceScript, readPieceState } from "./pieceScript";

/** The page operations a piece uses: the Browser's own `wv` (webview.ts) has all of them, so it needs no new permission. */
export interface PageOps {
  create(a: { url: string; bounds: Box; visible: boolean; engine?: string; project?: string }): Promise<{ id: string }>;
  eval(id: string, script: string): Promise<unknown>;
  setBounds(id: string, b: Box): Promise<unknown>;
  close(id: string): Promise<unknown>;
  onEvent(fn: (e: WebviewEvent) => void): () => void;
}
export interface Over {
  piece: Piece; at: Box; area: Box;
  /** The engine of the page it lies on, so both are drawn the same way; the profile of the tab it was picked in, never of that page. */
  engine?: string; profile?: string;
  /** Open an address in a tab. */
  open(url: string): void;
  /** Make this page, as it is, an ordinary tab. */
  keepAsTab(pageId: string, url: string): void;
}

export async function showPieceOver(ops: PageOps, o: Over) {
  let id = "", at = o.at, area = o.area, state: "waiting" | "shown" | "missing" | "closed" = "waiting", drawn = "";
  const make = async () => {
    state = "waiting"; drawn = "";
    id = (await ops.create({ url: o.piece.url, bounds: at, visible: true, ...(o.engine ? { engine: o.engine } : {}), ...(o.profile ? { project: o.profile } : {}) })).id;
  };
  const place = async (b: Box) => { const k = JSON.stringify(b); if (k !== drawn) { drawn = k; await ops.setBounds(id, b); } };
  const off = ops.onEvent((e) => {
    if (e.id !== id || state === "closed") return;
    if (e.event === "navigated" && e.url && afterGoing(o.piece, e.url) === "tab") { const gone = id; o.keepAsTab(gone, e.url); void make(); return; }
    if (e.event === "loaded" || e.event === "navigated") void ops.eval(id, pieceScript(o.piece.find)).catch(() => {});
  });
  await make();
  return {
    /** Ask the piece how it is and follow it: larger while something of it is open, back to its own box after. */
    async look() {
      const asked = id, s = readPieceState(await ops.eval(id, PIECE_STATE).catch(() => null));
      if (!s || asked !== id || state === "closed") return state;
      state = s.state;
      if (s.go) o.open(s.go);
      if (s.state === "shown") await place(grown(at, s, area));
      return state;
    },
    /** The page under it was moved or resized. */
    async move(next: Box, within: Box) { at = next; area = within; drawn = ""; await place(at); },
    async close() { state = "closed"; off(); await ops.close(id); },
    get pageId() { return id; },
  };
}
