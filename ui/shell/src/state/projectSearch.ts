// Finding things that are not open for a project (labs.projects): the workspace search the palette uses, and each app's own read-only
// search action, asked as the person. What comes back as something a project can point at.
import { openItemId } from "@mini/sdk/openItems";
import type { CrossHit, CrossKind } from "./crossSearch";
import { EDITOR_APP, FILES_APP, hasItem, OPEN_PREFIX, pageUrl, READER_APP, SCHEDULE_APP, type Project, type ProjectItem } from "./projects";

/** The kinds asked for. Tabs are left out: the open ones are listed already. */
export const FIND_KINDS: ReadonlySet<CrossKind> = new Set(["note", "chat", "file", "document", "recent", "task", "bookmark", "teampage", "history"]);

/** With "Events in projects" (Labs) on, events too. */
export const FIND_WITH_EVENTS: ReadonlySet<CrossKind> = new Set([...FIND_KINDS, "event"]);

/** Where the search looked: a team's workspace, and which of its projects. An event is kept with it (state/projects.ts `place`). */
export interface FoundIn { account?: string; project?: string }
/** The id a project knows an event by: in a team's workspace one that only the person can see is marked, as Schedule itself marks it. */
const eventItem = (h: CrossHit, at: FoundIn): Pick<ProjectItem, "id" | "kind" | "place"> | null => {
  if (!h.ref) return null;
  const mine = !!at.account && h.facts?.private === true;
  return { id: `${mine ? "me:" : ""}${h.ref}`, kind: "item", ...(at.account && at.project && !mine ? { place: at.project } : {}) };
};

/** What a project keeps for a hit, or null for one it can't point at. Its id is the one the app's own row has. */
export function itemOfHit(h: CrossHit, now: number, where: FoundIn = {}): ProjectItem | null {
  const at = { appId: h.appId, title: h.title.replace(/\s+/g, " ").trim().slice(0, 120) || "Untitled", addedAt: now };
  switch (h.kind) {
    case "note": case "recent": return h.ref ? { ...at, id: h.ref, kind: "item" } : null;
    // The row Files or Reader has for it once it is open. A path too long for a row's id can't be pointed at.
    case "file": case "document": { const id = openItemId(OPEN_PREFIX, h.ref ?? ""); return id ? { ...at, id, kind: "item" } : null; }
    case "event": { const e = eventItem(h, where); return e ? { ...at, ...e } : null; }
    case "chat": return h.ref ? { ...at, id: h.ref, kind: "chat" } : null;
    case "task": return h.ref ? { ...at, id: h.ref, kind: "task" } : null;
    case "bookmark": case "teampage": case "history": {
      const url = pageUrl(h.url);
      // No tab has it yet: it is known by its address, and takes the tab's id once it is opened.
      return url ? { ...at, id: `page:${url}`.slice(0, 2048), kind: "tab", url } : null;
    }
    default: return null;
  }
}

/** The workspace path of a file or folder a project points at, whichever app opens it; "" for anything else. */
export function pathOf(i: Pick<ProjectItem, "appId" | "id" | "kind">): string {
  if (i.kind !== "item") return "";
  const open = i.id.startsWith(OPEN_PREFIX);
  if (i.appId === EDITOR_APP) return i.id;
  if (i.appId === FILES_APP) return open ? i.id.slice(OPEN_PREFIX.length).replace(/\/$/, "") : "";
  return i.appId === READER_APP ? (open ? i.id.slice(OPEN_PREFIX.length) : i.id) : "";
}

/** Which app a file is put in as when several found it: the one it is in the project by already, then Reader for a PDF, then Files. */
const rank = (i: ProjectItem, p: Pick<Project, "items">): number =>
  (hasItem(p, i) ? 0 : i.appId === READER_APP ? 1 : i.appId === FILES_APP ? 2 : 3);

/** What a search found, as things `p` can point at: one file once, though Reader, Files and the Editor each found it. */
export function itemsOfHits(hits: readonly CrossHit[], p: Pick<Project, "items">, now: number, where: FoundIn = {}): ProjectItem[] {
  const found = hits.flatMap((h) => itemOfHit(h, now, where) ?? []);
  const by = new Map<string, ProjectItem>();
  for (const i of found) {
    const path = pathOf(i), was = by.get(path);
    if (path && (!was || rank(i, p) < rank(was, p))) by.set(path, i);
  }
  return found.filter((i) => { const path = pathOf(i); return !path || by.get(path) === i; });
}

/** When an event that was found is: "Tomorrow at 09:30". "" for anything else. */
export const eventWords = (i: ProjectItem, hits: readonly CrossHit[]): string =>
  (i.appId === SCHEDULE_APP && hits.find((h) => h.kind === "event" && h.ref === i.id.replace(/^me:/, ""))?.sub) || "";

/** Where a file is and what opens it, for its row: "trips · Files". "" for what is not a file. */
export function fileWords(i: ProjectItem, appName: (id: string) => string): string {
  const path = pathOf(i);
  return path ? [path.slice(0, Math.max(0, path.lastIndexOf("/"))), appName(i.appId)].filter(Boolean).join(" · ") : "";
}
