// "Search this workspace" (SRC-20, design hub command.html#flow=SRC-20). Pure helpers for the palette while it is scoped
// to the workspace in front: its results are grouped under the name of the app that found them (the app's icon and the
// count in the heading), and the head says which workspace the search is scoped to, with a way to widen to everything.
//
// Widening means the whole palette (commands, apps, pages, settings, the ask and the web) beside the same workspace
// results. Other workspaces' things are never searched because a person typed; a result is only ever opened in the workspace it came
// from (P8). With labs.pagesacross the last row looks for pages there, on its own press and by its own path (elsewhere.tsx).
import type { CrossHit } from "../../state/crossSearch";
import { groupByKind, type PaletteItem } from "../../state/rank";
import type { PaletteGroup } from "./bar";

/** Group keys start with this, then the app's id. */
export const SCOPE_GROUP_PREFIX = "scope:app:";

/** A heading of one app's results: the app, its name and how many rows it has. */
export interface ScopeGroup extends PaletteGroup { appId: string; count: number }

const appOf = (item: PaletteItem): string => (item.data as Partial<CrossHit> | undefined)?.appId ?? "";

/**
 * Group workspace results under the app that found them. Within each app the rows keep the order the palette lists them
 * in anyway (by kind, then as each app answered), so the keyboard walks them in the same order; the apps come in the
 * order of their first row. Rows without an app are left out (every workspace hit names one).
 */
export function groupByApp(items: readonly PaletteItem[], nameOf: (appId: string) => string | undefined): ScopeGroup[] {
  const ordered = groupByKind([...items]).flatMap((g) => g.items);
  const out = new Map<string, ScopeGroup>();
  for (const it of ordered) {
    const appId = appOf(it);
    if (!appId) continue;
    let g = out.get(appId);
    if (!g) {
      g = { kind: it.kind, key: `${SCOPE_GROUP_PREFIX}${appId}`, title: nameOf(appId) || appId, appId, count: 0, items: [] };
      out.set(appId, g);
    }
    g.items.push(it);
    g.count++;
  }
  return [...out.values()];
}

/** Is this group one app's results in the scoped search. */
export const isScopeGroup = (g: PaletteGroup): g is ScopeGroup => !!g.key?.startsWith(SCOPE_GROUP_PREFIX) && "appId" in g;

/** What a screen reader hears for a heading: "Browser, 3 results". */
export const scopeGroupLabel = (g: Pick<ScopeGroup, "title" | "count">): string => `${g.title}, ${g.count} ${g.count === 1 ? "result" : "results"}`;

/** The label in the head: "Only looking in Design". A workspace without a name reads as "this workspace". */
export const scopedLabel = (workspaceName: string | undefined): string => `Only looking in ${workspaceName?.trim() || "this workspace"}`;

/** The line shown while the scoped search has nothing to show. */
export function scopedEmpty(query: string, minChars: number, workspaceName: string | undefined): string {
  const where = workspaceName?.trim() || "this workspace";
  const q = query.trim();
  if (q.length < minChars) return `Type to search the open tabs, Editor files, Agent chats and more in ${where}.`;
  return `Nothing in ${where} matches “${q}”.`;
}

/** The key of Half-remembered's group in the scoped search (labs.recall; state/recallWorkspace.ts). */
export const RECALL_SCOPE_GROUP_KEY = "scope:recall";

/**
 * Half-remembered's rows (layouts and things recorded in this workspace) as one group after the apps' own results, so
 * what the workspace holds now comes first and what it held before follows. No rows, no group.
 */
export function withScopedRecall(groups: readonly PaletteGroup[], rows: readonly PaletteItem[], title: string): PaletteGroup[] {
  if (!rows.length) return [...groups];
  return [...groups, { kind: "view", key: RECALL_SCOPE_GROUP_KEY, title, items: [...rows] }];
}
