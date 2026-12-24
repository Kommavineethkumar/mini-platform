// An environment the Agent proposed (Labs: `labs.projects`): when the person presses "Review and save" on it in the chat, the Agent's view
// says so, and the project's own sheet opens filled in with it. Nothing is saved, run or read here: saving is the person's next press.
import { AGENT_APP } from "../state/labs";
import { labProjects } from "../state/labSignals";
import { enterProject, onlyYou, openEnvSheet, projects } from "../state/projectsStore";
import { toast } from "../state/store";
import { tapFrameMessages } from "./bridge";

let wired = false;
export function wireProjectEnvFrames(): void {
  if (wired) return;
  wired = true;
  tapFrameMessages((ctx, msg) => {
    if (msg.type !== "project.environment" || ctx.appId !== AGENT_APP || !labProjects.peek()) return;
    if (!projects.peek().some((p) => p.id === msg.project) || !onlyYou.peek()) { toast("That project is not in this workspace.", { icon: "folder" }); return; }
    enterProject(msg.project);
    openEnvSheet(msg.project, msg.env, true);
  });
}
