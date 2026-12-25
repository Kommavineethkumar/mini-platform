// Open links together (Labs, core setting `labs.openlinks`, off by default; docs/design/open-links.md): the way back from a tab group to
// what its links came from. The group keeps the app, the view params and the title (core/groupFrom.ts); while the lab is on, the group's
// menu in Mini's sidebar, the tab strip's menu, the Browser's "…" menu and the command bar offer "Back to Trip plan". With it off
// nothing is offered; what the groups know stays, and is there again when it is turned back on.
import { signal } from "@preact/signals";
import type { LabCommandSource } from "@mini/kit/src/labSwitch";
import { openLinksLab, watchOpenLinks as watch } from "@mini/kit/src/openLinksLab";
import { MiniApiError } from "@mini/sdk";
import { backWords } from "./core/groupFrom";
import { findTab } from "./core/tabs";
import type { Group, Tab } from "./core/types";
import { mini } from "./mini";
import { tabs } from "./state";

/** Whether the shell said the lab is on (the kit's switch, as a signal). */
export const openLinksOn = signal(openLinksLab.on);
openLinksLab.subscribe((on) => { openLinksOn.value = on; });

/** Follow the shell's word on the lab. Safe to call before the handshake. */
export const watchOpenLinks = (m: LabCommandSource): (() => void) => watch(m);

/** The group of this tab, when it knows where its links came from. Never for a private tab or an agent's. */
const groupOf = (t: Pick<Tab, "group" | "private" | "agent"> | undefined): Group | undefined =>
  t?.group && !t.private && !t.agent ? tabs.value.groups.find((g) => g.id === t.group && g.from) : undefined;

/** "Back to Trip plan" while the lab is on and this tab is in such a group, else undefined. */
export function groupBackWords(t: Pick<Tab, "group" | "private" | "agent"> | undefined): string | undefined {
  const from = openLinksOn.value ? groupOf(t)?.from : undefined;
  return from && backWords(from);
}

/**
 * Whether the app is here and on, and what it is called, as Mini lists the installed apps. Not known (an older or busy host): Mini is
 * simply asked to open it.
 */
async function standing(appId: string): Promise<{ state: "ready" | "off" | "missing"; name: string }> {
  try {
    const list = await mini.request<unknown>("GET", "/api/v1/apps?context=current");
    if (!Array.isArray(list)) return { state: "ready", name: "" };
    const app = list.find((a: { id?: unknown } | null) => a?.id === appId) as { enabled?: unknown; name?: unknown; manifest?: { name?: unknown } } | undefined;
    const name = [app?.name, app?.manifest?.name].find((n): n is string => typeof n === "string" && !!n.trim()) ?? "";
    return { state: !app ? "missing" : app.enabled === false ? "off" : "ready", name: name.slice(0, 60) };
  } catch { return { state: "ready", name: "" }; }
}

/**
 * Open what the links of this tab's group came from, in the app they came from. An app that is not here any more, or is turned off, is
 * said in one sentence. Rejects with a plain sentence when there is nothing to go back to.
 */
export async function goBackFrom(tabId: string | undefined): Promise<void> {
  const from = openLinksOn.peek() ? groupOf(findTab(tabs.peek().tabs, tabId))?.from : undefined;
  if (!from) throw new MiniApiError("conflict", "This tab is not in a group that was opened from another app.");
  const app = await standing(from.appId);
  if (app.state === "off") mini.ui.toastError(`${app.name || "The app these links came from"} is turned off. Turn it on in the Library.`);
  else if (app.state === "missing") mini.ui.toastError("The app these links came from is not installed here any more.");
  else mini.ui.openView({ app: from.appId, view: from.view, params: from.params });
}
