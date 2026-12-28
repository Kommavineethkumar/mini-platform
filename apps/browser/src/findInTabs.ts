// Find in all tabs: read the text of the tabs that are loaded, once per opened search, and keep it only while that search is open.
// Nothing is written anywhere and no tab is loaded or woken. Which tabs may be read, and the matching, are core/findInTabs.ts.
import { batch, effect, signal, untracked, type ReadonlySignal } from "@preact/signals";
import { READS_AT_ONCE, TAB_READ_MS, TAB_TEXT_MAX, maySearch, pageText, planSearch, type PageAt, type PageText, type SearchPlan } from "./core/findInTabs";
import { ownerOf } from "./core/ownership";
import { readScript } from "./core/scripts";
import { returnsEvalValues } from "./engines/model";
import { mini, viewInstance } from "./mini";
import { engineInfoOfTab, evalIn, iframeSrc, mode, owners, pages } from "./pages";
import { tabs } from "./state";
import type { Tab } from "./core/types";

/** What one tab answered: its text, nothing to search, or a page the web preview cannot read. */
export type TabAnswer = PageText | "none" | "preview";

export interface TabSearch {
  plan: SearchPlan;
  /** Answers by tab id, as they come in. */
  answers: ReadonlySignal<ReadonlyMap<string, TabAnswer>>;
  /** Planned rows still belonging to the original tab/document, retired once changed. */
  current: ReadonlySignal<ReadonlySet<string>>;
  /** Check again at a press, before the browser follows a row. */
  canGo(id: string): boolean;
  /** Observe retiring visits while the dialog is open, even before a search word is entered. */
  observe(): void;
  /** Start reading; the second call does nothing. */
  start(): void;
  /** Stop asking and forget every page's text. */
  stop(): void;
}

function pageAt(id: string): PageAt {
  const page = pages.peek()[id];
  if (page?.failed) return "none";
  const holder = ownerOf(owners.peek(), id, Date.now());
  if (page?.elsewhere || (holder && holder !== viewInstance())) return "elsewhere";
  if (page?.wvId) return returnsEvalValues(engineInfoOfTab(id)) ? "here" : "mute";
  // The web preview draws pages in frames. Only a page of its own site can be read; the others answer that they cannot.
  return mode.peek() === "iframe" ? "here" : "none";
}

function scopeKey(): string {
  const { account, org, workspace, project } = mini.context ?? {};
  return JSON.stringify([account, org, workspace, project]);
}

/** Same visit, including a same-address reload or replacement native page. Title-only rows cannot turn into page reads. */
function visit(tab: Tab | undefined, read: boolean): string | null {
  if (!tab || !maySearch(tab) || tab.snoozedUntil || (read && tab.sleeping)) return null;
  const info = pages.peek()[tab.id], at = pageAt(tab.id);
  if (read && (at !== "here" || info?.loading)) return null;
  return JSON.stringify([tab.url, tab.openedAt, tab.profile, !!tab.sleeping, at, mode.peek(), info?.wvId, info?.loadStart,
    info?.loadCompletion, info?.loading, iframeSrc.peek()[tab.id], read ? undefined : tab.title, read ? undefined : tab.name]);
}

async function readTab(id: string): Promise<TabAnswer> {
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
  const scope = scopeKey(), opening = findTabs.peek();
  const readIds = new Set(plan.read.map((t) => t.id));
  const visits = new Map([...plan.read, ...plan.asleep].map((t) => [t.id, visit(t, readIds.has(t.id))]));
  const current = signal<ReadonlySet<string>>(new Set(visits.keys()));
  let started = false, stopped = false, offEffect: (() => void) | undefined, offContext: (() => void) | undefined;
  function retire(ids: readonly string[]) {
    if (!ids.length) return;
    const keep = new Set(current.peek()), values = new Map(answers.peek());
    for (const id of ids) {
      keep.delete(id);
      if (readIds.has(id)) values.set(id, "none");
    }
    batch(() => { current.value = keep; answers.value = values; });
  }
  const still = (id: string, tab: Tab | undefined): boolean => {
    if (stopped || !current.peek().has(id) || scope !== scopeKey()) return false;
    const from = visits.get(id);
    return !!from && visit(tab, readIds.has(id)) === from;
  };
  function canGo(id: string): boolean {
    if (still(id, tabs.peek().tabs.find((t) => t.id === id))) return true;
    if (!stopped && current.peek().has(id)) retire([id]);
    return false;
  }
  const stop = () => {
    if (stopped) return;
    stopped = true;
    offEffect?.(); offContext?.();
    batch(() => { current.value = new Set(); answers.value = new Map(); });
  };
  const observe = () => {
    if (stopped || offEffect) return;
    offContext = mini.on("context", () => {
      if (scope === scopeKey()) return;
      stop();
      if (opening && findTabs.peek() === opening) findTabs.value = null;
    });
    // Once a planned visit changes, it does not become eligible again in this search.
    offEffect = effect(() => {
      void tabs.value; void pages.value; void owners.value; void mode.value; void iframeSrc.value;
      untracked(() => {
        const list = new Map(tabs.peek().tabs.map((t) => [t.id, t]));
        retire([...current.peek()].filter((id) => !still(id, list.get(id))));
      });
    });
  };
  const start = () => {
    if (started || stopped) return;
    started = true;
    observe();
    // The tab in front answers first, then the ones used last.
    const front = tabs.peek().activeId;
    const queue = [...plan.read].sort((a, b) => Number(b.id === front) - Number(a.id === front) || b.lastActive - a.lastActive);
    const next = async (): Promise<void> => {
      for (let t = queue.shift(); t && !stopped; t = queue.shift()) {
        if (!canGo(t.id)) continue;
        const answer = await readTab(t.id);
        if (canGo(t.id)) answers.value = new Map(answers.peek()).set(t.id, answer);
      }
    };
    for (let i = 0; i < READS_AT_ONCE; i++) void next();
  };
  return { plan, answers, current, canGo, observe, start, stop };
}
