// Assistant closes tabs with approval: browser.tabs.close.v1. The manifest marks it `destructive`, so the dispatcher's approval card
// asks the person before this code runs. Here: Stop is honoured, the person's own tabs need the per-run yes (access.ts) as for
// every other action on them, only the tabs the rule allows close (core/agentClose.ts), and the close goes through the same batch
// as "Close unpinned tabs", so every closed tab is in recently closed tabs and one Undo brings them all back.
// The answer, the toasts and the errors carry ids, counts and reason words only: never a page's title or address.
import { MiniApiError } from "@mini/sdk";
import { requirePersonalAccess } from "./access";
import { assertNotStopped } from "./agentGuard";
import { CLOSE_UNDO_MS } from "./closeUndo";
import { pickClosable, type AgentCloseSkip } from "./core/agentClose";
import { closedIds as ringIds } from "./core/closed";
import { quietToast } from "./live";
import { mini } from "./mini";
import { tabs } from "./state";
// closeUnpinnedTabs closes any list of ids and leaves pinned, snoozed, private and agent tabs open: the batch this action wants.
import { closedList, closeUnpinnedTabs, reopenClosed } from "./tabActions";

const IDS_MAX = 100;
type Skipped = { id: string; reason: AgentCloseSkip | "in_use" };

const tabWord = (n: number) => `${n} ${n === 1 ? "tab" : "tabs"}`;

export async function closeTabsAction(input: { tabIds?: unknown; runId?: unknown } | undefined) {
  await assertNotStopped(typeof input?.runId === "string" ? { runId: input.runId } : undefined);
  const ids = Array.isArray(input?.tabIds) ? input.tabIds.filter((x): x is string => typeof x === "string").slice(0, IDS_MAX) : [];
  if (!ids.length) throw new MiniApiError("invalid_input", "tabIds must list at least one tab id from the tab list.");
  const none = (skipped: Skipped[]) => ({ ok: true, closed: 0, closedIds: [] as string[], skipped, note: "Nothing was closed." });

  let cur = tabs.peek();
  let pick = pickClosable(cur.tabs, ids, cur.activeId);
  const first = cur.tabs.find((t) => t.id === pick.close[0]);
  if (!first) return none(pick.skipped);
  // The grant is per run, not per tab, so one question covers the whole batch. A no or no answer throws and nothing closes.
  await requirePersonalAccess(first, typeof input?.runId === "string" ? input.runId : undefined);
  // The question can stay open a while: look again, so a tab pinned or closed meanwhile is left alone.
  cur = tabs.peek();
  pick = pickClosable(cur.tabs, ids, cur.activeId);
  if (!pick.close.length) return none(pick.skipped);

  const couldNot = () => new MiniApiError("internal", "Browser couldn’t close those tabs just now. Nothing was closed.");
  let result: Awaited<ReturnType<typeof closeUnpinnedTabs>>;
  try { result = await closeUnpinnedTabs(pick.close); } catch { throw couldNot(); }
  // `closed` holds recently-closed ring ids: those are what Browser closed, and the ring's records name their tabs. A tab that is
  // gone from the list but is not in that answer was closed by the person meanwhile, so it is not counted as the agent's.
  const kept = closedList.peek();
  const byRing = new Map(ringIds(kept).map((sid, i) => [sid, kept[i]?.tabId]));
  const mine = new Set(result.closed.map((sid) => byRing.get(sid)));
  const left = new Set(tabs.peek().tabs.map((t) => t.id));
  const closedIds = pick.close.filter((id) => !left.has(id) && mine.has(id));
  const stuck = pick.close.filter((id) => left.has(id));
  const skipped: Skipped[] = [
    ...pick.skipped,
    ...pick.close.filter((id) => !left.has(id) && !mine.has(id)).map((id) => ({ id, reason: "not_found" as const })),
    ...stuck.map((id) => ({ id, reason: "in_use" as const })),
  ];
  if (!result.closed.length) {
    // Tabs still open that nothing now protects were not kept busy: the close failed (the recently closed list could not be
    // saved). Say that, so the agent does not take it for tabs in use and retry for the wrong reason.
    const now = tabs.peek();
    if (pickClosable(now.tabs, stuck, now.activeId).close.length) throw couldNot();
    return { ...none(skipped), note: stuck.length ? "Nothing was closed. Those tabs were in use." : "Nothing was closed. Those tabs were already gone." };
  }

  // The count is what Browser closed (the ring's answer), never a tab the person closed by hand in the same moment.
  const n = result.closed.length;
  let words = `The agent closed ${tabWord(n)}.`;
  if (result.evicted > 0) words += ` ${result.evicted} older closed ${result.evicted === 1 ? "tab was" : "tabs were"} forgotten to make room.`;
  quietToast(words, {
    label: "Undo",
    run: () => {
      void reopenClosed(result.closed).then((back) => {
        if (back.length === 0) mini.ui.toastError("Those tabs can’t be brought back now. They may be open again already.");
        else if (back.length < n) quietToast(`Brought back ${back.length} of ${n} tabs.`);
      }, () => mini.ui.toastError("Browser couldn’t confirm Undo. Check which tabs reopened before trying again."));
    },
  }, CLOSE_UNDO_MS);
  // The person may be in the Agent, not the Browser: tell the shell too, in words only.
  void mini.cap("notify", "toast", { text: `The agent closed ${tabWord(n)}. You can bring them back from recently closed tabs in the Browser.` }).catch(() => {});
  return { ok: true, closed: n, closedIds, skipped, note: "They are in recently closed tabs and can be brought back." };
}

export const CLOSE_ACTIONS = { "browser.tabs.close.v1": closeTabsAction };
