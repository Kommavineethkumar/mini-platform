// Save what's on this page (the Browser's own setting `labsCollect`, on by default): the way in. All that the Browser loads of it while
// the switch is off, or before it is used: the rest (live.ts, the layer) is fetched the first time.
import { computed, signal } from "@preact/signals";
import { isWebUrl } from "../core/url";
import { returnsEvalValues } from "../engines/model";
import { mini } from "../mini";
import type { PageInfo } from "../pages";
import { settings } from "../state";
import { PAGES_PREFIX, pageKey, readRemembered } from "./since";

/** The Browser app's own setting (manifest `labsCollect`), on for everyone since it came out of Labs. */
export const collectOn = computed(() => settings.value.labsCollect === true);
/** It was opened in this window: from here on its layer is drawn. */
export const collectBegun = signal(false);

/** The menu offers it on a web page that is open and can be read. A private tab may (its downloads work too); an agent's tab may not. */
export function canCollect(tab: { url: string; agent?: boolean } | null | undefined, page: PageInfo | undefined, engine: Parameters<typeof returnsEvalValues>[0]): boolean {
  return collectOn.value && !!tab && !tab.agent && isWebUrl(tab.url) && !(page?.failed || page?.elsewhere || page?.askEngine || page?.starting) && returnsEvalValues(engine);
}
export const collectFrom = (tabId: string): void => { if (collectOn.peek()) void import("./live").then((m) => { if (m.openCollect(tabId)) collectBegun.value = true; }); };

/**
 * History was deleted: what is remembered of saves from those pages goes with it. `pages`: only these; `since`: only what was saved from
 * then on; neither: all of it.
 */
export async function forgetSaves(which: { pages?: readonly string[]; since?: number } = {}): Promise<void> {
  const keys = await mini.kv.list(PAGES_PREFIX), only = which.pages && new Set(which.pages.map(pageKey));
  for (const key of keys) {
    if (only && !only.has(key)) continue;
    if (which.since !== undefined && (readRemembered(await mini.kv.get(key))?.at ?? 0) < which.since) continue;
    await mini.kv.delete(key);
  }
}
