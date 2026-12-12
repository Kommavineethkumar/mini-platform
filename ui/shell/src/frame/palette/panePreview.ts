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
  if (!r) return null;
  const a: ActionInfo = r.action;
  if (a.appId !== paneApp || !actionPreviewOf(a)) return null;
  if (a.sideEffect !== "none" && a.sideEffect !== "local") return null;
  const props = isObj(a.input) && isObj((a.input as { properties?: unknown }).properties) ? (a.input as { properties: Record<string, unknown> }).properties : {};
  // A secret anywhere in the schema keeps the whole action out: a dry run is never worth carrying one.
  for (const [k, p] of Object.entries(props)) if (isSensitiveField(k, p, undefined)) return null;
  const input: Record<string, BarPreviewValue> = {};
  for (const [k, raw] of Object.entries(r.values)) {
    if (!(k in props) || raw === undefined || raw === null || raw === "") continue;
    if (isSensitiveField(k, props[k], raw)) return null;
    const v = barPreviewValue(raw);
    if (v === undefined) return null;
    if (typeof v === "string" && hasCard(v)) return null;
    input[k] = v;
  }
  if (Object.keys(input).length > BAR_PREVIEW_LIMITS.keys) return null;
  return { actionId: a.id, appId: a.appId, input };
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
