// The home page while the window is in a project (labs.projects, docs/design/home.md): which rows of "Right now" are the project's,
// and its things as cards, one per app. Pure: no signals, no DOM, no storage. The project is state/projects.ts, the rows of
// "Right now" are state/home.ts. A thing whose row is private or hidden now is left out, and is not counted.
import { entryTitle, type NowRow } from "./home";
import { leading, newsFirst, NO_VISIT, type Visit } from "./homeVisit";
import { appColor, heldBy, holds, itemKey, shelvesOf, type Held, type Project } from "./projects";
import { keyOf, timeOf, type SbEntry } from "./sidebarModel";

type Things = Pick<Project, "items">;

/** Is this row work of the project: it holds the row, or the chat the run belongs to. */
export const isWorkOf = (p: Things, e: SbEntry): boolean =>
  holds(p, e) || (e.kind === "run" && !!e.parentId && p.items.some((i) => itemKey(i) === keyOf({ appId: e.appId, id: e.parentId ?? "" })));

/**
 * The rows of "Right now" for a project, and how many were left out. A request always stays: it waits on the person wherever
 * they are.
 */
export function projectNow(p: Things, rows: readonly NowRow[]): { rows: NowRow[]; outside: number } {
  const kept = rows.filter((r) => r.kind === "request" || isWorkOf(p, r.entry));
  return { rows: kept, outside: rows.length - kept.length };
}
/** What the control at the end of "Right now" says. */
export const outsideWords = (outside: number, shown: number): string => `${outside}${shown ? " more" : ""} outside this project`;

/** One app's things in the project. */
export interface ProjectCard {
  appId: string;
  name: string;
  color: string;
  /** What was news when the person came in, then the rest, each in the order the sidebar has them. */
  held: Held[];
  /** This app's part of the project, 0 to 1: the length of the card's band. */
  share: number;
  /** The app with the most things: its card is the large one. */
  wide: boolean;
  /** Rows in sight before "Show more". */
  shown: number;
}
export const WIDE_ROWS = 5;
export const CARD_ROWS = 3;

/** The cards, the app with the most things first, then by name. Nothing that was news is behind "Show more". */
export function projectCards(p: Things, entries: readonly SbEntry[], appName: (appId: string) => string, visit: Visit = NO_VISIT): ProjectCard[] {
  const held = heldBy(p, entries).filter((h) => !h.live?.private && !h.live?.redacted);
  return shelvesOf(held, entries)
    .map((s) => ({ ...s, name: appName(s.appId) }))
    .sort((a, b) => b.held.length - a.held.length || a.name.localeCompare(b.name))
    .map((s, i) => ({ ...s, held: newsFirst(visit, s.held), color: appColor(s.appId), share: s.held.length / held.length, wide: i === 0, shown: Math.max(leading(visit, s.held), i === 0 ? WIDE_ROWS : CARD_ROWS) }));
}

/** What a thing is called: as its app names it now, else as it was when last seen. */
export const heldTitle = (h: Held): string => (h.live && entryTitle(h.live)) || h.item.title;
/**
 * Where a thing is: open in Mini now, or when it was last used, when its app says. A listed page is an open tab; any other app
 * lists things that are not open too, and marks the one that is.
 */
export function heldWhen(h: Held): "open" | number | null {
  if (!h.live) return null;
  return h.live.kind === "tab" || h.live.state?.active || h.live.selected ? "open" : timeOf(h.live) ?? null;
}

/** The project's own of these apps first, in its order, then the rest as they were. */
export function ownFirst<T extends { id: string }>(apps: readonly T[], own: readonly string[]): T[] {
  const place = new Map(own.map((id, i) => [id, i] as const));
  return [...apps.filter((a) => place.has(a.id)).sort((a, b) => (place.get(a.id) ?? 0) - (place.get(b.id) ?? 0)), ...apps.filter((a) => !place.has(a.id))];
}
