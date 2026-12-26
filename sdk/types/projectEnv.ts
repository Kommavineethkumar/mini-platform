// A project's environment (Labs: Projects, core setting `labs.projects`; docs/design/projects.md): what a project needs to be worked on.
// Shared by the shell, which keeps it, and the Agent, which can propose one for the person to look at and save. Pure.
//
// It never holds a secret: a variable whose name or value reads as one is refused (`envVarProblem`), because this is kept in plain text
// and the Agent is handed the names. The commands are a list the person reads; they run only on the person's press, in a Terminal they see.
import { isSecretKey, looksSecret } from "./callLine";

export type EnvKind = "research" | "development" | "other";
export const ENV_KINDS: readonly EnvKind[] = ["research", "development", "other"];
export interface EnvVar { name: string; value: string }
export interface ProjectEnv {
  kind: EnvKind;
  /** How the Agent should work here, in the person's words. */
  guide?: string;
  /** Where a new Terminal starts; the workspace's own folder without it. */
  folder?: string;
  vars: EnvVar[];
  /** One command each, run in order; each only if the one before it worked. */
  setup: string[];
}

export const ENV_LIMITS = { guide: 2000, folder: 512, vars: 24, name: 80, value: 1000, commands: 24, command: 500 } as const;
/** The word after the fence of a block in which the Agent proposes an environment. */
export const ENV_FENCE = "mini-environment";
/** The message with which the Agent's view hands a proposal the person pressed on to the shell. */
export const ENV_PROPOSED = "project.environment";

// What a person can't see in a text field, or that changes the order they read it in: refused in anything that is run.
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is refused here.
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;
const clean = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim().slice(0, max) : "");

/** Why this variable can't be kept, in words, or null. */
export function envVarProblem(v: EnvVar): string | null {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(v.name) || v.name.length > ENV_LIMITS.name) return `“${v.name.slice(0, 40)}” can't be a variable's name. Use letters, digits and _.`;
  if (isSecretKey(v.name) || looksSecret(v.value)) return `${v.name} looks like a password or a key. Keep it in Vault, not here.`;
  if (v.value.length > ENV_LIMITS.value || UNSEEN.test(v.value)) return `The value of ${v.name} is too long, or has characters that can't be shown.`;
  return null;
}
/** Why this command can't be kept, in words, or null. */
export const envCommandProblem = (c: string): string | null =>
  c.length > ENV_LIMITS.command ? "A command is too long." : UNSEEN.test(c) ? "A command has characters that can't be shown." : null;

/** `KEY=value` lines, as `.env` files have them: blank lines and # comments are left out, matching quotes come off. */
export function parseVars(text: string): { vars: EnvVar[]; problem: string | null } {
  const vars = new Map<string, EnvVar>();
  for (const raw of text.split("\n")) {
    const line = raw.trim().replace(/^export\s+/, "");
    if (!line || line.startsWith("#")) continue;
    const at = line.indexOf("=");
    if (at < 1) return { vars: [...vars.values()], problem: `“${line.slice(0, 40)}” needs a name and a value, like PORT=3000.` };
    const value = line.slice(at + 1).trim().replace(/^(["'])(.*)\1$/, "$2");
    const v = { name: line.slice(0, at).trim(), value };
    const problem = envVarProblem(v);
    if (problem) return { vars: [...vars.values()], problem };
    vars.set(v.name, v);
  }
  return vars.size > ENV_LIMITS.vars ? { vars: [], problem: `That is more than ${ENV_LIMITS.vars} variables.` } : { vars: [...vars.values()], problem: null };
}
export const varsText = (vars: readonly EnvVar[]): string => vars.map((v) => `${v.name}=${v.value}`).join("\n");
/** One command a line; blank lines and # comments are left out. */
export function parseCommands(text: string): { setup: string[]; problem: string | null } {
  const setup = text.replace(/\r\n?/g, "\n").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  const problem = setup.length > ENV_LIMITS.commands ? `That is more than ${ENV_LIMITS.commands} commands. Put them in a script and run that.` : setup.map(envCommandProblem).find(Boolean) ?? null;
  return { setup, problem };
}

/** Read an environment from storage or from the Agent. Null for what is not one, or holds anything that would be refused by hand. */
export function readEnv(v: unknown): ProjectEnv | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const kind = ENV_KINDS.find((k) => k === o.kind);
  if (!kind) return null;
  const vars = (Array.isArray(o.vars) ? o.vars : []).map((x) => { const r = x as { name?: unknown; value?: unknown } | null; return { name: typeof r?.name === "string" ? r.name : "", value: typeof r?.value === "string" ? r.value : "" }; });
  const setup = (Array.isArray(o.setup) ? o.setup : []).map((c) => (typeof c === "string" ? c.trim() : "\u0000")).filter(Boolean);
  if (vars.length > ENV_LIMITS.vars || setup.length > ENV_LIMITS.commands || vars.some((x) => envVarProblem(x)) || setup.some((c) => envCommandProblem(c))) return null;
  const guide = clean(o.guide, ENV_LIMITS.guide), folder = clean(o.folder, ENV_LIMITS.folder);
  if (UNSEEN.test(folder)) return null;
  return { kind, ...(guide ? { guide } : {}), ...(folder ? { folder } : {}), vars, setup };
}

export interface EnvProposal { project: string; env: ProjectEnv }
/** The Agent's block: `{ "project": "pj_…", "kind": …, … }`. Null while it is still being written, or when it is not one. */
export function parseEnvProposal(code: string): EnvProposal | null {
  let v: unknown;
  try { v = JSON.parse(code); } catch { return null; }
  return envProposalOf(v);
}
export function envProposalOf(v: unknown): EnvProposal | null {
  const project = (v as { project?: unknown } | null)?.project;
  const env = readEnv(v);
  return env && typeof project === "string" && /^pj_[a-z0-9]{8}$/.test(project) ? { project, env } : null;
}
