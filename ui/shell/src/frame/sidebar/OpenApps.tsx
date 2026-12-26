// The apps you have open, one row each, so going back to one is a press and never a trip through the launcher (state/openApps.ts;
// docs/design/open-apps.md). In the Browser layout a row also holds its app's items: the apps on screen are opened out, the others
// are one line with how many they hold, and a press on the triangle looks inside without leaving the app in front (Arc.tsx). The
// other layouts sort items by time or group, so there the rows stand alone, above the list. The rows keep the order the apps were
// opened in; a press shows the app as it was left, Alt- or Shift-press beside the one in front, and a drag carries it to a pane.
// Above a list, more apps than the window has room for as rows stand side by side as icons, so the list keeps its room; a button on
// the heading shows their names again, and that choice is kept on this device.
import "./openApps.css";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { AppIcon, gridStep, Icon, MenuItem, MenuSep, Popover, RollingTally, shortcutTitle, useListMotion, useScrollEdges } from "@mini/kit";
import { api, type ShellApp } from "../../api/client";
import { categoryIcon } from "../../state/launcher";
import { AGENT_APP } from "../../state/labs";
import { canSwitch, closeOpenApp, closeOpenApps, idleApps, openRows, wireOpenApps, type OpenRow } from "../../state/openApps";
import { rowsAbove, splitOpen } from "../../state/openAppsModel";
import { appRuns, folded, setFolds, toggleFold } from "../../state/sidebar";
import { shellStageMode } from "../../state/stageMode";
import type { RunPhase } from "../../state/agentRow";
import { appById, isRuntimeWindow, winH } from "../../state/store";
import { SWITCH_APPS } from "../../state/shortcutsModel";
import { keyShown } from "../../state/shortcuts";
import { openSwitcher } from "../../state/switcher";
import { useAppButton } from "./appButton";
import { sidebarCreate } from "./commands";
import { newLabel } from "../../state/teamWrites";
import { isRowMenuKey } from "../palette/pins";
import { ARROW_LISTS, focusStop, stopsOf } from "./listStops";
import { PHASE_WORDS, RunMark } from "./RunMark";
import { EarlierFold, SectionHead, onListKey, useOpen } from "./rows";
import { scrollToShow } from "./useFrontReveal";

/** The section's key in the folded set, and its "More" row's. */
export const OPEN_SECTION = "openapps";
const MORE = "openapps:more";
/** The person asked for the names of many open apps, in the same set. */
const NAMES = "openapps:names";
/** Below this window height the rows above a list take less of it. */
const SHORT = 640;
/** Above a list the rows leave the room to the list: fewer show before "More" than in the Browser layout, where they are the list. */
const ABOVE = 5;

/**
 * Whether an app's items show. On screen they do until the person folds them; off screen they do not until the person opens them,
 * and then they stay open until folded again.
 */
const itemsOpen = (r: OpenRow): boolean => (r.shown ? !folded.value.has(`app:${r.appId}`) : folded.value.has(`open:app:${r.appId}`));
/**
 * Show or fold an app's items. Folding an app on screen also lets go of having looked inside while it was away, and looking inside
 * lets go of an earlier fold, so what the person last did holds wherever the app is next.
 */
const showItems = (r: OpenRow, open: boolean): void =>
  setFolds(r.shown ? { [`app:${r.appId}`]: !open, ...(open ? {} : { [`open:app:${r.appId}`]: false }) } : { [`open:app:${r.appId}`]: open, ...(open ? { [`app:${r.appId}`]: false } : {}) });

/** How long an app that starts may be without the rows it had. */
const STARTS_MS = 1500;

/** What an open app holds in the Browser layout: how many rows, whether one of them is the selected one, and the rows. */
export interface AppItems { count: number; /** One of them waits for the person or has something new. */ calls?: boolean; /** The most pressing run among them. */ run?: RunPhase | null; selected: boolean; noun: string; body: () => ComponentChildren }

/**
 * An app's rows, in a box of their own that gives up its height first: with sixty tabs it scrolls inside, and the rows of the other
 * open apps stay in view above and below it. `--rows` is how many it draws, so a short list never keeps room it does not use.
 */
function AppItemRows({ appId, children }: { appId: string; children: ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { box.current?.style.setProperty("--rows", String(box.current.childElementCount)); });
  useScrollEdges(box, appId);
  return <div ref={box} class="sb-appitems mini-scroll-fade">{children}</div>;
}

/** The one mark an app's row carries: how its work stands, or a dot for something new. What an open list shows on its own rows is not said twice. */
type AppMark = RunPhase | "new";
function markOf(r: OpenRow, items?: AppItems, open = false): AppMark | null {
  const run = open ? null : (items ? items.run : appRuns.value.get(r.appId)) ?? null;
  if (run === "needs" || (!r.front && r.asks && !(open && items?.run === "needs"))) return "needs";
  if (!open && (r.working || run === "working")) return "working";
  if (run === "stopped") return "stopped";
  return !r.front && !r.working && ((r.calls && !r.asks) || (!open && !!items?.calls)) ? "new" : null;
}
const Mark = ({ m, r }: { m: AppMark; r: OpenRow }) => (m === "new" ? <span class="sb-dot" aria-hidden="true" /> : <RunMark phase={m} agent={r.appId === AGENT_APP} />);
/** What an open app is doing, for its name: heard, where the eye has the mark. */
const states = (r: OpenRow, m: AppMark | null): string[] => [r.front ? "in front" : r.shown ? "on screen" : "", m === "new" ? "needs attention" : m ? PHASE_WORDS[m] : r.working ? PHASE_WORDS.working : ""].filter(Boolean);
const hint = (r: OpenRow): string => (r.title ? `${r.name}\n${r.title}` : r.name);

/** A middle press closes the app, on its row as on its icon, the way it closes a tab. */
const closeOnMiddle = (r: OpenRow) => (e: MouseEvent) => { if (e.button === 1) { e.preventDefault(); closeOpenApp(r.appId); } };

function Row({ r, a, items, above }: { r: OpenRow; a: ShellApp; items?: AppItems; /** A switch above the list, whose own selected row is the current one. */ above?: boolean }) {
  const btn = useAppButton(a);
  const create = newLabel(a);
  const has = !!items?.count;
  const open = has && itemsOpen(r);
  // The line that is selected is the item when it is in sight, else the app.
  const sel = r.front && !(open && items?.selected);
  const mark = markOf(r, items, open);
  const count = has && !open ? items?.count ?? 0 : 0;
  const label = [
    r.name, !open && r.title, count ? `${count} ${count === 1 ? items?.noun : `${items?.noun}s`}` : "",
    ...states(r, mark),
  ].filter(Boolean).join(", ");
  // A press anywhere on the row. An app that is not in front comes to the front with its list open; on the app in front, the press
  // folds the list and the next one opens it. With Alt or Shift, and for an app with no list, the button does what it always does.
  // An app that starts takes its rows back for a moment before it lists them again: a press in that moment still counts.
  const listed = useRef(false);
  useEffect(() => {
    if (has) { listed.current = true; return; }
    const t = setTimeout(() => { listed.current = false; }, STARTS_MS);
    return () => clearTimeout(t);
  }, [has]);
  const here = has && r.front && shellStageMode.value !== "launcher-strip";
  const came = useRef(false);
  const press: typeof btn.props.onClick = (e) => {
    if ((has || listed.current) && !e.altKey && !e.shiftKey) {
      // The second press of a double click that brought the app here is not a press on the app in front.
      if (e.detail > 1 && came.current) return;
      const inFront = here || (!has && r.front);
      came.current = !inFront;
      if (inFront) { showItems(r, !itemsOpen(r)); return; }
      setFolds({ [`app:${r.appId}`]: false }); // its list is open where it is going: on screen
    }
    btn.props.onClick(e);
  };
  return (
    <>
      <div class={`sb-item sb-openapp${sel ? " sel" : ""}`} data-rest-scope="" data-open-app={r.appId} data-flip-key={`app:${r.appId}`} data-front={r.front ? "" : undefined} data-create={create && !count ? "" : undefined}>
        {has && (
          <button type="button" class="sb-disc" aria-label={open ? `Fold ${r.name}` : `Unfold ${r.name}`} title={open ? "Fold" : "Unfold"} aria-expanded={open} onClick={() => showItems(r, !open)}>
            <Icon name="right" size={10} style={{ transform: open ? "rotate(90deg)" : undefined }} />
          </button>
        )}
        <button type="button" class="sb-r" aria-label={label} {...(above ? { "aria-pressed": r.front } : { "aria-current": sel ? "true" as const : undefined })} aria-expanded={here ? open : undefined} title={hint(r)} {...btn.props} onClick={press} onAuxClick={closeOnMiddle(r)}>
          <AppIcon src={api.iconUrl(r.appId)} size={16} fallback={categoryIcon(a)} />
          <span class="t" dir="auto">{r.name}</span>
          {!open && r.title && <span class="sb-sub"><span dir="auto">{r.title}</span></span>}
          <span class="sb-right">
            {mark && <Mark m={mark} r={r} />}
            {count > 0 && <RollingTally class="sb-meta num" value={count} />}
          </span>
        </button>
        <span class="sb-hov">
          {create && <button type="button" class="sb-x" data-rest={r.front && !count ? undefined : "hover"} aria-label={create} title={create} onClick={() => void sidebarCreate(r.appId)}><Icon name="plus" size={12} /></button>}
          <button type="button" class="sb-x sb-close" data-rest="hover" aria-label={`Close ${r.name}`} title={`Close ${r.name}`} onClick={() => closeOpenApp(r.appId)}><Icon name="x" size={12} /></button>
        </span>
        {btn.menu}
      </div>
      {open && <AppItemRows appId={r.appId}>{items?.body()}</AppItemRows>}
    </>
  );
}

/** An open app as an icon. Its menu (right click, the menu key) has what a row's buttons do; a middle press closes it, as it does a tab. */
function Tile({ r, a }: { r: OpenRow; a: ShellApp }) {
  const btn = useAppButton(a);
  const mark = markOf(r);
  return (
    <div class="sb-item sb-openapp sb-opentile" data-open-app={r.appId} data-flip-key={`app:${r.appId}`} data-front={r.front ? "" : undefined} data-shown={r.shown ? "" : undefined}>
      <button type="button" class="sb-r" aria-label={[r.name, ...states(r, mark)].join(", ")} aria-pressed={r.front} title={hint(r)} {...btn.props}
        onAuxClick={closeOnMiddle(r)}>
        <AppIcon src={api.iconUrl(r.appId)} size={22} fallback={categoryIcon(a)} />
        {mark && <span class="sb-opentile-mark"><Mark m={mark} r={r} /></span>}
      </button>
      {btn.menu}
    </div>
  );
}

/** The arrows among the icons go by what is beside, above and below; past the first or the last line they go on as in any list. */
function onTileKey(ev: KeyboardEvent): void {
  const at = ev.target instanceof HTMLElement ? ev.target.closest<HTMLElement>(".sb-opentile .sb-r") : null;
  const box = at?.closest(".sb-opentiles");
  if (at && box && !ev.defaultPrevented && !ev.altKey && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey && !ev.isComposing) {
    const tiles = [...box.querySelectorAll<HTMLElement>(".sb-r")];
    const from = tiles.indexOf(at);
    const to = gridStep(ev.key, from, tiles.length, { rects: tiles.map((t) => t.getBoundingClientRect()), rtl: getComputedStyle(box).direction === "rtl" });
    if (to !== null && to !== from) { ev.preventDefault(); focusStop(tiles[to]); return; }
    if (ev.key === "ArrowUp" || ev.key === "ArrowDown") {
      const stops = stopsOf(at.closest(".sidebar") ?? document, ARROW_LISTS);
      const next = ev.key === "ArrowUp" ? stops[stops.indexOf(tiles[0] as HTMLElement) - 1] : stops[stops.indexOf(tiles[tiles.length - 1] as HTMLElement) + 1];
      ev.preventDefault();
      focusStop(next);
      return;
    }
  }
  onListKey(ev);
}

/** The rows, with the ones left alone longest behind "More" when there are many. `itemsOf` gives an app's items (Browser layout). */
export function OpenAppRows({ itemsOf, max }: { itemsOf?: (appId: string) => AppItems | undefined; max?: number }) {
  useEffect(() => { wireOpenApps(); }, []);
  const moreOpen = useOpen(MORE, false);
  const { shown, more } = splitOpen(openRows.value, (r) => r.shown || r.calls || r.working, max);
  const row = (r: OpenRow) => {
    const a = appById.value.get(r.appId);
    return a && <Row key={r.appId} r={r} a={a} items={itemsOf?.(r.appId)} above={!itemsOf} />;
  };
  return (
    <>
      {shown.map(row)}
      {more.length > 0 && <EarlierFold label="More" count={more.length} noun="app" open={moreOpen} onToggle={() => toggleFold(`open:${MORE}`)}>{more.map(row)}</EarlierFold>}
    </>
  );
}

/**
 * The section's heading. Its menu (right press, the menu key, or the ⋯ that shows under the pointer) closes every app that is out of
 * sight in one go, with one Undo; one app is closed from its own row.
 */
export function OpenAppsHead({ count, names }: { count?: number; /** Above a list, with more apps than fit as rows: the way to the other look. */ names?: { on: boolean; flip: () => void } }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const idle = idleApps.value;
  const open = useOpen(OPEN_SECTION);
  const way = names ? (names.on ? "Show icons only" : "Show names") : "";
  const run = (act: () => unknown) => () => { setAt(null); act(); };
  const switchKey = keyShown(SWITCH_APPS);
  return (
    <div class="sb-openhead" data-rest-scope="" onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setAt({ x: e.clientX, y: e.clientY }); }}
      onKeyDown={(e) => { if (!isRowMenuKey(e)) return; e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); setAt({ x: r.left + 8, y: r.bottom }); }}>
      <SectionHead id={OPEN_SECTION} title="Open apps" count={count}>
        {canSwitch.value && !isRuntimeWindow && <button type="button" class="sb-ib sb-openswitch" data-rest="hover" aria-label="Switch apps" title={switchKey ? shortcutTitle("Switch apps", switchKey) : "Switch apps"} aria-haspopup="dialog" onClick={() => openSwitcher()}><Icon name="layers" size={13} /></button>}
        {idle.length > 1 && <button type="button" class="sb-ib sb-openmore" data-rest="hover" aria-label="More for open apps" title="More" aria-haspopup="menu" aria-expanded={!!at}
          onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt({ x: r.left, y: r.bottom + 4 }); }}><Icon name="more" size={13} /></button>}
        {names && <button type="button" class="sb-ib sb-openways" data-rest="hover" aria-label={way} title={way} onClick={names.flip}><Icon name={names.on ? "grid" : "list"} size={13} /></button>}
      </SectionHead>
      {at && (
        <Popover x={at.x} y={at.y} width={248} onClose={() => setAt(null)} label="Open apps">
          <MenuItem icon={open ? "up" : "down"} onClick={run(() => toggleFold(OPEN_SECTION))}>{open ? "Collapse" : "Expand"}</MenuItem>
          {names && <MenuItem icon={names.on ? "grid" : "list"} onClick={run(names.flip)}>{way}</MenuItem>}
          {idle.length > 0 && <><MenuSep /><MenuItem icon="x" onClick={run(() => closeOpenApps(idleApps.peek()))}>{idle.length === 1 ? "Close the app not on screen" : `Close the ${idle.length} apps not on screen`}</MenuItem></>}
        </Popover>
      )}
    </div>
  );
}

/** The rows above a list, for the layouts that sort items their own way. Nothing at all while there is nowhere to switch to. */
export function OpenAppsAbove() {
  useEffect(() => { wireOpenApps(); }, []);
  return canSwitch.value ? <AboveRows /> : null;
}

function AboveRows() {
  const open = useOpen(OPEN_SECTION);
  const names = useOpen(NAMES, false);
  const box = useRef<HTMLElement>(null);
  const rows = openRows.value;
  const front = rows.find((r) => r.front)?.appId;
  const many = rows.length > rowsAbove(winH.value);
  const tiles = many && !names;
  // The box gives up height to the list and the widgets (openApps.css), so it says how many rows it draws (of icons, how many lines)
  // and, once it scrolls, keeps the app in front in sight.
  useLayoutEffect(() => {
    const items = [...(box.current?.querySelectorAll<HTMLElement>(".sb-item") ?? [])];
    box.current?.style.setProperty("--rows", String(tiles ? new Set(items.map((el) => el.offsetTop)).size : items.length));
  });
  useScrollEdges(box, rows.length);
  // An app that opens settles into its place and one that closes fades where it stood; the list under them follows (kit listMotion.ts).
  useListMotion(box, rows.map((r) => `app:${r.appId}`), { selector: ".sb-openapp[data-flip-key]" });
  useLayoutEffect(() => {
    const el = box.current, row = el?.querySelector(".sb-openapp[data-front]");
    if (!el || !row) return;
    const r = row.getBoundingClientRect(), b = el.getBoundingClientRect();
    el.scrollTop += scrollToShow({ top: r.top, bottom: r.bottom }, { top: b.top, bottom: b.bottom });
  }, [front, open, tiles, winH.value]);
  return (
    <nav ref={box} class="sb-openapps mini-scroll-fade" aria-label="Open apps" data-mini-region="shell.sidebar.openapps" data-mini-region-label="Open apps" data-rest-scope="" onKeyDown={onTileKey}>
      <OpenAppsHead count={open && !tiles ? undefined : rows.length} names={open && many ? { on: !tiles, flip: () => toggleFold(`open:${NAMES}`) } : undefined} />
      {open && (tiles
        ? <div class="sb-opentiles">{rows.map((r) => { const a = appById.value.get(r.appId); return a && <Tile key={r.appId} r={r} a={a} />; })}</div>
        : <OpenAppRows max={winH.value < SHORT ? 3 : ABOVE} />)}
    </nav>
  );
}
