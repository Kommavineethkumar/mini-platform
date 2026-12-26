// Peek uses the normal page owner and policy checks. Keeping a preview changes its lifetime, not its webview.
import { effect } from "@preact/signals";
import { Button, IconButton } from "@mini/kit";
import { activeTab, dispatch, noteVisit, tabs } from "../state";
import { hidePageNow, owners, pages, visible } from "../pages";
import { closeActions, splitTab } from "../tabActions";
import { peekLink } from "../peekLink";
import { hostOf } from "../core/url";
import { canPlace, type Owners } from "../core/ownership";
import { mini, viewInstance } from "../mini";
import type { Tab } from "../core/types";
import { quietToast } from "../live";
import { wv } from "../webview";
import { PeekCopy } from "./PeekCopy";

export function dismissPeek(expectedId?: string) {
  const tab = activeTab.peek();
  if (!tab?.peek || (expectedId !== undefined && tab.id !== expectedId)) return;
  hidePageNow(tab.id);
  return dispatch(...closeActions(tab, tab.parentId ?? undefined));
}

const canSplitFrom = (source: Tab | undefined, held: Owners) =>
  !!source && !source.snoozedUntil && canPlace(held, source.id, viewInstance(), Date.now());

/** The tab that was actually in front at the Keep press, not a later reuse of its id. */
const sameOpened = (a: Tab | undefined, b: Tab): a is Tab =>
  !!a && a.id === b.id && a.openedAt === b.openedAt && a.url === b.url &&
  a.profile === b.profile && a.private === b.private && a.agent === b.agent;

const contextOfKeep = () => {
  const c = mini.context;
  return JSON.stringify([c?.account, c?.org, c?.workspace, c?.project, viewInstance()]);
};

export async function keepPeek(tab: Tab, split: boolean) {
  const current = activeTab.peek();
  if (!current?.peek || !sameOpened(current, tab)) return;
  const landing = split ? tabs.peek().tabs.find(t => t.id === current.parentId) : undefined;
  if (split && (!canSplitFrom(landing, owners.peek()) || current.parentId !== tab.parentId)) return;
  const context = contextOfKeep();
  let retired = false;
  const off = mini.on("context", () => { if (contextOfKeep() !== context) retired = true; });
  try {
    const saved = await dispatch({ type: "update", id: tab.id, patch: { peek: undefined } },
      { type: "activate", id: landing ? landing.id : tab.id, now: Date.now() });
    if (retired || contextOfKeep() !== context) return;
    const returned = saved.tabs.find(t => t.id === current.id);
    const latest = tabs.peek();
    const kept = latest.tabs.find(t => t.id === current.id);
    // The returned snapshot and current tab must both still identify this promotion.
    // dispatch can fall back to an optimistic snapshot after a save failure; this is not a disk receipt.
    if (!sameOpened(returned, current) || returned.peek || !sameOpened(kept, current) || kept.peek) return;
    noteVisit(kept, kept.url, kept.title);
    if (!landing) return;
    // The preview is kept, but saving it may have waited while the person moved elsewhere.
    const parent = latest.tabs.find(t => t.id === landing.id);
    if (!visible.peek() || latest.activeId !== landing.id || !sameOpened(parent, landing) ||
        !canSplitFrom(parent, owners.peek()) || !canPlace(owners.peek(), kept.id, viewInstance(), Date.now())) {
      quietToast("Preview kept as a tab. It wasn’t opened in a split pane.");
      return;
    }
    await splitTab(kept.id);
  } finally { off(); }
}

export function startPeek() {
  const off = wv.onEvent(e => {
    if (e.event !== "peekLink" && e.event !== "peekDismiss") return;
    const source = activeTab.peek();
    if (!visible.peek() || !source || !e.id || pages.peek()[source.id]?.wvId !== e.id) return;
    if (e.event === "peekDismiss") void dismissPeek();
    else if (e.url) void peekLink(source.id, e.url);
  });
  // Selecting a different tab dismisses a preview, without stealing the newly selected tab's focus.
  const stop = effect(() => {
    const active = activeTab.value;
    if (!active?.peek) return;
    const id = active.id;
    return () => {
      if (tabs.peek().activeId !== id && tabs.peek().tabs.some(t => t.id === id && t.peek)) {
        void dispatch({ type: "close", id });
      }
    };
  });
  return () => { off(); stop(); };
}

export function PeekBar({ tab }: { tab: Tab }) {
  const parent = tabs.value.tabs.find(t => t.id === tab.parentId);
  const keep = (split: boolean) => void keepPeek(tab, split).catch(e => quietToast(String(e)));
  return <section class="br-peek-bar" aria-label="Temporary link tab">
    <IconButton icon="x" label="Close preview (Esc)" onClick={() => void dismissPeek(tab.id)} />
    <div class="br-peek-label">
      <strong>Temporary tab</strong>
      <span class="br-peek-host" dir="ltr">{hostOf(tab.url)}</span>
    </div>
    <PeekCopy url={tab.url} tabId={tab.id} isCurrent={() => {
      const now = activeTab.peek();
      return !!now?.peek && now.id === tab.id && now.url === tab.url;
    }} />
    <IconButton icon="beside" label="Open preview in split pane" disabled={!canSplitFrom(parent, owners.value)} onClick={() => keep(true)} />
    <Button size="sm" icon="plus" onClick={() => keep(false)}>Keep tab</Button>
  </section>;
}
