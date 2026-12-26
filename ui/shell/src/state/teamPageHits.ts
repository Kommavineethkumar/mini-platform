// The pages the workspace shares in the Browser, in the launcher's search (crossSearch.ts `searchWorkspace`): read through the
// Browser's own read-only action, from the copy of the team's list that this device keeps. Pure.
import type { CrossHit } from "./crossSearch";
import { findKindly } from "./words";

export const TEAM_PAGES = "browser.team.pages.v1";

type Row = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v.replace(/[\s\p{Cc}]+/gu, " ").trim() : "");
const words = (v: unknown): string => (Array.isArray(v) ? v.map(str).filter(Boolean).join(" ") : "");
/** A teammate wrote these words, so only an ordinary web page ever becomes a row. */
const hostOf = (url: string): string | null => {
  try { const u = new URL(url); return u.protocol === "https:" || u.protocol === "http:" ? u.hostname.replace(/^www\./, "") : null; } catch { return null; }
};
const clip = (s: string, n = 90): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** What a teammate said of it when they shared it, or else who did. */
function said(p: Row): string {
  const by = str(p.sharedBy), why = str(p.why);
  if (!why) return by ? `Shared by ${by}` : "";
  return by ? `${by === "you" ? "You" : by}: ${clip(why)}` : clip(why);
}

const pagesOf = (out: unknown): { p: Row; url: string; host: string }[] => {
  const list = (out as Row | null | undefined)?.pages;
  return (Array.isArray(list) ? list as unknown[] : []).flatMap((x) => {
    if (!x || typeof x !== "object") return [];
    const url = typeof (x as Row).url === "string" ? (x as Row).url as string : "", host = hostOf(url);
    return host === null ? [] : [{ p: x as Row, url, host }];
  });
};

/** Found by its title, its address, why it was shared, who shared it, its tab group or its short name; the best titles first. */
export function hitsFromTeamPages(out: unknown, q: string, appId: string, max = 5): CrossHit[] {
  return findKindly(pagesOf(out), q, ({ p, url }) => [p.title, url, p.why, p.sharedBy, words(p.groups), words(p.shortLinks)], ({ p, url }) => str(p.title) || url).slice(0, max)
    .map(({ x: { p, url, host }, close }) => ({
      ...(close ? { close } : {}), id: `teampage:${appId}:${url}`, kind: "teampage" as const, title: str(p.title) || url,
      sub: [host, said(p)].filter(Boolean).join(" · "), url, appId,
    }));
}

/** Is the page still among what the team shares? */
export const stillShared = (out: unknown, url: string): boolean => pagesOf(out).some((x) => x.url === url);
