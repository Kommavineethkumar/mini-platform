// Days away: the room they live in, the dialog where a person shares their own, and what the others see of them (away.ts has
// the rules). The room is opened beside the shared schedule and only there: a personal workspace has none of this.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CollabConflictError, isCollabPermissionError, mini, type CollabRoom, type MiniCollab } from "@mini/sdk";
import { Button, Dialog, ErrorNote, Field, Icon, IconButton, Popover, useCollabRoom } from "@mini/kit";
import {
  AWAY_ROOM, awayId, awayRuns, awayThenSaid, awayWithin, coverSaid, draftProblems, readAway, runSaid, spanAlone, spanSaid, staleAway, validAway, awayValue,
  type Away, type AwayDraft, type AwayRun, type AwayValue, type AwayWho,
} from "./away";
import { parsePeople } from "./form";
import { dayKey, type Person, type ScheduleEvent, type Span } from "./model";
import type { Team } from "./useTurns";
import { useChanged } from "./useChanged";

type AwayRoom = CollabRoom<AwayValue, never>;
type EventRoom = CollabRoom<ScheduleEvent, never>;
const NONE: Away[] = [];
const MOVED = "This schedule changed. Try again.";
const explain = (e: unknown): string => (isCollabPermissionError(e) ? "Your role can no longer change what is shared here." : e instanceof Error ? e.message : String(e));

/** The days were changed or deleted elsewhere since the form was opened. */
class AwayChanged extends Error {
  constructor(readonly seq: number) { super(seq === 0 ? "You deleted these days somewhere else a moment ago. What you typed is still here: press again to share it." : "You changed these days somewhere else a moment ago. What you typed is still here: press again to use it instead."); }
}

export interface AwayDays {
  /** "off": nothing of this shows here. */
  state: "off" | "opening" | "failed" | "ready";
  readOnly: boolean;
  offline: boolean;
  /** Everyone's, this person's among them. */
  all: Away[];
  /** This person's own that are not over. */
  mine: Away[];
  team: Team;
  /** Makes one, or with `of` changes the one with that id, from the version it was read at. Answers whether it still waits to be sent. */
  save: (value: AwayValue, of?: { id: string; seq: number }) => Promise<boolean>;
  /** Answers what brings it back. */
  remove: (away: Away) => Promise<() => Promise<void>>;
  retry: () => void;
}

/** `room`: the shared schedule. `owns`: the page is still in its workspace. */
export function useAway({ room, known, team, now, owns }: { room: EventRoom | null; known: Person[]; team: Team; now: number; owns: () => boolean }): AwayDays {
  const [opened, setOpened] = useState<{ of: EventRoom; room: AwayRoom } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const self = room && room.scope.kind !== "personal" ? room.scope.self : undefined;
  const live = useRef<AwayRoom | null>(null);
  useEffect(() => {
    if (!room || !self?.id) return;
    let alive = true;
    let mine: AwayRoom | null = null;
    setFailed(false);
    // Told of a confirmed write too: what was just shared is changed from the version it has.
    (mini as { collab: MiniCollab }).collab.room<AwayValue, never>(AWAY_ROOM, { validate: validAway, presenceMs: 0, notifySetConfirmation: true }).then((r) => {
      // The workspace can change while a room opens: the days stay with the schedule they were shared beside.
      if (!alive || r.scope.key !== room.scope.key) { r.close(); return; }
      mine = r;
      live.current = r;
      setOpened({ of: room, room: r });
    }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; live.current = null; mine?.close(); setOpened(null); };
  }, [room, self?.id, attempt]);

  const mine = opened?.of === room ? opened.room : null;
  const rs = useCollabRoom<AwayValue, never>(mine);
  const ready = mine !== null && rs.status !== "loading" && rs.status !== "closed" && rs.status !== "access-removed";

  // Once for each opening: this person's days that were over long ago.
  const pruned = useRef(new WeakSet<AwayRoom>());
  useEffect(() => {
    if (!mine || !self?.id || rs.status !== "live" || rs.readOnly || pruned.current.has(mine)) return;
    pruned.current.add(mine);
    const ids = staleAway(mine.entries(), self.id, Date.now());
    if (ids.length > 0) mine.batch(ids.map((id) => ({ op: "del" as const, id }))).catch(() => { /* they go another time */ });
  }, [mine, self?.id, rs.status, rs.readOnly]);

  // Whether somebody has left is asked only where that would change what is shown.
  const named = ready && rs.entries.some((e) => validAway(e.id, e.value) === null && (e.value.team || e.value.cover?.team));
  const hour = Math.floor(now / 3_600_000);
  useEffect(() => { if (named) void team.ask(); }, [named, mine, hour]);

  const { ids } = team;
  const all = useMemo(() => {
    if (!ready || !self) return NONE;
    const names = new Map(known.filter((p) => !p.id.startsWith("name:")).map((p) => [p.id, p.name]));
    return readAway(rs.entries, { me: { id: self.id, name: self.name }, names, ...(ids ? { left: (id) => !ids.has(id) } : {}) });
  }, [ready, rs.entries, known, self?.id, self?.name, ids]);
  const today = dayKey(now);
  const own = useMemo(() => all.filter((a) => a.mine && a.to >= today), [all, today]);

  /** The room as it is at a press: only ever the one beside the schedule on screen. */
  const here = () => {
    if (!mine || !self || live.current !== mine || !owns()) throw new Error(MOVED);
    return { mine, id: self.id };
  };
  const told = async <T,>(work: () => Promise<T>): Promise<T> => { try { return await work(); } catch (e) { throw e instanceof AwayChanged ? e : new Error(explain(e)); } };
  return {
    state: !room || !self?.id ? "off" : failed ? "failed" : ready ? "ready" : "opening",
    readOnly: rs.readOnly, offline: rs.status === "offline", all, mine: own, team,
    save: (value, of) => told(async () => {
      const at = here(), id = of?.id ?? awayId(crypto.randomUUID(), at.id), is = at.mine.get(id);
      // One that waits to be sent has no version yet to be compared with.
      if (of && !is?.pending && (is?.seq ?? 0) !== of.seq) throw new AwayChanged(is?.seq ?? 0);
      try { return !!(await at.mine.update(id, value, !of ? { ifSeq: 0 } : is?.pending ? {} : { ifSeq: of.seq }))?.pending; }
      catch (e) { throw e instanceof CollabConflictError ? new AwayChanged(at.mine.get(id)?.seq ?? 0) : e; }
    }),
    remove: (away) => told(async () => {
      const at = here();
      await at.mine.batch([{ op: "del", id: away.id }]);
      return () => told(async () => {
        const back = here();
        if (back.mine !== at.mine) throw new Error(MOVED);
        await back.mine.update(away.id, away.value);
      });
    }),
    retry: () => setAttempt((n) => n + 1),
  };
}

// ------------------------------------------------------------------ what the others see

/** Who is away, in one line over the days it is about. Nobody away in these days, it is not there. A press says the rest. */
export function AwayLine({ all, days, me, now, readOnly, onChange }: { all: readonly Away[]; days: readonly number[]; me: Person; now: number; /** This person's role cannot change what they shared. */ readOnly: boolean; onChange: (away: Away) => void }) {
  const runs = awayRuns(all, days);
  const [open, setOpen] = useState<{ x: number; y: number; day: string } | null>(null);
  const line = useRef<HTMLElement>(null);
  const dayOf = (run: AwayRun): string => dayKey(days[run.at] ?? 0);
  // Read as it is now: what somebody else changes while it is open is in it.
  const shown = open && runs.find((r) => dayOf(r) <= open.day && dayKey(days[r.at + r.span - 1] ?? 0) >= open.day);
  if (runs.length === 0) return null;
  return (
    <section class="grid-away" aria-label="Who is away" ref={line}>
      <div class="gutter"><span class="allday-label" aria-hidden="true">Away</span></div>
      <div class="away-days" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
        {runs.map((run) => {
          const said = runSaid(run, me), on = { from: dayOf(run), to: dayKey(days[run.at + run.span - 1] ?? 0) };
          return (
            <button key={on.from} type="button" class={`away-run${days.length > 1 && run.span === 1 ? " short" : ""}`} style={{ gridColumn: `${run.at + 1} / span ${run.span}` }} aria-haspopup="dialog" aria-expanded={shown === run}
              aria-label={`${said}, ${spanAlone(on, now)}`} title={said}
              onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setOpen({ x: r.left, y: r.bottom + 4, day: on.from }); }}>
              <span class="away-few" aria-hidden="true"><Icon name="user" size={11} />{run.who.length}</span>
              <span class="t"><bdi>{said}</bdi></span>
            </button>
          );
        })}
      </div>
      {open && shown && <AwayAbout who={shown.who} at={open} me={me} now={now} readOnly={readOnly} onClose={() => setOpen(null)}
        onChange={(away) => {
          // The keyboard comes back to the line once the dialog that opens now is closed.
          line.current?.querySelector<HTMLElement>(`.away-run:nth-child(${runs.indexOf(shown) + 1})`)?.focus();
          setOpen(null);
          onChange(away);
        }} />}
    </section>
  );
}

/** Who is away, one by one: the days, who covers and the words, and the way to change one's own. */
function AwayAbout({ who, at, me, now, readOnly, onChange, onClose }: { who: readonly AwayWho[]; at: { x: number; y: number }; me: Person; now: number; readOnly: boolean; onChange: (away: Away) => void; onClose: () => void }) {
  return (
    <Popover x={at.x} y={at.y} width={280} role="dialog" label="Who is away" onClose={onClose}>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
      <ul role="list" class="team-list away-about">
        {who.map((w) => {
          const cover = coverSaid(w, me);
          return (
            <li key={w.away.id}>
              <div class="away-what">
                <p class="away-name"><bdi>{w.away.mine ? "You" : w.away.person.name}</bdi></p>
                <p>{spanAlone(w.away, now)}</p>
                {cover && <p><bdi>{cover}</bdi></p>}
                {w.away.words && <p class="away-words"><bdi>{w.away.words}</bdi></p>}
                {w.away.mine && readOnly && <p>Your role can’t change or delete this any more.</p>}
              </div>
              {w.away.mine && !readOnly && w.away.to >= dayKey(now) && <Button size="sm" onClick={() => onChange(w.away)}>Change</Button>}
            </li>
          );
        })}
      </ul>
    </Popover>
  );
}

/**
 * Who is away on one day, where a day is a cell or a list: in the Month a small mark beside its number, with the words as its
 * name, in the Agenda (`words`) the words themselves. A press opens what the line over the week opens.
 */
export function AwayDay({ all, day, me, now, readOnly, onChange, words, tabIndex }: { all: readonly Away[]; day: number; me: Person; now: number; readOnly: boolean; onChange: (away: Away) => void; words?: boolean; tabIndex?: number }) {
  const [run] = awayRuns(all, [day]);
  const [open, setOpen] = useState<{ x: number; y: number } | null>(null);
  const mark = useRef<HTMLButtonElement>(null);
  // Nobody is away any more: were somebody to be later, it does not open by itself.
  useEffect(() => { if (!run) setOpen(null); }, [!run]);
  if (!run) return null;
  const said = runSaid(run, me);
  return <>
    <button type="button" ref={mark} class={words ? "day-says" : "month-mark"} tabIndex={tabIndex} aria-haspopup="dialog" aria-expanded={!!open} aria-label={`${said}, ${spanAlone({ from: dayKey(day), to: dayKey(day) }, now)}`} title={said}
      onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setOpen({ x: r.left, y: r.bottom + 4 }); }}>
      <Icon name="user" size={12} />{words && <span class="t"><bdi>{said}</bdi></span>}
    </button>
    {open && <AwayAbout who={run.who} at={open} me={me} now={now} readOnly={readOnly} onClose={() => setOpen(null)} onChange={(away) => { mark.current?.focus(); setOpen(null); onChange(away); }} />}
  </>;
}

/** In the event form: who of these people is away at its time. */
export function AwayThen({ all, people, me, span, now }: { all: readonly Away[]; people: readonly Person[]; me: Person; span: Span; now: number }) {
  return (
    <div class="suit suit-then">
      <div class="suit-clash" role="status">
        {awayThenSaid(all, { people, span, me, now }).map((said) => <p key={said}><Icon name="info" size={12} /><span><bdi>{said}</bdi></span></p>)}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ this person's own

const blank = (now: number): AwayDraft => ({ from: dayKey(now), to: dayKey(now), cover: "", words: "" });
const draftOf = (a: Away): AwayDraft => ({ from: a.from, to: a.to, cover: a.cover?.name ?? "", words: a.words });

/** What Mini's own "Going away" begins with (`mini.collab.away`): these days are said once. */
export interface AwayAsk { from: string; to: string; words?: string; cover?: Person }
/** The button that opens it. Somebody typed by name only is chosen there. */
export const askLabel = (a: AwayAsk): string => (a.cover ? `Ask ${a.cover.name} to cover…` : "Ask somebody to cover…");
/** What was shared, for that dialog; nothing while the days have not begun, are over, or still wait to be sent. */
export const askOf = (v: AwayValue, today: string, waits: boolean): AwayAsk | undefined => (waits || v.from > today || v.to < today ? undefined
  : { from: v.from, to: v.to, ...(v.words ? { words: v.words } : {}), ...(v.cover && !v.cover.id.startsWith("name:") ? { cover: { id: v.cover.id, name: v.cover.name } } : {}) });

export interface AwayDialogProps {
  away: AwayDays;
  me: Person; known: Person[];
  /** The place it is shared with, by name. */
  place: string;
  /** The stretch to change, when it was opened at one. */
  change?: Away | undefined;
  /** The days to begin the form with, when it was opened for some. */
  days?: Pick<Away, "from" | "to"> | undefined;
  now: number;
  /** What was shared, in one sentence. `ask`: the days have begun, so whoever covers can be asked now. */
  onShared: (said: string, ask?: AwayAsk) => void;
  onClose: () => void;
}

export function AwayDialog({ away, me, known, place, change, days, now, onShared, onClose }: AwayDialogProps) {
  /** The form, for a new stretch (`of` left out) or for one that is there; without it, the list of them. */
  const [form, setForm] = useState<{ draft: AwayDraft; of?: Away; seq: number } | null>(() => (change ? { draft: draftOf(change), of: change, seq: change.seq } : days ? { draft: { ...blank(now), ...days }, seq: 0 } : away.mine.length > 0 ? null : { draft: blank(now), seq: 0 }));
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
  const today = dayKey(now), began = form?.of && form.of.from <= today ? form.of.from : undefined;
  const open = (of?: Away) => { setForm({ draft: of ? draftOf(of) : blank(now), seq: of?.seq ?? 0, ...(of ? { of } : {}) }); setTried(false); setProblem(null); setSaid(null); wanted.current = ".away-form input:not(:disabled)"; };
  const patch = (p: Partial<AwayDraft>) => { setProblem(null); setForm((f) => f && { ...f, draft: { ...f.draft, ...p } }); };
  const run = async (work: () => Promise<void>, failed: string) => {
    if (working) return;
    setWorking(true); setProblem(null);
    try { await work(); }
    catch (e) {
      if (alive.current) setProblem(`${failed} ${explain(e)}`);
      // The next press is made knowing it.
      if (alive.current && e instanceof AwayChanged) setForm((f) => f && { ...f, seq: e.seq });
    }
    if (alive.current) setWorking(false);
  };

  // Whoever was named before is still that person, also when nothing here names them now.
  const people = form?.of?.cover ? [...known, form.of.cover] : known;
  const covers = form ? parsePeople(form.draft.cover, people) : [], cover = covers[0];
  const problems = form ? draftProblems(form.draft, { now, others: away.mine.filter((a) => a.id !== form.of?.id), covers, me, began }) : {};
  /** An empty form is no mistake yet; what cannot be is said at once. */
  const wrong = (field: keyof AwayDraft) => (tried || form?.draft[field] ? problems[field] : undefined);
  const share = () => void run(async () => {
    setTried(true);
    if (!form || Object.keys(problems).length > 0 || away.offline) { wanted.current = '.away-form [aria-invalid="true"]'; return; }
    const team = await away.team.ask();
    const value = awayValue(form.draft, { name: me.name, cover, team, me: me.id }), waits = await away.save(value, form.of && { id: form.of.id, seq: form.seq });
    const days = spanSaid(form.draft, now), later = cover && !cover.id.startsWith("name:") && form.draft.from > today ? ` On the first day, Mini offers to ask ${cover.name} to cover.` : "";
    onShared(form.draft.to < today ? `Saved. You were away ${days}.` : `${waits ? `Once you are back online, everyone in ${place}` : `Everyone in ${place}`} can see that you are away ${days}.${later}`, askOf(value, today, waits));
  }, form?.of ? "Your change was not saved." : "This was not shared.");
  const remove = (a: Away, at: number) => void run(async () => {
    const back = await away.remove(a);
    if (!alive.current) return;
    wanted.current = `.away-own li:nth-child(${Math.min(at + 1, away.mine.length - 1)}) .away-change, .away-add`;
    setSaid({ text: away.offline ? "Deleted here. The others stop seeing it once you are back online." : "Deleted. Nobody here sees it any more.", undo: back });
  }, "This was not deleted.");
  const undo = (back: () => Promise<void>) => void run(async () => { await back(); wanted.current = ".away-add"; if (alive.current) setSaid({ text: "It is back." }); }, "This could not be brought back.");

  const changed = useChanged(form?.draft ?? null) && !working;
  const close = () => { if (!working) onClose(); };
  const coverOut = cover && form && !problems.cover && !problems.from && !problems.to ? awayWithin(away.all, cover, form.draft) : undefined;
  return (
    <Dialog title={form ? (form.of ? "Change your days away" : "Say you are away") : "Your days away"} width={440} typed={changed} onClose={close}
      footer={form ? <>
        {away.mine.length > 0 ? <><Button kind="ghost" icon="left" disabled={working} onClick={() => { setForm(null); setProblem(null); wanted.current = ".away-add"; }}>Your days away</Button><span class="grow" /></> : <><span class="grow" /><Button disabled={working} onClick={close}>Cancel</Button></>}
        <Button kind="primary" class="away-share" disabled={working || away.offline || away.readOnly} onClick={share}>{form.of ? `Save for everyone in ${place}` : `Share with everyone in ${place}`}</Button>
      </> : <>
        <Button kind="ghost" icon="plus" class="away-add" disabled={working || away.readOnly} onClick={() => open()}>Add days away</Button>
        <span class="grow" />
        <Button disabled={working} onClick={close}>Done</Button>
      </>}>
      <div ref={box} class="away-own-days">
        {form ? (
          <form class="event-form away-form" onSubmit={(e) => { e.preventDefault(); share(); }}>
            <div class="away-dates">
              <Field label="First day" type="date" value={form.draft.from} disabled={working || !!began} hint={began ? "This has begun, so the first day stays." : undefined} error={wrong("from")}
                onInput={(from) => patch({ from, ...(from && form.draft.to < from ? { to: from } : {}) })} />
              <Field label="Last day" type="date" value={form.draft.to} disabled={working} error={wrong("to")} onInput={(to) => patch({ to })} />
            </div>
            <Field label="Who covers for you (optional)" value={form.draft.cover} disabled={working} placeholder="A name" error={wrong("cover")}
              hint={coverOut ? <bdi>{coverOut.person.name} is away {spanSaid(coverOut, now)}.</bdi> : form.of?.coverLeft && !form.draft.cover ? <><bdi>{form.of.coverLeft}</bdi> is no longer here.</> : form.draft.from > today ? "They are not told yet. Mini offers to ask them on your first day." : "They are not told yet. You can ask them once this is shared."} onInput={(v) => patch({ cover: v })} />
            <Field label="A few words (optional)" value={form.draft.words} disabled={working} placeholder="Back on Monday" error={wrong("words")} onInput={(words) => patch({ words })} />
            <p class="which-say" data-tells>{away.readOnly ? "Your role can no longer share anything here." : away.offline ? "You are offline. You can share this when you are back online." : `Everyone in ${place} sees your name and all of this, on the schedule, until you delete it. Nobody is notified.`}</p>
            {/* Enter in a field shares, as the button does. */}
            <button type="submit" hidden disabled={away.offline || away.readOnly} />
          </form>
        ) : <>
          <p class="which-say" data-tells>Everyone in {place} can see these.</p>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
          {away.mine.length > 0 ? <ul role="list" class="team-list away-own">
            {away.mine.map((a, i) => {
              const days = spanAlone(a, now), out = a.cover && awayWithin(away.all, a.cover, a);
              return (
                <li key={a.id}>
                  <div class="away-what">
                    <p class="away-name">{days}</p>
                    {a.cover && <p><bdi>{a.cover.name}</bdi> covers{out ? <>, but is away {spanSaid(out, now)}</> : ""}</p>}
                    {a.coverLeft && <p><bdi>{a.coverLeft}</bdi> was to cover and is no longer here.</p>}
                    {a.words && <p class="away-words"><bdi>{a.words}</bdi></p>}
                    {a.pending && <p>Not sent yet. It goes out when you are back online.</p>}
                  </div>
                  <Button size="sm" class="away-change" label={`Change ${days}`} disabled={working || away.readOnly} onClick={() => open(a)}>Change</Button>
                  <IconButton icon="trash" label={`Delete ${days}`} disabled={working || away.readOnly} onClick={() => remove(a, i)} />
                </li>
              );
            })}
          </ul> : <p class="away-none">You have no days away here.</p>}
          <div class="away-said">
            <p class="which-say" role="status">{said?.text ?? ""}</p>
            {said?.undo && <Button size="sm" kind="ghost" disabled={working || away.readOnly} onClick={() => { const { undo: back } = said; if (back) undo(back); }}>Undo</Button>}
          </div>
        </>}
        {problem && <ErrorNote error={problem} />}
      </div>
    </Dialog>
  );
}
