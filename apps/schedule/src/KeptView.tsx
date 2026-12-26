// Time the team keeps free of meetings: the room it lives in, the dialog where it is agreed on, and what everyone sees of it
// (kept.ts has the rules). The room is opened beside the shared schedule and only there: a personal workspace has none of this.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CollabConflictError, isCollabPermissionError, mini, type CollabRoom, type MiniCollab } from "@mini/sdk";
import { Button, Dialog, ErrorNote, Field, Icon, IconButton, MenuItem, useCollabRoom } from "@mini/kit";
import {
  KEPT_ID, KEPT_ROOM, TIMES_MAX, blankDraft, clockSaid, draftOf, draftProblems, hitSaid, keptHit, keptTime, markSaid, readKept, validKept, weekOrder, weekdayName, whenSaid, withTime,
  type KeptDraft, type KeptField, type KeptSpan, type KeptTime, type KeptValue,
} from "./kept";
import { dayLabel } from "./freeTime";
import type { Person, ScheduleEvent, WeekStart } from "./model";
import { ownZone, zoneOf } from "./secondClock";
import { NAME_MAX, cut } from "./talk";
import { useChanged } from "./useChanged";

type KeptRoom = CollabRoom<KeptValue, never>;
type EventRoom = CollabRoom<ScheduleEvent, never>;
const NONE: KeptTime[] = [];
const MOVED = "This schedule changed. Try again.";
const explain = (e: unknown): string => (isCollabPermissionError(e) ? "Your role can no longer change what is shared here." : e instanceof Error ? e.message : String(e));

/** Somebody else, or another window, was first. */
class KeptChanged extends Error {
  constructor(who: string | null, readonly seq: number) { super(`${who ?? "Someone else"} changed the times kept free a moment ago. Look at them as they are now, then try again.`); }
}

export interface Kept {
  /** "off": nothing of this shows here. */
  state: "off" | "opening" | "failed" | "ready";
  readOnly: boolean;
  offline: boolean;
  times: KeptTime[];
  /** The version these are, 0 while nothing was ever agreed on. */
  seq: number;
  /** Not sent yet. */
  pending: boolean;
  /** Who changed them last, by name; null while there is nothing. */
  by: string | null;
  /** This computer's own time zone. */
  zone: string;
  /** Adds this time, or puts it in the place of the one with its id, in the version with this number. Answers whether it still waits to be sent. */
  put: (time: KeptTime, seq: number) => Promise<boolean>;
  /** Answers what brings it back. */
  drop: (id: string, seq: number) => Promise<() => Promise<void>>;
  retry: () => void;
}

/** `room`: the shared schedule. `owns`: the page is still in its workspace. `onLost`: a change made while going offline did not count after all. */
export function useKept({ room, known, owns, onLost }: { room: EventRoom | null; known: Person[]; owns: () => boolean; onLost: (said: string) => void }): Kept {
  const [opened, setOpened] = useState<{ of: EventRoom; room: KeptRoom } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const self = room && room.scope.kind !== "personal" ? room.scope.self : undefined;
  const live = useRef<KeptRoom | null>(null);
  const lost = useRef<((of: KeptRoom) => void) | null>(null);
  useEffect(() => {
    if (!room || !self?.id) return;
    let alive = true;
    let mine: KeptRoom | null = null;
    let off = () => {};
    setFailed(false);
    // Told of a confirmed write too: the next change is made to the version that has.
    (mini as { collab: MiniCollab }).collab.room<KeptValue, never>(KEPT_ROOM, { validate: validKept, presenceMs: 0, notifySetConfirmation: true }).then((r) => {
      // The workspace can change while a room opens: the times stay with the schedule they were agreed on for.
      if (!alive || r.scope.key !== room.scope.key) { r.close(); return; }
      mine = r;
      live.current = r;
      off = r.subscribe("conflict", () => lost.current?.(r));
      setOpened({ of: room, room: r });
    }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; live.current = null; off(); mine?.close(); setOpened(null); };
  }, [room, self?.id, attempt]);

  const mine = opened?.of === room ? opened.room : null;
  const rs = useCollabRoom<KeptValue, never>(mine);
  const ready = mine !== null && rs.status !== "loading" && rs.status !== "closed" && rs.status !== "access-removed";
  const entry = ready ? rs.entries.find((e) => e.id === KEPT_ID) : undefined;
  const times = useMemo(() => (entry ? readKept(entry.value) : NONE), [entry?.value]);

  /** Who wrote an entry: the name people know them by here, never one that only the entry claims for somebody known. */
  const nameOf = (e: { by?: string; value: KeptValue } | undefined): string | null => (!e ? null : e.by === self?.id ? "You"
    : known.find((p) => p.id === e.by)?.name ?? (cut(typeof e.value?.name === "string" ? e.value.name : "", NAME_MAX) || null));
  /** Changes that this window is told of as they are made; one that waited to be sent is told of here. */
  const waiting = useRef(false);
  lost.current = (of) => {
    if (!waiting.current || of !== live.current || !owns()) return;
    waiting.current = false;
    onLost("Someone else changed the times kept free of meetings before you were back online, so your change does not count.");
  };

  const here = () => {
    if (!mine || !self || live.current !== mine || !owns()) throw new Error(MOVED);
    return { mine, me: self };
  };
  const told = async <T,>(work: () => Promise<T>): Promise<T> => { try { return await work(); } catch (e) { throw e instanceof KeptChanged ? e : new Error(explain(e)); } };
  /** Writes what `next` makes of the times, over the version that was seen and no other. */
  const write = async (seq: number | null, next: (times: KeptTime[]) => KeptTime[]): Promise<boolean> => {
    const { mine: to, me } = here(), is = to.get(KEPT_ID), at = is?.seq ?? 0;
    if (seq !== null && !is?.pending && at !== seq) throw new KeptChanged(nameOf(is), at);
    const all = next(is ? readKept(is.value) : []);
    if (all.length > TIMES_MAX) throw new Error(`There are ${TIMES_MAX} already. Delete one that is no longer needed.`);
    waiting.current = false;
    try {
      const done = !!(await to.update(KEPT_ID, { times: all, name: cut(me.name, NAME_MAX) }, is?.pending ? {} : { ifSeq: at }))?.pending;
      waiting.current = done;
      return done;
    } catch (e) {
      const now = to.get(KEPT_ID);
      throw e instanceof CollabConflictError ? new KeptChanged(nameOf(now), now?.seq ?? 0) : e;
    }
  };
  return {
    state: !room || !self?.id ? "off" : failed ? "failed" : ready ? "ready" : "opening",
    readOnly: rs.readOnly, offline: rs.status === "offline", times, seq: entry?.seq ?? 0, pending: ready && !!mine?.get(KEPT_ID)?.pending, by: nameOf(entry), zone: ownZone() || "UTC",
    put: (time, seq) => told(() => write(seq, (all) => withTime(all, time))),
    drop: (id, seq) => told(async () => {
      const at = here(), was = readKept(at.mine.get(KEPT_ID)?.value).find((t) => t.id === id);
      await write(seq, (all) => all.filter((t) => t.id !== id));
      return () => told(async () => {
        if (here().mine !== at.mine) throw new Error(MOVED);
        // Beside whatever the others did since.
        if (was) await write(null, (all) => withTime(all, was));
      });
    }),
    retry: () => setAttempt((n) => n + 1),
  };
}

// ------------------------------------------------------------------ where it is found, and what everyone sees

/** The one row in More: to agree on a time, or the times there are. Whoever can only look has it once there is one. */
export function KeptRow({ kept, hour12, onOpen, onRetry }: { kept: Kept; hour12: boolean; onOpen: () => void; onRetry: () => void }) {
  const [one, ...more] = kept.times;
  if (kept.state === "failed") return <MenuItem icon="refresh" sub="It could not be loaded" onClick={onRetry}>Retry time without meetings</MenuItem>;
  if (kept.state !== "ready" || (!one && kept.readOnly)) return null;
  return one ? <MenuItem icon="lock" sub={`${whenSaid(one, hour12)}${more.length > 0 ? ` and ${more.length} more` : ""}`} onClick={onOpen}>Time without meetings…</MenuItem>
    : <MenuItem icon="lock" sub="For the whole team, every week" onClick={onOpen}>Keep a time free of meetings…</MenuItem>;
}

/** In a column of Week and Day, behind the events: the time, with what it is. The column says it to a screen reader. */
export function KeptBand({ span, top, height }: { span: KeptSpan; top: number; height: number }) {
  return (
    <div class="kept-band" aria-hidden="true" style={{ top, height }}>
      <span class="t">No meetings</span>
      {span.time.words && height >= 48 && <span class="t"><bdi>{span.time.words}</bdi></span>}
    </div>
  );
}

/** Under the name of a day in the Agenda. */
export function KeptDay({ on, day, hour12, onOpen }: { on: readonly KeptSpan[]; day: number; hour12: boolean; onOpen: () => void }) {
  return <>{on.map((s) => {
    const said = `${markSaid(s, hour12)}${s.time.words ? `: ${s.time.words}` : ""}`;
    return <button key={`${s.time.id}${s.start}`} type="button" class="day-says" aria-haspopup="dialog" aria-label={`${said}, ${dayLabel(day)}`} title={said} onClick={onOpen}><Icon name="clock" size={12} /><span class="t"><bdi>{said}</bdi></span></button>;
  })}</>;
}

/** Above the Month, where a mark on each of the days would say the same thing over and over. */
export function KeptMonth({ times, hour12, onOpen }: { times: readonly KeptTime[]; hour12: boolean; onOpen: () => void }) {
  if (times.length === 0) return null;
  const said = `No meetings: ${times.map((t) => whenSaid(t, hour12).replace(/^Every/, "every")).join("; ")}`;
  return <div class="kept-month"><button type="button" class="day-says" aria-haspopup="dialog" onClick={onOpen}><Icon name="clock" size={12} /><span class="t">{said}</span></button></div>;
}

/** In the event form: the time that is kept free which this event would be in. It is said, and nothing is held back. */
export function KeptThen({ times, value, now, hour12 }: { times: readonly KeptTime[]; value: ScheduleEvent; now: number; hour12: boolean }) {
  const hit = keptHit(times, value, now);
  return (
    <div class="suit suit-then">
      <div class="suit-clash" role="status">{hit && <p><Icon name="info" size={12} /><span><bdi>{hitSaid(hit, hour12)}</bdi> You can still plan it.</span></p>}</div>
    </div>
  );
}

// ------------------------------------------------------------------ agreeing on it

export interface KeptDialogProps {
  kept: Kept;
  /** The place it is shared with, by name. */
  place: string;
  weekStart: WeekStart; now: number; hour12: boolean;
  /** What was agreed on, in one sentence. */
  onShared: (said: string) => void;
  onClose: () => void;
}

export function KeptDialog({ kept, place, weekStart, now, hour12, onShared, onClose }: KeptDialogProps) {
  /** The form, for a new time (`of` left out) or for one that is there; without it, the list of them. */
  const [form, setForm] = useState<{ draft: KeptDraft; of?: KeptTime; seq: number } | null>(() => (kept.times.length > 0 || kept.readOnly ? null : { draft: blankDraft(), seq: kept.seq }));
  const [tried, setTried] = useState(false);
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; undo?: () => Promise<void> } | null>(null);
  const alive = useRef(true), box = useRef<HTMLDivElement>(null), wanted = useRef<string | null>(null);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // The keyboard goes to what took the place of what was pressed.
  useLayoutEffect(() => {
    if (!wanted.current || working) return;
    const to = box.current?.closest('[role="dialog"]')?.querySelector<HTMLElement>(wanted.current);
    wanted.current = null;
    to?.focus();
  });
  const cannot = kept.readOnly || kept.offline, full = kept.times.length >= TIMES_MAX;
  const open = (of?: KeptTime) => { setForm({ draft: of ? draftOf(of) : blankDraft(), seq: kept.seq, ...(of ? { of } : {}) }); setTried(false); setProblem(null); setSaid(null); wanted.current = ".kept-days button"; };
  const patch = (p: Partial<KeptDraft>) => { setProblem(null); setForm((f) => f && { ...f, draft: { ...f.draft, ...p } }); };
  const run = async (work: () => Promise<void>, failed: string) => {
    if (working) return;
    setWorking(true); setProblem(null);
    try { await work(); }
    catch (e) {
      if (alive.current) setProblem(`${failed} ${explain(e)}`);
      // The next press is made knowing it.
      if (alive.current && e instanceof KeptChanged) setForm((f) => f && { ...f, seq: e.seq });
    }
    if (alive.current) setWorking(false);
  };

  // The hours stay on the clock they were agreed on: changed from another time zone, "9 AM" is still 9 AM there.
  const zone = form?.of?.zone ?? kept.zone;
  const others = kept.times.filter((t) => t.id !== form?.of?.id);
  const problems = form ? draftProblems(form.draft, { zone, others, now, hour12 }) : {};
  /** An empty form is no mistake yet. */
  const wrong = (f: KeptField) => (tried ? problems[f] : undefined);
  const time = form && Object.keys(problems).length === 0 ? keptTime(form.draft, { id: form.of?.id ?? "new", zone }) : null;
  const elsewhere = time ? clockSaid(time, kept.zone, now, hour12) : "";
  /** As they are now, once somebody else was first: what is about to be changed is no longer what the form was opened on. */
  const newer = form && kept.seq !== form.seq && !working ? kept.by : null;
  const share = () => void run(async () => {
    setTried(true);
    if (!form || !time || cannot) { wanted.current = '.kept-form [aria-invalid="true"], .kept-days[data-wrong] button'; return; }
    const waits = await kept.put({ ...time, id: form.of?.id ?? crypto.randomUUID() }, form.seq);
    onShared(`${waits ? `Once you are back online, everyone in ${place}` : `Everyone in ${place}`} can see that this time is kept free of meetings: ${whenSaid(time, hour12).replace(/^Every/, "every")}.`);
  }, "This was not saved.");
  const remove = (t: KeptTime, at: number) => void run(async () => {
    const back = await kept.drop(t.id, kept.seq);
    if (!alive.current) return;
    wanted.current = `.away-own li:nth-child(${Math.min(at + 1, kept.times.length - 1)}) .kept-change, .kept-add`;
    setSaid({ text: "Deleted for everyone here.", undo: back });
  }, "This was not deleted.");
  const undo = (back: () => Promise<void>) => void run(async () => { await back(); wanted.current = ".kept-change"; if (alive.current) setSaid({ text: "It is back." }); }, "This could not be brought back.");
  const changed = useChanged(form?.draft ?? null) && !working;
  const close = () => { if (!working) onClose(); };
  const why = kept.readOnly ? "Your role can see this, but not change it." : kept.offline ? "You are offline. You can change this when you are back online." : "";

  return (
    <Dialog title={form ? (form.of ? "Change this time" : "Keep a time free of meetings") : "Time without meetings"} width={460} typed={changed} onClose={close}
      footer={form ? <>
        {kept.times.length > 0 ? <><Button kind="ghost" icon="left" disabled={working} onClick={() => { setForm(null); setProblem(null); wanted.current = ".kept-change, .kept-add"; }}>All times</Button><span class="grow" /></> : <><span class="grow" /><Button disabled={working} onClick={close}>Cancel</Button></>}
        <Button kind="primary" class="away-share" disabled={working || cannot} onClick={share}>Save for everyone in {place}</Button>
      </> : <>
        {!kept.readOnly && <Button kind="ghost" icon="plus" class="kept-add" disabled={working || cannot || full} onClick={() => open()}>Add a time</Button>}
        <span class="grow" />
        <Button disabled={working} onClick={close}>Done</Button>
      </>}>
      <div ref={box} class="away-own-days">
        {form ? (
          <form class="event-form kept-form" onSubmit={(e) => { e.preventDefault(); share(); }}>
            <div>
              <div class="lbl" id="kept-days">Every week on</div>
              {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would take the form's own look; the buttons are one choice of days. */}
              <div class="kept-days" role="group" aria-labelledby="kept-days" aria-describedby="kept-days-wrong" data-wrong={wrong("days") ? "" : undefined}>
                {weekOrder(weekStart).map((d) => {
                  const on = form.draft.days.includes(d);
                  return <Button key={d} size="sm" pressed={on} label={weekdayName(d, "long")} disabled={working} onClick={() => patch({ days: on ? form.draft.days.filter((x) => x !== d) : [...form.draft.days, d] })}>{weekdayName(d, "short")}</Button>;
                })}
              </div>
              <p id="kept-days-wrong" class="which-wrong" role="status">{wrong("days") ?? ""}</p>
            </div>
            <div class="open-when">
              <Field label="From" type="time" value={form.draft.from} disabled={working} error={wrong("from")} onInput={(from) => patch({ from })} />
              <Field label="To" type="time" value={form.draft.to} disabled={working} error={wrong("to")} onInput={(to) => patch({ to })} />
            </div>
            <Field label="A few words (optional)" value={form.draft.words} disabled={working} placeholder="Time to think" error={wrong("words")} onInput={(words) => patch({ words })} />
            <p class="which-say" role="status">{time ? `${whenSaid(time, hour12)}. ${elsewhere}`.trim() : ""}</p>
            <p class="which-say" data-tells>{why || `Everyone in ${place} sees this in the schedule, on their own clock (${elsewhere ? "the hours above are on the one in" : "yours is"} ${zoneOf(zone).city}), and can change it. It is an agreement: meetings can still be planned then, and whoever does is told. Nobody is notified now.`}</p>
            {newer && !problem && <p class="which-say" role="status"><bdi>{newer}</bdi> changed the times a moment ago. Look at them under “All times” before you save.</p>}
            {/* Enter in a field saves, as the button does. */}
            <button type="submit" hidden disabled={cannot} />
          </form>
        ) : <>
          <p class="which-say" data-tells>Everyone in {place} sees this. Meetings can still be planned then, and whoever does is told.{why ? ` ${why}` : ""}</p>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
          {kept.times.length > 0 ? <ul role="list" class="team-list away-own">
            {kept.times.map((t, i) => {
              const when = whenSaid(t, hour12), clock = clockSaid(t, kept.zone, now, hour12);
              return (
                <li key={t.id}>
                  <div class="away-what">
                    <p class="away-name">{when}</p>
                    {t.words && <p class="away-words"><bdi>{t.words}</bdi></p>}
                    {clock && <p>{clock}</p>}
                  </div>
                  {!kept.readOnly && <>
                    <Button size="sm" class="kept-change" label={`Change ${when}`} disabled={working || cannot} onClick={() => open(t)}>Change</Button>
                    <IconButton icon="trash" label={`Delete ${when}`} disabled={working || cannot} onClick={() => remove(t, i)} />
                  </>}
                </li>
              );
            })}
          </ul> : <p class="away-none">No time is kept free of meetings here.</p>}
          {kept.times.length > 0 && kept.by && <p class="which-say">{kept.pending ? "Not sent yet. It goes out when you are back online." : <>Last changed by <bdi>{kept.by === "You" ? "you" : kept.by}</bdi>.</>}{full && !kept.readOnly ? ` ${TIMES_MAX} times are the most there can be.` : ""}</p>}
          <div class="away-said">
            <p class="which-say" role="status">{said?.text ?? ""}</p>
            {said?.undo && <Button size="sm" kind="ghost" disabled={working || cannot} onClick={() => { const { undo: back } = said; if (back) undo(back); }}>Undo</Button>}
          </div>
        </>}
        {problem && <ErrorNote error={problem} />}
      </div>
    </Dialog>
  );
}
