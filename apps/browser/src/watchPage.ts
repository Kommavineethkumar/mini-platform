// "Watch this page": the live half of core/watchPage.ts. One call to Recipes to see whether the page is already watched, one to
// start the routine. Both are Recipes' public actions; the Browser keeps nothing about the watch itself.
import { watchRequest, type WatchRequest } from "./core/watchPage";
import { isWebUrl } from "./core/url";
import type { Tab } from "./core/types";
import { mini } from "./mini";

export const LIST_ACTION = "recipes.routine.list.v1";
export const CREATE_ACTION = "recipes.routine.create.v1";

export type WatchOutcome = { kind: "started" } | { kind: "already" } | { kind: "refused"; text: string };
export interface WatchDeps { call(action: string, input: unknown): Promise<unknown> }

const live: WatchDeps = { call: (action, input) => mini.call(action, input as Record<string, unknown>) };
const codeOf = (e: unknown) => (e && typeof e === "object" && "code" in e ? (e as { code?: unknown }).code : undefined);

function watched(list: unknown, req: WatchRequest): boolean {
  const routines = list && typeof list === "object" ? (list as { routines?: unknown }).routines : undefined;
  if (!Array.isArray(routines)) return false;
  return routines.some((r) => {
    const x = r as { recipeId?: unknown; inputs?: { url?: unknown; watchId?: unknown } } | null;
    return !!x && x.recipeId === req.recipeId && (x.inputs?.url === req.inputs.url || x.inputs?.watchId === req.inputs.watchId);
  });
}

/** Start the watch for this tab's page. Every refusal is a plain sentence; nothing is started twice for one page. */
export async function startWatch(tab: Pick<Tab, "url" | "private" | "agent"> | null | undefined, d: WatchDeps = live): Promise<WatchOutcome> {
  if (tab?.private) return { kind: "refused", text: "Private tabs can't be watched." };
  if (tab?.agent) return { kind: "refused", text: "The agent's tabs can't be watched." };
  const req = watchRequest(tab);
  if (!tab || !isWebUrl(tab.url) || !req) return { kind: "refused", text: "Open a web page first." };
  let list: unknown;
  try { list = await d.call(LIST_ACTION, {}); } catch (e) {
    // The same words the Browser uses wherever it opens Recipes (ui/ExtHole.tsx).
    if (codeOf(e) === "not_found") return { kind: "refused", text: "Recipes isn't installed here." };
    return { kind: "refused", text: `Recipes couldn't be asked: ${(e as Error)?.message || "it didn't answer."}` };
  }
  if (watched(list, req)) return { kind: "already" };
  try { await d.call(CREATE_ACTION, req); } catch (e) {
    const code = codeOf(e);
    if (code === "not_found") return { kind: "refused", text: "Recipes no longer has its “Watch a web page” recipe. Put it back in Recipes, then try again." };
    if (code === "request_denied") return { kind: "refused", text: "Nothing was started." };
    return { kind: "refused", text: `Recipes couldn't start the watch: ${(e as Error)?.message || "it didn't say why."}` };
  }
  return { kind: "started" };
}
