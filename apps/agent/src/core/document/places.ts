// The very thing a fact is about, for its source line: the trip, the bill, the three payments. Which one it was is read from the
// answer by its `id`, and what it is called, and whether it can be opened at all, is asked of its own app (`linked.items`,
// docs/design/item-links.md) as whoever the report is for. So a line never names something the app would not. An app that does not
// take part, a thing it does not know, or more of them than a line holds: the line leads to the app, as it always can.
import { LINKED_LIMITS, meansKey, mineId, mineKey, parseLinkedAnswer, type LinkedItem } from "@mini/sdk/linked";
import { itemLink } from "@mini/types/itemLink";
import { parseSharedKey } from "@mini/types/sharedItem";
import type { ActionInfo } from "../types";
import type { Worked } from "./work";

/** The most things one line names. */
export const MOST_NAMED = 6;
export interface Named { app: string; title: string; link: string }
/** For each fact that has them: its things, in the order they came. */
export type Places = ReadonlyMap<string, readonly Named[]>;
export interface Where { workspace?: string; project?: string; account?: string }

/** What an app's things are called, for a link. */
export const isLinkedRead = (action: string): boolean => /\.linked\.items\.v1$/.test(action);
/** An id as it may stand in a key: the person's own thing by that id, or the team's. */
const keysOf = (id: string): string[] => [mineKey(id), id].flatMap((k) => parseSharedKey(k) ?? []);

export async function placesOf(
  worked: ReadonlyMap<string, Worked>, actions: readonly ActionInfo[], ask: (a: ActionInfo, input: Record<string, unknown>) => Promise<{ output: unknown } | { why: string }>, where?: Where,
): Promise<Places> {
  const appOf = (action: string) => actions.find((a) => a.id === action)?.appId;
  const asked = new Map<string, Set<string>>();
  for (const w of worked.values()) for (const t of w.things ?? []) {
    const app = appOf(t.action);
    if (!app || !t.ids.length) continue;
    const set = asked.get(app) ?? new Set<string>();
    for (const k of t.ids.flatMap(keysOf)) set.add(k);
    asked.set(app, set);
  }
  const known = new Map<string, LinkedItem[]>();
  await Promise.all([...asked].map(async ([app, keys]) => {
    const by = actions.find((a) => a.appId === app && isLinkedRead(a.id) && a.sideEffect === "none");
    if (!by || keys.size > LINKED_LIMITS.keys) return;
    const said = await ask(by, { keys: [...keys] });
    const items = "output" in said ? parseLinkedAnswer(said.output) : null;
    if (items) known.set(app, items);
  }));
  const out = new Map<string, Named[]>();
  for (const [name, w] of worked) {
    if (!w.things?.length) continue;
    const found = new Map<string, Named>();
    let all = true;
    for (const t of w.things) {
      const app = appOf(t.action) ?? "", items = known.get(app) ?? [];
      // The nearest thing round the value that the app knows: the cost before its group.
      const item = t.ids.flatMap(keysOf).flatMap((k) => items.find((x) => meansKey(k, x.key)) ?? [])[0];
      const link = item && itemLink({ app, key: item.key, ...(where?.account && where.workspace && mineId(item.key) === null ? { workspace: where.workspace, ...(where.project ? { project: where.project } : {}) } : {}) });
      if (!item || !link) { all = false; break; }
      found.set(link, { app, title: item.title, link });
    }
    if (all && found.size <= MOST_NAMED) out.set(name, [...found.values()]);
  }
  return out;
}
