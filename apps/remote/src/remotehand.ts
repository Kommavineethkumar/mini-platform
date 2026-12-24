// Phone as a remote hand (Labs, core setting `labs.remotehand`; docs/design/mini-vision/mobile.html#remote-hand), the pure part the
// phone (ui/Hand.tsx) and the Mac's shell (ui/shell/src/state/remoteHandStore.ts) share.
//
// Once the phone is paired (the existing pairing), the Hand tab is a trackpad for the person's own Mini session. Dragging moves
// their second cursor, which the Mac draws inside Mini in the person's own colour, labelled with this phone; a tap, Enter or Space
// is a remote click. The phone only says where the cursor is and that it clicked; the Mac decides what a click may press and
// refuses, before anything is pressed, every approval verb but Don't allow and every control that sends, pays, deletes, allows,
// grants, signs or submits (`@mini/types/remoteHand`). The answer comes back in the Mac's Remote state (`REMOTEHAND_STATUS`).
//
// Wire: the existing Remote link only, as `focus_app {appId: "core", viewId: "remotehand", openIfClosed: false, params}`; the host
// passes a core focus straight to the desktop shell as `remote.command` and opens nothing. No new network path.

export const REMOTEHAND_STATUS = "core.remotehand";
export const REMOTEHAND_VIEW = "remotehand";
/** Moves are sent at most this often while dragging (only the newest position goes; a click always goes at once). Each command
 * makes the host rebuild its Remote snapshot, so the stream is kept to about 12 a second. */
export const MOVE_MS = 80;
/** Dragging across the whole pad moves the cursor this far across Mini's window. */
export const GAIN = 1.25;
/** Arrow keys move this share of the window; with Shift, FAR. */
export const STEP = 0.02;
export const FAR = 0.08;
/** A touch that moves less than this many pixels, and lifts within TAP_MS, is a tap (a click). */
export const TAP_PX = 8;
export const TAP_MS = 350;
/** The longest phone label the Mac draws. */
export const LABEL_MAX = 32;

export type HandKind = "move" | "click" | "leave";
export interface HandWire {
  hand: 1;
  kind: HandKind;
  /** This pad's session (a new one each time the pad opens), so an old pad's late message never moves a new cursor. */
  pad: string;
  seq: number;
  /** The cursor, as a share of Mini's window (0 at the left or top, 1 at the right or bottom). */
  x: number;
  y: number;
  /** The phone the cursor comes from ("Your phone · Android Chrome"). */
  phone: string;
}

/** What became of a click: pressed, a caret placed, refused (with why), nothing there, or what was there changed. */
export type HandState = "clicked" | "caret" | "refused" | "missed" | "changed";
export interface HandLast { pad: string; seq: number; state: HandState; say: string }
/** `paused`: why the Mac takes no remote clicks now (it is locked), said on the phone; absent when it takes them. */
export interface HandDigest { v: 1; last: HandLast | null; paused?: string }

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const PAD = /^[A-Za-z0-9_-]{1,32}$/;
const STATES: readonly HandState[] = ["clicked", "caret", "refused", "missed", "changed"];
const unit = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
const seqOk = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= Number.MAX_SAFE_INTEGER;

/** One line of plain words (control and direction characters out), cut to `max`. */
export function plain(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  let out = "";
  for (const ch of raw) {
    const c = ch.codePointAt(0) ?? 0;
    out += c < 0x20 || (c >= 0x7f && c <= 0x9f) || (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2060 && c <= 0x2069) || c === 0xfeff ? " " : ch;
  }
  const one = out.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
}

export const clamp01 = (n: number) => Math.min(Math.max(n, 0), 1);

// ---------------------------------------------------------------- the pad (on the phone)

export interface PadPoint { x: number; y: number }
/** The middle of the window: where a new pad's cursor starts. */
export const START: PadPoint = { x: 0.5, y: 0.5 };

/** A drag of (dx, dy) pixels on a pad `w` × `h` pixels moves the cursor this far. */
export function dragBy(p: PadPoint, dx: number, dy: number, w: number, h: number): PadPoint {
  const sx = w > 0 ? (dx / w) * GAIN : 0;
  const sy = h > 0 ? (dy / h) * GAIN : 0;
  return { x: clamp01(p.x + sx), y: clamp01(p.y + sy) };
}

/** What a key on the focused pad does: move the cursor (arrows, Shift further), click (Enter, Space), or nothing. */
export function padKey(key: string, shift: boolean, p: PadPoint): { move: PadPoint } | { click: true } | null {
  const d = shift ? FAR : STEP;
  switch (key) {
    case "ArrowLeft": return { move: { x: clamp01(p.x - d), y: p.y } };
    case "ArrowRight": return { move: { x: clamp01(p.x + d), y: p.y } };
    case "ArrowUp": return { move: { x: p.x, y: clamp01(p.y - d) } };
    case "ArrowDown": return { move: { x: p.x, y: clamp01(p.y + d) } };
    case "Enter": case " ": case "Spacebar": return { click: true };
    default: return null;
  }
}

/** Whether a touch was a tap: it barely moved and lifted soon. */
export const isTap = (moved: number, ms: number) => moved < TAP_PX && ms < TAP_MS;

/** A new pad session id. */
export function newPadId(rand: () => number = Math.random, now = Date.now()): string {
  return `p${now.toString(36)}${Math.floor(rand() * 36 ** 6).toString(36)}`.slice(0, 32);
}

/** The label the Mac draws by the cursor, from the device name the pairing already uses. */
export const phoneLabel = (device: string) => plain(device ? `Your phone · ${device}` : "Your phone", LABEL_MAX);

/** The Remote command that carries a move, click or leave: a core focus the host forwards to the desktop shell, opening nothing. */
export const handCommand = (params: HandWire) => ({ op: "focus_app" as const, appId: "core", viewId: REMOTEHAND_VIEW, openIfClosed: false, target: "host" as const, params });

/** The words the phone shows for the Mac's answer to one of its clicks. */
export function lastLine(l: HandLast): string {
  if (l.say) return l.say;
  switch (l.state) {
    case "clicked": return "Clicked on your computer.";
    case "caret": return "Caret placed on your computer.";
    case "refused": return "That needs your hand on your computer.";
    case "changed": return "That changed under the cursor. Nothing was pressed; try again.";
    default: return "Nothing to press there.";
  }
}

// ---------------------------------------------------------------- the wire (phone → Mac), read on the Mac

/** A move, click or leave read back on the Mac. Only this shape; anything else is ignored. */
export function parseHandWire(raw: unknown): HandWire | null {
  if (!isObj(raw) || raw.hand !== 1 || typeof raw.pad !== "string" || !PAD.test(raw.pad) || !seqOk(raw.seq)) return null;
  if (raw.kind !== "move" && raw.kind !== "click" && raw.kind !== "leave") return null;
  const x = raw.kind === "leave" && raw.x === undefined ? 0.5 : raw.x;
  const y = raw.kind === "leave" && raw.y === undefined ? 0.5 : raw.y;
  if (!unit(x) || !unit(y)) return null;
  return { hand: 1, kind: raw.kind, pad: raw.pad, seq: raw.seq, x, y, phone: plain(raw.phone, LABEL_MAX) || "Your phone" };
}

// ---------------------------------------------------------------- the digest (Mac → phone)

/** The status item that carries the Mac's answer in its Remote state; the phone's top bar never shows it. */
export const handItem = (d: HandDigest) => ({ appId: REMOTEHAND_STATUS, appName: "Phone trackpad", icon: "cursor", remotehand: d });

/** A digest read back defensively (it crossed the host and the relay). Null when it is not one. */
export function parseHandDigest(raw: unknown): HandDigest | null {
  if (!isObj(raw) || raw.v !== 1) return null;
  const paused = plain(raw.paused, 120);
  const l = raw.last;
  const last = isObj(l) && typeof l.pad === "string" && PAD.test(l.pad) && seqOk(l.seq) && STATES.includes(l.state as HandState)
    ? { pad: l.pad, seq: l.seq, state: l.state as HandState, say: plain(l.say, 160) }
    : null;
  return { v: 1, last, ...(paused ? { paused } : {}) };
}

/** Split the Mac's status items into the hand's digest (if the lab is on there) and the rest. */
export function takeHandDigest<T>(items: readonly T[]): { digest: HandDigest | null; rest: T[] } {
  let digest: HandDigest | null = null;
  const rest: T[] = [];
  for (const it of items) {
    if (isObj(it) && it.appId === REMOTEHAND_STATUS) { digest ??= parseHandDigest(it.remotehand); continue; }
    rest.push(it);
  }
  return { digest, rest };
}
