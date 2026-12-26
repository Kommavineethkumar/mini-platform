// Where the Portal's main view is asked to open: one conversation, at a message in it, one project, at a milestone of it or a document
// under review in it, one workspace, one announcement, or who is away. The inbox, a notification and a link put in a message all say it with view params. Params are someone else's text: an id is read only when it can be one.
const ID = /^[A-Za-z0-9_-]{1,100}$/;
const id = (v: unknown): string | undefined => (typeof v === "string" && ID.test(v) ? v : undefined);

export interface Place { section: "messages" | "projects" | "announcements" | "people"; params: Record<string, string> }

/** `{ section: "messages", conversation, message? }` or `{ section: "projects", project?, milestone?, review? }`; the section may be left out, as a link does. `{ section: "projects", workspace }` needs it, as does `{ section: "announcements", announcement? }`. */
export function placeOf(params: unknown): Place | undefined {
  const p = params && typeof params === "object" ? (params as { section?: unknown; conversation?: unknown; message?: unknown; project?: unknown; milestone?: unknown; review?: unknown; workspace?: unknown; announcement?: unknown }) : {};
  const conversation = id(p.conversation), message = id(p.message), project = id(p.project), milestone = id(p.milestone), review = id(p.review), workspace = id(p.workspace);
  if (conversation && (p.section === undefined || p.section === "messages")) return { section: "messages", params: { conversation, ...(message ? { message } : {}) } };
  if (project && (p.section === undefined || p.section === "projects")) return { section: "projects", params: { project, ...(milestone ? { milestone } : {}), ...(review ? { review } : {}) } };
  if (p.section === "people" && (p as { view?: unknown }).view === "away") return { section: "people", params: { view: "away" } };
  if (p.section === "announcements") { const announcement = id(p.announcement); return { section: "announcements", params: announcement ? { announcement } : {} }; }
  if (p.section === "projects" && p.project === undefined && p.conversation === undefined) {
    // Under a name of its own: `workspace` in the page's params is the one in front, which only narrows the list.
    if (workspace) return { section: "projects", params: { openWorkspace: workspace } };
    // The way back of a note over several projects: the page itself.
    return { section: "projects", params: {} };
  }
  return undefined;
}
