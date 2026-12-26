// Everyone heard (Labs, HeardRing.tsx): a private sense, for the host alone, of whether everyone in a live Creative session is
// being heard.
//
// It reads the board the host already has and nothing else: who here has added a card since the session started, who is
// joining in only with votes, reactions or stacks, who has been quiet so far, and whether one person is writing most of
// the cards. Nothing here is stored, sent or shown to anyone but the host, and it never ranks people: the host sees a dot
// per person in the order they arrived, never a count beside a name.
//
// It is fair to people who just came in (they are "new" for a couple of minutes and never called quiet), says nothing in a
// session's first minutes, leaves the host out of the quiet list (running the room is taking part), and goes silent while
// names are off on the board, since saying who has not written would tell who wrote the anonymous cards.

/** Creative's own setting for this lab. */
export const HEARD_SETTING = "labsHeard";

export function heardLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[HEARD_SETTING] === true;
}

/** Someone here for less than this is "new": they are never called quiet. */
export const SETTLE_MS = 2 * 60_000;
/** A session's first minutes: too early to say anything about balance. */
export const EARLY_MS = 2 * 60_000;
/** One person "carrying a lot" needs at least this many cards on the board since the start... */
export const HEAVY_MIN_CARDS = 6;
/** ...at least this many people here, me included... */
export const HEAVY_MIN_PEOPLE = 3;
/** ...and at least this many of the cards themselves. */
export const HEAVY_MIN_OWN = 4;
/** Entry kinds that count as joining in without a card. */
const JOINS = new Set(["vote", "react", "stack"]);

/** How each person here is taking part so far. */
export type Voice = "added" | "joining" | "quiet" | "new";

/** Someone here: their colour from the presence palette, or null for me. */
export interface HerePerson { id: string; name: string; hue: number | null }

export interface Voiced extends HerePerson {
  me: boolean;
  /** Cards and other ways of joining in since the session started. Kept for the words; never shown as a count. */
  cards: number;
  joins: number;
  voice: Voice;
  /** The one person writing most of the cards, when one is. */
  heavy: boolean;
}

export interface Heard {
  /** Everyone here, me included, in the order they arrived. */
  people: Voiced[];
  /** Cards written since the session started. */
  cards: number;
  /** People here who have added a card. */
  added: number;
  /** Others (never me) who have been here a while and have not taken part yet. */
  quiet: Voiced[];
  /** Others who join in with votes, reactions or stacks but have no card yet. */
  joining: Voiced[];
  heavy: Voiced | null;
  /** The share of the cards the heavy person wrote, 0 when nobody is heavy. */
  share: number;
  /** The session's first minutes. */
  early: boolean;
  /** Names are off on the board (a card carries `anon`): nothing is said about anyone. */
  namesOff: boolean;
}

interface EntryLike { t?: unknown; by?: { id?: unknown } | null; at?: unknown; anon?: unknown }

export interface HeardInput {
  entries: readonly unknown[];
  /** When the live session started. */
  since: number;
  /** Who is here now, me included. */
  here: readonly HerePerson[];
  me: string;
  /** When this device first saw each person in the room; anyone missing counts from `now`. */
  seen: ReadonlyMap<string, number>;
  now: number;
}

const whoOf = (e: EntryLike): string | null => (e.by && typeof e.by.id === "string" && e.by.id ? e.by.id : null);

/** How everyone here is taking part, from the board alone. */
export function heardOf({ entries, since, here, me, seen, now }: HeardInput): Heard {
  const cards = new Map<string, number>();
  const joins = new Map<string, number>();
  let total = 0;
  let namesOff = false;
  for (const raw of entries) {
    if (!raw || typeof raw !== "object") continue;
    const e = raw as EntryLike;
    if (e.t === "card" && e.anon === true) namesOff = true;
    if (typeof e.at !== "number" || e.at < since) continue;
    const who = whoOf(e);
    if (e.t === "card") {
      total++;
      if (who) cards.set(who, (cards.get(who) ?? 0) + 1);
    } else if (who && typeof e.t === "string" && JOINS.has(e.t)) {
      joins.set(who, (joins.get(who) ?? 0) + 1);
    }
  }
  const arrived = (id: string) => Math.max(since, seen.get(id) ?? now);
  const ordered = [...new Map(here.map((p) => [p.id, p])).values()]
    .sort((a, b) => arrived(a.id) - arrived(b.id) || a.name.localeCompare(b.name));
  // One person writing most of the cards: the top writer, when their share is well above an even one.
  let heavyId: string | null = null;
  let share = 0;
  if (total >= HEAVY_MIN_CARDS && ordered.length >= HEAVY_MIN_PEOPLE) {
    let top: string | null = null;
    let most = 0;
    for (const p of ordered) {
      const n = cards.get(p.id) ?? 0;
      if (n > most) { most = n; top = p.id; }
    }
    const s = most / total;
    if (top && most >= HEAVY_MIN_OWN && s >= Math.max(0.4, 2 / ordered.length)) { heavyId = top; share = s; }
  }
  const people: Voiced[] = ordered.map((p) => {
    const c = cards.get(p.id) ?? 0;
    const j = joins.get(p.id) ?? 0;
    const voice: Voice = c > 0 ? "added" : now - arrived(p.id) < SETTLE_MS ? "new" : j > 0 ? "joining" : "quiet";
    return { ...p, me: p.id === me, cards: c, joins: j, voice, heavy: p.id === heavyId };
  });
  return {
    people,
    cards: total,
    added: people.filter((p) => p.voice === "added").length,
    quiet: people.filter((p) => !p.me && p.voice === "quiet"),
    joining: people.filter((p) => !p.me && p.voice === "joining"),
    heavy: people.find((p) => p.heavy) ?? null,
    share,
    early: now - since < EARLY_MS,
    namesOff,
  };
}

// ---------------------------------------------------------------- words

/** "Ravi", "Ravi and Ben", "Ravi, Ben and Kai", "Ravi, Ben and 3 others". */
export function namesText(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length <= 3) return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} others`;
}

/** About how much of the board one person wrote, in words. */
export function shareText(share: number): string {
  return share > 0.6 ? "most" : share >= 0.47 ? "about half" : "almost half";
}

/** The label on the timer everyone sees when the host gives the room a couple of minutes. Fits the live timer's 60. */
export const EVERYONE_TIMER = "Everyone adds one card";
/** How long that timer runs, in minutes. */
export const EVERYONE_MINUTES = 2;

/** The chip's short text: how many people here have added a card. */
export const chipText = (h: Heard): string => `${h.added} of ${h.people.length}`;

/** What a screen reader hears on the chip. */
export function chipLabel(h: Heard): string {
  const n = h.people.length;
  return `Everyone heard: ${h.added} of ${n} ${n === 1 ? "person has" : "people have"} added a card. Only you see this.`;
}

/** Whether something here is worth a look: someone quiet a while, or one person writing most of the cards. */
export const worthALook = (h: Heard): boolean => !h.early && !h.namesOff && (h.quiet.length > 0 || h.heavy !== null);

/** The panel's sentences, calm and private, in the order the host reads them. */
export function heardLines(h: Heard): string[] {
  if (h.namesOff) return ["Names are off on this board, so nothing is said about who has written."];
  const others = h.people.filter((p) => !p.me);
  if (others.length === 0) return ["When others join, you will see here whether everyone is being heard."];
  const lines: string[] = [];
  if (h.early && h.cards === 0) return ["It is early. The dots fill in as people add cards."];
  if (others.every((p) => p.voice === "added")) lines.push("Everyone here has added a card.");
  if (h.quiet.length > 0) {
    const names = h.quiet.map((p) => p.name);
    lines.push(`${namesText(names)} ${names.length === 1 ? "has" : "have"} not added anything yet.`);
  }
  if (h.joining.length > 0) {
    const names = h.joining.map((p) => p.name);
    lines.push(`${namesText(names)} ${names.length === 1 ? "is" : "are"} joining in with votes and reactions, with no card yet.`);
  }
  if (h.heavy) {
    lines.push(h.heavy.me
      ? `You have written ${shareText(h.share)} of the cards so far.`
      : `${h.heavy.name} has written ${shareText(h.share)} of the cards so far.`);
  }
  if (lines.length === 0) lines.push("People are still finding their way in.");
  return lines;
}

/** One gentle suggestion for the host, or null when the room is fine. */
export function heardHint(h: Heard): string | null {
  if (h.namesOff || h.early) return null;
  if (h.heavy?.me) return "Asking the room before you add more can make space for others.";
  if (h.quiet.length + h.joining.length > 0) return "A short moment for everyone often brings in the quieter voices.";
  if (h.heavy) return "A writing round lets everyone write at the same time.";
  return null;
}

/** How a dot reads, for its tooltip and the screen reader. */
export function voiceText(p: Voiced): string {
  const who = p.me ? "You" : p.name;
  switch (p.voice) {
    case "added": return p.heavy ? `${who}: has added many cards` : `${who}: has added a card`;
    case "joining": return `${who}: joining in, no card yet`;
    case "new": return `${who}: just arrived`;
    default: return p.me ? `${who}: running the room` : `${who}: quiet so far`;
  }
}
