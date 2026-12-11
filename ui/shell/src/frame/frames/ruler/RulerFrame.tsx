// Ruler, the frame of the Spine pack (ui/mock/designs/spine.*): a 56px ruler down the left edge that opens over the page to
// 300px. Every row is a mark (a tick on the ruler) beside a name that only shows while the ruler is open, and the lens swells
// the marks and names near the pointer. Each pane head is a quiet line: title, the field's underline, tools. Styles: ruler.css,
// all under :root[data-frame="ruler"].
//
// Everything it presses is an action the default chrome already offers (../actions.tsx), and everything it reads is a shared
// selector (../model.ts); the current row scrolls into view through ../indicator.ts and is optimistic through ../useCurrent.ts.
// The lens math and the open/close state are pure (./lens.ts).
import { useEffect, useId, useReducer, useRef } from "preact/hooks";
import { AppIcon, Icon, longTip } from "@mini/kit";
import { api } from "../../../api/client";
import { keyOf, type SbEntry } from "../../../state/sidebarModel";
import { categoryIcon, openApp } from "../../../state/launcher";
import { focused, itemTitle, openCore } from "../../../state/store";
import { UpdateButton } from "../../UpdateButton";
import { WindowCaption } from "../../WindowCaption";
import { AccountMenuButton, attention, closeEntry, MoreActionsButton, openPalette, trafficProps, useAppButton, useNewAction, useSplit, WindowBand } from "../actions";
import { FrameMenuButton } from "../FrameMenu";
import { FrameField } from "../FrameField";
import { useIndicator } from "../indicator";
import { focusedRows, frameApps, frameLists, frameUserName, rowState, viewTitle, type ChromeApp, type ChromeList } from "../model";
import { useNarrow } from "../narrow";
import type { FrameDef, PaneHeadProps } from "../registry";
import { useOptimisticCurrent } from "../useCurrent";
import { CLOSED, isOpen, lensOf, reduceRuler, type RulerEvent } from "./lens";

const AGENT = "dev.mini.agent";
const BROWSER = "dev.mini.browser";
/** The current row keeps this much room above and below it when the run scrolls to show it. */
const SCROLL_MARGIN = 28;

// ───────────── the lens: --m on every row, from the pointer's y ─────────────

/** Writes each row's `--m` from `y` in one pass (null clears them all, back to rest). */
function applyLens(nav: HTMLElement, y: number | null): void {
  for (const row of nav.querySelectorAll<HTMLElement>(".ruler-row")) {
    if (y === null) { row.style.removeProperty("--m"); continue; }
    const r = row.getBoundingClientRect();
    const m = lensOf(r.top + r.height / 2, y);
    if (m > 0) row.style.setProperty("--m", m.toFixed(3));
    else row.style.removeProperty("--m");
  }
}

/** The lens follows the pointer, one requestAnimationFrame pass per move; `set(null)` clears it. */
function useLens(nav: { current: HTMLElement | null }) {
  const frame = useRef(0);
  const y = useRef<number | null>(null);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  return (next: number | null) => {
    y.current = next;
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      if (nav.current) applyLens(nav.current, y.current);
    });
  };
}

// ───────────── rows ─────────────

/** A list's row: the mark and the name, which activates the entry; a tab also has a close button. */
function ListRow({ e, current, onPick }: { e: SbEntry; current: boolean; onPick: (e: SbEntry) => void }) {
  const hint = e.subtitle ? `${e.title}, ${e.subtitle}` : e.title;
  return (
    <li class="ruler-row" data-st={rowState(e)}>
      <button type="button" class="ruler-hit" title={hint} aria-current={current ? "true" : undefined} onClick={() => onPick(e)}>
        <i class="ruler-mark" aria-hidden="true" />
        <span class="ruler-lb"><span>{e.title}</span></span>
      </button>
      {e.kind === "tab" && (
        <button type="button" class="frame-hit ruler-x" aria-label={`Close ${e.title}`} title="Close tab" onClick={() => void closeEntry(e)}>
          <Icon name="x" size={11} stroke={2} />
        </button>
      )}
    </li>
  );
}

/** An app row: the sidebar's app button (open, drag to a pane, context menu) drawn as a mark and the app's name. */
function AppRow({ entry, onPick }: { entry: ChromeApp; onPick: () => void }) {
  const { app, open, current, working } = entry;
  const { props, menu } = useAppButton(app);
  const needs = attention(app.id);
  const label = `${app.manifest.name}${working ? ", working" : needs ? ", needs attention" : ""}`;
  const click = props.onClick;
  return (
    <li class="ruler-row" data-st={working ? "working" : needs ? "new" : undefined}>
      <button type="button" class="ruler-hit" aria-label={label} title={label} aria-current={current ? "true" : undefined}
        data-open={open && !current ? "" : undefined} {...props}
        onClick={(e) => { click?.(e); onPick(); }}>
        <i class="ruler-mark" aria-hidden="true" />
        <span class="ruler-lb"><AppIcon src={api.iconUrl(app.id)} size={14} fallback={categoryIcon(app)} /><span>{app.manifest.name}</span></span>
      </button>
      <UpdateButton appId={app.id} class="ruler-upd" />
      {menu}
    </li>
  );
}

/** Library and Settings, at the foot of the apps: the default sidebar's footer buttons, which the mock has no place for. */
function CoreRow({ page, label, icon, onPick }: { page: "library" | "settings"; label: string; icon: string; onPick: () => void }) {
  return (
    <li class="ruler-row">
      <button type="button" class="ruler-hit" aria-label={label} title={label} onClick={() => { openCore(page); onPick(); }}>
        <i class="ruler-mark" aria-hidden="true" />
        <span class="ruler-lb"><Icon name={icon} size={14} stroke={1.6} /><span>{label}</span></span>
      </button>
    </li>
  );
}

/** A list section: its heading, with the focused app's "new" action as "+" when the list is that app's. */
function ListSection({ list, currentKey, add, onPick }: { list: ChromeList; currentKey: string | null; add: { label: string; press: () => void } | null; onPick: (e: SbEntry) => void }) {
  return (
    <section class="ruler-sec" data-kind={list.kind}>
      <h3 class="ruler-h">
        <span>{list.title}</span>
        {add && (
          <button type="button" class="frame-hit ruler-add" aria-label={add.label} title={add.label} onClick={add.press}>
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

// ───────────── the ruler ─────────────

function Ruler() {
  const [state, dispatch] = useReducer(reduceRuler, CLOSED);
  const send = (e: RulerEvent) => dispatch(e);
  const open = isOpen(state);
  const nav = useRef<HTMLElement>(null);
  const cover = useRef<HTMLButtonElement>(null);
  const run = useRef<HTMLDivElement>(null);
  const noMark = useRef<HTMLElement>(null);
  const listsId = useId();
  const lens = useLens(nav);
  const pointerOver = useRef(false);

  const f = focused.value;
  const appId = f?.appId ?? null;
  const lists = frameLists.value;
  const rows = focusedRows(lists, appId);
  const { currentKey, activate } = useOptimisticCurrent(rows, appId);
  const add = useNewAction(appId);
  // The "+" sits on the first list holding the focused app's rows (its tabs or its chats), the list its "new" action adds to.
  const addTo = add ? lists.find((l) => l.entries.some((e) => e.appId === appId))?.kind : undefined;
  const apps = frameApps.value.filter((a) => a.app.enabled);
  const name = frameUserName.value;

  useIndicator(run, noMark, '.ruler-hit[aria-current="true"]', currentKey, { axis: "y", scrollMargin: SCROLL_MARGIN });

  // Rows hidden below the run's end mark it (data-more), so ruler.css fades the last row instead of cutting it silently.
  useEffect(() => {
    const el = run.current;
    if (!el) return;
    const mark = () => el.toggleAttribute("data-more", el.scrollTop + el.clientHeight < el.scrollHeight - 1);
    mark();
    const ro = new ResizeObserver(mark);
    ro.observe(el);
    for (const c of el.children) ro.observe(c);
    el.addEventListener("scroll", mark, { passive: true });
    return () => { ro.disconnect(); el.removeEventListener("scroll", mark); };
  }, [lists]);

  // While open: a press outside closes it, and so does focus landing outside it, except in a menu its own keys opened
  // (the Layout and account menus are drawn in the overlay layer, not inside the ruler: the ruler stays open under them).
  useEffect(() => {
    if (!open) return;
    const outside = (t: EventTarget | null) => !!nav.current && !nav.current.contains(t as Node) && !inMenu(t);
    const down = (e: PointerEvent) => { if (outside(e.target)) send({ type: "close" }); };
    const focus = (e: FocusEvent) => { if (outside(e.target)) { send({ type: "blur" }); if (!pointerOver.current) lens(null); } };
    // The pointer that went from the ruler into one of its menus leaves when it reaches anything else.
    const over = (e: PointerEvent) => { if (pointerOver.current && outside(e.target)) onPointerLeave(); };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("focusin", focus, true);
    document.addEventListener("pointerover", over, true);
    return () => {
      document.removeEventListener("pointerdown", down, true); document.removeEventListener("focusin", focus, true); document.removeEventListener("pointerover", over, true);
    };
  }, [open]);
  // Crossing the narrow width (the shell's breakpoint, ../narrow.ts) closes an open ruler.
  useNarrow(() => send({ type: "close" }));

  const pick = (e: SbEntry) => { send({ type: "pick" }); void activate(e); };
  const canHover = () => window.matchMedia?.("(hover: hover)").matches ?? true;

  const onPointerEnter = (e: PointerEvent) => {
    if (e.pointerType === "touch" || !canHover()) return;
    pointerOver.current = true;
    send({ type: "hover", on: true });
  };
  const onPointerLeave = (e?: PointerEvent) => {
    if (!pointerOver.current || inMenu(e?.relatedTarget ?? null)) return;
    pointerOver.current = false;
    send({ type: "hover", on: false });
    lens(null);
  };
  const onPointerMove = (e: PointerEvent) => { if (pointerOver.current) lens(e.clientY); };
  const onFocusIn = (e: FocusEvent) => {
    const t = e.target as HTMLElement;
    const visible = t.matches(":focus-visible");
    send({ type: "focus", visible, cover: t === cover.current });
    if (visible && t !== cover.current) {
      const row = t.closest<HTMLElement>(".ruler-row");
      if (row) { const r = row.getBoundingClientRect(); lens(r.top + r.height / 2); }
    }
  };
  const onFocusOut = (e: FocusEvent) => {
    if (nav.current?.contains(e.relatedTarget as Node | null) || inMenu(e.relatedTarget)) return;
    send({ type: "blur" });
    if (!pointerOver.current) lens(null);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !open) return;
    e.preventDefault();
    send({ type: "close" });
    cover.current?.focus();
  };

  return (
    <nav ref={nav} class="ruler" data-window-drag="" {...trafficProps()} aria-label="Apps and lists" data-mini-region="shell.sidebar" data-mini-region-label="Apps"
      data-open={open ? "" : undefined} onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave} onPointerMove={onPointerMove}
      onFocusIn={onFocusIn} onFocusOut={onFocusOut} onKeyDown={onKeyDown}>
      <button ref={cover} type="button" class="ruler-cover" aria-expanded={open} aria-controls={listsId}
        aria-label={open ? "Close the ruler" : "Open the ruler"} onClick={() => send({ type: "toggle" })} />
      <div id={listsId} class="ruler-in" inert={!open}>
        <div ref={run} class="ruler-run">
          {lists.map((l) => (
            <ListSection key={l.kind} list={l} currentKey={currentKey} add={l.kind === addTo ? add : null} onPick={pick} />
          ))}
        </div>
        <section class="ruler-sec ruler-base" data-kind="app">
          <h3 class="ruler-h"><span>Apps</span></h3>
          <ul aria-label="Apps">
            {apps.map((a) => <AppRow key={a.app.id} entry={a} onPick={() => send({ type: "pick" })} />)}
            <CoreRow page="library" label="Library" icon="grid" onPick={() => send({ type: "pick" })} />
            <CoreRow page="settings" label="Settings" icon="gear" onPick={() => send({ type: "pick" })} />
          </ul>
        </section>
      </div>
      <div class="ruler-foot">
        <AccountMenuButton class="frame-hit ruler-me" label={`${name}. Account and organisation`} title={name}>
          <i class="ruler-av" aria-hidden="true">{name.trim().charAt(0).toUpperCase()}</i>
          <span class="ruler-lb"><span>{name}</span></span>
        </AccountMenuButton>
        <button type="button" class="frame-hit ruler-key" aria-label="Search everything" title="Search everything" onClick={openPalette}>
          <Icon name="search" size={14} stroke={1.8} />
          <span class="ruler-lb"><span>Search</span></span>
        </button>
        <FrameMenuButton class="frame-hit ruler-key" omit={["library", "settings"]}>
          <span class="ruler-lb"><span>Layout</span></span>
        </FrameMenuButton>
      </div>
    </nav>
  );
}

export function RulerChrome() {
  return <><Ruler /><WindowCaption /></>;
}

// ───────────── a pane head: title, the field's line, tools ─────────────

/**
 * Shows "Agent is working" while the focused pane's app has a working island entry, for any app (the mock shows it only for the
 * Agent because the Agent is the only app there that publishes one, and in the shell any app can), and never inside the Agent's
 * own pane, which shows its own work.
 */
function WorkingStatus({ item }: { item: PaneHeadProps["item"] }) {
  const entry = frameApps.value.find((a) => a.app.id === item.appId);
  if (!entry?.working || item.appId === AGENT) return null;
  const label = `${entry.app.manifest.name} is working`;
  return (
    <button type="button" class="frame-hit ruler-status" aria-label={label} title={label} onClick={() => openApp(entry.app)}>
      <i class="ruler-caret" aria-hidden="true" /><span>{label}</span>
    </button>
  );
}

/** In an open menu or on its click-catching backdrop (overlay layer): it belongs to the ruler key that opened it. */
function inMenu(t: EventTarget | null): boolean {
  return t instanceof Element && !!t.closest(".mini-menu, .mini-menu-backdrop");
}

export function RulerPaneHead({ item, focusedPane, onPointerDown }: PaneHeadProps) {
  const app = itemTitle(item).app;
  const title = viewTitle(item);
  const split = useSplit();
  const kind = item.appId === BROWSER ? "browser" : item.appId === AGENT ? "agent" : "app";
  return (
    <div class="ruler-head" data-app={kind} onPointerDown={onPointerDown} title="Drag to move this view"
      data-mini-region="shell.pane-header" data-mini-region-label="Pane header">
      <h2 class="ruler-ttl">
        <span data-crumb="" title={longTip(app)}>{app}</span>
        {title && title !== app && <><span class="ruler-sl" aria-hidden="true">/</span><span data-ttl="" title={longTip(title)}>{title}</span></>}
      </h2>
      {kind !== "agent" && <FrameField item={item} class="ruler-field" variant="bare" />}
      <div class="ruler-tools">
        {focusedPane && <WorkingStatus item={item} />}
        {split && (
          <button type="button" class="frame-hit ruler-ib" aria-label={split.label} title={split.label} aria-pressed={split.on} onClick={split.press}>
            <Icon name="split" size={17} stroke={1.6} />
          </button>
        )}
        <MoreActionsButton class="frame-hit ruler-ib">
          <Icon name="more" size={17} stroke={1.6} />
        </MoreActionsButton>
      </div>
    </div>
  );
}

/** No top bar: the window drags from the band above the stage, which also keeps the stage clear of the window buttons. */
function RulerFrameChrome() {
  return <><WindowBand /><RulerChrome /></>;
}

export const ruler: FrameDef = { id: "ruler", Chrome: RulerFrameChrome, PaneHead: RulerPaneHead, field: "pane" };
