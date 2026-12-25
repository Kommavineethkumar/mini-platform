// Wall, the frame of the Shapes pack (ui/mock/designs/shapes.*): an ultramarine wall with one sheet of paper on it. The wall
// holds where you can go: a grid of app shapes, then the lists as pills, then you. The paper is the stage, inset from the
// window's top, right and bottom with round corners (frames.css's --frame-inset/--frame-radius). Every app wears a shape
// (./shapes.tsx) and every row wears its app's; three colours carry meaning: ultramarine is you, coral the Agent (or any app)
// working, butter something new. At the narrow width the wall is a 64px rail of shapes with no drawer: names become tooltips.
// Styles: wall.css, all under :root[data-frame="wall"].
import { useEffect, useRef } from "preact/hooks";
import { AppIcon, Icon } from "@mini/kit";
import { api } from "../../../api/client";
import { keyOf, type SbEntry } from "../../../state/sidebarModel";
import { categoryIcon } from "../../../state/launcher";
import { apps as installed, itemTitle } from "../../../state/store";
import { UpdateButton } from "../../UpdateButton";
import { WindowCaption } from "../../WindowCaption";
import { AccountMenuButton, attention, MoreActionsButton, openPalette, trafficProps, useAppButton, useSplit } from "../actions";
import { FrameMenuButton } from "../FrameMenu";
import { FrameField } from "../FrameField";
import { InboxButton } from "../../Inbox";
import { useIndicator } from "../indicator";
import { frameApps, rowState, viewTitle, type ChromeApp, type ChromeList } from "../model";
import type { FrameDef, PaneHeadProps } from "../registry";
import {
  appStatusLabel,
  RowRun,
  entryHint,
  entrySub,
  paneKind,
  SCROLL_MARGIN,
  SplitButton,
  TabCloseButton,
  useFrameLists,
  useScrollMore,
  WorkingStatusPill,
} from "../shared";
import { Shape, shapesOf, type ShapeName } from "./shapes";

/** Every installed app's shape, by its place in the store's list, so a shape stays with its app whatever is enabled or open. */
function useShapeOf(): (appId: string | undefined) => ShapeName {
  return shapesOf(installed.value.map((a) => a.id));
}

/** An app cell: the sidebar's app button (open, drag to a pane, context menu) drawn as its shape with its icon on it. */
function AppCell({ entry, shape }: { entry: ChromeApp; shape: ShapeName }) {
  const { app, open, current, working } = entry;
  const { props, menu } = useAppButton(app);
  const needs = attention(app.id);
  const label = appStatusLabel(entry, needs);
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
  const hint = entryHint(e);
  return (
    <li class="wall-row" data-st={rowState(e)}>
      <button type="button" class="wall-hit" aria-label={hint} title={hint} aria-current={current ? "true" : undefined} onClick={() => onPick(e)}>
        <Shape name={shape} />
        <span class="wall-lb">{e.title}</span>
        {e.kind === "chat" && entrySub(e) && <em class="wall-hint">{entrySub(e)}</em>}
        <RowRun e={e} />
      </button>
      <TabCloseButton entry={e} class="wall-x" size={12} />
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
  const { appId, currentKey, activate, globalLists, ownLists, adds, apps, name, context, palette } = useFrameLists();

  // No sliding mark (the current row is a white pill); the hook only scrolls the current row into view when it changes.
  useScrollMore(run, [], "string", true);
  useIndicator(run, noMark, '.wall-hit[aria-current="true"]', currentKey, { axis: "y", scrollMargin: SCROLL_MARGIN });

  const appsBox = useRef<HTMLUListElement>(null);
  useScrollMore(appsBox, [], "string", false);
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

export function WallPaneHead({ item, focusedPane, multi, onPointerDown }: PaneHeadProps) {
  const shapeOf = useShapeOf();
  const app = itemTitle(item).app;
  const title = viewTitle(item) || app;
  const split = useSplit();
  const kind = paneKind(item.appId);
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
          {focusedPane && <WorkingStatusPill item={item} class="wall-status" marker={<Shape name="clover" class="wall-sh wall-spin" />} />}
          <SplitButton split={split} class="frame-hit wall-ib" size={18} stroke={1.6} />
          <MoreActionsButton class="frame-hit wall-ib">
            <Icon name="more" size={18} stroke={1.6} />
          </MoreActionsButton>
        </div>
      </div>
    </div>
  );
}

export const wall: FrameDef = { id: "wall", Chrome: WallChrome, PaneHead: WallPaneHead, field: "pane" };
