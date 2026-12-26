// Shared hooks, selectors, dismiss logic, and small chrome controls used across the 9 theme frames.
import * as MINI from "@mini/types/appIds";
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useLayoutEffect } from "preact/hooks";
import { Icon, formatShortcut } from "@mini/kit";
import { findItem } from "../../state/layout";
import { openApp } from "../../state/launcher";
import { rowSubtitle } from "../../state/rowTime";
import { now } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { focused, layout } from "../../state/store";
import { hostedBands, wireToolbar } from "../../state/toolbar";
import { asks } from "../sidebar/appButton";
import { PHASE_WORDS, RunMark } from "../sidebar/RunMark";
import { closeEntry, useNewActionOf } from "./actions";
import { focusedRows, frameApps, frameContextName, frameLists, frameUserName, rowRun, type ChromeApp, type ChromeList } from "./model";
import type { PaneHeadProps } from "./registry";
import { useOptimisticCurrent } from "./useCurrent";

export const AGENT_APP = MINI.agent;
export const BROWSER_APP = MINI.browser;
/** The lists shown from every app (Tabs, Chats); they come before the focused app's own lists. */
export const GLOBAL_KINDS = new Set<SbEntry["kind"]>(["tab", "chat"]);
/** The current row keeps this much room above and below it when the lists scroll to show it. */
export const SCROLL_MARGIN = 28;
/** A kit menu, list or dialog layered over the page (rendered via portal, found by role). */
export const LAYERS = '[role="menu"], [role="listbox"], [role="dialog"]';
const LIVE_LAYERS = '[role="menu"]:not([inert]), [role="listbox"]:not([inert]), [role="dialog"]:not([inert])';

export const layerOpen = (ignoreInert = false): boolean =>
  document.querySelector(ignoreInert ? LIVE_LAYERS : LAYERS) !== null;

export const paneKind = (appId: string | null | undefined): "browser" | "agent" | "app" =>
  appId === BROWSER_APP ? "browser" : appId === AGENT_APP ? "agent" : "app";

/** A row's second line, with when it takes place kept true by the sidebar's clock (state/rowTime.ts). */
export const entrySub = (e: SbEntry): string => rowSubtitle(e, now);
export const entryHint = (e: SbEntry): string => { const run = rowRun(e); return [e.title, entrySub(e), run && PHASE_WORDS[run]].filter(Boolean).join(", "); };

/** A row's run in every frame: the raised hand or the warning sign of the sidebar's rows, in the row's own ink. The frame's own mark says that one is going. */
export function RowRun({ e }: { e: SbEntry }) {
  const run = rowRun(e);
  if (!run) return null;
  return <span class="frame-run">{run !== "working" && <RunMark phase={run} />}<span class="sr-only">, {PHASE_WORDS[run]}</span></span>;
}

export function appStatusLabel(entry: ChromeApp, needs: boolean, openMode: "all" | "other" | "none" = "all"): string {
  const { app, open, current, working } = entry;
  const openText = openMode === "all" ? open : openMode === "other" ? open && !current : false;
  return `${app.manifest.name}${openText ? ", open" : ""}${working ? ", working" : needs ? (asks(app.id) ? ", needs you" : ", needs attention") : ""}`;
}

/** Shared sidebar lists, optimistic current selection, per-app "+" map, enabled apps, and user/context labels. */
export function useFrameLists(opts: { ownOnlyFocused?: boolean } = {}) {
  const f = focused.value;
  const appId = f?.appId ?? null;
  const lists = frameLists.value;
  const rows = focusedRows(lists, appId);
  const { currentKey, activate } = useOptimisticCurrent(rows, appId);
  const globalLists = lists.filter((l) => GLOBAL_KINDS.has(l.kind));
  const ownLists = lists.filter(
    (l) => !GLOBAL_KINDS.has(l.kind) && (!opts.ownOnlyFocused || l.entries.some((e) => e.appId === appId)),
  );
  // The "+" sits on the first list holding an app's rows (its tabs or its chats), the list that app's "new" action adds to.
  const newOf = useNewActionOf();
  const adds = new Map<ChromeList["kind"], { label: string; press: () => void }>();
  const claimed = new Set<string>();
  for (const l of [...globalLists, ...ownLists]) {
    const owner = l.entries[0]?.appId;
    if (owner === undefined || claimed.has(owner)) continue;
    claimed.add(owner);
    const a = newOf(owner);
    if (a) adds.set(l.kind, a);
  }
  const apps = frameApps.value.filter((a) => a.app.enabled);
  const name = frameUserName.value;
  const context = frameContextName.value;
  const palette = formatShortcut("Mod+K");
  return { f, appId, lists, rows, currentKey, activate, globalLists, ownLists, adds, apps, name, context, palette, newOf };
}

/** Wires hosted toolbar messages and returns the single hosted band/item/loading state (used by Sheet and Island). */
export function useHostedBand() {
  useLayoutEffect(() => {
    wireToolbar();
  }, []);
  const [band] = hostedBands.value.values();
  const hosted = band ? (findItem(layout.value, band.itemId) ?? null) : null;
  const loading = !!band?.state.loading;
  return { band, hosted, loading };
}

/** Sets `data-fade` ("both" | "start" | "end") on a scrollable container as its scroll/size/children change. */
export function useScrollFade(
  ref: RefObject<HTMLElement>,
  deps: readonly unknown[],
  opts: { observeChildren?: boolean; observeMutations?: boolean } = {},
) {
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const fade = () => {
      const more = box.scrollHeight - box.clientHeight > 1;
      const start = more && box.scrollTop > 1;
      const end = more && box.scrollTop + box.clientHeight < box.scrollHeight - 1;
      if (start && end) box.dataset.fade = "both";
      else if (end) box.dataset.fade = "end";
      else if (start) box.dataset.fade = "start";
      else delete box.dataset.fade;
    };
    fade();
    box.addEventListener("scroll", fade, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fade);
    ro?.observe(box);
    if (opts.observeChildren) for (const k of Array.from(box.children)) ro?.observe(k);
    const mo = opts.observeMutations ? new MutationObserver(fade) : null;
    mo?.observe(box, { childList: true, subtree: true });
    return () => {
      box.removeEventListener("scroll", fade);
      ro?.disconnect();
      mo?.disconnect();
    };
  }, deps);
}

/** Marks a scrollable container with `data-more` while rows remain below the visible fold. */
export function useScrollMore(
  ref: RefObject<HTMLElement>,
  deps: readonly unknown[],
  mode: "attr" | "string",
  observeChildren = true,
) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const sync = () => {
      const hasMore = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
      if (mode === "attr") el.toggleAttribute("data-more", hasMore);
      else el.dataset.more = String(hasMore);
    };
    sync();
    el.addEventListener("scroll", sync, { passive: true });
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    if (observeChildren) for (const c of el.children) ro.observe(c);
    return () => {
      el.removeEventListener("scroll", sync);
      ro.disconnect();
    };
  }, deps);
}

export interface DismissLayerOpts {
  container: RefObject<HTMLElement>;
  opener: RefObject<HTMLElement>;
  /** Extra element that counts as inside the open layer (e.g. Leaf's strip toggle button). */
  extraInside?: RefObject<HTMLElement>;
  /** Ignore inert layers when checking Escape (Leaf). */
  ignoreInertLayers?: boolean;
  /** Allow clicks inside portal layers (menus/dialogs) without closing (Dial, Island). */
  allowLayerClicks?: boolean;
  /** Also close on window blur when focus moved into an app iframe (Dial, Island). */
  closeOnIframeBlur?: boolean;
  onStage: () => void;
  onEscape: (handled: boolean) => void;
  onFocusOut: (inside: boolean) => void;
}

/** Shared pointer-outside, Escape, optional iframe-blur, and focusout dismiss handlers for frame drawers/popovers. */
export function useDismissLayer(open: boolean, opts: DismissLayerOpts) {
  useLayoutEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (opts.container.current?.contains(t) || opts.extraInside?.current?.contains(t)) return;
      if (opts.allowLayerClicks && e.target instanceof Element && e.target.closest(LAYERS)) return;
      opts.onStage();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const handled = e.defaultPrevented || layerOpen(opts.ignoreInertLayers);
      opts.onEscape(handled);
      if (handled) return;
      e.preventDefault();
      opts.opener.current?.focus();
    };
    let check = 0;
    const blur = () => {
      cancelAnimationFrame(check);
      check = requestAnimationFrame(() => {
        if (document.activeElement instanceof HTMLIFrameElement) opts.onStage();
      });
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key);
    if (opts.closeOnIframeBlur) window.addEventListener("blur", blur);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key);
      if (opts.closeOnIframeBlur) {
        window.removeEventListener("blur", blur);
        cancelAnimationFrame(check);
      }
    };
  }, [open]);

  return (e: FocusEvent) => {
    if (!open) return;
    const to = e.relatedTarget;
    if (!(to instanceof Element)) return;
    const inside =
      !!opts.container.current?.contains(to) || !!opts.extraInside?.current?.contains(to) || !!to.closest(LAYERS);
    opts.onFocusOut(inside);
  };
}

/** Tab close button rendered on `e.kind === "tab"` rows across all frames. */
export function TabCloseButton({
  entry,
  class: cls,
  size,
  stroke = 2,
  onClose,
}: {
  entry: SbEntry;
  class: string;
  size: number;
  stroke?: number;
  onClose?: (e: SbEntry) => void;
}) {
  if (entry.kind !== "tab") return null;
  return (
    <button
      type="button"
      class={`frame-hit ${cls}`}
      aria-label={`Close ${entry.title}`}
      title="Close tab"
      onClick={() => (onClose ? onClose(entry) : void closeEntry(entry))}
    >
      <Icon name="x" size={size} stroke={stroke} />
    </button>
  );
}

/** Pane split toggle button shared across frame toolbars and pane heads. */
export function SplitButton({
  split,
  class: cls,
  size,
  stroke,
}: {
  split: { on: boolean; label: string; press: () => void } | null;
  class: string;
  size: number;
  stroke?: number;
}) {
  if (!split) return null;
  return (
    <button
      type="button"
      class={cls}
      aria-label={split.label}
      title={split.label}
      aria-pressed={split.on}
      onClick={split.press}
    >
      <Icon name="split" size={size} {...(stroke !== undefined ? { stroke } : {})} />
    </button>
  );
}

/** "<App> is working" status button for non-Agent panes whose app has a working island entry. */
export function WorkingStatusPill({
  item,
  class: cls,
  marker,
}: {
  item: PaneHeadProps["item"];
  class: string;
  marker: ComponentChildren;
}) {
  const entry = frameApps.value.find((a) => a.app.id === item.appId);
  if (!entry?.working || item.appId === AGENT_APP) return null;
  const label = `${entry.app.manifest.name} is working`;
  return (
    <button type="button" class={`frame-hit ${cls}`} aria-label={label} title={label} onClick={() => openApp(entry.app)}>
      {marker}
      <span>{label}</span>
    </button>
  );
}
