// What the "Agent storage" view and the site figures say about one site's agent storage. Pure words and numbers: reading and
// changing what is kept is agentStorage.ts, and the screen is ui/AgentStorage.tsx.
import { storeBytes, type AgentSiteStore, type AgentStorageScope } from "../agentStorage";
import { sizeWords } from "./xray";

/** One entry as the view lists it. */
export interface AgentRow {
  /** Steady across reads, so a list keeps its place while something else changes: the scope, the page and the key. */
  id: string;
  key: string;
  scope: AgentStorageScope;
  /** The page's path for an entry kept for one page; "" for the whole site. */
  path: string;
  /** "Whole site" or "This page" in plain words. */
  scopeWords: string;
  bytes: number;
  /** When it was saved (milliseconds). */
  at: number;
  /** A readable start of the value. */
  preview: string;
}

export const PREVIEW_MAX = 160;
const encoder = new TextEncoder();
const bytesOf = (v: unknown): number => encoder.encode(JSON.stringify(v) ?? "").length;

/** A readable start of a value: text as it is, anything else as compact JSON; one line, cut with "…" when long. */
export function previewOf(value: unknown): string {
  const text = typeof value === "string" ? value : (JSON.stringify(value) ?? "");
  const line = text.replace(/\s+/g, " ").trim();
  if (!line) return typeof value === "string" ? "(empty text)" : "(empty)";
  return line.length > PREVIEW_MAX ? `${line.slice(0, PREVIEW_MAX - 1)}…` : line;
}

/** The site's entries, whole-site ones first, then each page's by path, each group by key. */
export function rowsOf(store: AgentSiteStore): AgentRow[] {
  const rows: AgentRow[] = [];
  const add = (scope: AgentStorageScope, path: string, entries: AgentSiteStore["site"]) => {
    for (const [key, e] of Object.entries(entries).sort(([a], [b]) => a.localeCompare(b))) {
      rows.push({ id: `${scope}\n${path}\n${key}`, key, scope, path, scopeWords: scope === "site" ? "Whole site" : "This page", bytes: bytesOf(e.value), at: e.at, preview: previewOf(e.value) });
    }
  };
  add("site", "", store.site);
  for (const [path, entries] of Object.entries(store.pages).sort(([a], [b]) => a.localeCompare(b))) add("page", path, entries);
  return rows;
}

/** The figure the site is held to: what is saved, counted the way the limit counts it. */
export const storeBytesOf = (store: AgentSiteStore): number => storeBytes(store);

/** How many entries the site has, pages included. */
export const entryCount = (store: AgentSiteStore): number => Object.keys(store.site).length + Object.values(store.pages).reduce((n, e) => n + Object.keys(e).length, 0);

/** "3 kB of 512 kB used". */
export const usageWords = (bytes: number, limit: number): string => `${sizeWords(bytes)} of ${sizeWords(limit)} used`;

/** The line in "Kept on this device" and in Site information, as its own named figure beside the engine's own. */
export const agentStorageLine = (bytes: number, entries: number): string => `Agent storage: ${sizeWords(bytes)} (${entries} ${entries === 1 ? "entry" : "entries"})`;

/** When something was saved, in plain words, against `now`. */
export function savedWords(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} ${m === 1 ? "minute" : "minutes"} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} ${h === 1 ? "hour" : "hours"} ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} ${d === 1 ? "day" : "days"} ago`;
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** What the view is about: a web site (with its name for the title and the page's path), or why there is nothing to show. */
export type AgentSite = { kind: "site"; origin: string; host: string; path: string } | { kind: "private" } | { kind: "not-web" };

/** The site a tab is on. A private tab keeps nothing, and a tab that is not on a web page has no site. */
export function agentSiteOf(tab: { url: string; private?: boolean } | null | undefined): AgentSite {
  if (!tab) return { kind: "not-web" };
  if (tab.private) return { kind: "private" };
  let u: URL;
  try { u = new URL(tab.url); } catch { return { kind: "not-web" }; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { kind: "not-web" };
  return { kind: "site", origin: u.origin, host: u.host, path: u.pathname || "/" };
}

export const AGENT_PRIVATE_NOTE = "Private tabs keep nothing in agent storage, so there is nothing to show here.";
export const AGENT_NOT_WEB_NOTE = "Agent storage belongs to a web site. Open a web page to see what agents have saved for it.";
export const AGENT_EMPTY_NOTE = "Nothing is saved for this site yet. When an agent saves a note here, it shows up on this list.";
export const AGENT_READ_FAILED = "Couldn't read what agents saved for this site.";
export const AGENT_STALE_NOTE = "Couldn't check for newer changes, so this list may be out of date.";

/** Where an entry applies, in plain words: "Whole site", or "This page (/cart)". */
export const rowScopeWords = (r: Pick<AgentRow, "scope" | "path" | "scopeWords">): string => (r.scope === "page" ? `${r.scopeWords} (${r.path})` : r.scopeWords);
