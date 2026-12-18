// Huddle (Labs): people in a session can step into a small huddle on the board, to talk while they work.
//
// What it is, and what it is not yet: Creative does not hear anyone. It does not ask for the microphone (its manifest
// declares no `device.microphone`), and Mini has no way to carry live sound between people. So the huddle carries the
// part of a conversation a board can see, for people already talking on a call or in the same room:
//   - who is in the huddle, a ring of faces docked at the foot of the board, each in their own colour;
//   - who is talking: hold Talk (or the Space bar) and your face lifts, rings ripple out of it like a voice, and everyone
//     reads "Asha is talking";
//   - what they are talking about: the card under your pointer or keyboard while you talk is ringed in your colour on
//     everyone's board, with your name on it, so "this one here" means the same card on every screen;
//   - mute: you stay in the huddle but your Talk is locked, and everyone sees the slashed microphone.
// Sound comes later, on its own switch, only if Creative is allowed the microphone.
//
// It is shared for the moment only, through presence (`live["creative.huddle"]`, liveExtra.ts): leaving the session, closing
// the window or losing the connection takes a person out of the huddle by itself. Nothing is stored in the session.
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
}

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const named = (v: unknown): v is string => typeof v === "string" && v.trim() !== "" && v.length <= ID_MAX;
const KEYS = ["v", "since", "muted", "talk", "on"];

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
    const was = byId.get(id);
    if (!was) {
      byId.set(id, { id, name, hue, me, since: s.since, muted: s.muted, talk, on: talk !== null ? s.on ?? null : null });
      return;
    }
    was.since = Math.min(was.since, s.since);
    was.muted = was.muted && s.muted;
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
/** The quiet line under the dock, once, the first time someone steps in: what the huddle can and cannot do. */
export const NO_SOUND = "Creative doesn't carry sound yet: talk on your call or in the room. Hold Talk or the Space bar and everyone sees you're talking, and which card you mean.";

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
