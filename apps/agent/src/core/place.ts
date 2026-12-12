// Pins as places in the Agent (design hub sidebar.html#gravity, #places, queue row 12 "Gravity, with Pins as places"; Notes,
// the Editor and the Reader did it first: apps/notes/src/place.ts, apps/editor/src/place.ts, apps/reader/src/place.ts). A chat
// pinned in the Agent is a place: pinning it while it is open, or "Remember this spot", keeps which message the person was
// reading (the item at the top of the view, by id) and how far down it they were. Going back opens the chat at that message;
// when the message is gone (a rewind, an edit, another branch) the chat opens at its end and says so plainly.
//
// The spots are kept in the Agent's own storage on this device (`CHAT_PLACES_KEY`), written only by the view on the person's
// press (pinning, "Remember this spot", "Forget the moved spot", Unpin). No action or tool reads or writes that key, so a run
// never sees or moves a spot, and nothing of the spot is in the published sidebar entry. Going back only scrolls the view: it
// never sends, runs or changes a chat. Pure: no DOM, no host.

export const CHAT_PLACES_KEY = "ui:chatPlaces.v1";

/** Spots kept (the oldest goes first). */
export const MAX_SPOTS = 50;
/** An item id longer than this is not one the Agent makes: not kept. */
const MAX_ITEM_ID = 200;
/** The farthest down a message a kept spot may be, in CSS pixels (a fallback when the message has no height yet). */
const MAX_PX = 1_000_000;

export interface ChatSpot {
  v: 1;
  /** The id of the message (conversation item) at the top of the view. */
  item: string;
  /** How far down that message the top of the view was, as a share of its height (0 to 1). */
  frac: number;
  /** The same in CSS pixels, used when the message has no height to measure. */
  px: number;
  /** When it was kept (ms). */
  at: number;
}

/** Another place kept in a pinned chat ("Two pins on one page are two different places"), by an id of the Agent's own. */
export interface MorePlace { id: string; spot: ChatSpot }

/** One pinned chat's places: its first spot (none when it was forgotten) and up to `MAX_MORE_PLACES` more. */
export interface ChatPlaceEntry { conv: string; spot?: ChatSpot; more?: MorePlace[] }

export interface ChatPlaces {
  v: 1;
  spots: ChatPlaceEntry[];
  /** Another place just forgotten, kept `PLACE_UNDO_MS` so Mini's Undo can bring it back. */
  gone?: { conv: string; place: MorePlace; at: number };
  /** A chat just unpinned, with its places, kept `PLACE_UNDO_MS` so Mini's Undo can pin it back with them. */
  given?: { conv: string; spot?: ChatSpot; more: MorePlace[]; at: number };
}

export const emptyPlaces = (): ChatPlaces => ({ v: 1, spots: [] });

/** At most this many more places in one chat (four in all with the first), as the Browser keeps on one page. */
export const MAX_MORE_PLACES = 3;
/** How long a forgotten place, or a chat given up by Unpin, can be brought back (Mini's toast offers Undo for less). */
export const PLACE_UNDO_MS = 60_000;
/** The action Mini's Undo sends after Unpin gave a place up (CONTRACT § 3.4, "Giving a place back"). */
export const UNDO_PLACE = "undoPlace";

const okId = (s: unknown): s is string => typeof s === "string" && !!s && s.length <= MAX_ITEM_ID && !/\p{Cc}/u.test(s);

/** Is `v` a spot this version wrote (anything else read back from storage is ignored). */
export function isChatSpot(v: unknown): v is ChatSpot {
  if (!v || typeof v !== "object") return false;
  const s = v as Partial<ChatSpot>;
  return s.v === 1 && okId(s.item) && typeof s.frac === "number" && s.frac >= 0 && s.frac <= 1
    && typeof s.px === "number" && Number.isFinite(s.px) && s.px >= 0 && s.px <= MAX_PX && typeof s.at === "number";
}

const placeIdOk = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9]{1,40}$/i.test(v);

export function isMorePlace(v: unknown): v is MorePlace {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const r = v as Partial<MorePlace>;
  return placeIdOk(r.id) && isChatSpot(r.spot);
}

/** More places read back: valid ones only, ids unique, at most `MAX_MORE_PLACES`. */
function readMore(v: unknown): MorePlace[] {
  if (!Array.isArray(v)) return [];
  const out: MorePlace[] = [];
  for (const m of v) if (isMorePlace(m) && !out.some((x) => x.id === m.id) && out.length < MAX_MORE_PLACES) out.push({ id: m.id, spot: m.spot });
  return out;
}

const okAt = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;

/** A stored value read back defensively: a malformed or repeated entry is dropped. */
export function readChatPlaces(raw: unknown): ChatPlaces {
  const v = raw as { v?: unknown; spots?: unknown; gone?: unknown; given?: unknown } | null | undefined;
  if (!v || typeof v !== "object" || v.v !== 1 || !Array.isArray(v.spots)) return emptyPlaces();
  const seen = new Set<string>();
  const spots: ChatPlaceEntry[] = [];
  for (const e of v.spots as { conv?: unknown; spot?: unknown; more?: unknown }[]) {
    if (!e || !okId(e.conv) || seen.has(e.conv)) continue;
    const spot = isChatSpot(e.spot) ? e.spot : undefined;
    const more = readMore(e.more);
    // An entry that names a spot it cannot read is dropped whole; one with only more places is kept.
    if (e.spot !== undefined && !spot) continue;
    if (!spot && !more.length) continue;
    seen.add(e.conv);
    spots.push({ conv: e.conv, ...(spot ? { spot } : {}), ...(more.length ? { more } : {}) });
  }
  const out: ChatPlaces = { v: 1, spots: spots.slice(-MAX_SPOTS) };
  const g = v.gone as { conv?: unknown; place?: unknown; at?: unknown } | undefined;
  if (g && typeof g === "object" && okId(g.conv) && isMorePlace(g.place) && okAt(g.at)) out.gone = { conv: g.conv, place: g.place, at: g.at };
  const u = v.given as { conv?: unknown; spot?: unknown; more?: unknown; at?: unknown } | undefined;
  if (u && typeof u === "object" && okId(u.conv) && okAt(u.at) && (u.spot === undefined || isChatSpot(u.spot))) {
    out.given = { conv: u.conv, ...(u.spot ? { spot: u.spot as ChatSpot } : {}), more: readMore(u.more), at: u.at };
  }
  return out;
}

const entryOf = (p: ChatPlaces, conv: string): ChatPlaceEntry | undefined => p.spots.find((e) => e.conv === conv);
export const spotOf = (p: ChatPlaces, conv: string): ChatSpot | undefined => entryOf(p, conv)?.spot;
/** The more places kept in `conv`, in the order they were kept. */
export const moreOf = (p: ChatPlaces, conv: string): MorePlace[] => entryOf(p, conv)?.more ?? [];

/** `p` with `conv`'s entry replaced by `e` (newest last), or removed when `e` keeps nothing. */
function putEntry(p: ChatPlaces, conv: string, e: ChatPlaceEntry | null): ChatPlaces {
  const rest = p.spots.filter((x) => x.conv !== conv);
  const keep = e && (e.spot || e.more?.length) ? [{ conv, ...(e.spot ? { spot: e.spot } : {}), ...(e.more?.length ? { more: e.more } : {}) }] : [];
  return { ...p, v: 1, spots: [...rest, ...keep].slice(-MAX_SPOTS) };
}

/** The places with `conv`'s spot set to `spot` (its more places stay), newest last, at most MAX_SPOTS. */
export function withSpot(p: ChatPlaces, conv: string, spot: ChatSpot): ChatPlaces {
  if (!okId(conv) || !isChatSpot(spot)) return p;
  return putEntry(p, conv, { conv, spot, more: moreOf(p, conv) });
}

/** The places without `conv`'s first spot ("Forget the moved spot"): its more places stay, each its own way back. */
export const withoutFirstSpot = (p: ChatPlaces, conv: string): ChatPlaces => putEntry(p, conv, { conv, more: moreOf(p, conv) });

/** The places without anything kept for `conv` (unpinning ends the place, and its spots go with it). */
export const withoutSpot = (p: ChatPlaces, conv: string): ChatPlaces => putEntry(p, conv, null);

/**
 * Only the places of chats still pinned (`pinned`), so an archived or deleted chat's spots do not linger. What was just
 * forgotten or given up stays for its minute, so Undo can still find it.
 */
export const keepPinned = (p: ChatPlaces, pinned: ReadonlySet<string>): ChatPlaces => ({ ...p, v: 1, spots: p.spots.filter((e) => pinned.has(e.conv)) });

// ---------------------------------------------------------------- more places in one chat
//
// "Two pins on one page are two different places" (design hub sidebar.html#places), for a chat, as Notes, the Editor and the
// Reader do: once a pinned chat keeps its first spot, "Keep another place in this chat" keeps where the person is reading as
// another place, up to `MAX_MORE_PLACES`, each with its own way back ("Back to Ring buffers, the reply to message 3"). Kept
// beside the first spot on this device, written only on a press; forgetting one keeps it `PLACE_UNDO_MS` for Undo.

/** Two spots in the same part of the same message are one place: a second press there keeps nothing new. */
export const sameSpot = (a: ChatSpot, b: ChatSpot): boolean => a.item === b.item && Math.abs(a.frac - b.frac) < 0.15;

/** Keep another place in `conv` at `spot`, or say why not, in words for the person. */
export function addMorePlace(p: ChatPlaces, conv: string, id: string, spot: ChatSpot): { places: ChatPlaces } | { why: string } {
  const e = entryOf(p, conv);
  if (!e?.spot) return { why: "Remember a spot in this chat first, then keep another place." };
  const more = e.more ?? [];
  if (more.length >= MAX_MORE_PLACES) return { why: `This chat already keeps ${MAX_MORE_PLACES + 1} places. Forget one to keep another.` };
  if (!placeIdOk(id) || !isChatSpot(spot) || more.some((m) => m.id === id)) return { why: "Couldn't keep another place in this chat. Try again." };
  if (sameSpot(e.spot, spot) || more.some((m) => sameSpot(m.spot, spot))) return { why: "This chat already keeps a place here." };
  return { places: putEntry(p, conv, { conv, spot: e.spot, more: [...more, { id, spot }] }) };
}

/** Forget one more place; it is kept as `gone` until `PLACE_UNDO_MS` after `now`. Null when there is no such place. */
export function forgetMorePlace(p: ChatPlaces, conv: string, id: string, now: number): ChatPlaces | null {
  const e = entryOf(p, conv);
  const place = e?.more?.find((m) => m.id === id);
  if (!e || !place) return null;
  return { ...putEntry(p, conv, { ...e, more: (e.more ?? []).filter((m) => m.id !== id) }), gone: { conv, place, at: now } };
}

/** Undo `forgetMorePlace`: only the place just forgotten, within `PLACE_UNDO_MS`, while the chat keeps a place and has room. */
export function restoreMorePlace(p: ChatPlaces, conv: string, id: string, now: number): ChatPlaces | null {
  const g = p.gone;
  if (!g || g.conv !== conv || g.place.id !== id) return null;
  const age = now - g.at;
  const e = entryOf(p, conv);
  if (age < 0 || age > PLACE_UNDO_MS || !e || (e.more?.length ?? 0) >= MAX_MORE_PLACES || e.more?.some((m) => m.id === id)) return null;
  const rest: ChatPlaces = { ...p };
  delete rest.gone;
  return putEntry(rest, conv, { ...e, more: [...(e.more ?? []), g.place] });
}

/** Unpin: the chat's places go, kept as `given` until `PLACE_UNDO_MS` after `now`, so Undo can pin it back with them. */
export function giveUp(p: ChatPlaces, conv: string, now: number): ChatPlaces {
  const e = entryOf(p, conv);
  const next = putEntry(p, conv, null);
  if (next.gone?.conv === conv) delete next.gone;
  return { ...next, given: { conv, ...(e?.spot ? { spot: e.spot } : {}), more: e?.more ?? [], at: now } };
}

/** Pinned again by hand: what was given up for `conv` is no longer Undo's to bring back. */
export function clearGiven(p: ChatPlaces, conv: string): ChatPlaces {
  if (p.given?.conv !== conv) return p;
  const rest: ChatPlaces = { ...p };
  delete rest.given;
  return rest;
}

/** Undo the unpin: `conv`'s places back as they were, within `PLACE_UNDO_MS`, when nothing changed since. Null otherwise. */
export function undoGiveUp(p: ChatPlaces, conv: string, now: number): ChatPlaces | null {
  const g = p.given;
  if (!g || g.conv !== conv) return null;
  const age = now - g.at;
  if (age < 0 || age > PLACE_UNDO_MS) return null;
  const rest: ChatPlaces = { ...p };
  delete rest.given;
  return putEntry(rest, conv, { conv, ...(g.spot ? { spot: g.spot } : {}), more: g.more });
}

// ---------------------------------------------------------------- names (no words of the chat, only where in it)

/** A conversation item as the names read it: its id and kind (a message of the person's, a reply, or a note line). */
export interface ItemRef { id: string; kind: string }

const cutName = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** Where in the chat `spot` is, in words that hold no message text: "your message 2", "the reply to message 3". */
export function whereInChat(items: readonly ItemRef[] | null, spot: ChatSpot): string | null {
  if (!items) return null;
  const at = items.findIndex((i) => i.id === spot.item);
  if (at < 0) return null;
  const asked = items.slice(0, at + 1).filter((i) => i.kind === "user").length;
  const it = items[at];
  if (it?.kind === "user") return `your message ${asked}`;
  if (it?.kind === "run") return asked ? `the reply to message ${asked}` : "the first reply";
  return asked ? `after message ${asked}` : "near the start";
}

/** What the sidebar says of one more place: its name and whether the chat lost its message. */
export interface MorePlaceRow { id: string; name: string; moved: boolean }

/**
 * Each more place's name and state, in order ("Ring buffers, the reply to message 3"). Two that would read the same get a
 * number, so every one can be told apart in a menu. `items` null: not read yet, so each is named by its order and kept.
 */
export function morePlaceRows(title: string, items: readonly ItemRef[] | null, more: readonly MorePlace[]): MorePlaceRow[] {
  const used = new Map<string, number>();
  const chat = cutName(title.trim() || "New chat", 40);
  return more.map((m, i) => {
    const moved = !!items && resolveChatSpot(items.map((x) => x.id), m.spot) === "gone";
    const where = moved ? "a message now gone" : whereInChat(items, m.spot) ?? `place ${i + 2}`;
    const base = cutName(`${chat}, ${where}`, 80);
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    return { id: m.id, name: n === 1 ? base : `${base} ${n}`, moved };
  });
}

// ---------------------------------------------------------------- the view's measurements (pure)

/** A message row of the thread as the view measured it: its top within the scrolled content and its height (CSS px). */
export interface RowBox { id: string; top: number; height: number }

/**
 * The spot at the top of the view: the first message whose bottom is below `viewTop` (the scroller's scrollTop), and how far
 * down it the view starts. Null when the thread shows no message.
 */
export function spotFromView(viewTop: number, rows: readonly RowBox[], now = Date.now()): ChatSpot | null {
  const row = rows.find((r) => r.top + r.height > viewTop + 0.5) ?? rows[rows.length - 1];
  if (!row || !okId(row.id)) return null;
  const px = Math.max(0, Math.min(MAX_PX, Math.round(viewTop - row.top)));
  const frac = row.height > 0 ? Math.max(0, Math.min(1, px / row.height)) : 0;
  return { v: 1, item: row.id, frac: Math.round(frac * 10000) / 10000, px, at: now };
}

/** Where to scroll so the view starts at `spot` within its message `row` (the share of its height, else the pixels kept). */
export function scrollTopFor(spot: ChatSpot, row: Pick<RowBox, "top" | "height">): number {
  const within = row.height > 0 ? Math.min(row.height, spot.frac * row.height) : spot.px;
  return Math.max(0, Math.round(row.top + within));
}

// ---------------------------------------------------------------- the place's state

/** `kept`: the message is still in the chat; `gone`: it is not (the chat opens at its end). */
export type SpotFound = "kept" | "gone";

export const resolveChatSpot = (itemIds: readonly string[], spot: ChatSpot): SpotFound => (itemIds.includes(spot.item) ? "kept" : "gone");

/** What the view says when the kept message is gone. */
export const SPOT_GONE_NOTE = "The message you were reading is gone, so the chat opens at its end.";

/** Pins as places: a pinned chat keeps a spot still in it (`kept`), one it lost (`moved`), or none (null). */
export type PlaceState = "kept" | "moved" | null;

/** The state of `spot` in a chat whose items are `itemIds` (null when they were not read: say nothing new). */
export function placeStateOf(itemIds: readonly string[] | null, spot: ChatSpot | undefined): PlaceState {
  if (!spot) return null;
  if (!itemIds) return "kept";
  return resolveChatSpot(itemIds, spot) === "kept" ? "kept" : "moved";
}

/**
 * A pinned chat's place actions, with the same ids as a pinned note, file or tab (CONTRACT § 3.4), so Mini's Places section
 * reads them alike: `place` goes back to the kept message, `unpin` ends the place, `spot` keeps where the person is in the
 * chat (it says to open the chat first when it is not open in this view), `forgetSpot` drops a spot whose message is gone.
 * More places in one chat: `addPlace` keeps another where the person is, once the first spot is kept; each one kept is
 * `place:<id>`, or `movedPlace:<id>` when its message is gone. Each acts only on a press.
 */
export function placeActions(state: PlaceState, more: readonly MorePlaceRow[] = []): { id: string; label: string }[] {
  return [
    ...(state === "kept" ? [{ id: "place", label: "Back to where you were" }] : []),
    { id: "unpin", label: "Unpin" },
    { id: "spot", label: "Remember this spot" },
    ...(state === "kept" && more.length < MAX_MORE_PLACES ? [{ id: "addPlace", label: "Keep another place in this chat" }] : []),
    ...(state === "moved" ? [{ id: "forgetSpot", label: "Forget the moved spot" }] : []),
    ...more.map((p) => (p.moved ? { id: `movedPlace:${p.id}`, label: `Forget the moved place ${p.name}` } : { id: `place:${p.id}`, label: `Back to ${p.name}` })),
  ];
}

/** The slice of the sdk's `mini.kv` used here. */
export interface PlacesKv {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
}

/** What is kept on this device; nothing (an empty list) when nothing was ever kept or storage cannot be read. */
export async function loadChatPlaces(kv: PlacesKv): Promise<ChatPlaces> {
  try { return readChatPlaces(await kv.get(CHAT_PLACES_KEY)); } catch { return emptyPlaces(); }
}

export const saveChatPlaces = (kv: PlacesKv, p: ChatPlaces): Promise<void> => kv.set(CHAT_PLACES_KEY, p);
