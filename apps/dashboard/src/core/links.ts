// The Quick links widget's list: reading a web address the way people type it, naming a link nobody named, and saying which
// row is not finished instead of dropping it. Pure; the editor is ui/LinksEditor.tsx.
import type { QuickLink } from "./builtins";

/** The pages of Mini itself that a link may open, by the words a person sees. */
export const CORE_PAGES = [["library", "Library"], ["requests", "Requests"], ["activity", "Activity"], ["map", "Map"], ["settings", "Settings"], ["vault", "Vault"]] as const;

/** A web address as people type it ("example.com", "localhost:3000/x") made whole; null for anything that is not one. */
export function webAddress(text: string): string | null {
  const t = text.trim();
  if (!t || /\s/.test(t)) return null;
  const whole = /^[a-z][a-z\d+.-]*:\/\//i.test(t);
  let url: URL;
  try { url = new URL(whole ? t : `${/^localhost\b/i.test(t) ? "http" : "https"}://${t}`); } catch { return null; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (!whole && url.username) return null; // an email address
  // One word alone is not an address, unless it is this computer or a server named with its port or its https://.
  return whole || url.hostname.includes(".") || url.hostname === "localhost" || url.hostname.startsWith("[") || url.port ? url.href : null;
}

/** What a site is called when the person gave its link no title: its address without the "www.". */
export function siteName(address: string): string {
  try { return new URL(address).hostname.replace(/^www\./, ""); } catch { return ""; }
}

const PAGE_ICON: Record<string, string> = { library: "grid", requests: "bell", activity: "history", map: "map", settings: "gear" };
const APP_ICON: Record<string, string> = {
  "dev.mini.agent": "agent", "dev.mini.notes": "note", "dev.mini.files": "folder", "dev.mini.terminal": "term", "dev.mini.editor": "code",
  "dev.mini.teamboard": "kanban", "dev.mini.schedule": "cal", "dev.mini.reader": "book", "dev.mini.browser": "globe",
};
/** The icon of a link nobody chose one for. */
export const linkIcon = (l: QuickLink): string =>
  l.icon ?? (l.url !== undefined ? "globe" : (l.app === "core" ? PAGE_ICON[l.view ?? ""] : APP_ICON[l.app ?? ""]) ?? "star");

/** A new row: a web address, still empty. */
export const newLink = (id: string): QuickLink => ({ id, title: "", url: "" });
/** A row the person added and left alone. */
const untouched = (l: QuickLink) => l.url !== undefined && !l.title.trim() && !l.url.replace(/^https?:\/\/$/i, "").trim();

export const ADDRESS_WANTED = "Type a web address, like example.com.";

/**
 * The list as it is saved: addresses made whole, links without a title named after what they open, rows left empty dropped.
 * `errors` names the rows that can't be saved yet; nothing the person wrote is dropped without a word.
 */
export function finishLinks(links: QuickLink[], nameOf: (l: QuickLink) => string): { links: QuickLink[]; errors: Record<string, string> } {
  const out: QuickLink[] = [], errors: Record<string, string> = {};
  for (const l of links) {
    if (untouched(l)) continue;
    const icon = linkIcon(l), title = l.title.trim();
    if (l.url === undefined) { if (l.app) out.push({ ...l, icon, title: title || nameOf(l) }); continue; }
    const url = webAddress(l.url);
    if (url) out.push({ ...l, icon, url, title: title || siteName(url) }); else errors[l.id] = ADDRESS_WANTED;
  }
  return { links: out, errors };
}

/**
 * The list to save when it was changed elsewhere while the editor was open: `mine` as the person left it, `was` as it was opened, `now` as
 * it stands. What came or went there does so here, but for a link the person changed, which stays as they have it.
 */
export function mergeLinks(was: readonly QuickLink[], mine: readonly QuickLink[], now: readonly QuickLink[]): QuickLink[] {
  const text = (l: QuickLink | undefined) => l && JSON.stringify([l.title, l.url, l.app, l.view]), by = (list: readonly QuickLink[]) => new Map(list.map((l) => [l.id, l]));
  const old = by(was), there = by(now), here = by(mine);
  const kept = mine.flatMap((l) => { const o = old.get(l.id), n = there.get(l.id); return !o || text(l) !== text(o) ? [l] : n ? [n] : []; });
  return [...kept, ...now.filter((l) => !old.has(l.id) && !here.has(l.id))];
}

/** Move one link a place up (-1) or down (1). The same list when it is at the end already. */
export function moveLink(links: QuickLink[], id: string, by: 1 | -1): QuickLink[] {
  const from = links.findIndex((l) => l.id === id), to = from + by;
  const one = links[from];
  if (!one || to < 0 || to >= links.length) return links;
  const rest = links.filter((l) => l !== one);
  return [...rest.slice(0, to), one, ...rest.slice(to)];
}
