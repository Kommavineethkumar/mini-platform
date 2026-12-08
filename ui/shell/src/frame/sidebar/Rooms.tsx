// Rooms layout (docs/design/mini-vision/ROOMS-SPEC.md): the sidebar as a set of rooms, each a saved arrangement of panes
// drawn as a tiny copy of the screen. The room you are in sits on top as a big miniature you can focus, resize and drop
// on; the other rooms are rows with a small miniature, one click from being back on screen exactly as you left them.
// Under the rooms: what the current room holds, then the hallway (tabs in no room). The model is state/rooms.ts, the
// store state/roomsStore.ts, the miniature Miniature.tsx. Styles: rooms.css.
import "./rooms.css";
import { useEffect, useState } from "preact/hooks";
import { Icon, MenuItem, MenuSep, Popover, ago } from "@mini/kit";
import { CORE, type Mode } from "../../state/layout";
import { pageTitle } from "../../state/pages";
import { hallway, paneKeyOf, roomFromArrangement, roomRows, LIST_ROWS, type PaneKey, type Room } from "../../state/rooms";
import {
  acceptSuggestion, armRooms, currentRoom, deleteRoomWithUndo, dismissRoomSuggestion, enterRoom, leaveRoom, moveEntryToHallway, moveEntryToRoom, placeRoom, renameRoomTo, roomFromStack, rooms,
  saveAsRoom, suggestion, unplaceRoom,
} from "../../state/roomsStore";
import { appName, entries, folded, toggleFold } from "../../state/sidebar";
import { keyOf, pilesOf, type SbEntry } from "../../state/sidebarModel";
import type { PaneName } from "../../state/threadModel";
import { focusedId, layout, maxPanes } from "../../state/store";
import { endDrag, sbDrag } from "./dnd";
import { Miniature, roomColor } from "./Miniature";
import { EntryIcon, EntryRow, type MenuAt } from "./rows";

const paneName = (appId: string, viewId: string) => (appId === CORE ? pageTitle(viewId) : appName(appId));
const HALL_KEY = "rooms:hall";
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
  const live = entries.value;
  const l = layout.value;
  const maxCols = maxPanes.value as Mode;
  const cols = l.items.filter((i) => i.slot === "pane").length;
  const fid = focusedId.value;
  const focusKey = fid ? paneKeyOf(l, fid, maxCols) : null;
  const sugg = suggestion.value;
  const hall = hallway(list, live, appName);
  const piles = pilesOf(live, appName).piles;
  const [editing, setEditing] = useState<string | null>(null);
  const empty = !l.items.some((i) => i.slot === "pane" || i.slot === "dock");

  const rowOf = (e: SbEntry, sibs: string, pane: PaneName | null = null) => (
    <EntryRow key={keyOf(e)} node={{ entry: e, children: [] }} onMenu={onMenu} snooze pane={pane} sibs={sibs} />
  );

  // ---- the room you are in, or Loose
  const loose = !cur && !empty ? roomFromArrangement(l, live, { maxCols, now: 0 }, { id: "rm_loose000", name: "Loose", origin: "save", focusedId: fid }) : null;
  const top = cur ? (
    <section class="rm-here" aria-label={`In ${cur.name}`}>
      <header class="rm-head">
        <span class="rm-dot" style={{ background: roomColor(cur) }} aria-hidden="true" />
        {editing === cur.id ? <RenameField room={cur} done={() => setEditing(null)} /> : (
          <button type="button" class="rm-name" title="Rename (F2)" onDblClick={() => setEditing(cur.id)} onKeyDown={(ev) => { if (ev.key === "F2") { ev.preventDefault(); setEditing(cur.id); } }}>{cur.name}</button>
        )}
        {cur.zoom && <span class="rm-badge">One pane</span>}
        <button type="button" class="rm-ghost" onClick={leaveRoom} aria-label={`Leave ${cur.name}, keep the panes on screen`}>Leave</button>
      </header>
      <Miniature room={cur} size="big" focusKey={focusKey} />
    </section>
  ) : loose ? (
    <section class="rm-here loose" aria-label="Loose">
      <header class="rm-head">
        <span class="rm-name static">Loose</span>
        <button type="button" class="rm-save" onClick={() => saveAsRoom()}><Icon name="plus" size={12} />Save as room</button>
      </header>
      <Miniature room={loose} size="big" loose focusKey={focusKey} />
    </section>
  ) : null;

  // ---- other rooms
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? others : others.slice(0, LIST_ROWS);
  const more = others.length - shown.length;
  const [active, setActive] = useState<string | null>(null);
  const curRow = active && shown.some((r) => r.id === active) ? active : shown[0]?.id ?? null;
  const focusRow = (id: string) => { setActive(id); requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-room-row="${id}"]`)?.focus()); };
  const rowKey = (r: Room, k: number) => (ev: KeyboardEvent) => {
    if (editing) return;
    const go = (to: number) => { const t = shown[Math.max(0, Math.min(shown.length - 1, to))]; if (t) focusRow(t.id); };
    if (ev.altKey && (ev.key === "ArrowUp" || ev.key === "ArrowDown")) {
      ev.preventDefault();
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
    else if (ev.key === "Delete" || ev.key === "Backspace") { ev.preventDefault(); deleteRoomWithUndo(r.id); go(k); }
  };

  const roomRow = (r: Room, k: number) => {
    const meta = `${roomSummary(r)}. Last here ${ago(r.visitedAt).toLowerCase()}.`;
    return (
      <RoomRow key={r.id} r={r} meta={meta} tab={curRow === r.id ? 0 : -1} editing={editing === r.id} onDone={() => setEditing(null)} onKey={rowKey(r, k)}
        onRename={() => setEditing(r.id)} />
    );
  };

  // ---- hallway
  const hallOpen = hall.loose.length > HALL_FOLD_AT ? folded.value.has(`open:${HALL_KEY}`) : !folded.value.has(HALL_KEY);
  const toggleHall = () => toggleFold(hall.loose.length > HALL_FOLD_AT ? `open:${HALL_KEY}` : HALL_KEY);
  const [hallOver, setHallOver] = useState(false);

  return (
    <div class="rm-body">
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
      {!list.length && (
        <div class="rm-empty">
          <p>Rooms remember how you arrange your panes.</p>
          {!top && !empty && <button type="button" class="rm-save" onClick={() => saveAsRoom()}>Save this as a room</button>}
          {empty && <p class="sub">Open two apps side by side, then save them as a room.</p>}
        </div>
      )}
      {list.length === 1 && cur && !folded.value.has(HINT_KEY) && (
        <p class="rm-hint">Split the screen and save another to switch between them. <button type="button" class="rm-link" onClick={() => toggleFold(HINT_KEY)}>Got it</button></p>
      )}

      {cur && (() => {
        const rows = roomRows(cur, live, piles);
        return rows.length ? (
          <div class="rm-tabs" aria-label={`In ${cur.name}`} role="group">
            {rows.map((x) => rowOf(x.entry, `room:${cur.id}`, paneMark(x.pane, cols)))}
          </div>
        ) : null;
      })()}

      {shown.length > 0 && (
        <div class="rm-list" role="listbox" aria-label="Rooms">
          {shown.map(roomRow)}
          {more > 0 && (
            <button type="button" class="rm-all" aria-expanded="false" onClick={() => setShowAll(true)}>All rooms ({others.length + (cur ? 1 : 0)})</button>
          )}
        </div>
      )}
      {list.length > 0 && !empty && (
        <button type="button" class="rm-add" onClick={() => saveAsRoom()} aria-label="Save the panes on screen as a new room"><Icon name="plus" size={12} />Save as room</button>
      )}

      <section class="rm-hall" aria-label="Hallway">
        <div class="rm-hall-head" data-over={hallOver ? "" : undefined}
          onDragOver={(ev: DragEvent) => { if (!sbDrag.value) return; ev.preventDefault(); if (!hallOver) setHallOver(true); }}
          onDragLeave={() => setHallOver(false)}
          onDrop={(ev: DragEvent) => { const src = sbDrag.value; setHallOver(false); if (!src) return; ev.preventDefault(); endDrag(); moveEntryToHallway(src); }}>
          <button type="button" class="t" aria-expanded={hallOpen} onClick={toggleHall}>
            <span class="sb-fstack">{hall.loose.slice(0, 3).map((e) => <EntryIcon key={keyOf(e)} e={e} size={13} />)}</span>
            Hallway <span class="sb-meta num">{hall.loose.length}</span>
          </button>
        </div>
        {hallOpen && hall.loose.map((e) => rowOf(e, "rooms:hall"))}
        {hallOpen && hall.piles.map((p) => (
          <div key={p.id} class="rm-pile">
            <span class="dot" style={{ background: p.color }} aria-hidden="true" />
            <span class="t">{p.title}</span>
            <span class="sb-meta num">{p.entries.length}</span>
            <button type="button" class="rm-ghost" onClick={() => roomFromStack(p.id, p.title)} aria-label={`Make a room from ${p.title}`}>Make room</button>
          </div>
        ))}
      </section>
    </div>
  );
}

function RoomRow({ r, meta, tab, editing, onDone, onKey, onRename }: { r: Room; meta: string; tab: number; editing: boolean; onDone: () => void; onKey: (ev: KeyboardEvent) => void; onRename: () => void }) {
  const [over, setOver] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const run = (f: () => void) => () => { setMenu(null); f(); };
  return (
    <div class="rm-row" role="option" aria-selected="false" aria-label={`${r.name}, ${meta}`} tabIndex={tab} data-room-row={r.id} data-over={over ? "" : undefined}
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
        {editing ? <RenameField room={r} done={onDone} /> : <span class="nm">{r.name}{r.pinned && <Icon name="pin" size={10} />}</span>}
        <span class="meta">{meta}</span>
      </span>
      {menu && (
        <Popover x={menu.x} y={menu.y} width={220} onClose={() => setMenu(null)} label={`${r.name} menu`}>
          <MenuItem icon="columns" onClick={run(() => enterRoom(r.id))}>Enter</MenuItem>
          <MenuItem icon="edit" onClick={run(onRename)}>Rename</MenuItem>
          {r.pinned && <MenuItem icon="pin" onClick={run(() => unplaceRoom(r.id))}>Back to recent order</MenuItem>}
          <MenuSep />
          <MenuItem icon="trash" danger onClick={run(() => deleteRoomWithUndo(r.id))}>Delete room</MenuItem>
        </Popover>
      )}
    </div>
  );
}

function RenameField({ room, done }: { room: Room; done: () => void }) {
  return (
    <input class="rm-rename" aria-label={`Rename ${room.name}`} defaultValue={room.name} maxLength={60} autoFocus
      onClick={(ev) => ev.stopPropagation()}
      onKeyDown={(ev) => {
        ev.stopPropagation();
        if (ev.key === "Enter") { renameRoomTo(room.id, (ev.currentTarget as HTMLInputElement).value); done(); }
        else if (ev.key === "Escape") done();
      }}
      onBlur={(ev) => { renameRoomTo(room.id, (ev.currentTarget as HTMLInputElement).value); done(); }} />
  );
}
