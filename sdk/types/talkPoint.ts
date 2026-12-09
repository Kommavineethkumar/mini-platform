// Talk and point (Labs, docs/superpowers/specs/2026-12-09-talk-and-point-design.md): while Voice listens, the person clicks things in
// Mini's window (numbered pins) and draws loops around areas (regions, with a picture when the app can share one). The shell keeps the
// marks and tells Voice the current list (`voice.marks`); when the words are final, Voice sends them to the Agent with the marks.
// This file is the part both sides share: the wire shape, its check, and turning words plus marks into one message. No imports, so the
// shell, Voice and the tests share one definition.

/** Shell → Voice command carrying the current marks (`TalkMarksMessage`). Sent again on every change while Voice listens. */
export const TALK_MARKS_COMMAND = "voice.marks";

export const TALK_LIMITS = {
  /** Marks in one sentence. */
  marks: 20,
  /** Pictures in one message: the Agent takes six attachments in all (apps/agent/src/core/launch.ts MAX_ATTACHMENTS). */
  pictures: 4,
  /** What a mark is on, in words. */
  on: 160,
  /** Why a region has no picture, in words. */
  note: 120,
  /** One picture as base64 characters: 4 MiB of image, what the Agent takes (apps/agent/src/core/launch.ts MAX_LAUNCH_IMAGE_B64). */
  pictureB64: Math.ceil((4 * 1024 * 1024) / 3) * 4,
  /** The coordinate range a box may use (window CSS pixels). */
  coord: 100_000,
} as const;

export type TalkMarkKind = "pin" | "region";
export interface TalkBox { x: number; y: number; w: number; h: number }
export interface TalkPicture { mediaType: string; data: string }

export interface TalkMark {
  /** 1, 2, 3 … in the order they were made. */
  n: number;
  kind: TalkMarkKind;
  /** When it was made, epoch ms (Date.now() in the shell; Voice compares it with its own clock on the same machine). */
  at: number;
  /** Milliseconds since listening started, as the shell saw it. */
  ms: number;
  /** Window CSS pixels: a pin is a point (w = h = 0), a region the box around the loop. */
  box: TalkBox;
  /** What it is on, in a few words: "Notes", "Browser, example.com", "Mini: Sidebar". */
  on: string;
  /** The app under it, when it is over an app's frame. */
  app?: string;
  /**
   * A picture of what the mark is on, when the app under it could share one: a region's area, or for a pin a small area around
   * the point it was dropped on (so "this" can be seen, not only named).
   */
  picture?: TalkPicture;
  /** A pin's place in its picture, as fractions of the picture's width and height (0 is the left or top edge). */
  spot?: { x: number; y: number };
  /** Why a region has no picture ("Notes can't share a picture of that area"). */
  note?: string;
}

/**
 * The Agent view on screen that the marked words should go to (an Agent pane beside the page, often put there by Pair) instead of
 * opening the Agent's side panel. Only the Agent's `panel` view: if it is gone by the time the words are sent, the same open falls
 * back to the side panel, exactly as without it.
 */
export interface TalkAgentTarget { instance: string; view: "panel" }

export interface TalkMarksMessage {
  /** When listening started, epoch ms, as the shell saw it. */
  since: number;
  marks: TalkMark[];
  /** Where the words with these marks go, when an Agent pane is on screen to take them. */
  to?: TalkAgentTarget;
}

/** What Voice heard while listening: the words so far (cumulative, as the browser's recognition reports them) and when. */
export interface HeardSample { at: number; text: string }

export interface TalkAttachment { kind: "image"; title: string; mediaType: string; data: string }

const IMAGE_TYPE = /^image\/(png|jpeg|webp|gif)$/;
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const fin = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
const words = (s: string): string[] => s.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
const oneLine = (s: string, max: number) => s.replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** A picture as untrusted input: a media type the Agent takes and well-formed base64 within its size. */
export function checkTalkPicture(v: unknown): TalkPicture | null {
  if (!isObj(v) || typeof v.mediaType !== "string" || !IMAGE_TYPE.test(v.mediaType) || typeof v.data !== "string") return null;
  const d = v.data;
  if (!d.length || d.length % 4 !== 0 || d.length > TALK_LIMITS.pictureB64 || !B64.test(d)) return null;
  return { mediaType: v.mediaType, data: d };
}

/** One mark, or null when anything in it is malformed. */
function parseMark(v: unknown): TalkMark | null {
  if (!isObj(v)) return null;
  const { n, kind, at, ms, box, on, app, picture, spot, note } = v;
  if (!fin(n, 1, TALK_LIMITS.marks) || !Number.isInteger(n) || (kind !== "pin" && kind !== "region")) return null;
  if (!fin(at, 0, 1e15) || !fin(ms, 0, 1e9) || !isObj(box) || typeof on !== "string") return null;
  const c = TALK_LIMITS.coord;
  if (!fin(box.x, -c, c) || !fin(box.y, -c, c) || !fin(box.w, 0, c) || !fin(box.h, 0, c)) return null;
  if (app !== undefined && (typeof app !== "string" || app.length > 200)) return null;
  if (note !== undefined && typeof note !== "string") return null;
  const pic = picture === undefined ? undefined : checkTalkPicture(picture);
  if (pic === null) return null;
  if (spot !== undefined && (!isObj(spot) || !fin(spot.x, 0, 1) || !fin(spot.y, 0, 1))) return null;
  // A spot only means something on a pin's own picture.
  const where = pic && kind === "pin" && isObj(spot) ? { spot: { x: spot.x as number, y: spot.y as number } } : {};
  return {
    n, kind, at, ms, box: { x: box.x, y: box.y, w: box.w, h: box.h }, on: oneLine(on, TALK_LIMITS.on) || "Mini",
    ...(app ? { app } : {}), ...(pic ? { picture: pic } : {}), ...where, ...(note ? { note: oneLine(note, TALK_LIMITS.note) } : {}),
  };
}

const INSTANCE = /^[\x21-\x7e]{1,128}$/;
/** The Agent view to send to, as untrusted input: a printable instance id and the `panel` view only. */
export function checkTalkTarget(v: unknown): TalkAgentTarget | null {
  if (!isObj(v) || typeof v.instance !== "string" || !INSTANCE.test(v.instance) || v.view !== "panel") return null;
  return { instance: v.instance, view: "panel" };
}

/**
 * The `voice.marks` arguments, checked. Null when they are not a marks message at all; a malformed mark drops the whole message (the
 * shell made it, so a bad one means something is wrong, and sending the words without marks is the safe fallback). Marks come back in
 * number order, 1 … n with no gaps, and at most `TALK_LIMITS.pictures` keep their picture.
 */
export function parseTalkMarks(v: unknown): TalkMarksMessage | null {
  if (!isObj(v) || !fin(v.since, 0, 1e15) || !Array.isArray(v.marks) || v.marks.length > TALK_LIMITS.marks) return null;
  const marks: TalkMark[] = [];
  for (const raw of v.marks) {
    const m = parseMark(raw);
    if (!m) return null;
    marks.push(m);
  }
  marks.sort((a, b) => a.n - b.n);
  if (marks.some((m, i) => m.n !== i + 1)) return null;
  let pictures = 0;
  const kept = marks.map((m) => {
    if (!m.picture) return m;
    if (++pictures <= TALK_LIMITS.pictures) return m;
    const { picture: _drop, spot: _s, ...rest } = m;
    return { ...rest, note: "picture left out: too many pictures in one message" };
  });
  // A malformed target is dropped, not the marks: the words then go to the side panel as they always did.
  const to = v.to === undefined ? null : checkTalkTarget(v.to);
  return { since: v.since, marks: kept, ...(to ? { to } : {}) };
}

/**
 * Put each mark's number into the words where it was made: "make this [1] bigger and put that [2] under it". `samples` are what Voice had
 * heard so far, with times; a mark goes after the words heard before it, scaled to the final words (recognition revises as it goes, so
 * the counts are matched in proportion, not word for word). Null when there is no timing to go by (a recording transcribed at the end):
 * then the marks are only listed.
 */
export function placeMarks(text: string, samples: readonly HeardSample[], marks: readonly Pick<TalkMark, "n" | "at">[]): string | null {
  const final = words(text);
  const heard = [...samples].filter((s) => Number.isFinite(s.at)).sort((a, b) => a.at - b.at);
  const lastN = words(heard.at(-1)?.text ?? "").length;
  if (!final.length || !lastN || !marks.length) return null;
  const at = new Map<number, number[]>();
  for (const m of [...marks].sort((a, b) => a.n - b.n)) {
    let k = 0;
    for (const s of heard) { if (s.at <= m.at) k = words(s.text).length; else break; }
    const pos = Math.max(0, Math.min(final.length, Math.round((k * final.length) / lastN)));
    at.set(pos, [...(at.get(pos) ?? []), m.n]);
  }
  const tag = (ns: number[]) => ns.map((n) => `[${n}]`).join(" ");
  const out: string[] = [];
  const first = at.get(0);
  if (first) out.push(tag(first));
  final.forEach((w, i) => {
    const ns = at.get(i + 1);
    if (!ns) { out.push(w); return; }
    // "this, [1]" reads worse than "this [1],": the number goes before the word's trailing punctuation.
    const p = /^(.*?[^.,!?;:])([.,!?;:]+)$/.exec(w);
    out.push(p ? `${p[1]} ${tag(ns)}${p[2]}` : `${w} ${tag(ns)}`);
  });
  return out.join(" ");
}

const seconds = (ms: number) => `${(Math.max(0, ms) / 1000).toFixed(1)} s`;

const pct = (f: number) => `${Math.round(Math.min(1, Math.max(0, f)) * 100)}%`;

/**
 * One line of the "Marks:" list: number, what it is, what it is on, when, and the picture (or, for a region, why there is none). A pin
 * with a picture says where in it the pin is, so the Agent can see what was pointed at.
 */
export function markLine(m: TalkMark): string {
  const what = m.kind === "pin" ? "pin on" : "area on";
  let pic = "";
  if (m.kind === "region") pic = m.picture ? `, picture attached as "Mark ${m.n}"` : `, no picture${m.note ? `: ${m.note}` : ""}`;
  else if (m.picture) pic = `, picture attached as "Mark ${m.n}"${m.spot ? ` with the pin ${pct(m.spot.x)} across and ${pct(m.spot.y)} down` : ""}`;
  return `[${m.n}] ${what} ${m.on}, ${seconds(m.ms)} into the sentence${pic}`;
}

/**
 * The message for the Agent: the words (with the marks' numbers in place when the timing allows), then a short "Marks:" list, one line
 * per mark, and the regions' pictures as image attachments titled "Mark n". With no marks it is the words alone, unchanged.
 */
export function talkPointMessage(text: string, marks: readonly TalkMark[], samples: readonly HeardSample[] = []): { prompt: string; attachments: TalkAttachment[] } {
  if (!marks.length) return { prompt: text, attachments: [] };
  const sorted = [...marks].sort((a, b) => a.n - b.n);
  const body = placeMarks(text, samples, sorted) ?? text;
  const prompt = `${body}\n\nMarks:\n${sorted.map(markLine).join("\n")}`;
  const attachments: TalkAttachment[] = sorted.flatMap((m) => (m.picture ? [{ kind: "image" as const, title: `Mark ${m.n}`, mediaType: m.picture.mediaType, data: m.picture.data }] : [])).slice(0, TALK_LIMITS.pictures);
  return { prompt, attachments };
}
