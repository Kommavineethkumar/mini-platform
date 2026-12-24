// Poster, the frame of the Poster pack (ui/mock/designs/poster.*): flat colour, Swiss type, a strict grid. The field on the left is
// a tall block in the focused app's colour: its number and its name set huge, the lists as numbered rows under heavy rules, and
// the apps as a dock of solid blocks, each its own colour. Each pane head is a 72px band in its app's colour. Nothing is rounded.
// At the narrow width the field becomes a short band above the page and the lists drop down from a "Lists" button.
// Styles: poster.css, all under :root[data-frame="poster"]; numbering and colours: ./pairs.ts.
//
// Everything it presses is an action the default chrome already offers (../actions.tsx), and everything it reads is a shared
// model (../model.ts); the drawer's open/close rules are ../drawer.ts, as the leaf's are.
import { useEffect, useId, useReducer, useRef } from "preact/hooks";
import { Icon } from "@mini/kit";
import { keyOf, type SbEntry } from "../../../state/sidebarModel";
import { openApp } from "../../../state/launcher";
import { itemTitle } from "../../../state/store";
import { UpdateButton } from "../../UpdateButton";
import { WindowCaption } from "../../WindowCaption";
import { AccountMenuButton, attention, MoreActionsButton, openPalette, trafficProps, useAppButton, useSplit } from "../actions";
import { FrameMenuButton } from "../FrameMenu";
import { reduceDrawer, type DrawerEvent } from "../drawer";
import { FrameField } from "../FrameField";
import { useIndicator } from "../indicator";
import { frameApps, rowState, viewTitle, type ChromeApp, type ChromeList } from "../model";
import { useNarrow } from "../narrow";
import type { FrameDef, PaneHeadProps } from "../registry";
import { AGENT_APP, appStatusLabel, entryHint, paneKind, SCROLL_MARGIN, RowRun, SplitButton, TabCloseButton, useDismissLayer, useFrameLists } from "../shared";
import { pairOf, positionOf, twoDigit } from "./pairs";
import { InboxButton } from "../../Inbox";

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
  const label = appStatusLabel(entry, needs);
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
  const hint = entryHint(e);
  return (
    <li class="po-row" data-st={rowState(e)}>
      <button type="button" class="po-pick" aria-label={hint} title={hint} aria-current={current ? "true" : undefined} onClick={() => onPick(e)}>
        <b aria-hidden="true">{twoDigit(n)}</b>
        <span>{e.title}</span>
        <RowRun e={e} />
      </button>
      <TabCloseButton entry={e} class="po-x" size={14} stroke={2.4} />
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
  const dock = useRef<HTMLUListElement>(null);
  const noMark = useRef<HTMLElement>(null);
  const bodyId = useId();
  const shut = narrow && !open;
  const { apps, pair, position } = useDock();

  const { f, appId, globalLists: sharedLists, ownLists: appLists, currentKey, activate, adds, name, context, palette } = useFrameLists();
  const focusedApp = apps.find((a) => a.app.id === appId) ?? null;
  const n = position(appId);
  const agent = apps.find((a) => a.app.id === AGENT_APP);
  const agentWorking = !!agent?.working && appId !== AGENT_APP;

  // No sliding mark (the current row is inverted); the hook only scrolls the current row into view when it changes.
  useIndicator(run, noMark, '.po-pick[aria-current="true"]', currentKey, { axis: "y", scrollMargin: SCROLL_MARGIN });

  useIndicator(dock, noMark, '.po-blk[aria-current="true"]', appId, { axis: "y", scrollMargin: 0 });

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
  const focusOut = useDismissLayer(open, {
    container: nav,
    opener: btn,
    onStage: () => send({ type: "stage" }),
    onEscape: (handled) => send({ type: "escape", handled }),
    onFocusOut: (inside) => send({ type: "focusout", inside }),
  });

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
        <Name class="po-name" style={{ "--po-len": String([...appName].length), "--po-word": String(Math.max(1, ...appName.split(/\s+/).map((w) => [...w].length))) }}><span class="po-nm" data-cut-tip="">{appName}</span></Name>
        <button ref={btn} type="button" class="po-lbtn" aria-expanded={narrow ? open : undefined} aria-controls={bodyId}
          aria-label={open ? "Close the lists" : "Open the lists"} onClick={() => send({ type: "toggle" })}>
          {open ? "Close" : "Lists"}
        </button>
      </div>
      <ul ref={dock} class="po-dock" aria-label="Apps">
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
  const kind = paneKind(item.appId);
  const working = frameApps.value.find((a) => a.app.id === item.appId)?.working ?? false;
  return (
    <div class="po-band" data-pair={pair(item.appId)} data-app={kind} data-working={working ? "" : undefined}
      data-focus={multi && focusedPane ? "" : undefined} onPointerDown={onPointerDown}
      title="Drag to move this view" data-mini-region="shell.pane-header" data-mini-region-label="Pane header">
      <h2 class="po-tag" title={title}><span>{app}</span></h2>
      {/* The Agent draws its own composer at the foot of its view, so its band has no field. */}
      {kind !== "agent" ? <FrameField item={item} class="po-line" variant="bare" /> : <span class="po-line" />}
      <div class="po-tools">
        <SplitButton split={split} class="frame-hit po-ib" size={20} stroke={2.2} />
        <MoreActionsButton class="frame-hit po-ib">
          <Icon name="more" size={20} stroke={2.2} />
        </MoreActionsButton>
      </div>
    </div>
  );
}

export const poster: FrameDef = { id: "poster", Chrome: PosterChrome, PaneHead: PosterPaneHead, field: "pane" };
