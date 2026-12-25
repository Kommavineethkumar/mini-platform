// Open hours: the room they live in, the dialog where a person offers their own times, and the one where the others take one
// (openHours.ts has the rules). The room is opened beside the shared schedule and only there: a personal workspace has none of this.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CollabConflictError, isCollabPermissionError, mini, type CollabRoom, type MiniCollab } from "@mini/sdk";
import { Button, Checkbox, Dialog, ErrorNote, Field, Icon, IconButton, MenuItem, Select, Spinner, useCollabRoom } from "@mini/kit";
import type { Away } from "./away";
import { hitSaid, keptSpans, type KeptTime } from "./kept";
import { readDevice, type SharedBusy } from "./busy";
import { dayLabel } from "./freeTime";
import { MINUTE, addDays, clock, dayFromKey, dayKey, eventProblem, rangeLabel, type Occurrence, type Person, type ScheduleEvent, type Span, type Stored } from "./model";
import {
  AHEAD_DAYS, ASK_MAX, EACH, MINE_MAX, OPEN_DEVICE_KEY, OPEN_ROOM, blankDraft, byDay, claimId, daySaid, draftProblems, carryOut, draftOf, eventFor, eventsAround, leftOutside, outsideSaid, sameOffer, stretches, newKey, offerId, openTimes, openValue, readOffers, staleOffers, takenOf, timesOut, timesWord, validOpen, whenSaid, withOut,
  type Around, type Offer, type Open, type OpenDraft, type OpenField, type OpenValue,
} from "./openHours";
import { ownZone, zoneOf } from "./secondClock";
import type { Team } from "./useTurns";
import type { WorkHours } from "./workHours";
import { useChanged } from "./useChanged";

type OpenRoom = CollabRoom<OpenValue, never>;
type EventRoom = CollabRoom<ScheduleEvent, never>;
const MOVED = "This schedule changed. Try again.";
const explain = (e: unknown): string => (isCollabPermissionError(e) ? "Your role can no longer change what is shared here." : e instanceof Error ? e.message : String(e));

/** The hours were changed or stopped elsewhere since the form was opened. `now`: what they are, null when they were stopped. */
class HoursChanged extends Error {
  constructor(readonly now: OpenValue | null) { super(now ? "You changed these hours somewhere else a moment ago. What you typed is still here: press again to use it instead." : "You stopped these hours somewhere else a moment ago. What you typed is still here: press again to offer it."); }
}

/** What Mini names the open offer by, for the team's shared items. */
const ITEM = "open-hours:";
/** A dialog of this is open: the person's own offers, or what the others offer, from one day on or one offer of it. */
export type HoursAt = { mine: true } | { mine?: false; day?: string; offer?: string };
/** Whether a teammate's key is about an offer, and where it opens. */
export const hoursKey = (key: string): HoursAt | null => (key.startsWith(ITEM) ? { offer: key.slice(ITEM.length) } : null);

export interface TakenTime { id: string; seq: number; value: ScheduleEvent; person: Person }
export interface OpenHours {
  /** "off": nothing of this shows here. */
  state: "off" | "opening" | "failed" | "ready";
  /** This person cannot offer times, or cannot put an event on the schedule. */
  readOnly: boolean;
  offline: boolean;
  /** This person's own offers, with what is still open of each and the events that were made from it. */
  mine: (Open & { taken: Occurrence[] })[];
  me: Person;
  /** What the others offer, only those that have a time to take. */
  open: Open[];
  /** Whether their Only me events can be read here, so that times they cover are left out. */
  countsOnlyMe: boolean;
  zone: string;
  /** Answers whether it still waits to be sent. */
  offer: (d: OpenDraft) => Promise<boolean>;
  /** Puts these hours in place of the ones the form was opened on (`was`, null once it was told that they are gone). */
  change: (o: { id: string; zone: string; was: OpenValue | null }, d: OpenDraft) => Promise<boolean>;
  /** Answers what brings it back. */
  stop: (o: Offer) => Promise<() => Promise<void>>;
  /** Makes the event, or says in plain words why there is none. */
  take: (offer: string, s: Span, asks: string, hour12: boolean) => Promise<TakenTime>;
  /** The open offer as one of the team's shared items. */
  /** What the team keeps free of meetings: no times are offered then. */
  kept: readonly KeptTime[];
  item: (at: HoursAt | null) => { key: string; title: string } | null;
  retry: () => void;
}

const readOwn = async () => readDevice((await mini.cap<{ value?: unknown }>("storage.kv", "get", { key: OPEN_DEVICE_KEY }))?.value);
async function ownDevice(): Promise<string> {
  const had = await readOwn();
  if (had) return had;
  const made = crypto.randomUUID();
  await mini.cap("storage.kv", "set", { key: OPEN_DEVICE_KEY, value: made });
  // Two windows can make one at the same time: the one that was kept is the one both use.
  return await readOwn() ?? made;
}

/** `room`: the shared schedule. `onlyMe`: this person's Only me events, `changed` a new value whenever something in them does. */
export function useOpenHours({ room, readOnly, onlyMe, changed, stored, shared, away, kept, known, team, now, owns, onLost }: {
  room: EventRoom | null; readOnly: boolean; onlyMe: EventRoom | null; changed: unknown; stored: readonly Stored[]; shared: readonly SharedBusy[]; away: readonly Away[]; kept: readonly KeptTime[];
  known: Person[]; team: Team; now: number; owns: () => boolean; /** A time taken while going offline was somebody else's after all. */ onLost: (said: string) => void;
}): OpenHours {
  const [opened, setOpened] = useState<{ of: EventRoom; room: OpenRoom } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const self = room && room.scope.kind !== "personal" ? room.scope.self : undefined;
  const live = useRef<OpenRoom | null>(null);
  useEffect(() => {
    if (!room || !self?.id) return;
    let alive = true;
    let mine: OpenRoom | null = null;
    setFailed(false);
    (mini as { collab: MiniCollab }).collab.room<OpenValue, never>(OPEN_ROOM, { validate: validOpen, presenceMs: 0 }).then((r) => {
      // The workspace can change while a room opens: the hours stay with the schedule they were shared beside.
      if (!alive || r.scope.key !== room.scope.key) { r.close(); return; }
      mine = r;
      live.current = r;
      setOpened({ of: room, room: r });
    }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; live.current = null; mine?.close(); setOpened(null); };
  }, [room, self?.id, attempt]);

  const mine = opened?.of === room ? opened.room : null;
  const rs = useCollabRoom<OpenValue, never>(mine);
  const ready = mine !== null && rs.status !== "loading" && rs.status !== "closed" && rs.status !== "access-removed";

  const pruned = useRef(new WeakSet<OpenRoom>());
  useEffect(() => {
    if (!mine || !self?.id || rs.status !== "live" || rs.readOnly || pruned.current.has(mine)) return;
    pruned.current.add(mine);
    const ids = staleOffers(mine.entries(), self.id, Date.now());
    if (ids.length > 0) mine.batch(ids.map((id) => ({ op: "del" as const, id }))).catch(() => { /* they go another time */ });
  }, [mine, self?.id, rs.status, rs.readOnly]);

  // Whether somebody has left is asked only where that would change what is shown.
  const named = ready && rs.entries.some((e) => e.by !== self?.id && validOpen(e.id, e.value) === null && e.value.team);
  const hour = Math.floor(now / 3_600_000), minute = Math.floor(now / MINUTE);
  useEffect(() => { if (named) void team.ask(); }, [named, mine, hour]);

  const { ids } = team;
  const read = (entries: Parameters<typeof readOffers>[0], me: Person): Offer[] => readOffers(entries, {
    me, names: new Map(known.filter((p) => !p.id.startsWith("name:")).map((p) => [p.id, p.name])), ...(ids ? { left: (id: string) => !ids.has(id) } : {}),
  });
  const offers = useMemo(() => (ready && self ? read(rs.entries, { id: self.id, name: self.name }) : []), [ready, rs.entries, known, self?.id, self?.name, ids]);
  const any = offers.length > 0;
  const around = useMemo<Around>(() => ({ events: any ? eventsAround(stored, now) : [], shared, away, kept: any ? keptSpans(kept, { start: now, end: addDays(now, AHEAD_DAYS + 2) }) : [] }), [any, stored, shared, away, kept, hour]);
  const all = useMemo(() => offers.map((offer) => ({ offer, times: openTimes(offer, around, now), taken: takenOf(offer, around.events, now) })), [offers, around, minute]);

  /** This person's Only me events as they are now; null while they cannot be told. */
  const own = (): Stored[] | null => (!room || !owns() || onlyMe?.status !== "live" || onlyMe.scope.workspaceId !== room.scope.workspaceId ? null
    : onlyMe.entries().filter((e) => eventProblem(e.value) === null).map((e) => ({ id: e.id, value: e.value, private: true, readOnly: true })));

  // Keeps the times left out up to date: when an Only me event changes, when an offer is made, and with the clock. It only ever
  // replaces the version it saw, so an offer that was stopped in another window stays stopped.
  const yours = offers.filter((o) => o.mine && !o.pending).map((o) => o.id).join();
  const writing = useRef(false), missed = useRef(false);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!mine || !yours || rs.status !== "live" || rs.readOnly) return;
    // What changes during a write is written after it.
    if (writing.current) { missed.current = true; return; }
    const events = own();
    if (!events) return;
    writing.current = true;
    void (async () => {
      const device = await ownDevice();
      for (const id of yours.split(",")) {
        const e = mine.get(id), t = Date.now(), next = e && !e.pending ? withOut(e.value, device, timesOut(e.value, events, t), t) : null;
        if (e && next && live.current === mine && owns()) await mine.update(id, next, { ifSeq: e.seq });
      }
    })().catch(() => { /* the clock tries again */ }).finally(() => {
      writing.current = false;
      if (missed.current) { missed.current = false; setTurn((n) => n + 1); }
    });
  }, [mine, yours, rs.status, rs.readOnly, onlyMe, onlyMe?.status, changed, minute, turn]);

  const lost = useRef<((of: EventRoom, said: string) => void) | null>(null);
  lost.current = (of, said) => { if (of === room && owns()) onLost(said); };

  const here = () => {
    if (!mine || !self || !room || live.current !== mine || !owns()) throw new Error(MOVED);
    return { mine, room, me: { id: self.id, name: self.name } as Person };
  };
  const zone = ownZone() || "UTC";
  const told = async <T,>(work: () => Promise<T>): Promise<T> => { try { return await work(); } catch (e) { throw e instanceof HoursChanged ? e : new Error(explain(e)); } };
  return {
    state: !room || !self?.id ? "off" : failed ? "failed" : ready ? "ready" : "opening",
    readOnly: rs.readOnly || readOnly, offline: rs.status === "offline" || room?.status === "offline",
    mine: all.filter((o) => o.offer.mine), open: all.filter((o) => !o.offer.mine && o.times.length > 0),
    me: { id: self?.id ?? "", name: self?.name ?? "" }, countsOnlyMe: onlyMe?.status === "live", zone, kept,
    offer: (d) => told(async () => {
      const here_ = here(), t = Date.now();
      const value = openValue(d, { zone, name: here_.me.name, team: !!(await team.ask())?.has(here_.me.id) });
      // Left out from the first moment, not only once the times were seen by others.
      const events = own(), out = events ? timesOut(value, events, t) : [];
      const at = out.length > 0 ? { device: await ownDevice() } : null;
      const now_ = here();
      if (now_.mine !== here_.mine) throw new Error(MOVED);
      return !!(await now_.mine.update(offerId(newKey(), now_.me.id), (at && withOut(value, at.device, out, t)) || value, { ifSeq: 0 }))?.pending;
    }),
    change: ({ id, zone: on, was }, d) => told(async () => {
      const first = here(), t = Date.now();
      const next = openValue(d, { zone: on, name: first.me.name, team: !!(await team.ask())?.has(first.me.id) });
      const events = own(), out = events ? timesOut(next, events, t) : null;
      const device = out && (out.length > 0 || was?.out) ? await ownDevice() : null;
      // This computer keeps writing what is left out by itself: that makes another version, and is no change to what is offered.
      for (let tries = 0; ; tries++) {
        const at = here(), is = at.mine.get(id), had = is && validOpen(id, is.value) === null ? is.value : null;
        if (at.mine !== first.mine) throw new Error(MOVED);
        if (!sameOffer(had, was)) throw new HoursChanged(had);
        const kept = had ? carryOut(had, next, t) : next;
        try { return !!(await at.mine.update(id, (device && out && withOut(kept, device, out, t)) || kept, is?.pending ? {} : { ifSeq: is?.seq ?? 0 }))?.pending; }
        catch (e) { if (!(e instanceof CollabConflictError) || tries >= 2) throw e; }
      }
    }),
    stop: (o) => told(async () => {
      const at = here(), value = at.mine.get(o.id)?.value ?? o.value;
      await at.mine.batch([{ op: "del", id: o.id }]);
      return () => told(async () => {
        const back = here();
        if (back.mine !== at.mine) throw new Error(MOVED);
        await back.mine.update(o.id, value);
      });
    }),
    take: async (id, s, asks, hour12) => {
      const at = here(), said = clock(s.start, hour12), t = Date.now();
      if (at.room.status === "offline") throw new Error("You are offline. You can take a time when you are back online.");
      if (at.room.readOnly) throw new Error("Your role can see these times, but not take one.");
      // Read again from the rooms: what is drawn can be a moment old.
      const offer = read(at.mine.entries(), at.me).find((o) => o.id === id);
      if (!offer) throw new Error("These times are no longer offered.");
      const events = at.room.entries().filter((e) => eventProblem(e.value) === null).map((e) => ({ id: e.id, value: e.value, private: false, readOnly: true }));
      const event = claimId(offer, s.start, (x) => at.room.get(x) !== undefined);
      if (event === null || !openTimes(offer, { ...around, events: eventsAround(events, t) }, t).some((x) => x.start === s.start && x.end === s.end)) throw new Error(`${said} is no longer open. Choose another time.`);
      const value = eventFor(offer, s, at.me, asks);
      const first = `Someone else took ${said} a moment before you.`;
      try {
        // Create only: of two people who press this at once, the Portal lets one in.
        const made = await at.room.update(event, value, { ifSeq: 0 });
        if (made.pending) {
          // It is sent later, and can turn out to be somebody else's by then.
          const off = at.room.subscribe("conflict", (c) => {
            if (c.id !== event) return;
            off();
            lost.current?.(at.room, `Someone else took ${dayLabel(s.start)}, ${said}, before you were back online, so it is not yours.`);
          });
          throw new Error(`You went offline before this was confirmed. ${said} is yours only if nobody else takes it before you are back online.`);
        }
        return { id: event, seq: made.seq, value, person: offer.person };
      } catch (e) {
        const there = at.room.get(event);
        if (e instanceof CollabConflictError || (there && !there.pending)) throw new Error(there?.by === at.me.id ? `You already took ${said} in another window.` : `${first} Choose another time.`);
        throw isCollabPermissionError(e) ? new Error("Your role can see these times, but not take one.") : e;
      }
    },
    item: (at) => {
      const on = at && !at.mine && at.offer ? offers.find((o) => o.id === at.offer) : undefined;
      return on ? { key: `${ITEM}${on.id}`, title: `Open times with ${on.person.name}` } : null;
    },
    retry: () => setAttempt((n) => n + 1),
  };
}

// ------------------------------------------------------------------ where it is found

/** The rows in More: what the others offer, when there is any, and this person's own. */
export function OpenHoursRows({ hours, onOpen, onRetry }: { hours: OpenHours; onOpen: (at: HoursAt) => void; onRetry: () => void }) {
  const names = [...new Set(hours.open.map((o) => o.offer.person.name))], mine = hours.mine.length;
  return <>
    {hours.open.length > 0 && <MenuItem icon="users" sub={names.length > 2 ? `${names.length} people offer some` : `From ${names.join(" and ")}`} onClick={() => onOpen({})}>{hours.readOnly ? "See open times…" : "Take an open time…"}</MenuItem>}
    {hours.state === "ready" && !hours.readOnly && <MenuItem icon="cal" sub={mine > 0 ? `${mine} shared here` : "Teammates take one with a press"} onClick={() => onOpen({ mine: true })}>{mine > 0 ? "Your open hours…" : "Offer times to meet…"}</MenuItem>}
    {hours.state === "failed" && <MenuItem icon="refresh" sub="They could not be loaded" onClick={onRetry}>Retry open hours</MenuItem>}
  </>;
}

/** One line over the days: how many times the others offer on each. No times in these days, it is not there. */
export function OpenHoursLine({ open, days, onOpen }: { open: readonly Open[]; days: readonly number[]; onOpen: (at: HoursAt) => void }) {
  const said = days.map((day) => daySaid(open, day));
  if (said.every((s) => s === null)) return null;
  return (
    <section class="grid-away grid-open" aria-label="Open times">
      <div class="gutter"><span class="allday-label" aria-hidden="true">Open</span></div>
      <div class="away-days" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
        {said.map((s, i) => {
          const day = days[i];
          if (!s || day === undefined) return null;
          return (
            <button key={day} type="button" class={`away-run open-run${days.length > 1 ? " short" : ""}`} style={{ gridColumn: `${i + 1}` }} aria-haspopup="dialog"
              aria-label={`${s.text}, ${dayLabel(day)}`} title={s.text} onClick={() => onOpen({ day: dayKey(day) })}>
              <span class="away-few" aria-hidden="true"><Icon name="users" size={11} />{s.count}</span>
              <span class="t"><bdi>{s.text}</bdi></span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** The open times of one day, as a mark in the Month or, with `words`, a line in the Agenda. */
export function OpenHoursDay({ open, day, onOpen, words, tabIndex }: { open: readonly Open[]; day: number; onOpen: (at: HoursAt) => void; words?: boolean; tabIndex?: number }) {
  const said = daySaid(open, day);
  return said && (
    <button type="button" class={words ? "day-says" : "month-mark"} tabIndex={tabIndex} aria-haspopup="dialog" aria-label={`${said.text}, ${dayLabel(day)}`} title={said.text} onClick={() => onOpen({ day: dayKey(day) })}>
      <Icon name="clock" size={12} />{words && <span class="t"><bdi>{said.text}</bdi></span>}
    </button>
  );
}

export interface OpenHoursDialogProps {
  hours: OpenHours; at: HoursAt; onAt: (at: HoursAt) => void;
  /** The person's own working hours (workHours.ts), when they set them: a new offer starts from those. */
  work?: WorkHours | null;
  /** The place it is shared with, by name. */
  place: string; now: number; hour12: boolean;
  /** Said in the page once the dialog is closed. */
  onShared: (said: string) => void;
  onTaken: (t: TakenTime) => void;
  onClose: () => void;
}
export function OpenHoursDialog(p: OpenHoursDialogProps) {
  // A key a teammate sent can be this person's own offer.
  const own = p.at.mine || (p.at.offer && p.hours.mine.some((o) => o.offer.id === (p.at as { offer?: string }).offer));
  return own ? <Mine {...p} /> : <Take {...p} at={p.at as Exclude<HoursAt, { mine: true }>} />;
}

/** Focus after what was pressed is gone, and a guard for answers that come once the dialog is closed. */
function useDialogWork() {
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const alive = useRef(true), box = useRef<HTMLDivElement>(null), wanted = useRef<string | null>(null);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useLayoutEffect(() => {
    if (!wanted.current || working) return;
    const to = box.current?.closest('[role="dialog"]')?.querySelector<HTMLElement>(wanted.current);
    wanted.current = null;
    to?.focus();
  });
  const run = async (work: () => Promise<void>, failed: string, onFail?: (e: unknown) => void) => {
    if (working) return;
    setWorking(true); setProblem(null);
    try { await work(); } catch (e) { if (alive.current) { setProblem(`${failed}${failed ? " " : ""}${explain(e)}`); onFail?.(e); } }
    if (alive.current) setWorking(false);
  };
  return { working, problem, setProblem, alive, box, wanted, run };
}

// ------------------------------------------------------------------ this person's own

const EACH_OPTIONS = EACH.map((n) => ({ value: String(n), label: n === 60 ? "1 hour" : `${n} min` }));
const lengthSaid = (each: number): string => (each === 60 ? "1 hour each" : `${each} min each`);

function Mine({ hours, work, place, now, hour12, onShared, onClose }: OpenHoursDialogProps) {
  const [draft, setDraft] = useState<OpenDraft | null>(() => (hours.mine.length > 0 ? null : blankDraft(now, work)));
  /** The offer the form changes; without it, the form is for a new one. */
  const [of, setOf] = useState<{ offer: Offer; was: OpenValue | null } | null>(null);
  const [tried, setTried] = useState(false);
  const [said, setSaid] = useState<{ text: string; undo?: () => Promise<void> } | null>(null);
  const { working, problem, setProblem, alive, box, wanted, run } = useDialogWork();
  // The hours stay on the clock they were made on: changed from another time zone, "2 PM" is still 2 PM there.
  const zone = of?.offer.value.zone ?? hours.zone;
  const patch = (p: Partial<OpenDraft>) => { setProblem(null); setDraft((d) => d && { ...d, ...p }); };
  const problems = draft ? draftProblems(draft, { now, zone, mine: hours.mine.map((o) => o.offer).filter((o) => o.id !== of?.offer.id), hour12 }) : {};
  // What is wrong is said once the button was pressed; before that a half-filled form is no mistake.
  const wrong = (f: OpenField) => (tried ? problems[f] : undefined);
  const value = draft && !problems.day && !problems.from && !problems.to ? openValue(draft, { zone, name: "", team: false }) : null;
  const count = value ? Math.floor((value.to - value.from) / value.each) : 0;

  const outside = of?.was && value ? leftOutside(of.was, value, hours.mine.find((o) => o.offer.id === of.offer.id)?.taken ?? [], now) : [];

  /** The first time these hours meet one that is kept free of meetings. */
  const free = value && stretches(value, now).flatMap((s) => keptSpans(hours.kept, s))[0];
  const share = () => void run(async () => {
    setTried(true);
    if (!draft || !value || Object.keys(problems).length > 0 || hours.offline || hours.readOnly) { wanted.current = '.open-form [aria-invalid="true"]'; return; }
    const waits = of ? await hours.change({ id: of.offer.id, zone, was: of.was }, draft) : await hours.offer(draft);
    onShared(`${of ? "Saved. " : ""}${waits ? "Once you are back online, everyone" : "Everyone"} in ${place} can take a time with you: ${whenSaid(value, now, hour12)}.`);
  }, of ? "Your change was not saved." : "This was not shared.", (e) => { if (e instanceof HoursChanged) setOf((o) => o && { ...o, was: e.now }); });
  const stop = (o: Offer, i: number) => void run(async () => {
    const back = await hours.stop(o);
    if (!alive.current) return;
    wanted.current = `.away-own li:nth-child(${Math.min(i + 1, hours.mine.length - 1)}) .btn, .open-add`;
    setSaid({ text: `${hours.offline ? "Stopped here. The others stop seeing it once you are back online." : "Stopped. Nobody can take these times any more."} Times that were taken stay on the schedule.`, undo: back });
  }, "This was not stopped.");
  const undo = (back: () => Promise<void>) => void run(async () => { await back(); wanted.current = ".open-add"; if (alive.current) setSaid({ text: "It is offered again." }); }, "This could not be brought back.");
  const changed = useChanged(draft) && !working;
  const close = () => { if (!working) onClose(); };
  const form = (d: OpenDraft | null, change?: Offer) => { setDraft(d); setOf(change ? { offer: change, was: change.value } : null); setTried(false); setProblem(null); setSaid(null); wanted.current = d ? ".open-form input" : ".open-add"; };

  return (
    <Dialog title={draft ? (of ? "Change your open hours" : "Offer times to meet") : "Your open hours"} width={460} typed={changed} onClose={close}
      footer={draft ? <>
        {hours.mine.length > 0 ? <><Button kind="ghost" icon="left" disabled={working} onClick={() => form(null)}>Your open hours</Button><span class="grow" /></> : <><span class="grow" /><Button disabled={working} onClick={close}>Cancel</Button></>}
        <Button kind="primary" class="away-share" disabled={working || hours.offline || hours.readOnly} onClick={share}>{of ? "Save for" : "Share with"} everyone in {place}</Button>
      </> : <>
        <Button kind="ghost" icon="plus" class="open-add" disabled={working || hours.readOnly || hours.mine.length >= MINE_MAX} onClick={() => form(blankDraft(now, work))}>Offer more times</Button>
        <span class="grow" />
        <Button disabled={working} onClick={close}>Done</Button>
      </>}>
      <div ref={box} class="away-own-days">
        {draft ? (
          <form class="event-form open-form" onSubmit={(e) => { e.preventDefault(); share(); }}>
            <Field label="What it is for (optional)" value={draft.words} disabled={working} placeholder="Design questions" error={wrong("words")} onInput={(words) => patch({ words })} />
            <div class="when-row">
              <Field label="Day" type="date" value={draft.day} disabled={working} error={wrong("day")} onInput={(day) => patch({ day })} />
              <Field label="From" type="time" value={draft.from} disabled={working} error={wrong("from")} onInput={(from) => patch({ from })} />
              <Field label="To" type="time" value={draft.to} disabled={working} error={wrong("to")} onInput={(to) => patch({ to })} />
            </div>
            <Select label="Each time is" value={draft.each} options={EACH_OPTIONS} disabled={working} onChange={(each) => patch({ each })} />
            <Checkbox checked={draft.weekly} disabled={working} onChange={(weekly) => patch({ weekly })} label="Every week, until you stop it" />
            <p class="which-say" role="status">{value ? `${count} ${count === 1 ? "time" : "times"}: ${whenSaid(value, now, hour12)}.` : ""}{outside.length > 0 && <> <bdi>{outsideSaid(outside, hours.me, hour12)}</bdi></>}</p>
            {free && <p class="which-clash" role="status"><Icon name="info" size={12} /><span><bdi>{hitSaid(free, hour12)}</bdi> Times then are not offered.</span></p>}
            <p class="which-say">{hours.readOnly ? "Your role can no longer share anything here." : hours.offline ? "You are offline. You can share this when you are back online."
              : <>Everyone in {place} sees your name and these times{zone === hours.zone ? "" : `, in ${zoneOf(zone).city} time`}. A time that is taken becomes an event with both names, which everyone here can see. {hours.countsOnlyMe
                ? "Times when you are busy or away are left out, also for your Only me events on this computer, and nobody is told why." : "Your Only me events can’t be read right now, so the times they take are not left out yet."}</>}</p>
            {/* Enter in a field shares, as the button does. */}
            <button type="submit" hidden disabled={hours.offline || hours.readOnly} />
          </form>
        ) : <>
          <p class="which-say" data-tells>Everyone in {place} can take these.</p>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
          {hours.mine.length > 0 ? <ul role="list" class="team-list away-own">
            {hours.mine.map(({ offer: o, times, taken }, i) => {
              const when = whenSaid(o.value, now, hour12);
              return (
                <li key={o.id}>
                  <div class="away-what">
                    <p class="away-name">{when}</p>
                    <p>{o.words && <><bdi>{o.words}</bdi>, </>}{lengthSaid(o.value.each)}</p>
                    <p>{taken.length > 0 ? `${taken.length} taken, ` : ""}{times.length > 0 ? timesWord(times.length) : "none open"} in the next 8 weeks</p>
                    {o.pending && <p>Not sent yet. It goes out when you are back online.</p>}
                  </div>
                  <Button size="sm" class="open-change" label={`Change ${when}`} disabled={working || hours.readOnly} onClick={() => form(draftOf(o.value, now), o)}>Change</Button>
                  <IconButton icon="x" label={`Stop offering ${when}`} disabled={working || hours.readOnly} onClick={() => stop(o, i)} />
                </li>
              );
            })}
          </ul> : <p class="away-none">You offer no times here.</p>}
          <div class="away-said">
            <p class="which-say" role="status">{said?.text ?? ""}</p>
            {said?.undo && <Button size="sm" kind="ghost" disabled={working || hours.readOnly} onClick={() => { const { undo: back } = said; if (back) undo(back); }}>Undo</Button>}
          </div>
        </>}
        {problem && <ErrorNote error={problem} />}
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ what the others offer

/** Days shown before the rest are asked for. */
const DAYS_SHOWN = 6;

function Take({ hours, at, onAt, place, now, hour12, onTaken, onClose }: OpenHoursDialogProps & { at: Exclude<HoursAt, { mine: true }> }) {
  const { working, problem, setProblem, alive, box, wanted, run } = useDialogWork();
  const [asks, setAsks] = useState("");
  const [every, setEvery] = useState(false);
  const [pressed, setPressed] = useState<number | null>(null);
  const from = at.day ? dayFromKey(at.day) : null, day = from === null ? null : { start: from, end: addDays(from, 1) };
  // Pressed at a day, only what has a time on it is in question.
  const list = day ? hours.open.filter((o) => o.times.some((s) => s.start >= day.start && s.start < day.end)) : hours.open;
  const only = !at.offer && list.length === 1 ? list[0]?.offer.id : undefined;
  // It is an offer that is open here from now on, so that it stays the one while its last time is being taken.
  useEffect(() => { if (only) onAt({ ...at, offer: only }); }, [only]);
  const id = at.offer ?? only, one = hours.open.find((o) => o.offer.id === id);
  const name = useRef("");
  if (one) name.current = one.offer.person.name;

  const days = one ? byDay(one.times) : [], asked = at.day ? days.findIndex((d) => d.day === at.day) : -1;
  const shown = every ? days : days.slice(0, Math.max(DAYS_SHOWN, asked + 1));
  const long = asks.trim().length > ASK_MAX ? `Keep it under ${ASK_MAX} characters.` : undefined;

  // The keyboard starts at the day that was pressed, and never falls out of the dialog when somebody takes the time it is on.
  const placed = useRef<string | undefined>(undefined), inTimes = useRef(false);
  useLayoutEffect(() => {
    const dialog = box.current?.closest('[role="dialog"]');
    if (id && one && placed.current !== id) {
      placed.current = id;
      if (at.day) dialog?.querySelector<HTMLElement>(`[data-open-day="${at.day}"] button`)?.focus();
    } else if (inTimes.current && dialog && !dialog.contains(document.activeElement)) dialog.querySelector<HTMLElement>(".open-times button, .open-close")?.focus();
  });

  const take = (s: Span) => {
    if (!id || working) return;
    if (long) { wanted.current = '.open-take [aria-invalid="true"]'; return; }
    setPressed(s.start);
    void run(async () => {
      const taken = await hours.take(id, s, asks, hour12);
      if (alive.current) onTaken(taken);
    }, "").finally(() => { if (alive.current) setPressed(null); });
  };

  const back = hours.open.length > 1;
  return (
    <Dialog title={one || (at.offer && name.current) ? `Open times with ${name.current}` : "Open times"} width={460} onClose={() => { if (!working) onClose(); }}
      footer={<>
        {at.offer && back && <Button kind="ghost" icon="left" disabled={working} onClick={() => { setProblem(null); placed.current = undefined; wanted.current = ".open-pick"; onAt({}); }}>All open times</Button>}
        <span class="grow" />
        <Button class="open-close" disabled={working} onClick={onClose}>Close</Button>
      </>}>
      <div ref={box} class="away-own-days open-take" onFocusIn={(e) => { inTimes.current = !!(e.target as HTMLElement).closest(".open-times"); }}>
        {id && one ? <>
          <p class="which-say">{one.offer.words && <><bdi>{one.offer.words}</bdi>. </>}{one.offer.value.each === 60 ? "1 hour" : `${one.offer.value.each} min`} each, shown on your clock.</p>
          {hours.readOnly ? <p class="which-say">Your role can see these times, but not take one.</p> : hours.offline ? <p class="which-say">You are offline. You can take a time when you are back online.</p> : <>
            <Field label="What you would like to talk about (optional)" value={asks} error={long} onInput={(v) => { setProblem(null); setAsks(v); }} />
            <p class="which-say">Press a time to take it. It becomes an event with both your names and what you wrote, and everyone in {place} can see it.</p>
          </>}
          {problem && <ErrorNote error={problem} />}
          <div class="open-times">
            {shown.map((d) => (
              <section key={d.day} data-open-day={d.day} aria-label={dayLabel(d.times[0]?.start ?? now)}>
                <p class="away-name" aria-hidden="true">{dayLabel(d.times[0]?.start ?? now)}</p>
                {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
                <ul role="list" class="open-slots">
                  {d.times.map((s) => {
                    const when = clock(s.start, hour12);
                    return (
                      <li key={s.start}>{hours.readOnly || hours.offline ? <span class="open-slot">{when}</span>
                        : <Button size="sm" label={`Take ${dayLabel(s.start)}, ${rangeLabel(s.start, s.end, hour12)}`} onClick={() => take(s)}>{pressed === s.start ? "Taking…" : when}</Button>}</li>
                    );
                  })}
                </ul>
              </section>
            ))}
            {shown.length < days.length && <Button size="sm" kind="ghost" onClick={() => { setEvery(true); wanted.current = `[data-open-day="${days[shown.length]?.day ?? ""}"] button`; }}>Show {days.length - shown.length} more {days.length - shown.length === 1 ? "day" : "days"}</Button>}
          </div>
        </> : id ? <>
          {problem && <ErrorNote error={problem} />}
          {hours.state === "opening" ? <p class="which-say" role="status"><Spinner /> Reading the open times…</p>
            : <p class="away-none" role="status">{hours.state === "ready" ? "There are no open times left here. They were taken, or are no longer offered." : "Open times can’t be read here right now."}</p>}
          {problem && asks.trim() && <Field label="What you wrote" value={asks} onInput={setAsks} />}
        </> : list.length === 0 ? <p class="away-none">Nobody offers a time {day ? "on this day" : "here"} right now.</p> : (
          /* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */
          <ul role="list" class="team-list">
            {list.map(({ offer: o, times }) => (
              <li key={o.id}>
                <div class="away-what">
                  <p class="away-name"><bdi>{o.person.name}</bdi></p>
                  <p>{o.words && <><bdi>{o.words}</bdi>, </>}{lengthSaid(o.value.each)}</p>
                  <p>{timesWord(times.length)}, the next one {times[0] ? `${dayLabel(times[0].start)}, ${clock(times[0].start, hour12)}` : ""}</p>
                </div>
                <Button size="sm" class="open-pick" label={`See times with ${o.person.name}${o.words ? `: ${o.words}` : ""}`} onClick={() => { setProblem(null); wanted.current = ".open-take input, .open-close"; onAt({ ...at, offer: o.id }); }}>See times</Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
