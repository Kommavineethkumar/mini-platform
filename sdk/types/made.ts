// "What came of it" (CONTRACT § 3.8): a view that was given something tells Mini what the person made of it. Shared by `@mini/sdk`,
// which sends it, and the shell, which checks every message with this. It stays in Mini: the app the thing came from is not told.

/** What was made, in Mini's own words. */
export const MADE_KINDS = ["task", "event", "note", "file", "tile", "focus block"] as const;
export type MadeKind = (typeof MADE_KINDS)[number];
export interface Made {
  kind: MadeKind;
  /** How many, when it is more than one. */
  count?: number;
  /** What it is called now, one line. Shown to the person in a notice, never kept. */
  title?: string;
  /** When an event is: unix ms, or a local `2026-12-28` or `2026-12-28T10:00`, as in `create.event`. */
  at?: number | string;
  /** The view params that show it in the app that made it. Without them that app is opened. */
  open?: { view: string; params: Record<string, unknown> };
  /** The view says so itself, with a way to open it: Mini remembers it and shows no notice of its own. */
  shown?: boolean;
}
/** App → shell `intent.made {sent, …Made}`: `sent` names the hand-off, as the shell gave it beside the params. */
export interface MadeMessage { sent: string; made: Made }

const SENT = /^[a-z0-9-]{8,64}$/i, DAY = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?$/;
const OPEN_MAX = 4096, TITLE_MAX = 120, COUNT_MAX = 999;
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const isSentId = (v: unknown): v is string => typeof v === "string" && SENT.test(v);

function openOf(v: unknown): Made["open"] {
  if (!isRecord(v) || typeof v.view !== "string" || !v.view.trim() || v.view.length > 64 || !isRecord(v.params)) return undefined;
  try { const text = JSON.stringify(v.params); return text.length <= OPEN_MAX ? { view: v.view, params: JSON.parse(text) as Record<string, unknown> } : undefined; } catch { return undefined; }
}

/** Only the fields named here, each checked; null when it does not say what was made or of what. */
export function parseMade(raw: unknown): MadeMessage | null {
  if (!isRecord(raw) || !isSentId(raw.sent) || !(MADE_KINDS as readonly unknown[]).includes(raw.kind)) return null;
  const count = typeof raw.count === "number" && Number.isInteger(raw.count) && raw.count > 1 ? Math.min(raw.count, COUNT_MAX) : undefined;
  const title = typeof raw.title === "string" ? raw.title.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX) : "";
  const at = (typeof raw.at === "number" && Number.isSafeInteger(raw.at) && raw.at > 0) || (typeof raw.at === "string" && DAY.test(raw.at)) ? raw.at : undefined;
  const open = openOf(raw.open);
  return { sent: raw.sent, made: { kind: raw.kind as MadeKind, ...(count ? { count } : {}), ...(title ? { title } : {}), ...(at !== undefined ? { at } : {}), ...(open ? { open } : {}), ...(raw.shown === true ? { shown: true } : {}) } };
}
