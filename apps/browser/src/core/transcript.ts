// A video's captions as plain text for the Agent. Pure: raw caption text in, timed blocks out. The page script that fetches
// the raw text is in `core/scripts.ts`; the action that ties them together is `agentTranscript.ts`.
import { INVISIBLE } from "./injection";

export interface CaptionTrack {
  /** Language code as the video lists it, such as `en` or `pt-BR`. */
  lang: string;
  /** The name the video gives the track, for the person-facing list of languages. */
  name: string;
  /** True for captions a machine wrote from the sound. */
  auto: boolean;
  /** Where the caption text is fetched from, in the page's own address space. */
  src: string;
  /** True for a machine translation of another track. Never chosen. */
  translated?: boolean;
}
export interface Cue { start: number; text: string }
export interface Block { start: number; text: string }

/** A video page's id, or null: a watch, shorts, live or embed address on YouTube, or a youtu.be link. Music and others are not. */
export function videoIdOf(url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  let id: string | null = null;
  if (host === "youtu.be") id = u.pathname.split("/")[1] ?? null;
  else if (host === "youtube.com" || host === "www.youtube.com" || host === "m.youtube.com") {
    if (u.pathname === "/watch") id = u.searchParams.get("v");
    else { const m = /^\/(?:shorts|live|embed)\/([^/]+)/.exec(u.pathname); id = m ? m[1] : null; }
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

const base = (lang: string) => lang.toLowerCase().split(/[-_]/)[0];
const isTranslated = (t: CaptionTrack) => t.translated === true || /[?&]tlang=/.test(t.src);

/**
 * The track to read: the requested language, else the video's spoken language, else the first one. A track a person made wins over a
 * machine-written one in the same language. A machine translation is never chosen: the words would not be the video's own.
 */
export function pickTrack(tracks: readonly CaptionTrack[], wanted: string | null | undefined, spoken: string | null | undefined): CaptionTrack | null {
  const own = tracks.filter((t) => !isTranslated(t));
  const find = (lang: string | null | undefined) => {
    if (!lang) return null;
    const exact = own.filter((t) => t.lang.toLowerCase() === lang.toLowerCase());
    const near = own.filter((t) => base(t.lang) === base(lang));
    for (const group of [exact, near]) {
      const hit = group.find((t) => !t.auto) ?? group[0];
      if (hit) return hit;
    }
    return null;
  };
  return find(wanted) ?? find(spoken) ?? own.find((t) => !t.auto) ?? own[0] ?? null;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", lrm: "\u200E", rlm: "\u200F" };
const decode = (s: string) => s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (all, dec, hex, name) => {
  if (name) return ENTITIES[name.toLowerCase()] ?? all;
  const cp = dec ? Number(dec) : parseInt(hex, 16);
  return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : all;
});
/** Control characters other than the white space a line break or tab is. */
const isControl = (c: number) => (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) || (c >= 0x7f && c <= 0x9f);
/**
 * The invisible characters of the injection scanner, except the two joiners (part of Persian words and emoji sequences) and the
 * variation selectors, which `clean` decides on once it knows what comes before each one.
 */
const keepJoiners = (ch: string) => (ch === "\u200C" || ch === "\u200D" || isSelector(ch.charCodeAt(0)) ? ch : "");
const isSelector = (c: number) => c >= 0xfe00 && c <= 0xfe0f;

const isDigit = (c: number) => c >= 0x30 && c <= 0x39;
/** Where a "<" opens something that reads as a tag: a letter, a slash, "!" or "?" (a comment) or a timing tag ("<00:01.500>"), but not "<3". */
const opensTag = (s: string, at: number) => {
  const c = s.charCodeAt(at + 1);
  if (isDigit(c)) return isDigit(s.charCodeAt(at + 2)) || s.charCodeAt(at + 2) === 0x3a;
  return (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || c === 0x2f || c === 0x21 || c === 0x3f;
};

/**
 * Takes out the tags of a line in one pass. Each "<" that opens a tag is dropped up to the next ">" and the scan goes on after
 * it; when no ">" is left no later "<" can close either, so the rest stays as text. Nothing is scanned twice.
 */
function stripTags(s: string): string {
  let at = s.indexOf("<");
  if (at < 0) return s;
  let out = "";
  let from = 0;
  while (at >= 0) {
    if (!opensTag(s, at)) { at = s.indexOf("<", at + 1); continue; }
    const end = s.indexOf(">", at + 2);
    if (end < 0) break;
    out += s.slice(from, at);
    from = end + 1;
    at = s.indexOf("<", from);
  }
  return out + s.slice(from);
}

// Control characters and the invisible ones used to hide words from a reader carry nothing a summary needs. An escaped tag
// ("&lt;b&gt;") is decoded before the last look for tags, so it cannot come out as one. A variation selector (U+FE00 to U+FE0F)
// stays only straight after a character it can modify (the picture form of an emoji needs U+FE0F); at the start, after white
// space, a joiner or another selector it is stray and goes. One pass, so a long run of them costs no more than any other text.
const clean = (s: string) => {
  let kept = "";
  let modifiable = false;
  for (const ch of decode(stripTags(s)).replace(INVISIBLE, keepJoiners)) {
    const c = ch.codePointAt(0) ?? 0;
    if (isControl(c)) continue;
    if (isSelector(c)) {
      if (!modifiable) continue;
      modifiable = false;
    } else modifiable = !/\s/.test(ch) && ch !== "\u200C" && ch !== "\u200D";
    kept += ch;
  }
  return stripTags(kept).replace(/\s+/g, " ").trim();
};

/** The most caption text the parser reads (the page script hands over at most 2 MB), and the time it may take. */
export const CAPTION_BODY_MAX = 2_000_000;
export const CAPTION_PARSE_MS = 1_500;

/** Adds a line unless it is empty or exactly the one before it (automatic captions repeat lines as they roll). */
function push(out: Cue[], start: number, raw: string) {
  if (!Number.isFinite(start) || start < 0) return;
  const text = clean(raw);
  if (!text || out[out.length - 1]?.text === text) return;
  out.push({ start, text });
}

/** YouTube's `fmt=json3` body. Anything else gives no lines. */
export function parseJson3(body: string): Cue[] {
  if (body.length > CAPTION_BODY_MAX) return [];
  let data: unknown;
  try { data = JSON.parse(body); } catch { return []; }
  const events = (data as { events?: unknown })?.events;
  if (!Array.isArray(events)) return [];
  const out: Cue[] = [];
  const over = timeUp();
  let n = 0;
  for (const e of events as { tStartMs?: unknown; segs?: unknown }[]) {
    if (++n % 256 === 0 && over()) return [];
    if (!e || typeof e.tStartMs !== "number" || !Array.isArray(e.segs)) continue;
    push(out, e.tStartMs / 1000, (e.segs as { utf8?: unknown }[]).map((s) => (typeof s?.utf8 === "string" ? s.utf8 : "")).join(""));
  }
  return out;
}

/** Raw caption text of either kind: a YouTube `json3` body starts with a brace, a caption file of a `<track>` is WebVTT. */
export const parseCaptions = (body: string): Cue[] =>
  body.length > CAPTION_BODY_MAX ? [] : body.trimStart().startsWith("{") ? parseJson3(body) : parseVtt(body);

/** A clock that says when the time for one parse is used up. */
const timeUp = () => {
  const end = performance.now() + CAPTION_PARSE_MS;
  return () => performance.now() > end;
};

const STAMP = /^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?/;

/** A WebVTT file, as a video's own `<track>` gives it. Anything else gives no lines. */
export function parseVtt(body: string): Cue[] {
  if (body.length > CAPTION_BODY_MAX) return [];
  const out: Cue[] = [];
  const over = timeUp();
  let block: string[] = [];
  let n = 0;
  const flush = () => {
    const lines = block;
    block = [];
    const at = lines.findIndex((l) => l.includes("-->"));
    if (at < 0) return;
    const m = STAMP.exec(lines[at].trim());
    if (!m) return;
    const start = Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + (m[4] ? Number(m[4].padEnd(3, "0")) / 1000 : 0);
    push(out, start, lines.slice(at + 1).join(" "));
  };
  // A line of nothing but white space ends a cue, as an empty one does: YouTube writes one space between its cues.
  for (const line of body.split(/\r\n?|\n/)) {
    if (++n % 1024 === 0 && over()) return [];
    if (line.trim() === "") flush();
    else block.push(line);
  }
  flush();
  return out;
}

export const BLOCK_SECONDS = 30;

/** Lines grouped into blocks of 30 seconds, each led by the time of its first line. */
export function blocksOf(cues: readonly Cue[], seconds = BLOCK_SECONDS): Block[] {
  const out: Block[] = [];
  let slot = -1;
  for (const c of cues) {
    const s = Math.floor(c.start / seconds);
    if (s !== slot) { out.push({ start: c.start, text: c.text }); slot = s; }
    else out[out.length - 1].text += ` ${c.text}`;
  }
  return out;
}

const stamp = (sec: number) => {
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `[${h}:${two(m)}:${two(r)}]` : `[${m}:${two(r)}]`;
};

export const TRANSCRIPT_MAX_CHARS = 60_000;

/**
 * The text the Agent gets: one `[m:ss] words` line per 30 second block, cut at a block edge so it never ends mid-line. `coveredSeconds`
 * says how far into the video the text reaches, so a cut is something the Agent can tell the person.
 */
export function fitTranscript(cues: readonly Cue[], max = TRANSCRIPT_MAX_CHARS): { text: string; truncated: boolean; coveredSeconds: number } {
  const blocks = blocksOf(cues);
  const lines: string[] = [];
  let used = 0, covered = 0, truncated = false;
  for (const b of blocks) {
    const line = `${stamp(b.start)} ${b.text}`;
    const cost = line.length + (lines.length ? 1 : 0);
    if (used + cost <= max) { lines.push(line); used += cost; covered = b.start + BLOCK_SECONDS; continue; }
    truncated = true;
    if (!lines.length) {
      // One block longer than the whole limit: keep its start, cut at a word.
      const room = max - stamp(b.start).length - 1;
      const cut = b.text.slice(0, Math.max(0, room));
      const edge = cut.lastIndexOf(" ");
      const kept = edge > room / 2 ? cut.slice(0, edge) : cut;
      if (kept) { lines.push(`${stamp(b.start)} ${kept}`); covered = b.start + BLOCK_SECONDS; }
    }
    break;
  }
  return { text: lines.join("\n"), truncated, coveredSeconds: covered };
}
