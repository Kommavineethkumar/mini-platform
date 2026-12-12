// Wall, the frame of the Shapes pack (ui/mock/designs/shapes.*): an ultramarine wall with one sheet of paper on it. The wall
// holds where you can go: a grid of app shapes, then the lists as pills, then you. The paper is the stage, inset from the
// window's top, right and bottom with round corners (frames.css's --frame-inset/--frame-radius). Every app wears a shape
// (./shapes.tsx) and every row wears its app's; three colours carry meaning: ultramarine is you, coral the Agent (or any app)
// working, butter something new. At the narrow width the wall is a 64px rail of shapes with no drawer: names become tooltips.
// Styles: wall.css, all under :root[data-frame="wall"].
import { useEffect, useRef } from "preact/hooks";
import { AppIcon, Icon, formatShortcut } from "@mini/kit";
import { api } from "../../../api/client";
import { keyOf, type SbEntry } from "../../../state/sidebarModel";
import { categoryIcon, openApp } from "../../../state/launcher";
import { apps as installed, focused, itemTitle } from "../../../state/store";
import { UpdateButton } from "../../UpdateButton";
import { WindowCaption } from "../../WindowCaption";
import { AccountMenuButton, attention, closeEntry, MoreActionsButton, openPalette, trafficProps, useAppButton, useNewActionOf, useSplit } from "../actions";
import { FrameMenuButton } from "../FrameMenu";
import { FrameField } from "../FrameField";
import { InboxButton } from "../../Inbox";
import { useIndicator } from "../indicator";
import { focusedRows, frameApps, frameContextName, frameLists, frameUserName, rowState, viewTitle, type ChromeApp, type ChromeList } from "../model";
import type { FrameDef, PaneHeadProps } from "../registry";
import { useOptimisticCurrent } from "../useCurrent";
import { Shape, shapesOf, type ShapeName } from "./shapes";

const AGENT = "dev.mini.agent";
const BROWSER = "dev.mini.browser";
// The current row keeps this much room above and below it when the lists scroll to show it.
const SCROLL_MARGIN = 28;
// Tabs and chats are shown for every app; the focused app's own lists come after them, where the mock's Bookmarks stand.
const GLOBAL_KINDS = new Set<SbEntry["kind"]>(["tab", "chat"]);

/** Every installed app's shape, by its place in the store's list, so a shape stays with its app whatever is enabled or open. */
function useShapeOf(): (appId: string | undefined) => ShapeName {
  return shapesOf(installed.value.map((a) => a.id));
}

/** An app cell: the sidebar's app button (open, drag to a pane, context menu) drawn as its shape with its icon on it. */
function AppCell({ entry, shape }: { entry: ChromeApp; shape: ShapeName }) {
  const { app, open, current, working } = entry;
  const { props, menu } = useAppButton(app);
  const needs = attention(app.id);
  const label = `${app.manifest.name}${open ? ", open" : ""}${working ? ", working" : needs ? ", needs attention" : ""}`;
  return (
    <li class="wall-cell">
      <button type="button" class="wall-app" aria-label={label} title={label} aria-current={current ? "true" : undefined}
        data-open={open ? "" : undefined} data-working={working ? "" : undefined} data-new={!working && needs ? "" : undefined} {...props}>
        <Shape name={shape} />
        <span class="wall-ic"><AppIcon src={api.iconUrl(app.id)} size={15} fallback={categoryIcon(app)} /></span>
      </button>
      <UpdateButton appId={app.id} class="wall-upd" />
      {menu}
    </li>
  );
}

/** A list's row: a pill led by its app's shape, which activates the entry; a tab also has a close button. */
function ListRow({ e, shape, current, onPick }: { e: SbEntry; shape: ShapeName; current: boolean; onPick: (e: SbEntry) => void }) {
  const hint = e.subtitle ? `${e.title}, ${e.subtitle}` : e.title;
  return (
    <li class="wall-row" data-st={rowState(e)}>
      <button type="button" class="wall-hit" aria-label={hint} title={hint} aria-current={current ? "true" : undefined} onClick={() => onPick(e)}>
        <Shape name={shape} />
        <span class="wall-lb">{e.title}</span>
        {e.kind === "chat" && e.subtitle && <em class="wall-hint">{e.subtitle}</em>}
      </button>
      {e.kind === "tab" && (
        <button type="button" class="frame-hit wall-x" aria-label={`Close ${e.title}`} title="Close tab" onClick={() => void closeEntry(e)}>
          <Icon name="x" size={12} stroke={2} />
        </button>
      )}
    </li>
  );
}

/** A list section: its heading, with the owning app's "new" action as "+" on the first list holding that app's rows. */
function ListSection({ list, shapeOf, currentKey, add, onPick }: {
  list: ChromeList; shapeOf: (appId: string | undefined) => ShapeName; currentKey: string | null;
  add: { label: string; press: () => void } | null; onPick: (e: SbEntry) => void;
}) {
  return (
    <section class="wall-sec" data-kind={list.kind}>
      <h3 class="wall-h">
        <span>{list.title}</span>
        {add && (
          <button type="button" class="frame-hit wall-add" aria-label={add.label} title={add.label} onClick={add.press}>
            <Icon name="plus" size={16} stroke={2} />
          </button>
        )}
      </h3>
      <ul aria-label={list.title}>
        {list.entries.map((e) => (
          <ListRow key={keyOf(e)} e={e} shape={shapeOf(e.appId)} current={keyOf(e) === currentKey} onPick={onPick} />
        ))}
      </ul>
    </section>
  );
}

function Wall() {
  const run = useRef<HTMLDivElement>(null);
  const noMark = useRef<HTMLElement>(null);
  const shapeOf = useShapeOf();

  const f = focused.value;
  const appId = f?.appId ?? null;
  const lists = frameLists.value;
  const rows = focusedRows(lists, appId);
  const { currentKey, activate } = useOptimisticCurrent(rows, appId);
  const globalLists = lists.filter((l) => GLOBAL_KINDS.has(l.kind));
  const ownLists = lists.filter((l) => !GLOBAL_KINDS.has(l.kind));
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

  // No sliding mark (the current row is a white pill); the hook only scrolls the current row into view when it changes.
  // The list scrolls with no scrollbar (as in the mock). When rows run past the footer, its lower edge fades so the cut
  // reads as "more below" rather than a row sliced in half (SHAPES-8).
  useEffect(() => {
    const el = run.current;
    if (!el) return;
    const sync = () => { el.dataset.more = String(el.scrollTop + el.clientHeight < el.scrollHeight - 1); };
    sync();
    el.addEventListener("scroll", sync, { passive: true });
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    for (const c of el.children) ro.observe(c);
    return () => { el.removeEventListener("scroll", sync); ro.disconnect(); };
  }, []);
  useIndicator(run, noMark, '.wall-hit[aria-current="true"]', currentKey, { axis: "y", scrollMargin: SCROLL_MARGIN });

  // The apps scroll in their own box when they outnumber the room (one column at the narrow width, 44px a cell): the lists and the
  // footer keep their place instead of being pushed out of the window, and the cells stay below the window buttons. The same
  // fade marks the cut; the current app is brought into view without moving anything but this box.
  const appsBox = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const el = appsBox.current;
    if (!el) return;
    const sync = () => { el.dataset.more = String(el.scrollTop + el.clientHeight < el.scrollHeight - 1); };
    sync();
    el.addEventListener("scroll", sync, { passive: true });
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => { el.removeEventListener("scroll", sync); ro.disconnect(); };
  }, []);
  useEffect(() => {
    const box = appsBox.current;
    const cell = box?.querySelector<HTMLElement>('.wall-app[aria-current="true"]');
    if (!box || !cell) return;
    const b = box.getBoundingClientRect(), c = cell.getBoundingClientRect();
    if (c.top < b.top) box.scrollTop += c.top - b.top;
    else if (c.bottom > b.bottom) box.scrollTop += c.bottom - b.bottom;
  }, [appId]);

  const pick = (e: SbEntry) => void activate(e);
  const section = (l: ChromeList) => (
    <ListSection key={l.kind} list={l} shapeOf={shapeOf} currentKey={currentKey} add={adds.get(l.kind) ?? null} onPick={pick} />
  );

  return (
    <nav class="wall" data-window-drag="" {...trafficProps()} aria-label="Apps and lists" data-mini-region="shell.sidebar" data-mini-region-label="Apps">
      <ul ref={appsBox} class="wall-apps" aria-label="Apps">
        {apps.map((a) => <AppCell key={a.app.id} entry={a} shape={shapeOf(a.app.id)} />)}
      </ul>
      <div ref={run} class="wall-run">
        {globalLists.map(section)}
        {ownLists.map(section)}
      </div>
      <div class="wall-foot">
        <AccountMenuButton class="frame-hit wall-me" label={`${name}${context ? `, ${context}` : ""}. Account and organisation`} title={name}>
          <span class="wall-av" aria-hidden="true">{name.trim().charAt(0).toUpperCase() || "?"}</span>
          <span class="wall-who">
            <span class="wall-lb">{name}</span>
            {context && <span class="wall-ctx">{context}</span>}
          </span>
        </AccountMenuButton>
        <InboxButton class="frame-hit wall-bell" size={16} stroke={1.6} />
        <FrameMenuButton class="frame-hit wall-bell"><Icon name="layers" size={16} stroke={1.6} /></FrameMenuButton>
        <button type="button" class="frame-hit wall-key" aria-label="Search everything" title={`Search everything (${palette})`} onClick={openPalette}>
          <kbd>{palette}</kbd>
        </button>
      </div>
    </nav>
  );
}

export function WallChrome() {
  return <><Wall /><WindowCaption /></>;
}

// ───────────── a pane head: the app's shape and the title, the tools, and Browser's field as a pill ─────────────

/**
 * "<App> is working" as the mock's status pill while the pane's app has a working island entry, for any app, and never inside
 * the Agent's own pane, which shows its own work.
 */
function WorkingStatus({ item }: { item: PaneHeadProps["item"] }) {
  const entry = frameApps.value.find((a) => a.app.id === item.appId);
  if (!entry?.working || item.appId === AGENT) return null;
  const label = `${entry.app.manifest.name} is working`;
  return (
    <button type="button" class="frame-hit wall-status" aria-label={label} title={label} onClick={() => openApp(entry.app)}>
      <Shape name="clover" class="wall-sh wall-spin" /><span>{label}</span>
    </button>
  );
}

export function WallPaneHead({ item, focusedPane, multi, onPointerDown }: PaneHeadProps) {
  const shapeOf = useShapeOf();
  const app = itemTitle(item).app;
  const title = viewTitle(item) || app;
  const split = useSplit();
  const kind = item.appId === BROWSER ? "browser" : item.appId === AGENT ? "agent" : "app";
  const working = frameApps.value.find((a) => a.app.id === item.appId)?.working ?? false;
  return (
    <div class="wall-head" data-app={kind} data-working={working ? "" : undefined} data-aside={multi && !focusedPane ? "" : undefined} onPointerDown={onPointerDown}
      title="Drag to move this view" data-mini-region="shell.pane-header" data-mini-region-label="Pane header">
      {/* The head is the container its width is measured on; this row is what wraps when the pane is narrow. */}
      <div class="wall-top">
        <h2 class="wall-ttl">
          <Shape name={shapeOf(item.appId)} />
          <span>{title}</span>
        </h2>
        {/* The Agent draws its own composer at the foot of its view, so its head has no field. */}
        {kind !== "agent" && <FrameField item={item} class="wall-field" />}
        <div class="wall-tools">
          {focusedPane && <WorkingStatus item={item} />}
          {split && (
            <button type="button" class="frame-hit wall-ib" aria-label={split.label} title={split.label} aria-pressed={split.on} onClick={split.press}>
              <Icon name="split" size={18} stroke={1.6} />
            </button>
          )}
          <MoreActionsButton class="frame-hit wall-ib">
            <Icon name="more" size={18} stroke={1.6} />
          </MoreActionsButton>
        </div>
      </div>
    </div>
  );
}

export const wall: FrameDef = { id: "wall", Chrome: WallChrome, PaneHead: WallPaneHead, field: "pane" };
