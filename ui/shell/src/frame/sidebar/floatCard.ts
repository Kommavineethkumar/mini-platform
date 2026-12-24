// Put a live card in a window of its own (Labs: Live cards for websites, `labs.sitecards`): one at a time, from the card (Expand, or
// dragged out of it) or the tab's menu. The window has no title bar, stays above other windows and goes on any screen
// (mini-desktop native/live_card.rs); in a plain browser it is a small window. While it is open its tab's page is read each time the
// window asks (state/floatCard.ts), also when Mini is behind other windows, and the Browser keeps that page from falling asleep.
// Nothing is opened, woken or loaded for it. It goes away when the person closes it, the tab closes or turns private, the page has no
// card any more, or the switch goes off; while Mini is locked, presenting or shared the window is gone, and comes back to its place after.
// It is not kept across a restart.
import { computed, effect, signal, untracked } from "@preact/signals";
import { BROWSER_APP } from "../../state/labs";
import { labSiteCards } from "../../state/labSignals";
import { FLOAT_CHANNEL, floatSize, floatSupported, readFloatAsk, type FloatTold } from "../../state/floatCard";
import { onFloatClosed } from "../../state/floatClosed";
import { isDesktop, postDesktop, showMainWindow } from "../../state/popWindows";
import { entries } from "../../state/sidebar";
import { domainOf, type SbEntry } from "../../state/sidebarModel";
import { SITE_CARD_ACTION, mayHaveLiveCard, readLiveCard, type LiveCard } from "../../state/siteCard";
import { toast } from "../../state/store";
import { sidebarCommand, sidebarQuery } from "./commands";
import { liveCardsShown } from "./liveCardsShown";

/** The tab whose card has its own window, by its row's id. */
export const floated = signal<{ id: string } | null>(null);
const row = (id: string): SbEntry | undefined => entries.value.find((e) => e.appId === BROWSER_APP && e.id === id);
const floatedRow = computed(() => { const f = floated.value, e = f && row(f.id); return e && mayHaveLiveCard(e, BROWSER_APP) ? e : null; });
export const isFloated = (e: SbEntry): boolean => e.appId === BROWSER_APP && floated.value?.id === e.id;
/** Whether this row's card can go into a window now. */
export const mayFloat = (e: SbEntry): boolean => liveCardsShown.value && floatSupported() && mayHaveLiveCard(e, BROWSER_APP);

let popup: Window | null = null;
let channel: BroadcastChannel | null = null;
const tell = (m: FloatTold): void => { try { channel?.postMessage(m); } catch { /* closing */ } };

export function stopFloating(): void {
  if (!floated.peek()) return;
  floated.value = null;
  tell({ t: "bye" });
}

/** Open the window for a card of this size. False when a plain browser would not. */
function openWindow(size: { w: number; h: number }, how: { held?: { x: number; y: number }; back?: boolean; at?: { x: number; y: number } } = {}): boolean {
  if (isDesktop()) { postDesktop({ type: "livecard.open", ...size, ...(how.held ? { held: how.held } : {}), ...(how.back ? { back: true } : {}) }); return true; }
  if (popup && !popup.closed) return true;
  const at = how.at ? `,left=${Math.round(how.at.x)},top=${Math.round(how.at.y)}` : "";
  popup = window.open(`${location.origin}/?livecard=1`, "mini-livecard", `popup,width=${size.w},height=${size.h}${at}`);
  return !!popup;
}
function start(e: SbEntry, card: LiveCard, how: Parameters<typeof openWindow>[1] = {}): void {
  wire();
  if (!openWindow(floatSize(card), how)) { toast("Your browser did not let Mini open the card's window."); return; }
  const other = !!floated.peek();
  floated.value = { id: e.id };
  // The window that is there already hears of the other card now, not when it asks next.
  if (other) void answer();
}
const readCard = (id: string, inSight: boolean): Promise<unknown> =>
  sidebarQuery(BROWSER_APP, "action", { id, action: SITE_CARD_ACTION, ...(inSight ? { inSight: true } : {}) }).catch(() => null);

/** Expand: this tab's card in its own window, in place of any other. `card`: what an open hover card shows already. */
export async function floatCard(e: SbEntry, card?: LiveCard | null): Promise<void> {
  if (!mayFloat(e)) return;
  const now = card ?? readLiveCard(await readCard(e.id, false));
  if (!mayFloat(e)) return;
  if (now) start(e, now); else toast("This page has no live card yet. Live card… in the tab's menu makes one.");
}

/** How far the pointer goes with the card before it is a drag. */
const DRAG_FROM = 6;
/** A press on the card's content: dragged from there, it leaves the hover card and follows the pointer, onto any screen, until let go. */
export function dragCardOut(e: SbEntry, card: LiveCard, down: PointerEvent, leave: () => void): void {
  if (down.button !== 0 || down.pointerType === "touch" || !(down.currentTarget instanceof Element) || !mayFloat(e)) return;
  const box = down.currentTarget.getBoundingClientRect(), size = floatSize(card);
  const held = { x: Math.max(0, down.clientX - box.left) * (size.w / (box.width || size.w)), y: Math.max(0, down.clientY - box.top) * (size.w / (box.width || size.w)) };
  const stop = new AbortController(), on = { signal: stop.signal, capture: true };
  let out = false, told = 0;
  const drop = (u: PointerEvent): void => {
    stop.abort();
    if (!out) return;
    if (isDesktop()) postDesktop({ type: "livecard.drop" });
    else start(e, card, { at: { x: u.screenX - held.x, y: u.screenY - held.y } });
  };
  window.addEventListener("pointermove", (m) => {
    // The button came up where nobody saw it.
    if (!(m.buttons & 1)) { drop(m); return; }
    if (!out) {
      if (Math.hypot(m.clientX - down.clientX, m.clientY - down.clientY) < DRAG_FROM) return;
      out = true;
      leave();
      if (isDesktop()) start(e, card, { held });
      return;
    }
    if (isDesktop() && m.timeStamp - told >= 8) { told = m.timeStamp; postDesktop({ type: "livecard.carry" }); }
  }, on);
  window.addEventListener("pointerup", drop, on);
  window.addEventListener("pointercancel", drop, on);
}

let reading = false;
async function answer(): Promise<void> {
  const f = floated.peek();
  if (!f) { tell({ t: "bye" }); return; }
  if (!liveCardsShown.peek()) { tell({ t: "hide" }); return; }
  if (reading) return;
  reading = true;
  try {
    const out = await readCard(f.id, true), e = floatedRow.peek();
    if (floated.peek() !== f || !e) return;
    if (!liveCardsShown.peek()) { tell({ t: "hide" }); return; }
    // No answer (the Browser is closed or busy): the window keeps what it shows, and hears that Mini is still here.
    if (!out || typeof out !== "object") { tell({ t: "card", site: domainOf(e.url), raw: null }); return; }
    if (!readLiveCard(out)) { stopFloating(); toast("That page has no live card now, so its window closed."); return; }
    tell({ t: "card", site: domainOf(e.url), raw: out });
  } finally { reading = false; }
}

let wired = false;
/** Idempotent; wired on the first use, so nobody else pays for it. */
function wire(): void {
  if (wired) return;
  wired = true;
  onFloatClosed(stopFloating);
  channel = new BroadcastChannel(FLOAT_CHANNEL);
  channel.onmessage = (m: MessageEvent) => {
    const t = readFloatAsk(m.data);
    if (t === "ask") void answer();
    else if (t === "close") stopFloating();
    else if (t === "open") { const e = floatedRow.peek(); if (e) { showMainWindow(); void sidebarCommand(e, "activate"); } }
  };
  let away = false, had = false;
  effect(() => {
    const on = !!floated.value;
    if (!on && !had) return;
    had = on;
    if (!on) { away = false; if (isDesktop()) postDesktop({ type: "livecard.close" }); else { popup?.close(); popup = null; } return; }
    if (!labSiteCards.value || !floatedRow.value) { untracked(stopFloating); return; }
    if (!liveCardsShown.value) { away = true; tell({ t: "hide" }); if (isDesktop()) postDesktop({ type: "livecard.close" }); return; }
    if (away) { away = false; openWindow({ w: 320, h: 200 }, { back: true }); }
  });
}
