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

export function dismissPeek(expectedId?: string) {
  const tab = activeTab.peek();
  if (!tab?.peek || (expectedId !== undefined && tab.id !== expectedId)) return;
  hidePageNow(tab.id);
  return dispatch(...closeActions(tab, tab.parentId ?? undefined));
}

const canSplitFrom = (source: Tab | undefined, held: Owners) =>
  !!source && !source.snoozedUntil && canPlace(held, source.id, viewInstance(), Date.now());

export async function keepPeek(tab: Tab, split: boolean) {
  const current = activeTab.peek();
  if (!current?.peek || current.id !== tab.id || current.url !== tab.url) return;
  const landing = split ? tabs.peek().tabs.find(t => t.id === current.parentId) : undefined;
  if (split && (!canSplitFrom(landing, owners.peek()) || current.parentId !== tab.parentId)) return;
  // Promotion records the preview visit; a navigation after it has its own History path.
  const { account, org, workspace, project } = mini.context ?? {};
  const sameScope = () => {
    const scope = mini.context;
    return scope?.account === account && scope?.org === org && scope?.workspace === workspace && scope?.project === project;
  };
  const originalPage = pages.peek()[current.id];
  let sameVisit = true;
  const observePage = effect(() => {
    const row = tabs.value.tabs.find(t => t.id === current.id);
    const page = pages.value[current.id];
    if (!row || row.url !== current.url || row.profile !== current.profile || !!row.private !== !!current.private ||
        !!row.agent !== !!current.agent ||
        (originalPage?.wvId !== undefined && page?.wvId !== originalPage.wvId) ||
        (originalPage?.loadStart !== undefined && page?.loadStart !== originalPage.loadStart) ||
        (originalPage && !originalPage.loading && page?.loadCompletion !== originalPage.loadCompletion)) sameVisit = false;
  });
  const observeScope = mini.on?.("context", () => { if (!sameScope()) sameVisit = false; });
  try {
    await dispatch({ type: "update", id: tab.id, patch: { peek: undefined } },
      { type: "activate", id: landing ? landing.id : tab.id, now: Date.now() });
  } finally { observeScope?.(); observePage(); }
  const latest = tabs.peek();
  const kept = latest.tabs.find(t => t.id === tab.id);
  if (!kept) return;
  if (!kept.peek && sameVisit && sameScope()) noteVisit(kept, kept.url, kept.title);
  if (!landing || kept.peek || !sameScope()) return;
  // Keeping the tab succeeded, but a changed visit (even at the same address) must not move panes.
  if (!sameVisit || latest.activeId !== landing.id || kept.url !== tab.url ||
      !canSplitFrom(latest.tabs.find(t => t.id === landing.id), owners.peek())) {
    quietToast("Preview kept as a tab. It wasn’t opened in a split pane.");
    return;
  }
  await splitTab(kept.id);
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
  return <section class="br-peek-bar" aria-label="Link preview">
    <IconButton icon="x" label="Close preview (Esc)" onClick={() => void dismissPeek(tab.id)} />
    <strong>Peek</strong>
    <span class="br-peek-host" dir="ltr">{hostOf(tab.url)}</span>
    <IconButton icon="split" label="Open preview in split pane" disabled={!canSplitFrom(parent, owners.value)} onClick={() => keep(true)} />
    <Button size="sm" icon="plus" onClick={() => keep(false)}>Keep tab</Button>
  </section>;
}
