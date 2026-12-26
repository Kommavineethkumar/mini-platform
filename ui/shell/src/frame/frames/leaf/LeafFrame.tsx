// Leaf, the frame of the Pencil pack (ui/mock/designs/pencil.*): a notebook page. Everything open is written down the left of a
// red margin line, one plain line each behind a hand-drawn mark (./marks.tsx), and the pencil marks what matters: a wave under the
// current line, a scrawl on a line that is working, a tick in an open app's box. At the narrow width the leaf folds into a 44px strip and opens over the page as a
// drawer. Each pane head is a crumb and a title above the field's ruled line. Styles: leaf.css, all under :root[data-frame="leaf"].
//
// Everything it presses is an action the default chrome already offers (../actions.tsx), and everything it reads is a shared
// selector (../model.ts); the current row scrolls into view through ../indicator.ts and is optimistic through ../useCurrent.ts.
// The drawer's open/close rules are pure (../drawer.ts).
import { useEffect, useId, useReducer, useRef } from "preact/hooks";
import { Icon, longTip } from "@mini/kit";
import { keyOf, type SbEntry } from "../../../state/sidebarModel";
import { itemTitle, openCore } from "../../../state/store";
import { UpdateButton } from "../../UpdateButton";
import { WindowCaption } from "../../WindowCaption";
import { AccountMenuButton, attention, MoreActionsButton, openPalette, trafficProps, useAppButton, useSplit } from "../actions";
import { FrameMenuButton } from "../FrameMenu";
import { FrameField } from "../FrameField";
import { useIndicator } from "../indicator";
import { rowState, viewTitle, type ChromeApp, type ChromeList } from "../model";
import type { FrameDef, PaneHeadProps } from "../registry";
import { reduceDrawer, type DrawerEvent } from "../drawer";
import { useNarrow } from "../narrow";
import {
  appStatusLabel,
  RowRun,
  entryHint,
  entrySub,
  paneKind,
  SCROLL_MARGIN,
  SplitButton,
  TabCloseButton,
  useDismissLayer,
  useFrameLists,
  useScrollFade,
  WorkingStatusPill,
} from "../shared";
import { Mark, markOf } from "./marks";

// ───────────── rows ─────────────

/** A list's row: the name, which activates the entry; a tab also has a close button. */
function ListRow({ e, current, onPick }: { e: SbEntry; current: boolean; onPick: (e: SbEntry) => void }) {
  return (
    <li class="leaf-row" data-st={rowState(e)}>
      <button type="button" class="leaf-hit" title={entryHint(e)} aria-current={current ? "true" : undefined} onClick={() => onPick(e)}>
        <Mark kind={markOf(e.kind)} />
        <span class="leaf-lb">{e.title}</span>
        {e.kind === "chat" && entrySub(e) && <em class="leaf-hint">{entrySub(e)}</em>}
        <RowRun e={e} />
      </button>
      <TabCloseButton entry={e} class="leaf-x" size={11} />
    </li>
  );
}

/** An app row: the sidebar's app button (open, drag to a pane, context menu), ticked while the app is open. */
function AppRow({ entry, onPick }: { entry: ChromeApp; onPick: () => void }) {
  const { app, open, current, working } = entry;
  const { props, menu } = useAppButton(app);
  const needs = attention(app.id);
  const label = appStatusLabel(entry, needs);
  const click = props.onClick;
  return (
    <li class="leaf-row" data-st={working ? "working" : needs ? "new" : undefined}>
      <button type="button" class="leaf-hit" aria-label={label} title={label} aria-current={current ? "true" : undefined}
        data-open={open ? "" : undefined} {...props}
        onClick={(e) => { click?.(e); onPick(); }}>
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

  const { currentKey, activate, globalLists, ownLists, adds, apps, name, context, palette } = useFrameLists();

  useIndicator(run, noMark, '.leaf-hit[aria-current="true"]', currentKey, { axis: "y", scrollMargin: SCROLL_MARGIN });
  useScrollFade(run, [], { observeMutations: true });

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

  const focusOut = useDismissLayer(open, {
    container: nav,
    opener: strip,
    extraInside: strip,
    ignoreInertLayers: true,
    onStage: () => send({ type: "stage" }),
    onEscape: (handled) => send({ type: "escape", handled }),
    onFocusOut: (inside) => send({ type: "focusout", inside }),
  });

  const pick = (e: SbEntry) => { send({ type: "pick" }); void activate(e); };
  const section = (l: ChromeList) => (
    <ListSection key={l.kind} list={l} currentKey={currentKey} add={adds.get(l.kind) ?? null} onPick={pick} />
  );

  return (
    <>
      <div class="leaf-strip" data-window-drag="" {...trafficProps()}>
        <button ref={strip} type="button" class="frame-hit leaf-ib leaf-cover" aria-expanded={open} aria-controls={leafId}
          aria-label={open ? "Close the list of everything open" : "Open the list of everything open"} title={open ? "Close the list of everything open" : "Open the list of everything open"} onClick={() => send({ type: "toggle" })}>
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

export function LeafPaneHead({ item, focusedPane, multi, onPointerDown }: PaneHeadProps) {
  const app = itemTitle(item).app;
  const view = viewTitle(item);
  const title = view || app;
  const split = useSplit();
  const kind = paneKind(item.appId);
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
          {focusedPane && <WorkingStatusPill item={item} class="leaf-status" marker={<i class="leaf-scrawl" aria-hidden="true" />} />}
          <SplitButton split={split} class="frame-hit leaf-ib" size={18} stroke={1.6} />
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
