// Engine as a lens (Labs, browse.html#engine-lens): the live half. Which lens this tab wears, and turning it. The words and choices
// are in engines/lens.ts; the ring and its panel are ui/EngineLens.tsx. With the Labs switch (`labsLens`) off nothing is drawn and
// these are never called. Turning the lens uses only what the Browser already has: `requestEngine` reopens the tab in an engine the
// host reported as ready, and a site's memory is the existing site rule (`saveRule`). Nothing leaves the device.
import { computed } from "@preact/signals";
import type { Tab } from "./core/types";
import { lensKind, lensSite, lensWhy, ruleHostFor, turnable, type LensKind } from "./engines/lens";
import { ruleFor, shortName, siteOf } from "./engines/model";
import { currentEngine, engineById, engines, saveRule, siteRules } from "./engines/registry";
import { requestEngine } from "./engines/switch";
import { capturePageActionSource, isCurrentPageActionSource, pageActionChanged } from "./integrations";
import { quietToast } from "./live";
import { engineOfTab } from "./pages";
import { settings } from "./state";

/** The Browser app's own Labs switch (manifest setting `labsLens`, off by default). */
export const lensOn = computed(() => settings.value.labsLens === true);

type LensTab = Pick<Tab, "id" | "url" | "private" | "agent" | "control" | "engine">;

export interface LensView {
  kind: LensKind;
  /** The engine's short name: Built-in, WebKit or Chromium. */
  name: string;
  /** The engine this tab shows now (undefined when the host listed none). */
  here: string | undefined;
  /** Host whose rule matches this address, when the rule names the engine in use. */
  remembered?: string;
  /** Why this tab uses this engine, in one sentence. */
  why: string;
  /** Fewer than two engines can run here: the ring shows, the switch is honestly unavailable. */
  only: boolean;
}

/** The ring's whole sentence, for its name and tooltip (the Browser's own ring and the shell's band say the same). */
export const lensLabel = (view: Pick<LensView, "name" | "remembered" | "why">): string =>
  `Engine lens: ${view.name}${view.remembered ? `, remembered for ${view.remembered}` : ""}. ${view.why}`;

export const driving = (tab: Pick<Tab, "agent" | "control">) => !!tab.agent && tab.control !== "person";

export function lensView(tab: LensTab): LensView {
  const here = engineOfTab(tab.id);
  const info = engineById(here);
  const rules = siteRules.value;
  const rule = ruleFor(rules, tab.url);
  return {
    kind: lensKind(info), name: shortName(info), here: info ? here : undefined,
    remembered: rule && rule === here && !tab.private ? ruleHostFor(rules, tab.url) : undefined,
    why: lensWhy({ engines: engines.value, here, current: currentEngine.value, tabEngine: tab.engine, rules, url: tab.url }),
    only: turnable(engines.value) < 2,
  };
}

/** Reopen this tab in another ready engine. A site that remembers the engine this tab shows is turned with it, so the next visit opens there too.
 *  A rule this tab is not following (the tab stayed in another engine) is left alone: the panel only promised "other tabs stay as they are". */
export async function turnLens(tab: LensTab, engineId: string): Promise<void> {
  if (driving(tab)) return;
  const ruleHost = lensView(tab).remembered;
  if (ruleHost && lensSite({ url: tab.url, private: tab.private, driving: false, engines: engines.value }).can) {
    const source = capturePageActionSource(tab.id);
    if (!source || source.url !== tab.url) { quietToast(pageActionChanged); return; }
    await saveRule(ruleHost, engineId);
    if (!isCurrentPageActionSource(source)) return;
  }
  await requestEngine(tab.id, engineId);
}

/** Tick or untick "Always open this site in this engine": the site rule for the engine this tab shows now. */
export async function rememberSite(tab: LensTab, on: boolean): Promise<void> {
  if (!lensSite({ url: tab.url, private: tab.private, driving: driving(tab), engines: engines.value }).can) return;
  const source = capturePageActionSource(tab.id);
  if (!source || source.url !== tab.url) { quietToast(pageActionChanged); return; }
  const here = engineOfTab(tab.id);
  if (on) { if (here) await saveRule(siteOf(tab.url), here); return; }
  await saveRule(ruleHostFor(siteRules.value, tab.url) ?? siteOf(tab.url), null);
}
