// Living seams (labs, core setting `labs.seams`; CONTRACT § 5 "Seam crossings"): tell the shell when a paste or drop lands
// in the Browser (the address bar, the find bar, a page drawn by an off-screen engine, a tab dropped on the strip), by kind
// only. The shell records it as a seam only when another Mini pane copied it or dragged it; one from outside Mini is not.
// Never while the tab in front is private, as Kin never links to or from one (DECISIONS.md R11). Pastes inside a native
// page are not seen by the Browser at all.
import type { SeamPlace, SeamUi } from "@mini/sdk";
import type { Tab } from "./core/types";
import { mini } from "./mini";
import { activeTab } from "./state";
import { reportingPassage } from "./seamPassage";

export function watchSeams(seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam, isPrivate: () => boolean = () => activeTab.peek()?.private === true): () => void {
  return seam?.watch?.(undefined, { skip: isPrivate }) ?? (() => {});
}

// ---------------------------------------------------------------- where a copy comes from (round sixteen)
// A copy or drag from the Browser (the address bar, the find bar, a tab off the strip) names the tab in front by its id, as
// view params the Browser already takes (`{ tabId }`), with `seam: true` so a hand-back for a tab closed since (or shown in another pane now) is said.
// Never a private tab, and nothing about the page (`parseSeamPlace` keeps ids only). The shell hands it back to this pane
// alone, on the person's press of "Go to where it came from", and the Browser shows that tab the way any `{ tabId }` does.

// A selection the Lasso reports from that tab's page also names its passage by a session id (`passage`, seamPassage.ts),
// so going back finds the words too; the words stay in the Browser.

/**
 * The tab a copy or drag starts in, as the shell may hand it back: `{ tabId, seam: true }`, with `passage` while a
 * selection in that tab's page is being reported, or null for none or a private tab.
 */
export function tabPlace(tab: Pick<Tab, "id" | "private"> | null | undefined, passage: { tabId: string; passage: string } | null = reportingPassage()): SeamPlace | null {
  if (!tab || typeof tab.id !== "string" || !tab.id || tab.private) return null;
  return passage && passage.tabId === tab.id ? { tabId: tab.id, passage: passage.passage, seam: true } : { tabId: tab.id, seam: true };
}

/** Say where a copy or drag from the Browser comes from (`mini.seam.place`): the tab in front. Returns a function that stops it. */
export function placeSeams(seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam, front: () => Pick<Tab, "id" | "private"> | null = () => activeTab.peek()): () => void {
  return seam?.place?.(() => tabPlace(front())) ?? (() => {});
}

/**
 * What the Browser says, instead of doing nothing or reaching into another pane, when a seam hands back a tab
 * (`{ tabId, seam: true }`) that is closed now or shown in another pane; null when it can show the tab here, or when these
 * params are not a seam's. `elsewhere(id)`: whether another Browser pane holds that tab's page now.
 */
export function seamTabNote(params: unknown, open: readonly Pick<Tab, "id">[], elsewhere: (id: string) => boolean): string | null {
  const p = params as { seam?: unknown; tabId?: unknown } | null | undefined;
  if (p?.seam !== true || typeof p.tabId !== "string") return null;
  if (!open.some((t) => t.id === p.tabId)) return "That tab is closed now, so there is nothing to go back to.";
  return elsewhere(p.tabId) ? "That tab is open in another pane now." : null;
}
