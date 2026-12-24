// Find in all tabs: read the text of the tabs that are loaded, once per opened search, and keep it only while that search is open.
// Nothing is written anywhere and no tab is loaded or woken. Which tabs may be read, and the matching, are core/findInTabs.ts.
import { signal, type ReadonlySignal } from "@preact/signals";
import { READS_AT_ONCE, TAB_READ_MS, TAB_TEXT_MAX, maySearch, pageText, planSearch, type PageAt, type PageText, type SearchPlan } from "./core/findInTabs";
import { ownerOf } from "./core/ownership";
import { readScript } from "./core/scripts";
import { returnsEvalValues } from "./engines/model";
import { viewInstance } from "./mini";
import { engineInfoOfTab, evalIn, mode, owners, pages } from "./pages";
import { tabs } from "./state";

/** What one tab answered: its text, nothing to search, or a page the web preview cannot read. */
export type TabAnswer = PageText | "none" | "preview";

export interface TabSearch {
  plan: SearchPlan;
  /** Answers by tab id, as they come in. */
  answers: ReadonlySignal<ReadonlyMap<string, TabAnswer>>;
  /** Start reading; the second call does nothing. */
  start(): void;
  /** Stop asking and forget every page's text. */
  stop(): void;
}

/** Where a tab's page is, for reading it. "Compare these pages" (comparePages.ts) asks the same question. */
export function pageAt(id: string): PageAt {
  const page = pages.peek()[id];
  if (page?.failed) return "none";
  if (page?.wvId) return returnsEvalValues(engineInfoOfTab(id)) ? "here" : "mute";
  const holder = ownerOf(owners.peek(), id, Date.now());
  if (page?.elsewhere || (holder && holder !== viewInstance())) return "elsewhere";
  // The web preview draws pages in frames. Only a page of its own site can be read; the others answer that they cannot.
  return mode.peek() === "iframe" ? "here" : "none";
}

async function readTab(id: string): Promise<TabAnswer> {
  // The rule again at the moment of reading: the tab may have closed, or an agent may have been given it, since the search opened.
  if (!maySearch(tabs.peek().tabs.find((t) => t.id === id))) return "none";
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<null>((r) => { timer = setTimeout(() => r(null), TAB_READ_MS); });
    const got = await Promise.race([evalIn<{ text?: unknown } | null>(id, readScript(TAB_TEXT_MAX)), late]);
    return pageText(got?.text) ?? "none";
  } catch {
    return mode.peek() === "iframe" ? "preview" : "none";
  } finally { clearTimeout(timer); }
}

/** The search is open, with the words it starts from (ui/Main.tsx). */
export const findTabs = signal<{ text: string } | null>(null);

export function openTabSearch(): TabSearch {
  const plan = planSearch(tabs.peek().tabs, pageAt);
  const answers = signal<ReadonlyMap<string, TabAnswer>>(new Map());
  let started = false, stopped = false;
  const start = () => {
    if (started || stopped) return;
    started = true;
    // The tab in front answers first, then the ones used last.
    const front = tabs.peek().activeId;
    const queue = [...plan.read].sort((a, b) => Number(b.id === front) - Number(a.id === front) || b.lastActive - a.lastActive);
    const next = async (): Promise<void> => {
      for (let t = queue.shift(); t && !stopped; t = queue.shift()) {
        const answer = await readTab(t.id);
        if (!stopped) answers.value = new Map(answers.peek()).set(t.id, answer);
      }
    };
    for (let i = 0; i < READS_AT_ONCE; i++) void next();
  };
  return { plan, answers, start, stop: () => { stopped = true; answers.value = new Map(); } };
}
