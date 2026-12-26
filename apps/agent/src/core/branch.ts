// A chat as a graph of sessions: branches inside one chat (edit a message and branch, or continue from a run), forks into
// a new chat, and plans to restore what a run changed from its checkpoint. Nothing here ever deletes a turn: branching
// keeps the thread it leaves in `conv.branches`, and a fork copies. Pure apart from the store `forkConversation` uses.
import type { StopPoint } from "./liveboard/gates";
import { summaryMessage } from "./compact";
import { PATH_WRITERS } from "./files";
import { isUnsafeSnapshot } from "./snapshots";
import type { AgentStore } from "./store";
import { PRUNED_IMAGE } from "./vision";
import type { ActionInfo, BranchInfo, ChatForkOutput, ContentBlock, ContextAttachment, Conversation, ConvItem, FileSnapshot, InteractionMode, ModelMessage, RunCheckpoint } from "./types";

export const MAIN_BRANCH_ID = "main";
/** Most branches one chat keeps. A new one past it is refused ("full"): none is ever dropped without the person asking. */
export const MAX_BRANCHES = 40;

type NewId = (prefix: string) => string;
const defaultId: NewId = (prefix) => `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
/** A deep copy through JSON: what storage would keep anyway, and available in every runtime the agent runs in. */
const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));
const blocksOf = (m: ModelMessage): ContentBlock[] => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content);
const busy = (c: Conversation) => c.lastStatus === "running" || c.lastStatus === "waiting";

// ---------------------------------------------------------------- where a thread can be cut

/** A user message that starts a turn (it carries no tool results). The same rule compaction cuts by. */
function startsTurn(m: ModelMessage): boolean {
  return m.role === "user" && !blocksOf(m).some((b) => b.type === "tool_result");
}

const messageText = (m: ModelMessage) => blocksOf(m).map((b) => (b.type === "text" ? b.text : "")).join("\n");

/**
 * For each user item of the thread, the history index of the message that started its turn; `undefined` for turns a
 * compaction summarised away. Paired from the newest back by text, so a steering message (a turn start with no item of
 * its own) is passed over instead of shifting every turn before it.
 */
function turnStarts(items: readonly ConvItem[], history: readonly ModelMessage[]): Map<number, number | undefined> {
  const starts: number[] = [];
  history.forEach((m, i) => startsTurn(m) && starts.push(i));
  const out = new Map<number, number | undefined>();
  let h = starts.length - 1;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind !== "user") continue;
    const want = it.text.trim();
    while (h >= 0 && want && !messageText(history[starts[h]]).includes(want)) h--;
    out.set(i, h >= 0 ? starts[h] : undefined);
    if (h >= 0) h--;
  }
  return out;
}

const SUMMARY_HEAD = summaryMessage("").split("\n")[0];

type Cut = { ok: true; items: ConvItem[]; history: ModelMessage[] } | { ok: false; reason: string };

/**
 * The thread before item `end` (exclusive) and the model history that goes with it: everything before the turn of the
 * first user item that is dropped. A cut into turns a compaction summarised is refused; a cut right after the summary
 * keeps the summary, so the branch still knows what came before.
 */
function cutThread(conv: Conversation, end: number): Cut {
  const items = conv.items.slice(0, end);
  const nextUser = conv.items.findIndex((it, i) => i >= end && it.kind === "user");
  if (nextUser < 0) return { ok: true, items: clone(items), history: clone(conv.history) };
  const at = turnStarts(conv.items, conv.history).get(nextUser);
  if (at === undefined) return { ok: false, reason: "compacted" };
  const history = clone(conv.history.slice(0, at));
  if (at === 0) {
    const summary = blocksOf(conv.history[0]).find((b): b is { type: "text"; text: string } => b.type === "text" && b.text.startsWith(SUMMARY_HEAD));
    // The next message is merged into this one (appendUser), the way compaction merged the summary into its turn.
    if (summary) history.push({ role: "user", content: [{ type: "text", text: summary.text }] });
  }
  return { ok: true, items: clone(items), history };
}

/** Whether the chat can be cut to just before the person's message `itemId`: not once a summary has taken that part's place. */
export function canCutBefore(conv: Conversation, itemId: string): boolean {
  const idx = conv.items.findIndex((it) => it.id === itemId);
  return idx >= 0 && conv.items[idx]?.kind === "user" && turnStarts(conv.items, conv.history).get(idx) !== undefined;
}

const lastRunId = (items: readonly ConvItem[]) => [...items].reverse().find((it): it is Extract<ConvItem, { kind: "run" }> => it.kind === "run")?.runId;

/** Where a cut for `itemId` ends (exclusive): before a person's message unless `includeItem`, after a run or note. */
function cutEnd(conv: Conversation, idx: number, includeItem: boolean | undefined): number {
  const it = conv.items[idx];
  if (it.kind === "user") {
    if (!includeItem) return idx;
    // Its whole turn: the message and what followed it up to the next message.
    const next = conv.items.findIndex((x, i) => i > idx && x.kind === "user");
    return next < 0 ? conv.items.length : next;
  }
  return includeItem === false ? idx : idx + 1;
}

// ---------------------------------------------------------------- branches

/** Strip image data from a branch that is not on screen, so the chat stays well under one storage value. */
function stripImages(b: BranchInfo): void {
  b.items = b.items.map((it) => {
    if (it.kind !== "user" || !it.attachments?.some((a) => a.data !== undefined)) return it;
    return { ...it, attachments: it.attachments.map(({ data: _d, mediaType: _m, ...rest }) => rest) };
  });
  const pruned = { type: "text" as const, text: PRUNED_IMAGE };
  b.history = b.history.map((m) => {
    if (typeof m.content === "string" || !m.content.some((x) => x.type === "image" || (x.type === "tool_result" && Array.isArray(x.content) && x.content.some((y) => y.type === "image")))) return m;
    return {
      ...m,
      content: m.content.map((x) => {
        if (x.type === "image") return { ...pruned };
        if (x.type === "tool_result" && Array.isArray(x.content)) return { ...x, content: x.content.map((y) => (y.type === "image" ? { ...pruned } : y)) };
        return x;
      }),
    };
  });
}

/** Put the chat's active state into its branch slot (the active slot otherwise holds nothing: the chat itself is it). */
function saveActive(conv: Conversation, slot: BranchInfo, now: number): void {
  slot.items = conv.items;
  slot.history = conv.history;
  slot.updatedAt = now;
  for (const k of ["todo", "activePlan", "context", "compactions"] as const) {
    if (conv[k] === undefined) delete slot[k];
    else Object.assign(slot, { [k]: conv[k] });
  }
  stripImages(slot);
}

/** Make `slot` the chat's active state, and leave the slot itself empty (its state now lives in the chat). */
function loadActive(conv: Conversation, slot: BranchInfo): void {
  conv.items = slot.items;
  conv.history = slot.history;
  for (const k of ["todo", "activePlan", "context", "compactions"] as const) {
    if (slot[k] === undefined) delete conv[k];
    else Object.assign(conv, { [k]: slot[k] });
    delete slot[k];
  }
  slot.items = [];
  slot.history = [];
  conv.activeBranchId = slot.id;
  const rid = lastRunId(conv.items);
  if (rid) conv.lastRunId = rid;
  else delete conv.lastRunId;
}

/** Replay's undo record names the branches it switches between: once either is gone, it can no longer be undone. */
function checkReplayUndo(conv: Conversation): void {
  const u = conv.replayUndo;
  if (u && !(conv.branches?.some((b) => b.id === u.branchId) && conv.branches.some((b) => b.id === u.parentBranchId))) delete conv.replayUndo;
}

/**
 * The chat's main branch, made on first use: a chat that never branched keeps no branch list at all. A chat that has
 * branches gets its active one back when it has no main (a list from an older version).
 */
export function ensureMainBranch(conv: Conversation, now = Date.now()): BranchInfo {
  if (conv.branches?.length) {
    const main = conv.branches.find((b) => b.id === MAIN_BRANCH_ID);
    if (!conv.activeBranchId || !conv.branches.some((b) => b.id === conv.activeBranchId)) conv.activeBranchId = (main ?? conv.branches[0]).id;
    return main ?? conv.branches.find((b) => b.id === conv.activeBranchId)!;
  }
  const main: BranchInfo = { id: MAIN_BRANCH_ID, label: "Main", createdAt: conv.createdAt, updatedAt: now, items: [], history: [] };
  conv.branches = [main];
  conv.activeBranchId = MAIN_BRANCH_ID;
  return main;
}

export type BranchResult = { ok: true; branch: BranchInfo; prefillText?: string; prefillAttachments?: ContextAttachment[] } | { ok: false; reason: string };

/**
 * Start a branch at `itemId`. On a person's message ("Edit & branch") the branch ends before it and its text and
 * attachments come back to prefill the composer (with `includeItem`, the branch keeps that message's turn instead).
 * On a run or note ("Continue from here") the branch ends after it. The thread the chat leaves is kept as a branch.
 * Refused while a run is going, for an unknown item, for an item inside turns a compaction summarised, and in a chat that
 * already keeps `MAX_BRANCHES`.
 */
export function branchFromItem(conv: Conversation, itemId: string, opts: { label?: string; includeItem?: boolean; branchSummary?: string; now?: number; newId?: NewId } = {}): BranchResult {
  if (busy(conv)) return { ok: false, reason: "busy" };
  const idx = conv.items.findIndex((it) => it.id === itemId);
  if (idx < 0) return { ok: false, reason: "not_found" };
  const now = opts.now ?? Date.now();
  const item = conv.items[idx];
  if ((conv.branches?.length ?? 0) >= MAX_BRANCHES) return { ok: false, reason: "full" };
  const cut = cutThread(conv, cutEnd(conv, idx, opts.includeItem));
  if (!cut.ok) return cut;
  ensureMainBranch(conv, now);
  const active = conv.branches!.find((b) => b.id === conv.activeBranchId)!;
  saveActive(conv, active, now);
  const n = conv.branches!.length;
  const label = (opts.label ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || `Branch ${n}`;
  const summary = opts.branchSummary?.trim().slice(0, 2000);
  const branch: BranchInfo = { id: (opts.newId ?? defaultId)("br"), label, parentBranchId: active.id, forkedAtItemId: itemId, createdAt: now, updatedAt: now, items: cut.items, history: cut.history, ...(summary ? { summary } : {}) };
  // The branch starts with the parent's plan and compaction count; its checklist and context meter start fresh.
  if (active.activePlan) branch.activePlan = clone(active.activePlan);
  if (active.compactions) branch.compactions = active.compactions;
  conv.branches!.push(branch);
  loadActive(conv, branch);
  conv.updatedAt = now;
  if (item.kind !== "user" || opts.includeItem) return { ok: true, branch: { ...branch } };
  const prefillAttachments = item.attachments?.map((a): ContextAttachment => ({
    kind: a.kind as ContextAttachment["kind"],
    label: a.label,
    text: "",
    ...(a.mediaType ? { mediaType: a.mediaType } : {}),
    ...(a.data ? { data: a.data } : {}),
  }));
  return { ok: true, branch: { ...branch }, prefillText: item.text, ...(prefillAttachments?.length ? { prefillAttachments } : {}) };
}

/**
 * Start the branch a regenerated answer goes on. It ends before the person's message `itemId`, the way "Edit & branch"
 * does, so the message can be sent again as it was; the thread the chat leaves, with the earlier answer, is kept as a
 * branch. When that message already stands in for one an earlier branch replaced (the answer was regenerated before),
 * the new branch is that branch's sibling: every answer to the turn is then one list of versions ("1/3") instead of a
 * chain that hides the first. Refused, changing nothing, while a run is going, for anything but a person's message,
 * inside summarised turns, and in a full chat.
 */
export function branchForRegenerate(conv: Conversation, itemId: string, opts: { now?: number; newId?: NewId } = {}): BranchResult {
  if (busy(conv)) return { ok: false, reason: "busy" };
  const idx = conv.items.findIndex((it) => it.id === itemId);
  if (idx < 0) return { ok: false, reason: "not_found" };
  if (conv.items[idx]?.kind !== "user") return { ok: false, reason: "not_a_message" };
  // Where this turn first forked, when the open thread is itself a later version of it.
  const active = conv.branches?.find((b) => b.id === conv.activeBranchId);
  const parent = active?.parentBranchId ? conv.branches?.find((b) => b.id === active.parentBranchId) : undefined;
  const origin = active?.forkedAtItemId && parent && !conv.items.some((it) => it.id === active.forkedAtItemId) &&
    parent.items.findIndex((it) => it.id === active.forkedAtItemId) === idx ? { itemId: active.forkedAtItemId, parentId: parent.id } : undefined;
  const at = origin?.itemId ?? itemId;
  const versions = 1 + (conv.branches?.filter((b) => b.forkedAtItemId === at).length ?? 0);
  const r = branchFromItem(conv, itemId, { label: `Answer ${versions + 1}`, ...(opts.now !== undefined ? { now: opts.now } : {}), ...(opts.newId ? { newId: opts.newId } : {}) });
  if (!r.ok) return r;
  const list = conv.branches ?? [];
  const made = list.find((b) => b.id === r.branch.id);
  if (made && origin) {
    made.forkedAtItemId = origin.itemId;
    made.parentBranchId = origin.parentId;
  }
  return { ok: true, branch: { ...(made ?? r.branch) } };
}

/**
 * Why no branch can start at `itemId` now (the reasons `branchFromItem` gives), worked out without copying anything, or
 * undefined when one can. A person's message is gone from before it, an answer after it.
 */
export function branchBlocked(conv: Conversation, itemId: string): string | undefined {
  if (busy(conv)) return "busy";
  const idx = conv.items.findIndex((it) => it.id === itemId);
  if (idx < 0) return "not_found";
  if ((conv.branches?.length ?? 0) >= MAX_BRANCHES) return "full";
  const end = cutEnd(conv, idx, conv.items[idx]?.kind !== "user");
  const next = conv.items.findIndex((it, i) => i >= end && it.kind === "user");
  return next >= 0 && turnStarts(conv.items, conv.history).get(next) === undefined ? "compacted" : undefined;
}

/** Give a branch the person's own name; an empty one goes back to the name taken from its messages. False for an unknown branch. */
export function renameBranch(conv: Conversation, branchId: string, name: string): boolean {
  const b = conv.branches?.find((x) => x.id === branchId);
  if (!b) return false;
  const label = name.replace(/\s+/g, " ").trim().slice(0, 80);
  if (label) { b.label = label; b.named = true; }
  else { b.label = "Branch"; delete b.named; }
  return true;
}

/** A branch taken out of a chat, with what puts it back as it was. */
export interface RemovedBranch { branch: BranchInfo; at: number; /** Branches that were started from it. */ children: string[]; wasOpen: boolean }

/**
 * Take a branch out of the chat. The open one gives its place to the branch it started from, or else the one used last.
 * Branches started from it stay, and count as started from its own parent. Refused while a run is going, and for the last one.
 */
export function removeBranch(conv: Conversation, branchId: string, now = Date.now()): { ok: true; removed: RemovedBranch } | { ok: false; reason: string } {
  if (busy(conv)) return { ok: false, reason: "busy" };
  const list = conv.branches ?? [];
  const at = list.findIndex((b) => b.id === branchId);
  const gone = list[at];
  if (!gone) return { ok: false, reason: "branch_not_found" };
  if (list.length < 2) return { ok: false, reason: "last" };
  const wasOpen = conv.activeBranchId === branchId;
  if (wasOpen) {
    const to = list.find((b) => b.id === gone.parentBranchId) ?? list.filter((b) => b !== gone).sort((a, b) => b.updatedAt - a.updatedAt)[0]!;
    if (!switchBranch(conv, to.id, now)) return { ok: false, reason: "busy" };
  }
  const children: string[] = [];
  for (const b of list) {
    if (b.parentBranchId !== branchId) continue;
    children.push(b.id);
    if (gone.parentBranchId) b.parentBranchId = gone.parentBranchId;
    else delete b.parentBranchId;
  }
  list.splice(at, 1);
  checkReplayUndo(conv);
  conv.updatedAt = now;
  return { ok: true, removed: { branch: gone, at, children, wasOpen } };
}

/** Put back a branch `removeBranch` took out, where it was in the list; one that was open is opened again when the chat is idle. */
export function putBackBranch(conv: Conversation, r: RemovedBranch, now = Date.now()): boolean {
  if (conv.branches?.some((b) => b.id === r.branch.id)) return true;
  if ((conv.branches?.length ?? 0) >= MAX_BRANCHES) return false;
  ensureMainBranch(conv, now);
  const list = conv.branches!;
  list.splice(Math.min(r.at, list.length), 0, clone(r.branch));
  for (const b of list) if (r.children.includes(b.id)) b.parentBranchId = r.branch.id;
  if (r.wasOpen && !busy(conv)) switchBranch(conv, r.branch.id, now);
  conv.updatedAt = now;
  return true;
}

/**
 * The model history of a branch whose own was let go to save space (store.ts `trimBranches`), from what the person sees of it:
 * each message and the reply to it, without the steps between. `reply` gives a run's text.
 */
export function historyFromThread(items: readonly ConvItem[], reply: (runId: string) => string | undefined): ModelMessage[] {
  const out: ModelMessage[] = [];
  for (const it of items) {
    const said = it.kind === "user" ? { role: "user" as const, text: it.text } : it.kind === "run" ? { role: "assistant" as const, text: reply(it.runId)?.trim() ?? "" } : undefined;
    if (!said?.text) continue;
    const last = out[out.length - 1];
    if (last?.role === said.role) last.content = `${last.content as string}\n\n${said.text}`;
    else if (last || said.role === "user") out.push({ role: said.role, content: said.text });
  }
  return out;
}

/** Make another branch the active one; the one it leaves is kept. `false` for an unknown branch or while a run is going. */
export function switchBranch(conv: Conversation, branchId: string, now = Date.now()): boolean {
  if (!conv.branches?.length) return false;
  if (branchId === conv.activeBranchId) return true;
  const target = conv.branches.find((b) => b.id === branchId);
  if (!target || busy(conv)) return false;
  ensureMainBranch(conv, now);
  const active = conv.branches.find((b) => b.id === conv.activeBranchId);
  if (active) saveActive(conv, active, now);
  loadActive(conv, target);
  target.updatedAt = now;
  conv.updatedAt = now;
  return true;
}

// ---------------------------------------------------------------- forks

export type ForkResult = { ok: true; conversation: Conversation; forkOf: ChatForkOutput["forkOf"] } | { ok: false; reason: string };

/**
 * Copy a chat into a new one, up to `itemId` (a person's message keeps its turn; a run or note is the last item kept)
 * or whole. The fork is an ordinary chat in the same project, with the same pinned context and mode; the source is
 * left as it is. The fork's thread lists the source's runs: they stay the source's (see `AgentStore.ownedRuns`).
 */
export async function forkConversation(store: AgentStore, convId: string, opts: { itemId?: string; title?: string; now?: number; newId?: NewId; /** Cut at a moment of its board instead (liveboard/moments.ts). */ cut?: Pick<Conversation, "items" | "history" | "boardSeed"> & { /** The stop points that were down then. */ gates?: StopPoint[] } } = {}): Promise<ForkResult> {
  const src = await store.getConversation(convId);
  if (!src) return { ok: false, reason: "not_found" };
  let end = src.items.length;
  if (opts.itemId) {
    const idx = src.items.findIndex((it) => it.id === opts.itemId);
    if (idx < 0) return { ok: false, reason: "item_not_found" };
    end = cutEnd(src, idx, true);
  }
  const cut = opts.cut ? { ok: true as const, items: clone(opts.cut.items), history: clone(opts.cut.history) } : cutThread(src, end);
  if (!cut.ok) return cut;
  const now = opts.now ?? Date.now();
  const forkOf: ChatForkOutput["forkOf"] = { conversationId: src.id, title: src.title, ...(opts.itemId ? { itemId: opts.itemId } : {}), at: now };
  const title = (opts.title ?? "").replace(/\s+/g, " ").trim().slice(0, 120) || `${src.title} (fork)`.slice(0, 120);
  const rid = lastRunId(cut.items);
  const conversation: Conversation = {
    id: (opts.newId ?? defaultId)("conv"),
    title,
    titleSet: true,
    createdAt: now,
    updatedAt: now,
    items: cut.items,
    history: cut.history,
    forkOf,
    ...(rid ? { lastRunId: rid } : {}),
    ...(src.compactions && cut.history.length ? { compactions: src.compactions } : {}),
    ...(src.project ? { project: src.project } : {}),
    ...(src.projectId ? { projectId: src.projectId } : {}),
    ...(src.projectWorkspace ? { projectWorkspace: src.projectWorkspace } : {}),
    ...(src.worktree ? { worktree: { ...src.worktree } } : {}),
    ...(src.projectFolder ? { projectFolder: src.projectFolder } : {}),
    ...(src.memoryOff ? { memoryOff: true } : {}),
    ...(src.canvas !== undefined ? { canvas: src.canvas } : {}),
    ...(src.brought ? { brought: clone(src.brought) } : {}),
    ...(src.planFirst !== undefined ? { planFirst: src.planFirst } : {}),
    ...(src.pinnedContext?.length ? { pinnedContext: clone(src.pinnedContext) } : {}),
    ...(src.interactionMode ? { interactionMode: src.interactionMode } : {}),
    ...(src.setup ? { setup: src.setup } : {}),
    // Another way on a board starts with that board, and keeps what the person set on it.
    ...(opts.cut?.boardSeed ? { boardSeed: opts.cut.boardSeed, canvas: true, ...(src.tune || opts.cut.gates?.length ? { tune: { ...src.tune, floor: undefined, gates: opts.cut.gates?.length ? clone(opts.cut.gates) : undefined } } : {}) } : {}),
  };
  const saved = await store.saveConversation(conversation);
  return { ok: true, conversation: saved, forkOf };
}

/** What "Fork from here" at an item would copy into the new chat, for the confirm card; worked out without changing anything. */
export type ForkPreview =
  | {
      ok: true;
      /** Your messages, the agent's answers (runs) and notes the new chat starts with. */
      messages: number;
      answers: number;
      notes: number;
      /** Where the copy ends: at your message (it keeps that message's whole turn) or after an answer or note. */
      at: "message" | "answer";
      /** What else the new chat takes from this one. */
      project?: string;
      pinned: number;
      mode?: InteractionMode;
      worktree?: string;
      memoryOff: boolean;
      /** This chat has other branches, which stay here: only the open one is copied. */
      onlyOpenBranch: boolean;
    }
  | { ok: false; reason: string };

/** The same cut `forkConversation` makes at `itemId`, counted. Refused for an unknown item and inside summarised turns. */
export function forkPreview(conv: Conversation, itemId: string): ForkPreview {
  const idx = conv.items.findIndex((it) => it.id === itemId);
  const item = conv.items[idx];
  if (!item) return { ok: false, reason: "item_not_found" };
  const end = cutEnd(conv, idx, true);
  const cut = cutThread(conv, end);
  if (!cut.ok) return cut;
  const count = (k: ConvItem["kind"]) => cut.items.filter((it) => it.kind === k).length;
  return {
    ok: true,
    messages: count("user"),
    answers: count("run"),
    notes: count("note"),
    at: item.kind === "user" ? "message" : "answer",
    ...(conv.project ? { project: conv.project } : {}),
    pinned: conv.pinnedContext?.length ?? 0,
    ...(conv.interactionMode && conv.interactionMode !== "act" ? { mode: conv.interactionMode } : {}),
    ...(conv.worktree ? { worktree: conv.worktree.branch } : {}),
    memoryOff: !!conv.memoryOff,
    onlyOpenBranch: (conv.branches?.length ?? 0) > 1,
  };
}

// ---------------------------------------------------------------- checkpoints

/** The checkpoint taken when a run started (the newest, if there are several). */
export function findCheckpointForItem(conv: Conversation, runId: string): RunCheckpoint | undefined {
  const list = conv.checkpoints ?? [];
  for (let i = list.length - 1; i >= 0; i--) if (list[i].runId === runId) return list[i];
  return undefined;
}

export interface RestoreStep {
  action: string;
  input: Record<string, unknown>;
  description: string;
}

const appPrefix = (action: string) => action.split(".").slice(0, -2).join(".");

/**
 * The host actions that put back what a run changed, newest change first: a file or note it replaced gets its content
 * from before the run; one it made is deleted. One step per file, from its first snapshot (what was there before the
 * run). A file it replaced without a saved copy cannot be restored and is left out, and so is one whose only copy was
 * shortened (`truncated`, or an older inline copy ending in the `…[N more characters]` cut): writing that back would
 * destroy the rest of the file. A copy kept only out of band (`contentRef`) needs `rewindFiles`, which can load it.
 * With `actions`, steps whose action the host does not have are left out too.
 */
export function checkpointRestorePlan(checkpoint: RunCheckpoint, actions?: readonly Pick<ActionInfo, "id">[]): RestoreStep[] {
  const first = new Map<string, FileSnapshot>();
  for (const f of [...checkpoint.files].sort((a, b) => a.at - b.at)) {
    const key = `${f.app}\u0000${f.id ?? ""}\u0000${f.path ?? ""}`;
    if ((f.id || f.path) && !first.has(key)) first.set(key, f);
  }
  const have = actions ? new Set(actions.map((a) => a.id)) : undefined;
  const steps: RestoreStep[] = [];
  for (const f of [...first.values()].reverse()) {
    const name = f.title ?? f.path ?? f.id!;
    const prefix = appPrefix(f.action);
    if (!prefix) continue;
    let step: RestoreStep | undefined;
    if (f.existed) {
      if (f.beforeContent === undefined || isUnsafeSnapshot(f)) continue;
      step = f.path
        ? { action: PATH_WRITERS.has(f.action) ? f.action : `${prefix}.write.v1`, input: { path: f.path, content: f.beforeContent }, description: `Restore ${name} to how it was before the run` }
        : { action: `${prefix}.update.v1`, input: { id: f.id!, text: f.beforeContent }, description: `Restore ${name} to how it was before the run` };
    } else {
      step = { action: f.deleteAction ?? `${prefix}.delete.v1`, input: f.id ? { id: f.id } : { path: f.path! }, description: `Delete ${name}, which the run created` };
    }
    if (have && !have.has(step.action)) continue;
    steps.push(step);
  }
  return steps;
}
