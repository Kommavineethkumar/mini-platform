// Terminals started from a project (labs.projects): its setup, and a plain one in its folder with its variables set. On the person's
// press only, as one line typed into a new Terminal session they see, through Terminal's own actions, asked as the person. Mini does not
// follow how it goes: Terminal shows it. The session goes in the project, as a note made from inside it does.
import * as MINI from "@mini/types/appIds";
import { hostFolder } from "@mini/kit/src/workspacePath";
import type { ProjectEnv } from "@mini/types/projectEnv";
import { api } from "../../api/client";
import { setupLine } from "../../state/projectEnv";
import type { Project } from "../../state/projects";
import { expectMade } from "../../state/projectsStore";
import { shortcutOs } from "../../state/shortcuts";
import { appById, openView, toast } from "../../state/store";

const TERMINAL = MINI.terminal;
const hasTerminal = (): boolean => !!appById.value.get(TERMINAL)?.enabled;
/** The line is written for a Unix shell, so it is not offered on Windows. */
export const canRunSetup = (): boolean => shortcutOs !== "windows" && hasTerminal();
/** A terminal in the project's folder; with variables to set, only where the line that sets them reads. */
export const canStartTerminal = (env: ProjectEnv): boolean => (env.vars.length ? canRunSetup() : hasTerminal());

const typeIn = (sessionId: string, line: string) => api.invoke({ action: "terminal.run.v1", input: { sessionId, command: line, waitSeconds: 1 } });

async function openSession(p: Pick<Project, "id">, env: ProjectEnv, name: string, line: string, what: string): Promise<boolean> {
  const failed = (why?: string) => { toast(why ? `${what} did not start: ${why}` : `${what} did not start. Open Terminal and try again.`, { icon: "warn" }); return false; };
  try {
    openView({ appId: TERMINAL });
    const s = await api.invoke({ action: "terminal.start.v1", input: { name: name.slice(0, 80), ...(env.folder ? { cwd: hostFolder(env.folder) } : {}) } });
    if (s.status === "pending") return failed("Mini is asking you first. Allow it, then try again.");
    if (s.status === "denied") return failed(s.error.message);
    const id = (s.output as { sessionId?: unknown } | null)?.sessionId;
    if (typeof id !== "string") return failed();
    expectMade(p.id, TERMINAL, id);
    if (!line) return true;
    const r = await typeIn(id, line);
    return r.status === "denied" ? failed(r.error.message) : true; // pending: Mini shows the command and asks, and it runs once allowed
  } catch (e) { return failed(e instanceof Error ? e.message : undefined); }
}

export const runSetup = (p: Pick<Project, "id" | "name">, env: ProjectEnv): Promise<boolean> => openSession(p, env, `${p.name}: setup`, setupLine(env), "Setup");
/** A new terminal where the project works: its folder, with its variables set. Its setup commands are not run. */
export const startTerminal = (p: Pick<Project, "id" | "name">, env: ProjectEnv): Promise<boolean> => openSession(p, env, p.name, setupLine({ ...env, setup: [] }), "The terminal");
/** The same variables in a session Terminal started itself (frame/projectSessionFrames.ts). False when they were not set; Terminal says so. */
export async function setVariables(sessionId: string, env: ProjectEnv): Promise<boolean> {
  if (!env.vars.length || !canRunSetup()) return false;
  try { return (await typeIn(sessionId, setupLine({ ...env, setup: [] }))).status === "ok"; } catch { return false; }
}
