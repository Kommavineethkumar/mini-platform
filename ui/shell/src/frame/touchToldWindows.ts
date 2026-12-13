// What it can touch (Labs: `labs.touch`), told in every window (design hub portal.html#touch, Installed mode: "Click a lit area
// to revoke it. The app is told at once."). Round sixty-nine told the app's open views in the window where the person pressed,
// so a view of the same app in another Mini window (a popped-out pane, a second window) heard nothing and went on as if it
// still held the access, until its next call failed (LABS-BUILT.md, round sixty-nine: "Not built: views in other windows").
//
// Now the window where the person pressed also posts the same change to this origin's other shell windows over a
// BroadcastChannel: the app's id and capability ids only, never a grant id, a limit or who else holds what. Each window that
// has a ready view of that app, and still finds the switch on, says it has some and tells its own views with the same
// `command access.changed`, then answers whether any of them heard. The pressing window's toast then says the app was told at
// once when a view in any window heard it. A window never passes the word on again, and the grants are the host's, the same
// in every window, so what an app lost is the same everywhere.
//
// Only words: nothing here grants, revokes, widens or puts anything back. It waits only on views; with no other window open,
// or none with a view of the app, the toast waits at most `ACK_MS` more. The one thing a window does besides telling its
// views: a lost microphone stops a recording it holds for that app (touchMic.ts), which only takes away what was taken away,
// and its widgets of that app stop asking for what was lost (state/widgetsTaken.ts, round one hundred and nine).
import { ACCESS_CHANGED, ACCESS_MAX, accessChange, parseAccessAnswer, type AccessChange } from "@mini/types/accessChange";
import { labTouch } from "../state/labSignals";
import { noteWidgetAccess } from "../state/widgetsTaken";
import { stopMicOnLost } from "./touchMic";
import { callFrame, framesOf } from "./bridge";

/** The channel this origin's shell windows share for the word that an app's access changed. */
export const TOLD_CHANNEL = "mini.touch.accessChanged";

/** How long the pressing window waits for another window to say it has a view of the app. */
export const ACK_MS = 150;

/** The longest another window spends asking its views (the same as the pressing window's own wait). */
const MAX_MS = 800;

/** Another window's ask: who asked, which ask, the app and the change. */
export interface AccessWord extends AccessChange { kind: "access"; id: string; ask: string; appId: string; ms: number }
/** A window's answer to one ask: "views" (it has some and is telling them), then "told" (whether any heard). */
export interface ReplyWord { kind: "views" | "told"; id: string; to: string; ask: string; told?: boolean }

/** This window, so it never takes its own word for another's. */
const me = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
let seq = 0;

/** An app id as the shell names apps (`dev.mini.notes`): at most 200 long. */
const APP_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
/** A window's or an ask's id: short, plain. */
const WORD_ID = /^[A-Za-z0-9_-]{1,64}$/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Another window's ask, checked, or null (a stray message, our own word, a bad app id or a change that names nothing). */
export function readAccessWord(v: unknown, self: string = me): { from: string; ask: string; appId: string; change: AccessChange; ms: number } | null {
  if (!isObj(v) || v.kind !== "access") return null;
  const { id, ask, appId, ms } = v;
  if (typeof id !== "string" || !WORD_ID.test(id) || id === self) return null;
  if (typeof ask !== "string" || !WORD_ID.test(ask) || typeof appId !== "string" || !APP_ID.test(appId)) return null;
  if (!Array.isArray(v.lost) || !Array.isArray(v.back) || v.lost.length > ACCESS_MAX || v.back.length > ACCESS_MAX) return null;
  const change = accessChange(v.lost, v.back);
  if (!change) return null;
  const wait = typeof ms === "number" && Number.isFinite(ms) ? Math.min(Math.max(Math.round(ms), 1), MAX_MS) : MAX_MS;
  return { from: id, ask, appId, change, ms: wait };
}

/** Another window's answer to one of this window's asks, checked, or null. */
export function readReplyWord(v: unknown, self: string = me): { from: string; ask: string; kind: "views" | "told"; told: boolean } | null {
  if (!isObj(v) || (v.kind !== "views" && v.kind !== "told")) return null;
  const { id, to, ask } = v;
  if (typeof id !== "string" || !WORD_ID.test(id) || id === self || to !== self) return null;
  if (typeof ask !== "string" || !WORD_ID.test(ask)) return null;
  return { from: id, ask, kind: v.kind, told: v.kind === "told" && v.told === true };
}

/**
 * Tell this window's ready views of `appId` the change, and answer whether any heard it within `ms`. Undefined when this
 * window has no ready view of the app. Only words.
 */
export function tellViewsHere(appId: string, change: AccessChange, ms: number): Promise<boolean> | undefined {
  const views = framesOf(appId).filter((c) => c.ready);
  if (!views.length) return undefined;
  const asks = views.map((c) => callFrame(c, ACCESS_CHANGED, change, ms).then((r) => parseAccessAnswer(r.output).told, () => false));
  return Promise.all(asks).then((heard) => heard.some(Boolean));
}

/** The channel this window listens and posts on, while the relay runs. */
let listening: BroadcastChannel | null = null;
/** This window's asks still waiting, by ask id. */
const waiting = new Map<string, (r: { from: string; kind: "views" | "told"; told: boolean }) => void>();

function post(word: AccessWord | ReplyWord): void {
  try { listening?.postMessage(word); } catch { /* the window is closing: nobody waits on it for long */ }
}

/**
 * Ask the other shell windows to tell their views of `appId` the change. Undefined when this window is not on the relay
 * (no BroadcastChannel, or the relay was never started). Otherwise answers true as soon as a view in another window heard
 * it, and false once no window said it has a view within `ACK_MS`, every window that did has answered, or `ms + ACK_MS`
 * passed.
 */
export function askOtherWindows(appId: string, change: AccessChange, ms: number): Promise<boolean> | undefined {
  if (!listening) return undefined;
  seq += 1;
  const ask = `${me}-${seq}`;
  return new Promise<boolean>((resolve) => {
    const telling = new Set<string>();
    const answered = new Set<string>();
    let ackOver = false;
    let done = false;
    let ackTimer: ReturnType<typeof setTimeout> | undefined;
    let capTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = (told: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(ackTimer);
      clearTimeout(capTimer);
      waiting.delete(ask);
      resolve(told);
    };
    const settle = () => {
      if (ackOver && [...telling].every((w) => answered.has(w))) finish(false);
    };
    waiting.set(ask, (r) => {
      telling.add(r.from);
      if (r.kind === "views") return;
      answered.add(r.from);
      if (r.told) finish(true);
      else settle();
    });
    ackTimer = setTimeout(() => { ackOver = true; settle(); }, ACK_MS);
    capTimer = setTimeout(() => { finish(false); }, ms + ACK_MS);
    post({ kind: "access", id: me, ask, appId, lost: change.lost, back: change.back, ms });
  });
}

/**
 * A message on the channel. Another window's answer goes to the ask waiting on it. Another window's ask is told to this
 * window's views of the app, only when there is a ready one and the switch is on here, and never passed on. Answers whether
 * this window told its views.
 */
export async function onToldWord(v: unknown): Promise<boolean> {
  const reply = readReplyWord(v);
  if (reply) {
    waiting.get(reply.ask)?.(reply);
    return false;
  }
  const word = readAccessWord(v);
  if (!word || !labTouch.peek()) return false;
  stopMicOnLost(word.appId, word.change.lost); // a recording this window holds for the app stops first, before its views hear why
  noteWidgetAccess(word.appId, word.change); // this window's widgets of the app stop asking for what it lost, or ask again
  const tell = tellViewsHere(word.appId, word.change, word.ms);
  if (!tell) return false;
  post({ kind: "views", id: me, to: word.from, ask: word.ask });
  const told = await tell;
  post({ kind: "told", id: me, to: word.from, ask: word.ask, told });
  return true;
}

/** Listen for other windows' words, for the life of this window. Returns the way to stop. With no BroadcastChannel, nothing listens. */
export function startToldRelay(): () => void {
  if (listening || typeof BroadcastChannel === "undefined") return () => {};
  const ch = new BroadcastChannel(TOLD_CHANNEL);
  (ch as unknown as { unref?: () => void }).unref?.();
  const onMsg = (e: MessageEvent) => { void onToldWord(e.data); };
  ch.addEventListener("message", onMsg);
  listening = ch;
  return () => {
    ch.removeEventListener("message", onMsg);
    ch.close();
    if (listening === ch) listening = null;
    // Asks still waiting end on their own timers, as not told by another window.
  };
}
