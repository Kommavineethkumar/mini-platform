// What an app hears of the project the person is in (Labs: `labs.projects`; docs/design/projects.md). The apps below list the
// project's things first. Each hears the project's name and colour and its OWN ids in it, never what another app has there; the
// Browser also hears its own pages' names and addresses, so a closed one can be opened from its start page, and the project's folder
// as a path from the workspace's own, so a copy of a download can go there. Nothing is said while
// someone else may be looking (presenting, locked, someone beside the person), and `{}` once when there is nothing to say any more.
// The Agent is not told: it looks names up when it needs them (frame/projectNamesFrames.ts, D158).
import { effect } from "@preact/signals";
import { liveFrames } from "../state/liveFrames";
import { envFolderInside } from "../state/projectEnv";
import type { Project } from "../state/projects";
import { projectColor } from "../state/projects";
import { currentProject, onlyYou } from "../state/projectsStore";
import { contexts } from "../state/store";
import { allFrames, onFrameReady, post, type FrameCtx } from "./bridge";
import { BROWSER_APP } from "./premendedPortal";

/** The command the apps listen for (ui/kit/src/projectHere.ts `PROJECT_COMMAND`). */
export const PROJECT_COMMAND = "labs.project";
const TOLD: ReadonlySet<string> = new Set([BROWSER_APP, "dev.mini.notes", "dev.mini.builder", "dev.mini.creative", "dev.mini.editor", "dev.mini.reader"]);

/** The active workspace's folder on this computer, when it has one. */
function workspaceFolder(): string | undefined {
  const tree = contexts.peek(), id = tree?.active.workspace;
  return [...(tree?.local ?? []), ...(tree?.accounts ?? []).flatMap((a) => a.orgs.flatMap((o) => o.workspaces))].find((w) => w.id === id)?.folder;
}

/** What `appId` is told of `p`. An app with nothing in the project is told nothing, its name included. */
export function projectWord(p: Project | null, appId: string, root?: string): Record<string, unknown> {
  const mine = p && TOLD.has(appId) ? p.items.filter((i) => i.appId === appId) : [];
  if (!p || !mine.length) return {};
  const folder = appId === BROWSER_APP ? envFolderInside(p.env?.folder, root) : "";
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
/** Keep the apps told. Idempotent. */
export function wireProjectFrames(): void {
  if (wired) return;
  wired = true;
  effect(() => {
    void currentProject.value; void onlyYou.value; void liveFrames.value; void contexts.value;
    for (const ctx of allFrames()) tell(ctx);
  });
  // A new document starts knowing nothing.
  onFrameReady((ctx) => { told.delete(ctx); tell(ctx); });
}
