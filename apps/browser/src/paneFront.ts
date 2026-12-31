// The tab each pane shows. The tab list is shared and names one tab as the one in front, whichever pane that was; and the
// shell gives a pane that starts again what it was opened with, which may be a link of last week. So each pane keeps the id
// of the tab in it, and comes back on that. Ids only, never a private tab's; windows keep more (windowMemory.ts).
import { computed, effect } from "@preact/signals";
import { ownerOf } from "./core/ownership";
import { KV, type Tab } from "./core/types";
import { mini, viewInstance, viewSlot } from "./mini";
import { owners } from "./pages";
import { tabs } from "./state";

/** Pane → its tab, the pane that changed last at the end. */
type Fronts = [pane: string, tab: string][];
const MOST = 24;
const WRITE_DELAY_MS = 800;

const parse = (raw: unknown): Fronts => (Array.isArray(raw) ? raw.filter((r): r is [string, string] => Array.isArray(r) && r.length === 2 && r.every((x) => typeof x === "string" && x.length < 200)) : []);
const inPane = () => viewSlot() !== "window";
const keeps = (t: Tab | undefined) => !!t && !t.private && !t.peek;

let before: Promise<string | null> | undefined;
/** The tab this pane had in front before it started again: read once, before anything here writes. Null when nothing was kept. */
export function frontBefore(): Promise<string | null> {
  before ??= Promise.resolve(mini.kv.get<unknown>(KV.paneFront)).then((raw) => parse(raw).find(([pane]) => pane === viewInstance())?.[1] ?? null).catch(() => null);
  return before;
}

let writes: Promise<unknown> = Promise.resolve();
function keep(tabId: string): void {
  const pane = viewInstance();
  writes = writes.then(async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const raw = await mini.kv.get<unknown>(KV.paneFront), had = parse(raw);
      if (had.some(([p, t]) => p === pane && t === tabId)) return;
      const next: Fronts = [...had.filter(([p]) => p !== pane), [pane, tabId] as [string, string]].slice(-MOST);
      const swapped = await mini.kv.compareExchange?.(KV.paneFront, raw, next);
      if (swapped === undefined) await mini.kv.set(KV.paneFront, next);
      if (swapped !== false) return;
    }
  }).catch(() => { /* The next change writes again. */ });
}

/** Keep this pane's front tab. Returns a stop function. */
export function startPaneFront(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined, live = true;
  let stop = () => {};
  // Not one that another view shows, which this pane can only point at: after a restart it would point at it again.
  const here = computed(() => {
    const id = tabs.value.activeId, holder = id ? ownerOf(owners.value, id, Date.now()) : null;
    return holder && holder !== viewInstance() ? null : id;
  });
  void frontBefore().then(() => {
    if (!live) return;
    stop = effect(() => {
      const id = here.value;
      clearTimeout(timer);
      if (!id || !inPane()) return;
      timer = setTimeout(() => { if (here.peek() === id && keeps(tabs.peek().tabs.find((t) => t.id === id))) keep(id); }, WRITE_DELAY_MS);
    });
  });
  return () => { live = false; clearTimeout(timer); stop(); };
}
/** Tests: start over. */
export function resetPaneFrontForTests(): void { before = undefined; writes = Promise.resolve(); }
