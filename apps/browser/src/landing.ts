// Downloads land (Labs, browse.html#downloads-land): the live half. When a download that this Browser view started finishes,
// a card lands at the bottom of this pane (ui/Landing.tsx); it settles onto the shelf after a while, and the shelf keeps recent
// ones. The rules are in core/landing.ts. With the Labs switch (`labsDownloads`) off nothing lands and no strip is drawn; the
// Downloads list works as before either way. Nothing here opens or runs a file: Open is the existing `open.file` intent, for
// PDFs only (live.ts openDownloadInReader), and only on a press.
import { computed, effect, signal } from "@preact/signals";
import { MAX_HIDDEN, addLanded, hideOnShelf, justLanded, liveLanded, readHidden, shelfOf } from "./core/landing";
import { KV } from "./core/types";
import { downloadChanges, downloads, loadDownloads, quietToast } from "./live";
import { mini } from "./mini";
import { settings } from "./state";

/** The Browser app's own Labs switch (manifest setting `labsDownloads`, off by default). */
export const downloadsLandOn = computed(() => settings.value.labsDownloads === true);

/** Ids of the cards landed in this pane, newest first (this view only: the pane that started the download). */
export const landedIds = signal<string[]>([]);
let retiredLandings = 0;
/** Distinguish a new landing's cap from a timer, dismissal, or strip retirement in the same render. */
export const landingRetirementEpoch = (): number => retiredLandings;
const setWithoutArrival = (ids: string[]) => {
  retiredLandings++;
  landedIds.value = ids;
};
/** The strip shows the shelf as well as the landed cards. */
export const shelfOpen = signal(false);
const shelfVisit = signal(0);
export const shelfHistory = signal<"loading" | "ready" | "unavailable">("loading");
/** Downloads the person took off the shelf (ids only). */
export const shelfHidden = signal<string[]>([]);
/** The first saved-removals read succeeded; cached Downloads rows can now be shown on the shelf. */
export const shelfRemovalsKnown = signal(false);

/** The landed downloads, newest first, without rows removed from the list meanwhile. */
export const landed = computed(() => {
  const list = downloads.value;
  return liveLanded(landedIds.value, list).map((id) => list.find((d) => d.id === id)!);
});
/** Recheck age on open even if both history and removals come back unchanged. */
export const shelf = computed(() => {
  void shelfVisit.value;
  return shelfOf(downloads.value, shelfHidden.value, Date.now());
});

/** Called with every live change to the list: a download that just finished lands here. */
export function noteLanding(before: Parameters<typeof justLanded>[0], after: Parameters<typeof justLanded>[1]): void {
  if (!downloadsLandOn.peek()) return;
  const d = justLanded(before, after);
  if (!d) return;
  landedIds.value = addLanded(landedIds.peek(), d.id);
  void loadHidden();
}
downloadChanges.add(noteLanding);

/** One card settles onto the shelf (it leaves the landed row; it is on the shelf already unless taken off). */
export function settle(id: string): void { setWithoutArrival(landedIds.peek().filter((x) => x !== id)); }
/** Every landed card settles, and the strip closes. */
export function closeStrip(): void { setWithoutArrival([]); shelfOpen.value = false; }

let hiddenLoaded: Promise<boolean> | null = null;
let shelfRead: Promise<void> | null = null;
let hiddenWrites = Promise.resolve();
function loadHidden(): Promise<boolean> {
  hiddenLoaded ??= mini.kv.get<unknown>(KV.downloadShelf).then((raw) => {
    shelfHidden.value = [...new Set([...shelfHidden.peek(), ...readHidden(raw)])];
    shelfRemovalsKnown.value = true;
    return true;
  }, () => { hiddenLoaded = null; return false; });
  return hiddenLoaded;
}

/** Open the strip on the shelf (from the Downloads list). Reads the saved list first so older downloads are there too. */
export async function openShelf(): Promise<void> {
  if (!downloadsLandOn.peek()) return;
  if (!shelfOpen.peek()) {
    shelfVisit.value = shelfVisit.peek() + 1;
    shelfOpen.value = true;
  }
  if (shelfRead) return shelfRead;
  shelfHistory.value = "loading";
  const read = Promise.all([loadHidden(), loadDownloads()]).then(([hidden, items]) => {
    if (shelfRead !== read) return;
    shelfRead = null;
    shelfHistory.value = hidden && items ? "ready" : "unavailable";
  });
  shelfRead = read;
  return read;
}

/** Take a download off the shelf. It stays in the Downloads list and the file stays where it was saved. */
export function takeOffShelf(id: string): void {
  settle(id);
  // A private row is hidden for this session only (its id is never saved); the saved list is the one `hideOnShelf` keeps.
  const listed = new Set(downloads.peek().map((d) => d.id));
  shelfHidden.value = [id, ...shelfHidden.peek().filter((x) => x !== id)].filter((x) => listed.has(x)).slice(0, MAX_HIDDEN);
  if (!downloads.peek().some(d => d.id === id && !d.private)) return;
  const { account, workspace } = mini.context ?? {};
  hiddenWrites = hiddenWrites.then(async () => {
    if (workspace !== mini.context?.workspace) return;
    // A local dismissal can happen before hydration or after another pane saved its own removals.
    // If the read fails, keep the local dismissal but do not replace the stored list.
    const persisted = readHidden(await mini.kv.get<unknown>(KV.downloadShelf, workspace));
    if (workspace !== mini.context?.workspace) return;
    const hidden = [...new Set([...shelfHidden.peek(), ...persisted])];
    const saved = hideOnShelf(hidden, id, downloads.peek());
    await mini.kv.set(KV.downloadShelf, saved, workspace);
  }).catch(() => {
    const current = mini.context;
    if (current?.account === account && current?.workspace === workspace) {
      quietToast("Couldn’t confirm this shelf change was saved. The download may reappear on the shelf.");
    }
  });
}

// Turning the switch off takes the strip away at once.
effect(() => { if (!downloadsLandOn.value) { setWithoutArrival([]); shelfOpen.value = false; } });

/** Test hook. */
export function resetLandingForTest(): void {
  setWithoutArrival([]); shelfOpen.value = false; shelfHidden.value = []; shelfRemovalsKnown.value = false;
  hiddenLoaded = null; shelfRead = null; shelfHistory.value = "loading"; shelfVisit.value = 0;
}
