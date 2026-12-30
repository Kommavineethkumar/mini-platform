// Welcome home (Labs): Creative's Home greets the person, says in one sentence what is going on, shows the sessions on now
// as tiles to hop into, and offers a small deck of templates that start a session with a few cards already in their lanes.
//
// The idea comes from Vinny's own prototype "Apps made together" (references/live-building-design/home-feed.html): a warm
// greeting, who's building right now, live rooms to hop into and build-alongs to say "I'm in" to. Nothing is copied. What is
// Mini's own:
// - the greeting follows the hour: the welcome's wash is dawn, day, dusk or night, like the desk at that hour;
// - the headline is one sentence made from the list itself (on now, starting soon, who is here), never a feed to scroll;
// - a template is a deck of cards: pointing at it fans out the cards the session will start with, so a person sees the
//   session before they open it, and one press opens it with those cards in their lanes.
import { dateText, KIND_LABEL, LANES, timeLeft, type Kind, type Listed, type SessionList } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const WELCOME_SETTING = "labsWelcome";
/** The lab is on only when the setting is exactly `true`. */
export function welcomeLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[WELCOME_SETTING] === true;
}

/** The four moods of the day, each with its own wash on the welcome. */
export type DayPart = "dawn" | "day" | "dusk" | "night";

/** Which part of the day an hour (0 to 23) falls in. */
export function dayPart(hour: number): DayPart {
  if (hour >= 5 && hour < 12) return "dawn";
  if (hour >= 12 && hour < 17) return "day";
  if (hour >= 17 && hour < 22) return "dusk";
  return "night";
}

/** The first word of a person's name, or "" when the name says nothing ("You", an id, nothing). */
export function firstName(name: string | undefined): string {
  const word = (name ?? "").trim().split(/\s+/)[0] ?? "";
  if (!word || /^you$/i.test(word) || word.length > 24 || /[@/\\]|^\d/.test(word)) return "";
  return word;
}

/** "Morning, Asha." — or without a name, "Good morning." Late at night it asks instead. */
export function greeting(hour: number, name?: string): string {
  const who = firstName(name);
  switch (dayPart(hour)) {
    case "dawn": return who ? `Morning, ${who}.` : "Good morning.";
    case "day": return who ? `Afternoon, ${who}.` : "Good afternoon.";
    case "dusk": return who ? `Evening, ${who}.` : "Good evening.";
    default: return who ? `Still up, ${who}?` : "Still up?";
  }
}

/** "Asha", "Asha and Ben", "Asha, Ben and 3 others". */
export function namesText(names: readonly string[]): string {
  const ns = names.map((n) => n.trim()).filter(Boolean);
  if (ns.length === 0) return "";
  if (ns.length === 1) return ns[0] ?? "";
  if (ns.length === 2) return `${ns[0]} and ${ns[1]}`;
  if (ns.length === 3) return `${ns[0]}, ${ns[1]} and ${ns[2]}`;
  return `${ns[0]}, ${ns[1]} and ${ns.length - 2} others`;
}

const TIME: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };
/** A session still to come counts as "soon" on the welcome for this long. */
export const SOON_MS = 12 * 60 * 60_000;

/** When a session still to come starts, in the plainest words: "in 5 min", "in 1 hr 10 min", else "at 2:00 PM". */
export function startsText(starts: number, now: number): string {
  const ms = starts - now;
  if (ms <= 60_000) return "in a moment";
  if (ms < 60 * 60_000) return `in ${Math.round(ms / 60_000)} min`;
  if (ms < 3 * 60 * 60_000) {
    const h = Math.floor(ms / (60 * 60_000)), m = Math.round((ms % (60 * 60_000)) / 60_000);
    return m === 0 || m === 60 ? `in ${m === 60 ? h + 1 : h} hr` : `in ${h} hr ${m} min`;
  }
  return `at ${dateText(starts, TIME)}`;
}

/** A session with no time counts as just started on the welcome for this long after it was made. */
export const FRESH_MS = 15 * 60_000;
/** How many sessions still to come the welcome shows as tiles. */
export const SOON_CAP = 3;

const NONE_ENDED: ReadonlySet<string> = new Set();
/**
 * Sessions with no time that someone made in the last few minutes, newest first: they are as good as on now, unless
 * they are over already (`ended`, endedRooms.ts).
 */
export function freshRows(list: SessionList, now: number, ended = NONE_ENDED): Listed[] {
  return list.earlier.filter((r) => !ended.has(r.session) && r.starts === undefined && now - r.at >= 0 && now - r.at < FRESH_MS).sort((a, b) => b.at - a.at);
}

/** The sessions starting within the next 12 hours, soonest first, at most three. */
export function soonRows(list: SessionList, now: number): Listed[] {
  return list.next.filter((r) => r.starts !== undefined && r.starts - now < SOON_MS).slice(0, SOON_CAP);
}

/**
 * Sessions people are inside right now that are not on now by their time and did not just start: presence is the truest
 * sign a session is live, so these join the tiles too. `inside` maps a session id to how many people are in it.
 */
export function insideRows(list: SessionList, now: number, inside: ReadonlyMap<string, number> | undefined, ended = NONE_ENDED): Listed[] {
  if (!inside || inside.size === 0) return [];
  const fresh = new Set(freshRows(list, now, ended).map((r) => r.session));
  return [...list.next, ...list.earlier]
    .filter((r) => (inside.get(r.session) ?? 0) > 0 && !fresh.has(r.session))
    .sort((a, b) => (inside.get(b.session) ?? 0) - (inside.get(a.session) ?? 0));
}

/** "1 person inside", "3 people inside". */
export function insideText(n: number): string {
  return n === 1 ? "1 person inside" : `${n} people inside`;
}

/** How long ago a just-started session was made: "just now", "4 min ago". */
export function agoText(at: number, now: number): string {
  const min = Math.floor((now - at) / 60_000);
  return min < 1 ? "just now" : `${min} min ago`;
}

/** How near a session still to come is, from 0 (an hour or more away) to 1 (starting now), for its ring. */
export function nearness(starts: number, now: number): number {
  return Math.min(1, Math.max(0, 1 - (starts - now) / (60 * 60_000)));
}

/**
 * The one sentence under the greeting: what is going on, made from the list. The most pressing thing first: a session on now,
 * then one starting soon, then who else is here, then what the list holds.
 */
export function headline(list: SessionList, now: number, here: readonly string[], personal: boolean, selfId?: string, canStart = true, ended = NONE_ENDED): string {
  const live = list.now;
  if (live.length === 1) {
    const s = live[0] as Listed;
    const left = s.ends !== undefined ? timeLeft(s.ends, now) : "";
    return left ? `“${s.title}” is on now, ${left.toLowerCase()}. Hop in.` : `“${s.title}” is on now. Hop in.`;
  }
  if (live.length > 1) return `${live.length} sessions are on now. Hop into one.`;
  const fresh = freshRows(list, now, ended);
  if (fresh.length === 1) {
    const f = fresh[0] as Listed;
    const who = f.by.id === selfId ? "You" : firstName(f.by.name) || "Someone";
    return who === "You" ? `You just started “${f.title}”. It is waiting for you.` : `${who} just started “${f.title}”. Hop in.`;
  }
  if (fresh.length > 1) return `${fresh.length} sessions just started. Hop into one.`;
  const next = list.next.find((s) => s.starts !== undefined && s.starts - now < SOON_MS);
  if (next && next.starts !== undefined) return `Nothing is on right now. “${next.title}” starts ${startsText(next.starts, now)}.`;
  if (here.length > 0) return `${namesText(here)} ${here.length === 1 ? "is" : "are"} in Creative.${canStart ? " Start something they can join." : ""}`;
  const count = list.now.length + list.next.length + list.earlier.length;
  if (count > 0) return `It is quiet here. Pick up an earlier session${canStart ? ", or start a new one" : ""}.`;
  if (!canStart) return "Nothing is on right now. When someone starts a session, you can join it here.";
  return personal ? "Start a session, then add your thoughts as cards." : "Start a session and everyone here can join it.";
}

/** A card a template starts with, and the lane it goes into. */
export interface StarterCard { lane: string; text: string }

/** A template: a kind of session, its title, and the few cards it starts with. */
export interface Template {
  id: string;
  name: string;
  /** One short line on what it is for. */
  line: string;
  kind: Kind;
  cards: readonly StarterCard[];
}

export const TEMPLATES: readonly Template[] = [
  {
    id: "retro", name: "Quick retro", line: "Look back on the last stretch together.", kind: "review",
    cards: [{ lane: "good", text: "What went well" }, { lane: "question", text: "What surprised us" }, { lane: "change", text: "What we'd try next time" }],
  },
  {
    id: "wild", name: "Wild ideas", line: "No idea is too odd for ten minutes.", kind: "brainstorm",
    cards: [{ lane: "ideas", text: "The boldest thing we could try" }, { lane: "ideas", text: "An idea for almost no money" }, { lane: "ideas", text: "What would surprise people most" }],
  },
  {
    id: "checkin", name: "Weekly check-in", line: "Wins, what's stuck, who does what.", kind: "meeting",
    cards: [{ lane: "agenda", text: "Wins since last week" }, { lane: "agenda", text: "What's stuck" }, { lane: "actions", text: "Who does what, by Friday" }],
  },
  {
    id: "next", name: "Pick what to build", line: "Choose the next small thing to make.", kind: "build",
    cards: [{ lane: "todo", text: "The smallest version people would use" }, { lane: "todo", text: "What is blocking us" }, { lane: "todo", text: "Something we can finish today" }],
  },
  {
    id: "name", name: "Name it", line: "Find a name everyone can live with.", kind: "brainstorm",
    cards: [{ lane: "ideas", text: "A name that says what it does" }, { lane: "ideas", text: "A name that's fun to say" }, { lane: "ideas", text: "A name from a story or a place" }],
  },
  {
    id: "show", name: "Show and tell", line: "Share what you made and ask for help.", kind: "review",
    cards: [{ lane: "good", text: "Something I made this week" }, { lane: "question", text: "Where I could use a hand" }, { lane: "change", text: "One thing I'd change" }],
  },
];

/** A template's title for a new session: its name and the short date, as a plain new session is named. */
export function templateTitle(t: Template, now: number, locale?: string): string {
  const day = dateText(now, { month: "short", day: "numeric" }, locale);
  return `${t.name} · ${day}`;
}

/** A template's cards that belong to a lane of its kind, so a template can never place a card where the board has no lane. */
export function placedCards(t: Pick<Template, "kind" | "cards">): StarterCard[] {
  const lanes = new Set(LANES[t.kind].map((l) => l.id));
  return t.cards.filter((c) => lanes.has(c.lane) && c.text.trim() !== "");
}

/** What a template starts with, in words: "Starts with 3 cards: What went well, What surprised us, What we'd try next time." */
export function templateSays(t: Template): string {
  const cards = placedCards(t);
  return `${KIND_LABEL[t.kind]}. Starts with ${cards.length === 1 ? "1 card" : `${cards.length} cards`}: ${cards.map((c) => c.text).join(", ")}.`;
}

/** The notice a session shows once a template's cards are in: "Quick retro: 3 cards to get you going." */
export function startedNotice(name: string, n: number): string {
  return `${name}: ${n === 1 ? "1 card" : `${n} cards`} to get you going. Change or remove any of them.`;
}

/** A session opened from a template carries its name and cards until they are placed. */
export interface TemplateSeed { name: string; cards: readonly StarterCard[] }
