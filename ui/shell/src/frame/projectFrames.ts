// What an app hears of the project the person is in (Labs: `labs.projects`; docs/design/projects.md). The apps below list the
// project's things first. Each hears the project's name and colour and its OWN ids in it, never what another app has there; the
// Browser also hears its own pages' names and addresses, so a closed one can be opened from its start page, and which project it is,
// so its own lists can show one project's (apps/browser/src/projectTrail.ts). Nothing is said while
// someone else may be looking (presenting, locked, someone beside the person), and `{}` once when there is nothing to say any more.
// It hears whether the project can take a download, too (`takes`), never where it goes (./projectDownloads.ts).
// Beside that, the Browser hears the ids of its own tabs that are in any project (`labs.projectPages`), so what it keeps of a page that
// closes is there when the project is opened again. Ids it made itself, with no name, address or project, and nothing it shows: so
// they are said while presenting too, when a tab closes like at any other time.
// Files hears one thing more: the folder the project's work is in, when that is inside the workspace's own (`projectFolder`).
// The Agent is not told: it looks names up when it needs them (frame/projectNamesFrames.ts, D158).
import { effect } from "@preact/signals";
import { labProjects } from "../state/labSignals";
import { liveFrames } from "../state/liveFrames";
import { FILES_APP, folderName, projectColor, type Project, teamId } from "../state/projects";
import { currentProject, onlyYou, projects } from "../state/projectsStore";
import { activeWorkspaceId, appById, contexts } from "../state/store";
import { allFrames, onFrameReady, post, type FrameCtx } from "./bridge";
import { BROWSER_APP } from "./premendedPortal";
import { wireProjectMoves } from "./projectMoves";

/** The command the apps listen for (ui/kit/src/projectHere.ts `PROJECT_COMMAND`). */
export const PROJECT_COMMAND = "labs.project";
const TOLD: ReadonlySet<string> = new Set([BROWSER_APP, "dev.mini.notes", "dev.mini.builder", "dev.mini.creative", "dev.mini.editor", "dev.mini.reader", FILES_APP]);

/** The project's lasting id: a team's project keeps the team's own, before and after the person puts the first thing in it. */
export const projectKey = (p: Pick<Project, "id" | "team">): string => (p.team ? teamId(p.team) : p.id);

const slashes = (path: string) => path.trim().replace(/\\/g, "/").replace(/\/+$/, "");
/**
 * An environment's folder as a path in the workspace, or "": a full path only when the workspace's folder is known and holds it, so no
 * app hears where anything else is on this computer. Files looks at the rest (`..`, folders it never opens) with its own rules.
 */
export function projectFolder(folder: string | undefined, workspaceFolder: string | undefined): string {
  const f = slashes(folder ?? ""), root = slashes(workspaceFolder ?? "");
  if (!/^(?:\/|~|[a-z]:)/i.test(folder?.trim() ?? "")) return f === "." ? "" : f;
  return root && f.startsWith(`${root}/`) ? f.slice(root.length + 1) : "";
}
/** The folder the active workspace has on this computer, when the host said it. */
export function workspaceFolder(): string | undefined {
  const tree = contexts.value, ws = activeWorkspaceId.value;
  return [...(tree?.local ?? []), ...(tree?.accounts ?? []).flatMap((a) => a.orgs).flatMap((o) => o.workspaces)].find((w) => w.id === ws)?.folder;
}

/** The folder of the workspace the project's downloads go in: the one its work is in, else one of its own with its name. */
export const downloadsFolder = (p: Pick<Project, "name" | "env" | "downloads">, workspace: string | undefined): string =>
  projectFolder(p.env?.folder, workspace) || p.downloads?.folder || folderName(p.name);

/** Whether it can take a file downloaded in one of its pages: the workspace needs a folder, and Files to open the file from. */
export const takesDownloads = (p: Project): "ask" | "always" | undefined =>
  workspaceFolder() && filesThere() && p.items.some((i) => i.appId === BROWSER_APP) ? (p.downloads?.always ? "always" : "ask") : undefined;
const filesThere = () => appById.value.get(FILES_APP)?.enabled === true;

/** What `appId` is told of `p`. An app with nothing in the project is told nothing, its name included. `root`: the workspace's folder. `files`: the Files app is there. */
export function projectWord(p: Project | null, appId: string, root?: string, files = false): Record<string, unknown> {
  const mine = p && TOLD.has(appId) ? p.items.filter((i) => i.appId === appId) : [];
  const folder = p && appId === FILES_APP ? projectFolder(p.env?.folder, root) : "";
  if (!p || (!mine.length && !folder)) return {};
  return {
    name: p.name, color: projectColor(p), ids: mine.map((i) => i.id),
    ...(appId === BROWSER_APP ? { key: projectKey(p), pages: mine.flatMap((i) => (i.url ? [{ id: i.id, title: i.title, url: i.url }] : [])), ...(root && files ? { takes: p.downloads?.always ? "always" : "ask" } : {}) } : {}),
    ...(folder ? { folder } : {}),
  };
}

/** The command only the Browser hears (ui/kit/src/projectHere.ts `PROJECT_PAGES_COMMAND`, `MAX_PROJECT_PAGES`). */
export const PROJECT_PAGES_COMMAND = "labs.projectPages";
const MAX_PAGES = 2000;
/** The Browser's tabs that are in some project, the projects opened last first; `{}` with the switch off. */
export function pagesWord(on: boolean, list: readonly Pick<Project, "items">[]): { ids?: string[] } {
  return on ? { ids: [...new Set(list.flatMap((p) => p.items.flatMap((i) => (i.appId === BROWSER_APP && i.kind === "tab" ? [i.id] : []))))].slice(0, MAX_PAGES) } : {};
}

const EMPTY = "{}";
const toldPages = new WeakMap<FrameCtx, string>();
function tellPages(ctx: FrameCtx, word: { ids?: string[] }, sig: string): void {
  if (!ctx.ready || ctx.appId !== BROWSER_APP || (toldPages.get(ctx) ?? EMPTY) === sig) return;
  toldPages.set(ctx, sig);
  post(ctx, { type: "command", name: PROJECT_PAGES_COMMAND, args: word });
}
function tellAllPages(only?: FrameCtx): void {
  const word = pagesWord(labProjects.peek(), projects.peek()), sig = JSON.stringify(word);
  for (const ctx of only ? [only] : allFrames()) tellPages(ctx, word, sig);
}

const told = new WeakMap<FrameCtx, string>();
function tell(ctx: FrameCtx): void {
  if (!ctx.ready || !TOLD.has(ctx.appId)) return;
  const word = projectWord(onlyYou.peek() ? currentProject.peek() : null, ctx.appId, workspaceFolder(), filesThere());
  const sig = JSON.stringify(word);
  if ((told.get(ctx) ?? EMPTY) === sig) return;
  told.set(ctx, sig);
  post(ctx, { type: "command", name: PROJECT_COMMAND, args: word });
}

let wired = false;
/** Keep the apps told, and the projects in step with what the person moves in Files. Idempotent. */
export function wireProjectFrames(): void {
  if (wired) return;
  wired = true;
  wireProjectMoves();
  effect(() => {
    void currentProject.value; void onlyYou.value; void liveFrames.value;
    for (const ctx of allFrames()) tell(ctx);
  });
  effect(() => { void labProjects.value; void projects.value; void liveFrames.value; tellAllPages(); });
  // A new document starts knowing nothing.
  onFrameReady((ctx) => { told.delete(ctx); toldPages.delete(ctx); tell(ctx); tellAllPages(ctx); });
}
