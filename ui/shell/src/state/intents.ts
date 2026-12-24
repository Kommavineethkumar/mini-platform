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

/**
 * The remembered handler for `intent`, if it is still among `handlers`. When the app the person chose moved its handler (Notes'
 * "Save to Notes" went from a silent action to its capture sheet, so the id changed), the choice still counts for that app's
 * one handler left, but only when that one opens a view: a choice is never carried onto something that acts without showing
 * the person anything. Two handlers of that app, or none that opens a view, and Mini asks again.
 */
export function rememberedFor(defaults: unknown, intent: string, handlers: readonly IntentHandler[]): IntentHandler | undefined {
  if (!defaults || typeof defaults !== "object" || Array.isArray(defaults)) return undefined;
  const id = (defaults as Record<string, unknown>)[intent];
  if (typeof id !== "string") return undefined;
  const same = handlers.find((h) => h.id === id);
  if (same) return same;
  const app = handlerApp(id);
  const ofApp = handlers.filter((h) => h.appId === app);
  return ofApp.length === 1 && ofApp[0]?.kind === "view" ? ofApp[0] : undefined;
}

/** `defaults` with `intent` set to `handlerId` (or removed with null). */
export function withDefault(defaults: unknown, intent: string, handlerId: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (defaults && typeof defaults === "object" && !Array.isArray(defaults)) for (const [k, v] of Object.entries(defaults)) if (typeof v === "string") out[k] = v;
  if (handlerId) out[intent] = handlerId; else delete out[intent];
  return out;
}

// ---------------------------------------------------------------- links from other apps (flow BRW-24)
// `open.url` is remembered per kind of link, not per intent: a web link and a file link usually want different apps. The key in
// `intents.defaults` is `open.url:<kind>`; a plain `open.url` choice from before still counts for every kind until it is changed.

export type LinkKind = "web" | "mail" | "file";
export const LINK_KINDS: readonly LinkKind[] = ["web", "mail", "file"];
const KIND_NOUN: Record<LinkKind, string> = { web: "web links", mail: "mail links", file: "file links" };
export const linkKindNoun = (k: LinkKind) => KIND_NOUN[k];

/** The kind of a link by its scheme, or null for one Mini has no kind for. */
export function linkKind(url: unknown): LinkKind | null {
  const s = scheme(url);
  return s === "http" || s === "https" ? "web" : s === "mailto" ? "mail" : s === "file" ? "file" : null;
}

/** The `intents.defaults` key a choice for this send is remembered under. */
export function defaultKey(intent: string, data: Record<string, unknown>): string {
  const k = intent === "open.url" ? linkKind(data.url) : null;
  return k ? `open.url:${k}` : intent;
}

/** What "Always use this for …" names: the kind of link for `open.url`, the intent's noun otherwise. */
export function choiceNoun(intent: string, data: Record<string, unknown>): string {
  const k = intent === "open.url" ? linkKind(data.url) : null;
  return k ? KIND_NOUN[k] : intentNoun(intent);
}

/** The remembered handler for this send: by its own key, else (links only) a choice made for every link before kinds existed. */
export function rememberedChoice(defaults: unknown, intent: string, data: Record<string, unknown>, handlers: readonly IntentHandler[]): IntentHandler | undefined {
  const key = defaultKey(intent, data);
  return rememberedFor(defaults, key, handlers) ?? (key !== intent ? rememberedFor(defaults, intent, handlers) : undefined);
}

/** A link with exactly one app that can open it opens there at once, as before: the chooser is only for a real choice. */
export const opensDirectly = (intent: string, handlers: readonly IntentHandler[]) => intent === "open.url" && handlers.length === 1;
/** The one handler a sender named (a Lasso shortcut's `handler`) opens a view: it is used at once, with no chooser of one. */
export const pinnedView = (handlers: readonly IntentHandler[]) => handlers.length === 1 && handlers[0]?.kind === "view";

/** The app id of a handler id (`<appId>/<action>` or `<appId>/view:<view>`, the host's `handler_id`). */
export const handlerApp = (handlerId: string) => handlerId.split("/")[0] ?? handlerId;

export interface LinkChoice { key: string; kind: LinkKind | null; noun: string; handlerId: string; appId: string }
/** The remembered link choices, for Settings: one row per kind in a fixed order, then a choice made for every link. */
export function linkChoices(defaults: unknown): LinkChoice[] {
  if (!defaults || typeof defaults !== "object" || Array.isArray(defaults)) return [];
  const d = defaults as Record<string, unknown>;
  const out: LinkChoice[] = [];
  for (const kind of LINK_KINDS) {
    const id = d[`open.url:${kind}`];
    if (typeof id === "string" && id) out.push({ key: `open.url:${kind}`, kind, noun: KIND_NOUN[kind], handlerId: id, appId: handlerApp(id) });
  }
  const any = d["open.url"];
  if (typeof any === "string" && any) out.push({ key: "open.url", kind: null, noun: "every other link", handlerId: any, appId: handlerApp(any) });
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
      // A long title gives way before the site does: where the link goes is what the person checks.
      return title && title !== host && host.length < 60 ? `${clip(title, 87 - host.length)} · ${host}` : clip(title && title !== host ? `${title} · ${host}` : host || url, 90);
    }
    case "share.file": return clip(str(data.name) || str(data.path), 90);
    case "create.task": return clip(title, 90);
    case "ask.agent": return clip(str(data.prompt), 90);
    default: return clip(title || str(data.text), 90);
  }
}

/** The whole address of a web link being opened, as the browser reads it: `summarize` names only the site. Null for anything else. */
export function linkAddress(intent: string, data: Record<string, unknown>): string | null {
  if (intent !== "open.url" || linkKind(data.url) !== "web") return null;
  try { return new URL(data.url as string).href; } catch { return null; }
}

// ---------------------------------------------------------------- what is being sent, and to which app

const MAX_SHOWN_LINES = 3, MAX_SHOWN_CHARS = 240;
/** The marks at the start of a Markdown line, and the stars around words: what is sent keeps them, what is shown reads without them. */
const unmarked = (line: string) => line.replace(/^(?:#{1,6}|>|[-*+](?: \[[ xX]\])?) /, "").replace(/\*\*(.+?)\*\*/g, "$1");
/** The first lines of a text that say something (not `head` again), cut so a long text never fills the chooser. */
function firstLines(text: string, head = ""): string {
  const lines = text.slice(0, 4000).split("\n").map((l) => unmarked(l.replace(/\s+/g, " ").trim())).filter(Boolean);
  if (head && lines.length > 1 && lines[0] === head) lines.shift();
  const shown = lines.slice(0, MAX_SHOWN_LINES).join("\n");
  return shown.length > MAX_SHOWN_CHARS ? `${shown.slice(0, MAX_SHOWN_CHARS - 1).trimEnd()}…` : shown;
}
const long = (text: string) => text.length > MAX_SHOWN_CHARS || text.trim().split("\n").length > MAX_SHOWN_LINES;
const chars = (text: string) => `${text.length.toLocaleString("en-US")} characters`;

/** What the chooser shows of a send: its title, its address or its first lines, and what else goes with it. */
export interface SentPreview { title?: string; address?: string; lines?: string; also?: string }
export function sentPreview(intent: string, data: Record<string, unknown>): SentPreview {
  const raw = (v: unknown) => (typeof v === "string" ? v : "");
  const title = clip(str(data.title), 120);
  const words = (text: string, head: string): SentPreview => {
    const lines = firstLines(text, head);
    return { ...(head && head !== lines ? { title: head } : {}), ...(lines ? { lines } : {}), ...(long(text) ? { also: chars(text) } : {}) };
  };
  switch (intent) {
    case "share.url": case "open.url": {
      const url = str(data.url), excerpt = raw(data.excerpt).trim();
      const web = linkKind(url) === "web";
      let address = url;
      try { if (web) address = new URL(url).href; } catch { /* as it came */ }
      // A file or mail link is named in full beside the sender already (`summarize`).
      return { ...(title && title !== address ? { title } : {}), ...(address && (web || intent === "share.url") ? { address } : {}), ...(excerpt ? { also: `With ${chars(excerpt)} from the page` } : {}) };
    }
    case "share.file": case "open.file": return { title: summarize("share.file", data) };
    case "create.task": return words(raw(data.notes), title);
    case "ask.agent": {
      const names = (Array.isArray(data.attachments) ? data.attachments : []).map((a) => clip(str((a as { title?: unknown } | null)?.title) || "an attachment", 60));
      const also = names.length ? `With ${names[0]}${names.length > 1 ? ` and ${names.length - 1} more` : ""}` : "";
      return { ...words(raw(data.prompt), ""), ...(also ? { also } : {}) };
    }
    default: return words(raw(data.text), title);
  }
}

/** What "Copy instead" copies: the text or the link itself. Null for a send that is neither. */
export function copyable(intent: string, data: Record<string, unknown>): { text: string; what: "text" | "link" } | null {
  if (intent === "share.url" || intent === "open.url") return typeof data.url === "string" && data.url ? { text: data.url, what: "link" } : null;
  if (intent === "share.text" || intent === "create.note") return typeof data.text === "string" && data.text ? { text: data.text, what: "text" } : null;
  return null;
}

/** The apps that match every word typed, in the order they had. */
export function filterHandlers(handlers: readonly IntentHandler[], q: string): IntentHandler[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return handlers.filter((h) => { const hay = `${h.title} ${h.appName}`.toLowerCase(); return words.every((w) => hay.includes(w)); });
}

/** The handler used last for this kind of thing leads; the others keep the host's order. */
export function lastFirst(handlers: readonly IntentHandler[], last: string | undefined): IntentHandler[] {
  const lead = last ? handlers.find((h) => h.id === last) : undefined;
  return lead ? [lead, ...handlers.filter((h) => h !== lead)] : [...handlers];
}

/** The digit of a ⌘-number shortcut (⌘1 … ⌘9), or null. */
export function pickIndex(e: { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean }): number | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || !/^[1-9]$/.test(e.key)) return null;
  return Number(e.key) - 1;
}
