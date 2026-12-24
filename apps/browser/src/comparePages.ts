// "Compare these pages": the live half (which tabs and which rows are core/compareTabs.ts, compareFacts.ts and compareRows.ts, the panel
// ui/ComparePages.tsx). A page is read when the person opens the panel or asks for it there, and what was read lives in the open panel
// alone: nothing is stored, logged or handed to another app, which is why it works among private tabs.
import { signal, type ReadonlySignal } from "@preact/signals";
import { readFacts, type PageFacts } from "./core/compareFacts";
import { compareScript } from "./core/compareScript";
import { mayCompare } from "./core/compareTabs";
import { READS_AT_ONCE } from "./core/findInTabs";
import { pageAt } from "./findInTabs";
import { ensurePage, evalIn, pages, waitLoaded } from "./pages";
import { readPageTables } from "./pageTables";
import { dispatch, tabs } from "./state";

/** The panel is open, and whether it is about private tabs: only those then, and otherwise none of them. */
export const comparing = signal<{ front: string | undefined; privately: boolean } | null>(null);

/** What came of one tab: its facts as they were when it was read, or why there are none. */
export type PageRead = { state: "opening" | "reading" | "failed" } | { state: "ready"; facts: PageFacts };

export interface Comparison {
  reads: ReadonlySignal<ReadonlyMap<string, PageRead>>;
  /** Read these tabs, a few at a time. One that was read already is not read again unless `again`. */
  read(ids: readonly string[], again?: boolean): Promise<void>;
  /** Load a tab that is asleep, without leaving the one in front, and read it. */
  open(id: string): Promise<void>;
  /** Stop asking and forget everything that was read. */
  stop(): void;
}

const ANSWER_MS = 8000, LOAD_MS = 20_000;
const tabOf = (id: string) => tabs.peek().tabs.find((t) => t.id === id);
const bare = (url: string) => { try { return new URL(url).href.replace(/#.*$/, ""); } catch { return url; } };
/** The tab still shows the page these facts are from. A reload of the same page does not take them away. */
export const stillThere = (id: string, facts: PageFacts): boolean => { const t = tabs.value.tabs.find((x) => x.id === id); return !!t && bare(t.url) === bare(facts.url); };

async function ask(id: string): Promise<PageFacts | null> {
  if (pages.peek()[id]?.loading) await waitLoaded(id, LOAD_MS);
  if (pageAt(id) !== "here") return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((r) => { timer = setTimeout(() => r(null), ANSWER_MS); });
  const [raw, found] = await Promise.all([
    Promise.race([evalIn<unknown>(id, compareScript()).catch(() => null), late]).finally(() => clearTimeout(timer)),
    readPageTables(id).catch(() => null),
  ]);
  const facts = readFacts(raw, found?.state === "ready" ? found.tables : []);
  // Two answers from two pages would mix them: a page that moved on meanwhile was not read.
  return facts && stillThere(id, facts) && found?.state !== "changed" && found?.state !== "gone" ? facts : null;
}

export function startComparison(privately: boolean): Comparison {
  const reads = signal<ReadonlyMap<string, PageRead>>(new Map());
  let stopped = false;
  const set = (id: string, r: PageRead) => { if (!stopped) reads.value = new Map(reads.peek()).set(id, r); };
  // The rule again at the moment of reading: a tab may have closed, or an agent may have been given it, since the panel opened.
  const allowed = (id: string) => !stopped && mayCompare(tabOf(id), privately);
  const one = async (id: string) => {
    if (!allowed(id)) { set(id, { state: "failed" }); return; }
    set(id, { state: "reading" });
    const facts = await ask(id).catch(() => null);
    set(id, facts && allowed(id) ? { state: "ready", facts } : { state: "failed" });
  };
  const read = async (ids: readonly string[], again = false) => {
    const queue = ids.filter((id) => { const had = reads.peek().get(id)?.state; return again ? had !== "reading" && had !== "opening" : had === undefined; });
    const next = async () => { for (let id = queue.shift(); id && !stopped; id = queue.shift()) await one(id); };
    await Promise.all(Array.from({ length: READS_AT_ONCE }, next));
  };
  const open = async (id: string) => {
    if (!allowed(id) || reads.peek().get(id)?.state === "opening") return;
    set(id, { state: "opening" });
    try {
      if (tabOf(id)?.sleeping) await dispatch({ type: "wake", id });
      const t = tabOf(id);
      if (t && allowed(id)) { await ensurePage(t); await waitLoaded(id, LOAD_MS); }
    } catch { /* it reads as a page that could not be read, below */ }
    // Read at once: Mini may put a page back to sleep that nobody looks at.
    await one(id);
  };
  return { reads, read, open, stop: () => { stopped = true; reads.value = new Map(); } };
}
