/**
 * "The bar knows the pane", a dry run in the pane (CONTRACT § 5, "A dry run in the pane"): `mini.bar.onPreview(handler)` lets an
 * app draw, in its own pane, what one of its actions would do while the person arrows onto that action in the command bar,
 * before anything runs.
 *
 *     mini.bar.onPreview(({ action, input }) => {
 *       if (action !== "notes.create.v1" || typeof input.text !== "string") return null; // not drawn
 *       showGhostRow(input.text);
 *       return { label: "A new note at the top of the list", end: () => hideGhostRow() };
 *     });
 *
 * The shell asks `bar.preview {seq, action, input}` only for the app's own actions that declare a `preview` and change nothing
 * outside the app. The handler draws and returns how to take the drawing away (a function, or `{ end, label? }`), or null when
 * it draws nothing. The SDK answers `bar.preview.shown {seq, shown, label?}`, and calls the drawing's `end` on `bar.preview.end`,
 * on the next ask and when the handler is removed. A dry run must not store, send or change anything: only the person's own
 * press in the bar runs the action, through the usual path.
 */
import { cleanBarPreviewLabel, parseBarPreviewAsk, parseBarPreviewEnd, type BarPreviewValue } from "@mini/types/barPreview";

export type { BarPreviewValue } from "@mini/types/barPreview";

/** What the bar asks the app to draw: one of its own action ids, and the input typed for it so far (plain values only). */
export interface BarPreviewRequest { action: string; input: Readonly<Record<string, BarPreviewValue>> }
/** How a drawn dry run is taken away, and optionally one plain sentence saying what the pane shows (at most 120 characters). */
export type BarPreviewDrawn = (() => void) | { end: () => void; label?: string };
export type BarPreviewHandler = (req: BarPreviewRequest) => BarPreviewDrawn | null | undefined | false;

export interface MiniBar {
  /** Draw dry runs of this app's actions for the command bar. A later call replaces the handler. Returns a function that stops. */
  onPreview(handler: BarPreviewHandler): () => void;
}

export interface BarDeps {
  /** Listen for a shell message, now or once the bridge exists. */
  onBridge(type: string, cb: (m: Record<string, unknown>) => void): void;
  post(type: string, payload: Record<string, unknown>): void;
}

export function makeBar(deps: BarDeps): MiniBar {
  let handler: BarPreviewHandler | null = null;
  let listening = false;
  /** The dry run drawn now, and the ask it answers. */
  let drawn: { seq: number; end: () => void } | null = null;
  const takeAway = () => {
    const d = drawn;
    drawn = null;
    if (d) try { d.end(); } catch (e) { console.warn("[mini] bar.preview: ending a dry run failed", e); }
  };
  const ask = (m: Record<string, unknown>) => {
    const a = parseBarPreviewAsk(m);
    if (!a) return;
    takeAway();
    if (!handler) { deps.post("bar.preview.shown", { seq: a.seq, shown: false }); return; }
    let out: BarPreviewDrawn | null | undefined | false = null;
    try { out = handler({ action: a.action, input: Object.freeze({ ...a.input }) }); } catch (e) { console.warn("[mini] bar.preview: the handler threw", e); out = null; }
    const end = typeof out === "function" ? out : out && typeof out.end === "function" ? out.end : null;
    if (!end) { deps.post("bar.preview.shown", { seq: a.seq, shown: false }); return; }
    drawn = { seq: a.seq, end };
    const label = out && typeof out === "object" ? cleanBarPreviewLabel(out.label) : null;
    deps.post("bar.preview.shown", { seq: a.seq, shown: true, ...(label ? { label } : {}) });
  };
  const stop = (m: Record<string, unknown>) => {
    const e = parseBarPreviewEnd(m);
    if (e && drawn && drawn.seq <= e.seq) takeAway();
  };
  return {
    onPreview(next) {
      const mine = next;
      takeAway();
      handler = mine;
      if (!listening) { listening = true; deps.onBridge("bar.preview", ask); deps.onBridge("bar.preview.end", stop); }
      return () => { if (handler === mine) { handler = null; takeAway(); } };
    },
  };
}
