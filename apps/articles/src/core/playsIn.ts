// Is a post something to watch or to hear, or an article? Decided from what its site sends, by rules that can be read here:
//
//  1. YouTube names the video of a post, so it is a video.
//  2. A post whose site names a player for it (PeerTube, Vimeo) is a video, unless it has the text of an article.
//  3. A post with a file of sound or video is that, unless its text is an article: as long as what would be said in that time. So a blog
//     that adds a recording of each post stays a blog. A post with the number of an episode is an episode, however long its notes are.
//  4. A video that is only mentioned beside a post, or stands in its text, changes nothing.
//
// What comes out is numbers and checked http(s) addresses only. No imports from the reader of feeds, so both kinds of feed can use it.
import type { Plays } from "./types";
import { absolute } from "./url";

export interface PlayFile { kind: Plays["kind"]; url: string; seconds?: number }
/** What the feed says about a post, before it is decided. */
export interface PlaysHint {
  /** The site's own page for a post plays it: "video" for certain, "player" when a player is named. */
  page?: "video" | "player";
  /** The files, the first one first. `own`: attached to the post, not a version of the video on its page. */
  files: (PlayFile & { own?: true })[];
  seconds?: number;
  episode?: number;
  season?: number;
  /** A picture of this post, else that of the show. */
  picture?: string;
}

/** Longer than this is a mistake at the site. */
const LENGTH_MAX = 100 * 3600;
/** How long it is, in seconds, from "754", "12:34", "1:02:03" or "PT1H2M3S". Undefined for anything else, and for nothing. */
export function secondsOf(raw: string | undefined): number | undefined {
  const s = (raw ?? "").trim().slice(0, 40);
  let n: number | undefined;
  const clock = /^(?:(\d{1,3}):)?(\d{1,3}):(\d{2})(?:\.\d+)?$/.exec(s), iso = /^PT(?=\d)(?:(\d{1,3})H)?(?:(\d{1,4})M)?(?:(\d{1,6})(?:\.\d+)?S)?$/i.exec(s);
  if (/^\d{1,7}(?:\.\d+)?$/.test(s)) n = Math.round(Number(s));
  else if (clock && Number(clock[3]) < 60 && !(clock[1] && Number(clock[2]) > 59)) n = Number(clock[1] ?? 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3]);
  else if (iso) n = Number(iso[1] ?? 0) * 3600 + Number(iso[2] ?? 0) * 60 + Number(iso[3] ?? 0);
  return n !== undefined && n >= 1 && n <= LENGTH_MAX ? n : undefined;
}

/** The number of an episode or a season. */
export const countOf = (raw: string | undefined): number | undefined => { const s = (raw ?? "").trim(), n = Number(s); return /^\d{1,5}$/.test(s) && n > 0 ? n : undefined; };

const SOUND = /\.(?:mp3|m4a|aac|oga|ogg|opus|wav|flac)$/i, VIDEO = /\.(?:mp4|m4v|mov|webm|ogv)$/i;
/** A file to play, by its type, else by the end of its address. Undefined for a picture, a torrent, a document and what has no web address. */
export function fileOf(a: { url?: string | undefined; type?: string | undefined; medium?: string | undefined; /** How long it plays. */ lasts?: string | undefined }, base: string): PlayFile | undefined {
  const type = (a.type ?? "").split(";")[0]?.trim().toLowerCase() ?? "", url = a.url?.trim() ? absolute(a.url, base) : undefined, path = url?.replace(/[?#].*$/, "") ?? "";
  if (!url) return undefined;
  const vague = !type || type === "application/octet-stream" || type === "binary/octet-stream";
  const kind = type.startsWith("audio/") || (vague && (a.medium === "audio" || SOUND.test(path))) ? "hear" : type.startsWith("video/") || (vague && (a.medium === "video" || VIDEO.test(path))) ? "watch" : undefined;
  if (!kind) return undefined;
  const seconds = secondsOf(a.lasts);
  return { kind, url, ...(seconds !== undefined ? { seconds } : {}) };
}

/** Said aloud, a text takes a minute for about 150 words. Notes about a recording have far fewer; a text that was read out has not. */
const SAID_A_MINUTE = 100;
/** Words of a text that can be an article: beside a recording whose length is known, and otherwise. */
const ARTICLE_FROM = 150, ARTICLE_UNSURE = 400;
const isArticle = (words: number, seconds: number | undefined, sure: boolean): boolean =>
  words >= (sure && seconds !== undefined ? ARTICLE_FROM : ARTICLE_UNSURE) && (seconds === undefined || words >= (seconds / 60) * SAID_A_MINUTE);

/** What there is to play, or undefined for an article. `url` is the page of the post, `words` how long its text is. */
export function decide(h: PlaysHint, post: { url: string; words: () => number }): Plays | undefined {
  const file = h.files[0], seconds = h.seconds ?? h.files.find((f) => f.seconds !== undefined)?.seconds;
  if (!h.page && !file) return undefined;
  if (h.page !== "video" && h.episode === undefined && isArticle(post.words(), seconds, !h.page)) return undefined;
  const kind = h.page ? "watch" : (file as PlayFile).kind;
  // A video is watched on its page, where its site shows it; a file that is attached to a post is opened itself, because the page of an
  // episode is often only the page of the show.
  const url = h.page || !file?.own ? post.url || file?.url : file.url;
  if (!url) return undefined;
  return { kind, url, ...(seconds !== undefined ? { seconds } : {}), ...(h.picture ? { picture: h.picture } : {}), ...(h.episode !== undefined ? { episode: h.episode, ...(h.season !== undefined ? { season: h.season } : {}) } : {}) };
}

/** The same thing in what is kept and in what a site says now? */
export const samePlays = (a: Plays | undefined, b: Plays | undefined): boolean =>
  a === b || (!!a && !!b && (["kind", "url", "seconds", "picture", "episode", "season"] as const).every((k) => a[k] === b[k]));
