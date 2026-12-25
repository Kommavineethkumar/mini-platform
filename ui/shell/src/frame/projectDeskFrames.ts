// What the Editor and Terminal hear to keep their tabs apart by project (Labs: `labs.projectdesk`, on top of `labs.projects`;
// docs/design/projects.md, "Its files and terminals"): the workspace's projects, the one this window is in, and of what is in each only that
// app's OWN ids, as in projectFrames.ts. No other app is told. Which project it is goes on being said while someone else may be looking,
// because a tab strip that changed by itself would tell more than it hides; the names and folders are left out then.
import * as MINI from "@mini/types/appIds";
import { effect } from "@preact/signals";
import { labProjectDesk, labProjects } from "../state/labSignals";
import { liveFrames } from "../state/liveFrames";
import { projectColor, type Project } from "../state/projects";
import { deskId, TERMINAL_APP } from "../state/projectSessions";
import { currentProject, enterProject, leaveProject, onlyYou, projects, projectsLocked } from "../state/projectsStore";
import { activeWorkspaceId } from "../state/store";
import { allFrames, onFrameReady, post, tapFrameMessages, type FrameCtx } from "./bridge";
import { canRunSetup } from "./sidebar/projectSetup";

/** The command they listen for (ui/kit/src/projectDesk.ts `DESK_COMMAND`). */
export const DESK_COMMAND = "labs.projectDesk";
const TOLD: ReadonlySet<string> = new Set([MINI.editor, TERMINAL_APP]);

export function deskWord(o: { workspace: string; here: Project | null; projects: readonly Project[]; names: boolean; /** The line that sets variables can be typed here. */ vars?: boolean }, appId: string): Record<string, unknown> {
  return {
    workspace: o.workspace, here: o.here ? deskId(o.here) : null,
    projects: o.projects.map((p) => ({
      id: deskId(p), name: o.names ? p.name : "", color: projectColor(p), ids: p.items.filter((i) => i.appId === appId).map((i) => i.id),
      ...(o.names && p.env?.folder ? { folder: p.env.folder } : {}),
      ...(o.names && o.vars && appId === TERMINAL_APP && p.env?.vars.length ? { vars: true } : {}),
    })),
  };
}

const EMPTY = "{}";
const told = new WeakMap<FrameCtx, string>();
const on = () => labProjectDesk.value && labProjects.value && !projectsLocked.value;
function tell(ctx: FrameCtx): void {
  if (!ctx.ready || !TOLD.has(ctx.appId)) return;
  const word = on() ? deskWord({ workspace: activeWorkspaceId.value, here: currentProject.value, projects: projects.value, names: onlyYou.value, vars: canRunSetup() }, ctx.appId) : {};
  const sig = JSON.stringify(word);
  if ((told.get(ctx) ?? EMPTY) === sig) return;
  told.set(ctx, sig);
  post(ctx, { type: "command", name: DESK_COMMAND, args: word });
}

let wired = false;
/** Idempotent. */
export function wireProjectDeskFrames(): void {
  if (wired) return;
  wired = true;
  effect(() => {
    // Read here too, so the effect follows them while no Editor or Terminal is open.
    if (on()) { void activeWorkspaceId.value; void currentProject.value; void projects.value; void onlyYou.value; }
    void liveFrames.value;
    for (const ctx of allFrames()) tell(ctx);
  });
  // A new document starts knowing nothing.
  onFrameReady((ctx) => { told.delete(ctx); tell(ctx); });
  tapFrameMessages((ctx, msg) => {
    if (msg.type !== "project.go" || !TOLD.has(ctx.appId) || !on()) return;
    if (msg.project === null) { leaveProject(); return; }
    const p = projects.peek().find((x) => deskId(x) === msg.project);
    if (p) enterProject(p.id);
  });
}
