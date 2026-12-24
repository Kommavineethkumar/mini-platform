// The Agent looks up names in the person's projects (Labs: `labs.projects`; docs/design/projects.md, "What the Agent sees"). The shell tells
// the Agent's views only that there is something to look up, and answers a look with names (state/projectNames.ts): no address, id, path or
// contents. Only an Agent frame is heard, only with the lab on, and never while someone else may be looking.
import { effect } from "@preact/signals";
import { NAMES_ASKED, NAMES_LAB, NAMES_TOLD } from "@mini/types/projectNames";
import { AGENT_APP } from "../state/labs";
import { labProjects } from "../state/labSignals";
import { liveFrames } from "../state/liveFrames";
import { namesFor } from "../state/projectNames";
import { currentProject, onlyYou, projects, projectsLocked } from "../state/projectsStore";
import { appName } from "../state/sidebar";
import { activeContext } from "../state/store";
import { allFrames, onFrameReady, post, tapFrameMessages, type FrameCtx } from "./bridge";

const on = () => labProjects.value && !projectsLocked.value && projects.value.length > 0;
const told = new WeakMap<FrameCtx, boolean>();
function tell(ctx: FrameCtx, now: boolean): void {
  if (!ctx.ready || ctx.appId !== AGENT_APP || (told.get(ctx) ?? false) === now) return;
  told.set(ctx, now);
  post(ctx, { type: "command", name: NAMES_LAB, args: { on: now } });
}

let wired = false;
/** Idempotent. */
export function wireProjectNamesFrames(): void {
  if (wired) return;
  wired = true;
  effect(() => {
    const now = on();
    void liveFrames.value;
    for (const ctx of allFrames()) tell(ctx, now);
  });
  onFrameReady((ctx) => { told.delete(ctx); tell(ctx, on()); });
  tapFrameMessages((ctx, msg) => {
    if (msg.type !== NAMES_ASKED || ctx.appId !== AGENT_APP || !on()) return;
    const answer = msg.workspace && msg.workspace !== activeContext.peek()?.workspace ? { problem: "elsewhere" as const }
      : onlyYou.peek() ? namesFor(projects.peek(), currentProject.peek()?.id, msg.project, appName) : { problem: "hidden" as const };
    post(ctx, { type: "command", name: NAMES_TOLD, args: { re: msg.id, answer } });
  });
}
