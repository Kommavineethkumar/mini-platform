// Standing in the Commons, the shell's side (Labs, `labs.commons`; pure logic in state/commons.ts, drawn by frame/Commons.tsx).
// While the view is up the stage shows the panes on screen as cards standing around you, and where you face is the focused
// pane: turning to a card calls `focusView`, the same one signal every "this pane" feature already reads. Nothing about the
// layout changes: the view only reads the panes and the focus, so going back to the panes shows every pane where it was.
//
// Only while the lab switch `labCommons` (core setting labs.commons) is on. The arrangement and the turn are kept in memory
// for this window only; nothing is written anywhere and nothing leaves the device. Who else is here comes only from what the
// shell already knows on this device (Passing paper's window record, Phone as a remote hand's cursor).
import { batch, computed, effect, signal } from "@preact/signals";
import { announce } from "./announce";
import { lockedNow } from "./audience";
import {
  anglesFor, dragTurn, facingIndex, FIELD, FINE_STEP, nearestIndex, presenceOf, reachOf, stepTurn, wrap, type Arrangement, type Presence, type WindowLine,
} from "./commons";
import { columnSlots, dockOf, type ViewItem } from "./layout";
import { layoutMode } from "./layoutModeModel";
import { labCommons, labPaper, labRemoteHand } from "./labSignals";
import { PRESENCE_KEY, windowName } from "./paperRoomsStore";
import { faded } from "./remoteHand";
import { handCursor } from "./remoteHandStore";
import { currentRoom, currentRoomId } from "./roomsStore";
import { selfWindowId } from "./runtimeBus";
import { focused, focusView, layout, peerWindows } from "./store";

/** The view is up (this window only). */
export const commonsOpen = signal(false);
/** How the cards stand. */
export const commonsArrangement = signal<Arrangement>("arc");
/** Where you face, in degrees (state/commons.ts). */
export const commonsYaw = signal(0);
/** Bumped while the view is up, so who is here is read again (another window's record, the phone's cursor fading). */
export const presenceTick = signal(0);

/** The panes on screen, left to right, then the dock: the cards of the Commons. Hidden columns are not on screen, so not here. */
export function commonsCardsOf(l: typeof layout.value): ViewItem[] {
  const cols = columnSlots(l, l.mode).filter((c): c is ViewItem => c !== null);
  const dock = dockOf(l);
  return dock ? [...cols, dock] : cols;
}
export const commonsCards = computed(() => commonsCardsOf(layout.value));
export const commonsAngles = computed(() => anglesFor(commonsArrangement.value, commonsCards.value.length));
const reachNow = () => reachOf(commonsArrangement.peek(), commonsCards.peek().length);
/** The index of the card you face, or -1 between cards. */
export const commonsFacing = computed(() => facingIndex(commonsAngles.value, commonsYaw.value, reachOf(commonsArrangement.value, commonsCards.value.length)));

/** The angle the focused pane's card stands at, or null when it is not on screen. */
function focusedAngle(): number | null {
  const id = focused.peek()?.id;
  const i = id ? commonsCards.peek().findIndex((c) => c.id === id) : -1;
  return i >= 0 ? commonsAngles.peek()[i] ?? null : null;
}

/** Turn to `yaw`. Facing a card makes it the focused pane; between cards the focus stays where it was. */
export function turnTo(yaw: number): void {
  if (!commonsOpen.peek()) return;
  commonsYaw.value = wrap(yaw);
  const i = facingIndex(commonsAngles.peek(), commonsYaw.peek(), reachNow());
  const card = i >= 0 ? commonsCards.peek()[i] : undefined;
  if (card) focusView(card.id);
}
/** Turn to face card `i`. */
export function faceCard(i: number): void {
  const a = commonsAngles.peek()[i];
  if (a !== undefined) turnTo(a);
}
/** Left (-1) or Right (+1): the next card that way; with `fine`, a few degrees. */
export function stepCommons(dir: -1 | 1, fine = false): void {
  if (fine) { turnTo(commonsYaw.peek() + dir * FINE_STEP); return; }
  turnTo(stepTurn(commonsArrangement.peek(), commonsAngles.peek(), commonsYaw.peek(), dir));
}
/** Where a pointer drag has turned you, from `startYaw`. */
export function dragCommons(startYaw: number, dx: number, width: number): void { turnTo(dragTurn(startYaw, dx, width, FIELD[commonsArrangement.peek()])); }
/** Let go: settle on the nearest card. */
export function settleCommons(): void {
  const i = nearestIndex(commonsAngles.peek(), commonsYaw.peek());
  if (i >= 0) faceCard(i);
}
/** Stand the cards another way, still facing the pane that has the focus. */
export function setArrangement(arr: Arrangement): void {
  if (commonsArrangement.peek() === arr) return;
  commonsArrangement.value = arr;
  const a = focusedAngle();
  if (a !== null) commonsYaw.value = a;
}

/** Why the view cannot open now, or null. */
export function commonsProblem(): string | null {
  if (!labCommons.peek()) return "Standing in the Commons is off.";
  if (lockedNow.peek()) return "Mini is locked.";
  if (layoutMode.peek() !== "shell") return "The Commons shows the whole workspace. Leave the focused mode first.";
  return null;
}

/** Stand in the Commons: the view comes up facing the pane that has the focus, so nothing changes until you turn. */
export function openCommons(): boolean {
  const why = commonsProblem();
  if (why) { if (labCommons.peek()) announce(why, { priority: "assertive" }); return false; }
  if (commonsOpen.peek()) return true;
  batch(() => {
    commonsOpen.value = true;
    commonsYaw.value = focusedAngle() ?? 0;
  });
  // The focused pane is not on screen (a column the window has no room for): face the nearest card, so what the view says is
  // focused is what is focused.
  if (focusedAngle() === null) settleCommons();
  const n = commonsCards.peek().length;
  announce(`In the Commons: ${n} ${n === 1 ? "pane" : "panes"} around you. Left and Right turn to the next card, Escape goes back to the panes.`);
  return true;
}
/** Back to the panes, exactly as they were, with the pane you last faced still focused. */
export function closeCommons(): void {
  if (!commonsOpen.peek()) return;
  commonsOpen.value = false;
  announce("Back to the panes.");
}
export function toggleCommons(): void { if (commonsOpen.peek()) closeCommons(); else openCommons(); }

// ---------------------------------------------------------------- who else is here

function windowLines(): Record<string, WindowLine | undefined> {
  try {
    const v = JSON.parse(localStorage.getItem(PRESENCE_KEY) ?? "{}") as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: Record<string, WindowLine | undefined> = {};
    for (const [k, line] of Object.entries(v as Record<string, unknown>)) {
      const room = line && typeof line === "object" ? (line as { room?: unknown }).room : undefined;
      if (typeof room === "string" || room === null) out[k] = { room };
    }
    return out;
  } catch { return {}; }
}

/**
 * Who else is in this Room now, from what the shell already knows on this device: other windows in the same Room (only while
 * Passing paper keeps its window record) and your phone's cursor while it moves (only while Phone as a remote hand is on).
 */
export const commonsPresence = computed<Presence[]>(() => {
  presenceTick.value;
  const hand = labRemoteHand.value ? handCursor.value : null;
  return presenceOf({
    roomId: labPaper.value ? currentRoomId.value : null,
    selfId: selfWindowId(),
    peers: peerWindows.value.map((p) => ({ windowId: p.windowId, name: windowName(p) })),
    lines: labPaper.value ? windowLines() : {},
    hand: hand && !faded(hand, Date.now()) ? { label: hand.label } : null,
  });
});

/** The name of where you stand: the Room you are in, or the screen when you are in none. */
export const commonsPlace = computed(() => currentRoom.value?.name ?? "This screen");

/** While the view is up, read who is here again every couple of seconds and when another window writes its record. */
export function watchPresence(everyMs = 2000): () => void {
  const bump = () => { presenceTick.value++; };
  const onStorage = (e: StorageEvent) => { if (e.key === PRESENCE_KEY) bump(); };
  const t = setInterval(bump, everyMs);
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => { clearInterval(t); if (typeof window !== "undefined") window.removeEventListener("storage", onStorage); };
}

// The lab going off, or Mini locking, takes the view down; the panes were never touched.
effect(() => {
  // The lab off, a lock, or the shell leaving its own mode (the Commons shows the whole workspace): the view is down, not waiting
  // to come back by itself.
  if ((!labCommons.value || lockedNow.value || layoutMode.value !== "shell") && commonsOpen.peek()) commonsOpen.value = false;
});

/** Test hook. */
export function __resetCommonsForTests(): void {
  batch(() => { commonsOpen.value = false; commonsArrangement.value = "arc"; commonsYaw.value = 0; presenceTick.value = 0; });
}
