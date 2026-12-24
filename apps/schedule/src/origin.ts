// Where a thing sent to Schedule came from ("From Notes: Launch plan"). Pure. It is kept on the event beside what the event says
// itself, so an event without one, and an older Schedule that has never heard of it, read as they always did. On an event others
// see it is never kept: the way back to a private note must not reach the team, so the person's own device remembers it beside the
// event instead (`ORIGINS_KEY`). What is stored may have been written by another version, so it is read again, strictly, wherever
// it is shown.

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

/** What an event says about where it came from, or null when it says nothing that can be used. */
export function readOrigin(v: unknown): Origin | null {
  if (!isRecord(v)) return null;
  const app = appId(v.app), title = oneLine(v.title, ORIGIN_LIMITS.title);
  if (!app || !title) return null;
  const back = readBack(v.back), url = webAddress(v.url);
  return { app, title, ...(back ? { back } : {}), ...(url ? { url } : {}) };
}

/** Where the events others see came from, by the event's id: on this device only, the last 200. */
export const ORIGINS_KEY = "schedule.origins.v1", ORIGINS_MAX = 200;
export type Origins = [id: string, from: Origin][];
export function readOrigins(v: unknown): Origins {
  if (!Array.isArray(v)) return [];
  return v.flatMap((x): Origins => {
    const from = Array.isArray(x) && typeof x[0] === "string" && x[0] ? readOrigin(x[1]) : null;
    return from ? [[x[0], from]] : [];
  }).slice(-ORIGINS_MAX);
}
export const withOrigin = (list: Origins, id: string, from: Origin | undefined): Origins =>
  [...list.filter(([k]) => k !== id), ...(from ? [[id, from] as [string, Origin]] : [])].slice(-ORIGINS_MAX);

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
