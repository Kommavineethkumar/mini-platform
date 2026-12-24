// "Keep pages I open here" (labs.projects; docs/design/projects.md), the pure part: which page may go in the project by itself, and when. A
// thing is never put in a project by itself unless the person turned this on for that project, and then only a page they opened in the
// Browser themselves while they are in it, once they have stayed on it. frame/projectKeepFrames.ts has the clock and the Browser's word.
import { canHold, holds, isPrivateTab, pageUrl, type Project } from "./projects";
import type { SbEntry } from "./sidebarModel";

/** How long a page is in front, without a break and at one address, before it goes in. A page that is only passed through does not. */
export const KEEP_AFTER_MS = 10_000;

export interface Visit {
  /** The Browser's tabs it said the person opened there since they came in. */
  opened: ReadonlySet<string>;
  /** Taken out, or turned down, in this visit. */
  refused(e: SbEntry): boolean;
}

/**
 * The page that is being stayed on, as one word for its tab and address, or null when what is in front may not go in: another app's
 * thing, a tab the person did not open themselves in this visit, a private or an agent's tab, one that came from another app, one that
 * is in already, and one they took out.
 */
export function stayingOn(p: Pick<Project, "items" | "keep">, front: SbEntry | undefined, browser: string, v: Visit): string | null {
  if (!p.keep || !front || front.appId !== browser || front.kind !== "tab" || !v.opened.has(front.id)) return null;
  if (isPrivateTab(front) || front.state?.agent || !canHold(front)) return null;
  if (front.from?.some((f) => f.rel === "found" || (!!f.appId && f.appId !== browser))) return null;
  return holds(p, front) || v.refused(front) ? null : `${front.id} ${pageUrl(front.url)}`;
}

export interface Stay { on: string; at: number }
/** The clock: it starts when a page comes in front, goes on while the same one is, and stops for anything else. `left` 0: it goes in now. */
export function stay(was: Stay | null, on: string | null, now: number): { stay: Stay | null; left: number } {
  if (!on) return { stay: null, left: Number.POSITIVE_INFINITY };
  const at = was?.on === on ? was.at : now;
  return { stay: { on, at }, left: Math.max(0, at + KEEP_AFTER_MS - now) };
}
