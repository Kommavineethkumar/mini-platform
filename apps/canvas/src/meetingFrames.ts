// A board for a meeting. "Open its board" on an event in Schedule opens this workspace's or project's board at a frame for that
// meeting: made the first time, found again after that, by anyone on the team. Pure, apart from what is handed in: what Schedule
// sends, which meeting has which frame, the frame itself, and the words. MeetingBoard.tsx is the board's side of it.
//
// Which meeting has which frame is in its own shared room, as the task links are (boardTasks.ts), and not in the frame: a copy of
// the frame is not the meeting's, and an older Canvas that writes the frame does not lose it. Made once only, in the same way: the
// meeting's place in the room is taken first, only if nobody else has it, then the frame is made, then the place names it.
import type { CollabEntry } from "@mini/sdk";
import { between } from "./fractional";
import { fitViewport } from "./fit";
import { FRAME_NAME_MAX } from "./frameLabel";
import { DEFAULT_FILL } from "./kinds";
import { headingOf, noteWords } from "./listNotes";
import { edgePos, type BoxKind, type BoxShape, type Doc, type DocOp, type Fill, type ParentId, type Rect, type ShapeId, type Tree } from "./model";
import { quoteStickyHeight } from "./seams";
import type { Layout } from "./spatial";
import { clearMiddle } from "./starters";
import { TEXT_SIZE } from "./textLayout";
import type { Viewport } from "./tools";

export const MEETINGS_ROOM = "canvas-meetings";
export const SCHEDULE_APP = "dev.mini.schedule", LIST_EVENTS = "schedule.events.list.v1";

/** "Time on the board" (Labs): the Canvas's own `labsBoardTime`. Only an explicit `true` turns it on. */
export const meetingLab = (settings: unknown): boolean => rec(settings)?.labsBoardTime === true;

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
/** One line, without control characters or the marks that turn text around. */
const oneLine = (s: string): string => s.replace(/[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069\s]+/gu, " ").trim();
/** Never ends in half a character. */
const cut = (s: string, max: number): string => { const t = oneLine(s); return t.length <= max ? t : `${t.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…`; };

// ------------------------------------------------------------------ what Schedule sends

/** View params come back with a restored window: what was pressed this long ago is not opened again. */
export const ASK_LASTS = 2 * 60_000;
/** The most lines that become sticky notes, and the most of one line. */
export const AGENDA_MAX = 8, LINE_MAX = 200;
const KEY_MAX = 240, AGENDA_CHARS = 8000;

export interface Meeting { key: string; /** What every time of a repeating meeting shares. */ series?: string; title: string; start: number; end: number }
export interface MeetingAsk extends Meeting { agenda: string[]; /** Lines that were left out. */ more: number; at: number }

const isKey = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= KEY_MAX && !/[\p{Cc}\s]/u.test(v);
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && Math.abs(v) <= 8.64e15;
const DAY_AT = /@\d{4}-\d{2}-\d{2}$/;
const goodKeys = (key: unknown, series: unknown): boolean =>
  isKey(key) && (series === undefined || (isKey(series) && key.startsWith(`${series}@`) && key.length === series.length + 11 && DAY_AT.test(key)));

/** The lines to talk about: no list marks, no headings ("Agenda:"), no line that is only an address. */
export function agendaLines(text: string): { lines: string[]; more: number } {
  const all = text.slice(0, AGENDA_CHARS).split(/\r\n?|\n/)
    .filter((l) => headingOf(l) === null).map((l) => cut(noteWords(l), LINE_MAX))
    .filter((l) => l && !/^agenda$/i.test(l) && !/^(?:https?:\/\/|www\.)\S+$/i.test(l));
  return { lines: all.slice(0, AGENDA_MAX), more: Math.max(0, all.length - AGENDA_MAX) };
}

/** `{ meeting: { v: 1, key, series?, title, start, end, agenda? }, at }`, or null when that is not what the view was opened with. */
export function readMeetingAsk(params: unknown, now: number): MeetingAsk | null {
  const p = rec(params), m = rec(p?.meeting), at = p?.at;
  if (m?.v !== 1 || !isTime(at) || Math.abs(now - at) > ASK_LASTS) return null;
  if (!goodKeys(m.key, m.series) || typeof m.title !== "string" || !isTime(m.start) || !isTime(m.end) || m.end < m.start) return null;
  const { lines, more } = agendaLines(typeof m.agenda === "string" ? m.agenda : "");
  return {
    key: m.key as string, ...(m.series !== undefined ? { series: m.series as string } : {}),
    title: cut(m.title, FRAME_NAME_MAX) || "Meeting", start: m.start, end: m.end, agenda: lines, more, at,
  };
}
/** An Only me event. It is never put on a board that other people see, whoever sent it. */
export const onlyMine = (m: Pick<Meeting, "key">): boolean => m.key.startsWith("me:");

// ------------------------------------------------------------------ which meeting has which frame

export type MeetingValue = { kind: "meeting"; key: string; series?: string; title: string; start: number; end: number; /** Who made it, as they were called then. */ name: string }
  & ({ state: "making" } | { state: "made"; frame: string });
export type MeetingEntry = Pick<CollabEntry<MeetingValue>, "id" | "value" | "seq" | "by" | "at" | "pending">;

/** The place's own board. A copy board and a chat's board have no meetings. */
export const meetingLink = (key: string): string => `canvas:${key}`;

/** Why a value cannot be kept, or null: what does not fit is refused on the way out and left out on the way in. */
export function meetingProblem(id: string, value: unknown): string | null {
  const v = rec(value);
  if (v?.kind !== "meeting" || !goodKeys(v.key, v.series) || id !== meetingLink(v.key as string)) return "not a meeting";
  if (typeof v.title !== "string" || !v.title.trim() || v.title.length > FRAME_NAME_MAX || typeof v.name !== "string" || v.name.length > 80) return "a meeting needs its title";
  if (!isTime(v.start) || !isTime(v.end) || v.end < v.start) return "a meeting needs its time";
  return v.state === "making" || (v.state === "made" && typeof v.frame === "string" && v.frame.length > 0 && v.frame.length <= 64) ? null : "a meeting needs its frame";
}

/** How long a meeting stays taken by someone whose frame never came (they closed Mini in the middle of it). */
export const MAKING_MS = 2 * 60_000;

/**
 * The meeting's place, if it has one. Someone in another time zone can have the same time of a series on another day, and so
 * under another key; the series and the moment it starts are the same for both.
 */
export const placeFor = (entries: readonly MeetingEntry[], m: Meeting): MeetingEntry | undefined =>
  entries.find((e) => e.value.key === m.key) ?? (m.series ? entries.find((e) => e.value.series === m.series && e.value.start === m.start) : undefined);

export interface MeetingFrame extends Meeting { frame: ShapeId }
/** The meetings whose frame is on the board. */
export const framesOf = (entries: readonly MeetingEntry[], has: (id: ShapeId) => boolean): MeetingFrame[] => entries.flatMap(({ value: v }) =>
  v.state === "made" && has(v.frame as ShapeId) ? [{ key: v.key, ...(v.series ? { series: v.series } : {}), title: v.title, start: v.start, end: v.end, frame: v.frame as ShapeId }] : []);
/** The frame of the last time a repeating meeting was held before this one, of those that have one. */
export const lastTime = (all: readonly MeetingFrame[], m: MeetingFrame): MeetingFrame | undefined => !m.series ? undefined :
  all.filter((x) => x.series === m.series && x.start < m.start && x.frame !== m.frame).sort((a, b) => b.start - a.start)[0];

// ------------------------------------------------------------------ opening one

export interface MeetingRoom {
  readonly status: string;
  entries(): readonly MeetingEntry[];
  update(id: string, value: MeetingValue, o?: { ifSeq?: number }): Promise<MeetingEntry>;
  remove(id: string, o?: { ifSeq?: number }): Promise<void>;
}
export interface OpenMeeting {
  room: MeetingRoom; ask: Meeting; me: string; name: string; canEdit: boolean;
  has(frame: ShapeId): boolean;
  /** Puts the frame on the board and waits until the board has it. Says why not in a sentence. */
  make(): Promise<{ frame: ShapeId } | { why: string }>;
  /** Takes a frame off again that turned out to be a second one. */
  unmake(frame: ShapeId): void;
  /** The event has another name since: `was` is the one Canvas last gave the frame. */
  renamed?(frame: ShapeId, was: string): void;
  /** This is still the board the person was brought to. */
  current(): boolean;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
}
export type Opened =
  | { is: "there"; frame: ShapeId } | { is: "made"; frame: ShapeId }
  /** There is none, and this person may not add one. */
  | { is: "none" }
  /** Someone is making it right now. */
  | { is: "busy"; name: string }
  | { is: "gone" }
  | { is: "refused"; why: string };

export const OFFLINE = "You are offline, so no frame was made for this meeting. Try again when you are back online.";
const STEP_MS = 100;
/** How long to wait for a teammate's frame that is on its way: the link and the frame come by different rooms. */
const WAIT_MS = 5000;
const codeOf = (e: unknown): string => { const r = rec(e); return String(r?.collabCode ?? r?.code ?? ""); };

export async function openMeeting(o: OpenMeeting): Promise<Opened> {
  const { room, ask } = o, now = o.now ?? Date.now, wait = o.wait ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms)));
  const facts = { kind: "meeting" as const, key: ask.key, ...(ask.series ? { series: ask.series } : {}), title: ask.title, start: ask.start, end: ask.end };
  for (let waited = 0; ; ) {
    if (!o.current()) return { is: "gone" };
    const place = placeFor(room.entries(), ask), v = place?.value;
    const theirs = !!place && place.by !== o.me && now() - place.at < MAKING_MS;
    if (place && v?.state === "made" && o.has(v.frame as ShapeId)) {
      // The event was moved or renamed since: whoever may write says so for everyone.
      if (o.canEdit && room.status === "live" && !place.pending && (v.start !== ask.start || v.end !== ask.end || v.title !== ask.title)) {
        void room.update(place.id, { ...v, title: ask.title, start: ask.start, end: ask.end }, { ifSeq: place.seq })
          .then(() => { if (v.title !== ask.title && o.current()) o.renamed?.(v.frame as ShapeId, v.title); }, () => { /* the next press does it */ });
      }
      return { is: "there", frame: v.frame as ShapeId };
    }
    // A frame that is not here is a teammate's on its way, or one that was deleted, which frees the meeting.
    if (theirs && waited < WAIT_MS) { waited += STEP_MS; await wait(STEP_MS); continue; }
    if (!o.canEdit) return { is: "none" };
    if (theirs && v?.state === "making") return { is: "busy", name: v.name.trim() || "Someone" };
    if (room.status !== "live") return { is: "refused", why: OFFLINE };

    const id = place?.id ?? meetingLink(ask.key), base = { ...facts, ...(place ? { key: place.value.key } : {}), name: cut(o.name, 80) };
    let taken: MeetingEntry;
    try { taken = await room.update(id, { ...base, state: "making" }, { ifSeq: place?.seq ?? 0 }); }
    catch (e) {
      // Someone was first: theirs is the one to wait for.
      if (codeOf(e) === "collab_conflict" && waited < WAIT_MS) { waited += STEP_MS; await wait(STEP_MS); continue; }
      return { is: "refused", why: codeOf(e) === "collab_too_large" ? "This board keeps as many meetings as it can, so no frame was made." : "No frame was made for this meeting. Try again in a moment." };
    }
    const giveUp = () => room.remove(id, { ifSeq: taken.seq }).catch(() => { /* free again after MAKING_MS */ });
    // Kept on this device only: nobody else knows yet, so two people could both go on.
    if (taken.pending) { await room.remove(id, { ifSeq: place?.seq ?? 0 }).catch(() => {}); return { is: "refused", why: OFFLINE }; }
    if (!o.current()) { await giveUp(); return { is: "gone" }; }
    const made = await o.make();
    if ("why" in made) { await giveUp(); return { is: "refused", why: made.why }; }
    try { await room.update(id, { ...base, state: "made", frame: made.frame }, { ifSeq: taken.seq }); }
    catch (e) {
      const other = placeFor(room.entries(), ask)?.value;
      if (codeOf(e) === "collab_conflict" && other?.state === "made" && other.frame !== made.frame) {
        o.unmake(made.frame);
        if (waited < WAIT_MS) { waited += STEP_MS; continue; }
      }
      return { is: "refused", why: "The frame is on the board, but the event does not lead to it yet. Press Open its board again in Schedule." };
    }
    return { is: "made", frame: made.frame };
  }
}

// ------------------------------------------------------------------ the frame

const NOTE = 160, GAP = 24, PAD = 40, TOP = 72, BETWEEN = 56, HALF = NOTE + 2 * GAP, BODY = 2 * HALF + BETWEEN, WIDE = 2 * NOTE + 3 * GAP;
export const SECTIONS = ["To talk about", "Notes", "Decisions", "Next steps"] as const;

/** `start`: where the first words go, once the frame is there. */
interface Part { kind: BoxKind; x: number; y: number; w: number; h: number; text: string; in?: number; fill?: Fill; start?: true }
/**
 * What to talk about on the left, room for notes in the middle, decisions above next steps on the right, each on a tint of its
 * own with white notes on it. A place with nothing from the event has one empty note, so there is something to type into.
 */
function parts(title: string, agenda: readonly string[]): Part[] {
  // Two across, as wide as the other places; three once two would make the frame so tall that its words get small.
  const cols = agenda.length > 6 ? 3 : 2, talkW = cols * NOTE + (cols + 1) * GAP, notes: Part[] = [];
  const note = (at: number, more: Partial<Part> = {}): Part => ({ kind: "sticky", x: GAP, y: GAP, w: NOTE, h: NOTE, text: "", in: at, ...more });
  let y = GAP;
  for (let i = 0; i < agenda.length; i += cols) {
    const row = agenda.slice(i, i + cols), tall = row.map((t) => quoteStickyHeight(t, NOTE, NOTE, TEXT_SIZE));
    row.forEach((text, c) => { notes.push(note(1, { x: GAP + c * (NOTE + GAP), y, h: tall[c] ?? NOTE, text })); });
    y += Math.max(...tall) + GAP;
  }
  if (!notes.length) notes.push(note(1, { start: true }));
  const h = Math.max(BODY, y), half = (h - BETWEEN) / 2, x2 = PAD + talkW + PAD, x3 = x2 + WIDE + PAD;
  return [
    { kind: "frame", x: 0, y: 0, w: x3 + WIDE + PAD, h: TOP + h + PAD, text: title },
    { kind: "frame", x: PAD, y: TOP, w: talkW, h, text: SECTIONS[0], in: 0, fill: "progress" },
    { kind: "frame", x: x2, y: TOP, w: WIDE, h, text: SECTIONS[1], in: 0, fill: "accent" },
    { kind: "frame", x: x3, y: TOP, w: WIDE, h: half, text: SECTIONS[2], in: 0, fill: "ok" },
    { kind: "frame", x: x3, y: TOP + half + BETWEEN, w: WIDE, h: half, text: SECTIONS[3], in: 0, fill: "private" },
    ...notes, note(2, { w: WIDE - 2 * GAP, ...(agenda.length ? { start: true } : {}) }), note(3), note(4),
  ];
}
/** How much room the frame takes, and how many shapes it is. */
export function meetingSize(agenda: readonly string[]): { w: number; h: number; shapes: number } {
  const all = parts("", agenda), whole = all[0] as Part;
  return { w: whole.w, h: whole.h, shapes: all.length };
}
/** Its name and its time are drawn above the frame, a size that does not shrink with the board: this much more is kept clear around it. */
const HEAD = 40;
/** Where its middle goes, so that nothing on the board is covered and nothing above is written over. */
export const meetingMiddle = (at: { x: number; y: number }, { w, h }: { w: number; h: number }, taken: readonly Rect[]): { x: number; y: number } => clearMiddle(at, { w, h: h + 2 * HEAD }, taken);
/** The create ops for it with its middle at `middle`, in front of what is there: one step of Undo. */
export function meetingOps(m: Pick<MeetingAsk, "title" | "agenda">, t: { doc: Doc; tree: Tree; middle: { x: number; y: number }; nextId: () => ShapeId }): { ops: DocOp[]; frame: ShapeId; start: ShapeId } {
  const all = parts(m.title, m.agenda), ids = all.map(() => t.nextId()), whole = all[0] as Part;
  const last = new Map<ParentId, string>();
  const pos = (parent: ParentId): string => {
    const was = last.get(parent), next = was ? between(was, null) : parent === "root" ? edgePos(t.doc, t.tree, "root", "front") : between(null, null);
    last.set(parent, next);
    return next;
  };
  const ops = all.map((p, i): DocOp => {
    const parent: ParentId = p.in === undefined ? "root" : ids[p.in] as ShapeId, own = DEFAULT_FILL[p.kind], { fill, stroke } = p.kind === "sticky" ? { fill: "neutral" as Fill, stroke: own.stroke } : p.fill ? { fill: p.fill, stroke: "none" as Fill } : own;
    const [x, y] = p.in === undefined ? [t.middle.x - whole.w / 2, t.middle.y - whole.h / 2] : [p.x, p.y];
    const shape: BoxShape = { kind: p.kind, parent: { id: parent, pos: pos(parent) }, x: Math.round(x), y: Math.round(y), w: p.w, h: Math.round(p.h), rot: 0, fill, stroke, ...(p.text ? { text: p.text } : {}) };
    return { op: "create", id: ids[i] as ShapeId, shape };
  });
  return { ops, frame: ids[0] as ShapeId, start: ids[all.findIndex((p) => p.start)] as ShapeId };
}

/** Under this zoom the names of the four places run into each other: a narrow window shows the left one, at a size that reads. */
const READS = 0.5;
/** The view a meeting's frame opens in, and what to type into there: `start`, while it is in that view. */
export function meetingView(l: Pick<Layout, "bounds" | "tree" | "doc">, frame: ShapeId, stage: { w: number; h: number; zoomMin: number }, start?: ShapeId): { vp: Viewport | null; type: ShapeId | null } {
  const b = l.bounds(frame), size = { width: stage.w, height: stage.h, zoomMin: stage.zoomMin, zoomMax: 1 };
  if (!b || !stage.w || !stage.h) return { vp: null, type: null };
  const whole = fitViewport(b, { ...size, pad: 64 }), places = (l.tree.children.get(frame) ?? []).filter((id) => l.doc.get(id)?.kind === "frame").flatMap((id) => { const r = l.bounds(id); return r ? [{ id, r }] : []; });
  const left = places.sort((x, y) => x.r.x - y.r.x || x.r.y - y.r.y)[0];
  if (whole.zoom >= READS || !left) return { vp: whole, type: start ?? null };
  // From the frame's own corner, with room above for its name and its time.
  const over = 56, part = { x: b.x, y: b.y - over, w: left.r.x + left.r.w + (left.r.x - b.x) - b.x, h: left.r.y + left.r.h - b.y + over + 16 };
  return { vp: fitViewport(part, { ...size, pad: 12 }), type: start && l.doc.get(start)?.parent.id === left.id ? start : null };
}

// ------------------------------------------------------------------ words

const HALF_YEAR = 182 * 86_400_000;
const midnight = (ts: number): boolean => { const d = new Date(ts); return d.getHours() === 0 && d.getMinutes() === 0; };
/** "Tue, Jan 14, 3:00 PM"; only the day for something that lasts whole days, and the year when it is far from now. */
export function whenSaid(m: Pick<Meeting, "start" | "end">, now: number): string {
  const allDay = m.end > m.start && midnight(m.start) && midnight(m.end);
  return new Date(m.start).toLocaleString(undefined, {
    weekday: "short", month: "short", day: "numeric", ...(Math.abs(m.start - now) > HALF_YEAR ? { year: "numeric" } : {}), ...(allDay ? {} : { hour: "numeric", minute: "2-digit" }),
  });
}
export const NONE_HERE = "There is no board for this meeting yet, and you cannot add one here.";
export const busySaid = (name: string): string => `${name} is making the board for this meeting right now. Try again in a minute.`;
/** What the notice says went into the frame. */
export const madeSaid = (a: Pick<MeetingAsk, "agenda" | "more">): string => {
  const n = a.agenda.length;
  return !n ? "It has a place for notes, decisions and next steps."
    : a.more ? `The first ${n} of ${n + a.more} lines from the event are in it as sticky notes.` : `${n === 1 ? "One line" : `${n} lines`} from the event ${n === 1 ? "is in it as a sticky note" : "are in it as sticky notes"}.`;
};

// ------------------------------------------------------------------ Schedule: its time now, and the way back to it

const pad = (n: number): string => String(n).padStart(2, "0");
/** The local day of a moment, as Schedule writes it. */
export const dayOf = (ts: number): string => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const stamp = (v: unknown): number | null => {
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v) : null;
  const ts = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).getTime() : Number.NaN;
  return Number.isFinite(ts) ? ts : null;
};

/** What opens the event in Schedule (its `openAt.ts`): the stored event, and its day as Schedule names it (`opens`), else the day it is on for the person who presses. */
export const eventParams = (m: Pick<Meeting, "key" | "series" | "start"> & { opens?: string }): { eventId: string; day: string } => ({ eventId: (m.series ?? m.key).replace(/^me:/, ""), day: m.opens ?? dayOf(m.start) });

/** The most days Schedule answers for at once. */
const SPAN = 31;
/** The days to ask about, once for all marks: from today, or from the first meeting when that is further off. Null: none is to come. */
export function spanFor(meetings: readonly Pick<Meeting, "start">[], now: number): { from: string; to: string } | null {
  const today = new Date(now).setHours(0, 0, 0, 0), next = Math.min(...meetings.map((m) => m.start).filter((s) => s >= today));
  if (!Number.isFinite(next)) return null;
  const plus = (ts: number, days: number) => { const d = new Date(ts); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime(); };
  const from = next < plus(today, SPAN) ? today : next;
  return { from: dayOf(from), to: dayOf(plus(from, SPAN - 1)) };
}

/** `was`: the start the board knew when it asked. Once the board is told another, this answer is an old one. `opens`: the day Schedule names this time of a series by, when that is not the day it starts on here. */
export interface FreshTime { start: number; end: number; was: number; opens?: string }
/**
 * The time each meeting has in Schedule now, by its key. Only a shared event that the answer names by its id counts, and for one
 * time of a series only the same day, read by someone whose day it is too: anything less could be another meeting's time. A series that
 * keeps the clock of one place has the same days for everyone, and Schedule then names a day that can be another one than here.
 */
export function freshTimes(answer: unknown, meetings: readonly Meeting[]): Map<string, FreshTime> {
  const out = new Map<string, FreshTime>(), list = rec(answer)?.events;
  if (!Array.isArray(list)) return out;
  for (const x of list) {
    const e = rec(x), start = stamp(e?.start), end = stamp(e?.end);
    if (!e || typeof e.id !== "string" || e.busy === true || e.private === true || start === null || end === null || end < start) continue;
    const repeats = e.repeats !== undefined, elsewhere = typeof e.day === "string" && e.day !== dayOf(start);
    for (const m of meetings) {
      const same = m.series ? repeats && m.series === e.id && m.key === `${e.id}@${String(e.day)}` && (elsewhere || dayOf(m.start) === e.day) : !repeats && m.key === e.id;
      if (same) out.set(m.key, { start, end, was: m.start, ...(m.series && elsewhere ? { opens: String(e.day) } : {}) });
    }
  }
  return out;
}
