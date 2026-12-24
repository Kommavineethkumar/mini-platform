// Send to my phone, the shell's side. The Remote view (apps/remote, ui/SentToPhone.tsx) hands over a link or a text the person sent
// to their phone; the shell holds the few newest on this computer and publishes them in its Remote state (state/remoteSync.ts), so a
// paired phone shows them the next time it connects. They come and go over the existing Remote commands (`remote.command focus_app
// core/tophone`), which open nothing here. What counts from whom: only this computer sends and takes back; only a paired phone, by
// the host's word (`via: "paired"`), says it was seen or done. The model, its limits and its checks are apps/remote/src/tophone.ts.
//
// They stay published while Mini is locked: the person sent them to be read away from this computer, and nothing can be sent while
// it is locked. An item goes on Done, on Take it back, when five newer ones push it out, or after three days (KEEP_MS).
import { computed, signal } from "@preact/signals";
import {
  emptyToPhone, heldItem, hold, markDone, markSeen, nextExpiry, parseToPhone, parseToPhoneWire, takeBack, unexpired, type ToPhone,
} from "../../../../apps/remote/src/tophone";
import { __resetCarryOnForTests, keepWay, openedOnPhone } from "./carryOn";
import { appById } from "./store";

export const TOPHONE_KEY = "mini.tophone.v1";
/** The longest a timer sleeps before it looks again (a sleeping computer's clock moves on without it). */
const LOOK_MS = 6 * 3_600_000;

const local = typeof localStorage === "undefined" ? undefined : localStorage;
function read(): ToPhone {
  try { const v = local?.getItem(TOPHONE_KEY); return unexpired((v ? parseToPhone(JSON.parse(v)) : null) ?? emptyToPhone(), Date.now()); } catch { return emptyToPhone(); }
}

export const toPhone = signal<ToPhone>(emptyToPhone());
/** What the shell publishes for the paired phone and for Remote's own view; null while there is nothing. */
export const toPhoneDigest = computed<ToPhone | null>(() => (toPhone.value.items.length || toPhone.value.done.length ? toPhone.value : null));

/** "Take this with me" pressed in Remote's own view: what does it (frame/takeWithMe.ts), which needs the views on screen. */
let takeAlong: (() => Promise<unknown>) | undefined;
export const onTakeAlong = (fn: typeof takeAlong): void => { takeAlong = fn; };

let timer: ReturnType<typeof setTimeout> | undefined;
function wait() {
  clearTimeout(timer);
  const at = nextExpiry(toPhone.peek());
  if (at !== null) timer = setTimeout(() => { commit(unexpired(toPhone.peek(), Date.now())); wait(); }, Math.min(LOOK_MS, Math.max(1000, at - Date.now())));
}
function commit(next: ToPhone) {
  if (next === toPhone.peek()) return;
  toPhone.value = next;
  try {
    if (next.items.length || next.done.length) local?.setItem(TOPHONE_KEY, JSON.stringify(next)); else local?.removeItem(TOPHONE_KEY);
  } catch { /* kept for this session */ }
}

/** A message for what is held (`focus_app core/tophone` params). `paired`: the host says a paired phone sent it. Anything else is ignored. */
export function takeToPhone(params: unknown, paired: boolean): void {
  const w = parseToPhoneWire(params, paired);
  if (!w) return;
  if (w.kind === "take") { void takeAlong?.(); return; }
  const now = Date.now();
  const s = unexpired(toPhone.peek(), now);
  switch (w.kind) {
    case "send": keepWay(w.item); commit(hold(s, heldItem(w.item, w.item.app ? (appById.peek().get(w.item.app)?.manifest.name ?? "") : "", now))); break;
    case "takeback": commit(takeBack(s, w.id)); break;
    case "seen": commit(markSeen(s, w.id, w.phone, now)); break;
    case "open": { const x = s.items.find((y) => y.id === w.id); if (x) { commit(markSeen(s, w.id, w.phone, now)); openedOnPhone(x, now); } break; }
    case "done": commit(markDone(s, w.id, w.phone, now)); break;
  }
  wait();
}

let wired = false;
/** Read what was held before Mini closed, without what ran out meanwhile, and let go of the rest in time. Idempotent. */
export function wireToPhone(): void {
  if (wired) return;
  wired = true;
  toPhone.value = read();
  wait();
}

/** Test hook. */
export function __resetToPhoneForTests(): void {
  wired = false;
  clearTimeout(timer);
  toPhone.value = emptyToPhone();
  __resetCarryOnForTests();
  try { local?.removeItem(TOPHONE_KEY); } catch { /* none */ }
}
