// "Dark page" (Labs, Dark websites, `labsDarkPages`; darkPagesLab.ts): the row in the page menu, and the same row with a sentence
// in Site information. It is there only where it can change something: Mini is dark and the page has no dark look of its own.
import { MenuItem } from "@mini/kit";
import type { Tab } from "../core/types";
import { hostOf } from "../core/url";
import { darkModes, darkPagesOn, mayDarken, miniIsDark, plainSites } from "../darkPagesLab";
import { siteMutedFor } from "../siteMute";
import { tabs } from "../state";

export const DARK_PAGE_LABEL = "Dark page";

/** Whether the page is shown dark by Mini (true), as its site made it because the person said so (false), or there is nothing to offer. */
export function darkOffer(tab: Tab | null | undefined): boolean | undefined {
  if (!darkPagesOn.value || !miniIsDark.value || !mayDarken(tab)) return undefined;
  if (siteMutedFor(plainSites.value, tab.url)) return false;
  const mode = darkModes.value[tab.id];
  return mode === undefined || mode === "wait" || mode === "own" ? undefined : true;
}

export const setDarkPage = (tabId: string, on: boolean) => { void import("../darkPages").then((m) => m.setSiteDark(tabId, on)).catch(() => {}); };

export function DarkPageItem({ tab, onDone }: { tab: Tab; onDone: () => void }) {
  const dark = darkOffer(tab);
  if (dark === undefined) return null;
  return <MenuItem icon="moon" check={dark} onClick={() => { onDone(); setDarkPage(tab.id, !dark); }}>{DARK_PAGE_LABEL}</MenuItem>;
}

/** The part of Site information about it. */
export function DarkPageSection({ tabId }: { tabId: string }) {
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  if (!tab) return null;
  const dark = darkOffer(tab);
  const own = darkPagesOn.value && miniIsDark.value && darkModes.value[tab.id] === "own" && mayDarken(tab);
  if (dark === undefined && !own) return null;
  const host = hostOf(tab.url);
  return (
    <div style={{ borderTop: "1px solid var(--hair)", padding: "var(--sp-1) 0 var(--sp-2)" }}>
      <DarkPageItem tab={tab} onDone={() => {}} />
      <div class="muted" style={{ padding: `${own ? "var(--sp-15)" : "var(--sp-1)"} var(--sp-2) 0`, fontSize: "var(--fs-sm)" }}>
        {own ? "This page has a dark look of its own." : dark ? `Mini shows ${host} dark while Mini is dark. Press to always see it as its site made it.` : `${host} always shows as its site made it. Press to show it dark.`}
      </div>
    </div>
  );
}
