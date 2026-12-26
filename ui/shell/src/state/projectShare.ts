// Sharing one thing of a project with the team (labs.projects; docs/design/projects.md, "Sharing"): the pure part. What can be shared,
// the words that are sent, and what the team's Portal answers. A shared thing is one of Portal's shared snapshots in the team's project,
// so who can open it, how long it lasts and who can stop it are Portal's own rules. Nothing here sends anything; projectShareStore.ts does.
import * as MINI from "@mini/types/appIds";
import { pageUrl, type Project, type ProjectItem } from "./projects";

export const NOTES_APP = MINI.notes;
/** The Browser's words for a link sent to a teammate (apps/browser/src/core/share.ts `teammateShare`), so both read the same. */
const LINK_WORDS = "Link to a live page (not a copy): ";
const MAX_TITLE = 120;
/** A link is short. Anything longer is read when it is opened, not to draw a row. */
export const PEEK_BYTES = 4096;
export const SHARE_DAYS = [30, 90, 365] as const;
export type ShareDays = (typeof SHARE_DAYS)[number];

/** One thing the team has in a project. Its title and who shared it come from another person's Mini: words to show, nothing more. */
export interface TeamShare { id: string; title: string; by: string; mine: boolean; at: number; until?: number; bytes: number }
export type ShareBody = { kind: "page"; url: string } | { kind: "note"; text: string };

/** Ids in the workspace list can carry their account in front. Portal wants its own. */
export const bareId = (id: string): string => id.slice(id.lastIndexOf("/") + 1);
const line = (v: unknown, max: number): string => {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control and direction marks in a teammate's title would redraw the row
  const t = (typeof v === "string" ? v : "").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069]/g, " ").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};
const time = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);

/** What of a thing the team could open: a page as its address, a note as a copy. Anything else opens only for the person who has it. */
export function shareKind(i: Pick<ProjectItem, "appId" | "kind" | "url">): "page" | "note" | null {
  if (i.kind === "tab") return pageUrl(i.url) ? "page" : null;
  return i.appId === NOTES_APP && i.kind === "item" ? "note" : null;
}
export const pageBody = (url: string): string => `${LINK_WORDS}${url}`;
/** What was shared, from its content. Only a web address with no sign-in in it is a page; all else is shown as words. */
export function parseBody(content: unknown): ShareBody {
  const text = typeof content === "string" ? content : "";
  if (text.startsWith(LINK_WORDS)) {
    const url = pageUrl(text.slice(LINK_WORDS.length).split(/\s/, 1)[0]);
    if (url) return { kind: "page", url };
  }
  return { kind: "note", text };
}

/** Portal's list, newest first. Rows that don't read, that are for another project or that have ended are left out. */
export function parseShares(v: unknown, project: string, me: string, now: number): TeamShare[] {
  const list = (v as { snapshots?: unknown } | null)?.snapshots;
  if (!Array.isArray(list)) return [];
  return list.flatMap((x): TeamShare[] => {
    const o = (x ?? {}) as Record<string, unknown>, by = (o.createdBy ?? {}) as Record<string, unknown>;
    const at = time(o.createdAt), until = time(o.expiresAt);
    if (typeof o.id !== "string" || !o.id || o.kind !== "note" || o.projectId !== project || !at || o.revokedAt || (until && until <= now)) return [];
    return [{ id: o.id, title: line(o.title, MAX_TITLE) || "Untitled", by: line(by.name, 60) || "Someone who left", mine: !!me && by.id === me, at, ...(until ? { until } : {}), bytes: time(o.bytes) ?? 0 }];
  }).sort((a, b) => b.at - a.at);
}

/** What the person has shared of `i` already: the one it was noted under, or for a page one with the same address. */
export function shareOf(i: Pick<ProjectItem, "url" | "kind" | "shareId">, list: readonly TeamShare[], bodies: ReadonlyMap<string, ShareBody>): TeamShare | undefined {
  const page = i.kind === "tab" ? pageUrl(i.url) : undefined;
  return list.find((s) => {
    if (!s.mine) return false;
    if (!page) return s.id === i.shareId;
    const b = bodies.get(s.id);
    return b?.kind === "page" && b.url === page;
  });
}
/** The person's own things of `p` the team can open. */
export const sharedItems = (p: Pick<Project, "items">, list: readonly TeamShare[], bodies: ReadonlyMap<string, ShareBody>): ProjectItem[] => p.items.filter((i) => shareOf(i, list, bodies));
