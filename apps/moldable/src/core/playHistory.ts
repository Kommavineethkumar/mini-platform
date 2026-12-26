// The scripts run in Play, newest first, so one replaced by the next is not lost (storage.kv `play:history`).
import type { Page } from "./notebook";
import { newPage, newSnippet } from "./notebook";

export const HISTORY_KEPT = 20;
/** How many Play's menu lists. */
export const HISTORY_SHOWN = 6;
/** A longer script is not kept: the list is read whole each time Play opens. */
const LONGEST = 20_000;

export const readHistory = (v: unknown): string[] =>
  (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === "string" && !!x.trim() && x.length <= LONGEST).slice(0, HISTORY_KEPT);

/** `source` moves to the front; the same script is listed once. */
export const remember = (list: readonly string[], source: string): string[] =>
  readHistory([source, ...list.filter((x) => x.trim() !== source.trim())]);

/** The earlier scripts to offer beside the one in the editor. */
export const earlier = (list: readonly string[], now: string): string[] => list.filter((x) => x.trim() !== now.trim()).slice(0, HISTORY_SHOWN);

/** What a script is called in a list: its first line that says something, without the comment marks. */
export function scriptTitle(source: string): string {
  for (const line of source.split("\n")) {
    const text = line.replace(/^\s*(\/\/+|\/\*+|\*+\/?)\s*/, "").replace(/\s*\*\/\s*$/, "").trim();
    if (/[\p{L}\p{N}]/u.test(text)) return text.length > 48 ? `${text.slice(0, 47).trimEnd()}…` : text;
  }
  return "Script";
}

/** A new notebook page that holds the script, under a name no page has yet. */
export function pageFromScript(pages: readonly Pick<Page, "title">[], source: string): Page {
  const base = scriptTitle(source);
  const taken = (t: string) => pages.some((p) => p.title.trim().toLowerCase() === t.toLowerCase());
  let title = base;
  for (let n = 2; taken(title); n++) title = `${base} ${n}`;
  return { ...newPage(title), snippets: [newSnippet("script", source)] };
}
