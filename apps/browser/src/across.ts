// Tabs leaving for another of the person's workspaces (Labs, Pages across workspaces), this workspace's side. The shell asks, on the
// person's press: what these tabs are (`across:give`), close the ones the other workspace has (`across:close`), bring them back
// (`across:back`). The other side is the worker's `browser.tabs.receive.v1`; the words are the shell's (ui/shell state/pagesAcross.ts).
import { MiniApiError } from "@mini/sdk";
import { ACROSS_CLOSE, ACROSS_GIVE, ACROSS_MAX, tabsToGive, type AcrossAction, type AcrossAnswer } from "./core/across";
import { isTabId } from "./core/closed";
import { readProfiles } from "./core/identity";
import { KV } from "./core/types";
import { mini } from "./mini";
import { loadOrgPolicy } from "./orgPolicy";
import { activate, closeMovedTabs, reopenMovedTabs } from "./tabActions";
import { tabs } from "./state";

const idsOf = (v: unknown): string[] => {
  const ids = Array.isArray(v) ? [...new Set(v.filter(isTabId))] : [];
  if (!ids.length || ids.length > ACROSS_MAX) throw new MiniApiError("invalid_input", `Move between 1 and ${ACROSS_MAX} tabs at a time.`);
  return ids;
};

export async function acrossAsked(action: AcrossAction, a: Record<string, unknown>): Promise<AcrossAnswer> {
  if (action === ACROSS_GIVE) {
    const ids = idsOf(a.ids);
    // Both are read now and not taken from this view: the organisation may have changed its mind, and a profile may be new.
    const [policy, stored] = await Promise.all([loadOrgPolicy(), mini.kv.get<unknown>(KV.profiles)]);
    return { given: tabsToGive(tabs.peek(), ids, readProfiles(stored), !policy.keepsPages) };
  }
  if (action === ACROSS_CLOSE) {
    const urls = new Map<string, string>();
    for (const t of Array.isArray(a.tabs) ? a.tabs.slice(0, ACROSS_MAX) : []) if (isTabId(t?.id) && typeof t.url === "string") urls.set(t.id, t.url);
    if (urls.size) await closeMovedTabs(urls);
    const open = new Set(tabs.peek().tabs.map((t) => t.id));
    return { closed: [...urls.keys()].filter((id) => !open.has(id)) };
  }
  const ids = idsOf(a.ids), was = tabs.peek().activeId;
  const back = (await reopenMovedTabs(ids)).map((b) => b.id);
  // Reopening puts each in front in turn: end on the one the person had in front, or on the page they are on now.
  const front = isTabId(a.front) && back.includes(a.front) ? a.front : was;
  if (back.length && front && tabs.peek().tabs.some((t) => t.id === front)) await activate(front);
  return { back };
}
