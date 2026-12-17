// Link safety in the Browser: which tabs hold on a warning instead of opening an address (core/linkSafety.ts reads the address).
// The organization's policy is looked at first and always wins; the warning is for an address the policy lets through. A warned
// address is never sent to the engine. What the person chose to open anyway is kept for the tab only, in memory, so a restart
// or a closed tab asks again.
import { signal } from "@preact/signals";
import { MiniApiError } from "@mini/sdk";
import { checkLink, type LinkWhy } from "./core/linkSafety";
import { displayHost, isWebUrl } from "./core/url";
import { enforceTab, orgPolicy, type Blocked } from "./orgPolicy";
import { settings } from "./state";
import type { BrowserPolicy } from "./orgPolicy";

export interface Warned {
  url: string;
  why: LinkWhy;
  /** The host as the engine will name it, and as a person can read it (letters that pass for others stay as `xn--`). */
  host: string;
  shown: string;
  /** Where the tab was before it was sent here, when it was on a page: Go back returns to it. */
  from?: string;
}

/** The tabs holding on a warning, by tab id. The Browser shows a card for these instead of a page. */
export const warnedTabs = signal<Record<string, Warned>>({});

const allowed = new Map<string, Set<string>>();

export const forgetWarned = (tabId: string) => {
  if (!warnedTabs.value[tabId]) return;
  const { [tabId]: _gone, ...rest } = warnedTabs.value;
  warnedTabs.value = rest;
};

/** A tab closed: its warning and what it was allowed go with it. */
export const forgetLinkTab = (tabId: string) => { forgetWarned(tabId); allowed.delete(tabId); };

/** The person chose Open anyway: this host opens in this tab from now on. */
export function allowWarned(tabId: string, host: string) {
  const set = allowed.get(tabId) ?? new Set<string>();
  set.add(host);
  allowed.set(tabId, set);
}

/** Look at a tab's address: record the warning (set or clear) and return it. Quiet when the setting is off or the address is not a web one. */
export function warnTab(tab: { id: string; url: string }, how: { from?: string } = {}): Warned | null {
  const v = settings.value.linkSafety && isWebUrl(tab.url) ? checkLink(tab.url, { allowed: allowed.get(tab.id) }) : { ok: true as const };
  const had = warnedTabs.value[tab.id];
  if (v.ok) { forgetWarned(tab.id); return null; }
  // Go back must lead somewhere safe: an earlier address that itself draws a warning would only trade one card for another.
  const back = how.from && isWebUrl(how.from) && how.from !== tab.url && checkLink(how.from, { allowed: allowed.get(tab.id) }).ok ? how.from : undefined;
  const from = back ?? (had?.url === tab.url ? had.from : undefined);
  if (had && had.url === tab.url && had.why === v.why && had.from === from) return had;
  const w: Warned = { url: tab.url, why: v.why, host: v.host, shown: displayHost(tab.url) || v.host, ...(from ? { from } : {}) };
  warnedTabs.value = { ...warnedTabs.value, [tab.id]: w };
  return w;
}

/** The one check before a tab's address goes to the engine: the policy's verdict first, then the warning. Truthy means stop. */
export function stopTab(tab: { id: string; url: string; agent: boolean }, p: BrowserPolicy = orgPolicy.value, how: { before?: boolean; from?: string } = {}): Blocked | Warned | null {
  const blocked = enforceTab(tab, p, how);
  if (blocked) { forgetWarned(tab.id); return blocked; }
  return warnTab(tab, how);
}

/** For an agent's navigation: refuse before any tab is opened. Only the person can open such an address, by typing it themselves. */
export function assertLinkSafe(url: string): void {
  if (!settings.value.linkSafety) return;
  const v = checkLink(url);
  if (v.ok) return;
  throw new MiniApiError("denied_by_rule", `${displayHost(url) || v.host} looks like a fake of another site or a known harmful one, so it was not opened. Do not try another way to open it; tell the person and let them decide.`, 403, { policy: "browser.linkSafety", host: v.host });
}
