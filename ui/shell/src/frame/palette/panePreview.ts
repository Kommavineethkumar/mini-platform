// "The bar knows the pane", a dry run in the pane (Labs: `labs.bar`; design hub command.html#bar: "Arrow through them: the
// result is previewed in the pane before you commit"; CONTRACT § 5, "A dry run in the pane"). The shell's ghost line
// (appPreview.ts) is a sentence the app wrote in its manifest; this goes one step further and asks the pane's own app to
// draw what the selected action would do, in its pane, before anything runs.
//
// Asked only when all of these hold: the bar is anchored to a pane, the selected row runs one of that pane's own app's
// actions, the action declares a `preview` in the catalog (the app opted in) and changes nothing outside the app
// (`sideEffect` "none" or "local": never one that sends data out or deletes, which keeps its confirm step), and the input
// typed so far holds no secret (a field named or marked like a password, token or code, or a card number). Only the input
// keys the action's schema declares, with plain values, are sent. The app answers whether it drew it; nothing runs, is
// stored or is sent anywhere else, and Return still runs the action through the palette's usual path.
import { signal } from "@preact/signals";
import { actionPreviewOf, type ActionInfo } from "@mini/types";
import { BAR_PREVIEW_LIMITS, barPreviewValue, type BarPreviewValue } from "@mini/types/barPreview";
import type { PaletteItem } from "../../state/rank";
import { isSensitiveField, looksLikeCardNumber } from "../../state/recdo";
import { frameById, handleCentrally, post } from "../bridge";
import { rowAction } from "./appPreview";
import type { BarUndo } from "./barUndo";

/** What the bar asks a pane to draw: the action, its app, and the plain input to draw it with. */
export interface PanePreviewAsk { actionId: string; appId: string; input: Record<string, BarPreviewValue> }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const hasCard = (s: string): boolean => (s.match(/\d[\d -]{11,22}\d/g) ?? []).some(looksLikeCardNumber);

/**
 * The dry run to ask the pane for, or null when this row gets none: not an action row, another app's action, no declared
 * preview, an action that reaches outside the app, or an input with a secret in it (or that cannot be sent plainly).
 */
export function panePreviewAsk(item: PaletteItem | undefined, formValues: Readonly<Record<string, unknown>>, paneApp: string | null): PanePreviewAsk | null {
  if (!paneApp) return null;
  const r = rowAction(item, formValues);
  return r ? askOf(r.action, r.values, paneApp, false) : null;
}

/**
 * The dry run for the bar's one Undo row (barUndo.ts), so the pane draws what the undo would put back before the person
 * presses it, as it does for an action row. The undo is one of the pane's own app's actions, with the input that app
 * answered when the change ran; the same gates hold (a declared preview, nothing outside the app, no secret, the pane's
 * own app). A guard value that is not a plain value (Files' `review`, an object) is left out of the ask rather than
 * refusing it: the app only draws, and the undo itself still carries the guard when the person presses it. Never for an
 * undo that deletes or sends data out: that keeps its confirm step and draws nothing.
 */
export function undoPanePreviewAsk(u: { undo: Pick<BarUndo, "appId" | "input">; action: ActionInfo } | null, paneApp: string | null): PanePreviewAsk | null {
  if (!u || !paneApp || u.undo.appId !== paneApp) return null;
  return askOf(u.action, u.undo.input, paneApp, true);
}

/** The ask for action `a` with `values`, or null when it gets none. With `dropUnplain`, a non-plain value is left out instead. */
function askOf(a: ActionInfo, values: Readonly<Record<string, unknown>>, paneApp: string, dropUnplain: boolean): PanePreviewAsk | null {
  if (a.appId !== paneApp || !actionPreviewOf(a)) return null;
  if (a.sideEffect !== "none" && a.sideEffect !== "local") return null;
  const props = isObj(a.input) && isObj((a.input as { properties?: unknown }).properties) ? (a.input as { properties: Record<string, unknown> }).properties : {};
  // A secret anywhere in the schema keeps the whole action out: a dry run is never worth carrying one.
  for (const [k, p] of Object.entries(props)) if (isSensitiveField(k, p, undefined)) return null;
  const input: Record<string, BarPreviewValue> = {};
  for (const [k, raw] of Object.entries(values)) {
    if (!(k in props) || raw === undefined || raw === null || raw === "") continue;
    if (isSensitiveField(k, props[k], raw)) return null;
    const v = barPreviewValue(asNumber(props[k], raw));
    if (v === undefined) { if (dropUnplain && typeof raw === "object") continue; return null; }
    if (typeof v === "string" && hasCard(v)) return null;
    input[k] = v;
  }
  if (Object.keys(input).length > BAR_PREVIEW_LIMITS.keys) return null;
  return { actionId: a.id, appId: a.appId, input };
}

/**
 * A number field's value as the app would get it when the action runs. The bar's form holds every value as text, so a
 * typed "25" for a whole-number field went to the pane as "25", and the app's dry run refused it ("a block is 15 to 180
 * minutes") though Return would run it. Plain decimal text in a number or integer field (nine digits at most before the
 * point, so a card number stays text and keeps the card check) is sent as the number; anything else is left as it was,
 * so the app still says why it would refuse it.
 */
function asNumber(prop: unknown, raw: unknown): unknown {
  if (typeof raw !== "string" || !isObj(prop) || (prop.type !== "integer" && prop.type !== "number")) return raw;
  const s = raw.trim();
  if (!/^-?\d{1,9}(\.\d{1,6})?$/.test(s)) return raw;
  const n = Number(s);
  return Number.isFinite(n) ? n : raw;
}

/** One key for an ask, so the same row with the same input is asked once. */
export const panePreviewKey = (itemId: string, ask: PanePreviewAsk): string => `${itemId}\u0000${ask.actionId}\u0000${JSON.stringify(ask.input)}`;

/** What the pane said it drew for the ask out now, or null. `label` is the app's one plain sentence about it. */
export interface PaneShown { itemId: string; actionId: string; seq: number; label: string | null }
export const panePreviewShown = signal<PaneShown | null>(null);

let seq = 0;
/** The ask out now: the pane it went to, its seq and key. */
let out: { itemId: string; seq: number; key: string; actionId: string } | null = null;

/** Ask the frame of layout item `itemId` to draw `ask`. The same ask again does nothing; another one replaces it. */
export function askPanePreview(itemId: string, ask: PanePreviewAsk): void {
  const key = panePreviewKey(itemId, ask);
  if (out?.key === key) return;
  endPanePreview();
  const ctx = frameById(itemId);
  if (!ctx?.ready || ctx.appId !== ask.appId) return;
  out = { itemId, seq: ++seq, key, actionId: ask.actionId };
  post(ctx, { type: "bar.preview", seq: out.seq, action: ask.actionId, input: ask.input });
}

/** Take the dry run away (the row moved, the bar closed, the action is about to run, the lab went off). */
export function endPanePreview(): void {
  const was = out;
  out = null;
  if (panePreviewShown.peek()) panePreviewShown.value = null;
  if (!was) return;
  const ctx = frameById(was.itemId);
  if (ctx) post(ctx, { type: "bar.preview.end", seq: was.seq });
}

/** An answer: taken only from the frame asked, for the ask out now. */
export function takePanePreviewShown(itemId: string, msg: { seq: number; shown: boolean; label?: string }): void {
  if (!out || out.itemId !== itemId || out.seq !== msg.seq) return;
  panePreviewShown.value = msg.shown ? { itemId, actionId: out.actionId, seq: msg.seq, label: msg.label ?? null } : null;
}

handleCentrally("bar.preview.shown", (ctx, msg) => takePanePreviewShown(ctx.itemId, msg));
