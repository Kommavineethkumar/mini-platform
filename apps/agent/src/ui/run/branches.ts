// Branches at a turn: which versions of a message exist at the point where the chat forked, so the thread can offer
// "◀ 1/2 ▶" right there. Pure.
import { MAIN_BRANCH_ID, MAX_BRANCHES } from "../../core/branch";
import type { BranchInfo, Conversation } from "../../core/types";

export interface TurnBranches {
  /** The versions at this turn: the thread the fork left first, then each branch started here, oldest first. */
  members: Pick<BranchInfo, "id" | "label">[];
  /** Which of them the open thread is (or descends from). */
  index: number;
}

/** Branches left before the oldest one is dropped, once that is close (two or fewer); undefined while there is room. */
export function branchRoom(conv: Pick<Conversation, "branches">): number | undefined {
  const left = MAX_BRANCHES - (conv.branches?.length ?? 0);
  return left <= 2 ? Math.max(0, left) : undefined;
}

/**
 * The versions of the turn shown at `index` of the open thread. A branch started by editing a message ends before it,
 * so on that branch the message at the same position stands in for the one it replaced.
 */
export function turnBranches(conv: Pick<Conversation, "branches" | "activeBranchId" | "items">, itemId: string, index: number): TurnBranches | undefined {
  const branches = conv.branches ?? [];
  if (branches.length < 2) return undefined;
  const activeId = conv.activeBranchId ?? MAIN_BRANCH_ID;
  const byId = new Map(branches.map((b) => [b.id, b]));
  const itemsOf = (b: BranchInfo) => (b.id === activeId ? conv.items : b.items);
  // The open thread and the branches it came from, nearest first.
  const chain: BranchInfo[] = [];
  for (let b = byId.get(activeId); b && !chain.includes(b); b = b.parentBranchId ? byId.get(b.parentBranchId) : undefined) chain.push(b);

  let forkItem: string | undefined = branches.some((b) => b.forkedAtItemId === itemId) ? itemId : undefined;
  if (!forkItem) {
    for (const b of chain) {
      const parent = b.parentBranchId ? byId.get(b.parentBranchId) : undefined;
      if (!b.forkedAtItemId || !parent || conv.items.some((it) => it.id === b.forkedAtItemId)) continue;
      if (itemsOf(parent).findIndex((it) => it.id === b.forkedAtItemId) === index) {
        forkItem = b.forkedAtItemId;
        break;
      }
    }
  }
  if (!forkItem) return undefined;
  const forks = branches.filter((b) => b.forkedAtItemId === forkItem).sort((a, b) => a.createdAt - b.createdAt);
  const origin = forks.map((b) => (b.parentBranchId ? byId.get(b.parentBranchId) : undefined)).find((b) => !!b && !forks.includes(b));
  const members = [...(origin ? [origin] : []), ...forks];
  if (members.length < 2) return undefined;
  // The nearest of the open thread's ancestors that is one of the versions.
  const current = chain.find((b) => members.includes(b));
  return { members: members.map((b) => ({ id: b.id, label: b.label })), index: Math.max(0, current ? members.indexOf(current) : 0) };
}
