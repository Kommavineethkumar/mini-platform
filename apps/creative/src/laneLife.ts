// Life on the lane tabs (Labs): when a narrow window shows one lane at a time, the other lanes are out of sight, and so
// is everything that happens in them. Each hidden lane's tab says it instead, in the little room a tab has:
//   - the faces of the people in the live session who are on a card in that lane (two at most, then +N), and
//   - how many cards other people added there since you last had that lane open ("+2"), which goes once you open it.
// These are the plain rules; LaneLifeWatch.tsx follows the board and the live session and LaneSwitch.tsx draws the result.

/** The lab is on only when the setting is exactly `true`. */
export const LANE_LIFE_SETTING = "labsLaneLife";
export function laneLifeLab(settings: Record<string, unknown> | undefined): boolean {
  return settings?.[LANE_LIFE_SETTING] === true;
}

/** How many faces a tab shows before "+N". */
export const FACES_MAX = 2;
/** The most "new" a tab counts before it says 9+. */
export const FRESH_MAX = 9;

export interface Face { id: string; name: string; hue: number }
/** What a hidden lane's tab shows: cards new to you there, and who is there. Empty for the lane shown. */
export interface LaneLife { fresh: number; faces: Face[]; more: number }
export const NO_LIFE: LaneLife = { fresh: 0, faces: [], more: 0 };

/** Someone in the live session, as far as the tabs care: who, their colour, and the card they are on. */
export interface Person { id: string; name: string; hue: number | null; me: boolean; focus: string | null }

/**
 * Who is in each lane: everyone but me who is on a card, by that card's lane, in the order the session lists them.
 * A card that is gone, or a lane that is not on the board, puts nobody anywhere.
 */
export function facesByLane(people: readonly Person[], laneOf: (card: string) => string | undefined, max = FACES_MAX): Map<string, { faces: Face[]; more: number }> {
  const out = new Map<string, { faces: Face[]; more: number }>();
  for (const p of people) {
    if (p.me || p.focus === null) continue;
    const lane = laneOf(p.focus);
    if (lane === undefined) continue;
    const at = out.get(lane) ?? { faces: [], more: 0 };
    if (at.faces.length < max) at.faces.push({ id: p.id, name: p.name, hue: p.hue ?? 0 });
    else at.more++;
    out.set(lane, at);
  }
  return out;
}

/**
 * Cards new to you, by lane, after the board changed: `added` are the cards others just added (with their lane). A card
 * added to the lane you have open is seen at once, so it never counts. Returns the same map when nothing changed.
 */
export function unseenAfter(prev: ReadonlyMap<string, ReadonlySet<string>>, added: readonly { id: string; lane: string }[], shown: string | undefined): ReadonlyMap<string, ReadonlySet<string>> {
  let next: Map<string, Set<string>> | null = null;
  for (const a of added) {
    if (a.lane === shown) continue;
    const had = (next ?? prev).get(a.lane);
    if (had?.has(a.id)) continue;
    next ??= new Map([...prev].map(([k, v]) => [k, new Set(v)]));
    const set = next.get(a.lane) ?? new Set<string>();
    set.add(a.id);
    next.set(a.lane, set);
  }
  return next ?? prev;
}

/**
 * Forget what is no longer new: everything in the lane now shown (you are looking at it), and cards that left a lane
 * (deleted, or moved on). Returns the same map when nothing changed.
 */
export function unseenKept(prev: ReadonlyMap<string, ReadonlySet<string>>, shown: string | undefined, where: (card: string) => string | undefined): ReadonlyMap<string, ReadonlySet<string>> {
  let changed = false;
  const next = new Map<string, ReadonlySet<string>>();
  for (const [lane, ids] of prev) {
    if (lane === shown) { changed = true; continue; }
    const kept = new Set([...ids].filter((id) => where(id) === lane));
    if (kept.size !== ids.size) changed = true;
    if (kept.size > 0) next.set(lane, kept);
  }
  return changed ? next : prev;
}

/** The count a tab shows: 1 to 9, then 9+. */
export function freshLabel(n: number): string {
  return n > FRESH_MAX ? `${FRESH_MAX}+` : String(n);
}

/** What a screen reader hears inside a tab, after its name and count: ", 2 new, Ben and Asha here". */
export function lifeWords(life: LaneLife): string {
  const parts: string[] = [];
  if (life.fresh > 0) parts.push(`${life.fresh} new`);
  const names = life.faces.map((f) => f.name.trim() || "Someone");
  if (names.length > 0) {
    const others = life.more > 0 ? `${names.join(", ")} and ${life.more} more` : names.length === 2 ? `${names[0]} and ${names[1]}` : names[0];
    parts.push(`${others} here`);
  }
  return parts.length ? `, ${parts.join(", ")}` : "";
}

/** The one line said when cards arrive in a lane out of sight. */
export function arrivedWords(n: number, lane: string): string {
  return n === 1 ? `A new card in ${lane}.` : `${n} new cards in ${lane}.`;
}
