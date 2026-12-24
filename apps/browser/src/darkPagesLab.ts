// Dark websites (Labs, the Browser's own switch `labsDarkPages`, off by default; docs/design/dark-pages.md): the small part the
// Browser always has. The rest (darkPages.ts, the page script) loads the first time the switch is on.
import { computed, effect, signal } from "@preact/signals";
import type { DarkMode } from "./core/darkPage";
import type { Tab } from "./core/types";
import { isWebUrl } from "./core/url";
import { mini } from "./mini";
import { siteMutedFor } from "./siteMute";
import { settings } from "./state";

export const darkPagesOn = computed(() => settings.value.labsDarkPages === true);
/** Whether Mini itself is dark: pages follow it, and there is no other setting. */
export const miniIsDark = signal(false);
/** What each tab's page turned out to be, by tab id. Empty while the switch is off or Mini is light. */
export const darkModes = signal<Record<string, DarkMode>>({});
/** Sites that always show as they made themselves (host → true), as siteMute.ts keeps its rules. */
export const plainSites = signal<Record<string, true>>({});

/** Only the person's own web pages: a private tab leaves nothing behind, and an Agent's tab sees the site as it is. */
export const mayDarken = (t: Tab | null | undefined): t is Tab => !!t && !t.private && !t.agent && isWebUrl(t.url);

/** Mini's dark ground, for a page that has not drawn anything yet (core/darkPage.ts `GROUND`). */
const START_GROUND = "#18181b"; // style-ok: laid over a website by the engine, where Mini's tokens do not reach
/** What a new page of this tab opens with, so a white site does not flash before it is turned. */
export const darkStart = (t: Tab): { startGround?: string } =>
  (darkPagesOn.peek() && miniIsDark.peek() && mayDarken(t) && !siteMutedFor(plainSites.peek(), t.url) ? { startGround: START_GROUND } : {});

/** The page is about to be turned, so its colours are not yet the ones to tint Mini's bar with; darkPages.ts reads them after. */
export const darkPending = (t: Tab): boolean => {
  if (!darkPagesOn.peek() || !miniIsDark.peek() || !mayDarken(t)) return false;
  const mode = darkModes.peek()[t.id];
  return mode !== undefined && mode !== "own";
};

/** The light and dark of Mini, told once at the start and on every change. */
function followTheme(): () => void {
  try { miniIsDark.value = mini.theme === "dark"; } catch { /* not ready: the first change says */ }
  return mini.on("theme", (t: unknown) => { miniIsDark.value = t === "dark"; });
}

/** Starts with the Browser's view. With the switch off nothing loads and no page is touched. */
export function watchDarkPages(): () => void {
  let live = true, stop: (() => void) | undefined;
  const unfollow = followTheme();
  const end = effect(() => {
    if (!darkPagesOn.value || stop) return;
    void import("./darkPages").then((m) => { if (live && !stop && darkPagesOn.peek()) stop = m.startDarkPages(); }).catch(() => {});
  });
  return () => { live = false; end(); unfollow(); stop?.(); };
}
