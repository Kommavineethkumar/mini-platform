// Talk and point (Labs, docs/superpowers/specs/2026-12-09-talk-and-point-design.md), the shell's pure model: the marks the person makes
// while Voice listens (numbering, undo, a loop's box, which pictures fit in one message), what counts as listening, and the words a mark
// is read out with. The runtime is talkPointLive.ts, the screen frame/TalkPointOverlay.tsx; the wire shape and the message for the
// Agent are shared with Voice in @mini/types/talkPoint.
import { parseVoiceSession } from "@mini/sdk/voice-session";
import { TALK_LIMITS, type TalkAgentTarget, type TalkBox, type TalkMark, type TalkMarksMessage } from "@mini/types/talkPoint";
import { base64Size, MAX_CAPTURE_BYTES } from "./lassoCapture";
import { columnSlots, type ShellLayout } from "./layout";

export interface Pt { x: number; y: number }

/** A mark as the shell holds it: the wire mark, the loop it was drawn with, and whether its picture is still being taken. */
export interface ShellMark extends TalkMark {
  path?: Pt[];
  capturing?: boolean;
  /**
   * Which mark this is, for a picture that comes back late: numbers are given again after an undo, so a picture asked for an undone
   * mark 2 must not land on the next mark 2. Never sent to Voice.
   */
  key?: number;
}

/** A press that moves less than this (CSS px, either way) is a click: a pin, not a loop. */
export const PIN_SLOP = 6;
/** A loop whose box is smaller than this on a side is too small to be meant as an area: it becomes a pin at its middle. */
export const MIN_LOOP_SIDE = 12;
/** Points kept per loop: enough to draw it, little enough to redraw on every move. */
export const MAX_PATH_POINTS = 400;
/** All pictures in one message, decoded: two Lasso-sized pictures' worth (MAX_CAPTURE_BYTES each), so a message stays a few MB. */
export const MAX_PICTURE_TOTAL = 2 * MAX_CAPTURE_BYTES;

// ---------------------------------------------------------------- the list

/** The next mark's number: marks only ever leave from the end (Esc), so it is always the count plus one. */
export const nextNumber = (marks: readonly ShellMark[]): number => marks.length + 1;

/** Add a mark, numbered. The list is unchanged once it holds `TALK_LIMITS.marks`. */
export function addMark(marks: readonly ShellMark[], m: Omit<ShellMark, "n">): ShellMark[] {
  if (marks.length >= TALK_LIMITS.marks) return marks as ShellMark[];
  return [...marks, { ...m, n: nextNumber(marks) } as ShellMark];
}

/** Esc: the last mark goes. */
export const undoMark = (marks: readonly ShellMark[]): ShellMark[] => marks.slice(0, -1);

/** Change one mark (its picture came back) by number; a mark that is gone (undone meanwhile) is left gone. */
export function updateMark(marks: readonly ShellMark[], n: number, patch: Partial<ShellMark>): ShellMark[] {
  return marks.some((m) => m.n === n) ? marks.map((m) => (m.n === n ? { ...m, ...patch, n } : m)) : (marks as ShellMark[]);
}

// ---------------------------------------------------------------- loops

/** The box around a drawn path, cut to the viewport. */
export function loopBox(path: readonly Pt[], vp: { w: number; h: number }): TalkBox {
  if (!path.length) return { x: 0, y: 0, w: 0, h: 0 };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of path) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  x0 = Math.min(Math.max(x0, 0), vp.w); x1 = Math.min(Math.max(x1, 0), vp.w);
  y0 = Math.min(Math.max(y0, 0), vp.h); y1 = Math.min(Math.max(y1, 0), vp.h);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** What a press and release made: a pin where it went down (a click, or a scribble too small to be an area), else a region. */
export function gestureOf(path: readonly Pt[], vp: { w: number; h: number }): { kind: "pin"; at: Pt } | { kind: "region"; box: TalkBox } {
  const first = path[0] ?? { x: 0, y: 0 };
  const box = loopBox(path, vp);
  const moved = path.some((p) => Math.abs(p.x - first.x) > PIN_SLOP || Math.abs(p.y - first.y) > PIN_SLOP);
  if (!moved) return { kind: "pin", at: first };
  if (box.w < MIN_LOOP_SIDE || box.h < MIN_LOOP_SIDE) return { kind: "pin", at: { x: box.x + box.w / 2, y: box.y + box.h / 2 } };
  return { kind: "region", box };
}

/** Add a point to a path being drawn: points closer than 2 px to the last are skipped, and the path stops growing at MAX_PATH_POINTS. */
export function extendPath(path: readonly Pt[], p: Pt): Pt[] {
  const last = path[path.length - 1];
  if (last && Math.abs(last.x - p.x) < 2 && Math.abs(last.y - p.y) < 2) return path as Pt[];
  if (path.length >= MAX_PATH_POINTS) return path as Pt[];
  return [...path, { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 }];
}

/** An SVG path for the ink. */
export const pathD = (path: readonly Pt[]): string => path.map((p, i) => `${i ? "L" : "M"}${p.x} ${p.y}`).join(" ");

// ---------------------------------------------------------------- pictures

/**
 * Whether a picture of `bytes` (decoded) may be kept with the marks there are: at most `TALK_LIMITS.pictures` pictures and
 * `MAX_PICTURE_TOTAL` bytes in all. Null when it fits, else why not, in words for the mark.
 */
export function pictureRoom(marks: readonly ShellMark[], bytes: number): string | null {
  const kept = marks.filter((m) => m.picture);
  if (kept.length >= TALK_LIMITS.pictures) return `picture left out: at most ${TALK_LIMITS.pictures} pictures in one message`;
  const used = kept.reduce((s, m) => s + (m.picture ? base64Size(m.picture.data) : 0), 0);
  if (bytes > MAX_CAPTURE_BYTES || used + bytes > MAX_PICTURE_TOTAL) return "picture left out: too big to send";
  return null;
}

/**
 * What a picture may cost the marks there are, for mark `n` (`kind`) whose picture is `bytes` decoded. Areas come first: an area that
 * finds the pictures full takes the places of the newest pins' pictures (`drop`, newest first), because a loop is drawn to be seen and
 * a pin's picture is only there to show what it points at. A pin never takes another mark's place.
 */
export function makeRoom(marks: readonly ShellMark[], n: number, bytes: number, kind: ShellMark["kind"]): { ok: true; drop: number[] } | { ok: false; note: string } {
  let rest = marks.filter((m) => m.n !== n);
  const first = pictureRoom(rest, bytes);
  if (!first) return { ok: true, drop: [] };
  if (kind !== "region" || bytes > MAX_CAPTURE_BYTES) return { ok: false, note: first };
  const drop: number[] = [];
  for (const pin of rest.filter((m) => m.kind === "pin" && m.picture).sort((a, b) => b.n - a.n)) {
    drop.push(pin.n);
    rest = rest.map((m) => (m.n === pin.n ? { ...m, picture: undefined } : m));
    if (!pictureRoom(rest, bytes)) return { ok: true, drop };
  }
  return { ok: false, note: first };
}

/** Said on a pin whose picture gave its place to an area's. */
export const MADE_ROOM = "picture left out to make room for an area";

/** How much of the page around a pin its picture shows, in CSS px: enough to see the thing, little enough to stay a few kB. */
export const PIN_VIEW = { w: 320, h: 200 } as const;

/**
 * The area around a pin to take a picture of: `PIN_VIEW` centred on the point, moved (not cut) to stay inside the frame where it fits,
 * and the pin's place in it as fractions. Null when the point is not in the frame.
 */
export function pinView(at: Pt, frame: TalkBox): { box: TalkBox; spot: { x: number; y: number } } | null {
  if (at.x < frame.x || at.y < frame.y || at.x > frame.x + frame.w || at.y > frame.y + frame.h) return null;
  const w = Math.min(PIN_VIEW.w, frame.w), h = Math.min(PIN_VIEW.h, frame.h);
  if (w <= 0 || h <= 0) return null;
  const x = Math.min(Math.max(at.x - w / 2, frame.x), frame.x + frame.w - w);
  const y = Math.min(Math.max(at.y - h / 2, frame.y), frame.y + frame.h - h);
  const r3 = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000;
  return { box: { x, y, w, h }, spot: { x: r3((at.x - x) / w), y: r3((at.y - y) / h) } };
}

/** Why a region has no picture, from what the capture said: the app's own refusal or failure, said quietly on the mark. */
export function noPictureNote(appName: string | undefined, reason: "noapp" | "unsupported" | "timeout" | "failed" | "toolarge"): string {
  const who = appName || "This app";
  switch (reason) {
    case "noapp": return "no app under it to take a picture of";
    case "unsupported": return `${who} can't share a picture of that area`;
    case "timeout": return `${who} took too long to share a picture`;
    case "toolarge": return "picture left out: too big to send";
    case "failed": return `${who} could not share a picture of that area`;
  }
}

// ---------------------------------------------------------------- what it is on

export interface PageInfo { url?: string; text?: string; private?: boolean }

/** A web address shortened to what reads well in one line: host and path, no query or fragment (they can hold sign-in codes). */
export function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    const path = u.pathname === "/" ? "" : u.pathname;
    return `${u.host}${path}`.slice(0, 100);
  } catch { return ""; }
}

/**
 * What a mark over an app's frame is on: the app's name, and for a Browser tab that is not private the page it shows (from what the
 * Browser already tells the band, never asked for). A private tab says only "a private tab".
 */
export function describeApp(appName: string, page?: PageInfo): string {
  if (!page) return appName;
  if (page.private) return `${appName}, a private tab`;
  const where = (page.url && shortUrl(page.url)) || page.text?.trim() || "";
  return where ? `${appName}, ${where}` : appName;
}

/** What a mark on Mini's own window is on: the part's name ("Sidebar", "Pane header · Notes"), or the window itself. */
export const describePart = (partName: string | undefined): string => (partName ? `Mini: ${partName}` : "Mini's window");

// ---------------------------------------------------------------- reading it out

/** The mark's accessible name: "Mark 2, area on Browser, example.com, captured". */
export function markLabel(m: ShellMark): string {
  const what = m.kind === "pin" ? "pin" : "area";
  // A pin's picture is a bonus: it is said when it came, and nothing is said when it did not.
  const state = m.kind !== "region" ? (m.picture ? ", captured" : "") : m.capturing ? ", taking a picture" : m.picture ? ", captured" : `, no picture${m.note ? ` (${m.note})` : ""}`;
  return `Mark ${m.n}, ${what} on ${m.on}${state}`;
}

/** Said of a region whose picture had not come back when the words were sent (Voice is told again once it does). */
export const NOT_READY = "the picture was not ready in time";

/** The marks as Voice gets them: the shell's own drawing state (the loop) stays here, and a picture still being taken is said to be. */
export function toWire(since: number, marks: readonly ShellMark[], to?: TalkAgentTarget | null): TalkMarksMessage {
  return { since, marks: marks.map(({ path: _p, capturing, key: _k, ...m }): TalkMark => (capturing ? { ...m, note: NOT_READY } : m)), ...(to ? { to } : {}) };
}

// ---------------------------------------------------------------- where the words go

const AGENT = "dev.mini.agent";

/**
 * The Agent pane on screen that marked words should go to instead of the Agent's side panel: the Agent of a Pair split (`pairIds`,
 * when the Pair lab has one), else the focused column when it is an Agent, else the only Agent on screen. Only the Agent's `panel`
 * view counts (it is the view the side panel shows, so an open that misses it falls back to the side panel, as before). Null when
 * there is none, or several and nothing says which.
 */
export function agentTarget(l: ShellLayout, focusedId: string | null, pairIds: readonly string[] = []): TalkAgentTarget | null {
  const shown = columnSlots(l, l.mode).filter((c): c is NonNullable<typeof c> => !!c && c.appId === AGENT && c.viewId === "panel");
  const pick = shown.find((c) => pairIds.includes(c.id)) ?? shown.find((c) => c.id === focusedId) ?? (shown.length === 1 ? shown[0] : undefined);
  return pick ? { instance: pick.id, view: "panel" } : null;
}

// ---------------------------------------------------------------- listening

export interface VoiceLive { listening: boolean; open: boolean; n: number; /** A call is on (there only then). */ call?: true }
export const VOICE_OFF: VoiceLive = { listening: false, open: false, n: 0 };

/** What a `voice.session` state says about listening: open (a session is up) and listening (the microphone is taking words, not muted). */
export function voiceLiveOf(state: unknown): VoiceLive {
  const s = parseVoiceSession(state);
  if (!s) return VOICE_OFF;
  return { open: s.phase !== "off", listening: s.phase === "listening" && !s.muted && s.face !== "muted", n: s.n, ...(s.call ? { call: true as const } : {}) };
}
