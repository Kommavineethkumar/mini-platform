// Leaf, the frame of the Pencil pack (ui/mock/designs/pencil.*): a notebook page. Everything open is written down the left of a
// red margin line, one plain line each behind a hand-drawn mark (./marks.tsx), and the pencil marks what matters: a wave under the
// current line, a scrawl on a line that is working, a tick in an open app's box. At the narrow width the leaf folds into a 44px strip and opens over the page as a
// drawer. Each pane head is a crumb and a title above the field's ruled line. Styles: leaf.css, all under :root[data-frame="leaf"].
//
// Everything it presses is an action the default chrome already offers (../actions.tsx), and everything it reads is a shared
// selector (../model.ts); the current row scrolls into view through ../indicator.ts and is optimistic through ../useCurrent.ts.
// The drawer's open/close rules are pure (../drawer.ts).
import { useEffect, useId, useLayoutEffect, useReducer, useRef } from "preact/hooks";
import { Icon, formatShortcut, longTip } from "@mini/kit";
import { keyOf, type SbEntry } from "../../../state/sidebarModel";
import { openApp } from "../../../state/launcher";
import { focused, itemTitle, openCore } from "../../../state/store";
import { UpdateButton } from "../../UpdateButton";
import { WindowCaption } from "../../WindowCaption";
import { AccountMenuButton, attention, closeEntry, MoreActionsButton, openPalette, trafficProps, useAppButton, useNewActionOf, useSplit } from "../actions";
import { FrameMenuButton } from "../FrameMenu";
import { FrameField } from "../FrameField";
import { useIndicator } from "../indicator";
import { focusedRows, frameApps, frameContextName, frameLists, frameUserName, rowState, viewTitle, type ChromeApp, type ChromeList } from "../model";
import type { FrameDef, PaneHeadProps } from "../registry";
import { useOptimisticCurrent } from "../useCurrent";
import { reduceDrawer, type DrawerEvent } from "../drawer";
import { useNarrow } from "../narrow";
import { Mark, markOf } from "./marks";

const AGENT = "dev.mini.agent";
const BROWSER = "dev.mini.browser";
/** The lists shown from every app (Tabs, Chats); they come before Apps, the focused app's own lists after. */
const GLOBAL_KINDS = new Set<SbEntry["kind"]>(["tab", "chat"]);
/** The current row keeps this much room above and below it when the lists scroll to show it. */
const SCROLL_MARGIN = 28;
/** A kit menu, list or dialog layered over the page (they render through the kit's portal, so they are found by role, not by
 *  place): one opened from inside the drawer takes Escape and focus before the drawer does. Read-only; nothing here draws one. */
const LAYERS = ["menu", "listbox", "dialog"].map((r) => `[role="${r}"]`).join(", ");
// A menu that has just closed leaves an inert, hidden copy of itself for its exit fade (kit exit.ts); that copy is not a layer, or a
// second Escape right after the menu closed would be taken as the menu's and never reach the drawer.
const layerOpen = (): boolean => document.querySelector(LAYERS.split(", ").map((l) => `${l}:not([inert])`).join(", ")) !== null;

// ───────────── rows ─────────────

/** A list's row: the name, which activates the entry; a tab also has a close button. */
function ListRow({ e, current, onPick }: { e: SbEntry; current: boolean; onPick: (e: SbEntry) => void }) {
  const hint = e.subtitle ? `${e.title}, ${e.subtitle}` : e.title;
  return (
    <li class="leaf-row" data-st={rowState(e)}>
      <button type="button" class="leaf-hit" title={hint} aria-current={current ? "true" : undefined} onClick={() => onPick(e)}>
        <Mark kind={markOf(e.kind)} />
        <span class="leaf-lb">{e.title}</span>
        {e.kind === "chat" && e.subtitle && <em class="leaf-hint">{e.subtitle}</em>}
      </button>
      {e.kind === "tab" && (
        <button type="button" class="frame-hit leaf-x" aria-label={`Close ${e.title}`} title="Close tab" onClick={() => void closeEntry(e)}>
          <Icon name="x" size={11} stroke={2} />
        </button>
      )}
    </li>
  );
}

/** An app row: the sidebar's app button (open, drag to a pane, context menu), ticked while the app is open. */
function AppRow({ entry, onPick }: { entry: ChromeApp; onPick: () => void }) {
  const { app, open, current, working } = entry;
  const { props, menu } = useAppButton(app);
  const needs = attention(app.id);
  const label = `${app.manifest.name}${open ? ", open" : ""}${working ? ", working" : needs ? ", needs attention" : ""}`;
  const click = props.onClick;
  return (
    <li class="leaf-row" data-st={working ? "working" : needs ? "new" : undefined}>
      <button type="button" class="leaf-hit" aria-label={label} title={label} aria-current={current ? "true" : undefined}
        data-open={open ? "" : undefined} {...props}
        onClick={(e) => { click?.(e); onPick(); }}
        onKeyDown={(ev) => {
          // The menu a right click opens, from the keyboard too (the menu key, or Shift+F10), at the row's lower left.
          if (ev.key !== "ContextMenu" && !(ev.shiftKey && ev.key === "F10")) return;
          ev.preventDefault();
          const r = ev.currentTarget.getBoundingClientRect();
          props.onContextMenu({ preventDefault() {}, clientX: r.left, clientY: r.bottom } as unknown as Parameters<typeof props.onContextMenu>[0]);
        }}>
        <Mark kind="app" ticked={open} />
        <span class="leaf-lb">{app.manifest.name}</span>
      </button>
      <UpdateButton appId={app.id} class="leaf-upd" />
      {menu}
    </li>
  );
}

/** Library and Settings, at the foot of the apps with the dot the mock writes anything else with: the default sidebar's footer
 *  buttons, which the mock has no place for. */
function CoreRow({ page, label, onPick }: { page: "library" | "settings"; label: string; onPick: () => void }) {
  return (
    <li class="leaf-row">
      <button type="button" class="leaf-hit" aria-label={label} title={label} onClick={() => { openCore(page); onPick(); }}>
        <Mark kind="mark" />
        <span class="leaf-lb">{label}</span>
      </button>
    </li>
  );
}

/** A list section: its heading, with the owning app's "new" action as "+" on the first list holding that app's rows. */
function ListSection({ list, currentKey, add, onPick }: { list: ChromeList; currentKey: string | null; add: { label: string; press: () => void } | null; onPick: (e: SbEntry) => void }) {
  return (
    <section class="leaf-sec" data-kind={list.kind}>
      <h3 class="leaf-h">
        <span>{list.title}</span>
        {add && (
          <button type="button" class="frame-hit leaf-add" aria-label={add.label} title={add.label} onClick={add.press}>
            <Icon name="plus" size={14} stroke={2} />
          </button>
        )}
      </h3>
      <ul aria-label={list.title}>
        {list.entries.map((e) => <ListRow key={keyOf(e)} e={e} current={keyOf(e) === currentKey} onPick={onPick} />)}
      </ul>
    </section>
  );
}

// ───────────── the leaf ─────────────

function Leaf() {
  const [open, dispatch] = useReducer(reduceDrawer, false);
  const send = (e: DrawerEvent) => dispatch(e);
  const narrow = useNarrow();
  const nav = useRef<HTMLElement>(null);
  const strip = useRef<HTMLButtonElement>(null);
  const run = useRef<HTMLDivElement>(null);
  const noMark = useRef<HTMLElement>(null);
  const leafId = useId();
  const shut = narrow && !open;

  const f = focused.value;
  const appId = f?.appId ?? null;
  const lists = frameLists.value;
  const rows = focusedRows(lists, appId);
  const { currentKey, activate } = useOptimisticCurrent(rows, appId);
  // Tabs and Chats are drawn first, then Apps, then the focused app's own lists, where the mock's Bookmarks stand.
  const globalLists = lists.filter((l) => GLOBAL_KINDS.has(l.kind));
  const ownLists = lists.filter((l) => !GLOBAL_KINDS.has(l.kind));
  // The "+" sits on the first list holding an app's rows (its tabs or its chats), the list that app's "new" action adds to, so
  // Chats has its "+" while a Browser is focused.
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

  useIndicator(run, noMark, '.leaf-hit[aria-current="true"]', currentKey, { axis: "y", scrollMargin: SCROLL_MARGIN });

  // More rows than the leaf is tall: they scroll inside it (no scrollbar, as the mock), and the cut edge fades so that reads as "more".
  useEffect(() => {
    const box = run.current;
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
    const mo = new MutationObserver(fade);
    mo.observe(box, { childList: true, subtree: true });
    return () => { box.removeEventListener("scroll", fade); ro?.disconnect(); mo.disconnect(); };
  }, []);

  // The window widening past the narrow width closes the drawer.
  useEffect(() => { send({ type: "resize", width: window.innerWidth }); }, [narrow]);

  // Narrowing folds the leaf away (inert), which would drop focus held inside it to the page; it goes to the strip button
  // instead. Where focus was is tracked as it moves, since the browser may already have blurred it by the time this runs.
  const focusInLeaf = useRef(false);
  useEffect(() => {
    const track = (e: FocusEvent) => { focusInLeaf.current = !!nav.current?.contains(e.target as Node); };
    document.addEventListener("focusin", track);
    return () => document.removeEventListener("focusin", track);
  }, []);
  useEffect(() => {
    if (!narrow) return;
    const a = document.activeElement;
    const inLeaf = !!a && nav.current?.contains(a);
    if (inLeaf || ((!a || a === document.body) && focusInLeaf.current)) strip.current?.focus();
  }, [narrow]);

  // While open: a press on the stage (anywhere outside the drawer and its button) closes it; so does Escape, which puts focus
  // back on the strip button, unless something nearer took it (a menu or dialog opened from inside the drawer); and so does
  // focus leaving for somewhere that is neither the drawer, its button nor a menu or dialog opened from it.
  // A layout effect, so Escape pressed right after opening already finds its listener (a passive effect waits for a paint).
  useLayoutEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (nav.current?.contains(t) || strip.current?.contains(t)) return;
      send({ type: "stage" });
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const handled = e.defaultPrevented || layerOpen();
      send({ type: "escape", handled });
      if (handled) return;
      e.preventDefault();
      strip.current?.focus();
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  // Bound on the drawer itself (onFocusOut below), so it always listens on the element that is drawn.
  const focusOut = (e: FocusEvent) => {
    if (!open) return;
    const to = e.relatedTarget;
    // Focus going nowhere (the window blurring, a press on blank page) is the stage press's business, not this one's.
    if (!(to instanceof Element)) return;
    const inside = !!nav.current?.contains(to) || !!strip.current?.contains(to) || !!to.closest(LAYERS);
    send({ type: "focusout", inside });
  };

  const pick = (e: SbEntry) => { send({ type: "pick" }); void activate(e); };
  const section = (l: ChromeList) => (
    <ListSection key={l.kind} list={l} currentKey={currentKey} add={adds.get(l.kind) ?? null} onPick={pick} />
  );

  return (
    <>
      <div class="leaf-strip" data-window-drag="" {...trafficProps()}>
        <button ref={strip} type="button" class="frame-hit leaf-ib leaf-cover" aria-expanded={open} aria-controls={leafId}
          aria-label={open ? "Close the list of everything open" : "Open the list of everything open"} onClick={() => send({ type: "toggle" })}>
          <Icon name="grid" size={18} stroke={1.6} />
        </button>
      </div>
      <nav ref={nav} id={leafId} class="leaf" data-window-drag="" {...trafficProps()} aria-label="Apps and lists" data-mini-region="shell.sidebar" data-mini-region-label="Apps"
        data-open={narrow && open ? "" : undefined} inert={shut} onFocusOut={focusOut}>
        <button type="button" class="leaf-key" aria-label="Search everything" title={`Search everything (${palette})`} onClick={openPalette}>
          <Icon name="search" size={18} stroke={1.7} />
          <span>Search everything</span>
          <kbd>{palette}</kbd>
        </button>
        <div ref={run} class="leaf-run">
          {globalLists.map(section)}
          <section class="leaf-sec" data-kind="app">
            <h3 class="leaf-h"><span>Apps</span></h3>
            <ul aria-label="Apps">
              {apps.map((a) => <AppRow key={a.app.id} entry={a} onPick={() => send({ type: "pick" })} />)}
              <CoreRow page="library" label="Library" onPick={() => send({ type: "pick" })} />
              <CoreRow page="settings" label="Settings" onPick={() => send({ type: "pick" })} />
            </ul>
          </section>
          {ownLists.map(section)}
        </div>
        <div class="leaf-foot">
          <AccountMenuButton class="frame-hit leaf-me" label={`${name}${context ? `, ${context}` : ""}. Account and organisation`} title={name}>
            <Icon name="user" size={18} stroke={1.7} />
            <span class="leaf-who">
              <span class="leaf-lb">{name}</span>
              {context && <span class="leaf-ctx">{context}</span>}
            </span>
          </AccountMenuButton>
          <FrameMenuButton class="frame-hit leaf-ib" omit={["library", "settings"]}><Icon name="layers" size={18} stroke={1.6} /></FrameMenuButton>
        </div>
      </nav>
    </>
  );
}

export function LeafChrome() {
  return <><Leaf /><WindowCaption /></>;
}

// ───────────── a pane head: crumb and title, then the field's ruled line ─────────────

/**
 * Shows "Agent is working" as the mock's scrawl while the focused pane's app has a working island entry, for any app (the mock
 * shows it only for the Agent because the Agent is the only app there that publishes one, and in the shell any app can), and
 * never inside the Agent's own pane, which shows its own work.
 */
function WorkingStatus({ item }: { item: PaneHeadProps["item"] }) {
  const entry = frameApps.value.find((a) => a.app.id === item.appId);
  if (!entry?.working || item.appId === AGENT) return null;
  const label = `${entry.app.manifest.name} is working`;
  return (
    <button type="button" class="frame-hit leaf-status" aria-label={label} title={label} onClick={() => openApp(entry.app)}>
      <i class="leaf-scrawl" aria-hidden="true" /><span>{label}</span>
    </button>
  );
}

export function LeafPaneHead({ item, focusedPane, multi, onPointerDown }: PaneHeadProps) {
  const app = itemTitle(item).app;
  const view = viewTitle(item);
  const title = view || app;
  const split = useSplit();
  const kind = item.appId === BROWSER ? "browser" : item.appId === AGENT ? "agent" : "app";
  return (
    <>
      <div class="leaf-head" data-app={kind} onPointerDown={onPointerDown} title="Drag to move this view"
        data-mini-region="shell.pane-header" data-mini-region-label="Pane header">
        <h2 class="leaf-ttl">
          {focusedPane && multi && <i class="leaf-tick leaf-on" aria-hidden="true" />}
          {title !== app && <><span data-crumb="" title={longTip(app)}>{app}</span><span class="leaf-sl" aria-hidden="true">/</span></>}
          <span title={longTip(title)}>{title}</span>
        </h2>
        <div class="leaf-tools">
          {focusedPane && <WorkingStatus item={item} />}
          {split && (
            <button type="button" class="frame-hit leaf-ib" aria-label={split.label} title={split.label} aria-pressed={split.on} onClick={split.press}>
              <Icon name="split" size={18} stroke={1.6} />
            </button>
          )}
          <MoreActionsButton class="frame-hit leaf-ib">
            <Icon name="more" size={18} stroke={1.6} />
          </MoreActionsButton>
        </div>
      </div>
      {/* The Agent draws its own composer at the foot of its view, so it gets no bar. */}
      {kind !== "agent" && <div class="leaf-bar" data-app={kind}><FrameField item={item} class="leaf-field" variant="bare" /></div>}
    </>
  );
}

export const leaf: FrameDef = { id: "leaf", Chrome: LeafChrome, PaneHead: LeafPaneHead, field: "pane" };
