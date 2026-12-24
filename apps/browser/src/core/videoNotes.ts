// Notes on a video (Labs, `labsVideoNotes`, off by default; docs/design/video-notes.md): the rules, with no page and no storage. Which
// address a video goes by, links that open it at a moment, what is kept, and the note that goes to Notes. videoNotes.ts is the live
// half, ui/VideoNotes.tsx draws.
import { clock, words } from "./player";
import { videoIdOf, type Cue } from "./transcript";
import { hostOf, isWebUrl } from "./url";
import { plainInNote } from "../guide/out";

/** Shorter than this is a clip: nothing is offered. */
export const MIN_LENGTH_S = 180;
/** People begin to write a moment after they heard it. */
export const BEFORE_S = 3;
export const BACK_S = 10;
export const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;
export const NOTE_MAX = 4000, QUOTE_MAX = 400, NOTES_MAX = 500, SITES_MAX = 100, MIN_PART_S = 1;

// ---------------------------------------------------------------- addresses

const MARK = ":~:mini-t=";
/** Parts of an address that only say who sent the person, and those that say where in the video on the sites Mini knows. */
const NOT_THE_PAGE = /^(utm_.*|fbclid|gclid|igshid)$/i, MOMENT: Record<string, string> = { "twitch.tv": "t", "dailymotion.com": "start" };
const MUSIC = /(^|\.)(music\.youtube\.com|music\.apple\.com|open\.spotify\.com|soundcloud\.com|bandcamp\.com|deezer\.com|tidal\.com)$/;

/** Whether a page may have a video to write notes on: any web page but a music player's. */
export const mayHaveVideo = (url: string): boolean => isWebUrl(url) && !MUSIC.test(hostOf(url));

/** The address without the moment in it, for the site's own player and for Mini. */
export function pageOf(url: string): string {
  let u: URL;
  try { u = new URL(url); } catch { return url; }
  const id = videoIdOf(url);
  if (id) return `https://www.youtube.com/watch?v=${id}`;
  for (const k of [...u.searchParams.keys()]) if (NOT_THE_PAGE.test(k) || MOMENT[u.hostname.replace(/^www\./, "")] === k) u.searchParams.delete(k);
  u.searchParams.sort();
  // Only a hash that is the page's own way to say which page ("#/lesson/4") stays.
  const hash = u.hash.replace(/:~:.*$/, "");
  u.hash = /^#!?\//.test(hash) ? hash : "";
  u.username = ""; u.password = "";
  return u.href;
}

const stampOf = (s: number) => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return `${h ? `${h}h` : ""}${h || m ? `${m}m` : ""}${s % 60}s`; };
/** An address that opens the video at that moment: the site's own way where it is known, else a mark only Mini reads and the site never sees. */
export function timeLink(url: string, at: number): string {
  const page = pageOf(url), s = Math.max(0, Math.floor(at));
  let u: URL;
  try { u = new URL(page); } catch { return page; }
  const host = u.hostname.replace(/^www\./, "");
  if (host === "youtube.com" && videoIdOf(page)) { u.searchParams.set("t", `${s}s`); return u.href; }
  if (host === "vimeo.com" && /^\/(?:[^/]+\/)*\d{5,}(\/[0-9a-f]+)?\/?$/.test(u.pathname)) { u.hash = `t=${s}s`; return u.href; }
  if (host === "twitch.tv" && /^\/videos\/\d+/.test(u.pathname)) { u.searchParams.set("t", stampOf(s)); return u.href; }
  if (host === "dailymotion.com" && /^\/video\/\w+/.test(u.pathname)) { u.searchParams.set("start", String(s)); return u.href; }
  return `${page}${u.hash ? "" : "#"}${MARK}${s}`;
}
/** The moment in an address Mini wrote for a site that has no way of its own. */
export function markedTime(url: string): number | null {
  const m = /:~:mini-t=(\d{1,6})$/.exec(url);
  return m ? Number(m[1]) : null;
}

/** The moment any address of this page asks for, as `timeLink` writes them. */
export function linkTime(url: string): number | null {
  const marked = markedTime(url);
  if (marked !== null) return marked;
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  const host = u.hostname.replace(/^www\./, "");
  const raw = host === "vimeo.com" ? /^#t=(.+)$/.exec(u.hash)?.[1] : host === "youtube.com" || host === "youtu.be" || host === "twitch.tv" ? u.searchParams.get("t") : host === "dailymotion.com" ? u.searchParams.get("start") : null;
  const m = raw ? /^(?:(\d{1,3})h)?(?:(\d{1,4})m)?(?:(\d{1,6})s?)?$/.exec(raw) : null;
  return m && raw ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : null;
}

/** The page of its own for a video that plays in a frame, where the site has one. */
export function ownPage(frame: string): string | null {
  let u: URL;
  try { u = new URL(frame); } catch { return null; }
  if (u.protocol !== "https:") return null;
  const host = u.hostname.replace(/^www\./, "");
  const m = (re: RegExp) => re.exec(u.pathname)?.[1];
  if (host === "youtube.com" || host === "youtube-nocookie.com") { const id = m(/^\/embed\/([A-Za-z0-9_-]{11})$/); return id ? `https://www.youtube.com/watch?v=${id}` : null; }
  if (host === "player.vimeo.com") { const id = m(/^\/video\/(\d{5,})$/), h = u.searchParams.get("h"); return id ? `https://vimeo.com/${id}${h && /^[0-9a-f]+$/.test(h) ? `/${h}` : ""}` : null; }
  if (host === "dailymotion.com" || host === "geo.dailymotion.com") { const id = m(/^\/embed\/video\/(\w+)$/) ?? (/^\/player/.test(u.pathname) ? u.searchParams.get("video") : null); return id && /^\w+$/.test(id) ? `https://www.dailymotion.com/video/${id}` : null; }
  if (host === "player.twitch.tv") { const id = /^v?(\d+)$/.exec(u.searchParams.get("video") ?? "")?.[1]; return id ? `https://www.twitch.tv/videos/${id}` : null; }
  return null;
}
/** Frames that are video players, whether or not they lead to a page of their own. */
export const isVideoFrame = (frame: string): boolean => ownPage(frame) !== null || /^https:\/\/([\w-]+\.)*(wistia\.(net|com)|brightcove\.(net|com)|jwplayer\.com|vidyard\.com|loom\.com|panopto\.(com|eu)|kaltura\.com)\//.test(frame);

// ---------------------------------------------------------------- what is kept

export interface VideoNote {
  id: string;
  /** Seconds into the video. */
  at: number;
  text: string;
  /** What was being said then, from the video's captions. */
  quote?: string;
  /** A picture of the video then is kept beside it (its own key, by this note's id). */
  picture?: boolean;
  /** Where Files kept that picture, once the note went to Notes. */
  path?: string;
  /** Which video of the page: its file's address where it has one, and its length. */
  src?: string;
  len: number;
  /** It is in the note in Notes already. */
  sent?: boolean;
}
export interface VideoPage { v: 1; url: string; title: string; notes: VideoNote[]; /** The note in Notes these went to. */ noteId?: string }
/** One line for each page with notes, so the chip and the list of other videos need not read them all. */
export interface VideoRow { k: string; url: string; title: string; n: number; at: number }
export interface VideoIndex { v: 1; pause?: boolean; speeds: Record<string, number>; pages: VideoRow[] }

export const NOTHING: VideoIndex = { v: 1, speeds: {}, pages: [] };
export const emptyPage = (url: string, title: string): VideoPage => ({ v: 1, url: pageOf(url), title, notes: [] });

/** A short name for an address, for a storage key (two 32 bit halves of a string hash; not a secret). */
export function keyOf(url: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < url.length; i++) { const c = url.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (b >>> 0).toString(16).padStart(8, "0") + (a >>> 0).toString(16).padStart(8, "0");
}

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const secs = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 1e6 ? v : null);
const speedOf = (v: unknown): number | null => (SPEEDS as readonly unknown[]).includes(v) ? (v as number) : null;
/** What the person wrote: their own lines, no control characters. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is taken out
export const tidyText = (s: string): string => s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim().slice(0, NOTE_MAX);

function readNote(v: unknown): VideoNote | null {
  const o = rec(v), at = secs(o?.at), len = secs(o?.len);
  if (!o || typeof o.id !== "string" || !/^[\w-]{1,60}$/.test(o.id) || at === null || len === null) return null;
  const text = typeof o.text === "string" ? tidyText(o.text) : "", quote = words(o.quote, QUOTE_MAX);
  if (!text && !quote && o.picture !== true) return null;
  return { id: o.id, at, text, len, ...(quote ? { quote } : {}), ...(o.picture === true ? { picture: true } : {}), ...(typeof o.path === "string" && o.path.length < 1000 ? { path: o.path } : {}), ...(typeof o.src === "string" && o.src ? { src: o.src.slice(0, 600) } : {}), ...(o.sent === true ? { sent: true } : {}) };
}
export const byTime = (notes: readonly VideoNote[]): VideoNote[] => [...notes].sort((a, b) => a.at - b.at);
export function readPage(raw: unknown): VideoPage | null {
  const o = rec(raw);
  if (!o || typeof o.url !== "string" || !isWebUrl(o.url) || !Array.isArray(o.notes)) return null;
  const seen = new Set<string>();
  const notes = o.notes.flatMap((x) => readNote(x) ?? []).filter((n) => !seen.has(n.id) && !!seen.add(n.id)).slice(0, NOTES_MAX);
  return { v: 1, url: o.url, title: words(o.title, 200) ?? "", notes: byTime(notes), ...(typeof o.noteId === "string" && o.noteId.length < 200 ? { noteId: o.noteId } : {}) };
}
export function readIndex(raw: unknown): VideoIndex {
  const o = rec(raw);
  if (!o) return NOTHING;
  const speeds = Object.fromEntries(Object.entries(rec(o.speeds) ?? {}).filter(([h, r]) => h.length < 256 && speedOf(r) !== null && r !== 1).slice(-SITES_MAX)) as Record<string, number>;
  const pages = (Array.isArray(o.pages) ? o.pages : []).flatMap((x) => {
    const r = rec(x);
    return r && typeof r.k === "string" && /^[0-9a-f]{16}$/.test(r.k) && typeof r.url === "string" && isWebUrl(r.url) && typeof r.n === "number" && r.n > 0
      ? [{ k: r.k, url: r.url, title: words(r.title, 200) ?? "", n: Math.floor(r.n), at: secs2(r.at) }] : [];
  });
  return { v: 1, ...(o.pause === true ? { pause: true } : {}), speeds, pages };
}
const secs2 = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** The row for a page after its notes changed, the latest first. */
export function withRow(x: VideoIndex, k: string, p: VideoPage, now: number): VideoIndex {
  const rest = x.pages.filter((r) => r.k !== k);
  return { ...x, pages: p.notes.length ? [{ k, url: p.url, title: p.title, n: p.notes.length, at: now }, ...rest] : rest };
}
export function withSpeed(x: VideoIndex, host: string, rate: number): VideoIndex {
  const { [host]: _, ...rest } = x.speeds;
  return { ...x, speeds: rate === 1 ? rest : Object.fromEntries([...Object.entries(rest).slice(-(SITES_MAX - 1)), [host, rate]]) };
}

/** The file's address without what changes from visit to visit, or nothing for one made up in the page (`blob:`). */
export function fileOf(src: string): string | undefined {
  try { const u = new URL(src); return u.protocol === "https:" || u.protocol === "http:" ? u.origin + u.pathname : undefined; } catch { return undefined; }
}
type Marked = { src?: string; len: number };
export const sameVideo = (a: Marked, b: Marked): boolean => Math.abs(a.len - b.len) < 2 && (!a.src || !b.src || a.src === b.src);
/** The notes to show for one video of a page. A note whose video isn't there any more shows with every one: nothing gets lost. */
export const notesFor = (notes: readonly VideoNote[], now: Marked | null, all: readonly Marked[]): VideoNote[] =>
  now && all.length > 1 ? notes.filter((n) => sameVideo(n, now) || !all.some((v) => sameVideo(n, v))) : [...notes];
/** The note the video is at: the last one it has passed. */
export function noteAt(notes: readonly VideoNote[], at: number): string | null {
  let id: string | null = null, best = -1;
  for (const n of notes) if (n.at <= at + 0.5 && n.at >= best) { id = n.id; best = n.at; }
  return id;
}

// ---------------------------------------------------------------- what was being said

const ENDS = /[.!?\u2026\u3002\uff01\uff1f]["'\u201d\u2019)\]]*$/;
/** The sentence at a moment, from lines that cut sentences anywhere. Captions with no full stops give the line and its neighbours. */
export function sentenceAt(cues: readonly Cue[], at: number): string | null {
  let i = -1;
  for (let n = 0; n < cues.length && cues[n].start <= at + 0.5; n++) i = n;
  if (i < 0 || at - cues[i].start > 15) return null;
  let from = i, to = i;
  while (from > 0 && i - from < 3 && !ENDS.test(cues[from - 1].text) && cues[from].start - cues[from - 1].start < 10) from--;
  while (to < cues.length - 1 && to - i < 3 && !ENDS.test(cues[to].text) && cues[to + 1].start - cues[to].start < 10) to++;
  const text = cues.slice(from, to + 1).map((c) => c.text).join(" ");
  // One line can hold the end of a sentence and the next one: the part from the last full stop before the moment's line.
  return words(text.length <= QUOTE_MAX ? text : cues[i].text, QUOTE_MAX) ?? null;
}

// ---------------------------------------------------------------- the note in Notes

const address = (url: string) => url.replace(/[\s()<>[\]"`\\*_]/g, (c) => (c === "(" ? "%28" : c === ")" ? "%29" : c === "*" ? "%2A" : c === "_" ? "%5F" : encodeURIComponent(c)));
const pictureLine = (say: string, path: string) => `![${say}](${path.replace(/[\s%()<>[\]#?"`|]/g, (c) => (c === "(" ? "%28" : c === ")" ? "%29" : encodeURIComponent(c)))})`;

/** One line for each note, its time a link that opens the video there. */
export function linesFor(url: string, notes: readonly VideoNote[]): string {
  return byTime(notes).map((n) => {
    const time = `[${clock(n.at)}](${address(timeLink(url, n.at))})`;
    // The person's words go as they wrote them, on one line, so what follows stays with this moment. A page's words are only words.
    const own = n.text.replace(/\s*\n\s*/g, " ");
    const said = n.quote ? `\u201c${plainInNote(n.quote)}\u201d` : "";
    const picture = n.path ? `\n\n${pictureLine(`Picture at ${clock(n.at)}`, n.path)}` : "";
    return `${time} ${[own, said].filter(Boolean).join(" ") || (picture ? "" : "\u2026")}`.trimEnd() + picture;
  }).join("\n\n");
}
export const noteTitle = (p: Pick<VideoPage, "title" | "url">): string => p.title || hostOf(p.url) || "Video";
export function noteFor(p: VideoPage): { text: string; kind: "note"; url: string; sourceTitle: string; app: string } {
  return { text: `# ${plainInNote(noteTitle(p))}\n\n[Watch the video](${address(p.url)})\n\n${linesFor(p.url, p.notes)}`, kind: "note", url: p.url, sourceTitle: noteTitle(p).slice(0, 160), app: "Browser" };
}
/** The notes as plain text, to paste anywhere. */
export const plainNotes = (p: VideoPage): string => `${noteTitle(p)}\n${p.url}\n\n${byTime(p.notes).map((n) => `${clock(n.at)}  ${[n.text, n.quote ? `\u201c${n.quote}\u201d` : ""].filter(Boolean).join(" ")}`.trimEnd()).join("\n")}\n`;
