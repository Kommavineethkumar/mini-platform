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

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s: string) => s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (all, dec, hex, name) => {
  if (name) return ENTITIES[name.toLowerCase()] ?? all;
  const cp = dec ? Number(dec) : parseInt(hex, 16);
  return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : all;
});
/** Control characters other than the white space a line break or tab is. */
const isControl = (c: number) => (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) || (c >= 0x7f && c <= 0x9f);
// Control characters and the invisible ones used to hide words from a reader carry nothing a summary needs.
const clean = (s: string) => {
  let kept = "";
  for (const ch of decode(s).replace(INVISIBLE, "")) if (!isControl(ch.codePointAt(0) ?? 0)) kept += ch;
  return kept.replace(/\s+/g, " ").trim();
};

/** Adds a line unless it is empty or exactly the one before it (automatic captions repeat lines as they roll). */
function push(out: Cue[], start: number, raw: string) {
  const text = clean(raw);
  if (!text || out[out.length - 1]?.text === text) return;
  out.push({ start, text });
}

/** YouTube's `fmt=json3` body. Anything else gives no lines. */
export function parseJson3(body: string): Cue[] {
  let data: unknown;
  try { data = JSON.parse(body); } catch { return []; }
  const events = (data as { events?: unknown })?.events;
  if (!Array.isArray(events)) return [];
  const out: Cue[] = [];
  for (const e of events as { tStartMs?: unknown; segs?: unknown }[]) {
    if (!e || typeof e.tStartMs !== "number" || !Array.isArray(e.segs)) continue;
    push(out, e.tStartMs / 1000, (e.segs as { utf8?: unknown }[]).map((s) => (typeof s?.utf8 === "string" ? s.utf8 : "")).join(""));
  }
  return out;
}

/** Raw caption text of either kind: a YouTube `json3` body starts with a brace, a caption file of a `<track>` is WebVTT. */
export const parseCaptions = (body: string): Cue[] => (body.trimStart().startsWith("{") ? parseJson3(body) : parseVtt(body));

const STAMP = /^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?/;

/** A WebVTT file, as a video's own `<track>` gives it. Anything else gives no lines. */
export function parseVtt(body: string): Cue[] {
  const out: Cue[] = [];
  for (const block of body.replace(/\r\n?/g, "\n").split(/\n{2,}/)) {
    const lines = block.split("\n");
    const at = lines.findIndex((l) => l.includes("-->"));
    if (at < 0) continue;
    const m = STAMP.exec(lines[at].trim());
    if (!m) continue;
    const start = Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + (m[4] ? Number(m[4].padEnd(3, "0")) / 1000 : 0);
    push(out, start, lines.slice(at + 1).join(" ").replace(/<[^>]*>/g, ""));
  }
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
