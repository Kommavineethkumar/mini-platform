// The days a shared project checks in on, kept open while Check-ins shows it. See checkinDays.ts for the room, dayStatus.ts for
// who has checked in, and dayReminder.ts for the person's own reminder.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { useCollabRoom } from "@mini/kit";
import { meanwhile, todayHere, type DaysAway } from "./away";
import { awayId, dayNow, daysProblem, KEY, outdated, postedId, ROOM, samePlan, showsFrom, type CheckinDay, type DaysEntry, type DaysValue, type Plan, type PlanValue } from "./checkinDays";
import { explain, type Context, type Update } from "./core";
import { canRemind, dropReminder, isStale, readReminder, setReminder } from "./dayReminder";
import { dayStatus, type DayStatus } from "./dayStatus";
import { nameToKeep } from "./replies";
import { written } from "./round";
import type { Client } from "./service";
import { usePeople } from "./usePeople";
import { useNames, useRoom, whyNot, type Room, type RoomSpec } from "./useRoom";

const NONE: DaysEntry[] = [];
const DAYS: RoomSpec = { name: ROOM, validate: daysProblem, failed: "Check-in days could not be opened." };
const FULL = "This project cannot keep any more about its check-in days right now.";
const LOST = "What you said for this check-in day was not saved while you were offline.";
const HOUR = 3_600_000;
const codeOf = (e: unknown): string => String((e as { collabCode?: unknown } | null)?.collabCode ?? "");
const cap = (name: string, op: string, args: Record<string, unknown>) => mini.cap(name, op, args) as Promise<unknown>;
export const myZone = (): string => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; } };

/** Null once it is on its way, else why it is not. */
type Went = Promise<string | null>;
export interface CheckinDays {
  /** The room can be read, so it is known whether there are days. */
  ready: boolean; canWrite: boolean; offline: boolean;
  /** What everyone who sees it is in: "Launch", or "this project". */
  place: string;
  problem: string | null; retry(): void;
  /** What was agreed, by whom and when. `seq`: to change exactly this. */
  plan: (Plan & { by: string; mine: boolean; at: number; seq: number }) | null;
  /** The check-in day that is on, or the next one, and who has checked in once it shows as today's. */
  day: CheckinDay | null; status: DayStatus | null;
  me: string; zone: string; now: number;
  /** What the room holds, for the days before this one (calendar.ts). */
  entries: readonly DaysEntry[];
  /** `seq`: the agreement as it was when the person began to change it, 0 when there was none. */
  save(plan: Plan, seq: number): Went;
  stop(seq: number): Went;
  away(yes: boolean): Went;
  /** What happened while this person was away, when they have just come back and written nothing since. */
  meanwhile: string;
  /** What was said offline and then refused, once Mini was back online. */
  lost: string | null;
  /** The person's own reminder. Null while it is not known, or nothing here can show one. */
  reminder: boolean | null; remind(on: boolean): Went;
}

export function useCheckinDays({ on, ctx, client, feed, out, refresh }: { on: boolean; ctx: Context; client: Client; feed: Update[] | null; /** Who is away, by Schedule. */ out: DaysAway; refresh(): void }): CheckinDays {
  const { room, problem, retry } = useRoom<DaysValue>(on, ctx, DAYS);
  const state = useCollabRoom<DaysValue, never>(room);
  const same = !!room && state.room === room, entries = same ? state.entries as DaysEntry[] : NONE;
  const self = room?.scope.self, me = self?.id ?? "me", zone = myZone(), place = room?.scope.label.project || "this project";
  const ready = same && state.status !== "loading" && state.status !== "access-removed" && room.capabilities.canRead;
  const canWrite = !!room && !state.readOnly && state.status !== "access-removed" && state.status !== "closed";

  const found = entries.find((e): e is DaysEntry & { value: PlanValue } => e.id === KEY && e.value.kind === "days");
  const names = useNames(ctx, client, feed, found ? [found.by] : [], self);
  const seq = found?.seq, planKey = found ? JSON.stringify([found.value.days, found.value.time, found.value.zone]) : "";
  const agreed = useMemo<Plan | null>(() => { if (!planKey) return null; const [days, time, z] = JSON.parse(planKey) as [number[], string, string]; return { days, time, zone: z }; }, [planKey]);

  // The words change by themselves when the day begins, when its time comes and when it is over.
  const [, tick] = useState(0), now = Date.now(), minute = Math.floor(now / 60_000);
  const day = useMemo(() => agreed && dayNow(agreed, now), [agreed, minute]);
  const shows = !!day && now >= showsFrom(day, zone);
  const next = day ? Math.min(...[showsFrom(day, zone), day.by, day.to].filter(t => t > now)) : Infinity;
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    // Never longer than an hour at once: a computer that slept, or a clock that was put right, is looked at again.
    const timer = setTimeout(() => tick(n => n + 1), Math.min(Math.max(next - Date.now(), 0), HOUR) + 250);
    return () => clearTimeout(timer);
  });

  const people = usePeople(ctx, client, feed, shows);
  const status = useMemo(() => shows && day && feed ? dayStatus({ day, feed, entries, people, me, canWrite, nameOf: id => names.get(id), now, offOn: out.on }) : null, [shows, day, feed, entries, people, me, canWrite, names, minute, out]);

  // This app is not told when a teammate posts. So a page says which check-in is its own person's newest, and a page that does
  // not know that one reads the list again, once.
  const again = useRef(refresh), asked = useRef(new Set<string>());
  again.current = refresh;
  const live = ready && state.status === "live", opens = day?.opens ?? 0;
  useEffect(() => {
    if (!shows || !feed) return;
    const unknown = entries.flatMap(e => e.value.kind === "posted" && e.id === postedId(e.by) && e.value.at >= opens && !asked.current.has(e.value.id) && !feed.some(u => u.id === (e.value as { id: string }).id) ? [e.value.id] : []);
    if (!unknown.length) return;
    for (const id of unknown) asked.current.add(id);
    again.current();
  }, [shows, feed, entries, opens]);
  const told = useRef("");
  useEffect(() => {
    if (!shows || !live || !canWrite || !feed || !room) return;
    const mine = written(feed, opens).filter(u => u.who === me).at(-1), said = room.get(postedId(me))?.value;
    if (!mine || told.current === mine.id || (said?.kind === "posted" && said.at >= mine.createdAt)) return;
    told.current = mine.id;
    void room.update(postedId(me), { kind: "posted", id: mine.id, at: mine.createdAt }).catch(() => { /* the others read it with their next look */ });
  }, [shows, live, canWrite, feed, room, me, opens]);

  const awaited = useRef(0), [lost, setLost] = useState<{ room: Room<DaysValue>; day: string } | null>(null);
  useEffect(() => {
    if (!room) return;
    /** Another window of this person's may have said the same in the meantime. Then nothing is lost. */
    const gone = (id: string, wanted: boolean) => { if (id.startsWith("a:") && !awaited.current && !!room.get(id) !== wanted) setLost({ room, day: id.slice(2, 12) }); };
    const offs = [
      room.subscribe("conflict", e => gone(e.id, e.mine !== undefined)),
      room.subscribe("unsent", e => {
        for (const w of e.writes) if (w.op !== "arr") gone(w.id, w.op === "set");
        if (e.writes.length) void room.discardUnsent(e.writes).catch(() => {});
      }),
    ];
    return () => { for (const off of offs) off(); };
  }, [room]);
  const tidied = useRef<Room<DaysValue> | null>(null);
  useEffect(() => {
    if (!room || !live || !canWrite || tidied.current === room) return;
    tidied.current = room;
    const old = outdated(entries, me, Date.now());
    if (old.length) void room.batch(old.map(o => ({ op: "del" as const, id: o.id, ifSeq: o.seq }))).catch(() => { /* tried again the next time it is opened */ });
  }, [room, live, canWrite, entries, me]);

  /** One change of the agreement, only over the one the person saw. */
  const agree = async (what: string, go: (r: Room<DaysValue>) => Promise<unknown>, wanted: () => boolean): Went => {
    if (!room) return `${what} Check-in days are not open.`;
    if (room.status !== "live") return `${what} You are offline. Try again when you are back online.`;
    try { await go(room); return null; }
    catch (e) { return codeOf(e) === "collab_conflict" && wanted() ? null : whyNot(e, what, FULL, "Someone changed them first. Look at them once more, then try again."); }
  };
  const put = async (value: DaysValue & { kind: "days" }, r: Room<DaysValue>, over: number) => {
    try { await r.update(KEY, value, { ifSeq: over }); }
    catch (e) {
      // What is there cannot be read here (another version of this app wrote it): it is written over.
      const there = (e as { current?: { seq?: unknown; value?: unknown } }).current;
      if (codeOf(e) !== "collab_conflict" || over || r.get(KEY) || typeof there?.seq !== "number" || there.value === undefined || !daysProblem(KEY, there.value)) throw e;
      await r.update(KEY, value, { ifSeq: there.seq });
    }
  };

  // The reminder is a timer of this computer's. It follows the agreement whenever the page is open.
  const [reminder, setReminded] = useState<{ ctx: Context; me: string; on: boolean } | null>(null);
  const here = useRef({ ctx, me });
  here.current = { ctx, me };
  const known = live && !!self;
  const input = { who: me, zone, place };
  useEffect(() => {
    if (!known) return;
    let current = true;
    void (async () => {
      const timer = await readReminder(cap, ctx, me);
      if (!current) return;
      if (timer && (!agreed || !canWrite)) await dropReminder(cap, ctx, me);
      else if (timer && agreed && isStale(timer, agreed, input, Date.now())) await setReminder(cap, ctx, agreed, input, Date.now());
      const offered = !!agreed && canWrite && await canRemind(cap);
      if (current) setReminded(offered ? { ctx, me, on: !!timer } : null);
    })().catch(() => { if (current) setReminded(null); });
    return () => { current = false; };
  }, [known, ctx, me, agreed, canWrite, zone, place]);

  /** Writes of my own word whose answer is still awaited say themselves what went wrong. */
  const awayNow = useCallback(async (yes: boolean): Went => {
    const what = yes ? "Your “Not today” was not saved." : "You are still down as not today.";
    if (!room || !day) return `${what} Check-in days are not open.`;
    const id = awayId(day.day, me);
    setLost(null);
    awaited.current++;
    try {
      if (yes) await room.update(id, { kind: "away", day: day.day, name: nameToKeep(self?.name) });
      else if (room.get(id)) await room.remove(id);
      return null;
    } catch (e) {
      return codeOf(e) === "collab_conflict" && !!room.get(id) === yes ? null : whyNot(e, what, FULL, "It changed in the same moment. Try again.");
    } finally { awaited.current--; }
  }, [room, day, me, self?.name]);

  return {
    ready, canWrite, offline: state.status === "offline", place, problem, retry,
    plan: agreed && found && seq !== undefined ? { ...agreed, by: found.by === me ? "You" : names.get(found.by) || found.value.name || "Someone", mine: found.by === me, at: found.at, seq } : null,
    day, status, me, zone, now, entries,
    save: (plan, over) => {
      const there = () => { const v = room?.get(KEY)?.value; return v?.kind === "days" && samePlan(v, plan); };
      return agree("The check-in days were not saved.", r => put({ kind: "days", days: plan.days, time: plan.time, zone: plan.zone, name: nameToKeep(self?.name) }, r, over), there);
    },
    stop: over => agree("The check-in days were not taken away.", r => r.get(KEY) ? r.remove(KEY, { ifSeq: over }) : Promise.resolve(), () => !room?.get(KEY)),
    away: awayNow,
    meanwhile: agreed && canWrite && feed ? meanwhile(out.before(me, todayHere()), feed, me, id => names.get(id)) : "",
    lost: lost && lost.room === room && lost.day === day?.day ? LOST : null,
    reminder: reminder?.ctx === ctx && reminder.me === me ? reminder.on : null,
    remind: async yes => {
      if (!agreed) return null;
      setReminded({ ctx, me, on: yes });
      try { await (yes ? setReminder(cap, ctx, agreed, input, Date.now()) : dropReminder(cap, ctx, me)); return null; }
      catch (e) {
        if (here.current.ctx === ctx && here.current.me === me) setReminded({ ctx, me, on: !yes });
        return `Your reminder was not turned ${yes ? "on" : "off"}. ${explain(e)}`;
      }
    },
  };
}
