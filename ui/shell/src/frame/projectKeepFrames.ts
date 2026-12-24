// Something an app made for a project (Labs: `labs.projects`; docs/design/projects.md, "In the apps"): the app says which of its own things it
// is, and it goes in the project once the sidebar lists it. Builder uses it for an app started for a project. It says nothing back.
import { sameContext } from "../state/contextSwitch";
import { labProjects } from "../state/labSignals";
import { currentProject, expectMade, onlyYou, projects, projectsLocked } from "../state/projectsStore";
import { activeContext } from "../state/store";
import { tapFrameMessages } from "./bridge";

let wired = false;
export function wireProjectKeepFrames(): void {
  if (wired) return;
  wired = true;
  tapFrameMessages((ctx, msg) => {
    if (msg.type !== "project.keep" || !labProjects.peek() || projectsLocked.peek() || !onlyYou.peek()) return;
    // A frame of another workspace, kept warm or shown beside this one, has other things and other projects.
    if (ctx.context && activeContext.peek() && !sameContext(ctx.context, activeContext.peek())) return;
    const p = msg.project ? projects.peek().find((x) => x.id === msg.project) : currentProject.peek();
    // Always the sender's own app, whatever the id says.
    if (p) expectMade(p.id, ctx.appId, msg.id);
  });
}
