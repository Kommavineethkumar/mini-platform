// Huddle (Labs): people in a session can step into a small huddle on the board, to talk while they work.
//
// Mini has no way to carry live sound between people, so the huddle talks the way a walkie-talkie does:
//   - who is in the huddle, a ring of faces docked at the foot of the board, each in their own colour;
//   - who is talking: hold Talk (or the Space bar) and your face lifts, rings ripple out of it with your voice, and
//     everyone reads "Asha is talking";
//   - what they are talking about: the card under your pointer or keyboard while you talk is ringed in your colour on
//     everyone's board, with your name on it, so "this one here" means the same card on every screen;
//   - what they said: while you hold Talk, Creative records through Mini's microphone (huddleMic.ts), and when you let go
//     everyone else in the huddle hears it, one clip after another (huddleVoice.ts). Creative opens the microphone only
//     while Talk is held, never before the first hold, and only if Creative has been allowed the microphone;
//   - mute: you stay in the huddle but your Talk is locked, and everyone sees the slashed microphone.
// Without the microphone (not allowed, or a Mini that cannot record) the huddle still shows who is talking and about what.
//
// Who is in and who is talking is shared for the moment only, through presence (`live["creative.huddle"]`, liveExtra.ts).
// Clips go in a room of their own beside the session's (`v.<session>`), never in the session, and their writer removes
// them after two minutes.
//
// Pure.

/** Creative's own Labs switch, in its manifest (default off). */
export const HUDDLE_SETTING = "labsHuddle";
/** The lab is on only when the setting is exactly `true`. */
export function huddleLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[HUDDLE_SETTING] === true;
}

/** The key in presence `live` a person's huddle is shared under. */
export const HUDDLE_KEY = "creative.huddle";
export const HUDDLE_V = 1;
/** A talk held this long is let go by the talker's own window, and read as over by everyone else's. */
export const TALK_MAX_MS = 3 * 60_000;
/** At most this many faces in the dock; the rest are "+N". */
export const FACES_MAX = 6;
/** Longest card id or name we read from someone else. */
const ID_MAX = 200;

/** What one window shares while its person is in the huddle. */
export interface HuddleSignal {
  v: 1;
  /** When they stepped in: the dock keeps people in the order they came, so nobody jumps when someone talks. */
  since: number;
  muted: boolean;
  /** When they started talking, while they are. */
  talk?: number;
  /** The card they are talking about, while they talk. */
  on?: string;
  /** How loud they are, 0 to 1 in tenths, while they talk and Creative hears them. */
  lv?: number;
}

/** One person in the huddle, however many windows they have open. */
export interface Huddler {
  id: string;
  name: string;
  /** Index into the kit presence palette; null for me. */
  hue: number | null;
  me: boolean;
  since: number;
  muted: boolean;
  /** When they started talking, or null. */
  talk: number | null;
  /** The card they are talking about, or null. */
  on: string | null;
  /** How loud they are while they talk, 0 to 1, or 0 when nothing is heard. */
  lv: number;
}

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const named = (v: unknown): v is string => typeof v === "string" && v.trim() !== "" && v.length <= ID_MAX;
const KEYS = ["v", "since", "muted", "talk", "on", "lv"];

/** A level shared in tenths, so a talker does not resend presence for every tiny change. */
export const level10 = (v: number): number => (Number.isFinite(v) ? Math.round(Math.min(1, Math.max(0, v)) * 10) / 10 : 0);

/** Someone's huddle as their window shared it, read strictly: anything else is not being in the huddle. */
export function readHuddle(v: unknown): HuddleSignal | null {
  const h = rec(v);
  if (!h || h.v !== HUDDLE_V || !isTime(h.since) || typeof h.muted !== "boolean") return null;
  if (Object.keys(h).some((k) => !KEYS.includes(k))) return null;
  const out: HuddleSignal = { v: 1, since: h.since, muted: h.muted };
  // Someone muted is not talking, whatever else their window says.
  if (!h.muted && isTime(h.talk)) {
    out.talk = h.talk;
    if (named(h.on)) out.on = h.on;
    if (typeof h.lv === "number" && h.lv > 0 && h.lv <= 1) out.lv = level10(h.lv);
  }
  return out;
}

/** A talk is over once it has gone on longer than anyone holds a key down: a window that froze mid-talk stops talking. */
export const talking = (talk: number | null | undefined, now: number): boolean =>
  typeof talk === "number" && now - talk < TALK_MAX_MS && talk - now < 60_000;

/** The part of a presence peer the huddle reads. */
export interface HuddlePeer { id: string; name: string; hue: number; session?: string; live?: Record<string, unknown> }

/**
 * Everyone in the huddle, once each, in the order they stepped in. A person with several windows open is one person: in if
 * any window is in, muted only if every window that is in is muted, talking if any is (about the card that window is on).
 */
export function huddleOf(peers: readonly HuddlePeer[], self: { id: string; name: string }, mine: HuddleSignal | null, now: number): Huddler[] {
  const byId = new Map<string, Huddler>();
  const add = (id: string, name: string, hue: number | null, me: boolean, s: HuddleSignal) => {
    const talk = talking(s.talk, now) ? s.talk ?? null : null;
    const lv = talk !== null ? s.lv ?? 0 : 0;
    const was = byId.get(id);
    if (!was) {
      byId.set(id, { id, name, hue, me, since: s.since, muted: s.muted, talk, on: talk !== null ? s.on ?? null : null, lv });
      return;
    }
    was.since = Math.min(was.since, s.since);
    was.muted = was.muted && s.muted;
    was.lv = Math.max(was.lv, lv);
    if (talk !== null && (was.talk === null || talk < was.talk)) { was.talk = talk; was.on = s.on ?? null; }
  };
  if (mine) add(self.id, self.name, null, true, mine);
  for (const p of peers) {
    const s = readHuddle(p.live?.[HUDDLE_KEY]);
    if (!s || !named(p.id)) continue;
    const me = p.id === self.id;
    add(p.id, me ? self.name : p.name, me ? null : p.hue, me, s);
  }
  return [...byId.values()].sort((a, b) => a.since - b.since || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// ---------------------------------------------------------------- words

const list = (names: readonly string[]): string =>
  names.length <= 1 ? names[0] ?? "" : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** "In the huddle: you", "3 in the huddle". */
export function countText(n: number): string {
  return n <= 1 ? "Just you in the huddle" : `${n} in the huddle`;
}

/** The invitation when I am not in: "Asha is in a huddle", "Asha and Ben are in a huddle", "4 people are in a huddle". */
export function inviteText(names: readonly string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return `${names[0]} is in a huddle`;
  if (names.length <= 3) return `${list(names)} are in a huddle`;
  return `${names.length} people are in a huddle`;
}

/** The dock's one caption about who is talking: "Asha is talking about “Hack week”", "You're talking", "Asha and Ben are talking". */
export function talkingText(talkers: readonly Pick<Huddler, "name" | "me" | "on">[], cardLabel: (id: string) => string | null): string {
  if (talkers.length === 0) return "";
  const [t] = talkers;
  if (talkers.length === 1 && t) {
    const about = t.on ? cardLabel(t.on) : null;
    const who = t.me ? "You're talking" : `${t.name} is talking`;
    return about ? `${who} about “${about}”` : who;
  }
  const names = talkers.map((t) => (t.me ? "you" : t.name));
  if (talkers.length <= 3) {
    const [first, ...rest] = names;
    return `${first === "you" ? "You" : first}${rest.length ? (rest.length === 1 ? ` and ${rest[0]}` : `, ${list(rest)}`) : ""} are talking`;
  }
  return `${talkers.length} people are talking`;
}

/** The one line a screen reader hears when someone else comes, goes, or starts talking. */
export function joinedText(name: string): string { return `${name} joined the huddle`; }
export function leftText(name: string): string { return `${name} left the huddle`; }
export function startedText(name: string): string { return `${name} is talking`; }

/** A face's accessible name: "Asha, talking", "Ben, muted", "You". */
export function faceLabel(h: Pick<Huddler, "name" | "me" | "muted" | "talk">): string {
  const who = h.me ? "You" : h.name;
  return h.talk !== null ? `${who}, talking` : h.muted ? `${who}, muted` : who;
}

/** What a press of Talk says while muted. */
export const MUTED_TALK = "You're muted. Unmute to talk.";
/** The quiet line under the dock, once, the first time someone steps in: how talking works. */
export const HOW_TO_TALK = "Hold Talk or the Space bar to say something. When you let go, everyone in the huddle hears it.";
/** The same line when this session cannot send clips (no microphone, or only allowed to look). */
export const NO_SOUND = "Your huddle is silent here: talk on your call or in the room. Hold Talk or the Space bar and everyone sees you're talking, and which card you mean.";
/** The first hold, when Creative has not been allowed the microphone. */
export const ALLOW_MIC = "Creative needs the microphone for others to hear you. Until then, everyone still sees you're talking.";
/** The first hold, when this Mini cannot record for an app. */
export const CANT_RECORD = "This version of Mini can't record for Creative, so others see you're talking but can't hear you.";
/** The first hold, when the microphone failed for another reason (busy, unplugged, refused by the system). */
export const MIC_FAILED = "The microphone didn't start, so this one wasn't heard. Hold Talk to try again.";
/** A clip stopped at its longest. */
export const CLIP_CAPPED = "Clips stop at 30 seconds, so that one was sent. Hold Talk again to go on.";
/** A clip too big to send (a Mini that records at a high bit rate). */
export const CLIP_TOO_BIG = "That clip was too long to send. Try saying it in two.";
/** A clip that did not reach the session. */
export const CLIP_NOT_SENT = "That clip didn't reach the huddle. Check your connection and say it again.";
/** Someone may look but not write in this session. */
export const LISTEN_ONLY = "You can hear the huddle, but this session doesn't let you send clips.";
/** The caption while a clip plays: "Hearing Asha", "Hearing Asha about “Hack week”". */
export function hearingText(name: string, about: string | null): string {
  return about ? `Hearing ${name} about “${about}”` : `Hearing ${name}`;
}
/** When the window may not play sound until it is pressed. */
export function waitingText(names: readonly string[]): string {
  return names.length === 1 ? `${names[0]} said something` : names.length <= 3 ? `${list(names)} said something` : `${names.length} clips are waiting`;
}

// ---------------------------------------------------------------- what changed, for the screen reader

/** Who came, who went and who started talking between two readings of the huddle, others only. */
export function huddleNews(before: readonly Huddler[] | null, after: readonly Huddler[]): string[] {
  if (!before) return [];
  const was = new Map(before.map((h) => [h.id, h]));
  const now = new Set(after.map((h) => h.id));
  const out: string[] = [];
  for (const h of after) {
    if (h.me) continue;
    const b = was.get(h.id);
    if (!b) out.push(joinedText(h.name));
    else if (b.talk === null && h.talk !== null) out.push(startedText(h.name));
  }
  for (const b of before) if (!b.me && !now.has(b.id)) out.push(leftText(b.name));
  return out;
}

// ---------------------------------------------------------------- holding the key

/** Whether a key press belongs to whatever has the keyboard, so Space must not be taken for talking there. */
export function typingIn(target: { tagName?: string; isContentEditable?: boolean; closest?: (s: string) => unknown } | null): boolean {
  if (!target) return false;
  const tag = (target.tagName ?? "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON" || tag === "A" || target.isContentEditable) return true;
  return !!target.closest?.("[role=menu],[role=menuitem],[role=dialog],[role=listbox],[role=option],[role=slider],[role=switch],[role=checkbox],[role=radio],[role=button],[contenteditable=true]");
}

// ---------------------------------------------------------------- clips

/** Longest clip, kept well under Mini's two-minute cap: a huddle is for a sentence or two. */
export const CLIP_MAX_MS = 30_000;
/** Base64 characters in one part: a part and its few fields stay under a room entry's 32 KB. */
export const CLIP_PART = 24_000;
/** At most this many parts: 30 seconds at the 32 kbit/s Mini records at is about 7. */
export const CLIP_PARTS_MAX = 10;
/** How long a writer keeps its clips in the room before removing them. */
export const CLIP_KEEP_MS = 2 * 60_000;
/** Clips older than this are anyone's to clear, for a writer that closed its window before it could. */
export const CLIP_STALE_MS = 10 * 60_000;
/** A clip more than this late (a slow connection, a window that was asleep) is not played: it would come out of nowhere. */
export const CLIP_LATE_MS = 90_000;

/** The room the clips of a session go in, beside the session's own (`s.<session>`). */
export const voiceRoomOf = (session: string): string => `v.${session}`;

/** The audio types a clip may be. */
const MIMES = /^audio\/(webm|ogg|mp4|mpeg|aac|wav)(;\s?codecs="?[a-z0-9.]{1,20}"?)?$/i;
const B64 = /^[A-Za-z0-9+/]*={0,2}$/;
const CLIP_ID = /^[a-z0-9]{6,32}$/;
const PART_KEYS = ["v", "clip", "n", "of", "mime", "ms", "on", "a"];

/** One part of a clip, as it sits in the voice room under `<clip>.<n>`. */
export interface ClipPart {
  v: 1;
  clip: string;
  /** 0-based. */
  n: number;
  of: number;
  mime: string;
  /** How long the whole clip is. */
  ms: number;
  /** The card the talker meant, when they began. */
  on?: string;
  /** This part of the audio, base64. */
  a: string;
}

/** The entry id of a part. */
export const partId = (clip: string, n: number): string => `${clip}.${n}`;

/** A part as someone else wrote it, read strictly. A reason when it is not one, for the room's `validate`. */
export function validClipPart(id: string, v: unknown): string | null {
  const p = rec(v);
  if (!p) return "not a clip";
  if (Object.keys(p).some((k) => !PART_KEYS.includes(k))) return "unknown field";
  if (p.v !== 1 || typeof p.clip !== "string" || !CLIP_ID.test(p.clip)) return "bad clip id";
  if (!Number.isInteger(p.of) || (p.of as number) < 1 || (p.of as number) > CLIP_PARTS_MAX) return "bad part count";
  if (!Number.isInteger(p.n) || (p.n as number) < 0 || (p.n as number) >= (p.of as number)) return "bad part";
  if (id !== partId(p.clip, p.n as number)) return "id does not match";
  if (typeof p.mime !== "string" || !MIMES.test(p.mime)) return "not audio";
  if (typeof p.ms !== "number" || !Number.isFinite(p.ms) || p.ms <= 0 || p.ms > CLIP_MAX_MS + 2_000) return "bad length";
  if (p.on !== undefined && !named(p.on)) return "bad card";
  if (typeof p.a !== "string" || p.a.length === 0 || p.a.length > CLIP_PART || !B64.test(p.a)) return "bad audio";
  return null;
}

/** A new clip id: time first, so ids sort by when they were said. */
export function newClipId(now: number, random: () => number = Math.random): string {
  return `${Math.max(0, Math.floor(now)).toString(36).padStart(9, "0")}${Math.floor(random() * 36 ** 6).toString(36).padStart(6, "0")}`;
}

/** A recorded clip cut into room entries, or null when it is too big to send. */
export function splitClip(clip: string, audio: string, mime: string, ms: number, on: string | null): { id: string; value: ClipPart }[] | null {
  if (!audio || !B64.test(audio)) return null;
  const of = Math.ceil(audio.length / CLIP_PART);
  if (of > CLIP_PARTS_MAX) return null;
  const out: { id: string; value: ClipPart }[] = [];
  for (let n = 0; n < of; n++) {
    out.push({ id: partId(clip, n), value: { v: 1, clip, n, of, mime, ms: Math.max(1, Math.round(ms)), ...(on ? { on } : {}), a: audio.slice(n * CLIP_PART, (n + 1) * CLIP_PART) } });
  }
  return out;
}

/** A clip with every part in the room. */
export interface WholeClip { clip: string; by: string; at: number; mime: string; ms: number; on: string | null; audio: string; parts: string[] }

/** The clips whose parts are all in, oldest first. Parts from two writers, or that disagree, make no clip. */
export function wholeClips(entries: readonly { id: string; value: unknown; by: string; at: number }[]): WholeClip[] {
  const by = new Map<string, { by: string; at: number; of: number; mime: string; ms: number; on: string | null; parts: (string | undefined)[]; ids: string[]; bad: boolean }>();
  for (const e of entries) {
    if (validClipPart(e.id, e.value) !== null) continue;
    const p = e.value as ClipPart;
    let c = by.get(p.clip);
    if (!c) { c = { by: e.by, at: e.at, of: p.of, mime: p.mime, ms: p.ms, on: p.on ?? null, parts: [], ids: [], bad: false }; by.set(p.clip, c); }
    if (c.by !== e.by || c.of !== p.of || c.mime !== p.mime || c.ms !== p.ms) { c.bad = true; continue; }
    c.at = Math.max(c.at, e.at);
    c.parts[p.n] = p.a;
    c.ids.push(e.id);
  }
  const out: WholeClip[] = [];
  for (const [clip, c] of by) {
    if (c.bad) continue;
    let audio = "";
    let whole = true;
    for (let n = 0; n < c.of; n++) { const a = c.parts[n]; if (a === undefined) { whole = false; break; } audio += a; }
    if (whole) out.push({ clip, by: c.by, at: c.at, mime: c.mime, ms: c.ms, on: c.on, audio, parts: c.ids });
  }
  return out.sort((a, b) => (a.clip < b.clip ? -1 : a.clip > b.clip ? 1 : 0));
}

/** The ids of every part in the room whose clip is older than `before` (by when it was written), for clearing up. */
export function partsBefore(entries: readonly { id: string; value: unknown; at: number; by: string }[], before: number, by?: string): string[] {
  return entries.filter((e) => e.at < before && (by === undefined || e.by === by) && validClipPart(e.id, e.value) === null).map((e) => e.id);
}
