// The person's own collections (state/collectionsModel.ts has the rules), kept as the core setting `library.collections`, so every window
// has the same list. A change is made again on what is stored at that moment, one after the other: two windows can both add to it.
import { computed, signal } from "@preact/signals";
import type { MiniEvent } from "@mini/types";
import { api } from "../api/client";
import { COLLECTIONS_KEY, COLLECTIONS_MAX, parseCollections, serializeCollections, type Change, type MyCollection, type Stored } from "./collectionsModel";
import { READY_COLLECTIONS, type ReadyCollection } from "./collectionsReady";
import { PREVIEW } from "./packPreview";
import { eventTaps, failToast, readSetting } from "./store";

/** Null until it has been read. */
export const storedCollections = signal<Stored | null>(null);
export const myCollections = computed<MyCollection[]>(() => (storedCollections.value?.kind === "ok" ? storedCollections.value.mine : []));

/** Any collection, as a cover or a page shows it. */
export interface Collection { id: string; name: string; icon: MyCollection["icon"]; tone: MyCollection["tone"]; apps: readonly string[]; mine: boolean; about?: string; together?: ReadyCollection["together"]; words?: string }
const READY: Collection[] = READY_COLLECTIONS.map(({ picture, ...c }) => ({ ...c, icon: picture, mine: false }));
/** The person's own first. */
export const allCollections = computed<Collection[]>(() => [...myCollections.value.map((c) => ({ ...c, mine: true })), ...READY]);

/** Why nothing can be made or changed now, in words; undefined when it can. */
export const heldWords = computed(() => {
  const s = storedCollections.value;
  if (s?.kind !== "held") return undefined;
  return s.why === "newer" ? "Your collections were saved by a newer Mini. They are kept as they are. Update Mini to use them here."
    : "Mini can't read your collections. They are kept as they are, so nothing was lost or changed.";
});
export const roomForMore = computed(() => storedCollections.value?.kind === "ok" && storedCollections.value.mine.length < COLLECTIONS_MAX);

let waiting = 0, again = false, wired = false;
let queue: Promise<unknown> = Promise.resolve();
const read = async (): Promise<Stored> => parseCollections(readSetting<unknown>(await api.coreSettings() as Record<string, unknown>, COLLECTIONS_KEY, undefined));

async function load(): Promise<void> {
  if (waiting) { again = true; return; }
  try { const s = await read(); if (waiting) again = true; else storedCollections.value = s; } catch { /* offline: keep what is there */ }
}

/** Shows a change at once and keeps it. False when there was nothing to change, or it could not be kept (which is said). */
export function changeCollections(change: Change): Promise<boolean> {
  const now = storedCollections.peek();
  if (now?.kind === "held") return Promise.resolve(false);
  if (now) { const next = change(now.mine); if (!next) return Promise.resolve(false); storedCollections.value = { ...now, mine: next }; }
  if (PREVIEW) return Promise.resolve(true); // a pack preview never writes what the person did
  waiting++;
  const run = queue.then(async () => {
    let done = false;
    try {
      const at = await read(), next = at.kind === "ok" ? change(at.mine) : null;
      if (at.kind === "ok" && next) {
        await api.saveCoreSettings({ [COLLECTIONS_KEY]: serializeCollections(next, at.kept) });
        done = true;
        if (waiting === 1) storedCollections.value = { ...at, mine: next };
      } else if (waiting === 1) storedCollections.value = at;
    } catch (e) { again = true; failToast(e, { lead: "Your collections could not be saved" }); }
    finally { waiting--; if (!waiting && again) { again = false; void load(); } }
    return done;
  });
  queue = run;
  return run;
}

export const newCollectionId = (): string => `c-${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;

/** Read them, and follow them from other windows. Safe to call again. */
export function wireCollections(): void {
  if (wired) return;
  wired = true;
  void load();
  eventTaps.add((ev: MiniEvent) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.includes(COLLECTIONS_KEY)) void load();
  });
}

export function resetCollectionsForTests(): void { storedCollections.value = null; wired = false; waiting = 0; again = false; queue = Promise.resolve(); }
