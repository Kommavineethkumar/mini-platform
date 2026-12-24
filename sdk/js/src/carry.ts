// "Take this with me" (docs/CONTRACT.md § 5, "Taking along what a view shows"): on the person's press the shell asks the view in front
// for what it shows, to put it on their paired phone: shell → app `command view.carry`. The answer has the shape a "Send to…" of the
// same thing has, `share.url` for a page and `share.text` for words, so an app answers with what it already sends. Only the shell
// sends it and only on that press; no manifest declares it, so the host never routes it. An app that does not answer has nothing to
// take along, and the shell says so.
//
//   useEffect(() => answerCarry(mini, () => (note ? { intent: "share.text", data: { title, text, back } } : null)), []);
import type { IntentBack } from "@mini/types";
import { parseIntentBack } from "./intents";

export const VIEW_CARRY = "view.carry";
export interface CarryData { title?: string; text?: string; url?: string; back?: IntentBack }
/** What the view shows; `{ no }`: why it cannot be taken, one plain line; null: nothing is open here. */
export type Carry = { intent: "share.url" | "share.text"; data: CarryData } | { no: string };
const TEXT_MAX = 200_000, TITLE_MAX = 300, URL_MAX = 8192, NO_MAX = 200;
const line = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, max) : "");

/** An answer read back as a plain copy: only these fields, cut to size. Null for anything else. */
export function parseCarry(raw: unknown): Carry | null {
  const v = raw as { intent?: unknown; data?: unknown; no?: unknown } | null | undefined;
  if (typeof v !== "object" || !v) return null;
  const no = line(v.no, NO_MAX);
  if (no) return { no };
  const d = v.data as CarryData | null | undefined;
  if ((v.intent !== "share.url" && v.intent !== "share.text") || typeof d !== "object" || !d) return null;
  const title = line(d.title, TITLE_MAX), back = parseIntentBack(d.back), rest = { ...(title ? { title } : {}), ...(back ? { back } : {}) };
  if (v.intent === "share.url") return typeof d.url === "string" && d.url && d.url.length <= URL_MAX ? { intent: v.intent, data: { url: d.url, ...rest } } : null;
  return typeof d.text === "string" && d.text.trim() ? { intent: v.intent, data: { text: d.text.slice(0, TEXT_MAX), ...rest } } : null;
}

/** Answer it with what this view shows now. Returns a function that stops it. An older host without commands does nothing. */
export function answerCarry(mini: { handle?: (name: string, fn: (input: unknown) => unknown) => () => void }, show: () => Carry | null | Promise<Carry | null>): () => void {
  try { return mini.handle?.(VIEW_CARRY, async () => parseCarry(await show())) ?? (() => {}); } catch { return () => {}; }
}
