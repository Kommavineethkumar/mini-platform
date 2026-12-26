import { boundedHook } from "./hooks";
import { evaluatePermissionRules } from "./permissions";
import { contentOf } from "./snapshots";
import { resolveRole } from "./roles";
import type { AgentPlatform, Mode, PermissionRule, RoleSpec, RunContext } from "./types";

export const MAX_AGENT_FILES = 64;
export const MAX_AGENT_BYTES = 65_536;
const MAX_TOTAL_BYTES = 262_144;
const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const FILE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}\.md$/;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const bytes = (s: string) => new TextEncoder().encode(s).length;
const scalar = (s: string): string => {
  const t = s.trim();
  if (t.startsWith('"')) { const v: unknown = JSON.parse(t); if (typeof v !== "string") throw new Error("Expected text"); return v; }
  return t.startsWith("'") && t.endsWith("'") ? t.slice(1, -1).replace(/''/g, "'") : t;
};

/** A deliberately small frontmatter grammar: scalar fields and inline or indented string lists. */
export function parseFileAgent(markdown: string): RoleSpec {
  if (bytes(markdown) > MAX_AGENT_BYTES) throw new Error("Agent exceeds 64 KiB");
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(markdown);
  if (!match) throw new Error("Agent needs frontmatter and a prompt body");
  const fields = new Map<string, string | string[]>();
  let list: string[] | undefined;
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    const item = /^\s+-\s+(.+)$/.exec(line);
    if (item && list) { list.push(scalar(item[1])); continue; }
    const pair = /^([A-Za-z]+):\s*(.*)$/.exec(line);
    if (!pair || fields.has(pair[1]) || !["name", "description", "model", "mode", "maxSteps", "allowedActions", "skills"].includes(pair[1])) throw new Error(`Invalid agent field: ${line}`);
    list = undefined;
    if (pair[1] === "allowedActions" || pair[1] === "skills") {
      const raw = pair[2].trim();
      if (raw && !(raw.startsWith("[") && raw.endsWith("]"))) throw new Error("Expected a string list");
      list = raw ? raw.slice(1, -1).split(",").filter((s) => s.trim()).map(scalar) : [];
      fields.set(pair[1], list);
    } else fields.set(pair[1], scalar(pair[2]));
  }
  const text = (key: string) => { const v = fields.get(key); return typeof v === "string" ? v : undefined; };
  const name = text("name");
  if (!name || !NAME.test(name) || name === "custom" || resolveRole(name)) throw new Error("Agent name is invalid or reserved");
  const mode = text("mode");
  if (mode !== undefined && mode !== "read" && mode !== "ask" && mode !== "full") throw new Error("Invalid agent mode");
  const maxSteps = text("maxSteps") === undefined ? undefined : Number(text("maxSteps"));
  if (maxSteps !== undefined && (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 50)) throw new Error("maxSteps must be 1–50");
  const strings = (key: string) => {
    const v = fields.get(key);
    if (v === undefined) return undefined;
    if (!Array.isArray(v) || v.length > 32 || v.some((s) => !s.trim() || s.length > 300 || s.includes("\0"))) throw new Error(`Invalid ${key}`);
    return v;
  };
  const instructions = match[2].trim();
  if (!instructions) throw new Error("Agent prompt is empty");
  const model = text("model");
  if (model !== undefined && (!model.trim() || model.length > 300)) throw new Error("Invalid agent model");
  return { id: name, label: name, description: (text("description") ?? "").slice(0, 300), instructions, mode, model, maxSteps, allowedActions: strings("allowedActions"), skills: strings("skills") };
}

export interface FileAgents { roles: RoleSpec[]; warnings: string[] }

/** Profile setting is a JSON list of {filename, content}; project calls use the same context and policy as hooks. */
export async function loadFileAgents(p: AgentPlatform, context: { mode: Mode; rules?: PermissionRule[]; task: string; scope?: RunContext; signal?: AbortSignal }): Promise<FileAgents> {
  const deadline = Date.now() + 5000;
  const roles = new Map<string, RoleSpec>();
  const warnings: string[] = [];
  let total = 0;
  const add = (filename: unknown, content: unknown) => {
    if (typeof filename !== "string" || !FILE.test(filename) || typeof content !== "string") throw new Error("Invalid agent file");
    total += bytes(content);
    if (total > MAX_TOTAL_BYTES) throw new Error("Agents exceed 256 KiB total");
    const role = parseFileAgent(content);
    roles.set(role.id, role);
  };
  try {
    const raw = await boundedHook(() => p.fileAgentSettings?.(), context.signal, Math.max(1, deadline - Date.now()));
    if (raw !== undefined && raw !== null && raw !== "") {
      if (typeof raw === "string" && bytes(raw) > MAX_TOTAL_BYTES) throw new Error("Agent setting exceeds 256 KiB");
      const files: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (!Array.isArray(files) || files.length > MAX_AGENT_FILES) throw new Error("Expected at most 64 profile agent files");
      for (const file of files) {
        try {
          if (!record(file)) throw new Error("Invalid profile agent file");
          add(file.filename, file.content);
        } catch (e) { warnings.push(String(e)); }
      }
    }
  } catch (e) { warnings.push(`Profile agents: ${String(e)}`); }
  if (context.scope?.project || context.scope?.workspace) {
    try {
      if (Date.now() >= deadline || context.signal?.aborted) throw new Error("Agent loading stopped");
      const actions = await boundedHook(() => p.listTools(), context.signal, Math.max(1, deadline - Date.now()));
      const reader = actions.find((a) => ["editor.read.v1", "files.read.v1"].includes(a.id));
      const listing = actions.find((a) => a.id === "files.list.v1");
      if (reader && listing) {
        const invoke = async (action: string, path: string) => {
          if (Date.now() >= deadline) throw new Error("Agent loading timed out");
          const input = action === listing.id ? { path } : { path, maxBytes: MAX_AGENT_BYTES };
          const decision = evaluatePermissionRules(context.rules, { action, input }).decision;
          if (decision === "deny") throw new Error(`Agent read blocked: ${path}`);
          const result = await boundedHook(() => p.invoke(action, input, context.task, decision === "ask" && context.mode === "full" ? "ask" : context.mode, context.scope), context.signal, Math.max(1, deadline - Date.now()));
          if (result.status !== "ok") throw new Error(result.status === "denied" ? result.error.message : "Agent read pending approval");
          return result.output;
        };
        const output = await invoke(listing.id, ".mini/agents");
        if (!record(output) || !Array.isArray(output.entries)) throw new Error("Invalid agents directory listing");
        if (output.entries.length > 4096) throw new Error("Agents directory exceeds 4096 entries");
        const files: { name: string; size?: number }[] = [];
        for (const entry of output.entries) {
          if (record(entry) && entry.kind === "file" && typeof entry.name === "string" && FILE.test(entry.name)) files.push({ name: entry.name, ...(typeof entry.size === "number" ? { size: entry.size } : {}) });
        }
        files.sort((a, b) => a.name.localeCompare(b.name));
        if (files.length > MAX_AGENT_FILES) warnings.push("Project agents limited to 64 files");
        for (const file of files.slice(0, MAX_AGENT_FILES)) {
          if (total >= MAX_TOTAL_BYTES || Date.now() >= deadline || context.signal?.aborted) { warnings.push("Agent loading budget reached"); break; }
          try {
            if (typeof file.size === "number" && file.size > MAX_AGENT_BYTES) throw new Error("Agent exceeds 64 KiB");
            const output = await invoke(reader.id, `.mini/agents/${file.name}`);
            const preview = record(output) && record(output.preview) ? output.preview : undefined;
            add(file.name, contentOf(output) ?? (preview?.kind === "markdown" ? contentOf(preview) : undefined));
          } catch (e) { warnings.push(`${file.name}: ${String(e)}`); }
        }
      }
    } catch (e) {
      if (!/not found|does not exist|no such file|no longer exists|not an accessible folder|no folder is available for this app/i.test(String(e))) warnings.push(`Project agents: ${String(e)}`);
    }
  }
  return { roles: [...roles.values()], warnings };
}

export function fileAgentsBlock(roles: RoleSpec[]): string {
  return roles.length ? `File-defined delegate roles (use the name as delegate's role):\n${roles.map((r) => `- ${r.id}: ${r.description.replace(/[\r\n<>`]/g, " ")}`).join("\n")}` : "";
}
