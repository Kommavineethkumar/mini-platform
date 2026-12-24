// "Carry on from your phone": what the person last opened on their paired phone of what they had sent or taken there, to open it
// again here when they are back. The phone says only which held item it was (`tophone.ts`, kind `open`); where it opens here is what
// the sending app gave with it (`back`), which this computer kept to itself, else its web address, else its app. Offered once in a
// notice when the person is back at the computer, and in the launcher until it is used, replaced or half a day old. Nothing opens
// by itself. Kept on this computer only.
import { computed, signal } from "@preact/signals";
import { parseIntentBack } from "@mini/sdk";
import type { IntentBack } from "@mini/types";
import { oneLine, webLink, type PhoneItem, type SendItem } from "../../../../apps/remote/src/tophone";
import { lockedNow } from "./audience";
import { openUrl } from "./openUrl";
import { appById, openView, toast } from "./store";

export const CARRY_KEY = "mini.carryOn.v1";
/** Offered for this long after it was opened on the phone. */
export const CARRY_MS = 12 * 3_600_000;
/** Nothing touched here for this long, and the person was away. */
export const AWAY_MS = 90_000;
const MAX_WAYS = 10;

interface Way { id: string; app: string; back?: IntentBack }
export interface CarryOn { id: string; title: string; at: number; app: string; back?: IntentBack; url?: string; said?: true }
interface Kept { ways: Way[]; last: CarryOn | null }

const local = typeof localStorage === "undefined" ? undefined : localStorage;
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max: number) => (typeof v === "string" && v.length <= max ? v : "");
/** What was kept, read again from scratch. */
export function parseCarryOn(raw: unknown): Kept {
  const none: Kept = { ways: [], last: null };
  if (!isObj(raw)) return none;
  const way = (x: unknown): Way | null => {
    if (!isObj(x) || !str(x.id, 64)) return null;
    const back = parseIntentBack(x.back);
    return { id: str(x.id, 64), app: str(x.app, 120), ...(back ? { back } : {}) };
  };
  const ways = (Array.isArray(raw.ways) ? raw.ways : []).map(way).filter((x): x is Way => !!x).slice(0, MAX_WAYS);
  const l = way(raw.last), r = isObj(raw.last) ? raw.last : {}, url = webLink(r.url), title = oneLine(r.title, 120);
  return { ways, last: l && title && typeof r.at === "number" ? { ...l, title, at: r.at, ...(url ? { url } : {}), ...(r.said === true ? { said: true as const } : {}) } : null };
}
function read(): Kept { try { return parseCarryOn(JSON.parse(local?.getItem(CARRY_KEY) ?? "null")); } catch { return { ways: [], last: null }; } }
const kept = signal<Kept>(read());
function commit(next: Kept) {
  kept.value = next;
  try { if (next.ways.length || next.last) local?.setItem(CARRY_KEY, JSON.stringify(next)); else local?.removeItem(CARRY_KEY); } catch { /* kept for this session */ }
}

/** What there is to carry on with now. */
export const carryOn = computed<CarryOn | null>(() => kept.value.last);
export const carryOnNow = (now = Date.now()): CarryOn | null => { const l = kept.peek().last; return l && Math.abs(now - l.at) < CARRY_MS ? l : null; };

/** Something goes to the phone: how it opens again here stays here. */
export function keepWay(x: Pick<SendItem, "id" | "app" | "back">): void {
  commit({ ...kept.peek(), ways: [{ id: x.id, app: x.app, ...(x.back ? { back: x.back } : {}) }, ...kept.peek().ways.filter((w) => w.id !== x.id)].slice(0, MAX_WAYS) });
}
/** The person opened it on their phone. */
export function openedOnPhone(x: PhoneItem, now = Date.now()): void {
  const w = kept.peek().ways.find((y) => y.id === x.id);
  commit({ ...kept.peek(), last: { id: x.id, title: x.title, at: now, app: w?.app ?? "", ...(w?.back ? { back: w.back } : {}), ...(x.kind === "link" ? { url: x.url } : {}) } });
}

/** Opens it here. False when there is nothing, or what held it is gone. */
export function carryOnHere(): boolean {
  const l = carryOnNow();
  if (!l) return false;
  commit({ ...kept.peek(), last: null });
  const here = !!l.app && !!appById.peek().get(l.app)?.enabled;
  if (here && l.back) { if (openView({ appId: l.app, viewId: l.back.view, params: l.back.params })) return true; }
  else if (l.url && openUrl(l.url)) return true;
  else if (here && openView({ appId: l.app })) return true;
  toast(`“${l.title}” could not be opened: the app it came from is not here now.`, { icon: "warn" });
  return false;
}

/** The person is back at the computer: say it once. */
export function offerCarryOn(now = Date.now()): boolean {
  const l = carryOnNow(now);
  if (!l || l.said || lockedNow.peek()) return false;
  commit({ ...kept.peek(), last: { ...l, said: true } });
  // Its name is on this screen only when the person looks at it, so it stays out of a shared or presented one.
  toast(`Open on your phone: “${l.title}”`, { icon: "phone", action: "Carry on here", onAction: () => { carryOnHere(); }, ttl: 12_000, private: true });
  return true;
}

let wired = false, touched = Date.now();
/** Watch for the person coming back: the first touch of the computer, or the window coming to the front, after a while of neither. */
export function wireCarryOn(): void {
  if (wired || typeof window === "undefined") return;
  wired = true;
  touched = Date.now();
  const back = () => {
    const now = Date.now(), away = now - touched >= AWAY_MS, l = kept.peek().last;
    touched = now;
    // Only what was opened there while nobody was here.
    if (away && l && !l.said && now - l.at < CARRY_MS) offerCarryOn(now);
  };
  for (const e of ["pointermove", "pointerdown", "keydown", "focus"] as const) window.addEventListener(e, back, { passive: true, capture: true });
}

/** Test hook. */
export function __resetCarryOnForTests(): void { wired = false; kept.value = { ways: [], last: null }; try { local?.removeItem(CARRY_KEY); } catch { /* none */ } }
