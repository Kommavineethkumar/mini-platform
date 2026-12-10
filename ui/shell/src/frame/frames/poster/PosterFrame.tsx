// Poster, the frame of the Poster pack (ui/mock/designs/poster.*): flat colour, Swiss type, a strict grid. The field on the left is
// a tall block in the focused app's colour: its number and its name set huge, the lists as numbered rows under heavy rules, and
// the apps as a dock of solid blocks, each its own colour. Each pane head is a 72px band in its app's colour. Nothing is rounded.
// At the narrow width the field becomes a short band above the page and the lists drop down from a "Lists" button.
// Styles: poster.css, all under :root[data-frame="poster"]; numbering and colours: ./pairs.ts.
//
// Everything it presses is an action the default chrome already offers (../actions.tsx), and everything it reads is a shared
// model (../model.ts); the drawer's open/close rules are ../drawer.ts, as the leaf's are.
import { useEffect, useId, useLayoutEffect, useReducer, useRef } from "preact/hooks";
import { Icon, formatShortcut } from "@mini/kit";
import { keyOf, type SbEntry } from "../../../state/sidebarModel";
import { openApp } from "../../../state/launcher";
import { focused, itemTitle } from "../../../state/store";
import { UpdateButton } from "../../UpdateButton";
import { WindowCaption } from "../../WindowCaption";
import { AccountMenuButton, attention, closeEntry, MoreActionsButton, openPalette, trafficProps, useAppButton, useNewActionOf, useSplit } from "../actions";
import { FrameMenuButton } from "../FrameMenu";
import { reduceDrawer, type DrawerEvent } from "../drawer";
import { FrameField } from "../FrameField";
import { useIndicator } from "../indicator";
import { focusedRows, frameApps, frameContextName, frameLists, frameUserName, rowState, viewTitle, type ChromeApp, type ChromeList } from "../model";
import { useNarrow } from "../narrow";
import type { FrameDef, PaneHeadProps } from "../registry";
import { useOptimisticCurrent } from "../useCurrent";
import { pairOf, positionOf, twoDigit } from "./pairs";
import { InboxButton } from "../../Inbox";

const AGENT = "dev.mini.agent";
const BROWSER = "dev.mini.browser";
/** The lists shown from every app (Tabs, Chats); they come before the focused app's own lists, as the mock orders them. */
const GLOBAL_KINDS = new Set<SbEntry["kind"]>(["tab", "chat"]);
/** The current row keeps this much room above and below it when the lists scroll to show it. */
const SCROLL_MARGIN = 28;
/** A kit menu, list or dialog layered over the page (found by role: they render through the kit's portal). One opened from the
 *  drop-down takes Escape and focus before the drop-down does. */
const LAYERS = ["menu", "listbox", "dialog"].map((r) => `[role="${r}"]`).join(", ");
const layerOpen = (): boolean => document.querySelector(LAYERS) !== null;

/** The dock's apps (the enabled ones, in order): their ids number every app and pick its colour pair. */
function useDock(): { apps: ChromeApp[]; pair: (appId: string | null | undefined) => number | undefined; position: (appId: string | null | undefined) => number | null } {
  const apps = frameApps.value.filter((a) => a.app.enabled);
  const ids = apps.map((a) => a.app.id);
  const position = (appId: string | null | undefined) => positionOf(ids, appId);
  const pair = (appId: string | null | undefined) => {
    const p = position(appId);
    return p === null ? undefined : pairOf(p);
  };
  return { apps, pair, position };
}

// ───────────── the field: number, name, numbered lists, the dock, the profile ─────────────

/** An app's block in the dock: its number and name on its own colour; press, drag, context menu and attention as in the sidebar. */
function Block({ entry, n, focusedApp }: { entry: ChromeApp; n: number; focusedApp: boolean }) {
  const { app, open, current, working } = entry;
  const { props, menu } = useAppButton(app);
  const needs = attention(app.id);
  const label = `${app.manifest.name}${open ? ", open" : ""}${working ? ", working" : needs ? ", needs attention" : ""}`;
  return (
    <li class="po-cell">
      <button type="button" class="po-blk" data-pair={pairOf(n)} aria-label={label} title={label} aria-current={current ? "true" : undefined}
        data-st={open && !focusedApp ? "open" : undefined} data-working={working ? "" : undefined} data-new={!working && needs ? "" : undefined} {...props}>
        <b aria-hidden="true">{twoDigit(n)}</b>
        <span aria-hidden="true">{app.manifest.name}</span>
      </button>
      <UpdateButton appId={app.id} class="po-upd" />
      {menu}
    </li>
  );
}

/** A numbered row, strictly on the list's grid; a tab also has a close button. */
function Row({ e, n, current, onPick }: { e: SbEntry; n: number; current: boolean; onPick: (e: SbEntry) => void }) {
  const hint = e.subtitle ? `${e.title}, ${e.subtitle}` : e.title;
  return (
    <li class="po-row" data-st={rowState(e)}>
      <button type="button" class="po-pick" aria-label={hint} title={hint} aria-current={current ? "true" : undefined} onClick={() => onPick(e)}>
        <b aria-hidden="true">{twoDigit(n)}</b>
        <span>{e.title}</span>
      </button>
      {e.kind === "tab" && (
        <button type="button" class="frame-hit po-x" aria-label={`Close ${e.title}`} title="Close tab" onClick={() => void closeEntry(e)}>
          <Icon name="x" size={14} stroke={2.4} />
        </button>
      )}
    </li>
  );
}

/** A group: its heading over a heavy rule, its numbered rows, and the owning app's "new" action as a "+" row at the end. */
function Group({ list, currentKey, add, onPick }: {
  list: ChromeList; currentKey: string | null; add: { label: string; press: () => void } | null; onPick: (e: SbEntry) => void;
}) {
  return (
    <section class="po-grp" data-kind={list.kind}>
      <h3 class="po-h">{list.title}</h3>
      <ul aria-label={list.title}>
        {list.entries.map((e, i) => <Row key={keyOf(e)} e={e} n={i + 1} current={keyOf(e) === currentKey} onPick={onPick} />)}
        {add && (
          <li class="po-row">
            <button type="button" class="po-pick po-new" onClick={add.press}>
              <b aria-hidden="true">+</b>
              <span>{add.label}</span>
            </button>
          </li>
        )}
      </ul>
    </section>
  );
}

function Field() {
  const [open, dispatch] = useReducer(reduceDrawer, false);
  const send = (e: DrawerEvent) => dispatch(e);
  const narrow = useNarrow();
  const nav = useRef<HTMLElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const run = useRef<HTMLDivElement>(null);
  const noMark = useRef<HTMLElement>(null);
  const bodyId = useId();
  const shut = narrow && !open;
  const { apps, pair, position } = useDock();

  const f = focused.value;
  const appId = f?.appId ?? null;
  const focusedApp = apps.find((a) => a.app.id === appId) ?? null;
  const n = position(appId);
  const lists = frameLists.value;
  const rows = focusedRows(lists, appId);
  const { currentKey, activate } = useOptimisticCurrent(rows, appId);
  // The mock's order: the lists every app shares (tabs, chats) first, then the focused app's own (bookmarks, history, downloads).
  const sharedLists = lists.filter((l) => GLOBAL_KINDS.has(l.kind));
  const appLists = lists.filter((l) => !GLOBAL_KINDS.has(l.kind));
  // The "+" row ends the first list holding an app's rows (its tabs or its chats), the list that app's "new" action adds to.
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
  const agent = apps.find((a) => a.app.id === AGENT);
  const agentWorking = !!agent?.working && appId !== AGENT;
  const name = frameUserName.value;
  const context = frameContextName.value;
  const palette = formatShortcut("Mod+K");

  // No sliding mark (the current row is inverted); the hook only scrolls the current row into view when it changes.
  useIndicator(run, noMark, '.po-pick[aria-current="true"]', currentKey, { axis: "y", scrollMargin: SCROLL_MARGIN });

  const MORE_MIN = 26; // the "More" label's own height, px
  // Rows hidden below the list's end mark the list (data-more), so poster.css can say "More" instead of cutting a row silently.
  useEffect(() => {
    const el = run.current;
    if (!el) return;
    const mark = () => {
      el.toggleAttribute("data-more", el.scrollTop + el.clientHeight < el.scrollHeight - 1);
      // The "More" block covers the list's bottom edge; its height is whatever makes the rows above it end on a row edge, so a half
      // row never shows. Edges are measured with the block out of the way (--po-more-h: 0px), against the list's own top.
      // When no row fits above the block (a short window), the headings step aside (data-bare) so the first row can, and "More"
      // carries the count of rows below.
      const measure = () => {
        el.style.setProperty("--po-more-h", "0px");
        const top = el.getBoundingClientRect().top - el.scrollTop;
        let fit = 0;
        const picks = [...el.querySelectorAll<HTMLElement>(".po-pick")];
        const edges = picks.map((r) => r.getBoundingClientRect().bottom - top);
        for (const edge of edges) if (edge <= el.clientHeight - MORE_MIN && edge > fit) fit = edge;
        return { fit, below: edges.filter((e) => e > fit + 1).length };
      };
      el.removeAttribute("data-bare");
      let m = measure();
      if (m.fit === 0 && el.scrollHeight > el.clientHeight + 1) { el.setAttribute("data-bare", ""); m = measure(); }
      el.style.setProperty("--po-more-h", el.scrollHeight > el.clientHeight + 1 && m.fit > 0 ? `${el.clientHeight - m.fit}px` : "0px");
      el.setAttribute("data-below", String(m.below));
    };
    mark();
    const ro = new ResizeObserver(mark);
    ro.observe(el);
    for (const c of el.children) ro.observe(c);
    el.addEventListener("scroll", mark, { passive: true });
    return () => { ro.disconnect(); el.removeEventListener("scroll", mark); };
  }, [sharedLists, appLists]);

  // Leaving or reaching the narrow width closes the drop-down.
  useEffect(() => { send({ type: "resize", width: window.innerWidth }); }, [narrow]);

  // While open: a press outside the field closes it; Escape closes it and returns focus to the button, unless a menu or dialog
  // opened from inside took the key first.
  useLayoutEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (nav.current?.contains(e.target as Node)) return;
      send({ type: "stage" });
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const handled = e.defaultPrevented || layerOpen();
      send({ type: "escape", handled });
      if (handled) return;
      e.preventDefault();
      btn.current?.focus();
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  const focusOut = (e: FocusEvent) => {
    if (!open) return;
    const to = e.relatedTarget;
    // Focus going nowhere (the window blurring, a press on blank page) is the stage press's business, not this one's.
    if (!(to instanceof Element)) return;
    send({ type: "focusout", inside: !!nav.current?.contains(to) || !!to.closest(LAYERS) });
  };

  const pick = (e: SbEntry) => { send({ type: "pick" }); void activate(e); };
  const group = (l: ChromeList) => <Group key={l.kind} list={l} currentKey={currentKey} add={adds.get(l.kind) ?? null} onPick={pick} />;
  // A built-in page (Settings, Library, Themes, Requests) has no block in the dock; the field still names it, in the page's own title.
  const appName = focusedApp?.app.manifest.name ?? (f ? itemTitle(f).app : "");
  const Name = appName ? "h2" : "div";

  return (
    <nav ref={nav} class="po-field" data-window-drag="" {...trafficProps()} data-pair={pair(appId)} aria-label="Apps and lists" data-mini-region="shell.sidebar" data-mini-region-label="Apps"
      data-open={narrow && open ? "" : undefined} onFocusOut={focusOut}>
      <span class="po-num" aria-hidden="true">{n === null ? "" : twoDigit(n)}</span>
      <div class="po-head">
        {/* --po-len lets the narrow band fit the name to its box (poster.css): the mock's clamp alone cut "Dashboard" to "Dashb…". */}
        {/* With nothing open there is no name: the box stays (the band's height) but is no heading, so no empty heading is announced. */}
        <Name class="po-name" style={{ "--po-len": String([...appName].length) }}><span class="po-nm" data-cut-tip="">{appName}</span></Name>
        <button ref={btn} type="button" class="po-lbtn" aria-expanded={narrow ? open : undefined} aria-controls={bodyId}
          aria-label={open ? "Close the lists" : "Open the lists"} onClick={() => send({ type: "toggle" })}>
          {open ? "Close" : "Lists"}
        </button>
      </div>
      <ul class="po-dock" aria-label="Apps">
        {apps.map((a, i) => <Block key={a.app.id} entry={a} n={i + 1} focusedApp={a.app.id === appId} />)}
      </ul>
      <div id={bodyId} class="po-body" inert={shut}>
        <div ref={run} class="po-run">
          {sharedLists.map(group)}
          {appLists.map(group)}
        </div>
        {agentWorking && agent && (
          <button type="button" class="po-work" aria-label="The Agent is working. Open it." onClick={() => { send({ type: "pick" }); openApp(agent.app); }}>
            <i aria-hidden="true" />
            <span>Agent is working</span>
          </button>
        )}
        <div class="po-foot">
          <AccountMenuButton class="po-me" label={`${name}${context ? `, ${context}` : ""}. Account and organisation`} title={name}>
            <b aria-hidden="true">{name.trim().charAt(0).toUpperCase() || "?"}</b>
            <span>{name}{context && <small>{context}</small>}</span>
          </AccountMenuButton>
          <button type="button" class="po-key" aria-label="Search everything" title={`Search everything (${palette})`} onClick={openPalette}>
            Search {palette}
          </button>
          <InboxButton class="po-inbox" size={16}>Inbox</InboxButton>
          <FrameMenuButton class="po-key">Layout</FrameMenuButton>
        </div>
      </div>
    </nav>
  );
}

export function PosterChrome() {
  return <><Field /><WindowCaption /></>;
}

// ───────────── a pane head: a band in the app's colour with the tag, the field and the tools ─────────────

export function PosterPaneHead({ item, focusedPane, multi, onPointerDown }: PaneHeadProps) {
  const { pair } = useDock();
  const app = itemTitle(item).app;
  const title = viewTitle(item) || app;
  const split = useSplit();
  const kind = item.appId === BROWSER ? "browser" : item.appId === AGENT ? "agent" : "app";
  const working = frameApps.value.find((a) => a.app.id === item.appId)?.working ?? false;
  return (
    <div class="po-band" data-pair={pair(item.appId)} data-app={kind} data-working={working ? "" : undefined}
      data-focus={multi && focusedPane ? "" : undefined} onPointerDown={onPointerDown}
      title="Drag to move this view" data-mini-region="shell.pane-header" data-mini-region-label="Pane header">
      <h2 class="po-tag" title={title}><span>{app}</span></h2>
      {/* The Agent draws its own composer at the foot of its view, so its band has no field. */}
      {kind !== "agent" ? <FrameField item={item} class="po-line" variant="bare" /> : <span class="po-line" />}
      <div class="po-tools">
        {split && (
          <button type="button" class="frame-hit po-ib" aria-label={split.label} title={split.label} aria-pressed={split.on} onClick={split.press}>
            <Icon name="split" size={20} stroke={2.2} />
          </button>
        )}
        <MoreActionsButton class="frame-hit po-ib">
          <Icon name="more" size={20} stroke={2.2} />
        </MoreActionsButton>
      </div>
    </div>
  );
}

export const poster: FrameDef = { id: "poster", Chrome: PosterChrome, PaneHead: PosterPaneHead, field: "pane" };
