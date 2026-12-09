// A real Copy for Passing paper (CONTRACT § 5, "Duplicating what a pane shows"), as Notes answers it (apps/notes/src/duplicate.ts).
// When the person presses Copy to pass this pane to another Room or window, the shell asks for a duplicate (`view.duplicate`): the
// Agent copies the chat in front into a new chat "Copy of <title>" (core/branch.ts `forkConversation`), its messages up to now, as a
// thread of its own the person can go on with separately, and answers `{params: {conversationId}, title}`, so the Copy pane opens
// the new chat, not the same one.
//
// A copy is only words. No run is started and nothing is sent. A turn still going or waiting (for an approval, a question, or a
// run that stopped part way and could be resumed) stays out of the copy, with the tools it called, so nothing in the copy can
// answer or resume the original's run. The chat's lasting yes (its allow rules), its goal, checkpoints and other branches are not
// copied. Bot chats, a bot's mail threads and a task's chat are not copied: they run as someone else, so a Copy there opens the
// same chat.
//
// Undo of that Copy takes the pane away; only the person's second press then asks to delete the copy (`view.duplicate.discard`).
// The Agent removes a chat only if it made it here by `view.duplicate` and only while nobody has written in it: no message, run
// or branch since it was made, and nothing waiting in its message box. Nothing here sends anything, and a duplicate never deletes
// anything.
import type { DiscardAnswer, DuplicateAnswer, DuplicateRequest, MiniDuplicate } from "@mini/sdk";
import { forkConversation } from "./core/branch";
import type { Conversation, ConvItem, RunStatus } from "./core/types";
import type { Controller } from "./ui/controller";

/** At most this many copies are remembered for a later delete; older ones can still be deleted by hand. */
export const MAX_MADE = 20;
/** The longest name the shell takes for a copy (`DUPLICATE_LIMITS.title`). */
const TITLE_MAX = 120;

/** A run in one of these is not over: its turn stays out of a copy. */
const OPEN: ReadonlySet<RunStatus> = new Set<RunStatus>(["running", "waiting", "interrupted"]);
const busy = (c: Conversation) => c.lastStatus === "running" || c.lastStatus === "waiting";

/** "Copy of <title>": one plain line, with no control or format characters, short enough for the shell. */
export function copyTitle(title: string): string {
  const plain = title.replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim();
  return `Copy of ${plain || "chat"}`.slice(0, TITLE_MAX).trim();
}

/**
 * How many items of the thread a copy keeps: all of them, or everything before the turn of the first run that is not over (from
 * the person's message that started that turn). 0 when nothing before it would be left.
 */
export function copyEnd(items: readonly ConvItem[], isOpen: (runId: string) => boolean): number {
  const at = items.findIndex((it) => it.kind === "run" && isOpen(it.runId));
  if (at < 0) return items.length;
  for (let i = at; i >= 0; i--) if (items[i]?.kind === "user") return i;
  return 0;
}

/** What writing in a chat changes: its messages and runs, the model's history, its branches. A rename or a pin is not writing. */
export function writtenStamp(c: Conversation): string {
  return JSON.stringify([
    c.items.map((it) => it.id), c.history.length, (c.branches ?? []).map((b) => [b.id, b.items.length]),
    c.activeBranchId ?? null, c.lastRunId ?? null, c.lastStatus ?? null,
  ]);
}

export interface DuplicateDeps {
  /** Why the Agent can't make a copy now, or null. */
  refusal(): string | null;
  /** The chat in front, as it is stored now, or null when none is open (a new chat with nothing in it yet). */
  open(): Promise<Conversation | null>;
  /** Whether run `runId` of that chat is not over yet (going, waiting for an answer, or stopped part way). */
  runOpen(runId: string): Promise<boolean>;
  /** Copy chat `id` into a new chat, up to and including `itemId` (or whole), named `title`. Null when it can't. */
  fork(id: string, itemId: string | undefined, title: string): Promise<Conversation | null>;
  /** A chat as it is stored now, or null when it is not among the chats. */
  read(id: string): Promise<Conversation | null>;
  /** What waits in a chat's message box, unsent ("" when nothing). */
  draft(id: string): Promise<string>;
  /** Delete a chat. */
  remove(id: string): Promise<void>;
  /** The list of chats changed: show it again. */
  changed(): void;
}

/** `deps` is read on each request, so a view can hand its latest state. */
export function makeAgentDuplicate(depsNow: () => DuplicateDeps) {
  /** Copies this view made by `view.duplicate`: chat id -> what it held when it was made (`writtenStamp`). */
  const made = new Map<string, string>();
  return {
    made: made as ReadonlyMap<string, string>,
    /** `view.duplicate`: a new chat with the open chat's thread up to now, or null (nothing to copy, or a chat that isn't copied). */
    async duplicate(_req: DuplicateRequest): Promise<DuplicateAnswer | null> {
      const deps = depsNow();
      if (deps.refusal()) return null;
      const conv = await deps.open();
      if (!conv || conv.bot || conv.mailOf || conv.workOf || !conv.items.length) return null;
      const states = new Map<string, boolean>();
      for (const it of conv.items) if (it.kind === "run" && !states.has(it.runId)) states.set(it.runId, (busy(conv) && it.runId === conv.lastRunId) || await deps.runOpen(it.runId));
      const end = copyEnd(conv.items, (rid) => states.get(rid) === true);
      if (end === 0) return null;
      const title = copyTitle(conv.title);
      const copy = await deps.fork(conv.id, end < conv.items.length ? conv.items[end - 1]?.id : undefined, title);
      if (!copy) return null;
      made.delete(copy.id);
      made.set(copy.id, writtenStamp(copy));
      while (made.size > MAX_MADE) made.delete(made.keys().next().value as string);
      deps.changed();
      return { params: { conversationId: copy.id }, title: copy.title || title };
    },
    /** `view.duplicate.discard`, on the person's second press: delete the copy, only if this view made it and nobody wrote in it. */
    async discard(req: DuplicateRequest): Promise<DiscardAnswer> {
      const deps = depsNow();
      const id = typeof req.params?.conversationId === "string" ? req.params.conversationId : null;
      const stamp = id ? made.get(id) : undefined;
      if (!id || stamp === undefined) return { deleted: false, reason: "The Agent did not make that copy here, so it stays." };
      const now = await deps.read(id);
      if (!now) { made.delete(id); return { deleted: false, reason: "It is no longer among your chats." }; }
      if (writtenStamp(now) !== stamp) return { deleted: false, reason: "Someone wrote in it after it was made, so it stays." };
      if ((await deps.draft(id)).trim()) return { deleted: false, reason: "It has a message waiting in its box, so it stays." };
      const no = deps.refusal();
      if (no) return { deleted: false, reason: no };
      await deps.remove(id);
      made.delete(id);
      deps.changed();
      return { deleted: true };
    },
  };
}

/** The Agent view's side: its chat in front and its store. */
export function controllerDuplicateDeps(c: Controller): DuplicateDeps {
  return {
    refusal: () => null,
    open: async () => {
      const id = c.state.conv?.id;
      return id ? (await c.store.getConversation(id)) ?? null : null;
    },
    runOpen: async (rid) => {
      const status = c.state.runs[rid]?.status ?? (await c.store.getRun(rid).catch(() => undefined))?.status;
      return !!status && OPEN.has(status);
    },
    fork: async (id, itemId, title) => {
      const r = await forkConversation(c.store, id, { ...(itemId ? { itemId } : {}), title });
      return r.ok ? r.conversation : null;
    },
    read: async (id) => (await c.store.getConversation(id)) ?? null,
    draft: (id) => c.draftOf(id).catch(() => ""),
    remove: async (id) => { await c.remove(id, { forgetMemory: false, deleteFiles: false }); },
    changed: () => { void c.chatsChanged().catch(() => undefined); },
  };
}

/**
 * Answer the shell's Copy from this view (`mini.duplicate`, optional: an older SDK or a test double may have none). Asked only on
 * the person's press of Copy, and the delete only on their second press after Undo. Returns a function that stops answering.
 */
export function answerDuplicates(mini: { duplicate?: MiniDuplicate }, c: Controller): () => void {
  const acts = makeAgentDuplicate(() => controllerDuplicateDeps(c));
  const offDup = mini.duplicate?.handle((req) => acts.duplicate(req)) ?? (() => {});
  const offDiscard = mini.duplicate?.onDiscard((req) => acts.discard(req)) ?? (() => {});
  return () => { offDup(); offDiscard(); };
}
