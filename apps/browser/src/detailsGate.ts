// Fill in your details (Labs, the Browser's own switch `labsDetails`, off by default; docs/design/fill-details.md): the small part
// the Browser always has. Everything else (details.ts, core/details*.ts, ui/Details*.tsx) loads once the switch is on.
import { computed, effect, signal } from "@preact/signals";
import type { Tab } from "./core/types";
import { isWebUrl } from "./core/url";
import { settings } from "./state";

export const detailsOn = computed(() => settings.value.labsDetails === true);

/** The page in front has a field in hand that asks for a detail: the chip beside the address. Never on a private tab or an Agent's. */
export const detailsOffer = signal<{ tabId: string; url: string; host: string } | null>(null);
/** The list of what will be filled is open, for this tab. `set`: the one to show first. */
export const detailsPanel = signal<{ tabId: string; x: number; y: number; set?: string } | null>(null);
/** The person's details are open, to add or change. `from`: the panel to go back to, with what was typed in the form when they asked for that. */
export const detailsDialog = signal<{ add?: true; from?: { tabId: string; x: number; y: number }; typed?: unknown } | null>(null);

/** A tab whose form a person may fill by pressing: any web page of their own, a private one too. Never an Agent's. */
export const mayFill = (tab: Tab | null | undefined): tab is Tab => !!tab && !tab.agent && isWebUrl(tab.url);

/** The one row in the Browser's menu: fill this page's form, or, with no page to fill, the details themselves. */
export const detailsRow = (tab: Tab | null | undefined): string => (mayFill(tab) ? "Fill in your details…" : "Your details…");
export function openDetails(tab: Tab | null | undefined, x: number, y: number): void {
  if (!detailsOn.peek()) return;
  if (!mayFill(tab)) { detailsDialog.value = {}; return; }
  const at = { tabId: tab.id, x, y };
  void import("./details").then((m) => m.openList(at)).catch(() => { detailsPanel.value = at; });
}

export function watchDetailsLab(): () => void {
  let was = false;
  return effect(() => {
    const on = detailsOn.value;
    if (on === was) return;
    was = on;
    if (!on) { detailsOffer.value = null; detailsPanel.value = null; detailsDialog.value = null; }
    void import("./details").then((m) => { if (detailsOn.peek() !== on) return; if (on) m.startDetails(); else void m.stopDetails(); }).catch(() => {});
  });
}
