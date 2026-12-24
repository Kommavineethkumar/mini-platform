// The runtime switcher (docs/design/magnetic-layout-and-runtimes.md § 3.5): every window of this Mini, drawn as a
// card with a thumbnail of its panes. Focus a window, attach it here, detach the focused pane, merge everything
// into this window, or open the Layout & Runtime Lab. Up/Down moves between rows, Enter focuses, A attaches,
// Escape closes. Mounted by `Frame` and `RuntimeWindow`; opened with `openRuntimeSwitcher()`.
import { signal } from "@preact/signals";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Dot, AppIcon, Button, Dialog, Icon } from "@mini/kit";
import { api } from "../api/client";
import { CORE } from "../state/layout";
import { pageIcon, pageTitle } from "../state/pages";
import { showMainWindow } from "../state/popWindows";
import { closeMainWindow } from "./closeMain";
import { runtimeBus, type PeerView, type RuntimePeer } from "../state/runtimeBus";
import { appById, attachHere, closeRuntimeWindow, focused, isRuntimeWindow, itemTitle, layout, openCore, peerWindows, tearOff } from "../state/store";
import "./magnet.css";

export const runtimeSwitcherOpen = signal(false);
let returnTo: HTMLElement | null = null;
const onDesktop = () => typeof window !== "undefined" && !!(window as unknown as { __MINI__?: { desktop?: boolean } }).__MINI__?.desktop;
export function openRuntimeSwitcher(from?: HTMLElement | null) { returnTo = from ?? (document.activeElement as HTMLElement | null); runtimeSwitcherOpen.value = true; }
export function closeRuntimeSwitcher(restore = true) {
  if (!runtimeSwitcherOpen.peek()) return;
  runtimeSwitcherOpen.value = false;
  const el = returnTo; returnTo = null;
  if (!restore || (typeof document !== "undefined" && document.hasFocus && !document.hasFocus())) return;
  try { el?.focus(); } catch { /* it is gone */ }
}
export function toggleRuntimeSwitcher() { if (runtimeSwitcherOpen.peek()) closeRuntimeSwitcher(); else openRuntimeSwitcher(); }

const panes = (n: number) => (n === 1 ? "1 pane" : `${n} panes`);
/** What is open in a window, by name: "2 panes · Notes, Terminal". A window is told by what it holds, never by its id; a name the row already leads with is not said twice. */
function holds(views: readonly PeerView[], title: string): string {
  const names = views.map((v) => (v.appId === CORE ? pageTitle(v.viewId) : appById.value.get(v.appId)?.manifest.name ?? "")).filter((n) => n && n !== title);
  return [panes(views.length), [...new Set(names)].join(", ")].filter(Boolean).join(" · ");
}

/** A window's panes as column blocks with app icons (no screenshots). */
export function Thumb({ views }: { views: readonly PeerView[] }) {
  const shown = views.slice(0, 4);
  return (
    <span class={`rsw-thumb${shown.length ? "" : " empty"}`} aria-hidden="true">
      {shown.length ? shown.map((v, i) => (
        <span key={i} data-app={v.appId}>
          {v.appId === CORE ? <Icon name={pageIcon(v.viewId)} size={13} /> : <AppIcon src={api.iconUrl(v.appId)} size={13} fallback="box" />}
        </span>
      )) : <span />}
    </span>
  );
}

export function RuntimeSwitcher() {
  const open = runtimeSwitcherOpen.value;
  const peers = peerWindows.value;
  const [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const row = selected === null ? 0 : peers.findIndex((p) => p.windowId === selected) + 1;
  useEffect(() => { if (open) { setSelected(null); setNote(""); queueMicrotask(() => list.current?.focus()); } }, [open]);
  // A peer update can move a row. Losing the selected window returns to this window, not the row that took its place.
  useLayoutEffect(() => { if (open && selected !== null && row === 0) setSelected(null); }, [open, selected, row]);
  if (!open) return null;

  const mine = layout.value.items.filter((i) => i.slot !== "sidebar-panel");
  const f = focused.value;
  const selfTitle = isRuntimeWindow ? (f ? itemTitle(f).app : "Window") : "Main";
  const peerAt = (i: number): RuntimePeer | undefined => peers[i - 1];

  const focus = (p: RuntimePeer) => {
    const desktop = onDesktop();
    if (desktop) closeRuntimeSwitcher(false);
    if (p.main && p.hidden) showMainWindow(); else runtimeBus().focus(p.windowId);
    if (!desktop) setNote(`If ${p.title} did not come forward, switch to it from your window list.`);
  };
  const attach = (p: RuntimePeer) => { attachHere(p.windowId); closeRuntimeSwitcher(); };
  const detach = () => { if (f && tearOff([f.id])) closeRuntimeSwitcher(); };
  const mergeAll = () => { for (const p of peers) if (p.views.length) attachHere(p.windowId); closeRuntimeSwitcher(); };
  // Closing the main window leaves the detached ones open.
  const closeSelf = () => { closeRuntimeSwitcher(false); if (isRuntimeWindow) closeRuntimeWindow(); else closeMainWindow(); };
  const lab = () => { closeRuntimeSwitcher(); openCore("layout-lab"); };

  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    const target = e.target;
    const action = target instanceof Element ? target.closest("button") : null;
    if (target !== list.current && !action) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      let from = row;
      if (action) {
        if (action.ownerDocument.activeElement !== action) return;
        const id = action.closest<HTMLElement>('[role="option"][data-window]')?.dataset.window;
        if (!id) return;
        if (id === runtimeBus().self) from = 0;
        else {
          const index = peers.findIndex(p => p.windowId === id);
          if (index < 0) return;
          from = index + 1;
        }
      }
      e.preventDefault();
      const next = Math.max(0, Math.min(peers.length, from + (e.key === "ArrowDown" ? 1 : -1)));
      setSelected(peerAt(next)?.windowId ?? null);
      // An arrow from a row's button returns to list navigation, not a hidden button activation on the next Enter.
      if (action) list.current?.focus({ preventScroll: true });
      return;
    }
    if (action) return;
    // Recheck this window by ID, even if a peer left before the list could repaint.
    const p = row === 0 ? undefined : peerWindows.peek().find((peer) => peer.windowId === selected);
    if (e.key === "Enter" && p) { e.preventDefault(); focus(p); }
    else if ((e.key === "a" || e.key === "A") && p && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); if (p.views.length) attach(p); }
  };

  const canDetach = !!f && f.slot !== "sidebar-panel" && (!isRuntimeWindow || mine.length > 1);
  const canMerge = peers.some((p) => p.views.length > 0);
  return (
    <Dialog title="Windows" label="Windows" width={520} onClose={() => closeRuntimeSwitcher()}>
      <div class="rsw">
        <div class="rsw-list" ref={list} role="listbox" tabIndex={0} aria-label="Open windows" aria-activedescendant={`rsw-row-${row}`} onKeyDown={onKey}>
          <div class="rsw-row" id="rsw-row-0" role="option" aria-selected={row === 0} data-window={runtimeBus().self} onClick={() => setSelected(null)}>
            <Thumb views={mine} />
            <span class="who"><b>{selfTitle}</b><small>{holds(mine, selfTitle)}</small></span>
            <span class="here"><Dot size={6} color="currentColor" />here</span>
            <Button size="sm" kind="ghost" icon="x" onClick={closeSelf}>Close window</Button>
          </div>
          {peers.map((p, i) => (
            <div class="rsw-row" key={p.windowId} id={`rsw-row-${i + 1}`} role="option" aria-selected={row === i + 1} data-window={p.windowId} onClick={() => setSelected(p.windowId)}>
              <Thumb views={p.views} />
              <span class="who"><b>{p.title}{p.hidden ? " (hidden)" : ""}</b><small>{holds(p.views, p.title)}</small></span>
              <Button size="sm" onClick={() => focus(p)}>{p.hidden ? "Show" : "Focus"}</Button>
              <Button size="sm" kind="primary" disabled={!p.views.length} onClick={() => attach(p)}>Attach here</Button>
            </div>
          ))}
        </div>
        {!peers.length && <div class="rsw-note">No other windows yet. Detach a pane, or drag a pane header out of the window, to start one.</div>}
        {note && <div class="rsw-note" role="status">{note}</div>}
        <div class="rsw-foot">
          <Button size="sm" icon="popout" disabled={!canDetach} onClick={detach}>Detach focused pane</Button>
          <Button size="sm" icon="window" disabled={!canMerge} onClick={mergeAll}>Merge all into this window</Button>
          <span style={{ flex: 1 }} />
          <Button size="sm" kind="ghost" icon="columns" onClick={lab}>Open Layout &amp; Runtime Lab</Button>
        </div>
      </div>
    </Dialog>
  );
}
