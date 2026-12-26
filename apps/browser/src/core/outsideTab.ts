// A link clicked outside Mini (Raycast, a script, a shortcut) may bring one open tab forward: `mini://open?app=dev.mini.browser&view=main&tab=<id>`
// (CONTRACT § 5, "Links from outside Mini"). The text of such a link is a stranger's, so this is the Browser's own rule for it, applied
// even though the shell already checked the shape: the one name `tab`, a plain id, and only a tab that is open, personal and awake.
// Pure: no page, no store. Everything the link carried other than `tab` is dropped, never copied, so the hand-off params the Browser
// uses between its own windows (moveTab, adoptFrom, routedTo, fresh, url, popElement…) cannot be reached from outside.
import type { Tab } from "./types";

/** The only view param a link from outside may carry. The shell lists the same name and pattern (LINK_PARAMS in ui/shell/src/state/openLink.ts). */
export const TAB_LINK_PARAM = "tab";
export const TAB_LINK_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export type OutsideTab = null | { ok: true; params: { tabId: string } } | { ok: false; note: string; next?: "recent" };

/**
 * `null`: the params carry no `tab`, so this is not a link hand-off and the caller goes on as before. Otherwise either the plain
 * `{ tabId }` hand-off to apply, or the one sentence to show. A private tab is answered exactly like a missing one, so a link cannot
 * tell whether a private tab exists.
 */
export function outsideTabOf(
  params: Record<string, unknown>,
  tabs: readonly Pick<Tab, "id" | "private" | "agent" | "snoozedUntil">[],
): OutsideTab {
  if (!Object.hasOwn(params, TAB_LINK_PARAM) || params[TAB_LINK_PARAM] === undefined) return null;
  const id = params[TAB_LINK_PARAM];
  if (typeof id !== "string" || !TAB_LINK_PATTERN.test(id)) return { ok: false, note: "That link's tab is not something the Browser can open." };
  const tab = tabs.find((t) => t.id === id);
  if (!tab || tab.private) return { ok: false, note: "That tab is closed.", next: "recent" };
  if (tab.agent) return { ok: false, note: "Mini can't open that tab from a link." };
  if (tab.snoozedUntil) return { ok: false, note: "That tab is snoozed." };
  return { ok: true, params: { tabId: tab.id } };
}
