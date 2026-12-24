// What the Browser tells Recipes when the person bookmarks a page or saves one to Read later. A routine can wait for these (apps/recipes/src/events.ts reads them, field by field, again).
//
// Only what the person did themselves, never in a private tab, and only where the thing is and what it is called: an address
// without a name or password in it, a title, a folder. Nothing of what the page says. Pure.
import { isWebUrl } from "./url";

export interface Happened { event: "browser.bookmarked" | "browser.readlater.saved"; payload: Record<string, string> }

const text = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
const filled = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v));

/** The address without the user name and password one can carry. "" for one that is no web page, or too long to be one. (The worker has no `URL`.) */
export function plainAddress(url: string): string {
  const m = isWebUrl(url) && url.length <= 2000 ? /^([a-z]+:\/\/)([^/?#\\]*)([\s\S]*)$/i.exec(url) : null;
  return m ? `${m[1]}${(m[2] ?? "").replace(/^.*@/, "")}${m[3]}` : "";
}

export function pageBookmarked(p: { url: string; title: string; folder?: string | null; private?: boolean }): Happened | null {
  const url = p.private ? "" : plainAddress(p.url);
  return url ? { event: "browser.bookmarked", payload: filled({ url, title: text(p.title, 200), folder: text(p.folder, 100) }) } : null;
}
export function pageSavedForLater(p: { url: string; title: string; private?: boolean }): Happened | null {
  const url = p.private ? "" : plainAddress(p.url);
  return url ? { event: "browser.readlater.saved", payload: filled({ url, title: text(p.title, 200) }) } : null;
}
