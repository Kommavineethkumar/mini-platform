// Names off (Labs): whoever runs a session can take names off the cards, so people say what they really think.
//
// The idea comes from Vinny's live-building prototype, "Apps made together", where people build in the open, side by
// side; an honest room needs a way to say the awkward thing too. What is Mini's own:
// - the card is saved with no name in it at all, not a name that is hidden: nobody in the session can find out who wrote
//   it, the person running it included, and turning names back on later reveals nothing written while they were off;
// - only the writer can put their name on a card afterwards ("Put my name on it"), from the device they wrote it on, and
//   the mask lifts off the card for everyone as the name settles in;
// - while names are off, nothing else live says who is on which card: Creative stops sharing which card you are looking
//   at, so a card that appears under someone's gaze does not give them away;
// - the session shows it plainly: a "Names off" pill in the header, and each lane's Add box wears a small mask and says
//   "without your name", so nobody types into it believing otherwise;
// - with fewer than three people here, the host is told that people can still guess.
//
// The team's Portal keeps that promise for a shared session, so names can be turned off only where it says it does (NAMES_FEATURE).
//
// Votes and reactions are not cards: they still count once per person, as before.
import type { Card, Entry, Item, Person } from "./model";

/** Creative's own Labs switch, in its manifest (default off). It only offers the control: a session whose names are
 *  already off is honoured whatever this says, so nobody writes a named card into an anonymous room. */
export const NAMES_SETTING = "labsNamesOff";
/** What a Portal that keeps names off a shared session's cards says about its room (docs/PORTAL_API.md § Collaboration rooms). */
export const NAMES_FEATURE = "unsigned";
/** Whether names can be turned off here: in your own session, or where the team's Portal says it can do it. */
export const canTurnNamesOff = (room: { scope: { kind: string }; features?: readonly string[] } | null | undefined): boolean =>
  !!room && (room.scope.kind === "personal" || !!room.features?.includes(NAMES_FEATURE));
/** The lab is on only when the setting is exactly `true`. */
export function namesLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[NAMES_SETTING] === true;
}

/** The one place in a session that says whether names are off. */
export const NAMES_ID = "names";

/** Names on or off for the session, who last set it and when. Names come back on by writing it again with `off: false`. */
export interface NamesEntry { t: "names"; off: boolean; by: Person; at: number }

const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isName = (x: unknown, max: number): x is string => typeof x === "string" && x.trim() !== "" && x.length <= max;
const isPerson = (x: unknown): x is Person => isRecord(x) && isName(x.id, 256) && isName(x.name, 120);

/** Why a value cannot be stored as the session's names entry; null when it can. Only its own keys ride along. */
export function namesProblem(x: Record<string, unknown>): string | null {
  if (Object.keys(x).some((k) => k !== "t" && k !== "off" && k !== "by" && k !== "at")) return "Whether names are off cannot be read.";
  return typeof x.off === "boolean" ? null : "Say whether names are off.";
}

/**
 * Why an anonymous card's own keys cannot be read; null when they can. An anonymous card carries `anon: true` and no
 * person, or, once its writer put their name on it, the person and when they did (`named`). Never an app's mark.
 */
export function anonCardProblem(x: Record<string, unknown>): string | null {
  if (x.anon !== true) return "The card's name setting cannot be read.";
  if (x.fromApp !== undefined) return "A card from an app always says which app wrote it.";
  if (!isTime(x.at)) return "The card does not say when it was written.";
  if (x.by === undefined) return x.named === undefined ? null : "The card says it was signed but not by whom.";
  if (!isPerson(x.by)) return "The card does not say who signed it.";
  return isTime(x.named) ? null : "The card does not say when it was signed.";
}

/** Whether the session's names are off, read from its room. A room without the entry has names on. */
export function namesOffIn(entries: Iterable<Entry<Item>>): boolean {
  for (const e of entries) if (e.id === NAMES_ID && e.value.t === "names") return e.value.off;
  return false;
}

/** A card written while names were off whose writer has not put their name on it. */
export const isAnonCard = (c: Pick<Card, "anon" | "by">): boolean => c.anon === true && c.by === undefined;

/** The words a card shows in place of a name. */
export const ANON_NAME = "Anonymous";

/** The new card, written while names are off: no person in it, ever. */
export function anonCard(text: string, lane: string, at: number, extra?: Pick<Card, "about">): Card {
  return { t: "card", text, lane, anon: true, at, ...(extra?.about ? { about: extra.about } : {}) };
}

/** What the writer's "Put my name on it" changes on their card: their name, and when. */
export const signPatch = (self: Person, now: number): Pick<Card, "by" | "named"> => ({ by: self, named: now });

/** How long after a card is signed the mask is still seen lifting off it (a card read later just shows the name). */
export const UNMASK_MS = 4000;
export const justSigned = (c: Pick<Card, "anon" | "named">, now: number): boolean =>
  c.anon === true && c.named !== undefined && now - c.named >= 0 && now - c.named < UNMASK_MS;

/** A card's tooltip once its writer has signed it: it was anonymous first. */
export const signedTitle = (name: string): string => `Written without a name. ${name} put their name on it later.`;

/** Who wrote the card, as far as this person may know: true for your own anonymous card, which only you can tell. */
export function wroteIt(id: string, card: Pick<Card, "by" | "anon">, me: string, mine: ReadonlySet<string>): boolean {
  return card.by !== undefined ? card.by.id === me : card.anon === true && mine.has(id);
}

// ---------------------------------------------------------------- which anonymous cards are mine (this device only)

/** The most anonymous cards a session remembers as yours on this device; the oldest are forgotten first. */
export const MINE_MAX = 300;
export const mineKey = (session: string): string => `creative.namesOff.mine.${session}`;

type Store = Pick<Storage, "getItem" | "setItem">;

/** The ids of the anonymous cards you wrote in this session on this device. Nothing about them leaves the device. */
export function loadMine(session: string, store: Store | null): string[] {
  if (!store) return [];
  try {
    const v: unknown = JSON.parse(store.getItem(mineKey(session)) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 256).slice(-MINE_MAX) : [];
  } catch { return []; }
}

/** Remembers one more anonymous card as yours, keeping at most MINE_MAX. Returns the new list. */
export function rememberMine(session: string, id: string, store: Store | null): string[] {
  const list = loadMine(session, store).filter((x) => x !== id);
  list.push(id);
  const next = list.slice(-MINE_MAX);
  try { store?.setItem(mineKey(session), JSON.stringify(next)); } catch { /* storage full or refused: kept for this visit */ }
  return next;
}

// ---------------------------------------------------------------- words

export const NAMES_OFF_PILL = "Names off";
export const TURN_OFF = "Turn names off";
export const TURN_ON = "Turn names back on";
export const SIGN = "Put my name on it";
/** What the session says when names go off, and the pill's own explanation. */
export const NAMES_OFF_SAID = "Names are off. New cards go in without a name.";
export const NAMES_ON_SAID = "Names are back on. Cards written while they were off stay without a name.";
export const NAMES_OFF_LINES = [
  "New cards are saved with no name on them. Nobody here can see who wrote one, including whoever runs the session.",
  "Turning names back on keeps those cards anonymous. Only the writer can put their name on one, from its menu.",
] as const;
export const NAMES_NEEDS_PORTAL = "Needs a newer version of your team's Portal";
/** Instead of NAMES_OFF_LINES, where names were turned off with a Portal that cannot do it yet. */
export const NAMES_PARTLY_LINES = ["New cards show no name. Names off needs a newer version of your team's Portal to work fully."] as const;
export const NAMES_OFF_ASIDE = "While names are off, Mini doesn't share which card you're looking at.";

/** A lane's Add box while names are off: "Add an idea without your name". */
export const anonPlaceholder = (add: string): string => `${add} without your name`;

/** The host's caution in a small room, or null: "With 2 people here, people can still guess who wrote what." */
export function smallRoomText(people: number): string | null {
  if (people <= 0 || people >= 3) return null;
  return people === 1 ? "You're the only one here, so the cards are easy to place." : `With ${people} people here, people can still guess who wrote what.`;
}
