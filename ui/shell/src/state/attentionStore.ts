// What needs you, first, the shell's side (labs.attention; the model is state/attention.ts). Keeps the ledger of rows the
// person has not seen on this device, steps it from what the shell already holds (the sidebar's rows, the approval
// requests, the layout) and works out each row's class for the lists. It reads nothing new from any app, asks no model and
// sends nothing. While the lab is off nothing is listened to, timed or stored; while presenting or while Mini is locked
// the lists are in their usual order and no row gets the shell's own unread mark.
import { computed, effect, signal, untracked } from "@preact/signals";
import {
  EMPTY_LEDGER, IDLE_ATTENTION, NO_ATTENTION, canSee, holdAttention, lookupOf, parseLedger, requestRowKeys, serializeLedger, stepLedger, withUnseen,
  type Attention, type AttentionLedger, type AttentionLookup,
} from "./attention";
import { audienceContext, lockedNow } from "./audience";
import { labAttention } from "./labSignals";
import { entries, rowShow, sidebarLayoutEntries, sidebarLoaded } from "./sidebar";
import { keyOf } from "./sidebarModel";
import { focusedId, layout, pendingRequests, windowAttended } from "./store";
import { onScreenKeys } from "./threadModel";
import { visibleInterval } from "./visibleInterval";

/** The ledger, on this device only: row keys and times, never a title. */
export const ATTENTION_KEY = "mini.sidebar.unseen.v1";
/** At most one scan per this long is run for the person's input (`wheel` fires many times a second). */
export const SCAN_THROTTLE_MS = 1000;
/** How often the ledger is looked at again with nothing else happening, so presence lapsing and an approval expiring are noticed. */
export const SCAN_TICK_MS = 15_000;
/** How long after the pointer, the focus and a drag have all left the list its order follows the classes again. */
export const ATTENTION_RELEASE_MS = 1500;

const local = typeof localStorage === "undefined" ? undefined : localStorage;
const NOTHING_SEEN: ReadonlySet<string> = new Set();

/** The stored text the ledger in memory was last read from or written as; `undefined` before the first read. */
let storedRaw: string | null | undefined;
/** The stored ledger: the one in memory when storage still holds what this window last read or wrote, else what another window wrote. */
function storedLedger(): AttentionLedger {
  let raw: string | null;
  try { raw = local?.getItem(ATTENTION_KEY) ?? null; } catch { return ledger.peek(); }
  if (raw === storedRaw) return ledger.peek();
  storedRaw = raw;
  try { return parseLedger(JSON.parse(raw ?? "null")); } catch { return EMPTY_LEDGER; }
}
function writeLedger(l: AttentionLedger) {
  try {
    const raw = JSON.stringify(serializeLedger(l));
    local?.setItem(ATTENTION_KEY, raw);
    storedRaw = raw;
  } catch { /* private mode or full: kept for this session */ }
}

const ledger = signal<AttentionLedger>(EMPTY_LEDGER);
/** The ledger as this window last stepped or read it. */
export const attentionLedger = computed(() => ledger.value);

/** The classes can be shown and used: the lab is on, and nobody else is looking (not presenting, not locked). */
export const attentionShown = computed(() => labAttention.value && !lockedNow.value && !audienceContext.value.presenting);

/** When the person last pressed, typed or scrolled in Mini's own window; null until they do. */
let lastInputAt: number | null = null;
/** The time approvals are checked for expiry against: the last scan's. */
const clock = signal(Date.now());
let askedLast: ReadonlySet<string> = new Set();
/** Keys of the run rows a pending approval names. The same set comes back while its keys are the same, so a scan that changes nothing redraws nothing. */
const asked = computed<ReadonlySet<string>>(() => {
  const next = requestRowKeys(pendingRequests.value, entries.value, clock.value);
  if (next.size !== askedLast.size || [...next].some((k) => !askedLast.has(k))) askedLast = next;
  return askedLast;
});
/** When the last scan ran, for the throttle. */
let lastScanAt = 0;

/**
 * One look at the rows: step the ledger from the stored one (so two windows add to one ledger), with the rows on screen
 * counted as seen only when the window is in front, the person was just there and Mini is not locked. Storage is written
 * only when the step changed something. Nothing happens while the lab is off or before the sidebar's rows have loaded.
 */
export function scan(now: number = Date.now()): void {
  if (!labAttention.peek() || !sidebarLoaded.peek()) return;
  lastScanAt = now;
  clock.value = now;
  const list = entries.peek();
  const seen = canSee({ attended: windowAttended(), lastInputAt, locked: lockedNow.peek(), now }) ? onScreenKeys(layout.peek(), list) : NOTHING_SEEN;
  const base = storedLedger();
  const next = stepLedger(base, list, asked.peek(), seen, now);
  if (next !== base) writeLedger(next);
  ledger.value = next;
}

let pending: ReturnType<typeof setTimeout> | null = null;
const hasUnseen = () => Object.keys(ledger.peek().unseen).length > 0;
/** Ask for a scan after the person's input: only a latched row can change by being looked at, and one scan serves a burst of events. */
function askScan() {
  if (pending !== null || !hasUnseen()) return;
  pending = setTimeout(() => { pending = null; scan(); }, Math.max(0, lastScanAt + SCAN_THROTTLE_MS - Date.now()));
}
/** The person did something in Mini's own window. */
function onInput() {
  lastInputAt = Date.now();
  askScan();
}
/** The window lost focus. With the document still focused the focus went into an app's frame, which takes a press: that is the person. */
function onBlur() {
  if (document.hasFocus()) lastInputAt = Date.now();
  askScan();
}
/** Another window wrote the ledger (or storage was cleared): follow it. */
function onStorage(e: StorageEvent) {
  if (e.key === ATTENTION_KEY || e.key === null) ledger.value = storedLedger();
}

const INPUT_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
let wired = false;
/** Start following the rows, the person's input and the other windows' ledger while the lab is on. Idempotent; the sidebar calls it. */
export function wireAttention(): void {
  if (wired || typeof window === "undefined") return;
  wired = true;
  effect(() => {
    if (!labAttention.value) return;
    ledger.value = storedLedger();
    // A change to the rows, to what is on screen, to which view has the focus, to the lock or to the approvals: look again.
    const stopRows = effect(() => {
      void entries.value; void layout.value; void focusedId.value; void pendingRequests.value; void lockedNow.value; void sidebarLoaded.value;
      untracked(() => scan());
    });
    // The window coming to the front (`focus`, `visibilitychange`) asks for a look but is not the person: nobody may be there.
    for (const type of INPUT_EVENTS) window.addEventListener(type, onInput, { passive: true });
    window.addEventListener("focus", askScan, { passive: true });
    window.addEventListener("blur", onBlur, { passive: true });
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", askScan);
    const stopTick = visibleInterval(() => scan(), SCAN_TICK_MS);
    return () => {
      stopRows();
      stopTick();
      for (const type of INPUT_EVENTS) window.removeEventListener(type, onInput);
      window.removeEventListener("focus", askScan);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", askScan);
      if (pending !== null) { clearTimeout(pending); pending = null; }
      lastInputAt = null;
    };
  });
}

/** The pointer, the focus or a drag is on the list: its rows keep the class they were drawn with. */
const listEngaged = signal(false);
export function setListEngaged(on: boolean): void {
  // Coming to the list holds the classes as they are now. With nothing drawing them (the Day lens, another layout, Mini
  // locked or presenting) the last draw can be long out of date, so they are worked out once more before the hold starts.
  if (on && !listEngaged.peek()) attentionMap.peek();
  listEngaged.value = on;
}

/**
 * The ledger the classes are worked out from. With the Unread dot turned off (Settings, Appearance, Row details) the latch
 * lifts nothing: a row does not move for a mark the person chose not to see, so an unseen row ranks as working or idle.
 * The stored ledger keeps stepping either way, so the marks and their order are there when the dot is turned back on.
 */
const liftLedger = computed<AttentionLedger>(() => (rowShow.value.unread ? ledger.value : { ...ledger.value, unseen: {} }));

/** The classes the lists were last drawn with, to hold them while the person is at the list. */
let drawn: ReadonlyMap<string, Attention> = new Map();
/** Each listed row's class by key. While the list is engaged a drawn row keeps its class and only new rows take a fresh one. */
export const attentionMap = computed<ReadonlyMap<string, Attention>>(() => {
  const fresh = lookupOf(entries.value, liftLedger.value, asked.value);
  drawn = listEngaged.value ? holdAttention(drawn, fresh) : fresh;
  return drawn;
});
/** A row's class for the lists; every row is idle when the classes are not shown. */
export const attentionLookup = computed<AttentionLookup>(() => {
  if (!attentionShown.value) return NO_ATTENTION;
  const map = attentionMap.value;
  return (e) => map.get(keyOf(e)) ?? IDLE_ATTENTION;
});
/** The sidebar's rows with the shell's own unread mark laid over them; the rows themselves when the classes are not shown. */
export const attendedEntries = computed(() => (attentionShown.value ? withUnseen(sidebarLayoutEntries.value, ledger.value) : sidebarLayoutEntries.value));

/** Test hook: an empty ledger, nothing stored, nobody at the list or the window. */
export function __resetAttentionForTests(): void {
  try { local?.removeItem(ATTENTION_KEY); } catch { /* ignore */ }
  if (pending !== null) { clearTimeout(pending); pending = null; }
  storedRaw = undefined;
  lastInputAt = null;
  lastScanAt = 0;
  askedLast = new Set();
  drawn = new Map();
  ledger.value = EMPTY_LEDGER;
  listEngaged.value = false;
  clock.value = Date.now();
}
