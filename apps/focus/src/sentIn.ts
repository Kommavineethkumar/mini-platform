// "Focus on this": what another app sent (the intents `share.text` and `share.url`), the block it is for, and the way back to it
// ("From Notes: Launch plan"). Pure, and bundled into the worker too. Everything that arrives or was stored is untrusted: only the
// fields named here are read, each cut to a length. Nothing starts by reading it: the person presses Start.
// Schedule reads what it is sent by the same rules (apps/schedule/src/origin.ts).

/** The view params that open the thing again in the app that sent it (docs/CONTRACT.md § 3.8, `back`): ids only, never content. */
export interface Back { view: string; params: Record<string, unknown> }

export interface Origin {
  /** The app that sent it, as Mini named it: never something in the data. */
  app: string;
  title: string;
  back?: Back;
  /** The page it was about, http(s) only. */
  url?: string;
}

export const ORIGIN_LIMITS = { title: 120, back: 4096, url: 2048, name: 40 } as const;

export const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** Text as it may be shown: a string cut to `max`, without control characters (line breaks and tabs stay) or marks that turn its direction. */
export function plainText(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  return cutTo(v.slice(0, max + 1000).replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n\t]|[\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu, " ").replace(/[\uE000-\uF8FF]/g, " "), max);
}
export const oneLine = (v: unknown, max: number): string => cutTo(plainText(v, max * 4).replace(/\s+/g, " ").trim(), max);

/** At most `max` characters, never half of one; what is cut ends with "…". */
export function cutTo(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…`;
}

/** An address as the browser would open it: http(s), no user name or password, and not too long. Null for anything else. */
export function webAddress(v: unknown): string | null {
  if (typeof v !== "string" || v.length > ORIGIN_LIMITS.url) return null;
  // The worker's runtime has no URL: there an address is only kept when it has the shape of one, and the screen reads it again.
  if (typeof URL === "undefined") return /^https?:\/\/[^\s/?#@\\]+(?:[/?#]\S*)?$/i.test(v) ? v : null;
  try {
    const u = new URL(v.trim());
    if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password) return null;
    return u.href.length <= ORIGIN_LIMITS.url ? u.href : null;
  } catch { return null; }
}

export const appId = (v: unknown): string | null => (typeof v === "string" && /^[a-z0-9][a-z0-9._-]{0,99}$/i.test(v) ? v : null);

/** `back` as it may be kept: a plain view name and plain JSON params of at most 4 KB. Null for anything else. */
export function readBack(v: unknown): Back | null {
  if (!isRecord(v) || typeof v.view !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(v.view)) return null;
  if (v.params !== undefined && !isRecord(v.params)) return null;
  try {
    const text = JSON.stringify(v.params ?? {});
    return new TextEncoder().encode(text).length <= ORIGIN_LIMITS.back ? { view: v.view, params: JSON.parse(text) as Record<string, unknown> } : null;
  } catch { return null; }
}

/** What a block says about where it came from, or null when it says nothing that can be used. */
export function readOrigin(v: unknown): Origin | null {
  if (!isRecord(v)) return null;
  const app = appId(v.app), title = oneLine(v.title, ORIGIN_LIMITS.title);
  if (!app || !title) return null;
  const back = readBack(v.back), url = webAddress(v.url);
  return { app, title, ...(back ? { back } : {}), ...(url ? { url } : {}) };
}

export interface AppHere { id: string; name: string; enabled: boolean }

/** The apps in the host's list, by what this needs of them. Null when the list could not be read. */
export function appsHere(v: unknown): AppHere[] | null {
  if (!Array.isArray(v)) return null;
  return v.flatMap((a) => (isRecord(a) && typeof a.id === "string" ? [{ id: a.id, name: oneLine(a.name, ORIGIN_LIMITS.name), enabled: a.enabled !== false }] : []));
}

/** What an app is called: its own name, else the last part of its id with a capital ("dev.mini.notes" is "Notes"). */
export function appName(id: string, apps: AppHere[] | null): string {
  const named = apps?.find((a) => a.id === id)?.name;
  if (named) return named;
  const last = id.split(".").pop() || id;
  return last.charAt(0).toUpperCase() + last.slice(1);
}

/** What pressing the line would open: the thing in its own app when that app is here, else the page it was about, else nothing. */
export function opensWith(o: Origin, apps: AppHere[] | null): "back" | "url" | null {
  const here = apps === null || apps.some((a) => a.id === o.app && a.enabled);
  return o.back && here ? "back" : o.url ? "url" : null;
}

/** The longest a block's title is made from what was sent. */
export const TITLE_MAX = 120;
export const SENT_INTENTS = ["share.text", "share.url"] as const;
export interface Sent { title: string; origin: Origin | null }

const hostOf = (url: string | null): string => { try { return url ? new URL(url).hostname.replace(/^www\./, "") : ""; } catch { return ""; } };
/** The first line that says something, without the marks Markdown puts before it or round a part of it. */
function firstLine(text: string): string {
  for (const line of text.split("\n")) {
    const words = line.slice(0, 600).replace(/^\s*(?:(?:#{1,6}|>|[-*+•]|\d{1,3}[.)])\s+)+(?:\[[ xX]\]\s+)?/, "").replace(/(\*\*|__|`)(\S(?:.*?\S)?)\1/g, "$2").replace(/\s+/g, " ").trim();
    if (/[\p{L}\p{N}]/u.test(words)) return words;
  }
  return "";
}

/** What was sent to Focus in view params, or null when the view was opened for something else. Never throws. */
export function readSent(params: unknown): Sent | null {
  if (!isRecord(params) || !(SENT_INTENTS as readonly unknown[]).includes(params.intent)) return null;
  const data = isRecord(params.data) ? params.data : {};
  const url = webAddress(data.url);
  const title = cutTo(oneLine(data.title, TITLE_MAX) || firstLine(plainText(params.intent === "share.text" ? data.text : "", 4000)) || hostOf(url), TITLE_MAX);
  if (!title) return null;
  const app = appId(params.from), back = readBack(data.back);
  return { title, origin: app ? { app, title, ...(back ? { back } : {}), ...(url ? { url } : {}) } : null };
}

/**
 * Where a block begun by an action came from. Focus's own screen says it whole (`from`); another app that starts a block may only
 * give the way back to its own thing (`back`), and the app is the one the host says is calling, never one in the input.
 */
export function blockOrigin(input: { from?: unknown; back?: unknown; title?: unknown }, actor: { kind: string; appId?: string } | undefined, self: string): Origin | null {
  if (actor?.kind === "user" || (actor?.kind === "app" && actor.appId === self)) return readOrigin(input.from);
  if (actor?.kind !== "app" || !actor.appId) return null;
  const back = readBack(input.back);
  return back ? readOrigin({ app: actor.appId, title: input.title, back }) : null;
}

/** Where the last blocks came from, by the moment each started, which no other block has. Before there was a list it held one. */
export const FROM_MAX = 60;
export type Kept = [startedAt: string, origin: Origin][];
export function readFrom(v: unknown): Kept {
  return (Array.isArray(v) ? v : [v]).flatMap((x): Kept => {
    const origin = isRecord(x) && typeof x.startedAt === "string" ? readOrigin(x.origin) : null;
    return origin ? [[(x as { startedAt: string }).startedAt, origin]] : [];
  }).slice(-FROM_MAX);
}
export const packFrom = (list: Kept): { startedAt: string; origin: Origin }[] => list.slice(-FROM_MAX).map(([startedAt, origin]) => ({ startedAt, origin }));

/** One hand-off to one pane, by the pane and a short sum of the params: they come back when a frame reloads (`focus.sent.v1`). */
export const DONE_KEY = "focus.sent.v1", DONE_MAX = 40;
export function handoffKey(instance: unknown, params: unknown): string {
  let h = 5381;
  for (const c of JSON.stringify(params) ?? "") h = (Math.imul(h, 33) ^ (c.codePointAt(0) ?? 0)) >>> 0;
  return `${typeof instance === "string" ? instance.slice(0, 80) : ""}/${h.toString(36)}`;
}
export const readDone = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length < 120).slice(-DONE_MAX) : []);
export const withDone = (list: string[], key: string): string[] => [...list.filter((k) => k !== key), key].slice(-DONE_MAX);
