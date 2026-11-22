// Workspace instruction files: `AGENTS.md` and `.mini/AGENT.md`, read once per chat through the editor's (or the
// files app's) own read action, capped at 12 KB in all, cached on the chat (`conv.projectContext`) and put in front of
// the model as `<project_instructions>`. A write to one of those files drops the cache so the next turn reads it again.
import { estimateTokens } from "./compact";
import { contentOf } from "./snapshots";
import type { ActionInfo, AgentPlatform, Conversation, Mode, ProjectContextInfo, RunContext } from "./types";

export const PROJECT_INSTRUCTION_FILES = ["AGENTS.md", ".mini/AGENT.md", "CLAUDE.md"] as const;
/** Most UTF-8 bytes of instruction text loaded over all files. */
export const PROJECT_INSTRUCTIONS_MAX_BYTES = 12 * 1024;
/** Read actions tried, in order, when the host offers them. */
const READERS = ["editor.read.v1", "files.read.v1"] as const;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Does `path` name one of the instruction files (at the root or under a folder)? */
export function isProjectInstructionPath(path: unknown): boolean {
  if (typeof path !== "string" || !path.trim()) return false;
  const p = path.trim().replace(/\\/g, "/").replace(/^\.\//, "");
  return PROJECT_INSTRUCTION_FILES.some((f) => p === f || p.endsWith(`/${f}`));
}

export interface ProjectContextLoad {
  conversation: Pick<Conversation, "projectContext" | "worktree" | "projectId" | "projectWorkspace">;
  /** The host's actions (`listTools()`); read when absent. */
  actions?: readonly Pick<ActionInfo, "id">[];
  task: string;
  mode?: Mode;
  scope?: RunContext;
  now?: number;
  /** Read the files again even when the chat has a cached copy. */
  refresh?: boolean;
}

/** Cut a text to at most `max` UTF-8 bytes without splitting a character. */
function clipBytes(text: string, max: number): string {
  const bytes = encoder.encode(text);
  if (bytes.byteLength <= max) return text;
  return decoder.decode(bytes.slice(0, max)).replace(/�+$/, "");
}

/**
 * The chat's workspace instructions: its cached copy, or the instruction files read now (and cached on the chat).
 * Returns undefined when the host offers no read action. A chat whose files are missing caches an empty copy, so the
 * files are not looked up again on every turn.
 */
export async function loadProjectInstructions(p: Pick<AgentPlatform, "invoke" | "listTools">, context: ProjectContextLoad): Promise<ProjectContextInfo | undefined> {
  const conv = context.conversation;
  const root = conv.worktree?.path;
  const scope = { workspace: conv.projectWorkspace ?? context.scope?.workspace, project: conv.projectId ?? context.scope?.project };
  const source = JSON.stringify([scope.workspace, scope.project, root]);
  const cached = conv.projectContext;
  if (cached?.source === source && !context.refresh) return cached;
  const actions = context.actions ?? (await p.listTools().catch(() => [] as ActionInfo[]));
  const reader = READERS.find((id) => actions.some((a) => a.id === id));
  if (!reader) return undefined;
  const now = context.now ?? Date.now();
  const files: ProjectContextInfo["files"] = [];
  const parts: string[] = [];
  const denied: string[] = [];
  let room = PROJECT_INSTRUCTIONS_MAX_BYTES;
  for (const path of PROJECT_INSTRUCTION_FILES) {
    if (room <= 0) break;
    let text: string | undefined;
    try {
      const r = await p.invoke(reader, { path: root ? `${root.replace(/\/+$/, "")}/${path}` : path }, context.task, context.mode, scope);
      if (r.status === "ok") text = contentOf(r.output);
      // A refusal is recorded (the file may exist but this chat may not read it); "not found" is simply not loaded.
      else if (r.status === "denied" && !isNotFound(r.error)) denied.push(path);
    } catch {
      // a missing or unreadable file is simply not loaded
    }
    if (!text?.trim()) continue;
    const body = clipBytes(text.trim(), room);
    const bytes = encoder.encode(body).byteLength;
    room -= bytes;
    files.push({ path, bytes, loadedAt: now });
    parts.push(`## ${path}\n${body}`);
  }
  const info: ProjectContextInfo = { source, files, text: parts.join("\n\n"), ...(denied.length ? { denied } : {}) };
  context.conversation.projectContext = info;
  return info;
}

/** A host error that means the file does not exist (rather than that reading it was refused). */
function isNotFound(error: { code?: string } | undefined): boolean {
  return error?.code === "not_found";
}

/**
 * Each loaded file's own body, sliced out of the joined text by its recorded byte length (so a body that happens to
 * contain a `## AGENTS.md` heading cannot shift the split).
 */
export function projectInstructionBodies(info: ProjectContextInfo | undefined): { path: string; body: string }[] {
  if (!info?.text || !info.files.length) return [];
  const bytes = encoder.encode(info.text);
  const out: { path: string; body: string }[] = [];
  let at = 0;
  for (const f of info.files) {
    at += encoder.encode(`## ${f.path}\n`).byteLength;
    out.push({ path: f.path, body: decoder.decode(bytes.slice(at, at + f.bytes)) });
    at += f.bytes + 2;
  }
  return out;
}

/** The instruction text for a subset of the loaded files, in the same `## path` form `loadProjectInstructions` writes. */
export function joinProjectInstructions(parts: readonly { path: string; body: string }[]): string {
  return parts.map((x) => `## ${x.path}\n${x.body}`).join("\n\n");
}

/** Estimated tokens the instructions add to the prompt. */
export function projectTokens(info: ProjectContextInfo | undefined): number {
  return info?.text ? estimateTokens([], info.text) : 0;
}
