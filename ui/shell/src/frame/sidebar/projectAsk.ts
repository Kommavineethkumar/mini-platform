// Asking the Agent about a project (labs.projects), from its menu and from the palette.
import { announce } from "../../state/announce";
import { AGENT_APP } from "../../state/labs";
import type { Project } from "../../state/projects";
import { onlyYou, projectBrief } from "../../state/projectsStore";
import { appById } from "../../state/store";
import { handToAgent } from "./tabActions";

/** The Agent is offered while only the person is looking: what it is handed names everything in the project. */
export const canAskAboutProject = () => onlyYou.value && !!appById.value.get(AGENT_APP)?.enabled;
/**
 * The Agent beside what is open, with the project as a chip in its composer: its name, what it is for and the names of what is in
 * it. Only on the person's press, and nothing is sent until they ask (D102).
 */
export function askAboutProject(p: Project) {
  const text = projectBrief(p);
  if (text && handToAgent({ kind: "text", title: p.name, text })) announce(`The Agent is open with ${p.name} attached.`);
}
