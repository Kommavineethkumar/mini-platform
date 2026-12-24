// A moment of a video or a recording, as part of the page's own address (docs/design/video-moments.md). There is no field of its
// own for the time between Mini's apps: a moment is the address with the site's way of saying a time, so whatever keeps a plain web
// link (a note, a task, a table, a sticky note) keeps the moment, and the link works outside Mini too.
//
//   YouTube          `t=754s` in the query (`start=754` on its embed pages)
//   Vimeo            `#t=754s`
//   any other page   `#t=754`, the web's own media fragment
//
//   momentUrl(page, 754)  -> the page at 12:34         momentOf(link) -> { url, seconds }, the page without the time, or null
//
// Pure, with no imports: a worker, a view and the tests share one copy. The rest of an address is never rewritten, only the time.

/** The latest time a moment may name: 100 hours, so a number that means something else is not read as one. */
export const MOMENT_MAX_S = 360_000;

export interface PageMoment { url: string; seconds: number }

type Way = "start" | "query" | "hash";
/** How this site says a time in an address. Null for what is not a web page. */
function wayOf(u: URL): { way: Way; unit: string } | null {
  if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.hostname) return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, "").replace(/^(www|m)\./, "");
  if (host === "youtu.be" && u.pathname.length > 1) return { way: "query", unit: "s" };
  if (host === "youtube.com" || host === "music.youtube.com") {
    if (u.pathname.startsWith("/embed/")) return { way: "start", unit: "" };
    if (u.pathname === "/watch" || /^\/(live|shorts)\//.test(u.pathname)) return { way: "query", unit: "s" };
  }
  return { way: "hash", unit: host === "vimeo.com" || host === "player.vimeo.com" ? "s" : "" };
}
const parsed = (url: unknown): URL | null => {
  if (typeof url !== "string" || url.length > 8192) return null;
  try { return new URL(url.trim()); } catch { return null; }
};

/** Seconds out of the ways people and sites write a time: 754, 754s, 12m34s, 1h2m3s, 12:34, 0:12:34. Null for anything else. */
export function momentSeconds(raw: unknown): number | null {
  if (typeof raw !== "string" || raw.length > 20) return null;
  const s = raw.trim().toLowerCase();
  let n: number;
  const units = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)(?:\.\d+)?s)?$/.exec(s);
  const clock = /^(?:(\d{1,3}):)?(\d{1,3}):([0-5]\d)(?:\.\d+)?$/.exec(s);
  if (/^\d+(\.\d+)?$/.test(s)) n = Math.floor(Number(s));
  else if (s && units) n = Number(units[1] ?? 0) * 3600 + Number(units[2] ?? 0) * 60 + Number(units[3] ?? 0);
  else if (clock && !(clock[1] !== undefined && Number(clock[2]) > 59)) n = Number(clock[1] ?? 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3]);
  else return null;
  return n <= MOMENT_MAX_S ? n : null;
}

/** An address in its three parts, as written: the page, its query fields and what stands after `#`. */
function split(url: string): { page: string; fields: string[]; hash: string } {
  const at = url.indexOf("#"), whole = at < 0 ? url : url.slice(0, at), q = whole.indexOf("?");
  return { page: q < 0 ? whole : whole.slice(0, q), fields: q < 0 ? [] : whole.slice(q + 1).split("&").filter(Boolean), hash: at < 0 ? "" : url.slice(at + 1) };
}
const join = (page: string, fields: readonly string[], hash = ""): string => `${page}${fields.length ? `?${fields.join("&")}` : ""}${hash ? `#${hash}` : ""}`;
const TIME_FIELD = /^(t|start|time_continue)=/i;
const TIME_HASH = /^t=([^,&]*)(?:,[\d.:hms]*)?$/i;

/**
 * The page's address at a time. Null when the page is not on the web, the time is not one, or the site keeps its own page after the
 * `#` (`#/lesson/3`), where there is no room for a time: the address alone is then the best there is.
 */
export function momentUrl(url: string, seconds: number): string | null {
  const u = parsed(url), how = u && wayOf(u);
  if (!u || !how || !Number.isFinite(seconds) || seconds < 0 || seconds > MOMENT_MAX_S) return null;
  const n = Math.floor(seconds), { page, fields, hash } = split(u.href);
  if (how.way === "hash") return /^!?\//.test(hash) ? null : join(page, fields, `t=${n}${how.unit}`);
  return join(page, [...fields.filter((f) => !TIME_FIELD.test(f)), `${how.way === "start" ? "start" : "t"}=${n}${how.unit}`]);
}

/** The time an address names, and the address of the page without it. Null when it names none. */
export function momentOf(url: unknown): PageMoment | null {
  const u = parsed(url), how = u && wayOf(u);
  if (!u || !how) return null;
  const { page, fields, hash } = split(u.href);
  const after = TIME_HASH.exec(hash)?.[1], byHash = after === undefined ? null : momentSeconds(decode(after));
  if (how.way === "hash") return byHash === null ? null : { url: join(page, fields), seconds: byHash };
  const said = fields.find((f) => TIME_FIELD.test(f)), byField = said === undefined ? null : momentSeconds(decode(said.slice(said.indexOf("=") + 1)));
  const seconds = byField ?? byHash;
  return seconds === null ? null : { url: join(page, fields.filter((f) => !TIME_FIELD.test(f)), byHash === null ? hash : ""), seconds };
}
const decode = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };

/** 0:07, 12:34, 1:02:03. */
export function momentLabel(seconds: number): string {
  const t = Number.isFinite(seconds) ? Math.floor(Math.max(0, seconds)) : 0, h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), ss = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}
