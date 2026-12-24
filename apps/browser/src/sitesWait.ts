// Sites that wait while you focus (Labs, `labs.siteswait`): what the Browser knows about it. The switch and Focus's timer reach it as
// two words from the shell (ui/shell/src/frame/sitesWait.ts); on each it asks Focus once which sites wait and until when. No block,
// or the switch off, and nothing is asked, kept or timed. Which tab waits is worked out here, so pages.ts can read it without the
// parts that act on a page (sitesWaitLive.ts).
import { computed, effect, signal } from "@preact/signals";
import { nextChange, openAnyway, parseBlock, parseOpened, waitOf, type Block, type Opened, type Wait } from "./core/sitesWait";
import { isWebUrl } from "./core/url";
import type { Tab } from "./core/types";
import { elementView } from "./elementView";
import { warnedTabs } from "./linkWarn";
import { mini } from "./mini";
import { blockedTabs } from "./orgPolicy";
import { activeTab } from "./state";

/** The two words the shell sends (the same names as in the shell). */
export const SITES_WAIT_COMMAND = "labs.siteswait";
export const FOCUS_CHANGED_COMMAND = "focus.changed";
export const NOW_ACTION = "focus.sites.now.v1";
/** What was opened anyway in this block, so a second window or a reload keeps to it. */
export const OPENED_KEY = "browser.sitesOpened";

export const sitesWaitOn = signal(false);
export const focusBlock = signal<Block | null>(null);
const opened = signal<Opened | null>(null);
/** The clock the waits are read against; it moves only when one of them can have changed. */
export const sitesClock = signal(Date.now());
export const lookAtClock = () => { sitesClock.value = Date.now(); };

/** Whether this tab waits for the focus block. A page the organization stopped, or that may be a fake, keeps its own card. */
export function waitFor(t: Pick<Tab, "id" | "url" | "agent"> | null | undefined): Wait | null {
  if (!focusBlock.value || !t || !isWebUrl(t.url) || elementView.value || blockedTabs.value[t.id] || warnedTabs.value[t.id]) return null;
  return waitOf(t, focusBlock.value, opened.value, sitesClock.value);
}
/** The same for an address no tab shows. */
export const waitsAt = (url: string): boolean => !!waitOf({ url }, focusBlock.value, opened.value, sitesClock.value);
/** The wait of the tab in front, or null. The same object while nothing about it changed. */
let last: Wait | null = null;
export const waitingHere = computed<Wait | null>(() => {
  const w = waitFor(activeTab.value);
  if (!w || !last || w.site !== last.site || w.until !== last.until || w.title !== last.title || w.startedAt !== last.startedAt) last = w;
  return last;
});

const workspace = () => mini.context?.workspace;
let asked = 0;
/** Ask Focus which sites wait. Only the newest answer counts, and one for another workspace is dropped. */
export async function askFocus(): Promise<void> {
  const mine = ++asked, ws = workspace();
  let block: Block | null = null, had: Opened | null = null;
  if (sitesWaitOn.peek()) {
    // Focus may not be installed, or not answer: then nothing waits.
    block = await mini.call(NOW_ACTION, { expectedWorkspace: ws }).then(parseBlock, () => null);
    if (block) had = await mini.kv.get<unknown>(OPENED_KEY).then(parseOpened, () => null);
  }
  if (mine !== asked || ws !== workspace()) return;
  const was = opened.peek();
  opened.value = block && had?.block === block.startedAt ? had : null;
  focusBlock.value = block;
  lookAtClock();
  if (!block && was && sitesWaitOn.peek()) void mini.kv.delete(OPENED_KEY).catch(() => {});
}

/** "Open it anyway": at once here, and in the other windows as soon as it is stored. A private tab's stays in this view's memory. */
export function openForNow(wait: Wait, isPrivate: boolean): void {
  const next = openAnyway(opened.peek(), wait, Date.now());
  opened.value = next;
  lookAtClock();
  if (!isPrivate) void mini.kv.set(OPENED_KEY, next).catch(() => { /* open here all the same */ });
}

/** Listen for the shell's words. Called before the handshake, so none is missed. Returns the stop. */
export function watchSitesWait(): () => void {
  return mini.on("command", (cmd: { name: string; args?: unknown }) => {
    if (cmd?.name === FOCUS_CHANGED_COMMAND) { if (sitesWaitOn.peek()) void askFocus(); return; }
    if (cmd?.name !== SITES_WAIT_COMMAND) return;
    const on = (cmd.args as { on?: unknown } | undefined)?.on === true;
    const was = sitesWaitOn.peek();
    sitesWaitOn.value = on;
    if (on) { void askFocus(); return; }
    // Off: every site opens at once, whatever is still being asked.
    asked++;
    focusBlock.value = null; opened.value = null;
    if (was) void mini.kv.delete(OPENED_KEY).catch(() => {});
  });
}

/** What else can change the answer, once the view is up: another workspace, a missed word, another window, the time. Returns the stop. */
export function followFocusBlock(): () => void {
  const offs = [
    // Another workspace has its own block; a stream that dropped some events, or a view that was away, may have missed a word.
    mini.on("context.changed", () => { if (sitesWaitOn.peek()) { focusBlock.value = null; void askFocus(); } }),
    mini.on("events.lagged", () => { if (sitesWaitOn.peek()) void askFocus(); }),
    mini.on("visibility", (v: boolean) => { if (v && sitesWaitOn.peek()) void askFocus(); }),
    mini.on("storage.changed", (e: { appId?: string; workspace?: string; key?: string }) => {
      const block = focusBlock.peek();
      if (e?.key !== OPENED_KEY || !block || (e.workspace && e.workspace !== workspace())) return;
      const mine = asked;
      void mini.kv.get<unknown>(OPENED_KEY).then((v) => {
        const o = parseOpened(v);
        // Kept beside what this view opened from a private tab, which is in no storage.
        if (mine === asked && o?.block === block.startedAt) { opened.value = { block: o.block, until: { ...opened.peek()?.until, ...o.until } }; lookAtClock(); }
      }, () => {});
    }),
    effect(() => {
      const at = nextChange(focusBlock.value, opened.value, sitesClock.value);
      if (at === null) return;
      const t = setTimeout(lookAtClock, Math.max(0, at - Date.now()) + 20);
      return () => clearTimeout(t);
    }),
  ];
  return () => { for (const off of offs) off(); };
}

/** Test seam. */
export function resetSitesWaitForTests(): void { asked++; sitesWaitOn.value = false; focusBlock.value = null; opened.value = null; lookAtClock(); }
