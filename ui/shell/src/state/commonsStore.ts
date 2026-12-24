// Standing in the Commons, the shell's side (Labs, `labs.commons`; pure logic in state/commons.ts, drawn by frame/Commons.tsx).
// While the view is up the stage shows the panes on screen as cards standing around you, and where you face is the focused
// pane: turning to a card calls `focusView`, the same one signal every "this pane" feature already reads. Nothing about the
// layout changes: the view only reads the panes and the focus, so going back to the panes shows every pane where it was.
//
// A split pair (two views the shell opened side by side and remembers as a pair, state/pair.ts, while they are that split)
// stands as one card, a diptych: both halves come in front of you together, and the focus is on one of them.
//
// Only while the lab switch `labCommons` (core setting labs.commons) is on. The arrangement and the turn are kept per Room on
// this device (`localStorage[COMMONS_KEY]`, at most KEPT_LIMIT Rooms, plus the screen out of any Room), so another window
// or the next session in the same Room stands the same way; Reset forgets it for the Room you are in. Nothing leaves the
// device. Who else is here comes only from what the shell already knows on this device (Passing paper's window record, Phone
// as a remote hand's cursor).
import { batch, computed, effect, signal } from "@preact/signals";
import { announce } from "./announce";
import { lockedNow } from "./audience";
import {
  anglesFor, cardGroups, dragTurn, facingIndex, FIELD, FINE_STEP, nearestIndex, openingYaw, parseKept, presenceOf, reachOf, SCREEN_PLACE, stepTurn, withKept, withoutKept, wrap,
  type Arrangement, type Kept, type Presence, type WindowLine,
} from "./commons";
import { columnSlots, dockOf, type ViewItem } from "./layout";
import { layoutMode } from "./layoutModeModel";
import { labCommons, labPaper, labRemoteHand } from "./labSignals";
import { pair, pairShape, type Pair } from "./pair";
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

// ---------------------------------------------------------------- kept per Room

/** How the cards stand and where you face, per Room, on this device only. */
export const COMMONS_KEY = "mini.commons.rooms.v1";
const local = typeof localStorage === "undefined" ? undefined : localStorage;
function readKept(): Record<string, Kept> {
  try { return parseKept(JSON.parse(local?.getItem(COMMONS_KEY) ?? "null")); } catch { return {}; }
}
/** What is kept, by Room id (or SCREEN_PLACE out of any Room). Followed across windows. */
export const commonsKept = signal<Record<string, Kept>>(readKept());
if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === COMMONS_KEY) commonsKept.value = readKept(); });
/** Where you stand now, as the kept arrangement is filed: the Room you are in, or the screen. */
const placeNow = () => currentRoomId.peek() ?? SCREEN_PLACE;
/** Something is kept for where you stand now (Reset has something to forget). */
export const commonsKeptHere = computed(() => (currentRoomId.value ?? SCREEN_PLACE) in commonsKept.value);
function saveKept(next: Record<string, Kept>) {
  if (next === commonsKept.peek()) return;
  commonsKept.value = next;
  try { local?.setItem(COMMONS_KEY, JSON.stringify(next)); } catch { /* private mode or full: kept for this window */ }
}
/** Keep how the cards stand and where you face, for where you stand now. Only while the view is up. */
function keepNow() {
  if (!commonsOpen.peek()) return;
  saveKept(withKept(commonsKept.peek(), placeNow(), { arr: commonsArrangement.peek(), yaw: commonsYaw.peek(), at: Date.now() }));
}

// ---------------------------------------------------------------- the cards

/** One card on the dial: one pane, or the two halves of a split pair (a diptych). */
export interface CommonsCard { id: string; items: ViewItem[] }

/** The split pair the shell remembers, while `l` shows it side by side; otherwise none. */
const splitPair = (l: typeof layout.value, p: Pair | null): Pair | null => (p && pairShape(l, p) === "split" ? p : null);

/**
 * The cards of the Commons: the panes on screen, left to right, then the dock, a split pair as one card. Hidden columns are not
 * on screen, so not here.
 */
export function commonsCardsOf(l: typeof layout.value, p: Pair | null = null): CommonsCard[] {
  const cols = columnSlots(l, l.mode).filter((c): c is ViewItem => c !== null);
  const dock = dockOf(l);
  return cardGroups(dock ? [...cols, dock] : cols, splitPair(l, p)).map((items) => ({ id: items.map((i) => i.id).join("+"), items }));
}
export const commonsCards = computed(() => commonsCardsOf(layout.value, pair.value));
export const commonsAngles = computed(() => anglesFor(commonsArrangement.value, commonsCards.value.length));
const reachNow = () => reachOf(commonsArrangement.peek(), commonsCards.peek().length);
/** The index of the card you face, or -1 between cards. */
export const commonsFacing = computed(() => facingIndex(commonsAngles.value, commonsYaw.value, reachOf(commonsArrangement.value, commonsCards.value.length)));
/** The index of the card that holds pane `id`, or -1. */
export function cardIndexOf(cards: readonly CommonsCard[], id: string | null | undefined): number {
  return id ? cards.findIndex((c) => c.items.some((i) => i.id === id)) : -1;
}
const focusedIndex = () => cardIndexOf(commonsCards.peek(), focused.peek()?.id);

/** The angle the focused pane's card stands at, or null when it is not on screen. */
function focusedAngle(): number | null {
  const i = focusedIndex();
  return i >= 0 ? commonsAngles.peek()[i] ?? null : null;
}

/** The half of each split pair that last had the focus, so facing the pair again focuses that half. */
const lastHalf = new Map<string, string>();
effect(() => {
  if (!commonsOpen.value) return;
  const id = focused.value?.id;
  const card = commonsCards.value.find((c) => c.items.length > 1 && c.items.some((i) => i.id === id));
  if (card && id) lastHalf.set(card.id, id);
});

/** Turn to `yaw`. Facing a card makes it (or the half of a pair that last had it) the focused pane; between cards the focus stays where it was. */
export function turnTo(yaw: number, keep = true): void {
  if (!commonsOpen.peek()) return;
  commonsYaw.value = wrap(yaw);
  const i = facingIndex(commonsAngles.peek(), commonsYaw.peek(), reachNow());
  const card = i >= 0 ? commonsCards.peek()[i] : undefined;
  if (card && !card.items.some((it) => it.id === focused.peek()?.id)) {
    const half = lastHalf.get(card.id);
    focusView(card.items.find((it) => it.id === half)?.id ?? card.items[0]?.id ?? "");
  }
  if (keep) keepNow();
}
/** Turn to face card `i`. */
export function faceCard(i: number): void {
  const a = commonsAngles.peek()[i];
  if (a !== undefined) turnTo(a);
}
/** Someone else moved the focus (a click in the live pane, the palette, an app): turn to face the card that holds it. */
export function faceFocused(): void {
  const i = focusedIndex();
  if (!commonsOpen.peek() || i < 0 || commonsFacing.peek() === i) return;
  const a = commonsAngles.peek()[i];
  if (a === undefined) return;
  commonsYaw.value = a;
  keepNow();
}
/** Left (-1) or Right (+1): the next card that way; with `fine`, a few degrees. */
export function stepCommons(dir: -1 | 1, fine = false): void {
  if (fine) { turnTo(commonsYaw.peek() + dir * FINE_STEP); return; }
  turnTo(stepTurn(commonsArrangement.peek(), commonsAngles.peek(), commonsYaw.peek(), dir));
}
/** Where a pointer drag has turned you, from `startYaw` (kept once you let go). */
export function dragCommons(startYaw: number, dx: number, width: number): void { turnTo(dragTurn(startYaw, dx, width, FIELD[commonsArrangement.peek()]), false); }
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
  keepNow();
}

/** Stand as `kept` says for where you are (an Arc facing the focused pane when nothing is kept), without moving the focus. */
function standAsKept(): void {
  const kept = commonsKept.peek()[placeNow()];
  batch(() => {
    commonsArrangement.value = kept?.arr ?? "arc";
    commonsYaw.value = openingYaw(commonsAngles.peek(), reachNow(), focusedIndex(), kept?.yaw);
  });
}

/** Reset: forget how the cards stand here, and stand them as at first (an Arc, facing the focused pane). */
export function resetCommons(): void {
  saveKept(withoutKept(commonsKept.peek(), placeNow()));
  if (!commonsOpen.peek()) { announce("The panes around you will stand as at first here: an Arc, facing the focused pane."); return; }
  batch(() => {
    commonsArrangement.value = "arc";
    commonsYaw.value = focusedAngle() ?? 0;
  });
  if (focusedAngle() === null) settleCommons();
  saveKept(withoutKept(commonsKept.peek(), placeNow())); // settling keeps nothing new here
  announce("The panes around you stand as at first here: an Arc, facing the focused pane.");
}

/** Why the view cannot open now, or null. */
export function commonsProblem(): string | null {
  if (!labCommons.peek()) return "“Panes standing around you” is off.";
  if (lockedNow.peek()) return "Mini is locked.";
  if (layoutMode.peek() !== "shell") return "Panes standing around you shows the whole workspace. Leave the focused mode first.";
  return null;
}

/** Stand in the Commons: the view comes up facing the pane that has the focus, so nothing changes until you turn. */
export function openCommons(): boolean {
  const why = commonsProblem();
  if (why) { if (labCommons.peek()) announce(why, { priority: "assertive" }); return false; }
  if (commonsOpen.peek()) return true;
  // Stand as this Room was left (kept on this device), facing the focused pane unless the kept turn agrees with it.
  batch(() => {
    commonsOpen.value = true;
    standAsKept();
  });
  // The focused pane is not on screen (a column the window has no room for): face the nearest card, so what the view says is
  // focused is what is focused.
  if (focusedAngle() === null) settleCommons();
  const n = commonsCards.peek().length;
  announce(`Standing around you: ${n} ${n === 1 ? "pane" : "panes"}. Left and Right turn to the next card, Escape goes back to the panes.`);
  return true;
}
/** Back to the panes, exactly as they were, with the pane you last faced still focused. */
export function closeCommons(): void {
  if (!commonsOpen.peek()) return;
  commonsOpen.value = false;
  announce("Back to the panes.");
}
export function toggleCommons(): void { if (commonsOpen.peek()) closeCommons(); else openCommons(); }

// Entering another Room while the view is up: stand as that Room was left.
let standingIn: string | null = null;
effect(() => {
  const here = currentRoomId.value ?? SCREEN_PLACE;
  if (!commonsOpen.value) { standingIn = null; return; }
  if (standingIn !== null && standingIn !== here) standAsKept();
  standingIn = here;
});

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
  try { local?.removeItem(COMMONS_KEY); } catch { /* ignore */ }
  lastHalf.clear();
  batch(() => { commonsOpen.value = false; commonsArrangement.value = "arc"; commonsYaw.value = 0; presenceTick.value = 0; commonsKept.value = {}; });
}
