// Which apps agents may use: the rows of Settings › Agent › Access, out of the actions Mini lists (each says its app's limit).
// Pure, unit tested. The limit itself is kept and enforced by the host (crates/mini-host/src/app_limits.rs).
import type { ActionInfo } from "@mini/types";
import { AGENT_APP } from "../../state/labs";

export type AgentUse = "all" | "read" | "off";
export const AGENT_USES: { value: AgentUse; label: string }[] = [
  { value: "all", label: "Can use" },
  { value: "read", label: "Can only read" },
  { value: "off", label: "Cannot use" },
];

export interface AgentApp { id: string; name: string; use: AgentUse }

type Row = Pick<ActionInfo, "id" | "appId" | "appName" | "agentUse">;
/** What a limit is kept under: the app's id, or `mcp.<server>` for each connected tool. */
const keyOf = (a: Row): string => (a.appId === "mcp" ? a.id.split(".", 2).join(".") : a.appId);

/** Every app an agent could do something in, by name. The Agent itself is not one of them. */
export function agentApps(actions: readonly Row[]): AgentApp[] {
  const rows = new Map<string, AgentApp>();
  for (const a of actions) {
    if (a.appId === AGENT_APP) continue;
    const id = keyOf(a);
    if (!rows.has(id)) rows.set(id, { id, name: a.appName.replace(/^MCP · /, ""), use: a.agentUse ?? "all" });
  }
  return [...rows.values()].sort((x, y) => x.name.localeCompare(y.name));
}

/** These reach the same files, so closing one of them alone does not keep an agent from the files. */
const FILE_APPS = ["dev.mini.files", "dev.mini.editor", "dev.mini.terminal", "dev.mini.platform"];
const STRICT: Record<AgentUse, number> = { all: 0, read: 1, off: 2 };

/** What the row of a limited file app has to add: the apps through which an agent still gets to the files. */
export function stillReaches(app: AgentApp, all: readonly AgentApp[]): string | undefined {
  if (app.use === "all" || !FILE_APPS.includes(app.id)) return undefined;
  const open = all.filter((a) => FILE_APPS.includes(a.id) && STRICT[a.use] < STRICT[app.use]).map((a) => a.name);
  if (!open.length) return undefined;
  const names = open.length === 1 ? open[0] : `${open.slice(0, -1).join(", ")} and ${open.at(-1)}`;
  return `Agents can still ${app.use === "off" ? "reach" : "change"} your files with ${names}.`;
}
