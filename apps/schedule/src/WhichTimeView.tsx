// Ask which time suits: the room the questions and answers live in, the form that asks, the question itself, and the line that
// says what waits for this person (whichTime.ts has the rules). The room is opened beside the shared schedule and only there: a
// personal workspace has none of this.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CollabConflictError, isCollabPermissionError, mini, type CollabRoom, type MiniCollab } from "@mini/sdk";
import { addName, Button, Dialog, Disclosure, ErrorNote, Field, Icon, IconButton, PickContact, Pill, useCollabRoom, useListMotion } from "@mini/kit";
import { useParts } from "./partsMotion";
import type { Away } from "./away";
import type { KeptTime } from "./kept";
import type { SharedBusy } from "./busy";
import { LOOK_DAYS, clashSaid, slotLabel, timesThatSuit, type Clash } from "./findTime";
import type { WorkHours } from "./workHours";
import { dateInput, dayOfInput, minuteOfInput, parsePeople, timeInput, type Draft } from "./form";
import { shortLength } from "./lengths";
import { LIMITS, addDays, atMinute, expandEvents, startOfDay, type Person, type ScheduleEvent, type Span, type Stored } from "./model";
import type { Said } from "./replies";
import { cleanWhere } from "./where";
import { WhereLine } from "./WhereView";
import {
  OPEN_MAX, SUITS, SUIT_LABEL, TIMES_MAX, TIMES_MIN, WHICH_ROOM, allAnswered, answersId, answersProblem, bestSaid, carried, eventAt, firstTimes, invitedAt, nameOf,
  openQuestions, progressSaid, questionId, questionProblem, readAnswers, rowProblem, staleWhich, tallyOf, validWhich, waitingSaid,
  type Offered, type Row, type Suit, type Tally, type TimeAnswers, type TimeQuestion, type WhichValue,
} from "./whichTime";

type WhichRoom = CollabRoom<WhichValue, never>;
type EventRoom = CollabRoom<ScheduleEvent, never>;
const NO_WRITE = "Your role can see the answers here, but not give one.";
const CHANGED = "This schedule changed. Open the question again.";
const OVER = "This question is no longer open.";
const explain = (e: unknown): string =>
  isCollabPermissionError(e) ? "Your role can no longer change this schedule, so nothing was saved."
    : e instanceof CollabConflictError ? "This changed in another window a moment ago. Look at it, then try again."
    : e instanceof Error ? e.message : String(e);

export interface WhichTime {
  /** "off": nothing of this shows here. */
  state: "off" | "opening" | "failed" | "ready";
  readOnly: boolean;
  offline: boolean;
  /** The open questions, the one whose next time comes first in front. */
  open: Tally[];
  /** What people said of the time an event now has, for the events that came of a question. */
  carried: ReadonlyMap<string, readonly Said[]>;
  ask: (id: string, value: TimeQuestion) => Promise<void>;
  answer: (t: Tally, start: number, suit: Suit) => Promise<void>;
  /** Everybody on the event if that time is chosen. */
  invited: (t: Tally, start: number) => Person[];
  /** Makes the event, once, and closes the question. `queued`: not sent yet, but on this schedule. */
  choose: (t: Tally, start: number) => Promise<{ value: ScheduleEvent; queued: boolean }>;
  withdraw: (t: Tally) => Promise<void>;
  retry: () => void;
}

/** `room`: the shared schedule, and `read` whether it was. `owns`: the page is still in the workspace the room belongs to. */
export function useWhichTime({ room, read, stored, known, now, owns }: {
  room: EventRoom | null; read: boolean; stored: Stored[]; known: Person[]; now: number; owns: () => boolean;
}): WhichTime {
  const [opened, setOpened] = useState<{ of: EventRoom; room: WhichRoom } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const self = room && room.scope.kind !== "personal" ? room.scope.self : undefined;
  const live = useRef<WhichRoom | null>(null);
  useEffect(() => {
    if (!room || !self?.id) return;
    let alive = true;
    let mine: WhichRoom | null = null;
    setFailed(false);
    const open = async () => {
      const r = await (mini as { collab: MiniCollab }).collab.room<WhichValue, never>(WHICH_ROOM, { validate: validWhich, presenceMs: 0 });
      // The workspace can change while a room opens: questions stay with the schedule they were asked beside.
      if (!alive || r.scope.key !== room.scope.key) { r.close(); return; }
      mine = r;
      live.current = r;
      setOpened({ of: room, room: r });
    };
    open().catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; live.current = null; mine?.close(); setOpened(null); };
  }, [room, self?.id, attempt]);

  const mine = opened?.of === room ? opened.room : null;
  const rs = useCollabRoom<WhichValue, never>(mine);
  // Before the events are read, a question that already became one would look open.
  const ready = mine !== null && read && rs.status !== "loading" && rs.status !== "closed" && rs.status !== "access-removed";
  const events = useMemo(() => new Map(stored.filter((s) => !s.private).map((s) => [s.id, s.value])), [stored]);
  const answers = useMemo(() => readAnswers(rs.entries), [rs.entries]);
  const names = useMemo(() => new Map(known.filter((p) => !p.id.startsWith("name:")).map((p) => [p.id, p.name])), [known]);
  const open = useMemo(() => (!ready || !self ? []
    : openQuestions(rs.entries, { now, made: (id) => events.has(id), names }).map((q) => {
      const t = tallyOf(q, answers.get(q.id) ?? [], { id: self.id, name: self.name }, now, names);
      // Nobody is asked for what their role cannot give.
      return rs.readOnly ? { ...t, asksMe: false } : t;
    })), [ready, rs.readOnly, rs.entries, answers, events, names, now, self?.id, self?.name]);
  const said = useMemo(() => carried(ready ? answers : new Map(), (id) => events.get(id)), [ready, answers, events]);

  // Once for each opening, after both rooms were read: what this person wrote here that no longer says anything.
  const pruned = useRef(new WeakSet<WhichRoom>());
  const settled = read && room?.status === "live";
  useEffect(() => {
    if (!mine || !room || !self?.id || rs.status !== "live" || rs.readOnly || !settled || pruned.current.has(mine)) return;
    pruned.current.add(mine);
    const ids = staleWhich(mine.entries(), self.id, Date.now(), (id) => room.get(id) !== undefined);
    if (ids.length > 0) mine.batch(ids.map((id) => ({ op: "del" as const, id }))).catch(() => { /* they go another time */ });
  }, [mine, room, self?.id, rs.status, rs.readOnly, settled]);

  /** The rooms as they are now, only while the page is still where they belong. */
  const here = () => {
    if (!mine || !room || !self || live.current !== mine || !owns()) throw new Error(CHANGED);
    return { mine, room, self };
  };
  const stillOpen = (t: Tally, start?: number) => {
    const at = here();
    if (at.mine.get(questionId(t.id, t.asker.id))?.by !== t.asker.id || at.room.get(t.id)) throw new Error(OVER);
    if (start !== undefined && (start <= Date.now() || !t.value.starts.includes(start))) throw new Error("That time has passed.");
    return at;
  };
  const close = (at: WhichRoom, id: string) => at.remove(id).catch(() => { /* the event is there, so it is over anyway: it goes the next time Schedule opens */ });

  return {
    state: !room || !self?.id ? "off" : failed ? "failed" : ready ? "ready" : "opening",
    readOnly: rs.readOnly, offline: rs.status === "offline", open, carried: said,
    invited: (t, start) => invitedAt(t, answers.get(t.id) ?? [], start),
    ask: async (id, value) => {
      const at = here(), key = questionId(id, at.self.id);
      // The reply to a first try was lost: it is asked already.
      if (at.mine.get(key)) return;
      if (open.filter((t) => t.mine).length >= OPEN_MAX) throw new Error(`You have ${OPEN_MAX} open questions here. Choose a time for one, or withdraw it, first.`);
      await at.mine.update(key, { ...value, name: nameOf(at.self.name) }, { ifSeq: 0 });
    },
    answer: async (t, start, suit) => {
      const at = stillOpen(t, start), key = answersId(t.id, at.self.id);
      const before = at.mine.get(key)?.value;
      const choices = before && answersProblem(before) === null ? (before as TimeAnswers).choices : {};
      const kept = Object.fromEntries(Object.entries(choices).filter(([s]) => t.value.starts.includes(Number(s))));
      await at.mine.update(key, { choices: { ...kept, [start]: suit }, name: nameOf(at.self.name) });
    },
    choose: async (t, start) => {
      const at = here(), key = questionId(t.id, at.self.id);
      if (!t.mine) throw new Error(`Only ${t.asker.name} can choose a time.`);
      const already = at.room.get(t.id);
      if (!already) stillOpen(t, start);
      let made = already;
      if (!made) {
        const people = invitedAt(t, answers.get(t.id) ?? [], start);
        try { made = await at.room.update(t.id, eventAt(t.value, start, { id: at.self.id, name: at.self.name }, people), { ifSeq: 0 }); }
        catch (e) {
          // Another window of theirs was first: that event stands, and there is no second one.
          made = at.room.get(t.id);
          if (!made || made.pending) throw e;
        }
      }
      if (!made.pending && live.current === at.mine && owns()) await close(at.mine, key);
      return { value: made.value, queued: !!made.pending };
    },
    withdraw: async (t) => {
      const at = here();
      if (!t.mine) throw new Error(`Only ${t.asker.name} can withdraw this.`);
      await at.mine.remove(questionId(t.id, at.self.id));
    },
    retry: () => setAttempt((n) => n + 1),
  };
}

// ------------------------------------------------------------------ above the schedule

/** Questions shown before the rest are counted. */
const FEW = 2;

/** What waits for this person: questions to answer first, then their own. Nothing at all when there is none. */
export function WhichTimeLine({ which, onOpen }: { which: WhichTime; onOpen: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const reveal = useRef(false);
  useLayoutEffect(() => {
    if (!all || !reveal.current) return;
    reveal.current = false;
    list.current?.querySelectorAll<HTMLElement>("button")[FEW]?.focus();
  }, [all]);
  const rows = [...which.open.filter((t) => t.asksMe), ...which.open.filter((t) => t.mine)];
  // One more is shown rather than a button for one.
  const cut = !all && rows.length > FEW + 1 ? FEW : rows.length;
  // A question that was answered or withdrawn leaves the line, and the ones under it, and the schedule, slide up.
  useListMotion(list, rows.slice(0, cut).map((t) => t.id), { ready: which.state === "ready" });
  if (which.state === "failed") return (
    <div class="which-line"><p class="which-say" role="status">Questions about which time suits could not be loaded.</p><Button size="sm" onClick={which.retry}>Try again</Button></div>
  );
  if (rows.length === 0) return null;
  return (
    <section class="which-line" aria-label="Which time suits">
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
      <ul role="list" ref={list}>
        {rows.slice(0, cut).map((t) => (
          <li key={t.id} data-flip-key={t.id}>
            <Icon name={t.mine ? "cal" : "mail"} size={14} />
            <span class="which-row">
              {t.mine ? <>You asked which time suits: <bdi class="which-title">{t.title}</bdi><span class="which-say"> · {t.pending ? (which.offline ? "not sent yet, it goes out when you are back online" : "being sent") : progressSaid(t)}</span></>
                : <><bdi>{t.asker.name}</bdi> asks which time suits: <bdi class="which-title">{t.title}</bdi></>}
            </span>
            {/* The event that comes of it has the same id, so focus finds it when this is gone (keepFocus.ts). */}
            <button type="button" class="btn sm" data-event={t.id} aria-label={`${t.mine ? (allAnswered(t) ? "Choose a time" : "See answers") : "Answer"}: ${t.title}`} onClick={() => onOpen(t.id)}>
              {t.mine ? (allAnswered(t) ? "Choose a time" : "See answers") : "Answer"}
            </button>
          </li>
        ))}
        {cut < rows.length && <li><Button size="sm" kind="ghost" onClick={() => { reveal.current = true; setAll(true); }}>{rows.length - cut} more</Button></li>}
      </ul>
    </section>
  );
}

// ------------------------------------------------------------------ the question

const SUIT_ICON: Record<Suit, string> = { yes: "check", maybe: "clock", no: "minus" };
/** Names shown for one answer before the rest are asked for. */
const NAMES = 8;

/** The three answers to one time, as one Tab stop: a press saves. */
function Suits({ labelledBy, chosen, onPick }: { labelledBy: string; chosen: Suit | undefined; onPick: (s: Suit) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<number | null>(null);
  const stop = at ?? Math.max(0, chosen ? SUITS.indexOf(chosen) : 0);
  const step = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const back = root.current && getComputedStyle(root.current).direction === "rtl" ? "ArrowRight" : "ArrowLeft";
    const to = e.key === "Home" ? 0 : e.key === "End" ? SUITS.length - 1
      : e.key === back || e.key === "ArrowUp" ? stop - 1 : e.key.startsWith("Arrow") ? stop + 1 : null;
    if (to === null) return;
    e.preventDefault();
    const next = (to + SUITS.length) % SUITS.length;
    setAt(next);
    root.current?.querySelectorAll<HTMLElement>("button")[next]?.focus();
  };
  return (
    <div ref={root} class="which-suits" role="toolbar" aria-labelledby={labelledBy} tabIndex={-1} onKeyDown={step}>
      {SUITS.map((s, i) => (
        <button key={s} type="button" class="btn sm" aria-pressed={chosen === s} tabIndex={i === stop ? 0 : -1} onFocus={() => setAt(i)} onClick={() => onPick(s)}>
          <Icon name={SUIT_ICON[s]} size={14} />{SUIT_LABEL[s]}
        </button>
      ))}
    </div>
  );
}

function Who({ suit, who, me, all }: { suit: Suit; who: Person[]; me: Person; all: boolean }) {
  if (who.length === 0) return null;
  const cut = !all && who.length > NAMES + 1 ? NAMES : who.length;
  return (
    <p class="which-who"><span class="which-k">{SUIT_LABEL[suit]} {who.length}</span>{" "}
      {who.slice(0, cut).map((p, i) => <span key={p.id}>{i > 0 && ", "}<bdi>{p.id === me.id ? "You" : p.name}</bdi></span>)}{cut < who.length && ` and ${who.length - cut} more`}
    </p>
  );
}

/** Says once, politely, whose answers just came in while the question is open; nothing on the first draw or for this person's own. */
function useNews(t: Tally | undefined, me: Person): string {
  const before = useRef<Map<string, string>>();
  const [news, setNews] = useState("");
  useEffect(() => {
    if (!t) return;
    const now = new Map<string, string>(), names = new Map<string, string>();
    for (const x of t.times) for (const s of SUITS) for (const p of x[s]) { now.set(p.id, `${now.get(p.id) ?? ""}${x.start}${s} `); names.set(p.id, p.name); }
    const was = before.current;
    before.current = now;
    if (!was) return;
    const fresh = [...now].filter(([id, v]) => id !== me.id && was.get(id) !== v).map(([id]) => names.get(id));
    if (fresh.length > 0) setNews(fresh.length === 1 ? `${fresh[0]} answered.` : `${fresh.length} people answered.`);
  }, [t]);
  return news;
}

export interface WhichTimeDialogProps {
  which: WhichTime;
  /** The question; undefined once it is over. */
  tally: Tally | undefined;
  /** The event that came of it, when one did. */
  made: ScheduleEvent | undefined;
  me: Person;
  now: number;
  hour12: boolean;
  /** Who of these people is busy then. */
  busyThen: (people: Person[], span: Span) => Clash[];
  /** The event is made. */
  onChosen: (done: { value: ScheduleEvent; queued: boolean }) => void;
  onClose: () => void;
}

export function WhichTimeDialog({ which, tally, made, me, now, hour12, busyThen, onChosen, onClose }: WhichTimeDialogProps) {
  const ids = useId();
  const last = useRef(tally);
  if (tally) last.current = tally;
  const [problem, setProblem] = useState<string | null>(null);
  const [working, setWorking] = useState<"choose" | "withdraw" | null>(null);
  /** The time that was pressed while someone is busy then: it takes a second yes. */
  const [sure, setSure] = useState<number | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [all, setAll] = useState(false);
  const alive = useRef(true);
  const root = useRef<HTMLDivElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // A question about a press takes its place, so focus goes to it, and back to what was pressed when it is answered or refused.
  const from = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (sure !== null) root.current?.querySelector<HTMLElement>(".which-sure button")?.focus();
    else if (leaving) keep.current?.focus();
    else if (from.current && !working) {
      const now = document.activeElement;
      if (!now || now === document.body) root.current?.closest('[role="dialog"]')?.querySelector<HTMLElement>(from.current)?.focus();
      from.current = null;
    }
  }, [sure, leaving, working]);
  const news = useNews(tally, me);
  const latest = useRef(0);

  // What this window is doing itself is not news to it: the question stays until the dialog closes.
  const t = tally ?? (working ? last.current : undefined);
  // The question about a time in use opens under that time, and an answer can add a line of names: the times under it slide.
  const times = useRef<HTMLUListElement>(null);
  useListMotion(times, t?.times.map((x) => String(x.start)) ?? [], { layout: `${sure}/${all}/${JSON.stringify(t?.choices)}` });
  useParts(root, { [`sure/${sure}`]: sure !== null && ".which-sure" });
  const title = last.current?.title ?? "Which time suits";
  if (!t) {
    const asker = last.current?.asker;
    return (
      <Dialog title={title} width={480} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Close</Button>}>
        <p class="which-over" role="status">{made ? `${asker && asker.id !== me.id ? `${asker.name} chose a time` : "A time was chosen"}: ${slotLabel(made, now, hour12)}. It is on the schedule now.`
          : `${OVER} It was withdrawn, or its times have passed.`}</p>
      </Dialog>
    );
  }

  const canAnswer = !t.mine && !which.readOnly;
  const canChoose = t.mine && !which.readOnly;
  const run = async (what: "choose" | "withdraw", write: () => Promise<void>) => {
    if (working) return;
    setProblem(null);
    setWorking(what);
    try { await write(); }
    catch (e) { if (alive.current) { setProblem(explain(e)); setWorking(null); setSure(null); setLeaving(false); } }
  };
  const choose = (x: Offered) => void run("choose", async () => {
    const done = await which.choose(t, x.start);
    if (alive.current) onChosen(done);
  });
  const press = (x: Offered, i: number) => { from.current = `.at-${i}`; if (busyThen([me, ...which.invited(t, x.start)], x).length > 0) setSure(x.start); else choose(x); };
  const answer = async (x: Offered, suit: Suit) => {
    const turn = ++latest.current;
    setProblem(null);
    try { await which.answer(t, x.start, suit); }
    catch (e) { if (alive.current && turn === latest.current) setProblem(explain(e)); }
  };
  const best = t.times.filter((x) => x.best);
  const waiting = waitingSaid(t, me);
  const many = t.times.some((x) => SUITS.some((s) => x[s].length > NAMES + 1));

  return (
    <Dialog title={title} width={520} onClose={onClose}
      sub={t.mine ? "You asked which time suits" : <span><bdi>{t.asker.name}</bdi> asks which time suits</span>}
      footer={leaving ? <>
        <span class="confirm" id={`${ids}-leave`}>Withdraw this question? It goes for everyone, and nothing is added to the schedule.</span>
        <button ref={keep} type="button" class="btn" aria-describedby={`${ids}-leave`} disabled={working !== null} onClick={() => setLeaving(false)}>Keep it</button>
        <Button kind="danger" disabled={working !== null} onClick={() => void run("withdraw", async () => { await which.withdraw(t); if (alive.current) onClose(); })}>Withdraw</Button>
      </> : <>
        {canChoose && <><Button kind="ghost" icon="trash" class="which-leave" disabled={working !== null} onClick={() => { from.current = ".which-leave"; setLeaving(true); }}>Withdraw question</Button><span class="grow" /></>}
        <Button onClick={onClose}>{canAnswer ? "Done" : "Close"}</Button>
      </>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: only keeps a key held down since it opened the question from answering it; the buttons inside do the work. */}
      <div ref={root} class="which" onKeyDown={(e) => { if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault(); }}>
        <div class="which-top">
          <p class="which-best">{bestSaid(t, me, now, hour12)}</p>
          {waiting && <p class="which-say">{waiting}</p>}
        </div>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
        <ul role="list" ref={times} class="which-times">
          {t.times.map((x, i) => {
            const label = `${ids}-${i}`;
            const clashes = x.passed ? [] : canChoose ? busyThen([me, ...which.invited(t, x.start)], x) : canAnswer ? busyThen([me], x) : [];
            return (
              <li key={x.start} data-flip-key={String(x.start)} class={`which-time${x.passed ? " passed" : ""}`}>
                <div class="which-when">
                  <h3 id={label}>{slotLabel(x, now, hour12)}</h3>
                  {x.best && <Pill kind="ok" icon="check">{best.length > 1 ? "Equally good" : allAnswered(t) ? "Best" : "Best so far"}</Pill>}
                  {x.passed && <span class="which-say">This time has passed</span>}
                  {canChoose && !x.passed && sure !== x.start && (
                    <Button size="sm" kind={x.best && best.length === 1 ? "primary" : undefined} class={`which-use at-${i}`} label={`Use this time: ${slotLabel(x, now, hour12)}`} disabled={working !== null || which.offline}
                      onClick={() => press(x, i)}>Use this time</Button>
                  )}
                </div>
                {canAnswer && !x.passed && <Suits labelledBy={label} chosen={t.choices[x.start]} onPick={(s) => void answer(x, s)} />}
                {clashes.length > 0 && <p class="which-clash"><Icon name="info" size={12} /><span>{clashes.slice(0, 2).map((c) => clashSaid(c, me)).join(". ")}{clashes.length > 2 ? `, and ${clashes.length - 2} more` : ""}.</span></p>}
                {sure === x.start && (
                  <fieldset class="which-sure" aria-labelledby={label}>
                    <span class="which-say">Use this time anyway?</span>
                    <Button size="sm" disabled={working !== null} onClick={() => setSure(null)}>Not now</Button>
                    <Button size="sm" kind="primary" disabled={working !== null || which.offline} onClick={() => choose(x)}>Use it anyway</Button>
                  </fieldset>
                )}
                {SUITS.map((s) => <Who key={s} suit={s} who={x[s]} me={me} all={all} />)}
              </li>
            );
          })}
        </ul>
        {many && <Button size="sm" kind="ghost" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer names" : "Show every name"}</Button>}
        {t.value.where && <WhereLine where={t.value.where} at={null} way={null} hour12={hour12} />}
        {t.value.notes && <Disclosure title="Notes"><p class="which-notes">{t.value.notes}</p></Disclosure>}
        {problem && <ErrorNote error={problem} />}
        {t.pending && which.offline && <p class="which-say">Not sent yet. It goes out when you are back online.</p>}
        {canChoose && which.offline && !t.pending && <p class="which-say">You are offline. Choose a time when you are back online.</p>}
        <p class="which-say" data-tells>{which.readOnly ? `${NO_WRITE} ` : canAnswer ? `Everyone here can see what you answer. If ${t.asker.name} chooses a time you said works, you count as coming, and can still change that. ` : ""}Times are in your own time zone.</p>
        <p class="sr-only" role="status">{news}</p>
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ asking

export interface AskTimesProps {
  /** What the event form held. */
  draft: Draft;
  /** The time it held. */
  chosen: Span;
  me: Person;
  known: Person[];
  /** Who sees it ("Everyone in Acme · Design"). */
  audience: string;
  stored: Stored[];
  shared: readonly SharedBusy[];
  away: readonly Away[];
  /** What the team keeps free of meetings. */
  kept: readonly KeptTime[];
  /** The way to this person's events and back (travel.ts): no time is suggested then. */
  travel?: readonly Span[];
  now: number;
  hour12: boolean;
  /** The person's own working hours (workHours.ts), for the times it starts out with. */
  hours?: WorkHours | undefined;
  busyThen: (people: Person[], span: Span) => Clash[];
  onAsk: (value: TimeQuestion) => Promise<void>;
  /** Back to the event form, with what was typed here. */
  onBack: (typed: Pick<Draft, "title" | "people">) => void;
}

export function AskTimesDialog({ draft, chosen, me, known, audience, stored, shared, away, kept, travel = [], now, hour12, hours, busyThen, onAsk, onBack }: AskTimesProps) {
  const length = chosen.end - chosen.start;
  const [title, setTitle] = useState(draft.title);
  const [names, setNames] = useState(draft.people);
  const invited = parsePeople(names, known).filter((p) => p.id !== me.id);
  /** The next times nobody asked is known to be busy, from a day on. */
  const openFrom = (day: number) => {
    const from = Math.max(startOfDay(now), day);
    return timesThatSuit({ occurrences: expandEvents(stored, { start: from, end: addDays(from, LOOK_DAYS) }), shared, also: travel, away, kept, people: [me, ...invited], me, length, fromDay: from, now, hours });
  };
  const nextKey = useRef(0);
  const rowOf = (start: number): Row => ({ key: nextKey.current++, date: dateInput(start), start: timeInput(start) });
  const [rows, setRows] = useState<Row[]>(() => {
    const first = firstTimes(chosen, openFrom(startOfDay(chosen.start)), now);
    // Nothing looks open: the same hour on the next days is as good a start as any.
    for (let day = 1; first.length < TIMES_MIN; day++) {
      const start = new Date(chosen.start).setDate(new Date(chosen.start).getDate() + day);
      if (start > now && !first.includes(start)) first.push(start);
    }
    return first.map(rowOf);
  });
  const [tried, setTried] = useState(false);
  // Asked with something wrong: the keyboard goes to the first field that is, which says why.
  const form = useRef<HTMLFormElement>(null), [refused, setRefused] = useState(0);
  useLayoutEffect(() => { if (refused) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [refused]);
  const [asking, setAsking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const alive = useRef(true);
  const list = useRef<HTMLUListElement>(null);
  /** Where focus goes once the list is drawn again. */
  const focusRow = useRef<number | null>(null);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useLayoutEffect(() => {
    if (focusRow.current === null) return;
    const inputs = list.current?.querySelectorAll<HTMLInputElement>('input[type="date"]');
    inputs?.[Math.min(focusRow.current, inputs.length - 1)]?.focus();
    focusRow.current = null;
  }, [rows]);
  useListMotion(list, rows.map((r) => String(r.key)));

  const at = rows.map((r) => {
    const day = dayOfInput(r.date), minute = minuteOfInput(r.start);
    return day === null || minute === null ? null : atMinute(day, minute);
  });
  const problems = at.map((_, i) => rowProblem(at, i, now));
  const patch = (key: number, p: Partial<Row>) => { setFailure(null); setRows((all) => all.map((r) => (r.key === key ? { ...r, ...p } : r))); };
  const add = () => {
    const taken = at.filter((s) => s !== null), last = taken.length ? Math.max(...taken) : now;
    const open = openFrom(startOfDay(last)).find((s) => !taken.some((x) => Math.abs(x - s.start) < length));
    focusRow.current = rows.length;
    setRows([...rows, rowOf(open?.start ?? new Date(last).setDate(new Date(last).getDate() + 1))]);
  };
  const remove = (i: number) => { focusRow.current = i; setRows(rows.filter((_, j) => j !== i)); };
  const back = () => { if (!asking) onBack({ title, people: names }); };
  const titleProblem = !title.trim() ? "Give the event a title." : title.trim().length > LIMITS.title ? `Keep the title under ${LIMITS.title} characters.` : undefined;
  const ask = async () => {
    if (asking) return;
    setTried(true);
    setFailure(null);
    if (titleProblem || problems.some(Boolean)) { setRefused((n) => n + 1); return; }
    const value: TimeQuestion = {
      title: title.trim(), kind: draft.kind, people: invited, length, starts: at.filter((s) => s !== null).sort((a, b) => a - b), name: nameOf(me.name),
      ...(draft.notes.trim() ? { notes: draft.notes.trim() } : {}), ...(draft.link.trim() ? { link: draft.link.trim() } : {}), ...(draft.where?.trim() ? { where: cleanWhere(draft.where) } : {}), ...(draft.live ? { live: true } : {}),
    };
    const problem = questionProblem(value);
    if (problem) { setFailure(problem); return; }
    setAsking(true);
    try { await onAsk(value); }
    catch (e) { if (alive.current) { setFailure(`The question was not sent. ${explain(e)}`); setAsking(false); } }
  };

  return (
    <Dialog title="Ask which time suits" width={520} onClose={back}
      sub={<span class="audience"><Icon name="users" size={12} /> {audience}</span>}
      footer={<>
        <Button kind="ghost" icon="left" disabled={asking} onClick={back}>Back to the event</Button>
        <span class="grow" />
        <Button kind="primary" disabled={asking} onClick={() => void ask()}>{asking ? "Asking…" : "Ask"}</Button>
      </>}>
      <form ref={form} class="event-form which-form" onSubmit={(e) => { e.preventDefault(); void ask(); }}>
        <Field label="Title" value={title} onInput={(v) => { setTitle(v); setFailure(null); }} placeholder="What is it?" error={tried ? titleProblem : undefined} disabled={asking} />
        <Field label="People" value={names} onInput={(v) => { setNames(v); setFailure(null); }} placeholder="Names, separated by commas"
          hint={invited.length ? "They are asked in Schedule and in their inbox" : "Leave this empty to ask everyone here"} disabled={asking}
          trailing={<PickContact disabled={asking} onPick={(name) => { setNames((v) => addName(v, name)); setFailure(null); }} />} />
        <div class="which-offer">
          <h3 class="lbl" id="which-offer">Times to offer</h3>
          <p class="which-say">Each lasts {shortLength(length)}. Suggested from what looks open on this schedule. Change any of them.</p>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
          <ul role="list" ref={list} aria-labelledby="which-offer">
            {rows.map((r, i) => {
              const start = at[i], problem = problems[i];
              // An empty field is only a mistake once they asked; a time that cannot work is said at once.
              const wrong = problem && (tried || start !== null) ? problem : undefined;
              const clashes = start && !problem ? busyThen([me, ...invited], { start, end: start + length }) : [];
              return (
                <li key={r.key} data-flip-key={String(r.key)}>
                  <div class="which-fields">
                    <Field ariaLabel={`Time ${i + 1}, date`} type="date" value={r.date} onInput={(date) => patch(r.key, { date })} invalid={!!wrong} describedBy={`which-row-${r.key}`} disabled={asking} />
                    <Field ariaLabel={`Time ${i + 1}, starts`} type="time" value={r.start} onInput={(v) => patch(r.key, { start: v })} invalid={!!wrong} describedBy={`which-row-${r.key}`} disabled={asking} />
                    {rows.length > TIMES_MIN && <IconButton icon="x" label={`Remove time ${i + 1}`} disabled={asking} onClick={() => remove(i)} />}
                  </div>
                  <p id={`which-row-${r.key}`} class={wrong ? "which-wrong" : clashes.length ? "which-clash" : "which-say"}>
                    {wrong ?? (start ? <>{(clashes.length > 0) && <Icon name="info" size={12} />}<span>{slotLabel({ start, end: start + length }, now, hour12)}{clashes[0] ? `. ${clashSaid(clashes[0], me)}${clashes.length > 1 ? `, and ${clashes.length - 1} more` : ""}` : ""}</span></> : "")}
                  </p>
                </li>
              );
            })}
          </ul>
          {rows.length < TIMES_MAX && <Button size="sm" icon="plus" disabled={asking} onClick={add}>Add a time</Button>}
        </div>
        <p class="which-say">Nothing is added to the schedule yet. The times show there as possible, and you choose one when you are ready.</p>
        {failure && <ErrorNote error={failure} />}
        {/* Enter in a field asks, as the button does. */}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
