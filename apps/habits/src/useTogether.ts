// The habits of a team workspace or project that people keep together (together.ts), followed while Habits is open, and the person's
// own entries in it kept true to their habits. Everything follows events; nothing is asked for on a timer.
import type { CollabScope } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { HabitView } from "./core";
import { dateText, mondayOf, parseDate } from "./days";
import { type Change, changeOf, seenNext } from "./changed";
import { type Away, awayId, type Cheer, cheerId, cleanPerson, countFor, type End, endId, entryProblem, type Goal, goalId, type Group, groups, isAwayOn, linked, LINKS, type Link, type Links, type Member, type Op, type Person, newsOf, ROOM, type Row, sinceOf, type Start, type SharedHabit, type Sum, unlinked, wanted, type Words, wordsId } from "./together";
import { type In, inId, type Meet, meetId, type Suggested } from "./meet";
import { newTag, useKept, useTeam, useTeamRoom } from "./teamRoom";
import { mini } from "@mini/sdk";
import type { Lists } from "./useHabits";
import type { Actions } from "./worker";

const actions = mini.typed<Actions>();

type Value = SharedHabit | Member | Cheer | Goal | End | Words | Away | Suggested | In | Row | Start;
/** A write that was refused is tried again when the room is next live, or the page next shown; never in a circle. */
const nothing = "[]";

export interface Together {
  /** The people who can see and be seen: the project's or the workspace's name. */
  place: string;
  /** False for someone who may only look here. */
  mayKeep: boolean;
  /** False until the workspace has answered, or could not be reached. */
  ready: boolean;
  groups: Group[];
  /** What the person's own habit is kept together as, by the habit's id. */
  of: Map<string, { link: Link; group: Group | undefined; /** Who shared it does it another way now, and the person has not said what theirs should be. */ changed?: Change }>;
  /** The person knows the shared habit as `habit` now: nothing is said about it until it changes again. */
  saw: (link: Link, habit: SharedHabit | undefined) => Promise<void>;
  /** The habit of the person's own behind a shared one. */
  habitOf: (id: string) => string | undefined;
  /** The workspace cannot be reached, so what is shown, and what others see, may be behind. */
  behind: boolean;
  keep: (habit: HabitView, as?: string) => Promise<Link>;
  relink: (link: Link) => Promise<void>;
  leave: (link: Link) => Promise<void>;
  /** Cheers this person on for their newest day, or takes it back. */
  cheer: (group: Group, person: Person) => Promise<boolean>;
  /** The first day the person is back, while they are away from what they keep here. */
  away?: number;
  /** Says that they are away until that day, or with null that they are back. */
  setAway: (back: number | null) => Promise<boolean>;
  /** What the person says about the newest day they did it, or "" to take it back. */
  say: (group: Group, text: string) => Promise<boolean>;
  /** Suggests a time to do it together, in place of the one the person suggested before, or with null none. */
  meet: (group: Group, suggested: Suggested | null) => Promise<boolean>;
  /** Says that the person is in for that time, or is not any more. */
  join: (group: Group, meet: Meet, on: boolean) => Promise<boolean>;
  /** How often in a week they want to do it, everyone added up, or null for no goal. */
  setGoal: (group: Group, times: number | null) => Promise<boolean>;
  /** The last day they keep it together, or null for none. What was counted up to now goes on counting. */
  setEnd: (group: Group, end: { from: number; until: number } | null) => Promise<boolean>;
}

const placeName = (team: CollabScope) => cleanPerson(team.label.project ?? team.label.workspace);

/** What the person knows the shared habit as. */
const known = (l: Links, place: string, id: string, habit: SharedHabit | undefined): Links =>
  ({ ...l, list: l.list.map(({ seen, ...x }) => (x.place === place && x.id === id ? { ...x, ...(habit ? { seen: habit } : {}) } : { ...x, ...(seen ? { seen } : {}) })) });

/** Undefined in a personal workspace, for someone whose access was removed, and until what is kept here has been read. */
export function useTogether(lists: Lists | null): Together | undefined {
  const team = useTeam(), place = team?.key, me = team?.self?.id, name = team?.self?.name ?? "";
  const { room, rs, unopened } = useTeamRoom<Value>(ROOM, place, entryProblem);
  const kept = useKept(team?.workspaceId, LINKS), links = kept.value;
  const [unsent, setUnsent] = useState(false), [retry, setRetry] = useState(0);
  const refused = useRef(nothing), writing = useRef(false), [wrote, setWrote] = useState(0);
  const today = parseDate(lists?.date) ?? undefined;

  useEffect(() => {
    const again = () => { refused.current = nothing; setRetry((n) => n + 1); };
    const offs = [mini.on("hello", again), mini.on("visibility", (v: boolean) => { if (v) again(); })];
    return () => { for (const off of offs) off(); };
  }, []);
  const all = useMemo(() => groups(rs.entries, me), [rs.entries, me]);
  // What a last day adds up is read from the habit's own days, which go back further than what the lists hold.
  const [counts, setCounts] = useState<ReadonlyMap<string, Sum>>(new Map());
  const counted = JSON.stringify(all.flatMap((g) => { const l = g.end && links?.list.find((x) => x.place === place && x.id === g.id); return l && g.end ? [[l.habit, l.id, sinceOf(l, g.start === undefined ? undefined : dateText(g.start)), g.end.from, g.end.until] as const] : []; }));
  useEffect(() => {
    const ends = JSON.parse(counted) as [string, string, string, number, number][];
    if (!lists || today === undefined || !ends.length) return;
    let gone = false;
    void Promise.all(ends.map(async ([id, as, since, from, until]) => {
      const { days } = await actions.call("habits.history.v1", { id, weeks: Math.max(1, (mondayOf(today) - mondayOf(from)) / 7 + 2) });
      return [as, countFor({ from, until }, since, days)] as const;
    }).map((p) => p.catch(() => null))).then((all) => { if (!gone) setCounts(new Map(all.filter((x) => x !== null))); });
    return () => { gone = true; };
  }, [counted, lists]);
  // Worked out again from what is stored and what the room holds whenever either changes, so it does not matter which window,
  // the launcher or another computer changed them.
  useEffect(() => {
    if (!room || room.scope.key !== place || !me || !place || !links || !lists || today === undefined || rs.readOnly || rs.status !== "live" || writing.current) return;
    const ops: Op[] = wanted({ entries: room.entries(), me, name, place, links, habits: lists.habits, today, counts }), asked = JSON.stringify(ops);
    if (!ops.length) { setUnsent(false); return; }
    if (asked === refused.current) return;
    writing.current = true;
    room.batch(ops).then(() => setUnsent(false), () => { refused.current = asked; setUnsent(true); }).finally(() => { writing.current = false; setWrote((n) => n + 1); });
  }, [room, rs.entries, rs.status, rs.readOnly, links, lists, me, name, place, retry, wrote, counts]);

  // A habit joined just now, or changed here to what the others have, is known as it is.
  useEffect(() => {
    if (!links || !lists || !place || room?.scope.key !== place || rs.status !== "live") return;
    const next = links.list.flatMap((l) => { const g = l.place === place ? all.find((x) => x.id === l.id) : undefined, own = lists.habits.find((h) => h.id === l.habit); return g && own && seenNext(l, own, g.habit) ? [[l.id, g.habit] as const] : []; });
    if (next.length) void kept.change((l) => next.reduce((was, [id, habit]) => known(was, place, id, habit), l)).catch(() => { /* tried again with the next change */ });
  }, [all, links, lists, place, rs.status]);

  if (!team || !place || !links || rs.status === "access-removed") return undefined;
  const here = links.list.filter((l) => l.place === place);
  /** What two people set at the same moment does not pass for both: the entry has to be as it was read. */
  const asRead = (id: string): { ifSeq?: number } => { const e = room?.get(id); return e?.pending ? {} : { ifSeq: e?.seq ?? 0 }; };
  const self = all.flatMap((g) => g.people).find((p) => p.me), off = self && today !== undefined && isAwayOn(self, today) ? self.away : undefined;
  return {
    place: placeName(team),
    mayKeep: !!me && (room ? !rs.readOnly : team.capabilities.canWrite),
    ready: unopened || (!!room && rs.status !== "loading"),
    groups: all,
    of: new Map(here.map((link) => {
      const group = all.find((g) => g.id === link.id), own = lists?.habits.find((h) => h.id === link.habit);
      return [link.habit, { link, group, changed: group && own ? changeOf(link, own, group) : undefined }];
    })),
    saw: (link, habit) => kept.change((l) => known(l, link.place, link.id, habit)),
    habitOf: (id) => here.find((l) => l.id === id)?.habit,
    behind: (all.length > 0 || here.length > 0) && (unopened || unsent || rs.status === "offline"),
    keep: async (habit, as) => {
      const link: Link = { habit: habit.id, place, id: as ?? newTag(), since: lists?.date ?? dateText(today ?? 0), made: !as };
      await kept.change((l) => linked(l, link, newTag()));
      return link;
    },
    relink: (link) => kept.change((l) => linked(l, link, newTag())),
    leave: (link) => kept.change((l) => unlinked(l, link)),
    cheer: async (group, person) => {
      const news = today === undefined ? null : newsOf(person, today);
      if (!room || !me || !news) return false;
      const id = cheerId(group.id, person.id, me), on = group.cheers.some((c) => c.from === me && c.to === person.id && c.day === news.day);
      try { await room.batch([on ? { op: "del", id } : { op: "set", id, value: { name, day: news.day } }]); return true; } catch { return false; }
    },
    away: off?.back,
    setAway: async (back) => {
      if (!room || !me || today === undefined) return false;
      const id = awayId(me), from = off?.from ?? today, value = { name, from: dateText(from), back: dateText(back ?? today) };
      // Back on the day they left, they were not away.
      try { await room.batch([back === null && from >= today ? { op: "del", id } : { op: "set", id, value }]); return true; } catch { return false; }
    },
    say: async (group, text) => {
      const mine = group.people.find((p) => p.me), news = mine && today !== undefined ? newsOf(mine, today) : null;
      if (!room || !me || !news) return false;
      const id = wordsId(group.id, me);
      try { await room.batch([text ? { op: "set", id, value: { day: news.day, text } } : { op: "del", id }]); return true; } catch { return false; }
    },
    meet: async (group, suggested) => {
      if (!room || !me) return false;
      const id = meetId(group.id, me);
      try { await room.batch([suggested ? { op: "set", id, value: suggested } : { op: "del", id }]); return true; } catch { return false; }
    },
    join: async (group, { from, at }, on) => {
      if (!room || !me) return false;
      const id = inId(group.id, from, me);
      try { await room.batch([on ? { op: "set", id, value: { at } } : { op: "del", id }]); return true; } catch { return false; }
    },
    setGoal: async (group, times) => {
      if (!room || (times ?? undefined) === group.goal) return !!room;
      const id = goalId(group.id), at = asRead(id);
      try { await room.batch([times === null ? { op: "del", id, ...at } : { op: "set", id, value: { times }, ...at }]); return true; } catch { return false; }
    },
    setEnd: async (group, end) => {
      if (!room) return false;
      const id = endId(group.id), at = asRead(id);
      if (!room.get(id) !== !group.end) return false;
      try { await room.batch([end ? { op: "set", id, value: { from: dateText(end.from), until: dateText(end.until) }, ...at } : { op: "del", id, ...at }]); return true; } catch { return false; }
    },
  };
}
