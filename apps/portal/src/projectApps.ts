// The way from a project, or a workspace, into the apps that work in it ("Open in" on its Home): which apps, and in what order.
// Pure: sections/ProjectApps.tsx reads what is installed there, draws and opens.
import { appWords } from "@mini/types/itemDiscussion";
import type { AppHere, Place } from "./itemDiscussions";
import type { TeamItem } from "./teamItems";
import { plural } from "./util";

/** Apps before "More". */
export const APPS_LIMIT = 5;
/** Letters of their names that fit beside "Open in" and "More" on one line of the project's sheet (480 px of it). */
const ROW_LETTERS = 32;

/**
 * Mini's own work apps whose first view shows the project it is opened in, in the order for a project that has nothing in them yet.
 * Decided by reading each app: it takes the project from its context (`mini.collab.scope()`, or the context itself) and keeps the
 * team's own things there (notes, boards, events, the team's files, sessions, chats, reviews, recipes, code comments).
 * Left out: Board, which has the button beside "Next up"; the apps for a person's own life (`audience: "person"`), Trips and Shared
 * costs, which also have a team side; and tools whose first view is not about the project (Browser, Terminal, Builder, Voice, Dashboard).
 * What the team keeps in one of those is still one press away in "What we are working from".
 */
export const PROJECT_APPS: readonly string[] = ["notes", "canvas", "schedule", "files", "agent", "creative", "checkin", "reader", "recipes", "editor"].map((a) => `dev.mini.${a}`);

/** Check-ins posts to a project. In a workspace alone it shows only what is kept on this device, which is nothing of the team's. */
const PROJECT_ONLY: readonly string[] = ["dev.mini.checkin"];

export interface ProjectApp { id: string; name: string; view: string; /** Things the team keeps or discusses in it here. */ count: number }

/** Those of them that are on in the project or workspace: the ones with the most of the team's things first, then the order above. */
export function projectApps(apps: ReadonlyMap<string, AppHere>, items: readonly Pick<TeamItem, "app">[], where: Place["kind"] = "project"): ProjectApp[] {
  const count = new Map<string, number>();
  for (const i of items) count.set(i.app, (count.get(i.app) ?? 0) + 1);
  return PROJECT_APPS.flatMap((id): ProjectApp[] => {
    const here = apps.get(id);
    return here?.on && (where === "project" || !PROJECT_ONLY.includes(id)) ? [{ id, name: here.name || appWords(id), view: here.view ?? "main", count: count.get(id) ?? 0 }] : [];
  }).sort((a, b) => b.count - a.count);
}

/** The ones shown before "More": five, or fewer when their names are long, so that the row stays one line high in the sheet. */
export function firstApps(apps: readonly ProjectApp[]): readonly ProjectApp[] {
  let n = 0;
  for (let letters = 0; n < Math.min(APPS_LIMIT, apps.length); n++) {
    letters += apps[n]?.name.length ?? 0;
    if (n && letters > ROW_LETTERS) break;
  }
  return apps.slice(0, n);
}

/** What its button is called for someone who does not see the row: "Open Notes, 3 items". */
export const appLabel = (a: Pick<ProjectApp, "name" | "count">): string => `Open ${a.name}${a.count ? `, ${plural(a.count, "item")}` : ""}`;
