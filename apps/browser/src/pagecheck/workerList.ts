// `browser.checks.list.v1`, answered by the headless worker: the names, starting sites, blanks and last result of the page checks.
import { partOn } from "../core/joinedSwitches";
import { CHECK_PREFIX, CHECKS_MAX, listedFrom, mayUseChecks, parseRuns, REFUSED, RUNS_PREFIX, TURNED_OFF, type Caller, type ListedCheck } from "./core/store";

interface Ctx extends Caller { cap(capability: string, op: string, args?: Record<string, unknown>): Promise<unknown>; settings?: Record<string, unknown> }
const refuse = (code: string, message: string) => Object.assign(new Error(message), { code });

export async function listPageChecks(ctx: Ctx): Promise<{ checks: ListedCheck[] }> {
  if (!mayUseChecks(ctx)) throw refuse("forbidden", REFUSED);
  if (!partOn(ctx.settings, "labsPageChecks")) throw refuse("conflict", TURNED_OFF);
  const get = async (key: string): Promise<unknown> => ((await ctx.cap("storage.kv", "get", { key })) as { value?: unknown } | null)?.value;
  const keys = ((await ctx.cap("storage.kv", "list", { prefix: CHECK_PREFIX })) as { keys?: unknown[] } | null)?.keys ?? [];
  const rows = await Promise.all(keys.filter((k): k is string => typeof k === "string").slice(0, CHECKS_MAX).map(async (k) => {
    const id = k.slice(CHECK_PREFIX.length), raw = await get(k), check = listedFrom(raw, id, { facts: parseRuns({ facts: ((await get(RUNS_PREFIX + id)) as { facts?: unknown } | null)?.facts }).facts });
    return check && { check, at: Number((raw as { at?: unknown }).at) || 0 };
  }));
  return { checks: rows.filter((r) => !!r).sort((a, b) => b.at - a.at).map((r) => r.check) };
}
