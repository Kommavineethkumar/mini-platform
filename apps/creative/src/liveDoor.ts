// Live sessions at the top of Mini (Labs: Creative `labsLiveDoor`; docs/design/live-door.md).
//
// Doorway (docs/design/doorway.md) is how people come and go inside a room. This is the room's own door, out in Mini: while
// Creative is open but out of sight (a parked pane, another window in front), the sessions on now in this workspace stand
// as ONE calm entry in Mini's top band, and Join takes you straight in. It borrows Doorway's manners:
//
// - One door, not a row of doors. However many sessions are on, they share one entry ("3 sessions are live"), so the band
//   never fills up with Creative.
// - Waves. Sessions that go live close together arrive as one change, never a flicker of updates (WAVE_MS, at most MAX_WAVE_MS).
// - Ghosts. A session whose time is up does not blink out: the entry says "Retro has ended" for GHOST_MS, as Doorway keeps
//   someone who left as a ghost for six seconds. A session someone removed early is not "ended": it just goes.
// - Coming back. A session that runs over (its end moved later) inside those seconds is a return: no new arrival, no fuss.
// - Stepping out. A session you are in, left while you look at something else, becomes "Back to Retro" with Go back.
//
// Pure: no SDK, no DOM, no timers. LiveDoorBand.tsx publishes what this works out through `mini.activities`.
import { KIND_LABEL, type Kind, type Listed, type Person, type SessionList } from "./model";

export const LIVE_DOOR_SETTING = "labsLiveDoor";
export const liveDoorLab = (settings: Readonly<Record<string, unknown>> | null | undefined): boolean => settings?.[LIVE_DOOR_SETTING] === true;

/** The one entry's id in the top band. */
export const DOOR_ID = "live-now";
/** Sessions that go live within this long of each other arrive as one wave… */
export const WAVE_MS = 600;
/** …and a wave never waits longer than this from its first arrival (Doorway's six beats). */
export const MAX_WAVE_MS = 1200;
/** How long an ended session stays as a ghost on the entry. */
export const GHOST_MS = 6000;
/** A session that went live this recently sits first in the band; after that the entry steps back (priority low). */
export const FRESH_MS = 2 * 60_000;
/** The entry dims as out of date if Creative stops refreshing it for this long (it refreshes every REFRESH_MS). */
export const STALE_MS = 3 * 60_000;
export const REFRESH_MS = 60_000;

/** The contract's limits (CONTRACT § 3.11). */
const MAX = { title: 80, subtitle: 120, label: 24, rowLabel: 32, rowValue: 80, rows: 4, actions: 3, compact: 24 } as const;

export interface DoorRow { session: string; title: string; kind: Kind; starts?: number; ends?: number; by: Person }
export interface Ghost { session: string; title: string; until: number }

/** The sessions on now, in the list's order. */
export const liveRows = (list: SessionList): DoorRow[] => list.now.map(({ session, title, kind, starts, ends, by }: Listed) => ({ session, title, kind, by, ...(starts !== undefined && ends !== undefined ? { starts, ends } : {}) }));

/** `text` cut to `max` characters, the last one an ellipsis when it was longer. */
export function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length <= max ? t : `${t.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/** "12 min left", "1 h 5 min left", "Ending now". */
export function leftText(ends: number | undefined, now: number): string {
  if (ends === undefined) return "";
  const min = Math.ceil((ends - now) / 60_000);
  if (min <= 1) return "Ending now";
  if (min < 60) return `${min} min left`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} h ${m} min left` : `${h} h left`;
}

/** "Retro", "Retro and Design crit", "Retro, Design crit and 2 more". */
export function namesText(titles: readonly string[]): string {
  if (titles.length <= 1) return titles[0] ?? "";
  if (titles.length === 2) return `${titles[0]} and ${titles[1]}`;
  const rest = titles.length - 2;
  return `${titles[0]}, ${titles[1]} and ${rest} more`;
}

/**
 * The ghosts after a change from `before` to `rows`: a session that left the live rows because its time ran out stays a ghost
 * for GHOST_MS; one that comes back (it ran over) stops being a ghost; one that was removed early never becomes one.
 */
export function nextGhosts(before: readonly DoorRow[], rows: readonly DoorRow[], ghosts: readonly Ghost[], now: number): Ghost[] {
  const live = new Set(rows.map((r) => r.session));
  const kept = ghosts.filter((g) => g.until > now && !live.has(g.session));
  const had = new Set(kept.map((g) => g.session));
  for (const r of before) {
    if (live.has(r.session) || had.has(r.session)) continue;
    if (r.ends !== undefined && r.ends <= now) kept.push({ session: r.session, title: r.title, until: now + GHOST_MS });
  }
  return kept;
}

/** The sessions in `rows` that were not live in `before`: the arrivals a wave gathers. */
export const arrivals = (before: readonly DoorRow[], rows: readonly DoorRow[]): DoorRow[] => {
  const was = new Set(before.map((r) => r.session));
  return rows.filter((r) => !was.has(r.session));
};

/** The next time the set of sessions on now changes by the clock: the soonest start or end after `now`. */
export function nextBoundary(times: Iterable<{ starts?: number; ends?: number }>, now: number): number | undefined {
  let next: number | undefined;
  for (const { starts, ends } of times) {
    for (const t of [starts, ends]) if (t !== undefined && t > now && (next === undefined || t < next)) next = t;
  }
  return next;
}

export interface DoorAction { id: string; label: string; session: string }
/** What the entry should say now, in the contract's own fields. `actions` carry the session each one opens. */
export interface DoorView {
  title: string;
  subtitle?: string;
  endsAt?: number;
  priority: "low" | "normal";
  compact?: { text: string };
  expanded?: { rows: { label: string; value: string }[] };
  actions: DoorAction[];
}

const byText = (by: Person, me: string | undefined) => (me !== undefined && by.id === me ? "set up by you" : `set up by ${by.name}`);

/**
 * The entry for these live rows, or null when nothing is on. `inSession`: the session open in Creative right now, which the
 * person has stepped out of (Creative is out of sight). `fresh`: sessions that went live in the last FRESH_MS.
 */
export function doorView(rows: readonly DoorRow[], o: { now: number; inSession?: string | null; me?: string; ghosts?: readonly Ghost[]; fresh?: ReadonlySet<string> }): DoorView | null {
  const { now } = o;
  const ghosts = (o.ghosts ?? []).filter((g) => g.until > now);
  const [ghost] = ghosts;
  const ended = !ghost ? "" : ghosts.length === 1 ? `${clip(ghost.title, 60)} has ended` : `${ghosts.length} sessions have ended`;
  const priority = rows.some((r) => o.fresh?.has(r.session)) ? "normal" : "low";
  // The session you stepped out of comes first: it is the one door you were already through.
  const ordered = o.inSession ? [...rows.filter((r) => r.session === o.inSession), ...rows.filter((r) => r.session !== o.inSession)] : [...rows];
  const [first] = ordered;
  if (!first) return null;
  const mine = (r: DoorRow) => r.session === o.inSession;
  if (ordered.length === 1) {
    const title = mine(first) ? `Back to ${clip(first.title, MAX.title - 8)}` : `${clip(first.title, MAX.title - 11)} is live`;
    const said = ended || (mine(first) ? "You stepped out of this session" : `${KIND_LABEL[first.kind]} · ${byText(first.by, o.me)}`);
    return {
      title, subtitle: clip(said, MAX.subtitle), priority,
      ...(first.ends !== undefined ? { endsAt: first.ends } : {}),
      actions: [{ id: "join", label: mine(first) ? "Go back" : "Join", session: first.session }],
    };
  }
  const titles = ordered.map((r) => r.title);
  const said = ended || namesText(titles.map((t) => clip(t, 40)));
  return {
    title: `${ordered.length} sessions are live`,
    subtitle: clip(said, MAX.subtitle),
    priority,
    compact: { text: clip(`${ordered.length} live`, MAX.compact) },
    expanded: {
      rows: ordered.slice(0, MAX.rows).map((r) => ({
        label: clip(r.title, MAX.rowLabel),
        value: clip([mine(r) ? "You stepped out" : KIND_LABEL[r.kind], leftText(r.ends, now)].filter(Boolean).join(" · "), MAX.rowValue),
      })),
    },
    // Two doors at most, each named; the entry itself opens Creative for the rest.
    actions: ordered.slice(0, 2).map((r, i) => ({ id: `join.${i}`, label: clip(mine(r) ? `Back to ${r.title}` : `Join ${r.title}`, MAX.label), session: r.session })),
  };
}

/** The last words when the last session ends: the ghost the band keeps for GHOST_MS. */
export function endWords(ghosts: readonly Ghost[]): { title: string; compact: { text: string } } | null {
  const [ghost] = ghosts;
  if (!ghost) return null;
  const title = ghosts.length === 1 ? `${clip(ghost.title, MAX.title - 10)} has ended` : `${ghosts.length} sessions have ended`;
  return { title, compact: { text: "Ended" } };
}

/** The activity fields for a view (what `mini.activities.start` and `update` take), with the session ids left out. */
export function doorFields(v: DoorView, now: number) {
  return {
    title: v.title,
    subtitle: v.subtitle ?? null,
    endsAt: v.endsAt ?? null,
    staleAt: now + STALE_MS,
    priority: v.priority,
    icon: "users",
    tint: "accent" as const,
    compact: v.compact ?? null,
    expanded: v.expanded ?? null,
    actions: v.actions.map(({ id, label }) => ({ id, label })),
  };
}
