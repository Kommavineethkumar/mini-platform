// Intents (CONTRACT § 3.8), the shell's side: pure helpers for the chooser (frame/IntentChooser.tsx).
// Which handlers fit the data, the remembered "Always use this" choice (core setting `intents.defaults`,
// `{ [intent]: handlerId }`), plain-words labels and the one-line summary of what is being sent.
import type { IntentHandler } from "@mini/types";

export const DEFAULTS_KEY = "intents.defaults";

const scheme = (url: unknown) => (typeof url === "string" ? /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase() : undefined);

/** Handlers that take this data: a handler with `schemes` only takes data whose `url` has one of them. */
export function fitting(handlers: readonly IntentHandler[], data: Record<string, unknown>): IntentHandler[] {
  return handlers.filter((h) => !h.schemes?.length || (scheme(data.url) !== undefined && h.schemes.includes(scheme(data.url)!)));
}

/** The remembered handler for `intent`, if it is still among `handlers`. */
export function rememberedFor(defaults: unknown, intent: string, handlers: readonly IntentHandler[]): IntentHandler | undefined {
  if (!defaults || typeof defaults !== "object" || Array.isArray(defaults)) return undefined;
  const id = (defaults as Record<string, unknown>)[intent];
  return typeof id === "string" ? handlers.find((h) => h.id === id) : undefined;
}

/** `defaults` with `intent` set to `handlerId` (or removed with null). */
export function withDefault(defaults: unknown, intent: string, handlerId: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (defaults && typeof defaults === "object" && !Array.isArray(defaults)) for (const [k, v] of Object.entries(defaults)) if (typeof v === "string") out[k] = v;
  if (handlerId) out[intent] = handlerId; else delete out[intent];
  return out;
}

const LABELS: Record<string, { verb: string; noun: string }> = {
  "share.text": { verb: "Share text", noun: "text" },
  "share.url": { verb: "Share link", noun: "links" },
  "share.file": { verb: "Share file", noun: "files" },
  "open.url": { verb: "Open with", noun: "opening links" },
  "create.note": { verb: "New note", noun: "new notes" },
  "create.task": { verb: "New task", noun: "new tasks" },
  "ask.agent": { verb: "Ask", noun: "questions" },
};
export const intentVerb = (intent: string) => LABELS[intent]?.verb ?? "Send to";
export const intentNoun = (intent: string) => LABELS[intent]?.noun ?? intent;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const str = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

/** One line saying what is being sent. */
export function summarize(intent: string, data: Record<string, unknown>): string {
  const title = str(data.title), url = str(data.url);
  switch (intent) {
    case "share.url": case "open.url": {
      if (url.startsWith("file:")) return clip(decodeURIComponent(url.replace(/^file:\/\//, "")), 90);
      let host = url;
      try { host = new URL(url).host || url; } catch { /* keep */ }
      return clip(title && title !== host ? `${title} · ${host}` : host || url, 90);
    }
    case "share.file": return clip(str(data.name) || str(data.path), 90);
    case "create.task": return clip(title, 90);
    case "ask.agent": return clip(str(data.prompt), 90);
    default: return clip(title || str(data.text), 90);
  }
}

/** The digit of a ⌘-number shortcut (⌘1 … ⌘9), or null. */
export function pickIndex(e: { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean }): number | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || !/^[1-9]$/.test(e.key)) return null;
  return Number(e.key) - 1;
}
