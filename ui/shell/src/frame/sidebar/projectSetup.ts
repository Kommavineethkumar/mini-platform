// Running a project's setup commands (labs.projects): on the person's press only, as one line typed into a new Terminal session they see,
// through Terminal's own actions, asked as the person. Mini does not follow how it goes: Terminal shows it.
import type { ProjectEnv } from "@mini/types/projectEnv";
import { api } from "../../api/client";
import { setupLine } from "../../state/projectEnv";
import { shortcutOs } from "../../state/shortcuts";
import { appById, openView, toast } from "../../state/store";

const TERMINAL = "dev.mini.terminal";
/** The line is written for a Unix shell, so it is not offered on Windows. */
export const canRunSetup = (): boolean => shortcutOs !== "windows" && !!appById.value.get(TERMINAL)?.enabled;

export async function runSetup(name: string, env: ProjectEnv): Promise<boolean> {
  const failed = (why?: string) => { toast(why ? `Setup did not start: ${why}` : "Setup did not start. Open Terminal and try again.", { icon: "warn" }); return false; };
  try {
    openView({ appId: TERMINAL });
    const s = await api.invoke({ action: "terminal.start.v1", input: { name: `${name}: setup`.slice(0, 80), ...(env.folder ? { cwd: env.folder } : {}) } });
    if (s.status === "pending") return failed("Mini is asking you first. Allow it, then run the setup again.");
    if (s.status === "denied") return failed(s.error.message);
    const id = (s.output as { sessionId?: unknown } | null)?.sessionId;
    if (typeof id !== "string") return failed();
    const r = await api.invoke({ action: "terminal.run.v1", input: { sessionId: id, command: setupLine(env), waitSeconds: 1 } });
    return r.status === "denied" ? failed(r.error.message) : true; // pending: Mini shows the command and asks, and it runs once allowed
  } catch (e) { return failed(e instanceof Error ? e.message : undefined); }
}
