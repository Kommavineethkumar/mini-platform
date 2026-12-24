// What an app hears of the project the person is in (Labs: `labs.projects`; docs/design/projects.md). The apps below list the
// project's things first. Each hears the project's name and colour and its OWN ids in it, never what another app has there; the
// Browser also hears its own pages' names and addresses, so a closed one can be opened from its start page, and which project it is,
// so its own lists can show one project's (apps/browser/src/projectTrail.ts). Nothing is said while
// someone else may be looking (presenting, locked, someone beside the person), and `{}` once when there is nothing to say any more.
// Beside that, the Browser hears the ids of its own tabs that are in any project (`labs.projectPages`), so what it keeps of a page that
// closes is there when the project is opened again. Ids it made itself, with no name, address or project, and nothing it shows: so
// they are said while presenting too, when a tab closes like at any other time.
// The Dashboard has no things in a project. It hears which project it is, with its name and colour, and nothing of what is in it, so the
// person can keep a widget for one project (apps/dashboard/src/projectTilesState.ts).
// Files and the Browser hear one thing more: the folder the project's work is in, when that is inside the workspace's own
// (`projectFolder`): Files for its tray, the Browser to say where a copy of a download would go. Files hears it with nothing in the project.
// Schedule hears of its events the same way, the ones on the schedule it shows (`onSchedule`), while events have a place in projects at all.
// The Agent is not told: it looks names up when it needs them (frame/projectNamesFrames.ts, D158).
import * as MINI from "@mini/types/appIds";
import { effect } from "@preact/signals";
import { labProjects } from "../state/labSignals";
import { liveFrames } from "../state/liveFrames";
import { FILES_APP, projectColor, type Project, SCHEDULE_APP, teamId } from "../state/projects";
import { currentProject, onlyYou, projects } from "../state/projectsStore";
import { activeWorkspaceId, contexts } from "../state/store";
import { allFrames, onFrameReady, post, type FrameCtx } from "./bridge";
import { BROWSER_APP } from "./premendedPortal";
import { wireProjectBoardFrames } from "./projectBoardFrames";
import { wireProjectMoves } from "./projectMoves";

/** The command the apps listen for (ui/kit/src/projectHere.ts `PROJECT_COMMAND`). */
export const PROJECT_COMMAND = "labs.project";
const DASHBOARD_APP = MINI.dashboard;
const TOLD: ReadonlySet<string> = new Set([BROWSER_APP, MINI.notes, MINI.builder, MINI.creative, MINI.editor, MINI.reader, MINI.teamboard, FILES_APP, SCHEDULE_APP, DASHBOARD_APP]);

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

/** What `appId` is told of `p`. An app with nothing in the project is told nothing, its name included, but for the Dashboard. `root`: the workspace's folder. */
export function projectWord(p: Project | null, appId: string, root?: string): Record<string, unknown> {
  if (p && appId === DASHBOARD_APP) return { name: p.name, color: projectColor(p), key: projectKey(p), ids: [] };
  const mine = p && TOLD.has(appId) ? p.items.filter((i) => i.appId === appId) : [];
  const folder = p && (appId === FILES_APP || (appId === BROWSER_APP && mine.length)) ? projectFolder(p.env?.folder, root) : "";
  if (!p || (!mine.length && !folder)) return {};
  return {
    name: p.name, color: projectColor(p), ids: mine.map((i) => i.id),
    ...(appId === BROWSER_APP ? { key: projectKey(p), pages: mine.flatMap((i) => (i.url ? [{ id: i.id, title: i.title, url: i.url }] : [])) } : {}),
    ...(folder ? { folder } : {}),
  };
}

/** The project with only the events that a Schedule on `context` has: its own, and in every one the person's Only me events. Null in another workspace. */
export function onSchedule<P extends Pick<Project, "items">>(p: P | null, context: { workspace: string; project?: string } | null | undefined, workspace: string): P | null {
  if (!p || !context || context.workspace !== workspace) return null;
  return { ...p, items: p.items.filter((i) => i.appId === SCHEDULE_APP && (i.id.startsWith("me:") || (i.place ?? "") === (context.project ?? ""))) };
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
  const p = onlyYou.peek() ? currentProject.peek() : null;
  const word = projectWord(ctx.appId === SCHEDULE_APP ? onSchedule(p, ctx.context, activeWorkspaceId.peek()) : p, ctx.appId, workspaceFolder());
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
  wireProjectBoardFrames();
  wireProjectMoves();
  effect(() => {
    void currentProject.value; void onlyYou.value; void liveFrames.value;
    for (const ctx of allFrames()) tell(ctx);
  });
  effect(() => { void labProjects.value; void projects.value; void liveFrames.value; tellAllPages(); });
  // A new document starts knowing nothing.
  onFrameReady((ctx) => { told.delete(ctx); toldPages.delete(ctx); tell(ctx); tellAllPages(ctx); });
}
