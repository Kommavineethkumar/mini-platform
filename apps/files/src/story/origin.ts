// About this file (Labs): the small record kept on this device of where a file came from: the page it was saved from, the file it was
// made from, the names it had. One record for each file, under its path, so it goes along when the file moves (worker.ts `retrackAll`).
// Titles come from web pages and paths from the disk, so what is read back is checked again. Pure.
import { contentHash } from "../core";

export const STORY_KEY = "labsFileStory";
export const ORIGIN_PREFIX = "origin:";
export const originKey = (path: string) => ORIGIN_PREFIX + contentHash(path);
/** Past this many the oldest are forgotten. */
export const MOST_ORIGINS = 1500;

/** How Files, or an app through Files, made it from another file. */
export const MADE = ["copy", "keep", "ready", "edit", "pages", "photos", "unpack", "pack"] as const;
export type Made = (typeof MADE)[number];
export interface Origin {
  path: string;
  /** When it came to be here; not known for one that only had another name before. */
  at?: number;
  url?: string; title?: string;
  /** The app that put it here, or "agent". */
  by?: string;
  how?: Made; of?: string[]; /** How many more it was made from. */ more?: number;
  /** Its size then, which tells whether it is still the same. */
  size?: number;
  was?: { path: string; until: number }[];
}
const FROM = 4, NAMES = 4;

/** One line of words, without what cannot be seen or turns text around. */
export function plain(value: unknown, max = 200): string {
  if (typeof value !== "string") return "";
  const one = value.slice(0, max * 8).replace(/[\p{Cc}\p{Zl}\p{Zp}\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/gu, " ").replace(/\s+/g, " ").trim(), all = [...one];
  return all.length > max ? `${all.slice(0, max - 1).join("").trimEnd()}…` : one;
}
/** A web address, and nothing else: no script, no file, no name or password in it. The worker has no `URL`. */
export function webAddress(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2048 || /[\s\p{Cc}\\<>"]/u.test(value)) return undefined;
  const parts = /^(https?):\/\/(?:[^/?#]*@)?([^/?#@]+)([^#]*)/i.exec(value);
  return parts?.[2] && /^(\[[0-9a-f:.]+\]|[\p{L}\p{N}](?:[\p{L}\p{N}.-]*[\p{L}\p{N}])?)(:\d{1,5})?$/iu.test(parts[2]) ? `${parts[1]?.toLowerCase()}://${parts[2]}${parts[3]}` : undefined;
}
export const siteOf = (url: string) => (/^https?:\/\/([^/?#]+)/i.exec(url)?.[1] ?? "").replace(/^www\./i, "").toLowerCase();

const pathOf = (value: unknown): string | undefined => (typeof value === "string" && value && value.length <= 4096 && !/\p{Cc}/u.test(value) && !value.startsWith("/") && !value.split("/").includes("..") ? value : undefined);
const time = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0 && value < 8.64e15;

export function readOrigin(value: unknown): Origin | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>, path = pathOf(v.path);
  if (!path) return null;
  const url = webAddress(v.url), title = plain(v.title), of = (Array.isArray(v.of) ? v.of : []).flatMap((p) => pathOf(p) ?? []).slice(0, FROM), how = MADE.find((made) => made === v.how);
  const was = (Array.isArray(v.was) ? v.was : []).flatMap((w: { path?: unknown; until?: unknown } | null) => { const p = pathOf(w?.path); return p && time(w?.until) ? [{ path: p, until: w.until }] : []; }).slice(-NAMES);
  return {
    path, ...(time(v.at) ? { at: v.at } : {}), ...(url ? { url } : {}), ...(url && title ? { title } : {}), ...(typeof v.by === "string" && /^[a-z0-9.-]{1,100}$/i.test(v.by) ? { by: v.by } : {}),
    ...(how && of.length ? { how, of } : {}), ...(typeof v.more === "number" && Number.isSafeInteger(v.more) && v.more > 0 ? { more: v.more } : {}),
    ...(typeof v.size === "number" && Number.isSafeInteger(v.size) && v.size >= 0 ? { size: v.size } : {}), ...(was.length ? { was } : {}),
  };
}

/** A record for something made from other files. */
export const madeFrom = (path: string, how: Made, of: readonly string[], at: number, size?: number): Origin =>
  ({ path, at, how, of: of.slice(0, FROM), ...(of.length > FROM ? { more: of.length - FROM } : {}), ...(size === undefined ? {} : { size }) });

/** The record after a move: under its new path, with the files it was made from where they are now. The same object when nothing in it changed. */
export function followed(origin: Origin, moved: (path: string) => string): Origin {
  const path = moved(origin.path), of = origin.of?.map(moved);
  return path === origin.path && !of?.some((p, i) => p !== origin.of?.[i]) ? origin : { ...origin, path, ...(of ? { of } : {}) };
}
/** The record of a file that a person renamed or moved, with the name it had. Back under an older name, that name is no longer an old one. */
export function renamed(origin: Origin | null, from: string, to: string, now: number): Origin | null {
  const { was = [], ...rest } = origin ?? { path: to }, names = [...was, { path: from, until: now }].filter((w) => w.path !== to).slice(-NAMES), next = { ...rest, path: to, ...(names.length ? { was: names } : {}) };
  return next.at || next.was ? next : null;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const unmark = (text: string) => text.replace(/\u200b/g, "").replace(/\\([\\`*_[\]<>|~#!])/g, "$1");
/** What "Save what's on this page" wrote beside the files it saved (the Browser's collect/note.ts): for the file `name`, the page and the day. It is known from before Files kept records. */
export function savedNote(text: string, name: string): { url: string; title: string; at: number; said: string } | null {
  if (!/^Saved from \[/m.test(text)) return null;
  let page: { url: string; title: string; at: number } | null = null, day = 0;
  // In the order used where it was saved: "24 December 2026" or "December 24, 2026".
  const dayOf = (words: string | undefined) => { const m = /^(?:(\d{1,2}) ([a-z]+)|([a-z]+) (\d{1,2}),) (\d{4})$/i.exec(words ?? ""), month = MONTHS.indexOf((m?.[2] ?? m?.[3] ?? "").toLowerCase()); return m && month >= 0 ? new Date(Number(m[5]), month, Number(m[1] ?? m[4]), 12).getTime() : 0; };
  for (const line of text.split("\n").slice(0, 5000)) {
    const added = /^## Added on (.{6,40})$/.exec(line);
    if (added) { day = dayOf(added[1]); page = null; continue; }
    const from = /^(?:Saved from|From) \[((?:\\.|[^\]\\])*)\]\(([^\s()]+)\) \([^()]*\)(?: on (.{6,40}))?\.$/.exec(line);
    if (from) { const url = webAddress(from[2]), at = dayOf(from[3]) || day; page = url && at ? { url, title: plain(unmark(from[1] ?? "")), at } : null; continue; }
    const cell = /^\| ((?:\\.|[^|\\])*) \| ((?:\\.|[^|\\])*) \|/.exec(line);
    if (page && cell && unmark(cell[1] ?? "").trim() === name) return { ...page, said: plain(unmark(cell[2] ?? "")) };
  }
  return null;
}
