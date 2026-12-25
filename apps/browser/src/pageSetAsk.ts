// What the dialog "Open at a set time" (ui/PageSetDialog.tsx) is open for. On its own, so that the sidebar can ask without the parts
// that load pages.
import { signal } from "@preact/signals";
import { activeTab, tabs } from "./state";

/** `id`: a tab group, or a set whose group is closed. Without one: the tabs that stand by themselves. */
export const pageSetAsk = signal<{ id?: string } | null>(null);

/** Ask for the group of the tab in front, or for the tabs that stand by themselves. */
export function askPageSet(): void {
  const group = activeTab.peek()?.group;
  pageSetAsk.value = group && tabs.peek().groups.some((g) => g.id === group) ? { id: group } : {};
}
