// Hide parts of a site (Labs, the Browser's own switch `labsHideParts`, off by default; docs/design/hide-parts.md): the small part
// the Browser always has. The rest (hideParts.ts, hidePartsPick.ts, the page script) loads the first time the switch is on.
import { computed, effect, signal } from "@preact/signals";
import type { PageParts } from "./core/hideParts";
import type { Tab } from "./core/types";
import { isWebUrl } from "./core/url";
import { siteKey } from "./siteLayout";
import { settings } from "./state";

export const hidePartsOn = computed(() => settings.value.labsHideParts === true);
/** What each tab's page did with the parts of its site, by tab id. Only for sites that have some. In memory only. */
export const pageParts = signal<Record<string, PageParts>>({});
/** Sites with hidden parts, newest last. */
export const hiddenSites = signal<readonly string[]>([]);
/** The sites a tab's page was told to wait on, by tab id: a page there has to be let go also when nothing is hidden any more. */
export const heldSites = new Map<string, readonly string[]>();
/** The most sites the host takes (CONTRACT § 3.1 `startHold`). */
const HOLD_MAX = 200;
/** What a new page of this tab opens with: on sites with hidden parts it is drawn once they are put away, so nothing jumps. */
export function holdStart(t: Tab): { startHold?: string[] } {
  const hosts = hidePartsOn.peek() && !t.private && !t.agent ? hiddenSites.peek().slice(-HOLD_MAX) : [];
  if (hosts.length) heldSites.set(t.id, hosts); else heldSites.delete(t.id);
  return hosts.length ? { startHold: hosts } : {};
}
/** Hiding was started once: the bar above the page is loaded from then on. */
export const hideAsked = signal(false);

/** Whether parts of this tab's page can be hidden: a web page that is not an Agent's. A private tab may, and keeps nothing. */
export const mayHideParts = (t: Tab | null | undefined): t is Tab => !!t && !t.agent && isWebUrl(t.url) && !!siteKey(t.url);

/** The mark by the address: how many parts are hidden here, or that they show for now. Null: nothing to say. */
export function hiddenHere(tabId: string | undefined): { count: number; paused: boolean } | null {
  const p = hidePartsOn.value && tabId ? pageParts.value[tabId] : undefined;
  if (!p) return null;
  const list = Object.values(p.parts), count = list.filter((x) => x.state === "hidden").length;
  return p.mode === "off" ? (list.length ? { count: 0, paused: true } : null) : count ? { count, paused: false } : null;
}
export const hiddenWords = (h: { count: number; paused: boolean }): string => (h.paused ? "Paused" : `${h.count} hidden`);
export const hiddenTitle = (h: { count: number; paused: boolean }): string => (h.paused ? "Hidden parts of this site show for now" : `You hid ${h.count} ${h.count === 1 ? "part" : "parts"} of this page`);

/** Run a reading of the page for an agent with nothing missing from it: what the person hid is there to read, while they still don't see it. */
export async function readWhole<T>(tabId: string, read: () => Promise<T>): Promise<T> {
  if (!hidePartsOn.peek() || !Object.values(pageParts.peek()[tabId]?.parts ?? {}).some((x) => x.state === "hidden")) return read();
  const live = await import("./hideParts").catch(() => null);
  return live ? live.readAside(tabId, read) : read();
}

/** Starts with the Browser's view. With the switch off nothing loads and no page is touched. */
export function watchHideParts(): () => void {
  let on = true, stop: (() => void) | undefined;
  const end = effect(() => {
    if (!hidePartsOn.value || stop) return;
    void import("./hideParts").then((m) => { if (on && !stop && hidePartsOn.peek()) stop = m.startHideParts(); }).catch(() => {});
  });
  return () => { on = false; end(); stop?.(); };
}
