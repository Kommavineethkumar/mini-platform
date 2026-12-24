// A project's environment in the shell (labs.projects; docs/design/projects.md): what it starts as for each kind of work, the one line
// Terminal is given, and what the Agent is asked. The shape and what is refused are shared with the Agent (@mini/types/projectEnv).
import { ENV_FENCE, type EnvKind, type ProjectEnv } from "@mini/types/projectEnv";
import type { Project } from "./projects";

export const ENV_LABEL: Record<EnvKind, string> = { research: "Research", development: "Development", other: "Something else" };
const GUIDE: Record<EnvKind, string> = {
  research: "Look for the original source, and say where each finding came from. Say what is still uncertain. Keep findings in this project's notes.",
  development: "Say what you will change before you change it. Run the project's own checks afterwards, and show me what failed.",
  other: "",
};
/** The apps each kind of work leans on; the ones installed go into the project. */
export const ENV_APPS: Record<EnvKind, readonly string[]> = {
  research: ["dev.mini.browser", "dev.mini.notes"],
  development: ["dev.mini.terminal", "dev.mini.editor", "dev.mini.browser"],
  other: [],
};
/** Where a kind of work starts: something to change, not an empty form. */
export const starterEnv = (kind: EnvKind): ProjectEnv => ({ kind, ...(GUIDE[kind] ? { guide: GUIDE[kind] } : {}), vars: [], setup: [] });
/** The words a kind starts with, so changing the kind changes them only while the person has not. */
export const isStarterGuide = (text: string): boolean => !text.trim() || Object.values(GUIDE).includes(text.trim());

const CODE_APPS = new Set(["dev.mini.terminal", "dev.mini.editor", "dev.mini.builder"]);
const CODE_SITE = /^https?:\/\/(localhost|127\.0\.0\.1|([^/]+\.)?(github\.com|gitlab\.com|bitbucket\.org|stackoverflow\.com|npmjs\.com))([:/]|$)/i;
/** Which kind the project looks like, to offer first. A guess from what is in it, and never acted on. */
export function likelyKind(p: Pick<Project, "apps" | "items">): EnvKind {
  const code = p.apps.some((a) => CODE_APPS.has(a)) || p.items.some((i) => CODE_APPS.has(i.appId) || (!!i.url && CODE_SITE.test(i.url)));
  return code ? "development" : "research";
}

/**
 * The environment's folder as a path from the workspace's own, for the Browser (a copy of a download goes there), or "" when it is
 * not in there or that can't be told: an app never learns where the workspace's folder is, nor a folder outside it.
 */
export function envFolderInside(folder: string | undefined, workspaceFolder: string | undefined): string {
  if (!folder) return "";
  const parts = (p: string) => p.split(/[\\/]+/).filter((s) => s && s !== ".");
  const full = /^(?:[\\/]|[A-Za-z]:)/.test(folder);
  let mine = parts(folder);
  if (full) {
    const root = workspaceFolder ? parts(workspaceFolder) : [];
    if (!root.length || root.length > mine.length || root.some((s, i) => s !== mine[i])) return "";
    mine = mine.slice(root.length);
  }
  return mine.some((s) => s.startsWith(".") || s.startsWith("~") || s.startsWith("$")) ? "" : mine.join("/");
}

const quote = (v: string): string => `'${v.replace(/'/g, "'\\''")}'`;
/** The setup as one line for a Unix shell: the variables, then each command if the one before it worked. */
export function setupLine(env: ProjectEnv): string {
  return [...env.vars.map((v) => `export ${v.name}=${quote(v.value)}`), ...env.setup].join(" && ");
}

/** The environment in words, for the Agent. A variable's value is not said. */
export function envWords(env: ProjectEnv): string[] {
  return [`Kind of work: ${ENV_LABEL[env.kind]}`, ...(env.guide ? [`How to work here: ${env.guide}`] : []), ...(env.folder ? [`Folder: ${env.folder}`] : []),
    ...(env.vars.length ? [`Variables set in its terminal (names only): ${env.vars.map((v) => v.name).join(", ")}`] : []),
    ...(env.setup.length ? ["Its setup commands:", ...env.setup.map((c) => `  ${c}`)] : [])];
}

/** The question put in the Agent's composer. The person reads it, can change it, and sends it. */
export const askAgentFor = (p: Pick<Project, "name">, kind: EnvKind): string =>
  `Help me set up the environment for “${p.name}”.${kind === "other" ? "" : ` It is a ${kind} project.`} Ask me what you need to know, then propose it.`;
/** Attached beside the question, so the Agent knows how to answer in a form the person can save with a press. */
export function howToPropose(p: Pick<Project, "id">, now: ProjectEnv): string {
  return [
    "How to propose an environment for this project. Nothing you propose is saved or run until the person reads it and saves it themselves.",
    `When you have what you need, end your answer with one code block marked ${ENV_FENCE}, holding only this JSON:`,
    `\`\`\`${ENV_FENCE}`,
    JSON.stringify({ project: p.id, kind: now.kind, guide: "how you should work in this project, in a few sentences", folder: "leave out if not needed", vars: [{ name: "PORT", value: "3000" }], setup: ["one command", "the next command"] }, null, 2),
    "```",
    "kind is research, development or other. Leave out folder, vars and setup when they are not needed, as in most research.",
    "Each command in setup is one line and runs only if the one before it worked. Never put a password, key or token in it: ask the person to keep those in Vault.",
    "", "The environment now:", ...envWords(now),
  ].join("\n");
}
