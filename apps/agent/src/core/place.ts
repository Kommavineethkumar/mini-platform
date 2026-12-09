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

export interface ChatPlaces { v: 1; spots: { conv: string; spot: ChatSpot }[] }

export const emptyPlaces = (): ChatPlaces => ({ v: 1, spots: [] });

const okId = (s: unknown): s is string => typeof s === "string" && !!s && s.length <= MAX_ITEM_ID && !/\p{Cc}/u.test(s);

/** Is `v` a spot this version wrote (anything else read back from storage is ignored). */
export function isChatSpot(v: unknown): v is ChatSpot {
  if (!v || typeof v !== "object") return false;
  const s = v as Partial<ChatSpot>;
  return s.v === 1 && okId(s.item) && typeof s.frac === "number" && s.frac >= 0 && s.frac <= 1
    && typeof s.px === "number" && Number.isFinite(s.px) && s.px >= 0 && s.px <= MAX_PX && typeof s.at === "number";
}

/** A stored value read back defensively: a malformed or repeated entry is dropped. */
export function readChatPlaces(raw: unknown): ChatPlaces {
  const v = raw as { v?: unknown; spots?: unknown } | null | undefined;
  if (!v || typeof v !== "object" || v.v !== 1 || !Array.isArray(v.spots)) return emptyPlaces();
  const seen = new Set<string>();
  const spots: ChatPlaces["spots"] = [];
  for (const e of v.spots as { conv?: unknown; spot?: unknown }[]) {
    if (!e || !okId(e.conv) || seen.has(e.conv) || !isChatSpot(e.spot)) continue;
    seen.add(e.conv);
    spots.push({ conv: e.conv, spot: e.spot });
  }
  return { v: 1, spots: spots.slice(-MAX_SPOTS) };
}

export const spotOf = (p: ChatPlaces, conv: string): ChatSpot | undefined => p.spots.find((e) => e.conv === conv)?.spot;

/** The places with `conv`'s spot set to `spot`, newest last, at most MAX_SPOTS. */
export function withSpot(p: ChatPlaces, conv: string, spot: ChatSpot): ChatPlaces {
  if (!okId(conv) || !isChatSpot(spot)) return p;
  return { v: 1, spots: [...p.spots.filter((e) => e.conv !== conv), { conv, spot }].slice(-MAX_SPOTS) };
}

/** The places without `conv`'s spot (unpinning ends the place, and the spot goes with it). */
export const withoutSpot = (p: ChatPlaces, conv: string): ChatPlaces => ({ v: 1, spots: p.spots.filter((e) => e.conv !== conv) });

/** Only the spots of chats still pinned (`pinned`), so an archived or deleted chat's spot does not linger. */
export const keepPinned = (p: ChatPlaces, pinned: ReadonlySet<string>): ChatPlaces => ({ v: 1, spots: p.spots.filter((e) => pinned.has(e.conv)) });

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
 * Each acts only on a press.
 */
export function placeActions(state: PlaceState): { id: string; label: string }[] {
  return [
    ...(state === "kept" ? [{ id: "place", label: "Back to where you were" }] : []),
    { id: "unpin", label: "Unpin" },
    { id: "spot", label: "Remember this spot" },
    ...(state === "moved" ? [{ id: "forgetSpot", label: "Forget the moved spot" }] : []),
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
