// "The bar knows the pane", filled in from the pane (Labs: `labs.bar`; design hub command.html#bar: the bar "opens anchored
// to that pane and its first suggestions are verbs for that app"; CONTRACT § 5, "Filled in from the pane"). A verb for the
// pane should act on what the pane shows, yet the bar's form asked for an id the person cannot see: "Type into a terminal
// session" wanted a session id, "Update a note" a note id. Now, with the bar over a pane, selecting one of that pane's own
// app's actions asks the app's frame which of the form's empty fields it can fill from what it shows (this pane's session,
// the open note). The values go into the form, where the person sees them with a line naming where they came from and can
// change them; nothing runs for it.
//
// Asked only when all of these hold: the bar is anchored to a pane and its detail (where the form is) is on screen, the row
// runs one of that pane's own app's actions, that action changes nothing outside the app (`sideEffect` "none" or "local":
// one that sends data out or deletes keeps its form as it was), no field in its schema reads as a secret, and the field is
// plain text or a number with nothing in it yet. Only the asked fields are taken from the answer, never a card number, and
// only into a field the person has not typed in. Return from the list over a row with a value from the pane moves into the
// form rather than running, so a value the person has not looked at never runs on its own.
import { signal } from "@preact/signals";
import type { ActionInfo } from "@mini/types";
import { BAR_FILL_LIMITS, type BarFillValue } from "@mini/types/barFill";
import type { PaletteItem } from "../../state/rank";
import { isSensitiveField, looksLikeCardNumber } from "../../state/recdo";
import type { Field, FormValues } from "../../state/schema";
import { frameById, handleCentrally, post } from "../bridge";

/** The window width at and under which the bar hides its detail, and with it the form (palette/bar.css). No fill there. */
export const BAR_DETAIL_MIN_W = 760;

/** What the bar asks a pane to fill: the action, its app, and the empty plain fields it may fill. */
export interface PaneFillAsk { actionId: string; appId: string; fields: string[] }
/** What the pane filled for the ask out now: form values by field, and in words what each one is. */
export interface PaneFill { itemId: string; actionId: string; seq: number; values: Record<string, string>; labels: Record<string, string> }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const FILLABLE = new Set<Field["type"]>(["string", "number", "integer"]);
const hasCard = (s: string): boolean => (s.match(/\d[\d -]{11,22}\d/g) ?? []).some(looksLikeCardNumber);

/**
 * The fill to ask the pane for, or null when this row gets none: not an action row, another app's action, one that reaches
 * outside the app, one with a secret-like field, or no empty plain field. `values` is the form as the row starts (its
 * defaults), so a field with a default is never asked about.
 */
export function paneFillAsk(item: PaletteItem | undefined, fields: readonly Field[], values: Readonly<FormValues>, paneApp: string | null): PaneFillAsk | null {
  if (!paneApp || item?.kind !== "action") return null;
  const a = item.data as ActionInfo | undefined;
  if (!a || a.appId !== paneApp || (a.sideEffect !== "none" && a.sideEffect !== "local")) return null;
  const props = isObj(a.input) && isObj((a.input as { properties?: unknown }).properties) ? (a.input as { properties: Record<string, unknown> }).properties : {};
  for (const [k, p] of Object.entries(props)) if (isSensitiveField(k, p, undefined)) return null;
  const keys = fields.filter((f) => FILLABLE.has(f.type) && (values[f.key] ?? "") === "").map((f) => f.key).slice(0, BAR_FILL_LIMITS.fields);
  return keys.length ? { actionId: a.id, appId: a.appId, fields: keys } : null;
}

/**
 * The app's answer as form values: only the fields asked, a number only for a number field (a whole one for an integer
 * field, inside its bounds), never a card number. A label goes with a value only.
 */
export function fillValues(fields: readonly Field[], asked: readonly string[], values: Readonly<Record<string, BarFillValue>>, labels: Readonly<Record<string, string>> = {}): { values: Record<string, string>; labels: Record<string, string> } {
  const out: Record<string, string> = {};
  const said: Record<string, string> = {};
  for (const k of asked) {
    const f = fields.find((x) => x.key === k);
    const v = Object.hasOwn(values, k) ? values[k] : undefined;
    if (!f || v === undefined) continue;
    let s: string;
    if (f.type === "string") s = String(v);
    else {
      const n = typeof v === "number" ? v : Number(v);
      if (!Number.isFinite(n) || (f.type === "integer" && !Number.isInteger(n))) continue;
      if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) continue;
      s = String(n);
    }
    if (!s.trim() || hasCard(s)) continue;
    out[k] = s;
    const l = Object.hasOwn(labels, k) ? labels[k] : undefined;
    if (l) said[k] = l;
  }
  return { values: out, labels: said };
}

/** The form with the pane's values put in the fields still empty. The same object when nothing changes. */
export function applyPaneFill(values: FormValues, fill: Pick<PaneFill, "values">): FormValues {
  let next: FormValues | null = null;
  for (const [k, v] of Object.entries(fill.values)) {
    if ((values[k] ?? "") !== "") continue;
    next ??= { ...values };
    next[k] = v;
  }
  return next ?? values;
}

/** The fields that still hold what the pane put in them (the person has not changed them), in the form's order. */
export function filledFromPane(fields: readonly Field[], values: Readonly<FormValues>, fill: Pick<PaneFill, "values"> | null): string[] {
  if (!fill) return [];
  return fields.filter((f) => Object.hasOwn(fill.values, f.key) && values[f.key] === fill.values[f.key]).map((f) => f.key);
}

/** The line under the form: "Filled in from the Terminal pane: Session id is “zsh”. Change it if you mean another." */
export function paneFillLine(appName: string, fields: readonly Field[], keys: readonly string[], fill: Pick<PaneFill, "values" | "labels"> | null): string | null {
  if (!fill || !keys.length) return null;
  const parts = keys.map((k) => {
    const f = fields.find((x) => x.key === k);
    const what = fill.labels[k] ?? `“${fill.values[k]}”`;
    return `${f?.label ?? k} is ${what}`;
  });
  const it = keys.length === 1 ? "it" : "them";
  return `Filled in from the ${appName || "focused"} pane: ${parts.join("; ")}. Change ${it} if you mean another.`;
}

// ---------------------------------------------------------------- the ask out now (this window only)

/** What the pane filled for the ask out now, or null. */
export const paneFillShown = signal<PaneFill | null>(null);

let seq = 0;
/** The ask out now: the pane it went to, its seq and what was asked. */
let out: { itemId: string; seq: number; key: string; ask: PaneFillAsk; fields: readonly Field[] } | null = null;

/** Ask the frame of layout item `itemId` to fill `ask`. The same ask again does nothing; another one replaces it. */
export function askPaneFill(itemId: string, ask: PaneFillAsk, fields: readonly Field[]): void {
  const key = `${itemId}\u0000${ask.actionId}\u0000${ask.fields.join(",")}`;
  if (out?.key === key) return;
  endPaneFill();
  const ctx = frameById(itemId);
  if (!ctx?.ready || ctx.appId !== ask.appId) return;
  out = { itemId, seq: ++seq, key, ask, fields };
  post(ctx, { type: "bar.fill", seq: out.seq, action: ask.actionId, fields: ask.fields });
}

/** Forget the ask and its answer (the row moved, the bar closed, the lab went off). Nothing is sent: the app keeps nothing. */
export function endPaneFill(): void {
  out = null;
  if (paneFillShown.peek()) paneFillShown.value = null;
}

/** An answer: taken only from the frame asked, for the ask out now, and only for the fields asked. */
export function takePaneFillShown(itemId: string, msg: { seq: number; values: Record<string, BarFillValue>; labels?: Record<string, string> }): void {
  if (!out || out.itemId !== itemId || out.seq !== msg.seq) return;
  const got = fillValues(out.fields, out.ask.fields, msg.values, msg.labels);
  paneFillShown.value = Object.keys(got.values).length ? { itemId, actionId: out.ask.actionId, seq: msg.seq, ...got } : null;
}

handleCentrally("bar.fill.shown", (ctx, msg) => takePaneFillShown(ctx.itemId, msg));
