// Flow ACC-08 (start.html#flow=ACC-08): removing a personal workspace asks what happens to its data. Pure model, unit tested;
// state/keptWorkspacesStore.ts does the host calls and keeps the list on this device.
//
// What "its data" can mean here is set by what the host already does. Removing a workspace (DELETE /local/workspaces/{id})
// deletes its saved layout and uninstalls the apps installed only for it (their own data stays); files in its folder are
// never touched, and the host has no call that moves a folder to the Trash. So:
// - keep: before the host removes it, Mini copies its name, folder and layout into this device's storage, so it can be added
//   back later (or at once, with Undo). Added back, it is a new workspace with the same name, folder and layout.
// - delete: the host removes it as it always has, and Mini keeps no copy. A second confirm (typing the name) goes first.
import { tidyPath } from "@mini/kit";
import type { Layout } from "@mini/types";
import { WORKSPACE_NAME_MAX as NAME_MAX } from "@mini/types/workspace";

export type RemoveChoice = "keep" | "delete";

/** A removed workspace whose data Mini kept on this device so it can be added back. */
export interface KeptWorkspace {
  /** Unique per removal (the workspace id it had and when it went). */
  key: string;
  /** The id it had; a workspace added back gets a new one. */
  was: string;
  name: string;
  folder?: string;
  /** Its saved layout when it was removed (null when it had none). */
  layout: Layout | null;
  removedAt: number;
}

/** How many removed workspaces Mini keeps; the oldest goes first. */
export const KEPT_MAX = 20;

/** What each choice does, in the words the dialog shows. */
export const CHOICE_TEXT: Record<RemoveChoice, { label: string; sub: string }> = {
  keep: {
    label: "Remove it, keep its data",
    sub: "Mini keeps its name, folder and layout on this computer, so you can add it back in Settings › Accounts › Workspaces.",
  },
  delete: {
    label: "Remove it and delete its data",
    sub: "Its layout is deleted and it cannot be added back.",
  },
};

/** Said under both choices: what neither one does, and what goes either way. */
export const BOTH_TEXT = "Either way, files in its folder are not touched, and apps installed only for this workspace are uninstalled (their own data stays).";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The kept list as stored, with anything malformed dropped and at most `KEPT_MAX` kept. */
export function parseKept(raw: unknown): KeptWorkspace[] {
  if (!Array.isArray(raw)) return [];
  const out: KeptWorkspace[] = [];
  const seen = new Set<string>();
  for (const e of raw) {
    if (!isObj(e)) continue;
    const { key, was, name, folder, layout, removedAt } = e;
    if (typeof key !== "string" || !key || seen.has(key)) continue;
    if (typeof was !== "string" || typeof name !== "string" || !name.trim()) continue;
    if (typeof removedAt !== "number" || !Number.isFinite(removedAt)) continue;
    seen.add(key);
    out.push({
      key, was, name, removedAt,
      ...(typeof folder === "string" && folder ? { folder } : {}),
      layout: isObj(layout) ? (layout as unknown as Layout) : null,
    });
    if (out.length >= KEPT_MAX) break;
  }
  return out;
}

/** The list with `e` first (replacing one with its key) and the oldest dropped past `max`. */
export function withKept(list: readonly KeptWorkspace[], e: KeptWorkspace, max = KEPT_MAX): KeptWorkspace[] {
  return [e, ...list.filter((x) => x.key !== e.key)].slice(0, max);
}

/** The list without the entry with this key. */
export function withoutKept(list: readonly KeptWorkspace[], key: string): KeptWorkspace[] {
  return list.filter((x) => x.key !== key);
}

/** The entry for one removal. */
export function keptEntry(ws: { id: string; name: string; folder?: string }, layout: Layout | null, now: number): KeptWorkspace {
  return { key: `${ws.id}@${now}`, was: ws.id, name: ws.name, ...(ws.folder ? { folder: ws.folder } : {}), layout, removedAt: now };
}

/**
 * The name a workspace is added back under: its own, or, when another workspace has it now (letter case aside),
 * "Name 2", "Name 3" and so on, kept within the host's limit.
 */
export function addBackName(name: string, existing: readonly string[]): string {
  const taken = new Set(existing.map((n) => n.trim().toLowerCase()));
  const base = name.trim().slice(0, NAME_MAX);
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) {
    const tail = ` ${i}`;
    const n = `${base.slice(0, NAME_MAX - tail.length).trimEnd()}${tail}`;
    if (!taken.has(n.toLowerCase())) return n;
  }
}

/** The delete choice's second confirm: the workspace's name typed as it is (spaces at the ends aside). */
export function deleteConfirmed(typed: string, name: string): boolean {
  return typed.trim() !== "" && typed.trim() === name.trim();
}

/** The toast after a removal. */
export function removedText(choice: RemoveChoice, name: string): string {
  return choice === "keep" ? `Removed “${name}”. Its data is kept on this computer.` : `Removed “${name}” and deleted its data.`;
}

/** The toast after adding one back. */
export function addedBackText(name: string, asName: string, folderGone: string | undefined): string {
  const named = asName === name ? `Added back “${name}”.` : `Added back “${name}” as “${asName}”, since that name is taken.`;
  return folderGone ? `${named} Its folder ${folderGone} is not there any more, so it has no folder.` : named;
}

/** "Removed today", "Removed yesterday", "Removed 3 days ago": the kept row's sub line, with its folder. */
export function keptSub(e: Pick<KeptWorkspace, "folder" | "removedAt">, now: number): string {
  const d = Math.max(0, Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(e.removedAt).setHours(0, 0, 0, 0)) / 86_400_000));
  const when = d === 0 ? "Removed today" : d === 1 ? "Removed yesterday" : `Removed ${d} days ago`;
  return `${when} · ${e.folder ? tidyPath(e.folder) : "No folder"}`;
}
