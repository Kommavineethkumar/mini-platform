// Asking the Agent about a project (labs.projects), from its menu and from the palette.
import { announce } from "../../state/announce";
import { AGENT_APP } from "../../state/labs";
import type { ProjectEnv } from "@mini/types/projectEnv";
import { askAgentFor, howToPropose } from "../../state/projectEnv";
import type { Project } from "../../state/projects";
import { expectMade, onlyYou, projectBrief } from "../../state/projectsStore";
import { appById } from "../../state/store";
import { handToAgent } from "./tabActions";

/** The Agent is offered while only the person is looking: what it is handed names everything in the project. */
export const canAskAboutProject = () => onlyYou.value && !!appById.value.get(AGENT_APP)?.enabled;
/**
 * The Agent beside what is open, with the project as a chip in its composer: its name, what it is for and the names of what is in
 * it. Only on the person's press, and nothing is sent until they ask (D102).
 */
export function askAboutProject(p: Project, source?: string) {
  const text = projectBrief(p);
  if (text && handToAgent({ kind: "text", title: p.name, text }, undefined, source)) announce(`The Agent is open with ${p.name} attached.`);
}
/** A chat started from inside the project: the project is attached, for how the Agent should work there, and the chat goes in it. */
export function startChat(p: Project) {
  expectMade(p.id, AGENT_APP);
  askAboutProject(p, "project"); // a new chat, also in an Agent that shows another one
}
/** The Agent beside what is open, asked to propose this project's environment: a draft the person reads and sends, with two chips. */
export function askAgentForEnvironment(p: Project, now: ProjectEnv) {
  const text = projectBrief(p);
  if (text && handToAgent([{ kind: "text", title: p.name, text }, { kind: "text", title: "How to propose it", text: howToPropose(p, now) }], askAgentFor(p, now.kind))) announce("The Agent is open with the question ready to send.");
}
