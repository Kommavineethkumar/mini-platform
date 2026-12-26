// Lanes (labs.lanes; sidebar.html#lanes, CRITIQUE: "Lanes should be a Rooms state"): the room you are in, drawn as a few
// named horizontal lanes ("Reading", "Doing", "Waiting") in place of its usual list of tabs. Each item is a chip: drag it to
// another lane or another place in its lane, and it zips across to where it landed (no motion under Reduce Motion). Open on
// a lane puts its items side by side. Nothing opens or closes; every change has an Undo in its toast.
//
// Keys: Left and Right move between items of a lane, Up and Down between lanes; Alt+Up and Alt+Down move the item to the
// lane above or below, Alt+Left and Alt+Right move it within its lane; Enter shows it; the context-menu key opens its menu.
// On a lane's name: F2 renames, Alt+Up and Alt+Down move the lane. The model is state/lanes.ts, the actions
// state/lanesStore.ts. Styles: lanes.css.
import "./lanes.css";
import type { ComponentChild } from "preact";
import { useRef, useState } from "preact/hooks";
import { Icon, MenuItem, MenuSep, Popover, useFlip } from "@mini/kit";
import { MAX_LANES, type Lane, type LaneGroup } from "../../state/lanes";
import { peekName, type PeekItem } from "../../state/lanesPeek";
import {
  addLaneTo, currentLanes, dropIntoLane, hidePeek, moveItemToLane, moveLaneBy, openLane, openPeekItem, peekedLanes, removeLaneWithUndo, renameLaneTo, stepItemLane, stepItemWithin,
} from "../../state/lanesStore";
import { isPrivate, type Room } from "../../state/rooms";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { sidebarCommand } from "./commands";
import { endDrag, sbDrag, startDrag } from "./dnd";
import { EntryIcon, type MenuAt } from "./rows";

/** How long a chip that just landed keeps its ring. */
const LANDED_MS = 700;

const focusItem = (k: string) => requestAnimationFrame(() => document.querySelector<HTMLElement>(`.rm-lanes [data-lane-item="${CSS.escape(k)}"] .rm-chip-b`)?.focus());
const focusLaneName = (id: string) => requestAnimationFrame(() => document.querySelector<HTMLElement>(`.rm-lanes [data-lane="${CSS.escape(id)}"] .rm-lane-name`)?.focus());

export function Lanes({ onMenu }: { onMenu: (m: MenuAt) => void }) {
  const now = currentLanes.value;
  const root = useRef<HTMLElement>(null);
  const [active, setActive] = useState<string | null>(null);
  const [landed, setLanded] = useState<string | null>(null);
  const [over, setOver] = useState<{ lane: string; before: string | null } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ lane: Lane; x: number; y: number } | null>(null);
  const groups: LaneGroup[] = now?.groups ?? [];
  // The FLIP runs when an item changes lane or place: its key carries its lane, so a move between lanes is a reorder.
  useFlip(groups.flatMap((g) => g.rows.map((r) => `${g.lane.id}:${keyOf(r.entry)}`)), root, { selector: ".rm-chip[data-flip-key]" });
  if (!now) return null;
  const room: Room = now.room;
  const inRoom = new Set(groups.flatMap((g) => g.rows.map((r) => keyOf(r.entry))));
  const shownIn = (g: LaneGroup) => g.rows.map((r) => keyOf(r.entry));
  const allKeys = groups.flatMap(shownIn);
  const tabKey = active && inRoom.has(active) ? active : allKeys[0] ?? null;

  const land = (k: string) => { setLanded(k); setTimeout(() => setLanded((x) => (x === k ? null : x)), LANDED_MS); };
  const moved = (e: SbEntry, ok: boolean) => { const k = keyOf(e); if (ok) land(k); setActive(k); focusItem(k); };

  // ---- drag and drop: a chip dragged within the room's lanes, or a tab from outside the room (the hallway) dropped onto a
  // lane, which puts it in the room and that lane in one move. A drop elsewhere (another room's row, the hallway) is theirs.
  const dragOk = () => { const src = sbDrag.value; return !!src && !isPrivate(src); };
  const overChip = (g: LaneGroup, i: number, ev: DragEvent) => {
    if (!dragOk()) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
    const el = ev.currentTarget as HTMLElement;
    const r = el.getBoundingClientRect();
    const keys = shownIn(g);
    const before = (ev.clientX < r.left + r.width / 2 ? keys[i] : keys[i + 1]) ?? null;
    if (over?.lane !== g.lane.id || over.before !== before) setOver({ lane: g.lane.id, before });
  };
  const overLane = (g: LaneGroup, ev: DragEvent) => {
    if (!dragOk()) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
    if (over?.lane !== g.lane.id) setOver({ lane: g.lane.id, before: null });
  };
  const leaveLane = (g: LaneGroup, ev: DragEvent) => {
    const to = ev.relatedTarget as Node | null;
    if (to && (ev.currentTarget as HTMLElement).contains(to)) return;
    if (over?.lane === g.lane.id) setOver(null);
  };
  const drop = (g: LaneGroup, ev: DragEvent) => {
    const src = sbDrag.value;
    const at = over?.lane === g.lane.id ? over.before : null;
    setOver(null);
    if (!src || !dragOk()) return;
    ev.preventDefault();
    ev.stopPropagation();
    endDrag();
    moved(src, inRoom.has(keyOf(src)) ? moveItemToLane(room.id, src, g.lane.id, at, shownIn(g)) : dropIntoLane(room.id, src, g.lane.id, at, shownIn(g)));
  };

  // ---- keys on a chip
  const chipKey = (g: LaneGroup, gi: number, i: number, e: SbEntry) => (ev: KeyboardEvent) => {
    if (ev.key === "ContextMenu" || (ev.shiftKey && ev.key === "F10")) {
      ev.preventDefault();
      const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
      onMenu({ e, x: r.left, y: r.bottom });
      return;
    }
    if (ev.metaKey || ev.ctrlKey) return;
    if (ev.altKey) {
      if (ev.key === "ArrowUp" || ev.key === "ArrowDown") { ev.preventDefault(); moved(e, stepItemLane(room.id, e, ev.key === "ArrowUp" ? -1 : 1)); }
      else if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") { ev.preventDefault(); moved(e, stepItemWithin(room.id, e, ev.key === "ArrowLeft" ? -1 : 1, shownIn(g))); }
      return;
    }
    const go = (key: string | undefined) => { if (key) { setActive(key); focusItem(key); } };
    const row = shownIn(g);
    if (ev.key === "ArrowRight") { ev.preventDefault(); go(row[Math.min(row.length - 1, i + 1)]); }
    else if (ev.key === "ArrowLeft") { ev.preventDefault(); go(row[Math.max(0, i - 1)]); }
    else if (ev.key === "Home") { ev.preventDefault(); go(row[0]); }
    else if (ev.key === "End") { ev.preventDefault(); go(row[row.length - 1]); }
    else if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      // The nearest lane above or below that has items, at about the same place.
      const step = ev.key === "ArrowDown" ? 1 : -1;
      for (let j = gi + step; j >= 0 && j < groups.length; j += step) {
        const gj = groups[j];
        const other = gj ? shownIn(gj) : [];
        if (other.length) { go(other[Math.min(other.length - 1, i)]); break; }
      }
    }
  };

  const laneHead = (g: LaneGroup) => {
    const n = g.rows.length;
    const lane = g.lane;
    return (
      <header class="rm-lane-head">
        {editing === lane.id ? <LaneNameField lane={lane} done={(v) => { setEditing(null); if (v !== null) renameLaneTo(room.id, lane.id, v); focusLaneName(lane.id); }} /> : (
          <button type="button" class="rm-lane-name" title="Rename (F2)" aria-label={`${lane.name}, ${n} ${n === 1 ? "item" : "items"}. Rename`}
            aria-keyshortcuts="F2 Alt+ArrowUp Alt+ArrowDown"
            onClick={() => setEditing(lane.id)}
            onKeyDown={(ev) => {
              if (ev.key === "F2") { ev.preventDefault(); setEditing(lane.id); }
              else if (ev.altKey && (ev.key === "ArrowUp" || ev.key === "ArrowDown")) { ev.preventDefault(); moveLaneBy(room.id, lane.id, ev.key === "ArrowUp" ? -1 : 1); focusLaneName(lane.id); }
              else if (ev.key === "ContextMenu" || (ev.shiftKey && ev.key === "F10")) { ev.preventDefault(); const r = ev.currentTarget.getBoundingClientRect(); setMenu({ lane, x: r.left, y: r.bottom }); }
            }}>
            {lane.name}
          </button>
        )}
        <span class="sb-meta num" aria-hidden="true">{n}</span>
        <button type="button" class="rm-ghost rm-lane-open" disabled={!n} title={n ? `Open ${lane.name} side by side` : `${lane.name} is empty`}
          aria-label={`Open ${lane.name}: its items side by side`} onClick={() => { openLane(room.id, lane.id, (e) => sidebarCommand(e, "activate")); }}>
          <Icon name="beside" size={12} />Open
        </button>
        <button type="button" class="rm-ghost rm-lane-more" aria-label={`${lane.name} lane menu`} title={`${lane.name} lane menu`} aria-haspopup="menu"
          onClick={(ev) => { const r = (ev.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ lane, x: r.left, y: r.bottom + 4 }); }}>
          <Icon name="more" size={12} />
        </button>
      </header>
    );
  };

  const chip = (g: LaneGroup, gi: number, i: number, e: SbEntry) => {
    const k = keyOf(e);
    const keys = shownIn(g);
    const dropHere = over?.lane === g.lane.id ? (over.before === k ? "before" : over.before === null && i === keys.length - 1 ? "after" : undefined) : undefined;
    return (
      <li key={k} class={`rm-chip${e.selected ? " sel" : ""}${sbDrag.value && keyOf(sbDrag.value) === k ? " lifting" : ""}`} data-flip-key={k} data-lane-item={k}
        data-drop={dropHere} data-landed={landed === k ? "" : undefined} draggable={!e.redacted && !e.private}
        onDragStart={(ev) => { ev.stopPropagation(); startDrag(e, ev); }} onDragEnd={(ev) => { setOver(null); endDrag(ev); }}
        onDragOver={(ev) => overChip(g, i, ev)} onDrop={(ev) => drop(g, ev)}
        onContextMenu={(ev) => { ev.preventDefault(); onMenu({ e, x: ev.clientX, y: ev.clientY }); }}>
        <button type="button" class="rm-chip-b" tabIndex={tabKey === k ? 0 : -1} title={e.title} aria-current={e.selected ? "true" : undefined}
          aria-label={`${e.title}, in ${g.lane.name}${e.private ? ", private" : ""}`} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight"
          onFocus={() => setActive(k)} onKeyDown={chipKey(g, gi, i, e)} onClick={() => { void sidebarCommand(e, "activate"); }}>
          <EntryIcon e={e} size={13} />
          <span class="t">{e.title}</span>
        </button>
      </li>
    );
  };

  const run = (f: () => void) => () => { setMenu(null); f(); };
  const at = menu ? groups.findIndex((g) => g.lane.id === menu.lane.id) : -1;
  return (
    <section class="rm-lanes" aria-label={`${room.name} in lanes`} ref={root}>
      {groups.map((g, gi) => (
        <section key={g.lane.id} class="rm-lane" aria-label={`${g.lane.name}, ${g.rows.length} ${g.rows.length === 1 ? "item" : "items"}`} data-lane={g.lane.id}
          data-over={over?.lane === g.lane.id ? "" : undefined}
          onDragOver={(ev) => overLane(g, ev)} onDragLeave={(ev) => leaveLane(g, ev)} onDrop={(ev) => drop(g, ev)}>
          {laneHead(g)}
          {g.rows.length ? (
            <ul class="rm-lane-items" aria-label={g.lane.name}>{g.rows.map((r, i) => chip(g, gi, i, r.entry))}</ul>
          ) : <p class="rm-lane-empty">Drag items here</p>}
        </section>
      ))}
      {groups.length < MAX_LANES && (
        <button type="button" class="rm-add rm-lane-add" onClick={() => { const id = addLaneTo(room.id); if (id) setEditing(id); }}><Icon name="plus" size={12} />Add a lane</button>
      )}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={220} onClose={() => setMenu(null)} label={`${menu.lane.name} lane menu`}>
          <MenuItem icon="beside" onClick={run(() => { openLane(room.id, menu.lane.id, (e) => sidebarCommand(e, "activate")); })}>Open side by side</MenuItem>
          <MenuItem icon="edit" onClick={run(() => setEditing(menu.lane.id))}>Rename</MenuItem>
          {at > 0 && <MenuItem icon="up" onClick={run(() => { moveLaneBy(room.id, menu.lane.id, -1); })}>Move up</MenuItem>}
          {at >= 0 && at < groups.length - 1 && <MenuItem icon="down" onClick={run(() => { moveLaneBy(room.id, menu.lane.id, 1); })}>Move down</MenuItem>}
          {groups.length < MAX_LANES && <MenuItem icon="plus" onClick={run(() => { const id = addLaneTo(room.id); if (id) setEditing(id); })}>Add a lane</MenuItem>}
          {groups.length > 1 && <MenuSep />}
          {groups.length > 1 && <MenuItem icon="trash" danger onClick={run(() => { removeLaneWithUndo(room.id, menu.lane.id); })}>Remove lane</MenuItem>}
        </Popover>
      )}
    </section>
  );
}

function LaneNameField({ lane, done }: { lane: Lane; done: (value: string | null) => void }) {
  // Settled once Enter, Escape or blur has decided: the blur that follows unmounting must not save after an Escape.
  const settled = useRef(false);
  const finish = (value: string | null) => { if (settled.current) return; settled.current = true; done(value); };
  return (
    <input class="rm-rename rm-lane-rename" aria-label={`Rename ${lane.name}`} defaultValue={lane.name} maxLength={30}
      ref={(el) => { if (el && !settled.current && document.activeElement !== el) { el.focus(); el.select(); } }}
      onKeyDown={(ev) => { ev.stopPropagation(); if (ev.key === "Enter") finish(ev.currentTarget.value); else if (ev.key === "Escape") finish(null); }}
      onBlur={(ev) => finish(ev.currentTarget.value)} />
  );
}

const PANE_WORDS: Record<string, string> = { c0: "left pane", c1: "middle pane", c2: "right pane", dock: "dock", side: "sidebar panel" };

/**
 * A room you are not in, shown as lanes, read only (state/lanesPeek.ts): its open items and the ones it remembers, in its
 * own lanes, with what the room does not keep said under them. Nothing can be moved or renamed here. Pressing an item
 * enters the room first, then brings the item up. Arrows move between items, Escape (or Done) closes it.
 */
export function LanesPeek({ onDone }: { onDone?: (roomId: string) => void }) {
  const now = peekedLanes.value;
  const root = useRef<HTMLElement>(null);
  const [active, setActive] = useState<string | null>(null);
  if (!now) return null;
  const { room, peek } = now;
  const flat = peek.groups.flatMap((g) => g.items.map((i) => i.key));
  const tabKey = active && flat.includes(active) ? active : flat[0] ?? null;
  const close = () => { hidePeek(); onDone?.(room.id); };
  const go = (k: string | undefined) => {
    if (!k) return;
    setActive(k);
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-peek-item="${CSS.escape(k)}"]`)?.focus());
  };
  const onKey = (k: string) => (ev: KeyboardEvent) => {
    const at = flat.indexOf(k);
    if (ev.key === "ArrowRight" || ev.key === "ArrowDown") { ev.preventDefault(); go(flat[Math.min(flat.length - 1, at + 1)]); }
    else if (ev.key === "ArrowLeft" || ev.key === "ArrowUp") { ev.preventDefault(); go(flat[Math.max(0, at - 1)]); }
    else if (ev.key === "Home") { ev.preventDefault(); go(flat[0]); }
    else if (ev.key === "End") { ev.preventDefault(); go(flat[flat.length - 1]); }
  };
  const item = (g: { lane: Lane }, i: PeekItem) => {
    const name = peekName(i);
    const where = [i.entry ? "" : "not open", i.pane ? `was in the ${PANE_WORDS[i.pane] ?? "room"}` : ""].filter(Boolean).join(", ");
    return (
      <li key={i.key} class="rm-chip rm-peek-chip" data-closed={i.entry ? undefined : ""}>
        <button type="button" class="rm-chip-b" data-peek-item={i.key} tabIndex={tabKey === i.key ? 0 : -1} title={i.entry ? `Enter ${room.name} and show ${name}` : `${name}: not open. Enter ${room.name}`}
          aria-label={`${name}, in ${g.lane.name}${where ? `, ${where}` : ""}. Enters ${room.name}`}
          onFocus={() => setActive(i.key)} onKeyDown={onKey(i.key)} onClick={() => { openPeekItem(room.id, i, (e) => sidebarCommand(e, "activate")); }}>
          {i.entry ? <EntryIcon e={i.entry} size={13} /> : <Icon name="clock" size={13} />}
          <span class="t">{name}</span>
        </button>
      </li>
    );
  };
  return (
    <section class="rm-lanes rm-peek" aria-label={`${room.name} in lanes, read only`} ref={root}
      onKeyDown={(ev) => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); close(); } }}>
      <header class="rm-peek-head">
        <span class="t">{room.name}</span>
        <span class="rm-badge">Read only</span>
        <button type="button" class="rm-ghost" onClick={close} aria-label={`Done, hide ${room.name}'s lanes`}>Done</button>
      </header>
      <p class="rm-peek-sub">{`${peek.open} open, ${peek.closed} not open. Pressing one enters ${room.name} first.`}</p>
      {peek.groups.map((g) => (
        <section key={g.lane.id} class="rm-lane" aria-label={`${g.lane.name}, ${g.items.length} ${g.items.length === 1 ? "item" : "items"}`} data-lane={g.lane.id}>
          <header class="rm-lane-head">
            <span class="rm-lane-name">{g.lane.name}</span>
            <span class="sb-meta num" aria-hidden="true">{g.items.length}</span>
          </header>
          {g.items.length ? <ul class="rm-lane-items" aria-label={g.lane.name}>{g.items.map((i) => item(g, i))}</ul> : <p class="rm-lane-empty">Nothing here</p>}
        </section>
      ))}
      {peek.missing.length > 0 && (
        <ul class="rm-peek-missing" aria-label="Not kept for this room">{peek.missing.map((m) => <li key={m}>{m}</li>)}</ul>
      )}
    </section>
  );
}

/**
 * The rail (the sidebar collapsed, as Dusk sets it): with the room you are in shown as lanes, its items come in their lanes,
 * each lane a small labelled group of icons (empty lanes left out), then the other tabs as the rail always lists them.
 * `button` draws one item the way the rail draws a tab. Null when the room is not shown as lanes.
 */
export function RailLanes({ button, rest }: { button: (e: SbEntry) => ComponentChild; rest: readonly SbEntry[] }) {
  const now = currentLanes.value;
  if (!now) return null;
  const inRoom = new Set(now.groups.flatMap((g) => g.rows.map((r) => keyOf(r.entry))));
  const others = rest.filter((e) => !inRoom.has(keyOf(e)));
  return (
    <>
      {now.groups.filter((g) => g.rows.length).map((g) => (
        <section key={g.lane.id} class="rm-rail-lane" aria-label={`${now.room.name}, ${g.lane.name}, ${g.rows.length} ${g.rows.length === 1 ? "item" : "items"}`} data-lane={g.lane.id}>
          <span class="rm-rail-name" title={g.lane.name} aria-hidden="true">{g.lane.name}</span>
          {g.rows.map((r) => button(r.entry))}
        </section>
      ))}
      {others.length > 0 && (
        <section class="rm-rail-lane rm-rail-rest" aria-label={`Not in ${now.room.name}, ${others.length} ${others.length === 1 ? "tab" : "tabs"}`}>
          <span class="rm-rail-name" aria-hidden="true">Other</span>
          {others.map((e) => button(e))}
        </section>
      )}
    </>
  );
}
