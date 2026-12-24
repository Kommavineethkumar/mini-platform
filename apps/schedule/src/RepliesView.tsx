// Say whether you are coming: the room the answers live in, and what the event dialog shows of them (replies.ts has the rules).
// The room is opened beside the shared schedule and only there: a personal workspace has none.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CollabConflictError, isCollabPermissionError, mini, type CollabRoom, type MiniCollab } from "@mini/sdk";
import { Button, ErrorNote, Field, Icon, LinkButton, RollingNumber, useCollabRoom, useListMotion } from "@mini/kit";
import { useParts } from "./partsMotion";
import {
  ANSWERS, ANSWER_LABEL, NOTE_MAX, REPLIES_ROOM, dayOfReply, hasOthers, lateChoices, lateSaid, myLate, noteOf, readReplies, replyId, staleReplies, turnoutOf, validReply,
  type Answer, type Attending, type Reply, type Said, type Turnout,
} from "./replies";
import type { Occurrence, Person, ScheduleEvent, Stored } from "./model";

type RepliesRoom = CollabRoom<Reply, never>;
const NO_WRITE = "Your role can see the answers here, but not give one.";
const explain = (e: unknown): string =>
  isCollabPermissionError(e) ? NO_WRITE
    : e instanceof CollabConflictError ? "Your answer changed in another window. Look at it, then answer again."
    : `Your answer was not saved. ${e instanceof Error ? e.message : String(e)}`;

/** Which time of which event: an occurrence is one. */
export interface Asked { eventId: string; private: boolean; day: string; start: number }
export const askedOf = (o: Occurrence): Asked => ({ eventId: o.eventId, private: o.private, day: o.day, start: o.value.start });

export interface Replies {
  /** "off": nothing of this shows here. */
  state: "off" | "opening" | "failed" | "ready";
  readOnly: boolean;
  offline: boolean;
  turnout: (o: Asked) => Turnout | undefined;
  /** `late`: about how many minutes after the start they come; 0 takes that back, and left out it stays as it was. */
  answer: (o: Asked, answer: Answer, note: string, late?: number) => Promise<void>;
  /** "Can’t" for each of these times, as `answer` writes it. Gives what was there before for those that were taken. */
  decline: (list: readonly Asked[]) => Promise<Declined[]>;
  /** Puts back what was there before `decline`; answers how many changed since and stay as they are. */
  putBack: (list: readonly Declined[]) => Promise<number>;
  retry: () => void;
}
/** One time that was declined: what this person's entries for it were, by id, and what was written. */
export interface Declined { id: string; value: Reply; had: { id: string; value: Reply }[] }
/** What the Portal takes in one request. */
const OPS_MAX = 50;

/**
 * `room`: the shared schedule. `gone`: whether an event is no longer in it, or null while that cannot be told. `owns`: the
 * page is still in the workspace the room belongs to. `carried`: what people said of an event's time before it was one
 * (whichTime.ts), which counts until they answer the event itself.
 */
export function useReplies({ room, stored, known, gone, owns, carried }: {
  room: CollabRoom<ScheduleEvent, never> | null; stored: Stored[]; known: Person[]; gone: ((id: string) => boolean) | null; owns: () => boolean;
  carried?: ReadonlyMap<string, readonly Said[]>;
}): Replies {
  const [replies, setReplies] = useState<{ of: typeof room; room: RepliesRoom } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const self = room && room.scope.kind !== "personal" ? room.scope.self : undefined;
  const live = useRef<RepliesRoom | null>(null);
  useEffect(() => {
    if (!room || !self?.id) return;
    let alive = true;
    let opened: RepliesRoom | null = null;
    setFailed(false);
    const open = async () => {
      const r = await (mini as { collab: MiniCollab }).collab.room<Reply, never>(REPLIES_ROOM, { validate: validReply, presenceMs: 0 });
      // The workspace can change while a room opens: answers are only ever shown beside the events they belong to.
      if (!alive || r.scope.key !== room.scope.key) { r.close(); return; }
      opened = r;
      live.current = r;
      setReplies({ of: room, room: r });
    };
    open().catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; live.current = null; opened?.close(); setReplies(null); };
  }, [room, self?.id, attempt]);

  const mine = replies?.of === room ? replies.room : null;
  const rs = useCollabRoom<Reply, never>(mine);
  const said = useMemo(() => readReplies(rs.entries), [rs.entries]);
  const events = useMemo(() => new Map(stored.filter((s) => !s.private).map((s) => [s.id, s.value])), [stored]);
  const ready = mine !== null && rs.status !== "loading" && rs.status !== "closed" && rs.status !== "access-removed";

  // Once for each opening, after both rooms were read: this person's own answers that no longer say anything are removed.
  const pruned = useRef(new WeakSet<RepliesRoom>());
  useEffect(() => {
    if (!mine || !self?.id || rs.status !== "live" || rs.readOnly || !gone || pruned.current.has(mine)) return;
    pruned.current.add(mine);
    const ids = staleReplies(mine.entries(), self.id, Date.now(), (id) => !gone(id));
    if (ids.length > 0) mine.batch(ids.map((id) => ({ op: "del" as const, id }))).catch(() => { /* they go another time */ });
  }, [mine, self?.id, rs.status, rs.readOnly, gone]);

  const turnout = useMemo(() => {
    const names = new Map(known.filter((p) => !p.id.startsWith("name:")).map((p) => [p.id, p.name]));
    const made = new Map<string, Turnout>();
    return (o: Asked): Turnout | undefined => {
      const event = ready && self && !o.private ? events.get(o.eventId) : undefined;
      if (!event || !self) return undefined;
      const key = `${o.eventId}@${o.day}@${o.start}`;
      let t = made.get(key);
      if (!t) {
        t = turnoutOf({ event, day: o.day, start: o.start, said: [...(carried?.get(o.eventId) ?? []), ...(said.get(o.eventId) ?? [])], me: self, names });
        // Nobody is asked for what their role cannot give.
        if (rs.readOnly) t = { ...t, asks: false };
        made.set(key, t);
      }
      return t;
    };
  }, [ready, rs.readOnly, said, carried, events, known, self?.id, self?.name]);

  /** What an answer writes: its entry, and which older ones it takes the place of. */
  const written = (o: Asked, choice: Answer, note: string, late?: number) => {
    const event = events.get(o.eventId);
    if (!mine || !self || !event || o.private || live.current !== mine || !owns()) throw new Error("This schedule changed. Open the event again.");
    const id = replyId(o.eventId, o.day, self.id);
    const kept = noteOf(note);
    const had = mine.get(id)?.value, min = choice !== "yes" ? 0 : late ?? (had?.start === o.start ? had.late ?? 0 : 0);
    const value: Reply = { answer: choice, start: o.start, of: event.start, name: noteOf(self.name), ...(kept ? { note: kept } : {}), ...(min ? { late: min } : {}) };
    // An answer from before the event moved to another day is replaced, not left beside this one.
    const own = (readReplies(mine.entries()).get(o.eventId) ?? []).filter((s) => s.by === self.id && (s.id === id || dayOfReply(event, s) === o.day));
    return { room: mine, id, value, own, ops: [{ op: "set" as const, id, value }, ...own.filter((s) => s.id !== id).map((s) => ({ op: "del" as const, id: s.id }))] };
  };
  const answer = async (o: Asked, choice: Answer, note: string, late?: number) => { const w = written(o, choice, note, late); await w.room.batch(w.ops); };
  const same = (a: unknown, b: Reply): boolean => { const r = a as Partial<Reply> | undefined; return r?.answer === b.answer && r.start === b.start && r.of === b.of && (r.note ?? "") === (b.note ?? ""); };
  const decline = async (list: readonly Asked[]): Promise<Declined[]> => {
    const all = list.map((o) => written(o, "no", "")), [first] = all;
    if (!first) return [];
    const before = all.map((w): Declined => ({ id: w.id, value: w.value, had: w.own.flatMap((s) => { const e = first.room.get(s.id); return e ? [{ id: s.id, value: e.value }] : []; }) }));
    try {
      let next: (typeof first.ops)[number][] = [];
      for (const w of all) {
        if (next.length + w.ops.length > OPS_MAX) { await first.room.batch(next); next = []; }
        next.push(...w.ops);
      }
      await first.room.batch(next);
    } catch (e) {
      // Some may be there all the same: those can be put back, and the others are asked about again.
      const taken = before.filter((b) => same(first.room.get(b.id)?.value, b.value));
      if (taken.length === 0) throw new Error(explain(e));
      return taken;
    }
    return before;
  };
  const putBack = async (list: readonly Declined[]): Promise<number> => {
    if (!mine || live.current !== mine || !owns()) throw new Error("This schedule changed, so your answers were left as they are.");
    const ours = list.filter((b) => same(mine.get(b.id)?.value, b.value));
    const ops = ours.flatMap((b) => [...(b.had.some((h) => h.id === b.id) ? [] : [{ op: "del" as const, id: b.id }]), ...b.had.map((h) => ({ op: "set" as const, id: h.id, value: h.value }))]);
    try { for (let i = 0; i < ops.length; i += OPS_MAX) await mine.batch(ops.slice(i, i + OPS_MAX)); }
    catch (e) { throw new Error(explain(e)); }
    return list.length - ours.length;
  };

  return {
    state: !room || !self?.id ? "off" : failed ? "failed" : ready ? "ready" : "opening",
    readOnly: rs.readOnly, offline: rs.status === "offline", turnout, answer, decline, putBack, retry: () => setAttempt((n) => n + 1),
  };
}

// ------------------------------------------------------------------ in the event dialog

/** Names shown in a group before the rest are asked for. */
const NAMES = 12;
const ANSWER_ICON: Record<Answer, string> = { yes: "check", maybe: "clock", no: "minus" };
const GROUPS: { answer: Answer | null; label: string }[] = [...ANSWERS.map((a) => ({ answer: a, label: ANSWER_LABEL[a] })), { answer: null, label: "No answer yet" }];

function Group({ label, people }: { label: string; people: Attending[] }) {
  const id = useId();
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const reveal = useRef(false);
  // The button that showed the rest is gone: focus goes to the first name it showed.
  useLayoutEffect(() => {
    if (!reveal.current) return;
    reveal.current = false;
    (list.current?.children[NAMES] as HTMLElement | undefined)?.focus();
  }, [all]);
  // One more name is shown rather than a button for one.
  const cut = !all && people.length > NAMES + 1 ? NAMES : people.length;
  return (
    <div class="who-group">
      <span class="who-label" id={id}>{label} <RollingNumber value={people.length} class="who-count" /></span>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
      <ul role="list" class="who-names" ref={list} aria-labelledby={id}>
        {people.slice(0, cut).map((p, i) => (
          <li key={p.person.id} class="who-name" data-flip-key={p.person.id} tabIndex={i === NAMES ? -1 : undefined}>
            <bdi>{p.me ? "You" : p.person.name}</bdi>
            {p.host && <span class="who-more"> · host</span>}
            {p.note && <span class="who-more"> · <bdi>{p.note}</bdi></span>}
            {p.via && <span class="who-more"> · with <bdi>{p.via}</bdi></span>}
            {p.late && <span class="who-more"> · about {p.late} min late</span>}
            {p.changed && <span class="who-more"> · before the time changed</span>}
          </li>
        ))}
        {cut < people.length && <li><Button size="sm" kind="ghost" onClick={() => { reveal.current = true; setAll(true); }}>Show {people.length - cut} more</Button></li>}
      </ul>
    </div>
  );
}

/** What someone else's answer just became, said once; nothing on the first draw or for this person's own. */
function useNews(people: Attending[]): string {
  const before = useRef<Map<string, Answer | null>>();
  const [news, setNews] = useState("");
  useEffect(() => {
    const was = before.current;
    before.current = new Map(people.map((p) => [p.person.id, p.answer]));
    if (!was) return;
    const fresh = people.filter((p) => !p.me && p.answer !== null && was.get(p.person.id) !== p.answer);
    const [one] = fresh;
    if (one?.answer) setNews(fresh.length === 1 ? `${one.person.name}: ${ANSWER_LABEL[one.answer]}.` : `${fresh.length} answers changed.`);
  }, [people]);
  return news;
}

export interface WhoIsComingProps {
  turnout: Turnout;
  /** The day that is answered, for a series ("Tue, Feb 6"). */
  day?: string | undefined;
  readOnly: boolean;
  /** This time of the event is over. */
  over: boolean;
  offline: boolean;
  onAnswer: (answer: Answer, note: string) => Promise<void>;
}

/** The question, this person's answer, and everyone's, grouped. */
export function WhoIsComing({ turnout, day, readOnly, over, offline, onAnswer }: WhoIsComingProps) {
  const heading = useId();
  const { people, mine } = turnout;
  const root = useRef<HTMLElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState("");
  /** What is typed in the note, until it is saved. */
  const [draft, setDraft] = useState<string | null>(null);
  const [at, setAt] = useState<number | null>(null);
  const latest = useRef(0);
  const alive = useRef(true);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const news = useNews(people);
  const said = mine && mine.answer !== null && !mine.assumed ? mine : null;
  const canAnswer = !readOnly && !over;
  const tooLong = draft !== null && draft.trim().length > NOTE_MAX;
  useListMotion(root, people.map((p) => p.person.id), { layout: people.map((p) => p.answer).join() });
  // The first answer brings a line for a note with it.
  useParts(root, { note: canAnswer && !!said && ".who-note", changed: canAnswer && !!said?.changed && ".who-changed" });

  const send = async (answer: Answer, note: string, done?: () => void) => {
    const turn = ++latest.current;
    setProblem(null);
    setSaved("");
    try {
      await onAnswer(answer, note);
      if (alive.current && turn === latest.current) done?.();
    } catch (e) {
      if (alive.current && turn === latest.current) setProblem(explain(e));
    }
  };
  const saveNote = () => {
    if (!canAnswer || draft === null || tooLong || !said?.answer) return;
    if (noteOf(draft) === (said.note ?? "")) { setDraft(null); return; }
    void send(said.answer, draft, () => { setDraft((now) => (now === draft ? null : now)); setSaved(noteOf(draft) ? "Note saved." : "Note removed."); });
  };

  const chosen = ANSWERS.indexOf(mine?.answer ?? "yes");
  const stop = at ?? Math.max(0, chosen);
  const step = (e: KeyboardEvent) => {
    // A key held down since it opened the event must not answer it.
    if (e.repeat && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); return; }
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const back = root.current && getComputedStyle(root.current).direction === "rtl" ? "ArrowRight" : "ArrowLeft";
    const to = e.key === "Home" ? 0 : e.key === "End" ? ANSWERS.length - 1
      : e.key === "ArrowUp" || e.key === back ? stop - 1 : e.key.startsWith("Arrow") ? stop + 1 : null;
    if (to === null) return;
    e.preventDefault();
    const next = (to + ANSWERS.length) % ANSWERS.length;
    setAt(next);
    root.current?.querySelectorAll<HTMLElement>(".who-answers button")[next]?.focus();
  };

  if (!canAnswer && !hasOthers(turnout)) return null;
  return (
    <section ref={root} class="who" aria-labelledby={heading}>
      <h3 class="lbl who-head" id={heading}>{canAnswer ? `Are you coming${day ? ` on ${day}` : ""}?` : `${over ? "Answers" : "Who is coming"}${day ? ` · ${day}` : ""}`}</h3>
      {canAnswer && (
        <div class="who-answers" role="toolbar" aria-labelledby={heading} tabIndex={-1} onKeyDown={step}>
          {ANSWERS.map((a, i) => (
            <button key={a} type="button" class="btn sm" aria-pressed={mine?.answer === a} tabIndex={i === stop ? 0 : -1} onFocus={() => setAt(i)}
              onClick={() => { setDraft(null); void send(a, said?.answer === a ? (tooLong ? null : draft) ?? said.note ?? "" : ""); }}>
              <Icon name={ANSWER_ICON[a]} size={14} />{ANSWER_LABEL[a]}
            </button>
          ))}
        </div>
      )}
      {canAnswer && said?.changed && <p class="who-say who-changed">The time changed after you answered. Choose again, or press the same answer to keep it.</p>}
      {canAnswer && said?.pending && offline && <p class="who-say">Not sent yet. It goes out when you are back online.</p>}
      {canAnswer && said && (
        <div class="who-note" onFocusOut={saveNote}>
          <Field ariaLabel="Note with your answer" value={draft ?? said.note ?? ""} placeholder="Add a note, like 10 minutes late" onInput={setDraft} onEnter={saveNote}
            error={tooLong ? `Keep the note under ${NOTE_MAX} characters.` : undefined} />
        </div>
      )}
      {readOnly && !over && <p class="who-say">{NO_WRITE}</p>}
      {problem && <ErrorNote error={problem} />}
      {hasOthers(turnout) && (
        <div class="who-list">
          {GROUPS.map((g) => ({ ...g, of: people.filter((p) => p.answer === g.answer) })).filter((g) => g.of.length > 0)
            .map((g) => <Group key={g.label} label={g.label} people={g.of} />)}
        </div>
      )}
      <p class="sr-only" role="status">{saved || news}</p>
    </section>
  );
}

export interface LateProps { turnout: Turnout; start: number; end: number; now: number; readOnly: boolean; offline: boolean; /** 0 takes it back. */ onLate: (minutes: number) => Promise<void> }

/** On the card of an event that is on or about to begin: who will be late, and one press to say so oneself. Nothing when nobody else is on it. */
export function LateLine({ turnout, start, end, now, readOnly, offline, onLate }: LateProps) {
  const root = useRef<HTMLDivElement>(null), busy = useRef(false), alive = useRef(true), move = useRef<string | null>(null);
  const [asking, setAsking] = useState(false), [problem, setProblem] = useState<string | null>(null);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // What was pressed is gone: focus goes to what took its place.
  useLayoutEffect(() => { if (move.current) { const to = root.current?.querySelector<HTMLElement>(move.current); if (to) { move.current = null; to.focus(); } } });
  const theirs = lateSaid(turnout, start, now), mine = myLate(turnout, start, now), choices = readOnly ? [] : lateChoices(turnout, { start, end, now });
  if (!theirs && mine === null && choices.length === 0) return null;
  const say = async (minutes: number) => {
    if (busy.current) return;
    busy.current = true;
    setProblem(null);
    move.current = ".late-act";
    try { await onLate(minutes); if (alive.current) setAsking(false); }
    catch (e) { move.current = null; if (alive.current) setProblem(explain(e)); }
    finally { busy.current = false; }
  };
  return (
    <div class="late" ref={root}>
      <p class={theirs ? "who-say" : "sr-only"} role="status">{theirs && <bdi>{theirs}</bdi>}</p>
      {mine !== null ? <p class="who-say"><span role="status">You will be about {mine} min late. {turnout.mine?.pending && offline ? "The others see it when you are back online." : "The others see it."}</span>{" "}
          {!readOnly && <LinkButton class="late-act" label="Take back that you will be late" onClick={(e) => { if (e.detail < 2) void say(0); }}>Take it back</LinkButton>}</p>
        : choices.length > 0 && (asking ? (
          <div class="late-ask" role="group" aria-label="How late will you be?" onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.stopPropagation(); move.current = ".late-act"; setAsking(false); } }}>
            <span class="who-say" aria-hidden="true">About how late?</span>
            {choices.map((m) => <Button key={m} size="sm" class="late-min" label={`About ${m} min late`} onClick={() => void say(m)}>{m} min</Button>)}
          </div>
        ) : <LinkButton class="late-act" tone="muted" onClick={() => { move.current = ".late-min"; setAsking(true); }}>I’ll be late</LinkButton>)}
      {problem && <ErrorNote error={problem} />}
    </div>
  );
}

/** The answers could not be opened. The event itself is untouched by it. */
export function RepliesFailed({ onRetry }: { onRetry: () => void }) {
  return <div class="who who-failed"><p class="who-say" role="status">Who is coming could not be loaded.</p><Button size="sm" onClick={onRetry}>Try again</Button></div>;
}
