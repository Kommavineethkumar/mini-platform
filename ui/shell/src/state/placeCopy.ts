// Where files of one workspace may be copied to (Files' "Copy to another workspace…", docs/design/copy-to-workspace.md). Pure: the
// person's own tree of workspaces in, the ones the panel offers out. An organisation's files are offered only its own workspaces.
import type { Context, ContextsTree } from "@mini/types";
import { mayCopyTo } from "@mini/types/placeCopy";
import { isTeamWorkspace } from "@mini/types/workspace";
import { resolveContext } from "./contextSwitch";
import { orderedWorkspaces } from "./workspaceStepModel";

export interface CopyPlace { context: Context; name: string; team: boolean; /** The organisation's name, for a team's. */ org?: string; /** It has a folder on this computer to copy into. */ folder: boolean }
export interface CopyPlaces { from: CopyPlace; to: CopyPlace[]; /** Workspaces of the person's that are not offered, because the files are an organisation's. */ held: number }

export function copyPlaces(tree: ContextsTree | null | undefined, at: Context | null | undefined): CopyPlaces | null {
  const from = resolveContext(tree, at);
  if (!tree || !from) return null;
  const folders = new Map<string, string | undefined>(tree.local.map((w) => [w.id, w.folder])), orgs = new Map<string, string>();
  for (const o of (tree.accounts ?? []).flatMap((a) => a.orgs ?? [])) for (const w of o.workspaces ?? []) { folders.set(w.id, w.folder); orgs.set(w.id, o.name); }
  const place = (context: Context, name: string): CopyPlace => {
    const org = orgs.get(context.workspace);
    return { context, name: name.trim() || "Workspace", team: isTeamWorkspace(context), ...(org ? { org } : {}), folder: !!folders.get(context.workspace) };
  };
  const out: CopyPlaces = { from: place(from, ""), to: [], held: 0 };
  for (const w of orderedWorkspaces(tree)) {
    const may = mayCopyTo(from, w.context);
    if (may === "same") out.from = place(from, w.label); else if (may === "yes") out.to.push(place(w.context, w.label)); else out.held++;
  }
  return out;
}

export const plural = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`;
/** The two lines the person decides on: what the copy has, and what it does not. */
export function copyWords(ask: { items: readonly { kind: "file" | "dir" }[]; left: number }): { along: string; stays: string } {
  const [one] = ask.items, many = ask.items.length !== 1, folder = !many && one?.kind === "dir";
  return {
    along: many ? "The files as they are now" : folder ? "The folder as it is now, with what is in it" : "The file as it is now",
    stays: `${many || folder ? "Their earlier versions, marks and comments" : "Its earlier versions, marks and comments"}${ask.left ? `, and ${plural(ask.left, "item")} Files keeps closed or can't copy` : ""}`,
  };
}
export const TEAM_WORDS = "It goes in the folder on this computer. Your team can't see it until you share it.";
export const TEAM_WORDS_MANY = "They go in the folder on this computer. Your team can't see them until you share them.";
export const heldWords = (org: string | undefined) => `Files of ${org ?? "an organisation"} stay in its workspaces.`;
