// Your own lanes: the name, the colour, the order and the number of a session's lanes, kept in the session's own room.
//
// Each lane someone changed is one entry, so two people changing two lanes never collide. A lane nobody touched has no entry
// and is as its kind of session has it (model.ts LANES), so a session from before reads as it did. A lane keeps its id for life:
// what Decided or Actions mean to the recap follows the lane through every new name.
//
// A lane that was taken off keeps its entry, which says where its cards show now. No card is written: they are read into that
// lane, one press brings the lane back with the cards that nobody moved on since, and a card somebody adds to it a moment too
// late still lands somewhere in sight.
import { LANES, type Entry, type Item, type Kind, type Lane, type Person } from "./model";

export const LANE_PREFIX = "lane:";
export const laneEntryId = (lane: string): string => LANE_PREFIX + lane;

/** The colours a lane or a card can take: the kit's eight, which read on light and dark. Each is chosen and said by name. */
export const COLORS = ["blue", "green", "teal", "purple", "pink", "red", "orange", "yellow"] as const;
export type Color = (typeof COLORS)[number];
export const COLOR_NAME: Record<Color, string> = { blue: "Blue", green: "Green", teal: "Teal", purple: "Purple", pink: "Pink", red: "Red", orange: "Orange", yellow: "Yellow" };
export const isColor = (x: unknown): x is Color => typeof x === "string" && (COLORS as readonly string[]).includes(x);

export const LANE_LIMITS = { title: 32, lanes: 8 } as const;

/** One lane as people made it. `color` is "" for the session's own. `gone` is "" while it is on the board, else the lane its cards went to. */
export interface LaneItem { t: "lane"; title: string; color: Color | ""; pos: number; gone: string; by: Person; at: number }

/** A lane made here, not one of a kind's own. */
const OWN_LANE = /^own-[a-z0-9]{6,24}$/;
export const isOwnLane = (id: string): boolean => OWN_LANE.test(id);
export const newLaneId = (now = Date.now(), random = Math.random()): string => `own-${now.toString(36)}${Math.floor(random * 36 ** 5).toString(36).padStart(5, "0")}`;

// Read on first use: model.ts imports this file, so LANES is not there yet while this file loads.
let kindLanes: Set<string> | null = null;
const isKindLane = (id: string): boolean => {
  kindLanes ??= new Set(Object.values(LANES).flatMap((ls) => ls.map((l) => l.id)));
  return kindLanes.has(id);
};
/** Whether this can be the id of a lane at all: one of a kind's, or one made in a session. */
export const isLaneId = (x: unknown): x is string => typeof x === "string" && (isKindLane(x) || isOwnLane(x));

/** Why a lane's name cannot be kept, in words for the person; null when it can. */
export function laneTitleProblem(title: string): string | null {
  if (title.trim() === "") return "Give the lane a name.";
  return title.trim().length > LANE_LIMITS.title ? `Keep the name under ${LANE_LIMITS.title + 1} characters.` : null;
}

const KEYS = new Set(["t", "title", "color", "pos", "gone", "by", "at"]);
/** Why a value cannot be stored as a lane; null when it can. Who and when are checked with every other item. */
export function laneItemProblem(x: Record<string, unknown>): string | null {
  if (Object.keys(x).some((k) => !KEYS.has(k))) return "The lane cannot be read.";
  if (typeof x.title !== "string" || laneTitleProblem(x.title) !== null || /[\n\r]/.test(x.title)) return "Give the lane a short name on one line.";
  if (x.color !== "" && !isColor(x.color)) return "Choose one of the colours for the lane.";
  if (typeof x.pos !== "number" || !Number.isFinite(x.pos)) return "The lane does not say where it stands.";
  return x.gone === "" || isLaneId(x.gone) ? null : "The lane does not say where its cards went.";
}
/** A lane lives under its own id, and those ids hold nothing else. */
export function lanePlaceProblem(id: string, value: { t?: unknown; gone?: unknown }): string | null {
  const lane = value.t === "lane";
  if (lane !== id.startsWith(LANE_PREFIX)) return lane ? "A lane has its own place in a session." : "This place holds a lane.";
  if (!lane) return null;
  const of = id.slice(LANE_PREFIX.length);
  return isLaneId(of) && value.gone !== of ? null : "A lane has its own place in a session.";
}

/** A lane that was taken off the board, newest first in `Layout.gone`. */
export interface GoneLane { id: string; title: string; color: Color | ""; at: number }
/** A session's lanes as they stand: the ones on the board in order, the ones taken off, and where each of those sends its cards. */
export interface Layout { lanes: readonly Lane[]; pos: ReadonlyMap<string, number>; gone: readonly GoneLane[]; to: ReadonlyMap<string, string>; own: boolean }

const STEP = 1000;
const plain = new Map<Kind, Layout>();
function plainLayout(kind: Kind): Layout {
  let l = plain.get(kind);
  if (!l) { l = { lanes: LANES[kind], pos: new Map(LANES[kind].map((x, i) => [x.id, (i + 1) * STEP])), gone: [], to: new Map(), own: false }; plain.set(kind, l); }
  return l;
}

/** The words of a lane people named themselves: its add field, and the line it shows while it is empty. */
export const addWords = (title: string): string => `Add to ${title}`;
export const hintWords = (title: string): string => `Cards for ${title} go here.`;

// The same lanes are the same objects, so a vote or a new card does not draw a lane again.
const kept = new Map<string, Layout>();
const KEPT_MAX = 200;

/** The lanes of a session of this kind, from its room's entries. */
export function layoutOf(entries: Iterable<Entry<Item>>, kind: Kind): Layout {
  const items = new Map<string, LaneItem>();
  const base = LANES[kind], own = new Set(base.map((l) => l.id));
  for (const e of entries) {
    if (e.value.t !== "lane" || !e.id.startsWith(LANE_PREFIX)) continue;
    const id = e.id.slice(LANE_PREFIX.length);
    // A lane of another kind, from before this session changed its kind, has no place here.
    if ((own.has(id) || isOwnLane(id)) && laneItemProblem(e.value as unknown as Record<string, unknown>) === null) items.set(id, e.value);
  }
  if (items.size === 0) return plainLayout(kind);
  const key = `${kind}\0${[...items].sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, l]) => [id, l.title, l.color, l.pos, l.gone, l.at].join("\u0001")).join("\0")}`;
  const hit = kept.get(key);
  if (hit) return hit;
  const all = [
    ...base.map((l, i) => {
      const m = items.get(l.id);
      if (!m) return { id: l.id, lane: l, pos: (i + 1) * STEP, gone: "", at: 0, color: "" as const };
      const lane: Lane = m.title === l.title ? { ...l } : { id: l.id, title: m.title, add: addWords(m.title), hint: hintWords(m.title) };
      if (m.color) lane.color = m.color;
      return { id: l.id, lane, pos: m.pos, gone: m.gone, at: m.at, color: m.color };
    }),
    ...[...items].filter(([id]) => !own.has(id)).map(([id, m]) => ({
      id, lane: { id, title: m.title, add: addWords(m.title), hint: hintWords(m.title), ...(m.color ? { color: m.color } : {}) } as Lane, pos: m.pos, gone: m.gone, at: m.at, color: m.color,
    })),
  ].sort((a, b) => a.pos - b.pos || (a.id < b.id ? -1 : 1));
  let here = all.filter((l) => l.gone === "");
  // Two people took off the last two lanes at once: a board always has a lane, so the first of them stays.
  if (here.length === 0) here = all.slice(0, 1);
  const live = new Set(here.map((l) => l.id)), first = here[0]?.id ?? "";
  const next = new Map(all.map((l) => [l.id, l.gone]));
  const to = new Map<string, string>();
  for (const l of all) {
    if (live.has(l.id)) continue;
    // The lane its cards went to may have been taken off since: they went on with it.
    let at: string | undefined = l.gone;
    for (let hops = 0; at !== undefined && !live.has(at); hops++) at = hops > all.length ? undefined : next.get(at);
    to.set(l.id, at ?? first);
  }
  const layout: Layout = {
    lanes: here.map((l) => l.lane), pos: new Map(all.map((l) => [l.id, l.pos])), to, own: true,
    gone: all.filter((l) => !live.has(l.id)).sort((a, b) => b.at - a.at).map((l) => ({ id: l.id, title: l.lane.title, color: l.color, at: l.at })),
  };
  if (kept.size >= KEPT_MAX) kept.clear();
  kept.set(key, layout);
  return layout;
}

/** The lanes on the board of a session of this kind, in order. */
export const lanesIn = (entries: Iterable<Entry<Item>>, kind: Kind): readonly Lane[] => layoutOf(entries, kind).lanes;

/** The lane a card shows in: its own while it is on the board, the one that took its cards, else the first. */
export function shownLane(layout: Layout, lane: string): string {
  const own = layout.lanes.find((l) => l.id === lane);
  return own ? lane : layout.to.get(lane) ?? layout.lanes[0]?.id ?? lane;
}

// ---------------------------------------------------------------- changing them

export interface LaneWrite { id: string; value: LaneItem }

/** What a lane's entry holds now, or would hold for a lane nobody has touched. */
function itemNow(layout: Layout, id: string, by: Person, at: number): LaneItem | null {
  const lane = layout.lanes.find((l) => l.id === id), gone = lane ? undefined : layout.gone.find((l) => l.id === id);
  const pos = layout.pos.get(id);
  if ((!lane && !gone) || pos === undefined) return null;
  return { t: "lane", title: (lane ?? gone as GoneLane).title, color: (lane ? lane.color : gone?.color) ?? "", pos, gone: lane ? "" : layout.to.get(id) ?? "", by, at };
}

/** Another name or colour for a lane. Null when nothing would change, or the name cannot be kept. */
export function changeLane(layout: Layout, id: string, change: { title?: string; color?: Color | "" }, by: Person, at: number): LaneWrite | null {
  const was = itemNow(layout, id, by, at);
  if (!was) return null;
  const title = change.title === undefined ? was.title : change.title.replace(/\s+/g, " ").trim(), color = change.color ?? was.color;
  if (laneTitleProblem(title) !== null || (title === was.title && color === was.color)) return null;
  return { id: laneEntryId(id), value: { ...was, title, color } };
}

/** The number that puts something at `index` among `at`, or null where no number is left between its neighbours. */
function between(at: readonly number[], index: number): number | null {
  const before = at[index - 1], after = at[index];
  if (before === undefined && after === undefined) return STEP;
  if (before === undefined) return (after as number) - STEP;
  if (after === undefined) return before + STEP;
  const mid = (before + after) / 2;
  return mid > before && mid < after ? mid : null;
}
/** `lane` at `index` among the lanes `others`: one write, or every lane's place afresh where there is no room between two. */
function placed(layout: Layout, others: readonly Lane[], lane: LaneWrite, index: number, by: Person, at: number): LaneWrite[] {
  const pos = between(others.map((l) => layout.pos.get(l.id) ?? 0), index);
  if (pos !== null) return [{ ...lane, value: { ...lane.value, pos } }];
  const all = others.flatMap((l) => { const v = itemNow(layout, l.id, by, at); return v ? [{ id: laneEntryId(l.id), value: v }] : []; });
  all.splice(index, 0, lane);
  return all.map((w, i) => ({ ...w, value: { ...w.value, pos: (i + 1) * STEP } }));
}

/** Moves a lane to `index` among the lanes on the board. Empty when it stands there already. */
export function moveLane(layout: Layout, id: string, index: number, by: Person, at: number): LaneWrite[] {
  const from = layout.lanes.findIndex((l) => l.id === id), was = itemNow(layout, id, by, at);
  const to = Math.min(layout.lanes.length - 1, Math.max(0, index));
  if (from < 0 || !was || to === from) return [];
  return placed(layout, layout.lanes.filter((l) => l.id !== id), { id: laneEntryId(id), value: was }, to, by, at);
}

/** A new lane, last or at `index`. Empty when the board has all the lanes it can hold, or the name cannot be kept. */
export function addLane(layout: Layout, lane: { id: string; title: string; color?: Color | "" }, by: Person, at: number, index = layout.lanes.length): LaneWrite[] {
  const title = lane.title.replace(/\s+/g, " ").trim();
  if (layout.lanes.length >= LANE_LIMITS.lanes || laneTitleProblem(title) !== null) return [];
  return placed(layout, layout.lanes, { id: laneEntryId(lane.id), value: { t: "lane", title, color: lane.color ?? "", pos: 0, gone: "", by, at } }, index, by, at);
}

/** The lane that takes a removed lane's cards: the one before it, else the one after. `free`: lanes that may take cards. Null when none may. */
export function takerOf(layout: Layout, id: string, free: (lane: string) => boolean = () => true): Lane | null {
  const i = layout.lanes.findIndex((l) => l.id === id);
  if (i < 0) return null;
  return [...layout.lanes.slice(0, i).reverse(), ...layout.lanes.slice(i + 1)].find((l) => free(l.id)) ?? null;
}
/** Takes a lane off the board; its cards show in `to`. Null for the last lane. */
export function removeLane(layout: Layout, id: string, to: string, by: Person, at: number): LaneWrite | null {
  const was = itemNow(layout, id, by, at);
  if (!was || was.gone !== "" || to === id || !layout.lanes.some((l) => l.id === to)) return null;
  return { id: laneEntryId(id), value: { ...was, gone: to } };
}
/** Brings a lane back where it stood, with the cards that are still its own. */
export function bringLaneBack(layout: Layout, id: string, by: Person, at: number): LaneWrite | null {
  const was = itemNow(layout, id, by, at);
  if (!was || was.gone === "" || layout.lanes.length >= LANE_LIMITS.lanes) return null;
  return { id: laneEntryId(id), value: { ...was, gone: "" } };
}

/** The lanes of one session as entries for another: what is on the board, without the ones taken off that nobody needs there. */
export function laneCopies(entries: Iterable<Entry<Item>>, kind: Kind, by: Person, at: number): LaneWrite[] {
  const layout = layoutOf(entries, kind);
  if (!layout.own) return [];
  const ids = [...layout.lanes.map((l) => l.id), ...layout.gone.map((l) => l.id).filter((id) => !isOwnLane(id))];
  return ids.flatMap((id) => { const v = itemNow(layout, id, by, at); return v ? [{ id: laneEntryId(id), value: v }] : []; });
}
