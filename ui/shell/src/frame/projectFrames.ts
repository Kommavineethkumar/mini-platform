// What an app hears of the project the person is in (Labs: `labs.projects`; docs/design/projects.md). The apps below list the
// project's things first. Each hears the project's name and colour and its OWN ids in it, never what another app has there; the
// Browser also hears its own pages' names and addresses, so a closed one can be opened from its start page. Nothing is said while
// someone else may be looking (presenting, locked, someone beside the person), and `{}` once when there is nothing to say any more.
// Files hears one thing more: the folder the project's work is in, when that is inside the workspace's own (`projectFolder`).
// The Agent is not told: it looks names up when it needs them (frame/projectNamesFrames.ts, D158).
import { effect } from "@preact/signals";
import { liveFrames } from "../state/liveFrames";
import { FILES_APP, projectColor, type Project } from "../state/projects";
import { currentProject, onlyYou } from "../state/projectsStore";
import { activeWorkspaceId, contexts } from "../state/store";
import { allFrames, onFrameReady, post, type FrameCtx } from "./bridge";
import { BROWSER_APP } from "./premendedPortal";
import { wireProjectMoves } from "./projectMoves";

/** The command the apps listen for (ui/kit/src/projectHere.ts `PROJECT_COMMAND`). */
export const PROJECT_COMMAND = "labs.project";
const TOLD: ReadonlySet<string> = new Set([BROWSER_APP, "dev.mini.notes", "dev.mini.builder", "dev.mini.creative", "dev.mini.editor", "dev.mini.reader", FILES_APP]);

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
function workspaceFolder(): string | undefined {
  const tree = contexts.value, ws = activeWorkspaceId.value;
  return [...(tree?.local ?? []), ...(tree?.accounts ?? []).flatMap((a) => a.orgs).flatMap((o) => o.workspaces)].find((w) => w.id === ws)?.folder;
}

/** What `appId` is told of `p`. An app with nothing in the project is told nothing, its name included. `root`: the workspace's folder. */
export function projectWord(p: Project | null, appId: string, root?: string): Record<string, unknown> {
  const mine = p && TOLD.has(appId) ? p.items.filter((i) => i.appId === appId) : [];
  const folder = p && appId === FILES_APP ? projectFolder(p.env?.folder, root) : "";
  if (!p || (!mine.length && !folder)) return {};
  return {
    name: p.name, color: projectColor(p), ids: mine.map((i) => i.id),
    ...(appId === BROWSER_APP ? { pages: mine.flatMap((i) => (i.url ? [{ id: i.id, title: i.title, url: i.url }] : [])) } : {}),
    ...(folder ? { folder } : {}),
  };
}

const EMPTY = "{}";
const told = new WeakMap<FrameCtx, string>();
function tell(ctx: FrameCtx): void {
  if (!ctx.ready || !TOLD.has(ctx.appId)) return;
  const word = projectWord(onlyYou.peek() ? currentProject.peek() : null, ctx.appId, workspaceFolder());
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
  // A new document starts knowing nothing.
  onFrameReady((ctx) => { told.delete(ctx); tell(ctx); });
}
