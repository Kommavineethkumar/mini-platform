import { boundedHook } from "./hooks";
import { evaluatePermissionRules } from "./permissions";
import { contentOf } from "./snapshots";
import { BUILTIN_TEMPLATES, UI_SLASH_COMMANDS } from "./templates";
import type { AgentPlatform, Mode, PermissionRule, PromptTemplate, RunContext } from "./types";
export const MAX_COMMAND_FILES = 64;
export const MAX_COMMAND_BYTES = 32768;
const MAX_TOTAL_BYTES = MAX_COMMAND_FILES * MAX_COMMAND_BYTES * 2;
const FILE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}\.md$/;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const bytes = (s: string) => new TextEncoder().encode(s).length;
export function parseFileCommand(markdown: string, warnings: string[] = []): PromptTemplate {
  if (bytes(markdown) > MAX_COMMAND_BYTES) throw new Error("Command exceeds 32 KiB");
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(markdown);
  if (!match) throw new Error("Command needs frontmatter and a body");
  const fields = new Map<string, string>();
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    const pair = /^([a-z-]+):\s*(.*)$/.exec(line);
    if (!pair || fields.has(pair[1])) throw new Error(`Invalid command field: ${line}`);
    if (!["name", "description", "argument-hint", "model", "mode"].includes(pair[1])) { warnings.push(`Unknown command field: ${pair[1]}`); continue; }
    let value = pair[2].trim();
    if (value.startsWith('"')) { const parsed: unknown = JSON.parse(value); if (typeof parsed !== "string") throw new Error("Expected text"); value = parsed; }
    else if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1).replace(/''/g, "'");
    fields.set(pair[1], value);
  }
  const name = fields.get("name") ?? "";
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(name)) throw new Error("Invalid command name");
  if ([...UI_SLASH_COMMANDS, ...BUILTIN_TEMPLATES].some(c => c.name === name)) throw new Error(`Built-in command /${name} cannot be overridden`);
  const mode = fields.get("mode");
  if (mode !== undefined && mode !== "read" && mode !== "ask" && mode !== "full") throw new Error("Invalid command mode");
  const model = fields.get("model");
  if (model !== undefined && (!model.trim() || model.length > 300)) throw new Error("Invalid command model");
  if (!match[2].trim()) throw new Error("Command prompt is empty");
  return { id: `file:${name}`, name, description: fields.get("description") ?? "", argumentHint: fields.get("argument-hint"), body: match[2].trim(), model: fields.get("model"), mode, createdAt: 0 };
}
export interface FileCommands { commands: PromptTemplate[]; warnings: string[] }

/** Profile setting is a JSON list of {filename, content}; project calls use the same context and policy as hooks. */
export async function loadFileCommands(p: AgentPlatform, context: { mode: Mode; rules?: PermissionRule[]; task: string; scope?: RunContext; signal?: AbortSignal }): Promise<FileCommands> {
  const deadline = Date.now() + 5000;
  const commands = new Map<string, PromptTemplate>();
  const warnings: string[] = [];
  let total = 0;
  const add = (filename: unknown, content: unknown) => {
    if (typeof filename !== "string" || !FILE.test(filename) || typeof content !== "string") throw new Error("Invalid command file");
    total += bytes(content);
    if (total > MAX_TOTAL_BYTES) throw new Error("Commands exceed total loading budget");
    const role = parseFileCommand(content, warnings);
    if (!commands.has(role.name) && commands.size >= MAX_COMMAND_FILES) throw new Error("Commands limited to 64 files");
    commands.set(role.name, role);
  };
  try {
    const raw = await boundedHook(() => p.fileCommandSettings?.(), context.signal, Math.max(1, deadline - Date.now()));
    if (raw !== undefined && raw !== null && raw !== "") {
      if (typeof raw === "string" && bytes(raw) > MAX_TOTAL_BYTES) throw new Error("Command setting exceeds loading budget");
      const files: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (!Array.isArray(files) || files.length > MAX_COMMAND_FILES) throw new Error("Expected at most 64 profile command files");
      for (const file of files) {
        try {
          if (!record(file)) throw new Error("Invalid profile command file");
          add(file.filename, file.content);
        } catch (e) { warnings.push(String(e)); }
      }
    }
  } catch (e) { warnings.push(`Profile commands: ${String(e)}`); }
  if (context.scope?.project || context.scope?.workspace) {
    try {
      if (Date.now() >= deadline || context.signal?.aborted) throw new Error("Command loading stopped");
      const actions = await boundedHook(() => p.listTools(), context.signal, Math.max(1, deadline - Date.now()));
      const reader = actions.find((a) => ["editor.read.v1", "files.read.v1"].includes(a.id));
      const listing = actions.find((a) => a.id === "files.list.v1");
      if (reader && listing) {
        const invoke = async (action: string, path: string) => {
          if (Date.now() >= deadline) throw new Error("Command loading timed out");
          const input = action === listing.id ? { path } : { path, maxBytes: MAX_COMMAND_BYTES };
          const decision = evaluatePermissionRules(context.rules, { action, input }).decision;
          if (decision === "deny") throw new Error(`Command read blocked: ${path}`);
          const result = await boundedHook(() => p.invoke(action, input, context.task, decision === "ask" && context.mode === "full" ? "ask" : context.mode, context.scope), context.signal, Math.max(1, deadline - Date.now()));
          if (result.status !== "ok") throw new Error(result.status === "denied" ? result.error.message : "Command read pending approval");
          return result.output;
        };
        const output = await invoke(listing.id, ".mini/commands");
        if (!record(output) || !Array.isArray(output.entries)) throw new Error("Invalid commands directory listing");
        if (output.entries.length > 4096) throw new Error("Commands directory exceeds 4096 entries");
        const files: { name: string; size?: number }[] = [];
        for (const entry of output.entries) {
          if (record(entry) && entry.kind === "file" && typeof entry.name === "string" && FILE.test(entry.name)) files.push({ name: entry.name, ...(typeof entry.size === "number" ? { size: entry.size } : {}) });
        }
        files.sort((a, b) => a.name.localeCompare(b.name));
        if (files.length > MAX_COMMAND_FILES) warnings.push("Project commands limited to 64 files");
        for (const file of files.slice(0, MAX_COMMAND_FILES)) {
          if (total >= MAX_TOTAL_BYTES || Date.now() >= deadline || context.signal?.aborted) { warnings.push("Command loading budget reached"); break; }
          try {
            if (typeof file.size === "number" && file.size > MAX_COMMAND_BYTES) throw new Error("Command exceeds 32 KiB");
            const output = await invoke(reader.id, `.mini/commands/${file.name}`);
            const preview = record(output) && record(output.preview) ? output.preview : undefined;
            add(file.name, contentOf(output) ?? (preview?.kind === "markdown" ? contentOf(preview) : undefined));
          } catch (e) { warnings.push(`${file.name}: ${String(e)}`); }
        }
      }
    } catch (e) {
      // A workspace with no folder has no command files, as one whose folder holds none.
      if (!/not found|does not exist|no such file|no longer exists|not an accessible folder|no folder is available for this app/i.test(String(e))) warnings.push(`Project commands: ${String(e)}`);
    }
  }
  return { commands: [...commands.values()], warnings };
}
