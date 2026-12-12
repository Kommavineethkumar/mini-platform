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
import { barFillValue, cleanBarFillLabel, parseBarFillAsk, type BarFillValue } from "@mini/types/barFill";
import { cleanBarPreviewLabel, parseBarPreviewAsk, parseBarPreviewEnd, type BarPreviewValue } from "@mini/types/barPreview";

export type { BarFillValue } from "@mini/types/barFill";
export type { BarPreviewValue } from "@mini/types/barPreview";

/** What the bar asks the app to draw: one of its own action ids, and the input typed for it so far (plain values only). */
export interface BarPreviewRequest { action: string; input: Readonly<Record<string, BarPreviewValue>> }
/** How a drawn dry run is taken away, and optionally one plain sentence saying what the pane shows (at most 120 characters). */
export type BarPreviewDrawn = (() => void) | { end: () => void; label?: string };
export type BarPreviewHandler = (req: BarPreviewRequest) => BarPreviewDrawn | null | undefined | false;

/**
 * Filled in from the pane (CONTRACT § 5, "Filled in from the pane"): the bar asks which of an action's empty form fields the
 * pane can fill from what it shows. Answer with a value per field you can fill, plain or as `{ value, label }` where `label`
 * says in words what it is (at most 80 characters), and leave the rest out; null when the pane shows nothing to fill from.
 *
 *     mini.bar.onFill(({ action, fields }) =>
 *       action === "notes.update.v1" && fields.includes("id") && open ? { id: { value: open.id, label: `“${open.title}”` } } : null);
 *
 * The value only goes into the bar's form, where the person sees and can change it; nothing runs for it.
 */
export interface BarFillRequest { action: string; fields: readonly string[] }
export type BarFillAnswer = Record<string, BarFillValue | { value: BarFillValue; label?: string }>;
export type BarFillHandler = (req: BarFillRequest) => BarFillAnswer | null | undefined | false;

export interface MiniBar {
  /** Draw dry runs of this app's actions for the command bar. A later call replaces the handler. Returns a function that stops. */
  onPreview(handler: BarPreviewHandler): () => void;
  /** Fill the bar's empty form fields from what this pane shows. A later call replaces the handler. Returns a function that stops. */
  onFill(handler: BarFillHandler): () => void;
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
  let filler: BarFillHandler | null = null;
  let fillListening = false;
  const fill = (m: Record<string, unknown>) => {
    const a = parseBarFillAsk(m);
    if (!a) return;
    const values: Record<string, BarFillValue> = {};
    const labels: Record<string, string> = {};
    let out: BarFillAnswer | null | undefined | false = null;
    if (filler) {
      try { out = filler({ action: a.action, fields: Object.freeze([...a.fields]) }); } catch (e) { console.warn("[mini] bar.fill: the handler threw", e); out = null; }
    }
    if (out && typeof out === "object") {
      for (const k of a.fields) {
        const raw = Object.hasOwn(out, k) ? out[k] : undefined;
        const v = barFillValue(raw !== null && typeof raw === "object" ? raw.value : raw);
        if (v === undefined) continue;
        values[k] = v;
        const l = raw !== null && typeof raw === "object" ? cleanBarFillLabel(raw.label) : null;
        if (l) labels[k] = l;
      }
    }
    deps.post("bar.fill.shown", { seq: a.seq, values, ...(Object.keys(labels).length ? { labels } : {}) });
  };
  return {
    onFill(next) {
      const mine = next;
      filler = mine;
      if (!fillListening) { fillListening = true; deps.onBridge("bar.fill", fill); }
      return () => { if (filler === mine) filler = null; };
    },
    onPreview(next) {
      const mine = next;
      takeAway();
      handler = mine;
      if (!listening) { listening = true; deps.onBridge("bar.preview", ask); deps.onBridge("bar.preview.end", stop); }
      return () => { if (handler === mine) { handler = null; takeAway(); } };
    },
  };
}
