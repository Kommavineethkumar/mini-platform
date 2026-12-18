// Rooms on a tablet (Labs, `labs.tabletrooms`; mobile.html#tablet-rooms): the views. The Rooms button in the top band, the
// Rooms sheet (a bottom sheet of room cards, each the miniature Rooms already draws), and the slide-over's tab and its
// Pin in / Close bar. Every part draws nothing unless `tabletMode` (store.ts) is on, which it never is with the lab off.
// The pure part is state/tabletRooms.ts, the live part state/tabletRoomsStore.ts. Styles: tabletRooms.css.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, useOverlayHold, useOverlayReady } from "@mini/kit";
import { announce } from "../state/announce";
import { CORE, columns, dockOf, type ViewItem } from "../state/layout";
import { pageTitle } from "../state/pages";
import { cellsOf, type Room } from "../state/rooms";
import { currentRoomId, rooms, saveAsRoom } from "../state/roomsStore";
import { appName } from "../state/sidebar";
import { layout, phoneMode, tabletMode } from "../state/store";
import { paneCountWords, roomCardLabel, stepCard } from "../state/tabletRooms";
import { closeRoomsSheet, enterFromSheet, openRoomsSheet, pinSlideIn, roomsSheetMode, roomsSheetOpen, setSlide, slideOpen, slideView } from "../state/tabletRoomsStore";
import { returnFocus } from "./focusReturn";
import { Miniature } from "./sidebar/Miniature";
import "./sidebar/rooms.css";
import "./tabletRooms.css";

const nameOf = (p: { appId: string; viewId: string }) => (p.appId === CORE ? pageTitle(p.viewId) : appName(p.appId));
const editable = (t: EventTarget | null) => t instanceof Element && !!t.closest("input, textarea, select, [contenteditable]");

/** Nothing in the shell currently holds keyboard focus. */
const unplacedFocus = (el: Element | null) => !el || el === document.body || el === document.documentElement;

/** Prefer the current room, the first card, or the always-present close handle. */
function focusFirstRoomControl(sheet: HTMLElement | null) {
  const first = sheet?.querySelector<HTMLElement>('.tr-card[aria-current="true"]')
    ?? sheet?.querySelector<HTMLElement>(".tr-card") ?? sheet?.querySelector<HTMLElement>(".tr-grab");
  first?.focus();
}

/** The Rooms button in the top band: there only in the tablet mode. */
export function TabletRoomsButton() {
  if (!tabletMode.value) return null;
  const open = roomsSheetOpen.value;
  return (
    <button type="button" class="tr-band-btn nodrag" aria-haspopup="dialog" aria-expanded={open} title="Rooms" onClick={() => { if (open) closeRoomsSheet(); else openRoomsSheet(); }}>
      <Icon name="columns" size={16} /><span>Rooms</span>
    </button>
  );
}

/** Mounted with the other overlays (frame/FrameOverlays.tsx). The shell at phone widths (labs.phoneshell) shows it too. */
export function RoomsSheetMount() {
  if (!roomsSheetMode() || !roomsSheetOpen.value) return null;
  return <RoomsSheet />;
}

/** How many cards stand in the sheet's first row (for Up and Down). */
function rowLength(list: HTMLElement | null): number {
  if (!list) return 1;
  const cards = [...list.querySelectorAll<HTMLElement>(".tr-card")];
  const first = cards[0];
  if (!first || cards.length < 2) return 1;
  const top = first.offsetTop;
  const n = cards.findIndex((c) => c.offsetTop !== top);
  return n < 0 ? cards.length : Math.max(1, n);
}

function RoomsSheet() {
  useOverlayHold("sheet");
  const ready = useOverlayReady();
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const lastFocus = useRef<Element | null>(null);
  const returnTo = useRef<HTMLElement | null>(typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null);
  const grab = useRef<{ y: number; id: number } | null>(null);
  const all = rooms.value;
  const cur = currentRoomId.value;
  const tablet = tabletMode.value;
  const canSave = columns(layout.value).length > 0 || !!dockOf(layout.value);
  const [saved, setSaved] = useState<string | null>(null);

  // Focus the current card when the sheet opens. On close, restore only focus the sheet still owns.
  useLayoutEffect(() => {
    const sheet = box.current;
    const back = returnTo.current;
    focusFirstRoomControl(sheet);
    return () => {
      if (!sheet) return;
      const doc = sheet.ownerDocument;
      const active = doc.activeElement;
      if (!unplacedFocus(active) && !sheet.contains(active)) return;
      // A connected opener may now be folded behind the slide-over tab, even before the DOM reflects its new state.
      const pane = back?.closest<HTMLElement>(".pane[data-pane]");
      const folded = pane?.dataset.slideOver === "shut" || (pane && !slideOpen.peek() && slideView()?.id === pane.dataset.pane);
      if (!folded && returnFocus(back)) return;
      returnFocus(doc.querySelector<HTMLButtonElement>(".tr-band-btn"));
    };
  }, []);
  // Room changes (including another window's deletion) or a layout change can remove the active button.
  // Keep the modal operable without replacing any focus that intentionally moved elsewhere.
  useLayoutEffect(() => {
    if (lastFocus.current && !lastFocus.current.isConnected && unplacedFocus(document.activeElement)) {
      focusFirstRoomControl(box.current);
    }
  }, [all, canSave]);
  // A card saved from here takes the focus.
  useEffect(() => {
    if (!saved) return;
    box.current?.querySelector<HTMLElement>(`.tr-card[data-room="${saved}"]`)?.focus();
  }, [saved]);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeRoomsSheet(); return; }
    if (e.key === "Tab") {
      // A modal sheet: Tab goes round inside it.
      const f = [...(box.current?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? [])];
      const head = f[0], tail = f[f.length - 1];
      if (!head || !tail) return;
      const at = f.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && at <= 0) { e.preventDefault(); tail.focus(); }
      else if (!e.shiftKey && at === f.length - 1) { e.preventDefault(); head.focus(); }
      return;
    }
    const cards = [...(list.current?.querySelectorAll<HTMLElement>(".tr-card") ?? [])];
    const at = cards.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    const to = stepCard(at, cards.length, rowLength(list.current), e.key);
    if (to === null) return;
    e.preventDefault();
    cards[to]?.focus();
  };
  const save = () => {
    const r = saveAsRoom();
    if (!r) return;
    announce(`Saved as ${r.name}`);
    setSaved(r.id);
  };

  return (
    <>
      <div class="tr-scrim" aria-hidden="true" onClick={closeRoomsSheet} />
      <div ref={box} class="tr-sheet" role="dialog" aria-modal="true" aria-labelledby="tr-sheet-title" aria-describedby="tr-sheet-sub" data-ready={ready ? "" : undefined} onKeyDown={onKey}
        onFocusIn={(e) => { if (e.target instanceof Element) lastFocus.current = e.target; }}>
        {/* Drag the grabber down to put the sheet away (a press does the same). */}
        <button type="button" class="tr-grab" aria-label="Close Rooms"
          onClick={closeRoomsSheet}
          onPointerDown={(e: PointerEvent) => { grab.current = { y: e.clientY, id: e.pointerId }; }}
          onPointerUp={(e: PointerEvent) => { const g = grab.current; grab.current = null; if (g && g.id === e.pointerId && e.clientY - g.y > 48) closeRoomsSheet(); }}
          onPointerCancel={() => { grab.current = null; }}>
          <span aria-hidden="true" />
        </button>
        <header class="tr-head">
          <h2 id="tr-sheet-title">Rooms</h2>
          <span class="tr-actions">
            {canSave && <button type="button" class="tr-btn" onClick={save}><Icon name="plus" size={14} />Save this screen</button>}
            <button type="button" class="tr-btn" onClick={closeRoomsSheet}>Done</button>
          </span>
        </header>
        <p id="tr-sheet-sub" class="tr-sub">
          {all.length
            ? phoneMode.value
              ? "Each card is the screen the room makes. Open one to go through its panes one at a time."
              : "Each card is the screen the room makes. Swipe with two fingers, or along the bottom edge, to move between rooms."
            : "No rooms yet. Arrange your panes, then save them as a room to come back to in one tap."}
        </p>
        {all.length > 0 && (
          <ul ref={list} class="tr-cards" aria-label="Rooms">
            {all.map((r) => <RoomCard key={r.id} room={r} current={r.id === cur} tablet={tablet} />)}
          </ul>
        )}
      </div>
    </>
  );
}

function RoomCard({ room, current, tablet }: { room: Room; current: boolean; tablet: boolean }) {
  const panes = cellsOf(room).cols.map(nameOf);
  const label = roomCardLabel({ name: room.name, panes, current, tablet });
  return (
    <li>
      <button type="button" class="tr-card" data-room={room.id} aria-current={current ? "true" : undefined} aria-label={label}
        onClick={() => { if (!enterFromSheet(room.id)) announce(`Couldn't open ${room.name} here`); }}>
        <Miniature room={room} size="small" />
        <span class="tr-name">{room.name}</span>
        <span class="tr-what" aria-hidden="true">{current ? "You are here" : paneCountWords(panes.length, tablet, panes[2])}</span>
      </button>
    </li>
  );
}

/**
 * The slide-over's controls, inside `.panes` (Panes.tsx). Shut: a tab on the trailing edge naming the app that waits. Out:
 * a bar on the slide-over's leading edge with Pin in (left or right) and Close; Escape closes it too. While it is out it
 * holds the overlay, so native pages under it step aside.
 */
export function SlideControls({ item, open }: { item: ViewItem; open: boolean }) {
  useOverlayHold("slide-over", open);
  const tab = useRef<HTMLButtonElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const refocusTab = useRef<{ item: string; from: Element | null } | null>(null);
  const name = nameOf(item);
  const close = useCallback(() => {
    const from = document.activeElement;
    const pane = document.getElementById(`pane-${item.id}`);
    // Escape closes the slide-over globally, but only focus from the slide-over itself goes back to its tab.
    refocusTab.current = unplacedFocus(from) || toolbar.current?.contains(from) || pane?.contains(from)
      ? { item: item.id, from } : null;
    setSlide(false);
  }, [item.id]);
  useLayoutEffect(() => {
    if (open) return;
    const request = refocusTab.current;
    refocusTab.current = null;
    const active = document.activeElement;
    // The old focus can disappear when the slide-over closes. Don't replace focus another control took in the meantime.
    if (request?.item === item.id && (active === request.from || unplacedFocus(active))) tab.current?.focus();
  }, [open, item.id]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || editable(e.target)) return;
      if (document.querySelector("[role='dialog'], [role='menu'], .mini-menu")) return;
      e.preventDefault();
      close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);
  if (!open) {
    return (
      <button ref={tab} type="button" class="tr-slide-tab" aria-expanded="false" aria-controls={`pane-${item.id}`} aria-label={`Slide over ${name}`} title={`${name}: slide over`}
        onClick={() => setSlide(true)}>
        <Icon name="left" size={14} /><span>{name}</span>
      </button>
    );
  }
  return (
    <div ref={toolbar} class="tr-slide-bar" role="toolbar" aria-orientation="vertical" aria-label={`Slide-over: ${name}`}>
      <button type="button" class="tr-slide-btn" aria-label={`Pin ${name} in on the left`} title="Pin in on the left" onClick={() => pinSlideIn(0)}><Icon name="pin" size={14} /><span>Left</span></button>
      <button type="button" class="tr-slide-btn" aria-label={`Pin ${name} in on the right`} title="Pin in on the right" onClick={() => pinSlideIn(1)}><Icon name="pin" size={14} /><span>Right</span></button>
      <button type="button" class="tr-slide-btn" aria-expanded="true" aria-controls={`pane-${item.id}`} aria-label={`Close the slide-over (${name})`} title="Close" onClick={close}><Icon name="right" size={14} /></button>
    </div>
  );
}
