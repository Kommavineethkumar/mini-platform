// Notes on a video (Labs, `labsVideoNotes`; docs/design/video-notes.md): what the Browser sends into the page and how it reads the
// answers. The page is not Mini's, so every answer is checked here before use.
import source from "./videoNotes.page.js?raw";
import { MIN_LENGTH_S } from "./videoNotes";
import { words } from "./player";
import type { CaptionTrack } from "./transcript";

/** Safe inside a script, whatever the text: no tag can end it and no line separator can break it. */
const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
let slim: string | null = null;
const script = () => (slim ??= source.replace(/^\s*\/\/.*$/gm, "").replace(/\n+/g, "\n").trim());

/** A repeated part goes on this long after the Browser last asked for it. */
export const LOOP_KEEP_MS = 90_000;
/** The widest picture kept with a note, and the most characters of it. */
export const PICTURE_WIDE = 960, PICTURE_MOST = 500_000;

export type VideoDo =
  | { do: "read" | "pause" | "play" | "unloop" | "tracks" }
  | { do: "seek" | "skip" | "rate"; to: number }
  | { do: "loop"; a: number; b: number }
  | { do: "frame" };
/** Which video is meant: its place on the page and its length. `stay`: that one, also when another plays. */
export interface Which { n: number; len: number; stay?: boolean }

export const videoScript = (op: VideoDo, which: Which | null, key: string): string =>
  `(function(){try{return (${script()})(${json({ ...op, ...(which ?? {}), key, min: MIN_LENGTH_S, keep: LOOP_KEEP_MS, wide: PICTURE_WIDE, most: PICTURE_MOST })})}catch(e){return null}})()`;

export interface SeenVideo { n: number; src: string; at: number; len: number; on: boolean; rate: number }
export interface Seen {
  href: string; title: string;
  /** The page's long videos, in its own order. */
  list: SeenVideo[];
  /** The one the person means. */
  now: SeenVideo | null;
  /** With no long video of its own: the address of the largest frame from another site. */
  away: string;
  loop: boolean;
  did: unknown;
}
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
const DAY_S = 100 * 3600;
const secs = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= DAY_S ? v : null);

function readOne(v: unknown): SeenVideo | null {
  const o = rec(v), at = secs(o?.at), len = secs(o?.len), rate = secs(o?.rate), n = o?.n;
  if (!o || at === null || len === null || len < MIN_LENGTH_S || typeof n !== "number" || !Number.isInteger(n) || n < 0 || n >= 50) return null;
  return { n, src: text(o.src, 600), at: Math.min(at, len), len, on: o.on === true, rate: rate && rate <= 16 ? rate : 1 };
}
export function readSeen(raw: unknown): Seen | null {
  const o = rec(raw);
  if (!o || typeof o.href !== "string" || !Array.isArray(o.list)) return null;
  const list = o.list.slice(0, 5).flatMap((x) => readOne(x) ?? []);
  return { href: o.href.slice(0, 4000), title: words(o.title, 200) ?? "", list, now: list.find((x) => x.n === o.pick) ?? null, away: text(o.away, 600), loop: o.loop === true, did: o.did };
}

export type NoPicture = "protected" | "wait" | "large" | "site";
export interface PicturePlace { x: number; y: number; w: number; h: number; vw: number; vh: number }
/** A picture the page's own video gave, or why it didn't: `site` says where the video is drawn, so Mini can cut it out of its own picture of the page. */
export function readFrame(v: unknown): { src: string } | { no: NoPicture; place?: PicturePlace } {
  const o = rec(v);
  if (typeof o?.src === "string" && o.src.length <= PICTURE_MOST && isPicture(o.src)) return { src: o.src };
  if (o?.no === "protected" || o?.no === "large" || o?.no === "wait") return { no: o.no };
  const p = rec(o?.place), nums = p && [p.x, p.y, p.w, p.h, p.vw, p.vh];
  if (o?.no !== "site" || !nums?.every((n): n is number => typeof n === "number" && Number.isFinite(n) && Math.abs(n) < 100_000)) return { no: "wait" };
  const [x, y, w, h, vw, vh] = nums as [number, number, number, number, number, number];
  return { no: "site", place: { x, y, w, h, vw, vh } };
}
export const isPicture = (s: unknown): s is string => typeof s === "string" && /^data:image\/jpeg;base64,[A-Za-z0-9+/]{40,}={0,2}$/.test(s);

/** The caption files the video lists, as `core/transcript.ts` picks from them. */
export const readTracks = (v: unknown): CaptionTrack[] => (Array.isArray(v) ? v.slice(0, 40) : []).flatMap((x) => {
  const o = rec(x), src = text(o?.src, 2000);
  return /^(https?|blob):/.test(src) ? [{ lang: text(o?.lang, 20), name: text(o?.name, 80), auto: false, src }] : [];
});
