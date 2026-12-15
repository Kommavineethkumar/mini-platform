// Compare branches (AGT-23): two threads side by side from the point where they split, read-only. The open thread is on
// the left; the other is one of this chat's other branches, the chat this one was forked from, or a chat forked from
// this one. A fork and a branch copy their items with the same ids, so the split is where the ids stop matching.
// Pure apart from `loadBranchCompare`, which only reads the store.
import { isMiniError } from "@mini/sdk";
import { MAIN_BRANCH_ID } from "../../core/branch";
import type { Conversation, ConversationSummary, ConvItem, Run } from "../../core/types";

export interface CompareChoice {
  /** `branch:<id>` for a branch of this chat, `chat:<id>` for another chat. */
  key: string;
  label: string;
  /** How it relates to the open thread, in a few words. */
  detail: string;
  /** Latest known saved summary of a selected source/fork, not a snapshot or an access check. */
  summaryWitness?: string;
}

type CompareChat = Pick<ConversationSummary, "id" | "title" | "forkOf"> &
  Partial<Pick<ConversationSummary, "updatedAt" | "lastRunId" | "lastStatus">>;

function chatChoice(chat: CompareChat, detail: string, label = chat.title): CompareChoice {
  return { key: "chat:" + chat.id, label, detail,
    ...(chat.updatedAt === undefined ? {} : {
      summaryWitness: JSON.stringify([chat.updatedAt, chat.lastRunId, chat.lastStatus, label]),
    }) };
}

/**
 * What the open thread can be compared with, the likeliest first: the chat it was forked from, the branch it was made
 * from, the chat's other branches, then chats forked from it. Empty when there is nothing to compare.
 */
export function compareChoices(conv: Pick<Conversation, "id" | "branches" | "activeBranchId" | "forkOf">, convs: readonly CompareChat[]): CompareChoice[] {
  const out: CompareChoice[] = [];
  const src = conv.forkOf;
  const source = src ? convs.find((x) => x.id === src.conversationId) : undefined;
  if (src && source) out.push(chatChoice(source, "The chat this was forked from", source.title || src.title));
  const branches = conv.branches ?? [];
  if (branches.length > 1) {
    const activeId = conv.activeBranchId ?? MAIN_BRANCH_ID;
    const parent = branches.find((b) => b.id === activeId)?.parentBranchId;
    const others = branches.filter((b) => b.id !== activeId).sort((a, b) => Number(b.id === parent) - Number(a.id === parent));
    for (const b of others) out.push({ key: `branch:${b.id}`, label: b.label, detail: b.id === parent ? "The branch this one started from" : "Another branch of this chat" });
  }
  for (const x of convs) {
    if (x.id !== conv.id && x.forkOf?.conversationId === conv.id) out.push(chatChoice(x, "Forked from this chat"));
  }
  return out;
}

export interface CompareSplit {
  /** How many items both threads share from the start. */
  shared: number;
  /** The last shared item: the point they split after. Absent when they share nothing. */
  forkItem?: ConvItem;
  /** Each thread from the split on. */
  left: ConvItem[];
  right: ConvItem[];
}

/** Split two threads where their items stop being the same. */
export function splitThreads(left: readonly ConvItem[], right: readonly ConvItem[]): CompareSplit {
  let shared = 0;
  while (shared < left.length && shared < right.length && left[shared]?.id === right[shared]?.id) shared++;
  const forkItem = shared > 0 ? left[shared - 1] : undefined;
  return { shared, ...(forkItem ? { forkItem } : {}), left: left.slice(shared), right: right.slice(shared) };
}

export interface CompareSide {
  label: string;
  items: ConvItem[];
}

export interface BranchCompare {
  key: string;
  left: CompareSide;
  right: CompareSide;
  split: CompareSplit;
  /** The runs both sides show after the split, as stored (the open chat's own already in the view are reused). */
  runs: Record<string, Run>;
  /** A temporary read failure, not a confirmed missing answer. */
  unavailableRuns?: ReadonlySet<string>;
}

export interface CompareStore {
  getConversation(id: string): Promise<Conversation | undefined>;
  getRun(id: string, options: { readOnly: true }): Promise<Run | undefined>;
}

/** The label the open thread goes by on the left. */
export function openThreadLabel(conv: Pick<Conversation, "title" | "branches" | "activeBranchId">): string {
  const branches = conv.branches ?? [];
  if (branches.length < 2) return conv.title || "This chat";
  return branches.find((b) => b.id === (conv.activeBranchId ?? MAIN_BRANCH_ID))?.label ?? "This branch";
}

/**
 * Read both sides of a comparison: the open thread and the one `key` names, split, with the runs each shows after the
 * split. Reads only; an unknown key, a branch that is gone or a chat that was deleted answers with the reason.
 */
export async function loadBranchCompare(store: CompareStore, conv: Conversation, convs: readonly CompareChat[], key: string, known: Record<string, Run> = {}): Promise<BranchCompare | { error: string }> {
  const choice = compareChoices(conv, convs).find((x) => x.key === key);
  if (!choice) return { error: "There is nothing to compare with here any more." };
  let right: CompareSide;
  if (key.startsWith("branch:")) {
    const b = conv.branches?.find((x) => x.id === key.slice("branch:".length));
    if (!b) return { error: "That branch is no longer kept." };
    right = { label: b.label, items: b.items };
  } else {
    const other = await store.getConversation(key.slice("chat:".length));
    if (!other) return { error: "That chat no longer exists." };
    right = { label: other.title || choice.label, items: other.items };
  }
  const left: CompareSide = { label: openThreadLabel(conv), items: conv.items };
  const split = splitThreads(left.items, right.items);
  const runs: Record<string, Run> = {};
  const ids = [...new Set([...split.left, ...split.right].flatMap((it) => (it.kind === "run" ? [it.runId] : [])))];
  const unavailableRuns = new Set<string>();
  await Promise.all(ids.map(async (id) => {
    try {
      const r = known[id] ?? (await store.getRun(id, { readOnly: true }));
      if (r) runs[id] = r;
    } catch (e) {
      // Only a transport failure can make a comparison partial. Denied or unrecognized reads still fail closed.
      if (!isMiniError(e) || (e.code !== "network_error" && e.code !== "timeout")) throw e;
      unavailableRuns.add(id);
    }
  }));
  return { key, left, right, split, runs, ...(unavailableRuns.size ? { unavailableRuns } : {}) };
}
