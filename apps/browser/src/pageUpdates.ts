// The Browser's side of "Page updates" (docs/design/page-updates.md): the news as the worker answers it, what was looked at, and the
// person's times. The page is ui/PageUpdates.tsx. What is told when is decided in the worker (watch/updates.ts), never here.
import { signal } from "@preact/signals";
import { readPrefs, type UpdatePrefs } from "./core/updateSummary";
import { mini } from "./mini";
import { PHONE_KEY, onPhone } from "./watch/phone";
import type { PageUpdate } from "./watch/updates";

export type { PageUpdate } from "./watch/updates";
export interface UpdatesState { status: "loading" | "unavailable" | "ready"; list: PageUpdate[]; /** Any page is watched at all. */ watching: boolean }
const LOADING: UpdatesState = { status: "loading", list: [], watching: false };
export const pageUpdates = signal<UpdatesState>(LOADING);
export const updatePrefs = signal<UpdatePrefs>(readPrefs(undefined));
/** Whether the phone the person paired shows them too. */
export const updatesOnPhone = signal(true);

/** The parts of storage the news is made of (watch/store.ts, watch/updates.ts). */
const PARTS = new Set(["browser.watch.list", "browser.watch.events", "browser.watch.seen"]);
let asked = 0;
export async function loadPageUpdates(): Promise<void> {
  const mine = ++asked;
  try {
    const [{ updates }, { watches }] = await Promise.all([mini.call<{ updates: PageUpdate[] }>("browser.watch.updates.v1", {}), mini.call<{ watches: unknown[] }>("browser.watch.list.v1", {})]);
    if (mine === asked) pageUpdates.value = { status: "ready", list: updates, watching: watches.length > 0 };
  } catch { if (mine === asked) pageUpdates.value = { ...pageUpdates.peek(), status: "unavailable" }; }
}

/** Follow the news while the page is shown. */
export function followPageUpdates(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const again = () => { clearTimeout(timer); timer = setTimeout(() => void loadPageUpdates(), 100); }; // a check writes several of them
  const prefs = () => { updatePrefs.value = readPrefs(mini.settings); updatesOnPhone.value = onPhone(mini.settings); };
  const stops = [
    mini.on?.("context", () => { pageUpdates.value = LOADING; prefs(); void loadPageUpdates(); }),
    mini.on?.("settings", prefs),
    mini.on?.("storage.changed", (e: { appId?: string; workspace?: string; key?: string }) => {
      if (e.appId === mini.app?.id && e.workspace === mini.context?.workspace && e.key && PARTS.has(e.key)) again();
    }),
  ];
  prefs();
  void loadPageUpdates();
  return () => { clearTimeout(timer); asked++; for (const stop of stops) stop?.(); };
}

/** Looked at, here and on every other screen. */
export async function markSeen(ids: readonly string[], seen = true): Promise<void> {
  await mini.call("browser.watch.seen.v1", { ids, seen });
  await loadPageUpdates();
}
export async function setRightAway(id: string, on: boolean): Promise<void> {
  await mini.call("browser.watch.edit.v1", { id, tell: on ? "notice" : "summary" });
  await loadPageUpdates();
}
/** The times are the Browser's settings, so Settings shows the same. The worker is asked to look again: the next notice may be sooner now. */
export async function saveUpdatePrefs(next: UpdatePrefs): Promise<void> {
  const was = updatePrefs.peek();
  updatePrefs.value = next;
  try {
    await mini.updateSettings({
      updatesSummary: next.summaryAt !== null, ...(next.summaryAt ? { updatesSummaryAt: next.summaryAt } : {}),
      updatesQuiet: next.quiet !== null, ...(next.quiet ? { updatesQuietFrom: next.quiet.from, updatesQuietTo: next.quiet.to } : {}),
    });
  } catch (e) { updatePrefs.value = was; throw e; }
  await mini.call("browser.watch.updates.tell.v1", {}).catch(() => {}); // the next check does it as well
}
/** Whether they go to the paired phone at all. Mini's shell hears that the settings changed and lets go of what it gave the phone. */
export async function saveOnPhone(on: boolean): Promise<void> {
  const was = updatesOnPhone.peek();
  updatesOnPhone.value = on;
  try { await mini.updateSettings({ [PHONE_KEY]: on }); } catch (e) { updatesOnPhone.value = was; throw e; }
}
