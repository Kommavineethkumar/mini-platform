// Intents (CONTRACT § 3.8), the shell's side: pure helpers for the chooser (frame/IntentChooser.tsx).
// Which handlers fit the data, the remembered "Always use this" choice (core setting `intents.defaults`,
// `{ [intent]: handlerId }`), plain-words labels and the one-line summary of what is being sent.
import type { IntentHandler } from "@mini/types";
import { clockTime } from "./offlineModel";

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
  "create.event": { verb: "New event", noun: "new events" },
  "focus.start": { verb: "Start a focus block", noun: "focus blocks" },
  "ask.agent": { verb: "Ask", noun: "questions" },
};
export const intentVerb = (intent: string) => LABELS[intent]?.verb ?? "Send to";
export const intentNoun = (intent: string) => LABELS[intent]?.noun ?? intent;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** A file link's path as words; one with a stray % stays as it was written. */
const filePath = (url: string) => { const p = url.replace(/^file:\/\//, ""); try { return decodeURIComponent(p); } catch { return p; } };
const str = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

/** One line saying what is being sent. */
export function summarize(intent: string, data: Record<string, unknown>): string {
  const title = str(data.title), url = str(data.url);
  switch (intent) {
    case "share.url": case "open.url": {
      if (url.startsWith("file:")) return clip(filePath(url), 90);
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

/** What the chooser shows of a send: its title, then where it is or when (`about`), then the first of its words (`text`). */
export interface SendPreview { title: string; about?: string; text?: string }

/** A moment as an event shows it. A date with no time ("2026-12-28") is a whole day here, not midnight somewhere else. */
function moment(v: unknown): { at: Date; allDay: boolean } | null {
  const day = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim()) : null;
  const at = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])) : typeof v === "number" || (typeof v === "string" && v.trim()) ? new Date(v as string | number) : null;
  return at && !Number.isNaN(at.getTime()) ? { at, allDay: !!day } : null;
}
const dayWords = (d: Date) => d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
/** "Mon 28 Dec, 10:00 to 11:00", or "" when there is no start to say. */
export function eventWhen(start: unknown, end: unknown): string {
  const a = moment(start), b = moment(end);
  if (!a) return "";
  const sameDay = b && dayWords(a.at) === dayWords(b.at) && a.at.getFullYear() === b.at.getFullYear();
  const first = `${dayWords(a.at)}${a.allDay ? "" : `, ${clockTime(a.at.getTime())}`}`;
  if (!b || b.at <= a.at) return first;
  if (sameDay) return b.allDay ? first : `${first} to ${clockTime(b.at.getTime())}`;
  return `${first} to ${dayWords(b.at)}${b.allDay ? "" : `, ${clockTime(b.at.getTime())}`}`;
}

/** Words with their first line as the title, unless they came with one (which is not then said twice). */
function titled(title: string, words: unknown): SendPreview {
  const lines = (typeof words === "string" ? words.slice(0, 4000) : "").split(/\r?\n/).map((l) => str(l)).filter(Boolean);
  const head = title || (lines[0] ?? "");
  const rest = lines[0] === head ? lines.slice(1) : lines;
  return { title: clip(head, 200), text: clip(rest.join(" "), 280) };
}
/** "example.com/a/page": where a web link goes, without the parts nobody reads. */
function site(url: string): { host: string; path: string } {
  try { const u = new URL(url); return u.host ? { host: u.host, path: `${u.host}${u.pathname === "/" ? "" : u.pathname}` } : { host: url, path: url }; } catch { return { host: url, path: url }; }
}

/** What is about to be sent, so the person can check it before they pick who gets it. It is another app's data: read, cut, never trusted. */
export function sendPreview(intent: string, data: Record<string, unknown>): SendPreview {
  const title = str(data.title), url = str(data.url);
  const made = ((): SendPreview => {
    switch (intent) {
      case "open.url": case "share.url": {
        if (url.startsWith("file:")) { const p = filePath(url), cut = p.lastIndexOf("/"); return { title: p.slice(cut + 1) || p, about: p.slice(0, cut) }; }
        const at = site(url);
        // A link being opened is named by its site alone: the chooser shows its whole address below (`linkAddress`).
        if (intent === "open.url") return { title: at.host };
        return { title: title || at.host, about: clip(at.path, 200), text: clip(str(data.excerpt), 280) };
      }
      case "share.file": case "open.file": {
        const path = str(data.path), cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
        return { title: str(data.name) || path.slice(cut + 1) || path, about: path.slice(0, Math.max(cut, 0)) };
      }
      case "create.task": { const due = moment(data.due); return { title, about: due ? `Due ${dayWords(due.at)}` : "", text: clip(str(data.notes), 280) }; }
      case "create.event": return { title, about: eventWhen(data.start, data.end), text: clip(str(data.notes), 280) };
      case "focus.start": return { title, about: typeof data.minutes === "number" && data.minutes > 0 ? `${Math.round(data.minutes)} minutes` : "" };
      case "ask.agent": {
        const n = Array.isArray(data.attachments) ? data.attachments.length : 0;
        return { ...titled("", data.prompt), about: n ? `With ${n} ${n === 1 ? "attachment" : "attachments"}` : "" };
      }
      default: return titled(title, data.text);
    }
  })();
  return { title: clip(made.title, 200), ...(made.about && made.about !== made.title ? { about: made.about } : {}), ...(made.text ? { text: made.text } : {}) };
}

// ---------------------------------------------------------------- the app you sent to last
// On this device, per intent (per kind of link for `open.url`, as `defaultKey`): the chooser puts it first. It never sends by
// itself; that is "Always use this", which the person asks for.
export const LAST_KEY = "mini.intents.last.v1";

/** `handlers` with the one used last first, and whether there was one. A handler that moved still counts for its app's only one. */
export function lastFirst(handlers: readonly IntentHandler[], last: string | undefined): { list: IntentHandler[]; last: string | null } {
  const ofApp = last ? handlers.filter((h) => h.appId === handlerApp(last)) : [];
  const hit = handlers.find((h) => h.id === last) ?? (ofApp.length === 1 ? ofApp[0] : undefined);
  return hit ? { list: [hit, ...handlers.filter((h) => h !== hit)], last: hit.id } : { list: [...handlers], last: null };
}

// ---------------------------------------------------------------- handlers that cannot take it yet
/** What the shell knows about this computer that a handler can depend on. */
export interface ReadyFacts { /** A phone or another device is paired with Mini (Settings › Use Mini from another device). */ devicePaired: boolean }
/** Handlers that would only say "not yet": offered once what they need is there. One line each. */
const NEEDS: readonly { appId: string; intents: readonly string[]; fact: keyof ReadyFacts }[] = [
  { appId: "dev.mini.remote", intents: ["share.url", "share.text"], fact: "devicePaired" },
];
const needOf = (h: IntentHandler) => NEEDS.find((n) => n.appId === h.appId && n.intents.includes(h.intent))?.fact;
/** Whether any of `handlers` depends on a fact, so the shell only asks when it matters. */
export const needsFacts = (handlers: readonly IntentHandler[]) => handlers.some((h) => needOf(h) !== undefined);
/** `handlers` without those that cannot do anything with it now. */
export const usable = (handlers: readonly IntentHandler[], facts: ReadyFacts) => handlers.filter((h) => { const f = needOf(h); return f === undefined || facts[f]; });
/** A paired device: one with a session that has not run out, or one allowed to come back without a new code. */
export const pairedNow = (lists: readonly (readonly { expiresAt: number }[])[], now: number) => lists.some((l) => l.some((d) => d.expiresAt > now));

// ---------------------------------------------------------------- typing a name
/**
 * The row typing `typed` jumps to: the first app, from `from` on and round, whose name starts with it, else one with a word of
 * its name or its title that does. The same letter again and again steps through the apps that start with it. -1 when none does.
 */
export function typeAhead(handlers: readonly Pick<IntentHandler, "appName" | "title">[], typed: string, from: number): number {
  const want = typed.toLowerCase().trimStart();
  if (!want) return -1;
  const same = want.length > 1 && [...want].every((c) => c === want[0]);
  const q = same ? want.slice(0, [...want][0]?.length ?? 1) : want;
  const start = q.length === 1 ? from + 1 : from;
  const words = (s: string) => s.toLowerCase().split(/\s+/);
  const tests = [
    (h: Pick<IntentHandler, "appName" | "title">) => h.appName.toLowerCase().startsWith(q),
    (h: Pick<IntentHandler, "appName" | "title">) => [h.appName, h.title].some((s) => words(s).some((_, i, all) => all.slice(i).join(" ").startsWith(q))),
  ];
  for (const hit of tests) for (let i = 0; i < handlers.length; i++) {
    const j = (Math.max(start, 0) + i) % handlers.length;
    const at = handlers[j];
    if (at && hit(at)) return j;
  }
  return -1;
}

/** The whole address of a web link being opened, as the browser reads it: `summarize` names only the site. Null for anything else. */
export function linkAddress(intent: string, data: Record<string, unknown>): string | null {
  if (intent !== "open.url" || linkKind(data.url) !== "web") return null;
  try { return new URL(data.url as string).href; } catch { return null; }
}

/** The digit of a ⌘-number shortcut (⌘1 … ⌘9), or null. */
export function pickIndex(e: { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean }): number | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || !/^[1-9]$/.test(e.key)) return null;
  return Number(e.key) - 1;
}
