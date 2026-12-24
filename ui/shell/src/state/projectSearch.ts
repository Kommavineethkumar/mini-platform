// Finding things that are not open for a project (labs.projects): the workspace search the palette uses, and each app's own read-only
// search action, asked as the person. What comes back as something a project can point at.
import type { CrossHit, CrossKind } from "./crossSearch";
import { pageUrl, type ProjectItem } from "./projects";

/** The kinds asked for. Tabs are left out: the open ones are listed already. */
export const FIND_KINDS: ReadonlySet<CrossKind> = new Set(["note", "chat", "recent", "task", "bookmark", "history"]);

/** What a project keeps for a hit, or null for one it can't point at. Its id is the one the app's own row has. */
export function itemOfHit(h: CrossHit, now: number): ProjectItem | null {
  const at = { appId: h.appId, title: h.title.replace(/\s+/g, " ").trim().slice(0, 120) || "Untitled", addedAt: now };
  switch (h.kind) {
    case "note": case "recent": return h.ref ? { ...at, id: h.ref, kind: "item" } : null;
    case "chat": return h.ref ? { ...at, id: h.ref, kind: "chat" } : null;
    case "task": return h.ref ? { ...at, id: h.ref, kind: "task" } : null;
    case "bookmark": case "history": {
      const url = pageUrl(h.url);
      // No tab has it yet: it is known by its address, and takes the tab's id once it is opened.
      return url ? { ...at, id: `page:${url}`.slice(0, 2048), kind: "tab", url } : null;
    }
    default: return null;
  }
}
