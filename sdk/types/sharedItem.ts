// Shared items (CONTRACT § 5, "Shared items"): an app says which item its view shows, and Mini gives that item the team features:
// who else has it open, a discussion with @mentions, and handing it to a teammate. Shared by `@mini/sdk` (`mini.shared`) and the
// shell, which checks every message with `parseSharedItem`.
//
// What an app names here is seen by everyone in the workspace or project the view works in, so it names only what they can open
// too. Coming back, a key is a teammate's word: Mini passes it on as one checked string and never passes other view params.

/** The most a key may hold, in characters. */
export const SHARED_KEY_MAX = 120;
/** The most a title may hold, in characters; a longer one is cut. */
export const SHARED_TITLE_MAX = 120;

export interface SharedItem {
  /** What the item is, the same for every teammate and unique in the app and workspace: a board's id, a path in the team folder. */
  key: string;
  /** Its name, as the person sees it. */
  title: string;
}

/** What an app says its view shows: the item, whether Mini offers its own discussion of it, and who draws who is there. */
export interface ShownItem extends SharedItem {
  /**
   * For an app that has its own place to talk about the whole item. `false`: Mini offers no discussion, and no hand-over, which is
   * one. `"handOver"`: it can be handed to a teammate and asked a look for, and Mini offers "Discuss" only once that was done.
   */
  discussion?: false | "handOver";
  /**
   * The app draws who has this item open by itself, where the person sees it now. Mini then leaves its own faces out of the view's
   * header, so nobody is drawn twice. Say it only while those faces are in sight, and only when they are about this item.
   */
  ownPresence?: boolean;
}

/** The view param Mini opens an app with to show an item: `{ [SHARED_PARAM]: key }`, and nothing beside it. */
export const SHARED_PARAM = "sharedItem";

/** What the team has on the item this view shows. */
export interface SharedInfo {
  /** Mini can discuss and hand over this item: the view works in a team workspace or project, and shows an item it wants discussed there. */
  available: boolean;
  /** Messages in the item's discussion. */
  comments: number;
  /** Of those, the ones the person has not read. */
  unread: number;
  /** The discussion was marked resolved. */
  resolved: boolean;
  /**
   * How many other people have this item open now, as "Here now" knows it: only a number, since names are for an app that was given
   * the team's people. Left out for nobody, while the view is out of sight, and by an older Mini.
   */
  here?: number;
}

/** What an app may ask Mini to open for its item. */
export type SharedAsk = "discuss" | "handOver";
export const SHARED_ASKS: readonly SharedAsk[] = ["discuss", "handOver"];
/**
 * Whom an app would hand its item to, for an app that keeps who does what itself: that teammate is chosen already when the hand-over
 * opens. Only somebody Mini finds in the team under this name with this id is, and nothing is sent before the person presses.
 */
export interface SharedTo { id: string; name: string }
/** The most a note that an app begins for a hand-over may hold, in characters; more is cut. */
export const HAND_NOTE_MAX = 500;

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it looks for
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
// Direction marks, invisible characters and blank letters, which could make a title read as something it is not, or as nothing.
const HIDDEN = /[\u00ad\u061c\u115f\u1160\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2069\u2800\u3164\ufeff\uffa0]/g;

/** A key, or null when it is not one: 1 to `SHARED_KEY_MAX` characters, no control characters, no white space at its ends. */
export function parseSharedKey(raw: unknown): string | null {
  return typeof raw === "string" && raw.length > 0 && raw.length <= SHARED_KEY_MAX && raw === raw.trim() && !CONTROL.test(raw) ? raw : null;
}

/** Words from an app or a teammate as one line of at most `max` characters. */
const oneLine = (raw: string, max: number): string => [...raw.slice(0, max * 4).split(CONTROL).join(" ").replace(HIDDEN, "").replace(/\s+/g, " ").trim()].slice(0, max).join("");
/** The note an app begins for a hand-over, or undefined when nothing is left of it. */
export const parseHandNote = (raw: unknown): string | undefined => (typeof raw === "string" ? oneLine(raw, HAND_NOTE_MAX) : "") || undefined;

/** An item from an app or a teammate, or null when its key or title is not usable. Any other field is dropped. */
export function parseSharedItem(raw: unknown): SharedItem | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const key = parseSharedKey(r.key);
  if (!key || typeof r.title !== "string") return null;
  const title = oneLine(r.title, SHARED_TITLE_MAX);
  return title ? { key, title } : null;
}

/** The most a few words about a change may hold, in characters; more is cut. */
export const DID_MAX = 60;
/** What an app or a teammate says a person did to an item ("added 3 tasks"): one short line without its full stop. Undefined when nothing is left of it. */
export const parseDid = (raw: unknown): string | undefined =>
  parseSharedItem({ key: "n", title: raw })?.title.slice(0, DID_MAX).replace(/[\ud800-\udbff]$/, "").replace(/[\s.,;:!]+$/, "") || undefined;

/**
 * What an app said its view shows (`shared.show`), or null when its key or title is not usable. Only an exact `false` or
 * `"handOver"` says something of the discussion, and only a boolean says who draws the faces. Any other field is dropped.
 */
export function parseShownItem(raw: unknown): ShownItem | null {
  const item = parseSharedItem(raw);
  if (!item) return null;
  const { discussion, ownPresence } = raw as { discussion?: unknown; ownPresence?: unknown };
  return { ...item, ...(discussion === false || discussion === "handOver" ? { discussion } : {}), ...(typeof ownPresence === "boolean" ? { ownPresence } : {}) };
}

/** Whom an app would hand its item to, or undefined when that does not read as one person. */
export function parseSharedTo(raw: unknown): SharedTo | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const { id, name } = raw as { id?: unknown; name?: unknown };
  const to = parseSharedItem({ key: id, title: name });
  return to ? { id: to.key, name: to.title } : undefined;
}

/** The key in view params Mini opened the app with, or null when they are not exactly that. */
export function sharedKeyOf(params: unknown): string | null {
  if (!params || typeof params !== "object" || Array.isArray(params) || Object.keys(params).length !== 1) return null;
  return parseSharedKey((params as Record<string, unknown>)[SHARED_PARAM]);
}

export const NO_SHARED_INFO: SharedInfo = { available: false, comments: 0, unread: 0, resolved: false };

/** `shared.info` as the shell sent it; anything missing or wrong reads as none. */
export function parseSharedInfo(raw: unknown): SharedInfo {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const count = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : 0);
  const comments = count(r.comments), here = count(r.here);
  return { available: r.available === true, comments, unread: Math.min(count(r.unread), comments), resolved: r.resolved === true, ...(here ? { here } : {}) };
}
