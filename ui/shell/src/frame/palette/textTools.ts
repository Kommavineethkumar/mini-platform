// The launcher's text tools in the palette: which text they work on right now, and what a press does with the result. The rows are
// built in textToolRows.ts and the work is in state/textTools.ts; Palette.tsx only places the rows and calls `run`.
import { useMemo, useState } from "preact/hooks";
import type { PaletteItem } from "../../state/rank";
import type { ClipboardEntry } from "../../state/desktopBridge";
import type { TextInsertKeep } from "@mini/types/textInsert";
import type { RowAction } from "../picker/Actions";
import { SELECTION_MAX, type BarSelection } from "./barRows";
import { latestClipboard } from "./content";
import { barOrigin } from "./early";
import { caretSpot, type CaretSpot, type Said } from "./insert";
import { OFFER_CAP, WAY_VERB, keepOf, offeredTools, textRowOf, textSaid, textToolRows, wayOf, type TextRows, type TextSelection, type TextWay } from "./textToolRows";
import "./textTools.css";

export interface TextToolsDeps {
  /** Off: locked, or the launcher is looking in one place only. */
  on: boolean;
  standalone: boolean;
  typed: string;
  copies: readonly ClipboardEntry[];
  /** What was selected as the launcher opened; read once. */
  read: () => BarSelection | null;
  /** The launcher shows the selection as a chip, which the person can take off (`chip` is null then). */
  chips: boolean;
  chip: BarSelection | null;
  /** Counts how often the floating launcher was shown. */
  seq: number;
}
export interface TextTools {
  found: TextRows;
  offers: PaletteItem[];
  /** Where the result of a row would go, from where the person was typing. */
  way: (it: PaletteItem, spot: CaretSpot | null) => TextWay;
  another: () => void;
  /** The whole selected text a result may be written over; none when there is none, or only a part of it is known. */
  selected?: string;
}
const NOTHING: TextRows = { rows: [], lead: false };

/** The exact text selected in a field of Mini's own pages: all of it, where the chip has the first part. */
function selectedIn(spot: CaretSpot | null): string {
  if (spot?.kind !== "field" || !spot.caret || "collapse" in spot.caret) return "";
  return ((spot.el as HTMLTextAreaElement).value ?? "").slice(spot.caret.start, spot.caret.end);
}

export function useTextTools(d: TextToolsDeps): TextTools {
  const [opened] = useState(() => (d.standalone ? { sel: null, field: "" } : { sel: d.read(), field: selectedIn(caretSpot(barOrigin())) }));
  // Made again on "Make another", and each time the floating launcher is shown: nothing it made before is still there.
  const [draw, setDraw] = useState(0);
  const shown = d.chips ? d.chip : opened.sel;
  // Taken off by the person: the tools leave that text alone, and nothing is written over it.
  const dropped = !shown && !!opened.sel;
  const selection = useMemo<TextSelection | null>(() => {
    if (dropped) return null;
    const field = opened.field.trim();
    if (!shown) return field ? { text: field, from: "Mini", editable: true, whole: true } : null;
    return field.startsWith(shown.text) ? { ...shown, text: field, editable: true, whole: true } : { ...shown, whole: shown.text.length < SELECTION_MAX };
  }, [shown, opened, dropped]);
  const copied = d.on ? latestClipboard(d.copies) : null;
  const typed = d.on ? d.typed : "";
  const context = { typed, selection, copied, now: Date.now() };
  const found = useMemo(() => (typed.trim() ? textToolRows(context) : NOTHING), [typed, selection, copied, draw, d.seq]);
  const offers = useMemo(() => (d.on && selection && !typed.trim() ? offeredTools({ ...context, copied: null }).slice(0, OFFER_CAP) : []), [d.on, !typed.trim(), selection]);
  return {
    found, offers, ...(selection?.editable && selection.whole ? { selected: selection.text } : {}), another: () => setDraw((n) => n + 1),
    way: (it, spot) => { const r = textRowOf(it); return r ? wayOf(r, { caret: !!spot && !dropped, selected: !!spot && !!selection?.editable }) : "none"; },
  };
}

// ---------------------------------------------------------------- what a press does

export interface TextRunDeps {
  spot: () => CaretSpot | null;
  /** The spot this text may be typed at: never several lines into a terminal (insert.ts `spotForAppText`). */
  safe: (spot: CaretSpot | null, text: string) => CaretSpot | null;
  deliver: (text: string, said: Said, spot: CaretSpot | null, keep?: TextInsertKeep, was?: string) => void;
  fill: (text: string) => void;
  say: (text: string) => void;
  close: () => void;
  toast: (text: string, icon: string) => void;
}

/** The QR code on the clipboard, as a picture. The browser is handed a promise, so the copy still counts as the person's press. */
async function copyQr(text: string): Promise<void> {
  if (typeof ClipboardItem !== "function" || typeof navigator.clipboard?.write !== "function") throw new Error("No pictures on this clipboard.");
  await navigator.clipboard.write([new ClipboardItem({ "image/png": import("./qrPicture").then((m) => m.qrPng(text)) })]);
}

/** Return on a text tool's row, or `copy`: only copy its result. False for any other row. */
export function runTextTool(it: PaletteItem, tools: TextTools, d: TextRunDeps, copy = false): boolean {
  const r = textRowOf(it);
  if (!r) return false;
  if (r.fill && !copy) { d.fill(r.fill); return true; }
  const out = r.out();
  if (!out.ok) { d.say(out.why); return true; }
  const way = copy ? "copy" : tools.way(it, d.spot());
  if (way === "picture") {
    const done = copyQr(out.text);
    d.close();
    done.then(() => d.toast("Copied the QR code as a picture.", "copy"), () => d.toast("Mini could not copy the picture here.", "warn"));
    return true;
  }
  const spot = way === "copy" ? null : d.safe(d.spot(), out.text);
  d.deliver(out.text, textSaid(r, way), spot, spot ? keepOf(r, way) : undefined, spot && way === "replace" ? tools.selected : undefined);
  return true;
}

export const textVerb = (it: PaletteItem | undefined, tools: TextTools, spot: CaretSpot | null): string | null => (it && textRowOf(it) ? WAY_VERB[tools.way(it, spot)] : null);

/** The Actions menu's rows for it, under what Return does. */
export function textActions(it: PaletteItem, tools: TextTools, d: TextRunDeps): RowAction[] {
  const r = textRowOf(it);
  if (!r || r.fill || !r.out().ok) return [];
  const way = tools.way(it, d.spot());
  return [
    ...(way === "copy" ? [] : [{ id: "copy", title: r.gives === "qr" ? "Copy the text in it" : "Copy", icon: "copy", run: () => { runTextTool(it, tools, d, true); } }]),
    ...(r.again ? [{ id: "again", title: "Make another", icon: "refresh", run: tools.another }] : []),
  ];
}
