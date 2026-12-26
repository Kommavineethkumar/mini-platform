// The shell at phone widths (Labs, `labs.phoneshell`; mobile.html#phone-shell "On a phone Mini opens to the Rooms
// miniature"): the home screen. A card for each room, drawn as the screen it makes (the Rooms miniature), with its panes'
// names in the order the strip steps through them (one whose app needs a computer marked "on a computer") and, while Cairn (labs.cairn) is on, the stones drafted or kept from
// those panes. Pressing a card enters that room at its first pane; the strip's Rooms button, or Escape on a pane's name,
// comes back here. Draws nothing unless `phoneMode` (store.ts) is on, which it never is with the lab off.
//
// It reads and enters rooms with Rooms' own functions and shows stones with Cairn's own words; it keeps, sends or changes
// nothing of either. The pure part is state/phoneShell.ts, the live part state/phoneShellStore.ts. Styles: phoneShell.css.
import { useLayoutEffect, useRef } from "preact/hooks";
import { Icon, useOverlayHold, useExit } from "@mini/kit";
import { announce } from "../state/announce";
import { whereLine, type Stone } from "../state/cairn";
import { stones } from "../state/cairnStore";
import { labCairn } from "../state/labs";
import { CORE } from "../state/layout";
import { layoutMode } from "../state/layoutMode";
import { pageTitle } from "../state/pages";
import { cellsOf, type PaneKey, type Room } from "../state/rooms";
import { currentRoomId, rooms, saveAsRoom } from "../state/roomsStore";
import { appName } from "../state/sidebar";
import { phoneMode, sidebarSheet } from "../state/store";
import { stepCard } from "../state/tabletRooms";
import { MAX_CARD_STONES, awayName, homeCardLabel, homeLine, homePaneLine, stonesInRoom, type HomePane } from "../state/phoneShell";
import { enterFromHome, focusPhoneShown, leavePhoneHome, needsComputerItem, phoneHome, phonePanes } from "../state/phoneShellStore";
import { Miniature } from "./sidebar/Miniature";
import "./sidebar/rooms.css";
import "./phoneShell.css";

const nameOf = (p: { appId: string; viewId: string }) => (p.appId === CORE ? pageTitle(p.viewId) : appName(p.appId));

/** A room's panes in the order the strip steps through them (its columns, then its dock), with what the card needs. */
export function roomPanes(room: Room): HomePane[] {
  const c = cellsOf(room);
  const cells = [...c.cols, ...(c.dock ? [c.dock] : [])];
  return cells.map((cell) => {
    const t = room.tabs[room.zoom && cell.key === "c0" ? room.zoom : (cell.key as PaneKey)];
    const urls = [t?.active?.url, ...(t?.recent ?? []).map((r) => r.url)].filter((u): u is string => !!u);
    return { appId: cell.appId, viewId: cell.viewId, name: nameOf(cell), urls };
  });
}

/** A card's names for its panes: one left out here (its app needs a computer, `needsComputerItem`) says so after its name. */
export const cardNames = (panes: readonly HomePane[]): string[] => panes.map((p) => (needsComputerItem(p) ? awayName(p.name) : p.name));

/** Mounted with the other overlays (frame/FrameOverlays.tsx): only in the phone mode, in the shell's own layout. */
export function PhoneHomeMount() {
  if (!phoneMode.value || layoutMode.value !== "shell" || !phoneHome.value) return null;
  return <PhoneHome />;
}

function PhoneHome() {
  // Native pages are drawn above the shell: while the home screen is up they step aside, as for the Rooms sheet.
  useOverlayHold("phone-home");
  const box = useRef<HTMLDivElement>(null);
  useExit(box);
  const list = rooms.value;
  const cur = currentRoomId.value;
  const room = list.find((r) => r.id === cur) ?? null;
  const live = labCairn.value ? stones.value : [];
  const onScreen = phonePanes().steps.length;

  // The room you are in takes the focus (else the first card, else the first button) when the screen comes up.
  useLayoutEffect(() => { focusPhoneShown(); }, []);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Tab") {
      // Over everything else in the mode: Tab goes round inside it.
      const f = [...(box.current?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? [])];
      const head = f[0], tail = f[f.length - 1];
      if (!head || !tail) return;
      const at = f.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && at <= 0) { e.preventDefault(); tail.focus(); }
      else if (!e.shiftKey && at === f.length - 1) { e.preventDefault(); head.focus(); }
      return;
    }
    const cards = [...(box.current?.querySelectorAll<HTMLElement>(".ph-card") ?? [])];
    const at = cards.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    // One card to a row on a phone: Up and Down (and Left and Right) go to the neighbour, Home and End to the ends.
    const to = stepCard(at, cards.length, 1, e.key);
    if (to === null) return;
    e.preventDefault();
    cards[to]?.focus();
  };
  const save = () => {
    const r = saveAsRoom();
    if (r) announce(`Saved as ${r.name}`);
  };

  return (
    <div ref={box} class="ph-home" role="dialog" aria-modal="true" aria-labelledby="ph-home-title" aria-describedby="ph-home-sub" onKeyDown={onKey}>
      <header class="ph-home-head">
        <h2 id="ph-home-title">Rooms</h2>
        {onScreen > 0 && (
          <button type="button" class="ph-home-btn" onClick={() => leavePhoneHome()}>
            <span>{room ? `Back to ${room.name}` : "Back to the panes"}</span>
          </button>
        )}
      </header>
      <p id="ph-home-sub" class="ph-home-sub">{homeLine({ rooms: list.length, panes: onScreen })}</p>
      {list.length > 0 && (
        <ul class="ph-cards" aria-label="Rooms">
          {list.map((r) => <HomeCard key={r.id} room={r} current={r.id === cur} stones={live} />)}
        </ul>
      )}
      <div class="ph-home-acts">
        {onScreen > 0 && !room && <button type="button" class="ph-home-btn" onClick={save}><Icon name="plus" size={14} />Save the panes as a room</button>}
        <button type="button" class="ph-home-btn" onClick={() => { leavePhoneHome(false); sidebarSheet.value = true; }}><Icon name="sidebar" size={14} />Open the sidebar</button>
      </div>
    </div>
  );
}

function HomeCard({ room, current, stones: all }: { room: Room; current: boolean; stones: readonly Stone[] }) {
  const panes = roomPanes(room);
  const names = cardNames(panes);
  const mine = stonesInRoom(panes, all);
  const drafts = mine.filter((s) => s.state === "draft").length;
  const label = homeCardLabel({ name: room.name, panes: names, current, stones: mine.length, drafts });
  const more = mine.length - MAX_CARD_STONES;
  return (
    <li>
      <button type="button" class="ph-card" data-room={room.id} aria-current={current ? "true" : undefined} aria-label={label}
        onClick={() => { if (!enterFromHome(room.id)) announce(`Couldn't open ${room.name} here`); }}>
        <Miniature room={room} size="small" />
        <span class="ph-card-top">
          <span class="ph-card-name">{room.name}</span>
          {current && <span class="ph-card-here" aria-hidden="true">You are here</span>}
        </span>
        <span class="ph-card-panes" aria-hidden="true">{homePaneLine(names)}</span>
        {mine.length > 0 && (
          <span class="ph-stones" aria-hidden="true">
            {mine.slice(0, MAX_CARD_STONES).map((s) => (
              <span key={s.id} class="ph-stone" data-state={s.state}>
                <Icon name="bookmark" size={12} />
                <span class="ph-stone-text">{whereLine(s)}</span>
                {s.state === "draft" && <span class="ph-stone-draft">Draft</span>}
              </span>
            ))}
            {more > 0 && <span class="ph-stone-more">{more} more</span>}
          </span>
        )}
      </button>
    </li>
  );
}
