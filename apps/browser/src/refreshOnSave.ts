// "Refresh when files are saved" (the More menu, on a page this computer serves itself): for a server that does not reload its pages by
// itself, like `python3 -m http.server`. The person turns it on for one origin; it is kept in memory for this session only. While a
// page of that origin is open here, the Browser hears of each save in the Editor (`editor.saved`, docs/INTEGRATION.md) and reloads the
// page as Reload does, so it stays where it was scrolled to.
//
// Never for any other site: the page's own address is asked again right before each reload, so one that went elsewhere is left alone.
// Never a private tab or one of the Agent's, and not while the page holds something the person typed.
import { effect, signal } from "@preact/signals";
import { localOrigin } from "@mini/sdk/coding-site";
import { onEditorSave } from "@mini/sdk/editor-saved";
import type { Tab } from "./core/types";
import { quietToast } from "./live";
import { mini, viewInstance } from "./mini";
import { control, evalIn, owners, pages } from "./pages";
import { canPlace } from "./core/ownership";
import { activate } from "./tabActions";
import { tabs } from "./state";
import { FORM_CHECK_MS, FORM_DIRTY_SCRIPT } from "./tabManager";

/** Several files saved together are one refresh. */
export const REFRESH_AFTER_MS = 350;
export const HELD_WORDS = "Not refreshed, because you typed something on this page";

const origins = signal<ReadonlySet<string>>(new Set());

/** The origin the choice is about: a page this computer serves, in a tab of the person's own that is not private. Null: no choice. */
export const refreshOrigin = (tab: Tab | null | undefined): string | null => (tab && !tab.private && !tab.agent ? localOrigin(tab.url) : null);
export const refreshesOnSave = (tab: Tab | null | undefined): boolean => { const o = refreshOrigin(tab); return o !== null && origins.value.has(o); };
export function setRefreshOnSave(tab: Tab, on: boolean): void {
  const o = refreshOrigin(tab);
  if (!o) return;
  const next = new Set(origins.peek());
  if (on) next.add(o); else next.delete(o);
  origins.value = next;
}

/** The tabs a save refreshes now: open here, and still on a page of a chosen origin. One that sleeps loads anew when it wakes. */
const due = (): string[] => tabs.value.tabs.filter((t) => refreshesOnSave(t) && pages.value[t.id] !== undefined && !t.snoozedUntil).map((t) => t.id);

/** Whether the page holds something typed. A page that cannot say, or takes too long, does not hold a refresh up. */
const typedIn = (id: string): Promise<boolean> => Promise.race([
  Promise.resolve().then(() => evalIn<unknown>(id, FORM_DIRTY_SCRIPT)).then((v) => v === true, () => false),
  new Promise<boolean>((done) => setTimeout(() => done(false), FORM_CHECK_MS)),
]);

/** Start following. Nothing is asked of the Editor until a page is open that the person chose this for. Returns a stop function. */
export function startRefreshOnSave(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined, off: (() => void) | null = null;
  /** Tabs that were not refreshed because of typed text, and said so: once until they are refreshed again. */
  const held = new Set<string>();

  const refresh = async (id: string) => {
    if (await typedIn(id)) {
      if (!held.has(id) && tabs.peek().activeId === id) quietToast(HELD_WORDS);
      held.add(id);
      return;
    }
    held.delete(id);
    // It may have gone somewhere else, or been closed or turned off, while the page was asked.
    if (due().includes(id)) await control(id, "reload").catch(() => {});
  };
  const saved = () => { clearTimeout(timer); timer = setTimeout(() => { for (const id of due()) void refresh(id); }, REFRESH_AFTER_MS); };

  const stop = effect(() => {
    const any = due().length > 0;
    if (any && !off) off = onEditorSave(mini.link, saved);
    else if (!any && off) { off(); off = null; clearTimeout(timer); held.clear(); }
  });
  return () => { stop(); off?.(); off = null; clearTimeout(timer); };
}

/**
 * A page of this computer that another app sends ("Open" in Terminal, "See your site beside" in the Editor) and that is open in this pane
 * already: that tab comes forward, up to date, in place of one more tab of the same page each time. False when there is none.
 */
export async function showLocalTab(url: string): Promise<boolean> {
  if (!localOrigin(url)) return false;
  const me = viewInstance(), now = Date.now();
  const tab = tabs.peek().tabs.find((t) => t.url === url && !t.private && !t.agent && !t.profile && !t.peek && !t.snoozedUntil && canPlace(owners.peek(), t.id, me, now));
  if (!tab) return false;
  const live = pages.peek()[tab.id] !== undefined;
  await activate(tab.id);
  if (live && !(await typedIn(tab.id))) await control(tab.id, "reload").catch(() => {});
  return true;
}

/** For tests: nothing is chosen. */
export const resetRefreshOnSave = (): void => { origins.value = new Set(); };
