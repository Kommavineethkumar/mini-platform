// Turning Mini actions into model tools: sanitized names (with a map back), schemas passed through,
// read-mode filtering, and the agent's own actions excluded.
import { PLATFORM_APP_ID, PLATFORM_GUIDE_ACTION } from "@mini/types";
import { AGENT_APP_ID, type ActionInfo, type Mode, type ModelMessage, type ToolSpec } from "./types";

const MAX_NAME = 64;
const MAX_DESCRIPTION = 1024;

/** "provider::model" so the same model id from two providers stays distinct. */
export const modelKey = (m: { provider?: string; id: string }) => (m.provider ? `${m.provider}::${m.id}` : m.id);
export function parseModelKey(k: string | undefined): { provider?: string; model?: string } {
  if (!k) return {};
  const i = k.indexOf("::");
  return i < 0 ? { model: k } : { provider: k.slice(0, i), model: k.slice(i + 2) };
}

/** `notes.create.v1` → `notes__create__v1`. Anything outside [A-Za-z0-9_-] becomes `_`. */
export function sanitizeToolName(actionId: string): string {
  let s = actionId.replace(/\./g, "__").replace(/[^A-Za-z0-9_-]/g, "_");
  if (!s) s = "tool";
  if (s.length > MAX_NAME) s = `${s.slice(0, MAX_NAME - 9)}_${hash8(actionId)}`;
  return s;
}

/** Best-effort inverse for names that were not produced through a ToolMap. */
export function unsanitizeToolName(name: string): string {
  return name.replace(/__/g, ".");
}

function hash8(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export interface ToolMap {
  specs: ToolSpec[];
  byName: Map<string, ActionInfo>;
  nameOf: Map<string, string>;
}

/**
 * The Agent's own actions the model may call: its memory and skills. Everything else the Agent app exposes
 * (ask, cancel, lists, widgets) is for other callers and stays out of the model's tools.
 */
export const OWN_TOOLS = new Set(["agent.memory.remember.v1", "agent.memory.forget.v1", "agent.memory.recall.v1", "agent.memory.files.v1", "agent.skill.read.v1"]);
export const PROGRESSIVE_TOOL_THRESHOLD = 48;
/** Always loaded under progressive discovery, like the agent's own tools: the model can ask what Mini can do before it activates anything. */
const alwaysActive = (a: ActionInfo) => (a.appId === AGENT_APP_ID && OWN_TOOLS.has(a.id)) || isPlatformGuide(a);
const isPlatformGuide = (a: ActionInfo) => a.appId === PLATFORM_APP_ID && a.id === PLATFORM_GUIDE_ACTION;
/** A Platform tools action an allowlist must name even when it only reads. The guide is documentation and stays open. */
const platformGated = (a: ActionInfo) => a.appId === PLATFORM_APP_ID && !isPlatformGuide(a);
export const PLATFORM_NAMESPACE_HINT = "platform holds Mini's own capabilities (web requests, run a program, git, storage, reminders, notifications).";

export interface ToolFilter {
  mode: Mode;
  /** Never offer these app ids (defaults to the agent app itself). */
  excludeApps?: string[];
  /** Leave out the memory actions (the person turned memory off). */
  memory?: boolean;
  /**
   * Bot or caller action allowlist. Mutations must match; an app's reads remain available. Platform tools are the
   * exception: its reads (activity log, scratch storage, git) must match too, and only its guide is always offered.
   */
  allowedActions?: string[];
}

/** `notes.create.v1` (or its tool name) is that action; a trailing `*` is any action starting so (`notes.*`); `*` alone is any. */
export function matchesAllowedAction(a: ActionInfo, allowed: string[]): boolean {
  const toolName = sanitizeToolName(a.id);
  return allowed.some((rule) => rule.endsWith("*") ? a.id.startsWith(rule.slice(0, -1)) : rule === a.id || rule === toolName);
}

export function actionNamespace(a: ActionInfo): string {
  // Each enabled MCP connection has its own schemas. Never load every server to use one.
  if (a.appId === "mcp" && a.id.startsWith("mcp.")) return a.id.split(".", 2).join(".");
  return a.id.split(".", 1)[0] || a.appId;
}

export function progressiveCatalog(actions: ActionInfo[], activeActions: Set<string>, activeNamespaces: Set<string>): string {
  const counts = new Map<string, number>();
  const previouslyUsed = new Set<string>();
  for (const a of actions) {
    const namespace = actionNamespace(a);
    if (activeActions.has(a.id)) previouslyUsed.add(namespace);
    else if (!activeNamespaces.has(namespace)) counts.set(namespace, (counts.get(namespace) ?? 0) + 1);
  }
  const groups = [...counts].sort(([a], [b]) => Number(previouslyUsed.has(b)) - Number(previouslyUsed.has(a)) || a.localeCompare(b));
  if (!groups.length) return "";
  const shown = groups.map(([name, count]) => `${name} (${count})`);
  const hint = counts.has("platform") ? ` ${PLATFORM_NAMESPACE_HINT}` : "";
  return `Additional tool namespaces: ${shown.join(", ")}. Call activate_tools with namespace names to load their schemas.${hint}`;
}

/** Build the initially active subset of `allTools` when progressive tool discovery is enabled. */
export function initialActiveTools(offered: ActionInfo[], allTools: ToolMap, history: readonly ModelMessage[], progressive: boolean): { tools: ToolMap; activeActionIds: Set<string> } {
  if (!progressive) return { tools: allTools, activeActionIds: new Set(offered.map((a) => a.id)) };
  const usedIds = new Set<string>();
  for (const message of history) {
    if (typeof message.content === "string") continue;
    for (const block of message.content) {
      if (block.type === "tool_use") {
        const used = allTools.byName.get(block.name);
        if (used) usedIds.add(used.id);
      }
    }
  }
  const activeActionIds = new Set(offered.filter((a) => usedIds.has(a.id) || alwaysActive(a)).map((a) => a.id));
  return {
    activeActionIds,
    tools: {
      specs: allTools.specs.filter((s) => { const a = allTools.byName.get(s.name); return !!a && activeActionIds.has(a.id); }),
      byName: new Map([...allTools.byName].filter(([, a]) => activeActionIds.has(a.id))),
      nameOf: new Map([...allTools.nameOf].filter(([id]) => activeActionIds.has(id))),
    },
  };
}

/** Activate all tools in `requested` namespaces into `tools`, returning the newly loaded tool names. */
export function activateToolNamespaces(offered: ActionInfo[], allTools: ToolMap, tools: ToolMap, activeActionIds: Set<string>, activatedNamespaces: Set<string>, requested: Set<string>): string[] {
  const loaded: string[] = [];
  for (const a of offered) {
    const namespace = actionNamespace(a);
    if (!requested.has(namespace)) continue;
    const name = allTools.nameOf.get(a.id);
    if (!name || tools.byName.has(name)) continue;
    tools.byName.set(name, a);
    tools.nameOf.set(a.id, name);
    activeActionIds.add(a.id);
    activatedNamespaces.add(namespace);
    loaded.push(name);
  }
  // The complete list is already sorted. One pass replaces a scan per newly activated action.
  if (loaded.length) tools.specs = allTools.specs.filter((s) => tools.byName.has(s.name));
  return loaded;
}

/** Which actions the model may see. Read mode offers only `sideEffect: "none"`. */
export function filterActions(actions: ActionInfo[], f: ToolFilter): ActionInfo[] {
  const exclude = new Set(f.excludeApps ?? [AGENT_APP_ID]);
  return actions.filter((a) => {
    if (!a || typeof a.id !== "string") return false;
    if (exclude.has(a.appId)) {
      const ownTool = a.appId === AGENT_APP_ID && OWN_TOOLS.has(a.id) && (f.memory !== false || !a.id.startsWith("agent.memory."));
      if (!ownTool) return false;
    }
    if (f.mode === "read" && a.sideEffect !== "none") return false;
    if (f.allowedActions !== undefined && (a.sideEffect !== "none" || platformGated(a)) && !matchesAllowedAction(a, f.allowedActions)) return false;
    return true;
  });
}

const EFFECT_NOTE: Record<string, string> = {
  none: "Reads only.",
  local: "Changes data inside Mini.",
  external: "Acts outside Mini; the person may be asked first.",
  destructive: "Deletes, overwrites, spends or pushes; the person will usually be asked first.",
};

export function toObjectSchema(schema: unknown): unknown {
  if (schema && typeof schema === "object" && !Array.isArray(schema)) {
    const s = schema as Record<string, unknown>;
    if (s.type === "object" || s.properties || s.oneOf || s.anyOf || s.allOf) return s.type ? s : { type: "object", ...s };
    return { type: "object", properties: { value: s }, required: ["value"] };
  }
  return { type: "object", properties: {} };
}

export function buildTools(actions: ActionInfo[], f: ToolFilter): ToolMap {
  const byName = new Map<string, ActionInfo>();
  const nameOf = new Map<string, string>();
  const specs: ToolSpec[] = [];
  const sorted = [...filterActions(actions, f)].sort((a, b) => a.id.localeCompare(b.id));
  for (const a of sorted) {
    if (nameOf.has(a.id)) continue;
    let name = sanitizeToolName(a.id);
    for (let n = 2; byName.has(name); n++) name = `${sanitizeToolName(a.id).slice(0, MAX_NAME - 4)}_${n}`;
    byName.set(name, a);
    nameOf.set(a.id, name);
    const app = a.appName ? `${a.appName}: ` : "";
    const note = `[${a.id}] ${EFFECT_NOTE[a.sideEffect] ?? ""}`.trim();
    const head = [`${app}${a.title}.`, a.description ?? ""].filter(Boolean).join(" ").slice(0, Math.max(0, MAX_DESCRIPTION - note.length - 1));
    specs.push({ name, description: [head, note].filter(Boolean).join(" "), inputSchema: toObjectSchema(a.input) });
  }
  specs.sort((a, b) => a.name.localeCompare(b.name));
  return { specs, byName, nameOf };
}

/** Resolve a tool name the model used back to an action id. */
export function resolveTool(map: ToolMap, name: string): ActionInfo | undefined {
  return map.byName.get(name);
}
