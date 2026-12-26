// Posts to watch or to hear, once they are known as such: the words for them, and what of them is shown and kept. How one is told from an
// article is in core/playsIn.ts. Pure, shared by the worker, Mini's launcher and the view.
import type { Block, Plays, Post, Span } from "./types";

/** What it is, on a row and as a word that a person can leave out or watch for. */
export const KIND: Record<Plays["kind"], string> = { watch: "Video", hear: "Podcast" };
/** What a site of them is called. */
export const KINDS: Record<Plays["kind"], string> = { watch: "Videos", hear: "Podcast" };
/** The one button. */
export const ACT: Record<Plays["kind"], string> = { watch: "Watch", hear: "Listen" };

/** An icon of the kit beside the word. */
export const ICON = { watch: "play", hear: "speaker" } as const satisfies Record<Plays["kind"], string>;

/** "42 min", "1 h 12 min", "2 h". Never less than a minute. */
export function lengthText(seconds: number): string {
  const all = Math.max(1, Math.round(seconds / 60)), h = Math.floor(all / 60), min = all % 60;
  return !h ? `${min} min` : min ? `${h} h ${min} min` : `${h} h`;
}
/** "Video, 42 min", or "Video" when its site does not say how long it is. */
export const playsText = (p: Pick<Plays, "kind" | "seconds">): string => (p.seconds === undefined ? KIND[p.kind] : `${KIND[p.kind]}, ${lengthText(p.seconds)}`);
/** "Season 2, episode 12". */
export const episodeText = (p: Plays): string | undefined =>
  p.episode === undefined ? undefined : p.season === undefined ? `Episode ${p.episode}` : `Season ${p.season}, episode ${p.episode}`;

/** What most posts of a site are, when they are not articles. */
export function kindOfAll(posts: readonly { plays?: Pick<Plays, "kind"> }[] | undefined): Plays["kind"] | undefined {
  const of = (kind: Plays["kind"]) => (posts ?? []).filter((p) => p.plays?.kind === kind).length;
  return (["watch", "hear"] as const).find((k) => of(k) * 3 > (posts?.length ?? 0) * 2);
}

/** Its picture first, once, and then the description or the notes. */
export function playsBlocks(plays: Plays, notes: readonly Block[]): Block[] {
  if (!plays.picture) return [...notes];
  return [{ t: "img", src: plays.picture, alt: "" }, ...notes.filter((b) => b.t !== "img" || b.src !== plays.picture)];
}

const said = (b: Block): string => ("spans" in b ? b.spans.map((s) => s.text).join("") : b.t === "code" ? b.text : b.t === "table" ? b.rows.flat().join(" ") : "");
/** What is kept of it. When its site sent no words, its address is, so that a saved page is never an empty one. */
export const blocksToKeep = (blocks: readonly Block[], url: string): Block[] =>
  blocks.some((b) => said(b).trim()) ? [...blocks] : [...blocks, { t: "p", spans: [{ text: url, a: url }] }];

// ------------------------------------------------------------------ times in the notes

/** The page of a video from a moment on, where its address can say so. Only YouTube's can, of those we know for certain. */
export function addressAt(url: string, seconds: number): string | undefined {
  const id = /^https?:\/\/(?:(?:www|m)\.)?youtube\.com\/watch\?(?:[^#]*&)?v=([\w-]{6,20})(?:[&#]|$)/.exec(url)?.[1] ?? /^https?:\/\/youtu\.be\/([\w-]{6,20})(?:[?#]|$)/.exec(url)?.[1];
  return id ? `https://www.youtube.com/watch?v=${id}&t=${seconds}s` : undefined;
}

const TIME = "(?:(\\d{1,2}):)?(\\d{1,2}):(\\d{2})";
/** At the start of a line, or at its end: "12:30 The harbour", "The harbour (12:30)". A time in the middle of a sentence is a time of day. */
const AT_START = new RegExp(`^[\\s([\u2022\u25b6\u2013\u2014*-]{0,8}(${TIME})(?![\\d:])`), AT_END = new RegExp(`(?<![\\d:])(${TIME})[\\s)\\]]{0,4}$`);
const LINES_MAX = 400, LINE_MAX = 400;

interface Moment { from: number; to: number; seconds: number }
function momentsIn(text: string): Moment[] {
  const out: Moment[] = [];
  let at = 0;
  for (const line of text.split("\n").slice(0, LINES_MAX)) {
    const m = line.length > LINE_MAX ? null : AT_START.exec(line) ?? AT_END.exec(line), time = m?.[1];
    if (m && time && Number(m[4]) < 60 && !(m[2] && Number(m[3]) > 59)) {
      const from = at + m.index + m[0].indexOf(time);
      out.push({ from, to: from + time.length, seconds: Number(m[2] ?? 0) * 3600 + Number(m[3]) * 60 + Number(m[4]) });
    }
    at += line.length + 1;
  }
  return out;
}

/** The spans with each moment that lies whole in plain text as a piece of its own that leads there. */
function linked(spans: readonly Span[], moments: readonly Moment[], to: (seconds: number) => string | undefined): Span[] {
  const out: Span[] = [];
  let start = 0;
  for (const s of spans) {
    let at = 0;
    if (!s.a && !s.code) for (const m of moments) {
      const from = m.from - start, end = m.to - start, a = from >= at && end <= s.text.length ? to(m.seconds) : undefined;
      if (!a) continue;
      if (from > at) out.push({ ...s, text: s.text.slice(at, from) });
      out.push({ ...s, text: s.text.slice(from, end), a });
      at = end;
    }
    if (at < s.text.length) out.push(at ? { ...s, text: s.text.slice(at) } : s);
    start += s.text.length;
  }
  return out;
}

/**
 * Notes with the times in them as links, when the video's address can lead to a moment. The words stay as they are. One time alone is
 * likely to be a time of day, and one past the end is not of this video.
 */
export function withMoments(blocks: Block[], plays: Plays): Block[] {
  if (!addressAt(plays.url, 0)) return blocks;
  const found = new Map<Block, Moment[]>();
  let n = 0;
  for (const b of blocks) {
    if (b.t !== "p" && b.t !== "li") continue;
    const here = momentsIn(said(b)).filter((m) => plays.seconds === undefined || m.seconds <= plays.seconds);
    if (here.length) { found.set(b, here); n += here.length; }
  }
  if (n < 2) return blocks;
  return blocks.map((b) => { const here = found.get(b); return here && "spans" in b ? { ...b, spans: linked(b.spans, here, (s) => addressAt(plays.url, s)) } : b; });
}

// ------------------------------------------------------------------ how much there is

export interface PlaysSum { n: number; /** Of those whose length is known. */ seconds: number; /** Some do not say how long they are. */ unsure: boolean; kind: Plays["kind"] | "both" }
export function sumOf(posts: readonly Pick<Post, "plays">[]): PlaysSum | undefined {
  const all = posts.flatMap((p) => (p.plays ? [p.plays] : []));
  if (!all.length) return undefined;
  const kinds = new Set(all.map((p) => p.kind));
  return { n: all.length, seconds: all.reduce((s, p) => s + (p.seconds ?? 0), 0), unsure: all.some((p) => p.seconds === undefined), kind: kinds.size > 1 ? "both" : (all[0] as Plays).kind };
}
