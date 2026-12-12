// Sheet, the frame of the Matte pack (ui/mock/matte/*): a 60px strip of keys down the left on a dark or pale desk, and one
// rounded sheet of paper laid over it. The sheet is the page; a floating bar of keys and one well (the hosted address, or the
// focused view's title) rides its bottom edge and can be dragged to the top. The strip's list of tabs, chats or files lies under
// the sheet: pinning it, or resting a mouse on the strip, slides the sheet 268px aside to show it.
// Styles: sheet.css, all under :root[data-frame="sheet"]. Pure parts: ./pull.ts (the pull-aside), ./dock.ts (the bar's dock).
//
// Everything it presses is an action the default chrome already offers (../actions.tsx), everything it reads is a shared model
// (../model.ts); the lit squircle is ../indicator.ts. The sheet (.mt-sheet) is drawn here, behind the stage, because the bar
// floats over its bottom and app pages cannot pad themselves; the stage (.main) is fitted inside it by sheet.css.
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { signal } from "@preact/signals";
import { AppIcon, Icon, formatShortcut } from "@mini/kit";
import { api } from "../../../api/client";
import { categoryIcon } from "../../../state/launcher";
import { findItem } from "../../../state/layout";
import { keyOf, type SbEntry } from "../../../state/sidebarModel";
import { focused, focusView, itemTitle, layout } from "../../../state/store";
import { hostedBands, wireToolbar } from "../../../state/toolbar";
import { UpdateButton } from "../../UpdateButton";
import { WindowCaption } from "../../WindowCaption";
import { AccountMenuButton, attention, closeEntry, MoreActionsButton, openPalette, trafficProps, useAppButton, useNewActionOf, useSplit } from "../actions";
import { FrameMenuButton } from "../FrameMenu";
import { FrameField } from "../FrameField";
import { useIndicator } from "../indicator";
import { focusedRows, frameApps, frameLists, frameUserName, rowState, viewTitle, type ChromeApp, type ChromeList } from "../model";
import type { FrameDef, PaneHeadProps } from "../registry";
import { useOptimisticCurrent } from "../useCurrent";
import { reduceMotion } from "../../../state/glassBridge";
import { DOCK_SLOP, dockAfterDrag, dockOption, otherDock, type Dock } from "./dock";
import { canPin, NARROW_MAX, PEEK_DELAY, pinTitle, sheetPull, UNPEEK_DELAY } from "./pull";

const AGENT = "dev.mini.agent";
const BROWSER = "dev.mini.browser";
/** The lists shown from every app (Tabs, Chats); they come before the focused app's own lists, as the mock orders them. */
const GLOBAL_KINDS = new Set<SbEntry["kind"]>(["tab", "chat"]);
/** A kit menu, list or dialog layered over the page (found by role: they render through the kit's portal). One opened from the
 *  list takes Escape and focus before the list does. */
const LAYERS = ["menu", "listbox", "dialog"].map((r) => `[role="${r}"]`).join(", ");
const layerOpen = (): boolean => document.querySelector(LAYERS) !== null;
/** Only a mouse opens the list by resting; never touch or a pen. */
const RESTING = "(hover: hover) and (pointer: fine)";
const NARROW = `(max-width: ${NARROW_MAX}px)`;
/** How long the bar glides into its new dock, ms (the mock's .55s spring, and the time its transition style is left on). */
const GLIDE_MS = 600;
/** Motion set to reduced, or left to the OS and the OS reduces it (as sheet.css reads it): the bar moves without a glide. Its glide is
 * an inline transition, which the stylesheet's `transition: none` can't override. */
const stillMotion = (): boolean => {
  const m = document.documentElement.dataset.motion;
  return m === "reduced" || (m !== "full" && reduceMotion.value);
};

// ───────────── the bar's dock: a drag of the tray, never written back to the pack ─────────────

/** The dock a person dragged the bar to, and the pack and option it was dragged under: a different pack or option value (the key)
 *  drops it, so the option applies again. A module signal; the pack file is never written (packs stay data-only). */
const dragged = signal<{ key: string; dock: Dock } | null>(null);

const optionKey = (): string => {
  const root = document.documentElement;
  return `${root.getAttribute("data-theme-pack") ?? ""}:${root.getAttribute("data-fo-dock") ?? ""}`;
};

/** The dock now: the dragged one while the pack and option are the ones it was dragged under, else the option's. */
function useDock(): [Dock, (d: Dock) => void] {
  const [key, setKey] = useState(optionKey);
  useEffect(() => {
    const root = document.documentElement;
    const watch = new MutationObserver(() => setKey(optionKey()));
    watch.observe(root, { attributes: true, attributeFilter: ["data-theme-pack", "data-fo-dock"] });
    setKey(optionKey());
    return () => watch.disconnect();
  }, []);
  const d = dragged.value;
  const dock = d && d.key === key ? d.dock : dockOption(document.documentElement.getAttribute("data-fo-dock"));
  return [dock, (next) => { dragged.value = { key, dock: next }; }];
}

/** Whether the window is at the sheet's narrow width (760px), following it as it changes. */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia?.(NARROW).matches ?? false);
  useEffect(() => {
    const mq = window.matchMedia?.(NARROW);
    if (!mq) return;
    const change = () => setNarrow(mq.matches);
    change();
    mq.addEventListener("change", change);
    return () => mq.removeEventListener("change", change);
  }, []);
  return narrow;
}

// ───────────── the strip's keys ─────────────

/** An app's key: press, drag, context menu and attention as in the sidebar; open elsewhere, working and new marks. */
function AppKey({ entry }: { entry: ChromeApp }) {
  const { app, open, current, working } = entry;
  const { props, menu } = useAppButton(app);
  const needs = attention(app.id);
  const label = `${app.manifest.name}${open && !current ? ", open" : ""}${working ? ", working" : needs ? ", needs attention" : ""}`;
  return (
    <span class="mt-aw">
      <button type="button" class="mt-key mt-app" aria-label={label} title={label} aria-current={current ? "true" : undefined}
        data-open={open && !current ? "" : undefined} {...props}>
        <AppIcon src={api.iconUrl(app.id)} size={22} fallback={categoryIcon(app)} />
        {working ? <i class="mt-bz" aria-hidden="true" /> : needs && <i class="mt-at" aria-hidden="true" />}
      </button>
      <UpdateButton appId={app.id} class="mt-upd" />
      {menu}
    </span>
  );
}

// ───────────── the list under the sheet ─────────────

/** A row: a tile (or, for a chat, its state), the title over a quiet subtitle, and for a tab a close control. */
function ListItem({ e, current, onPick }: { e: SbEntry; current: boolean; onPick: (e: SbEntry) => void }) {
  const state = rowState(e);
  const hint = e.subtitle ? `${e.title}, ${e.subtitle}` : e.title;
  return (
    <li class="mt-rw">
      <button type="button" class="mt-row" data-pick="" title={hint} aria-current={current ? "true" : undefined} onClick={() => onPick(e)}>
        {e.kind === "chat"
          ? <span class="mt-st" data-s={state ?? "done"} aria-hidden="true"><i /></span>
          : <i class="mt-tile" aria-hidden="true">{e.title.trim().slice(0, 2).toUpperCase()}</i>}
        <span class="mt-tx"><b>{e.title}</b>{e.subtitle && <small>{e.subtitle}</small>}</span>
      </button>
      {e.kind === "tab" && (
        <button type="button" class="frame-hit mt-x" aria-label={`Close ${e.title}`} title="Close tab" onClick={() => void closeEntry(e)}>
          <Icon name="x" size={15} stroke={2} />
        </button>
      )}
    </li>
  );
}

/** One list: its heading, an owning app's "new" action at the end of it, and the rows. */
function Group({ title, kind, add, children }: { title: string; kind: string; add: { label: string; press: () => void } | null; children: ComponentChildren }) {
  return (
    <section class="mt-grp" data-kind={kind}>
      <h2><span>{title}</span>
        {add && (
          <button type="button" class="frame-hit mt-add" data-pick="" aria-label={add.label} title={add.label} onClick={add.press}>
            <Icon name="plus" size={19} />
          </button>
        )}
      </h2>
      <ul aria-label={title}>{children}</ul>
    </section>
  );
}

// ───────────── the sheet ─────────────

function Sheet() {
  const [pinned, setPinned] = useState(false);
  const [peek, setPeek] = useState(false);
  const narrow = useNarrow();
  const { pull, listShown, overlay } = sheetPull({ pinned, peek, narrow });
  const [dock, setDock] = useDock();

  const listId = useId();
  const under = useRef<HTMLElement>(null);
  const listEl = useRef<HTMLDivElement>(null);
  const pinKey = useRef<HTMLButtonElement>(null);
  const appsBox = useRef<HTMLDivElement>(null);
  const lit = useRef<HTMLElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const peekTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const drag = useRef<{ id: number; y: number; moved: boolean } | null>(null);
  const flip = useRef<number | null>(null);

  const apps = frameApps.value.filter((a) => a.app.enabled);
  const f = focused.value;
  const appId = f?.appId ?? null;
  const lists = frameLists.value;
  const rows = focusedRows(lists, appId);
  const { currentKey, activate } = useOptimisticCurrent(rows, appId);
  const sharedLists = lists.filter((l) => GLOBAL_KINDS.has(l.kind));
  const appLists = lists.filter((l) => !GLOBAL_KINDS.has(l.kind));
  // The "+" ends the first list holding an app's rows (its tabs or its chats), the list that app's "new" action adds to.
  const newOf = useNewActionOf();
  const adds = new Map<ChromeList["kind"], { label: string; press: () => void }>();
  const claimed = new Set<string>();
  for (const l of [...sharedLists, ...appLists]) {
    const owner = l.entries[0]?.appId;
    if (owner === undefined || claimed.has(owner)) continue;
    claimed.add(owner);
    const a = newOf(owner);
    if (a) adds.set(l.kind, a);
  }
  // The bar draws the field only once a view is hosted, and views are hosted only once the toolbar's messages are wired
  // (Classic's TopBand or a FrameField does it): a window that starts in Matte must wire them here or the Browser keeps its own
  // address bar and tab row under the bar's.
  useLayoutEffect(() => { wireToolbar(); }, []);
  // The bar hosts the pane whose field is hosted (the Browser), focused or not; with none hosted it names the focused view.
  const [band] = hostedBands.value.values();
  const hosted = band ? findItem(layout.value, band.itemId) ?? null : null;
  const loading = !!band?.state.loading;
  const kind = appId === BROWSER ? "browser" : appId === AGENT ? "agent" : "app";
  const name = frameUserName.value;
  const palette = formatShortcut("Mod+K");
  const split = useSplit();
  const title = f ? viewTitle(f) || itemTitle(f).app : "";

  const stopPeekTimer = () => {
    if (peekTimer.current !== null) clearTimeout(peekTimer.current);
    peekTimer.current = null;
  };
  useEffect(() => () => {
    stopPeekTimer();
    if (flipTimer.current !== null) clearTimeout(flipTimer.current);
  }, []);

  // A mouse resting on the strip peeks the list after the mock's delay; leaving the under-layer closes it after its own, and
  // coming back cancels that. Touch and pens never peek.
  const rest = (e: PointerEvent) => {
    if (e.pointerType !== "mouse" || !window.matchMedia(RESTING).matches) return;
    stopPeekTimer();
    peekTimer.current = setTimeout(() => { peekTimer.current = null; setPeek(true); }, PEEK_DELAY);
  };
  const enterUnder = () => stopPeekTimer();
  const leaveUnder = () => {
    stopPeekTimer();
    if (!peek) return;
    peekTimer.current = setTimeout(() => {
      peekTimer.current = null;
      // Focus inside the list or an open menu from it keeps it open, as a pointer that merely wandered off would close it.
      if (layerOpen() || (document.activeElement && listEl.current?.contains(document.activeElement))) return;
      setPeek(false);
    }, UNPEEK_DELAY);
  };
  const closePeek = () => { stopPeekTimer(); setPeek(false); };

  // Escape closes a peek or the overlay, unless a menu or dialog opened from the list took the key first.
  useEffect(() => {
    if (!peek) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || layerOpen()) return;
      e.preventDefault();
      closePeek();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [peek]);

  // Focus is never left inside the list when it hides: it returns to the strip key that opens it.
  useLayoutEffect(() => {
    if (listShown) return;
    const el = listEl.current;
    if (el && document.activeElement && el.contains(document.activeElement)) pinKey.current?.focus();
  }, [listShown]);

  // Narrowing disables the pin key; if it held focus, the first app key takes it so focus is not left on the body.
  // Only on the change to narrow: a window that opens narrow has nothing to hand over, and a key focused at rest draws a ring nobody asked for.
  const wasNarrow = useRef(narrow);
  useLayoutEffect(() => {
    const was = wasNarrow.current;
    wasNarrow.current = narrow;
    if (!narrow || was) return;
    const active = document.activeElement;
    if (active === pinKey.current || active === document.body) appsBox.current?.querySelector<HTMLElement>("button")?.focus();
  }, [narrow]);
  useIndicator(appsBox, lit, '.mt-app[aria-current="true"]', `app:${appId ?? ""}`, { axis: "y" });
  // Too many apps for the window's height: they scroll inside the strip, and the cut edge fades so that reads as "more".
  useEffect(() => {
    const box = appsBox.current;
    if (!box) return;
    const fade = () => {
      const more = box.scrollHeight - box.clientHeight > 1;
      const start = more && box.scrollTop > 1, end = more && box.scrollTop + box.clientHeight < box.scrollHeight - 1;
      if (start && end) box.dataset.fade = "both"; else if (end) box.dataset.fade = "end"; else if (start) box.dataset.fade = "start"; else delete box.dataset.fade;
    };
    fade();
    box.addEventListener("scroll", fade, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fade);
    ro?.observe(box);
    for (const k of Array.from(box.children)) ro?.observe(k);
    return () => { box.removeEventListener("scroll", fade); ro?.disconnect(); };
  }, [apps.length]);

  // Choosing a row (or a "+") in an overlay closes it; beside the sheet it stays, as the mock's does.
  // A listener on the element rather than onClick, as the island's shelf does: the list is a container, not a control.
  useEffect(() => {
    const el = listEl.current;
    if (!el) return;
    const picked = (e: MouseEvent) => {
      if (!overlay || !(e.target instanceof Element) || !e.target.closest("[data-pick]")) return;
      pinKey.current?.focus();
      closePeek();
    };
    el.addEventListener("click", picked);
    return () => el.removeEventListener("click", picked);
  });
  const pick = (e: SbEntry) => void activate(e);
  const group = (l: ChromeList) => (
    <Group key={l.kind} title={l.title} kind={l.kind} add={adds.get(l.kind) ?? null}>
      {l.entries.map((e) => <ListItem key={keyOf(e)} e={e} current={keyOf(e) === currentKey} onPick={pick} />)}
    </Group>
  );

  // ── the tray: a drag moves the bar with the pointer and docks it by its middle; Enter or Space toggles the dock.
  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.currentTarget instanceof Element && e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, y: e.clientY, moved: false };
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    const el = bar.current;
    if (!d || d.id !== e.pointerId || !el) return;
    const dy = e.clientY - d.y;
    if (Math.abs(dy) >= DOCK_SLOP) d.moved = true;
    el.style.transition = "none";
    el.style.translate = `0 ${dy}px`;
  };
  const dockTo = (next: Dock, from: number | null) => {
    flip.current = from;
    setDock(next);
  };
  // The bar goes back to its place: a glide, or at once under reduced motion. An earlier glide's timer is dropped first, or it
  // would clear this glide's transition partway through.
  const settleBar = (el: HTMLElement) => {
    if (flipTimer.current !== null) clearTimeout(flipTimer.current);
    flipTimer.current = null;
    if (stillMotion()) { el.style.transition = ""; el.style.translate = ""; return; }
    el.style.transition = `translate ${GLIDE_MS - 50}ms var(--mt-spring)`;
    el.style.translate = "0 0";
    flipTimer.current = setTimeout(() => { el.style.transition = ""; el.style.translate = ""; }, GLIDE_MS);
  };
  const up = (e: PointerEvent) => {
    const d = drag.current;
    const el = bar.current;
    const sh = sheet.current;
    drag.current = null;
    if (!d || d.id !== e.pointerId || !el || !sh) return;
    const dy = e.clientY - d.y;
    const barTop = el.getBoundingClientRect().top;
    const s = sh.getBoundingClientRect();
    const next = dockAfterDrag(dock, dy, barTop, s.top, s.height);
    // A press, or a drag that ended where it began: the bar goes back to its place.
    if (next === dock) settleBar(el);
    else dockTo(next, barTop);
  };
  // A drag the browser or the system cancels (a touch scroll, a gesture, lost capture) never docks: the bar goes back.
  const cancel = (e: PointerEvent) => {
    const d = drag.current;
    const el = bar.current;
    drag.current = null;
    if (d && d.id === e.pointerId && el) settleBar(el);
  };
  // FLIP: after the dock changes, the bar starts where the drag left it and glides to its new place.
  useLayoutEffect(() => {
    const el = bar.current;
    const from = flip.current;
    flip.current = null;
    if (!el || from === null) return;
    if (flipTimer.current !== null) clearTimeout(flipTimer.current);
    flipTimer.current = null;
    if (stillMotion()) { el.style.transition = ""; el.style.translate = ""; return; }
    el.style.transition = "none";
    el.style.translate = "0 0";
    const to = el.getBoundingClientRect().top;
    el.style.translate = `0 ${from - to}px`;
    void el.offsetHeight;
    el.style.transition = `translate ${GLIDE_MS - 50}ms var(--mt-spring)`;
    el.style.translate = "0 0";
    flipTimer.current = setTimeout(() => { el.style.transition = ""; el.style.translate = ""; }, GLIDE_MS);
  }, [dock]);
  const trayClick = (e: MouseEvent) => {
    // A keyboard press arrives as a click with no pointer (detail 0); a mouse press is the drag's business.
    if (e.detail !== 0) return;
    // From where the bar sits now, so a key press glides it to the other edge as a drag does.
    dockTo(otherDock(dock), bar.current?.getBoundingClientRect().top ?? null);
  };

  // Split and more, then the dashed divider before the address, as the mock draws them.
  const tools = (
    <>
      <div class="mt-tools">
        {split && (
          <button type="button" class="mt-key" aria-label={split.label} title={split.label} aria-pressed={split.on} onClick={split.press}>
            <Icon name="split" size={23} />
          </button>
        )}
        <MoreActionsButton class="mt-key">
          <Icon name="more" size={23} />
        </MoreActionsButton>
      </div>
      <i class="mt-dash" aria-hidden="true" />
    </>
  );

  return (
    <>
      <aside ref={under} class="mt-under" aria-label="Controls" data-mini-region="shell.sidebar" data-mini-region-label="Strip"
        data-open={listShown ? "" : undefined} data-overlay={overlay ? "" : undefined} data-working={apps.some((a) => a.working) ? "" : undefined}
        onPointerEnter={enterUnder} onPointerLeave={leaveUnder}>
        <div class="mt-strip" data-window-drag="" {...trafficProps()} onPointerEnter={rest}>
          <button ref={pinKey} type="button" class="mt-key mt-pin" aria-pressed={pinned && !narrow} aria-controls={listId} disabled={!canPin(narrow)}
            aria-label="Keep the list open" title={pinTitle(pinned, narrow)} onClick={() => { stopPeekTimer(); setPinned(!pinned); }}>
            <Icon name="sidebar" size={22} />
          </button>
          <div ref={appsBox} class="mt-apps">
            <i ref={lit} class="mt-lit" aria-hidden="true" />
            {apps.map((a) => <AppKey key={a.app.id} entry={a} />)}
          </div>
          <span class="mt-grow window-drag-space" />
          <FrameMenuButton class="mt-key"><Icon name="layers" size={22} /></FrameMenuButton>
          <button type="button" class="mt-key mt-pal" aria-label="Search everything" title={`Search everything (${palette})`} onClick={openPalette}>
            <Icon name="search" size={22} />
          </button>
          <AccountMenuButton class="mt-me" label={`${name}. Account and organisation`} title={name}>
            <b aria-hidden="true">{name.trim().charAt(0).toUpperCase() || "?"}</b>
          </AccountMenuButton>
        </div>
        <div ref={listEl} id={listId} class="mt-list" inert={!listShown}>
          <nav aria-label="Everything open">
            {sharedLists.map(group)}
            {appLists.map(group)}
          </nav>
        </div>
      </aside>
      {/* The row macOS's window buttons sit in, above the sheet: it drags the window like a title bar (sheet.css .mt-winrow). */}
      <div class="mt-winrow" aria-hidden="true" data-window-drag="" />
      {overlay && <div class="mt-scrim" aria-hidden="true" onClick={() => { pinKey.current?.focus(); closePeek(); }} />}
      <div ref={sheet} class="mt-sheet" data-pull={pull ? "" : undefined} data-dock={dock} data-app={kind}>
        <div ref={bar} class="mt-bar" data-dock={dock} data-busy={loading ? "" : undefined}>
          <button type="button" class="mt-tray" title="Drag to move the bar" aria-label={`Move the bar to the ${dock === "top" ? "bottom" : "top"}`}
            onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onClick={trayClick}>
            <i class="mt-dots" aria-hidden="true" />
          </button>
          <div class="mt-body">
            {/* The mock's order: back, forward, reload, split, more, the dashed divider, the address. With a hosted field the
                frame's tools go between its navigation and its address, so DOM and Tab order follow it. */}
            {!hosted && tools}
            {/* The well is `display: contents` while it hosts the field: a press on the hosted navigation or address (capture, so its own press still follows) focuses the pane they belong to. */}
            <div class="mt-well" data-hosted={hosted ? "" : undefined}
              onPointerDownCapture={hosted && f?.id !== hosted.id ? () => focusView(hosted.id) : undefined}>
              {hosted
                ? <FrameField item={hosted} class="mt-field" variant="bare" nav="mt-nav" between={tools} tabChip={false} keepItems />
                : <span class="mt-ttl" title={title || undefined}>{title}</span>}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

export function SheetChrome() {
  return <><Sheet /><WindowCaption /></>;
}

// ───────────── a pane head: only when two views share the sheet ─────────────

export function SheetPaneHead({ item, focusedPane, multi, onPointerDown }: PaneHeadProps) {
  // The bar names the view; with one pane there is nothing to tell apart.
  if (!multi) return null;
  const app = itemTitle(item).app;
  const title = viewTitle(item);
  return (
    <div class="mt-head" data-mini-region="shell.pane-header" data-mini-region-label="Pane header">
      <button type="button" class="mt-tag" aria-current={focusedPane ? "true" : undefined} aria-label={title && title !== app ? `${app}, ${title}` : app}
        title="Drag to move this view" onPointerDown={onPointerDown} onClick={() => focusView(item.id)}>
        <i class="mt-dot" aria-hidden="true" />
        <span class="mt-an">{app}</span>
        {title && title !== app && <span class="mt-tt">{title}</span>}
      </button>
    </div>
  );
}

export const sheet: FrameDef = { id: "sheet", Chrome: SheetChrome, PaneHead: SheetPaneHead, field: "focused" };
