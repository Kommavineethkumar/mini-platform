/**
 * Building a context preview before a run, saving it as a draft, and re-checking it when it is reopened (Prompt 35).
 *
 * The preview collects the run's sources with the same pieces the loop uses (`selectMemory`, `readBotSkills`,
 * `loadProjectInstructions`, `contextItems`, `deniedItems`), from the same chat and run options. If the two ever
 * disagree, the launch gate in `loop.ts` fails safe: an item that differs from what was reviewed blocks the run, and an
 * item the review never listed is left out and recorded as "not reviewed". Nothing unreviewed is ever sent.
 */
import { contextItems, deniedItems, readBotSkills, selectMemory, NO_MEMORY, type ContextItem, type ContextPreview, type ContextProblem, type ContextReview, type ContextScope, type MemorySelection, type RunSources } from "./context-review";
import { chatScope } from "./session";
import { loadRules } from "./person-rules";
import { loadProjectInstructions } from "./project-context";
import { walledInstructions } from "./customs-instructions";
import { withGuide } from "./team/guide";
import { DEFAULT_MEMORY_CONFIG } from "./memory/config";
import type { MemoryContext } from "./memory/types";
import { roomFields, roomOfContext } from "./memory/rooms";
import { memoryEnabled } from "./memory/switch";
import { stricterMode } from "./guard";
import { K } from "./store";
import type { ActionInfo, AgentPlatform, ContextAttachment, Conversation, RunOptions } from "./types";

export interface PreviewInput {
  text: string;
  attachments?: readonly ContextAttachment[];
  /** The chat the run goes to; a new chat when absent. */
  conversation?: Conversation;
  options: RunOptions;
}

/** The scope a run of this chat is reviewed in: the same one `runTurn` gates against. */
export function reviewScopeOf(conv: Conversation | undefined, opts: RunOptions): ContextScope {
  const s = chatScope(conv, opts) ?? opts.context;
  return { workspace: s?.workspace, project: s?.project };
}

/** What a run of `input` would read, item by item, with where it would go. Nothing is sent and nothing is saved. */
export async function previewContext(p: AgentPlatform, input: PreviewInput): Promise<ContextPreview> {
  const opts = input.options;
  const now = p.now ? p.now() : Date.now();
  // A copy: loading instructions caches them on the chat it is given, and a preview must not change the caller's chat.
  const conv: Conversation = input.conversation ? { ...input.conversation } : { id: "", title: "", createdAt: now, updatedAt: now, items: [], history: [] };
  const scope = reviewScopeOf(input.conversation, opts);
  const readOnly = opts.interactionMode === "plan" || opts.interactionMode === "review";
  const mode = readOnly ? stricterMode(opts.mode, "read") : opts.mode;

  let memory: MemorySelection = NO_MEMORY;
  if (scope.workspace === opts.context?.workspace && opts.memory !== false && !conv.memoryOff && (await memoryEnabled(p.store, { project: scope.project }))) {
    const cfg = opts.memoryConfig ?? DEFAULT_MEMORY_CONFIG;
    const ctx: MemoryContext = {
      workspace: opts.context?.workspace,
      org: opts.context?.org,
      project: scope.project,
      chatId: conv.id,
      workspaceName: opts.context?.workspaceName,
      projectName: conv.project ?? opts.context?.projectName,
      ...roomFields(roomOfContext(opts.context)),
    };
    const { MemoryEngine } = await import("./memory/engine-entry");
    const engine = new MemoryEngine({ kv: p.store, person: p.personStore, config: cfg, now: () => (p.now ? p.now() : Date.now()), tz: opts.tzOffsetMinutes });
    try { memory = await selectMemory(engine, ctx, input.text, cfg, false); } catch { /* memory never stops a run, nor its preview */ }
  }
  // Read in the chat's own workspace and project, as the run reads them.
  const { skills, unverified, waiting } = await readBotSkills(p, opts.roleSpec?.skills ?? (conv.bot ? conv.botSkills : undefined), undefined, chatScope(conv, opts));
  const projectScoped = !!(conv.projectId || opts.context?.project || opts.context?.workspace);
  let actions: ActionInfo[] = [];
  if (projectScoped) { try { actions = await p.listTools(); } catch { actions = []; } }
  // Customs (labs), round forty: an instruction file a run wrote in another Room is left out here as the run leaves it out.
  const room = roomOfContext(opts.context);
  const workspace = (opts.context as { workspace?: unknown } | undefined)?.workspace;
  const here = room ? { room, ...(typeof workspace === "string" && workspace ? { workspace } : {}) } : undefined;
  const files = projectScoped
    ? (await walledInstructions(p.store, await loadProjectInstructions(p, { conversation: conv, actions, task: "preview", mode, scope: chatScope(conv, opts), now }).catch(() => undefined), here, conv.worktree?.path)).info
    : undefined;
  const project = await withGuide(p.store, files, conv, scope);

  const sources: RunSources = {
    scope,
    attachments: input.attachments,
    pinned: opts.pinnedContext ?? conv.pinnedContext,
    project,
    memoryCore: memory.coreItems,
    memoryRecalled: memory.recalledItems,
    memoryProfile: memory.profileItems,
    memoryPages: memory.profilePages,
    skills,
    unverifiedSkills: [...unverified, ...waiting],
    rules: (await loadRules(p).catch(() => [])).filter((r) => r.on),
  };
  return {
    scope,
    destination: { provider: opts.provider, model: opts.model, fallbackModel: opts.fallbackModel },
    items: await contextItems(sources),
    denied: deniedItems(sources),
    createdAt: now,
  };
}

/** The review a launch carries: the previewed items the person kept, at the revisions they saw. */
export function reviewFrom(preview: ContextPreview, removed: readonly string[], onProblem: ContextReview["onProblem"] = "block"): ContextReview {
  const gone = new Set(removed);
  return {
    scope: preview.scope,
    destination: preview.destination,
    items: preview.items.filter((x) => !gone.has(x.id)).map((x) => ({ id: x.id, revision: x.revision })),
    removed: preview.items.filter((x) => gone.has(x.id)).map((x) => x.id),
    onProblem,
  };
}

// ---------------------------------------------------------------- saved drafts

/** A review the person has not launched yet, kept with the chat so closing the view does not lose it. */
export interface ContextDraft {
  text: string;
  attachments: ContextAttachment[];
  preview: ContextPreview;
  removed: string[];
  savedAt: number;
}

export const draftKey = (convId: string | undefined) => K.contextDraft(convId ?? "new");

export async function saveContextDraft(p: Pick<AgentPlatform, "store">, convId: string | undefined, draft: ContextDraft): Promise<void> {
  await p.store.set(draftKey(convId), draft);
}

export async function loadContextDraft(p: Pick<AgentPlatform, "store">, convId: string | undefined): Promise<ContextDraft | undefined> {
  const d = await p.store.get<ContextDraft>(draftKey(convId));
  return d && Array.isArray(d.preview?.items) ? d : undefined;
}

export async function clearContextDraft(p: Pick<AgentPlatform, "store">, convId: string | undefined): Promise<void> {
  if (p.store.delete) await p.store.delete(draftKey(convId));
  else await p.store.set(draftKey(convId), undefined);
}

/** How one item of a reopened draft stands against what a run would read now. */
export type DraftItemState = "unchanged" | "new" | Exclude<ContextProblem, "scope_changed" | "destination_changed">;

export interface DraftRecheck {
  /** Every item of the saved draft and every item a run would read now, each with its state. Removed items stay removed. */
  items: { item: ContextItem; state: DraftItemState; removed: boolean }[];
  scopeChanged: boolean;
  destinationChanged: boolean;
  /** True when nothing differs: launching the saved review would send exactly what it lists. */
  clean: boolean;
}

/**
 * Compare a reopened draft with a fresh preview. Nothing is refreshed or substituted: a changed item is shown as
 * changed (with its new revision, for the person to accept by reviewing again), a vanished one as missing, a refused
 * one as denied, and an item that was not in the draft as new. Only matching ids count, so a same-named item from
 * another project is a different item: the original shows as missing and the other one as new.
 */
export function recheckDraft(draft: Pick<ContextDraft, "preview" | "removed">, fresh: ContextPreview): DraftRecheck {
  const now = new Map(fresh.items.map((x) => [x.id, x]));
  const denied = new Set(fresh.denied.map((x) => x.id));
  const removed = new Set(draft.removed);
  const saved = new Set(draft.preview.items.map((x) => x.id));
  const items: DraftRecheck["items"] = draft.preview.items.map((old) => {
    const cur = now.get(old.id);
    const state: DraftItemState = cur ? (cur.revision === old.revision ? "unchanged" : "changed") : denied.has(old.id) ? "denied" : "missing";
    return { item: cur ?? old, state, removed: removed.has(old.id) };
  });
  for (const x of fresh.items) if (!saved.has(x.id)) items.push({ item: x, state: "new", removed: false });
  const scopeChanged = (draft.preview.scope.workspace ?? "") !== (fresh.scope.workspace ?? "") || (draft.preview.scope.project ?? "") !== (fresh.scope.project ?? "");
  const a = draft.preview.destination, b = fresh.destination;
  const destinationChanged = (a.provider ?? "") !== (b.provider ?? "") || (a.model ?? "") !== (b.model ?? "") || (a.fallbackModel ?? "") !== (b.fallbackModel ?? "");
  const clean = !scopeChanged && !destinationChanged && items.every((x) => x.removed || x.state === "unchanged");
  return { items, scopeChanged, destinationChanged, clean };
}
