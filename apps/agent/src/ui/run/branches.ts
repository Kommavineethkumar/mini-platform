// The directions of a chat as one tree: every thread it keeps (core/branch.ts), laid over the others where their messages are
// the same. From it come the versions offered at a message ("◀ 1/2 ▶"), each direction's name, and the chat map. Pure.
import { MAIN_BRANCH_ID } from "../../core/branch";
import { allUndone } from "../../core/rewind-files";
import type { BranchInfo, Conversation, ConvItem } from "../../core/types";

type Chat = Pick<Conversation, "branches" | "activeBranchId" | "items">;

export interface ThreadNode {
  /** Unique in the tree; the item's own id unless two threads hold it in different places. */
  key: string;
  item: ConvItem;
  parent?: ThreadNode;
  children: ThreadNode[];
  depth: number;
  /** The directions whose thread has it, and the ones that stop at it. */
  branches: string[];
  ends: string[];
}

export interface ThreadTree {
  roots: ThreadNode[];
  /** Directions with no messages yet. */
  ends: string[];
  byItem: Map<string, ThreadNode>;
  activeId: string;
  /** The open thread, first message first. */
  path: ThreadNode[];
  /** Every direction, oldest first; a chat that never split has the one. */
  directions: BranchInfo[];
}

const oldestFirst = (a: BranchInfo, b: BranchInfo) => Number(b.id === MAIN_BRANCH_ID) - Number(a.id === MAIN_BRANCH_ID) || a.createdAt - b.createdAt;

const kept = new WeakMap<object, { items: unknown; count: number; branches: unknown; size: number; active: unknown; tree: ThreadTree }>();

/** The chat's threads as one tree. Lines that are not messages ("Earlier messages were summarised") are left out. */
export function threadTree(conv: Chat): ThreadTree {
  const was = kept.get(conv);
  const branches = conv.branches;
  if (was && was.items === conv.items && was.count === conv.items.length && was.branches === branches && was.size === (branches?.length ?? 0) && was.active === conv.activeBranchId) return was.tree;
  const activeId = conv.activeBranchId ?? MAIN_BRANCH_ID;
  const list = branches?.length ? [...branches].sort(oldestFirst) : [{ id: activeId, label: "Main", createdAt: 0, updatedAt: 0, items: [], history: [] } as BranchInfo];
  const tree: ThreadTree = { roots: [], ends: [], byItem: new Map(), activeId, path: [], directions: list };
  const keys = new Set<string>();
  // Children by item id, so a long shared start is walked, not searched.
  const next = new Map<ThreadNode | undefined, Map<string, ThreadNode>>();
  for (const b of list) {
    let at: ThreadNode | undefined;
    const open = b.id === activeId;
    for (const item of open ? conv.items : b.items) {
      if (item.kind === "note") continue;
      let kids = next.get(at);
      if (!kids) { kids = new Map(); next.set(at, kids); }
      let node = kids.get(item.id);
      if (!node) {
        const key = keys.has(item.id) ? `${item.id}~${b.id}` : item.id;
        keys.add(key);
        node = { key, item, ...(at ? { parent: at } : {}), children: [], depth: at ? at.depth + 1 : 0, branches: [], ends: [] };
        kids.set(item.id, node);
        (at ? at.children : tree.roots).push(node);
      }
      // A copy that storage cut short gives way to the whole one on screen.
      if (open) { node.item = item; tree.path.push(node); tree.byItem.set(item.id, node); }
      else if (!tree.byItem.has(item.id)) tree.byItem.set(item.id, node);
      node.branches.push(b.id);
      at = node;
    }
    (at ? at.ends : tree.ends).push(b.id);
  }
  kept.set(conv, { items: conv.items, count: conv.items.length, branches, size: branches?.length ?? 0, active: conv.activeBranchId, tree });
  return tree;
}

/** The direction to open to see `node`: the open one when it has it, else the one used last. */
export function directionTo(tree: ThreadTree, node: ThreadNode): string {
  if (node.branches.includes(tree.activeId)) return tree.activeId;
  return latest(tree, node.branches);
}
const latest = (tree: ThreadTree, ids: readonly string[]) =>
  tree.directions.filter((b) => ids.includes(b.id)).reduce((a, b) => (b.updatedAt > a.updatedAt ? b : a)).id;

/** The ways on from `node` (from the chat's start without one): a message each, or a direction that has nothing after it yet. */
function waysOn(tree: ThreadTree, node: ThreadNode | undefined): { branch: string; node?: ThreadNode; open: boolean }[] {
  const kids = node ? node.children : tree.roots;
  const ends = node ? node.ends : tree.ends;
  if (!kids.length || kids.length + ends.length < 2) return [];
  return [
    ...kids.map((k) => ({ branch: directionTo(tree, k), node: k, open: k.branches.includes(tree.activeId) })),
    ...ends.map((id) => ({ branch: id, open: id === tree.activeId })),
  ];
}

export interface TurnBranches {
  /** The versions here, oldest first: the direction each one opens. */
  members: Pick<BranchInfo, "id" | "label">[];
  /** Which of them the open thread is. */
  index: number;
  /** The message each version puts here; none for a direction that has nothing after this yet. */
  items: (string | undefined)[];
}

function versions(tree: ThreadTree, node: ThreadNode | undefined): TurnBranches | undefined {
  const ways = waysOn(tree, node);
  const index = ways.findIndex((w) => w.open);
  if (index < 0) return undefined;
  const label = new Map(tree.directions.map((b) => [b.id, b.label]));
  return { members: ways.map((w) => ({ id: w.branch, label: label.get(w.branch) ?? "" })), index, items: ways.map((w) => w.node?.item.id) };
}

/** The versions of the item `itemId` of the open thread: what else was said, or answered, at that point. */
export function turnBranches(conv: Chat, itemId: string): TurnBranches | undefined {
  if ((conv.branches?.length ?? 0) < 2) return undefined;
  const tree = threadTree(conv);
  const node = tree.byItem.get(itemId);
  return node ? versions(tree, node.parent) : undefined;
}

/** The ways on from where the open thread stops, when others went on from there: a direction just started. */
export function endBranches(conv: Chat): TurnBranches | undefined {
  if ((conv.branches?.length ?? 0) < 2) return undefined;
  const tree = threadTree(conv);
  return versions(tree, tree.path[tree.path.length - 1]);
}

// ---------------------------------------------------------------- names

/** Names Mini gave by itself in this and older versions: the messages say more. */
const PLAIN = /^(main|branch( \d+)?|answer \d+)$/i;

/** The first words of a message, as a name: no marks, cut at a word. */
export function shortWords(text: string, max = 34): string {
  const t = text.replace(/```[\s\S]*?(```|$)/g, " ").replace(/[*_`#>~|]+/g, "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1), at = cut.lastIndexOf(" ");
  return `${(at > max / 2 ? cut.slice(0, at) : cut).replace(/[\s,;:.]+$/, "")}…`;
}

const named = new WeakMap<ThreadTree, Map<string, string>>();

/**
 * What each direction is called: the person's name for it, or the first words that set it apart. The same words sent again are
 * told apart by their answer ("Find a house · answer 2"); one with nothing of its own yet is a "New direction".
 */
export function directionNames(conv: Chat): Map<string, string> {
  const tree = threadTree(conv);
  const have = named.get(tree);
  const stamp = tree.directions.map((b) => `${b.label}${b.named ? "*" : ""}`).join("\u0000");
  if (have && have.get("") === stamp) return have;
  const paths = new Map<string, ThreadNode[]>(tree.directions.map((b) => [b.id, []]));
  const walk = [...tree.roots].reverse();
  for (let n = walk.pop(); n; n = walk.pop()) {
    for (const id of n.branches) paths.get(id)?.push(n);
    for (let i = n.children.length - 1; i >= 0; i--) walk.push(n.children[i]!);
  }
  const out = new Map<string, string>();
  const used = new Map<string, number>();
  for (const b of tree.directions) {
    let name = b.label;
    if (!b.named && (PLAIN.test(b.label) || !b.label.trim())) {
      const path = paths.get(b.id) ?? [];
      const parent = b.parentBranchId ? new Set(paths.get(b.parentBranchId)) : undefined;
      const splits = (n: ThreadNode) => waysOn(tree, n.parent).length > 1;
      const words = (n: ThreadNode) => (n.item.kind === "user" ? n.item.text.trim() : "");
      const beside = (n: ThreadNode) => (n.parent ? n.parent.children : tree.roots).filter((x) => words(x) === words(n));
      // The first direction has no parent to differ from: the last place it split with words of its own says it best.
      const forks = parent?.size ? [] : path.filter(splits);
      const own = parent?.size ? path.find((n) => !parent.has(n)) : [...forks].reverse().find((n) => words(n) && beside(n).length === 1) ?? forks[forks.length - 1];
      if (!own) name = parent || tree.directions.length > 1 && !path.length ? "New direction" : path[0]?.item.kind === "user" ? shortWords(path[0].item.text) : "First direction";
      else {
        const said = words(own), same = beside(own);
        name = same.length > 1 ? `${shortWords(said, 24) || "Message"} · answer ${same.indexOf(own) + 1}` : shortWords(said) || (own.item.kind === "user" ? "Pictures or files" : "Another answer");
      }
    }
    const n = (used.get(name) ?? 0) + 1;
    used.set(name, n);
    out.set(b.id, n > 1 ? `${name} (${n})` : name);
  }
  out.set("", stamp);
  named.set(tree, out);
  return out;
}

export const directionName = (conv: Chat, id: string): string => directionNames(conv).get(id) ?? "another direction";

// ---------------------------------------------------------------- files

const PUT_BACK = "After going back";

/**
 * Files the agent changed in answers the open thread does not have, and that are still as it left them: switching direction
 * never undoes a file. Answers set aside by Go back are left out, since that put their files back.
 */
export function filesElsewhere(conv: Chat & Pick<Conversation, "checkpoints">): { branch: string; itemId: string; files: number }[] {
  if ((conv.branches?.length ?? 0) < 2 || !conv.checkpoints?.some((cp) => cp.files.length)) return [];
  const tree = threadTree(conv);
  const back = new Set<ThreadNode>();
  for (const b of tree.directions) {
    const from = b.label === PUT_BACK && b.forkedAtItemId ? tree.byItem.get(b.forkedAtItemId) : undefined;
    for (const walk = from ? [from] : []; walk.length; ) { const n = walk.pop()!; back.add(n); walk.push(...n.children); }
  }
  const out: { branch: string; itemId: string; files: number }[] = [];
  const runs = new Map<string, ThreadNode>();
  for (const n of tree.byItem.values()) if (n.item.kind === "run" && !n.branches.includes(tree.activeId) && !back.has(n)) runs.set(n.item.runId, n);
  for (const cp of conv.checkpoints ?? []) {
    const n = runs.get(cp.runId);
    if (n && cp.files.length && !allUndone(cp)) out.push({ branch: directionTo(tree, n), itemId: n.item.id, files: new Set(cp.files.map((f) => `${f.app}/${f.path ?? f.id}`)).size });
  }
  return out;
}
