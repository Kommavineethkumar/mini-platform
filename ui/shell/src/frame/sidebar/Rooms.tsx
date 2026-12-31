// Rooms layout (docs/design/mini-vision/ROOMS-SPEC.md): the sidebar as a set of rooms, each a saved arrangement of panes
// drawn as a tiny copy of the screen. The room you are in sits on top as a big miniature you can focus, resize and drop
// on; the other rooms are rows with a small miniature, one click from being back on screen exactly as you left them.
// Under the rooms: what the current room holds, then the tabs in no room ("Not in a room"; the spec and the code call it
// the hallway). The model is state/rooms.ts, the
// store state/roomsStore.ts, the miniature Miniature.tsx. Styles: rooms.css.
import "./rooms.css";
import { Fragment } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, RollingTally, MenuItem, MenuSep, Popover, agoInline } from "@mini/kit";
import { CORE, type Mode } from "../../state/layout";
import { pageTitle } from "../../state/pages";
import { labKin, labLanes } from "../../state/labs";
import { lanesPeek, paneLanesMode, setPaneLanes, showsLanes, toggleLanes, togglePeek } from "../../state/lanesStore";
import { paneLaneName, paneLanes, zipLanes } from "../../state/paneLanes";
import { hallway, kinGraph, kinName, kinLabel, kinMarkLabel, kinRelLabel, kinThreadListed, paneKeyOf, panesShowing, roomFromArrangement, roomRows, LIST_ROWS, type KinGraph, type KinRelative, type PaneKey, type Room } from "../../state/rooms";
import {
  acceptSuggestion, armRooms, currentRoom, deleteRoomWithUndo, dismissRoomSuggestion, enterRoom, hideKin, kinShown, leaveRoom, moveEntryToHallway, moveEntryToRoom, placeRoom, renameRoomTo,
  hiddenKinKeys, kinSeenNames, placeRooms, roomEntries, roomFromStack, roomLayoutEntries, rooms, roomsFlat, saveAsRoom, setKinAll, setRoomsFlat, kinShowsAll, suggestion, toggleKin, unplaceRoom,
} from "../../state/roomsStore";
import { allTabs, NO_ROOM, NO_ROOM_NOW, staysWords, todayStrips, type StaySpan } from "../../state/roomsToday";
import { placeInView } from "../../state/drift";
import { driftSort } from "../../state/driftStore";
import { DriftToggle, useDriftMotion, useDriftOrder } from "./DriftOrder";
import { appName, folded, now as sidebarNow, toggleFold } from "../../state/sidebar";
import { keyOf, laterOf, pilesOf, presentFlat, type SbEntry } from "../../state/sidebarModel";
import type { PaneName } from "../../state/threadModel";
import { activeWorkspaceId, focusedId, layout, maxPanes, peerWindows } from "../../state/store";
import { sidebarCommand } from "./commands";
import { endDrag, sbDrag } from "./dnd";
import { Miniature, roomColor } from "./Miniature";
import { awayWindowName, awayWords, canOpenBeside, kinBesideWords, kinWindowWords, movesWords, openKinBeside, openThreeBeside, showTabWindow, stayWords, tabAwayOf, tabsMoveFor, threeAway, threeBesideFor, threeStay } from "./kinBeside";
import { sideBySideLabel, sideBySideWords } from "../../state/kinThree";
import { kinStackWords, makeKinStack, stackLabel, stackPlanFor } from "./kinStack";
import { KinLooseOffers } from "./kinLoose";
import { kinLooseTargets } from "../roomsCommands";
import { EntryIcon, EntryRow, laterMeta, Moon, type MenuAt } from "./rows";
import { askKinKept, browserRowsMark, canOpenNote, canReopen, closedBrowserIds, kinReopenWords, openKinNote, reopenKin } from "./kinReopen";
import { checkFoundFiles, foundFileOf, foundFileWords, openFoundFileFor } from "./kinFoundFile";
import { foundNoteOf, foundNoteWords, openFoundNote } from "./kinFoundNote";
import { foundPageAway, foundPageOf, foundPageSite, foundPageWords, openFoundPage } from "./kinFoundPage";
import { Lanes, LanesPeek } from "./Lanes";
import { ForkBranch, forkLine } from "../ForkBranch";
import { paperDropFor, paperHot } from "../paperDrop";
import { canMakeTeamRoom, canShareRoom, shareRoom } from "./roomShare";

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const paneName = (appId: string, viewId: string) => (appId === CORE ? pageTitle(viewId) : appName(appId));
const HALL_KEY = "rooms:hall";
const LATER_KEY = "rooms:later";
const HINT_KEY = "rooms:hint-one";
/** More loose tabs than this and the hallway starts folded. */
const HALL_FOLD_AT = 12;

/** A room row's words: "2 panes: Browser, Editor". */
export function roomSummary(r: Room): string {
  const panes = r.layout.panes ?? [];
  const names = panes.map((p) => paneName(p.appId, p.viewId));
  const dock = r.layout.dock?.appId ? paneName(r.layout.dock.appId, r.layout.dock.viewId ?? "") : "";
  const n = panes.length + (dock ? 1 : 0);
  return `${n} ${n === 1 ? "pane" : "panes"}: ${[...names, ...(dock ? [dock] : [])].join(", ")}`;
}

/** Thread's pane mark for a row on screen, from the room's pane key. */
function paneMark(k: PaneKey | null, cols: number): PaneName | null {
  if (!k || k === "side") return null;
  if (k === "dock") return "dock";
  if (cols < 2) return null;
  return k === "c0" ? "left" : k === "c2" || cols === 2 ? "right" : "middle";
}

export function RoomsList({ onMenu }: { onMenu: (m: MenuAt) => void }) {
  useEffect(armRooms, []);
  const cur = currentRoom.value;
  const list = rooms.value;
  const others = list.filter((r) => r.id !== cur?.id);
  // The sidebar's own minute clock redraws the list, so a snoozed row comes back by itself, today's strips grow and a stay that
  // ended stops saying "now".
  void sidebarNow.value;
  const now = Date.now();
  // What is snoozed waits under Later, as in Classic and Day. Related tabs (Kin) still know every open row.
  const everyRow = roomLayoutEntries.value;
  const live = presentFlat(everyRow, now);
  const l = layout.value;
  const maxCols = maxPanes.value as Mode;
  const cols = l.items.filter((i) => i.slot === "pane").length;
  const fid = focusedId.value;
  const focusKey = fid ? paneKeyOf(l, fid, maxCols) : null;
  const sugg = suggestion.value;
  const hall = hallway(list, live, appName);
  const piles = pilesOf(live, appName).piles;
  const [editing, setEditing] = useState<string | null>(null);
  // Spec 3.4 / step 8: a new room's suggested name opens in edit, so it can be named straight away.
  // The name's field and Leave go with the press that ends them: the keyboard goes on to what stands there next, not to the page.
  const toHead = () => requestAnimationFrame(() => {
    const at = document.activeElement;
    if (!at || at === document.body) bodyRef.current?.querySelector<HTMLElement>(".rm-here .rm-name:not(.static), .rm-here .rm-save, .rm-add")?.focus({ preventScroll: true });
  });
  const saveAndName = () => { const r = saveAsRoom(); if (r) setEditing(r.id); };
  const empty = !l.items.some((i) => i.slot === "pane" || i.slot === "dock");
  // Flow TAB-18: when you were in each room today (one shared strip, so the rows line up), and the flattened view.
  const strips = todayStrips(list, now);
  const flat = roomsFlat.value && list.length > 0;

  // ---- Kin (lab): a small mark on rows that have kin, "Show related" in the row menu and on K, the thread listed under the row
  // and every row on it lit (the chain it was opened from and what was opened from it), the rest dimmed.
  const kinOn = labKin.value;
  // Round one hundred and eighty-six: a relative that has gone is called by the title it had when last seen (state/kinSeen.ts).
  const graph: KinGraph | null = kinOn ? kinGraph(everyRow, list, hiddenKinKeys.value, kinSeenNames.value) : null;
  const requestedKey = graph && kinShown.value && everyRow.some((e) => keyOf(e) === kinShown.value) ? kinShown.value : null;
  // What the listed thread leaves out (more than 12 opened from one tab, more steps, more than 24 in all): said, not listed,
  // until "Show all" lists the whole of it (up to KIN_THREAD_ALL_MAX).
  const listed = requestedKey && graph ? kinThreadListed(graph, requestedKey, kinShowsAll(requestedKey)) : null;
  const thread = listed?.list ?? [];
  const shownKey = thread.length ? requestedKey : null;
  const threadMore = listed?.more ?? 0;
  const threadAll = listed?.all ?? false;
  const kinBy = new Map(thread.map((r) => [r.key, r] as const));
  // Spec 3.8: a relative on screen in a pane gets a ring on its cell in the big miniature.
  const ring = shownKey ? panesShowing(l, roomEntries.value, new Set(thread.filter((r) => r.entry && !r.private).map((r) => r.key)), maxCols) : undefined;
  const menuFor = (m: MenuAt) => {
    const k = keyOf(m.e);
    if (graph?.of(k).length) onMenu({ ...m, kin: { run: () => { toggleKin(k); }, shown: shownKey === k } });
    else onMenu(m);
  };
  const drawn = new Set<string>();
  const rowOf = (e: SbEntry, sibs: string, pane: PaneName | null = null) => {
    const k = keyOf(e);
    drawn.add(k);
    const mine = graph ? graph.of(k) : [];
    const rel = kinBy.get(k);
    const mark = mine.length ? kinMarkLabel(mine, graph?.ofCount(k)) : "";
    // On a row, a relative further along the thread says only which way it is; the thread under the row says how.
    const relWords = rel ? ((rel.depth ?? 1) > 1 ? (rel.dir === "from" ? "further back" : "further on") : kinLabel(rel.rel, rel.dir)) : "";
    const meta = rel ? <span class="rm-kin-rel">{relWords}</span>
      : mine.length ? <span class="rm-kin-mark" title={mark} aria-hidden="true"><Icon name="branch" size={12} /></span> : undefined;
    return (
      <Fragment key={k}>
        <EntryRow node={{ entry: e, children: [] }} onMenu={menuFor} snooze pane={pane} sibs={sibs} meta={meta}
          metaLabel={rel ? kinRelLabel(rel) : mark || undefined} dim={!!shownKey && shownKey !== k && !rel} kinKey={mine.length > 0} />
        {shownKey === k && <KinThread entry={e} list={thread} more={threadMore} all={threadAll} here={cur} />}
      </Fragment>
    );
  };
  // K on a focused row shows (or hides) its kin; Escape puts everything back. Listened to on the list itself, so the rows
  // stay the shared EntryRow.
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const onKey = (ev: KeyboardEvent) => {
      if (!labKin.peek() || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const t = ev.target as HTMLElement;
      if ((ev.key === "k" || ev.key === "K") && t.classList?.contains("sb-r")) {
        const k = t.closest<HTMLElement>("[data-entry]")?.dataset.entry;
        if (!k) return;
        ev.preventDefault();
        toggleKin(k);
      } else if (ev.key === "Escape") {
        const k = kinShown.peek();
        if (!k) return;
        ev.preventDefault();
        hideKin();
        focusRowOf(k);
      }
    };
    el.addEventListener("keydown", onKey);
    return () => el.removeEventListener("keydown", onKey);
  }, []);

  // ---- the room you are in, or the panes on screen that no room keeps (the spec's "Loose")
  const loose = !cur && !empty ? roomFromArrangement(l, roomEntries.value, { maxCols, now: 0 }, { id: "rm_loose000", name: NO_ROOM_NOW, origin: "save", focusedId: fid }) : null;
  const top = cur ? (
    <section class="rm-here" aria-label={`In ${cur.name}`}>
      <header class="rm-head">
        <span class="rm-dot" style={{ background: roomColor(cur) }} aria-hidden="true" />
        {editing === cur.id ? <RenameField room={cur} done={(byKey) => { setEditing(null); if (byKey) toHead(); }} /> : (
          <button type="button" class="rm-name" title="Rename (F2)" aria-label={`${cur.name}, rename`} onClick={() => setEditing(cur.id)} onKeyDown={(ev) => { if (ev.key === "F2") { ev.preventDefault(); setEditing(cur.id); } }}>{cur.name}</button>
        )}
        {cur.zoom && <span class="rm-badge">One pane</span>}
        {labLanes.value && (
          // Lanes (labs.lanes): show this room's items in named lanes, or as the usual list again.
          <button type="button" class="rm-ghost rm-lanes-tgl" aria-pressed={!!cur.lanes?.on} onClick={() => toggleLanes(cur.id)}
            title={cur.lanes?.on ? "Show as a list" : "Show as lanes"} aria-label={`Show ${cur.name} as lanes`}>
            <Icon name="kanban" size={12} />Lanes
          </button>
        )}
        {labLanes.value && !showsLanes(cur) && ((cur.layout.panes?.length ?? 0) > 1 || paneLanesMode.value !== "off") && (
          // Lanes by pane (flow TAB-19): one lane per pane, each that pane's own trail, or the room as the usual list. A room of one
          // pane has nothing to split; in a narrow sidebar the word gives its place to the room's name.
          <button type="button" class="rm-ghost rm-panes-tgl" aria-pressed={paneLanesMode.value !== "off"} onClick={() => setPaneLanes(paneLanesMode.peek() === "off" ? "lanes" : "off")}
            title={paneLanesMode.value !== "off" ? "Show as a list" : "One lane per pane"} aria-label={`Show ${cur.name} by pane`}>
            <Icon name="columns" size={12} /><span class="w">By pane</span>
          </button>
        )}
        <button type="button" class="rm-ghost" onClick={() => { leaveRoom(); toHead(); }} aria-label={`Leave ${cur.name}, keep the panes on screen`}>Leave</button>
      </header>
      <Miniature room={cur} size="big" focusKey={focusKey} ring={ring} />
    </section>
  ) : loose ? (
    <section class="rm-here loose" aria-label={NO_ROOM_NOW}>
      <header class="rm-head">
        <span class="rm-name static">{NO_ROOM_NOW}</span>
        <button type="button" class="rm-save" onClick={saveAndName}><Icon name="plus" size={12} />Save as room</button>
      </header>
      <Miniature room={loose} size="big" loose focusKey={focusKey} ring={ring} />
    </section>
  ) : null;

  // ---- other rooms. Rooms that drift (labs.drift): in Pull order the list is drawn (and walked) in DriftOrder's order.
  const drift = useDriftOrder(others);
  const ordered = drift.list;
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? ordered : ordered.slice(0, LIST_ROWS);
  const more = others.length - shown.length;
  // Rooms that drift: rows that change place slide there, and the focused row keeps the focus (DriftOrder.tsx).
  const flip = useDriftMotion(shown.map((r) => r.id), drift.box);
  const [active, setActive] = useState<string | null>(null);
  const curRow = active && shown.some((r) => r.id === active) ? active : shown[0]?.id ?? null;
  const roomFocusRequest = useRef(0);
  // An old frame cannot restore focus after leaving a workspace, even if we return before it runs.
  useEffect(() => activeWorkspaceId.subscribe(() => { roomFocusRequest.current++; }), []);
  const focusRow = (id: string) => {
    const origin = document.activeElement;
    const workspace = activeWorkspaceId.peek();
    const request = ++roomFocusRequest.current;
    requestAnimationFrame(() => {
      const now = document.activeElement;
      // Only the latest command can land. Yield to newer focus, but allow recovery when a row or control was removed.
      if (request !== roomFocusRequest.current || activeWorkspaceId.peek() !== workspace ||
        (now !== origin && now?.isConnected && now !== document.body && now !== document.documentElement)) return;
      const row = bodyRef.current?.querySelector<HTMLElement>(`[data-room-row="${id}"]`);
      if (!row) return;
      setActive(id);
      row.focus();
    });
  };
  const rowKey = (r: Room, k: number) => (ev: KeyboardEvent) => {
    if (editing) return;
    const go = (to: number) => { const t = shown[Math.max(0, Math.min(shown.length - 1, to))]; if (t) focusRow(t.id); };
    if (ev.altKey && (ev.key === "ArrowUp" || ev.key === "ArrowDown")) {
      ev.preventDefault();
      if (driftSort.peek() === "pull") {
        // In Pull order a step is in the order drawn: every room above it and the room itself are placed as they show, so
        // they stay put from now on, and the list is taken afresh at once (the person moved it, not the pull).
        const ids = placeInView(ordered.map((x) => x.id), r.id, ev.key === "ArrowUp" ? -1 : 1, cur?.pinned ? [cur.id] : []);
        if (ids) { placeRooms(ids); drift.resettle(); }
        focusRow(r.id);
        return;
      }
      // Positions count the room you are in, which is drawn on top but keeps its place in the order.
      const at = list.findIndex((x) => x.id === r.id);
      placeRoom(r.id, at + (ev.key === "ArrowUp" ? -1 : 1));
      focusRow(r.id);
    } else if (ev.key === "ArrowDown") { ev.preventDefault(); go(k + 1); }
    else if (ev.key === "ArrowUp") { ev.preventDefault(); go(k - 1); }
    else if (ev.key === "Home") { ev.preventDefault(); go(0); }
    else if (ev.key === "End") { ev.preventDefault(); go(shown.length - 1); }
    else if (ev.key === "Enter") { ev.preventDefault(); enterRoom(r.id); }
    else if (ev.key === "F2") { ev.preventDefault(); setEditing(r.id); }
    else if ((ev.key === "l" || ev.key === "L") && labLanes.peek() && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      // Lanes (labs.lanes): this room's lanes, read only, under the list.
      ev.preventDefault();
      togglePeek(r.id);
    }
    else if (ev.key === "Delete" || ev.key === "Backspace") {
      ev.preventDefault();
      // Focus the row that takes its place (or the one above it), never the row being removed: `shown` still holds it.
      const rest = shown.filter((x) => x.id !== r.id);
      deleteRoomWithUndo(r.id);
      const next = rest[Math.min(k, rest.length - 1)];
      if (next) focusRow(next.id);
      else requestAnimationFrame(() => document.querySelector<HTMLElement>(".rm-add, .rm-here .rm-save, .rm-here .rm-name")?.focus());
    }
  };

  const roomRow = (r: Room, k: number) => {
    const fork = forkLine(r);
    const meta = `${fork ? `${fork}. ` : ""}${roomSummary(r)}. Last here ${agoInline(r.visitedAt)}.`;
    const today = strips.stays[r.id] ?? [];
    return (
      <RoomRow key={r.id} r={r} meta={meta} today={today} todayWords={today.length ? `Here today ${staysWords(today, now, clock)}.` : ""} why={drift.why[r.id]} flip={flip} tab={curRow === r.id ? 0 : -1} editing={editing === r.id} onDone={(byKey) => { setEditing(null); if (byKey) focusRow(r.id); }} onKey={rowKey(r, k)}
        onRename={() => setEditing(r.id)} />
    );
  };

  // ---- hallway
  const hallOpen = hall.loose.length > HALL_FOLD_AT ? folded.value.has(`open:${HALL_KEY}`) : !folded.value.has(HALL_KEY);
  const toggleHall = () => toggleFold(hall.loose.length > HALL_FOLD_AT ? `open:${HALL_KEY}` : HALL_KEY);
  const [hallOver, setHallOver] = useState(false);

  return (
    <div class="rm-body" ref={bodyRef} data-kin={shownKey ? "" : undefined}>
      {sugg && !cur && (
        <div class="rm-suggest" role="group" aria-label="Suggestion">
          <span class="t">{sugg} Save as a room?</span>
          <span class="acts">
            <button type="button" class="rm-save" onClick={acceptSuggestion}>Save</button>
            <button type="button" class="rm-ghost" onClick={dismissRoomSuggestion}>Not now</button>
          </span>
        </div>
      )}

      {top}
      {flat && <AllTabs onMenu={menuFor} />}
      {!flat && (<>
      {/* Fork the moment (labs.fork): in a fork you have not kept, the desk you left beside it. */}
      <ForkBranch />
      {!list.length && (
        <div class="rm-empty">
          <p>Rooms remember how you arrange your panes.</p>
          {!top && !empty && <button type="button" class="rm-save" onClick={saveAndName}>Save this as a room</button>}
          {empty && <p class="sub">Open two apps side by side, then save them as a room.</p>}
        </div>
      )}
      {list.length === 1 && cur && !folded.value.has(HINT_KEY) && (
        <p class="rm-hint">Split the screen and save another to switch between them. <button type="button" class="rm-link" onClick={() => toggleFold(HINT_KEY)}>Got it</button></p>
      )}

      {cur && showsLanes(cur) && <Lanes onMenu={menuFor} />}
      {cur && !showsLanes(cur) && labLanes.value && paneLanesMode.value !== "off" && (() => {
        // Lanes by pane (flow TAB-19): a lane per pane in screen order, or zipped into one timeline marked by pane.
        const lanes = paneLanes(roomRows(cur, live, piles));
        const zipped = paneLanesMode.value === "zip";
        const nameOf = (lane: (typeof lanes)[number]) => paneLaneName(lane.pane, cols, lane.pane && lane.rows[0] ? appName(lane.rows[0].entry.appId) : "");
        return (
          <section class="rm-plane" aria-label={zipped ? `${cur.name}, one timeline` : `${cur.name}, by pane`}>
            <div class="rm-plane-bar">
              <button type="button" class="rm-ghost rm-zip" aria-pressed={zipped} onClick={() => setPaneLanes(zipped ? "lanes" : "zip")}
                title={zipped ? "One lane per pane again" : "Merge the lanes into one timeline, newest first"}>
                <Icon name={zipped ? "columns" : "list"} size={12} />{zipped ? "Unzip" : "Zip"}
              </button>
            </div>
            {!lanes.length && <p class="rm-plane-empty">Nothing in this room's panes yet.</p>}
            {zipped
              // biome-ignore lint/a11y/useSemanticElements: a list of the room's rows like the one it replaces; a fieldset brings a form's box and disabled semantics
              ? <div class="rm-tabs" role="group" aria-label={`${cur.name}, newest first`}>{zipLanes(lanes).map((x) => rowOf(x.entry, `room:${cur.id}`, paneMark(x.pane, cols)))}</div>
              : lanes.map((lane) => (
                // biome-ignore lint/a11y/useSemanticElements: a lane of rows, not a form; a fieldset brings a form's box and disabled semantics
                <div key={lane.pane ?? "rest"} class="rm-plane-lane" role="group" aria-label={`${nameOf(lane)}, ${lane.rows.length} ${lane.rows.length === 1 ? "item" : "items"}`}>
                  <div class="rm-plane-h" aria-hidden="true"><span class="t">{nameOf(lane)}</span><span class="sb-meta num">{lane.rows.length}</span></div>
                  {lane.rows.map((x) => rowOf(x.entry, `room:${cur.id}:${lane.pane ?? "rest"}`))}
                </div>
              ))}
          </section>
        );
      })()}
      {cur && !showsLanes(cur) && !(labLanes.value && paneLanesMode.value !== "off") && (() => {
        const rows = roomRows(cur, live, piles);
        return rows.length ? (
          <div class="rm-tabs" aria-label={`In ${cur.name}`} role="group">
            {rows.map((x) => rowOf(x.entry, `room:${cur.id}`, paneMark(x.pane, cols)))}
          </div>
        ) : null;
      })()}

      {others.length > 1 && <DriftToggle />}
      {list.length > 0 && (
        <button type="button" class="rm-ghost rm-flat-tgl" onClick={() => setRoomsFlat(true)}
          title="Every tab of every room in one list, newest first">
          <Icon name="list" size={12} />All tabs
        </button>
      )}
      {shown.length > 0 && (
        <div class="rm-list" role="listbox" aria-label="Rooms" ref={drift.ref}>
          {shown.map(roomRow)}
          {more > 0 && (
            <button type="button" class="rm-all" aria-expanded="false" onClick={() => setShowAll(true)}>All rooms ({others.length + (cur ? 1 : 0)})</button>
          )}
        </div>
      )}
      {/* Lanes (labs.lanes): a room you are not in, as lanes, read only. */}
      <LanesPeek onDone={focusRow} />
      {list.length > 0 && !empty && (
        <button type="button" class="rm-add" onClick={saveAndName} aria-label="Save the panes on screen as a new room"><Icon name="plus" size={12} />Save as room</button>
      )}

      {shownKey && (() => {
        // Drawn after the lists above: when the row whose kin is shown is not among them (it moved to another room), the
        // thread still shows, here.
        const e = everyRow.find((x) => keyOf(x) === shownKey);
        return e && !drawn.has(shownKey) && !(hallOpen && hall.loose.some((x) => keyOf(x) === shownKey)) ? <KinThread entry={e} list={thread} more={threadMore} all={threadAll} here={cur} /> : null;
      })()}

      <section class="rm-hall" aria-label={NO_ROOM}>
        <div class="rm-hall-head" data-over={hallOver ? "" : undefined}
          onDragOver={(ev: DragEvent) => { if (!sbDrag.value) return; ev.preventDefault(); if (!hallOver) setHallOver(true); }}
          onDragLeave={() => setHallOver(false)}
          onDrop={(ev: DragEvent) => { const src = sbDrag.value; setHallOver(false); if (!src) return; ev.preventDefault(); endDrag(); moveEntryToHallway(src); }}>
          <button type="button" class="t" aria-expanded={hallOpen} onClick={toggleHall}>
            <span class="sb-fstack">{hall.loose.slice(0, 3).map((e) => <EntryIcon key={keyOf(e)} e={e} size={13} />)}</span>
            {NO_ROOM} <RollingTally class="sb-meta num" value={hall.loose.length} />
          </button>
        </div>
        {/* Kin (labs.kin): the loose tray's offer lines, the palette's sets in the tray's order, folded or not, as the tray's. */}
        <KinLooseOffers loose={hall.loose} threads={kinLooseTargets()} home=".rm-hall-head button" />
        {hallOpen && hall.loose.map((e) => rowOf(e, "rooms:hall"))}
        {hallOpen && hall.piles.map((p) => {
          // Folded, a group is one line. Opened, its tabs are rows like any other: with the groups shut away they could not be reached from here.
          const id = `open:${HALL_KEY}:${p.id}`;
          const open = folded.value.has(id);
          return (
            <Fragment key={p.id}>
              <div class="rm-pile">
                <button type="button" class="rm-pile-n" aria-expanded={open} aria-label={`${p.title}, ${p.entries.length} ${p.entries.length === 1 ? "item" : "items"}`} onClick={() => toggleFold(id)}>
                  <Icon name="right" size={10} style={{ transform: open ? "rotate(90deg)" : undefined }} />
                  <span class="dot" style={{ background: p.color }} aria-hidden="true" />
                  <span class="t">{p.title}</span>
                  <RollingTally class="sb-meta num" value={p.entries.length} />
                </button>
                <button type="button" class="rm-ghost" onClick={() => roomFromStack(p.id, p.title)} aria-label={`Make a room from ${p.title}`}>Make a room</button>
              </div>
              {open && p.entries.map((e) => rowOf(e, `rooms:${p.id}`))}
            </Fragment>
          );
        })}
      </section>
      <Later onMenu={menuFor} />
      </>)}
    </div>
  );
}

/** Snoozed rows, soonest first, folded under one line with its count: the same "Later" as Classic's (Thread.tsx). */
function Later({ onMenu }: { onMenu: (m: MenuAt) => void }) {
  void sidebarNow.value;
  const items = laterOf(roomLayoutEntries.value, Date.now());
  if (!items.length) return null;
  const open = folded.value.has(`open:${LATER_KEY}`);
  return (
    <div class="th-later">
      <button type="button" class="th-pill" aria-expanded={open} aria-label={`Later, ${items.length} snoozed`} onClick={() => toggleFold(`open:${LATER_KEY}`)}>
        <Moon size={13} /><span class="grow">Later</span><RollingTally class="sb-meta num" value={items.length} />
      </button>
      {open && items.map((l) => (
        <EntryRow key={keyOf(l.entry)} node={{ entry: l.entry, children: [] }} onMenu={onMenu} snooze dim sibs="later" {...laterMeta(l)} />
      ))}
    </div>
  );
}

function RoomRow({ r, meta, today, todayWords, why, flip, tab, editing, onDone, onKey, onRename }: { r: Room; meta: string; today: readonly StaySpan[]; todayWords: string; why?: string | undefined; flip?: boolean; tab: number; editing: boolean; onDone: (byKey: boolean) => void; onKey: (ev: KeyboardEvent) => void; onRename: () => void }) {
  const [over, setOver] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const run = (f: () => void) => () => { setMenu(null); f(); };
  // Passing paper (labs.paper): while a pane is lifted, this row takes it; letting go opens "Pass this pane…" with this room picked.
  const pass = paperDropFor(r.id);
  const passHot = !!pass && paperHot.value === r.id;
  return (
    <div class="rm-row" role="option" aria-selected="false" aria-label={`${r.name}, ${meta}${todayWords ? ` ${todayWords}` : ""}${why ? ` Moved up: ${why}.` : ""}`} aria-keyshortcuts={labLanes.value ? "L" : undefined} tabIndex={tab} data-room-row={r.id} data-flip-key={flip ? r.id : undefined} data-over={over || passHot ? "" : undefined} data-why={why ? "" : undefined}
      data-drop={pass} data-pp-drop={pass ? (passHot ? "hot" : "") : undefined}
      style={{ "--rm-color": roomColor(r) }}
      onClick={() => { if (!editing && !menu) enterRoom(r.id); }}
      onKeyDown={(ev) => {
        if (ev.key === "ContextMenu" || (ev.shiftKey && ev.key === "F10")) { ev.preventDefault(); const b = (ev.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: b.left, y: b.bottom }); return; }
        onKey(ev);
      }}
      onContextMenu={(ev) => { ev.preventDefault(); setMenu({ x: ev.clientX, y: ev.clientY }); }}
      onDragOver={(ev: DragEvent) => { if (!sbDrag.value) return; ev.preventDefault(); if (!over) setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(ev: DragEvent) => { const src = sbDrag.value; setOver(false); if (!src) return; ev.preventDefault(); endDrag(); moveEntryToRoom(src, r.id); }}>
      <Miniature room={r} size="small" />
      <span class="rm-words">
        {editing ? <RenameField room={r} done={onDone} /> : <span class="nm" data-cut-tip="">{r.name}{r.pinned && <Icon name="pin" size={10} />}</span>}
        <span class="meta">{passHot ? `Let go to pass it to ${r.name}` : meta}</span>
        {today.length > 0 && (
          <span class="rm-today" aria-hidden="true" title={todayWords}>
            {today.map((s) => <span key={s.from} class="rm-stay" style={{ left: `${s.a * 100}%`, width: `${Math.max(0.01, s.b - s.a) * 100}%` }} />)}
          </span>
        )}
        {why && <span class="rm-why">{why}</span>}
      </span>
      {menu && (
        <Popover x={menu.x} y={menu.y} width={220} onClose={() => setMenu(null)} label={`${r.name} menu`}>
          <MenuItem icon="columns" onClick={run(() => enterRoom(r.id))}>Enter</MenuItem>
          <MenuItem icon="edit" onClick={run(onRename)}>Rename</MenuItem>
          {labLanes.value && <MenuItem icon="kanban" onClick={run(() => { togglePeek(r.id); })}>{lanesPeek.value === r.id ? "Hide its lanes" : "Show its lanes"}</MenuItem>}
          {r.pinned && <MenuItem icon="pin" onClick={run(() => unplaceRoom(r.id))}>Back to recent order</MenuItem>}
          {canShareRoom() && <MenuItem icon="share" onClick={run(() => shareRoom(r.id))}>Share…</MenuItem>}
          {canMakeTeamRoom() && <MenuItem icon="users" onClick={run(() => shareRoom(r.id, "team"))}>Make this the team layout…</MenuItem>}
          <MenuSep />
          <MenuItem icon="trash" danger onClick={run(() => deleteRoomWithUndo(r.id))}>Delete room</MenuItem>
        </Popover>
      )}
    </div>
  );
}

/** `done`: whether a key ended it, and not a press elsewhere. */
function RenameField({ room, done }: { room: Room; done: (byKey: boolean) => void }) {
  // Settled once Enter, Escape or blur has decided: the blur that follows unmounting must not save after an Escape.
  const settled = useRef(false);
  const finish = (value: string | null, byKey = true) => {
    if (settled.current) return;
    settled.current = true;
    if (value !== null) renameRoomTo(room.id, value);
    done(byKey);
  };
  return (
    <input class="rm-rename" aria-label={`Rename ${room.name}`} defaultValue={room.name} maxLength={60} autoFocus
      ref={(el) => { if (el && !settled.current && document.activeElement !== el) { el.focus(); el.select(); } }}
      onFocus={(ev) => ev.currentTarget.select()}
      onClick={(ev) => ev.stopPropagation()}
      onKeyDown={(ev) => {
        ev.stopPropagation();
        if (ev.isComposing) return;
        if (ev.key === "Enter") finish(ev.currentTarget.value);
        else if (ev.key === "Escape") finish(null);
      }}
      onBlur={(ev) => finish(ev.currentTarget.value, false)} />
  );
}

/** Focus the row of an entry (after the thread under it closes), in the Rooms list or the Thread + Lens list. */
export function focusRowOf(k: string) {
  const at = `[data-entry="${CSS.escape(k)}"] .sb-r`;
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`.rm-body ${at}, .th-list ${at}`)?.focus());
}

/** What a relative is called (state/rooms.ts `kinName`, kept here by name for the sidebar's callers). */
export { kinName };

/** How far a relative in the thread list is indented, at most this many steps. */
const KIN_INDENT_MAX = 4;

/**
 * The thread one row sits on, listed under it: the chain it was opened from, starting where it started, then what was opened
 * from it, each with how it is related ("opened it", "opened Durable queues", "opened from it"). When the thread is longer
 * than one step the row itself is shown in its place, and each step is indented a little. Arrow keys move between them,
 * Enter opens one that is still open, Escape (or Done) puts everything back. An open Browser relative also has "Open
 * beside" (kinBeside.ts): the person's press puts it and the row in two panes, with Undo. When two or more Browser tabs on
 * the thread can go together, "Stack N tabs" (kinStack.ts) puts them in one new stack on the person's press, with Undo. A
 * closed Browser tab on the thread has "Reopen" (kinReopen.ts): the Browser brings it back with the same id, in the
 * background, on the person's press, with Undo. A closed note (no longer pinned) has "Open": Notes opens it as it is.
 * A press whose button goes leaves the keyboard on its relative (or the first relative, after a stack). When the thread
 * is longer than what is listed (`more`, `KinGraph.threadMore`), the head and the list say "12 of 15 related" and a line
 * under the list says how many are left out; that line is not an item, and every action still reaches only listed rows.
 * Beside it, "Show all 15" (`setKinAll`) lists the whole thread (`all`, `KinGraph.threadAll`, up to KIN_THREAD_ALL_MAX, the
 * line saying what even that leaves out) and becomes "Show fewer", which lists the capped thread again. It is reached by Tab,
 * not by the arrow keys, and keeps the keyboard across the press: it is the same button. When the row and two relatives
 * listed are open rows of apps other than the Browser (a chat, the note its run made, the shell started from it), "Open 3 side
 * by side" in the head (kinBeside.ts `openThreeBeside`) puts the three in three panes on the person's press, with Undo. One of
 * the three may be an open Browser tab in a Browser pane here (round one hundred and eight: a chat, the tab its run found and
 * the note it made). Round one hundred and fourteen: a tab whose Browser view is in another window is never one of the three;
 * its line says "in another window", the three's tooltip says why it is not among them, and when the shell can tell which
 * window holds it, its line has a button that brings that window forward (kinBeside.ts `showTabWindow`). Round one hundred and
 * forty-seven: when two or more other windows show a Browser view and the shell can tell which holds the tab, the line, the
 * button and the tooltip name that window by its title, as the window switcher shows it.
 */
export function KinThread({ entry, list, more, all = false, here }: { entry: SbEntry; list: KinRelative[]; more: number; all?: boolean; here: Room | null }) {
  const ref = useRef<HTMLElement>(null);
  const k = keyOf(entry);
  useEffect(() => { ref.current?.querySelector<HTMLElement>(".rm-kin-item")?.focus(); }, [k]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onKey = (ev: KeyboardEvent) => {
      const items = [...el.querySelectorAll<HTMLElement>(".rm-kin-item")];
      // From an item's "Open beside" button, the arrows move on from that item.
      const a = document.activeElement as HTMLElement | null;
      const at = items.indexOf((a?.classList.contains("rm-kin-beside") ? a.closest("li")?.querySelector<HTMLElement>(".rm-kin-item") : a) as HTMLElement);
      const go = (i: number) => { items[Math.max(0, Math.min(items.length - 1, i))]?.focus(); };
      if (ev.key === "ArrowDown") { ev.preventDefault(); go(at + 1); }
      else if (ev.key === "ArrowUp") { ev.preventDefault(); go(at - 1); }
      else if (ev.key === "Home") { ev.preventDefault(); go(0); }
      else if (ev.key === "End") { ev.preventDefault(); go(items.length - 1); }
      else if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); hideKin(); focusRowOf(k); }
    };
    el.addEventListener("keydown", onKey);
    return () => el.removeEventListener("keydown", onKey);
  }, [k]);
  // Which closed Browser tabs on the thread the Browser still keeps: asked when the thread is pulled and again when the
  // Browser publishes another set of tabs, so Reopen shows only where it can work (kinReopen.ts).
  const closedIds = closedBrowserIds(list).join(",");
  const browserMark = browserRowsMark.value;
  useEffect(() => { void askKinKept(list); }, [closedIds, browserMark]);
  const close = () => { hideKin(); focusRowOf(k); };
  // A button that goes after its press (Reopen, Open, Stack N tabs) would drop the keyboard to the page: a frame later it
  // moves to `to()`, but only while it is still on that button (or the button has gone), never from where the person moved it.
  // Round two hundred and ninety-seven: and only once the button has gone, unless the press is known to take it away (`going`:
  // a Reopen or a stack that worked, a file found gone), so a press whose button stays (a second Reopen or Open while one is
  // under way, an Open in Notes that worked) leaves the keyboard on it. A button that goes later is followed by `held` below.
  const keepPlace = (btn: HTMLElement, to: () => HTMLElement | null | undefined, going = false) => {
    requestAnimationFrame(() => {
      const a = document.activeElement;
      if (a && a !== btn && a !== document.body) return;
      if (!going && btn.isConnected) return;
      const el = to();
      if (el?.isConnected) el.focus();
    });
  };
  // Round two hundred and ninety-four: a button can also go while it has the keyboard without being pressed, when an app
  // answers a question asked for it (Notes' `kin:there` as the palette opens, round two hundred and eighty-two; the Browser's
  // `kin:kept`, from the palette or the thread). Then the keyboard would fall to the page: it goes to that button's line
  // instead, or to the first relative when the line has gone too. Only when the keyboard was lost that way, never when the
  // person moved it elsewhere (focus that leaves a button still on the thread lets it go).
  const held = useRef<{ el: HTMLElement; li: HTMLElement | null } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onIn = (ev: FocusEvent) => { held.current = ev.target instanceof HTMLElement ? { el: ev.target, li: ev.target.closest("li") } : null; };
    const onOut = (ev: FocusEvent) => {
      const was = ev.target;
      queueMicrotask(() => {
        // Still drawn but no longer focused: the person (or a press) moved the keyboard on, so nothing is held for it.
        if (was instanceof HTMLElement && was.isConnected && held.current?.el === was && !el.contains(document.activeElement)) held.current = null;
      });
    };
    el.addEventListener("focusin", onIn);
    el.addEventListener("focusout", onOut);
    return () => { el.removeEventListener("focusin", onIn); el.removeEventListener("focusout", onOut); };
  }, []);
  useEffect(() => {
    const h = held.current;
    if (!h || h.el.isConnected) return;
    const a = document.activeElement;
    if (a && a !== document.body && a.isConnected) return;
    held.current = null;
    const to = (h.li?.isConnected ? h.li.querySelector<HTMLElement>(".rm-kin-item") : null) ?? ref.current?.querySelector<HTMLElement>(".rm-kin-item");
    to?.focus();
  });
  // To the item of the relative whose button it was. After a Reopen that worked the button goes only when the Browser
  // publishes the tab, so the keyboard moves now, before that.
  const toItem = (btn: HTMLElement, going = false) => {
    const li = btn.closest("li");
    keepPlace(btn, () => (li?.isConnected ? li.querySelector<HTMLElement>(".rm-kin-item") : null), going);
  };
  // Round two hundred and forty-three: the found files on the thread, asked about as it is pulled (and when they change), so a
  // file deleted since its run wrote it stops being offered before anyone presses it (kinFoundFile.ts `checkFoundFiles`).
  const foundRows = list.flatMap((r) => (r.entry && !r.private && r.entry.id.startsWith("found:") ? [r.entry] : []));
  const foundKey = foundRows.map((e) => e.id).join(",");
  useEffect(() => {
    if (!foundKey) return;
    void checkFoundFiles(foundRows).then((gone) => {
      // The keyboard on a file's button that is about to go moves to its line, as after a press that found it gone.
      const a = document.activeElement;
      if (a instanceof HTMLElement && a.classList.contains("rm-kin-file") && gone.includes(a.dataset.found ?? "")) toItem(a, true);
    });
  }, [foundKey]);
  const stackNow = async (btn: HTMLElement) => {
    if (await makeKinStack(entry, list)) keepPlace(btn, () => ref.current?.querySelector<HTMLElement>(".rm-kin-item"), true);
  };
  // "Make a stack" (spec 3.8): the thread's Browser tabs in one new stack, on the person's press, with Undo.
  const stack = stackPlanFor(entry, list);
  // Round one hundred and two: the row and two relatives (a chat, its note and its shell; since round one hundred and eight
  // also one Browser tab in a pane here, since round one hundred and eleven two) in three panes at once, on the person's press,
  // with Undo. The button stays, so the keyboard stays on it. Its tooltip says when a tab moves to a new Browser pane (since
  // round one hundred and thirty-eight, when two do: three tabs of one Browser view).
  // Round one hundred and fourteen: which window shows a Browser view is read from the window bus, so the thread is drawn
  // again when another window says what it shows.
  void peerWindows.value;
  const three = threeBesideFor(entry, list);
  const threeMoves = three ? tabsMoveFor(three) : [];
  const threeLeft = three ? threeAway(entry, list) : [];
  // Round one hundred and fifty-three: from a chat or a note, a third tab stays in its Browser pane, and the tooltip says why.
  const threeKept = three ? threeStay(entry, list) : [];
  const opener = list.find((r) => r.dir === "from" && r.rel === "opened" && (r.depth ?? 1) === 1);
  const back = list.filter((r) => r.dir === "from");
  const on = list.filter((r) => r.dir === "to");
  const long = list.some((r) => (r.depth ?? 1) > 1);
  const deepest = Math.max(0, ...back.map((r) => r.depth ?? 1));
  const related = more > 0 ? `${list.length} of ${list.length + more} related` : `${list.length} related`;
  // "Show all N" when the capped thread leaves some out; "Show fewer" once it lists all of it.
  const whole = list.length + more;
  const indent = (r: KinRelative | null) => (long ? Math.min(KIN_INDENT_MAX, r ? (r.dir === "from" ? deepest - (r.depth ?? 1) : deepest + (r.depth ?? 1)) : deepest) : 0);
  const item = (r: KinRelative) => {
    const label = kinRelLabel(r);
    const closed = !r.entry;
    const away = r.room && r.room.id !== here?.id ? r.room : null;
    // Round one hundred and fourteen: an open tab whose Browser view is in another window.
    const elsewhere = r.private ? null : tabAwayOf(r.entry);
    // Round one hundred and forty-seven: the window named by its title when "another window" would not say which.
    const where = elsewhere?.name ? `in the window ${elsewhere.name}` : "in another window";
    const extra = [closed ? "closed" : "", away ? `in ${away.name}` : "", elsewhere ? where : ""].filter(Boolean);
    // A Reopen that worked takes its button away once the Browser publishes the tab, so the keyboard moves now; a refusal
    // takes it away at once, and a press while another is under way leaves it (and the keyboard on it).
    const reopen = async (btn: HTMLElement) => { toItem(btn, await reopenKin(r, kinName(r))); };
    const openNote = async (btn: HTMLElement) => { if (!(await openKinNote(r, kinName(r)))) toItem(btn); };
    // Round two hundred and thirty-one: a file found gone loses its button, so the keyboard moves to its line.
    const openFile = async (btn: HTMLElement) => { if ((await openFoundFileFor(r, kinName(r))) === "gone") toItem(btn, true); };
    const page = foundPageOf(r);
    const site = page ? foundPageSite(page) : "";
    // Round two hundred and twenty-eight: when the tab that shows the page is in another window, the words name that window.
    const pageWords = page ? foundPageWords(kinName(r), page) : "";
    const pageAway = !!page && !!foundPageAway(page);
    // Round two hundred and ninety-seven: the button's name says its site too, so it is what its tooltip shows ("… (example.com)").
    const pageTip = site ? `${pageWords} (${site})` : pageWords;
    const file = foundFileOf(r);
    const madeNote = foundNoteOf(r);
    return (
      <li key={`${r.dir}:${r.key}`} style={long ? { "--rm-kin-d": indent(r) } : undefined}>
        <button type="button" class="rm-kin-item" aria-label={[kinName(r), label, ...extra].join(", ")} aria-disabled={closed || r.private ? "true" : undefined}
          onClick={() => { if (r.entry && !r.private) void sidebarCommand(r.entry, "activate"); }}>
          {r.entry && !r.private ? <EntryIcon e={r.entry} size={13} /> : <Icon name="branch" size={13} />}
          <span class="w">
            <span class="t">{kinName(r)}</span>
            <span class="sb-meta">{[label, ...extra].join(" · ")}</span>
          </span>
          {away && <span class="rm-dot" style={{ background: roomColor(away) }} aria-hidden="true" />}
        </button>
        {canReopen(r) && (
          // A closed tab on the thread: bring it back, in the background, on the person's press (kinReopen.ts), with Undo.
          <button type="button" class="rm-kin-beside rm-kin-reopen" title={kinReopenWords(kinName(r))} aria-label={kinReopenWords(kinName(r))}
            onClick={(ev) => { void reopen(ev.currentTarget); }}>
            <Icon name="history" size={13} />
          </button>
        )}
        {canOpenNote(r) && (
          // A note that has no row now (unpinned, or past the fifty Notes lists): open it in Notes as it is, on the person's
          // press (kinReopen.ts). Nothing is brought back, so it says Open, not Reopen.
          <button type="button" class="rm-kin-beside rm-kin-open" title={foundNoteWords(kinName(r))} aria-label={foundNoteWords(kinName(r))}
            onClick={(ev) => { void openNote(ev.currentTarget); }}>
            <Icon name="note" size={13} />
          </button>
        )}
        {page && (
          // Round one hundred and ninety-two: a page an Agent run cited. The row itself opens its chat, so the page is reached
          // here: the tab that shows it is brought forward, or it opens in the Browser (kinFoundPage.ts), on the person's press.
          // Round two hundred and twenty-eight: open in another window, the press brings that window forward instead.
          <button type="button" class="rm-kin-beside rm-kin-page" title={pageTip}
            aria-label={pageTip} onClick={() => { openFoundPage(r, kinName(r)); }}>
            <Icon name={pageAway ? "window" : "globe"} size={13} />
          </button>
        )}
        {file && (
          // Round two hundred and one: a file an Agent run made or changed. The row itself opens its chat, so the file is reached
          // here: the Agent opens it in the Editor (kinFoundFile.ts), on the person's press.
          <button type="button" class="rm-kin-beside rm-kin-file" title={foundFileWords(kinName(r))} data-found={file.id}
            aria-label={foundFileWords(kinName(r))} onClick={(ev) => { void openFile(ev.currentTarget); }}>
            <Icon name="file" size={13} />
          </button>
        )}
        {madeNote && (
          // Round two hundred and seven: a note an Agent run made. The row itself opens its chat, so the note is reached here:
          // the Agent opens it in Notes (kinFoundNote.ts), on the person's press.
          <button type="button" class="rm-kin-beside rm-kin-made-note" title={foundNoteWords(kinName(r))}
            aria-label={foundNoteWords(kinName(r))} onClick={() => { void openFoundNote(r, kinName(r)); }}>
            <Icon name="note" size={13} />
          </button>
        )}
        {elsewhere?.window && r.entry && (
          // The tab is in a Browser view of another window the shell can name: bring that window forward on the person's press.
          // Round two hundred and ninety-one: the palette's words for the same act ("Show Durable queues in the window Queues",
          // kinBeside.ts `kinWindowWords`), as its tooltip and its name, so a person meets one phrase for it.
          <button type="button" class="rm-kin-beside rm-kin-window" title={kinWindowWords(kinName(r), elsewhere.name)}
            aria-label={kinWindowWords(kinName(r), elsewhere.name)}
            onClick={() => { if (r.entry) showTabWindow(r.entry, kinName(r)); }}>
            <Icon name="window" size={13} />
          </button>
        )}
        {canOpenBeside(entry, r) && (
          // Round two hundred and ninety-one: the palette's words ("Open Retry plan beside this", `kinBesideWords`); the thread
          // calls its own row "this tab" or "this one", so "this" is the same row here as there.
          <button type="button" class="rm-kin-beside" title={kinBesideWords(kinName(r))} aria-label={kinBesideWords(kinName(r))}
            onClick={() => { openKinBeside(entry, r); }}>
            <Icon name="beside" size={13} />
          </button>
        )}
      </li>
    );
  };
  return (
    <section class="rm-kin" aria-label={`Related to ${entry.title}`} ref={ref}>
      <div class="rm-kin-head">
        <Icon name="branch" size={12} />
        <span class="t">{opener ? `Opened from ${kinName(opener)}` : related}</span>
        {stack && (
          // Round two hundred and ninety-seven: named, and its tooltip read, in one phrase that starts with the words it shows
          // (`kinStackWords`), so a person who speaks "Stack 3 tabs" presses it.
          <button type="button" class="rm-ghost rm-kin-stack" title={kinStackWords(stack)}
            aria-label={kinStackWords(stack)} onClick={(ev) => { void stackNow(ev.currentTarget); }}>
            <Icon name="layers" size={12} />{stackLabel(stack)}
          </button>
        )}
        {three && (
          // Round two hundred and ninety-seven: its name starts with the words it shows, then names the three (`sideBySideWords`),
          // so a person who speaks "Open 3 side by side" presses it; its tooltip says the same, then what moves or stays.
          <button type="button" class="rm-ghost rm-kin-three" title={`${sideBySideWords(three)}${threeMoves.length ? `. ${movesWords(threeMoves)}` : ""}${threeLeft.length ? `. ${awayWords(threeLeft, awayWindowName)}` : ""}${threeKept.length ? `. ${stayWords(threeKept, entry)}` : ""}`}
            aria-label={sideBySideWords(three)} onClick={() => { openThreeBeside(entry, list); }}>
            <Icon name="beside" size={12} />{sideBySideLabel(three.length)}
          </button>
        )}
        <button type="button" class="rm-ghost" onClick={close} aria-label="Done, show all tabs">Done</button>
      </div>
      <ul class="rm-kin-list" aria-label={related} data-long={long ? "" : undefined}>
        {back.map(item)}
        {long && (
          <li class="rm-kin-here" aria-current="true" style={{ "--rm-kin-d": indent(null) }}>
            <EntryIcon e={entry} size={13} />
            <span class="w">
              <span class="t">{entry.title}</span>
              <span class="sb-meta">{entry.kind === "tab" ? "this tab" : "this one"}</span>
            </span>
          </li>
        )}
        {on.map(item)}
      </ul>
      {(more > 0 || all) && (
        <div class="rm-kin-foot">
          {more > 0 && <p class="rm-kin-more muted">{`And ${more} more on this thread, not listed.`}</p>}
          <button type="button" class="rm-ghost rm-kin-all" aria-expanded={all ? "true" : "false"}
            aria-label={all ? "Show fewer related on this thread" : `Show all ${whole} related on this thread`} onClick={() => { setKinAll(!all); }}>
            {all ? "Show fewer" : `Show all ${whole}`}
          </button>
        </div>
      )}
    </section>
  );
}

/**
 * Flow TAB-18, flattened: every tab of every room (and the hallway) in one list, newest first, each saying which room it is
 * in. A row in no room has nothing beside its title, which keeps the width; its spoken name says it. Picking a row brings it up as
 * anywhere else in the sidebar; "Rooms" (or Escape) goes back to the rooms.
 */
function AllTabs({ onMenu }: { onMenu: (m: MenuAt) => void }) {
  void sidebarNow.value;
  const rows = allTabs(rooms.value, presentFlat(roomLayoutEntries.value, Date.now()), appName);
  const back = () => {
    setRoomsFlat(false);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(".rm-flat-tgl")?.focus());
  };
  return (
    <section class="rm-flat" aria-label="All tabs, newest first"
      onKeyDown={(ev) => { if (ev.key === "Escape" && !ev.defaultPrevented) { ev.preventDefault(); back(); } }}>
      <header class="rm-flat-head">
        <span class="rm-flat-title">All tabs <span class="sb-meta num">{rows.length}</span></span>
        <button type="button" class="rm-ghost rm-flat-back" onClick={back} aria-label="Show rooms again">
          <Icon name="columns" size={12} />Rooms
        </button>
      </header>
      {rows.length ? rows.map((x) => (
        // Each row is its own list for Alt+arrow reorder: the order here is by time, not one an app keeps.
        <EntryRow key={keyOf(x.entry)} node={{ entry: x.entry, children: [] }} onMenu={onMenu} snooze sibs={`rooms:all:${keyOf(x.entry)}`}
          meta={x.roomId ? <span class="rm-where">{x.roomName}</span> : undefined} metaLabel={x.roomId ? `in ${x.roomName}` : "not in a room"} />
      )) : <p class="rm-flat-empty">No tabs open.</p>}
      <Later onMenu={onMenu} />
    </section>
  );
}
