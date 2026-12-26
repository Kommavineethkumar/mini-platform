// Chat's edits to tab groups, by group name: rename, recolour and dissolve (the worker's `browser.tabs.group.v1`). Pure: the
// plan takes a tab state and returns the next one, so the worker can run it again on fresh state when a write loses a race.
// Groups are found by name, the way the person says them (trimmed, any letter case). A name two groups share is never guessed.
import { colorFromInput, colorName } from "./groupColor";
import { MAX_GROUP_NAME } from "./groupName";
import { tabName, tabsReducer } from "./tabs";
import type { Group, TabsState } from "./types";

export interface GroupEdit { group: string; name?: string; color?: string }

export type GroupSkipReason = "no_such_group" | "ambiguous_name" | "name_taken" | "bad_name" | "bad_color";

export interface GroupEdits {
  state: TabsState;
  edited: {
    renamed: { from: string; to: string }[];
    /** `color` is a colour name when it is one of the six, else the #rrggbb. */
    recoloured: { group: string; color: string }[];
    dissolved: { group: string; tabs: number }[];
  };
  skipped: { group: string; reason: GroupSkipReason }[];
}

const key = (s: string) => s.trim().toLowerCase();

/** A new group name as the sidebar's own "Rename group" cleans it: invisible characters out, cut to the limit, trimmed. */
function cleanName(raw: unknown): string {
  return Array.from(tabName(raw)).slice(0, MAX_GROUP_NAME).join("").trim();
}

/** The one group with this name, or why there is not one. */
function find(groups: Group[], name: string): Group | "no_such_group" | "ambiguous_name" {
  const k = key(name);
  const hits = groups.filter((g) => key(g.name) === k);
  return hits.length === 0 ? "no_such_group" : hits.length > 1 ? "ambiguous_name" : (hits[0] as Group);
}

/**
 * The first group the same call would both dissolve and fill or edit (trimmed, as written in `dissolve`), else null.
 * `filled` are the names in `groups`. The worker refuses such a call before changing anything.
 */
export function dissolveConflict(input: { filled: string[]; edit: GroupEdit[]; dissolve: string[] }): string | null {
  const used = new Set([...input.filled, ...input.edit.map((e) => e.group)].map(key));
  return input.dissolve.find((name) => used.has(key(name)))?.trim() ?? null;
}

/**
 * Applies `edit` (in order) and then `dissolve`. A bad entry is skipped with its reason and the rest still apply; within one
 * entry a good half still applies when the other half is bad. Returns the same state object when nothing changed.
 */
export function planGroupEdits(state: TabsState, input: { edit?: GroupEdit[]; dissolve?: string[] }): GroupEdits {
  let next = state;
  const edited: GroupEdits["edited"] = { renamed: [], recoloured: [], dissolved: [] };
  const skipped: GroupEdits["skipped"] = [];

  for (const e of input.edit ?? []) {
    const found = find(next.groups, e.group);
    if (typeof found === "string") { skipped.push({ group: e.group, reason: found }); continue; }
    if (e.name !== undefined) {
      const name = cleanName(e.name);
      if (!name) skipped.push({ group: e.group, reason: "bad_name" });
      else if (next.groups.some((g) => g.id !== found.id && key(g.name) === key(name))) skipped.push({ group: e.group, reason: "name_taken" });
      else if (name !== found.name) {
        next = tabsReducer(next, { type: "renameGroup", id: found.id, name });
        edited.renamed.push({ from: found.name, to: name });
      }
    }
    if (e.color !== undefined) {
      const color = colorFromInput(e.color);
      if (!color) skipped.push({ group: e.group, reason: "bad_color" });
      else if (color.toLowerCase() !== found.color.toLowerCase()) {
        next = tabsReducer(next, { type: "setGroupColor", id: found.id, color });
        edited.recoloured.push({ group: next.groups.find((g) => g.id === found.id)?.name ?? found.name, color: colorName(color) ?? color });
      }
    }
  }

  for (const name of input.dissolve ?? []) {
    const found = find(next.groups, name);
    if (typeof found === "string") { skipped.push({ group: name, reason: found }); continue; }
    const tabs = next.tabs.filter((t) => t.group === found.id).length;
    next = tabsReducer(next, { type: "removeGroup", id: found.id });
    edited.dissolved.push({ group: found.name, tabs });
  }

  return { state: next, edited, skipped };
}
